//! The app's reading mode, run as the app runs it: its own executable, one file, the answer on stdout.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use std::process::Command;

fn read(path: &std::path::Path) -> (i32, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_omnie-desktop"))
        .arg("--omnie-read-budgetark")
        .arg(path)
        .output()
        .unwrap();
    (out.status.code().unwrap_or(-1), String::from_utf8(out.stdout).unwrap())
}

#[test]
fn reading_mode_answers_for_one_file_and_opens_no_window() {
    let dir = std::env::temp_dir().join(format!("omnie-reading-mode-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let junk = dir.join("broken.xlsx");
    std::fs::write(&junk, b"not a workbook").unwrap();
    let (code, out) = read(&junk);
    assert_eq!(code, 0);
    let answer: serde_json::Value = serde_json::from_str(out.trim()).unwrap();
    assert!(answer.get("problem").is_some(), "{answer}");

    let (code, out) = read(&dir.join("missing.xlsx"));
    assert_eq!(code, 0);
    assert!(out.contains("\"problem\""), "{out}");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn reading_mode_takes_exactly_one_path() {
    let out = Command::new(env!("CARGO_BIN_EXE_omnie-desktop"))
        .args(["--omnie-read-budgetark", "a.xlsx", "b.xlsx"])
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(2));
    assert!(out.stdout.is_empty());
}

/// The reading process caps its own memory: within the cap it runs, past it the allocation fails and Rust
/// aborts the process, which the app counts as a file too large to read. Only debug builds carry the probe:
/// in a release build the flag would start the whole app.
#[cfg(all(unix, debug_assertions))]
#[test]
fn a_reading_process_cannot_take_more_than_its_memory_cap() {
    use std::os::unix::process::ExitStatusExt;
    let run = |mib: &str| {
        Command::new(env!("CARGO_BIN_EXE_omnie-desktop"))
            .args(["--omnie-test-allocate", mib])
            .output()
            .unwrap()
            .status
    };
    assert_eq!(run("64").code(), Some(0));
    let over = run("1024");
    assert_eq!(over.signal(), Some(6), "{over:?}");
}

fn view(path: &std::path::Path, sheet: &str) -> (i32, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_omnie-desktop"))
        .arg("--omnie-view-workbook")
        .arg(path)
        .arg(sheet)
        .output()
        .unwrap();
    (out.status.code().unwrap_or(-1), String::from_utf8(out.stdout).unwrap())
}

/// The sheet view's reading mode: one sheet of any workbook, the same process and limits as a Budgetark.
#[test]
fn the_sheet_views_reading_mode_answers_a_sheet_or_the_files_problem() {
    let dir = std::env::temp_dir().join(format!("omnie-view-mode-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let list = dir.join("liste.tsv");
    std::fs::write(&list, b"Navn\tAntal\nAltan\t3\n").unwrap();
    for sheet in ["-", "0", "7"] {
        let (code, out) = view(&list, sheet);
        assert_eq!(code, 0, "{sheet}");
        let answer: serde_json::Value = serde_json::from_str(out.trim()).unwrap();
        let shown = &answer["view"]["sheet"];
        assert_eq!(shown["totalRows"], 2, "{answer}");
        assert_eq!(shown["rows"][1][1], "3", "{answer}");
    }
    let junk = dir.join("broken.xlsx");
    std::fs::write(&junk, b"not a workbook").unwrap();
    let (code, out) = view(&junk, "-");
    assert_eq!(code, 0);
    assert!(out.contains("\"problem\""), "{out}");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn the_sheet_views_reading_mode_takes_a_path_and_a_sheet_and_nothing_else() {
    for args in [
        &["a.xlsx"][..],
        &["a.xlsx", "x"],
        &["a.xlsx", "-1"],
        &["a.xlsx", "0", "b"],
    ] {
        let out = Command::new(env!("CARGO_BIN_EXE_omnie-desktop"))
            .arg("--omnie-view-workbook")
            .args(args)
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(2), "{args:?}");
        assert!(out.stdout.is_empty());
    }
}
