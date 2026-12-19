//! Setting up Omnie Connect from Kilder with one setup code, instead of placing `connect.json` and `connect-token` in
//! the settings folder by hand. A code is `omnie-connect-1.` and the base64url of `{"url", "organizationId",
//! "token", "organizationName"?}`, made by whoever runs Connect (`scripts/connect-setup-code.ts`). The app checks it,
//! writes the two files as `bun run live` and the app read them (omnie-connect `config.rs`; the token readable by its
//! owner only), keeps the organization's name for the consent page, and opens Connect afresh. The code holds a secret:
//! it never goes back to the webview, into a log or onto the screen. Before anything is written the person is shown
//! where the code points (`connect_setup_check`): the host and the organization, never the token.

use std::fs;
use std::io::Write;
use std::path::Path;

use omnie_connect::config::{self, is_token};
use omnie_connect::{ConnectClient, ConnectOptions};
use omnie_core::contract::OrganizationName;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::AppState;
use crate::record_file::read_bounded;

const PREFIX: &str = "omnie-connect-1.";
/// A code is a few hundred characters; anything far longer isn't one.
const MAX_CODE: usize = 4096;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct CodeBody {
    url: String,
    organization_id: String,
    token: String,
    organization_name: Option<String>,
}

/// What a code sets up. The token is kept out of `Debug` output.
#[derive(Clone, PartialEq, Eq)]
pub(crate) struct SetupCode {
    pub url: String,
    pub organization_id: String,
    pub token: String,
    pub organization_name: Option<String>,
}

impl std::fmt::Debug for SetupCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SetupCode")
            .field("url", &self.url)
            .field("organization_id", &self.organization_id)
            .field("token", &"[hidden]")
            .field("organization_name", &self.organization_name)
            .finish()
    }
}

/// base64url without padding (RFC 4648 §5), the alphabet only: no dependency for a few hundred bytes.
fn base64url(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let mut acc: u32 = 0;
    let mut bits = 0;
    for c in text.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'-' => 62,
            b'_' => 63,
            _ => return None,
        } as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(u8::try_from((acc >> bits) & 0xff).ok()?);
            acc &= (1 << bits) - 1;
        }
    }
    // Leftover bits must be padding zeros, and a length of 1 mod 4 is never valid base64.
    if acc != 0 || text.len() % 4 == 1 {
        return None;
    }
    Some(out)
}

/// Reads a code, checking it as Connect's client would: an https URL, the organization's UUID, a token, and a name
/// the consent page can show. A plain-http loopback URL (a Connect on this machine) is taken only by a debug build.
pub(crate) fn parse(code: &str) -> Result<SetupCode, &'static str> {
    parse_for(code, cfg!(debug_assertions))
}

fn parse_for(code: &str, allow_loopback: bool) -> Result<SetupCode, &'static str> {
    if code.len() > MAX_CODE {
        return Err("setup-code-invalid");
    }
    let body = code.trim().strip_prefix(PREFIX).ok_or("setup-code-invalid")?;
    let bytes = base64url(body).ok_or("setup-code-invalid")?;
    let body: CodeBody = serde_json::from_slice(&bytes).map_err(|_| "setup-code-invalid")?;
    let token = body.token.trim().to_owned();
    if !is_token(&token) || (!allow_loopback && !body.url.starts_with("https://")) {
        return Err("setup-code-invalid");
    }
    ConnectClient::new(ConnectOptions {
        base_url: body.url.clone(),
        token: token.clone(),
        organization_id: body.organization_id.clone(),
        timeout: None,
        clock: None,
    })
    .map_err(|_| "setup-code-invalid")?;
    let organization_name = match body.organization_name.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(name) => Some(
            OrganizationName::parse(name)
                .map_err(|_| "setup-code-invalid")?
                .as_str()
                .to_owned(),
        ),
    };
    Ok(SetupCode {
        url: body.url.trim_end_matches('/').to_owned(),
        organization_id: body.organization_id,
        token,
        organization_name,
    })
}

/// The host a URL names, as the person is shown it: `e-conomic.omnie.dk`, or `localhost:8787`.
fn host_of(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    rest.split('/').next().unwrap_or(rest)
}

const FILES: [&str; 2] = ["connect-token", "connect.json"];

/// Whether the folder already holds Connect's settings, or anything in their place (a link that points nowhere too).
pub(crate) fn configured(dir: &Path) -> bool {
    FILES.iter().any(|name| fs::symlink_metadata(dir.join(name)).is_ok())
}

/// The organization the folder's settings are for, if they say; read as `LiveConfig::load` reads them, bounded.
fn organization_in(dir: &Path) -> Option<String> {
    let text = read_bounded(&dir.join("connect.json"), config::MAX_BYTES).ok()??;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    value.get("organizationId")?.as_str().map(str::to_owned)
}

/// A new file only its user can read, written to the disk. `create_new` never follows a link someone left at the
/// path, nor reuses a file with looser permissions.
fn create_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

fn create_dir_private(dir: &Path) -> std::io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)
}

fn remove_if_there(path: &Path) -> std::io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Writes `connect.json` and `connect-token` into `dir` as a pair. Both are written in full beside the old ones first;
/// then the old pair goes and the new one takes its place. Whatever fails, the folder holds the old pair, the new
/// pair, or neither (not set up): never a token beside another server's address. Existing settings are replaced only
/// when asked.
pub(crate) fn write(dir: &Path, code: &SetupCode, replace: bool) -> Result<(), &'static str> {
    if !dir.is_absolute() {
        return Err("setup-not-written");
    }
    if configured(dir) && !replace {
        return Err("setup-exists");
    }
    create_dir_private(dir).map_err(|_| "setup-not-written")?;
    let config = serde_json::json!({ "url": code.url, "organizationId": code.organization_id });
    let config = serde_json::to_vec_pretty(&config).map_err(|_| "setup-not-written")?;
    let token = format!("{}\n", code.token).into_bytes();
    let tmp = |name: &str| dir.join(format!("{name}.tmp"));
    let clean = || {
        for name in FILES {
            let _ = remove_if_there(&tmp(name));
        }
    };
    // Staged: a temp file left from before is removed (a link is removed, not followed) and made afresh.
    let staged = FILES.into_iter().zip([&token, &config]).try_for_each(|(name, bytes)| {
        remove_if_there(&tmp(name))?;
        create_private(&tmp(name), bytes)
    });
    if staged.is_err() {
        clean();
        return Err("setup-not-written");
    }
    if FILES
        .iter()
        .try_for_each(|name| remove_if_there(&dir.join(name)))
        .is_err()
    {
        clean();
        return Err("setup-not-written");
    }
    if FILES
        .iter()
        .try_for_each(|name| fs::rename(tmp(name), dir.join(name)))
        .is_err()
    {
        for name in FILES {
            let _ = remove_if_there(&dir.join(name));
        }
        clean();
        return Err("setup-not-written");
    }
    // The renames themselves on the disk; a folder that can't be synced (not every system can) still has them.
    if let Ok(folder) = fs::File::open(dir) {
        let _ = folder.sync_all();
    }
    Ok(())
}

/// What a code would set up, shown to the person before anything is written: never the token.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SetupPreview {
    host: String,
    organization_id: String,
    organization_name: Option<String>,
    /// Whether settings already there would be replaced.
    replaces: bool,
}

pub(crate) fn preview(dir: &Path, code: &SetupCode) -> SetupPreview {
    SetupPreview {
        host: host_of(&code.url).to_owned(),
        organization_id: code.organization_id.clone(),
        organization_name: code.organization_name.clone(),
        replaces: configured(dir),
    }
}

/// Says where a code points and whether it replaces anything, writing nothing.
#[tauri::command]
pub(crate) async fn connect_setup_check(state: State<'_, AppState>, code: String) -> Result<SetupPreview, String> {
    let code = parse(&code).map_err(str::to_owned)?;
    let settings = state.settings.lock().await;
    Ok(preview(&settings.connect_dir, &code))
}

/// Sets Omnie Connect up from a code: writes the settings, keeps the organization's name, and opens Connect afresh.
/// `replace` must be true to set up over settings already there.
#[tauri::command]
pub(crate) async fn connect_setup(state: State<'_, AppState>, code: String, replace: bool) -> Result<(), String> {
    let code = parse(&code).map_err(str::to_owned)?;
    // In the order live_client takes them: Connect's slot, then the settings.
    let mut live = state.live.lock().await;
    let mut settings = state.settings.lock().await;
    let before = organization_in(&settings.connect_dir);
    let written = write(&settings.connect_dir, &code, replace);
    // The next read opens Connect from what is on the disk now, whatever happened: a write that failed part way may
    // have left the folder not set up.
    *live = None;
    drop(live);
    written.map_err(str::to_owned)?;
    let name = kept_name(&code, before.as_deref(), settings.organization_name.as_deref());
    if settings.organization_name != name {
        settings.organization_name = name;
        settings.save(&state.settings_path).map_err(|e| e.code().to_owned())?;
    }
    Ok(())
}

/// The organization's name after setting up: the code's, else the one kept for the same organization, else none, so
/// the consent page never names the organization set up before.
fn kept_name(code: &SetupCode, before: Option<&str>, name: Option<&str>) -> Option<String> {
    code.organization_name.clone().or_else(|| {
        (before == Some(code.organization_id.as_str()))
            .then(|| name.map(str::to_owned))
            .flatten()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Invented settings only.
    const TOKEN: &str = "invented-token-0123456789abcdefghijklmnopqrstuvwxyz";

    fn encode(json: &str) -> String {
        const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let b = json.as_bytes();
        let mut out = String::new();
        for chunk in b.chunks(3) {
            let n = chunk
                .iter()
                .enumerate()
                .fold(0u32, |n, (i, &x)| n | (x as u32) << (16 - 8 * i));
            for i in 0..=chunk.len() {
                out.push(A[(n >> (18 - 6 * i) & 63) as usize] as char);
            }
        }
        format!("{PREFIX}{out}")
    }

    fn code(extra: &str) -> String {
        encode(&format!(
            r#"{{"url":"https://e-conomic.omnie.dk","organizationId":"7c1e2f4a-0000-4000-8000-000000000001","token":"{TOKEN}"{extra}}}"#
        ))
    }

    #[test]
    fn a_code_gives_the_settings_it_carries() {
        let c = parse(&code(r#","organizationName":"Eksempel Altaner A/S""#)).unwrap();
        assert_eq!(c.url, "https://e-conomic.omnie.dk");
        assert_eq!(c.organization_id, "7c1e2f4a-0000-4000-8000-000000000001");
        assert_eq!(c.token, TOKEN);
        assert_eq!(c.organization_name.as_deref(), Some("Eksempel Altaner A/S"));
        // Copied with spaces or a line break around it, it is the same code.
        assert_eq!(parse(&format!("  {}\n", code(""))).unwrap().organization_name, None);
        // Its Debug output never shows the token.
        assert!(!format!("{c:?}").contains(TOKEN));
    }

    #[test]
    fn a_code_made_by_the_script_is_read() {
        // Made by scripts/connect-setup-code.ts from the invented token above, so the two never drift apart.
        let c = parse("omnie-connect-1.eyJ1cmwiOiJodHRwczovL2UtY29ub21pYy5vbW5pZS5kayIsIm9yZ2FuaXphdGlvbklkIjoiN2MxZTJmNGEtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAxIiwidG9rZW4iOiJpbnZlbnRlZC10b2tlbi0wMTIzNDU2Nzg5YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoiLCJvcmdhbml6YXRpb25OYW1lIjoiRWtzZW1wZWwgQWx0YW5lciBBL1MifQ").unwrap();
        assert_eq!(c.token, TOKEN);
        assert_eq!(c.organization_name.as_deref(), Some("Eksempel Altaner A/S"));
    }

    #[test]
    fn a_code_with_an_organization_s_own_token_is_read() {
        // Omnie Connect's per-organization token: `omnie-pt-` and 32 random bytes in base64url (invented here).
        let own = "omnie-pt-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        let c = parse(&encode(&format!(
            r#"{{"url":"https://e-conomic.omnie.dk","organizationId":"7c1e2f4a-0000-4000-8000-000000000001","token":"{own}"}}"#
        )))
        .unwrap();
        assert_eq!(c.token, own);
    }

    #[test]
    fn anything_else_is_refused_as_not_a_code() {
        for bad in [
            String::new(),
            "omnie-connect-1.".into(),
            "omnie-connect-2.eyJ9".into(),
            code("").replace("omnie-connect-1.", "omnie-connect-1.!"),
            encode(
                r#"{"url":"http://e-conomic.omnie.dk","organizationId":"7c1e2f4a-0000-4000-8000-000000000001","token":"invented-token-0123456789abcdefghijklmnopqrstuvwxyz"}"#,
            ),
            encode(
                r#"{"url":"https://e-conomic.omnie.dk","organizationId":"not-a-uuid","token":"invented-token-0123456789abcdefghijklmnopqrstuvwxyz"}"#,
            ),
            encode(
                r#"{"url":"https://e-conomic.omnie.dk","organizationId":"7c1e2f4a-0000-4000-8000-000000000001","token":"short"}"#,
            ),
            code(r#","extra":1"#),
            "x".repeat(MAX_CODE + 1),
        ] {
            assert_eq!(parse(&bad), Err("setup-code-invalid"), "{bad}");
        }
    }

    #[test]
    fn the_settings_are_written_as_connect_reads_them_the_token_for_its_owner_only() {
        let dir = folder("write");
        let c = parse(&code("")).unwrap();
        write(&dir, &c, false).unwrap();
        let read = omnie_connect::config::LiveConfig::load(&dir).unwrap();
        assert_eq!(
            (read.url.as_str(), read.organization_id.as_str(), read.token.as_str()),
            (c.url.as_str(), c.organization_id.as_str(), TOKEN)
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(dir.join("connect-token")).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        // Settings already there are replaced only when asked.
        assert_eq!(write(&dir, &c, false), Err("setup-exists"));
        write(&dir, &c, true).unwrap();
        assert!(!dir.join("connect-token.tmp").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    fn folder(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("omnie-setup-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn other_code() -> SetupCode {
        SetupCode {
            url: "https://other.omnie.dk".into(),
            organization_id: "7c1e2f4a-0000-4000-8000-000000000002".into(),
            token: format!("{TOKEN}-new"),
            organization_name: None,
        }
    }

    #[test]
    fn a_failed_replace_leaves_the_old_pair_never_a_mix_nor_a_temp_file() {
        let dir = folder("pair");
        let old = parse(&code("")).unwrap();
        write(&dir, &old, false).unwrap();
        // connect.json's temp can't be made: the old pair stays, and the token staged before it is gone.
        fs::create_dir(dir.join("connect.json.tmp")).unwrap();
        assert_eq!(write(&dir, &other_code(), true), Err("setup-not-written"));
        let read = omnie_connect::config::LiveConfig::load(&dir).unwrap();
        assert_eq!((read.url.as_str(), read.token.as_str()), (old.url.as_str(), TOKEN));
        assert!(!dir.join("connect-token.tmp").exists());
        fs::remove_dir(dir.join("connect.json.tmp")).unwrap();
        // connect.json can't be removed: the folder holds no token beside the old address.
        fs::remove_file(dir.join("connect.json")).unwrap();
        fs::create_dir_all(dir.join("connect.json").join("in-the-way")).unwrap();
        assert_eq!(write(&dir, &other_code(), true), Err("setup-not-written"));
        assert!(fs::symlink_metadata(dir.join("connect-token")).is_err());
        assert!(!dir.join("connect-token.tmp").exists() && !dir.join("connect.json.tmp").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_link_left_in_the_folder_is_never_followed_and_counts_as_set_up() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let dir = folder("link");
        let target = folder("link-target");
        fs::create_dir_all(&target).unwrap();
        fs::create_dir_all(&dir).unwrap();
        // A link that points nowhere is something in the way: not "not set up".
        symlink(target.join("nothing"), dir.join("connect-token")).unwrap();
        assert!(configured(&dir));
        fs::remove_file(dir.join("connect-token")).unwrap();
        // A link at the temp file's path is removed, not written through.
        fs::write(target.join("victim"), "untouched").unwrap();
        symlink(target.join("victim"), dir.join("connect-token.tmp")).unwrap();
        // One that appears between that removal and the write isn't written through either.
        assert!(create_private(&dir.join("connect-token.tmp"), b"secret").is_err());
        assert_eq!(fs::read_to_string(target.join("victim")).unwrap(), "untouched");
        write(&dir, &parse(&code("")).unwrap(), false).unwrap();
        assert_eq!(fs::read_to_string(target.join("victim")).unwrap(), "untouched");
        for name in FILES {
            assert_eq!(
                fs::metadata(dir.join(name)).unwrap().permissions().mode() & 0o777,
                0o600,
                "{name}"
            );
        }
        fs::remove_dir_all(&dir).unwrap();
        fs::remove_dir_all(&target).unwrap();
        // A folder it makes is its user's alone.
        let made = folder("made").join("omnieproject");
        write(&made, &parse(&code("")).unwrap(), false).unwrap();
        assert_eq!(fs::metadata(&made).unwrap().permissions().mode() & 0o777, 0o700);
        fs::remove_dir_all(made.parent().unwrap()).unwrap();
    }

    #[test]
    fn the_person_is_shown_where_a_code_points_never_its_token() {
        let dir = folder("preview");
        let c = parse(&code(r#","organizationName":"Eksempel Altaner A/S""#)).unwrap();
        let shown = preview(&dir, &c);
        assert_eq!(
            shown,
            SetupPreview {
                host: "e-conomic.omnie.dk".into(),
                organization_id: "7c1e2f4a-0000-4000-8000-000000000001".into(),
                organization_name: Some("Eksempel Altaner A/S".into()),
                replaces: false,
            }
        );
        assert!(!serde_json::to_string(&shown).unwrap().contains(TOKEN));
        write(&dir, &c, false).unwrap();
        assert!(preview(&dir, &c).replaces);
        assert_eq!(host_of("http://localhost:8787/x"), "localhost:8787");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn plain_http_on_this_machine_is_for_debug_builds_only() {
        let local = encode(&format!(
            r#"{{"url":"http://localhost:8787","organizationId":"7c1e2f4a-0000-4000-8000-000000000001","token":"{TOKEN}"}}"#
        ));
        assert!(parse_for(&local, true).is_ok());
        assert_eq!(parse_for(&local, false), Err("setup-code-invalid"));
        assert!(parse_for(&code(""), false).is_ok());
        // Spaces around a code count toward its length too.
        assert_eq!(
            parse_for(&format!("{}{}", " ".repeat(MAX_CODE), code("")), true),
            Err("setup-code-invalid")
        );
    }

    #[test]
    fn the_name_kept_is_the_code_s_or_the_same_organization_s_never_the_last_one_s() {
        let named = parse(&code(r#","organizationName":"Ny A/S""#)).unwrap();
        let unnamed = parse(&code("")).unwrap();
        let id = unnamed.organization_id.as_str();
        assert_eq!(
            kept_name(&named, Some(id), Some("Gammel A/S")).as_deref(),
            Some("Ny A/S")
        );
        assert_eq!(
            kept_name(&unnamed, Some(id), Some("Gammel A/S")).as_deref(),
            Some("Gammel A/S")
        );
        assert_eq!(kept_name(&unnamed, Some("another"), Some("Gammel A/S")), None);
        assert_eq!(kept_name(&unnamed, None, Some("Gammel A/S")), None);
    }

    #[test]
    fn a_relative_folder_is_never_written() {
        assert_eq!(
            write(Path::new("relative"), &parse(&code("")).unwrap(), true),
            Err("setup-not-written")
        );
    }

    /// The audit of #62: a `connect.json` that is a FIFO names no organization, at once, never waited on.
    #[cfg(unix)]
    #[test]
    fn a_fifo_for_the_settings_names_no_organization_never_waited_on() {
        use crate::record_file::tests::{fifo, within};
        let dir = std::env::temp_dir().join(format!("omnie-setup-fifo-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        assert!(!configured(&dir), "nothing there yet");
        fifo(&dir.join("connect.json"));
        // Not taken for a missing file: the folder counts as set up (a setup never writes over it), and names no
        // organization.
        assert!(configured(&dir), "a FIFO there is something there");
        let at = dir.clone();
        assert_eq!(within(move || organization_in(&at)), None);
        fs::remove_dir_all(&dir).unwrap();
    }
}
