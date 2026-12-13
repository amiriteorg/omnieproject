//! Månedsafslutning, the monthly closes, on the desktop: Omnie's own figures for each project as they were when a month was
//! closed, and from e-conomic only a fingerprint (ADR-0002 decision 6). The owner's decision: kept on this computer only, like
//! Omnie's other records, in its own file beside the settings and readable by the user alone (mode 0600; on Windows, as
//! private as the user's own AppData folder). The rules are in `omnie_local::closes`, shared with the web build; this keeps
//! the file: bounded when read, written whole or not at all, one lock for each read and save, a save made from an older
//! revision of the file refused, and never a write that changes or drops a close already kept. It is never sent anywhere:
//! not to an AI model, not to e-conomic or Omnie Connect, and not over MCP. A test holds that the modules which send
//! things never name it.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use omnie_local::closes::*;
use tauri::State;

use crate::AppState;
use crate::settings::write_private;

pub(crate) fn closes_path(settings_path: &Path) -> PathBuf {
    settings_path.with_file_name(FILE)
}

/// The system clock, in seconds since 1970: what the desktop passes the shared rules as `now`.
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// The saved closes; none (revision 0) when there is no file yet. A file larger than the limit is never read.
pub(crate) fn load(path: &Path) -> Result<Closes, ClosesError> {
    let size = match fs::metadata(path) {
        Ok(meta) => meta.len(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Closes::default()),
        Err(_) => return Err(ClosesError::Unreadable),
    };
    if size > MAX_BYTES {
        return Err(ClosesError::Unreadable);
    }
    let text = fs::read_to_string(path).map_err(|_| ClosesError::Unreadable)?;
    parse(&text)
}

/// Writes `next` in place of the file `current` was read from, whole or not at all: only where it keeps every close of
/// `current` as it was ([`follows`]), so no write of this app changes or drops one.
pub(crate) fn commit(path: &Path, current: &Closes, next: &Closes) -> Result<(), ClosesError> {
    follows(current, next)?;
    // Never a file that `load` would then refuse: the file saved before stays.
    let text = serialize(next)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|_| ClosesError::NotSaved)?;
    }
    let tmp = path.with_extension("json.tmp");
    write_private(&tmp, text.as_bytes()).map_err(|_| ClosesError::NotSaved)?;
    fs::rename(&tmp, path).map_err(|_| {
        let _ = fs::remove_file(&tmp);
        ClosesError::NotSaved
    })
}

/// Adds a close, made from the revision `request.base` and stamped `now`: read, added and written under the lock the
/// caller holds. Not over a file that can't be read (it may hold closes the person would lose), and not from a revision
/// older than the file's.
pub(crate) fn save_at(path: &Path, request: SaveClose, now: u64) -> Result<Closes, ClosesError> {
    let current = load(path)?;
    let next = save(current.clone(), request, now)?;
    commit(path, &current, &next)?;
    Ok(next)
}

#[tauri::command]
pub(crate) async fn closes(state: State<'_, AppState>) -> Result<Closes, String> {
    let _held = state.closes_lock.lock().await;
    load(&state.closes_path).map_err(|e| e.code().to_owned())
}

/// Closes a month (or closes it again, as a restatement) as the webview sends it, and answers with every close as saved.
#[tauri::command]
pub(crate) async fn closes_save(state: State<'_, AppState>, close: NewClose, base: u64) -> Result<Closes, String> {
    let _held = state.closes_lock.lock().await;
    save_at(&state.closes_path, SaveClose { close, base }, now()).map_err(|e| e.code().to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2026-12-13T10:40:12Z.
    const NOW: u64 = 1_797_158_412;

    fn project(key: &str) -> ClosedProject {
        ClosedProject {
            key: key.into(),
            number: key.trim_start_matches("plan:").into(),
            status: "on-track".into(),
            expected_cost: Figure::Known("1657477.75".into()),
            expected_result: Figure::Known("652522.25".into()),
            ratio: Figure::Known("28.2".into()),
            budget: Figure::Known("1520000".into()),
            edited: Figure::Known("0".into()),
            revenue: Figure::Known("2310000".into()),
            ordered: Figure::Missing("not-read".into()),
            lines: vec![],
            on_order: vec![],
            economic: Some(Economic::NotRead("economic-unavailable".into())),
        }
    }

    fn request(id: &str, period: &str, restates: Option<&str>, base: u64) -> SaveClose {
        SaveClose {
            close: NewClose {
                id: id.into(),
                period: period.into(),
                calculation: 1,
                restates: restates.map(Into::into),
                projects: vec![project("plan:036")],
            },
            base,
        }
    }

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("omnie-closes-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join(FILE)
    }

    #[test]
    fn no_file_is_none_and_a_close_reads_back() {
        let path = scratch("roundtrip");
        assert_eq!(load(&path), Ok(Closes::default()));
        let saved = save_at(&path, request("k1", "2026-11", None, 0), NOW).unwrap();
        assert_eq!(saved.revision, 1);
        assert_eq!(saved.closes[0].made_at, "2026-12-13T10:40:12Z");
        assert_eq!(load(&path), Ok(saved.clone()));
        // A restatement, from the revision just read: both kept, the first as it was.
        let both = save_at(&path, request("k2", "2026-11", Some("k1"), 1), NOW).unwrap();
        assert_eq!(both.revision, 2);
        assert_eq!(both.closes[0], saved.closes[0]);
        assert_eq!(load(&path), Ok(both));
        assert!(!path.with_extension("json.tmp").exists());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn the_clock_is_read_once_per_save_and_is_the_time_kept() {
        let path = scratch("clock");
        let before = now();
        let saved = save_at(&path, request("k1", "2026-11", None, 0), before).unwrap();
        assert!(is_stamp(&saved.closes[0].made_at));
        assert!(now() >= before);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_readable_by_the_user_alone() {
        use std::os::unix::fs::PermissionsExt;
        let path = scratch("mode");
        save_at(&path, request("k1", "2026-11", None, 0), NOW).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_save_from_an_older_revision_is_refused_and_the_other_save_is_kept() {
        let path = scratch("conflict");
        // Two windows read revision 0; the first closes November.
        save_at(&path, request("k1", "2026-11", None, 0), NOW).unwrap();
        let kept = fs::read_to_string(&path).unwrap();
        // The second, made from revision 0, would close it beside the first: refused, and the file is as the first left it.
        assert_eq!(
            save_at(&path, request("k2", "2026-11", None, 0), NOW),
            Err(ClosesError::Changed)
        );
        assert_eq!(ClosesError::Changed.code(), "closes-changed");
        assert_eq!(fs::read_to_string(&path).unwrap(), kept);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_save_that_changes_or_drops_a_close_kept_is_refused_and_the_file_is_untouched() {
        let path = scratch("immutable");
        save_at(&path, request("k1", "2026-11", None, 0), NOW).unwrap();
        let current = save_at(&path, request("k2", "2026-10", None, 1), NOW).unwrap();
        let kept = fs::read_to_string(&path).unwrap();
        // The same id again, which would stand in for the close kept.
        assert_eq!(
            save_at(&path, request("k1", "2026-09", None, 2), NOW),
            Err(ClosesError::Immutable)
        );
        // A file made any other way that changes or drops one: never written.
        let mut changed = current.clone();
        changed.closes[0].projects[0].expected_cost = Figure::Known("1".into());
        changed.revision += 1;
        let mut dropped = current.clone();
        dropped.closes.remove(0);
        dropped.revision += 1;
        for (case, next) in [("changed", &changed), ("dropped", &dropped)] {
            assert_eq!(commit(&path, &current, next), Err(ClosesError::Immutable), "{case}");
            assert_eq!(fs::read_to_string(&path).unwrap(), kept, "{case}: untouched");
        }
        assert_eq!(ClosesError::Immutable.code(), "closes-immutable");
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_corrupt_file_is_an_error_and_is_left_as_it_is() {
        for (case, text) in [
            ("broken", "{\"revision\": 1, \"closes\": ["),
            ("unknown-field", r#"{"revision":1,"closes":[],"more":1}"#),
            ("not-json", "Månedsafslutning november: 652.522,25 kr."),
        ] {
            let path = scratch(case);
            fs::write(&path, text).unwrap();
            assert_eq!(load(&path), Err(ClosesError::Unreadable), "{case}");
            // Nor saved over: the file may hold closes the person would lose.
            assert_eq!(
                save_at(&path, request("k1", "2026-11", None, 1), NOW),
                Err(ClosesError::Unreadable),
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
        assert_eq!(load(&path), Err(ClosesError::Unreadable));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_month_still_to_come_is_not_closed() {
        let path = scratch("future");
        assert_eq!(
            save_at(&path, request("k1", "2027-01", None, 0), NOW),
            Err(ClosesError::Future)
        );
        assert!(!path.exists());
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

    /// The closes stay on this computer (the owner's decision). Only closes.rs and the app's wiring (lib.rs) name them: no
    /// other module of the app (the AI, the MCP server, the commands, connecting, economic.rs, export, the reading process)
    /// and no crate (omnie-ai, omnie-connect, omnie-workspace, omnie-core, …) does, so nothing there can send them. Found
    /// at test time, so a new module is held too. A change that names them elsewhere is a change to this test, and needs
    /// the owner's say.
    #[test]
    fn nothing_but_closes_rs_and_the_wiring_names_the_closes() {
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
            app.join("src/closes.rs"),
            app.join("src/lib.rs"),
            local.join("closes.rs"),
            local.join("lib.rs"),
            wasm,
        ];
        let checked: Vec<&PathBuf> = found.iter().filter(|p| !allowed.contains(p)).collect();
        assert!(
            checked.len() > 40,
            "the premise: the app's modules and the crates were found ({})",
            checked.len()
        );
        for module in [
            "omnie-connect/src/client.rs",
            "src/ai.rs",
            "src/mcp.rs",
            "src/economic.rs",
        ] {
            assert!(checked.iter().any(|p| p.ends_with(module)), "{module} is held");
        }
        for path in checked {
            let lower = fs::read_to_string(path).unwrap().to_lowercase();
            for word in [
                "closes.json",
                "closes::",
                "closes_save",
                "closedproject",
                "closed_project",
                "månedsafslut",
                "maanedsafslut",
                "monthly close",
                "monthly_close",
            ] {
                assert!(!lower.contains(word), "{} names {word}", path.display());
            }
        }
    }
}
