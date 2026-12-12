//! Updates (DESK-066), as the app's own commands. The webview may ask for a check (`update_check`) and for the update
//! that check found to be installed (`update_install`), and nothing more: it never reaches tauri-plugin-updater's own
//! commands, whose arguments would let it choose a proxy, headers or a target (ADR-0008: no network from the webview).
//!
//! The check reads one fixed feed, [`FEED`], here, with a timeout, no headers beyond a user agent that names Omnie's
//! updater, and a size limit; the plugin then reads the update from it (`restore_update`), which requires the package's
//! signature to carry the version it was signed for, and verifies that signature against the app's public key
//! (tauri.conf.json `plugins.updater`) before anything installs. On macOS an installed update is the new app in
//! place, which `restart` starts; on Windows the installer closes the app and starts the new version itself.
//!
//! Upstream limit (tauri-plugin-updater 2.14.1): the plugin reads the downloaded package into memory whole, with no
//! size limit of its own. The download's timeout bounds it in time only; the package's signature is checked after.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Error as UpdaterError, Update, UpdaterExt};

/// The release feed: the newest release's latest.json on the public release repository. tauri.conf.json names the same
/// address for the plugin (a test checks they agree).
pub(crate) const FEED: &str = "https://github.com/WCKDai/omnie-releases/releases/latest/download/latest.json";
/// How long a check may take, the redirects to GitHub's file host included.
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// How long the download may take: generous for a ~15 MB package on a slow line, not forever.
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// The largest latest.json read. Omnie's is a few kilobytes (its release notes, three platforms).
const MAX_FEED_BYTES: usize = 256 * 1024;
/// The most release notes passed on: Omnie's are a few kilobytes. The webview's Markdown pass is linear, but a feed
/// that hasn't any reason to be long is cut here all the same (the review of #109).
const MAX_NOTES_BYTES: usize = 16 * 1024;
/// GitHub sees this, and the computer's address: that Omnie's updater asks, and which version.
const USER_AGENT: &str = concat!("Omnie-Project-updater/", env!("CARGO_PKG_VERSION"));

/// The update the last check found, the only one `update_install` installs; and whether an install is running.
#[derive(Default)]
pub(crate) struct Updates {
    found: tokio::sync::Mutex<Option<Update>>,
    installing: AtomicBool,
}

impl std::fmt::Debug for Updates {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Updates").finish_non_exhaustive()
    }
}

/// A newer version, for the webview: its number, notes and publication time as the feed gives them.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Offer {
    version: String,
    notes: Option<String>,
    date: Option<String>,
}

/// The download's progress, as the plugin's own JavaScript API sends it.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", content = "data")]
pub(crate) enum DownloadEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        chunk_length: usize,
    },
    Finished,
}

/// Why a check or an install didn't go through: a code the webview puts in words, and the message, for a report.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub(crate) struct Failure {
    problem: &'static str,
    detail: String,
}

fn failure(problem: &'static str, detail: impl ToString) -> Failure {
    Failure {
        problem,
        detail: detail.to_string(),
    }
}

fn from_reqwest(error: &reqwest::Error) -> Failure {
    failure(if error.is_timeout() { "timeout" } else { "offline" }, error)
}

/// The plugin's error as a code.
fn from_updater(error: &UpdaterError) -> Failure {
    let problem = match error {
        UpdaterError::Reqwest(e) => return from_reqwest(e),
        UpdaterError::Minisign(_)
        | UpdaterError::Base64(_)
        | UpdaterError::SignatureUtf8(_)
        | UpdaterError::SignedVersionMismatch { .. }
        | UpdaterError::MissingSignedVersion => "signature",
        UpdaterError::TargetNotFound(_) | UpdaterError::TargetsNotFound(_) => "no-platform",
        UpdaterError::Serialization(_) | UpdaterError::ReleaseNotFound | UpdaterError::Semver(_) => "no-feed",
        // The download's status other than 2xx.
        UpdaterError::Network(_) => "unavailable",
        _ => "install",
    };
    failure(problem, error)
}

/// Reads `url` as JSON: one GET, at most `timeout` long, following at most five redirects and only to HTTPS (or to
/// the same scheme, for the tests' local server), refusing a body over [`MAX_FEED_BYTES`].
pub(crate) async fn fetch_feed(url: &str, timeout: Duration) -> Result<serde_json::Value, Failure> {
    let https = url.starts_with("https://");
    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::custom(move |attempt| {
            if attempt.previous().len() >= 5 {
                attempt.error("too many redirects")
            } else if https && attempt.url().scheme() != "https" {
                attempt.error("a redirect away from HTTPS")
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| failure("unknown", e))?;
    let mut response = client
        .get(url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|e| from_reqwest(&e))?;
    if !response.status().is_success() {
        return Err(failure("no-feed", format!("the feed answered {}", response.status())));
    }
    let too_large = || failure("no-feed", format!("the feed is larger than {MAX_FEED_BYTES} bytes"));
    if response.content_length().is_some_and(|n| n > MAX_FEED_BYTES as u64) {
        return Err(too_large());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| from_reqwest(&e))? {
        if body.len().saturating_add(chunk.len()) > MAX_FEED_BYTES {
            return Err(too_large());
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|e| failure("no-feed", e))
}

/// `text` cut to at most `max` bytes, on a character boundary, with "…" where it was cut.
fn cut(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_owned();
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", text.get(..end).unwrap_or_default())
}

/// While an install runs: set when it starts, cleared when it ends however it ends, a panic included, so one that
/// fails never keeps the next from starting.
struct Installing<'a>(&'a AtomicBool);

impl<'a> Installing<'a> {
    /// The guard, or None while another install runs.
    fn start(flag: &'a AtomicBool) -> Option<Self> {
        (!flag.swap(true, Ordering::SeqCst)).then_some(Installing(flag))
    }
}

impl Drop for Installing<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// The release notes as passed on: at most [`MAX_NOTES_BYTES`].
fn notes_of(body: Option<&str>) -> Option<String> {
    body.map(|notes| cut(notes, MAX_NOTES_BYTES))
}

fn offer_of(update: &Update) -> Offer {
    Offer {
        version: update.version.clone(),
        notes: notes_of(update.body.as_deref()),
        date: update
            .raw_json
            .get("pub_date")
            .and_then(|d| d.as_str())
            .map(str::to_owned),
    }
}

/// Checks the feed for a newer version: its offer, or null when this is the newest. The update found is kept for
/// `update_install`; a check that finds none, or fails, forgets any found before.
#[tauri::command]
pub(crate) async fn update_check(app: AppHandle, updates: State<'_, Updates>) -> Result<Option<Offer>, Failure> {
    let checked = async {
        let feed = fetch_feed(FEED, CHECK_TIMEOUT).await?;
        let updater = app.updater_builder().build().map_err(|e| from_updater(&e))?;
        updater.restore_update(feed).map_err(|e| from_updater(&e))
    }
    .await;
    let mut found = updates.found.lock().await;
    match checked {
        Ok(update) => {
            let offer = update.as_ref().map(offer_of);
            *found = update;
            Ok(offer)
        }
        Err(e) => {
            *found = None;
            Err(e)
        }
    }
}

/// Downloads, verifies and installs the update the last check found, sending its progress down `on_event`. Only that
/// one: there is nothing to install before a check has found it, and one install runs at a time.
#[tauri::command]
pub(crate) async fn update_install(
    updates: State<'_, Updates>,
    on_event: Channel<DownloadEvent>,
) -> Result<(), Failure> {
    let Some(mut update) = updates.found.lock().await.clone() else {
        return Err(failure("unknown", "no update was found to install"));
    };
    let Some(_installing) = Installing::start(&updates.installing) else {
        return Err(failure("unknown", "an install is already running"));
    };
    update.timeout = Some(DOWNLOAD_TIMEOUT);
    let mut first = true;
    update
        .download_and_install(
            |chunk_length, content_length| {
                if first {
                    first = false;
                    let _ = on_event.send(DownloadEvent::Started { content_length });
                }
                let _ = on_event.send(DownloadEvent::Progress { chunk_length });
            },
            || {
                let _ = on_event.send(DownloadEvent::Finished);
            },
        )
        .await
        .map_err(|e| from_updater(&e))
}

/// Starts the app again: called once the person has asked to install and restart, and the update is installed.
#[tauri::command]
pub(crate) fn restart(app: AppHandle) {
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// A local server that answers one request with `response` after `delay`, or never.
    fn serve(response: Option<Vec<u8>>, delay: Duration) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0u8; 4096];
            let _ = stream.read(&mut request);
            std::thread::sleep(delay);
            match response {
                Some(bytes) => {
                    let _ = stream.write_all(&bytes);
                }
                // Hold the connection open, answering nothing.
                None => std::thread::sleep(Duration::from_secs(10)),
            }
        });
        format!("http://{address}/latest.json")
    }

    fn ok(body: &[u8]) -> Vec<u8> {
        let mut response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",
            body.len()
        )
        .into_bytes();
        response.extend_from_slice(body);
        response
    }

    #[test]
    fn the_feed_is_the_one_tauri_conf_names() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["plugins"]["updater"]["endpoints"], serde_json::json!([FEED]));
    }

    #[test]
    fn a_feed_is_read_as_json() {
        let url = serve(Some(ok(br#"{"version":"0.13.0"}"#)), Duration::ZERO);
        let feed = tauri::async_runtime::block_on(fetch_feed(&url, Duration::from_secs(5))).unwrap();
        assert_eq!(feed["version"], "0.13.0");
    }

    #[test]
    fn a_check_that_gets_no_answer_in_time_says_so() {
        let url = serve(None, Duration::ZERO);
        let started = std::time::Instant::now();
        let error = tauri::async_runtime::block_on(fetch_feed(&url, Duration::from_millis(500))).unwrap_err();
        assert_eq!(error.problem, "timeout", "{error:?}");
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn a_feed_larger_than_the_limit_is_refused() {
        let big = format!(r#"{{"notes":"{}"}}"#, "x".repeat(MAX_FEED_BYTES));
        let url = serve(Some(ok(big.as_bytes())), Duration::ZERO);
        let error = tauri::async_runtime::block_on(fetch_feed(&url, Duration::from_secs(5))).unwrap_err();
        assert_eq!(error.problem, "no-feed");
        assert!(error.detail.contains("larger than"), "{error:?}");
        // Without a Content-Length, read until the limit.
        let mut chunked = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n".to_vec();
        chunked.extend_from_slice(big.as_bytes());
        let url = serve(Some(chunked), Duration::ZERO);
        let error = tauri::async_runtime::block_on(fetch_feed(&url, Duration::from_secs(5))).unwrap_err();
        assert!(error.detail.contains("larger than"), "{error:?}");
    }

    #[test]
    fn a_feed_that_isnt_there_or_isnt_json_is_no_feed() {
        let url = serve(
            Some(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec()),
            Duration::ZERO,
        );
        let error = tauri::async_runtime::block_on(fetch_feed(&url, Duration::from_secs(5))).unwrap_err();
        assert_eq!(error.problem, "no-feed");
        let url = serve(Some(ok(b"<html>")), Duration::ZERO);
        let error = tauri::async_runtime::block_on(fetch_feed(&url, Duration::from_secs(5))).unwrap_err();
        assert_eq!(error.problem, "no-feed");
    }

    #[test]
    fn release_notes_are_cut_to_the_limit_on_a_character_boundary() {
        assert_eq!(cut("short", MAX_NOTES_BYTES), "short");
        let long = "æ".repeat(MAX_NOTES_BYTES); // two bytes each
        let notes = cut(&long, MAX_NOTES_BYTES);
        assert!(notes.ends_with('…'));
        assert!(notes.len() <= MAX_NOTES_BYTES + '…'.len_utf8(), "{}", notes.len());
        // An odd limit falls inside an "æ": cut before it, never through it.
        let odd = cut("aææ", 4);
        assert_eq!(odd, "aæ…");
        // What the webview gets from a feed of 256 KB of "[".
        let hostile = "[".repeat(256 * 1024);
        assert_eq!(
            notes_of(Some(&hostile)).map(|n| n.len()),
            Some(MAX_NOTES_BYTES + '…'.len_utf8())
        );
        assert_eq!(notes_of(None), None);
    }

    #[test]
    fn an_install_that_ends_in_a_panic_doesnt_keep_the_next_from_starting() {
        let flag = AtomicBool::new(false);
        let first = Installing::start(&flag);
        assert!(first.is_some());
        assert!(Installing::start(&flag).is_none(), "one install at a time");
        drop(first);
        let panicked = std::panic::catch_unwind(|| {
            let _installing = Installing::start(&flag);
            panic!("download_and_install panicked");
        });
        assert!(panicked.is_err());
        assert!(!flag.load(Ordering::SeqCst));
        assert!(Installing::start(&flag).is_some());
    }

    #[test]
    fn the_plugins_errors_become_codes() {
        assert_eq!(
            from_updater(&UpdaterError::TargetNotFound("darwin-aarch64".into())).problem,
            "no-platform"
        );
        assert_eq!(from_updater(&UpdaterError::MissingSignedVersion).problem, "signature");
        assert_eq!(
            from_updater(&UpdaterError::SignedVersionMismatch {
                signed: "0.12.0".into(),
                announced: "0.13.0".into()
            })
            .problem,
            "signature"
        );
        assert_eq!(from_updater(&UpdaterError::ReleaseNotFound).problem, "no-feed");
        assert_eq!(
            from_updater(&UpdaterError::Network("404".into())).problem,
            "unavailable"
        );
        assert_eq!(from_updater(&UpdaterError::AuthenticationFailed).problem, "install");
    }

    #[test]
    fn a_failure_reaches_the_webview_as_a_code_and_the_message() {
        let json = serde_json::to_value(failure("timeout", "operation timed out")).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "problem": "timeout", "detail": "operation timed out" })
        );
    }
}
