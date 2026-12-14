//! Phases on the desktop: where a project is in its lifecycle (master plan §3.2, DESK-076), as the person sets it on the
//! project's page. The rules (the lifecycle, validation, numbering, the "today" no date may pass) are in
//! `omnie_local::phases`, shared with the web build; this keeps the file: beside the settings, readable by the user alone
//! (mode 0600), bounded when read, written whole or not at all, one lock for each read and save. It is never sent
//! anywhere: not to an AI model, not to e-conomic or Omnie Connect, and not over MCP; only the webview shows it. A test
//! holds that no other module names it (and this one names none of the other kept files, which their own tests hold).

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use omnie_local::phases::*;
use tauri::State;

use crate::AppState;
use crate::record_file::read_bounded;
use crate::settings::write_private;

pub(crate) fn phases_path(settings_path: &Path) -> PathBuf {
    settings_path.with_file_name(FILE)
}

/// The saved phases; none when there is no file yet. A file that can't be read is an error, never none: it may hold
/// what the person set. A file larger than the limit is never read,
/// nor anything but a regular file (`read_bounded`).
pub(crate) fn load(path: &Path) -> Result<Phases, PhasesError> {
    match read_bounded(path, MAX_BYTES) {
        Ok(Some(text)) => parse(&text),
        Ok(None) => Ok(Phases::default()),
        Err(_) => Err(PhasesError::Unreadable),
    }
}

/// Saves the phases in place of those before, whole or not at all: written beside it, then renamed over it.
pub(crate) fn save(path: &Path, phases: &Phases) -> Result<(), PhasesError> {
    let text = serialize(phases)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|_| PhasesError::NotSaved)?;
    }
    let tmp = path.with_extension("json.tmp");
    write_private(&tmp, text.as_bytes()).map_err(|_| PhasesError::NotSaved)?;
    fs::rename(&tmp, path).map_err(|_| {
        let _ = fs::remove_file(&tmp);
        PhasesError::NotSaved
    })
}

/// The system clock, in seconds since 1970: what the desktop passes the shared rules as `now`.
fn seconds_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

#[tauri::command]
pub(crate) async fn phases(state: State<'_, AppState>) -> Result<Phases, String> {
    let _held = state.phases_lock.lock().await;
    load(&state.phases_path).map_err(|e| e.code().to_owned())
}

/// Sets a project's phase from a date, recorded now, and answers with every change as saved. Not over a file that
/// can't be read: that one may hold changes the person would lose.
#[tauri::command]
pub(crate) async fn phase_set(
    state: State<'_, AppState>,
    project: String,
    project_name: String,
    phase: String,
    from: String,
) -> Result<Phases, String> {
    let _held = state.phases_lock.lock().await;
    let phases = load(&state.phases_path).map_err(|e| e.code().to_owned())?;
    let request = SetPhase {
        project,
        project_name,
        phase,
        from,
    };
    let phases = set(phases, request, seconds_now()).map_err(|e| e.code().to_owned())?;
    save(&state.phases_path, &phases).map_err(|e| e.code().to_owned())?;
    Ok(phases)
}

/// Removes one of a project's changes (Fortryd, after setting it), and answers with the rest as saved.
#[tauri::command]
pub(crate) async fn phase_remove(state: State<'_, AppState>, project: String, id: u64) -> Result<Phases, String> {
    let _held = state.phases_lock.lock().await;
    let phases = load(&state.phases_path).map_err(|e| e.code().to_owned())?;
    let phases = remove(phases, &RemovePhase { project, id });
    save(&state.phases_path, &phases).map_err(|e| e.code().to_owned())?;
    Ok(phases)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The desktop passes the system's clock to the shared rules, which read none: it is a moment after this fixed one
    /// (2026-12-11T10:40:12Z, written when the clock was passed in), and one the rules take as a stamp.
    #[test]
    fn the_clock_the_desktop_passes_is_the_systems_and_a_moment_the_rules_take() {
        const AFTER: u64 = 1_796_985_612;
        assert!(seconds_now() >= AFTER);
        assert!(is_stamp(&stamp(seconds_now())));
    }

    const AT: &str = "2026-12-11T10:40:12Z";
    const TODAY: &str = "2026-12-11";

    fn change(id: u64, project: &str, phase: &str, from: &str) -> PhaseChange {
        PhaseChange {
            id,
            project: project.into(),
            project_name: "Strandvejen 12".into(),
            phase: phase.into(),
            from: from.into(),
            at: AT.into(),
        }
    }

    fn phases() -> Phases {
        Phases {
            changes: vec![
                change(1, "036", "solgt", "2026-03-02"),
                change(2, "036", "udfoerelse", "2026-09-14"),
                change(3, "041", "tilbud", "2026-11-30"),
            ],
            next_id: 4,
        }
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omnie-phases-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join(FILE)
    }

    fn set(phases: Phases, phase: &str, from: &str) -> Result<(Phases, u64), PhasesError> {
        with_change(
            phases,
            "036".into(),
            "Strandvejen 12".into(),
            phase.into(),
            from.into(),
            AT.into(),
            TODAY,
        )
    }

    #[test]
    fn no_file_is_no_phases_and_saved_phases_read_back() {
        let path = scratch("roundtrip");
        assert_eq!(load(&path), Ok(Phases::default()));
        save(&path, &phases()).unwrap();
        assert_eq!(load(&path), Ok(phases()));
        assert!(!path.with_extension("json.tmp").exists());
        // A change set and saved reads back as it was set, numbered after the last.
        let (more, id) = set(load(&path).unwrap(), "aflevering", TODAY).unwrap();
        assert_eq!(id, 4);
        save(&path, &more).unwrap();
        let read = load(&path).unwrap();
        assert_eq!(read, more);
        assert_eq!(read.changes.last().map(|c| c.phase.as_str()), Some("aflevering"));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn the_file_is_beside_the_settings() {
        assert_eq!(
            phases_path(Path::new("/x/omnie/settings.json")),
            Path::new("/x/omnie/phases.json")
        );
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_readable_by_the_user_alone() {
        use std::os::unix::fs::PermissionsExt;
        let path = scratch("mode");
        save(&path, &phases()).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_file_that_cant_be_read_is_an_error_and_is_left_as_it_is() {
        let good = r#"{"id":1,"project":"036","projectName":"x","phase":"solgt","from":"2026-03-02","at":"2026-12-11T10:40:12Z"}"#;
        let twice = format!(r#"{{"changes":[{good},{good}]}}"#);
        for (case, text) in [
            ("broken", "{\"changes\": [".to_owned()),
            ("not-json", "fase: solgt".to_owned()),
            ("empty", String::new()),
            ("unknown-field", r#"{"changes":[],"more":1}"#.to_owned()),
            (
                "unknown-phase",
                good.replace("solgt", "faerdig").replace("{\"id", "{\"changes\":[{\"id") + "]}",
            ),
            (
                "not-a-date",
                good.replace("2026-03-02", "2. marts")
                    .replace("{\"id", "{\"changes\":[{\"id")
                    + "]}",
            ),
            ("twice", twice),
            // A change numbered at or past the number the next one gets: that number could be given twice.
            ("past-next", format!(r#"{{"changes":[{good}],"nextId":1}}"#)),
        ] {
            let path = scratch(case);
            fs::write(&path, &text).unwrap();
            assert_eq!(load(&path), Err(PhasesError::Unreadable), "{case}");
            assert_eq!(fs::read_to_string(&path).unwrap(), text, "{case}: untouched");
            fs::remove_dir_all(path.parent().unwrap()).unwrap();
        }
    }

    #[test]
    fn a_file_too_large_is_not_read() {
        let path = scratch("large");
        let f = fs::File::create(&path).unwrap();
        f.set_len(MAX_BYTES + 1).unwrap();
        assert_eq!(load(&path), Err(PhasesError::Unreadable));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_change_without_its_projects_name_reads_with_it_empty() {
        let path = scratch("older");
        let text =
            r#"{"changes":[{"id":1,"project":"036","phase":"solgt","from":"2026-03-02","at":"2026-12-11T10:40:12Z"}]}"#;
        fs::write(&path, text).unwrap();
        assert_eq!(load(&path).unwrap().changes[0].project_name, "");
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn what_breaks_a_rule_is_not_saved() {
        let path = scratch("rules");
        save(&path, &phases()).unwrap();
        let before = fs::read_to_string(&path).unwrap();
        let with = |change: &dyn Fn(&mut PhaseChange)| {
            let mut p = phases();
            change(&mut p.changes[0]);
            p
        };
        let cases: Vec<(&str, Phases, PhasesError)> = vec![
            ("no project", with(&|c| c.project = String::new()), PhasesError::Invalid),
            (
                "untrimmed project",
                with(&|c| c.project = " 036".into()),
                PhasesError::Invalid,
            ),
            (
                "long project",
                with(&|c| c.project = "1".repeat(42)),
                PhasesError::Invalid,
            ),
            (
                "long name",
                with(&|c| c.project_name = "x".repeat(202)),
                PhasesError::Invalid,
            ),
            (
                "control in name",
                with(&|c| c.project_name = "a\tb".into()),
                PhasesError::Invalid,
            ),
            (
                "reordering name",
                with(&|c| c.project_name = "a\u{202E}b".into()),
                PhasesError::Invalid,
            ),
            (
                "not a stamp",
                with(&|c| c.at = "11. december".into()),
                PhasesError::Invalid,
            ),
            (
                "unknown phase",
                with(&|c| c.phase = "faerdig".into()),
                PhasesError::UnknownPhase,
            ),
            (
                "not a date",
                with(&|c| c.from = "2026-02-30".into()),
                PhasesError::InvalidDate,
            ),
            ("same id twice", with(&|c| c.id = 2), PhasesError::Invalid),
        ];
        for (case, bad, why) in cases {
            assert_eq!(save(&path, &bad), Err(why), "{case}");
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), before);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn what_is_too_large_to_read_back_is_refused_before_anything_is_written() {
        let path = scratch("too-many");
        let many = Phases {
            changes: (0..=MAX_CHANGES as u64)
                .map(|i| change(i, "036", "solgt", TODAY))
                .collect(),
            next_id: 0,
        };
        assert_eq!(save(&path, &many), Err(PhasesError::TooMany));
        assert!(!path.exists() && !path.with_extension("json.tmp").exists());
        let full = Phases {
            changes: (0..MAX_CHANGES as u64)
                .map(|i| change(i, "036", "solgt", TODAY))
                .collect(),
            next_id: 0,
        };
        assert!(check(&full, None).is_ok());
        assert_eq!(set(full, "garanti", TODAY), Err(PhasesError::TooMany));
        // Within the limit but, at the widest text, past what `load` reads: refused, and the file before kept.
        save(&path, &phases()).unwrap();
        let before = fs::read_to_string(&path).unwrap();
        let huge = Phases {
            changes: (0..MAX_CHANGES as u64)
                .map(|i| PhaseChange {
                    project_name: "€".repeat(PROJECT_NAME_CHARS),
                    ..change(i, &"9".repeat(PROJECT_CHARS), "myndighedsbehandling", TODAY)
                })
                .collect(),
            next_id: 0,
        };
        assert!(check(&huge, None).is_ok(), "the premise: every other rule holds");
        assert!(
            serde_json::to_string_pretty(&huge).unwrap().len() as u64 > MAX_BYTES,
            "the premise: it is too large"
        );
        assert_eq!(save(&path, &huge), Err(PhasesError::TooMany));
        assert_eq!(fs::read_to_string(&path).unwrap(), before);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    /// Fortryd takes a change away by its number: a number given again could take away a change made since. Removing
    /// the newest and setting another gives a fresh number, also once saved and read back, and also for a file without
    /// the next number kept.
    #[test]
    fn a_number_is_never_given_twice() {
        let path = scratch("fresh-id");
        let (set_once, first) = set(phases(), "aflevering", TODAY).unwrap();
        let undone = without_change(set_once, "036", first);
        save(&path, &undone).unwrap();
        let (again, second) = set(load(&path).unwrap(), "afsluttet", TODAY).unwrap();
        assert_eq!((first, second), (4, 5));
        assert!(again.changes.iter().all(|c| c.id != first));
        // Undoing the first again takes nothing away now.
        assert_eq!(without_change(again.clone(), "036", first), again);
        // Without a kept next number, it is worked out after the highest there is.
        let older = Phases { next_id: 0, ..phases() };
        assert_eq!(set(older, "garanti", TODAY).map(|(_, id)| id), Ok(4));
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

    /// Phases stay on this computer and out of what goes to an AI: only this module and the app's wiring (lib.rs) name
    /// them, so no other module of the app (the AI, the MCP server, the commands, connecting, export, the reading
    /// process) and no crate (omnie-ai, omnie-connect, …) can send them. Found at test time, so a new module is held too.
    /// A change that names them elsewhere is a change to this test, and needs the owner's say.
    #[test]
    fn nothing_but_this_module_and_the_wiring_names_phases() {
        let app = Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut found = Vec::new();
        sources(&app.join("src"), &mut found);
        sources(&app.join("tests"), &mut found);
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
            app.join("src/phases.rs"),
            app.join("src/lib.rs"),
            local.join("phases.rs"),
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
            for word in [
                "phases",
                "phase_set",
                "phase_remove",
                "phase_change",
                "phasechange",
                "udfoerelse",
            ] {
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
        assert_eq!(within(move || load(&at)), Err(PhasesError::Unreadable));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
