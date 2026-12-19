//! The answers' shape, natively (the reader's and the portfolio's): the wasm parity run (tests/parity.mjs) compares the
//! wasm build with this.

mod common;

use omnie_core::contract::Currency;
use omnie_core::overview::{Plan, portfolio, totals};
use omnie_files::plan::plan_from_bytes;
use omnie_wasm::{portfolio_json, read_budgetark_json};
use serde_json::{Value, json};

fn answer(bytes: &[u8], file: &str) -> Value {
    serde_json::from_str(&read_budgetark_json(bytes.to_vec(), file)).unwrap_or(Value::Null)
}

#[test]
fn a_budgetark_answers_ok_with_the_plan_the_desktop_reads() {
    let all = common::workbooks();
    let (file, bytes) = all.first().unwrap();
    let size = u64::try_from(bytes.len()).unwrap();
    let plan = plan_from_bytes(bytes.clone(), file, size).unwrap();
    assert_eq!(answer(bytes, file), json!({ "ok": plan }));
}

#[test]
fn every_workbook_answers_exactly_one_of_ok_and_error() {
    for (file, bytes) in common::workbooks() {
        let answer = answer(&bytes, file);
        let object = answer.as_object().unwrap();
        assert_eq!(object.len(), 1, "{file}");
        assert!(object.contains_key("ok") || object.contains_key("error"), "{file}");
    }
}

#[test]
fn bad_input_answers_an_error_code_and_never_panics() {
    for (file, bytes) in common::bad_inputs() {
        let answer = answer(&bytes, file);
        let code = answer.get("error").and_then(Value::as_str).unwrap_or_default();
        assert!(!code.is_empty(), "{file}: {answer}");
    }
}

#[test]
fn a_file_that_is_no_budgetark_says_so() {
    let all = common::workbooks();
    let (file, bytes) = all.get(3).unwrap();
    assert_eq!(answer(bytes, file), json!({ "error": "not-a-budgetark" }));
}

#[test]
fn input_over_the_file_limit_is_too_large_before_it_is_read() {
    let (file, bytes) = common::too_large();
    assert_eq!(bytes.len() as u64, omnie_files::limits::FILE_BYTES + 1);
    assert_eq!(answer(&bytes, file), json!({ "error": "too-large" }));
    // Even a name no reader would take: the size is checked first.
    assert_eq!(answer(&bytes, "x.pdf"), json!({ "error": "too-large" }));
}

#[test]
fn input_at_the_file_limit_is_read_not_refused_for_its_size() {
    let bytes = vec![0u8; usize::try_from(omnie_files::limits::FILE_BYTES).unwrap()];
    assert_ne!(answer(&bytes, "x.xlsx"), json!({ "error": "too-large" }));
}

#[test]
fn encrypted_files_say_so() {
    for (file, bytes) in common::hostile()
        .into_iter()
        .filter(|(f, _)| f.starts_with("encrypted"))
    {
        assert_eq!(answer(&bytes, file), json!({ "error": "encrypted" }), "{file}");
    }
}

#[test]
fn ods_xls_and_xlsb_read_as_the_xlsx_does() {
    let all = common::workbooks();
    let xlsx = answer(&all.first().unwrap().1, "x.xlsx");
    let b = xlsx.get("ok").expect("the first workbook reads");
    let others: Vec<_> = all
        .iter()
        .filter(|(f, _)| [".ods", ".xls", ".xlsb"].iter().any(|e| f.ends_with(e)))
        .collect();
    assert_eq!(others.len(), 3, "an .ods, an .xls and an .xlsb");
    for (file, bytes) in others {
        let got = answer(bytes, file);
        // Each format must read: an error on both sides would let a broken reader pass parity.
        let a = got.get("ok").unwrap_or_else(|| panic!("{file} didn't read: {got}"));
        assert_eq!(a.get("revenue"), b.get("revenue"), "{file}");
        assert_eq!(a.get("costBudget"), b.get("costBudget"), "{file}");
    }
}

#[test]
fn hostile_and_mangled_input_answers_one_of_ok_and_error_and_never_panics() {
    let hostile = common::hostile();
    let mangled = common::mangled();
    assert!(mangled.len() >= 40, "{}", mangled.len());
    for (file, bytes) in hostile
        .iter()
        .map(|(f, b)| ((*f).to_owned(), b))
        .chain(mangled.iter().map(|(f, b)| (f.clone(), b)))
    {
        let got = answer(bytes, &file);
        let object = got.as_object().unwrap();
        assert_eq!(object.len(), 1, "{file}");
    }
}

// The portfolio entry point: the rows and totals the desktop builds from the same plans, and that the currency is the
// desktop's.

/// The plans of the invented workbooks that read, one per project number (as the web worker sets duplicates aside).
fn plans() -> Vec<Plan> {
    let mut plans: Vec<Plan> = Vec::new();
    for (file, bytes) in common::workbooks() {
        let Ok(size) = u64::try_from(bytes.len()) else {
            continue;
        };
        if let Ok(plan) = plan_from_bytes(bytes, file, size)
            && !plans.iter().any(|p| p.number == plan.number)
        {
            plans.push(plan);
        }
    }
    plans
}

fn portfolio_answer(plans: &[Plan]) -> Value {
    let plans = serde_json::to_string(plans).unwrap_or_default();
    serde_json::from_str(&portfolio_json(&plans)).unwrap_or(Value::Null)
}

#[test]
fn the_portfolio_is_what_the_desktop_builds_without_e_conomic() {
    let plans = plans();
    assert_eq!(plans.len(), 3, "the premise: three distinct projects read");
    let rows = portfolio(&plans, None, |_| None, Currency::Dkk);
    let expected = json!({ "projects": rows, "totals": totals(&rows) });
    assert_eq!(portfolio_answer(&plans), expected);
}

#[test]
fn every_budgetark_is_a_row_and_the_totals_add_up_exactly() {
    let got = portfolio_answer(&plans());
    let rows = got["projects"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    assert_eq!(got["totals"]["projects"], 3);
    // 1000 + 1000 + 2500, as exact decimal strings, never floats.
    assert_eq!(got["totals"]["revenue"]["amount"], "4500");
    assert_eq!(got["totals"]["revenueCounted"], 3);
    for row in rows {
        assert_eq!(row["economic"], Value::Null, "{row}");
        assert!(row["key"].as_str().unwrap().starts_with("plan:"), "{row}");
    }
}

#[test]
fn no_plans_is_an_empty_list() {
    let got: Value = serde_json::from_str(&portfolio_json("[]")).unwrap();
    assert_eq!(got["projects"], json!([]));
    assert_eq!(got["totals"]["projects"], 0);
}

#[test]
fn input_that_is_no_list_of_plans_is_an_error_code() {
    for bad in ["", "{}", "null", "[1]", r#"[{"number":"1"}]"#, "not json"] {
        assert_eq!(
            serde_json::from_str::<Value>(&portfolio_json(bad)).unwrap(),
            json!({ "error": "invalid-plans" }),
            "{bad}"
        );
    }
}

/// The currency is the desktop's: `commands.rs` says the same constant (the desktop crate can't be a dependency here).
#[test]
fn the_currency_is_the_one_the_desktop_uses() {
    let desktop = include_str!("../../../apps/desktop/src-tauri/src/commands.rs");
    assert!(desktop.contains("const CURRENCY: Currency = Currency::Dkk;"));
    let lib = include_str!("../src/lib.rs");
    assert!(lib.contains("const CURRENCY: Currency = Currency::Dkk;"));
}

fn view(bytes: &[u8], file: &str, sheet: i32) -> Value {
    serde_json::from_str(&omnie_wasm::view_workbook_json(bytes.to_vec(), file, sheet)).unwrap_or(Value::Null)
}

/// The sheet view on the web: the same answer as the desktop's reading process, as `{"ok"}` or `{"error"}`.
#[test]
fn the_sheet_view_answers_a_sheet_or_a_code() {
    for sheet in [-1, 0, 5] {
        let answer = view(b"Navn\tAntal\nAltan\t3\n", "liste.tsv", sheet);
        assert_eq!(answer["ok"]["format"], "csv", "{answer}");
        assert_eq!(answer["ok"]["sheet"]["rows"][1][0], "Altan", "{answer}");
        assert_eq!(answer["ok"]["sheets"][0]["name"], "liste", "{answer}");
    }
    assert_eq!(
        view(b"not a workbook", "x.xlsx", -1),
        serde_json::json!({"error": "unreadable"})
    );
    assert_eq!(view(b"%PDF", "x.pdf", -1), serde_json::json!({"error": "unsupported"}));
    let too_large = vec![0_u8; usize::try_from(omnie_files::limits::FILE_BYTES).unwrap() + 1];
    assert_eq!(
        view(&too_large, "x.xlsx", -1),
        serde_json::json!({"error": "too-large"})
    );
}
