//! The pilot's Budgetark template (ADR-0006, ADR-0007): the parser and the sheet finder of
//! `packages/budgetark`, ported exactly.
//!
//! "Exactly" is checked, not claimed: `scripts/budgetark-cases.ts` runs the TypeScript parser and finder on
//! every synthetic sheet, the example project and targeted variants of them, and writes what they return to
//! `tests/budgetark-cases.json`. `tests/budgetark_cases.rs` replays every case here and requires the same
//! JSON. CI regenerates the file and fails if it is stale.
//!
//! One known difference, on purpose: a month header "constructor" is no month here. In TypeScript the month
//! table is a plain object, so `MONTH_NAMES["constructor"]` finds `Object` and the header becomes a month
//! with a nonsense index; no sheet has such a header, and no case covers it.

mod cents;
mod find;
pub(crate) mod js;
mod parse;
mod types;

pub use find::{MAX_TRIED, find_budgetark};
pub(crate) use parse::civil_from_days;
pub use parse::{COLUMNS, ColumnSpec, category_key, header_key, parse_budgetark, read_month_header};
pub use types::*;

/// `sumAmounts`: the exact sum of amounts, a missing one counting as nothing.
pub fn sum_amounts(values: &[Option<&str>]) -> Amount {
    cents::sum_amounts(values.iter().copied())
}
