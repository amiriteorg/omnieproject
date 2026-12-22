//! Omnie Project's local file sources (IMP-003, ADR-0008 decision 5).
//!
//! Files are read on the user's machine, into a neutral model of sheets and cells, and never uploaded:
//!
//! - [`open`] reads a workbook (`.xlsx`, `.xlsm`, `.xlsb`, `.xls`, `.ods`) or a table (`.csv`, `.tsv`, `.txt`,
//!   `.json`, `.ndjson`) from bytes into a [`Workbook`]. Spreadsheets give the values Excel cached; formulas
//!   are never evaluated, macros never run and external links never followed.
//! - Delimited text is split on tab, `;` or `|` when only one of them is outside quotes (the others may be in
//!   its quoted values), never on a guessed comma. Anything that could be split another way is for a person
//!   to split ([`ReadError::NeedsDelimiter`]): any comma outside quotes but that of a Danish amount in a split
//!   line, amounts all like `12,34`, two delimiters, a line quoted whole, and what a quote left open in the
//!   middle of the file or a line break inside a value looks like (the `delimited` module lists them; a quote
//!   left open to the end of the file is [`ReadError::Corrupt`]). [`open_delimited`] reads a file with the
//!   delimiter a person names, or as one column.
//! - Every reader has limits ([`limits`]). A file beyond a limit is an error that names the limit
//!   ([`ReadError`]), never a partial read. A spreadsheet is pre-scanned for the known ways a small file makes
//!   calamine allocate or work far beyond its size. That is not a hard bound: a caller reading files it
//!   doesn't trust runs the reader in a process with hard memory and time limits (see [`open`]).
//! - [`budgetark`] is the pilot's Budgetark template: the parser and the sheet finder, ported exactly from
//!   `packages/budgetark` and checked against it case by case (`tests/budgetark-cases.json`).
//! - [`template`] reads the Budgetark workbook's two other sheets, the payment plan (Faktureringsskema) and the hours
//!   (Timeregistrering), into the read model's own types; the customer's contact details are never read.
//! - [`plan`] turns a workbook's bytes into the overview's `Plan` ([`plan::plan_from_bytes`]), with no operating-system
//!   service, so the web build runs it too (ADR-0009).
//! - [`number`] turns Excel's numbers into exact decimal text, and [`typed`] reads amounts typed as text.
//! - [`pdf_write`] writes a document as a PDF (module 2): an offer, laid out on A4 pages.
//! - [`xlsx_write`] writes an export as an `.xlsx` workbook (DESK-007): amounts as numbers, text as text Excel
//!   never evaluates.
//!
//! Only this crate knows a file's layout. What it hands on is the same provider-neutral data Omnie Connect
//! serves.

pub mod budgetark;
mod cell;
mod delimited;
mod error;
mod json;
pub mod number;
mod ods_scan;
pub mod pdf_write;
pub mod plan;
pub mod template;
pub mod typed;
pub mod view;
mod workbook;
mod xls_formula;
mod xls_scan;
mod xlsb_scan;
mod xlsx_dress;
mod xlsx_scan;
pub mod xlsx_write;
mod xml_attrs;
mod zip_scan;

pub use cell::{Cell, Row, Sheet, SheetInfo, cell_ref};
pub use error::{Limit, ReadError, limits};
pub use workbook::{Format, Formulas, SheetReader, Workbook, open, open_delimited};
