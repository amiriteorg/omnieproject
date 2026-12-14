//! Månedsafslutning, the monthly closes, on the desktop: Omnie's own figures for each project as they were when a month was
//! closed, and from e-conomic only a fingerprint (ADR-0002 decision 6). The owner's decision: kept on this computer only, like
//! Omnie's other records, in its own file beside the settings and readable by the user alone (mode 0600; on Windows, as
//! private as the user's own AppData folder). The rules are in `omnie_local::closes`, shared with the web build; this keeps
//! the file: bounded when read, written whole or not at all, one lock for each read and save, a save made from an older
//! revision of the file refused, and never a write that changes or drops a close already kept. It is never sent anywhere:
//! not to an AI model, not to e-conomic or Omnie Connect, and not over MCP. A test holds that the modules which send
//! things never name it.
//!
//! The fingerprints' key (`omnie_local::closes::FingerprintKey`, ADR-0002 decision 6) is kept apart from the closes' files, and
//! never in it: in the operating system's keychain on macOS and Windows, through `keyring-core` itself (the store the AI
//! provider keys use, not omnie-ai's helper, which serves provider keys and is a crate that sends). On Linux the store is the
//! kernel's keyutils, which forgets at a reboot, and every fingerprint made before would no longer compare: there, and where
//! no keychain can be opened, the key is kept in its own file, `closes.key` beside the settings (mode 0600, through
//! `write_private`). A keychain that is locked or refused makes no second key: the close says its fingerprints weren't made.
//! Where a keychain opened, the file is never read (the audit of #62): a file planted beside the settings is never the key. Where
//! the key is the file (Linux, a system with no keychain, and the web build), whoever can write the settings folder can put one
//! there; nothing here can tell it from the app's own.
//!
//! The key never leaves Rust (the audit of #62, item 1): it is made here from the operating system's random source (`ring`), and
//! each fingerprint's HMAC-SHA256 is made here (`closes_fingerprint`), over the same text the webview hashed before, so closes
//! made then still compare. The page is told the key's id alone (`closes_key_id`), which every fingerprint names anyway.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use keyring_core::api::CredentialStore;

use omnie_local::closes::*;
use tauri::State;

use crate::AppState;
use crate::record_file::read_bounded;
use crate::settings::write_private;

/// The folder the month files are kept in: the settings' own.
pub(crate) fn closes_dir(settings_path: &Path) -> PathBuf {
    settings_path.parent().map(Path::to_path_buf).unwrap_or_default()
}

/// A month's file (`closes-2026-11.json`) in that folder; none for anything but a month written YYYY-MM.
pub(crate) fn closes_path(dir: &Path, period: &str) -> Result<PathBuf, ClosesError> {
    file_name(period).map(|name| dir.join(name)).ok_or(ClosesError::Invalid)
}

/// The system clock, in seconds since 1970: what the desktop passes the shared rules as `now`.
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// A month's saved closes, its file at `path`; none (revision 0) when there is no file yet. A file larger than the limit is never
/// read, nor one holding another month's closes than `period`, which its name says, nor anything but a regular file.
pub(crate) fn load(path: &Path, period: &str) -> Result<Closes, ClosesError> {
    match read_bounded(path, MAX_BYTES) {
        Ok(Some(text)) => parse_month(&text, period),
        Ok(None) => Ok(Closes::default()),
        Err(_) => Err(ClosesError::Unreadable),
    }
}

/// Writes `next` in place of the file `current` was read from, whole or not at all: only where it keeps every close of
/// `current` as it was ([`follows`]), so no write of this app changes or drops one.
pub(crate) fn commit(path: &Path, current: &Closes, next: &Closes) -> Result<(), ClosesError> {
    follows(current, next)?;
    // Never a file that `load` would then refuse: the file saved before stays.
    let text = serialize(next)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|_| ClosesError::NotSaved)?;
    }
    let tmp = path.with_extension("json.tmp");
    write_private(&tmp, text.as_bytes()).map_err(|_| ClosesError::NotSaved)?;
    fs::rename(&tmp, path).map_err(|_| {
        let _ = fs::remove_file(&tmp);
        ClosesError::NotSaved
    })
}

/// Adds a close, made from the revision `request.base` and stamped `now`: read, added and written under the lock the
/// caller holds. Not over a file that can't be read (it may hold closes the person would lose), and not from a revision
/// older than the file's.
pub(crate) fn save_at(path: &Path, request: SaveClose, now: u64) -> Result<Closes, ClosesError> {
    let current = load(path, &request.close.period)?;
    let next = save(current.clone(), request, now)?;
    commit(path, &current, &next)?;
    Ok(next)
}

// ---- the fingerprints' key

/// The keychain's service and account the key is kept under.
const KEYCHAIN_SERVICE: &str = "dk.omnie.project";
const KEYCHAIN_ACCOUNT: &str = "closes-fingerprint-key";

pub(crate) fn key_path(settings_path: &Path) -> PathBuf {
    settings_path.with_file_name(KEY_FILE)
}

/// Why the keychain can't say: there is none to keep the key in (only where no store opens: the file is used), it is locked or
/// refused, or failed at run time (nothing is made), or what it holds can't be read (left as it is).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum VaultError {
    NoVault,
    Refused,
    Unreadable,
}

/// Where the key is kept first: the keychain in the app, a stand-in in tests.
pub(crate) trait KeyVault: Send + Sync {
    /// The text kept, or none.
    fn get(&self) -> Result<Option<String>, VaultError>;
    fn set(&self, text: &str) -> Result<(), VaultError>;
}

/// The operating system's keychain, one entry. Its errors are reduced to a code at once: some carry the stored bytes.
struct OsKeychain(keyring_core::Entry);

/// A keychain error at run time is the keychain refusing (locked, an unlock cancelled, access refused, "interaction not
/// allowed": the stores say PlatformFailure for most of them), never "there is no keychain", which only a store that can't be
/// opened is (`os_vault`). So a refusal never falls back to the file or makes a second key (the review of #50), as omnie-ai's
/// `keychain_error` reads every other error as the keychain being unavailable.
fn vault_error(error: &keyring_core::Error) -> VaultError {
    use keyring_core::Error;
    match error {
        Error::BadEncoding(_) | Error::BadDataFormat(..) | Error::TooLong(..) => VaultError::Unreadable,
        _ => VaultError::Refused,
    }
}

impl KeyVault for OsKeychain {
    fn get(&self) -> Result<Option<String>, VaultError> {
        match self.0.get_password() {
            Ok(text) => Ok(Some(text)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(e) => Err(vault_error(&e)),
        }
    }

    fn set(&self, text: &str) -> Result<(), VaultError> {
        self.0.set_password(text).map_err(|e| vault_error(&e))
    }
}

/// No keychain: everything is in the file.
struct NoKeychain;

impl KeyVault for NoKeychain {
    fn get(&self) -> Result<Option<String>, VaultError> {
        Err(VaultError::NoVault)
    }

    fn set(&self, _text: &str) -> Result<(), VaultError> {
        Err(VaultError::NoVault)
    }
}

#[cfg(target_os = "macos")]
fn platform_store() -> Option<Arc<CredentialStore>> {
    let store: Arc<CredentialStore> = apple_native_keyring_store::keychain::Store::new().ok()?;
    Some(store)
}

#[cfg(target_os = "windows")]
fn platform_store() -> Option<Arc<CredentialStore>> {
    let store: Arc<CredentialStore> = windows_native_keyring_store::Store::new().ok()?;
    Some(store)
}

/// Linux's keyutils forgets at a reboot, and other systems have no store: the file.
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn platform_store() -> Option<Arc<CredentialStore>> {
    None
}

/// This computer's keychain, or none.
fn os_vault() -> Box<dyn KeyVault> {
    platform_store()
        .and_then(|store| keyring_core::Entry::new_in_store(&store, KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT).ok())
        .map_or_else(
            || Box::new(NoKeychain) as Box<dyn KeyVault>,
            |entry| Box::new(OsKeychain(entry)),
        )
}

/// The key's file, bounded when read and only a regular file; none where there is none.
fn load_key_file(path: &Path) -> Result<Option<FingerprintKey>, ClosesError> {
    match read_bounded(path, KEY_MAX_BYTES) {
        Ok(Some(text)) => parse_key(&text).map(Some),
        Ok(None) => Ok(None),
        Err(_) => Err(ClosesError::KeyUnreadable),
    }
}

/// Takes away the temporary files [`keep_key_file`] makes beside the key's file (`closes.key.<pid>.<nanos>.tmp`) that a crash
/// between the write and the link left behind (the audit of #62). Only names of exactly that form; under the closes' lock, so
/// none of this process's own is in use. Another copy of the app's, taken away between its write and its link, makes that copy's
/// link fail, and it keeps the key in the file made new where none is, as on a filesystem without links.
fn sweep_key_temps(path: &Path) {
    let (Some(dir), Some(name)) = (path.parent(), path.file_name().and_then(|n| n.to_str())) else {
        return;
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    for entry in entries.flatten() {
        let file = entry.file_name();
        let Some(rest) = file
            .to_str()
            .and_then(|f| f.strip_prefix(name)?.strip_prefix('.')?.strip_suffix(".tmp"))
        else {
            continue;
        };
        if rest
            .split_once('.')
            .is_some_and(|(pid, nanos)| digits(pid) && digits(nanos))
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Keeps the key in its own file only where none is, and answers with the key kept there. Written whole (0600) to a temporary
/// file of this process's own, then linked to the key's name, which fails where a file is there already: another copy of the app
/// made its key first (there is no single-instance lock), and that one is read and used. Never a replace (the review of #50).
fn write_key_file(path: &Path, key: &FingerprintKey) -> Result<FingerprintKey, ClosesError> {
    keep_key_file(path, key, write_private, |from, to| fs::hard_link(from, to))
}

/// [`write_key_file`], its writing and linking given, so a test can stand in for a disk that fails or a filesystem without links.
fn keep_key_file(
    path: &Path,
    key: &FingerprintKey,
    write: impl Fn(&Path, &[u8]) -> std::io::Result<()>,
    link: impl Fn(&Path, &Path) -> std::io::Result<()>,
) -> Result<FingerprintKey, ClosesError> {
    let text = serialize_key(key)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|_| ClosesError::NotSaved)?;
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos());
    let tmp = path.with_extension(format!("key.{}.{nanos}.tmp", std::process::id()));
    // The temporary file goes on every path, a write that fails part way too: no part of the key is left in it.
    if write(&tmp, text.as_bytes()).is_err() {
        let _ = fs::remove_file(&tmp);
        return Err(ClosesError::NotSaved);
    }
    let linked = link(&tmp, path);
    let _ = fs::remove_file(&tmp);
    match linked {
        Ok(()) => Ok(key.clone()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            load_key_file(path)?.ok_or(ClosesError::KeyUnreadable)
        }
        // A filesystem without hard links (FAT, exFAT, some network shares): the key's file made new where none is, then written
        // and synced. Another copy reading it half-written finds it unreadable, a refusal, never a reason for a second key (the
        // third review of #50).
        Err(_) => match create_new_private(path, text.as_bytes()) {
            Ok(()) => Ok(key.clone()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                load_key_file(path)?.ok_or(ClosesError::KeyUnreadable)
            }
            Err(_) => Err(ClosesError::NotSaved),
        },
    }
}

/// A file made new at `path` where none is (never through one that is), readable by the user alone (0600), written and synced; a
/// write that fails takes away what it made.
fn create_new_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    let written = file.write_all(bytes).and_then(|()| file.sync_all());
    if written.is_err() {
        let _ = fs::remove_file(path);
    }
    written
}

/// The key kept on this computer: the keychain's, or the file's only where there is no keychain (never where one opened, the
/// audit of #62). `closes-key-missing` where there is none, `closes-key-unavailable` where the keychain is locked or refused.
pub(crate) fn find_key(vault: &dyn KeyVault, path: &Path) -> Result<FingerprintKey, ClosesError> {
    match vault.get() {
        Ok(Some(text)) => parse_key(&text),
        Ok(None) => Err(ClosesError::KeyMissing),
        Err(VaultError::NoVault) => load_key_file(path)?.ok_or(ClosesError::KeyMissing),
        Err(VaultError::Refused) => Err(ClosesError::KeyUnavailable),
        Err(VaultError::Unreadable) => Err(ClosesError::KeyUnreadable),
    }
}

/// The key kept, or, where there is none, the one offered ([`new_key`]), kept now: in the keychain, or in the file where there is
/// no keychain. Never replaces one kept, never makes a second while the keychain is locked or refused.
pub(crate) fn create_key(
    vault: &dyn KeyVault,
    path: &Path,
    offered: FingerprintKey,
) -> Result<FingerprintKey, ClosesError> {
    sweep_key_temps(path);
    match find_key(vault, path) {
        Err(ClosesError::KeyMissing) => {}
        found => return found,
    }
    let (key, _) = keep_key(None, offered)?;
    match vault.set(&serialize_key(&key)?) {
        // Read back, and what is kept is used: another copy of the app may have kept its key in the same moment, and the keychain
        // has no "only where none is"; both then use the one that stayed (the review of #50).
        Ok(()) => find_key(vault, path),
        Err(VaultError::NoVault) => write_key_file(path, &key),
        Err(VaultError::Refused) => Err(ClosesError::KeyUnavailable),
        Err(VaultError::Unreadable) => Err(ClosesError::NotSaved),
    }
}

/// A new key from the operating system's random source: 32 bytes, and 8 for its id, which names it in each fingerprint and is
/// never derived from it (as the webview made one before).
fn new_key() -> Result<FingerprintKey, ClosesError> {
    use ring::rand::{SecureRandom, SystemRandom};
    let random = SystemRandom::new();
    let mut key = [0u8; 32];
    let mut id = [0u8; 8];
    random.fill(&mut key).map_err(|_| ClosesError::KeyUnavailable)?;
    random.fill(&mut id).map_err(|_| ClosesError::KeyUnavailable)?;
    Ok(FingerprintKey {
        id: hex(&id),
        key: hex(&key),
    })
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The most values a fingerprint is made of: a project's cost types, its total and its invoicing come to a few dozen.
const MAX_VALUES: usize = 10_000;
/// The longest value, currency or the like taken: far past a cost type's number and an exact amount.
const MAX_VALUE_CHARS: usize = 512;

/// The text a fingerprint's MAC is over, the webview's `fingerprintText` byte for byte: JSON of `omnie-close-fingerprint/<version>`,
/// the month, the currency and the values, as `JSON.stringify` writes strings. Refused (`closes-invalid`) where the month isn't
/// one or the rest is past what a read of e-conomic gives.
pub(crate) fn fingerprint_text(
    period: &str,
    currency: &str,
    values: &[String],
    version: u32,
) -> Result<String, ClosesError> {
    let fine = |text: &str| !text.is_empty() && text.len() <= MAX_VALUE_CHARS;
    if file_name(period).is_none()
        || !fine(currency)
        || version == 0
        || values.len() > MAX_VALUES
        || !values.iter().all(|v| v.len() <= MAX_VALUE_CHARS)
    {
        return Err(ClosesError::Invalid);
    }
    let tag = format!("omnie-close-fingerprint/{version}");
    let all: Vec<&str> = [tag.as_str(), period, currency]
        .into_iter()
        .chain(values.iter().map(String::as_str))
        .collect();
    serde_json::to_string(&all).map_err(|_| ClosesError::Invalid)
}

/// A fingerprint under `key`: its HMAC-SHA256 over [`fingerprint_text`], with the scheme, the key's id and how many values went in.
pub(crate) fn fingerprint_of(
    key: &FingerprintKey,
    period: &str,
    currency: &str,
    values: &[String],
    version: u32,
) -> Result<Fingerprint, ClosesError> {
    let text = fingerprint_text(period, currency, values, version)?;
    let bytes: Vec<u8> = (0..key.key.len())
        .step_by(2)
        .map(|i| key.key.get(i..i + 2).and_then(|b| u8::from_str_radix(b, 16).ok()))
        .collect::<Option<_>>()
        .ok_or(ClosesError::KeyUnreadable)?;
    let mac = ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &bytes), text.as_bytes());
    Ok(Fingerprint {
        scheme: SCHEME.to_owned(),
        key_id: key.id.clone(),
        mac: hex(mac.as_ref()),
        count: values.len() as u64,
    })
}

/// What the closes' lock holds (`AppState::closes_lock`): the key as last read, or none.
pub(crate) type HeldKey = Option<FingerprintKey>;

/// The id of the key kept on this computer; with `create`, the key is made where there is none (the first close), never a
/// second. Without it, `closes-key-missing` where there is none: a recheck never makes one. (The command keeps the key it reads.)
#[cfg(test)]
pub(crate) fn key_id(vault: &dyn KeyVault, path: &Path, create: bool) -> Result<String, ClosesError> {
    key_now(vault, path, create).map(|key| key.id)
}

/// The key kept on this computer, read now; with `create`, made first where there is none, never a second.
fn key_now(vault: &dyn KeyVault, path: &Path, create: bool) -> Result<FingerprintKey, ClosesError> {
    if create {
        create_key(vault, path, new_key()?)
    } else {
        find_key(vault, path)
    }
}

/// A fingerprint now, under the key kept on this computer; none is made here (`closes-key-missing`). Under `held`, the key as
/// last read, where there is one: a close asks [`key_id`] first, which reads it, and then one fingerprint for each project, so the
/// keychain is read once a close, not once a project (a keychain that asks each time would ask for each: the review of #70).
pub(crate) fn fingerprint_now(
    vault: &dyn KeyVault,
    path: &Path,
    held: &mut Option<FingerprintKey>,
    period: &str,
    currency: &str,
    values: &[String],
    version: u32,
) -> Result<Fingerprint, ClosesError> {
    let key = match held.take() {
        Some(key) => key,
        None => find_key(vault, path)?,
    };
    let made = fingerprint_of(&key, period, currency, values, version);
    *held = Some(key);
    made
}

/// The id of the fingerprints' key, made first with `create` (closing a month) where there is none; never the key. Off the async
/// workers: the keychain may wait for the person to allow it.
#[tauri::command]
pub(crate) async fn closes_key_id(state: State<'_, AppState>, create: bool) -> Result<String, String> {
    let mut held = state.closes_lock.lock().await;
    // Read again at each close and recheck: the key held before is let go first, so one no longer kept is never used.
    *held = None;
    let path = state.closes_key_path.clone();
    let key = tauri::async_runtime::spawn_blocking(move || key_now(os_vault().as_ref(), &path, create))
        .await
        .map_err(|_| ClosesError::KeyUnavailable.code().to_owned())?
        .map_err(|e| e.code().to_owned())?;
    let id = key.id.clone();
    *held = Some(key);
    Ok(id)
}

/// A fingerprint of e-conomic's values for a month (the page chooses them by the calculation's `version`), made here under the
/// key kept on this computer: the scheme, the key's id, the MAC and the count, never the key.
#[tauri::command]
pub(crate) async fn closes_fingerprint(
    state: State<'_, AppState>,
    period: String,
    currency: String,
    values: Vec<String>,
    version: u32,
) -> Result<Fingerprint, String> {
    let mut held = state.closes_lock.lock().await;
    let path = state.closes_key_path.clone();
    let mut key = held.take();
    let (made, key) = tauri::async_runtime::spawn_blocking(move || {
        let made = fingerprint_now(
            os_vault().as_ref(),
            &path,
            &mut key,
            &period,
            &currency,
            &values,
            version,
        );
        (made, key)
    })
    .await
    .map_err(|_| ClosesError::KeyUnavailable.code().to_owned())?;
    *held = key;
    made.map_err(|e| e.code().to_owned())
}

/// One month's closes (`closes-2026-11.json`): its close and its restatements; none, revision 0, where it has no file.
#[tauri::command]
pub(crate) async fn closes(state: State<'_, AppState>, period: String) -> Result<Closes, String> {
    let _held = state.closes_lock.lock().await;
    closes_path(&state.closes_dir, &period)
        .and_then(|path| load(&path, &period))
        .map_err(|e| e.code().to_owned())
}

/// Closes a month (or closes it again, as a restatement) as the webview sends it, and answers with every close as saved.
#[tauri::command]
pub(crate) async fn closes_save(state: State<'_, AppState>, close: NewClose, base: u64) -> Result<Closes, String> {
    let _held = state.closes_lock.lock().await;
    // The file of the close's month.
    closes_path(&state.closes_dir, &close.period)
        .and_then(|path| save_at(&path, SaveClose { close, base }, now()))
        .map_err(|e| e.code().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2026-12-13T10:40:12Z.
    const NOW: u64 = 1_797_158_412;

    /// A keychain in memory, or one that is locked, or none; `racer`: another copy of the app keeps its key right after this one's.
    struct TestVault {
        kept: std::sync::Mutex<Option<String>>,
        fails: Option<VaultError>,
        racer: Option<String>,
        reads: std::sync::atomic::AtomicUsize,
    }

    impl KeyVault for TestVault {
        fn get(&self) -> Result<Option<String>, VaultError> {
            self.reads.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            match self.fails {
                Some(e) => Err(e),
                None => Ok(self.kept.lock().unwrap().clone()),
            }
        }
        fn set(&self, text: &str) -> Result<(), VaultError> {
            match self.fails {
                Some(e) => Err(e),
                None => {
                    *self.kept.lock().unwrap() = Some(self.racer.clone().unwrap_or_else(|| text.to_owned()));
                    Ok(())
                }
            }
        }
    }

    fn vault(fails: Option<VaultError>) -> TestVault {
        TestVault {
            kept: std::sync::Mutex::new(None),
            fails,
            racer: None,
            reads: Default::default(),
        }
    }

    /// The third review of #50: a write that fails part way (a full disk) leaves no temporary file with part of the key in it.
    #[test]
    fn a_write_that_fails_leaves_no_temporary_file() {
        let path = scratch("key-full").with_file_name(KEY_FILE);
        let full_disk = |at: &Path, bytes: &[u8]| {
            fs::write(at, bytes.get(..8).unwrap_or_default())?;
            Err(std::io::Error::other("no space left"))
        };
        let k = key("a1b2c3d4e5f60718", "11");
        assert_eq!(
            keep_key_file(&path, &k, full_disk, |from, to| fs::hard_link(from, to)),
            Err(ClosesError::NotSaved)
        );
        let left: Vec<_> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert!(left.is_empty(), "nothing left behind: {left:?}");
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The fourth review of #50: with no hard links, a key file left half-written by a crash is unreadable, for this save and every
    /// later one: refused, never replaced and never a second key; the person may move it aside (it was never used).
    #[test]
    fn with_no_hard_links_a_half_written_key_file_is_unreadable_and_left() {
        let path = scratch("key-half").with_file_name(KEY_FILE);
        fs::write(&path, r#"{"id":"a1b2c3d4e5f6"#).unwrap();
        let no_links = |_: &Path, _: &Path| Err(std::io::Error::from(std::io::ErrorKind::Unsupported));
        let k = key("0f1e2d3c4b5a6978", "22");
        assert_eq!(
            keep_key_file(&path, &k, write_private, no_links),
            Err(ClosesError::KeyUnreadable)
        );
        assert_eq!(
            create_key(&vault(Some(VaultError::NoVault)), &path, k),
            Err(ClosesError::KeyUnreadable)
        );
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            r#"{"id":"a1b2c3d4e5f6"#,
            "left as it is"
        );
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The third review of #50: on a filesystem without hard links (FAT, exFAT, some network shares, where a system with no
    /// keychain may keep its settings) the link fails as unsupported; the key is still kept, in the file made new where none is.
    #[cfg(unix)]
    #[test]
    fn with_no_hard_links_the_key_is_still_kept_where_none_is() {
        use std::os::unix::fs::PermissionsExt;
        let path = scratch("key-nolinks").with_file_name(KEY_FILE);
        let no_links = |_: &Path, _: &Path| Err(std::io::Error::from(std::io::ErrorKind::Unsupported));
        let k = key("a1b2c3d4e5f60718", "11");
        assert_eq!(keep_key_file(&path, &k, write_private, no_links), Ok(k.clone()));
        assert_eq!(load_key_file(&path), Ok(Some(k.clone())));
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        // Where another copy's is there already, that one is used, never replaced.
        let other = key("0f1e2d3c4b5a6978", "22");
        assert_eq!(keep_key_file(&path, &other, write_private, no_links), Ok(k));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The review of #50: two copies of the app may both find no key and both make one. The first kept wins: the file is made
    /// only where none is (a link, never a replace), and the keychain's is read back after keeping, so both use the same key.
    #[test]
    fn two_copies_of_the_app_making_a_key_at_once_both_use_the_one_kept() {
        let path = scratch("key-race").with_file_name(KEY_FILE);
        let first = key("a1b2c3d4e5f60718", "11");
        let mine = key("0f1e2d3c4b5a6978", "22");
        // The other copy's key is in the file already when this one writes its own.
        fs::write(&path, serialize_key(&first).unwrap()).unwrap();
        // Compared whole, its bytes too: a Debug text hides the key and would pass a key of the same id with other bytes.
        assert_eq!(
            write_key_file(&path, &mine),
            Ok(first.clone()),
            "the other's key is used"
        );
        assert_eq!(
            parse_key(&fs::read_to_string(&path).unwrap()),
            Ok(first.clone()),
            "never replaced"
        );
        // The keychain: the other copy's key landed after this one's.
        let racing = TestVault {
            kept: std::sync::Mutex::new(None),
            fails: None,
            racer: Some(serialize_key(&first).unwrap()),
            reads: Default::default(),
        };
        assert_eq!(create_key(&racing, &path.with_file_name("none.key"), mine), Ok(first));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The known answer closes.test.ts checks too (`KNOWN`): the webview's fingerprint for this key and these values, byte for
    /// byte, so closes made before the key moved into Rust still compare. Invented key and figures.
    #[test]
    fn the_fingerprint_is_the_webviews_byte_for_byte() {
        let values: Vec<String> = [
            "cost-type:10=412500.5",
            "cost-type:20=98000",
            "cost-type:=1250",
            "total=511750.5",
            "invoiced=650000",
            "invoices=3",
        ]
        .map(String::from)
        .to_vec();
        let got = fingerprint_of(&key("a1b2c3d4e5f60718", "11"), "2026-11", "DKK", &values, 1).unwrap();
        assert_eq!(
            got,
            Fingerprint {
                scheme: SCHEME.into(),
                key_id: "a1b2c3d4e5f60718".into(),
                mac: "d23848c56db418bdf3c03e0164b5740c264fedb484111d3ec6d7e014095c5474".into(),
                count: 6,
            }
        );
        assert!(got.is_keyed());
        // Another version, month or key is another MAC.
        let other = |k: &FingerprintKey, period: &str, version: u32| {
            fingerprint_of(k, period, "DKK", &values, version).unwrap().mac
        };
        assert_ne!(other(&key("a1b2c3d4e5f60718", "11"), "2026-11", 2), got.mac);
        assert_ne!(other(&key("a1b2c3d4e5f60718", "11"), "2026-10", 1), got.mac);
        assert_ne!(other(&key("a1b2c3d4e5f60718", "22"), "2026-11", 1), got.mac);
    }

    /// The text the MAC is over is the webview's `fingerprintText`: JSON of the version's tag, the month, the currency and the
    /// values, as `JSON.stringify` writes it (escapes included).
    #[test]
    fn the_text_is_what_json_stringify_writes() {
        let values = vec!["a\"b\\c\u{1}\n".to_owned(), "æøå €".to_owned()];
        assert_eq!(
            fingerprint_text("2026-11", "DKK", &values, 1).unwrap(),
            r#"["omnie-close-fingerprint/1","2026-11","DKK","a\"b\\c\u0001\n","æøå €"]"#
        );
        // What isn't a month, or is far past what a read gives, is refused, never fingerprinted.
        assert_eq!(
            fingerprint_text("2026-13", "DKK", &values, 1),
            Err(ClosesError::Invalid)
        );
        assert_eq!(fingerprint_text("2026-11", "", &values, 1), Err(ClosesError::Invalid));
        assert_eq!(
            fingerprint_text("2026-11", "DKK", &vec!["1".to_owned(); MAX_VALUES + 1], 1),
            Err(ClosesError::Invalid)
        );
        assert_eq!(
            fingerprint_text("2026-11", "DKK", &values, 0),
            Err(ClosesError::Invalid)
        );
    }

    /// The review of #62, item 1: the key is made here, from the OS's random source, once: asked with `create`, the first time;
    /// the same key after, and none made by a look without `create`. The page gets its id, never the key.
    #[test]
    fn the_key_is_made_in_rust_once_and_only_when_asked() {
        let path = scratch("key-rust").with_file_name(KEY_FILE);
        let v = vault(None);
        assert_eq!(
            key_id(&v, &path, false),
            Err(ClosesError::KeyMissing),
            "a look makes none"
        );
        assert_eq!(v.kept.lock().unwrap().clone(), None);
        let id = key_id(&v, &path, true).unwrap();
        let kept = parse_key(&v.kept.lock().unwrap().clone().unwrap()).unwrap();
        assert_eq!(kept.id, id);
        assert!(is_key_id(&id) && kept.key.len() == 64 && kept.key != "0".repeat(64));
        assert_eq!(key_id(&v, &path, true), Ok(id.clone()), "made once");
        assert_eq!(key_id(&v, &path, false), Ok(id.clone()));
        // A fingerprint now is under that key, and is what the key gives.
        let values = vec!["total=1".to_owned()];
        let made = fingerprint_now(&v, &path, &mut None, "2026-11", "DKK", &values, 1).unwrap();
        assert_eq!(made, fingerprint_of(&kept, "2026-11", "DKK", &values, 1).unwrap());
        // Two installations: two keys.
        let w = vault(None);
        assert_ne!(key_id(&w, &path, true).unwrap(), id);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The review of #70: a close's fingerprints, one for each project, read the keychain once, not once a project (a keychain
    /// that asks each time would ask for each); with no key held, the first reads it and holds it. None is held after a failure.
    #[test]
    fn a_close_reads_the_keychain_once_not_once_a_project() {
        use std::sync::atomic::Ordering::Relaxed;
        let path = scratch("key-once").with_file_name(KEY_FILE);
        let v = vault(None);
        let mut held = None;
        assert_eq!(
            fingerprint_now(&v, &path, &mut held, "2026-11", "DKK", &[], 1),
            Err(ClosesError::KeyMissing)
        );
        assert_eq!(held, None);
        let key = key_now(&v, &path, true).unwrap();
        let reads = v.reads.load(Relaxed);
        let mut held = Some(key.clone());
        for n in 0..5 {
            let values = vec![format!("total={n}")];
            assert_eq!(
                fingerprint_now(&v, &path, &mut held, "2026-11", "DKK", &values, 1),
                fingerprint_of(&key, "2026-11", "DKK", &values, 1)
            );
        }
        assert_eq!(v.reads.load(Relaxed), reads, "the key held is used");
        assert_eq!(held.as_ref(), Some(&key));
        let mut none = None;
        let values = vec!["total=1".to_owned()];
        fingerprint_now(&v, &path, &mut none, "2026-11", "DKK", &values, 1).unwrap();
        fingerprint_now(&v, &path, &mut none, "2026-11", "DKK", &values, 1).unwrap();
        assert_eq!(v.reads.load(Relaxed), reads + 1, "read once, then held");
        assert_eq!(none, Some(key));
        fs::remove_dir_all(path.parent().unwrap()).ok();
    }

    /// Without a key a fingerprint is never made (a recheck says it can't compare), and a keychain that refuses or holds what
    /// can't be read gives the codes it gave before.
    #[test]
    fn no_key_or_a_refusing_keychain_gives_the_codes_it_gave() {
        let path = scratch("key-codes").with_file_name(KEY_FILE);
        let values = vec!["total=1".to_owned()];
        assert_eq!(
            fingerprint_now(&vault(None), &path, &mut None, "2026-11", "DKK", &values, 1),
            Err(ClosesError::KeyMissing)
        );
        for (fails, code) in [
            (VaultError::Refused, "closes-key-unavailable"),
            (VaultError::Unreadable, "closes-key-unreadable"),
        ] {
            let v = vault(Some(fails));
            for create in [false, true] {
                assert_eq!(
                    key_id(&v, &path, create).map_err(ClosesError::code),
                    Err(code),
                    "{fails:?} {create}"
                );
            }
            assert_eq!(
                fingerprint_now(&v, &path, &mut None, "2026-11", "DKK", &values, 1).map_err(ClosesError::code),
                Err(code)
            );
        }
        assert!(!path.exists(), "no key in a file where a keychain refuses");
        // Where there is no keychain, the file: made once, then used.
        let none = vault(Some(VaultError::NoVault));
        let id = key_id(&none, &path, true).unwrap();
        assert_eq!(key_id(&none, &path, false), Ok(id));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    fn key(id: &str, byte: &str) -> FingerprintKey {
        FingerprintKey {
            id: id.into(),
            key: byte.repeat(32),
        }
    }

    #[test]
    fn the_key_is_kept_in_the_keychain_never_in_closes_json_and_never_replaced() {
        let path = scratch("key-keychain").with_file_name(KEY_FILE);
        let v = vault(None);
        assert_eq!(find_key(&v, &path), Err(ClosesError::KeyMissing));
        let a = create_key(&v, &path, key("a1b2c3d4e5f60718", "11")).unwrap();
        assert_eq!(find_key(&v, &path), Ok(a.clone()));
        // Offered again (another window): the one kept stays.
        assert_eq!(create_key(&v, &path, key("0f1e2d3c4b5a6978", "22")), Ok(a));
        assert!(!path.exists(), "no file where the keychain keeps it");
        assert!(
            !path.with_file_name("closes-2026-11.json").exists(),
            "nor anything in a month's file"
        );
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn with_no_keychain_the_key_is_its_own_file_readable_by_the_user_alone() {
        use std::os::unix::fs::PermissionsExt;
        let path = scratch("key-file").with_file_name(KEY_FILE);
        let v = vault(Some(VaultError::NoVault));
        let a = create_key(&v, &path, key("a1b2c3d4e5f60718", "11")).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(find_key(&v, &path), Ok(a.clone()));
        assert_eq!(create_key(&v, &path, key("0f1e2d3c4b5a6978", "22")), Ok(a));
        assert!(!path.with_extension("key.tmp").exists());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The audit of #62, item 2: where a keychain opened, `closes.key` is never read, so a file planted beside the settings is
    /// never the key. A keychain with no entry has no key yet: the close makes one in the keychain, and the file is left as it is.
    #[test]
    fn where_a_keychain_opened_a_key_file_is_never_read() {
        let path = scratch("key-planted").with_file_name(KEY_FILE);
        let planted = key("a1b2c3d4e5f60718", "11");
        fs::write(&path, serialize_key(&planted).unwrap()).unwrap();
        let v = vault(None);
        assert_eq!(find_key(&v, &path), Err(ClosesError::KeyMissing));
        let mine = key("0f1e2d3c4b5a6978", "22");
        assert_eq!(create_key(&v, &path, mine.clone()), Ok(mine.clone()));
        assert_eq!(v.kept.lock().unwrap().clone(), Some(serialize_key(&mine).unwrap()));
        assert_eq!(find_key(&v, &path), Ok(mine));
        assert_eq!(
            parse_key(&fs::read_to_string(&path).unwrap()),
            Ok(planted.clone()),
            "left as it is"
        );
        // Where there is no keychain, the file is the key.
        assert_eq!(find_key(&vault(Some(VaultError::NoVault)), &path), Ok(planted));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The audit of #62, item 3: a crash between the key's temporary file and its link leaves `closes.key.<pid>.<nanos>.tmp`.
    /// It is taken away before a key is made, and nothing else in the folder is.
    #[test]
    fn a_temporary_key_file_left_by_a_crash_is_taken_away_before_a_key_is_made() {
        let path = scratch("key-sweep").with_file_name(KEY_FILE);
        let dir = path.parent().unwrap().to_path_buf();
        let left = dir.join("closes.key.4242.123456789.tmp");
        fs::write(&left, r#"{"id":"a1b2c3d4e5f6"#).unwrap();
        let others = [
            "closes.key.4242.tmp",
            "closes.key.x.1.tmp",
            "closes.key.4242.123456789.tmp.bak",
            "closes.key..1.tmp",
            "other.key.4242.123456789.tmp",
            "closes-2026-11.json",
        ];
        for name in others {
            fs::write(dir.join(name), name).unwrap();
        }
        for v in [vault(Some(VaultError::NoVault)), vault(None)] {
            fs::write(&left, r#"{"id":"a1b2c3d4e5f6"#).unwrap();
            let _ = fs::remove_file(&path);
            assert!(create_key(&v, &path, key("0f1e2d3c4b5a6978", "22")).is_ok());
            assert!(!left.exists(), "the crash's temporary file is gone");
            for name in others {
                assert_eq!(fs::read_to_string(dir.join(name)).unwrap(), name, "{name} is left");
            }
        }
        fs::remove_dir_all(dir).unwrap();
    }

    /// The audit of #62, item 4: a month's file or the key's file that is a FIFO, or a symlink to a device or a folder, is refused
    /// at once (closes-unreadable, closes-key-unreadable), never waited on or read without end. A symlink to a file is read.
    #[cfg(unix)]
    #[test]
    fn a_fifo_or_a_symlink_to_a_device_or_folder_is_refused_never_waited_on() {
        use crate::record_file::tests::{fifo, within};
        let path = scratch("special");
        let dir = path.parent().unwrap().to_path_buf();
        let key_file = dir.join(KEY_FILE);
        let link = |to: &Path, at: &Path| std::os::unix::fs::symlink(to, at).unwrap();
        type Make = Box<dyn Fn(&Path)>;
        let cases: [(&str, Make); 4] = [
            ("fifo", Box::new(fifo)),
            ("/dev/zero", Box::new(move |at| link(Path::new("/dev/zero"), at))),
            ("/dev/null", Box::new(move |at| link(Path::new("/dev/null"), at))),
            ("folder", Box::new(move |at| link(Path::new("/"), at))),
        ];
        for (case, make) in cases {
            make(&path);
            let at = path.clone();
            assert_eq!(
                within(move || load(&at, "2026-11")),
                Err(ClosesError::Unreadable),
                "{case}"
            );
            make(&key_file);
            let at = key_file.clone();
            assert_eq!(
                within(move || load_key_file(&at)),
                Err(ClosesError::KeyUnreadable),
                "{case}"
            );
            fs::remove_file(&path).unwrap();
            fs::remove_file(&key_file).unwrap();
        }
        // A symlink to a file is followed.
        let k = key("a1b2c3d4e5f60718", "11");
        fs::write(dir.join("real.key"), serialize_key(&k).unwrap()).unwrap();
        link(&dir.join("real.key"), &key_file);
        assert_eq!(load_key_file(&key_file), Ok(Some(k)));
        fs::remove_dir_all(dir).unwrap();
    }

    /// The review of #63: a symlink to a regular file outside the settings folder is followed and read, as a file there would
    /// be. Kept so: whoever can put a link in the folder can put the file itself there, and a folder kept elsewhere through a
    /// link still works. Where a keychain opened, the key's file isn't read at all.
    #[cfg(unix)]
    #[test]
    fn a_symlink_to_a_regular_file_outside_the_folder_is_followed() {
        let path = scratch("outside");
        let dir = path.parent().unwrap().to_path_buf();
        let elsewhere = scratch("outside-target").with_file_name("kept-elsewhere.json");
        let saved = save_at(&elsewhere, request("k1", "2026-11", None, 0), NOW).unwrap();
        std::os::unix::fs::symlink(&elsewhere, &path).unwrap();
        assert_eq!(load(&path, "2026-11"), Ok(saved));
        let k = key("a1b2c3d4e5f60718", "11");
        let key_elsewhere = elsewhere.with_file_name("kept-elsewhere.key");
        fs::write(&key_elsewhere, serialize_key(&k).unwrap()).unwrap();
        std::os::unix::fs::symlink(&key_elsewhere, dir.join(KEY_FILE)).unwrap();
        assert_eq!(find_key(&vault(Some(VaultError::NoVault)), &dir.join(KEY_FILE)), Ok(k));
        assert_eq!(
            find_key(&vault(None), &dir.join(KEY_FILE)),
            Err(ClosesError::KeyMissing)
        );
        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(elsewhere.parent().unwrap()).unwrap();
    }

    /// The review of #63: a month's file of exactly [`MAX_BYTES`] is read; the key's file one byte past [`KEY_MAX_BYTES`] is not
    /// (and one of exactly that is).
    #[test]
    fn a_file_of_exactly_the_limit_is_read_and_a_key_file_one_byte_past_it_is_not() {
        let path = scratch("exact");
        let saved = save_at(&path, request("k1", "2026-11", None, 0), NOW).unwrap();
        let mut text = fs::read_to_string(&path).unwrap();
        text.push_str(&" ".repeat(usize::try_from(MAX_BYTES).unwrap() - text.len()));
        fs::write(&path, &text).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().len(), MAX_BYTES, "the premise");
        assert_eq!(load(&path, "2026-11"), Ok(saved));
        let key_file = path.with_file_name(KEY_FILE);
        let k = key("a1b2c3d4e5f60718", "11");
        let mut text = serialize_key(&k).unwrap();
        text.push_str(&" ".repeat(usize::try_from(KEY_MAX_BYTES).unwrap() - text.len()));
        fs::write(&key_file, &text).unwrap();
        assert_eq!(load_key_file(&key_file), Ok(Some(k)), "exactly the limit");
        text.push(' ');
        fs::write(&key_file, &text).unwrap();
        assert_eq!(
            load_key_file(&key_file),
            Err(ClosesError::KeyUnreadable),
            "one byte past it"
        );
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The review of #63: the sweep runs while `closes.key` is there too; the temporary file goes, the key's file is left
    /// byte for byte, and is the key used.
    #[test]
    fn the_sweep_leaves_the_key_file_as_it_is() {
        let path = scratch("sweep-kept").with_file_name(KEY_FILE);
        let kept = key("a1b2c3d4e5f60718", "11");
        let text = serialize_key(&kept).unwrap();
        fs::write(&path, &text).unwrap();
        let left = path.with_file_name("closes.key.4242.123456789.tmp");
        fs::write(&left, "{").unwrap();
        let none = vault(Some(VaultError::NoVault));
        assert_eq!(create_key(&none, &path, key("0f1e2d3c4b5a6978", "22")), Ok(kept));
        assert!(!left.exists(), "the temporary file is gone");
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            text,
            "the key's file is left as it is"
        );
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The review of #50: a keychain error at run time (a cancelled unlock, a refused one, "interaction not allowed": the stores
    /// say PlatformFailure for them) is the keychain refusing, never "there is no keychain". Only a store that can't be opened is.
    #[test]
    fn a_keychain_error_at_run_time_is_a_refusal_never_no_keychain() {
        let platform: Box<dyn std::error::Error + Send + Sync> = "errSecUserCanceled".into();
        assert_eq!(
            vault_error(&keyring_core::Error::PlatformFailure(platform)),
            VaultError::Refused
        );
        let access: Box<dyn std::error::Error + Send + Sync> = "locked".into();
        assert_eq!(
            vault_error(&keyring_core::Error::NoStorageAccess(access)),
            VaultError::Refused
        );
        assert_eq!(
            vault_error(&keyring_core::Error::BadEncoding(vec![0xff])),
            VaultError::Unreadable
        );
        // Reading and keeping through a keychain that fails so: no key, nothing in a file.
        let path = scratch("key-platform").with_file_name(KEY_FILE);
        let failing = vault(Some(vault_error(&keyring_core::Error::PlatformFailure(
            "cancelled".into(),
        ))));
        assert_eq!(find_key(&failing, &path), Err(ClosesError::KeyUnavailable));
        assert_eq!(
            create_key(&failing, &path, key("a1b2c3d4e5f60718", "11")),
            Err(ClosesError::KeyUnavailable)
        );
        assert!(!path.exists(), "no second key in a file");
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_locked_keychain_makes_no_second_key_and_a_bad_file_is_left_as_it_is() {
        let path = scratch("key-locked").with_file_name(KEY_FILE);
        let locked = vault(Some(VaultError::Refused));
        assert_eq!(find_key(&locked, &path), Err(ClosesError::KeyUnavailable));
        assert_eq!(
            create_key(&locked, &path, key("a1b2c3d4e5f60718", "11")),
            Err(ClosesError::KeyUnavailable)
        );
        assert!(!path.exists());
        fs::write(&path, "nøgle").unwrap();
        let none = vault(Some(VaultError::NoVault));
        assert_eq!(find_key(&none, &path), Err(ClosesError::KeyUnreadable));
        assert_eq!(
            create_key(&none, &path, key("a1b2c3d4e5f60718", "11")),
            Err(ClosesError::KeyUnreadable)
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "nøgle");
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    fn project(key: &str) -> ClosedProject {
        ClosedProject {
            key: key.into(),
            number: key.trim_start_matches("plan:").into(),
            expected_cost: Figure::Known("1657477.75".into()),
            expected_result: Figure::Known("652522.25".into()),
            ratio: Figure::Known("28.2".into()),
            budget: Figure::Known("1520000".into()),
            edited: Figure::Known("0".into()),
            revenue: Figure::Known("2310000".into()),
            ordered: Figure::Missing("not-read".into()),
            lines: vec![],
            on_order: vec![],
            economic: Some(Economic::NotRead("economic-unavailable".into())),
        }
    }

    fn request(id: &str, period: &str, restates: Option<&str>, base: u64) -> SaveClose {
        SaveClose {
            close: NewClose {
                id: id.into(),
                period: period.into(),
                calculation: 1,
                restates: restates.map(Into::into),
                projects: vec![project("plan:036")],
            },
            base,
        }
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omnie-closes-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join("closes-2026-11.json")
    }

    #[test]
    fn no_file_is_none_and_a_close_reads_back() {
        let path = scratch("roundtrip");
        assert_eq!(load(&path, "2026-11"), Ok(Closes::default()));
        let saved = save_at(&path, request("k1", "2026-11", None, 0), NOW).unwrap();
        assert_eq!(saved.revision, 1);
        assert_eq!(saved.closes[0].made_at, "2026-12-13T10:40:12Z");
        assert_eq!(load(&path, "2026-11"), Ok(saved.clone()));
        // A restatement, from the revision just read: both kept, the first as it was.
        let both = save_at(&path, request("k2", "2026-11", Some("k1"), 1), NOW).unwrap();
        assert_eq!(both.revision, 2);
        assert_eq!(both.closes[0], saved.closes[0]);
        assert_eq!(load(&path, "2026-11"), Ok(both));
        assert!(!path.with_extension("json.tmp").exists());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn the_clock_is_read_once_per_save_and_is_the_time_kept() {
        let path = scratch("clock");
        let before = now();
        let saved = save_at(&path, request("k1", "2026-11", None, 0), before).unwrap();
        assert!(is_stamp(&saved.closes[0].made_at));
        assert!(now() >= before);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_readable_by_the_user_alone() {
        use std::os::unix::fs::PermissionsExt;
        let path = scratch("mode");
        save_at(&path, request("k1", "2026-11", None, 0), NOW).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_save_from_an_older_revision_is_refused_and_the_other_save_is_kept() {
        let path = scratch("conflict");
        // Two windows read revision 0; the first closes November.
        save_at(&path, request("k1", "2026-11", None, 0), NOW).unwrap();
        let kept = fs::read_to_string(&path).unwrap();
        // The second, made from revision 0, would close it beside the first: refused, and the file is as the first left it.
        assert_eq!(
            save_at(&path, request("k2", "2026-11", None, 0), NOW),
            Err(ClosesError::Changed)
        );
        assert_eq!(ClosesError::Changed.code(), "closes-changed");
        assert_eq!(fs::read_to_string(&path).unwrap(), kept);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_save_that_changes_or_drops_a_close_kept_is_refused_and_the_file_is_untouched() {
        let path = scratch("immutable");
        save_at(&path, request("k1", "2026-11", None, 0), NOW).unwrap();
        let current = save_at(&path, request("k2", "2026-11", Some("k1"), 1), NOW).unwrap();
        let kept = fs::read_to_string(&path).unwrap();
        // The same id again, which would stand in for the close kept.
        assert_eq!(
            save_at(&path, request("k1", "2026-11", Some("k2"), 2), NOW),
            Err(ClosesError::Immutable)
        );
        // A file made any other way that changes or drops one: never written.
        let mut changed = current.clone();
        changed.closes[0].projects[0].expected_cost = Figure::Known("1".into());
        changed.revision += 1;
        let mut dropped = current.clone();
        dropped.closes.remove(0);
        dropped.revision += 1;
        for (case, next) in [("changed", &changed), ("dropped", &dropped)] {
            assert_eq!(commit(&path, &current, next), Err(ClosesError::Immutable), "{case}");
            assert_eq!(fs::read_to_string(&path).unwrap(), kept, "{case}: untouched");
        }
        assert_eq!(ClosesError::Immutable.code(), "closes-immutable");
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_corrupt_file_is_an_error_and_is_left_as_it_is() {
        for (case, text) in [
            ("broken", "{\"revision\": 1, \"closes\": ["),
            ("unknown-field", r#"{"revision":1,"closes":[],"more":1}"#),
            ("not-json", "Månedsafslutning november: 652.522,25 kr."),
        ] {
            let path = scratch(case);
            fs::write(&path, text).unwrap();
            assert_eq!(load(&path, "2026-11"), Err(ClosesError::Unreadable), "{case}");
            // Nor saved over: the file may hold closes the person would lose.
            assert_eq!(
                save_at(&path, request("k1", "2026-11", None, 1), NOW),
                Err(ClosesError::Unreadable),
                "{case}"
            );
            assert_eq!(fs::read_to_string(&path).unwrap(), text, "{case}: untouched");
            fs::remove_dir_all(path.parent().unwrap()).unwrap();
        }
    }

    /// The fourth review of #50: a month's file read for another month than the one it holds is unreadable, and left as it is.
    #[test]
    fn a_months_file_read_for_another_month_is_unreadable() {
        let path = scratch("month");
        save_at(&path, request("k1", "2026-11", None, 0), NOW).unwrap();
        let kept = fs::read_to_string(&path).unwrap();
        assert!(load(&path, "2026-11").is_ok());
        assert_eq!(load(&path, "2026-12"), Err(ClosesError::Unreadable));
        assert_eq!(fs::read_to_string(&path).unwrap(), kept);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_file_too_large_is_not_read() {
        let path = scratch("large");
        let f = fs::File::create(&path).unwrap();
        f.set_len(MAX_BYTES + 1).unwrap();
        assert_eq!(load(&path, "2026-11"), Err(ClosesError::Unreadable));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_month_still_to_come_is_not_closed() {
        let path = scratch("future");
        assert_eq!(
            save_at(&path, request("k1", "2027-01", None, 0), NOW),
            Err(ClosesError::Future)
        );
        assert!(!path.exists());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// Every Rust source in `dir` and the folders under it.
    fn sources(dir: &Path, found: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                sources(&path, found);
            } else if path.extension().is_some_and(|e| e == "rs") {
                found.push(path);
            }
        }
    }

    /// What names the closes, their files, their key or the app's state that holds them: no module but this one and the wiring
    /// may hold any of these.
    const WORDS: [&str; 19] = [
        "closes_dir",
        "closes_path",
        "closes_lock",
        "closes_key_path",
        "closes-20",
        "closes.key",
        "closes_key",
        "closes-key",
        "closes-fingerprint-key",
        "fingerprintkey",
        "closes::",
        "closes_save",
        "closes_fingerprint",
        "closedproject",
        "closed_project",
        "månedsafslut",
        "maanedsafslut",
        "monthly close",
        "monthly_close",
    ];

    /// Every field of the app's state that holds the closes (their folder, their lock, their key's file) is on [`WORDS`], so a
    /// module that read the files through the state would be caught (the review of #50: `closes_path` and `closes_lock` weren't).
    #[test]
    fn the_word_list_names_every_field_of_the_app_state_that_holds_the_closes() {
        let wiring = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("src/lib.rs")).unwrap();
        let fields: Vec<&str> = wiring
            .lines()
            .filter_map(|l| l.trim().strip_prefix("pub ")?.split(':').next())
            .filter(|f| f.starts_with("closes"))
            .collect();
        assert!(
            fields.len() >= 3,
            "the premise: the state's fields were found ({fields:?})"
        );
        for field in fields {
            assert!(WORDS.contains(&field), "{field} is not on the word list");
        }
        assert!(WORDS.contains(&"closes-fingerprint-key"), "nor the keychain's entry");
    }

    /// The closes stay on this computer (the owner's decision). Only closes.rs and the app's wiring (lib.rs) name them: no
    /// other module of the app (the AI, the MCP server, the commands, connecting, economic.rs, export, the reading process)
    /// and no crate (omnie-ai, omnie-connect, omnie-workspace, omnie-core, …) does, so nothing there can send them. Found
    /// at test time, so a new module is held too. A change that names them elsewhere is a change to this test, and needs
    /// the owner's say.
    #[test]
    fn nothing_but_closes_rs_and_the_wiring_names_the_closes() {
        let app = Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut found = Vec::new();
        sources(&app.join("src"), &mut found);
        for krate in fs::read_dir(app.join("../../../crates")).unwrap() {
            let src = krate.unwrap().path().join("src");
            if src.is_dir() {
                sources(&src, &mut found);
            }
        }
        // This module, the app's wiring (lib.rs), the shared rules' own module and wiring in omnie-local, and the web
        // build's one adapter for them (omnie-wasm's local.rs). No crate that reaches an AI provider, e-conomic or Omnie
        // Connect depends on omnie-local (crates/omnie-local/tests/isolation.rs holds that).
        let local = app.join("../../../crates/omnie-local/src");
        let wasm = app.join("../../../crates/omnie-wasm/src/local.rs");
        let allowed = [
            app.join("src/closes.rs"),
            app.join("src/lib.rs"),
            local.join("closes.rs"),
            local.join("lib.rs"),
            wasm,
        ];
        let checked: Vec<&PathBuf> = found.iter().filter(|p| !allowed.contains(p)).collect();
        assert!(
            checked.len() > 40,
            "the premise: the app's modules and the crates were found ({})",
            checked.len()
        );
        for module in [
            "omnie-connect/src/client.rs",
            "src/ai.rs",
            "src/mcp.rs",
            "src/economic.rs",
        ] {
            assert!(checked.iter().any(|p| p.ends_with(module)), "{module} is held");
        }
        for path in checked {
            let lower = fs::read_to_string(path).unwrap().to_lowercase();
            for word in WORDS {
                assert!(!lower.contains(word), "{} names {word}", path.display());
            }
        }
    }
}
