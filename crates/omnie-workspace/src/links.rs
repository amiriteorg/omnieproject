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
use std::path::{Path, PathBuf};
use std::sync::Mutex;

// The rules live in omnie-core (ADR-0009 W5b), so the web build pairs the same way; re-exported so callers don't change.
use omnie_core::pairing::Pairings;
pub use omnie_core::pairing::{By, Link, SetOptions, is_project_number};
use omnie_fs::read_bounded;

/// The most a pairing file is read to (the audit of #62), only as a regular file, never waited on. A pairing is about 100
/// bytes as written, 330 at most (a 64-character project number and identifiers, and a declined number); 16 MiB is some
/// 50,000 of the largest, where a Budgetark folder holds at most 500 projects, and the limit the app's own records have.
pub const MAX_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum LinksError {
    #[error("{0} isn't a pairing file this version reads; move it aside to start over")]
    Unreadable(PathBuf),
    #[error("can't read {path}: {kind}")]
    Io { path: PathBuf, kind: String },
    #[error("not a project number")]
    NotAProjectNumber,
}

#[derive(Debug)]
pub struct FileLinks {
    path: PathBuf,
    state: Mutex<Pairings>,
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
        let text = match read_bounded(&path, MAX_BYTES) {
            Ok(Some(text)) => text,
            Ok(None) => {
                return Ok(FileLinks {
                    path,
                    state: Mutex::new(Pairings::default()),
                });
            }
            Err(error) => return Err(io(&path, &error)),
        };
        let Some(pairings) = Pairings::parse(&text) else {
            return Err(LinksError::Unreadable(path));
        };
        Ok(FileLinks {
            path,
            state: Mutex::new(pairings),
        })
    }

    fn state(&self) -> std::sync::MutexGuard<'_, Pairings> {
        // A panic while holding the lock can't leave a half-written state: changes are applied whole.
        self.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The pairings as they stand, for the rules that read them (sources.rs).
    pub fn snapshot(&self) -> Pairings {
        self.state().clone()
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
    /// `replaces` names that project; otherwise nothing changes and the answer is `false`. The rules are
    /// `Pairings::apply`'s, checked here under the lock: a pairing a person is saving right now wins.
    pub fn set(&self, project_number: &str, link: Option<Link>, options: SetOptions<'_>) -> Result<bool, LinksError> {
        let mut state = self.state();
        let Some(next) = state
            .apply(project_number, link, options)
            .map_err(|_| LinksError::NotAProjectNumber)?
        else {
            return Ok(false);
        };
        self.write(&next)?;
        *state = next;
        Ok(true)
    }

    fn write(&self, state: &Pairings) -> Result<(), LinksError> {
        let text = state.to_text();
        // Never a file `open` would then refuse: nothing is written, and the pairings stay as they were (the review of #68).
        if text.len() as u64 > MAX_BYTES {
            return Err(io(&self.path, &std::io::ErrorKind::FileTooLarge.into()));
        }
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
    // Whatever is at the path goes first, and the file is made new (`create_new`): a link left there is never
    // followed, nor a file with looser permissions, other ACLs, or a reader holding it open reused. The name carries
    // the process's ID; two saves that still meet at the path (two connections open on one file, say) make one fail
    // with an error its caller reports, or one lost, never a file mixed of both.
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
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    fs::write(path, bytes)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    // A file left at the path with looser permissions is made private too: `mode` applies only when a file is
    // created, so whatever is there is removed and the file made new.
    #[test]
    fn a_file_already_there_with_looser_permissions_is_made_private() {
        let dir = std::env::temp_dir().join(format!("omnie-links-private-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("links.json.tmp");
        fs::write(&path, b"old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        write_private(&path, b"new").unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::read(&path).unwrap(), b"new");
        fs::remove_dir_all(&dir).unwrap();
    }

    // A link left at the path is replaced, never followed: the file it points at is untouched, and a reader that
    // opened the old file before keeps the old file, not the new contents.
    #[test]
    fn a_link_or_an_open_file_at_the_path_never_gets_the_new_contents() {
        use std::io::Read;
        let dir = std::env::temp_dir().join(format!("omnie-links-private-link-{}", std::process::id()));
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

    /// The review of #68: a save never writes a pairing file `open` would refuse. Pairings past [`MAX_BYTES`] are not
    /// written: an error the callers already show ("pairings-not-saved"), the file saved before left as it was, and no
    /// temporary file left behind.
    #[test]
    fn pairings_past_the_read_limit_are_never_written() {
        let dir = std::env::temp_dir().join(format!("omnie-links-cap-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("live-links.json");
        let links = FileLinks::open(path.clone()).unwrap();
        assert!(
            links
                .set("001", Some(Link::new("e-conomic-1", "1")), SetOptions::default())
                .unwrap()
        );
        let kept = fs::read(&path).unwrap();
        let mut big = links.state().clone();
        let id = "c".repeat(64);
        for n in 0..100_000 {
            big.links.insert(format!("{n:0>64}"), Link::new(&id, &id));
        }
        assert!(big.to_text().len() as u64 > MAX_BYTES, "the premise");
        let refused = links.write(&big);
        assert!(
            matches!(&refused, Err(LinksError::Io { kind, .. }) if kind == "FileTooLarge"),
            "{refused:?}"
        );
        assert_eq!(fs::read(&path).unwrap(), kept, "left as it was");
        let left: Vec<_> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(left.len(), 1, "no temporary file: {left:?}");
        fs::remove_dir_all(&dir).unwrap();
    }
}
