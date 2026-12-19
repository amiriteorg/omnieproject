//! Omnie Project's core for the browser (ADR-0009 W1). The web build runs this in a dedicated worker; the page
//! never sees a file's bytes go anywhere but into it.
//!
//! [`read_budgetark`] is the first entry point: a workbook's bytes in, the overview's `Plan` out as JSON, the
//! same serialization the desktop app sends its webview. The logic is `omnie_files::plan::plan_from_bytes`,
//! shared with the desktop; this crate only adapts it.

pub mod live;
pub mod local;
pub mod project;

use omnie_core::contract::Currency;
use omnie_core::overview::{Plan, ProjectRow, Totals, portfolio as build_portfolio, totals};
use omnie_files::limits;
use omnie_files::pdf_write::{Document, PdfError, write_pdf};
use omnie_files::plan::{FileCode, plan_from_bytes};
use omnie_files::xlsx_write::{Book, WriteError, write_xlsx};
use serde::Serialize;

/// Budgetark figures are in Danish kroner: the same constant the desktop uses (apps/desktop/src-tauri/src/commands.rs;
/// a test here checks that the two say the same).
pub(crate) const CURRENCY: Currency = Currency::Dkk;

/// What [`portfolio_json`] answers: the list's rows and their totals, the two fields of the desktop's
/// `PortfolioJson` that come from the plans.
#[derive(Debug, Serialize)]
struct PortfolioAnswer {
    projects: Vec<ProjectRow>,
    totals: Totals,
}

/// What [`read_budgetark_json`] answers: `{"ok": <Plan>}` or `{"error": "<code>"}`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "lowercase")]
enum Answer {
    Ok(Box<Plan>),
    Error(FileCode),
}

/// Reads one Budgetark from a workbook's bytes, as JSON: `{"ok": <Plan>}`, or `{"error": "<code>"}` with a
/// [`FileCode`]'s code (the ones the webview translates).
///
/// More than [`limits::FILE_BYTES`] bytes answers `too-large` before anything is copied or read. Any other bad
/// input answers an error code, and off wasm a panic inside the reader is caught and answered as `unreadable`.
///
/// On `wasm32-unknown-unknown` a panic is an abort, not an unwind: `catch_unwind` (here and around calamine in
/// `omnie-files`) does nothing there. The abort surfaces as a `WebAssembly.RuntimeError` and leaves the instance
/// unusable. The caller (the web worker) must catch it, discard the instance, instantiate a new one and answer
/// that file as `unreadable`. See this crate's README.
pub fn read_budgetark_json(bytes: Vec<u8>, file: &str) -> String {
    let size = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
    if size > limits::FILE_BYTES {
        return answer_json(&Answer::Error(FileCode::TooLarge));
    }
    let name = file.to_owned();
    let read =
        std::panic::catch_unwind(move || plan_from_bytes(bytes, &name, size)).unwrap_or(Err(FileCode::Unreadable));
    answer_json(&match read {
        Ok(plan) => Answer::Ok(Box::new(plan)),
        Err(code) => Answer::Error(code),
    })
}

/// The portfolio from the plans `read_budgetark` answered, as JSON: `{"projects": [...], "totals": {...}}`, the rows
/// and totals the desktop builds with `omnie_core::overview::portfolio(&plans, None, |_| None, CURRENCY)`: every
/// Budgetark on its own, with e-conomic not read (the web version has no connection yet) and no pairings.
///
/// `plans_json` is a JSON array of `Plan`s, as `{"ok": <Plan>}` carries them. Anything else answers
/// `{"error": "invalid-plans"}`. Setting duplicate project numbers aside is the caller's, as it is the desktop's
/// (plans.rs `gather`), before the plans come here.
pub fn portfolio_json(plans_json: &str) -> String {
    let Ok(plans) = serde_json::from_str::<Vec<Plan>>(plans_json) else {
        return r#"{"error":"invalid-plans"}"#.to_owned();
    };
    let projects = build_portfolio(&plans, None, |_| None, CURRENCY);
    let totals = totals(&projects);
    serde_json::to_string(&PortfolioAnswer { projects, totals })
        .unwrap_or_else(|_| r#"{"error":"invalid-plans"}"#.to_owned())
}

/// The most an export may hold: what the desktop's `save_workbook` allows (apps/desktop/src-tauri/src/export.rs).
const EXPORT_MAX_BYTES: usize = 16 * 1024 * 1024;

/// Writes an Excel workbook from the `Book` the page sends `save_workbook`, as JSON: the bytes of the `.xlsx` file, or
/// the code the desktop answers with: `invalid-request` (a book that isn't a `Book`, or can't be written from),
/// `export-too-large` and `export-not-saved`. The bytes are `omnie_files::xlsx_write::write_xlsx`'s, which are the
/// same for the same book (every entry is dated 1980-01-01), natively and here.
pub fn write_workbook_bytes(book_json: &str) -> Result<Vec<u8>, &'static str> {
    let book: Book = serde_json::from_str(book_json).map_err(|_| "invalid-request")?;
    let bytes = write_xlsx(&book).map_err(|e| match e {
        WriteError::TooLarge => "export-too-large",
        WriteError::Archive => "export-not-saved",
        _ => "invalid-request",
    })?;
    if bytes.len() > EXPORT_MAX_BYTES {
        return Err("export-too-large");
    }
    Ok(bytes)
}

/// Writes a PDF from the `Document` the page sends (an offer, module 2), as JSON: the bytes of the `.pdf` file, or the
/// code a workbook's export answers with: `invalid-request` (a document that isn't a `Document`, or can't be written
/// from) and `export-too-large` (more text, or more pages, than a document may have). The bytes are
/// `omnie_files::pdf_write::write_pdf`'s, the same for the same document.
pub fn write_document_bytes(document_json: &str) -> Result<Vec<u8>, &'static str> {
    let document: Document = serde_json::from_str(document_json).map_err(|_| "invalid-request")?;
    let bytes = write_pdf(&document).map_err(|e| match e {
        PdfError::TooLarge | PdfError::Pages => "export-too-large",
        _ => "invalid-request",
    })?;
    if bytes.len() > EXPORT_MAX_BYTES {
        return Err("export-too-large");
    }
    Ok(bytes)
}

/// The connections whose projects the web worker fetches next (live.rs), from the connections answer it had from the
/// portal, `{"status": …, "body": "…"}`: `{"ok": ["<id>", …]}`, `{"readProblem": "<problem>"}`, or
/// `{"error": "invalid-request"}`.
pub fn connections_to_read_json(answer_json: &str) -> String {
    match serde_json::from_str::<live::Answered>(answer_json) {
        Ok(answer) => serde_json::to_string(&live::connections_to_read(&answer))
            .unwrap_or_else(|_| r#"{"error":"invalid-request"}"#.to_owned()),
        Err(_) => r#"{"error":"invalid-request"}"#.to_owned(),
    }
}

/// The pairings `live` made by number, applied to the pairings file as it is now (live.rs), from an `ApplyInput` as
/// JSON: `{"ok": {"pairings": "<text>" | null, "written": n}}`, or `{"error": "pairings-unreadable" | "invalid-request"}`.
pub fn apply_by_number_json(input_json: &str) -> String {
    let answer = serde_json::from_str::<live::ApplyInput>(input_json)
        .map_err(|_| "invalid-request")
        .and_then(|input| live::apply_by_number(&input));
    match answer {
        Ok(applied) => serde_json::to_string(&serde_json::json!({ "ok": applied }))
            .unwrap_or_else(|_| r#"{"error":"invalid-request"}"#.to_owned()),
        Err(code) => serde_json::json!({ "error": code }).to_string(),
    }
}

/// A pairing a person makes or removes (live.rs `change`), from a `ChangeInput` as JSON:
/// `{"ok": {"outcome": "paired" | "unpaired" | "taken", "holder": …, "pairings": "<text>" | null}}`, or
/// `{"error": "invalid-request" | "pairings-unreadable"}`.
pub fn pairings_change_json(input_json: &str) -> String {
    let answer = serde_json::from_str::<live::ChangeInput>(input_json)
        .map_err(|_| "invalid-request")
        .and_then(|input| live::change(&input));
    match answer {
        Ok(changed) => serde_json::to_string(&serde_json::json!({ "ok": changed }))
            .unwrap_or_else(|_| r#"{"error":"invalid-request"}"#.to_owned()),
        Err(code) => serde_json::json!({ "error": code }).to_string(),
    }
}

/// A paired project's own e-conomic figures (project.rs), from a `ProjectInput` as JSON: `{"ok": {…}}`, the desktop's
/// `EconomicProjectJson`, or `{"error": "<code>"}` with the desktop's codes.
pub fn economic_project_json(input_json: &str) -> String {
    let answer = serde_json::from_str::<project::ProjectInput>(input_json)
        .map_err(|_| "invalid-request")
        .and_then(|input| project::economic_project(&input));
    match answer {
        Ok(figures) => serde_json::to_string(&serde_json::json!({ "ok": figures }))
            .unwrap_or_else(|_| r#"{"error":"invalid-request"}"#.to_owned()),
        Err(code) => serde_json::json!({ "error": code }).to_string(),
    }
}

/// The list with e-conomic (live.rs), from a `LiveInput` as JSON; or `{"error": "invalid-request"}`.
pub fn live_json(input_json: &str) -> String {
    match serde_json::from_str::<live::LiveInput>(input_json) {
        Ok(input) => {
            serde_json::to_string(&live::live(&input)).unwrap_or_else(|_| r#"{"error":"invalid-request"}"#.to_owned())
        }
        Err(_) => r#"{"error":"invalid-request"}"#.to_owned(),
    }
}

/// What [`view_workbook_json`] answers: `{"ok": <WorkbookView>}` or `{"error": "<code>"}`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "lowercase")]
enum ViewAnswer {
    Ok(Box<omnie_files::view::WorkbookView>),
    Error(FileCode),
}

/// The sheet view (`omnie_files::view`): a workbook's sheets and one sheet's values, as JSON, `{"ok": <WorkbookView>}`
/// or `{"error": "<code>"}`. `sheet` is the sheet's place in the list, or negative for the first that isn't hidden. The
/// same limits and panic handling as [`read_budgetark_json`].
pub fn view_workbook_json(bytes: Vec<u8>, file: &str, sheet: i32) -> String {
    let size = u64::try_from(bytes.len()).unwrap_or(u64::MAX);
    let answer = if size > limits::FILE_BYTES {
        ViewAnswer::Error(FileCode::TooLarge)
    } else {
        let name = file.to_owned();
        let sheet = usize::try_from(sheet).ok();
        match std::panic::catch_unwind(move || omnie_files::view::view_from_bytes(bytes, &name, size, sheet)) {
            Ok(Ok(view)) => ViewAnswer::Ok(Box::new(view)),
            Ok(Err(code)) => ViewAnswer::Error(code),
            Err(_) => ViewAnswer::Error(FileCode::Unreadable),
        }
    };
    serde_json::to_string(&answer).unwrap_or_else(|_| r#"{"error":"unreadable"}"#.to_owned())
}

fn answer_json(answer: &Answer) -> String {
    serde_json::to_string(answer).unwrap_or_else(|_| r#"{"error":"unreadable"}"#.to_owned())
}

mod bindings {
    use wasm_bindgen::prelude::wasm_bindgen;

    /// Reads one Budgetark from a workbook's bytes. Answers JSON: `{"ok": <Plan>}` or `{"error": "<code>"}`.
    ///
    /// A panic on wasm is a trap (a `WebAssembly.RuntimeError`) that leaves the instance unusable: the caller must
    /// discard it, instantiate a new one and answer that file as `unreadable`. Takes the bytes by value, so the
    /// glue copies them once; a caller should check their length against the 20 MiB limit first.
    #[wasm_bindgen]
    pub fn read_budgetark(bytes: Vec<u8>, file: &str) -> String {
        super::read_budgetark_json(bytes, file)
    }

    /// One sheet of any workbook, for the sheet view: `{"ok": <WorkbookView>}` or `{"error": "<code>"}`. `sheet` is
    /// the sheet's place in the workbook's list, or -1 for the first that isn't hidden. A trap is handled as for
    /// `read_budgetark`.
    #[wasm_bindgen]
    pub fn view_workbook(bytes: Vec<u8>, file: &str, sheet: i32) -> String {
        super::view_workbook_json(bytes, file, sheet)
    }

    /// The portfolio of the plans `read_budgetark` answered (a JSON array of them): `{"projects": [...],
    /// "totals": {...}}`, as the desktop shows them without e-conomic, or `{"error": "invalid-plans"}`.
    #[wasm_bindgen]
    pub fn portfolio(plans_json: &str) -> String {
        super::portfolio_json(plans_json)
    }

    /// The connections whose projects to fetch next, from the portal's connections answer (W5b, live.rs).
    #[wasm_bindgen]
    pub fn connections_to_read(answer_json: &str) -> String {
        super::connections_to_read_json(answer_json)
    }

    /// The list with e-conomic, from what the worker fetched and the pairings' text (W5b, live.rs).
    #[wasm_bindgen]
    pub fn live(input_json: &str) -> String {
        super::live_json(input_json)
    }

    /// A paired project's own e-conomic figures, from the two answers the worker fetched (W5b, project.rs).
    #[wasm_bindgen]
    pub fn economic_project(input_json: &str) -> String {
        super::economic_project_json(input_json)
    }

    /// A pairing a person makes or removes, on the pairings file as it is now (W5b, live.rs).
    #[wasm_bindgen]
    pub fn pairings_change(input_json: &str) -> String {
        super::pairings_change_json(input_json)
    }

    /// The pairings made by number, applied to the pairings file as it is now (W5b, live.rs).
    #[wasm_bindgen]
    pub fn apply_by_number(input_json: &str) -> String {
        super::apply_by_number_json(input_json)
    }

    /// Writes the `.xlsx` file for a `Book` (the JSON the page sends `save_workbook`): its bytes, or a thrown string,
    /// the code the desktop answers with (`invalid-request`, `export-too-large`, `export-not-saved`). A thrown string
    /// is an answer, not a trap: the instance is still usable.
    #[wasm_bindgen]
    pub fn write_workbook(book_json: &str) -> Result<Vec<u8>, String> {
        super::write_workbook_bytes(book_json).map_err(str::to_owned)
    }

    /// Writes the `.pdf` file for a `Document` (an offer): its bytes, or a thrown string, the code
    /// (`invalid-request`, `export-too-large`). A thrown string is an answer, not a trap.
    #[wasm_bindgen]
    pub fn write_document(document_json: &str) -> Result<Vec<u8>, String> {
        super::write_document_bytes(document_json).map_err(str::to_owned)
    }
}

pub use bindings::{
    apply_by_number, connections_to_read, economic_project, live, pairings_change, portfolio, read_budgetark,
    write_document, write_workbook,
};
