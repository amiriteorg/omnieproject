//! The list with e-conomic in the web build (W5b, src/live.rs), natively, on invented Budgetarks and invented Connect
//! answers. The parity test runs the same through the desktop's own path (omnie-workspace's `FileLinks`, with its file)
//! and compares. No real client data.
#![allow(clippy::unwrap_used, clippy::expect_used)]

// The shared invented workbooks; this file takes only `workbooks()` from them.
#[allow(dead_code)]
mod common;

use omnie_core::contract::{ConnectionList, SourceProjectList};
use omnie_core::overview::{Pairing, Plan, SourceRow, portfolio};
use omnie_core::pairing::{By, ConnectionState, SourcesRead};
use omnie_files::plan::plan_from_bytes;
use omnie_wasm::{apply_by_number_json, connections_to_read_json, live_json};
use omnie_workspace::links::FileLinks;
use omnie_workspace::sources::{pair_by_number, stale_pairings};
use serde_json::{Value, json};

const CONNECTION: &str = "e-conomic-1";
const RETRIEVED: &str = "2026-12-12T09:00:00Z";
/// An hour after RETRIEVED, in milliseconds since 1970.
const NOW_MS: i64 = 1_797_066_000_000 + 3_600_000;

fn plans() -> Vec<Plan> {
    common::workbooks()
        .into_iter()
        .filter(|(file, _)| file.starts_with("001") || file.starts_with("002"))
        .map(|(file, bytes)| {
            let size = u64::try_from(bytes.len()).unwrap();
            plan_from_bytes(bytes, file, size).unwrap()
        })
        .collect()
}

fn connections(capabilities: &[&str]) -> String {
    json!({"items": [{
        "id": CONNECTION, "provider": "e-conomic", "displayName": "Eksempel Byg ApS", "status": "active",
        "capabilities": capabilities, "currency": "DKK", "connectedAt": "2026-11-01T09:30:00Z", "lastSuccessfulReadAt": null
    }]})
    .to_string()
}

fn projects(numbers: &[&str], retrieved_at: &str) -> String {
    let items: Vec<Value> = numbers
        .iter()
        .map(|n| {
            json!({"sourceProjectId": format!("p{n}"), "number": n, "name": format!("Eksempelvej {n}"), "closed": false,
            "toDate": {"cost": "125000.5", "invoiced": "100000", "agreedPrice": null}})
        })
        .collect();
    json!({"items": items, "currency": "DKK", "retrievedAt": retrieved_at}).to_string()
}

fn answered(status: u16, body: &str) -> Value {
    json!({"status": status, "body": body})
}

fn live(plans: &[Plan], connections: Value, projects: Value, pairings: Option<&str>) -> Value {
    let numbers: Vec<&str> = plans.iter().map(|p| p.number.as_str()).collect();
    let input = json!({"plans": plans, "loaded": numbers, "connections": connections, "projects": projects,
        "pairings": pairings, "nowMs": NOW_MS});
    serde_json::from_str(&live_json(&input.to_string())).unwrap()
}

/// The pairings `live` made, applied to the pairings file's text as it is now: `apply_by_number`'s answer.
fn apply(pairings: Option<&str>, made: &Value) -> Value {
    let input = json!({"pairings": pairings, "made": made});
    serde_json::from_str(&apply_by_number_json(&input.to_string())).unwrap()
}

fn read_ok(numbers: &[&str]) -> (Value, Value) {
    (
        answered(200, &connections(&["projects", "project-to-date"])),
        json!({ CONNECTION: answered(200, &projects(numbers, RETRIEVED)) }),
    )
}

#[test]
fn the_premise_two_invented_budgetarks_numbered_001_and_002() {
    let numbers: Vec<String> = plans().iter().map(|p| p.number.clone()).collect();
    assert_eq!(numbers, ["001", "002"]);
}

#[test]
fn pairs_by_number_and_answers_the_pairings_made() {
    let (c, p) = read_ok(&["1", "17"]);
    let answer = live(&plans(), c, p, None);
    assert_eq!(answer["pairedByNumber"], 1);
    assert_eq!(answer["readProblem"], Value::Null);
    assert_eq!(answer["retrievedAt"], RETRIEVED);
    assert_eq!(answer["organizationName"], "Eksempel Byg ApS");
    assert_eq!(
        answer["madeByNumber"],
        json!([{"projectNumber": "001", "connectionId": CONNECTION, "sourceProjectId": "p1"}])
    );
    let applied = apply(None, &answer["madeByNumber"]);
    assert_eq!(applied["ok"]["written"], 1);
    let text = applied["ok"]["pairings"].as_str().unwrap();
    let file: Value = serde_json::from_str(text).unwrap();
    assert_eq!(
        file["links"]["001"],
        json!({"connectionId": CONNECTION, "sourceProjectId": "p1", "by": "number"})
    );
    assert!(text.ends_with('\n'));
    // 001 beside its e-conomic project; 002 on its own; 17 without a Budgetark.
    let rows = answer["projects"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    assert_eq!(
        answer["unpaired"],
        json!([{"connectionId": CONNECTION, "sourceProjectId": "p17", "number": "17", "name": "Eksempelvej 17"}])
    );
}

#[test]
fn gives_what_the_desktop_gives_for_the_same_answers_and_pairings() {
    let plans = plans();
    let numbers: Vec<String> = plans.iter().map(|p| p.number.clone()).collect();
    let pairings =
        r#"{"version":1,"links":{"002":{"connectionId":"e-conomic-1","sourceProjectId":"p9"}},"declined":["005"]}"#;
    let (c, p) = read_ok(&["1", "2", "17"]);
    let web = live(&plans, c, p, Some(pairings));

    // The desktop: its pairing file, FileLinks over it, and read_sources' result built from the same answers.
    let dir = std::env::temp_dir().join(format!("omnie-live-parity-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("live-links.json");
    std::fs::write(&path, pairings).unwrap();
    let links = FileLinks::open(path.clone()).unwrap();
    let list: ConnectionList = serde_json::from_str(&connections(&["projects", "project-to-date"])).unwrap();
    let source: SourceProjectList = serde_json::from_str(&projects(&["1", "2", "17"], RETRIEVED)).unwrap();
    let connection = list.items.into_iter().next().unwrap();
    let rows: Vec<SourceRow> = source
        .items
        .into_iter()
        .map(|project| SourceRow {
            connection_id: CONNECTION.to_owned(),
            connection_name: "Eksempel Byg ApS".to_owned(),
            project,
            currency: source.currency,
        })
        .collect();
    let read = SourcesRead {
        connections: vec![ConnectionState {
            connection,
            problem: None,
        }],
        projects: rows,
        retrieved_at: Some(source.retrieved_at),
    };
    let made = pair_by_number(&numbers, &read, &links).unwrap();
    let all = links.all();
    let desktop_rows = portfolio(
        &plans,
        Some(&read.projects),
        |n| {
            all.get(n).map(|l| Pairing {
                connection_id: l.connection_id.clone(),
                source_project_id: l.source_project_id.clone(),
                by_number: l.by == Some(By::Number),
            })
        },
        omnie_core::contract::Currency::Dkk,
    );
    let stale = stale_pairings(Some(&numbers), Some(&read), &links);
    let file = std::fs::read_to_string(&path).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();

    assert_eq!(web["pairedByNumber"], made);
    assert_eq!(web["projects"], serde_json::to_value(&desktop_rows).unwrap());
    assert_eq!(web["stale"], serde_json::to_value(&stale).unwrap());
    let applied = apply(Some(pairings), &web["madeByNumber"]);
    assert_eq!(applied["ok"]["pairings"].as_str(), Some(file.as_str()));
    // The premise: 001 was paired by number, and 002's pairing to a project no longer listed is stale.
    assert_eq!(made, 1);
    assert_eq!(web["stale"][0]["reason"], "source-gone");
}

#[test]
fn leaves_a_persons_pairing_and_a_declined_project_alone() {
    let (c, p) = read_ok(&["1", "2"]);
    let pairings =
        r#"{"version":1,"links":{"001":{"connectionId":"e-conomic-1","sourceProjectId":"p2"}},"declined":["002"]}"#;
    let answer = live(&plans(), c, p, Some(pairings));
    assert_eq!(answer["pairedByNumber"], 0);
    assert_eq!(answer["madeByNumber"], json!([]));
}

#[test]
fn a_pairing_a_person_saved_while_economic_was_read_wins() {
    let (c, p) = read_ok(&["1", "17"]);
    let answer = live(&plans(), c, p, None);
    assert_eq!(
        answer["pairedByNumber"], 1,
        "the premise: 001 is paired by number on the file as it was read"
    );
    // Meanwhile a person paired 001 with 17, or unpaired it: the file as it is now keeps their choice.
    for now in [
        r#"{"version":1,"links":{"001":{"connectionId":"e-conomic-1","sourceProjectId":"p17"}}}"#,
        r#"{"version":1,"links":{},"declined":["001"]}"#,
        r#"{"version":1,"links":{"002":{"connectionId":"e-conomic-1","sourceProjectId":"p1"}}}"#,
    ] {
        let applied = apply(Some(now), &answer["madeByNumber"]);
        assert_eq!(applied, json!({"ok": {"pairings": null, "written": 0}}), "{now}");
    }
    assert_eq!(
        apply(Some("{"), &answer["madeByNumber"]),
        json!({"error": "pairings-unreadable"})
    );
    assert_eq!(
        apply(
            Some(r#"{"version":1,"links":{}}"#),
            &json!([{"projectNumber": "../x", "connectionId": "c", "sourceProjectId": "p"}])
        ),
        json!({"error": "invalid-request"})
    );
}

#[test]
fn reads_two_connections_as_the_desktop_lists_them() {
    let list = |id: &str, name: &str| {
        json!({"id": id, "provider": "e-conomic", "displayName": name, "status": "active",
            "capabilities": ["projects", "project-cost-totals"], "currency": "DKK",
            "connectedAt": "2026-11-01T09:30:00Z", "lastSuccessfulReadAt": null})
    };
    let connections = answered(
        200,
        &json!({"items": [list("conn-a", "Alfa Byg"), list("conn-b", "Beta Byg")]}).to_string(),
    );
    let page = |n: &str, at: &str| {
        json!({"items": [{"sourceProjectId": format!("p{n}"), "number": n, "name": format!("Vej {n}"), "closed": false}],
            "currency": "DKK", "retrievedAt": at})
        .to_string()
    };
    let projects = json!({
        "conn-a": answered(200, &page("40", "2026-12-12T09:30:00Z")),
        "conn-b": answered(200, &page("41", "2026-12-12T09:00:00Z")),
    });
    let answer = live(&plans(), connections, projects, None);
    // The oldest retrieval time, the first connection's name, the connections in Connect's order with what they can read.
    assert_eq!(answer["retrievedAt"], "2026-12-12T09:00:00Z");
    assert_eq!(answer["organizationName"], "Alfa Byg");
    assert_eq!(
        answer["connections"],
        json!([
            {"id": "conn-a", "name": "Alfa Byg", "needsReconnect": false, "problem": null, "canReadCosts": true, "canReadInvoiced": false, "canReadInvoices": false},
            {"id": "conn-b", "name": "Beta Byg", "needsReconnect": false, "problem": null, "canReadCosts": true, "canReadInvoiced": false, "canReadInvoices": false}
        ])
    );
    assert_eq!(
        answer["unpaired"],
        json!([
            {"connectionId": "conn-a", "sourceProjectId": "p40", "number": "40", "name": "Vej 40"},
            {"connectionId": "conn-b", "sourceProjectId": "p41", "number": "41", "name": "Vej 41"}
        ])
    );
    assert_eq!(answer["projects"].as_array().unwrap().len(), 4);
    assert!(answer["totals"].is_object());
}

#[test]
fn says_why_the_connections_couldnt_be_read_and_shows_the_budgetarks_on_their_own() {
    for (status, body, problem) in [
        (502, r#"{"error":"connect_unavailable"}"#, "unauthorized"),
        (502, "", "unavailable"),
        (
            429,
            r#"{"error":{"code":"rate_limited","message":"Try again","retryAfterSeconds":30}}"#,
            "rate-limited",
        ),
        (500, "", "unavailable"),
        (200, r#"{"items":"not a list"}"#, "unavailable"),
        // Connect's own refusal, passed on by the portal: a token for another organization is the token's problem.
        (
            404,
            r#"{"error":{"code":"not_found","message":"No such organization"}}"#,
            "unauthorized",
        ),
        (
            401,
            r#"{"error":{"code":"unauthorized","message":"No"}}"#,
            "unauthorized",
        ),
        // The portal's own 404 for a route it doesn't list isn't Connect's word on the token.
        (404, r#"{"error":"not_found"}"#, "unavailable"),
    ] {
        let answer = live(&plans(), answered(status, body), json!({}), None);
        assert_eq!(answer["readProblem"], problem, "{status} {body}");
        assert_eq!(answer["projects"].as_array().unwrap().len(), 2);
        assert_eq!(answer["madeByNumber"], json!([]));
    }
}

#[test]
fn says_each_connections_problem_and_pairs_nothing_on_an_incomplete_read() {
    let ten_minutes_ahead = "2026-12-12T10:10:00Z";
    for (projects_answer, problem) in [
        (
            Some(answered(
                404,
                r#"{"error":{"code":"needs_reconnect","message":"Reconnect"}}"#,
            )),
            "needs-reconnect",
        ),
        (
            Some(answered(
                404,
                r#"{"error":{"code":"capability_missing","message":"No"}}"#,
            )),
            "capability-missing",
        ),
        (Some(answered(200, &projects(&["1"], ten_minutes_ahead))), "unavailable"),
        (Some(answered(200, r#"{"items":[]}"#)), "unavailable"),
        (Some(answered(502, "")), "unavailable"),
        (None, "unavailable"),
    ] {
        let map = projects_answer.map_or(json!({}), |a| json!({ CONNECTION: a }));
        let answer = live(&plans(), answered(200, &connections(&["projects"])), map, None);
        assert_eq!(answer["connections"][0]["problem"], problem);
        assert_eq!(
            answer["pairedByNumber"], 0,
            "{problem}: a connection that couldn't be read might hold the number"
        );
    }
    let without = live(
        &plans(),
        answered(200, &connections(&["project-to-date"])),
        json!({}),
        None,
    );
    assert_eq!(without["connections"][0]["problem"], "capability-missing");
}

#[test]
fn a_pairings_text_that_isnt_a_pairing_file_is_said_and_left_alone() {
    let (c, p) = read_ok(&["1"]);
    let answer = live(&plans(), c, p, Some(r#"{"version":2}"#));
    assert_eq!(answer["liveProblem"], "pairings-unreadable");
    assert_eq!(answer["madeByNumber"], json!([]));
    assert_eq!(answer["projects"].as_array().unwrap().len(), 2);
}

#[test]
fn names_only_the_connections_that_can_list_projects() {
    let list = json!({"items": [
        {"id": "a", "provider": "e-conomic", "displayName": "A", "status": "active", "capabilities": ["projects"],
         "currency": "DKK", "connectedAt": "2026-11-01T09:30:00Z", "lastSuccessfulReadAt": null},
        {"id": "b", "provider": "e-conomic", "displayName": "B", "status": "active", "capabilities": ["project-to-date"],
         "currency": "DKK", "connectedAt": "2026-11-01T09:30:00Z", "lastSuccessfulReadAt": null}
    ]})
    .to_string();
    let to_read = |status: u16, body: &str| -> Value {
        serde_json::from_str(&connections_to_read_json(&answered(status, body).to_string())).unwrap()
    };
    assert_eq!(to_read(200, &list), json!({"ok": ["a"]}));
    assert_eq!(
        to_read(502, r#"{"error":"connect_unavailable"}"#),
        json!({"readProblem": "unauthorized"})
    );
    assert_eq!(to_read(429, "{}"), json!({"readProblem": "rate-limited"}));
    let bad: Value = serde_json::from_str(&connections_to_read_json("{}")).unwrap();
    assert_eq!(bad, json!({"error": "invalid-request"}));
}

#[test]
fn refuses_input_that_isnt_a_live_input() {
    for input in [
        "{}",
        "[]",
        r#"{"plans":[],"loaded":null,"connections":{"status":200,"body":""},"projects":{},"pairings":null,"nowMs":0,"extra":1}"#,
    ] {
        let answer: Value = serde_json::from_str(&live_json(input)).unwrap();
        assert_eq!(answer, json!({"error": "invalid-request"}), "{input}");
    }
}

/// A pairing a person makes or removes in the web build, beside the desktop's `FileLinks` doing the same on a file with
/// the same text: the same outcome and the same file afterwards.
fn change(pairings: Option<&str>, input: Value) -> Value {
    let mut input = input;
    if let Some(object) = input.as_object_mut() {
        object.insert(
            "pairings".to_owned(),
            pairings.map_or(Value::Null, |p| Value::String(p.to_owned())),
        );
    }
    serde_json::from_str(&omnie_wasm::pairings_change_json(&input.to_string())).unwrap()
}

fn desktop_set(
    pairings: &str,
    number: &str,
    link: Option<(&str, &str)>,
    replaces: Option<&str>,
    forget: bool,
) -> (bool, String) {
    use omnie_workspace::links::{Link, SetOptions};
    let dir = std::env::temp_dir().join(format!("omnie-change-{}-{number}-{forget}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("live-links.json");
    std::fs::write(&path, pairings).unwrap();
    let links = FileLinks::open(path.clone()).unwrap();
    let options = SetOptions {
        replaces,
        decline: link.is_none().then_some(!forget),
        ..SetOptions::default()
    };
    let done = links.set(number, link.map(|(c, s)| Link::new(c, s)), options).unwrap();
    let text = std::fs::read_to_string(&path).unwrap_or_else(|_| pairings.to_owned());
    std::fs::remove_dir_all(&dir).unwrap();
    (done, text)
}

#[test]
fn a_person_pairs_and_unpairs_as_on_the_desktop() {
    let start = r#"{"version":1,"links":{"002":{"connectionId":"e-conomic-1","sourceProjectId":"p2"}}}"#;
    let link = |s: &str| json!({"connectionId": CONNECTION, "sourceProjectId": s});
    for (name, number, l, replaces, forget, outcome) in [
        ("pairs a free project", "001", Some("p1"), None, false, "paired"),
        (
            "taken: another project holds it",
            "001",
            Some("p2"),
            None,
            false,
            "taken",
        ),
        (
            "moves it from the project named",
            "001",
            Some("p2"),
            Some("002"),
            false,
            "paired",
        ),
        ("unpairs, remembered", "002", None, None, false, "unpaired"),
        (
            "unpairs a Budgetark no longer loaded, forgotten",
            "002",
            None,
            None,
            true,
            "unpaired",
        ),
    ] {
        let answer = change(
            Some(start),
            json!({"number": number, "link": l.map(link), "replaces": replaces, "forget": forget}),
        );
        assert_eq!(answer["ok"]["outcome"], outcome, "{name}");
        let (done, desktop_text) = desktop_set(start, number, l.map(|s| (CONNECTION, s)), replaces, forget);
        assert_eq!(done, outcome != "taken", "{name}");
        let web_text = answer["ok"]["pairings"].as_str().unwrap_or(start);
        assert_eq!(web_text, desktop_text.as_str(), "{name}: the same file afterwards");
        if outcome == "taken" {
            assert_eq!(answer["ok"]["holder"], "002", "{name}: says who holds it");
        }
    }
}

#[test]
fn refuses_a_change_the_pairing_file_cant_hold() {
    for input in [
        json!({"number": "../x", "link": null}),
        json!({"number": "001", "link": {"connectionId": "a b", "sourceProjectId": "p1"}}),
        json!({"number": "001", "link": {"connectionId": CONNECTION, "sourceProjectId": "p1"}, "replaces": "x/y"}),
        json!({"number": "001", "link": null, "extra": 1}),
    ] {
        assert_eq!(
            change(None, input.clone()),
            json!({"error": "invalid-request"}),
            "{input}"
        );
    }
    assert_eq!(
        change(Some("{"), json!({"number": "001", "link": null})),
        json!({"error": "pairings-unreadable"})
    );
}
