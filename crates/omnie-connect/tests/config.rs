//! Reading the Connect settings folder: the same rules as `bun run live`. Every value is invented.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use omnie_connect::config::{LiveConfig, LiveConfigError};

const TOKEN: &str = "test-token-0123456789abcdefghijklmnopqrstuvwxyz";
const CONFIG: &str = r#"{"url":"https://connect.example","organizationId":"7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b"}"#;

static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Folder(PathBuf);

impl Folder {
    fn new() -> Folder {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("omnie-connect-config-test-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Folder(dir)
    }
    fn write(&self, name: &str, text: &str, mode: u32) -> &Folder {
        let path = self.0.join(name);
        fs::write(&path, text).unwrap();
        set_mode(&path, mode);
        self
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}
#[cfg(not(unix))]
fn set_mode(_path: &Path, _mode: u32) {}

#[test]
fn reads_the_url_organization_and_token() {
    let folder = Folder::new();
    folder
        .write("connect.json", CONFIG, 0o644)
        .write("connect-token", &format!("{TOKEN}\n"), 0o600);
    let config = LiveConfig::load(&folder.0).unwrap();
    assert_eq!(config.url, "https://connect.example");
    assert_eq!(config.organization_id, "7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b");
    assert_eq!(config.token, TOKEN);
    assert!(!format!("{config:?}").contains(TOKEN));
}

#[test]
fn says_what_is_missing_or_wrong() {
    let folder = Folder::new();
    assert!(matches!(
        LiveConfig::load(&folder.0),
        Err(LiveConfigError::MissingConfig(_))
    ));
    folder.write(
        "connect.json",
        r#"{"url":"https://connect.example","organizationId":"x","extra":1}"#,
        0o644,
    );
    assert!(matches!(
        LiveConfig::load(&folder.0),
        Err(LiveConfigError::BadConfig(_))
    ));
    folder.write("connect.json", CONFIG, 0o644);
    assert!(matches!(
        LiveConfig::load(&folder.0),
        Err(LiveConfigError::MissingToken(_))
    ));
    folder.write("connect-token", "too-short", 0o600);
    assert!(matches!(LiveConfig::load(&folder.0), Err(LiveConfigError::BadToken(_))));
    assert!(matches!(
        LiveConfig::load(Path::new("relative/folder")),
        Err(LiveConfigError::RelativeFolder)
    ));
}

#[cfg(unix)]
#[test]
fn a_token_others_can_read_is_not_used() {
    for mode in [0o644, 0o640, 0o604, 0o660] {
        let folder = Folder::new();
        folder
            .write("connect.json", CONFIG, 0o644)
            .write("connect-token", TOKEN, mode);
        assert!(
            matches!(
                LiveConfig::load(&folder.0),
                Err(LiveConfigError::TokenReadableByOthers(_))
            ),
            "mode {mode:o}"
        );
    }
}

#[test]
fn an_unreadable_config_is_an_error_not_a_default() {
    let folder = Folder::new();
    // A folder where the file should be can't be read, whoever runs the test (CI runs as root).
    fs::create_dir(folder.0.join("connect.json")).unwrap();
    assert!(matches!(
        LiveConfig::load(&folder.0),
        Err(LiveConfigError::Unreadable { .. })
    ));
}

/// What `f` answers, which must come within a few seconds: a read that waits on a FIFO fails here.
#[cfg(unix)]
fn within<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(f());
    });
    rx.recv_timeout(std::time::Duration::from_secs(5))
        .expect("answered, never waited on")
}

#[cfg(unix)]
fn fifo(at: &Path) {
    let made = std::process::Command::new("mkfifo").arg(at).status().unwrap();
    assert!(made.success(), "the premise: a FIFO was made");
}

/// The audit of #62: `connect.json` or `connect-token` that is a FIFO is refused at once as unreadable, never waited on.
/// The token's permission check still comes first: a FIFO others may read is refused as that.
#[cfg(unix)]
#[test]
fn a_fifo_for_the_settings_is_refused_never_waited_on() {
    let folder = Folder::new();
    fifo(&folder.0.join("connect.json"));
    let dir = folder.0.clone();
    let answer = within(move || LiveConfig::load(&dir));
    assert!(
        matches!(&answer, Err(LiveConfigError::Unreadable { path, kind }) if path.ends_with("connect.json") && kind == "InvalidData"),
        "{answer:?}"
    );
}

#[cfg(unix)]
#[test]
fn a_fifo_for_the_token_is_refused_never_waited_on_after_the_permission_check() {
    let folder = Folder::new();
    folder.write("connect.json", CONFIG, 0o600);
    let token = folder.0.join("connect-token");
    fifo(&token);
    set_mode(&token, 0o644);
    let dir = folder.0.clone();
    assert_eq!(
        within(move || LiveConfig::load(&dir)),
        Err(LiveConfigError::TokenReadableByOthers(token.clone())),
        "the permission check first"
    );
    set_mode(&token, 0o600);
    let dir = folder.0.clone();
    let answer = within(move || LiveConfig::load(&dir));
    assert!(
        matches!(&answer, Err(LiveConfigError::Unreadable { path, kind }) if path.ends_with("connect-token") && kind == "InvalidData"),
        "{answer:?}"
    );
}

/// The review of #68: `connect.json` or `connect-token` one byte past [`MAX_BYTES`] is unreadable, said as too large; at the
/// limit it is read. Invented text only, never printed.
#[test]
fn settings_or_a_token_past_the_limit_are_unreadable() {
    use omnie_connect::config::MAX_BYTES;
    let limit = usize::try_from(MAX_BYTES).unwrap();
    let padded = |text: &str, len: usize| format!("{text}{}", " ".repeat(len - text.len()));

    let folder = Folder::new();
    folder.write("connect.json", &padded(CONFIG, limit), 0o600);
    folder.write("connect-token", TOKEN, 0o600);
    assert!(LiveConfig::load(&folder.0).is_ok(), "at the limit: read");
    folder.write("connect.json", &padded(CONFIG, limit + 1), 0o600);
    let answer = LiveConfig::load(&folder.0);
    assert!(
        matches!(&answer, Err(LiveConfigError::Unreadable { path, kind }) if path.ends_with("connect.json") && kind == "FileTooLarge"),
        "{answer:?}"
    );

    let folder = Folder::new();
    folder.write("connect.json", CONFIG, 0o600);
    folder.write("connect-token", &padded(TOKEN, limit + 1), 0o600);
    let answer = LiveConfig::load(&folder.0);
    assert!(
        matches!(&answer, Err(LiveConfigError::Unreadable { path, kind }) if path.ends_with("connect-token") && kind == "FileTooLarge"),
        "{answer:?}"
    );
}
