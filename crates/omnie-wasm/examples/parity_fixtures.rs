//! Writes the parity run's inputs and the native answers (ADR-0009 W1): for each invented workbook or bad input,
//! `<n>.bin` (the bytes) and `<n>.expected.json` (what `plan_from_bytes` gives natively, in the answer's shape),
//! and `manifest.json` listing them. `tests/parity.mjs` feeds the same bytes to the wasm build and compares.
//! Also `portfolio.plans.json` (the plans of the workbooks that read, one per project number, as the web build
//! sends them to `portfolio`) and `portfolio.expected.json` (`omnie_core::overview::portfolio` and `totals` on
//! them, natively, as the desktop builds them).
//! The web build's browser checks (apps/desktop/e2e/web-checks.mjs) take their synthetic Budgetarks from here.
//!
//! Usage: `cargo run -p omnie-wasm --example parity_fixtures -- <empty output directory>`

#[path = "../tests/common/mod.rs"]
mod common;
#[path = "../tests/common/local_cases.rs"]
mod local_cases;

use std::error::Error;
use std::fs;
use std::path::PathBuf;

use omnie_core::contract::Currency;
use omnie_core::overview::{Plan, portfolio, totals};
use omnie_files::plan::plan_from_bytes;
use serde_json::{Value, json};

fn main() -> Result<(), Box<dyn Error>> {
    let dir = PathBuf::from(
        std::env::args()
            .nth(1)
            .ok_or("usage: parity_fixtures <output directory>")?,
    );
    fs::create_dir_all(&dir)?;
    let mut manifest = Vec::new();
    let mut plans: Vec<Plan> = Vec::new();
    let owned = |(file, bytes): (&str, Vec<u8>)| (file.to_owned(), bytes);
    let cases = common::workbooks()
        .into_iter()
        .map(|c| ("workbook", owned(c)))
        .chain(common::bad_inputs().into_iter().map(|c| ("bad", owned(c))))
        .chain(common::hostile().into_iter().map(|c| ("hostile", owned(c))))
        .chain(common::mangled().into_iter().map(|c| ("mangled", c)))
        .chain(std::iter::once(("too-large", owned(common::too_large()))));
    for (id, (kind, (file, bytes))) in cases.enumerate() {
        let size = u64::try_from(bytes.len())?;
        let expected: Value = match plan_from_bytes(bytes.clone(), &file, size) {
            Ok(plan) => {
                if kind == "workbook" && !plans.iter().any(|p| p.number == plan.number) {
                    plans.push(plan.clone());
                }
                json!({ "ok": plan })
            }
            Err(code) => json!({ "error": code }),
        };
        fs::write(dir.join(format!("{id}.bin")), &bytes)?;
        fs::write(
            dir.join(format!("{id}.expected.json")),
            serde_json::to_string(&expected)?,
        )?;
        manifest.push(json!({ "id": id, "kind": kind, "file": file }));
    }
    let rows = portfolio(&plans, None, |_| None, Currency::Dkk);
    let summed = totals(&rows);
    fs::write(dir.join("portfolio.plans.json"), serde_json::to_string(&plans)?)?;
    fs::write(
        dir.join("portfolio.expected.json"),
        serde_json::to_string(&json!({ "projects": rows, "totals": summed }))?,
    )?;
    fs::write(dir.join("manifest.json"), serde_json::to_string(&manifest)?)?;
    // The person's own records (ADR-0009 W2b): each case with what the shared rules answer called directly.
    let local: Vec<Value> = local_cases::cases()
        .iter()
        .map(|c| {
            json!({
                "name": c.name,
                "call": c.call,
                "file": c.file,
                "change": c.change,
                "now": c.now,
                "expected": local_cases::expected(c),
            })
        })
        .collect();
    fs::write(dir.join("local.cases.json"), serde_json::to_string(&local)?)?;
    Ok(())
}
