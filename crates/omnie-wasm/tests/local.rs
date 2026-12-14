//! The person's own records in the browser, natively (ADR-0009 W2b): `omnie_wasm::local` against what the shared rules
//! (`omnie-local`) answer called directly, and the answers' shape and codes. The wasm parity run (tests/parity.mjs)
//! holds the wasm build to the same cases.

#[path = "common/local_cases.rs"]
mod local_cases;

use local_cases::{Case, NOW, cases, expected};
use omnie_wasm::local as l;
use serde_json::{Value, json};

fn through_the_crate(case: &Case) -> String {
    let file = case.file.as_deref();
    let change = case.change.as_deref().unwrap_or("");
    match case.call {
        "budget_edits" => l::budget_edits_json(file),
        "budget_edit_set" => l::budget_edit_set_json(file, change, case.now),
        "budget_edit_remove" => l::budget_edit_remove_json(file, change),
        "phases" => l::phases_json(file),
        "phase_set" => l::phase_set_json(file, change, case.now),
        "phase_remove" => l::phase_remove_json(file, change),
        "crew" => l::crew_json(file),
        "crew_save" => l::crew_save_json(file, change),
        "commitments" => l::commitments_json(file),
        "commitments_save" => l::commitments_save_json(file, change),
        "closes" => l::closes_json(file, change),
        "closes_save" => l::closes_save_json(file, change, case.now),
        "closes_key" => l::closes_key_json(file),
        "closes_key_create" => l::closes_key_create_json(file, change),
        // A call that doesn't exist answers nothing, which no case's expected answer is.
        _ => String::new(),
    }
}

fn answer(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or(Value::Null)
}

#[test]
fn every_case_answers_what_the_shared_rules_answer() {
    let all = cases();
    assert!(all.len() >= 40, "the premise: the cases were made ({})", all.len());
    for case in &all {
        assert_eq!(answer(&through_the_crate(case)), expected(case), "{}", case.name);
    }
    // A close of another month into a month's file is refused, never kept beside that month's (the third review of #50).
    let other_month = all
        .iter()
        .find(|c| c.name == "closes: another month into this month's file")
        .map(expected);
    // Refused as the file it is: a file of another month's closes than the save's month is unreadable for it.
    assert_eq!(
        other_month,
        Some(serde_json::json!({ "error": "closes-unreadable" })),
        "another month into a month's file is refused"
    );
    // Every code the desktop sends for these files is answered by at least one case, and every call is exercised.
    let answers: Vec<String> = all.iter().map(|c| expected(c).to_string()).collect();
    for code in [
        "budget-edits-unreadable",
        "budget-edit-invalid-amount",
        "budget-edits-too-many",
        "phases-unreadable",
        "phase-unknown",
        "phase-invalid-date",
        "crew-unreadable",
        "commitments-unreadable",
        "commitment-invalid-amount",
        "commitments-changed",
        "closes-unreadable",
        "closes-changed",
        "closes-immutable",
        "close-not-newest",
        "close-future-month",
        "closes-key-missing",
        "closes-key-unreadable",
        "invalid-request",
    ] {
        assert!(answers.iter().any(|a| a.contains(code)), "no case answers {code}");
    }
    for call in [
        "budget_edits",
        "budget_edit_set",
        "budget_edit_remove",
        "phases",
        "phase_set",
        "phase_remove",
        "crew",
        "crew_save",
        "commitments",
        "commitments_save",
        "closes",
        "closes_save",
        "closes_key",
        "closes_key_create",
    ] {
        assert!(all.iter().any(|c| c.call == call), "no case calls {call}");
    }
}

#[test]
fn a_change_answers_the_file_to_write_and_what_the_desktops_command_answers() {
    let set = r#"{"who":{"project":"036","projectName":"Strandvejen 12","file":"036.xlsx"},"line":{"number":"14","name":"Glas"},"amount":"250000","note":"","sheet":"201628","at":null}"#;
    let done = answer(&l::budget_edit_set_json(None, set, NOW));
    let file = done["ok"]["file"].as_str().unwrap();
    assert_eq!(
        answer(file),
        done["ok"]["answer"],
        "the file is the answer, as the desktop writes it"
    );
    assert_eq!(done["ok"]["answer"]["edits"][0]["at"], "2026-12-11T10:40:12Z");
    // Written back as the file, it reads the same.
    assert_eq!(
        answer(&l::budget_edits_json(Some(file)))["ok"]["answer"],
        done["ok"]["answer"]
    );
    // A read has no file to write.
    assert!(answer(&l::budget_edits_json(Some(file)))["ok"].get("file").is_none());
}

#[test]
fn nothing_is_read_from_a_clock_the_time_is_what_is_passed() {
    let set = r#"{"project":"036","projectName":"x","phase":"solgt","from":"2026-12-12"}"#;
    // The 12th is today at UTC+14 from 2026-12-11T10:00:00Z, and not before.
    assert_eq!(
        answer(&l::phase_set_json(None, set, 1_796_983_199)),
        json!({"error": "phase-invalid-date"})
    );
    assert_eq!(
        answer(&l::phase_set_json(None, set, 1_796_983_200))["ok"]["answer"]["changes"][0]["at"],
        "2026-12-11T10:00:00Z"
    );
}

#[test]
fn what_cant_be_answered_is_a_code_and_never_a_panic() {
    for garbage in ["", "nej", "[]", "null", "{\"edits\":", "\u{0}", "{\"edits\":[{}]}"] {
        for answer_text in [
            l::budget_edits_json(Some(garbage)),
            l::phases_json(Some(garbage)),
            l::crew_json(Some(garbage)),
            l::budget_edit_set_json(None, garbage, NOW),
            l::budget_edit_remove_json(None, garbage),
            l::phase_set_json(None, garbage, NOW),
            l::phase_remove_json(None, garbage),
            l::crew_save_json(None, garbage),
            l::commitments_json(Some(garbage)),
            l::commitments_save_json(None, garbage),
            l::closes_json(Some(garbage), "2026-11"),
            l::closes_save_json(None, garbage, NOW),
            l::closes_key_json(Some(garbage)),
            l::closes_key_create_json(None, garbage),
        ] {
            let v = answer(&answer_text);
            assert!(
                v.get("error").is_some_and(Value::is_string) || v.get("ok").is_some(),
                "{answer_text}"
            );
        }
    }
}
