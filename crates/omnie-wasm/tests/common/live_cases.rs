//! Invented inputs for `live` and `connections_to_read` (W5b, src/live.rs), for the wasm parity run: the plans of two
//! invented Budgetarks, invented Connect answers, and pairings' texts. No real client data.
//! Used by examples/parity_fixtures.rs, beside `common` (whose workbooks it takes).
#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

use omnie_core::overview::Plan;
use omnie_files::plan::plan_from_bytes;
use serde_json::{Value, json};

const CONNECTION: &str = "e-conomic-1";
const RETRIEVED: &str = "2026-12-12T09:00:00Z";
/// An hour after RETRIEVED, in milliseconds since 1970.
const NOW_MS: i64 = 1_797_066_000_000 + 3_600_000;

fn plans() -> Vec<Plan> {
    crate::common::workbooks()
        .into_iter()
        .filter(|(file, _)| file.starts_with("001") || file.starts_with("002"))
        .map(|(file, bytes)| {
            let size = u64::try_from(bytes.len()).unwrap();
            plan_from_bytes(bytes, file, size).unwrap()
        })
        .collect()
}

fn connections(capabilities: &[&str]) -> Value {
    let body = json!({"items": [{
        "id": CONNECTION, "provider": "e-conomic", "displayName": "Eksempel Byg ApS", "status": "active",
        "capabilities": capabilities, "currency": "DKK", "connectedAt": "2026-11-01T09:30:00Z", "lastSuccessfulReadAt": null
    }]});
    json!({"status": 200, "body": body.to_string()})
}

fn projects(numbers: &[&str]) -> Value {
    let items: Vec<Value> = numbers
        .iter()
        .map(|n| {
            json!({"sourceProjectId": format!("p{n}"), "number": n, "name": format!("Eksempelvej {n}"), "closed": false,
            "toDate": {"cost": "125000.5", "invoiced": "100000", "agreedPrice": null}})
        })
        .collect();
    let body = json!({"items": items, "currency": "DKK", "retrievedAt": RETRIEVED});
    json!({ CONNECTION: {"status": 200, "body": body.to_string()} })
}

fn input(connections: Value, projects: Value, pairings: Option<&str>) -> String {
    let plans = plans();
    let numbers: Vec<&str> = plans.iter().map(|p| p.number.as_str()).collect();
    json!({"plans": plans, "loaded": numbers, "connections": connections, "projects": projects, "pairings": pairings,
        "nowMs": NOW_MS})
    .to_string()
}

/// `live` inputs: (name, the input's JSON).
pub fn live() -> Vec<(&'static str, String)> {
    let caps = ["projects", "project-to-date", "project-invoiced"];
    vec![
        (
            "pairs 001 by number",
            input(connections(&caps), projects(&["1", "17"]), None),
        ),
        (
            "a person's pairing kept, a stale one named",
            input(
                connections(&caps),
                projects(&["1", "2"]),
                Some(
                    r#"{"version":1,"links":{"002":{"connectionId":"e-conomic-1","sourceProjectId":"p9"}},"declined":["001"]}"#,
                ),
            ),
        ),
        (
            "the token refused",
            input(
                json!({"status": 502, "body": r#"{"error":"connect_unavailable"}"#}),
                json!({}),
                None,
            ),
        ),
        (
            "a connection to reconnect",
            input(
                connections(&caps),
                json!({ CONNECTION: {"status": 404, "body": r#"{"error":{"code":"needs_reconnect","message":"Reconnect"}}"#} }),
                None,
            ),
        ),
        (
            "pairings that can't be read",
            input(connections(&caps), projects(&["1"]), Some("{")),
        ),
        ("not a live input", r#"{"plans":[]}"#.to_owned()),
    ]
}

/// `apply_by_number` inputs: (name, the input's JSON).
pub fn apply() -> Vec<(&'static str, String)> {
    let made = json!([{"projectNumber": "001", "connectionId": CONNECTION, "sourceProjectId": "p1"}]);
    let with = |pairings: Option<&str>| json!({"pairings": pairings, "made": made}).to_string();
    vec![
        ("written on an empty file", with(None)),
        (
            "a person's pairing meanwhile wins",
            with(Some(
                r#"{"version":1,"links":{"001":{"connectionId":"e-conomic-1","sourceProjectId":"p17"}}}"#,
            )),
        ),
        ("an unreadable file is left alone", with(Some("{"))),
    ]
}

/// `economic_project` inputs: (name, the input's JSON).
pub fn project() -> Vec<(&'static str, String)> {
    let about = |project: &str| {
        json!({"connectionId": CONNECTION, "sourceProjectId": project, "period": {"from": "2000-01-01", "to": "2026-12-12"},
            "currency": "DKK", "vat": "excl", "retrievedAt": RETRIEVED})
    };
    let mut costs = about("p1");
    let mut invoiced = about("p1");
    if let (Some(c), Some(i)) = (costs.as_object_mut(), invoiced.as_object_mut()) {
        c.insert(
            "lines".into(),
            json!([{"costTypeNumber": "10", "costTypeName": "Materialer", "amount": "1200.50"}]),
        );
        c.insert("total".into(), json!("1200.50"));
        c.insert(
            "fingerprint".into(),
            json!({"entryCount": 1, "highestEntryNumber": 7, "sha256": "a".repeat(64)}),
        );
        i.insert("netInvoiced".into(), json!("5000.00"));
        i.insert("invoiceCount".into(), json!(2));
    }
    let input = |costs: Value, invoiced: Value| {
        json!({"connectionId": CONNECTION, "sourceProjectId": "p1", "to": "2026-12-12", "costs": costs, "invoiced": invoiced,
            "nowMs": NOW_MS})
        .to_string()
    };
    let ok = |v: &Value| json!({"status": 200, "body": v.to_string()});
    let missing = json!({"status": 404, "body": r#"{"error":{"code":"capability_missing","message":"No"}}"#});
    vec![
        ("both halves", input(ok(&costs), ok(&invoiced))),
        ("costs left out", input(missing, ok(&invoiced))),
        ("another project's answer", input(ok(&about("p2")), ok(&invoiced))),
        (
            "the token refused",
            input(
                json!({"status": 502, "body": r#"{"error":"connect_unavailable"}"#}),
                ok(&invoiced),
            ),
        ),
    ]
}

/// `connections_to_read` inputs: (name, the answer's JSON).
pub fn to_read() -> Vec<(&'static str, String)> {
    vec![
        ("can list projects", connections(&["projects"]).to_string()),
        ("can't list projects", connections(&["project-to-date"]).to_string()),
        ("rate limited", json!({"status": 429, "body": "{}"}).to_string()),
        ("not an answer", "{}".to_owned()),
    ]
}
