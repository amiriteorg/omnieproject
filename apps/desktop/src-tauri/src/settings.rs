//! The app's own settings, in the operating system's app-config folder, readable by the user only:
//! where the Connect settings are and which folder holds the Budgetarks. Never a figure or a token.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::ai::AiSettings;
use crate::record_file::read_bounded;

/// The app's identifier, as tauri.conf.json names it: the settings live in `<config dir>/<identifier>`.
const IDENTIFIER: &str = "dk.omnie.project";

/// The most the settings file is read to: they are two folders, a name and the AI providers' choices, a few kilobytes at
/// most; a megabyte is far past any that are real, and still a bound (the audit of #62). A larger file is not used, as one
/// that can't be read isn't: the defaults are.
const MAX_BYTES: u64 = 1024 * 1024;

/// Where the settings file is, and the user's home folder: the same for the app and its `--mcp` mode,
/// which runs without Tauri. `None` when the system doesn't say where those are.
pub(crate) fn settings_location() -> Option<(PathBuf, PathBuf)> {
    Some((
        dirs::config_dir()?.join(IDENTIFIER).join("settings.json"),
        dirs::home_dir()?,
    ))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Settings {
    /// The folder with connect.json and connect-token (the same one `bun run live` reads).
    pub connect_dir: PathBuf,
    /// The folder the Budgetarks are read from, chosen by the person.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_folder: Option<PathBuf>,
    /// AI providers and the organization's consents (AI-001). Never a key: keys are in the keychain.
    #[serde(default)]
    pub ai: AiSettings,
    /// The organization's name, as the person typed it when they first connected e-conomic: the page they
    /// approve on in their browser names it. Checked against the contract when it's used.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub organization_name: Option<String>,
    /// Whether the file these came from could be read. Never saved.
    #[serde(skip)]
    pub unreadable: Unreadable,
}

/// Settings that are there but couldn't be read (not JSON, past [`MAX_BYTES`], a FIFO, a folder that isn't absolute) are
/// never written over, so nothing in them is lost silently (the review of #64): the defaults are used, and the first save
/// moves the file aside, whole, before it writes. The person is told (`settings`, `unreadableSettings`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) enum Unreadable {
    /// There was no file, or it was read.
    #[default]
    No,
    /// The file couldn't be read, and is left as it is until a save.
    Kept,
    /// A save moved it here.
    SetAside(PathBuf),
}

/// Why the settings weren't saved, as the code the page shows (the review of #66). Nothing was written over in any of them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SaveError {
    /// Past [`MAX_BYTES`]: a file `load` would then refuse.
    TooLarge,
    /// The name the unreadable settings were to be moved to is taken.
    AsideTaken,
    /// The disk refused: full, or not allowed.
    NotSaved,
}

impl SaveError {
    pub(crate) fn code(self) -> &'static str {
        match self {
            SaveError::TooLarge => "settings-too-large",
            SaveError::AsideTaken => "settings-aside-taken",
            SaveError::NotSaved => "settings-not-saved",
        }
    }
}

impl Settings {
    fn defaults(home: &Path) -> Settings {
        Settings {
            connect_dir: home.join(".config").join("omnieproject"),
            budget_folder: None,
            ai: AiSettings::default(),
            organization_name: None,
            unreadable: Unreadable::No,
        }
    }

    /// The saved settings, or the defaults if there are none or they can't be used. A relative path is
    /// never used: it would resolve against wherever the app happens to run. Read only from a regular file of at most
    /// [`MAX_BYTES`] (`read_bounded`).
    pub fn load(path: &Path, home: &Path) -> Settings {
        let read = read_bounded(path, MAX_BYTES);
        let there = !matches!(read, Ok(None));
        let saved = read
            .ok()
            .flatten()
            .and_then(|text| serde_json::from_str::<Settings>(&text).ok());
        match saved {
            Some(s) if s.connect_dir.is_absolute() && s.budget_folder.as_deref().is_none_or(Path::is_absolute) => s,
            _ => Settings {
                unreadable: if there { Unreadable::Kept } else { Unreadable::No },
                ..Settings::defaults(home)
            },
        }
    }

    /// Writes the settings whole, never past [`MAX_BYTES`] (a file `load` would refuse). Where they came from a file that
    /// couldn't be read, that file is first moved aside ([`set_aside`]), never written over. The callers hold the settings'
    /// lock.
    pub fn save(&mut self, path: &Path) -> Result<(), SaveError> {
        let text = serde_json::to_string_pretty(self).map_err(|_| SaveError::NotSaved)?;
        if text.len() as u64 > MAX_BYTES {
            return Err(SaveError::TooLarge);
        }
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir).map_err(|_| SaveError::NotSaved)?;
        }
        let tmp = path.with_extension("json.tmp");
        write_private(&tmp, text.as_bytes()).map_err(|_| SaveError::NotSaved)?;
        if self.unreadable == Unreadable::Kept {
            match set_aside(path) {
                Ok(aside) => self.unreadable = aside.map_or(Unreadable::No, Unreadable::SetAside),
                Err(error) => {
                    let _ = fs::remove_file(&tmp);
                    return Err(if error.kind() == std::io::ErrorKind::AlreadyExists {
                        SaveError::AsideTaken
                    } else {
                        SaveError::NotSaved
                    });
                }
            }
        }
        fs::rename(tmp, path).map_err(|_| SaveError::NotSaved)
    }
}

/// Moves the settings file that couldn't be read aside, whole, to `settings.json.unreadable-<seconds since 1970>` beside
/// it, never over a file already there; none where it is gone.
fn set_aside(path: &Path) -> std::io::Result<Option<PathBuf>> {
    match fs::symlink_metadata(path) {
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    }
    let seconds = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let mut name = path.file_name().unwrap_or_default().to_owned();
    name.push(format!(".unreadable-{seconds}"));
    let aside = path.with_file_name(name);
    if fs::symlink_metadata(&aside).is_ok() {
        return Err(std::io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(path, &aside)?;
    Ok(Some(aside))
}

/// Writes a file only its user can read (mode 0600; on Windows, it is as private as the user's own AppData folder),
/// and on to the disk before it returns, so a rename after it never puts an empty file in place of a good one when
/// the power goes.
#[cfg(unix)]
pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    // Whatever is at the path goes first, and the file is made new (`create_new`): a link left there is never
    // followed, nor a file with looser permissions, other ACLs, or a reader holding it open reused. Saves in one
    // process are serialized (a lock per file). Two saves that still meet at the path (two copies of the app at
    // once, say) make one fail with an error its caller reports, or one lost, never a file mixed of both.
    match fs::remove_file(path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(not(unix))]
pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = fs::File::create(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(test)]
mod tests {
    use super::*;

    // The Windows installer is Tauri's own template with one change (nsis/installer.nsi): the install folder stays under
    // Software\omnie, where 0.16 and 0.17 kept it, so an upgrade finds an install in another folder now that the publisher
    // is Amirite. The copy belongs to one Tauri CLI version: upgrading the CLI without re-copying it fails here.
    #[test]
    fn the_installer_template_is_the_pinned_tauri_clis_with_the_install_key_kept() {
        let template = include_str!("../nsis/installer.nsi");
        let package: serde_json::Value = serde_json::from_str(include_str!("../../package.json")).unwrap();
        let cli = package["devDependencies"]["@tauri-apps/cli"]
            .as_str()
            .or_else(|| package["dependencies"]["@tauri-apps/cli"].as_str())
            .expect("the premise: package.json pins @tauri-apps/cli");
        assert!(
            template.starts_with(&format!(
                "; Omnie Project's Windows installer: Tauri @tauri-apps/cli {cli}'s own installer.nsi"
            )),
            "nsis/installer.nsi was copied from another Tauri CLI than {cli}: re-copy it, keeping MANUKEY"
        );
        assert!(template.contains("\n!define MANUKEY \"Software\\omnie\"\n"));
        assert!(template.contains("!define MANUFACTURER \"{{manufacturer}}\""));
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["bundle"]["windows"]["nsis"]["template"], "nsis/installer.nsi");
        // And the rest is Tauri's file as it is at that version: taken back to it (the header dropped, the one change
        // undone), it has the fingerprint (64-bit FNV-1a) and length of Tauri's own. A new CLI version needs both anew.
        let change = template
            .split_once("; Omnie: the one change from Tauri's template.")
            .and_then(|(_, rest)| rest.split_once("!define MANUKEY \"Software\\omnie\"\n"))
            .map(|(comment, _)| {
                format!("; Omnie: the one change from Tauri's template.{comment}!define MANUKEY \"Software\\omnie\"\n")
            })
            .expect("the premise: the change is marked");
        let body = template.splitn(4, '\n').nth(3).unwrap();
        let tauris = body.replacen(&change, "!define MANUKEY \"Software\\${MANUFACTURER}\"\n", 1);
        let fnv = tauris.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
            (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3)
        });
        assert_eq!(
            (fnv, tauris.len()),
            (0xb281_1ab2_5f9d_2054, 23_542),
            "nsis/installer.nsi is no longer Tauri {cli}'s file"
        );
    }

    #[test]
    fn the_settings_folder_is_the_one_tauri_uses() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], IDENTIFIER);
    }

    // Text can be enlarged (WCAG 1.4.4): the window's zoom keys are on, and the webview may zoom itself (Tauri's zoom
    // script calls plugin:webview|set_webview_zoom). Beyond that it may call the app's own commands (build.rs) and
    // nothing else (ADR-0008): a permission added to it is a reviewed change to this test. Not the updater plugin's
    // commands either (DESK-066): their arguments would let the webview choose a proxy or headers; the app's own
    // update_check and update_install take none.
    #[test]
    fn the_webview_may_call_the_apps_commands_and_zoom_and_nothing_else() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["app"]["windows"][0]["zoomHotkeysEnabled"], true);
        let build = include_str!("../build.rs");
        let list = build
            .split_once(".commands(&[")
            .and_then(|(_, rest)| rest.split_once("])"))
            .map(|(list, _)| list)
            .unwrap();
        let mut expected: Vec<String> = list
            .split('"')
            .skip(1)
            .step_by(2)
            .map(|command| format!("allow-{}", command.replace('_', "-")))
            .collect();
        assert!(expected.len() > 10, "the premise: the commands were read from build.rs");
        expected.push("core:webview:allow-set-webview-zoom".into());
        expected.sort();
        // Tauri loads every file in capabilities/, and capabilities written into tauri.conf.json: there is one file,
        // and none written there.
        let files: Vec<String> = fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/capabilities"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(files, ["default.json"]);
        assert!(conf["app"]["security"].get("capabilities").is_none());
        let capability: serde_json::Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        // For the main window alone, with no remote URL and nothing else beside its permissions.
        let mut fields: Vec<&str> = capability.as_object().unwrap().keys().map(String::as_str).collect();
        fields.sort_unstable();
        assert_eq!(
            fields,
            ["$schema", "description", "identifier", "permissions", "windows"]
        );
        assert_eq!(capability["windows"], serde_json::json!(["main"]));
        let mut granted: Vec<String> = capability["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p.as_str().unwrap().to_owned())
            .collect();
        granted.sort();
        assert_eq!(granted, expected);
    }

    // DESK-066: one feed, over HTTPS, on the release repository; an update installs only with the signature of Omnie's
    // updater key (minisign key ID 349F22C886DB4387) and only for the version it was signed for, so an altered
    // latest.json can't pair a new number with an older release. The check runs in Rust, so the webview's CSP still
    // lets it reach the app's own IPC and nothing else.
    #[test]
    fn the_updater_reads_one_feed_with_omnies_key_and_the_webview_needs_nothing_for_it() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = &conf["plugins"]["updater"];
        assert_eq!(
            updater["endpoints"],
            serde_json::json!(["https://github.com/WCKDai/omnie-releases/releases/latest/download/latest.json"])
        );
        assert_eq!(updater["requireSignedVersion"], true);
        assert!(updater.get("dangerousInsecureTransportProtocol").is_none());
        assert!(updater.get("dangerousAcceptInvalidCerts").is_none());
        assert!(updater.get("dangerousAcceptInvalidHostnames").is_none());
        assert!(updater.get("allowDowngrades").is_none());
        let pubkey = updater["pubkey"].as_str().unwrap();
        let decoded = base64_text(pubkey);
        assert!(
            decoded.starts_with("untrusted comment: minisign public key: 349F22C886DB4387\n"),
            "{decoded}"
        );
        assert_eq!(conf["bundle"]["createUpdaterArtifacts"], true);
        let csp = conf["app"]["security"]["csp"].as_str().unwrap();
        assert!(csp.contains("connect-src ipc: http://ipc.localhost;"), "{csp}");
        assert!(!csp.contains("github"), "{csp}");
    }

    /// Standard base64 to text, for the test above (the key's comment line).
    fn base64_text(encoded: &str) -> String {
        const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut bits = 0u32;
        let mut count = 0u32;
        let mut out = Vec::new();
        for byte in encoded.bytes().filter(|b| *b != b'=') {
            let value = ALPHABET.iter().position(|a| *a == byte).unwrap();
            bits = (bits << 6) | u32::try_from(value).unwrap();
            count += 6;
            if count >= 8 {
                count -= 8;
                out.push(u8::try_from((bits >> count) & 0xff).unwrap());
            }
        }
        String::from_utf8(out).unwrap()
    }

    #[test]
    fn settings_from_before_ai_still_load() {
        let dir = std::env::temp_dir().join(format!("omnie-settings-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("settings.json");
        fs::write(
            &path,
            r#"{"connectDir":"/x/.config/omnieproject","budgetFolder":"/x/Budgetark"}"#,
        )
        .unwrap();
        let s = Settings::load(&path, Path::new("/home/x"));
        assert_eq!(s.budget_folder.as_deref(), Some(Path::new("/x/Budgetark")));
        assert!(s.ai.providers.is_empty());
        assert_eq!(s.organization_name, None);
        // The organization's name is kept with the rest.
        let mut named = Settings {
            organization_name: Some("Byg & Altan ApS".into()),
            ..s
        };
        named.save(&path).unwrap();
        assert_eq!(
            Settings::load(&path, Path::new("/home/x")).organization_name.as_deref(),
            Some("Byg & Altan ApS")
        );
        fs::remove_dir_all(&dir).unwrap();
    }

    // A file left at the path with looser permissions (a temporary file from an older version, say) is made private
    // too: `mode` applies only when a file is created, so whatever is there is removed and the file made new.
    #[cfg(unix)]
    #[test]
    fn a_file_already_there_with_looser_permissions_is_made_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("omnie-write-private-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("record.json.tmp");
        fs::write(&path, b"old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        write_private(&path, b"new").unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::read(&path).unwrap(), b"new");
        fs::remove_dir_all(&dir).unwrap();
    }

    // A link left at the path is replaced, never followed: the file it points at is untouched, and a reader that
    // opened the old file before keeps the old file, not the new contents.
    #[cfg(unix)]
    #[test]
    fn a_link_or_an_open_file_at_the_path_never_gets_the_new_contents() {
        use std::io::Read;
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("omnie-write-private-link-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let elsewhere = dir.join("elsewhere");
        fs::write(&elsewhere, b"theirs").unwrap();
        let path = dir.join("record.json.tmp");
        std::os::unix::fs::symlink(&elsewhere, &path).unwrap();
        write_private(&path, b"new").unwrap();
        assert_eq!(fs::read(&elsewhere).unwrap(), b"theirs");
        assert!(!fs::symlink_metadata(&path).unwrap().file_type().is_symlink());
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        let mut early = fs::File::open(&path).unwrap();
        write_private(&path, b"newer").unwrap();
        let mut seen = String::new();
        early.read_to_string(&mut seen).unwrap();
        assert_eq!(seen, "new");
        assert_eq!(fs::read(&path).unwrap(), b"newer");
        fs::remove_dir_all(&dir).unwrap();
    }

    /// The review of #63: a FIFO in the settings file's place is never waited on; the defaults are used, as for settings
    /// that can't be read (`read_bounded`).
    #[cfg(unix)]
    #[test]
    fn a_fifo_in_the_settings_place_gives_the_defaults_never_waited_on() {
        use crate::record_file::tests::{fifo, within};
        let dir = std::env::temp_dir().join(format!("omnie-settings-fifo-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let home = dir.join("home");
        let path = dir.join("settings.json");
        fifo(&path);
        let (at, from) = (path.clone(), home.clone());
        let unreadable = Settings {
            unreadable: Unreadable::Kept,
            ..Settings::defaults(&home)
        };
        assert_eq!(within(move || Settings::load(&at, &from)), unreadable);
        fs::remove_dir_all(&dir).unwrap();
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omnie-settings-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join("settings.json")
    }

    /// The files beside the settings that hold settings set aside, with what each holds.
    fn set_aside(path: &Path) -> Vec<(String, Vec<u8>)> {
        let mut found: Vec<(String, Vec<u8>)> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("settings.json.unreadable-"))
            })
            .map(|p| {
                (
                    p.file_name().unwrap().to_str().unwrap().to_owned(),
                    fs::read(&p).unwrap(),
                )
            })
            .collect();
        found.sort();
        found
    }

    /// The review of #64: settings that are there but can't be read give the defaults, and a save never writes over them:
    /// the file is first moved aside, whole, to `settings.json.unreadable-<seconds>` beside it, once. The new settings are
    /// then saved as usual.
    fn moved_aside_whole_never_written_over(case: &str, bytes: &[u8]) {
        let home = Path::new("/home/x");
        let path = scratch(case);
        fs::write(&path, bytes).unwrap();
        let mut s = Settings::load(&path, home);
        assert_eq!(s.connect_dir, home.join(".config").join("omnieproject"), "the defaults");
        s.budget_folder = Some(PathBuf::from("/x/Budgetark"));
        s.save(&path).unwrap();
        let aside = set_aside(&path);
        assert_eq!(aside.len(), 1, "set aside once");
        assert_eq!(aside[0].1, bytes, "whole, byte for byte");
        assert_eq!(
            s.unreadable,
            Unreadable::SetAside(path.with_file_name(&aside[0].0)),
            "the state names the file, in the same folder"
        );
        assert_eq!(
            Settings::load(&path, home).budget_folder.as_deref(),
            Some(Path::new("/x/Budgetark")),
            "the new settings are saved"
        );
        // A second save writes over the app's own file only; what was set aside stays.
        s.organization_name = Some("Byg & Altan ApS".into());
        s.save(&path).unwrap();
        assert_eq!(set_aside(&path), aside, "nothing more set aside");
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn settings_that_are_not_json_are_moved_aside_never_written_over() {
        moved_aside_whole_never_written_over("not-json", b"{\"connectDir\": \"/x/.config/omnie");
    }

    #[test]
    fn settings_past_the_limit_are_moved_aside_never_written_over() {
        let oversized = format!(
            r#"{{"connectDir":"/x/.config/omnieproject","organizationName":"{}"}}"#,
            "x".repeat(usize::try_from(MAX_BYTES).unwrap())
        );
        moved_aside_whole_never_written_over("too-large", oversized.as_bytes());
    }

    #[test]
    fn settings_with_a_relative_folder_are_moved_aside_never_written_over() {
        moved_aside_whole_never_written_over("relative", br#"{"connectDir":"omnieproject"}"#);
    }

    /// No file yet: the defaults, and a save writes the settings, setting nothing aside.
    #[test]
    fn with_no_file_the_settings_save_as_usual() {
        let home = Path::new("/home/x");
        let path = scratch("none");
        let mut s = Settings::load(&path, home);
        s.budget_folder = Some(PathBuf::from("/x/Budgetark"));
        s.save(&path).unwrap();
        assert_eq!(Settings::load(&path, home), s);
        assert!(set_aside(&path).is_empty());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The review of #64: a save never writes what `load` would refuse: settings past [`MAX_BYTES`] are not saved, and the
    /// file saved before stays as it was.
    #[test]
    fn settings_past_the_limit_are_not_saved() {
        let home = Path::new("/home/x");
        let path = scratch("past-limit");
        let mut s = Settings::load(&path, home);
        s.save(&path).unwrap();
        let kept = fs::read(&path).unwrap();
        s.organization_name = Some("x".repeat(usize::try_from(MAX_BYTES).unwrap()));
        assert_eq!(s.save(&path), Err(SaveError::TooLarge));
        assert_eq!(
            SaveError::TooLarge.code(),
            "settings-too-large",
            "its own words, not the full disk's"
        );
        assert_eq!(SaveError::NotSaved.code(), "settings-not-saved");
        assert_eq!(fs::read(&path).unwrap(), kept, "left as it was");
        assert!(!path.with_extension("json.tmp").exists());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The review of #66: where the name to move the unreadable settings to is taken, nothing is moved or written: the file
    /// stays as it was, the temporary file goes, the settings stay `Kept` (a later save tries again), and the code says so.
    #[test]
    fn a_taken_name_moves_nothing_and_keeps_the_state() {
        let home = Path::new("/home/x");
        let path = scratch("aside-taken");
        let bytes = b"{\"connectDir\": \"/x/.config/omnie".to_vec();
        fs::write(&path, &bytes).unwrap();
        // Every name the next seconds could give is taken.
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs();
        for s in now..now + 5 {
            fs::write(path.with_file_name(format!("settings.json.unreadable-{s}")), "other").unwrap();
        }
        let mut s = Settings::load(&path, home);
        s.budget_folder = Some(PathBuf::from("/x/Budgetark"));
        assert_eq!(s.save(&path), Err(SaveError::AsideTaken));
        assert_eq!(SaveError::AsideTaken.code(), "settings-aside-taken");
        assert_eq!(fs::read(&path).unwrap(), bytes, "left as it was");
        assert!(!path.with_extension("json.tmp").exists(), "the temporary file is gone");
        assert_eq!(s.unreadable, Unreadable::Kept);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// The review of #66: the AI commands save a clone and keep it only once saved. A clone that fails to save leaves the
    /// settings `Kept` and the file as it was; one that saves carries the file's new place.
    #[test]
    fn a_clone_that_fails_to_save_leaves_the_settings_kept() {
        let home = Path::new("/home/x");
        let path = scratch("clone");
        let bytes = b"not json".to_vec();
        fs::write(&path, &bytes).unwrap();
        let settings = Settings::load(&path, home);
        let mut next = settings.clone();
        next.organization_name = Some("x".repeat(usize::try_from(MAX_BYTES).unwrap()));
        assert_eq!(next.save(&path), Err(SaveError::TooLarge));
        assert_eq!(settings.unreadable, Unreadable::Kept);
        assert_eq!(fs::read(&path).unwrap(), bytes, "left as it was");
        let mut next = settings.clone();
        next.save(&path).unwrap();
        assert!(
            matches!(next.unreadable, Unreadable::SetAside(_)),
            "{:?}",
            next.unreadable
        );
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
