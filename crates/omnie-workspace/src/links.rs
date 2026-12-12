//! Pairings of Budgetark projects (by project number) with e-conomic projects, one to one, in the same
//! file and format `bun run live` writes (`apps/api/src/live.ts`, `FileLinks`). So the desktop app and
//! the Bun app share an organization's pairings.
//!
//! The file holds project numbers and identifiers only, never figures (ADR-0002). It is replaced whole
//! on every change: written to a temporary file, then renamed. It is readable by its owner only. One
//! process owns the file: two apps writing the same folder at once would overwrite each other's
//! pairings.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use omnie_core::contract::is_id;
use serde::{Deserialize, Serialize};

/// A project number as a pairing file holds it: 1 to 64 of `A–Z a–z 0–9 . _ -`.
pub fn is_project_number(text: &str) -> bool {
    (1..=64).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Link {
    pub connection_id: String,
    pub source_project_id: String,
    /// `Some(By::Number)`: paired automatically because the numbers match (001 is 1). `None`: by a person.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<By>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum By {
    Number,
}

impl Link {
    pub fn new(connection_id: &str, source_project_id: &str) -> Link {
        Link {
            connection_id: connection_id.to_owned(),
            source_project_id: source_project_id.to_owned(),
            by: None,
        }
    }
    fn same(&self, other: &Link) -> bool {
        self.connection_id == other.connection_id && self.source_project_id == other.source_project_id
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct LinksFile {
    version: u8,
    links: BTreeMap<String, Link>,
    /// Projects whose pairing a person removed: pairing by number leaves them alone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    declined: Option<Vec<String>>,
}

#[derive(Debug, thiserror::Error)]
pub enum LinksError {
    #[error("{0} isn't a pairing file this version reads; move it aside to start over")]
    Unreadable(PathBuf),
    #[error("can't read {path}: {kind}")]
    Io { path: PathBuf, kind: String },
    #[error("not a project number")]
    NotAProjectNumber,
}

#[derive(Debug, Default, Clone, Copy)]
pub struct SetOptions<'a> {
    /// The project expected to hold the e-conomic project now; it moves from there in the same step.
    pub replaces: Option<&'a str>,
    /// An automatic pairing: made only if the project isn't paired, a person hasn't removed a pairing of
    /// it, and no project holds that e-conomic project, all checked when it's written.
    pub by_number: bool,
    /// Removing a pairing is remembered unless this is `Some(false)`, for one whose Budgetark simply isn't
    /// loaded any more.
    pub decline: Option<bool>,
}

#[derive(Debug, Default, Clone)]
struct State {
    links: BTreeMap<String, Link>,
    declined: BTreeSet<String>,
}

#[derive(Debug)]
pub struct FileLinks {
    path: PathBuf,
    state: Mutex<State>,
}

fn io(path: &Path, error: &std::io::Error) -> LinksError {
    LinksError::Io {
        path: path.to_owned(),
        kind: format!("{:?}", error.kind()),
    }
}

impl FileLinks {
    /// The pairing file for an organization and data set in `dir`, as `bun run live` names it.
    pub fn path_for(dir: &Path, organization_id: &str, data_set: &str) -> PathBuf {
        dir.join(format!("live-links.{organization_id}.{data_set}.json"))
    }

    pub fn open(path: PathBuf) -> Result<FileLinks, LinksError> {
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                return Ok(FileLinks {
                    path,
                    state: Mutex::new(State::default()),
                });
            }
            Err(error) => return Err(io(&path, &error)),
        };
        let file: LinksFile = serde_json::from_str(&text).map_err(|_| LinksError::Unreadable(path.clone()))?;
        let valid = file.version == 1
            && file
                .links
                .iter()
                .all(|(n, l)| is_project_number(n) && is_id(&l.connection_id) && is_id(&l.source_project_id))
            && file.declined.iter().flatten().all(|n| is_project_number(n));
        if !valid {
            return Err(LinksError::Unreadable(path));
        }
        let declined = file.declined.unwrap_or_default().into_iter().collect();
        Ok(FileLinks {
            path,
            state: Mutex::new(State {
                links: file.links,
                declined,
            }),
        })
    }

    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        // A panic while holding the lock can't leave a half-written state: changes are applied whole.
        self.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn all(&self) -> BTreeMap<String, Link> {
        self.state().links.clone()
    }

    pub fn get(&self, project_number: &str) -> Option<Link> {
        self.state().links.get(project_number).cloned()
    }

    pub fn declined(&self) -> BTreeSet<String> {
        self.state().declined.clone()
    }

    /// Pairs (or with `None` unpairs) a project, one change at a time, each applied to the pairings as the
    /// one before left them. If another project holds that e-conomic project, it moves only when
    /// `replaces` names that project; otherwise nothing changes and the answer is `false`.
    pub fn set(&self, project_number: &str, link: Option<Link>, options: SetOptions<'_>) -> Result<bool, LinksError> {
        if !is_project_number(project_number) {
            return Err(LinksError::NotAProjectNumber);
        }
        let mut state = self.state();
        let holders: Vec<String> = match &link {
            Some(link) => state
                .links
                .iter()
                .filter(|(n, other)| n.as_str() != project_number && other.same(link))
                .map(|(n, _)| n.clone())
                .collect(),
            None => Vec::new(),
        };
        if options.by_number {
            // Checked here, under the lock: a pairing a person is saving right now wins.
            if link.is_none()
                || state.links.contains_key(project_number)
                || state.declined.contains(project_number)
                || !holders.is_empty()
            {
                return Ok(false);
            }
        } else if !holders.is_empty() && holders.iter().any(|n| Some(n.as_str()) != options.replaces) {
            return Ok(false);
        }
        let mut next = state.clone();
        // A project a person took the e-conomic project away from stays unpaired.
        for n in holders {
            next.links.remove(&n);
            next.declined.insert(n);
        }
        match link {
            Some(link) => {
                let by = options.by_number.then_some(By::Number);
                next.links.insert(project_number.to_owned(), Link { by, ..link });
                if !options.by_number {
                    next.declined.remove(project_number);
                }
            }
            None => {
                next.links.remove(project_number);
                if options.decline != Some(false) {
                    next.declined.insert(project_number.to_owned());
                }
            }
        }
        self.write(&next)?;
        *state = next;
        Ok(true)
    }

    fn write(&self, state: &State) -> Result<(), LinksError> {
        let file = LinksFile {
            version: 1,
            links: state.links.clone(),
            declined: (!state.declined.is_empty()).then(|| state.declined.iter().cloned().collect()),
        };
        let mut text = serde_json::to_string_pretty(&file).map_err(|_| LinksError::Unreadable(self.path.clone()))?;
        text.push('\n');
        if let Some(dir) = self.path.parent() {
            create_private_dir(dir).map_err(|e| io(dir, &e))?;
        }
        let tmp = self.path.with_extension(format!("json.{}.tmp", std::process::id()));
        write_private(&tmp, text.as_bytes()).map_err(|e| io(&tmp, &e))?;
        fs::rename(&tmp, &self.path).map_err(|e| io(&self.path, &e))
    }
}

#[cfg(unix)]
fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)
}

#[cfg(not(unix))]
fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)
}

#[cfg(unix)]
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(not(unix))]
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    fs::write(path, bytes)
}
