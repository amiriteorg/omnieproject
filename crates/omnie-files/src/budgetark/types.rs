//! What the Budgetark parser and finder return. Each type serializes to exactly the JSON of its TypeScript
//! twin in `packages/budgetark/src/parse.ts` and `find.ts`: the same field names, `null` where TypeScript has
//! `null`, and a field left out where TypeScript leaves it out.

use std::collections::BTreeMap;

use serde::{Serialize, Serializer};

use crate::cell::Sheet;

/// An exact decimal string rounded to two places, as `excelAmount` makes it ("1840000", "-113367.2").
pub type Amount = String;

/// One line of the sheet: its label and its figures.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub label: String,
    /// Where the label is, e.g. "B24".
    pub cell: String,
    /// Budget SALG.
    pub sold: Option<Amount>,
    /// Budget PROJEKT.
    pub project: Option<Amount>,
    /// Budget reg.
    pub adjustment: Option<Amount>,
    /// Revideret projekt.
    pub revised: Option<Amount>,
    /// Indt./udg. til dato.
    pub to_date: Option<Amount>,
    /// Før opstart.
    pub before_start: Option<Amount>,
    /// One per entry in [`BudgetarkProject::months`].
    pub months: Vec<Option<Amount>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Month {
    /// The header as the sheet writes it; a date cell as YYYY-MM-DD.
    pub label: String,
    /// 0–11.
    pub index: u32,
    /// "YYYY-MM", or `None` while the year is unknown.
    pub month: Option<String>,
    pub cell: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ChangeKind {
    Tillaeg,
    Tilvalg,
    Aftaleseddel,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RevenueChange {
    #[serde(flatten)]
    pub line: Line,
    pub kind: ChangeKind,
    /// False when the sheet itself says the change isn't signed yet.
    pub signed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind")]
pub enum GroupKey {
    #[serde(rename = "sheet")]
    Sheet { label: String },
    #[serde(rename = "other-external")]
    OtherExternal,
    #[serde(rename = "labour")]
    Labour,
    #[serde(rename = "other")]
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Category {
    #[serde(flatten)]
    pub line: Line,
    /// The cost line's number in the sheet; e-conomic's cost type numbers can differ.
    pub number: Option<String>,
    pub name: String,
    pub group: GroupKey,
    pub labour: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ExceptionCode {
    MissingYear,
    YearInferred,
    NoSoldBaseline,
    PartialSales,
    MonthHeader,
    MonthOrder,
    UnsignedChange,
    /// A row above Indtægter i alt whose label starts so too: not read as the total, nor as a change order.
    ExtraRevenueTotal,
    /// A row among the costs whose label starts "Indtægter i alt": not the total, but it can't be told that it isn't, so
    /// what the revenue lines add up to is unknown.
    AmbiguousRevenueTotal,
    ErrorCells,
    TotalMismatch,
    GroupUnmatched,
    ToDateMismatch,
    ValueInUnlabelledMonth,
    UnknownRow,
    MergedLines,
    UncodedLine,
    TitleFromFileName,
    HeaderVariant,
    ColumnMissing,
    SheetChosen,
    SheetHidden,
    SeveralBudgetark,
    Layout,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Info,
    Warning,
    Error,
}

/// Something that doesn't add up, can't be read or needs a decision, with its cell (plan §4.4, FIN-011).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ImportException {
    pub code: ExceptionCode,
    pub severity: Severity,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cell: Option<String>,
    pub params: BTreeMap<String, String>,
}

impl ImportException {
    pub(crate) fn new(
        code: ExceptionCode,
        severity: Severity,
        cell: Option<String>,
        params: &[(&str, String)],
    ) -> Self {
        ImportException {
            code,
            severity,
            cell,
            params: params.iter().map(|(k, v)| ((*k).to_string(), v.clone())).collect(),
        }
    }
}

/// The figure columns, found by their headers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ColumnRole {
    Sold,
    Project,
    Adjustment,
    Revised,
    ToDate,
    BeforeStart,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LayoutColumn {
    pub role: ColumnRole,
    pub cell: String,
    pub header: String,
    pub variant: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LayoutMonth {
    pub cell: String,
    pub header: String,
    pub month: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IgnoredColumn {
    pub cell: String,
    pub header: String,
}

/// Where the importer found everything, so a person can check it against the sheet before it is used.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    /// 1-based, as Excel numbers rows.
    pub header_row: usize,
    /// "B".
    pub label_column: String,
    pub columns: Vec<LayoutColumn>,
    pub missing: Vec<ColumnRole>,
    /// Month columns in order; an unlabelled ("mdr") column has no month.
    pub months: Vec<LayoutMonth>,
    /// Columns after the month run with another header: notes, not read.
    pub ignored: Vec<IgnoredColumn>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TotalField {
    Project,
    Revised,
    ToDate,
}

/// A total the sheet states, against the sum of the lines it covers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TotalCheck {
    /// "revenue", "costs" or a group's label.
    pub what: String,
    pub field: TotalField,
    pub cell: String,
    pub parts: usize,
    pub sum: Amount,
    pub total: Amount,
    pub ok: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MonthChecks {
    pub lines: usize,
    pub mismatched: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Checks {
    pub totals: Vec<TotalCheck>,
    /// Per line: before start plus the months must give the to-date amount.
    pub months: MonthChecks,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GroupTotal {
    pub label: String,
    pub line: Line,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetarkProject {
    pub sheet: String,
    pub number: String,
    pub name: String,
    pub description: String,
    pub months: Vec<Month>,
    pub contract: Line,
    pub changes: Vec<RevenueChange>,
    pub revenue_total: Line,
    /// The other rows read as Indtægter i alt, in the sheet's order: one above the total (extra-revenue-total) or among
    /// the costs (ambiguous-revenue-total). Left out where there is none.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub revenue_totals_also: Vec<Line>,
    pub categories: Vec<Category>,
    pub group_totals: Vec<GroupTotal>,
    pub hours: Option<Line>,
    pub rate: Option<Line>,
    pub cost_total: Line,
    pub exceptions: Vec<ImportException>,
    /// Budget SALG holds a whole sales calculation: a contract value and costs.
    pub has_sales: bool,
    pub layout: Layout,
    pub checks: Checks,
}

/// Why a sheet isn't read as a Budgetark, in the order a reader gets through one: the further it got, the
/// more likely the sheet is a Budgetark with something wrong rather than another kind of sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(tag = "code", content = "params", rename_all = "kebab-case")]
pub enum LayoutProblem {
    #[error("not a Budgetark: no-header")]
    NoHeader {},
    #[error("not a Budgetark: missing-columns")]
    MissingColumns { missing: String, row: String },
    #[error("not a Budgetark: no-title")]
    NoTitle { cell: String },
    #[error("not a Budgetark: missing-rows")]
    MissingRows { missing: String },
}

impl LayoutProblem {
    /// `LAYOUT_PROGRESS`.
    pub fn progress(&self) -> u8 {
        match self {
            LayoutProblem::NoHeader {} => 0,
            LayoutProblem::MissingColumns { .. } => 1,
            LayoutProblem::NoTitle { .. } => 2,
            LayoutProblem::MissingRows { .. } => 3,
        }
    }
}

/// `ParseOptions`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ParseOptions {
    /// The first month's year when no month header says it; the importer infers it from neighbouring
    /// projects and reports that it did.
    pub start_year: Option<i64>,
    /// "751 - Name", usually the file name: used, and reported, when the title cell has no project number.
    pub fallback_title: Option<String>,
}

/// How `readMonthHeader` reads a header cell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum HeaderCell {
    Month {
        index: u32,
        year: Option<i64>,
        label: String,
    },
    Unlabelled {
        label: String,
    },
    Blank,
    Other {
        label: String,
    },
}

/// How the finder got on with one sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SheetAttempt {
    pub name: String,
    pub hidden: bool,
    pub used: bool,
    /// Why the sheet isn't read as a Budgetark; `None` for one that is.
    pub problem: Option<LayoutProblem>,
    /// The sheet couldn't be read at all (beyond the reader's limits, or broken).
    pub unreadable: bool,
}

/// `FoundBudgetark`: `{"found":true,…}` or `{"found":false,…}`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FoundBudgetark {
    Found(Box<Found>),
    NotFound(NotFound),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Found {
    pub sheet: Sheet,
    pub project: BudgetarkProject,
    /// What choosing the sheet needs to say: which sheet was used, and whether others looked like one too.
    pub notes: Vec<ImportException>,
    pub sheets: Vec<SheetAttempt>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NotFound {
    pub problem: Option<LayoutProblem>,
    pub sheets: Vec<SheetAttempt>,
    /// The workbook went past the reader's limits before a Budgetark was found: too large to read, which may
    /// be why none was found.
    pub limited: bool,
}

impl Serialize for FoundBudgetark {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Tagged<'a, T> {
            found: bool,
            #[serde(flatten)]
            inner: &'a T,
        }
        match self {
            FoundBudgetark::Found(inner) => Tagged {
                found: true,
                inner: inner.as_ref(),
            }
            .serialize(serializer),
            FoundBudgetark::NotFound(inner) => Tagged { found: false, inner }.serialize(serializer),
        }
    }
}
