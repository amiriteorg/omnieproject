//! Reading a file the app keeps beside its settings (its records, the settings themselves) or a Budgetark the person chose,
//! bounded (the audit of #62). Only a regular file of at most a limit is read, a symlink followed only to one: a FIFO, a
//! device (/dev/zero) or a folder is refused before it is opened, never waited on or read without end. The file opened is
//! checked again and read through `take(max + 1)`, so one swapped or grown past the limit after the check is refused too.

use std::fs;
use std::io::{Error, ErrorKind, Read, Result};
use std::path::Path;

/// The text of the file at `path`, none where there is no file. Not text (UTF-8) is refused as `InvalidData`, as are a
/// FIFO, a device and a folder; one over `max` bytes as `FileTooLarge`.
pub(crate) fn read_bounded(path: &Path, max: u64) -> Result<Option<String>> {
    read_bytes(path, max)?
        .map(|bytes| String::from_utf8(bytes).map_err(|_| Error::from(ErrorKind::InvalidData)))
        .transpose()
}

/// The bytes of the file at `path`, as [`read_bounded`] reads them.
pub(crate) fn read_bytes(path: &Path, max: u64) -> Result<Option<Vec<u8>>> {
    read_checked(path, max, || {})
}

/// [`read_bytes`], with `between` run after the first check and before the file is opened, so a test can swap or grow it there.
fn read_checked(path: &Path, max: u64, between: impl FnOnce()) -> Result<Option<Vec<u8>>> {
    match fs::metadata(path) {
        Ok(meta) if !meta.is_file() => return Err(ErrorKind::InvalidData.into()),
        Ok(meta) if meta.len() > max => return Err(ErrorKind::FileTooLarge.into()),
        Ok(_) => {}
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    }
    between();
    let file = fs::File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(ErrorKind::InvalidData.into());
    }
    let mut bytes = Vec::new();
    file.take(max.saturating_add(1)).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Err(ErrorKind::FileTooLarge.into());
    }
    Ok(Some(bytes))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::path::PathBuf;

    /// What `f` answers, which must come within a few seconds: a read that waits on a FIFO or reads /dev/zero without end fails.
    pub(crate) fn within<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(f());
        });
        rx.recv_timeout(std::time::Duration::from_secs(5))
            .expect("answered, never waited on")
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omnie-record-file-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(unix)]
    pub(crate) fn fifo(at: &Path) {
        let made = std::process::Command::new("mkfifo").arg(at).status().unwrap();
        assert!(made.success(), "the premise: a FIFO was made");
    }

    #[test]
    fn a_file_of_exactly_the_limit_is_read_and_one_byte_more_is_not() {
        let dir = scratch("limit");
        let at = dir.join("f.json");
        fs::write(&at, "x".repeat(100)).unwrap();
        assert_eq!(read_bounded(&at, 100).unwrap().map(|t| t.len()), Some(100));
        assert_eq!(read_bounded(&at, 99).unwrap_err().kind(), ErrorKind::FileTooLarge);
        assert_eq!(read_bounded(&dir.join("none.json"), 100).unwrap(), None);
        fs::write(&at, [0xff, 0xfe]).unwrap();
        assert_eq!(
            read_bounded(&at, 100).unwrap_err().kind(),
            ErrorKind::InvalidData,
            "not text"
        );
        fs::remove_dir_all(dir).unwrap();
    }

    /// A regular file at the first check, then something else by the time it is opened: the check after opening refuses it.
    #[cfg(unix)]
    #[test]
    fn a_file_swapped_after_the_check_is_refused_by_the_check_after_opening() {
        let dir = scratch("swap");
        let at = dir.join("f.json");
        for (case, to) in [("device", Path::new("/dev/zero")), ("folder", dir.as_path())] {
            fs::write(&at, "{}").unwrap();
            let swapped = at.clone();
            let swap = move || {
                fs::remove_file(&swapped).unwrap();
                std::os::unix::fs::symlink(to, &swapped).unwrap();
            };
            assert_eq!(
                read_checked(&at, 100, swap).unwrap_err().kind(),
                ErrorKind::InvalidData,
                "{case}"
            );
            fs::remove_file(&at).unwrap();
        }
        fs::remove_dir_all(dir).unwrap();
    }

    /// A file that grows after the check, past the limit (here by a terabyte, sparse): only `max + 1` bytes are read, and it
    /// is refused at once, never read whole.
    #[test]
    fn a_file_grown_after_the_check_is_read_no_further_than_the_limit() {
        let dir = scratch("grow");
        let at = dir.join("f.json");
        fs::write(&at, "{}").unwrap();
        let grown = at.clone();
        let refused = within(move || {
            let grow = || {
                fs::OpenOptions::new()
                    .write(true)
                    .open(&grown)
                    .unwrap()
                    .set_len(1 << 40)
                    .unwrap()
            };
            read_checked(&grown, 100, grow).map_err(|e| e.kind())
        });
        assert_eq!(refused, Err(ErrorKind::FileTooLarge));
        fs::remove_dir_all(dir).unwrap();
    }
}
