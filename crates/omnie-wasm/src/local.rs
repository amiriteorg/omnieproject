//! The person's own records in the browser (ADR-0009 W2b): budget edits, phases, the crew plan, the commitments and the
//! monthly closes, with exactly the
//! desktop's rules, because they are the desktop's code (`omnie-local`). The worker keeps the files in OPFS; this
//! only turns the file's text and a change into the new file and the answer.
//!
//! Every function takes the file's current text (`None` when there is no file yet, which reads as empty; an empty or
//! broken text is a file that can't be read, as on the desktop), the change as the JSON the desktop's command is
//! given, and, where the rules read a clock, `now` in seconds since 1970 (the page passes `Math.floor(Date.now() /
//! 1000)`). They answer JSON, `{"ok": {"file": "<the text to write>", "answer": <what the desktop's command
//! answers>}}` for a change (a read has no `file`), or `{"error": "<code>"}` with the code the desktop sends. Nothing
//! is read or written here, and nothing leaves: no network, no clock, no file.

use omnie_local::{budget_edits as edits, closes, commitments, crew, phases};
use serde::Serialize;

/// `{"ok": …}` or `{"error": "<code>"}`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "lowercase")]
enum Reply<T> {
    Ok(T),
    Error(&'static str),
}

/// What a command answers, and the file to keep when it changed one.
#[derive(Debug, Serialize)]
struct Done<T> {
    #[serde(skip_serializing_if = "Option::is_none")]
    file: Option<String>,
    answer: T,
}

const INVALID_REQUEST: &str = "invalid-request";

fn reply<T: Serialize>(done: Result<Done<T>, &'static str>) -> String {
    let reply = match done {
        Ok(done) => Reply::Ok(done),
        Err(code) => Reply::Error(code),
    };
    serde_json::to_string(&reply).unwrap_or_else(|_| r#"{"error":"unexpected"}"#.to_owned())
}

/// A change's JSON, as the desktop's command takes its arguments; anything else is `invalid-request`.
fn change<T: serde::de::DeserializeOwned>(json: &str) -> Result<T, &'static str> {
    serde_json::from_str(json).map_err(|_| INVALID_REQUEST)
}

// ---- budget edits

fn current_edits(file: Option<&str>) -> Result<edits::BudgetEdits, &'static str> {
    file.map_or(Ok(edits::BudgetEdits::default()), |text| {
        edits::parse(text).map_err(edits::EditsError::code)
    })
}

fn written_edits(next: edits::BudgetEdits) -> Result<Done<edits::BudgetEdits>, &'static str> {
    let text = edits::serialize(&next).map_err(edits::EditsError::code)?;
    Ok(Done {
        file: Some(text),
        answer: next,
    })
}

/// `budget_edits`: the edits in the file.
pub fn budget_edits_json(file: Option<&str>) -> String {
    reply(current_edits(file).map(|answer| Done { file: None, answer }))
}

/// `budget_edit_set`: `set_json` is `{"who": {...}, "line": {...}, "amount", "note", "sheet", "at"}`, the desktop's
/// arguments by name. `now` is seconds since 1970.
pub fn budget_edit_set_json(file: Option<&str>, set_json: &str, now: u64) -> String {
    reply((|| {
        let current = current_edits(file)?;
        let request: edits::SetEdit = change(set_json)?;
        written_edits(edits::set(current, request, now).map_err(edits::EditsError::code)?)
    })())
}

/// `budget_edit_remove`: `remove_json` is `{"project", "line"}`.
pub fn budget_edit_remove_json(file: Option<&str>, remove_json: &str) -> String {
    reply((|| {
        let current = current_edits(file)?;
        let request: edits::RemoveEdit = change(remove_json)?;
        written_edits(edits::remove(current, &request))
    })())
}

// ---- phases

fn current_phases(file: Option<&str>) -> Result<phases::Phases, &'static str> {
    file.map_or(Ok(phases::Phases::default()), |text| {
        phases::parse(text).map_err(phases::PhasesError::code)
    })
}

fn written_phases(next: phases::Phases) -> Result<Done<phases::Phases>, &'static str> {
    let text = phases::serialize(&next).map_err(phases::PhasesError::code)?;
    Ok(Done {
        file: Some(text),
        answer: next,
    })
}

/// `phases`: the changes in the file.
pub fn phases_json(file: Option<&str>) -> String {
    reply(current_phases(file).map(|answer| Done { file: None, answer }))
}

/// `phase_set`: `set_json` is `{"project", "projectName", "phase", "from"}`. `now` is seconds since 1970: the change is
/// recorded then, and no date may pass the latest day that is today anywhere on Earth then (UTC+14).
pub fn phase_set_json(file: Option<&str>, set_json: &str, now: u64) -> String {
    reply((|| {
        let current = current_phases(file)?;
        let request: phases::SetPhase = change(set_json)?;
        written_phases(phases::set(current, request, now).map_err(phases::PhasesError::code)?)
    })())
}

/// `phase_remove`: `remove_json` is `{"project", "id"}`.
pub fn phase_remove_json(file: Option<&str>, remove_json: &str) -> String {
    reply((|| {
        let current = current_phases(file)?;
        let request: phases::RemovePhase = change(remove_json)?;
        written_phases(phases::remove(current, &request))
    })())
}

// ---- the crew plan

fn current_crew(file: Option<&str>) -> Result<crew::CrewPlan, &'static str> {
    file.map_or(Ok(crew::CrewPlan::default()), |text| {
        crew::parse(text).map_err(crew::CrewError::code)
    })
}

/// `crew`: the plan in the file.
pub fn crew_json(file: Option<&str>) -> String {
    reply(current_crew(file).map(|answer| Done { file: None, answer }))
}

/// `crew_save`: saves the plan the page sends, whole, and answers with it as saved. Not over a file that can't be read.
pub fn crew_save_json(file: Option<&str>, plan_json: &str) -> String {
    reply((|| {
        current_crew(file)?;
        let plan: crew::CrewPlan = change(plan_json)?;
        let text = crew::serialize(&plan).map_err(crew::CrewError::code)?;
        Ok(Done {
            file: Some(text),
            answer: plan,
        })
    })())
}

// ---- the commitments

fn current_commitments(file: Option<&str>) -> Result<commitments::Commitments, &'static str> {
    file.map_or(Ok(commitments::Commitments::default()), |text| {
        commitments::parse(text).map_err(commitments::CommitmentsError::code)
    })
}

/// `commitments`: every project's commitments in the file, with its revision.
pub fn commitments_json(file: Option<&str>) -> String {
    reply(current_commitments(file).map(|answer| Done { file: None, answer }))
}

/// `commitments_save`: `save_json` is `{"project", "commitments", "base"}`, the desktop's arguments by name. Not over a
/// file that can't be read, and not from a revision older than the file's (`commitments-changed`).
pub fn commitments_save_json(file: Option<&str>, save_json: &str) -> String {
    reply((|| {
        let current = current_commitments(file)?;
        let request: commitments::SaveCommitments = change(save_json)?;
        let next = commitments::save(current, request).map_err(commitments::CommitmentsError::code)?;
        let text = commitments::serialize(&next).map_err(commitments::CommitmentsError::code)?;
        Ok(Done {
            file: Some(text),
            answer: next,
        })
    })())
}

// ---- the monthly closes

fn current_closes(file: Option<&str>, period: &str) -> Result<closes::Closes, &'static str> {
    file.map_or(Ok(closes::Closes::default()), |text| {
        closes::parse_month(text, period).map_err(closes::ClosesError::code)
    })
}

/// `closes`: every close in a month's file (`period`, the month its name says), with its revision.
pub fn closes_json(file: Option<&str>, period: &str) -> String {
    reply(current_closes(file, period).map(|answer| Done { file: None, answer }))
}

/// `closes_save`: `save_json` is `{"close", "base"}`, the desktop's arguments by name; `now` is seconds since 1970, the
/// time the close is stamped with. Not over a file that can't be read, not from a revision older than the file's
/// (`closes-changed`), and never a file that changes or drops a close kept (`closes-immutable`).
pub fn closes_save_json(file: Option<&str>, save_json: &str, now: u64) -> String {
    reply((|| {
        let request: closes::SaveClose = change(save_json)?;
        let current = current_closes(file, &request.close.period)?;
        let next = closes::save(current.clone(), request, now).map_err(closes::ClosesError::code)?;
        closes::follows(&current, &next).map_err(closes::ClosesError::code)?;
        let text = closes::serialize(&next).map_err(closes::ClosesError::code)?;
        Ok(Done {
            file: Some(text),
            answer: next,
        })
    })())
}

/// `closes_key`: the key fingerprints are made with, from its own file's text (`closes.key`, never a month's closes): `closes-key-missing`
/// where there is none yet, `closes-key-unreadable` where the file isn't one (left as it is).
pub fn closes_key_json(file: Option<&str>) -> String {
    reply(
        file.ok_or(closes::ClosesError::KeyMissing)
            .and_then(closes::parse_key)
            .map(|answer| Done { file: None, answer })
            .map_err(closes::ClosesError::code),
    )
}

/// `closes_key_create`: `offered_json` is `{"id", "key"}`, made by the page from its own random bytes. The key kept, where there
/// is one, is never replaced and is the answer; else the one offered, with the file to write. Not over a file that isn't a key.
pub fn closes_key_create_json(file: Option<&str>, offered_json: &str) -> String {
    reply((|| {
        let current = file
            .map(closes::parse_key)
            .transpose()
            .map_err(closes::ClosesError::code)?;
        let offered: closes::FingerprintKey = change(offered_json)?;
        let (key, new) = closes::keep_key(current, offered).map_err(closes::ClosesError::code)?;
        let text = if new {
            Some(closes::serialize_key(&key).map_err(closes::ClosesError::code)?)
        } else {
            None
        };
        Ok(Done {
            file: text,
            answer: key,
        })
    })())
}

mod bindings {
    use wasm_bindgen::prelude::wasm_bindgen;

    /// The budget edits in the file's text (`undefined` for no file yet): `{"ok": {"answer": <edits>}}` or `{"error": "<code>"}`.
    #[wasm_bindgen]
    pub fn budget_edits(file: Option<String>) -> String {
        super::budget_edits_json(file.as_deref())
    }

    /// Sets a line's revised budget at `now` (seconds since 1970; a BigInt in JavaScript): `{"ok": {"file", "answer"}}`.
    #[wasm_bindgen]
    pub fn budget_edit_set(file: Option<String>, set_json: &str, now: u64) -> String {
        super::budget_edit_set_json(file.as_deref(), set_json, now)
    }

    /// Takes a line's edit away: `{"ok": {"file", "answer"}}`.
    #[wasm_bindgen]
    pub fn budget_edit_remove(file: Option<String>, remove_json: &str) -> String {
        super::budget_edit_remove_json(file.as_deref(), remove_json)
    }

    /// The phases in the file's text (`undefined` for no file yet).
    #[wasm_bindgen]
    pub fn phases(file: Option<String>) -> String {
        super::phases_json(file.as_deref())
    }

    /// Sets a project's phase from a date, recorded at `now` (seconds since 1970; a BigInt in JavaScript).
    #[wasm_bindgen]
    pub fn phase_set(file: Option<String>, set_json: &str, now: u64) -> String {
        super::phase_set_json(file.as_deref(), set_json, now)
    }

    /// Removes one of a project's changes (Fortryd).
    #[wasm_bindgen]
    pub fn phase_remove(file: Option<String>, remove_json: &str) -> String {
        super::phase_remove_json(file.as_deref(), remove_json)
    }

    /// The crew plan in the file's text (`undefined` for no file yet).
    #[wasm_bindgen]
    pub fn crew(file: Option<String>) -> String {
        super::crew_json(file.as_deref())
    }

    /// Saves the crew plan the page sends, whole.
    #[wasm_bindgen]
    pub fn crew_save(file: Option<String>, plan_json: &str) -> String {
        super::crew_save_json(file.as_deref(), plan_json)
    }

    /// The commitments in the file's text (`undefined` for no file yet).
    #[wasm_bindgen]
    pub fn commitments(file: Option<String>) -> String {
        super::commitments_json(file.as_deref())
    }

    /// Saves a project's commitments, whole, made from the file's revision `base`.
    #[wasm_bindgen]
    pub fn commitments_save(file: Option<String>, save_json: &str) -> String {
        super::commitments_save_json(file.as_deref(), save_json)
    }

    /// The monthly closes in the file's text (`undefined` for no file yet).
    #[wasm_bindgen]
    pub fn closes(file: Option<String>, period: &str) -> String {
        super::closes_json(file.as_deref(), period)
    }

    /// Adds a close, made from the file's revision `base`, stamped `now` (seconds since 1970; a BigInt in JavaScript).
    #[wasm_bindgen]
    pub fn closes_save(file: Option<String>, save_json: &str, now: u64) -> String {
        super::closes_save_json(file.as_deref(), save_json, now)
    }

    /// The fingerprints' key in its own file's text (`undefined` for none yet).
    #[wasm_bindgen]
    pub fn closes_key(file: Option<String>) -> String {
        super::closes_key_json(file.as_deref())
    }

    /// Keeps the key the page offers, where none is kept yet; answers with the key kept.
    #[wasm_bindgen]
    pub fn closes_key_create(file: Option<String>, offered_json: &str) -> String {
        super::closes_key_create_json(file.as_deref(), offered_json)
    }
}

pub use bindings::{
    budget_edit_remove, budget_edit_set, budget_edits, closes, closes_key, closes_key_create, closes_save, commitments,
    commitments_save, crew, crew_save, phase_remove, phase_set, phases,
};
