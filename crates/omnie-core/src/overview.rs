//! The portfolio as the desktop app's one list shows it (ADR-0008 decision 9): every project, whether it
//! has a Budgetark, an e-conomic project or both, with the few figures a person needs to see where it
//! stands.
//!
//! Every figure says where it came from. A figure that is missing says why, and is never a zero
//! (FIN-011). Figures from e-conomic are used only in the organization's currency; Budgetark figures are
//! in that currency by definition.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use serde::Serialize;

use crate::amount::Amount;
use crate::contract::{Currency, SourceProject};
use crate::sheets::{HoursPlan, Offer, PaymentPlan};

/// What a Budgetark says about a project, reduced to what the list needs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub number: String,
    pub name: String,
    /// The file it was read from, as the person named it.
    pub file: String,
    /// Approved revenue: the contract with its signed changes, line by line in Budget PROJEKT (not the sheet's own
    /// Indtægter i alt, which counts unsigned changes too; FIN-007).
    pub revenue: Option<Amount>,
    /// Why `revenue` is unknown, so Solgt says why rather than "not recorded" (FIN-011); nothing where it is known.
    #[serde(default)]
    pub revenue_unknown: Unknown,
    /// The cost budget: Revideret projekt where the sheet has it, otherwise Budget PROJEKT.
    pub cost_budget: Option<Amount>,
    /// Why `cost_budget` is unknown, as `revenue_unknown`.
    #[serde(default)]
    pub cost_budget_unknown: Unknown,
    /// The cost budget as Budget PROJEKT holds it, its categories added up line by line: the same basis as
    /// `revenue`, so a margin is worked out of the two, never of revenue and a revised cost.
    pub cost_budget_project: Option<Amount>,
    /// Changes the sheet marks unsigned that have a figure in Budget PROJEKT: undecided, so `revenue` leaves them out
    /// (FIN-007) though the sheet's own Indtægter i alt counts them. Said beside Solgt, so the two can be told apart.
    pub unsigned: UnsignedChanges,
    /// The sheet's own cost to date (Omkostninger i alt, til dato).
    pub cost_to_date: Option<Amount>,
    /// Why `cost_to_date` is unknown, as `revenue_unknown`.
    #[serde(default)]
    pub cost_to_date_unknown: Unknown,
    /// The sheet's own revenue to date (Indtægter i alt, til dato): what it says has been invoiced.
    pub invoiced_to_date: Option<Amount>,
    /// Why `invoiced_to_date` is unknown, as `revenue_unknown`.
    #[serde(default)]
    pub invoiced_to_date_unknown: Unknown,
    /// The import found something that needs a person (an error-severity exception), or Budget PROJEKT's lines don't
    /// add up to the sheet's total.
    pub needs_attention: bool,
    /// What those are, so the person can see what to fix in the sheet: the first [`PROBLEMS_SHOWN`]. Shown to
    /// the person only: the AI context is built field by field and never carries them.
    pub problems: Vec<PlanProblem>,
    /// How many more there are than `problems` holds.
    pub more_problems: usize,
    /// Its costs line by line and its month columns, for the project's page.
    pub finances: Finances,
    /// The workbook's payment plan (Faktureringsskema) and hours (Timeregistrering), where it has them: for the
    /// project's page and its export only. The AI context is built field by field and never carries them.
    #[serde(default)]
    pub payment_plan: Option<PaymentPlan>,
    #[serde(default)]
    pub hours: Option<HoursPlan>,
    /// The offer the project was sold on (Tilbud) and its calculation, where the workbook has them: for the project's
    /// page only. The AI context is built field by field and never carries it.
    #[serde(default)]
    pub offer: Option<Offer>,
    /// Every change order in the revenue section, signed or not, for the register of change orders (Tillæg). `None`
    /// in a Plan from before they were carried, which is not a sheet without any. Shown to the person and in their
    /// own export only; the AI context is built field by field and never carries them.
    #[serde(default)]
    pub change_orders: Option<ChangeOrders>,
}

/// The change orders a Budgetark's revenue section holds: each line between Entreprisesum and Indtægter i alt
/// (tillæg, tilvalg, aftalesedler and the like), in the sheet's order. A template's empty line (every figure blank
/// or 0) is none.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeOrders {
    /// The first [`CHANGE_ORDERS_SHOWN`] of them.
    pub items: Vec<ChangeOrder>,
    /// How many more the sheet holds than `items` carries.
    pub more: usize,
    /// A row of the revenue section holds an error the import didn't read as a line: a change order may be missing
    /// from `items`, so what they add up to is unknown, never short.
    pub rows_unread: bool,
    /// Whether the revenue section's lines add up to Indtægter i alt, each column the amounts rest on (Budget PROJEKT,
    /// Budget reg., Revideret projekt) as the sheet sums it. Only `reconciled` lets what they add up to be known. `None` in
    /// a Plan from before it was checked, which is not known to be reconciled.
    #[serde(default)]
    pub reconciliation: Option<Reconciliation>,
}

/// How a Budgetark's revenue lines stand against Indtægter i alt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Reconciliation {
    /// Every column in use was checked, and adds up.
    Reconciled,
    /// A column doesn't add up: a subtotal read as a change order, or a row the import didn't read.
    Mismatch,
    /// A column in use can't be checked: Indtægter i alt is blank in it.
    TotalBlank,
    /// A column in use can't be checked: a cell in it, a line's or the total's, isn't a figure.
    CellUnreadable,
    /// More than one row reads as Indtægter i alt, and which is the total can't be told: what the lines add up to isn't
    /// checked against one chosen silently.
    AmbiguousTotal,
}

/// One change order, as the sheet has it. The sheet holds no date for one, and no signature but the words of its
/// label.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeOrder {
    /// Its label as the sheet writes it.
    pub label: String,
    /// The label's cell, "B5".
    pub cell: String,
    /// False where the label says it isn't signed ("ikke underskrevet", "skal være underskrevet" and the other marks of
    /// omnie-files' `UNSIGNED_MARKS`); true where it doesn't, as approved revenue counts it (FIN-007).
    pub signed: bool,
    /// Its amount: Revideret projekt, or where that is blank, Budget PROJEKT plus Budget reg. (an aftaleseddel is
    /// often entered in Budget reg. alone).
    pub amount: SheetValue,
    /// Indt. til dato: what the sheet says has been invoiced of it.
    pub to_date: SheetValue,
}

/// How many change orders a Plan names. A real sheet has a handful; the reading process's answer has a size cap.
pub const CHANGE_ORDERS_SHOWN: usize = 60;

/// Why a figure a Budgetark gives is unknown: blank in the sheet; a cell that can't be read, or lines that don't add up
/// to the sheet's own total (the problems say which); or a sum too large to hold exactly.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Unknown {
    #[default]
    Blank,
    Unreadable,
    TooLarge,
    /// Two rows are labelled Indtægter i alt and which is the total can't be told: they disagree, or lines lie between them.
    TotalsDisagree,
}

impl Unknown {
    /// The reason a figure that rests on it gives.
    pub fn missing(self) -> Missing {
        match self {
            Unknown::Blank => Missing::NotProvided,
            Unknown::Unreadable => Missing::SheetError,
            Unknown::TooLarge => Missing::Overflow,
            Unknown::TotalsDisagree => Missing::TotalsDisagree,
        }
    }
}

/// Changes a Budgetark marks unsigned, with a figure in Budget PROJEKT. None at all is `count` 0.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnsignedChanges {
    pub count: usize,
    /// Their figures in Budget PROJEKT added up; unknown where one isn't an amount, and where there are none.
    pub revenue: Option<Amount>,
    /// The first [`UNSIGNED_SHOWN`] of them, in the sheet's order, so the person can chase each signature: shown on
    /// the project's page and in its export, the person's own file; never sent to an AI model (its context is built
    /// field by field and never carries them).
    #[serde(default)]
    pub changes: Vec<UnsignedChange>,
}

/// One change the sheet marks unsigned: its label as the sheet writes it, its figure in Budget PROJEKT (unknown where
/// the cell isn't an amount), and its label's cell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnsignedChange {
    pub label: String,
    pub revenue: Option<Amount>,
    pub cell: String,
}

/// How many unsigned changes a Plan names. A real sheet has a few; the reading process's answer has a size cap.
pub const UNSIGNED_SHOWN: usize = 20;

/// How many of a Budgetark's problems a Plan carries. A sheet can have thousands; the person needs the first
/// few to start, and the reading process's answer has a size cap a full list could pass.
pub const PROBLEMS_SHOWN: usize = 20;

/// One thing in a Budgetark that needs a person: the exception's code (kebab-case, as the import names it),
/// the cell it points at, and the values its sentence quotes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanProblem {
    pub code: String,
    pub cell: Option<String>,
    pub params: BTreeMap<String, String>,
}

/// How many of a Budgetark's cost lines a Plan carries. A real sheet has about fifteen; a sheet with more than
/// this was made by mistake or to cause harm, and the reading process's answer has a size cap.
pub const COST_LINES_SHOWN: usize = 100;
/// How many of a Budgetark's month columns a Plan carries: ten years.
pub const MONTHS_SHOWN: usize = 120;

/// One figure of a Budgetark, as read from its cell or worked out from several.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum SheetValue {
    /// The cell is blank: nothing is recorded.
    #[default]
    Blank,
    Amount {
        amount: Amount,
    },
    /// A cell it rests on holds an error (#REF! and the like) or text, not an amount: unknown, never zero.
    Error,
    /// Larger than an amount can be written (18 integer digits): unknown, never wrong.
    TooLarge,
}

impl SheetValue {
    /// Nothing in the cell. Taken by reference, for serde's `skip_serializing_if`.
    pub fn is_blank(&self) -> bool {
        matches!(self, SheetValue::Blank)
    }

    /// An amount, or [`SheetValue::TooLarge`] past what can be written.
    pub fn of(amount: Amount) -> SheetValue {
        if amount.to_contract_string().is_some() {
            SheetValue::Amount { amount }
        } else {
            SheetValue::TooLarge
        }
    }

    pub fn amount(self) -> Option<Amount> {
        match self {
            SheetValue::Amount { amount } => Some(amount),
            _ => None,
        }
    }

    /// `self + sign·other`, a blank counting as nothing. An unknown part makes the result unknown: an error
    /// before a size, as the error is what a person can fix. Two blanks are blank.
    fn combine(self, other: SheetValue, subtract: bool) -> SheetValue {
        use SheetValue::{Blank, Error, TooLarge};
        match (self, other) {
            (Error, _) | (_, Error) => Error,
            (TooLarge, _) | (_, TooLarge) => TooLarge,
            (Blank, Blank) => Blank,
            (a, b) => {
                let (a, b) = (a.amount().unwrap_or_default(), b.amount().unwrap_or_default());
                let result = if subtract { a.checked_sub(b) } else { a.checked_add(b) };
                result.map_or(TooLarge, SheetValue::of)
            }
        }
    }

    pub fn plus(self, other: SheetValue) -> SheetValue {
        self.combine(other, false)
    }

    pub fn minus(self, other: SheetValue) -> SheetValue {
        self.combine(other, true)
    }

    fn is_negative(self) -> bool {
        self.amount().is_some_and(Amount::is_negative)
    }
}

/// A Budgetark's costs line by line and its month columns, as the sheet itself records them: its budget, what
/// it says is spent, and what was booked and invoiced each month. Read from the sheet only (e-conomic's
/// figures by cost type come with INT-003).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finances {
    /// The cost lines in the sheet's order, consecutive lines of one block of the sheet together.
    pub groups: Vec<CostGroup>,
    /// Every cost line in the sheet added up, those past [`COST_LINES_SHOWN`] too.
    pub total: CostFigures,
    /// The same sum for the columns before Revideret projekt.
    #[serde(default, skip_serializing_if = "BudgetSteps::is_blank")]
    pub total_steps: BudgetSteps,
    /// The contract and its change orders (the first [`CHANGE_ORDERS_SHOWN`]) in the sheet's order; empty in a Plan from
    /// before they were carried.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub income: Vec<IncomeLine>,
    /// How many cost lines there are past [`COST_LINES_SHOWN`].
    pub more_lines: usize,
    /// Før opstart: what was booked and invoiced before the first month column.
    pub before_start: MonthFigures,
    pub months: Vec<PlanMonth>,
    /// How many month columns there are past [`MONTHS_SHOWN`].
    pub more_months: usize,
    /// The sheet holds so much text that its lines and months were left out, so the rest of it can still be
    /// read.
    pub left_out: bool,
    /// The sheet's month columns are out of order, repeat a month or have a heading that isn't a month (the
    /// import's `month-order` and `month-header` errors): its months can't be placed on a calendar.
    pub month_problem: bool,
    /// A month column without a month in its heading ("mdr") holds figures (the import's
    /// `value-in-unlabelled-month` warning): no month carries them, so the months add up short.
    pub unlabelled_figures: bool,
    /// Two rows are labelled Indtægter i alt and which is the total can't be told: Før opstart's and the months' revenue,
    /// read from the one taken as the total, are unknown for that, not for a cell that isn't a figure. Written only where
    /// it is so, so a Plan without it reads as before.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub revenue_totals_disagree: bool,
}

/// Which block of the sheet a cost line is in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum GroupKind {
    /// Lines the sheet adds up under its own subtotal, named by it.
    Sheet,
    /// External costs outside any subtotal.
    OtherExternal,
    /// The in-house labour line.
    Labour,
    Other,
}

/// Consecutive cost lines in one block of the sheet, and their sum.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CostGroup {
    pub kind: GroupKind,
    /// The subtotal line's own label, for a [`GroupKind::Sheet`] block.
    pub label: Option<String>,
    pub lines: Vec<CostLine>,
    pub total: CostFigures,
}

/// One cost line of the sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CostLine {
    /// Its number in the sheet; e-conomic's cost type numbers can differ.
    pub number: Option<String>,
    pub name: String,
    pub labour: bool,
    pub figures: CostFigures,
    /// How its revised budget came to be: sold, project and regulation, each as the sheet has it.
    #[serde(default, skip_serializing_if = "BudgetSteps::is_blank")]
    pub steps: BudgetSteps,
}

/// The columns before Revideret projekt: Budget SALG (the sales calculation), Budget PROJEKT (the project's) and Budget
/// reg. (the correction). Each as the sheet has it, blank where it isn't filled in.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetSteps {
    #[serde(default, skip_serializing_if = "SheetValue::is_blank")]
    pub sold: SheetValue,
    #[serde(default, skip_serializing_if = "SheetValue::is_blank")]
    pub project: SheetValue,
    #[serde(default, skip_serializing_if = "SheetValue::is_blank")]
    pub adjustment: SheetValue,
}

impl BudgetSteps {
    pub fn is_blank(&self) -> bool {
        *self == BudgetSteps::default()
    }

    /// Several lines added up: a blank adds nothing, and an unknown part makes the sum unknown.
    pub fn sum<'a>(parts: impl IntoIterator<Item = &'a BudgetSteps>) -> BudgetSteps {
        parts.into_iter().fold(BudgetSteps::default(), |a, b| BudgetSteps {
            sold: a.sold.plus(b.sold),
            project: a.project.plus(b.project),
            adjustment: a.adjustment.plus(b.adjustment),
        })
    }
}

/// One revenue line of the sheet, the contract's or a change order's, column by column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomeLine {
    pub label: String,
    /// The label's cell, "B5".
    pub cell: String,
    /// False where the label says it isn't signed, as in [`ChangeOrder::signed`]; the contract's is true.
    pub signed: bool,
    pub steps: BudgetSteps,
    /// Revideret projekt, or where blank, Budget PROJEKT plus Budget reg.
    pub revised: SheetValue,
    /// Indt. til dato.
    pub to_date: SheetValue,
}

/// What a cost line, or a sum of them, has as budget, as spent and as left.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CostFigures {
    /// The revised budget.
    pub budget: SheetValue,
    /// Spent to date.
    pub to_date: SheetValue,
    /// The budget less what is spent, a blank counted as nothing; negative past the budget. Blank when both
    /// are.
    pub left: SheetValue,
}

impl CostFigures {
    pub fn new(budget: SheetValue, to_date: SheetValue) -> CostFigures {
        CostFigures {
            budget,
            to_date,
            left: budget.minus(to_date),
        }
    }

    /// Several lines added up: a blank adds nothing, and an unknown part makes the sum unknown.
    pub fn sum<'a>(parts: impl IntoIterator<Item = &'a CostFigures>) -> CostFigures {
        let (budget, to_date) = parts
            .into_iter()
            .fold((SheetValue::Blank, SheetValue::Blank), |(b, t), p| {
                (b.plus(p.budget), t.plus(p.to_date))
            });
        CostFigures::new(budget, to_date)
    }

    /// Spent past the budget.
    pub fn over(&self) -> bool {
        self.left.is_negative()
    }
}

/// One month column of the sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanMonth {
    /// "YYYY-MM", or `None` while the sheet doesn't say the year.
    pub month: Option<String>,
    /// The column's header as the sheet writes it.
    pub label: String,
    pub figures: MonthFigures,
    /// Everything up to and including this month, Før opstart too: what the sheet says was spent and invoiced
    /// by its end.
    pub running: MonthFigures,
}

/// What a month column records: the costs booked, and the revenue invoiced, in it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthFigures {
    /// Omkostninger i alt in that column.
    pub cost: SheetValue,
    /// Indtægter i alt in that column.
    pub revenue: SheetValue,
}

impl MonthFigures {
    /// The running totals after each of `months`, starting from `start`: a blank adds nothing, a total stays
    /// blank until something is recorded, and from an unknown month on, the total is unknown.
    pub fn running(start: MonthFigures, months: &[MonthFigures]) -> Vec<MonthFigures> {
        let mut total = start;
        months
            .iter()
            .map(|m| {
                total = MonthFigures {
                    cost: total.cost.plus(m.cost),
                    revenue: total.revenue.plus(m.revenue),
                };
                total
            })
            .collect()
    }
}

/// An e-conomic project as Connect listed it, with the connection it came from.
#[derive(Debug, Clone, PartialEq)]
pub struct SourceRow {
    pub connection_id: String,
    pub connection_name: String,
    pub project: SourceProject,
    /// The currency of the list's figures to date.
    pub currency: Option<Currency>,
}

/// A pairing of a Budgetark project (by its number) with an e-conomic project.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pairing {
    pub connection_id: String,
    pub source_project_id: String,
    /// Paired automatically because the numbers match, rather than by a person.
    pub by_number: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Source {
    Budgetark,
    Economic,
    /// Worked out here from two other figures, which may come from different sources.
    Calculated,
}

/// Why a figure isn't shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Missing {
    /// The source has nothing recorded.
    NotProvided,
    /// No Budgetark for the project yet.
    NoBudgetark,
    /// e-conomic answered in another currency than the organization's.
    CurrencyMismatch,
    /// The Budgetark's cell can't be read, or its lines don't add up to its own total: what to fix in it says which.
    SheetError,
    /// A figure it is computed from is missing.
    Incomplete,
    /// The result doesn't fit an exact amount.
    Overflow,
    /// e-conomic wasn't read this time (not set up, unavailable or refused).
    NotRead,
    /// Two rows of the Budgetark are labelled Indtægter i alt, and they disagree or lines lie between them, so which is the
    /// total can't be told.
    TotalsDisagree,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum Figure {
    Known { amount: Amount, source: Source },
    Missing { reason: Missing },
}

impl Figure {
    fn amount(self) -> Option<Amount> {
        match self {
            Figure::Known { amount, .. } => Some(amount),
            Figure::Missing { .. } => None,
        }
    }
}

fn from(value: Option<Amount>, source: Source, absent: Missing) -> Figure {
    value.map_or(Figure::Missing { reason: absent }, |amount| Figure::Known {
        amount,
        source,
    })
}

/// `a − b` when both are known.
fn difference(a: Figure, b: Figure) -> Figure {
    match (a, b) {
        (Figure::Known { amount: x, .. }, Figure::Known { amount: y, .. }) => match x.checked_sub(y) {
            Ok(amount) => Figure::Known {
                amount,
                source: Source::Calculated,
            },
            Err(_) => Figure::Missing {
                reason: Missing::Overflow,
            },
        },
        _ => Figure::Missing {
            reason: Missing::Incomplete,
        },
    }
}

/// Where a project stands, in the order the list sorts problems first. Shown with an icon and words,
/// never colour alone.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    /// Cost to date is past the cost budget, and the job is still open.
    OverBudget,
    /// The Budgetark's import has an error to fix.
    NeedsAttention,
    /// Paired with an e-conomic project, but e-conomic wasn't read this time: its figures are missing.
    EconomicNotRead,
    /// In e-conomic, without a Budgetark: nothing to compare with.
    NoBudgetark,
    /// A Budgetark that isn't paired with an e-conomic project.
    NotInEconomic,
    Closed,
    OnTrack,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EconomicRef {
    pub connection_id: String,
    pub connection_name: String,
    pub source_project_id: String,
    pub number: String,
    pub name: String,
    pub closed: bool,
    pub by_number: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRow {
    /// Stable for the list: `plan:<number>` or `economic:<connection>/<project>`.
    pub key: String,
    pub number: String,
    pub name: String,
    pub plan: Option<Plan>,
    pub economic: Option<EconomicRef>,
    /// Approved revenue from the Budgetark, or the price agreed in e-conomic.
    pub revenue: Figure,
    pub cost_budget: Figure,
    /// From e-conomic when paired, otherwise the Budgetark's own figure.
    pub cost_to_date: Figure,
    pub invoiced: Figure,
    pub left_to_invoice: Figure,
    pub budget_left: Figure,
    pub status: Status,
}

/// e-conomic's figures to date for a project, in `currency` only.
fn economic_figures(row: &SourceRow, currency: Currency) -> (Figure, Figure, Figure) {
    let Some(to_date) = &row.project.to_date else {
        let missing = Figure::Missing {
            reason: Missing::NotProvided,
        };
        return (missing, missing, missing);
    };
    if row.currency != Some(currency) {
        let mismatch = Figure::Missing {
            reason: Missing::CurrencyMismatch,
        };
        return (mismatch, mismatch, mismatch);
    }
    let one = |value: Option<Amount>| from(value, Source::Economic, Missing::NotProvided);
    (one(to_date.agreed_price), one(to_date.cost), one(to_date.invoiced))
}

/// Project numbers sort as numbers where they are numbers ("2" before "10"), otherwise as text.
pub fn compare_numbers(a: &str, b: &str) -> Ordering {
    let numeric = |s: &str| !s.is_empty() && s.len() <= 30 && s.bytes().all(|c| c.is_ascii_digit());
    if numeric(a) && numeric(b) {
        let (ta, tb) = (a.trim_start_matches('0'), b.trim_start_matches('0'));
        ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb)).then_with(|| a.cmp(b))
    } else {
        a.to_lowercase().cmp(&b.to_lowercase()).then_with(|| a.cmp(b))
    }
}

/// `not_read`: the plan is paired, but e-conomic wasn't read, so its figures to date are missing rather than
/// taken from the Budgetark.
fn row(plan: Option<&Plan>, source: Option<(&SourceRow, bool)>, not_read: bool, currency: Currency) -> ProjectRow {
    let economic = source.map(|(s, by_number)| EconomicRef {
        connection_id: s.connection_id.clone(),
        connection_name: s.connection_name.clone(),
        source_project_id: s.project.source_project_id.as_str().to_owned(),
        number: s.project.number.as_str().to_owned(),
        name: s.project.name.as_str().to_owned(),
        closed: s.project.closed,
        by_number,
    });
    let (agreed, e_cost, e_invoiced) = match source {
        Some((s, _)) => economic_figures(s, currency),
        None if not_read => {
            let none = Figure::Missing {
                reason: Missing::NotRead,
            };
            (none, none, none)
        }
        None => {
            let none = Figure::Missing {
                reason: Missing::NotProvided,
            };
            (none, none, none)
        }
    };
    let (revenue, cost_budget, cost_to_date, invoiced) = match plan {
        Some(p) => (
            from(p.revenue, Source::Budgetark, p.revenue_unknown.missing()),
            from(p.cost_budget, Source::Budgetark, p.cost_budget_unknown.missing()),
            if source.is_some() || not_read {
                e_cost
            } else {
                from(p.cost_to_date, Source::Budgetark, p.cost_to_date_unknown.missing())
            },
            if source.is_some() || not_read {
                e_invoiced
            } else {
                from(
                    p.invoiced_to_date,
                    Source::Budgetark,
                    p.invoiced_to_date_unknown.missing(),
                )
            },
        ),
        None => (
            agreed,
            Figure::Missing {
                reason: Missing::NoBudgetark,
            },
            e_cost,
            e_invoiced,
        ),
    };
    let budget_left = difference(cost_budget, cost_to_date);
    let left_to_invoice = difference(revenue, invoiced);
    // A job closed in e-conomic has ended: past its budget it is a result, and nothing anyone can act on.
    let ended = economic.as_ref().is_some_and(|e| e.closed);
    let over = !ended && budget_left.amount().is_some_and(Amount::is_negative);
    let status = if over {
        Status::OverBudget
    } else if plan.is_some_and(|p| p.needs_attention) {
        Status::NeedsAttention
    } else if not_read && plan.is_some() {
        Status::EconomicNotRead
    } else if plan.is_none() {
        if economic.as_ref().is_some_and(|e| e.closed) {
            Status::Closed
        } else {
            Status::NoBudgetark
        }
    } else if economic.is_none() {
        Status::NotInEconomic
    } else if economic.as_ref().is_some_and(|e| e.closed) {
        Status::Closed
    } else {
        Status::OnTrack
    };
    let (key, number, name) = match (plan, &economic) {
        (Some(p), _) => (format!("plan:{}", p.number), p.number.clone(), p.name.clone()),
        (None, Some(e)) => (
            format!("economic:{}/{}", e.connection_id, e.source_project_id),
            e.number.clone(),
            e.name.clone(),
        ),
        (None, None) => (String::new(), String::new(), String::new()),
    };
    ProjectRow {
        key,
        number,
        name,
        plan: plan.cloned(),
        economic,
        revenue,
        cost_budget,
        cost_to_date,
        invoiced,
        left_to_invoice,
        budget_left,
        status,
    }
}

/// One row per project: each Budgetark with the e-conomic project it's paired with (if that project is
/// listed), then every e-conomic project no Budgetark is paired with. Sorted by number.
///
/// `sources` is `None` when e-conomic wasn't read: a paired Budgetark then says so, with e-conomic's figures
/// missing, instead of showing its own figures as if it weren't paired.
pub fn portfolio(
    plans: &[Plan],
    sources: Option<&[SourceRow]>,
    pairing_of: impl Fn(&str) -> Option<Pairing>,
    currency: Currency,
) -> Vec<ProjectRow> {
    let read = sources.is_some();
    let sources = sources.unwrap_or_default();
    let mut used = vec![false; sources.len()];
    let mut rows = Vec::with_capacity(plans.len().saturating_add(sources.len()));
    for plan in plans {
        let paired = pairing_of(&plan.number).and_then(|p| {
            let at = sources.iter().position(|s| {
                s.connection_id == p.connection_id && s.project.source_project_id.as_str() == p.source_project_id
            })?;
            Some((at, p.by_number))
        });
        let source = paired.and_then(|(at, by_number)| {
            if let Some(flag) = used.get_mut(at) {
                *flag = true;
            }
            sources.get(at).map(|s| (s, by_number))
        });
        let not_read = !read && pairing_of(&plan.number).is_some();
        rows.push(row(Some(plan), source, not_read, currency));
    }
    for (source, used) in sources.iter().zip(used) {
        if !used {
            rows.push(row(None, Some((source, false)), false, currency));
        }
    }
    rows.sort_by(|a, b| compare_numbers(&a.number, &b.number).then_with(|| a.key.cmp(&b.key)));
    rows
}

/// The list's totals, added up exactly. Sold and invoiced are summed over the rows that have them; spent and
/// budget only over the rows that have both, so the two compare like with like. `counted` says how many rows
/// each sum covers, so the list can say when one isn't every project.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    pub projects: usize,
    pub revenue: Figure,
    pub revenue_counted: usize,
    pub invoiced: Figure,
    pub invoiced_counted: usize,
    pub cost_to_date: Figure,
    pub cost_budget: Figure,
    pub budget_left: Figure,
    pub budget_counted: usize,
}

fn sum(values: impl Iterator<Item = Amount>) -> (Figure, usize) {
    let mut total: Option<Amount> = None;
    let mut counted = 0_usize;
    for value in values {
        counted = counted.saturating_add(1);
        total = match total {
            None => Some(value),
            Some(so_far) => match so_far.checked_add(value) {
                Ok(next) => Some(next),
                Err(_) => {
                    return (
                        Figure::Missing {
                            reason: Missing::Overflow,
                        },
                        counted,
                    );
                }
            },
        };
    }
    let figure = total.map_or(
        Figure::Missing {
            reason: Missing::Incomplete,
        },
        |amount| Figure::Known {
            amount,
            source: Source::Calculated,
        },
    );
    (figure, counted)
}

pub fn totals(rows: &[ProjectRow]) -> Totals {
    let (revenue, revenue_counted) = sum(rows.iter().filter_map(|r| r.revenue.amount()));
    let (invoiced, invoiced_counted) = sum(rows.iter().filter_map(|r| r.invoiced.amount()));
    let both: Vec<(Amount, Amount)> = rows
        .iter()
        .filter_map(|r| Some((r.cost_to_date.amount()?, r.cost_budget.amount()?)))
        .collect();
    let (cost_to_date, budget_counted) = sum(both.iter().map(|(spent, _)| *spent));
    let (cost_budget, _) = sum(both.iter().map(|(_, budget)| *budget));
    Totals {
        projects: rows.len(),
        revenue,
        revenue_counted,
        invoiced,
        invoiced_counted,
        cost_to_date,
        cost_budget,
        budget_left: difference(cost_budget, cost_to_date),
        budget_counted,
    }
}

/// A project number's value when it is digits only (at most 12), so "001" and "1" are the same project.
pub fn small_number(text: &str) -> Option<u64> {
    ((1..=12).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit()))
        .then(|| text.parse().ok())
        .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{Id, ProjectToDate, Text};

    fn a(text: &str) -> Amount {
        Amount::parse(text).unwrap()
    }

    fn source(id: &str, number: &str, cost: Option<&str>, invoiced: Option<&str>, agreed: Option<&str>) -> SourceRow {
        SourceRow {
            connection_id: "e-conomic-1".into(),
            connection_name: "Eksempel Byg ApS".into(),
            project: SourceProject {
                source_project_id: Id::parse(id).unwrap(),
                number: Text::parse(number).unwrap(),
                name: Text::parse(&format!("Projekt {number}")).unwrap(),
                closed: false,
                to_date: Some(ProjectToDate {
                    cost: cost.map(a),
                    invoiced: invoiced.map(a),
                    agreed_price: agreed.map(a),
                }),
            },
            currency: Some(Currency::Dkk),
        }
    }

    fn plan(number: &str) -> Plan {
        Plan {
            number: number.into(),
            name: format!("Budgetark {number}"),
            file: format!("{number}.xlsx"),
            revenue: Some(a("1000000")),
            revenue_unknown: Default::default(),
            cost_budget_unknown: Default::default(),
            cost_to_date_unknown: Default::default(),
            invoiced_to_date_unknown: Default::default(),
            cost_budget: Some(a("800000")),
            cost_budget_project: Some(a("800000")),
            unsigned: Default::default(),
            cost_to_date: Some(a("100000")),
            invoiced_to_date: Some(a("50000")),
            needs_attention: false,
            problems: Vec::new(),
            more_problems: 0,
            finances: Finances::default(),
            payment_plan: None,
            hours: None,
            offer: None,
            change_orders: None,
        }
    }

    fn known(f: Figure) -> (String, Source) {
        match f {
            Figure::Known { amount, source } => (amount.to_string(), source),
            Figure::Missing { reason } => panic!("missing: {reason:?}"),
        }
    }

    // The other key figures from a Budgetark say why too: the cost budget, and the sheet's own cost and invoiced to
    // date where no e-conomic project stands in for them.
    #[test]
    fn a_budgetarks_unknown_key_figures_say_why() {
        let mut p = plan("9");
        p.cost_budget = None;
        p.cost_budget_unknown = Unknown::Unreadable;
        p.cost_to_date = None;
        p.cost_to_date_unknown = Unknown::TooLarge;
        p.invoiced_to_date = None;
        p.invoiced_to_date_unknown = Unknown::Blank;
        let row = &portfolio(&[p], None, |_| None, Currency::Dkk)[0];
        assert_eq!(
            row.cost_budget,
            Figure::Missing {
                reason: Missing::SheetError
            }
        );
        assert_eq!(
            row.cost_to_date,
            Figure::Missing {
                reason: Missing::Overflow
            }
        );
        assert_eq!(
            row.invoiced,
            Figure::Missing {
                reason: Missing::NotProvided
            }
        );
    }

    // FIN-011: Solgt from a Budgetark says why it is missing. A cell that can't be read, or lines that don't add up,
    // point to what to fix; too large to hold exactly says so; only a blank says nothing is recorded.
    #[test]
    fn a_budgetarks_unknown_solgt_says_why() {
        let reason = |why: Unknown| {
            let mut p = plan("7");
            p.revenue = None;
            p.revenue_unknown = why;
            portfolio(&[p], None, |_| None, Currency::Dkk)[0].revenue
        };
        assert_eq!(
            reason(Unknown::Blank),
            Figure::Missing {
                reason: Missing::NotProvided
            }
        );
        assert_eq!(
            reason(Unknown::Unreadable),
            Figure::Missing {
                reason: Missing::SheetError
            }
        );
        assert_eq!(
            reason(Unknown::TooLarge),
            Figure::Missing {
                reason: Missing::Overflow
            }
        );
        // Known, the reason is beside the point.
        let mut known = plan("8");
        known.revenue_unknown = Unknown::Unreadable;
        assert!(matches!(
            portfolio(&[known], None, |_| None, Currency::Dkk)[0].revenue,
            Figure::Known { .. }
        ));
    }

    #[test]
    fn a_paired_project_takes_cost_and_invoicing_from_economic_and_the_budget_from_the_budgetark() {
        let sources = [source("1", "1", Some("850000.5"), Some("600000"), Some("990000"))];
        let rows = portfolio(
            &[plan("001")],
            Some(&sources),
            |n| {
                (n == "001").then(|| Pairing {
                    connection_id: "e-conomic-1".into(),
                    source_project_id: "1".into(),
                    by_number: true,
                })
            },
            Currency::Dkk,
        );
        assert_eq!(rows.len(), 1);
        let r = &rows[0];
        assert_eq!(r.number, "001");
        assert_eq!(known(r.revenue), ("1000000".into(), Source::Budgetark));
        assert_eq!(known(r.cost_to_date), ("850000.5".into(), Source::Economic));
        assert_eq!(known(r.budget_left).0, "-50000.5");
        assert_eq!(known(r.left_to_invoice).0, "400000");
        assert_eq!(r.status, Status::OverBudget);
        assert!(r.economic.as_ref().unwrap().by_number);
        // Closed in e-conomic it has ended: as far past its budget, but nothing to act on any more.
        let mut ended = source("1", "1", Some("850000.5"), Some("600000"), Some("990000"));
        ended.project.closed = true;
        let rows = portfolio(
            &[plan("001")],
            Some(&[ended]),
            |n| {
                (n == "001").then(|| Pairing {
                    connection_id: "e-conomic-1".into(),
                    source_project_id: "1".into(),
                    by_number: true,
                })
            },
            Currency::Dkk,
        );
        assert_eq!(known(rows[0].budget_left).0, "-50000.5");
        assert_eq!(rows[0].status, Status::Closed);
    }

    #[test]
    fn an_economic_project_without_a_budgetark_shows_why_it_has_no_budget() {
        let sources = [source("7", "7", None, Some("10"), None)];
        let rows = portfolio(&[], Some(&sources), |_| None, Currency::Dkk);
        let r = &rows[0];
        assert_eq!(
            r.cost_budget,
            Figure::Missing {
                reason: Missing::NoBudgetark
            }
        );
        assert_eq!(
            r.revenue,
            Figure::Missing {
                reason: Missing::NotProvided
            }
        );
        assert_eq!(
            r.cost_to_date,
            Figure::Missing {
                reason: Missing::NotProvided
            }
        );
        assert_eq!(
            r.left_to_invoice,
            Figure::Missing {
                reason: Missing::Incomplete
            }
        );
        assert_eq!(r.status, Status::NoBudgetark);
    }

    #[test]
    fn economic_figures_in_another_currency_are_not_shown_as_ours() {
        let mut eur = source("1", "1", Some("5"), Some("5"), Some("5"));
        eur.currency = Some(Currency::Eur);
        let rows = portfolio(&[], Some(&[eur]), |_| None, Currency::Dkk);
        assert_eq!(
            rows[0].revenue,
            Figure::Missing {
                reason: Missing::CurrencyMismatch
            }
        );
    }

    #[test]
    fn an_unpaired_budgetark_uses_its_own_figures_and_says_so() {
        let rows = portfolio(
            &[plan("12")],
            Some(&[source("12", "12", Some("1"), Some("1"), None)]),
            |_| None,
            Currency::Dkk,
        );
        assert_eq!(rows.len(), 2, "a pairing is never assumed here");
        let r = rows.iter().find(|r| r.plan.is_some()).unwrap();
        assert_eq!(known(r.cost_to_date), ("100000".into(), Source::Budgetark));
        assert_eq!(r.status, Status::NotInEconomic);
    }

    #[test]
    fn a_pairing_to_a_project_economic_no_longer_lists_is_ignored() {
        let rows = portfolio(
            &[plan("3")],
            Some(&[]),
            |_| {
                Some(Pairing {
                    connection_id: "e-conomic-1".into(),
                    source_project_id: "3".into(),
                    by_number: false,
                })
            },
            Currency::Dkk,
        );
        assert!(rows[0].economic.is_none());
    }

    #[test]
    fn a_paired_budgetark_says_economic_wasnt_read_rather_than_use_its_own_figures() {
        let paired = |n: &str| {
            (n == "3").then(|| Pairing {
                connection_id: "e-conomic-1".into(),
                source_project_id: "3".into(),
                by_number: false,
            })
        };
        let rows = portfolio(&[plan("3"), plan("4")], None, paired, Currency::Dkk);
        let not_read = Figure::Missing {
            reason: Missing::NotRead,
        };
        let three = rows.iter().find(|r| r.number == "3").unwrap();
        assert_eq!((three.cost_to_date, three.invoiced), (not_read, not_read));
        assert_eq!(three.status, Status::EconomicNotRead);
        // An unpaired one is as ever: its own figures, not in e-conomic.
        let four = rows.iter().find(|r| r.number == "4").unwrap();
        assert_eq!(known(four.cost_to_date).1, Source::Budgetark);
        assert_eq!(four.status, Status::NotInEconomic);
    }

    #[test]
    fn totals_add_up_exactly_and_say_what_they_cover() {
        let sources = [
            source("1", "1", Some("850000.5"), Some("600000"), Some("990000")),
            source("2", "2", Some("0.25"), None, Some("10")),
        ];
        let paired = |n: &str| {
            (n == "001").then(|| Pairing {
                connection_id: "e-conomic-1".into(),
                source_project_id: "1".into(),
                by_number: true,
            })
        };
        let rows = portfolio(&[plan("001")], Some(&sources), paired, Currency::Dkk);
        let t = totals(&rows);
        assert_eq!(t.projects, 2);
        // Sold: the Budgetark's 1,000,000 and e-conomic's agreed 10 for the project without one.
        assert_eq!((known(t.revenue).0, t.revenue_counted), ("1000010".into(), 2));
        // Invoiced: only the paired project has it.
        assert_eq!((known(t.invoiced).0, t.invoiced_counted), ("600000".into(), 1));
        // Spent against budget: only where both are known, so the e-conomic-only project isn't in it.
        assert_eq!(t.budget_counted, 1);
        assert_eq!(known(t.cost_to_date).0, "850000.5");
        assert_eq!(known(t.cost_budget).0, "800000");
        assert_eq!(known(t.budget_left).0, "-50000.5");
        // Nothing to add up is missing, never a zero.
        let none = totals(&[]);
        assert_eq!(
            none.revenue,
            Figure::Missing {
                reason: Missing::Incomplete
            }
        );
        assert_eq!(
            none.budget_left,
            Figure::Missing {
                reason: Missing::Incomplete
            }
        );
    }

    fn v(text: &str) -> SheetValue {
        SheetValue::of(a(text))
    }

    fn shown(value: SheetValue) -> String {
        match value {
            SheetValue::Amount { amount } => amount.to_string(),
            other => format!("{other:?}"),
        }
    }

    #[test]
    fn a_cost_line_says_what_is_left_counting_a_blank_as_nothing() {
        let left = |b, t| shown(CostFigures::new(b, t).left);
        assert_eq!(left(v("650.25"), v("300")), "350.25");
        // Nothing spent yet: all of it is left.
        assert_eq!(left(v("100"), SheetValue::Blank), "100");
        // Spent with no budget is spent past it.
        let unbudgeted = CostFigures::new(SheetValue::Blank, v("40"));
        assert_eq!(shown(unbudgeted.left), "-40");
        assert!(unbudgeted.over());
        // A line the sheet leaves blank has nothing left, not zero.
        assert_eq!(
            CostFigures::new(SheetValue::Blank, SheetValue::Blank),
            CostFigures::default()
        );
        assert!(!CostFigures::new(v("10"), v("10")).over());
    }

    #[test]
    fn a_cell_with_an_error_makes_what_rests_on_it_unknown_never_zero() {
        // #REF! where the spent amount should be: nothing is left "100", and the line isn't on track.
        let line = CostFigures::new(v("100"), SheetValue::Error);
        assert_eq!(line.left, SheetValue::Error);
        assert!(!line.over());
        let block = CostFigures::sum(&[line, CostFigures::new(v("50"), v("10"))]);
        assert_eq!(
            (block.budget, block.to_date, block.left),
            (v("150"), SheetValue::Error, SheetValue::Error)
        );
        let running = MonthFigures::running(
            MonthFigures::default(),
            &[
                MonthFigures {
                    cost: SheetValue::Error,
                    revenue: v("5"),
                },
                MonthFigures {
                    cost: v("1"),
                    revenue: SheetValue::Blank,
                },
            ],
        );
        assert_eq!(running[1].cost, SheetValue::Error, "unknown from the unknown month on");
        assert_eq!(running[1].revenue, v("5"));
    }

    #[test]
    fn a_figure_past_eighteen_digits_is_too_large_and_still_crosses_the_reading_process() {
        let big = v("600000000000000000");
        let line = CostFigures::new(big, v("-600000000000000000"));
        assert_eq!(line.left, SheetValue::TooLarge);
        assert_eq!(
            CostFigures::sum(&[CostFigures::new(big, SheetValue::Blank); 2]).budget,
            SheetValue::TooLarge
        );
        // The reading process sends a Plan as JSON and the app reads it back: a Plan with a sum this large
        // must still be read, not make the file unreadable.
        let plan = Plan {
            finances: Finances {
                total: line,
                ..Finances::default()
            },
            ..plan("1")
        };
        let back: Plan = serde_json::from_str(&serde_json::to_string(&plan).unwrap()).unwrap();
        assert_eq!(back.finances.total.left, SheetValue::TooLarge);
    }

    #[test]
    fn cost_lines_add_up_exactly_and_blanks_add_nothing() {
        let lines = [
            CostFigures::new(v("0.1"), v("0.2")),
            CostFigures::new(v("0.2"), SheetValue::Blank),
            CostFigures::default(),
        ];
        let sum = CostFigures::sum(&lines);
        assert_eq!(shown(sum.budget), "0.3", "to the øre, no binary fractions");
        assert_eq!(shown(sum.to_date), "0.2");
        assert_eq!(shown(sum.left), "0.1");
        // A sum of blanks is blank, and a sum of nothing too.
        assert_eq!(CostFigures::sum(&[CostFigures::default()]), CostFigures::default());
        assert_eq!(CostFigures::sum(&[]), CostFigures::default());
    }

    #[test]
    fn running_totals_start_from_before_the_first_month_and_skip_blanks() {
        let m = |cost: SheetValue, revenue: SheetValue| MonthFigures { cost, revenue };
        let blank = SheetValue::Blank;
        let running = MonthFigures::running(
            m(v("10"), blank),
            &[
                m(v("0.1"), blank),
                m(blank, blank),
                m(v("0.2"), v("500")),
                m(blank, v("-100")),
            ],
        );
        let got: Vec<(String, String)> = running.iter().map(|x| (shown(x.cost), shown(x.revenue))).collect();
        let want = |c: &str, r: &str| (c.to_owned(), r.to_owned());
        assert_eq!(
            got,
            [
                want("10.1", "Blank"),
                want("10.1", "Blank"),
                want("10.3", "500"),
                // A credit note takes invoicing down.
                want("10.3", "400"),
            ]
        );
        assert!(MonthFigures::running(MonthFigures::default(), &[]).is_empty());
    }

    #[test]
    fn finances_cross_the_reading_process_unchanged() {
        let finances = Finances {
            groups: vec![CostGroup {
                kind: GroupKind::Sheet,
                label: Some("Altaner".into()),
                lines: vec![CostLine {
                    number: Some("1".into()),
                    name: "Beton".into(),
                    labour: false,
                    figures: CostFigures::new(v("100.5"), v("120")),
                    steps: BudgetSteps {
                        sold: v("90"),
                        project: v("95"),
                        adjustment: v("5.5"),
                    },
                }],
                total: CostFigures::new(v("100.5"), SheetValue::Error),
            }],
            total: CostFigures::new(v("100.5"), v("120")),
            total_steps: BudgetSteps {
                sold: SheetValue::Error,
                ..Default::default()
            },
            income: vec![IncomeLine {
                label: "Entreprisesum".into(),
                cell: "B4".into(),
                signed: true,
                steps: BudgetSteps::default(),
                revised: v("200"),
                to_date: SheetValue::Blank,
            }],
            more_lines: 2,
            before_start: MonthFigures {
                cost: v("5"),
                revenue: SheetValue::Blank,
            },
            months: vec![PlanMonth {
                month: Some("2026-03".into()),
                label: "mar-26".into(),
                figures: MonthFigures {
                    cost: v("115"),
                    revenue: SheetValue::TooLarge,
                },
                running: MonthFigures {
                    cost: v("120"),
                    revenue: SheetValue::TooLarge,
                },
            }],
            more_months: 0,
            left_out: false,
            month_problem: false,
            unlabelled_figures: false,
            revenue_totals_disagree: false,
        };
        let plan = Plan {
            finances: finances.clone(),
            ..plan("7")
        };
        let json = serde_json::to_string(&plan).unwrap();
        assert!(json.contains(r#""kind":"sheet""#), "{json}");
        assert!(json.contains(r#""left":{"state":"amount","amount":"-19.5"}"#), "{json}");
        assert!(json.contains(r#""toDate":{"state":"error"}"#), "{json}");
        assert!(json.contains(r#""revenue":{"state":"too-large"}"#), "{json}");
        assert!(json.contains(r#""revenue":{"state":"blank"}"#), "{json}");
        let back: Plan = serde_json::from_str(&json).unwrap();
        assert_eq!(back.finances, finances);
    }

    #[test]
    fn numbers_sort_as_numbers() {
        let mut numbers = vec!["10", "2", "001", "B-7", "a-1", "1"];
        numbers.sort_by(|a, b| compare_numbers(a, b));
        assert_eq!(numbers, ["001", "1", "2", "10", "a-1", "B-7"]);
    }
}
