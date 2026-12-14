//! Disponeret, the projects' open commitments, on the desktop: what has been ordered and not yet invoiced, as the
//! person records it on a project's page. The owner's decision: kept on this computer only, like Omnie's other records, in its
//! own file beside the settings and readable by the user alone (mode 0600; on Windows, as private as the user's own
//! AppData folder), one file for every project. The rules are in `omnie_local::commitments`, shared with the web build;
//! this keeps the file: bounded when read, written whole or not at all, one lock for each read and save, and a save
//! made from an older revision of the file refused. It is never sent anywhere: not to an AI model, not to e-conomic or
//! Omnie Connect, and not over MCP. A test holds that the modules which send things never name it.

use std::fs;
use std::path::{Path, PathBuf};

use omnie_local::commitments::*;
use tauri::State;

use crate::AppState;
use crate::record_file::read_bounded;
use crate::settings::write_private;

pub(crate) fn commitments_path(settings_path: &Path) -> PathBuf {
    settings_path.with_file_name(FILE)
}

/// The saved commitments; none (revision 0) when there is no file yet. A file larger than the limit is never read,
/// nor anything but a regular file (`read_bounded`).
pub(crate) fn load(path: &Path) -> Result<Commitments, CommitmentsError> {
    match read_bounded(path, MAX_BYTES) {
        Ok(Some(text)) => parse(&text),
        Ok(None) => Ok(Commitments::default()),
        Err(_) => Err(CommitmentsError::Unreadable),
    }
}

/// Writes the commitments in place of the file before, whole or not at all.
pub(crate) fn write(path: &Path, all: &Commitments) -> Result<(), CommitmentsError> {
    // Never a file that `load` would then refuse: the file saved before stays.
    let text = serialize(all)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|_| CommitmentsError::NotSaved)?;
    }
    let tmp = path.with_extension("json.tmp");
    write_private(&tmp, text.as_bytes()).map_err(|_| CommitmentsError::NotSaved)?;
    fs::rename(&tmp, path).map_err(|_| {
        let _ = fs::remove_file(&tmp);
        CommitmentsError::NotSaved
    })
}

/// Saves one project's commitments, made from the revision `request.base`: read, changed and written under the lock
/// the caller holds. Not over a file that can't be read (it may hold commitments the person would lose), and not
/// from a revision older than the file's.
pub(crate) fn save_at(path: &Path, request: SaveCommitments) -> Result<Commitments, CommitmentsError> {
    let current = load(path)?;
    let next = save(current, request)?;
    write(path, &next)?;
    Ok(next)
}

#[tauri::command]
pub(crate) async fn commitments(state: State<'_, AppState>) -> Result<Commitments, String> {
    let _held = state.commitments_lock.lock().await;
    load(&state.commitments_path).map_err(|e| e.code().to_owned())
}

/// Saves a project's commitments as the webview sends them, whole, and answers with every project's as saved.
#[tauri::command]
pub(crate) async fn commitments_save(
    state: State<'_, AppState>,
    project: String,
    commitments: Vec<Commitment>,
    base: u64,
) -> Result<Commitments, String> {
    let _held = state.commitments_lock.lock().await;
    save_at(
        &state.commitments_path,
        SaveCommitments {
            project,
            commitments,
            base,
        },
    )
    .map_err(|e| e.code().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn commitment(id: &str, amount: &str, line: Option<&str>) -> Commitment {
        Commitment {
            id: id.into(),
            description: "Glas, Eksempel Glas ApS".into(),
            amount: amount.into(),
            line: line.map(|name| LineRef {
                number: Some("14".into()),
                name: name.into(),
            }),
            month: Some("2027-01".into()),
        }
    }

    fn request(project: &str, list: Vec<Commitment>, base: u64) -> SaveCommitments {
        SaveCommitments {
            project: project.into(),
            commitments: list,
            base,
        }
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omnie-commitments-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join(FILE)
    }

    #[test]
    fn no_file_is_none_and_a_save_reads_back() {
        let path = scratch("roundtrip");
        assert_eq!(load(&path), Ok(Commitments::default()));
        let saved = save_at(
            &path,
            request(
                "plan:036",
                vec![
                    commitment("c1", "48000.5", Some("Glas")),
                    commitment("c2", "12000", None),
                ],
                0,
            ),
        )
        .unwrap();
        assert_eq!(saved.revision, 1);
        assert_eq!(load(&path), Ok(saved.clone()));
        // Another project's, from the revision just read: both are kept, one revision on.
        let both = save_at(&path, request("economic:e-1/47", vec![commitment("c3", "1", None)], 1)).unwrap();
        assert_eq!(both.revision, 2);
        assert_eq!(both.projects.len(), 2);
        assert_eq!(load(&path), Ok(both));
        assert!(!path.with_extension("json.tmp").exists());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_readable_by_the_user_alone() {
        use std::os::unix::fs::PermissionsExt;
        let path = scratch("mode");
        save_at(&path, request("plan:036", vec![commitment("c1", "1", None)], 0)).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_save_from_an_older_revision_is_refused_and_the_other_save_is_kept() {
        let path = scratch("conflict");
        // Two windows read revision 0; the first saves.
        save_at(&path, request("plan:036", vec![commitment("c1", "100", None)], 0)).unwrap();
        let kept = fs::read_to_string(&path).unwrap();
        // The second, made from revision 0, would take the first's away: refused, and the file is as the first left it.
        assert_eq!(
            save_at(&path, request("plan:036", vec![commitment("c2", "200", None)], 0)),
            Err(CommitmentsError::Changed)
        );
        assert_eq!(CommitmentsError::Changed.code(), "commitments-changed");
        assert_eq!(fs::read_to_string(&path).unwrap(), kept);
        // Read again, it goes through.
        let now = load(&path).unwrap();
        assert!(
            save_at(
                &path,
                request("plan:036", vec![commitment("c2", "200", None)], now.revision)
            )
            .is_ok()
        );
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_corrupt_file_is_an_error_and_is_left_as_it_is() {
        for (case, text) in [
            ("broken", "{\"revision\": 1, \"projects\": {"),
            ("unknown-field", r#"{"revision":1,"projects":{},"more":1}"#),
            (
                "not-an-amount",
                r#"{"revision":1,"projects":{"plan:036":[{"id":"c1","description":"Glas","amount":"1.234,50"}]}}"#,
            ),
            ("not-json", "Disponeret: 48.000 kr."),
        ] {
            let path = scratch(case);
            fs::write(&path, text).unwrap();
            assert_eq!(load(&path), Err(CommitmentsError::Unreadable), "{case}");
            // Nor saved over: the file may hold commitments the person would lose.
            assert_eq!(
                save_at(&path, request("plan:036", vec![], 1)),
                Err(CommitmentsError::Unreadable),
                "{case}"
            );
            assert_eq!(fs::read_to_string(&path).unwrap(), text, "{case}: untouched");
            fs::remove_dir_all(path.parent().unwrap()).unwrap();
        }
    }

    #[test]
    fn a_file_too_large_is_not_read() {
        let path = scratch("large");
        let f = fs::File::create(&path).unwrap();
        f.set_len(MAX_BYTES + 1).unwrap();
        assert_eq!(load(&path), Err(CommitmentsError::Unreadable));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn what_breaks_a_rule_is_not_saved() {
        let path = scratch("rules");
        save_at(&path, request("plan:036", vec![commitment("c1", "100", None)], 0)).unwrap();
        let before = fs::read_to_string(&path).unwrap();
        for (case, amount, code) in [
            ("zero", "0", CommitmentsError::InvalidAmount),
            ("negative", "-5", CommitmentsError::InvalidAmount),
            ("Danish", "1.234,50", CommitmentsError::InvalidAmount),
            ("three decimals", "1.005", CommitmentsError::InvalidAmount),
        ] {
            assert_eq!(
                save_at(&path, request("plan:036", vec![commitment("c2", amount, None)], 1)),
                Err(code),
                "{case}"
            );
        }
        let mut blank = commitment("c2", "1", None);
        blank.description = String::new();
        assert_eq!(
            save_at(&path, request("plan:036", vec![blank], 1)),
            Err(CommitmentsError::Invalid)
        );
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

    /// The commitments stay on this computer (the owner's decision). Only commitments.rs and the
    /// app's wiring (lib.rs) name them: no other module of the app (the AI, the MCP server, the commands, connecting,
    /// export, the reading process) and no crate (omnie-ai, omnie-connect, omnie-workspace, omnie-core, …) does, so
    /// nothing there can send them. Found at test time, so a new module is held too. A change that names them elsewhere
    /// is a change to this test, and needs the owner's say.
    #[test]
    fn nothing_but_commitments_rs_and_the_wiring_names_the_commitments() {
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
        // build's one adapter for them (omnie-wasm's local.rs). No crate that reaches an AI provider, e-conomic or Omnie
        // Connect depends on omnie-local (crates/omnie-local/tests/isolation.rs holds that).
        let local = app.join("../../../crates/omnie-local/src");
        let wasm = app.join("../../../crates/omnie-wasm/src/local.rs");
        let allowed = [
            app.join("src/commitments.rs"),
            app.join("src/lib.rs"),
            local.join("commitments.rs"),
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
        assert!(
            checked.iter().any(|p| p.ends_with("src/mcp.rs")),
            "the MCP server is held"
        );
        for path in checked {
            let lower = fs::read_to_string(path).unwrap().to_lowercase();
            for word in ["commitment", "disponer"] {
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
        assert_eq!(within(move || load(&at)), Err(CommitmentsError::Unreadable));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
