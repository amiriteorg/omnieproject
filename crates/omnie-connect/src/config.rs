//! Where the app finds its Omnie Connect settings: the same folder and rules as `bun run live`
//! (`apps/api/src/live.ts`), outside the repository, so both read one configuration.
//!
//! `connect.json` holds `{"url": "...", "organizationId": "<uuid>"}`.
//! `connect-token` holds the token and is readable by its owner only (`chmod 600`), like an SSH key.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::Deserialize;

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

        let text = match fs::read_to_string(&config_path) {
            Ok(text) => text,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Err(LiveConfigError::MissingConfig(config_path));
            }
            Err(error) => return Err(unreadable(&config_path, &error)),
        };
        let config: ConfigFile =
            serde_json::from_str(&text).map_err(|_| LiveConfigError::BadConfig(config_path.clone()))?;

        let metadata = match fs::metadata(&token_path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == ErrorKind::NotFound => return Err(LiveConfigError::MissingToken(token_path)),
            Err(error) => return Err(unreadable(&token_path, &error)),
        };
        if readable_by_others(&metadata) {
            return Err(LiveConfigError::TokenReadableByOthers(token_path));
        }
        let token = fs::read_to_string(&token_path).map_err(|error| unreadable(&token_path, &error))?;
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
