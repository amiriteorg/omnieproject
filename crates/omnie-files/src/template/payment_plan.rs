//! The payment plan ("Faktureringsskema"): the contract sum, the milestones and change orders with their amounts
//! incl. and ex. VAT and what was invoiced on each, the sheet's own totals, and its notes.
//!
//! How each part is found:
//! - **Column headings:** the first row with both "Inkl. moms" and "Ekskl. moms". "Dato", "Nr." and "Beløb" (under
//!   the over-heading "Faktureret ekskl. moms") are looked for in that row, then the one under it, then the one above.
//!   Without the row the sheet is `no-header`; without any of the other three, `missing-columns`.
//! - **Contract sum:** the first cell anywhere whose text starts "Kontraktsum", and the first figure right of it.
//!   This is the only text read above the column headings: the customer's details are up there, and never read.
//! - **Rows**, under the headings until "Faktureret:" or "Ej Faktureret:": a row's label is its first text left of
//!   the amount columns.
//!   - A label starting "Tillægsaftale", "Tillæg", "Ekstraarbejde", "Aftaleseddel", "Tilvalg", "Fradrag" or "Ændring"
//!     is a change order; any other label with a figure (or starting "Betaling") is a milestone. A label with no
//!     figure is a note.
//!   - The label column is, of the columns left of the amounts, the one with the most text among the rows with an
//!     amount (a stray note further left never is); text further right is never a row's label. Amounts that no row
//!     names are `no-labels`, never a plan of nothing. A row
//!     whose label column is empty and holds nothing but 0 is a placeholder (a formula that came out as "") and
//!     skipped; with figures in Inkl./Ekskl. moms, it is a line of sums, whatever text sits further right (in v5 the
//!     grand total's row carries "Faktureret:" and its amount): the last of them is the sheet's own grand total. A
//!     label "I alt", "Total" or "Samlet" states it too.
//!   - A row is invoiced when it has an invoice date, an invoice number, or an invoiced amount other than 0.
//! - **Totals:** "Faktureret:" and "Ej Faktureret:" anywhere under the headings, each with the first figure right of
//!   it. Omnie adds the rows up itself as well; the page compares the two.
//! - **Notes:** text right of the invoice columns, and labels without a figure. Where any text of a row looks like
//!   contact details ([`super::looks_personal`]: "Bygherre:" beside the owner's name), the row's free text is held
//!   back whole, each text counted in `withheld`. A milestone's or change order's own label is the user's own work
//!   description and stays unless it looks so itself (it is shown in the app and its export only, never to an AI).
//! - **The stated total's row** is kept: above the first change order it is the instalments' subtotal, and the page
//!   doesn't set it against the rows' total, change orders and all.

use omnie_core::overview::SheetValue;
use omnie_core::sheets::{
    ContractSum, Invoice, NOTES_SHOWN, PAYMENT_ITEMS_SHOWN, PaymentItem, PaymentKind, PaymentPlan, SheetProblem,
    StatedTotals,
};

use super::{Grid, date_cell, is_empty, looks_personal, plain_text, value};
use crate::cell::{Sheet, cell_ref};

const INCL: [&str; 3] = ["inklmoms", "inclmoms", "inkmoms"];
const EXCL: [&str; 5] = ["eksklmoms", "ekslmoms", "eksmoms", "exmoms", "exclmoms"];
const DATE: [&str; 2] = ["dato", "fakturadato"];
const NUMBER: [&str; 4] = ["nr", "fakturanr", "nummer", "fakturanummer"];
const AMOUNT: [&str; 2] = ["beloeb", "fakturabeloeb"];
const CHANGE_ORDER: [&str; 7] = [
    "tillaegsaftale",
    "tillaeg",
    "ekstraarbejde",
    "aftaleseddel",
    "tilvalg",
    "fradrag",
    "aendring",
];
const STATED_TOTAL: [&str; 3] = ["ialt", "total", "samlet"];

/// Money is read to the øre.
const PLACES: usize = 2;

fn find_in(grid: &Grid<'_>, row: usize, names: &[&str]) -> Option<usize> {
    grid.texts(row)
        .iter()
        .find(|t| names.contains(&t.key.as_str()))
        .map(|t| t.col)
}

struct Columns {
    incl: usize,
    excl: usize,
    date: usize,
    number: usize,
    amount: usize,
    /// The first row under the headings.
    first: usize,
}

impl Columns {
    fn first_figure(&self) -> usize {
        self.incl.min(self.excl)
    }

    fn holds(&self, col: usize) -> bool {
        [self.incl, self.excl, self.date, self.number, self.amount].contains(&col)
    }
}

/// The headings: the first row with "Inkl. moms" and "Ekskl. moms" that has "Dato", "Nr." and "Beløb" in it, the
/// row under it or the one above. A row with the two VAT headings but not the others (a small table of the contract
/// sum above the customer's details) is passed over; where no row has them all, the first is `missing-columns`.
fn columns(grid: &Grid<'_>) -> Result<Columns, SheetProblem> {
    let mut first_problem: Option<SheetProblem> = None;
    for header in 0..grid.rows() {
        let (Some(incl), Some(excl)) = (find_in(grid, header, &INCL), find_in(grid, header, &EXCL)) else {
            continue;
        };
        let near = [Some(header), header.checked_add(1), header.checked_sub(1)];
        let mut last_row = header;
        let mut find = |names: &[&str]| {
            near.iter().flatten().find_map(|&r| {
                let col = find_in(grid, r, names)?;
                last_row = last_row.max(r);
                Some(col)
            })
        };
        let (date, number, amount) = (find(&DATE), find(&NUMBER), find(&AMOUNT));
        if let (Some(date), Some(number), Some(amount)) = (date, number, amount) {
            return Ok(Columns {
                incl,
                excl,
                date,
                number,
                amount,
                first: last_row.saturating_add(1),
            });
        }
        if first_problem.is_none() {
            let missing: Vec<&str> = [(date, "Dato"), (number, "Nr."), (amount, "Beløb")]
                .into_iter()
                .filter(|(col, _)| col.is_none())
                .map(|(_, name)| name)
                .collect();
            first_problem = Some(SheetProblem::new("missing-columns", &[("columns", missing.join(", "))]));
        }
    }
    Err(first_problem.unwrap_or_else(|| SheetProblem::new("no-header", &[])))
}

fn kind_of(label_key: &str) -> Option<PaymentKind> {
    if CHANGE_ORDER.iter().any(|p| label_key.starts_with(p)) {
        Some(PaymentKind::ChangeOrder)
    } else if label_key.starts_with("betaling") {
        Some(PaymentKind::Milestone)
    } else {
        None
    }
}

/// The label column: of the columns left of the amounts, the one with the most text among the rows that have an
/// amount incl. or ex. VAT (the leftmost of equals). A stray note further left, in a row without amounts, never is.
fn label_column(grid: &Grid<'_>, cols: &Columns) -> Option<usize> {
    let mut counts: Vec<usize> = vec![0; cols.first_figure()];
    for r in cols.first..grid.rows() {
        let has_amount = [cols.incl, cols.excl]
            .into_iter()
            .any(|c| value(grid.cell(r, c), PLACES) != SheetValue::Blank);
        if !has_amount {
            continue;
        }
        for t in grid.texts(r).iter().filter(|t| t.col < cols.first_figure()) {
            if let Some(n) = counts.get_mut(t.col) {
                *n += 1;
            }
        }
    }
    let best = counts.iter().copied().max().filter(|&n| n > 0)?;
    counts.iter().position(|&n| n == best)
}

/// The notes being kept: the first [`NOTES_SHOWN`], the rest counted.
#[derive(Default)]
struct Notes {
    kept: Vec<String>,
    more: usize,
}

impl Notes {
    fn push(&mut self, text: String) {
        if self.kept.len() < NOTES_SHOWN {
            self.kept.push(text);
        } else {
            self.more += 1;
        }
    }
}

/// Reads a payment plan sheet. Its name isn't looked at: [`super::find_companions`] decides which sheet is one.
pub fn parse_payment_plan(sheet: &Sheet) -> Result<PaymentPlan, SheetProblem> {
    let grid = Grid::new(sheet);
    let cols = columns(&grid)?;
    let mut plan = PaymentPlan {
        sheet: sheet.name.clone(),
        ..PaymentPlan::default()
    };

    // The contract sum: the only line read above the headings, and only its own cell and figure.
    'contract: for r in 0..grid.rows() {
        for t in grid.texts(r) {
            if t.key.starts_with("kontraktsum") {
                // Its label is held back where any text in its row looks like contact details.
                let label = if grid.texts(r).iter().any(|x| x.personal) {
                    plan.withheld += 1;
                    String::new()
                } else {
                    t.text.clone()
                };
                plan.contract = Some(ContractSum {
                    label,
                    cell: cell_ref(r, t.col),
                    amount: grid.value_right(r, t.col, PLACES),
                });
                break 'contract;
            }
        }
    }

    let label_col = label_column(&grid, &cols);
    let mut items: Vec<PaymentItem> = Vec::new();
    let mut notes = Notes::default();
    let mut in_totals = false;
    let mut stated = StatedTotals::default();
    let mut any_amount = false;
    let mut unreadable: Vec<String> = Vec::new();
    let is_total_label = |k: &str| matches!(k, "faktureret" | "ejfaktureret");
    for r in cols.first..grid.rows() {
        let row_texts = grid.texts(r);
        // Rows under the totals' first label hold notes only; the row with that label is read for its sums too.
        let after_totals = in_totals;
        // The totals, wherever in the row their label is, and the cells their figures were read from.
        let mut total_cells: Vec<usize> = Vec::new();
        for t in row_texts {
            let slot = match t.key.as_str() {
                "faktureret" => &mut stated.invoiced,
                "ejfaktureret" => &mut stated.not_invoiced,
                _ => continue,
            };
            // Text where its figure belongs is unknown with its cell, never passed over.
            let found = grid.filled_right(r, t.col, PLACES, &mut unreadable);
            *slot = Some(found.map_or(SheetValue::Blank, |(_, v)| v));
            total_cells.extend(found.map(|(c, _)| c));
            in_totals = true;
        }
        // A row's label is the text in the label column; text further right never is.
        let label = row_texts.iter().find(|t| Some(t.col) == label_col);
        let incl = value(grid.cell(r, cols.incl), PLACES);
        let excl = value(grid.cell(r, cols.excl), PLACES);
        // A date only where the cell is one; anything else there is text, checked with the rest of the row.
        let (inv_date, date_text) = date_cell(grid.cell(r, cols.date), sheet.date1904);
        let inv_number = plain_text(grid.cell(r, cols.number));
        let inv_amount = value(grid.cell(r, cols.amount), PLACES);
        let invoiced = inv_date.is_some() || inv_number.is_some() || !is_empty(inv_amount);
        // Contact details anywhere in the row, left of the label column, in the invoice's date or number columns
        // included, hold back every text of the row: its label, its notes, its invoice number, its other text.
        let row_personal = row_texts.iter().any(|t| t.personal)
            || inv_number.as_deref().is_some_and(looks_personal)
            || date_text.as_deref().is_some_and(looks_personal);
        any_amount |= !after_totals && !(is_empty(incl) && is_empty(excl));

        // What the row is: an item, a stated total, a placeholder, or text that is only notes.
        let mut item: Option<(PaymentKind, &str)> = None;
        let mut label_is_note = false;
        match label {
            Some(t) if is_total_label(&t.key) => {}
            Some(t) if after_totals => {
                label_is_note = !STATED_TOTAL.iter().any(|p| t.key.starts_with(p)) && !t.key.starts_with("kontraktsum");
            }
            Some(t) if t.key.starts_with("kontraktsum") => {}
            Some(t)
                if STATED_TOTAL
                    .iter()
                    .any(|p| t.key == *p || t.key.starts_with(&format!("{p}ekskl"))) =>
            {
                stated.total = Some(excl);
                stated.total_row = Some(r + 1);
            }
            Some(t) => {
                let has_figures = incl != SheetValue::Blank || excl != SheetValue::Blank || invoiced;
                match kind_of(&t.key) {
                    Some(kind) => item = Some((kind, t.text.as_str())),
                    None if has_figures => item = Some((PaymentKind::Milestone, t.text.as_str())),
                    None => label_is_note = true,
                }
            }
            None => {
                // An empty label column: a placeholder (nothing in it but 0) or a line of sums, whatever text sits
                // further right ("Faktureret:" and its amount). The last line of sums is the grand total; a figure a
                // total's label was read from isn't one.
                let sums = [cols.incl, cols.excl]
                    .into_iter()
                    .any(|c| !total_cells.contains(&c) && !is_empty(value(grid.cell(r, c), PLACES)));
                if sums && !total_cells.contains(&cols.excl) {
                    stated.total = Some(excl);
                    stated.total_row = Some(r + 1);
                }
            }
        }

        // The row's free text: the label where it is a note, text right of the amounts that isn't a heading's cell or
        // a total's label, and text in the date column that isn't a date. Held back whole, each text counted, where
        // the row looks like contact details ("Bygherre:" beside a name).
        let mut free: Vec<&str> = row_texts
            .iter()
            .filter(|t| {
                let is_label = label.is_some_and(|l| l.col == t.col);
                (is_label && label_is_note)
                    || (!is_label && !cols.holds(t.col) && t.col > cols.first_figure() && !is_total_label(&t.key))
            })
            .map(|t| t.text.as_str())
            .collect();
        // ("Faktureret:" in the date column is the totals' label, read above.)
        free.extend(date_text.as_deref().filter(|t| !is_total_label(&super::key(t))));
        let inv_number = if row_personal {
            plan.withheld += free.len() + usize::from(inv_number.is_some());
            None
        } else {
            for text in free {
                notes.push(text.to_owned());
            }
            inv_number
        };

        if let Some((kind, text)) = item {
            let label = if row_personal {
                plan.withheld += 1;
                String::new()
            } else {
                text.to_owned()
            };
            if kind == PaymentKind::ChangeOrder && plan.first_change_order_row.is_none() {
                plan.first_change_order_row = Some(r + 1);
            }
            items.push(PaymentItem {
                kind,
                label,
                cell: cell_ref(r, label_col.unwrap_or(0)),
                incl_vat: incl,
                excl_vat: excl,
                invoice: invoiced.then_some(Invoice {
                    date: inv_date,
                    number: inv_number,
                    amount: inv_amount,
                }),
            });
        }
    }
    // Amounts that no row names: said, never a plan of nothing.
    if items.is_empty() && any_amount {
        return Err(SheetProblem::new("no-labels", &[]));
    }

    plan.total = items.iter().fold(SheetValue::Blank, |sum, i| sum.plus(i.excl_vat));
    plan.invoiced = items
        .iter()
        .filter_map(|i| i.invoice.as_ref())
        .fold(SheetValue::Blank, |sum, inv| sum.plus(inv.amount));
    plan.invoiced_without_amount = items
        .iter()
        .filter_map(|i| i.invoice.as_ref())
        .filter(|inv| inv.amount == SheetValue::Blank)
        .count();
    plan.not_invoiced = plan.total.minus(plan.invoiced);
    plan.stated = stated;
    plan.more_items = items.len().saturating_sub(PAYMENT_ITEMS_SHOWN);
    items.truncate(PAYMENT_ITEMS_SHOWN);
    plan.items = items;
    plan.notes = notes.kept;
    plan.unreadable = unreadable;
    plan.more_notes = notes.more;
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cell::{Cell, Row};
    use omnie_core::Amount;

    fn t(text: &str) -> Option<Cell> {
        Some(Cell::text(text))
    }
    fn n(text: &str) -> Option<Cell> {
        Some(Cell::number(text))
    }
    fn amount(text: &str) -> SheetValue {
        SheetValue::of(Amount::parse(text).unwrap())
    }

    /// An invented payment plan, as the template lays it out, `shift` columns to the right; the header block holds
    /// invented contact details.
    fn sheet(shift: usize) -> Sheet {
        let row = |cells: Vec<Option<Cell>>| -> Row {
            let mut row: Row = vec![None; shift];
            row.extend(cells);
            row
        };
        let rows = vec![
            row(vec![t("Kunde: Testkunde ApS"), None, None, t("Tilbudsnr.:"), n("4711")]),
            row(vec![t("kunde@example.invalid"), None, None, t("Sælger:"), t("NN")]),
            row(vec![
                t("Tlf. 11 22 33 44"),
                None,
                None,
                t("Rådgiver:"),
                t("Rådgiver Eksempel"),
            ]),
            row(vec![t("CVR 87654321"), None, None, t("Adm."), t("XY")]),
            row(vec![
                t("Projekt: Eksempelvej 1, 9999 Testby"),
                None,
                None,
                t("Bygherre:"),
                t("Ejerforening Eksempel"),
            ]),
            row(vec![]),
            row(vec![
                t("Kontraktsum, jf. entreprisekontrakt af 1. marts 2026"),
                None,
                n("500000"),
            ]),
            row(vec![None, None, None, t("Faktureret ekskl. moms")]),
            row(vec![
                None,
                t("Inkl. moms"),
                t("Ekskl.  moms"),
                t("Dato"),
                t("Nr."),
                t("Beløb"),
            ]),
            row(vec![
                t("Betaling ved underskrift"),
                n("125000"),
                n("100000"),
                n("46083"),
                t("1043"),
                n("100000"),
            ]),
            row(vec![t("Betaling ved opnåelse af byggetilladelse"), n("0"), n("0")]),
            row(vec![
                t("Betaling ved levering af altan og dør"),
                n("250000"),
                n("200000"),
                None,
                None,
                None,
                None,
                t("Indekseres IKKE jf. kontrakt"),
            ]),
            row(vec![
                t("Betaling efter montage af altaner og døre"),
                n("187500"),
                n("150000"),
            ]),
            row(vec![t("Betaling ved godkendt aflevering"), n("62500"), n("50000")]),
            row(vec![None, n("625000"), n("500000")]),
            row(vec![
                t("Tillægsaftale nr. 1 - ekstra dør"),
                n("12500"),
                n("10000"),
                t("15.04.2026"),
                n("1077"),
                n("10000"),
            ]),
            row(vec![t("Ekstraarbejde, flytning af radiator"), n("3125"), n("2500")]),
            // A formula placeholder that came out as "": no label, 0 amounts.
            row(vec![t(""), n("0"), n("0")]),
            row(vec![None, n("0"), n("0")]),
            row(vec![
                None,
                None,
                n("512500"),
                None,
                None,
                None,
                None,
                t("Byggesagsgebyr - ikke indeholdt i kontrakt"),
            ]),
            row(vec![t("Faktureret:"), None, n("110000")]),
            row(vec![t("Ej Faktureret:"), None, n("402500")]),
            row(vec![t("Tilbud er gældende 60 dage")]),
            row(vec![t("Kontakt: Testkunde, tlf. 99 88 77 66")]),
        ];
        Sheet {
            name: "Faktureringsskema".into(),
            hidden: false,
            date1904: false,
            rows,
        }
    }

    #[test]
    fn reads_the_rows_their_invoices_and_the_totals() {
        let plan = parse_payment_plan(&sheet(0)).unwrap();
        assert_eq!(plan.problem, None);
        let contract = plan.contract.as_ref().unwrap();
        assert_eq!(contract.amount, amount("500000"));
        assert_eq!(contract.cell, "A7");
        let labels: Vec<(&str, PaymentKind, &str)> = plan
            .items
            .iter()
            .map(|i| (i.label.as_str(), i.kind, i.cell.as_str()))
            .collect();
        assert_eq!(
            labels,
            [
                ("Betaling ved underskrift", PaymentKind::Milestone, "A10"),
                (
                    "Betaling ved opnåelse af byggetilladelse",
                    PaymentKind::Milestone,
                    "A11"
                ),
                ("Betaling ved levering af altan og dør", PaymentKind::Milestone, "A12"),
                (
                    "Betaling efter montage af altaner og døre",
                    PaymentKind::Milestone,
                    "A13"
                ),
                ("Betaling ved godkendt aflevering", PaymentKind::Milestone, "A14"),
                ("Tillægsaftale nr. 1 - ekstra dør", PaymentKind::ChangeOrder, "A16"),
                ("Ekstraarbejde, flytning af radiator", PaymentKind::ChangeOrder, "A17"),
            ]
        );
        let first = &plan.items[0];
        assert_eq!((first.incl_vat, first.excl_vat), (amount("125000"), amount("100000")));
        let invoice = first.invoice.as_ref().unwrap();
        assert_eq!(invoice.date.as_deref(), Some("2026-03-02"));
        assert_eq!(invoice.number.as_deref(), Some("1043"));
        assert_eq!(invoice.amount, amount("100000"));
        // A date typed as text and a number as a number.
        let change = plan.items[5].invoice.as_ref().unwrap();
        assert_eq!(
            (change.date.as_deref(), change.number.as_deref()),
            (Some("2026-04-15"), Some("1077"))
        );
        // Not invoiced: date, number and amount blank. A 0 milestone stays, with its 0.
        assert!(plan.items[2].invoice.is_none());
        assert_eq!(plan.items[1].excl_vat, amount("0"));
        assert!(plan.items[1].invoice.is_none());
        assert_eq!(plan.total, amount("512500"));
        assert_eq!(plan.invoiced, amount("110000"));
        assert_eq!(plan.not_invoiced, amount("402500"));
        assert_eq!(plan.invoiced_without_amount, 0);
        assert_eq!(plan.stated.total, Some(amount("512500")));
        assert_eq!(plan.stated.invoiced, Some(amount("110000")));
        assert_eq!(plan.stated.not_invoiced, Some(amount("402500")));
        assert_eq!(
            plan.notes,
            [
                "Indekseres IKKE jf. kontrakt",
                "Byggesagsgebyr - ikke indeholdt i kontrakt",
                "Tilbud er gældende 60 dage"
            ]
        );
        // The contact line under the totals is left out, and counted.
        assert_eq!(plan.withheld, 1);
    }

    /// The v5 layout: the grand total's row has nothing in the label column, but "Faktureret:" and its amount further
    /// right; zero placeholders with notes sit between the change orders and it.
    #[test]
    fn the_grand_total_is_the_last_row_with_an_empty_label_column_whatever_text_is_further_right() {
        let s = Sheet {
            name: "Faktureringsskema".into(),
            hidden: false,
            date1904: false,
            rows: vec![
                vec![
                    t("Kontraktsum, jf. entreprisekontrakt af 1. marts 2026"),
                    None,
                    n("500000"),
                ],
                vec![None, t("Inkl. moms"), t("Ekskl. moms"), t("Dato"), t("Nr."), t("Beløb")],
                vec![
                    t("Betaling ved underskrift"),
                    n("125000"),
                    n("100000"),
                    n("46083"),
                    t("1043"),
                    n("100000"),
                ],
                vec![t("Betaling ved godkendt aflevering"), n("500000"), n("400000")],
                // The milestones' subtotal.
                vec![None, n("625000"), n("500000")],
                vec![
                    t("Tillægsaftale nr. 1 - ekstra dør"),
                    n("12500"),
                    n("10000"),
                    t("15.04.2026"),
                    n("1077"),
                    n("10000"),
                ],
                vec![t("Ekstraarbejde, flytning af radiator"), n("3125"), n("2500")],
                // Two placeholders, each with a note further right.
                vec![
                    t(""),
                    n("0"),
                    n("0"),
                    None,
                    None,
                    None,
                    t("Byggesagsgebyr - ikke indeholdt i kontrakt"),
                ],
                vec![None, n("0"), n("0"), None, None, None, t("Tilbud er gældende 60 dage")],
                // The grand total, with Faktureret: and its amount further right.
                vec![None, n("640625"), n("512500"), t("Faktureret:"), None, n("110000")],
                vec![None, None, None, t("Ej Faktureret:"), None, n("402500")],
            ],
        };
        let plan = parse_payment_plan(&s).unwrap();
        assert_eq!(plan.items.len(), 4);
        assert_eq!(
            plan.stated.total,
            Some(amount("512500")),
            "the grand total, not the milestones' subtotal"
        );
        assert_eq!(plan.stated.total, Some(plan.total));
        assert_eq!(plan.stated.invoiced, Some(amount("110000")));
        assert_eq!(plan.stated.not_invoiced, Some(amount("402500")));
        assert_eq!(plan.invoiced, amount("110000"));
        assert_eq!(
            plan.notes,
            [
                "Byggesagsgebyr - ikke indeholdt i kontrakt",
                "Tilbud er gældende 60 dage"
            ]
        );
    }

    fn head() -> Row {
        vec![None, t("Inkl. moms"), t("Ekskl. moms"), t("Dato"), t("Nr."), t("Beløb")]
    }

    fn named(rows: Vec<Row>) -> Sheet {
        Sheet {
            name: "Faktureringsskema".into(),
            hidden: false,
            date1904: false,
            rows,
        }
    }

    /// The review of #111: a "label: value" pair under the headings is held back whole, not just its label.
    #[test]
    fn a_row_with_contact_details_has_all_its_free_text_held_back_and_counted() {
        let s = named(vec![
            vec![t("Kontraktsum"), None, n("100000")],
            head(),
            vec![
                t("Betaling ved underskrift"),
                n("125000"),
                n("100000"),
                None,
                None,
                None,
                None,
                t("Bygherre:"),
                t("Ejerforening Eksempel"),
            ],
            vec![
                t("Tillæg - ekstra dør hos Jens Hansen, Eksempelvej 1"),
                n("1250"),
                n("1000"),
                None,
                None,
                None,
                None,
                t("Kunde:"),
                t("Testkunde ApS"),
            ],
            vec![t("Aftalt med Jens Hansen, tlf 12-34-56-78")],
            vec![
                t("Betaling ved aflevering"),
                n("125"),
                n("100"),
                None,
                None,
                None,
                None,
                t("Indekseres IKKE"),
            ],
            vec![None, n("126375"), n("101100")],
        ]);
        let plan = parse_payment_plan(&s).unwrap();
        let json = serde_json::to_string(&plan).unwrap();
        for held in ["Ejerforening", "Testkunde", "Bygherre", "Kunde:", "12-34-56-78"] {
            assert!(!json.contains(held), "{held} in {json}");
        }
        // The re-review of #111: the rows' own labels go too, each text counted: two labels, two pairs, a line.
        assert_eq!(plan.withheld, 7);
        assert_eq!(plan.notes, ["Indekseres IKKE"]);
        let labels: Vec<&str> = plan.items.iter().map(|i| i.label.as_str()).collect();
        assert_eq!(labels, ["", "", "Betaling ved aflevering"]);
        assert_eq!(plan.total, amount("101100"), "the rows' amounts stay");
    }

    /// The re-review of #111: contact details in the invoice's date and number columns, beside a row's own label, and
    /// left of the label column, all hold the whole row back.
    #[test]
    fn contact_details_anywhere_in_a_row_hold_its_label_number_and_text_back() {
        let s = named(vec![
            head(),
            vec![
                t("Betaling ved underskrift"),
                n("125000"),
                n("100000"),
                t("Tlf."),
                t("22334455"),
                n("100000"),
            ],
            vec![
                t("Betaling ved levering"),
                n("125000"),
                n("100000"),
                t("afventer Jens Hansen, Eksempelvej 12"),
                t("jens\u{FF20}example.dk"),
            ],
            vec![
                t("Jens Hansen"),
                n("1250"),
                n("1000"),
                None,
                None,
                None,
                None,
                t("Tlf. 22 33 44 55"),
            ],
            vec![
                t("Betaling ved aflevering"),
                n("125"),
                n("100"),
                n("46083"),
                t("1043"),
                n("100"),
            ],
            // A phone number typed as a number in the number column, and in the date column.
            vec![
                t("Betaling ved montage"),
                n("125"),
                n("100"),
                None,
                n("22334455"),
                n("100"),
            ],
            vec![
                t("Betaling efter montage"),
                n("125"),
                n("100"),
                n("22334455"),
                None,
                n("100"),
            ],
        ]);
        let plan = parse_payment_plan(&s).unwrap();
        let json = serde_json::to_string(&plan).unwrap();
        for held in ["Tlf", "22334455", "Jens", "Eksempelvej", "example.dk", "22 33 44 55"] {
            assert!(!json.contains(held), "{held} in {json}");
        }
        let labels: Vec<&str> = plan.items.iter().map(|i| i.label.as_str()).collect();
        assert_eq!(labels, ["", "", "", "Betaling ved aflevering", "", ""]);
        // The first row is still invoiced (its amount), its number held back.
        let first = plan.items[0].invoice.as_ref().unwrap();
        assert_eq!((first.date.as_deref(), first.number.as_deref()), (None, None));
        assert_eq!(plan.items[3].invoice.as_ref().unwrap().number.as_deref(), Some("1043"));
        // Label, date text and number; label, date text and number; label and note; label and number; label and
        // date text.
        assert_eq!(plan.withheld, 12);
        assert!(plan.notes.is_empty());
    }

    /// Round 4 of #111: a phone with the country code as an invoice number, and a CPR number as a note, hold their rows
    /// back; an order number and a week range don't.
    #[test]
    fn country_codes_and_cpr_numbers_hold_a_row_back_and_references_dont() {
        let s = named(vec![
            head(),
            vec![
                t("Betaling ved underskrift"),
                n("125000"),
                n("100000"),
                None,
                t("004522334455"),
                n("100000"),
            ],
            vec![
                t("Betaling ved levering"),
                n("125"),
                n("100"),
                None,
                None,
                None,
                None,
                t("010203 1234"),
            ],
            vec![
                t("Betaling ved aflevering"),
                n("125"),
                n("100"),
                None,
                t("1043"),
                n("100"),
                None,
                t("Ordre 12345678, uge 51-52 2026"),
            ],
        ]);
        let plan = parse_payment_plan(&s).unwrap();
        let labels: Vec<&str> = plan.items.iter().map(|i| i.label.as_str()).collect();
        assert_eq!(labels, ["", "", "Betaling ved aflevering"]);
        assert!(!serde_json::to_string(&plan).unwrap().contains("4522334455"));
        assert_eq!(plan.notes, ["Ordre 12345678, uge 51-52 2026"]);
        assert_eq!(plan.withheld, 4);
    }

    #[test]
    fn contact_details_left_of_the_label_column_hold_the_row_back() {
        let s = named(vec![
            vec![
                None,
                None,
                t("Inkl. moms"),
                t("Ekskl. moms"),
                t("Dato"),
                t("Nr."),
                t("Beløb"),
            ],
            vec![None, t("Betaling ved underskrift"), n("125000"), n("100000")],
            vec![t("Bygherre"), t("Jens Hansen"), n("1"), n("1")],
            vec![t("Kontakt:"), t("Jens Hansen")],
            vec![None, t("Betaling ved aflevering"), n("125"), n("100")],
        ]);
        let plan = parse_payment_plan(&s).unwrap();
        let labels: Vec<&str> = plan.items.iter().map(|i| i.label.as_str()).collect();
        assert_eq!(labels, ["Betaling ved underskrift", "", "Betaling ved aflevering"]);
        assert!(plan.notes.is_empty(), "{:?}", plan.notes);
        assert!(!serde_json::to_string(&plan).unwrap().contains("Jens"));
        assert_eq!(plan.withheld, 2);
    }

    #[test]
    fn text_where_the_invoiced_total_belongs_is_unknown_with_its_cell() {
        let mut s = sheet(0);
        s.rows[20] = vec![t("Faktureret:"), None, t("ca. 110.000")];
        let plan = parse_payment_plan(&s).unwrap();
        assert_eq!(plan.stated.invoiced, Some(SheetValue::Error));
        assert_eq!(plan.unreadable, ["C21"]);
    }

    #[test]
    fn a_small_vat_table_above_the_customers_details_isnt_taken_for_the_headings() {
        let s = named(vec![
            vec![t("Kontraktsum"), t("Inkl. moms"), t("Ekskl. moms")],
            vec![None, n("125000"), n("100000")],
            vec![t("Kunde:"), t("Testkunde ApS"), None, t("Tlf.:"), t("11 22 33 44")],
            vec![t("Bygherre:"), t("Ejerforening Eksempel")],
            vec![None, None, None, t("Faktureret ekskl. moms")],
            head(),
            vec![t("Betaling ved underskrift"), n("125000"), n("100000")],
        ]);
        let plan = parse_payment_plan(&s).unwrap();
        assert_eq!(plan.items.len(), 1);
        let json = serde_json::to_string(&plan).unwrap();
        for held in ["Ejerforening", "Testkunde", "11 22 33 44"] {
            assert!(!json.contains(held), "{held} in {json}");
        }
    }

    #[test]
    fn the_label_column_is_the_one_naming_the_rows_with_amounts_not_a_stray_note_further_left() {
        let rows: Vec<Row> = vec![
            head(),
            vec![
                t("Betaling ved underskrift"),
                n("125000"),
                n("100000"),
                n("46083"),
                t("1043"),
                n("100000"),
            ],
            vec![t("Betaling ved aflevering"), n("62500"), n("50000")],
            vec![None, n("187500"), n("150000")],
        ]
        .into_iter()
        .map(|r| {
            let mut row: Row = vec![None];
            row.extend(r);
            row
        })
        .chain([
            // A stray note left of the labels: one in a row with amounts, one at the bottom.
            vec![t("NB"), t("Betaling ved montage"), n("12500"), n("10000")],
            vec![t("NB: Indekseres ikke")],
        ])
        .collect();
        let plan = parse_payment_plan(&named(rows)).unwrap();
        let labels: Vec<&str> = plan.items.iter().map(|i| i.label.as_str()).collect();
        assert_eq!(
            labels,
            [
                "Betaling ved underskrift",
                "Betaling ved aflevering",
                "Betaling ved montage"
            ]
        );
        assert_eq!(plan.items[0].cell, "B2");
        assert_eq!(plan.total, amount("160000"));
    }

    #[test]
    fn amounts_no_row_names_are_a_problem_never_a_plan_of_nothing() {
        let s = named(vec![
            head(),
            vec![None, n("125000"), n("100000")],
            vec![None, n("125000"), n("100000")],
        ]);
        assert_eq!(parse_payment_plan(&s).unwrap_err().code, "no-labels");
    }

    #[test]
    fn an_invoice_number_alone_makes_a_row_invoiced() {
        let s = named(vec![
            head(),
            vec![t("Betaling ved underskrift"), n("125000"), n("100000"), None, t("1043")],
        ]);
        let plan = parse_payment_plan(&s).unwrap();
        let invoice = plan.items[0].invoice.as_ref().unwrap();
        assert_eq!(
            (invoice.date.as_deref(), invoice.number.as_deref()),
            (None, Some("1043"))
        );
        assert_eq!(plan.invoiced_without_amount, 1);
    }

    #[test]
    fn the_stated_totals_row_and_the_first_change_orders_row_are_kept() {
        let plan = parse_payment_plan(&sheet(0)).unwrap();
        assert_eq!(
            (plan.stated.total_row, plan.first_change_order_row),
            (Some(20), Some(16))
        );
        // A sheet whose only sums are the instalments' subtotal, above the change orders.
        let mut s = sheet(0);
        s.rows[19] = vec![
            None,
            None,
            None,
            None,
            None,
            None,
            None,
            t("Byggesagsgebyr - ikke indeholdt i kontrakt"),
        ];
        let plan = parse_payment_plan(&s).unwrap();
        assert_eq!(
            (plan.stated.total_row, plan.first_change_order_row),
            (Some(15), Some(16))
        );
    }

    #[test]
    fn the_customers_details_are_never_in_what_is_read() {
        let plan = parse_payment_plan(&sheet(0)).unwrap();
        let json = serde_json::to_string(&plan).unwrap();
        for personal in [
            "Testkunde",
            "kunde@example.invalid",
            "11 22 33 44",
            "87654321",
            "Eksempelvej",
            "Ejerforening",
            "Rådgiver Eksempel",
            "4711",
            "99 88 77 66",
            "Sælger",
        ] {
            assert!(!json.contains(personal), "{personal} in {json}");
        }
    }

    #[test]
    fn shifted_columns_read_the_same() {
        let plain = parse_payment_plan(&sheet(0)).unwrap();
        let shifted = parse_payment_plan(&sheet(3)).unwrap();
        assert_eq!(shifted.items.len(), plain.items.len());
        assert_eq!(shifted.items[0].cell, "D10");
        assert_eq!(shifted.total, plain.total);
        assert_eq!(shifted.invoiced, plain.invoiced);
        assert_eq!(shifted.notes, plain.notes);
        assert_eq!(shifted.contract.as_ref().unwrap().amount, amount("500000"));
    }

    #[test]
    fn invoice_headings_one_row_under_the_vat_headings_are_found() {
        let mut s = sheet(0);
        // "Dato", "Nr." and "Beløb" move down a row, into a row of their own.
        let header = s.rows[8].clone();
        s.rows[8] = vec![None, t("Inkl. moms"), t("Ekskl. moms")];
        s.rows.insert(
            9,
            vec![
                None,
                None,
                None,
                header[3].clone(),
                header[4].clone(),
                header[5].clone(),
            ],
        );
        let plan = parse_payment_plan(&s).unwrap();
        assert_eq!(plan.items[0].label, "Betaling ved underskrift");
        assert_eq!(plan.invoiced, amount("110000"));
    }

    #[test]
    fn a_sheet_without_headings_or_with_some_missing_says_so() {
        let none = Sheet {
            name: "Faktureringsskema".into(),
            hidden: false,
            date1904: false,
            rows: vec![vec![t("Faktureringsskema")]],
        };
        assert_eq!(parse_payment_plan(&none).unwrap_err().code, "no-header");
        let mut s = sheet(0);
        s.rows[8] = vec![None, t("Inkl. moms"), t("Ekskl. moms"), t("Dato")];
        let problem = parse_payment_plan(&s).unwrap_err();
        assert_eq!(problem.code, "missing-columns");
        assert_eq!(problem.params["columns"], "Nr., Beløb");
    }

    #[test]
    fn an_invoiced_row_without_an_amount_is_counted_and_an_error_cell_is_unknown() {
        let mut s = sheet(0);
        s.rows[11] = vec![
            t("Betaling ved levering af altan og dør"),
            n("250000"),
            n("200000"),
            n("46100"),
            t("1050"),
        ];
        s.rows[12] = vec![
            t("Betaling efter montage af altaner og døre"),
            Some(Cell::Error { text: "#REF!".into() }),
            Some(Cell::Error { text: "#REF!".into() }),
        ];
        let plan = parse_payment_plan(&s).unwrap();
        assert!(plan.items[2].invoice.is_some());
        assert_eq!(plan.invoiced_without_amount, 1);
        assert_eq!(plan.invoiced, amount("110000"), "a blank amount adds nothing");
        assert_eq!(plan.items[3].excl_vat, SheetValue::Error);
        assert_eq!(plan.total, SheetValue::Error, "unknown, never short");
        assert_eq!(plan.not_invoiced, SheetValue::Error);
    }

    #[test]
    fn a_contract_sum_with_contact_details_in_its_label_keeps_its_amount_only() {
        let mut s = sheet(0);
        s.rows[6] = vec![t("Kontraktsum jf. aftale med kunde@example.invalid"), None, n("500000")];
        let plan = parse_payment_plan(&s).unwrap();
        let contract = plan.contract.unwrap();
        assert_eq!(contract.label, "");
        assert_eq!(contract.amount, amount("500000"));
    }
}
