//! Replays what the TypeScript Budgetark parser and finder say (`budgetark-cases.json`, written by
//! `scripts/budgetark-cases.ts`) against the Rust port, and requires the same JSON for every case: in full
//! for a short result, by the hash and length of its canonical JSON for a long one.
//!
//! On a difference, the test prints Rust's canonical JSON; `bun scripts/budgetark-cases.ts --dump "<name>"`
//! prints TypeScript's, to compare. With `BUDGETARK_CASES_DUMP=<dir>` set, the test also writes Rust's JSON of
//! every differing case to a file in that directory.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use omnie_files::budgetark::{self, ParseOptions, find_budgetark, header_key, parse_budgetark, read_month_header};
use omnie_files::{Cell, Limit, ReadError, Sheet, SheetInfo, SheetReader, number};
use serde_json::{Value, json};

const CASES: &str = include_str!("budgetark-cases.json");

fn cell(v: &Value) -> Option<Cell> {
    if v.is_null() {
        return None;
    }
    let text = || v[1].as_str().unwrap().to_string();
    Some(match v[0].as_str().unwrap() {
        "n" => Cell::Number { text: text() },
        "s" => Cell::Text { text: text() },
        "e" => Cell::Error { text: text() },
        "b" => Cell::Bool {
            value: v[1].as_bool().unwrap(),
        },
        other => panic!("unknown cell kind {other}"),
    })
}

struct Fixtures {
    rows: Vec<Vec<Option<Cell>>>,
    sheets: Vec<Value>,
}

impl Fixtures {
    fn sheet(&self, index: &Value) -> Sheet {
        let s = &self.sheets[usize::try_from(index.as_u64().unwrap()).unwrap()];
        Sheet {
            name: s["name"].as_str().unwrap().to_string(),
            hidden: s["hidden"].as_bool().unwrap(),
            date1904: s["date1904"].as_bool().unwrap(),
            rows: s["rows"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| self.rows[usize::try_from(r.as_u64().unwrap()).unwrap()].clone())
                .collect(),
        }
    }
}

fn options(v: &Value) -> ParseOptions {
    ParseOptions {
        start_year: v.get("startYear").map(|y| y.as_i64().unwrap()),
        fallback_title: v.get("fallbackTitle").map(|t| t.as_str().unwrap().to_string()),
    }
}

/// Keys sorted, scalars as `JSON.stringify` writes them (`serde_json` escapes the same characters the same way).
fn canonical(v: &Value) -> String {
    match v {
        Value::Array(items) => format!("[{}]", items.iter().map(canonical).collect::<Vec<_>>().join(",")),
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let fields: Vec<String> = keys
                .into_iter()
                .map(|k| format!("{}:{}", serde_json::to_string(k).unwrap(), canonical(&map[k])))
                .collect();
            format!("{{{}}}", fields.join(","))
        }
        scalar => serde_json::to_string(scalar).unwrap(),
    }
}

fn fnv1a(text: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in text.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

/// A workbook in memory, as the case generator builds one for the TypeScript finder.
struct Memory {
    infos: Vec<SheetInfo>,
    entries: Vec<(Option<Sheet>, Option<String>)>,
    date1904: bool,
}

impl SheetReader for Memory {
    fn sheets(&self) -> &[SheetInfo] {
        &self.infos
    }

    fn read(&mut self, index: usize) -> Result<Sheet, ReadError> {
        let info = self.infos.get(index).ok_or(ReadError::NoSuchSheet(index))?;
        match &self.entries[index] {
            (_, Some(fail)) if fail == "limit" => Err(ReadError::TooLarge(Limit::TotalBytes)),
            (Some(sheet), None) => Ok(Sheet {
                name: info.name.clone(),
                hidden: info.hidden,
                date1904: self.date1904,
                rows: sheet.rows.clone(),
            }),
            _ => Err(ReadError::Corrupt("corrupt entry".into())),
        }
    }
}

fn run(fixtures: &Fixtures, case: &Value) -> Value {
    match case["kind"].as_str().unwrap() {
        "parse" => {
            let sheet = fixtures.sheet(&case["sheet"]);
            match parse_budgetark(&sheet, &options(&case["options"])) {
                Ok(project) => json!({ "project": project }),
                Err(problem) => json!({ "problem": problem }),
            }
        }
        "find" => {
            let entries = case["workbook"].as_array().unwrap();
            let mut workbook = Memory {
                infos: entries
                    .iter()
                    .map(|e| SheetInfo {
                        name: e["name"].as_str().unwrap().to_string(),
                        hidden: e["hidden"].as_bool().unwrap(),
                    })
                    .collect(),
                entries: entries
                    .iter()
                    .map(|e| {
                        (
                            e.get("sheet").map(|s| fixtures.sheet(s)),
                            e.get("fail").map(|f| f.as_str().unwrap().into()),
                        )
                    })
                    .collect(),
                date1904: case["date1904"].as_bool().unwrap(),
            };
            serde_json::to_value(find_budgetark(&mut workbook, &options(&case["options"]))).unwrap()
        }
        "amount" => {
            let text = case["text"].as_str().unwrap();
            json!({ "plain": number::plain_decimal(text), "amount": number::excel_amount(text, 2) })
        }
        "round" => {
            let places = usize::try_from(case["places"].as_u64().unwrap()).unwrap();
            json!(number::round_decimal(case["plain"].as_str().unwrap(), places))
        }
        "sum" => {
            let values: Vec<Option<&str>> = case["values"].as_array().unwrap().iter().map(Value::as_str).collect();
            json!(budgetark::sum_amounts(&values))
        }
        "monthHeader" => serde_json::to_value(read_month_header(
            cell(&case["cell"]).as_ref(),
            case["date1904"].as_bool().unwrap(),
        ))
        .unwrap(),
        "headerKey" => json!(header_key(case["text"].as_str().unwrap())),
        other => panic!("unknown case kind {other}"),
    }
}

fn load() -> (Fixtures, Vec<Value>) {
    let file: Value = serde_json::from_str(CASES).unwrap();
    assert_eq!(file["version"], 1);
    let rows = file["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r.as_array().unwrap().iter().map(cell).collect())
        .collect();
    let sheets = file["sheets"].as_array().unwrap().clone();
    (Fixtures { rows, sheets }, file["cases"].as_array().unwrap().clone())
}

#[test]
fn rust_reads_every_case_as_typescript_does() {
    let (fixtures, cases) = load();
    let mut failures = Vec::new();
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let rust = canonical(&run(&fixtures, case));
        let same = match case.get("expected") {
            Some(expected) => rust == canonical(expected),
            None => {
                fnv1a(&rust) == case["hash"].as_str().unwrap()
                    && u64::try_from(rust.len()).unwrap() == case["length"].as_u64().unwrap()
            }
        };
        if !same {
            if let Some(dir) = std::env::var_os("BUDGETARK_CASES_DUMP") {
                let file: String = name
                    .chars()
                    .map(|c| if c.is_alphanumeric() { c } else { '_' })
                    .collect();
                std::fs::write(std::path::Path::new(&dir).join(format!("{file}.json")), &rust).unwrap();
            }
            let shown: String = rust.chars().take(6000).collect();
            failures.push(format!(
                "{name}: Rust differs (bun scripts/budgetark-cases.ts --dump {name:?} prints TypeScript's)\n  rust: {shown}"
            ));
        }
    }
    assert!(
        failures.is_empty(),
        "{} of {} cases differ:\n{}",
        failures.len(),
        cases.len(),
        failures.join("\n")
    );
}

#[test]
fn the_cases_cover_the_synthetic_sheets_the_finder_and_the_helpers() {
    let (_, cases) = load();
    let count = |kind: &str| cases.iter().filter(|c| c["kind"] == kind).count();
    assert!(count("parse") >= 70, "parse cases: {}", count("parse"));
    assert!(count("find") >= 12, "find cases: {}", count("find"));
    for kind in ["amount", "round", "sum", "monthHeader", "headerKey"] {
        assert!(count(kind) > 0, "no {kind} cases");
    }
    for number in 801..=811 {
        assert!(
            cases
                .iter()
                .any(|c| c["name"].as_str().unwrap().ends_with(&format!(" {number}"))),
            "no case for project {number} as it is"
        );
    }
    // Layout problems and found/not found are both exercised, with the problem the TypeScript reports.
    let problems = ["no-header", "missing-columns", "no-title", "missing-rows"];
    for code in problems {
        assert!(
            CASES.contains(&format!("\"code\":\"{code}\"")),
            "no case with layout problem {code}"
        );
    }
}
