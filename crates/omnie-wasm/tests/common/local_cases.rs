//! Cases for the person's own records in the browser (ADR-0009 W2b): a call, the file's text before, the change, the
//! time, and what the shared rules (`omnie-local`) answer when called directly. The native test (tests/local.rs) holds
//! `omnie_wasm::local` to them, and the parity run (tests/parity.mjs, with the example writing them out) holds the wasm
//! build to the same, so the browser keeps what the desktop keeps.

use omnie_local::{budget_edits as edits, closes, commitments, crew, phases};
use serde_json::{Value, json};

/// 2026-12-11T10:40:12Z.
pub const NOW: u64 = 1_796_985_612;

#[derive(Debug, Clone)]
pub struct Case {
    pub name: String,
    /// The export's name: `budget_edits`, `budget_edit_set`, `phase_set`, `crew_save`, and so on.
    pub call: &'static str,
    pub file: Option<String>,
    pub change: Option<String>,
    pub now: u64,
}

fn case(name: &str, call: &'static str, file: Option<&str>, change: Option<&str>, now: u64) -> Case {
    Case {
        name: name.to_owned(),
        call,
        file: file.map(str::to_owned),
        change: change.map(str::to_owned),
        now,
    }
}

const EDIT_FILE: &str = r#"{"edits":[{"project":"036","projectName":"Strandvejen 12","file":"036.xlsx","line":{"number":"14","name":"Glas"},"amount":"250000","note":"Ekstra glas","sheet":"201628","at":"2026-12-09T16:40:12Z"}]}"#;
const SET_NEW: &str = r#"{"who":{"project":"036","projectName":"Strand\u202Evejen\n12","file":"036.xlsx"},"line":{"number":null,"name":"Montage"},"amount":"650000.5","note":"","sheet":null,"at":null}"#;
const SET_SAME: &str = r#"{"who":{"project":"036","projectName":"Strandvejen 12","file":"036.xlsx"},"line":{"number":"14","name":"Glas"},"amount":"260000","note":"mere","sheet":"201628","at":"2026-12-09T16:40:12Z"}"#;
const SET_AHEAD: &str = r#"{"who":{"project":"036","projectName":"x","file":"y.xlsx"},"line":{"number":"1","name":"a"},"amount":"1","note":"","sheet":null,"at":"2999-01-01T00:00:00Z"}"#;
const PHASE_FILE: &str = r#"{"changes":[{"id":1,"project":"036","projectName":"Strandvejen 12","phase":"solgt","from":"2026-03-02","at":"2026-12-11T10:40:12Z"},{"id":2,"project":"036","projectName":"Strandvejen 12","phase":"udfoerelse","from":"2026-09-14","at":"2026-12-11T10:40:12Z"}],"nextId":3}"#;
const CREW_FILE: &str = r#"{"people":[{"id":"p1","name":"Ida Holm","role":"Tømrer"}],"assignments":[{"id":"a1","person":"p1","project":"036","projectName":"Altaner","from":"2026-12-14","weeks":3}]}"#;

const COMMITMENTS_FILE: &str = r#"{"revision":3,"projects":{"plan:036":[{"id":"c1","description":"Glas, Eksempel Glas ApS","amount":"48000.5","line":{"number":"14","name":"Glas"},"month":"2027-01"}]}}"#;

fn commitments_save(project: &str, amount: &str, base: u64) -> String {
    format!(
        r#"{{"project":"{project}","commitments":[{{"id":"c2","description":"Kran, Eksempel Kran A/S","amount":"{amount}","line":null,"month":null}}],"base":{base}}}"#
    )
}

const CLOSED_PROJECT: &str = r#"{"key":"plan:036","number":"036","expectedCost":{"missing":"economic-figure"},"expectedResult":{"missing":"economic-figure"},"ratio":{"missing":"economic-figure"},"budget":{"known":"1520000"},"edited":{"known":"0"},"revenue":{"known":"1840000"},"ordered":{"known":"48000.5"},"lines":[["5c1b2f3a4d6e7f80","201628"]],"onOrder":[{"line":"5c1b2f3a4d6e7f80","amount":"48000.5"}],"economic":{"fingerprint":{"scheme":"hmac-sha256/1","keyId":"a1b2c3d4e5f60718","mac":"9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","count":6}}}"#;
/// The month the read cases' file is named for.
const NOVEMBER: &str = "2026-11";
const KEY_FILE: &str =
    r#"{"id":"a1b2c3d4e5f60718","key":"1111111111111111111111111111111111111111111111111111111111111111"}"#;
const KEY_OFFERED: &str =
    r#"{"id":"0f1e2d3c4b5a6978","key":"2222222222222222222222222222222222222222222222222222222222222222"}"#;

fn closes_file() -> String {
    format!(
        r#"{{"revision":2,"closes":[{{"id":"k1","period":"2026-11","madeAt":"2026-12-01T08:00:00Z","calculation":1,"restates":null,"projects":[{CLOSED_PROJECT}]}},{{"id":"k2","period":"2026-11","madeAt":"2026-12-05T08:00:00Z","calculation":1,"restates":"k1","projects":[{CLOSED_PROJECT}]}}]}}"#
    )
}

fn closes_save(id: &str, period: &str, restates: Option<&str>, base: u64) -> String {
    let restates = restates.map_or("null".to_owned(), |r| format!(r#""{r}""#));
    format!(
        r#"{{"close":{{"id":"{id}","period":"{period}","calculation":1,"restates":{restates},"projects":[{CLOSED_PROJECT}]}},"base":{base}}}"#
    )
}

fn phase_set(from: &str, phase: &str) -> String {
    format!(r#"{{"project":"036","projectName":"Strand\u202Evejen","phase":"{phase}","from":"{from}"}}"#)
}

pub fn cases() -> Vec<Case> {
    let many_edits = {
        let list: Vec<Value> = (0..5_000)
            .map(|i| {
                json!({"project":"036","projectName":"","file":"","line":{"number":null,"name":format!("Linje {i}")},"amount":"1","note":"","sheet":null,"at":"2026-12-09T16:40:12Z"})
            })
            .collect();
        json!({ "edits": list }).to_string()
    };
    let mut all = vec![
        // Budget edits.
        case("edits: no file", "budget_edits", None, None, NOW),
        case("edits: a file", "budget_edits", Some(EDIT_FILE), None, NOW),
        case("edits: broken file", "budget_edits", Some("{\"edits\": ["), None, NOW),
        case("edits: empty file", "budget_edits", Some(""), None, NOW),
        case(
            "edits: unknown field",
            "budget_edits",
            Some(r#"{"edits":[],"more":1}"#),
            None,
            NOW,
        ),
        case("edits: set into no file", "budget_edit_set", None, Some(SET_NEW), NOW),
        case(
            "edits: set over the line's edit",
            "budget_edit_set",
            Some(EDIT_FILE),
            Some(SET_SAME),
            NOW,
        ),
        case(
            "edits: set kept as made",
            "budget_edit_set",
            Some(EDIT_FILE),
            Some(SET_SAME),
            NOW + 86_400,
        ),
        case(
            "edits: set with a time still to come",
            "budget_edit_set",
            None,
            Some(SET_AHEAD),
            NOW,
        ),
        case(
            "edits: Danish amount",
            "budget_edit_set",
            None,
            Some(&SET_NEW.replace("650000.5", "1.234,50")),
            NOW,
        ),
        case(
            "edits: negative amount",
            "budget_edit_set",
            None,
            Some(&SET_NEW.replace("650000.5", "-5")),
            NOW,
        ),
        case(
            "edits: unknown field in the change",
            "budget_edit_set",
            None,
            Some(&SET_NEW.replace("\"at\":null", "\"at\":null,\"more\":1")),
            NOW,
        ),
        case(
            "edits: change that is not JSON",
            "budget_edit_set",
            None,
            Some("nej"),
            NOW,
        ),
        case(
            "edits: set over a broken file",
            "budget_edit_set",
            Some("{"),
            Some(SET_NEW),
            NOW,
        ),
        case(
            "edits: not a stamp",
            "budget_edit_set",
            None,
            Some(&SET_AHEAD.replace("2999-01-01T00:00:00Z", "9. december")),
            NOW,
        ),
        case(
            "edits: one more than the limit",
            "budget_edit_set",
            Some(&many_edits),
            Some(SET_NEW),
            NOW,
        ),
        case(
            "edits: remove the line's edit",
            "budget_edit_remove",
            Some(EDIT_FILE),
            Some(r#"{"project":"036","line":{"number":"14","name":"Glas"}}"#),
            NOW,
        ),
        case(
            "edits: remove one there isn't",
            "budget_edit_remove",
            Some(EDIT_FILE),
            Some(r#"{"project":"999","line":{"number":null,"name":"x"}}"#),
            NOW,
        ),
        case(
            "edits: remove over a broken file",
            "budget_edit_remove",
            Some("x"),
            Some(r#"{"project":"1","line":{"number":null,"name":"x"}}"#),
            NOW,
        ),
        // Phases.
        case("phases: no file", "phases", None, None, NOW),
        case("phases: a file", "phases", Some(PHASE_FILE), None, NOW),
        case("phases: broken file", "phases", Some("fase: solgt"), None, NOW),
        case(
            "phases: number at or past the next",
            "phases",
            Some(&PHASE_FILE.replace("\"nextId\":3", "\"nextId\":2")),
            None,
            NOW,
        ),
        case(
            "phases: set into no file",
            "phase_set",
            None,
            Some(&phase_set("2026-12-11", "aflevering")),
            NOW,
        ),
        case(
            "phases: set after the last number",
            "phase_set",
            Some(PHASE_FILE),
            Some(&phase_set("2026-12-10", "aflevering")),
            NOW,
        ),
        case(
            "phases: the 12th is today at UTC+14",
            "phase_set",
            None,
            Some(&phase_set("2026-12-12", "aflevering")),
            NOW,
        ),
        case(
            "phases: the 13th is still to come",
            "phase_set",
            None,
            Some(&phase_set("2026-12-13", "aflevering")),
            NOW,
        ),
        case(
            "phases: just before the 12th has come",
            "phase_set",
            None,
            Some(&phase_set("2026-12-12", "aflevering")),
            1_796_983_199,
        ),
        case(
            "phases: the 12th has come",
            "phase_set",
            None,
            Some(&phase_set("2026-12-12", "aflevering")),
            1_796_983_200,
        ),
        case(
            "phases: before the earliest",
            "phase_set",
            None,
            Some(&phase_set("1989-12-31", "aflevering")),
            NOW,
        ),
        case(
            "phases: not a date",
            "phase_set",
            None,
            Some(&phase_set("2026-02-30", "aflevering")),
            NOW,
        ),
        case(
            "phases: unknown phase",
            "phase_set",
            None,
            Some(&phase_set("2026-12-11", "faerdig")),
            NOW,
        ),
        case(
            "phases: set over a broken file",
            "phase_set",
            Some("{"),
            Some(&phase_set("2026-12-11", "solgt")),
            NOW,
        ),
        case(
            "phases: unknown field in the change",
            "phase_set",
            None,
            Some(r#"{"project":"1","projectName":"","phase":"solgt","from":"2026-12-11","more":1}"#),
            NOW,
        ),
        case(
            "phases: remove the last change",
            "phase_remove",
            Some(PHASE_FILE),
            Some(r#"{"project":"036","id":2}"#),
            NOW,
        ),
        case(
            "phases: remove another project's number",
            "phase_remove",
            Some(PHASE_FILE),
            Some(r#"{"project":"041","id":2}"#),
            NOW,
        ),
        case(
            "phases: remove over a broken file",
            "phase_remove",
            Some("[]"),
            Some(r#"{"project":"036","id":2}"#),
            NOW,
        ),
        // The crew plan.
        case("crew: no file", "crew", None, None, NOW),
        case("crew: a file", "crew", Some(CREW_FILE), None, NOW),
        case("crew: broken file", "crew", Some("{\"people\": ["), None, NOW),
        case(
            "crew: an assignment of nobody",
            "crew",
            Some(&CREW_FILE.replace("\"person\":\"p1\"", "\"person\":\"p9\"")),
            None,
            NOW,
        ),
        case("crew: save into no file", "crew_save", None, Some(CREW_FILE), NOW),
        case(
            "crew: save over a file",
            "crew_save",
            Some(CREW_FILE),
            Some(r#"{"people":[],"assignments":[]}"#),
            NOW,
        ),
        case(
            "crew: a Tuesday",
            "crew_save",
            None,
            Some(&CREW_FILE.replace("2026-12-14", "2026-12-15")),
            NOW,
        ),
        case(
            "crew: unknown field in the plan",
            "crew_save",
            None,
            Some(r#"{"people":[],"assignments":[],"more":1}"#),
            NOW,
        ),
        case(
            "crew: save over a broken file",
            "crew_save",
            Some("{"),
            Some(CREW_FILE),
            NOW,
        ),
        // The commitments.
        case("commitments: no file", "commitments", None, None, NOW),
        case("commitments: a file", "commitments", Some(COMMITMENTS_FILE), None, NOW),
        case(
            "commitments: broken file",
            "commitments",
            Some("{\"revision\": 1,"),
            None,
            NOW,
        ),
        case(
            "commitments: an amount that isn't one",
            "commitments",
            Some(&COMMITMENTS_FILE.replace("48000.5", "48.000,50")),
            None,
            NOW,
        ),
        case(
            "commitments: save into no file",
            "commitments_save",
            None,
            Some(&commitments_save("plan:041", "12000", 0)),
            NOW,
        ),
        case(
            "commitments: save another project's",
            "commitments_save",
            Some(COMMITMENTS_FILE),
            Some(&commitments_save("plan:041", "12000", 3)),
            NOW,
        ),
        case(
            "commitments: none takes the project out",
            "commitments_save",
            Some(COMMITMENTS_FILE),
            Some(r#"{"project":"plan:036","commitments":[],"base":3}"#),
            NOW,
        ),
        case(
            "commitments: from an older revision",
            "commitments_save",
            Some(COMMITMENTS_FILE),
            Some(&commitments_save("plan:041", "12000", 2)),
            NOW,
        ),
        case(
            "commitments: zero",
            "commitments_save",
            None,
            Some(&commitments_save("plan:041", "0", 0)),
            NOW,
        ),
        case(
            "commitments: Danish amount",
            "commitments_save",
            None,
            Some(&commitments_save("plan:041", "1.234,50", 0)),
            NOW,
        ),
        case(
            "commitments: unknown field in the change",
            "commitments_save",
            None,
            Some(r#"{"project":"plan:041","commitments":[],"base":0,"more":1}"#),
            NOW,
        ),
        case(
            "commitments: save over a broken file",
            "commitments_save",
            Some("{"),
            Some(&commitments_save("plan:041", "1", 0)),
            NOW,
        ),
        // The monthly closes.
        case("closes: no file", "closes", None, Some(NOVEMBER), NOW),
        case("closes: a file", "closes", Some(&closes_file()), Some(NOVEMBER), NOW),
        case(
            "closes: a file holding another month's closes than its name says",
            "closes",
            Some(&closes_file()),
            Some("2026-12"),
            NOW,
        ),
        case(
            "closes: broken file",
            "closes",
            Some("{\"revision\": 1,"),
            Some(NOVEMBER),
            NOW,
        ),
        case(
            "closes: an amount that isn't one",
            "closes",
            Some(&closes_file().replace("1520000", "1.520.000")),
            Some(NOVEMBER),
            NOW,
        ),
        case(
            "closes: a close whose restatement is broken",
            "closes",
            Some(&closes_file().replacen(r#""restates":null"#, r#""restates":"k9""#, 1)),
            Some(NOVEMBER),
            NOW,
        ),
        case(
            "closes: the first close, into no file",
            "closes_save",
            None,
            Some(&closes_save("k1", "2026-11", None, 0)),
            NOW,
        ),
        case(
            "closes: a restatement of the month's newest",
            "closes_save",
            Some(&closes_file()),
            Some(&closes_save("k3", "2026-11", Some("k2"), 2)),
            NOW,
        ),
        case(
            "closes: the month again, restating none",
            "closes_save",
            Some(&closes_file()),
            Some(&closes_save("k3", "2026-11", None, 2)),
            NOW,
        ),
        case(
            "closes: from an older revision",
            "closes_save",
            Some(&closes_file()),
            Some(&closes_save("k3", "2026-11", Some("k2"), 1)),
            NOW,
        ),
        case(
            "closes: an id already kept",
            "closes_save",
            Some(&closes_file()),
            Some(&closes_save("k1", "2026-11", Some("k2"), 2)),
            NOW,
        ),
        case(
            "closes: a month still to come",
            "closes_save",
            None,
            Some(&closes_save("k1", "2027-01", None, 0)),
            NOW,
        ),
        case(
            "closes: a figure that isn't an amount",
            "closes_save",
            None,
            Some(&closes_save("k1", "2026-11", None, 0).replace("1840000", "1.840.000")),
            NOW,
        ),
        case(
            "closes: unknown field in the change",
            "closes_save",
            None,
            Some(r#"{"close":null,"base":0,"more":1}"#),
            NOW,
        ),
        case(
            "closes: a file with a fingerprint that isn't keyed",
            "closes",
            Some(&closes_file().replacen(
                r#""scheme":"hmac-sha256/1","keyId":"a1b2c3d4e5f60718","mac":"#,
                r#""sha256":"#,
                1,
            )),
            Some(NOVEMBER),
            NOW,
        ),
        case(
            "closes: a fingerprint that isn't keyed, made now",
            "closes_save",
            None,
            Some(&closes_save("k1", "2026-11", None, 0).replace(
                r#""scheme":"hmac-sha256/1","keyId":"a1b2c3d4e5f60718","mac":"#,
                r#""sha256":"#,
            )),
            NOW,
        ),
        // The fingerprints' key, in its own file.
        case("closes key: none yet", "closes_key", None, None, NOW),
        case("closes key: kept", "closes_key", Some(KEY_FILE), None, NOW),
        case(
            "closes key: a file that isn't one",
            "closes_key",
            Some("{\"id\":"),
            None,
            NOW,
        ),
        case(
            "closes key: the first, offered",
            "closes_key_create",
            None,
            Some(KEY_OFFERED),
            NOW,
        ),
        case(
            "closes key: one kept is never replaced",
            "closes_key_create",
            Some(KEY_FILE),
            Some(KEY_OFFERED),
            NOW,
        ),
        case(
            "closes key: one offered that isn't one",
            "closes_key_create",
            None,
            Some(r#"{"id":"0f1e","key":"22"}"#),
            NOW,
        ),
        case(
            "closes key: not over a file that isn't one",
            "closes_key_create",
            Some("{"),
            Some(KEY_OFFERED),
            NOW,
        ),
        case(
            "closes: another month into this month's file",
            "closes_save",
            Some(&closes_file()),
            Some(&closes_save("k3", "2026-10", None, 2)),
            NOW,
        ),
        case(
            "closes: save over a broken file",
            "closes_save",
            Some("{"),
            Some(&closes_save("k1", "2026-11", None, 0)),
            NOW,
        ),
    ];
    all.shrink_to_fit();
    all
}

fn done(file: Option<String>, answer: Value) -> Result<Value, String> {
    Ok(match file {
        Some(file) => json!({ "file": file, "answer": answer }),
        None => json!({ "answer": answer }),
    })
}

fn value<T: serde::Serialize>(x: &T) -> Value {
    serde_json::to_value(x).unwrap_or(Value::Null)
}

fn parsed<T: serde::de::DeserializeOwned>(text: Option<&String>) -> Result<T, String> {
    text.and_then(|t| serde_json::from_str(t).ok())
        .ok_or_else(|| "invalid-request".to_owned())
}

/// What the shared rules answer for a case, called directly (not through `omnie_wasm::local`): `{"ok": {"file"?,
/// "answer"}}` or `{"error": "<code>"}`.
pub fn expected(case: &Case) -> Value {
    let file = case.file.as_deref();
    let outcome: Result<Value, String> = (|| match case.call {
        "budget_edits" | "budget_edit_set" | "budget_edit_remove" => {
            let current = match file {
                None => edits::BudgetEdits::default(),
                Some(t) => edits::parse(t).map_err(|e| e.code().to_owned())?,
            };
            let next = match case.call {
                "budget_edits" => return done(None, value(&current)),
                "budget_edit_set" => {
                    edits::set(current, parsed(case.change.as_ref())?, case.now).map_err(|e| e.code().to_owned())?
                }
                _ => edits::remove(current, &parsed(case.change.as_ref())?),
            };
            let text = edits::serialize(&next).map_err(|e| e.code().to_owned())?;
            done(Some(text), value(&next))
        }
        "phases" | "phase_set" | "phase_remove" => {
            let current = match file {
                None => phases::Phases::default(),
                Some(t) => phases::parse(t).map_err(|e| e.code().to_owned())?,
            };
            let next = match case.call {
                "phases" => return done(None, value(&current)),
                "phase_set" => {
                    phases::set(current, parsed(case.change.as_ref())?, case.now).map_err(|e| e.code().to_owned())?
                }
                _ => phases::remove(current, &parsed(case.change.as_ref())?),
            };
            let text = phases::serialize(&next).map_err(|e| e.code().to_owned())?;
            done(Some(text), value(&next))
        }
        "commitments" | "commitments_save" => {
            let current = match file {
                None => commitments::Commitments::default(),
                Some(t) => commitments::parse(t).map_err(|e| e.code().to_owned())?,
            };
            if case.call == "commitments" {
                return done(None, value(&current));
            }
            let next = commitments::save(current, parsed(case.change.as_ref())?).map_err(|e| e.code().to_owned())?;
            let text = commitments::serialize(&next).map_err(|e| e.code().to_owned())?;
            done(Some(text), value(&next))
        }
        "closes_key" => match file {
            None => Err("closes-key-missing".to_owned()),
            Some(t) => done(None, value(&closes::parse_key(t).map_err(|e| e.code().to_owned())?)),
        },
        "closes_key_create" => {
            let current = file
                .map(closes::parse_key)
                .transpose()
                .map_err(|e| e.code().to_owned())?;
            let (key, new) =
                closes::keep_key(current, parsed(case.change.as_ref())?).map_err(|e| e.code().to_owned())?;
            let text = if new {
                Some(closes::serialize_key(&key).map_err(|e| e.code().to_owned())?)
            } else {
                None
            };
            done(text, value(&key))
        }
        "closes" | "closes_save" => {
            let current = match file {
                None => closes::Closes::default(),
                // A read names the month its file is for; a save, its close's.
                Some(t) => {
                    let period = if case.call == "closes" {
                        case.change.clone().unwrap_or_default()
                    } else {
                        parsed::<closes::SaveClose>(case.change.as_ref())?.close.period
                    };
                    closes::parse_month(t, &period).map_err(|e| e.code().to_owned())?
                }
            };
            if case.call == "closes" {
                return done(None, value(&current));
            }
            let next =
                closes::save(current, parsed(case.change.as_ref())?, case.now).map_err(|e| e.code().to_owned())?;
            let text = closes::serialize(&next).map_err(|e| e.code().to_owned())?;
            done(Some(text), value(&next))
        }
        _ => {
            let current = match file {
                None => crew::CrewPlan::default(),
                Some(t) => crew::parse(t).map_err(|e| e.code().to_owned())?,
            };
            if case.call == "crew" {
                return done(None, value(&current));
            }
            let plan: crew::CrewPlan = parsed(case.change.as_ref())?;
            let text = crew::serialize(&plan).map_err(|e| e.code().to_owned())?;
            done(Some(text), value(&plan))
        }
    })();
    match outcome {
        Ok(ok) => json!({ "ok": ok }),
        Err(code) => json!({ "error": code }),
    }
}
