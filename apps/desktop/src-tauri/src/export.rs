//! Saving an export (ADR-0002 decision 7: a report a user exports is a document delivered to them, and decision 5:
//! each figure from a source carries when it was read). The webview builds the file's content from what it shows,
//! with its labels and number formats (ADR-0008 decision 9): a CSV file's text, or a workbook's cells, which
//! `omnie_files::xlsx_write` writes as an `.xlsx` file (DESK-007). This asks the person where to save it, with
//! the system's own dialog, and writes it there. The webview gets no path and no other file access: it only
//! suggests a name, which must be a plain file name of the kind it saves.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use omnie_files::xlsx_write::{Book, WriteError, write_xlsx};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

/// The most an export may hold: a list of 500 projects is well under a megabyte.
const MAX_BYTES: usize = 16 * 1024 * 1024;

/// What kind of file an export is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Csv,
    Xlsx,
}

impl Kind {
    fn extension(self) -> &'static str {
        match self {
            Kind::Csv => "csv",
            Kind::Xlsx => "xlsx",
        }
    }

    /// The file type's name in the save dialog.
    fn filter(self) -> &'static str {
        match self {
            Kind::Csv => "CSV",
            Kind::Xlsx => "Excel",
        }
    }

    /// What the file starts with: the byte-order mark for CSV, nothing for a workbook (a zip archive).
    fn mark(self) -> &'static [u8] {
        match self {
            Kind::Csv => BYTE_ORDER_MARK,
            Kind::Xlsx => b"",
        }
    }
}
const MAX_NAME_CHARS: usize = 120;
/// Excel reads a CSV file as UTF-8, æ, ø and å included, only when it starts with this mark.
const BYTE_ORDER_MARK: &[u8] = "\u{FEFF}".as_bytes();

/// Characters that show as nothing or reorder text unseen: a name holding one could read as something it isn't.
fn invisible(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{061C}'
            | '\u{115F}'
            | '\u{1160}'
            | '\u{180E}'
            | '\u{200B}'..='\u{200F}'
            | '\u{2028}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{3164}'
            | '\u{FE00}'..='\u{FE0F}'
            | '\u{FEFF}'
            | '\u{FFA0}'
            | '\u{E0000}'..='\u{E0FFF}'
    )
}

/// Names Windows keeps for devices, whatever their extension: "CON.csv" is not a file there.
fn reserved_on_windows(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$") {
        return true;
    }
    // COM and LPT with one digit, 0 to 9, or a superscript ¹, ² or ³.
    let port = stem.strip_prefix("COM").or_else(|| stem.strip_prefix("LPT"));
    port.is_some_and(|rest| {
        let mut chars = rest.chars();
        matches!((chars.next(), chars.next()), (Some('0'..='9' | '¹' | '²' | '³'), None))
    })
}

/// Whether the webview's suggested name is a plain file name of the kind: no folder, nothing a file system
/// treats specially, no control or invisible characters, not hidden, not a name Windows keeps for a device.
pub(crate) fn valid_name(name: &str, kind: Kind) -> bool {
    let chars = name.chars().count();
    let ending = format!(".{}", kind.extension());
    (ending.len() + 1..=MAX_NAME_CHARS).contains(&chars)
        && name.to_lowercase().ends_with(&ending)
        && !name.starts_with('.')
        && !reserved_on_windows(name)
        && !name.chars().any(|c| {
            c.is_control() || invisible(c) || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
}

/// The path the person chose, with the kind's extension added if they left it off (a trailing dot is dropped
/// first, so "b." is "b.csv", not "b..csv").
pub(crate) fn with_extension(path: PathBuf, kind: Kind) -> PathBuf {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ending = format!(".{}", kind.extension());
    if name.to_lowercase().ends_with(&ending) {
        return path;
    }
    // Spaces and dots at the end go first, as Windows drops them: "x.csv " is "x.csv", "b." is "b.csv".
    let trimmed = name.trim_end_matches(['.', ' ']);
    if trimmed.to_lowercase().ends_with(&ending) {
        return path.with_file_name(trimmed);
    }
    path.with_file_name(format!(
        "{}{ending}",
        if trimmed.is_empty() { "export" } else { trimmed }
    ))
}

/// Why the chosen file can't be written, before anything is: a name the dialog didn't ask about (an extension was added
/// and a file of that name is there, so the dialog's "Replace?" was about another file), or a read-only file.
pub(crate) fn refusal(chosen: &Path, path: &Path) -> Option<&'static str> {
    let existing = fs::metadata(path).ok()?;
    if chosen != path {
        return Some("export-exists");
    }
    existing.permissions().readonly().then_some("export-read-only")
}

/// Writes the file, `mark` then `bytes`, beside its target under a name no one else has, then moves it into place:
/// a failed write never leaves half a file, and an existing file of the same temporary name is never followed or
/// overwritten. With `replace` off, a file that appeared at `path` meanwhile is left alone and the write fails
/// with `AlreadyExists`.
pub(crate) fn write_atomically(path: &Path, mark: &[u8], bytes: &[u8], replace: bool) -> std::io::Result<()> {
    let dir = path.parent().ok_or_else(|| std::io::Error::other("no folder"))?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let temporary = dir.join(format!(".omnie-export-{}-{stamp}.tmp", std::process::id()));
    // A file it replaces keeps its permissions: a private export stays private.
    let keep = fs::metadata(path).ok().map(|m| m.permissions());
    let written = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .and_then(|mut file| {
            // Before a byte is in it, so a private export is never readable by others, even for a moment.
            if let Some(permissions) = keep {
                file.set_permissions(permissions)?;
            }
            file.write_all(mark)?;
            file.write_all(bytes)?;
            file.sync_all()
        })
        .and_then(|()| {
            if replace {
                fs::rename(&temporary, path)
            } else {
                // A link fails if the name is taken, where a rename would replace it; then the temporary goes. A
                // drive without links (FAT, exFAT, some network shares) gets a rename while the name is still free.
                match fs::hard_link(&temporary, path) {
                    Ok(()) => fs::remove_file(&temporary),
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Err(e),
                    Err(_) if path.exists() => Err(std::io::ErrorKind::AlreadyExists.into()),
                    Err(_) => fs::rename(&temporary, path),
                }
            }
        });
    if written.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    written
}

/// Asks where to save `content` as `name`, a CSV file, and saves it. Returns the saved file's name, or `None` if
/// the person cancelled.
#[tauri::command]
pub(crate) async fn save_export(
    app: tauri::AppHandle,
    name: String,
    content: String,
) -> Result<Option<String>, String> {
    if !valid_name(&name, Kind::Csv) {
        return Err("invalid-request".into());
    }
    if content.len() > MAX_BYTES {
        return Err("export-too-large".into());
    }
    save(app, name, Kind::Csv, content.into_bytes()).await
}

/// Asks where to save `book` as `name`, an Excel workbook, and saves it. The workbook is written first, so a
/// request it can't be written from is refused before the dialog opens.
#[tauri::command]
pub(crate) async fn save_workbook(app: tauri::AppHandle, name: String, book: Book) -> Result<Option<String>, String> {
    if !valid_name(&name, Kind::Xlsx) {
        return Err("invalid-request".into());
    }
    let bytes = tauri::async_runtime::spawn_blocking(move || write_xlsx(&book))
        .await
        .map_err(|_| "export-not-saved".to_owned())?
        .map_err(|e| match e {
            WriteError::TooLarge => "export-too-large".to_owned(),
            WriteError::Archive => "export-not-saved".to_owned(),
            _ => "invalid-request".to_owned(),
        })?;
    if bytes.len() > MAX_BYTES {
        return Err("export-too-large".into());
    }
    save(app, name, Kind::Xlsx, bytes).await
}

/// The dialog and the write, for either kind.
async fn save(app: tauri::AppHandle, name: String, kind: Kind, bytes: Vec<u8>) -> Result<Option<String>, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    let mut dialog = app.dialog().file();
    // On the app's window, so the person sees it belongs there and answers it before going on.
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    dialog
        .set_file_name(&name)
        .add_filter(kind.filter(), &[kind.extension()])
        .save_file(move |picked| {
            let _ = send.send(picked.and_then(|p| p.into_path().ok()));
        });
    let Some(chosen): Option<PathBuf> = receive.await.ok().flatten() else {
        return Ok(None);
    };
    if !chosen.is_absolute() {
        return Err("invalid-request".into());
    }
    let path = with_extension(chosen.clone(), kind);
    if let Some(why) = refusal(&chosen, &path) {
        return Err(why.into());
    }
    let saved = path.file_name().map(|n| n.to_string_lossy().into_owned());
    // Only a file the dialog asked about may be replaced: with the extension added, one that appears meanwhile
    // isn't.
    let replace = chosen == path;
    tauri::async_runtime::spawn_blocking(move || write_atomically(&path, kind.mark(), &bytes, replace))
        .await
        .map_err(|_| "export-not-saved".to_owned())?
        .map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists {
                "export-exists".to_owned()
            } else {
                "export-not-saved".to_owned()
            }
        })?;
    Ok(saved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_plain_csv_file_name_is_taken() {
        for good in [
            "projekter-2026-12-07.csv",
            "Økonomi 036 Strandvejen.CSV",
            "a.csv",
            "CONTRACT.csv",
            "COM10.csv",
            "console.csv",
        ] {
            assert!(valid_name(good, Kind::Csv), "{good}");
        }
        for bad in [
            "",
            ".csv",
            "../projekter.csv",
            "/tmp/x.csv",
            "C:\\x.csv",
            "a/b.csv",
            ".hidden.csv",
            "projekter.xlsx",
            "projekter.csv.exe",
            "pro\u{0}jekter.csv",
            "pro\njekter.csv",
            "a:b.csv",
            "a|b.csv",
            "CON.csv",
            "com1.CSV",
            "nul .csv",
            "LPT9.csv",
            "vsc\u{202E}.csv",
            "a\u{200B}b.csv",
            "a\u{2028}b.csv",
            "COM0.csv",
            "COM¹.csv",
            "lpt².csv",
            "CONIN$.csv",
            "conout$.csv",
            "a\u{061C}b.csv",
            "a\u{00AD}b.csv",
            "a\u{FE0F}b.csv",
            "a\u{E0041}b.csv",
            "a\u{3164}b.csv",
        ] {
            assert!(!valid_name(bad, Kind::Csv), "{bad:?}");
        }
        assert!(!valid_name(&format!("{}.csv", "x".repeat(MAX_NAME_CHARS)), Kind::Csv));
    }

    #[test]
    fn a_workbook_takes_only_a_plain_xlsx_file_name() {
        for good in ["projekter-2026-12-07.xlsx", "Økonomi 036.XLSX", "a.xlsx"] {
            assert!(valid_name(good, Kind::Xlsx), "{good}");
        }
        for bad in [
            ".xlsx",
            "a.csv",
            "a.xls",
            "a.xlsx.csv",
            "a.xlsm",
            "../a.xlsx",
            "CON.xlsx",
            "a\u{202E}b.xlsx",
        ] {
            assert!(!valid_name(bad, Kind::Xlsx), "{bad:?}");
        }
        assert!(!valid_name("a.xlsx", Kind::Csv));
        assert_eq!(with_extension("/a/b".into(), Kind::Xlsx), PathBuf::from("/a/b.xlsx"));
        assert_eq!(
            with_extension("/a/b.XLSX".into(), Kind::Xlsx),
            PathBuf::from("/a/b.XLSX")
        );
        assert_eq!(
            with_extension("/a/b.csv".into(), Kind::Xlsx),
            PathBuf::from("/a/b.csv.xlsx")
        );
        assert_eq!(
            with_extension("/a/b.xlsx. ".into(), Kind::Xlsx),
            PathBuf::from("/a/b.xlsx")
        );
    }

    // What the webview sends (apps/desktop/src/lib/book-case.json, which its tests build): read as strictly as the
    // command reads it, written, and read back by Omnie's own reader.
    #[test]
    fn the_webviews_workbook_is_taken_written_and_reads_back() {
        use omnie_files::{Cell, SheetReader};
        let book: Book = serde_json::from_str(include_str!("../../src/lib/book-case.json")).unwrap();
        let bytes = write_xlsx(&book).unwrap();
        let mut read = omnie_files::open(bytes, "case.xlsx").unwrap();
        let names: Vec<String> = read.sheets().iter().map(|s| s.name.clone()).collect();
        assert_eq!(
            names,
            [
                "Projekter",
                "Omkostninger efter type",
                "Måned for måned",
                "Til underskrift",
                "Tidslinje",
                "Alle projekter, måned for måned",
                "Stade"
            ]
        );
        let list = read.read(0).unwrap();
        assert_eq!(list.cell(2, 0), Some(&Cell::text("Nr.")));
        assert_eq!(list.cell(3, 3), Some(&Cell::number("1840000")));
        // Not an exact decimal: sent, and written, as text.
        assert_eq!(list.cell(3, 9), Some(&Cell::text("1e5")));
        // What waits on a signature, last: the amount a number, how many a whole number.
        assert_eq!(list.cell(2, 16), Some(&Cell::text("Ikke underskrevet")));
        assert_eq!(list.cell(3, 16), Some(&Cell::number("34000")));
        assert_eq!(list.cell(3, 17), Some(&Cell::number("2")));
        assert_eq!(list.cell(4, 16), None, "nothing waiting is an empty cell, never 0");
        let costs = read.read(1).unwrap();
        assert_eq!(costs.cell(0, 0), Some(&Cell::text("036 Strandvejen 12")));
        assert_eq!(costs.cell(5, 3), Some(&Cell::number("100")));
        assert_eq!(costs.cell(5, 4), None, "an unreadable figure is an empty cell");
        // Til underskrift: each change by its words, its figure a number, a broken one an empty cell with why.
        let to_sign = read.read(3).unwrap();
        assert_eq!(
            to_sign.cell(5, 0),
            Some(&Cell::text("Tillægsaftale nr. 2 Radiator (ikke underskrevet)"))
        );
        assert_eq!(to_sign.cell(5, 1), Some(&Cell::number("34000")));
        assert_eq!(to_sign.cell(5, 3), Some(&Cell::text("B5")));
        assert_eq!(to_sign.cell(6, 1), None, "an unreadable figure is an empty cell");
        // The timeline's counts are whole numbers.
        let timeline = read.read(4).unwrap();
        assert_eq!(timeline.cell(3, 5), Some(&Cell::number("12")));
        assert_eq!(timeline.cell(3, 6), Some(&Cell::number("9")));
        // A share is the part of one Excel has it as, and a total the figure Omnie worked out, beside its formula.
        let stades = read.read(6).unwrap();
        assert_eq!(stades.cell(0, 0), Some(&Cell::text("Stade")));
        assert_eq!(stades.cell(5, 3), Some(&Cell::number("0.95")));
        assert_eq!(stades.cell(7, 4), Some(&Cell::number("3017468.4")));
    }

    #[test]
    fn a_workbook_is_written_without_the_csv_mark() {
        let dir = std::env::temp_dir().join(format!("omnie-export-xlsx-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("projekter.xlsx");
        write_atomically(&path, Kind::Xlsx.mark(), b"PK\x03\x04", false).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"PK\x03\x04");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_chosen_path_gets_csv_added_only_when_it_lacks_it() {
        assert_eq!(with_extension("/a/b.csv".into(), Kind::Csv), PathBuf::from("/a/b.csv"));
        assert_eq!(with_extension("/a/b.CSV".into(), Kind::Csv), PathBuf::from("/a/b.CSV"));
        assert_eq!(with_extension("/a/b".into(), Kind::Csv), PathBuf::from("/a/b.csv"));
        assert_eq!(
            with_extension("/a/b.txt".into(), Kind::Csv),
            PathBuf::from("/a/b.txt.csv")
        );
        assert_eq!(with_extension("/a/b.".into(), Kind::Csv), PathBuf::from("/a/b.csv"));
        assert_eq!(with_extension("/a/.csv".into(), Kind::Csv), PathBuf::from("/a/.csv"));
        assert_eq!(with_extension("/a/x.csv ".into(), Kind::Csv), PathBuf::from("/a/x.csv"));
        assert_eq!(with_extension("/a/x. . ".into(), Kind::Csv), PathBuf::from("/a/x.csv"));
    }

    // With .csv added, a file that appears between the check and the write isn't replaced (the re-check of #29).
    #[test]
    fn without_replace_a_file_that_appeared_meanwhile_is_left_alone() {
        let dir = std::env::temp_dir().join(format!("omnie-export-noreplace-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("rapport.csv");
        write_atomically(&path, BYTE_ORDER_MARK, b"first", false).unwrap();
        let error = write_atomically(&path, BYTE_ORDER_MARK, b"second", false).unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(&fs::read(&path).unwrap()[BYTE_ORDER_MARK.len()..], b"first");
        let left: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name())
            .collect();
        assert_eq!(left, ["rapport.csv"], "no temporary file left");
        fs::remove_dir_all(&dir).unwrap();
    }

    // The dialog asks "Replace?" about the name it returns; with .csv added, it never asked about the file that
    // would be replaced (the review of #29).
    #[test]
    fn a_file_the_dialog_didnt_ask_about_or_a_read_only_one_is_not_replaced() {
        let dir = std::env::temp_dir().join(format!("omnie-export-refuse-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let typed = dir.join("rapport");
        let with = dir.join("rapport.csv");
        assert_eq!(refusal(&typed, &with), None, "nothing there: written");
        fs::write(&with, "old").unwrap();
        assert_eq!(refusal(&typed, &with), Some("export-exists"));
        assert_eq!(refusal(&with, &with), None, "chosen in the dialog: replaced");
        let mut read_only = fs::metadata(&with).unwrap().permissions();
        read_only.set_readonly(true);
        fs::set_permissions(&with, read_only).unwrap();
        assert_eq!(refusal(&with, &with), Some("export-read-only"));
        let mut writable = fs::metadata(&with).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        writable.set_readonly(false);
        fs::set_permissions(&with, writable).unwrap();
        fs::remove_dir_all(&dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_replaced_file_keeps_its_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("omnie-export-mode-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("privat.csv");
        fs::write(&path, "old").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        write_atomically(&path, BYTE_ORDER_MARK, b"new", true).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_export_is_written_whole_with_its_mark_and_replaces_an_old_one() {
        let dir = std::env::temp_dir().join(format!("omnie-export-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("projekter.csv");
        fs::write(&path, "old").unwrap();
        write_atomically(
            &path,
            BYTE_ORDER_MARK,
            "Nr.;Projekt\r\n036;Prøvevej\r\n".as_bytes(),
            true,
        )
        .unwrap();
        let written = fs::read(&path).unwrap();
        assert!(written.starts_with(BYTE_ORDER_MARK));
        assert_eq!(
            &written[BYTE_ORDER_MARK.len()..],
            "Nr.;Projekt\r\n036;Prøvevej\r\n".as_bytes()
        );
        // Nothing is left beside it.
        let left: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name())
            .collect();
        assert_eq!(left, ["projekter.csv"]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_failed_write_leaves_nothing_behind() {
        let dir = std::env::temp_dir().join(format!("omnie-export-fail-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        // The target is a folder: the rename fails, and the temporary file goes.
        let target = dir.join("taken.csv");
        fs::create_dir_all(target.join("inside")).unwrap();
        assert!(write_atomically(&target, BYTE_ORDER_MARK, b"x", true).is_err());
        let left: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name())
            .collect();
        assert_eq!(left, ["taken.csv"]);
        fs::remove_dir_all(&dir).unwrap();
    }
}
