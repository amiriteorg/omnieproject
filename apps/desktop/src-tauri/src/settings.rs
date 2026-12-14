//! The app's own settings, in the operating system's app-config folder, readable by the user only:
//! where the Connect settings are and which folder holds the Budgetarks. Never a figure or a token.

use std::fs;
use std::path::{Path, PathBuf};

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
}

impl Settings {
    fn defaults(home: &Path) -> Settings {
        Settings {
            connect_dir: home.join(".config").join("omnieproject"),
            budget_folder: None,
            ai: AiSettings::default(),
            organization_name: None,
        }
    }

    /// The saved settings, or the defaults if there are none or they can't be used. A relative path is
    /// never used: it would resolve against wherever the app happens to run. Read only from a regular file of at most
    /// [`MAX_BYTES`] (`read_bounded`).
    pub fn load(path: &Path, home: &Path) -> Settings {
        let saved = read_bounded(path, MAX_BYTES)
            .ok()
            .flatten()
            .and_then(|text| serde_json::from_str::<Settings>(&text).ok());
        match saved {
            Some(s) if s.connect_dir.is_absolute() && s.budget_folder.as_deref().is_none_or(Path::is_absolute) => s,
            _ => Settings::defaults(home),
        }
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        let text = serde_json::to_string_pretty(self).map_err(std::io::Error::other)?;
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("json.tmp");
        write_private(&tmp, text.as_bytes())?;
        fs::rename(tmp, path)
    }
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
        let named = Settings {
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
        assert_eq!(within(move || Settings::load(&at, &from)), Settings::defaults(&home));
        fs::remove_dir_all(&dir).unwrap();
    }
}
