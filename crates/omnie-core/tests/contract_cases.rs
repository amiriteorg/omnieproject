//! Replays what zod says about the Connect contract (`contract-cases.json`, written by
//! `scripts/contract-cases.ts`) against the Rust types: the same verdict for every case, and for every
//! accepted object the same parsed value.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use omnie_core::Amount;
use omnie_core::contract::{
    CONTRACT_VERSION, ConnectSession, ConnectSessionRequest, ConnectSessionStatus, ConnectionList, ErrorBody,
    ProjectCostTotals, ProjectEntries, ProjectInvoiced, ProjectInvoices, SourceProjectList,
};
use omnie_core::time::{BusinessDate, Timestamp};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

const CASES: &str = include_str!("contract-cases.json");
const VENDORED_CONTRACT: &str = include_str!("../../../packages/connect-client/src/contract.ts");

/// Reads the case from its JSON text, as the client reads Connect's answers.
fn check<T: DeserializeOwned + Serialize>(value: Value) -> Result<Value, String> {
    let text = serde_json::to_vec(&value).unwrap();
    omnie_core::strict::from_slice::<T>(&text)
        .map(|parsed| serde_json::to_value(parsed).unwrap())
        .map_err(|e| e.to_string())
}

fn expand(mut value: Value, repeat: Option<&Value>) -> Value {
    let Some(repeat) = repeat else { return value };
    let count = usize::try_from(repeat["count"].as_u64().unwrap()).unwrap();
    let mut node = &mut value;
    for key in repeat["path"].as_array().unwrap() {
        node = match key {
            Value::String(key) => &mut node[key.as_str()],
            Value::Number(index) => &mut node[usize::try_from(index.as_u64().unwrap()).unwrap()],
            _ => panic!("bad path"),
        };
    }
    let item = node[0].clone();
    *node = Value::Array(vec![item; count]);
    value
}

/// The cases name the contract version these types implement. Whether they are current with the vendored
/// file, byte for byte, is `bun scripts/contract-cases.ts --check`'s job (CI runs it); this test only
/// catches a version mismatch.
#[test]
fn the_cases_name_the_contract_version() {
    let file: Value = serde_json::from_str(CASES).unwrap();
    assert_eq!(file["contractVersion"], CONTRACT_VERSION);
    let declared = file["contractSha256"].as_str().unwrap();
    assert_eq!(declared.len(), 64);
    assert!(VENDORED_CONTRACT.contains(&format!("CONTRACT_VERSION = \"{CONTRACT_VERSION}\"")));
}

#[test]
fn rust_accepts_exactly_what_zod_accepts() {
    let file: Value = serde_json::from_str(CASES).unwrap();
    let cases = file["cases"].as_array().unwrap();
    assert!(cases.len() > 100, "expected the full case list");
    let mut failures = Vec::new();
    for case in cases {
        let schema = case["schema"].as_str().unwrap();
        let name = case["name"].as_str().unwrap();
        let valid = case["valid"].as_bool().unwrap();
        let value = expand(case["value"].clone(), case.get("repeat"));
        let outcome = match schema {
            "AmountString" => check::<Amount>(value),
            "IsoDate" => check::<BusinessDate>(value),
            "IsoDateTime" => check::<Timestamp>(value),
            "ConnectionList" => check::<ConnectionList>(value),
            "SourceProjectList" => check::<SourceProjectList>(value),
            "ProjectCostTotals" => check::<ProjectCostTotals>(value),
            "ProjectInvoiced" => check::<ProjectInvoiced>(value),
            "ProjectEntries" => check::<ProjectEntries>(value),
            "ProjectInvoices" => check::<ProjectInvoices>(value),
            "ErrorBody" => check::<ErrorBody>(value),
            "ConnectSessionRequest" => check::<ConnectSessionRequest>(value),
            "ConnectSession" => check::<ConnectSession>(value),
            "ConnectSessionStatus" => check::<ConnectSessionStatus>(value),
            other => panic!("no Rust type for {other}"),
        };
        match (&outcome, valid) {
            (Ok(parsed), true) => {
                if let Some(expected) = case.get("parsed")
                    && parsed != expected
                {
                    failures.push(format!(
                        "{schema} / {name}: parsed differently\n  zod:  {expected}\n  rust: {parsed}"
                    ));
                }
            }
            (Err(_), false) => {}
            (Ok(_), false) => failures.push(format!("{schema} / {name}: zod refuses it, Rust accepts it")),
            (Err(error), true) => failures.push(format!("{schema} / {name}: zod accepts it, Rust refuses it: {error}")),
        }
    }
    assert!(
        failures.is_empty(),
        "{} disagreements:\n{}",
        failures.len(),
        failures.join("\n")
    );
}
