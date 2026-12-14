//! Bemanding, the crew plan, on the desktop: who works on which project, and in which weeks. The owner's decision
//! (2026-12-07): it is kept on this computer only, in its own file beside the settings and readable by the user alone
//! (mode 0600; on Windows, as private as the user's own AppData folder). The rules are in `omnie_local::crew`, shared
//! with the web build; this keeps the file: bounded when read, written whole or not at all, one lock for each read and
//! save. It is never sent anywhere: not to an AI model, not to e-conomic or Omnie Connect, and not over MCP. Only the
//! person's own export writes it elsewhere. A test holds that the modules which send things never name it.

use std::fs;
use std::path::{Path, PathBuf};

use omnie_local::crew::*;
use tauri::State;

use crate::AppState;
use crate::record_file::read_bounded;
use crate::settings::write_private;

pub(crate) fn crew_path(settings_path: &Path) -> PathBuf {
    settings_path.with_file_name(FILE)
}

/// The saved plan; an empty one when there is no file yet. A file larger than the limit is never read,
/// nor anything but a regular file (`read_bounded`).
pub(crate) fn load(path: &Path) -> Result<CrewPlan, CrewError> {
    match read_bounded(path, MAX_BYTES) {
        Ok(Some(text)) => parse(&text),
        Ok(None) => Ok(CrewPlan::default()),
        Err(_) => Err(CrewError::Unreadable),
    }
}

/// Saves the plan in place of the one before, whole or not at all.
pub(crate) fn save(path: &Path, plan: &CrewPlan) -> Result<(), CrewError> {
    // Never a file that `load` would then refuse: the plan saved before stays (the review of #63).
    let text = serialize(plan)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|_| CrewError::NotSaved)?;
    }
    let tmp = path.with_extension("json.tmp");
    write_private(&tmp, text.as_bytes()).map_err(|_| CrewError::NotSaved)?;
    fs::rename(&tmp, path).map_err(|_| {
        let _ = fs::remove_file(&tmp);
        CrewError::NotSaved
    })
}

#[tauri::command]
pub(crate) async fn crew(state: State<'_, AppState>) -> Result<CrewPlan, String> {
    let _held = state.crew_lock.lock().await;
    load(&state.crew_path).map_err(|e| e.code().to_owned())
}

/// Saves the plan the webview sends, whole, and answers with it as saved. Not over a file that can't be read: that
/// one may hold a crew the person would lose.
#[tauri::command]
pub(crate) async fn crew_save(state: State<'_, AppState>, plan: CrewPlan) -> Result<CrewPlan, String> {
    let _held = state.crew_lock.lock().await;
    load(&state.crew_path).map_err(|e| e.code().to_owned())?;
    save(&state.crew_path, &plan).map_err(|e| e.code().to_owned())?;
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(id: &str, name: &str) -> Person {
        Person {
            id: id.into(),
            name: name.into(),
            role: "Tømrer".into(),
        }
    }

    fn assignment(id: &str, person: &str, from: &str, weeks: u16) -> Assignment {
        Assignment {
            id: id.into(),
            person: person.into(),
            project: "036".into(),
            project_name: "Altaner, Søndergade".into(),
            from: from.into(),
            weeks,
        }
    }

    fn plan() -> CrewPlan {
        CrewPlan {
            people: vec![person("p1", "Ida Holm"), person("p2", "Bo Lind")],
            assignments: vec![
                assignment("a1", "p1", "2026-12-14", 3),
                assignment("a2", "p2", "2027-01-04", 1),
            ],
        }
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omnie-crew-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join(FILE)
    }

    #[test]
    fn no_file_is_an_empty_plan_and_a_saved_plan_reads_back() {
        let path = scratch("roundtrip");
        assert_eq!(load(&path), Ok(CrewPlan::default()));
        save(&path, &plan()).unwrap();
        assert_eq!(load(&path), Ok(plan()));
        assert!(!path.with_extension("json.tmp").exists());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_readable_by_the_user_alone() {
        use std::os::unix::fs::PermissionsExt;
        let path = scratch("mode");
        save(&path, &plan()).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_file_that_cant_be_read_is_an_error_and_is_left_as_it_is() {
        for (case, text) in [
            ("broken", "{\"people\": ["),
            ("unknown-field", r#"{"people":[],"assignments":[],"more":1}"#),
            (
                "no-such-person",
                r#"{"people":[],"assignments":[{"id":"a","person":"x","project":"1","from":"2026-12-14","weeks":1}]}"#,
            ),
        ] {
            let path = scratch(case);
            fs::write(&path, text).unwrap();
            assert_eq!(load(&path), Err(CrewError::Unreadable), "{case}");
            assert_eq!(fs::read_to_string(&path).unwrap(), text, "{case}: untouched");
            fs::remove_dir_all(path.parent().unwrap()).unwrap();
        }
    }

    #[test]
    fn a_file_too_large_is_not_read() {
        let path = scratch("large");
        let f = fs::File::create(&path).unwrap();
        f.set_len(MAX_BYTES + 1).unwrap();
        assert_eq!(load(&path), Err(CrewError::Unreadable));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn what_breaks_a_rule_is_not_saved() {
        let path = scratch("rules");
        save(&path, &plan()).unwrap();
        let before = fs::read_to_string(&path).unwrap();
        let mut cases: Vec<(&str, CrewPlan)> = Vec::new();
        let with = |change: &dyn Fn(&mut CrewPlan)| {
            let mut p = plan();
            change(&mut p);
            p
        };
        cases.push(("same id twice", with(&|p| p.people[1].id = "p1".into())));
        cases.push((
            "assignment id is a person's",
            with(&|p| p.assignments[0].id = "p2".into()),
        ));
        cases.push(("no such person", with(&|p| p.assignments[0].person = "p9".into())));
        cases.push(("empty name", with(&|p| p.people[0].name = String::new())));
        cases.push(("untrimmed name", with(&|p| p.people[0].name = " Ida".into())));
        cases.push(("name too long", with(&|p| p.people[0].name = "x".repeat(81))));
        cases.push(("control character", with(&|p| p.people[0].name = "Ida\nHolm".into())));
        cases.push((
            "reordering mark",
            with(&|p| p.people[0].name = "Ida \u{202E}mloH".into()),
        ));
        cases.push((
            "arabic letter mark",
            with(&|p| p.people[0].role = "T\u{061C}ømrer".into()),
        ));
        cases.push(("bad id", with(&|p| p.people[0].id = "p 1".into())));
        cases.push(("empty project", with(&|p| p.assignments[0].project = String::new())));
        cases.push(("a Tuesday", with(&|p| p.assignments[0].from = "2026-12-15".into())));
        cases.push(("not a date", with(&|p| p.assignments[0].from = "2026-02-30".into())));
        cases.push(("another format", with(&|p| p.assignments[0].from = "14-12-2026".into())));
        cases.push(("no weeks", with(&|p| p.assignments[0].weeks = 0)));
        cases.push(("too many weeks", with(&|p| p.assignments[0].weeks = MAX_WEEKS + 1)));
        cases.push((
            "too many people",
            with(&|p| p.people = (0..=MAX_PEOPLE).map(|i| person(&format!("q{i}"), "Ida Holm")).collect()),
        ));
        for (case, bad) in cases {
            assert_eq!(save(&path, &bad), Err(CrewError::Invalid), "{case}");
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), before);
        // At the limits it is saved.
        let edge = with(&|p| {
            p.people[0].name = "x".repeat(80);
            p.assignments[0].weeks = MAX_WEEKS;
            p.assignments[1].from = "2100-12-27".into();
        });
        assert_eq!(save(&path, &edge), Ok(()));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_plan_too_large_to_read_back_is_not_saved() {
        let path = scratch("too-large");
        save(&path, &plan()).unwrap();
        let before = fs::read_to_string(&path).unwrap();
        // Within every other rule, at their limits, with characters three bytes long: over the read limit.
        let wide = |n: usize| "€".repeat(n);
        let huge = CrewPlan {
            people: (0..MAX_PEOPLE).map(|i| person(&format!("p{i}"), &wide(80))).collect(),
            assignments: (0..MAX_ASSIGNMENTS)
                .map(|i| Assignment {
                    id: format!("a{i}"),
                    person: format!("p{}", i % MAX_PEOPLE),
                    project: wide(40),
                    project_name: wide(200),
                    from: "2026-12-14".into(),
                    weeks: 1,
                })
                .collect(),
        };
        assert!(check(&huge).is_ok(), "the premise: every other rule holds");
        assert!(
            serde_json::to_string_pretty(&huge).unwrap().len() as u64 > MAX_BYTES,
            "the premise: it is too large"
        );
        assert_eq!(save(&path, &huge), Err(CrewError::TooLarge));
        assert_eq!(fs::read_to_string(&path).unwrap(), before);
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

    /// The crew plan stays on this computer (the owner's decision, 2026-12-07). Only crew.rs and the app's wiring
    /// (lib.rs) name it: no other module of the app (the AI, the MCP server, the commands, connecting, export, the
    /// reading process) and no crate (omnie-ai, omnie-connect, omnie-workspace, omnie-core, …) does, so nothing there
    /// can send it. Found at test time, so a new module is held too. A change that names it elsewhere is a change to
    /// this test, and needs the owner's say.
    #[test]
    fn nothing_but_crew_rs_and_the_wiring_names_the_crew_plan() {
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
            app.join("src/crew.rs"),
            app.join("src/lib.rs"),
            local.join("crew.rs"),
            local.join("lib.rs"),
            wasm,
        ];
        let checked: Vec<&PathBuf> = found.iter().filter(|p| !allowed.contains(p)).collect();
        assert!(
            checked.len() > 40,
            "the premise: the app's modules and the crates were found ({})",
            checked.len()
        );
        assert!(
            checked.iter().any(|p| p.ends_with("omnie-connect/src/client.rs")),
            "the Connect client is held"
        );
        assert!(
            checked.iter().any(|p| p.ends_with("src/ai.rs")),
            "the AI module is held"
        );
        for path in checked {
            let lower = fs::read_to_string(path).unwrap().to_lowercase();
            for word in ["crew", "bemanding"] {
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
        assert_eq!(within(move || load(&at)), Err(CrewError::Unreadable));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
