//! Where the app finds its Omnie Connect settings: the same folder and rules as `bun run live`
//! (`apps/api/src/live.ts`), outside the repository, so both read one configuration.
//!
//! `connect.json` holds `{"url": "...", "organizationId": "<uuid>"}`.
//! `connect-token` holds the token and is readable by its owner only (`chmod 600`), like an SSH key.

use std::fs;
use std::path::{Path, PathBuf};

use omnie_fs::{read_bounded, read_bounded_with};
use serde::Deserialize;

/// The most `connect.json` and `connect-token` are read to: a URL and an ID, and a token of at most 512 characters; 64 KiB
/// is far past either, and still a bound. Each is read only as a regular file, never waited on (the audit of #62).
pub const MAX_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LiveConfigError {
    #[error("the Connect settings folder must be an absolute path outside the repository")]
    RelativeFolder,
    #[error("no {0}: the Connect URL and organization ID go there")]
    MissingConfig(PathBuf),
    #[error("{0} needs exactly \"url\" and \"organizationId\"")]
    BadConfig(PathBuf),
    #[error("no {0}: Omnie Project's Connect token goes there")]
    MissingToken(PathBuf),
    #[error("{0} must be readable by you only: chmod 600 {0}")]
    TokenReadableByOthers(PathBuf),
    #[error("{0} doesn't hold a token")]
    BadToken(PathBuf),
    #[error("can't read {path} ({kind})")]
    Unreadable { path: PathBuf, kind: String },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct ConfigFile {
    url: String,
    organization_id: String,
}

/// The settings read from the folder. The token is kept out of `Debug` output.
#[derive(Clone, PartialEq, Eq)]
pub struct LiveConfig {
    pub url: String,
    pub organization_id: String,
    pub token: String,
}

impl std::fmt::Debug for LiveConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LiveConfig")
            .field("url", &self.url)
            .field("organization_id", &self.organization_id)
            .field("token", &"[hidden]")
            .finish()
    }
}

/// The token's permission check refusing, told apart from the file system's own errors.
#[derive(Debug)]
struct ReadableByOthers;

impl std::fmt::Display for ReadableByOthers {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("readable by others")
    }
}

impl std::error::Error for ReadableByOthers {}

fn unreadable(path: &Path, error: &std::io::Error) -> LiveConfigError {
    LiveConfigError::Unreadable {
        path: path.to_owned(),
        kind: format!("{:?}", error.kind()),
    }
}

/// A token's form: what `connect-token` may hold.
pub fn is_token(text: &str) -> bool {
    (32..=512).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._~+/=-".contains(&b))
}

impl LiveConfig {
    /// Reads `connect.json` and `connect-token` from `dir`. The URL and organization ID are checked
    /// again by [`crate::ConnectClient::new`].
    pub fn load(dir: &Path) -> Result<LiveConfig, LiveConfigError> {
        // A relative folder would resolve inside wherever the app runs, which may be the repository.
        if !dir.is_absolute() {
            return Err(LiveConfigError::RelativeFolder);
        }
        let config_path = dir.join("connect.json");
        let token_path = dir.join("connect-token");

        let text = match read_bounded(&config_path, MAX_BYTES) {
            Ok(Some(text)) => text,
            Ok(None) => return Err(LiveConfigError::MissingConfig(config_path)),
            Err(error) => return Err(unreadable(&config_path, &error)),
        };
        let config: ConfigFile =
            serde_json::from_str(&text).map_err(|_| LiveConfigError::BadConfig(config_path.clone()))?;

        // Its permissions are checked first, and again on the file opened, so the token read is the one checked; only a
        // regular file is read.
        let private = |metadata: &fs::Metadata| {
            if readable_by_others(metadata) {
                Err(std::io::Error::other(ReadableByOthers))
            } else {
                Ok(())
            }
        };
        let token = match read_bounded_with(&token_path, MAX_BYTES, private) {
            Ok(Some(token)) => token,
            Ok(None) => return Err(LiveConfigError::MissingToken(token_path)),
            Err(error) if error.get_ref().is_some_and(|e| e.is::<ReadableByOthers>()) => {
                return Err(LiveConfigError::TokenReadableByOthers(token_path));
            }
            Err(error) => return Err(unreadable(&token_path, &error)),
        };
        let token = token.trim();
        if !is_token(token) {
            return Err(LiveConfigError::BadToken(token_path));
        }
        Ok(LiveConfig {
            url: config.url,
            organization_id: config.organization_id,
            token: token.to_owned(),
        })
    }
}

#[cfg(unix)]
fn readable_by_others(metadata: &fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    metadata.permissions().mode() & 0o077 != 0
}

// Windows has no mode bits; the user's profile folder is private to them by default.
#[cfg(not(unix))]
fn readable_by_others(_metadata: &fs::Metadata) -> bool {
    false
}
