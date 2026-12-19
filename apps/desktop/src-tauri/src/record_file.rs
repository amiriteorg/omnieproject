//! Reading a file the app keeps beside its settings (its records, the settings themselves) or a Budgetark the person chose,
//! bounded (the audit of #62): the reader is `omnie_fs`'s, shared with the crates that read Omnie Connect's settings and the
//! pairings, and its tests are there. The app's modules name it through here.

pub(crate) use omnie_fs::{read_bounded, read_bytes};

#[cfg(test)]
pub(crate) mod tests {
    use std::path::Path;

    /// What `f` answers, which must come within a few seconds: a read that waits on a FIFO or reads /dev/zero without end fails.
    pub(crate) fn within<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(f());
        });
        rx.recv_timeout(std::time::Duration::from_secs(5))
            .expect("answered, never waited on")
    }

    #[cfg(unix)]
    pub(crate) fn fifo(at: &Path) {
        let made = std::process::Command::new("mkfifo").arg(at).status().unwrap();
        assert!(made.success(), "the premise: a FIFO was made");
    }
}
