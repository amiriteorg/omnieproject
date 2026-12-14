//! Budget edits on the desktop: a project's revised cost budget, line by line, as the person sets it in Omnie (the owner's
//! choice for the release after 0.12.0, "Edit budgets in Omnie"). The rules (what is valid, setting and removing, the
//! limits, the JSON) are in `omnie_local::budget_edits`, shared with the web build; this keeps the file: beside the
//! settings, readable by the user alone (mode 0600), bounded when read, written whole or not at all, one lock for each
//! read and save. It never writes to the Budgetark: that file is only read (ADR-0008 decision 5). It is never sent
//! anywhere: not to an AI model, not to e-conomic or Omnie Connect, and not over MCP; the webview applies it to what it
//! shows (lib/adjust.ts). A test holds that the modules which send things never name it.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use omnie_local::budget_edits::*;
use tauri::State;

use crate::AppState;
use crate::record_file::read_bounded;
use crate::settings::write_private;

pub(crate) fn edits_path(settings_path: &Path) -> PathBuf {
    settings_path.with_file_name(FILE)
}

/// The saved edits; none when there is no file yet. A file larger than the limit is never read,
/// nor anything but a regular file (`read_bounded`).
pub(crate) fn load(path: &Path) -> Result<BudgetEdits, EditsError> {
    match read_bounded(path, MAX_BYTES) {
        Ok(Some(text)) => parse(&text),
        Ok(None) => Ok(BudgetEdits::default()),
        Err(_) => Err(EditsError::Unreadable),
    }
}

/// Saves the edits in place of those before, whole or not at all: written beside it, then renamed over it.
pub(crate) fn save(path: &Path, edits: &BudgetEdits) -> Result<(), EditsError> {
    let text = serialize(edits)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|_| EditsError::NotSaved)?;
    }
    let tmp = path.with_extension("json.tmp");
    write_private(&tmp, text.as_bytes()).map_err(|_| EditsError::NotSaved)?;
    fs::rename(&tmp, path).map_err(|_| {
        let _ = fs::remove_file(&tmp);
        EditsError::NotSaved
    })
}

/// The system clock, in seconds since 1970: what the desktop passes the shared rules as `now`.
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

#[tauri::command]
pub(crate) async fn budget_edits(state: State<'_, AppState>) -> Result<BudgetEdits, String> {
    let _held = state.edits_lock.lock().await;
    load(&state.edits_path).map_err(|e| e.code().to_owned())
}

/// Sets a line's revised budget, stamped now (or at `at`, the time it was first made, when it is kept or put back), and
/// answers with every edit as saved. Not over a file that can't be read: that one may hold edits the person would lose.
#[tauri::command]
pub(crate) async fn budget_edit_set(
    state: State<'_, AppState>,
    who: ProjectId,
    line: LineRef,
    amount: String,
    note: String,
    sheet: Option<String>,
    at: Option<String>,
) -> Result<BudgetEdits, String> {
    let _held = state.edits_lock.lock().await;
    let edits = load(&state.edits_path).map_err(|e| e.code().to_owned())?;
    let request = SetEdit {
        who,
        line,
        amount,
        note,
        sheet,
        at,
    };
    let edits = set(edits, request, now()).map_err(|e| e.code().to_owned())?;
    save(&state.edits_path, &edits).map_err(|e| e.code().to_owned())?;
    Ok(edits)
}

/// Removes a line's edit, so the Budgetark's own figure stands again, and answers with the rest as saved.
#[tauri::command]
pub(crate) async fn budget_edit_remove(
    state: State<'_, AppState>,
    project: String,
    line: LineRef,
) -> Result<BudgetEdits, String> {
    let _held = state.edits_lock.lock().await;
    let edits = load(&state.edits_path).map_err(|e| e.code().to_owned())?;
    let edits = remove(edits, &RemoveEdit { project, line });
    save(&state.edits_path, &edits).map_err(|e| e.code().to_owned())?;
    Ok(edits)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The desktop passes the system's clock to the shared rules, which read none: it is a moment after this fixed one
    /// (2026-12-11T10:40:12Z, written when the clock was passed in), and one the rules take as a stamp.
    #[test]
    fn the_clock_the_desktop_passes_is_the_systems_and_a_moment_the_rules_take() {
        const AFTER: u64 = 1_796_985_612;
        assert!(now() >= AFTER);
        assert!(is_stamp(&stamp(now())));
    }

    fn line(number: Option<&str>, name: &str) -> LineRef {
        LineRef {
            number: number.map(Into::into),
            name: name.into(),
        }
    }

    fn edit(project: &str, number: Option<&str>, name: &str, amount: &str) -> BudgetEdit {
        BudgetEdit {
            project: project.into(),
            project_name: "Strandvejen 12".into(),
            file: "036 - Strandvejen 12.xlsx".into(),
            line: line(number, name),
            amount: amount.into(),
            note: "Ekstra glas, aftalt".into(),
            sheet: Some("201628".into()),
            at: "2026-12-09T16:40:12Z".into(),
        }
    }

    fn edits() -> BudgetEdits {
        BudgetEdits {
            edits: vec![
                edit("036", Some("14"), "Glas", "250000"),
                edit("036", None, "Montage altaner (Timeløn)", "650000.5"),
            ],
        }
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omnie-budget-edits-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join(FILE)
    }

    #[test]
    fn no_file_is_no_edits_and_saved_edits_read_back() {
        let path = scratch("roundtrip");
        assert_eq!(load(&path), Ok(BudgetEdits::default()));
        save(&path, &edits()).unwrap();
        assert_eq!(load(&path), Ok(edits()));
        assert!(!path.with_extension("json.tmp").exists());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn the_file_is_beside_the_settings() {
        assert_eq!(
            edits_path(Path::new("/x/omnie/settings.json")),
            Path::new("/x/omnie/budget-edits.json")
        );
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_readable_by_the_user_alone() {
        use std::os::unix::fs::PermissionsExt;
        let path = scratch("mode");
        save(&path, &edits()).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_file_that_cant_be_read_is_an_error_and_is_left_as_it_is() {
        for (case, text) in [
            ("broken", "{\"edits\": ["),
            ("unknown-field", r#"{"edits":[],"more":1}"#),
            (
                "negative",
                r#"{"edits":[{"project":"1","line":{"number":null,"name":"x"},"amount":"-1","sheet":null,"at":"2026-12-09T16:40:12Z"}]}"#,
            ),
            (
                "twice",
                r#"{"edits":[{"project":"1","line":{"number":null,"name":"x"},"amount":"1","sheet":null,"at":"2026-12-09T16:40:12Z"},{"project":"1","line":{"number":null,"name":"x"},"amount":"2","sheet":null,"at":"2026-12-09T16:40:12Z"}]}"#,
            ),
        ] {
            let path = scratch(case);
            fs::write(&path, text).unwrap();
            assert_eq!(load(&path), Err(EditsError::Unreadable), "{case}");
            assert_eq!(fs::read_to_string(&path).unwrap(), text, "{case}: untouched");
            fs::remove_dir_all(path.parent().unwrap()).unwrap();
        }
    }

    #[test]
    fn an_edit_without_its_projects_name_or_file_reads_with_them_empty() {
        let path = scratch("older");
        let text = r#"{"edits":[{"project":"036","line":{"number":"14","name":"Glas"},"amount":"1","sheet":null,"at":"2026-12-09T16:40:12Z"}]}"#;
        fs::write(&path, text).unwrap();
        let read = load(&path).unwrap();
        assert_eq!(
            (read.edits[0].project_name.as_str(), read.edits[0].file.as_str()),
            ("", "")
        );
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn what_is_too_large_to_read_back_is_refused_before_anything_is_written() {
        // More edits than the limit: refused, and no file made.
        let path = scratch("too-many");
        let many = BudgetEdits {
            edits: (0..=MAX_EDITS)
                .map(|i| edit("036", None, &format!("Linje {i}"), "1"))
                .collect(),
        };
        assert_eq!(save(&path, &many), Err(EditsError::TooMany));
        assert!(!path.exists() && !path.with_extension("json.tmp").exists());
        // Within the limit but, at the widest text, past what `load` reads: refused, and the file before kept.
        save(&path, &edits()).unwrap();
        let before = fs::read_to_string(&path).unwrap();
        let wide = |n: usize| "€".repeat(n);
        let huge = BudgetEdits {
            edits: (0..MAX_EDITS)
                .map(|i| BudgetEdit {
                    project: format!("{i}"),
                    project_name: wide(PROJECT_NAME_CHARS),
                    file: wide(FILE_CHARS),
                    line: line(None, &wide(NAME_CHARS)),
                    amount: "1".into(),
                    note: wide(NOTE_CHARS),
                    sheet: None,
                    at: "2026-12-09T16:40:12Z".into(),
                })
                .collect(),
        };
        assert!(check(&huge).is_ok(), "the premise: every other rule holds");
        assert!(
            serde_json::to_string_pretty(&huge).unwrap().len() as u64 > MAX_BYTES,
            "the premise: it is too large"
        );
        assert_eq!(save(&path, &huge), Err(EditsError::TooMany));
        assert_eq!(fs::read_to_string(&path).unwrap(), before);
        assert!(!path.with_extension("json.tmp").exists());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_file_too_large_is_not_read() {
        let path = scratch("large");
        let f = fs::File::create(&path).unwrap();
        f.set_len(MAX_BYTES + 1).unwrap();
        assert_eq!(load(&path), Err(EditsError::Unreadable));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn what_breaks_a_rule_is_not_saved() {
        let path = scratch("rules");
        save(&path, &edits()).unwrap();
        let before = fs::read_to_string(&path).unwrap();
        let with = |change: &dyn Fn(&mut BudgetEdit)| {
            let mut e = edits();
            change(&mut e.edits[0]);
            e
        };
        let cases: Vec<(&str, BudgetEdits, EditsError)> = vec![
            ("no project", with(&|e| e.project = String::new()), EditsError::Invalid),
            (
                "long project name",
                with(&|e| e.project_name = "x".repeat(202)),
                EditsError::Invalid,
            ),
            (
                "control in project name",
                with(&|e| e.project_name = "Strand\tvejen".into()),
                EditsError::Invalid,
            ),
            (
                "reordering file",
                with(&|e| e.file = "a\u{202E}.xlsx".into()),
                EditsError::Invalid,
            ),
            ("long file", with(&|e| e.file = "x".repeat(256)), EditsError::Invalid),
            (
                "untrimmed project",
                with(&|e| e.project = " 036".into()),
                EditsError::Invalid,
            ),
            (
                "long project",
                with(&|e| e.project = "1".repeat(42)),
                EditsError::Invalid,
            ),
            (
                "empty number",
                with(&|e| e.line.number = Some(String::new())),
                EditsError::Invalid,
            ),
            (
                "long name",
                with(&|e| e.line.name = "x".repeat(82)),
                EditsError::Invalid,
            ),
            (
                "control character",
                with(&|e| e.line.name = "Gl\nas".into()),
                EditsError::Invalid,
            ),
            (
                "reordering mark",
                with(&|e| e.note = "a \u{202E}b".into()),
                EditsError::Invalid,
            ),
            ("long note", with(&|e| e.note = "x".repeat(201)), EditsError::Invalid),
            (
                "untrimmed note",
                with(&|e| e.note = "glas ".into()),
                EditsError::Invalid,
            ),
            (
                "sheet not an amount",
                with(&|e| e.sheet = Some("1.234,50".into())),
                EditsError::Invalid,
            ),
            (
                "not a stamp",
                with(&|e| e.at = "9. december".into()),
                EditsError::Invalid,
            ),
            ("negative", with(&|e| e.amount = "-5".into()), EditsError::InvalidAmount),
            (
                "three decimals",
                with(&|e| e.amount = "5.125".into()),
                EditsError::InvalidAmount,
            ),
            (
                "Danish",
                with(&|e| e.amount = "1.234,50".into()),
                EditsError::InvalidAmount,
            ),
            (
                "twice",
                with(&|e| e.line = line(None, "Montage altaner (Timeløn)")),
                EditsError::Invalid,
            ),
        ];
        for (case, bad, why) in cases {
            assert_eq!(save(&path, &bad), Err(why), "{case}");
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), before);
        // The sheet's own figure may be below zero, a blank (none), and a line may have no number.
        let edge = with(&|e| {
            e.sheet = Some("-1500.25".into());
            e.line.number = None;
            e.note = String::new();
        });
        assert_eq!(save(&path, &edge), Ok(()));
        let blank = with(&|e| e.sheet = None);
        assert_eq!(save(&path, &blank), Ok(()));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// Every Rust source in `dir` and the folders under it.
    fn sources(dir: &Path, found: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                sources(&path, found);
            } else if path.extension().is_some_and(|e| e == "rs") {
                found.push(path);
            }
        }
    }

    /// Budget edits stay on this computer and out of what goes to an AI: only this module and the app's wiring
    /// (lib.rs) name them, so no other module of the app (the AI, the MCP server, the commands, connecting, export,
    /// the reading process) and no crate (omnie-ai, omnie-connect, …) can send them. Found at test time, so a new
    /// module is held too. A change that names them elsewhere is a change to this test, and needs the owner's say.
    #[test]
    fn nothing_but_this_module_and_the_wiring_names_budget_edits() {
        let app = Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut found = Vec::new();
        sources(&app.join("src"), &mut found);
        for krate in fs::read_dir(app.join("../../../crates")).unwrap() {
            let src = krate.unwrap().path().join("src");
            if src.is_dir() {
                sources(&src, &mut found);
            }
        }
        // This module, the app's wiring (lib.rs), the shared rules' own module and wiring in omnie-local, and the web
        // build's one adapter for them (omnie-wasm's local.rs): the only places outside the app that may name it. No crate
        // that reaches an AI provider, e-conomic or Omnie Connect depends on omnie-local (crates/omnie-local/tests/
        // isolation.rs holds that).
        let local = app.join("../../../crates/omnie-local/src");
        let wasm = app.join("../../../crates/omnie-wasm/src/local.rs");
        let allowed = [
            app.join("src/budget_edits.rs"),
            app.join("src/lib.rs"),
            local.join("budget_edits.rs"),
            local.join("lib.rs"),
            wasm,
        ];
        let checked: Vec<&PathBuf> = found.iter().filter(|p| !allowed.contains(p)).collect();
        assert!(
            checked.len() > 40,
            "the premise: the modules were found ({})",
            checked.len()
        );
        assert!(
            checked.iter().any(|p| p.ends_with("src/ai.rs")),
            "the AI module is held"
        );
        assert!(
            checked.iter().any(|p| p.ends_with("src/mcp.rs")),
            "the MCP server is held"
        );
        for path in checked {
            let lower = fs::read_to_string(path).unwrap().to_lowercase();
            for word in ["budget_edit", "budget-edit", "budgetedit"] {
                assert!(!lower.contains(word), "{} names {word}", path.display());
            }
        }
    }

    /// The review of #63: a FIFO in the file's place is refused at once as unreadable, never waited on (`read_bounded`).
    #[cfg(unix)]
    #[test]
    fn a_fifo_in_the_files_place_is_refused_never_waited_on() {
        use crate::record_file::tests::{fifo, within};
        let path = scratch("fifo");
        fifo(&path);
        let at = path.clone();
        assert_eq!(within(move || load(&at)), Err(EditsError::Unreadable));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
