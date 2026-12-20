//! A paired project's own e-conomic figures in the web build (W5b, src/project.rs), natively, on invented answers: what
//! the page gets, and each way the desktop's `economic_project` refuses. No real client data.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use omnie_core::contract::{ProjectCostTotals, ProjectInvoiced};
use omnie_core::project_figures::project_json;
use omnie_wasm::economic_project_json;
use serde_json::{Value, json};

const NOW_MS: i64 = 1_797_066_000_000 + 3_600_000; // 2026-12-12T10:00:00Z
const AT: &str = "2026-12-12T09:00:00Z";

fn costs(project: &str, to: &str, at: &str) -> String {
    json!({"connectionId": "c1", "sourceProjectId": project, "period": {"from": "2000-01-01", "to": to},
        "currency": "DKK", "vat": "excl",
        "lines": [{"costTypeNumber": "10", "costTypeName": "Materialer", "amount": "1200.50"},
                  {"costTypeNumber": null, "costTypeName": null, "amount": "99.50"}],
        "total": "1300.00",
        "fingerprint": {"entryCount": 3, "highestEntryNumber": 17, "sha256": "a".repeat(64)},
        "retrievedAt": at})
    .to_string()
}

fn invoiced(project: &str, to: &str, at: &str) -> String {
    json!({"connectionId": "c1", "sourceProjectId": project, "period": {"from": "2000-01-01", "to": to},
        "currency": "DKK", "vat": "excl", "netInvoiced": "5000.00", "invoiceCount": 2, "retrievedAt": at})
    .to_string()
}

fn ok(body: &str) -> Value {
    json!({"status": 200, "body": body})
}

fn refused(status: u16, body: &str) -> Value {
    json!({"status": status, "body": body})
}

fn ask(to: &str, costs: Value, invoiced: Value) -> Value {
    let input = json!({"connectionId": "c1", "sourceProjectId": "s1", "to": to, "costs": costs, "invoiced": invoiced, "nowMs": NOW_MS});
    serde_json::from_str(&economic_project_json(&input.to_string())).unwrap()
}

const CAPABILITY_MISSING: &str = r#"{"error":{"code":"capability_missing","message":"No"}}"#;

#[test]
fn gives_the_page_what_the_desktop_builds_from_the_same_answers() {
    let to = "2026-12-12";
    let answer = ask(
        to,
        ok(&costs("s1", to, AT)),
        ok(&invoiced("s1", to, "2026-12-12T08:59:00Z")),
    );
    let c: ProjectCostTotals = serde_json::from_str(&costs("s1", to, AT)).unwrap();
    let i: ProjectInvoiced = serde_json::from_str(&invoiced("s1", to, "2026-12-12T08:59:00Z")).unwrap();
    assert_eq!(answer, json!({ "ok": project_json(Some(&c), Some(&i)).unwrap() }));
    assert_eq!(
        answer["ok"]["retrievedAt"], "2026-12-12T08:59:00Z",
        "the earlier of the two reads"
    );
    assert_eq!(
        answer["ok"]["lines"][1],
        json!({"number": null, "name": null, "amount": "99.5"})
    );
}

#[test]
fn leaves_out_a_half_the_connection_cant_give_and_says_so_when_neither_can() {
    let to = "2026-12-12";
    let only = ask(to, refused(404, CAPABILITY_MISSING), ok(&invoiced("s1", to, AT)));
    assert_eq!(only["ok"]["lines"], Value::Null);
    assert_eq!(only["ok"]["netInvoiced"], "5000");
    let neither = ask(to, refused(404, CAPABILITY_MISSING), refused(404, CAPABILITY_MISSING));
    assert_eq!(neither, json!({"error": "economic-capability-missing"}));
}

fn invoices(project: &str, to: &str, at: &str) -> String {
    json!({"connectionId": "c1", "sourceProjectId": project, "period": {"from": "2000-01-01", "to": to},
        "currency": "DKK",
        "items": [{"number": "553", "date": "2026-11-02", "dueDate": "2026-11-10",
                   "netAmount": "4000.00", "grossAmount": "5000.00", "remainder": "1250.50"}],
        "retrievedAt": at})
    .to_string()
}

fn ask_with_invoices(to: &str, invoices: Value) -> Value {
    let input = json!({"connectionId": "c1", "sourceProjectId": "s1", "to": to,
        "costs": ok(&costs("s1", to, AT)), "invoiced": ok(&invoiced("s1", to, AT)), "invoices": invoices, "nowMs": NOW_MS});
    serde_json::from_str(&economic_project_json(&input.to_string())).unwrap()
}

#[test]
fn gives_the_invoices_one_by_one_where_asked_and_says_their_failure_on_its_own() {
    let to = "2026-12-12";
    let read = ask_with_invoices(to, ok(&invoices("s1", to, AT)));
    assert_eq!(
        read["ok"]["invoices"],
        json!([{"number": "553", "date": "2026-11-02", "dueDate": "2026-11-10",
                "netAmount": "4000", "grossAmount": "5000", "remainder": "1250.5"}])
    );
    assert_eq!(read["ok"]["invoicesError"], Value::Null);
    // Not asked: none, and no error, as before.
    let before = ask(to, ok(&costs("s1", to, AT)), ok(&invoiced("s1", to, AT)));
    assert_eq!(
        (&before["ok"]["invoices"], &before["ok"]["invoicesError"]),
        (&Value::Null, &Value::Null)
    );
    // The connection can't give them: none, and no error.
    let missing = ask_with_invoices(to, refused(422, CAPABILITY_MISSING));
    assert_eq!(
        (&missing["ok"]["invoices"], &missing["ok"]["invoicesError"]),
        (&Value::Null, &Value::Null)
    );
    // They failed, or answered another question: said, and the figures still there.
    let limited = ask_with_invoices(
        to,
        refused(429, r#"{"error":{"code":"rate_limited","message":"Later"}}"#),
    );
    assert_eq!(limited["ok"]["invoicesError"], "economic-rate-limited");
    assert_eq!(limited["ok"]["netInvoiced"], "5000");
    let other = ask_with_invoices(to, ok(&invoices("s2", to, AT)));
    assert_eq!(
        (&other["ok"]["invoices"], &other["ok"]["invoicesError"]),
        (&Value::Null, &json!("economic-unavailable"))
    );
}

#[test]
fn never_shows_an_answer_to_another_question_or_one_read_in_the_future() {
    let to = "2026-12-12";
    for (costs_body, name) in [
        (costs("s2", to, AT), "another project"),
        (costs("s1", "2026-12-11", AT), "another period"),
        (costs("s1", to, "2026-12-12T10:10:00Z"), "read ten minutes ahead"),
        (r#"{"items":[]}"#.to_owned(), "not the contract"),
    ] {
        assert_eq!(
            ask(to, ok(&costs_body), ok(&invoiced("s1", to, AT))),
            json!({"error": "economic-unavailable"}),
            "{name}"
        );
    }
}

#[test]
fn says_why_in_the_desktops_codes_the_costs_failure_first() {
    let to = "2026-12-12";
    for (answer, code) in [
        (
            refused(404, r#"{"error":{"code":"needs_reconnect","message":"x"}}"#),
            "economic-needs-reconnect",
        ),
        (
            refused(404, r#"{"error":{"code":"not_found","message":"x"}}"#),
            "economic-not-found",
        ),
        (
            refused(
                429,
                r#"{"error":{"code":"rate_limited","message":"x","retryAfterSeconds":5}}"#,
            ),
            "economic-rate-limited",
        ),
        (
            refused(502, r#"{"error":"connect_unavailable"}"#),
            "economic-unauthorized",
        ),
        (refused(502, ""), "economic-unavailable"),
        (refused(504, r#"{"error":"connect_timeout"}"#), "economic-unavailable"),
    ] {
        assert_eq!(
            ask(to, answer.clone(), ok(&invoiced("s1", to, AT))),
            json!({ "error": code }),
            "{answer}"
        );
    }
    let both = ask(
        to,
        refused(404, r#"{"error":{"code":"needs_reconnect","message":"x"}}"#),
        refused(429, r#"{"error":{"code":"rate_limited","message":"x"}}"#),
    );
    assert_eq!(both, json!({"error": "economic-needs-reconnect"}));
}

#[test]
fn refuses_a_day_that_isnt_one_or_is_before_the_first() {
    for to in ["2026-02-30", "yesterday", "1999-12-31"] {
        assert_eq!(ask(to, ok("{}"), ok("{}")), json!({"error": "invalid-request"}), "{to}");
    }
    assert_eq!(
        serde_json::from_str::<Value>(&economic_project_json("{}")).unwrap(),
        json!({"error": "invalid-request"})
    );
}
