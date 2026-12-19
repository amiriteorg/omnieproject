//! Pairings and pairing by number: the rules `bun run live` follows, in the file it writes. Every
//! project, name and identifier here is invented.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use omnie_core::contract::{Connection, SourceProject};
use omnie_core::overview::SourceRow;
use omnie_workspace::links::{By, FileLinks, Link, LinksError, SetOptions};
use omnie_workspace::sources::{
    ConnectionProblem, ConnectionState, SourcesRead, StaleReason, pair_by_number, stale_pairings, waiting_for_pairing,
};

static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Dir(PathBuf);
impl Dir {
    fn new() -> Dir {
        let n = NEXT.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("omnie-workspace-test-{}-{n}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        Dir(dir)
    }
    fn file(&self) -> PathBuf {
        FileLinks::path_for(&self.0, "7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b", "organization")
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn link(project: &str) -> Option<Link> {
    Some(Link::new("e-conomic-1", project))
}

fn manual() -> SetOptions<'static> {
    SetOptions::default()
}

fn by_number() -> SetOptions<'static> {
    SetOptions {
        by_number: true,
        ..SetOptions::default()
    }
}

#[test]
fn pairings_survive_a_restart_in_bun_run_lives_format() {
    let dir = Dir::new();
    let links = FileLinks::open(dir.file()).unwrap();
    assert!(links.set("001", link("1"), by_number()).unwrap());
    assert!(links.set("17", link("17"), manual()).unwrap());
    assert!(links.set("20", None, manual()).unwrap());

    let text = fs::read_to_string(dir.file()).unwrap();
    let json: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        json,
        serde_json::json!({
            "version": 1,
            "links": {
                "001": { "connectionId": "e-conomic-1", "sourceProjectId": "1", "by": "number" },
                "17": { "connectionId": "e-conomic-1", "sourceProjectId": "17" }
            },
            "declined": ["20"]
        })
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(fs::metadata(dir.file()).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::metadata(&dir.0).unwrap().permissions().mode() & 0o777, 0o700);
    }

    let again = FileLinks::open(dir.file()).unwrap();
    assert_eq!(again.get("001").unwrap().by, Some(By::Number));
    assert_eq!(again.get("17").unwrap().by, None);
    assert!(again.declined().contains("20"));
}

#[test]
fn reads_a_file_the_bun_app_wrote() {
    let dir = Dir::new();
    fs::create_dir_all(&dir.0).unwrap();
    fs::write(
        dir.file(),
        "{\n  \"version\": 1,\n  \"links\": {\n    \"001\": {\n      \"connectionId\": \"e-conomic-1\",\n      \"sourceProjectId\": \"1\",\n      \"by\": \"number\"\n    }\n  }\n}\n",
    )
    .unwrap();
    let links = FileLinks::open(dir.file()).unwrap();
    assert_eq!(
        links.get("001").unwrap(),
        Link {
            by: Some(By::Number),
            ..Link::new("e-conomic-1", "1")
        }
    );
}

#[test]
fn a_file_this_version_cant_read_is_an_error_not_an_empty_start() {
    for text in [
        "not json",
        r#"{"version":2,"links":{}}"#,
        r#"{"version":1,"links":{},"extra":true}"#,
        r#"{"version":1,"links":{"a/b":{"connectionId":"c","sourceProjectId":"1"}}}"#,
        r#"{"version":1,"links":{"1":{"connectionId":"c","sourceProjectId":"1","by":"hand"}}}"#,
        r#"{"version":1,"links":{"1":{"connectionId":"../c","sourceProjectId":"1"}}}"#,
        r#"{"version":1,"links":{},"declined":["a b"]}"#,
    ] {
        let dir = Dir::new();
        fs::create_dir_all(&dir.0).unwrap();
        fs::write(dir.file(), text).unwrap();
        assert!(
            matches!(FileLinks::open(dir.file()), Err(LinksError::Unreadable(_))),
            "{text}"
        );
    }
}

#[test]
fn pairing_by_number_never_overrides_a_person() {
    let dir = Dir::new();
    let links = FileLinks::open(dir.file()).unwrap();
    // Already paired by hand to something else.
    links.set("1", link("9"), manual()).unwrap();
    assert!(!links.set("1", link("1"), by_number()).unwrap());
    // Removed by hand: remembered.
    links.set("2", None, manual()).unwrap();
    assert!(!links.set("2", link("2"), by_number()).unwrap());
    // Held by another project.
    assert!(!links.set("3", link("9"), by_number()).unwrap());
    assert_eq!(links.get("1").unwrap().source_project_id, "9");
}

#[test]
fn a_held_economic_project_moves_only_from_the_project_named() {
    let dir = Dir::new();
    let links = FileLinks::open(dir.file()).unwrap();
    links.set("1", link("5"), manual()).unwrap();
    assert!(!links.set("2", link("5"), manual()).unwrap());
    assert!(
        !links
            .set(
                "2",
                link("5"),
                SetOptions {
                    replaces: Some("3"),
                    ..manual()
                }
            )
            .unwrap()
    );
    assert!(
        links
            .set(
                "2",
                link("5"),
                SetOptions {
                    replaces: Some("1"),
                    ..manual()
                }
            )
            .unwrap()
    );
    assert_eq!(links.get("1"), None);
    assert!(
        links.declined().contains("1"),
        "the project it moved from stays unpaired"
    );
    // Pairing by hand again lifts the removal.
    assert!(links.set("1", link("6"), manual()).unwrap());
    assert!(!links.declined().contains("1"));
}

#[test]
fn forgetting_a_pairing_of_an_unloaded_project_is_not_a_removal() {
    let dir = Dir::new();
    let links = FileLinks::open(dir.file()).unwrap();
    links.set("7", link("7"), manual()).unwrap();
    links
        .set(
            "7",
            None,
            SetOptions {
                decline: Some(false),
                ..manual()
            },
        )
        .unwrap();
    assert!(!links.declined().contains("7"));
    assert!(links.set("8", None, manual()).is_ok());
    assert!(matches!(
        links.set("a b", None, manual()),
        Err(LinksError::NotAProjectNumber)
    ));
}

fn connection(id: &str) -> Connection {
    serde_json::from_value(serde_json::json!({
        "id": id, "provider": "e-conomic", "displayName": "Eksempel Byg ApS", "status": "active",
        "capabilities": ["projects", "project-to-date"], "currency": "DKK",
        "connectedAt": "2026-11-01T09:30:00Z", "lastSuccessfulReadAt": null
    }))
    .unwrap()
}

fn project(connection_id: &str, number: &str) -> SourceRow {
    let project: SourceProject = serde_json::from_value(serde_json::json!({
        "sourceProjectId": number, "number": number, "name": format!("Projekt {number}"), "closed": false
    }))
    .unwrap();
    SourceRow {
        connection_id: connection_id.into(),
        connection_name: "Eksempel Byg ApS".into(),
        project,
        currency: None,
    }
}

fn read(projects: &[&str]) -> SourcesRead {
    SourcesRead {
        connections: vec![ConnectionState {
            connection: connection("e-conomic-1"),
            problem: None,
        }],
        projects: projects.iter().map(|n| project("e-conomic-1", n)).collect(),
        retrieved_at: None,
    }
}

fn numbers(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| (*s).to_owned()).collect()
}

#[test]
fn pairs_001_with_1_and_only_unambiguous_numbers() {
    let dir = Dir::new();
    let links = FileLinks::open(dir.file()).unwrap();
    let plans = numbers(&["001", "002", "02", "4", "ABC"]);
    assert!(waiting_for_pairing(&plans, &links));
    // 2 is in two Budgetarks (002 and 02); 4 is in e-conomic twice: both are for a person.
    let made = pair_by_number(&plans, &read(&["1", "2", "4", "04", "5"]), &links).unwrap();
    assert_eq!(made, 1);
    assert_eq!(
        links.get("001").unwrap(),
        Link {
            by: Some(By::Number),
            ..Link::new("e-conomic-1", "1")
        }
    );
    assert_eq!(links.all().len(), 1);
}

#[test]
fn nothing_is_paired_on_an_incomplete_read() {
    let dir = Dir::new();
    let links = FileLinks::open(dir.file()).unwrap();
    let mut partial = read(&["1"]);
    partial.connections.push(ConnectionState {
        connection: connection("e-conomic-2"),
        problem: Some(ConnectionProblem::Unavailable),
    });
    assert_eq!(pair_by_number(&numbers(&["1"]), &partial, &links).unwrap(), 0);
}

#[test]
fn nothing_waits_once_every_budgetark_is_paired_or_declined() {
    let dir = Dir::new();
    let links = FileLinks::open(dir.file()).unwrap();
    links.set("1", link("1"), manual()).unwrap();
    links.set("2", None, manual()).unwrap();
    assert!(!waiting_for_pairing(&numbers(&["1", "2", "X-1"]), &links));
}

#[test]
fn stale_pairings_say_why() {
    let dir = Dir::new();
    let links = FileLinks::open(dir.file()).unwrap();
    links.set("1", link("1"), manual()).unwrap();
    links.set("2", Some(Link::new("e-conomic-9", "2")), manual()).unwrap();
    links.set("3", link("3"), manual()).unwrap();
    links.set("4", link("4"), manual()).unwrap();
    let plans = numbers(&["2", "3", "4"]);
    let stale = stale_pairings(Some(&plans), Some(&read(&["4"])), &links);
    let reasons: Vec<(String, StaleReason)> = stale.into_iter().map(|s| (s.project_number, s.reason)).collect();
    assert_eq!(
        reasons,
        [
            ("1".to_owned(), StaleReason::ProjectNotLoaded),
            ("2".to_owned(), StaleReason::ConnectionGone),
            ("3".to_owned(), StaleReason::SourceGone),
        ]
    );
    // Without a read, only what can be known without one.
    assert_eq!(stale_pairings(Some(&plans), None, &links).len(), 1);
    // Without the whole folder read, no pairing is said not to be loaded: its Budgetark may be there.
    assert!(stale_pairings(None, None, &links).is_empty());
    let none_loaded: Vec<String> = Vec::new();
    assert_eq!(stale_pairings(Some(&none_loaded), None, &links).len(), 4);
}

/// What `f` answers, which must come within a few seconds: a read that waits on a FIFO fails here.
#[cfg(unix)]
fn within<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(f());
    });
    rx.recv_timeout(std::time::Duration::from_secs(5))
        .expect("answered, never waited on")
}

#[cfg(unix)]
fn fifo(at: &Path) {
    let made = std::process::Command::new("mkfifo").arg(at).status().unwrap();
    assert!(made.success(), "the premise: a FIFO was made");
}

/// The audit of #62: a pairing file that is a FIFO is refused at once (an error, never an empty start), never waited on.
#[cfg(unix)]
#[test]
fn a_pairing_file_that_is_a_fifo_is_refused_never_waited_on() {
    let dir = Dir::new();
    fs::create_dir_all(&dir.0).unwrap();
    fifo(&dir.file());
    let path = dir.file();
    let answer = within(move || FileLinks::open(path).map(|_| ()));
    assert!(matches!(&answer, Err(LinksError::Io { .. })), "{answer:?}");
}

/// The review of #68: a pairing file one byte past the limit is an error (said as too large), never an empty start that a
/// save would then write over.
#[test]
fn a_pairing_file_past_the_limit_is_an_error_never_an_empty_start() {
    use omnie_workspace::links::MAX_BYTES;
    let dir = Dir::new();
    fs::create_dir_all(&dir.0).unwrap();
    let text = "{\"version\":1,\"links\":{}}";
    let padded = format!(
        "{text}{}",
        " ".repeat(usize::try_from(MAX_BYTES).unwrap() + 1 - text.len())
    );
    fs::write(dir.file(), &padded).unwrap();
    let answer = FileLinks::open(dir.file()).map(|_| ());
    assert!(
        matches!(&answer, Err(LinksError::Io { kind, .. }) if kind == "FileTooLarge"),
        "{answer:?}"
    );
    fs::write(dir.file(), &padded[..padded.len() - 1]).unwrap();
    assert!(FileLinks::open(dir.file()).is_ok(), "at the limit: read");
}
