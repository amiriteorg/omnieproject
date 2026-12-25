//! A workbook turned into the overview's [`Plan`], in memory and without any operating-system service (ADR-0009 W1):
//! the desktop app reads each file in its own process and the web build reads it in a worker, and both get the
//! same [`Plan`] from [`plan_from_bytes`]. The Budgetark itself is found and parsed by [`crate::budgetark`].

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use omnie_core::Amount;
use omnie_core::overview::{
    BudgetSteps, CHANGE_ORDERS_SHOWN, COST_LINES_SHOWN, ChangeOrder, ChangeOrders, CostFigures, CostGroup, CostLine,
    Finances, GroupKind, IncomeLine, MONTHS_SHOWN, MonthFigures, PROBLEMS_SHOWN, Plan, PlanMonth, PlanProblem,
    Reconciliation, SheetValue, UNSIGNED_SHOWN, Unknown, UnsignedChange, UnsignedChanges,
};
use omnie_core::sheets::{HoursPlan, Offer, PaymentPlan};
use serde::{Deserialize, Serialize};

use crate::budgetark::{
    BudgetarkProject, ColumnRole, ExceptionCode, FoundBudgetark, GroupKey, Line, ParseOptions, Severity, find_budgetark,
};
use crate::template::{Companions, find_companions};
use crate::{ReadError, Workbook, limits, open};

/// Why a file in the folder isn't used, as a code the webview translates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FileCode {
    FolderUnreadable,
    TooManyFiles,
    TooLarge,
    Unsupported,
    Encrypted,
    Unreadable,
    /// Reading it went past the time limit, so it was stopped.
    TookTooLong,
    NotABudgetark,
    /// Two files say they are the same project: a person decides which is right.
    DuplicateNumber,
    /// The app couldn't start the process that reads it; tried again the next time the list is read.
    ReaderNotStarted,
}

impl FileCode {
    /// Whether reading the file told what project it is, or that it is none: else its number is unknown.
    pub fn number_known(self) -> bool {
        matches!(self, FileCode::NotABudgetark | FileCode::DuplicateNumber)
    }
}

/// Budget PROJEKT's lines added up, as the web app adds them (packages/demo/src/store.ts): a blank cell is nothing;
/// a cell the import found an error or text in (in the line's own row or one merged into it), or one that isn't an
/// amount, leaves the sum unknown, never short; past 18 digits it is unknown too, as the parent couldn't read the
/// Plan back. Where every line is blank there is no figure to add, and the sum is unknown, not 0 (FIN-011).
fn project_sum<'a>(project: &BudgetarkProject, lines: impl IntoIterator<Item = &'a Line>) -> Option<Amount> {
    project_sum_why(project, lines).ok()
}

/// [`project_sum`], with why it is unknown where it is: a cell that can't be read, nothing to add, or too large.
fn project_sum_why<'a>(
    project: &BudgetarkProject,
    lines: impl IntoIterator<Item = &'a Line>,
) -> Result<Amount, Unknown> {
    let bad = BadCells::of(project);
    let col = project_column(project);
    let (mut sum, mut any) = (Amount::default(), false);
    for line in lines {
        if bad.bad(line, col) {
            return Err(Unknown::Unreadable);
        }
        let Some(text) = &line.project else { continue };
        let value = match Amount::parse(text) {
            Ok(value) => value,
            // A decimal with more digits than an amount holds, as `BadCells::value` reads it.
            Err(_)
                if text
                    .trim_start_matches('-')
                    .bytes()
                    .all(|b| b.is_ascii_digit() || b == b'.') =>
            {
                return Err(Unknown::TooLarge);
            }
            Err(_) => return Err(Unknown::Unreadable),
        };
        sum = sum.checked_add(value).map_err(|_| Unknown::TooLarge)?;
        any = true;
    }
    if !any {
        return Err(Unknown::Blank);
    }
    sum.to_contract_string().map(|_| sum).ok_or(Unknown::TooLarge)
}

/// A column by its role, as "C".
fn role_column(project: &BudgetarkProject, role: ColumnRole) -> Option<&str> {
    project
        .layout
        .columns
        .iter()
        .find(|c| c.role == role)
        .map(|c| column(&c.cell))
}

/// Budget PROJEKT's column, as "C".
fn project_column(project: &BudgetarkProject) -> Option<&str> {
    role_column(project, ColumnRole::Project)
}

/// The revised cost budget on a line: Revideret projekt, or where that cell is blank, Budget PROJEKT plus Budget reg.
/// (a blank cell beside a budget is a missing formula, not a regulation to zero), as the web app reads it
/// (packages/demo/src/store.ts). A cell that holds an error isn't a blank one: in Revideret projekt the budget is
/// unknown, never Budget PROJEKT standing in for it; in Budget PROJEKT or Budget reg. it is unknown too, never the
/// other part alone. One reading for Økonomi's lines and for the key figure from Omkostninger i alt.
fn revised_value(bad: &BadCells, project: &BudgetarkProject, line: &Line) -> SheetValue {
    match bad.value(line, line.revised.as_ref(), role_column(project, ColumnRole::Revised)) {
        SheetValue::Blank => bad
            .value(line, line.project.as_ref(), role_column(project, ColumnRole::Project))
            .plus(bad.value(
                line,
                line.adjustment.as_ref(),
                role_column(project, ColumnRole::Adjustment),
            )),
        revised => revised,
    }
}

/// A figure from the sheet for the Plan, and where it is unknown, why.
fn with_why(value: SheetValue) -> (Option<Amount>, Unknown) {
    match value {
        SheetValue::Amount { amount } => (Some(amount), Unknown::Blank),
        SheetValue::Blank => (None, Unknown::Blank),
        SheetValue::Error => (None, Unknown::Unreadable),
        SheetValue::TooLarge => (None, Unknown::TooLarge),
    }
}

/// Approved revenue (FIN-007): the contract and its signed changes in Budget PROJEKT. A change the sheet marks
/// unsigned is undecided, not approved scope, though the sheet's own Indtægter i alt counts it.
fn approved_revenue(project: &BudgetarkProject) -> Result<Amount, Unknown> {
    // A change whose only figure is an error isn't among the changes (the import keeps a row with a value), so the
    // lines alone would come out short: an error in a revenue row that is none of them leaves the sum unknown. A row
    // without a label isn't read at all, so its error shows only in Indtægter i alt: an error there does too.
    let (bad, col) = (BadCells::of(project), project_column(project));
    if revenue_unknowable(project) {
        return Err(Unknown::TotalsDisagree);
    }
    if bad.outside_the_revenue_lines(project, col)
        || bad.bad(&project.revenue_total, col)
        || revenue_mismatch(project).is_some()
    {
        return Err(Unknown::Unreadable);
    }
    let sum = project_sum_why(
        project,
        std::iter::once(&project.contract).chain(project.changes.iter().filter(|c| c.signed).map(|c| &c.line)),
    )?;
    // Known only where Budget PROJEKT's lines were checked against Indtægter i alt and add up, as the register's totals
    // are (FIN-011): a line that isn't a figure, signed or not, or a blank total, leaves nothing to check them by, and a
    // subtotal read as a change would be counted (the reviews of #56). Blank and too large say so first, above.
    let total = &project.revenue_total;
    if total_ambiguous(project) {
        return Err(Unknown::Unreadable);
    }
    match project_reconciliation(&bad, project) {
        // A total past 18 digits is too large, as Solgt's own sum says it, not a cell that can't be read.
        Some(Reconciliation::CellUnreadable)
            if bad.value(total, total.project.as_ref(), col) == SheetValue::TooLarge =>
        {
            Err(Unknown::TooLarge)
        }
        Some(
            Reconciliation::Mismatch
            | Reconciliation::CellUnreadable
            | Reconciliation::TotalBlank
            | Reconciliation::AmbiguousTotal,
        ) => Err(Unknown::Unreadable),
        Some(Reconciliation::Reconciled) | None => Ok(sum),
    }
}

/// Whether a row among the costs reads as Indtægter i alt too: then which is the total can't be told, and nothing is
/// checked against one chosen silently (the second review of #57).
fn total_ambiguous(project: &BudgetarkProject) -> bool {
    project
        .exceptions
        .iter()
        .any(|e| e.code == ExceptionCode::AmbiguousRevenueTotal)
}

/// Whether another row read as Indtægter i alt differs from the one taken as the total in any figure column (Budget
/// SALG, Budget PROJEKT, Budget reg., Revideret projekt, Indt. til dato, Før opstart, a month). Then which is the total
/// can't be told, so every revenue figure is unknown: Solgt, Indt. til dato, Før opstart's and the months' revenue, and
/// the register's totals, never one row's taken (the fourth review of #57). Rows that agree in every column leave them
/// known.
fn totals_disagree(project: &BudgetarkProject) -> bool {
    let total = &project.revenue_total;
    project.revenue_totals_also.iter().any(|other| {
        other.sold != total.sold
            || other.project != total.project
            || other.adjustment != total.adjustment
            || other.revised != total.revised
            || other.to_date != total.to_date
            || other.before_start != total.before_start
            || other.months != total.months
    })
}

/// Whether a revenue line (the contract's or a change order's) lies between two rows read as Indtægter i alt. Where those
/// rows agree, the lines between can only cancel out, so they are no change orders: what was taken as the total can't be
/// trusted (the fifth review of #57, its A2 and A2u). Where they disagree, [`totals_disagree`] says so already.
fn lines_between_totals(project: &BudgetarkProject) -> bool {
    let rows: Vec<u32> = std::iter::once(&project.revenue_total)
        .chain(&project.revenue_totals_also)
        .filter_map(|l| row_of(&l.cell))
        .collect();
    let (Some(&first), Some(&last)) = (rows.iter().min(), rows.iter().max()) else {
        return false;
    };
    std::iter::once(&project.contract)
        .chain(project.changes.iter().map(|c| &c.line))
        .filter_map(|l| row_of(&l.cell))
        .any(|r| r > first && r < last)
}

/// Whether the sheet's revenue figures rest on a total that can't be trusted: two rows read as Indtægter i alt that
/// disagree, or lines between two that agree. Then Solgt, Indt. til dato, Før opstart's and the months' revenue and the
/// register's totals are unknown.
fn revenue_unknowable(project: &BudgetarkProject) -> bool {
    totals_disagree(project) || lines_between_totals(project)
}

/// How Budget PROJEKT's revenue lines, the contract's and every change order's, stand against Indtægter i alt's own, as
/// [`column_check`] reads a column: `None` where no line has a figure in it.
fn project_reconciliation(bad: &BadCells, project: &BudgetarkProject) -> Option<Reconciliation> {
    let lines: Vec<&Line> = std::iter::once(&project.contract)
        .chain(project.changes.iter().map(|c| &c.line))
        .collect();
    column_check(bad, project_column(project), &lines, &project.revenue_total, |l| {
        l.project.clone()
    })
}

/// Indtægter i alt blank in Budget PROJEKT while its lines have figures: nothing to check them by, so Solgt is unknown,
/// and this is what to fix.
fn revenue_total_blank(project: &BudgetarkProject) -> Option<PlanProblem> {
    (project_reconciliation(&BadCells::of(project), project) == Some(Reconciliation::TotalBlank)).then(|| PlanProblem {
        code: "total-blank".into(),
        cell: Some(project.revenue_total.cell.clone()),
        params: BTreeMap::from([
            ("what".to_owned(), "revenue".to_owned()),
            ("field".to_owned(), "project".to_owned()),
        ]),
    })
}

/// The changes the sheet marks unsigned that have a figure in Budget PROJEKT, which approved revenue leaves out: a
/// blank or 0 leaves nothing out; a cell the import found an error or text in counts, its amount unknown.
fn unsigned_changes(project: &BudgetarkProject) -> UnsignedChanges {
    let (bad, col) = (BadCells::of(project), project_column(project));
    let left_out: Vec<&Line> = project
        .changes
        .iter()
        .filter(|c| !c.signed)
        .map(|c| &c.line)
        .filter(|l| {
            bad.bad(l, col)
                || l.project
                    .as_deref()
                    .is_some_and(|text| Amount::parse(text).map_or(true, |a| !a.is_zero()))
        })
        .collect();
    UnsignedChanges {
        count: left_out.len(),
        revenue: project_sum(project, left_out.iter().copied()),
        changes: left_out
            .iter()
            .take(UNSIGNED_SHOWN)
            .map(|l| UnsignedChange {
                label: cut(&l.label, NAME_CHARS),
                revenue: project_sum(project, [*l]),
                cell: l.cell.clone(),
            })
            .collect(),
    }
}

/// Every change order in the revenue section, signed or not, for the register of change orders: its amount as the
/// revised budget reads it ([`revised_value`]) and its Indt. til dato, each an error where the import found one. The
/// import keeps no line whose every figure is blank or 0 (the template's "Aftaleseddel Nr. 03 SKAL VÆRE
/// UNDERSKREVET."), so none of those is among them.
fn change_orders(project: &BudgetarkProject) -> ChangeOrders {
    let bad = BadCells::of(project);
    let to_date_col = role_column(project, ColumnRole::ToDate);
    let all: Vec<ChangeOrder> = project
        .changes
        .iter()
        .map(|c| ChangeOrder {
            label: cut(&c.line.label, NAME_CHARS),
            cell: c.line.cell.clone(),
            signed: c.signed,
            amount: revised_value(&bad, project, &c.line),
            to_date: bad.value(&c.line, c.line.to_date.as_ref(), to_date_col),
        })
        .collect();
    let rows_unread = [
        ColumnRole::Project,
        ColumnRole::Adjustment,
        ColumnRole::Revised,
        ColumnRole::ToDate,
    ]
    .into_iter()
    .any(|role| bad.outside_the_revenue_lines(project, role_column(project, role)));
    ChangeOrders {
        more: all.len().saturating_sub(CHANGE_ORDERS_SHOWN),
        items: all.into_iter().take(CHANGE_ORDERS_SHOWN).collect(),
        rows_unread,
        reconciliation: Some(reconcile(&bad, project)),
    }
}

/// How the revenue lines stand against Indtægter i alt, for the register's totals. Each column the amounts it shows rest
/// on ([`revised_value`]: Revideret projekt, or Budget PROJEKT plus Budget reg. where it is blank) is checked as the sheet
/// sums it, a blank cell counting as nothing as a SUM in Excel does, the contract's line and every change order's against
/// the total's: so a change order shown as Budget PROJEKT plus Budget reg. is checked in those columns, where the sheet
/// counts it. A column with no figure on any of those lines isn't in use, and checks nothing. One in use that can't be
/// checked (the total blank, or a cell that isn't a figure) leaves the sheet unreconciled, never taken as adding up.
/// So does a total that is ambiguous: a row among the costs read as Indtægter i alt too ([`total_ambiguous`]), or another
/// such row that differs from the total in any figure column ([`totals_disagree`]); then
/// which row is the total can't be told. Solgt keeps its own checks ([`revenue_mismatch`], [`project_reconciliation`]).
fn reconcile(bad: &BadCells, project: &BudgetarkProject) -> Reconciliation {
    if total_ambiguous(project) || revenue_unknowable(project) {
        return Reconciliation::AmbiguousTotal;
    }
    let lines: Vec<&Line> = std::iter::once(&project.contract)
        .chain(project.changes.iter().map(|c| &c.line))
        .collect();
    let checks = [ColumnRole::Project, ColumnRole::Adjustment, ColumnRole::Revised].map(|role| {
        let field = |l: &Line| match role {
            ColumnRole::Adjustment => l.adjustment.clone(),
            ColumnRole::Revised => l.revised.clone(),
            _ => l.project.clone(),
        };
        column_check(bad, role_column(project, role), &lines, &project.revenue_total, field)
    });
    [
        Reconciliation::Mismatch,
        Reconciliation::CellUnreadable,
        Reconciliation::TotalBlank,
    ]
    .into_iter()
    .find(|worst| checks.contains(&Some(*worst)))
    .unwrap_or(Reconciliation::Reconciled)
}

/// One column's lines against its total, as [`reconcile`] checks them: `None` where the column isn't in use, else how
/// it stands. Each cell is rounded to the øre as it is read, so the lines may differ from the total by half an øre each,
/// and one more, as [`project_mismatch`] allows.
fn column_check(
    bad: &BadCells,
    col: Option<&str>,
    lines: &[&Line],
    total: &Line,
    field: impl Fn(&Line) -> Option<String>,
) -> Option<Reconciliation> {
    let col = col?;
    let read = |l: &Line| -> Result<Option<Amount>, ()> {
        if bad.bad(l, Some(col)) {
            return Err(());
        }
        field(l).map(|text| Amount::parse(&text).map_err(|_| ())).transpose()
    };
    let mut sum = Amount::default();
    let mut used = false;
    for line in lines {
        match read(line) {
            Err(()) => return Some(Reconciliation::CellUnreadable),
            Ok(Some(value)) => {
                used = true;
                let Ok(next) = sum.checked_add(value) else {
                    return Some(Reconciliation::CellUnreadable);
                };
                sum = next;
            }
            Ok(None) => {}
        }
    }
    let total = match read(total) {
        Err(()) => return Some(Reconciliation::CellUnreadable),
        Ok(None) if !used => return None,
        Ok(None) => return Some(Reconciliation::TotalBlank),
        Ok(Some(total)) => total,
    };
    let Ok(gap) = sum.checked_sub(total) else {
        return Some(Reconciliation::CellUnreadable);
    };
    let gap = if gap.is_negative() {
        gap.checked_neg().unwrap_or(gap)
    } else {
        gap
    };
    let ore = lines.len().div_ceil(2) + 1;
    let limit = Amount::parse(&format!("{}.{:02}", ore / 100, ore % 100)).unwrap_or_default();
    Some(if gap > limit {
        Reconciliation::Mismatch
    } else {
        Reconciliation::Reconciled
    })
}

/// The cost budget as Budget PROJEKT holds it: its categories added up, as the web app adds them, on the same basis
/// as approved revenue. As there, an error in a row among the cost lines that is none of them (a dropped line), or in
/// Omkostninger i alt (where a row without a label shows its error), leaves it unknown, never short.
fn project_cost_budget(project: &BudgetarkProject) -> Option<Amount> {
    let (bad, col) = (BadCells::of(project), project_column(project));
    if bad.outside_the_lines(project, col) || bad.bad(&project.cost_total, col) || cost_mismatch(project).is_some() {
        return None;
    }
    project_sum(project, project.categories.iter().map(|c| &c.line))
}

/// Where Budget PROJEKT's lines don't add up to the sheet's own total, beyond the rounding the import allows (half an
/// øre a line, and one more): the problem to show, with both figures. A row the import doesn't read (one without a
/// label) still counts in the total, so the lines can't stand for the sheet's figure there, short or over. A blank
/// total, or a line or total that isn't an amount, checks nothing: the import reads an error or text as blank, so
/// the sum would be off by that cell, and the cell is the problem to show (error-cells), not the total.
fn project_mismatch(project: &BudgetarkProject, what: &str, lines: &[&Line], total: &Line) -> Option<PlanProblem> {
    let (bad, col) = (BadCells::of(project), project_column(project));
    if bad.bad(total, col) || lines.iter().any(|l| bad.bad(l, col)) {
        return None;
    }
    let total_amount = Amount::parse(total.project.as_deref()?).ok()?;
    let sum = lines
        .iter()
        .try_fold(Amount::default(), |sum, l| match l.project.as_deref() {
            None => Some(sum),
            Some(text) => sum.checked_add(Amount::parse(text).ok()?).ok(),
        })?;
    let gap = sum.checked_sub(total_amount).ok()?;
    let gap = if gap.is_negative() {
        gap.checked_neg().ok()?
    } else {
        gap
    };
    let ore = lines.len().div_ceil(2) + 1;
    let limit = Amount::parse(&format!("{}.{:02}", ore / 100, ore % 100)).ok()?;
    (gap > limit).then(|| PlanProblem {
        code: "total-mismatch".into(),
        cell: Some(total.cell.clone()),
        params: BTreeMap::from([
            ("what".to_owned(), what.to_owned()),
            ("field".to_owned(), "project".to_owned()),
            ("sum".to_owned(), sum.to_string()),
            ("total".to_owned(), total_amount.to_string()),
        ]),
    })
}

/// Indtægter i alt against the contract and every change, signed or not: the sheet's total counts them all.
fn revenue_mismatch(project: &BudgetarkProject) -> Option<PlanProblem> {
    let lines: Vec<&Line> = std::iter::once(&project.contract)
        .chain(project.changes.iter().map(|c| &c.line))
        .collect();
    project_mismatch(project, "revenue", &lines, &project.revenue_total)
}

/// Omkostninger i alt against the cost categories.
fn cost_mismatch(project: &BudgetarkProject) -> Option<PlanProblem> {
    let lines: Vec<&Line> = project.categories.iter().map(|c| &c.line).collect();
    project_mismatch(project, "costs", &lines, &project.cost_total)
}

/// What the list needs from a Budgetark: approved revenue, the cost budget (revised, see [`revised_value`]) and the
/// sheet's own figures to date.
pub fn to_plan(file: &str, project: &BudgetarkProject) -> Plan {
    let costs = &project.cost_total;
    let errors = project.exceptions.iter().filter(|e| e.severity == Severity::Error);
    let revenue = approved_revenue(project);
    let bad = BadCells::of(project);
    let to_date = role_column(project, ColumnRole::ToDate);
    let (cost_budget, cost_budget_unknown) = with_why(revised_value(&bad, project, costs));
    let (cost_to_date, cost_to_date_unknown) = with_why(bad.value(costs, costs.to_date.as_ref(), to_date));
    let invoiced = &project.revenue_total;
    let (invoiced_to_date, invoiced_to_date_unknown) = if revenue_unknowable(project) {
        (None, Unknown::TotalsDisagree)
    } else {
        with_why(bad.value(invoiced, invoiced.to_date.as_ref(), to_date))
    };
    // Budget PROJEKT's lines that don't add up to the sheet's total leave revenue or cost unknown; said first, as
    // they are why a headline figure is a dash.
    let mismatches: Vec<PlanProblem> = [
        revenue_mismatch(project),
        revenue_total_blank(project),
        cost_mismatch(project),
    ]
    .into_iter()
    .flatten()
    .collect();
    let plan = Plan {
        // A sheet's title has no length limit; the reading process's answer has.
        number: cut(&project.number, PROJECT_NUMBER_CHARS),
        name: cut(&project.name, QUOTED_CHARS),
        file: file.to_owned(),
        revenue: revenue.ok(),
        revenue_unknown: revenue.err().unwrap_or_default(),
        cost_budget,
        cost_budget_unknown,
        cost_budget_project: project_cost_budget(project),
        unsigned: unsigned_changes(project),
        cost_to_date,
        cost_to_date_unknown,
        invoiced_to_date,
        invoiced_to_date_unknown,
        needs_attention: errors.clone().next().is_some() || !mismatches.is_empty(),
        problems: mismatches
            .iter()
            .cloned()
            .chain(errors.clone().map(|e| {
                PlanProblem {
                    code: serde_json::to_value(e.code)
                        .ok()
                        .and_then(|v| v.as_str().map(str::to_owned))
                        .unwrap_or_default(),
                    cell: e.cell.clone(),
                    params: e.params.iter().map(|(k, v)| (k.clone(), shortened(v))).collect(),
                }
            }))
            .take(PROBLEMS_SHOWN)
            .collect(),
        more_problems: (errors.count() + mismatches.len()).saturating_sub(PROBLEMS_SHOWN),
        finances: finances(project),
        payment_plan: None,
        hours: None,
        offer: None,
        change_orders: Some(change_orders(project)),
    };
    fit(plan, PLAN_BYTES)
}

/// How long a payment plan's or an hours task's label may be, and an invoice's date as the sheet writes it.
const ROW_LABEL_CHARS: usize = 120;
const DATE_CHARS: usize = 24;
const SHEET_NAME_CHARS: usize = 40;

/// The texts of a payment plan, cut as the Plan's other texts are.
fn tidy_payment_plan(mut plan: PaymentPlan) -> PaymentPlan {
    plan.sheet = cut(&plan.sheet, SHEET_NAME_CHARS);
    if let Some(problem) = plan.problem.as_mut() {
        problem.params.values_mut().for_each(|v| *v = shortened(v));
    }
    if let Some(contract) = plan.contract.as_mut() {
        contract.label = cut(&contract.label, ROW_LABEL_CHARS);
    }
    for item in &mut plan.items {
        item.label = cut(&item.label, ROW_LABEL_CHARS);
        if let Some(invoice) = item.invoice.as_mut() {
            invoice.date = invoice.date.as_deref().map(|d| cut(d, DATE_CHARS));
            invoice.number = invoice.number.as_deref().map(|n| cut(n, NUMBER_CHARS));
        }
    }
    plan.notes.iter_mut().for_each(|n| *n = shortened(n));
    plan.also.truncate(NAMED_SHEETS);
    plan.also.iter_mut().for_each(|n| *n = cut(n, SHEET_NAME_CHARS));
    plan.unreadable.truncate(PROBLEMS_SHOWN);
    plan.unreadable.iter_mut().for_each(|c| *c = cut(c, NUMBER_CHARS));
    plan
}

/// How many other sheets with the name a Plan names (the workbook's sheets are tried up to `MAX_TRIED`).
const NAMED_SHEETS: usize = 5;

/// The texts of the hours, cut as the Plan's other texts are.
fn tidy_hours(mut hours: HoursPlan) -> HoursPlan {
    hours.sheet = cut(&hours.sheet, SHEET_NAME_CHARS);
    if let Some(problem) = hours.problem.as_mut() {
        problem.params.values_mut().for_each(|v| *v = shortened(v));
    }
    for section in &mut hours.sections {
        section.label = section.label.as_deref().map(|l| cut(l, ROW_LABEL_CHARS));
        for task in &mut section.tasks {
            task.label = cut(&task.label, ROW_LABEL_CHARS);
            task.warning = task.warning.as_deref().map(|w| cut(w, ROW_LABEL_CHARS));
        }
    }
    hours.unreadable.truncate(PROBLEMS_SHOWN);
    hours.unreadable.iter_mut().for_each(|c| *c = cut(c, NUMBER_CHARS));
    hours.also.truncate(NAMED_SHEETS);
    hours.also.iter_mut().for_each(|n| *n = cut(n, SHEET_NAME_CHARS));
    hours
}

/// How long one of an offer's terms may be: a sentence or two.
const TERM_CHARS: usize = 400;

/// The texts of an offer, cut as the Plan's other texts are.
fn tidy_offer(mut offer: Offer) -> Offer {
    offer.sheet = cut(&offer.sheet, SHEET_NAME_CHARS);
    if let Some(problem) = offer.problem.as_mut() {
        problem.params.values_mut().for_each(|v| *v = shortened(v));
    }
    offer.number = offer.number.as_deref().map(|n| cut(n, NUMBER_CHARS));
    offer.date = offer.date.as_deref().map(|d| cut(d, DATE_CHARS));
    for line in &mut offer.lines {
        line.label = cut(&line.label, ROW_LABEL_CHARS);
        line.detail = line.detail.as_deref().map(|d| cut(d, ROW_LABEL_CHARS));
    }
    for step in &mut offer.schedule {
        step.label = cut(&step.label, ROW_LABEL_CHARS);
        step.duration = cut(&step.duration, LABEL_CHARS);
    }
    for option in &mut offer.options {
        option.group = option.group.as_deref().map(|g| cut(g, ROW_LABEL_CHARS));
        option.label = cut(&option.label, ROW_LABEL_CHARS);
    }
    offer.terms.iter_mut().for_each(|t| *t = cut(t, TERM_CHARS));
    if let Some(calculation) = offer.calculation.as_mut() {
        calculation.sheet = cut(&calculation.sheet, SHEET_NAME_CHARS);
    }
    offer.also.truncate(NAMED_SHEETS);
    offer.also.iter_mut().for_each(|n| *n = cut(n, SHEET_NAME_CHARS));
    offer
}

/// The Plan with the workbook's payment plan and hours, fitted to the reading process's answer again.
pub fn with_companions(plan: Plan, companions: Companions) -> Plan {
    let plan = Plan {
        payment_plan: companions.payment_plan.map(tidy_payment_plan),
        hours: companions.hours.map(tidy_hours),
        offer: companions.offer.map(tidy_offer),
        ..plan
    };
    fit(plan, PLAN_BYTES)
}

/// The Plan, or past `max` bytes as JSON, the Plan without its hours by section, then without its offer's lines,
/// schedule, options and terms, then without its lines and months,
/// then without its payment plan's rows and notes, then without its change orders by name, and should that still be
/// too large, without its problems too (their counts stay). The caps below bound the text, but a sheet can fill
/// every one with the widest characters there are; the rest of it is still read.
fn fit(mut plan: Plan, max: usize) -> Plan {
    let too_large = |plan: &Plan| serde_json::to_vec(plan).map_or(true, |json| json.len() > max);
    // The hours budget by section goes first: the least of what the page shows. Its figures stay.
    if too_large(&plan)
        && let Some(hours) = plan.hours.as_mut()
        && !hours.sections.is_empty()
    {
        hours.sections.clear();
        hours.left_out = true;
    }
    // Then the offer's lines, schedule, options and terms; its totals and calculation stay.
    if too_large(&plan)
        && let Some(offer) = plan.offer.as_mut()
        && !(offer.lines.is_empty() && offer.schedule.is_empty() && offer.options.is_empty() && offer.terms.is_empty())
    {
        offer.more_lines = offer.more_lines.saturating_add(offer.lines.len());
        offer.more_options = offer.more_options.saturating_add(offer.options.len());
        offer.more_terms = offer.more_terms.saturating_add(offer.terms.len());
        offer.lines.clear();
        offer.schedule.clear();
        offer.options.clear();
        offer.terms.clear();
        offer.left_out = true;
    }
    if too_large(&plan) {
        plan.finances = Finances {
            left_out: true,
            ..Finances::default()
        };
    }
    // Then the payment plan's rows and notes; its totals stay.
    if too_large(&plan)
        && let Some(payments) = plan.payment_plan.as_mut()
        && !(payments.items.is_empty() && payments.notes.is_empty())
    {
        payments.more_items = payments.more_items.saturating_add(payments.items.len());
        payments.more_notes = payments.more_notes.saturating_add(payments.notes.len());
        payments.items.clear();
        payments.notes.clear();
        payments.left_out = true;
    }
    // Then the change orders by name; how many stays, and the register says it can't count them.
    if too_large(&plan)
        && let Some(changes) = plan.change_orders.as_mut()
        && !changes.items.is_empty()
    {
        changes.more = changes.more.saturating_add(changes.items.len());
        changes.items.clear();
    }
    if too_large(&plan) {
        plan.more_problems = plan.more_problems.saturating_add(plan.problems.len());
        plan.problems.clear();
    }
    plan
}

/// How large a Plan may be before its lines and months are left out: well under the reading process's cap
/// (`isolated::MAX_OUTPUT`, 256 KiB).
const PLAN_BYTES: usize = 192 * 1024;

/// A cell reference's column: "AB12" is "AB".
fn column(cell: &str) -> &str {
    cell.trim_end_matches(|c: char| c.is_ascii_digit())
}

/// A cell reference's row: "AB12" is 12.
fn row_of(cell: &str) -> Option<u32> {
    cell.trim_start_matches(|c: char| c.is_ascii_alphabetic()).parse().ok()
}

/// The cells that hold an error or text where an amount belongs, as the import reports them (`error-cells`, one
/// per row, at the row's label cell): by that label cell, the columns of the bad cells. And the rows the import
/// merged into one line (`merged-lines`, at the line's own label cell), so an error in any of them is the
/// line's.
struct BadCells<'a> {
    rows: HashMap<&'a str, HashSet<&'a str>>,
    merged: HashMap<&'a str, Vec<&'a str>>,
    /// Rows whose figures nothing here adds up, by label as the import matches them: the "Eksterne omkostninger"
    /// total, which the import drops when all its figures are zero.
    not_added: HashSet<&'a str>,
}

impl<'a> BadCells<'a> {
    fn of(project: &'a BudgetarkProject) -> BadCells<'a> {
        let mut rows: HashMap<&str, HashSet<&str>> = HashMap::new();
        let mut merged: HashMap<&str, Vec<&str>> = HashMap::new();
        let mut not_added = HashSet::new();
        for e in &project.exceptions {
            let (Some(at), Some(cells)) = (e.cell.as_deref(), e.params.get("cells")) else {
                continue;
            };
            match e.code {
                // The import only notes (Info) the errors it knows don't matter: every "Timesats" row, whose rate is
                // worked out from hours and cost and not used.
                ExceptionCode::ErrorCells if e.severity == Severity::Error => {
                    rows.entry(at).or_default().extend(cells.split(", ").map(column));
                    if e.params
                        .get("label")
                        .is_some_and(|l| l.to_lowercase() == "eksterne omkostninger")
                    {
                        not_added.insert(at);
                    }
                }
                ExceptionCode::MergedLines => merged.entry(at).or_default().extend(cells.split(", ")),
                _ => {}
            }
        }
        BadCells {
            rows,
            merged,
            not_added,
        }
    }

    /// Whether a line's cell in `col` holds an error, in any of the rows merged into it.
    fn bad(&self, line: &Line, col: Option<&str>) -> bool {
        let Some(col) = col else { return false };
        let own = [line.cell.as_str()];
        let rows = self.merged.get(line.cell.as_str()).map_or(&own[..], Vec::as_slice);
        rows.iter()
            .any(|row| self.rows.get(row).is_some_and(|bad| bad.contains(col)))
    }

    /// A line's figure in a column: an error where the import found an error or text there (a merged line's
    /// sum leaves such a row out, so its amount is wrong too); else its amount, too large past 18 digits; else
    /// blank.
    fn value(&self, line: &Line, raw: Option<&String>, col: Option<&str>) -> SheetValue {
        if self.bad(line, col) {
            return SheetValue::Error;
        }
        match raw.map(|text| (text, Amount::parse(text))) {
            Some((_, Ok(amount))) => SheetValue::of(amount),
            // A decimal the parser accepted but with more digits than an amount holds.
            Some((text, Err(_)))
                if text
                    .trim_start_matches('-')
                    .bytes()
                    .all(|b| b.is_ascii_digit() || b == b'.') =>
            {
                SheetValue::TooLarge
            }
            Some(_) => SheetValue::Error,
            None => SheetValue::Blank,
        }
    }

    /// Whether a row among the cost lines (after "Indtægter i alt", before "Omkostninger i alt") holds an error in
    /// `col` though it is none of the lines: a row the import dropped for having no amounts, or one it didn't
    /// know. Then the lines' total in that column is unknown. The sheet's own subtotals, hours and hourly rate
    /// aren't added up here, so theirs don't count.
    fn outside_the_lines(&self, project: &BudgetarkProject, col: Option<&str>) -> bool {
        let Some(col) = col else { return false };
        let lines: HashSet<&str> = project
            .categories
            .iter()
            .flat_map(|c| {
                let own = c.line.cell.as_str();
                self.merged.get(own).cloned().unwrap_or_else(|| vec![own])
            })
            .chain(project.group_totals.iter().map(|g| g.line.cell.as_str()))
            .chain(project.hours.iter().chain(&project.rate).map(|l| l.cell.as_str()))
            .collect();
        let (Some(revenue), Some(costs)) = (row_of(&project.revenue_total.cell), row_of(&project.cost_total.cell))
        else {
            return false;
        };
        self.rows.iter().any(|(row, bad)| {
            bad.contains(col)
                && !lines.contains(row)
                && !self.not_added.contains(row)
                && row_of(row).is_some_and(|r| r > revenue && r < costs)
        })
    }

    /// Whether a row among the revenue lines (after the header, before "Indtægter i alt") holds an error in `col`
    /// though it is neither the contract nor a change: a change the import dropped for having no amounts, its only
    /// figure being the error. Then approved revenue is unknown in that column, as that change may be signed.
    fn outside_the_revenue_lines(&self, project: &BudgetarkProject, col: Option<&str>) -> bool {
        let Some(col) = col else { return false };
        let lines: HashSet<&str> = std::iter::once(&project.contract)
            .chain(project.changes.iter().map(|c| &c.line))
            .flat_map(|l| {
                let own = l.cell.as_str();
                self.merged.get(own).cloned().unwrap_or_else(|| vec![own])
            })
            .collect();
        let Some(revenue) = row_of(&project.revenue_total.cell) else {
            return false;
        };
        let header = u32::try_from(project.layout.header_row).unwrap_or(u32::MAX);
        self.rows.iter().any(|(row, bad)| {
            bad.contains(col) && !lines.contains(row) && row_of(row).is_some_and(|r| r > header && r < revenue)
        })
    }
}

/// The sheet's costs line by line, grouped as it groups them, and its month columns, each capped so the
/// reading process's answer stays small whatever the sheet holds. A cell holding an error makes what rests on
/// it unknown, never zero.
fn finances(project: &BudgetarkProject) -> Finances {
    let bad = BadCells::of(project);
    let col = |role: ColumnRole| role_column(project, role);
    let (project_col, adjustment_col, revised_col, to_date_col, before_col) = (
        col(ColumnRole::Project),
        col(ColumnRole::Adjustment),
        col(ColumnRole::Revised),
        col(ColumnRole::ToDate),
        col(ColumnRole::BeforeStart),
    );
    // The revised budget as [`revised_value`] reads it: Revideret projekt, or where that is blank, Budget PROJEKT
    // plus Budget reg.
    let budget = |line: &Line| revised_value(&bad, project, line);
    let figures: Vec<CostFigures> = project
        .categories
        .iter()
        .map(|c| {
            CostFigures::new(
                budget(&c.line),
                bad.value(&c.line, c.line.to_date.as_ref(), to_date_col),
            )
        })
        .collect();

    let sold_col = col(ColumnRole::Sold);
    let steps_of = |line: &Line| BudgetSteps {
        sold: bad.value(line, line.sold.as_ref(), sold_col),
        project: bad.value(line, line.project.as_ref(), project_col),
        adjustment: bad.value(line, line.adjustment.as_ref(), adjustment_col),
    };
    let steps: Vec<BudgetSteps> = project.categories.iter().map(|c| steps_of(&c.line)).collect();

    let mut groups: Vec<CostGroup> = Vec::new();
    for ((category, figures), steps) in project
        .categories
        .iter()
        .zip(&figures)
        .zip(&steps)
        .take(COST_LINES_SHOWN)
    {
        let (kind, label) = match &category.group {
            GroupKey::Sheet { label } => (GroupKind::Sheet, Some(cut(label, NAME_CHARS))),
            GroupKey::OtherExternal => (GroupKind::OtherExternal, None),
            GroupKey::Labour => (GroupKind::Labour, None),
            GroupKey::Other => (GroupKind::Other, None),
        };
        let name = if category.name.is_empty() {
            &category.line.label
        } else {
            &category.name
        };
        let line = CostLine {
            number: category.number.as_deref().map(|n| cut(n, NUMBER_CHARS)),
            name: cut(name, NAME_CHARS),
            labour: category.labour,
            figures: *figures,
            steps: *steps,
        };
        match groups.last_mut() {
            Some(group) if group.kind == kind && group.label == label => group.lines.push(line),
            _ => groups.push(CostGroup {
                kind,
                label,
                lines: vec![line],
                total: CostFigures::default(),
            }),
        }
    }
    for group in &mut groups {
        group.total = CostFigures::sum(group.lines.iter().map(|l| &l.figures));
    }

    let (costs, revenue) = (&project.cost_total, &project.revenue_total);
    // Revenue in a month, or before the start, is unknown where another row read as Indtægter i alt disagrees.
    let revenue_known = !revenue_unknowable(project);
    let in_month = |line: &Line, i: usize, cell: &str| {
        bad.value(line, line.months.get(i).and_then(Option::as_ref), Some(column(cell)))
    };
    let revenue_in = |value: SheetValue| if revenue_known { value } else { SheetValue::Error };
    let month_figures: Vec<MonthFigures> = project
        .months
        .iter()
        .take(MONTHS_SHOWN)
        .enumerate()
        .map(|(i, m)| MonthFigures {
            cost: in_month(costs, i, &m.cell),
            revenue: revenue_in(in_month(revenue, i, &m.cell)),
        })
        .collect();
    let before_start = MonthFigures {
        cost: bad.value(costs, costs.before_start.as_ref(), before_col),
        // Unknown only where the sheet has a Før opstart column: without one there is nothing before the start, and an
        // unknown there would draw a column of "?" (the fifth review of #57).
        revenue: if before_col.is_some() {
            revenue_in(bad.value(revenue, revenue.before_start.as_ref(), before_col))
        } else {
            bad.value(revenue, revenue.before_start.as_ref(), before_col)
        },
    };
    let running = MonthFigures::running(before_start, &month_figures);
    let months = project
        .months
        .iter()
        .zip(month_figures)
        .zip(running)
        .map(|((m, figures), running)| PlanMonth {
            month: m.month.clone(),
            label: cut(&m.label, LABEL_CHARS),
            figures,
            running,
        })
        .collect();
    // An error in a row among the lines that is none of them leaves their total unknown in that column.
    let mut total = CostFigures::sum(&figures);
    let budget_cols = [project_col, adjustment_col, revised_col];
    if budget_cols.iter().any(|c| bad.outside_the_lines(project, *c)) {
        total = CostFigures::new(SheetValue::Error, total.to_date);
    }
    if bad.outside_the_lines(project, to_date_col) {
        total = CostFigures::new(total.budget, SheetValue::Error);
    }
    let mut total_steps = BudgetSteps::sum(&steps);
    for (value, col) in [
        (&mut total_steps.sold, sold_col),
        (&mut total_steps.project, project_col),
        (&mut total_steps.adjustment, adjustment_col),
    ] {
        if bad.outside_the_lines(project, col) {
            *value = SheetValue::Error;
        }
    }
    let income = std::iter::once((&project.contract, true))
        .chain(
            project
                .changes
                .iter()
                .take(CHANGE_ORDERS_SHOWN)
                .map(|c| (&c.line, c.signed)),
        )
        .map(|(line, signed)| IncomeLine {
            label: cut(&line.label, NAME_CHARS),
            cell: line.cell.clone(),
            signed,
            steps: steps_of(line),
            revised: budget(line),
            to_date: bad.value(line, line.to_date.as_ref(), to_date_col),
        })
        .collect();
    Finances {
        groups,
        total,
        total_steps,
        income,
        more_lines: project.categories.len().saturating_sub(COST_LINES_SHOWN),
        before_start,
        months,
        more_months: project.months.len().saturating_sub(MONTHS_SHOWN),
        left_out: false,
        month_problem: project.exceptions.iter().any(|e| {
            e.severity == Severity::Error && matches!(e.code, ExceptionCode::MonthOrder | ExceptionCode::MonthHeader)
        }),
        unlabelled_figures: project
            .exceptions
            .iter()
            .any(|e| e.code == ExceptionCode::ValueInUnlabelledMonth),
        revenue_totals_disagree: !revenue_known,
    }
}

/// How long a quoted value, a cost line's name, its number and a month's header may be. A sheet's own text has
/// no length limit; the reading process's answer has.
const QUOTED_CHARS: usize = 200;
const PROJECT_NUMBER_CHARS: usize = 40;
const NAME_CHARS: usize = 80;
const NUMBER_CHARS: usize = 20;
const LABEL_CHARS: usize = 24;

/// A value a problem's sentence quotes, cut to 200 characters: one problem can list many cells.
fn shortened(value: &str) -> String {
    cut(value, QUOTED_CHARS)
}

/// The text without control characters (they show as nothing, and each takes six bytes in JSON; a line break or
/// tab becomes a space, so words stay apart), cut to `max` characters and an ellipsis.
fn cut(value: &str, max: usize) -> String {
    // A Windows line break is one break, not two; the line and paragraph separators are breaks too.
    let value = value.replace("\r\n", "\n");
    let mut chars = value.chars().filter_map(|c| match c {
        '\u{2028}' | '\u{2029}' => Some(' '),
        // Marks that reorder text unseen, so a name could read as something it isn't.
        // The Arabic letter mark (U+061C) reorders as the right-to-left mark does (the review of #49).
        '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' => None,
        c if c.is_whitespace() && c.is_control() => Some(' '),
        c if c.is_control() => None,
        c => Some(c),
    });
    let mut cut: String = chars.by_ref().take(max).collect();
    if chars.next().is_some() {
        cut.push('…');
    }
    cut
}

/// Opens a workbook from its bytes, as the reader's codes say a file can't be: more than [`limits::FILE_BYTES`] is
/// `too-large` before anything is read. Shared by [`plan_from_bytes`] and the sheet view (`crate::view`).
pub(crate) fn open_file(bytes: Vec<u8>, file: &str, size: u64) -> Result<Workbook, FileCode> {
    if size > limits::FILE_BYTES {
        return Err(FileCode::TooLarge);
    }
    open(bytes, file).map_err(|e| match e {
        ReadError::TooLarge(_) | ReadError::SheetTooLarge(_) => FileCode::TooLarge,
        // Not reached from the folder: it takes spreadsheets only (EXTENSIONS), and `open` reads only .csv, .tsv
        // and .txt as delimited text. Were it reached, the file wouldn't be a spreadsheet the app reads.
        ReadError::Unsupported | ReadError::NeedsDelimiter(_) => FileCode::Unsupported,
        ReadError::Encrypted => FileCode::Encrypted,
        ReadError::Corrupt(_) | ReadError::NoSuchSheet(_) => FileCode::Unreadable,
    })
}

/// Reads one Budgetark from a workbook's bytes, in this process. `size` is the file's size as the caller knows it,
/// checked against [`limits::FILE_BYTES`] before anything is read.
pub fn plan_from_bytes(bytes: Vec<u8>, file: &str, size: u64) -> Result<Plan, FileCode> {
    let mut workbook = open_file(bytes, file, size)?;
    let stem = Path::new(file).file_stem().and_then(|s| s.to_str()).unwrap_or(file);
    let options = ParseOptions {
        start_year: None,
        fallback_title: Some(stem.to_owned()),
    };
    match find_budgetark(&mut workbook, &options) {
        FoundBudgetark::Found(found) => {
            // The payment plan and the hours, from the same workbook; either may be missing or unreadable, which
            // never costs the Budgetark.
            let companions = find_companions(&mut workbook, &found.sheet.name);
            Ok(with_companions(to_plan(file, &found.project), companions))
        }
        FoundBudgetark::NotFound(not) if not.limited => Err(FileCode::TooLarge),
        FoundBudgetark::NotFound(_) => Err(FileCode::NotABudgetark),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::budgetark::{ExceptionCode, ImportException, parse_budgetark};
    use crate::{Cell, Sheet};

    fn t(text: &str) -> Option<Cell> {
        Some(Cell::text(text))
    }
    fn n(text: &str) -> Option<Cell> {
        Some(Cell::number(text))
    }

    /// The smallest sheet the Budgetark parser reads, with invented figures.
    fn sheet() -> Sheet {
        Sheet {
            name: "Forside".into(),
            hidden: false,
            date1904: false,
            rows: vec![
                vec![None, t("001 - Testvej 1")],
                vec![
                    None,
                    t("Altaner"),
                    t("Budget PROJEKT"),
                    t("Revideret projekt"),
                    t("Indt./udg. til dato"),
                ],
                vec![None, t("Indtægter")],
                vec![None, t("Entreprisesum"), n("1000"), n("1100"), n("500")],
                vec![None, t("Indtægter i alt"), n("1000"), n("1100"), n("500")],
                vec![None, t("1 - Materialer"), n("600"), n("650.25"), n("300")],
                vec![None, t("Omkostninger i alt"), n("600"), n("650.25"), n("300")],
            ],
        }
    }

    #[test]
    fn a_budgetark_gives_approved_revenue_the_revised_cost_budget_and_its_figures_to_date() {
        let project = parse_budgetark(&sheet(), &ParseOptions::default()).unwrap();
        let plan = to_plan("001 - Testvej 1.xlsx", &project);
        let s = |a: Option<Amount>| a.map(|a| a.to_string());
        assert_eq!(plan.number, "001");
        assert_eq!(plan.name, "Testvej 1");
        assert_eq!(
            s(plan.revenue).as_deref(),
            Some("1000"),
            "approved revenue is Budget PROJEKT's"
        );
        assert_eq!(
            s(plan.cost_budget).as_deref(),
            Some("650.25"),
            "the cost budget is Revideret projekt's"
        );
        // The review of #43: a margin is worked out of revenue and cost on the same basis, Budget PROJEKT.
        assert_eq!(
            s(plan.cost_budget_project).as_deref(),
            Some("600"),
            "Budget PROJEKT's cost, beside its revenue"
        );
        assert_eq!(s(plan.cost_to_date).as_deref(), Some("300"));
        assert_eq!(s(plan.invoiced_to_date).as_deref(), Some("500"));
        assert!(!plan.needs_attention);
    }

    // FIN-007: a change the sheet marks unsigned is undecided, not approved scope, though the sheet's own total
    // counts it; approved revenue is the contract and its signed changes, as the web app counts it (the re-check of
    // #43: synthetic project 805's unsigned 34,000 was in Solgt).
    #[test]
    fn approved_revenue_leaves_out_a_change_the_sheet_marks_unsigned() {
        let mut sheet = sheet();
        let unsigned = vec![
            None,
            t("Tillægsaftale nr. 2 Radiator (ikke underskrevet)"),
            n("34"),
            n("34"),
            None,
        ];
        let signed = vec![None, t("Aftaleseddel nr. 1"), n("66"), n("66"), None];
        sheet.rows.insert(4, unsigned);
        sheet.rows.insert(5, signed);
        // The sheet's own total counts both.
        sheet.rows[6] = vec![None, t("Indtægter i alt"), n("1100"), n("1200"), n("500")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert!(
            project.changes.iter().any(|c| !c.signed),
            "the premise: the import reads the change as unsigned"
        );
        let s = |a: Option<Amount>| a.map(|a| a.to_string());
        assert_eq!(s(to_plan("x.xlsx", &project).revenue).as_deref(), Some("1066"));
    }

    // What approved revenue leaves out is said beside it: the changes the sheet marks unsigned with a figure in
    // Budget PROJEKT, how many and their sum. A signed change, or an unsigned one at 0 or blank, isn't among them.
    #[test]
    fn the_unsigned_changes_approved_revenue_leaves_out_are_counted_and_added_up() {
        let mut sheet = sheet();
        let rows = [
            vec![
                None,
                t("Tillægsaftale nr. 2 (ikke underskrevet)"),
                n("34"),
                n("34"),
                None,
            ],
            vec![
                None,
                t("Tillægsaftale nr. 3 (ikke underskrevet)"),
                n("0.5"),
                n("0.5"),
                None,
            ],
            vec![
                None,
                t("Tillægsaftale nr. 4 (ikke underskrevet)"),
                n("0"),
                n("10"),
                None,
            ],
            vec![None, t("Aftaleseddel nr. 1"), n("66"), n("66"), None],
        ];
        for (i, row) in rows.into_iter().enumerate() {
            sheet.rows.insert(4 + i, row);
        }
        // The sheet's own total counts every change: 1000 + 34 + 0.5 + 0 + 66.
        sheet.rows[8][2] = n("1100.5");
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(project.changes.iter().filter(|c| !c.signed).count(), 3, "the premise");
        let plan = to_plan("x.xlsx", &project);
        assert_eq!(plan.unsigned.count, 2);
        assert_eq!(plan.unsigned.revenue.map(|a| a.to_string()).as_deref(), Some("34.5"));
        assert_eq!(plan.revenue.map(|a| a.to_string()).as_deref(), Some("1066"));
    }

    // Each one by name, so the person can chase its signature: the label as the sheet writes it, its own figure, and
    // the cell; a broken one with its figure unknown. The first 20 of them; the count is of all.
    #[test]
    fn the_unsigned_changes_are_named_each_with_its_figure_and_cell() {
        let error = || Some(Cell::Error { text: "#REF!".into() });
        let mut sheet = sheet();
        let mut rows = vec![
            vec![
                None,
                t("Tillægsaftale nr. 2 Radiator (ikke underskrevet)"),
                n("34"),
                n("34"),
                None,
            ],
            vec![
                None,
                t("Tillægsaftale nr. 3 (ikke underskrevet)"),
                error(),
                n("1"),
                None,
            ],
        ];
        for i in 0..25 {
            rows.push(vec![
                None,
                t(&format!("Tilvalg {i} (ikke underskrevet)")),
                n("1"),
                n("1"),
                None,
            ]);
        }
        for (i, row) in rows.into_iter().enumerate() {
            sheet.rows.insert(4 + i, row);
        }
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(
            project.changes.iter().filter(|c| !c.signed).count(),
            27,
            "the premise: the import reads all 27 as unsigned"
        );
        let plan = to_plan("x.xlsx", &project);
        assert_eq!(plan.unsigned.count, 27);
        assert_eq!(plan.unsigned.changes.len(), UNSIGNED_SHOWN);
        let first = &plan.unsigned.changes[0];
        assert_eq!(first.label, "Tillægsaftale nr. 2 Radiator (ikke underskrevet)");
        assert_eq!(first.revenue.map(|a| a.to_string()).as_deref(), Some("34"));
        assert_eq!(first.cell, "B5");
        assert_eq!(
            plan.unsigned.changes[1].revenue, None,
            "a broken figure is unknown, never 0"
        );
        assert_eq!(plan.unsigned.changes[2].label, "Tilvalg 0 (ikke underskrevet)");
    }

    // The register of change orders: every change in the revenue section, signed or not, by its own words and cell,
    // its amount (Revideret projekt, or Budget PROJEKT where that is blank) and its Indt. til dato; the template's
    // empty line, every figure 0, is none.
    #[test]
    fn every_change_order_is_carried_with_its_amount_and_its_figure_to_date() {
        let mut sheet = sheet();
        let rows = [
            vec![None, t("Tillægsaftale nr. 1 Ekstra dør"), n("34"), n("36"), n("36")],
            vec![
                None,
                t("Tillægsaftale nr. 2 (ikke underskrevet)"),
                n("10"),
                None,
                n("0"),
            ],
            vec![
                None,
                t("Aftaleseddel Nr. 03 SKAL VÆRE UNDERSKREVET."),
                n("0"),
                n("0"),
                n("0"),
            ],
            vec![None, t("Tilvalg 1 Ekstra lys"), n("5"), n("5"), None],
        ];
        for (i, row) in rows.into_iter().enumerate() {
            sheet.rows.insert(4 + i, row);
        }
        // Revideret projekt's total counts Tillæg 2's blank as 0, as a SUM in Excel does.
        sheet.rows[8] = vec![None, t("Indtægter i alt"), n("1049"), n("1141"), n("536")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(
            project.changes.len(),
            3,
            "the premise: the import keeps no line for the empty one"
        );
        let changes = to_plan("x.xlsx", &project).change_orders.unwrap();
        let v = |x: &str| SheetValue::of(Amount::parse(x).unwrap());
        let seen: Vec<(&str, &str, bool, SheetValue, SheetValue)> = changes
            .items
            .iter()
            .map(|c| (c.label.as_str(), c.cell.as_str(), c.signed, c.amount, c.to_date))
            .collect();
        assert_eq!(
            seen,
            [
                ("Tillægsaftale nr. 1 Ekstra dør", "B5", true, v("36"), v("36")),
                // Revideret projekt blank: Budget PROJEKT (with Budget reg., which this sheet hasn't).
                ("Tillægsaftale nr. 2 (ikke underskrevet)", "B6", false, v("10"), v("0")),
                // A blank Indt. til dato is blank, never 0.
                ("Tilvalg 1 Ekstra lys", "B8", true, v("5"), SheetValue::Blank),
            ]
        );
        assert_eq!(
            (changes.more, changes.rows_unread, reconciled(&changes)),
            (0, false, true)
        );
    }

    // A cell holding an error is unknown, never 0; and an error in a revenue row the import didn't read as a line
    // (one with no other figure) says the list may be short.
    #[test]
    fn a_change_orders_error_is_unknown_and_a_row_not_read_is_said() {
        let error = || Some(Cell::Error { text: "#REF!".into() });
        let mut sheet = sheet();
        sheet
            .rows
            .insert(4, vec![None, t("Tillægsaftale nr. 1"), n("34"), n("34"), error()]);
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let changes = to_plan("x.xlsx", &project).change_orders.unwrap();
        assert_eq!(changes.items[0].to_date, SheetValue::Error);
        assert!(!changes.rows_unread);

        let mut sheet = super::tests::sheet();
        sheet
            .rows
            .insert(4, vec![None, t("Tillægsaftale nr. 1"), error(), None, None]);
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert!(
            project.changes.is_empty(),
            "the premise: the import keeps no line for it"
        );
        let changes = to_plan("x.xlsx", &project).change_orders.unwrap();
        assert!(changes.items.is_empty());
        assert!(changes.rows_unread, "the list may be short, and says so");
    }

    // The review of #56: lines that don't add up to Indtægter i alt can't be listed as the change orders. A subtotal read as
    // a change counts twice; a row without a label isn't read at all. Either leaves what they add up to unknown, never
    // too much or short. Checked in Budget PROJEKT (as Solgt is) and in the amounts the register shows (Revideret projekt,
    // or Budget PROJEKT plus Budget reg. where that is blank), each against the total's own.
    #[test]
    fn a_subtotal_read_as_a_change_order_leaves_them_unreconciled() {
        let mut sheet = sheet();
        let rows = [
            vec![None, t("Tillæg 1"), n("10"), n("10"), None],
            vec![None, t("Tillæg 2"), n("20"), n("20"), None],
            vec![None, t("Tillæg i alt"), n("30"), n("30"), None],
        ];
        for (i, row) in rows.into_iter().enumerate() {
            sheet.rows.insert(4 + i, row);
        }
        sheet.rows[7] = vec![None, t("Indtægter i alt"), n("1030"), n("1130"), n("500")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(
            project.changes.len(),
            3,
            "the premise: the subtotal is read as a change"
        );
        let changes = to_plan("x.xlsx", &project).change_orders.unwrap();
        assert_eq!(
            changes.reconciliation,
            Some(Reconciliation::Mismatch),
            "60 listed against the sheet's 30"
        );
    }

    #[test]
    fn a_revenue_row_without_a_label_leaves_them_unreconciled() {
        let mut sheet = sheet();
        sheet.rows.insert(4, vec![None, t("Tillæg 1"), n("10"), n("10"), None]);
        sheet.rows.insert(5, vec![None, None, n("40"), n("40"), None]);
        sheet.rows[6] = vec![None, t("Indtægter i alt"), n("1050"), n("1150"), n("500")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(
            project.changes.len(),
            1,
            "the premise: the row without a label isn't read"
        );
        let changes = to_plan("x.xlsx", &project).change_orders.unwrap();
        assert_eq!(
            changes.reconciliation,
            Some(Reconciliation::Mismatch),
            "10 listed against the sheet's 50"
        );
    }

    // Budget PROJEKT adds up, but Revideret projekt, which the register shows, doesn't.
    #[test]
    fn the_amounts_shown_not_adding_up_leaves_them_unreconciled() {
        let mut sheet = sheet();
        sheet.rows.insert(4, vec![None, t("Tillæg 1"), n("10"), n("15"), None]);
        sheet.rows[5] = vec![None, t("Indtægter i alt"), n("1010"), n("1110"), n("500")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let plan = to_plan("x.xlsx", &project);
        assert!(plan.problems.is_empty(), "the premise: Budget PROJEKT adds up");
        assert_eq!(
            plan.change_orders.unwrap().reconciliation,
            Some(Reconciliation::Mismatch),
            "Revideret projekt: 1115 against 1110"
        );
    }

    #[test]
    fn lines_that_add_up_in_both_are_reconciled() {
        let mut sheet = sheet();
        sheet.rows.insert(4, vec![None, t("Tillæg 1"), n("10"), n("15"), None]);
        sheet.rows.insert(5, vec![None, t("Tillæg 2"), n("5"), None, None]);
        // Revideret projekt's total counts Tillæg 2's blank as 0, as a SUM in Excel does.
        sheet.rows[6] = vec![None, t("Indtægter i alt"), n("1015"), n("1115"), n("500")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let plan = to_plan("x.xlsx", &project);
        assert!(plan.problems.is_empty());
        assert!(
            reconciled(plan.change_orders.as_ref().unwrap()),
            "1100 + 15 + nothing is 1115; 1000 + 10 + 5 is 1015"
        );
    }

    /// Whether the register counts the sheet as reconciled: every column in use was checked, and adds up.
    fn reconciled(changes: &ChangeOrders) -> bool {
        changes.reconciliation == Some(Reconciliation::Reconciled)
    }

    /// The smallest sheet with Budget reg. too: label, Budget PROJEKT, Budget reg., Revideret projekt, Indt./udg. til dato.
    fn sheet_with_regulation(revenue: Vec<Vec<Option<Cell>>>, total: [Option<Cell>; 4]) -> Sheet {
        let [p, a, r, d] = total;
        let mut rows = vec![
            vec![None, t("001 - Testvej 1")],
            vec![
                None,
                t("Altaner"),
                t("Budget PROJEKT"),
                t("Budget reg."),
                t("Revideret projekt"),
                t("Indt./udg. til dato"),
            ],
            vec![None, t("Indtægter")],
            vec![None, t("Entreprisesum"), n("1000"), None, n("1000"), n("500")],
        ];
        rows.extend(revenue);
        rows.push(vec![None, t("Indtægter i alt"), p, a, r, d]);
        rows.push(vec![None, t("1 - Materialer"), n("600"), None, n("600"), n("300")]);
        rows.push(vec![None, t("Omkostninger i alt"), n("600"), None, n("600"), n("300")]);
        Sheet {
            name: "Forside".into(),
            hidden: false,
            date1904: false,
            rows,
        }
    }

    fn change_orders_of(sheet: &Sheet) -> ChangeOrders {
        let project = parse_budgetark(sheet, &ParseOptions::default()).unwrap();
        to_plan("x.xlsx", &project).change_orders.unwrap()
    }

    // The second review of #56: a sheet the checks couldn't run on is not reconciled. Its probes, each of which came out
    // reconciled with a known total.
    #[test]
    fn a_sheet_that_cant_be_checked_is_not_reconciled() {
        let error = || Some(Cell::Error { text: "#REF!".into() });
        let subtotal = || {
            vec![
                vec![None, t("Tillæg 1"), n("10"), None, n("10"), n("0")],
                vec![None, t("Tillæg 2"), n("20"), None, n("20"), n("0")],
                vec![None, t("Tillæg i alt"), n("30"), None, n("30"), n("0")],
            ]
        };
        // A subtotal, an error in a change order's Budget PROJEKT, and Indtægter i alt an error.
        let mut rows = subtotal();
        rows.push(vec![
            None,
            t("Tillæg 3 (ikke underskrevet)"),
            error(),
            None,
            n("5"),
            n("0"),
        ]);
        let sheet = sheet_with_regulation(rows, [error(), None, n("1065"), n("500")]);
        assert_eq!(
            change_orders_of(&sheet).reconciliation,
            Some(Reconciliation::CellUnreadable),
            "the subtotal and the error"
        );
        // Indtægter i alt an error, and a row without a label.
        let rows = vec![
            vec![None, t("Tillæg 1"), n("10"), None, n("10"), n("0")],
            vec![None, None, n("40"), None, n("40"), n("0")],
        ];
        let sheet = sheet_with_regulation(rows, [error(), None, error(), n("500")]);
        assert_eq!(
            change_orders_of(&sheet).reconciliation,
            Some(Reconciliation::CellUnreadable),
            "40 short"
        );
        // Indtægter i alt blank, with a subtotal.
        let sheet = sheet_with_regulation(subtotal(), [None, None, None, None]);
        assert_eq!(
            change_orders_of(&sheet).reconciliation,
            Some(Reconciliation::TotalBlank),
            "60 against nothing to check"
        );
    }

    // Each cell is rounded to the øre as it is read: three change orders of 10.005 in Budget PROJEKT and 0.005 in Budget
    // reg., Revideret blank, against the sheet's own totals of what it holds unrounded. A sound sheet.
    #[test]
    fn rounding_in_two_columns_leaves_a_sound_sheet_reconciled() {
        let rows = (1..=3)
            .map(|i| vec![None, t(&format!("Tillæg {i}")), n("10.005"), n("0.005"), None, n("0")])
            .collect();
        let sheet = sheet_with_regulation(rows, [n("1030.015"), n("0.015"), n("1000"), n("500")]);
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let plan = to_plan("x.xlsx", &project);
        assert!(plan.problems.is_empty(), "the premise: {:?}", plan.problems);
        assert!(reconciled(plan.change_orders.as_ref().unwrap()));
    }

    // In Excel a SUM counts a blank as 0: Revideret projekt's total leaves out a change order whose own Revideret is
    // blank, while the register shows Budget PROJEKT plus Budget reg. for it. Each column is checked as the sheet sums it.
    #[test]
    fn a_blank_revised_cell_is_checked_as_the_sheet_sums_it() {
        let rows = vec![
            vec![None, t("Tillæg 1"), n("34"), None, n("36"), n("36")],
            vec![None, t("Tillæg 2"), n("10"), n("2"), None, n("0")],
        ];
        let sheet = sheet_with_regulation(rows, [n("1044"), n("2"), n("1036"), n("536")]);
        let changes = change_orders_of(&sheet);
        assert_eq!(
            changes.items[1].amount,
            SheetValue::of(Amount::parse("12").unwrap()),
            "shown as PROJEKT + reg."
        );
        assert!(reconciled(&changes));
    }

    // The Plan too large: the change orders by name go before the problems, and how many there were stays.
    #[test]
    fn fit_drops_the_change_orders_by_name_and_keeps_their_count() {
        let mut sheet = sheet();
        for i in 0..CHANGE_ORDERS_SHOWN + 3 {
            sheet
                .rows
                .insert(4 + i, vec![None, t(&format!("Tilvalg {i}")), n("1"), n("1"), None]);
        }
        // Indtægter i alt says 1000 against the 1063 the lines add up to: a problem the Plan carries, which must stay.
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let plan = to_plan("x.xlsx", &project);
        let mut without = plan.clone();
        if let Some(c) = without.change_orders.as_mut() {
            c.more = c.items.len();
            c.items.clear();
        }
        without.finances = Finances {
            left_out: true,
            ..Finances::default()
        };
        let max = serde_json::to_vec(&without).unwrap().len();
        let fitted = fit(plan, max);
        let changes = fitted.change_orders.unwrap();
        assert_eq!((changes.items.len(), changes.more), (0, CHANGE_ORDERS_SHOWN + 3));
        assert!(!without.problems.is_empty(), "the premise: the sheet has a problem");
        assert_eq!(
            fitted.problems, without.problems,
            "the problems stay while the Plan fits without the names"
        );
    }

    // Solgt is known only where Budget PROJEKT's lines are checked against Indtægter i alt and add up: a sheet that can't
    // be checked leaves it unknown, with why, never the lines' sum taken on trust (FIN-011). The probes of the reviews
    // of #56.
    #[test]
    fn approved_revenue_is_unknown_where_budget_projekt_cant_be_checked() {
        let error = || Some(Cell::Error { text: "#REF!".into() });
        let subtotal = || {
            vec![
                vec![None, t("Tillæg 1"), n("10"), None, n("10"), n("0")],
                vec![None, t("Tillæg 2"), n("20"), None, n("20"), n("0")],
                vec![None, t("Tillæg i alt"), n("30"), None, n("30"), n("0")],
            ]
        };
        let solgt = |sheet: &Sheet| {
            let plan = to_plan("x.xlsx", &parse_budgetark(sheet, &ParseOptions::default()).unwrap());
            (plan.revenue.map(|a| a.to_string()), plan.revenue_unknown)
        };
        // A subtotal, and an error in an unsigned change order's Budget PROJEKT with Indtægter i alt a figure (the review of
        // #57: without an error in the total, which left Solgt unknown on its own). #46's rule kept Solgt known here, at 1060.
        let mut rows = subtotal();
        rows.push(vec![
            None,
            t("Tillæg 3 (ikke underskrevet)"),
            error(),
            None,
            n("5"),
            n("0"),
        ]);
        let sheet = sheet_with_regulation(rows, [n("1060"), None, n("1065"), n("500")]);
        assert_eq!(solgt(&sheet), (None, Unknown::Unreadable), "not 1060");
        // Indtægter i alt blank in Budget PROJEKT, with a subtotal.
        let sheet = sheet_with_regulation(subtotal(), [None, None, n("1060"), n("500")]);
        assert_eq!(
            solgt(&sheet),
            (None, Unknown::Unreadable),
            "not 1060 against nothing to check"
        );
        // And a sheet that adds up is known, as before.
        let sheet = sheet_with_regulation(
            vec![vec![None, t("Tillæg 1"), n("10"), None, n("10"), n("0")]],
            [n("1010"), None, n("1010"), n("500")],
        );
        assert_eq!(solgt(&sheet), (Some("1010".to_owned()), Unknown::Blank));
    }

    // Text in a line's Budget PROJEKT: Excel's SUM passes over it, so the total is a figure, but the lines can't be added
    // to check it. A subtotal above it was counted in Solgt (1060 for 1030).
    #[test]
    fn approved_revenue_is_unknown_where_a_line_is_text_and_the_lines_cant_be_checked() {
        let rows = vec![
            vec![None, t("Tillæg 1"), n("10"), None, n("10"), n("0")],
            vec![None, t("Tillæg 2"), n("20"), None, n("20"), n("0")],
            vec![None, t("Tillæg i alt"), n("30"), None, n("30"), n("0")],
            vec![
                None,
                t("Tillæg 3 (ikke underskrevet)"),
                t("ca. 5"),
                None,
                n("5"),
                n("0"),
            ],
        ];
        let sheet = sheet_with_regulation(rows, [n("1060"), None, n("1065"), n("500")]);
        let plan = to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap());
        assert_eq!(
            (plan.revenue.map(|a| a.to_string()), plan.revenue_unknown),
            (None, Unknown::Unreadable)
        );
        assert!(
            plan.problems.iter().any(|p| p.code == "error-cells"),
            "the cell to fix is named: {:?}",
            plan.problems
        );
    }

    // The review of #57: from a parsed sheet to the figure the list shows. A blank Indtægter i alt leaves Solgt missing
    // with the sheet's reason on the list, and the portfolio's Solgt counts no project it can't check.
    #[test]
    fn a_sheet_that_cant_be_checked_shows_solgt_missing_on_the_list() {
        use omnie_core::contract::Currency;
        use omnie_core::overview::{Figure, Missing, portfolio, totals};
        let mut sheet = sheet();
        sheet.rows[4][2] = None;
        let plan = to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap());
        assert!(
            plan.problems.iter().any(|p| p.code == "total-blank"),
            "what to fix is listed: {:?}",
            plan.problems
        );
        let rows = portfolio(&[plan], None, |_| None, Currency::Dkk);
        assert_eq!(
            rows.first().map(|r| r.revenue),
            Some(Figure::Missing {
                reason: Missing::SheetError
            })
        );
        assert_eq!(totals(&rows).revenue_counted, 0);
    }

    // A total too large to read says so, as Solgt's other figures do, rather than that the sheet can't be read.
    #[test]
    fn a_revenue_total_too_large_to_read_says_too_large() {
        let mut sheet = sheet();
        sheet.rows[4][2] = n("1000000000000000000000");
        let plan = to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap());
        assert_eq!((plan.revenue, plan.revenue_unknown), (None, Unknown::TooLarge));
    }

    // The review of #56: a row whose label starts "Indtægter i alt" above the real total was taken as the total, so the
    // change orders under it vanished and the sheet reconciled. The total is the last such row; an earlier one is no
    // change order, and is a problem to fix.
    #[test]
    fn an_earlier_row_labelled_indtaegter_i_alt_is_not_the_total() {
        let mut sheet = sheet();
        sheet.rows.insert(
            4,
            vec![None, t("Indtægter i alt ekskl. tillæg"), n("1000"), n("1100"), n("500")],
        );
        sheet
            .rows
            .insert(5, vec![None, t("Tillæg 1"), n("30"), n("30"), n("0")]);
        sheet.rows[6] = vec![None, t("Indtægter i alt"), n("1030"), n("1130"), n("500")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(project.revenue_total.cell, "B7", "the last such row is the total");
        let labels: Vec<&str> = project.changes.iter().map(|c| c.line.label.as_str()).collect();
        assert_eq!(labels, ["Tillæg 1"], "the earlier one is no change order");
        let plan = to_plan("x.xlsx", &project);
        // The earlier row (1000) and the total (1030) disagree: the revenue is unknown, never one row's taken (the fourth
        // review of #57; it was known at 1030).
        assert_revenue_unknown(&plan, "ekskl. tillæg");
        let changes = plan.change_orders.as_ref().unwrap();
        assert_eq!(changes.items.len(), 1);
        let extra = plan.problems.iter().find(|p| p.code == "extra-revenue-total");
        assert_eq!(
            extra.map(|p| (p.cell.as_deref(), p.params.get("label").map(String::as_str))),
            Some((Some("B5"), Some("Indtægter i alt ekskl. tillæg"))),
            "said as a problem to fix: {:?}",
            plan.problems
        );
    }

    // Without a cost marker before it (no Eksterne omkostninger heading, no hours), a memo row "Indtægter i alt inkl.
    // moms" among the costs can't be told from the total, and is taken as it: the cost lines are read as change orders.
    // Then the lines don't add up to it, so Solgt is unknown, never wrong (the second review of #57).
    #[test]
    fn without_a_cost_marker_a_memo_total_leaves_solgt_unknown_never_wrong() {
        let mut sheet = sheet();
        sheet
            .rows
            .insert(5, vec![None, t("2 - Stillads"), n("0"), n("0"), n("0")]);
        sheet.rows.insert(
            7,
            vec![None, t("Indtægter i alt inkl. moms"), n("1250"), n("1375"), n("625")],
        );
        let plan = to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap());
        assert_eq!(plan.revenue, None, "{:?}", plan.problems);
        assert_ne!(
            plan.change_orders.unwrap().reconciliation,
            Some(Reconciliation::Reconciled)
        );
    }

    #[test]
    fn a_change_order_that_looks_like_a_cost_row_doesnt_stop_the_look_for_the_total() {
        for label in [
            "Tillæg 1 ekstra akkordarbejde",
            "Montage af ekstra værn (tillæg 2)",
            "Tillæg 3 timeløn efter regning",
            "2 - Tillæg ekstra værn",
            "Tillæg total",
        ] {
            let mut sheet = sheet();
            sheet.rows.insert(
                4,
                vec![None, t("Indtægter i alt ekskl. tillæg"), n("1000"), n("1100"), n("500")],
            );
            sheet.rows.insert(5, vec![None, t(label), n("60"), n("60"), n("0")]);
            sheet.rows[6] = vec![None, t("Indtægter i alt"), n("1060"), n("1160"), n("500")];
            let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
            assert_eq!(project.revenue_total.cell, "B7", "{label}: the real total");
            let labels: Vec<&str> = project.changes.iter().map(|c| c.line.label.as_str()).collect();
            assert_eq!(labels, [label], "{label}: a change order, not a cost");
            let plan = to_plan("x.xlsx", &project);
            // The two rows disagree (1000 against 1060), so since the fourth review of #57 every revenue figure is unknown.
            assert_revenue_unknown(&plan, label);
            assert!(
                plan.problems
                    .iter()
                    .any(|p| p.code == "extra-revenue-total" && p.cell.as_deref() == Some("B5")),
                "{label}: {:?}",
                plan.problems
            );
        }
    }

    // The markers the look stops at, once it has a total: Eksterne omkostninger, Antal timer, Timesats. A row starting
    // "Indtægter i alt" past one is never the total, and as it can't be told it isn't, it is said, and Solgt is unknown.
    #[test]
    fn a_row_labelled_indtaegter_i_alt_past_a_cost_marker_is_ambiguous_never_the_total() {
        for marker in ["Eksterne omkostninger", "Antal timer", "Timesats"] {
            let mut sheet = sheet();
            sheet.rows.insert(5, vec![None, t(marker)]);
            sheet.rows.insert(
                7,
                vec![None, t("Indtægter i alt inkl. moms"), n("1250"), n("1375"), n("625")],
            );
            let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
            assert_eq!(project.revenue_total.cell, "B5", "{marker}: the real total");
            assert!(project.changes.is_empty(), "{marker}: no cost line is a change order");
            let plan = to_plan("x.xlsx", &project);
            // The memo row (1250, 625 to date) and the total (1000, 500) disagree: every revenue figure is unknown.
            assert_revenue_unknown(&plan, marker);
            let ambiguous = plan.problems.iter().find(|p| p.code == "ambiguous-revenue-total");
            assert_eq!(
                ambiguous.map(|p| (p.cell.as_deref(), p.params.get("label").map(String::as_str))),
                Some((Some("B8"), Some("Indtægter i alt inkl. moms"))),
                "{marker}: {:?}",
                plan.problems
            );
            assert_eq!(
                plan.change_orders.unwrap().reconciliation,
                Some(Reconciliation::AmbiguousTotal)
            );
        }
    }

    // The third review of #57: Indt. til dato, Før opstart and the month revenue are read from the row taken as the total.
    // Where another row reads as Indtægter i alt too and its figures there differ, which is right can't be told: they are
    // unknown, never one chosen silently. Rows that agree leave them known.
    fn invoiced(sheet: &Sheet) -> (Option<String>, Unknown) {
        let plan = to_plan("x.xlsx", &parse_budgetark(sheet, &ParseOptions::default()).unwrap());
        (
            plan.invoiced_to_date.map(|a| a.to_string()),
            plan.invoiced_to_date_unknown,
        )
    }
    const UNKNOWN: (Option<String>, Unknown) = (None, Unknown::TotalsDisagree);

    #[test]
    fn indt_til_dato_is_unknown_where_two_total_rows_differ_in_it() {
        // P3: the real total (500 to date), a cost line, a memo row "inkl. moms" (625); no marker, or a mistyped one.
        for marker in [None, Some("Eksterne omkostninger:"), Some("Timesats (kr)")] {
            let mut sheet = sheet();
            let mut at = 5;
            if let Some(m) = marker {
                sheet.rows.insert(at, vec![None, t(m)]);
                at += 1;
            }
            sheet.rows.insert(
                at + 1,
                vec![None, t("Indtægter i alt inkl. moms"), n("1250"), n("1375"), n("625")],
            );
            assert_eq!(invoiced(&sheet), UNKNOWN, "P3 {marker:?}: not 625");
            assert_revenue_unknown(&plan_of(&sheet), "P3 {marker:?}: not 625");
        }
        // P4a: "inkl. moms" right after the total, then a marker.
        let mut sheet = sheet();
        sheet.rows.insert(
            5,
            vec![None, t("Indtægter i alt inkl. moms"), n("1250"), n("1375"), n("625")],
        );
        sheet.rows.insert(6, vec![None, t("Eksterne omkostninger")]);
        assert_eq!(invoiced(&sheet), UNKNOWN, "P4a");
        assert_revenue_unknown(&plan_of(&sheet), "P4a");
        // P9: the same budgets, a different to-date: the budgets reconcile, Indt. til dato doesn't.
        let mut sheet = super::tests::sheet();
        sheet.rows.insert(
            5,
            vec![None, t("Indtægter i alt (kontrol)"), n("1000"), n("1100"), n("625")],
        );
        assert_eq!(invoiced(&sheet), UNKNOWN, "P9");
        assert_revenue_unknown(&plan_of(&sheet), "P9");
        // P7: a marker between an earlier "ekskl." row and the real total: the "ekskl." row is taken.
        let mut sheet = super::tests::sheet();
        sheet.rows.insert(
            4,
            vec![None, t("Indtægter i alt ekskl. tillæg"), n("1000"), n("1100"), n("500")],
        );
        sheet.rows.insert(5, vec![None, t("Eksterne omkostninger")]);
        sheet.rows[6] = vec![None, t("Indtægter i alt"), n("1000"), n("1100"), n("560")];
        assert_eq!(invoiced(&sheet), UNKNOWN, "P7");
        assert_revenue_unknown(&plan_of(&sheet), "P7");
    }

    // Agreeing in Indt. til dato alone isn't enough since the fourth review of #57: the rows disagree in the budgets.
    #[test]
    fn indt_til_dato_is_unknown_where_the_total_rows_agree_in_it_but_not_in_the_budgets() {
        let mut sheet = sheet();
        sheet.rows.insert(
            4,
            vec![None, t("Indtægter i alt ekskl. tillæg"), n("1000"), n("1100"), n("500")],
        );
        sheet
            .rows
            .insert(5, vec![None, t("Tillæg 1"), n("30"), n("30"), n("0")]);
        sheet.rows[6] = vec![None, t("Indtægter i alt"), n("1030"), n("1130"), n("500")];
        assert_revenue_unknown(&plan_of(&sheet), "agreeing in Indt. til dato only");
    }

    #[test]
    fn the_month_revenue_is_unknown_where_two_total_rows_differ_in_a_month() {
        let with_months = |memo_month: &str| {
            let mut sheet = sheet();
            sheet.rows[1].push(t("Marts 2026"));
            for row in sheet.rows.iter_mut().skip(3) {
                let to_date = row.get(4).cloned().flatten();
                row.push(to_date);
            }
            // A memo row like the total in every column but the month.
            sheet.rows.insert(
                5,
                vec![
                    None,
                    t("Indtægter i alt (kontrol)"),
                    n("1000"),
                    n("1100"),
                    n("500"),
                    n(memo_month),
                ],
            );
            to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap())
        };
        let differ = with_months("625");
        assert_revenue_unknown(&differ, "the month only");
        assert_eq!(
            differ.finances.months[0].figures.revenue,
            SheetValue::Error,
            "not 625 or 500 chosen"
        );
        assert_eq!(differ.finances.months[0].running.revenue, SheetValue::Error);
        assert_eq!(
            differ.finances.months[0].figures.cost,
            SheetValue::of(Amount::parse("300").unwrap())
        );
        let agree = with_months("500");
        assert_eq!(
            agree.finances.months[0].figures.revenue,
            SheetValue::of(Amount::parse("500").unwrap())
        );
    }

    // P3b: a memo "Indtægter i alt (kontrol)" equal to the total in every budget column, and between them a cost line
    // with no budget and 300 to date, read as a change order. The two total rows differ in Indt. til dato, so which is
    // the total can't be told: the register's totals are unknown too.
    #[test]
    fn a_phantom_change_order_between_two_total_rows_leaves_the_register_unreconciled() {
        let mut sheet = sheet();
        sheet
            .rows
            .insert(5, vec![None, t("1 - Stillads"), n("0"), n("0"), n("300")]);
        sheet.rows.insert(
            6,
            vec![None, t("Indtægter i alt (kontrol)"), n("1000"), n("1100"), n("800")],
        );
        let plan = to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap());
        assert_eq!(
            plan.change_orders.as_ref().unwrap().items.len(),
            1,
            "the premise: the cost line is read as a change order"
        );
        // Every revenue figure, the register's totals among them, is unknown.
        assert_revenue_unknown(&plan, "P3b");
    }

    // The fourth review of #57: where two rows are labelled Indtægter i alt and differ in any column, every revenue figure
    // is unknown: Solgt, Indt. til dato, Før opstart, the months and the register's totals, never one row's taken.
    // A sheet with Før opstart and a month: Altaner, Budget PROJEKT, Revideret projekt, Indt./udg. til dato, Før opstart,
    // Marts 2026; the rows between the total and Omkostninger i alt as given.
    fn full_sheet(between: Vec<Vec<Option<Cell>>>) -> Sheet {
        let figures = |p: &str, r: &str, d: &str, b: &str, m: &str| vec![n(p), n(r), n(d), n(b), n(m)];
        let row = |label: &str, f: Vec<Option<Cell>>| {
            let mut row = vec![None, t(label)];
            row.extend(f);
            row
        };
        let mut rows = vec![
            vec![None, t("001 - Testvej 1")],
            vec![
                None,
                t("Altaner"),
                t("Budget PROJEKT"),
                t("Revideret projekt"),
                t("Indt./udg. til dato"),
                t("Før opstart"),
                t("Marts 2026"),
            ],
            vec![None, t("Indtægter")],
            row("Entreprisesum", figures("1000", "1100", "500", "200", "300")),
            row("Indtægter i alt", figures("1000", "1100", "500", "200", "300")),
        ];
        rows.extend(between);
        rows.push(row("1 - Materialer", figures("600", "650", "300", "100", "200")));
        rows.push(row("Omkostninger i alt", figures("600", "650", "300", "100", "200")));
        Sheet {
            name: "Forside".into(),
            hidden: false,
            date1904: false,
            rows,
        }
    }
    fn line(label: &str, p: &str, r: &str, d: &str, b: &str, m: &str) -> Vec<Option<Cell>> {
        vec![None, t(label), n(p), n(r), n(d), n(b), n(m)]
    }

    /// Every revenue figure unknown, for two total rows that don't agree.
    fn assert_revenue_unknown(plan: &Plan, shape: &str) {
        assert_eq!(
            (plan.revenue, plan.revenue_unknown),
            (None, Unknown::TotalsDisagree),
            "{shape}: Solgt"
        );
        assert_eq!(
            (plan.invoiced_to_date, plan.invoiced_to_date_unknown),
            (None, Unknown::TotalsDisagree),
            "{shape}: Indt. til dato"
        );
        // Unknown where the sheet has a Før opstart column, absent where it hasn't one: never an amount.
        assert!(
            matches!(
                plan.finances.before_start.revenue,
                SheetValue::Error | SheetValue::Blank
            ),
            "{shape}: Før opstart"
        );
        assert!(
            plan.finances
                .months
                .iter()
                .all(|m| m.figures.revenue == SheetValue::Error),
            "{shape}: the months"
        );
        assert!(plan.finances.revenue_totals_disagree, "{shape}: why, for the months");
        let changes = plan.change_orders.as_ref().unwrap();
        assert_eq!(
            changes.reconciliation,
            Some(Reconciliation::AmbiguousTotal),
            "{shape}: the register"
        );
    }

    fn plan_of(sheet: &Sheet) -> Plan {
        to_plan("x.xlsx", &parse_budgetark(sheet, &ParseOptions::default()).unwrap())
    }

    // N2: a memo right after the total that differs only in Før opstart.
    #[test]
    fn n2_a_memo_differing_only_in_foer_opstart_leaves_the_revenue_unknown() {
        let n2 = full_sheet(vec![line(
            "Indtægter i alt (kontrol)",
            "1000",
            "1100",
            "500",
            "250",
            "300",
        )]);
        assert_revenue_unknown(&plan_of(&n2), "N2");
    }

    // N3: no marker, a cost line between, and a memo whose budget is the total's plus the cost line's: Solgt was known at
    // 1300 for 1000, the cost line a change order.
    #[test]
    fn n3_a_memo_counting_a_cost_line_leaves_the_revenue_unknown() {
        let n3 = full_sheet(vec![
            line("2 - Stillads", "300", "300", "0", "0", "0"),
            line("Indtægter i alt (kontrol)", "1300", "1400", "500", "200", "300"),
        ]);
        assert_revenue_unknown(&plan_of(&n3), "N3");
    }

    // N4: the same, its Indt. til dato differing too.
    #[test]
    fn n4_a_memo_counting_a_cost_line_and_its_to_date_leaves_the_revenue_unknown() {
        let n4 = full_sheet(vec![
            line("2 - Stillads", "300", "300", "40", "0", "40"),
            line("Indtægter i alt (kontrol)", "1300", "1400", "540", "200", "340"),
        ]);
        assert_revenue_unknown(&plan_of(&n4), "N4");
    }

    // N8: two cost lines between.
    #[test]
    fn n8_a_memo_counting_two_cost_lines_leaves_the_revenue_unknown() {
        let n8 = full_sheet(vec![
            line("2 - Stillads", "200", "200", "0", "0", "0"),
            line("3 - Kran", "100", "100", "0", "0", "0"),
            line("Indtægter i alt (kontrol)", "1300", "1400", "500", "200", "300"),
        ]);
        assert_revenue_unknown(&plan_of(&n8), "N8");
    }

    // #56's case, now unknown too (the fourth review of #57): "Indtægter i alt ekskl. tillæg" 1000 above a change order
    // and the real total 1060.
    #[test]
    fn an_ekskl_tillaeg_row_and_the_total_disagreeing_leave_the_revenue_unknown() {
        let mut ekskl = full_sheet(Vec::new());
        ekskl.rows.insert(
            4,
            line("Indtægter i alt ekskl. tillæg", "1000", "1100", "500", "200", "300"),
        );
        ekskl.rows.insert(5, line("Tillæg 1", "60", "60", "0", "0", "0"));
        ekskl.rows[6] = line("Indtægter i alt", "1060", "1160", "500", "200", "300");
        assert_revenue_unknown(&plan_of(&ekskl), "#56");
    }

    // The fifth review of #57 (A2, A2u): two total rows that agree, with lines between them. As the rows agree, those lines
    // can only cancel out, so they are no change orders: the sheet is ambiguous, and every revenue figure is unknown.
    #[test]
    fn lines_between_two_agreeing_total_rows_leave_the_revenue_unknown() {
        let memo = || line("Indtægter i alt (kontrol)", "1000", "1100", "500", "200", "300");
        // A2: two cost lines that cancel (the not-invoiced total came out known at 300 for 0).
        let a2 = full_sheet(vec![
            line("2 - Stillads", "300", "300", "0", "0", "0"),
            line("3 - Kredit", "-300", "-300", "0", "0", "0"),
            memo(),
        ]);
        assert_revenue_unknown(&plan_of(&a2), "A2");
        // A2u: the same, the -300 marked unsigned (Solgt came out known at 1300 for 1000).
        let a2u = full_sheet(vec![
            line("2 - Stillads", "300", "300", "0", "0", "0"),
            line("3 - Kredit (ikke underskrevet)", "-300", "-300", "0", "0", "0"),
            memo(),
        ]);
        assert_revenue_unknown(&plan_of(&a2u), "A2u");
        // The one left known and wrong before (a cost line of 0 between agreeing rows, listed as a change order of 0).
        let zero = full_sheet(vec![line("2 - Stillads", "0", "0", "300", "0", "300"), memo()]);
        assert_revenue_unknown(&plan_of(&zero), "a 0-budget line between");
    }

    // The fifth review of #57: each figure column on its own. A memo right after the total that differs only in it.
    // Columns: Budget SALG, Budget PROJEKT, Budget reg., Revideret projekt, Indt./udg. til dato.
    fn with_every_budget_column(memo: [&str; 5]) -> Sheet {
        let header = [
            "Budget SALG",
            "Budget PROJEKT",
            "Budget reg.",
            "Revideret projekt",
            "Indt./udg. til dato",
        ];
        let row = |label: &str, f: [&str; 5]| {
            let mut row = vec![None, t(label)];
            row.extend(f.iter().map(|x| n(x)));
            row
        };
        let mut head = vec![None, t("Altaner")];
        head.extend(header.iter().map(|h| t(h)));
        let total = ["1000", "1000", "100", "1100", "500"];
        let cost = ["600", "600", "0", "600", "300"];
        Sheet {
            name: "Forside".into(),
            hidden: false,
            date1904: false,
            rows: vec![
                vec![None, t("001 - Testvej 1")],
                head,
                vec![None, t("Indtægter")],
                row("Entreprisesum", total),
                row("Indtægter i alt", total),
                row("Indtægter i alt (kontrol)", memo),
                row("1 - Materialer", cost),
                row("Omkostninger i alt", cost),
            ],
        }
    }

    #[test]
    fn a_memo_differing_only_in_budget_salg_leaves_the_revenue_unknown() {
        let sheet = with_every_budget_column(["1001", "1000", "100", "1100", "500"]);
        assert_revenue_unknown(&plan_of(&sheet), "Budget SALG");
    }

    #[test]
    fn a_memo_differing_only_in_budget_projekt_leaves_the_revenue_unknown() {
        let sheet = with_every_budget_column(["1000", "1001", "100", "1100", "500"]);
        assert_revenue_unknown(&plan_of(&sheet), "Budget PROJEKT");
    }

    #[test]
    fn a_memo_differing_only_in_budget_reg_leaves_the_revenue_unknown() {
        let sheet = with_every_budget_column(["1000", "1000", "101", "1100", "500"]);
        assert_revenue_unknown(&plan_of(&sheet), "Budget reg.");
    }

    // N11: only in Revideret projekt.
    #[test]
    fn a_memo_differing_only_in_revideret_projekt_leaves_the_revenue_unknown() {
        let sheet = with_every_budget_column(["1000", "1000", "100", "1101", "500"]);
        assert_revenue_unknown(&plan_of(&sheet), "Revideret projekt");
    }

    // And agreeing in every one of them, everything is known.
    #[test]
    fn a_memo_agreeing_in_every_budget_column_leaves_the_revenue_known() {
        let plan = plan_of(&with_every_budget_column(["1000", "1000", "100", "1100", "500"]));
        assert_eq!(plan.revenue.map(|a| a.to_string()).as_deref(), Some("1000"));
        assert_eq!(plan.invoiced_to_date.map(|a| a.to_string()).as_deref(), Some("500"));
    }

    // The fifth review of #57: a sheet without a Før opstart column has nothing before the start; disagreeing total rows
    // don't make one up as unknown (which drew a "Før opstart" column of "?" and an extra month on the portfolio).
    #[test]
    fn without_a_foer_opstart_column_it_stays_absent_where_total_rows_disagree() {
        let mut sheet = sheet();
        sheet.rows.insert(
            5,
            vec![None, t("Indtægter i alt (kontrol)"), n("1000"), n("1100"), n("625")],
        );
        let plan = plan_of(&sheet);
        assert_eq!(plan.revenue, None, "the premise: the rows disagree");
        assert_eq!(plan.finances.before_start.revenue, SheetValue::Blank);
        // With the column, it is unknown (N2).
        let n2 = full_sheet(vec![line(
            "Indtægter i alt (kontrol)",
            "1000",
            "1100",
            "500",
            "250",
            "300",
        )]);
        assert_eq!(plan_of(&n2).finances.before_start.revenue, SheetValue::Error);
    }

    // Two rows labelled Indtægter i alt that agree in every column leave every revenue figure known; the extra one is
    // still named in Til rettelse.
    #[test]
    fn two_total_rows_that_agree_in_every_column_leave_the_revenue_known() {
        let sheet = full_sheet(vec![line(
            "Indtægter i alt (kontrol)",
            "1000",
            "1100",
            "500",
            "200",
            "300",
        )]);
        let plan = plan_of(&sheet);
        let s = |a: Option<Amount>| a.map(|a| a.to_string());
        assert_eq!(s(plan.revenue).as_deref(), Some("1000"));
        assert_eq!(s(plan.invoiced_to_date).as_deref(), Some("500"));
        assert_eq!(
            plan.finances.before_start.revenue,
            SheetValue::of(Amount::parse("200").unwrap())
        );
        assert_eq!(
            plan.finances.months[0].figures.revenue,
            SheetValue::of(Amount::parse("300").unwrap())
        );
        assert!(!plan.finances.revenue_totals_disagree);
        assert_eq!(
            plan.change_orders.unwrap().reconciliation,
            Some(Reconciliation::Reconciled)
        );
        assert!(plan.problems.iter().any(|p| p.code == "extra-revenue-total"));
    }

    // One total row with words after it, as a template may write it, is the total as before.
    #[test]
    fn a_single_total_row_with_words_after_it_is_the_total() {
        let mut sheet = sheet();
        sheet.rows[4][1] = t("Indtægter i alt ekskl. moms");
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(project.revenue_total.cell, "B5");
        let plan = to_plan("x.xlsx", &project);
        assert_eq!(plan.revenue.map(|a| a.to_string()).as_deref(), Some("1000"));
        assert!(plan.problems.is_empty(), "{:?}", plan.problems);
    }

    // The first 60 by name; how many more, of all of them.
    #[test]
    fn the_change_orders_past_those_a_plan_carries_are_counted() {
        let mut sheet = sheet();
        for i in 0..CHANGE_ORDERS_SHOWN + 3 {
            sheet
                .rows
                .insert(4 + i, vec![None, t(&format!("Tilvalg {i}")), n("1"), n("1"), None]);
        }
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let changes = to_plan("x.xlsx", &project).change_orders.unwrap();
        assert_eq!((changes.items.len(), changes.more), (CHANGE_ORDERS_SHOWN, 3));
        assert_eq!(changes.items[0].label, "Tilvalg 0");
    }

    #[test]
    fn a_sheet_without_change_orders_carries_none_and_says_it_was_read() {
        let plan = to_plan("x.xlsx", &parse_budgetark(&sheet(), &ParseOptions::default()).unwrap());
        assert_eq!(
            plan.change_orders,
            Some(ChangeOrders {
                reconciliation: Some(Reconciliation::Reconciled),
                ..ChangeOrders::default()
            })
        );
    }

    #[test]
    fn no_unsigned_changes_is_a_count_of_0_and_no_amount() {
        let plan = to_plan("x.xlsx", &parse_budgetark(&sheet(), &ParseOptions::default()).unwrap());
        assert_eq!(plan.unsigned, UnsignedChanges::default());
    }

    // An unsigned change whose PROJEKT cell isn't an amount is still left out, but by how much is unknown. And as the
    // lines can't be added to check them against Indtægter i alt, Solgt is unknown too (the reviews of #56, which
    // replace #46's rule that it stays known).
    #[test]
    fn an_unsigned_change_that_is_not_an_amount_counts_with_its_amount_unknown() {
        let mut sheet = sheet();
        sheet.rows.insert(
            4,
            vec![
                None,
                t("Tillægsaftale nr. 2 (ikke underskrevet)"),
                t("#REF!"),
                n("34"),
                None,
            ],
        );
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let plan = to_plan("x.xlsx", &project);
        assert_eq!(plan.unsigned.count, 1);
        assert_eq!(plan.unsigned.revenue, None);
        assert_eq!(
            (plan.revenue, plan.revenue_unknown),
            (None, Unknown::Unreadable),
            "unsigned or not, the lines can't be checked against their total"
        );
    }

    // Line by line, a blank is nothing and a cell that isn't an amount leaves approved revenue unknown, never short.
    #[test]
    fn approved_revenue_is_unknown_when_a_line_is_not_an_amount() {
        let mut sheet = sheet();
        sheet
            .rows
            .insert(4, vec![None, t("Aftaleseddel nr. 1"), t("#REF!"), n("66"), None]);
        sheet.rows[5] = vec![None, t("Indtægter i alt"), n("1066"), n("1166"), n("500")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(to_plan("x.xlsx", &project).revenue, None);
    }

    // The review of #44: a signed change whose only figure, in Budget PROJEKT, is an error isn't among the changes
    // (the import keeps a row with a value), so the lines alone came out short (the contract's 1000).
    #[test]
    fn approved_revenue_is_unknown_when_a_change_with_only_an_error_is_dropped() {
        let mut sheet = sheet();
        sheet.rows.insert(
            4,
            vec![
                None,
                t("Aftaleseddel nr. 1"),
                Some(Cell::Error { text: "#REF!".into() }),
                None,
                None,
            ],
        );
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert!(project.changes.is_empty(), "the premise: the import drops the row");
        assert_eq!(to_plan("x.xlsx", &project).revenue, None);
    }

    // The re-check of #44: a row without a label isn't read, so its error shows only in the total it feeds;
    // an error in Indtægter i alt's PROJEKT cell leaves approved revenue unknown, as the lines may be short.
    #[test]
    fn approved_revenue_is_unknown_when_indtaegter_i_alt_holds_an_error() {
        let mut sheet = sheet();
        let error = || Some(Cell::Error { text: "#REF!".into() });
        sheet.rows.insert(4, vec![None, None, error(), None, None]);
        sheet.rows[5][2] = error();
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert!(
            BadCells::of(&project).rows.keys().all(|row| *row != "B5"),
            "the premise: the unlabelled row has no error of its own"
        );
        assert_eq!(to_plan("x.xlsx", &project).revenue, None);
    }

    // An error in a revenue line's other column leaves Budget PROJEKT's sum alone.
    #[test]
    fn an_error_outside_budget_projekt_leaves_approved_revenue_known() {
        let mut sheet = sheet();
        sheet.rows[3][4] = Some(Cell::Error { text: "#REF!".into() });
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let s = |a: Option<Amount>| a.map(|a| a.to_string());
        assert_eq!(s(to_plan("x.xlsx", &project).revenue).as_deref(), Some("1000"));
    }

    // Past 18 digits the parent couldn't read the Plan back: the sum is unknown, never cut short or wrapped.
    #[test]
    fn approved_revenue_past_18_digits_is_unknown() {
        let mut sheet = sheet();
        sheet.rows[3][2] = n("999999999999999999");
        sheet
            .rows
            .insert(4, vec![None, t("Aftaleseddel nr. 1"), n("1"), n("1"), None]);
        // The total adds up, so it is the 18 digits, not a mismatch, that leave it unknown.
        sheet.rows[5][2] = n("1000000000000000000");
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(to_plan("x.xlsx", &project).revenue, None);
    }

    // FIN-011: why Solgt is unknown goes with it, so the page says so rather than "not recorded": blank; a cell that
    // can't be read, or lines that don't add up (both Unreadable, with what to fix); or too large to hold.
    #[test]
    fn approved_revenue_says_why_it_is_unknown() {
        let why = |sheet: &Sheet| {
            let plan = to_plan("x.xlsx", &parse_budgetark(sheet, &ParseOptions::default()).unwrap());
            (plan.revenue.is_none(), plan.revenue_unknown)
        };
        let mut blank = sheet();
        blank.rows[3][2] = None;
        blank.rows[4][2] = None;
        assert_eq!(why(&blank), (true, Unknown::Blank));
        let mut broken = sheet();
        broken
            .rows
            .insert(4, vec![None, t("Aftaleseddel nr. 1"), t("#REF!"), n("66"), None]);
        assert_eq!(why(&broken), (true, Unknown::Unreadable));
        let mut short = sheet();
        short.rows.insert(4, vec![None, None, n("50"), n("50"), None]);
        short.rows[5][2] = n("1050");
        assert_eq!(why(&short), (true, Unknown::Unreadable), "lines short of their total");
        let mut large = sheet();
        large.rows[3][2] = n("999999999999999999");
        large
            .rows
            .insert(4, vec![None, t("Aftaleseddel nr. 1"), n("1"), n("1"), None]);
        large.rows[5][2] = n("1000000000000000000");
        assert_eq!(why(&large), (true, Unknown::TooLarge));
        assert_eq!(why(&sheet()), (false, Unknown::Blank), "known: the default, unused");
    }

    // FIN-011: a contract with no figure in Budget PROJEKT, and no signed change with one, is a sheet not filled in;
    // the revenue is missing there, never 0.
    #[test]
    fn approved_revenue_is_unknown_when_no_line_has_a_figure() {
        let mut sheet = sheet();
        sheet.rows[3][2] = None;
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(
            project.contract.project, None,
            "the premise: the contract's PROJEKT cell is blank"
        );
        assert!(
            project
                .changes
                .iter()
                .filter(|c| c.signed)
                .all(|c| c.line.project.is_none())
        );
        assert_eq!(to_plan("x.xlsx", &project).revenue, None);
    }

    // The re-check of #43: DB's cost side is Budget PROJEKT's categories added up, as the web app adds them, on
    // the same line-by-line basis as approved revenue; not the sheet's own Omkostninger i alt, which may differ by
    // the rounding the import allows (beyond that, the cost is unknown: the tests after this one).
    #[test]
    fn the_project_cost_budget_adds_up_the_categories_not_the_sheets_total() {
        let mut sheet = sheet();
        sheet
            .rows
            .insert(6, vec![None, t("2 - Underentreprise"), n("150.5"), n("150.5"), None]);
        // A total a rounding off its lines (two lines allow two øre): the lines count.
        sheet.rows[7] = vec![None, t("Omkostninger i alt"), n("750.52"), n("800.75"), n("300")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let s = |a: Option<Amount>| a.map(|a| a.to_string());
        assert_eq!(
            s(to_plan("x.xlsx", &project).cost_budget_project).as_deref(),
            Some("750.5")
        );
    }

    // The re-check of #43: a row without a label isn't read, so its figure counts in the sheet's total but in none
    // of the lines, and the import, checking Revideret projekt, says nothing. Lines short of Omkostninger i alt in
    // Budget PROJEKT leave the cost unknown, so DB isn't too high, and say why.
    #[test]
    fn the_project_cost_budget_is_unknown_when_the_categories_fall_short_of_omkostninger_i_alt() {
        let mut sheet = sheet();
        sheet.rows.insert(6, vec![None, None, n("50"), n("50"), None]);
        sheet.rows[7] = vec![None, t("Omkostninger i alt"), n("650"), n("700.25"), n("300")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let plan = to_plan("x.xlsx", &project);
        assert_eq!(plan.cost_budget_project, None);
        assert!(plan.needs_attention);
        let problem = plan.problems.first().unwrap();
        assert_eq!(problem.code, "total-mismatch");
        assert_eq!(problem.cell.as_deref(), Some(project.cost_total.cell.as_str()));
        assert_eq!(
            problem.params,
            BTreeMap::from([
                ("what".to_owned(), "costs".to_owned()),
                ("field".to_owned(), "project".to_owned()),
                ("sum".to_owned(), "600".to_owned()),
                ("total".to_owned(), "650".to_owned()),
            ])
        );
    }

    // The same for revenue: Indtægter i alt against the contract and every change, signed or not, as the sheet adds
    // them. A row it doesn't read leaves approved revenue unknown, never short.
    #[test]
    fn approved_revenue_is_unknown_when_the_lines_fall_short_of_indtaegter_i_alt() {
        let mut sheet = sheet();
        sheet.rows.insert(4, vec![None, None, n("50"), n("50"), None]);
        sheet.rows[5] = vec![None, t("Indtægter i alt"), n("1050"), n("1150"), n("500")];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let plan = to_plan("x.xlsx", &project);
        assert_eq!(plan.revenue, None);
        assert!(plan.needs_attention);
        assert!(
            plan.problems
                .iter()
                .any(|p| p.code == "total-mismatch" && p.params.get("what").map(String::as_str) == Some("revenue"))
        );
        assert_eq!(
            plan.cost_budget_project.map(|a| a.to_string()).as_deref(),
            Some("600"),
            "the costs add up"
        );
    }

    // Lines over the total are no surer: the total may leave one out, or a figure may be typed over. Unknown too.
    #[test]
    fn approved_revenue_is_unknown_when_the_lines_pass_indtaegter_i_alt() {
        let mut sheet = sheet();
        sheet.rows[4][2] = n("900");
        let plan = to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap());
        assert_eq!(plan.revenue, None);
        assert_eq!(
            plan.problems.first().map(|p| p.params.get("sum").cloned()),
            Some(Some("1000".to_owned()))
        );
    }

    // The review of #46: the import reads an error as blank, so a sheet with one adds up short; the cell is the problem,
    // not the total, and no total-mismatch is blamed. Since the reviews of #56 Solgt is unknown either way, signed or
    // unsigned: the lines can't be added to check them against Indtægter i alt.
    #[test]
    fn a_line_that_is_not_an_amount_is_its_own_problem_not_the_totals() {
        let error = || Some(Cell::Error { text: "#REF!".into() });
        let mut one = sheet();
        one.rows.insert(
            4,
            vec![
                None,
                t("Tillægsaftale nr. 2 (ikke underskrevet)"),
                error(),
                n("34"),
                None,
            ],
        );
        one.rows[5] = vec![None, t("Indtægter i alt"), n("1034"), n("1134"), n("500")];
        let plan = to_plan("x.xlsx", &parse_budgetark(&one, &ParseOptions::default()).unwrap());
        assert_eq!(plan.revenue, None);
        assert!(
            plan.problems.iter().all(|p| p.code != "total-mismatch"),
            "{:?}",
            plan.problems
        );
        assert!(plan.problems.iter().any(|p| p.code == "error-cells"));

        let mut sheet = sheet();
        sheet
            .rows
            .insert(4, vec![None, t("Aftaleseddel nr. 1"), error(), n("34"), None]);
        sheet.rows[5] = vec![None, t("Indtægter i alt"), n("1034"), n("1134"), n("500")];
        let plan = to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap());
        assert_eq!(plan.revenue, None);
        assert!(
            plan.problems.iter().all(|p| p.code != "total-mismatch"),
            "{:?}",
            plan.problems
        );
    }

    // A blank Indtægter i alt has nothing to check the revenue lines against, so Solgt is unknown, and the blank total
    // is the problem to fix (the reviews of #56; it once left the lines' sum known). The costs are checked as before: a
    // blank Omkostninger i alt still leaves theirs known.
    #[test]
    fn a_blank_revenue_total_leaves_solgt_unknown_and_is_the_problem() {
        let mut sheet = sheet();
        sheet.rows[4][2] = None;
        sheet.rows[6][2] = None;
        let plan = to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap());
        let s = |a: Option<Amount>| a.map(|a| a.to_string());
        assert_eq!(
            (s(plan.revenue).as_deref(), plan.revenue_unknown),
            (None, Unknown::Unreadable)
        );
        assert_eq!(s(plan.cost_budget_project).as_deref(), Some("600"));
        assert!(plan.problems.iter().all(|p| p.code != "total-mismatch"));
        let blank = plan.problems.iter().find(|p| p.code == "total-blank");
        assert_eq!(
            blank.map(|p| (p.cell.as_deref(), p.params.get("what").map(String::as_str))),
            Some((Some("B5"), Some("revenue")))
        );
        assert!(plan.needs_attention);
    }

    // As with revenue: a cost line whose only figure is an error isn't among the categories, and a row without a
    // label shows its error only in Omkostninger i alt; either leaves the PROJEKT cost unknown, so DB isn't too high.
    #[test]
    fn the_project_cost_budget_is_unknown_when_a_line_with_only_an_error_is_dropped() {
        let mut sheet = sheet();
        let error = || Some(Cell::Error { text: "#REF!".into() });
        sheet.rows.insert(6, vec![None, t("Buffer"), error(), None, None]);
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        // A numbered line is kept with its error (..._when_a_category_is_not_an_amount); one without a number only
        // if it has a value.
        assert_eq!(project.categories.len(), 1, "the premise: the import drops the line");
        assert_eq!(to_plan("x.xlsx", &project).cost_budget_project, None);
    }

    #[test]
    fn the_project_cost_budget_is_unknown_when_omkostninger_i_alt_holds_an_error() {
        let mut sheet = sheet();
        let error = || Some(Cell::Error { text: "#REF!".into() });
        sheet.rows.insert(6, vec![None, None, error(), None, None]);
        sheet.rows[7][2] = error();
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(to_plan("x.xlsx", &project).cost_budget_project, None);
    }

    // A category whose PROJEKT cell isn't an amount leaves the cost unknown, so DB is unknown, never too high.
    #[test]
    fn the_project_cost_budget_is_unknown_when_a_category_is_not_an_amount() {
        let mut sheet = sheet();
        sheet
            .rows
            .insert(6, vec![None, t("2 - Underentreprise"), t("#REF!"), n("150.5"), None]);
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(to_plan("x.xlsx", &project).cost_budget_project, None);
    }

    // FIN-011: the key figures from the sheet's totals say why they are unknown, as Solgt does (#54). A Revideret
    // projekt total holding an error isn't a blank one: the cost budget is unknown there, not Budget PROJEKT standing
    // in for it (before, the import's blank for an error let 600 stand in for the sheet's revised budget).
    #[test]
    fn the_key_figures_say_why_they_are_unknown() {
        let error = || Some(Cell::Error { text: "#REF!".into() });
        let plan_of = |sheet: &Sheet| to_plan("x.xlsx", &parse_budgetark(sheet, &ParseOptions::default()).unwrap());

        let mut revised = sheet();
        revised.rows[6][3] = error();
        let p = plan_of(&revised);
        assert_eq!((p.cost_budget, p.cost_budget_unknown), (None, Unknown::Unreadable));

        let mut spent = sheet();
        spent.rows[6][4] = error();
        let p = plan_of(&spent);
        assert_eq!((p.cost_to_date, p.cost_to_date_unknown), (None, Unknown::Unreadable));

        let mut large = sheet();
        large.rows[6][4] = n("1000000000000000000000");
        let p = plan_of(&large);
        assert_eq!((p.cost_to_date, p.cost_to_date_unknown), (None, Unknown::TooLarge));

        let mut blank = sheet();
        blank.rows[4][4] = None;
        let p = plan_of(&blank);
        assert_eq!((p.invoiced_to_date, p.invoiced_to_date_unknown), (None, Unknown::Blank));

        let p = plan_of(&sheet());
        let s = |a: Option<Amount>| a.map(|a| a.to_string());
        assert_eq!(
            (
                s(p.cost_budget).as_deref(),
                s(p.cost_to_date).as_deref(),
                s(p.invoiced_to_date).as_deref()
            ),
            (Some("650.25"), Some("300"), Some("500"))
        );
    }

    #[test]
    fn without_revideret_projekt_the_cost_budget_is_budget_projekts() {
        let mut sheet = sheet();
        for row in &mut sheet.rows {
            if row.len() > 3 {
                row.remove(3);
            }
        }
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(
            to_plan("x.xlsx", &project)
                .cost_budget
                .map(|a| a.to_string())
                .as_deref(),
            Some("600")
        );
    }

    #[test]
    fn without_revideret_projekt_the_cost_budget_is_budget_projekt_plus_budget_reg() {
        // Budget PROJEKT 600 and Budget reg. 200, no Revideret projekt: the budget is 800, so 700 spent is on
        // track, not over (the eighth review of the desktop app, B1).
        let mut sheet = sheet();
        for row in &mut sheet.rows {
            if let Some(cell) = row.get_mut(3) {
                *cell = match cell {
                    Some(Cell::Text { .. }) => t("Budget reg."),
                    _ => n("200"),
                };
            }
        }
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(project.cost_total.revised, None);
        assert_eq!(project.cost_total.adjustment.as_deref(), Some("200"));
        let s = |a: Option<Amount>| a.map(|a| a.to_string());
        assert_eq!(s(to_plan("x.xlsx", &project).cost_budget).as_deref(), Some("800"));
    }

    // The owner's columns (2026-12-25): Salgskalkyle, Projektkalkyle and Korrektion, line by line, as the sheet has them.
    #[test]
    fn each_line_carries_the_columns_before_revideret_projekt() {
        let row = |label: &str, cells: [Option<Cell>; 5]| {
            let mut row = vec![None, t(label)];
            row.extend(cells);
            row
        };
        let sheet = Sheet {
            name: "Forside".into(),
            hidden: false,
            date1904: false,
            rows: vec![
                vec![None, t("001 - Testvej 1")],
                row(
                    "Altaner",
                    [
                        t("Budget SALG"),
                        t("Budget PROJEKT"),
                        t("Budget reg."),
                        t("Revideret projekt"),
                        t("Indt./udg. til dato"),
                    ],
                ),
                vec![None, t("Indtægter")],
                row("Entreprisesum", [n("1000"), n("1000"), None, n("1000"), n("500")]),
                row(
                    "Aftaleseddel nr. 1 (ikke underskrevet)",
                    [None, n("50"), None, n("50"), None],
                ),
                row("Indtægter i alt", [n("1000"), n("1050"), None, n("1050"), n("500")]),
                row("1 - Materialer", [n("400"), n("380"), n("20"), n("400"), n("300")]),
                row(
                    "2 - Glas",
                    [
                        Some(Cell::Error { text: "#REF!".into() }),
                        n("220"),
                        None,
                        n("220"),
                        None,
                    ],
                ),
                row("Omkostninger i alt", [n("400"), n("600"), n("20"), n("620"), n("300")]),
            ],
        };
        let f = to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap()).finances;
        let v = |x: &str| SheetValue::of(Amount::parse(x).unwrap());
        let lines: Vec<&CostLine> = f.groups.iter().flat_map(|g| &g.lines).collect();
        assert_eq!(
            lines.iter().map(|l| l.steps).collect::<Vec<_>>(),
            [
                BudgetSteps {
                    sold: v("400"),
                    project: v("380"),
                    adjustment: v("20")
                },
                BudgetSteps {
                    sold: SheetValue::Error,
                    project: v("220"),
                    adjustment: SheetValue::Blank
                },
            ]
        );
        // An error in one line leaves that column's sum unknown, and the others known.
        assert_eq!(
            f.total_steps,
            BudgetSteps {
                sold: SheetValue::Error,
                project: v("600"),
                adjustment: v("20")
            }
        );
        assert_eq!(
            f.income
                .iter()
                .map(|l| (
                    l.cell.as_str(),
                    l.signed,
                    l.steps.sold,
                    l.steps.project,
                    l.revised,
                    l.to_date
                ))
                .collect::<Vec<_>>(),
            [
                ("B4", true, v("1000"), v("1000"), v("1000"), v("500")),
                ("B5", false, SheetValue::Blank, v("50"), v("50"), SheetValue::Blank),
            ]
        );
        // A blank column takes no room in what is sent, and one read back is blank.
        let json = serde_json::to_string(&lines[1].steps).unwrap();
        assert_eq!(
            json,
            r#"{"sold":{"state":"error"},"project":{"state":"amount","amount":"220"}}"#
        );
        assert_eq!(serde_json::from_str::<BudgetSteps>(&json).unwrap(), lines[1].steps);
    }

    // The review of #56: without Revideret projekt, an error in Budget PROJEKT or Budget reg. leaves the cost budget
    // unknown, never the other part alone (it read as 0 before: 200 stood in for Budget PROJEKT's #REF! plus 200).
    #[test]
    fn without_revideret_projekt_an_error_in_a_part_leaves_the_cost_budget_unknown() {
        let error = || Some(Cell::Error { text: "#REF!".into() });
        for (part, label) in [(2, "Budget PROJEKT"), (3, "Budget reg.")] {
            let mut sheet = sheet();
            for row in &mut sheet.rows {
                if let Some(cell) = row.get_mut(3) {
                    *cell = match cell {
                        Some(Cell::Text { .. }) => t("Budget reg."),
                        _ => n("200"),
                    };
                }
            }
            sheet.rows[6][part] = error();
            let plan = to_plan("x.xlsx", &parse_budgetark(&sheet, &ParseOptions::default()).unwrap());
            assert_eq!(
                (plan.cost_budget, plan.cost_budget_unknown),
                (None, Unknown::Unreadable),
                "an error in {label}'s total"
            );
        }
    }

    #[test]
    fn an_error_in_the_sheet_needs_attention() {
        let mut sheet = sheet();
        if let Some(cell) = sheet.rows.get_mut(5).and_then(|r| r.get_mut(4)) {
            *cell = Some(Cell::Error { text: "#REF!".into() });
        }
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let plan = to_plan("x.xlsx", &project);
        assert!(plan.needs_attention);
        // It says what: the cell without a number, by its code, so the app can say it in words.
        assert!(
            plan.problems.iter().any(|p| p.code == "error-cells"),
            "{:?}",
            plan.problems
        );
    }

    // A sheet can have thousands of errors; the Plan carries the first few and a count, each value cut short, so
    // the reading process's answer stays small and the project still reads as needing attention.
    #[test]
    fn a_sheet_with_thousands_of_errors_still_reads_as_needing_attention() {
        let mut project = parse_budgetark(&sheet(), &ParseOptions::default()).unwrap();
        let error = ImportException {
            code: ExceptionCode::ErrorCells,
            severity: Severity::Error,
            cell: Some("E6".into()),
            params: [("cells".to_owned(), "E6, ".repeat(500))].into(),
        };
        let before = project
            .exceptions
            .iter()
            .filter(|e| e.severity == Severity::Error)
            .count();
        project.exceptions.extend(std::iter::repeat_n(error, 5000));
        let plan = to_plan("x.xlsx", &project);
        assert!(plan.needs_attention);
        assert_eq!(plan.problems.len(), PROBLEMS_SHOWN);
        assert_eq!(plan.more_problems, before + 5000 - PROBLEMS_SHOWN);
        assert!(plan.problems.iter().all(|p| p.params["cells"].chars().count() <= 201));
        let bytes = serde_json::to_vec(&plan).unwrap().len();
        assert!(bytes < 16 * 1024, "{bytes} bytes");
    }

    /// A sheet with month columns, a block with its own subtotal, a line outside it and in-house labour, with
    /// invented figures: Beton is 30 over its budget, VVS has nothing spent yet.
    fn sheet_with_months() -> Sheet {
        let row = |label: &str, figures: [Option<&str>; 7]| {
            let mut row = vec![None, t(label)];
            row.extend(figures.iter().map(|f| f.and_then(n)));
            row
        };
        Sheet {
            name: "Forside".into(),
            hidden: false,
            date1904: false,
            rows: vec![
                vec![None, t("002 - Prøvevej 2")],
                vec![
                    None,
                    t("Altaner"),
                    t("Budget PROJEKT"),
                    t("Revideret projekt"),
                    t("Indt./udg. til dato"),
                    t("Før opstart"),
                    t("Marts 2026"),
                    t("April"),
                    t("Maj"),
                ],
                vec![None, t("Indtægter")],
                row(
                    "Entreprisesum",
                    [
                        Some("1000"),
                        Some("1000"),
                        Some("600"),
                        None,
                        Some("200"),
                        Some("400"),
                        None,
                    ],
                ),
                row(
                    "Indtægter i alt",
                    [
                        Some("1000"),
                        Some("1000"),
                        Some("600"),
                        None,
                        Some("200"),
                        Some("400"),
                        None,
                    ],
                ),
                vec![None, t("Eksterne omkostninger")],
                row(
                    "1 - Beton",
                    [
                        Some("100"),
                        Some("100"),
                        Some("130"),
                        Some("10"),
                        Some("60"),
                        Some("60"),
                        None,
                    ],
                ),
                row(
                    "2 - Stål",
                    [Some("200"), Some("200"), Some("50"), None, Some("50"), None, None],
                ),
                row(
                    "Altaner TOTAL:",
                    [
                        Some("300"),
                        Some("300"),
                        Some("180"),
                        Some("10"),
                        Some("110"),
                        Some("60"),
                        None,
                    ],
                ),
                row("3 - VVS", [Some("50"), Some("50"), None, None, None, None, None]),
                row(
                    "Eksterne omkostninger",
                    [
                        Some("350"),
                        Some("350"),
                        Some("180"),
                        Some("10"),
                        Some("110"),
                        Some("60"),
                        None,
                    ],
                ),
                row(
                    "Montage altaner (Timeløn)",
                    [Some("100"), Some("100"), Some("40"), None, Some("20"), Some("20"), None],
                ),
                row(
                    "Omkostninger i alt",
                    [
                        Some("450"),
                        Some("450"),
                        Some("220"),
                        Some("10"),
                        Some("130"),
                        Some("80"),
                        None,
                    ],
                ),
            ],
        }
    }

    /// A figure as the tests compare it: the amount, or the kind of unknown.
    fn shown(value: SheetValue) -> String {
        match value {
            SheetValue::Amount { amount } => amount.to_string(),
            other => format!("{other:?}"),
        }
    }

    #[test]
    fn a_budgetark_gives_its_costs_by_line_grouped_as_the_sheet_groups_them() {
        let project = parse_budgetark(&sheet_with_months(), &ParseOptions::default()).unwrap();
        let f = to_plan("002.xlsx", &project).finances;
        let shape: Vec<(GroupKind, Option<&str>, Vec<&str>)> = f
            .groups
            .iter()
            .map(|g| {
                (
                    g.kind,
                    g.label.as_deref(),
                    g.lines.iter().map(|l| l.name.as_str()).collect(),
                )
            })
            .collect();
        assert_eq!(
            shape,
            [
                (GroupKind::Sheet, Some("Altaner"), vec!["Beton", "Stål"]),
                (GroupKind::OtherExternal, None, vec!["VVS"]),
                (GroupKind::Labour, None, vec!["Montage altaner (Timeløn)"]),
            ]
        );
        // A block's sum is its lines'.
        assert_eq!(shown(f.groups[0].total.budget), "300");
        assert_eq!(shown(f.groups[0].total.left), "120");
        // Nothing spent on VVS yet: all of its budget is left.
        assert_eq!(f.groups[1].lines[0].figures.to_date, SheetValue::Blank);
        assert_eq!(shown(f.groups[1].lines[0].figures.left), "50");
        assert!(f.groups[2].lines[0].labour);
        let beton = &f.groups[0].lines[0];
        assert_eq!(beton.number.as_deref(), Some("1"));
        assert_eq!(shown(beton.figures.left), "-30", "Beton is 30 over");
        assert!(beton.figures.over());
        assert_eq!(f.more_lines, 0);
        assert!(!f.left_out);
        // The lines add up to the sheet's own total.
        assert_eq!(shown(f.total.budget), "450");
        assert_eq!(shown(f.total.to_date), "220");
        assert_eq!(shown(f.total.left), "230");
    }

    #[test]
    fn a_budgetark_gives_what_each_month_booked_and_invoiced() {
        let project = parse_budgetark(&sheet_with_months(), &ParseOptions::default()).unwrap();
        let f = to_plan("002.xlsx", &project).finances;
        let months: Vec<(Option<&str>, String, String)> = f
            .months
            .iter()
            .map(|m| (m.month.as_deref(), shown(m.figures.cost), shown(m.figures.revenue)))
            .collect();
        let month = |m: &'static str, c: &str, r: &str| (Some(m), c.to_owned(), r.to_owned());
        assert_eq!(
            months,
            [
                month("2026-03", "130", "200"),
                month("2026-04", "80", "400"),
                month("2026-05", "Blank", "Blank"),
            ]
        );
        assert_eq!(shown(f.before_start.cost), "10");
        assert_eq!(f.before_start.revenue, SheetValue::Blank);
        // By the end of each month, Før opstart included, as much as the sheet's own to date.
        let running: Vec<(String, String)> = f
            .months
            .iter()
            .map(|m| (shown(m.running.cost), shown(m.running.revenue)))
            .collect();
        let pair = |c: &str, r: &str| (c.to_owned(), r.to_owned());
        assert_eq!(running, [pair("140", "200"), pair("220", "600"), pair("220", "600")]);
    }

    // A sheet whose month columns run backwards or repeat a month can't be placed on a calendar: the Plan says so,
    // so the timeline and the portfolio's months leave it out (the review of #32).
    #[test]
    fn months_out_of_order_are_flagged() {
        let project = parse_budgetark(&sheet_with_months(), &ParseOptions::default()).unwrap();
        assert!(!to_plan("x.xlsx", &project).finances.month_problem);
        let mut sheet = sheet_with_months();
        // Marts 2026, then Februar 2026: backwards.
        sheet.rows[1][7] = t("Februar 2026");
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert!(
            project.exceptions.iter().any(|e| e.code == ExceptionCode::MonthOrder),
            "the premise: the import reports the order"
        );
        assert!(to_plan("x.xlsx", &project).finances.month_problem);
        // A heading inside the run of months that isn't a month: April's figures would have no month.
        let mut sheet = sheet_with_months();
        sheet.rows[1][7] = t("Noter");
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert!(
            project.exceptions.iter().any(|e| e.code == ExceptionCode::MonthHeader),
            "the premise: the import reports the heading"
        );
        assert!(to_plan("x.xlsx", &project).finances.month_problem);
    }

    // A figure in a month column still headed "mdr" is in no month, so a sum of the months would be short without
    // a word (the re-check of #32): the Plan says so.
    #[test]
    fn figures_in_an_unlabelled_month_are_flagged() {
        let project = parse_budgetark(&sheet_with_months(), &ParseOptions::default()).unwrap();
        assert!(!to_plan("x.xlsx", &project).finances.unlabelled_figures);
        let mut sheet = sheet_with_months();
        sheet.rows[1][8] = t("mdr");
        // A column headed "mdr" with nothing in it is a month not yet used, not a problem.
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert!(!to_plan("x.xlsx", &project).finances.unlabelled_figures);
        // 1 - Beton, in the "mdr" column.
        sheet.rows[6][8] = n("70");
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert!(
            project
                .exceptions
                .iter()
                .any(|e| e.code == ExceptionCode::ValueInUnlabelledMonth),
            "the premise: the import reports the figure"
        );
        let plan = to_plan("x.xlsx", &project);
        assert!(plan.finances.unlabelled_figures);
        assert!(!plan.finances.month_problem, "its months are still in order");
    }

    /// The test sheet with `#REF!` put into one cell, by row and column (0-based).
    fn with_error(row: usize, col: usize) -> BudgetarkProject {
        let mut sheet = sheet_with_months();
        if let Some(cell) = sheet.rows.get_mut(row).and_then(|r| r.get_mut(col)) {
            *cell = Some(Cell::Error { text: "#REF!".into() });
        }
        parse_budgetark(&sheet, &ParseOptions::default()).unwrap()
    }

    // An Excel error in a cell is not a blank: what rests on it is unknown, never counted as zero (the review of
    // #27, finding 1).
    #[test]
    fn an_error_in_spent_makes_the_line_its_block_and_the_total_unknown() {
        // Row 6 is "1 - Beton"; column 4 is Indt./udg. til dato.
        let f = to_plan("x.xlsx", &with_error(6, 4)).finances;
        let beton = &f.groups[0].lines[0].figures;
        assert_eq!(shown(beton.budget), "100");
        assert_eq!((beton.to_date, beton.left), (SheetValue::Error, SheetValue::Error));
        assert!(!beton.over(), "not over, and not on track either: unknown");
        assert_eq!(f.groups[0].total.to_date, SheetValue::Error);
        assert_eq!(f.total.to_date, SheetValue::Error);
        assert_eq!(f.total.left, SheetValue::Error);
        // Stål, beside it, is untouched.
        assert_eq!(shown(f.groups[0].lines[1].figures.to_date), "50");
    }

    #[test]
    fn an_error_in_revideret_projekt_is_unknown_not_budget_projekt() {
        // Column 3 is Revideret projekt: Budget PROJEKT (100) beside it is not the revised budget.
        let f = to_plan("x.xlsx", &with_error(6, 3)).finances;
        assert_eq!(f.groups[0].lines[0].figures.budget, SheetValue::Error);
        assert_eq!(f.total.budget, SheetValue::Error);
    }

    #[test]
    fn an_error_in_a_month_makes_that_month_and_the_running_total_from_it_unknown() {
        // Row 12 is "Omkostninger i alt"; column 6 is Marts 2026.
        let f = to_plan("x.xlsx", &with_error(12, 6)).finances;
        assert_eq!(f.months[0].figures.cost, SheetValue::Error);
        assert_eq!(f.months[0].running.cost, SheetValue::Error);
        assert_eq!(f.months[1].running.cost, SheetValue::Error);
        assert_eq!(shown(f.months[1].figures.cost), "80", "the next month itself is known");
        assert_eq!(shown(f.months[0].figures.revenue), "200");
    }

    /// The test sheet with a row put in before row `at` (0-based), its figures as in `sheet_with_months` and
    /// `#REF!` in column `error` where given.
    fn with_row(at: usize, label: &str, figures: [Option<&str>; 7], error: Option<usize>) -> BudgetarkProject {
        let mut sheet = sheet_with_months();
        let mut row = vec![None, Some(Cell::text(label))];
        row.extend(figures.iter().map(|f| f.and_then(n)));
        if let Some(cell) = error.and_then(|col| row.get_mut(col)) {
            *cell = Some(Cell::Error { text: "#REF!".into() });
        }
        sheet.rows.insert(at, row);
        parse_budgetark(&sheet, &ParseOptions::default()).unwrap()
    }

    // The import merges two rows with the same cost number into one line, adding what it can read: an error in
    // the second row must make the line unknown, not leave it at the first row's amount (the re-review of #27,
    // S1).
    #[test]
    fn an_error_in_a_row_merged_into_a_line_is_the_lines() {
        let project = with_row(
            8,
            "1 - Beton",
            [Some("0"), Some("0"), None, None, None, None, None],
            Some(4),
        );
        assert!(
            project.exceptions.iter().any(|e| e.code == ExceptionCode::MergedLines),
            "the premise: the two Beton rows are merged"
        );
        let f = to_plan("x.xlsx", &project).finances;
        let beton = f
            .groups
            .iter()
            .flat_map(|g| &g.lines)
            .find(|l| l.number.as_deref() == Some("1"))
            .unwrap();
        assert_eq!(beton.figures.to_date, SheetValue::Error);
        assert_eq!(f.total.to_date, SheetValue::Error);
    }

    // A row with nothing but an error in it has no amounts, so the import drops it: the lines' total in that
    // column is then unknown, not the sum of the rest.
    #[test]
    fn an_error_in_a_dropped_row_among_the_lines_makes_their_total_unknown() {
        let project = with_row(9, "Buffer", [None, None, None, None, None, None, None], Some(3));
        let names: Vec<&str> = project.categories.iter().map(|c| c.name.as_str()).collect();
        assert!(!names.contains(&"Buffer"), "the premise: the row is dropped: {names:?}");
        let f = to_plan("x.xlsx", &project).finances;
        assert_eq!(f.total.budget, SheetValue::Error);
        assert_eq!(shown(f.total.to_date), "220", "spent is untouched");
        assert!(
            f.groups
                .iter()
                .flat_map(|g| &g.lines)
                .all(|l| l.figures.budget != SheetValue::Error)
        );
    }

    // The sheet's own subtotal isn't added up here: an error in it leaves the lines' total as it is.
    #[test]
    fn an_error_in_the_sheets_own_subtotal_leaves_the_lines_total_known() {
        // Row 8 is "Altaner TOTAL:", column 4 Indt./udg. til dato.
        let f = to_plan("x.xlsx", &with_error(8, 4)).finances;
        assert_eq!(shown(f.total.to_date), "220");
        assert_eq!(shown(f.groups[0].total.to_date), "180");
    }

    // The import only notes errors in "Timesats" rows, whose rate isn't used: they leave the total known, however
    // many such rows there are (the re-check of #27, item 1).
    #[test]
    fn errors_in_hourly_rate_rows_leave_the_total_known() {
        let mut sheet = sheet_with_months();
        for at in [11, 11] {
            let mut row = vec![None, t("Timesats")];
            row.extend([n("400"), n("400"), Some(Cell::Error { text: "#DIV/0!".into() })]);
            sheet.rows.insert(at, row);
        }
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        let f = to_plan("x.xlsx", &project).finances;
        assert_eq!(shown(f.total.to_date), "220");
        assert!(!to_plan("x.xlsx", &project).needs_attention);
    }

    // An error in a row between "Indtægter i alt" and the first cost line counts too (item 2).
    #[test]
    fn an_error_just_above_the_first_cost_line_makes_the_total_unknown() {
        // Row 6 is "1 - Beton": put in before it.
        let project = with_row(6, "Buffer", [None, None, None, None, None, None, None], Some(3));
        assert_eq!(to_plan("x.xlsx", &project).finances.total.budget, SheetValue::Error);
    }

    // The "Eksterne omkostninger" total isn't added up, even when the import drops it for being all zeros (item 3).
    #[test]
    fn an_error_in_the_external_costs_total_leaves_the_lines_total_known() {
        let mut sheet = sheet_with_months();
        // Row 10 is the "Eksterne omkostninger" total: all zeros, and #REF! in Revideret projekt.
        sheet.rows[10] = vec![
            None,
            t("Eksterne omkostninger"),
            n("0"),
            Some(Cell::Error { text: "#REF!".into() }),
            n("0"),
        ];
        let project = parse_budgetark(&sheet, &ParseOptions::default()).unwrap();
        assert_eq!(shown(to_plan("x.xlsx", &project).finances.total.budget), "450");
    }

    #[test]
    fn a_number_past_eighteen_digits_is_too_large_not_an_error() {
        let project = with_row(
            9,
            "4 - Kran",
            [Some("1E20"), Some("1E20"), None, None, None, None, None],
            None,
        );
        let f = to_plan("x.xlsx", &project).finances;
        let kran = f
            .groups
            .iter()
            .flat_map(|g| &g.lines)
            .find(|l| l.number.as_deref() == Some("4"))
            .unwrap();
        assert_eq!(kran.figures.budget, SheetValue::TooLarge);
        assert_eq!(f.total.budget, SheetValue::TooLarge);
    }

    // The total is every line's, those past the first hundred too (the re-review of #27, N3).
    #[test]
    fn the_total_covers_lines_past_the_first_hundred() {
        let mut project = parse_budgetark(&sheet_with_months(), &ParseOptions::default()).unwrap();
        let stål = project.categories[1].clone();
        project.categories.extend(std::iter::repeat_n(stål, 200));
        let f = to_plan("x.xlsx", &project).finances;
        assert_eq!(f.groups.iter().map(|g| g.lines.len()).sum::<usize>(), COST_LINES_SHOWN);
        // 450 in the sheet and 200 more lines of 200.
        assert_eq!(shown(f.total.budget), "40450");
        assert_eq!(shown(f.total.to_date), "10220");
    }

    #[test]
    fn a_title_of_any_length_is_cut_short() {
        let mut project = parse_budgetark(&sheet_with_months(), &ParseOptions::default()).unwrap();
        project.name = "Prøvevej ".repeat(40_000);
        project.number = "7".repeat(40_000);
        let plan = to_plan("x.xlsx", &project);
        assert!(plan.name.chars().count() <= QUOTED_CHARS + 1);
        assert!(plan.number.chars().count() <= PROJECT_NUMBER_CHARS + 1);
        assert!(serde_json::to_vec(&plan).unwrap().len() < 64 * 1024);
    }

    #[test]
    fn still_too_large_without_lines_and_months_a_plan_leaves_out_its_problems_but_counts_them() {
        let project = with_error(6, 4);
        let plan = to_plan("x.xlsx", &project);
        let problems = plan.problems.len() + plan.more_problems;
        assert!(problems > 0, "the premise: the sheet has problems");
        let fitted = fit(plan, 10);
        assert!(fitted.finances.left_out && fitted.problems.is_empty());
        assert_eq!(fitted.more_problems, problems);
        assert!(fitted.needs_attention);
    }

    #[test]
    fn a_line_break_in_the_sheets_text_is_a_space() {
        assert_eq!(cut("Container\nleje\tog\u{1}kran", 80), "Container leje ogkran");
        assert_eq!(cut("Container\r\nleje\rog\u{2028}kran", 80), "Container leje og kran");
        // Marks that reorder text unseen are dropped.
        assert_eq!(cut("Beton\u{202E}tset\u{2066}x\u{2069}\u{200F}", 80), "Betontsetx");
        assert_eq!(cut("\u{061C}123-456", 80), "123-456");
        assert_eq!(cut("abc", 2), "ab…");
        assert_eq!(cut("ab", 2), "ab");
    }

    /// The test sheet with `lines` more cost lines and `months` more month columns, every text filled with
    /// `text` and every figure 17 digits long.
    fn swollen(lines: usize, months: usize, text: &str) -> BudgetarkProject {
        let mut project = parse_budgetark(&sheet_with_months(), &ParseOptions::default()).unwrap();
        let wide = "12345678901234567";
        let mut long = project.categories[0].clone();
        long.name = text.repeat(1000);
        long.number = Some(text.repeat(1000));
        long.line.revised = Some(wide.into());
        long.line.to_date = Some(format!("-{wide}"));
        long.line.months = vec![Some(wide.into()); 5000];
        // Every line its own block, so every line carries a block label and a block sum.
        project.categories.extend((0..lines).map(|i| {
            let mut c = long.clone();
            c.group = GroupKey::Sheet {
                label: format!("{i}{}", text.repeat(1000)),
            };
            c
        }));
        let mut month = project.months[0].clone();
        month.label = text.repeat(1000);
        project.months.extend(std::iter::repeat_n(month, months));
        let n = project.months.len();
        project.cost_total.months.resize(n, Some(wide.into()));
        project.revenue_total.months.resize(n, Some(format!("-{wide}")));
        // And 5,000 problems, each quoting long text.
        let error = ImportException {
            code: ExceptionCode::UnknownRow,
            severity: Severity::Error,
            cell: Some("B9".into()),
            params: [
                ("label".to_owned(), text.repeat(1000)),
                ("cells".to_owned(), text.repeat(1000)),
            ]
            .into(),
        };
        project.exceptions.extend(std::iter::repeat_n(error, 5000));
        project
    }

    // A sheet can hold thousands of cost lines and month columns with long text in them; the Plan carries the
    // first ones, cut short, and counts the rest.
    #[test]
    fn a_sheet_with_thousands_of_lines_and_months_carries_the_first_and_counts_the_rest() {
        let project = swollen(5000, 5000, "Beton ");
        let f = to_plan("x.xlsx", &project).finances;
        assert!(!f.left_out);
        let shown_lines: usize = f.groups.iter().map(|g| g.lines.len()).sum();
        assert_eq!(shown_lines, COST_LINES_SHOWN);
        assert_eq!(f.more_lines, project.categories.len() - COST_LINES_SHOWN);
        assert_eq!(f.months.len(), MONTHS_SHOWN);
        assert_eq!(f.more_months, project.months.len() - MONTHS_SHOWN);
        // The total covers every line, those not shown too: 5,000 budgets of 17 digits are too large to write.
        assert_eq!(f.total.budget, SheetValue::TooLarge);
        let longest = |text: &str| text.chars().count();
        let lines = || f.groups.iter().flat_map(|g| &g.lines);
        assert!(lines().all(|l| longest(&l.name) <= NAME_CHARS + 1));
        assert!(lines().all(|l| l.number.as_deref().map_or(0, longest) <= NUMBER_CHARS + 1));
        assert!(
            f.groups
                .iter()
                .all(|g| g.label.as_deref().map_or(0, longest) <= NAME_CHARS + 1)
        );
        assert!(f.months.iter().all(|m| longest(&m.label) <= LABEL_CHARS + 1));
    }

    // Whatever the sheet holds, the reading process's answer stays under its cap (`isolated::MAX_OUTPUT`, 256 KiB):
    // control characters (six bytes each in JSON) are dropped, and past `PLAN_BYTES` the lines and months are left
    // out rather than lose the whole file (the review of #27, finding 3).
    #[test]
    fn the_widest_sheet_still_fits_the_reading_process_answer() {
        for text in ["\u{1}", "\u{1F9F1}", "æ", "a"] {
            let plan = to_plan("x.xlsx", &swollen(5000, 5000, text));
            let bytes = serde_json::to_vec(&plan).unwrap().len();
            assert!(bytes <= PLAN_BYTES, "{text:?}: {bytes} bytes");
            assert!(plan.needs_attention && plan.problems.len() == PROBLEMS_SHOWN);
            // No control character is left in any text.
            let lines = || plan.finances.groups.iter().flat_map(|g| &g.lines);
            assert!(lines().all(|l| !l.name.chars().any(char::is_control)));
            assert!(
                plan.finances
                    .months
                    .iter()
                    .all(|m| !m.label.chars().any(char::is_control))
            );
            assert!(
                plan.problems
                    .iter()
                    .flat_map(|p| p.params.values())
                    .all(|v| !v.chars().any(char::is_control))
            );
        }
        // A real sheet's text is nowhere near: nothing is left out.
        assert!(
            !to_plan("x.xlsx", &swollen(20, 36, "Container/Byggeplads "))
                .finances
                .left_out
        );
    }

    #[test]
    fn past_its_size_a_plan_leaves_out_its_lines_and_months_and_keeps_the_rest() {
        let project = parse_budgetark(&sheet_with_months(), &ParseOptions::default()).unwrap();
        let plan = to_plan("002.xlsx", &project);
        assert!(!plan.finances.groups.is_empty() && !plan.finances.left_out);
        let size = serde_json::to_vec(&plan).unwrap().len();
        assert_eq!(
            fit(plan.clone(), size),
            plan,
            "at its size exactly, nothing is left out"
        );
        let fitted = fit(plan.clone(), size - 1);
        assert!(fitted.finances.left_out);
        assert!(fitted.finances.groups.is_empty() && fitted.finances.months.is_empty());
        assert_eq!(
            (fitted.number, fitted.cost_budget, fitted.cost_to_date),
            (plan.number, plan.cost_budget, plan.cost_to_date)
        );
    }

    /// A sheet as an export page, to write a real workbook from: text as text, numbers as numbers.
    fn page(sheet: &Sheet) -> crate::xlsx_write::Page {
        use crate::xlsx_write::{Line as XLine, Look, Page, Value};
        Page {
            name: sheet.name.clone(),
            rows: sheet
                .rows
                .iter()
                .map(|row| XLine {
                    cells: row
                        .iter()
                        .map(|cell| match cell {
                            Some(Cell::Text { text }) => Some(Value::Text {
                                text: text.clone(),
                                input: false,
                            }),
                            Some(Cell::Number { text }) => Some(Value::Amount {
                                amount: text.clone(),
                                input: false,
                            }),
                            _ => None,
                        })
                        .collect(),
                    look: Look::Plain,
                })
                .collect(),
            freeze_rows: 0,
            freeze_columns: 0,
            ..Page::default()
        }
    }

    fn named(name: &str, rows: Vec<Vec<Option<Cell>>>) -> Sheet {
        Sheet {
            name: name.into(),
            hidden: false,
            date1904: false,
            rows,
        }
    }

    /// An invented payment plan with invented contact details in its header block.
    fn payments() -> Sheet {
        named(
            "Faktureringsskema",
            vec![
                vec![t("Kunde: Testkunde ApS"), None, None, t("Tilbudsnr.:"), n("4711")],
                vec![t("kunde@example.invalid"), None, None, t("Sælger:"), t("NN")],
                vec![t("Tlf. 11 22 33 44")],
                vec![t("CVR 87654321")],
                vec![t("Projekt: Testvej 1")],
                vec![
                    t("Kontraktsum, jf. entreprisekontrakt af 1. marts 2026"),
                    None,
                    n("1000"),
                ],
                vec![None, t("Inkl. moms"), t("Ekskl. moms"), t("Dato"), t("Nr."), t("Beløb")],
                vec![
                    t("Betaling ved underskrift"),
                    n("500"),
                    n("400"),
                    n("46083"),
                    t("1043"),
                    n("400"),
                ],
                vec![t("Betaling ved godkendt aflevering"), n("750"), n("600")],
                vec![
                    t("Tillægsaftale nr. 1 - ekstra dør"),
                    n("125"),
                    n("100"),
                    None,
                    None,
                    None,
                    t("Indekseres IKKE jf. kontrakt"),
                ],
                vec![t("Faktureret:"), None, n("400")],
                vec![t("Ej Faktureret:"), None, n("700")],
            ],
        )
    }

    fn hours() -> Sheet {
        named(
            "Timeregistrering",
            vec![
                vec![t("001 - Testvej 1")],
                vec![None, t("Antal timer"), t("Antal"), t("Samlet timer")],
                vec![t("Altaner")],
                vec![t("Montage af altan"), n("6.666666666667"), n("2"), n("13.333333333333")],
                vec![t("Samlet timetal budget"), None, None, n("13.333333333333")],
                vec![t("Samlet timetal produceret"), None, None, n("0")],
                vec![t("Forbrugte timer (kommer fra Øko)"), None, None, n("0")],
            ],
        )
    }

    /// Writes the sheets as one real workbook and reads it as the folder's reader does. (The writer takes 12 decimals,
    /// so the hours are 13.333333333333 rather than a float's 13.333333333333332.)
    fn read_workbook(name: &str, sheets: &[Sheet]) -> Result<Plan, FileCode> {
        let book = crate::xlsx_write::Book {
            sheets: sheets.iter().map(page).collect(),
        };
        let bytes = crate::xlsx_write::write_xlsx(&book).unwrap();
        let size = u64::try_from(bytes.len()).unwrap();
        plan_from_bytes(bytes, name, size)
    }

    #[test]
    fn a_workbook_with_a_payment_plan_and_hours_carries_both_and_never_the_customers_details() {
        let plan = read_workbook("001.xlsx", &[sheet(), payments(), hours()]).unwrap();
        let payments = plan.payment_plan.as_ref().unwrap();
        assert_eq!(payments.problem, None);
        let labels: Vec<&str> = payments.items.iter().map(|i| i.label.as_str()).collect();
        assert_eq!(
            labels,
            [
                "Betaling ved underskrift",
                "Betaling ved godkendt aflevering",
                "Tillægsaftale nr. 1 - ekstra dør"
            ]
        );
        let invoice = payments.items[0].invoice.as_ref().unwrap();
        assert_eq!(
            (invoice.date.as_deref(), invoice.number.as_deref()),
            (Some("2026-03-02"), Some("1043"))
        );
        assert_eq!(
            payments.invoiced.amount().map(|a| a.to_string()).as_deref(),
            Some("400")
        );
        assert_eq!(payments.notes, ["Indekseres IKKE jf. kontrakt"]);
        let hours = plan.hours.as_ref().unwrap();
        assert_eq!(
            hours
                .budget
                .and_then(SheetValue::amount)
                .map(|a| a.to_string())
                .as_deref(),
            Some("13.333333")
        );
        assert_eq!(hours.produced, Some(SheetValue::Blank), "0 that nobody filled in");
        assert_eq!(hours.sections.len(), 1);
        // What crosses to the app holds none of the header block.
        let json = serde_json::to_string(&plan).unwrap();
        for personal in [
            "Testkunde",
            "kunde@example.invalid",
            "11 22 33 44",
            "87654321",
            "4711",
            "Sælger",
        ] {
            assert!(!json.contains(personal), "{personal}");
        }
    }

    #[test]
    fn a_workbook_without_them_reads_exactly_as_before() {
        let plan = read_workbook("002.xlsx", &[sheet()]).unwrap();
        let project = parse_budgetark(&sheet(), &ParseOptions::default()).unwrap();
        assert_eq!(plan, to_plan("002.xlsx", &project));
        assert_eq!((plan.payment_plan, plan.hours), (None, None));
    }

    #[test]
    fn a_file_that_is_only_a_payment_plan_or_hours_is_not_a_budgetark() {
        assert_eq!(read_workbook("003.xlsx", &[payments()]), Err(FileCode::NotABudgetark));
        assert_eq!(
            read_workbook("004.xlsx", &[payments(), hours()]),
            Err(FileCode::NotABudgetark)
        );
    }

    #[test]
    fn a_payment_plan_that_cant_be_read_says_why_and_the_budgetark_still_reads() {
        let broken = named("Faktureringsskema", vec![vec![t("Faktureringsskema")]]);
        let plan = read_workbook("005.xlsx", &[sheet(), broken]).unwrap();
        assert_eq!(plan.payment_plan.unwrap().problem.unwrap().code, "no-header");
        assert!(plan.revenue.is_some());
    }

    #[test]
    fn past_its_size_a_plan_leaves_out_the_hours_by_section_first_then_the_payment_rows() {
        use omnie_core::sheets::{HoursSection, HoursTask, Invoice, PaymentItem, PaymentKind};
        let project = parse_budgetark(&sheet_with_months(), &ParseOptions::default()).unwrap();
        let wide = "\u{1F9F1}".repeat(500);
        let task = HoursTask {
            label: wide.clone(),
            cell: "A1".into(),
            hours: SheetValue::Blank,
            warning: Some(wide.clone()),
        };
        let item = PaymentItem {
            kind: PaymentKind::Milestone,
            label: wide.clone(),
            cell: "A1".into(),
            incl_vat: SheetValue::Blank,
            excl_vat: SheetValue::Blank,
            invoice: Some(Invoice {
                date: Some(wide.clone()),
                number: Some(wide.clone()),
                amount: SheetValue::Blank,
            }),
        };
        let companions = Companions {
            payment_plan: Some(PaymentPlan {
                items: vec![item; omnie_core::sheets::PAYMENT_ITEMS_SHOWN],
                notes: vec![wide.clone(); omnie_core::sheets::NOTES_SHOWN],
                ..PaymentPlan::default()
            }),
            hours: Some(HoursPlan {
                budget: Some(SheetValue::Blank),
                sections: vec![
                    HoursSection {
                        label: Some(wide.clone()),
                        hours: SheetValue::Blank,
                        tasks: vec![task; 4],
                    };
                    omnie_core::sheets::HOURS_SECTIONS_SHOWN
                ],
                ..HoursPlan::default()
            }),
            offer: Some(Offer {
                lines: vec![
                    omnie_core::sheets::OfferLine {
                        kind: omnie_core::sheets::OfferLineKind::Item,
                        label: wide.clone(),
                        detail: Some(wide.clone()),
                        cell: "A1".into(),
                        quantity: SheetValue::Blank,
                        unit: SheetValue::Blank,
                        total: SheetValue::Blank,
                    };
                    omnie_core::sheets::OFFER_LINES_SHOWN
                ],
                terms: vec![wide.clone(); omnie_core::sheets::OFFER_TERMS_SHOWN],
                ..Offer::default()
            }),
        };
        let plan = with_companions(to_plan("006.xlsx", &project), companions.clone());
        assert!(serde_json::to_vec(&plan).unwrap().len() <= PLAN_BYTES);
        let hours = plan.hours.as_ref().unwrap();
        assert!(
            hours.left_out && hours.sections.is_empty(),
            "the hours by section went first"
        );
        assert_eq!(hours.budget, Some(SheetValue::Blank), "the hours' figures stay");
        // Cut to the Plan's limits, the payment rows still fit beside the lines and months.
        let payments = plan.payment_plan.as_ref().unwrap();
        assert!(!payments.left_out && payments.items.len() == omnie_core::sheets::PAYMENT_ITEMS_SHOWN);
        assert!(
            payments
                .items
                .iter()
                .all(|i| i.label.chars().count() <= ROW_LABEL_CHARS + 1)
        );
        assert!(!plan.finances.left_out);
        // With room for nothing, the payment rows go too, and are counted.
        let tight = fit(plan.clone(), 2000);
        let payments = tight.payment_plan.unwrap();
        assert!(payments.left_out && payments.items.is_empty() && payments.notes.is_empty());
        assert_eq!(
            (payments.more_items, payments.more_notes),
            (omnie_core::sheets::PAYMENT_ITEMS_SHOWN, omnie_core::sheets::NOTES_SHOWN)
        );
        assert!(tight.finances.left_out);
        // The offer's lines and terms went before the payment rows; how many stays.
        let offer = tight.offer.unwrap();
        assert!(offer.left_out && offer.lines.is_empty() && offer.terms.is_empty());
        assert_eq!(
            (offer.more_lines, offer.more_terms),
            (
                omnie_core::sheets::OFFER_LINES_SHOWN,
                omnie_core::sheets::OFFER_TERMS_SHOWN
            )
        );
    }
}
