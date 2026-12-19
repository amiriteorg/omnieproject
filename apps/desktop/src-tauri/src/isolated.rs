//! Reading a spreadsheet in a separate, short-lived process.
//!
//! A spreadsheet is a file from anywhere, and the reader underneath (calamine) can be driven to use a
//! great deal of memory or time by a crafted file. A process that runs out of memory is killed outright,
//! with no chance to recover. So the app never parses a spreadsheet itself. It starts a copy of itself in
//! reading mode (`--omnie-read-budgetark <path>`), which:
//! - reads that one file;
//! - writes the result as JSON on stdout;
//! - exits.
//!
//! Two hard limits contain it:
//! - **memory:** the reading process caps its own allocator at [`MEMORY_LIMIT`]. An allocation past the cap
//!   fails, and Rust aborts the process.
//! - **time:** the app waits at most [`TIME_LIMIT`], then kills it.
//!
//! A file that crashes, stalls or floods the reader costs that one file, never the app or its other files.
//! `omnie-files`' own pre-scans refuse the patterns known to blow up; these limits hold for the rest.
//!
//! What this doesn't do: the reading process has no operating-system sandbox, so a flaw in a parser that
//! let a file run code would run it with the person's own rights. The limits bound memory and time only.
//! And any abort is counted as a file too large to read, though a stack overflow aborts the same way.

use std::io::Read;
use std::path::Path;
use std::process::{Command, ExitStatus, Stdio};
use std::time::{Duration, Instant};

use omnie_core::overview::Plan;
use serde::{Deserialize, Serialize};

use crate::plans::{read_one, view_one};
use omnie_files::plan::FileCode;
use omnie_files::view::WorkbookView;

/// The argument that puts the app in reading mode.
pub(crate) const READ_FLAG: &str = "--omnie-read-budgetark";
/// The same, for the sheet view: `--omnie-view-workbook <path> <sheet index, or ->`, one sheet of any workbook.
pub(crate) const VIEW_FLAG: &str = "--omnie-view-workbook";
/// How long one file may take. Reading a real Budgetark takes well under a second.
pub(crate) const TIME_LIMIT: Duration = Duration::from_secs(20);
/// The most a reading process may allocate. A real Budgetark takes a few MB.
pub(crate) const MEMORY_LIMIT: usize = 512 * 1024 * 1024;
/// A result is a project's few figures; anything this large is not one.
const MAX_OUTPUT: u64 = 256 * 1024;

/// What the reading process answers.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Answer {
    Plan(Box<Plan>),
    Problem(FileCode),
}

/// What the reading process answers for the sheet view.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum ViewAnswer {
    View(Box<WorkbookView>),
    Problem(FileCode),
}

/// In reading mode: reads the file named after [`READ_FLAG`], answers on stdout and returns the exit
/// code. `None` when the app wasn't started in reading mode.
pub(crate) fn run_from_args() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    let flag = args.next()?;
    #[cfg(debug_assertions)]
    if flag == TEST_ALLOCATE_FLAG {
        return Some(test_allocate(args.next()));
    }
    if flag != READ_FLAG && flag != VIEW_FLAG {
        return None;
    }
    if crate::ALLOCATOR.set_limit(MEMORY_LIMIT).is_err() {
        return Some(1);
    }
    if flag == VIEW_FLAG {
        let (Some(path), Some(sheet), None) = (args.next(), args.next(), args.next()) else {
            return Some(2);
        };
        let sheet = match sheet.to_str() {
            Some("-") => None,
            Some(index) => match index.parse::<usize>() {
                Ok(index) => Some(index),
                Err(_) => return Some(2),
            },
            None => return Some(2),
        };
        let path = Path::new(&path);
        let file = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
        let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(u64::MAX);
        let answer = match view_one(path, &file, size, sheet) {
            Ok(view) => ViewAnswer::View(Box::new(view)),
            Err(code) => ViewAnswer::Problem(code),
        };
        return match serde_json::to_string(&answer) {
            Ok(json) => {
                print_answer(&json);
                Some(0)
            }
            Err(_) => Some(1),
        };
    }
    let (Some(path), None) = (args.next(), args.next()) else {
        return Some(2);
    };
    let path = Path::new(&path);
    let file = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(u64::MAX);
    let answer = match read_one(path, &file, size) {
        Ok(plan) => Answer::Plan(Box::new(plan)),
        Err(code) => Answer::Problem(code),
    };
    match serde_json::to_string(&answer) {
        Ok(json) => {
            print_answer(&json);
            Some(0)
        }
        Err(_) => Some(1),
    }
}

/// Debug builds only: caps memory as reading mode does, then allocates the given number of MiB, so a test
/// can show the cap stops the process.
#[cfg(debug_assertions)]
pub(crate) const TEST_ALLOCATE_FLAG: &str = "--omnie-test-allocate";

#[cfg(debug_assertions)]
fn test_allocate(mib: Option<std::ffi::OsString>) -> i32 {
    let Some(mib) = mib.and_then(|m| m.to_str()?.parse::<usize>().ok()) else {
        return 2;
    };
    if crate::ALLOCATOR.set_limit(MEMORY_LIMIT).is_err() {
        return 1;
    }
    let bytes = mib.saturating_mul(1024 * 1024);
    let block = vec![1_u8; bytes];
    // Touch every page, so the memory is really used.
    if block.iter().step_by(4096).all(|&b| b == 1) {
        0
    } else {
        3
    }
}

#[allow(clippy::print_stdout)] // The reading process answers its parent on stdout; that is its only job.
fn print_answer(json: &str) {
    println!("{json}");
}

/// How a child process ended, when it didn't answer.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ChildFailure {
    /// It didn't start.
    NotStarted,
    /// It ran past the time limit and was killed.
    TimedOut,
    /// It ran out of the memory it may use and was stopped (an abort, on Unix).
    OutOfMemory,
    /// It crashed or exited without a usable answer.
    Failed,
}

/// An abort is how Rust stops a process whose allocation failed: here, the reading process past its cap.
#[cfg(unix)]
fn aborted(status: ExitStatus) -> bool {
    use std::os::unix::process::ExitStatusExt;
    const SIGABRT: i32 = 6;
    status.signal() == Some(SIGABRT)
}

#[cfg(not(unix))]
fn aborted(_status: ExitStatus) -> bool {
    false
}

/// Runs `command` with no stdin and no stderr, collects at most [`MAX_OUTPUT`] bytes of stdout, and kills
/// it after `limit`.
pub(crate) fn run_child(mut command: Command, limit: Duration) -> Result<Vec<u8>, ChildFailure> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| ChildFailure::NotStarted)?;
    // Read stdout on its own thread, so a child that fills the pipe can't block its own exit.
    let stdout = child.stdout.take();
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        if let Some(stdout) = stdout {
            let _ = stdout.take(MAX_OUTPUT.saturating_add(1)).read_to_end(&mut out);
        }
        out
    });
    let started = Instant::now();
    let status: ExitStatus = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return Err(ChildFailure::TimedOut);
            }
        }
    };
    let out = reader.join().map_err(|_| ChildFailure::Failed)?;
    if aborted(status) {
        return Err(ChildFailure::OutOfMemory);
    }
    if !status.success() || u64::try_from(out.len()).unwrap_or(u64::MAX) > MAX_OUTPUT {
        return Err(ChildFailure::Failed);
    }
    Ok(out)
}

/// Reads one Budgetark through a copy of `exe` in reading mode.
pub(crate) fn read_isolated(exe: &Path, path: &Path) -> Result<Plan, FileCode> {
    let mut command = Command::new(exe);
    command.arg(READ_FLAG).arg(path);
    match run_child(command, TIME_LIMIT) {
        Ok(out) => match serde_json::from_slice::<Answer>(&out) {
            Ok(Answer::Plan(plan)) => Ok(*plan),
            Ok(Answer::Problem(code)) => Err(code),
            Err(_) => Err(FileCode::Unreadable),
        },
        Err(ChildFailure::TimedOut) => Err(FileCode::TookTooLong),
        Err(ChildFailure::OutOfMemory) => Err(FileCode::TooLarge),
        Err(ChildFailure::NotStarted) => Err(FileCode::ReaderNotStarted),
        Err(ChildFailure::Failed) => Err(FileCode::Unreadable),
    }
}

/// One sheet of a workbook, for the sheet view, through a copy of `exe` in reading mode: the same limits as a Budgetark.
pub(crate) fn view_isolated(exe: &Path, path: &Path, sheet: Option<usize>) -> Result<WorkbookView, FileCode> {
    let mut command = Command::new(exe);
    command
        .arg(VIEW_FLAG)
        .arg(path)
        .arg(sheet.map_or_else(|| "-".to_owned(), |s| s.to_string()));
    match run_child(command, TIME_LIMIT) {
        Ok(out) => match serde_json::from_slice::<ViewAnswer>(&out) {
            Ok(ViewAnswer::View(view)) => Ok(*view),
            Ok(ViewAnswer::Problem(code)) => Err(code),
            Err(_) => Err(FileCode::Unreadable),
        },
        Err(ChildFailure::TimedOut) => Err(FileCode::TookTooLong),
        Err(ChildFailure::OutOfMemory) => Err(FileCode::TooLarge),
        Err(ChildFailure::NotStarted) => Err(FileCode::ReaderNotStarted),
        Err(ChildFailure::Failed) => Err(FileCode::Unreadable),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_child_that_stalls_is_killed_at_the_limit() {
        let mut sleep = Command::new("sleep");
        sleep.arg("30");
        let started = Instant::now();
        assert_eq!(
            run_child(sleep, Duration::from_millis(200)),
            Err(ChildFailure::TimedOut)
        );
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn a_child_that_fails_or_floods_gives_no_answer() {
        // Each a program and its arguments, no shell (the audit of 2026-12-07: semgrep's eng-rust-command-shell).
        // One that prints, then exits non-zero: what it printed isn't an answer.
        let mut fails = Command::new("ls");
        fails.args([".", "/nonexistent/omnie-desktop"]);
        assert_eq!(run_child(fails, TIME_LIMIT), Err(ChildFailure::Failed));
        let mut floods = Command::new("head");
        floods.args(["-c", "1000000", "/dev/zero"]);
        assert_eq!(run_child(floods, TIME_LIMIT), Err(ChildFailure::Failed));
        let mut answers = Command::new("printf");
        answers.arg("ok");
        assert_eq!(run_child(answers, TIME_LIMIT), Ok(b"ok".to_vec()));
    }

    #[test]
    fn a_missing_reader_is_a_reader_not_started_not_a_crash() {
        let missing = Path::new("/nonexistent/omnie-desktop");
        assert_eq!(
            read_isolated(missing, Path::new("/tmp/x.xlsx")),
            Err(FileCode::ReaderNotStarted)
        );
    }
}
