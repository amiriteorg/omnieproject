//! What the Budgetark workbook's other sheets say, read beside its Projektbudget (DESK-068): the payment plan
//! ("Faktureringsskema"), the hours ("Timeregistrering") and the offer the project was sold on ("Tilbud", with its
//! calculation from "Budgetfordeling" or "Gearing"). Each is optional: a workbook without them is read as before, and a
//! sheet that is there but can't be read says why rather than failing the workbook.
//!
//! Every figure is a [`SheetValue`]: blank, an exact amount, a cell that isn't one, or too large; never a float and
//! never a zero standing in for nothing. Hours are exact decimals too (the sheet's 13.333333333333332 is read to six
//! places and only rounded for display).
//!
//! Privacy: the payment plan's header block names the customer (name, e-mail, phone, CVR), and the offer's names the
//! customer and the person who wrote it. None of it is read, kept, shown or exported; nothing here has a field that
//! could hold it, and every text kept from the offer has passed the same test for contact details.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::overview::SheetValue;

/// How many payment plan rows, notes, hour tasks and hour sections a Plan carries: a real sheet has a handful of
/// each, and the reading process's answer has a size cap.
pub const PAYMENT_ITEMS_SHOWN: usize = 60;
pub const NOTES_SHOWN: usize = 12;
pub const HOURS_TASKS_SHOWN: usize = 150;
pub const HOURS_SECTIONS_SHOWN: usize = 40;

/// Why a sheet that is there couldn't be read: `no-header` (its column headings weren't found), `missing-columns`
/// (`params.columns` names them) or `unreadable` (the reader couldn't open the sheet).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetProblem {
    pub code: String,
    pub params: BTreeMap<String, String>,
}

impl SheetProblem {
    pub fn new(code: &str, params: &[(&str, String)]) -> SheetProblem {
        SheetProblem {
            code: code.to_owned(),
            params: params.iter().map(|(k, v)| ((*k).to_owned(), v.clone())).collect(),
        }
    }
}

/// A row of the payment plan: a milestone ("Betaling ved underskrift") or a change order ("Tillægsaftale nr. 2 - …",
/// "Ekstraarbejde, …").
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PaymentKind {
    Milestone,
    ChangeOrder,
}

/// What the sheet says was invoiced on a row: any of the date, the number and the amount makes the row invoiced.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invoice {
    /// "YYYY-MM-DD" where the cell is a date; otherwise the cell's text as written.
    pub date: Option<String>,
    pub number: Option<String>,
    /// Faktureret ekskl. moms, Beløb.
    pub amount: SheetValue,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentItem {
    pub kind: PaymentKind,
    /// The row's label as the sheet writes it; empty where it was left out for looking like contact details.
    pub label: String,
    /// The label's cell, "A14".
    pub cell: String,
    pub incl_vat: SheetValue,
    pub excl_vat: SheetValue,
    /// `None` while the row isn't invoiced.
    pub invoice: Option<Invoice>,
}

/// The contract sum line: "Kontraktsum, jf. entreprisekontrakt af …" and its amount ex. VAT.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContractSum {
    pub label: String,
    pub cell: String,
    pub amount: SheetValue,
}

/// The totals the sheet states itself, each `None` where it has no such line.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatedTotals {
    /// The grand total ex. VAT: the last line of sums under the rows, or one labelled "I alt"/"Total".
    pub total: Option<SheetValue>,
    /// Its row, 1-based as Excel numbers rows: above the first change order, it is the instalments' subtotal.
    #[serde(default)]
    pub total_row: Option<usize>,
    /// "Faktureret:".
    pub invoiced: Option<SheetValue>,
    /// "Ej Faktureret:".
    pub not_invoiced: Option<SheetValue>,
}

/// The payment plan ("Faktureringsskema").
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentPlan {
    /// The sheet's name in the workbook.
    pub sheet: String,
    /// Why the sheet couldn't be read; the rest is empty then.
    pub problem: Option<SheetProblem>,
    pub contract: Option<ContractSum>,
    /// Milestones and change orders in the sheet's order; placeholder rows (no label, nothing in them) left out.
    pub items: Vec<PaymentItem>,
    pub more_items: usize,
    /// Every row's amount ex. VAT added up, those past [`PAYMENT_ITEMS_SHOWN`] too.
    pub total: SheetValue,
    /// The first change order's row, 1-based, of all of them (those past [`PAYMENT_ITEMS_SHOWN`] too).
    #[serde(default)]
    pub first_change_order_row: Option<usize>,
    /// Every invoiced row's invoiced amount added up.
    pub invoiced: SheetValue,
    /// `total` less `invoiced`.
    pub not_invoiced: SheetValue,
    /// Invoiced rows (a date or number) whose amount cell is blank: `invoiced` doesn't count them.
    pub invoiced_without_amount: usize,
    pub stated: StatedTotals,
    /// The sheet's free text ("Indekseres IKKE jf. kontrakt").
    pub notes: Vec<String>,
    pub more_notes: usize,
    /// Texts left out because they looked like contact details (an e-mail address, a phone or CVR number).
    pub withheld: usize,
    /// The Plan was too large to carry the rows; the totals stay.
    pub left_out: bool,
    /// Other sheets in the workbook with the name, which weren't read.
    #[serde(default)]
    pub also: Vec<String>,
    /// The cells of totals that hold text, not a figure ("ca. 110.000"): read as unknown, never passed over.
    #[serde(default)]
    pub unreadable: Vec<String>,
}

/// One task of the hours budget: its label and its hours (Samlet timer).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoursTask {
    pub label: String,
    pub cell: String,
    pub hours: SheetValue,
    /// The sheet's own warning on the row ("Kontrollér antal, tallet er for højt").
    pub warning: Option<String>,
}

/// A section of the hours budget ("Altaner", "Stål") and its tasks with hours, added up.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoursSection {
    /// `None` for tasks above the first section heading; empty where it was left out for looking like contact details.
    pub label: Option<String>,
    pub hours: SheetValue,
    /// Only tasks with hours other than 0.
    pub tasks: Vec<HoursTask>,
}

/// One row of the weekly table: what the week before, this week and the change say.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekFigures {
    pub previous: SheetValue,
    pub this: SheetValue,
    pub change: SheetValue,
}

/// The weekly table: Timer produceret, Timer forbrugte and Afvigelse.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoursWeek {
    pub produced: WeekFigures,
    pub consumed: WeekFigures,
    pub deviation: WeekFigures,
}

/// The hours ("Timeregistrering"). Each figure is `None` where the sheet has no such line and
/// [`SheetValue::Blank`] where it isn't filled in: a line filled in by hand (or from Øko) that holds 0, while every
/// other line of its block holds 0 or nothing, is not filled in (the rule is in `omnie_files::template::hours`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoursPlan {
    pub sheet: String,
    pub problem: Option<SheetProblem>,
    /// Samlet timetal budget.
    pub budget: Option<SheetValue>,
    /// Kontrol: timer i tilbudskalkulationen.
    pub offer_check: Option<SheetValue>,
    /// Difference (skal være 0).
    pub difference: Option<SheetValue>,
    /// Samlet timetal produceret.
    pub produced: Option<SheetValue>,
    /// Forbrugte timer (kommer fra Øko).
    pub consumed: Option<SheetValue>,
    /// Afvigelse.
    pub deviation: Option<SheetValue>,
    /// Byggeledertimer, Ventetid and Vejrligstimer (kommer fra Øko).
    pub site_manager: Option<SheetValue>,
    pub waiting: Option<SheetValue>,
    pub weather: Option<SheetValue>,
    /// Færdiggørelses %, Budget and Realiseret, as a percentage (35 for 35 %).
    pub completion_budget: Option<SheetValue>,
    pub completion_actual: Option<SheetValue>,
    pub week: Option<HoursWeek>,
    /// Antal montører i denne uge.
    pub fitters: Option<SheetValue>,
    pub sections: Vec<HoursSection>,
    /// Tasks with hours past [`HOURS_TASKS_SHOWN`], or in sections past [`HOURS_SECTIONS_SHOWN`].
    pub more_tasks: usize,
    /// Every task's hours added up.
    pub tasks_total: SheetValue,
    /// The Plan was too large to carry the sections; the figures stay.
    pub left_out: bool,
    /// Labels and warnings left out because they looked like contact details.
    #[serde(default)]
    pub withheld: usize,
    /// The cells of totals that hold text, not a figure ("ca. 40"): read as unknown, never as not filled in.
    #[serde(default)]
    pub unreadable: Vec<String>,
    /// Other sheets in the workbook with the name, which weren't read.
    #[serde(default)]
    pub also: Vec<String>,
}

/// How many of an offer's lines, steps, options and terms a Plan carries: a real offer has a handful to a few dozen of
/// each, and the reading process's answer has a size cap.
pub const OFFER_LINES_SHOWN: usize = 40;
pub const OFFER_STEPS_SHOWN: usize = 20;
pub const OFFER_OPTIONS_SHOWN: usize = 60;
pub const OFFER_TERMS_SHOWN: usize = 40;

/// A line of the offer's price table (Entreprisesum): something offered, or a cost shared by all of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OfferLineKind {
    /// "Type A ca. 1500 x 4100 mm - inkl. 3 fags dør", a unit offered at a quantity and a price each.
    Item,
    /// Under "Fællesudgifter": "Myndighedsbehandling", "Byggeplads".
    Shared,
}

/// One line of the offer's price table, as the sheet writes it. Prices are incl. VAT where the sheet says so in its
/// column headings, as the table's own are.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferLine {
    pub kind: OfferLineKind,
    pub label: String,
    /// The line under it that says more ("korte indspændinger - inkl. Indbliksskærm"), where there is one and it
    /// doesn't look like contact details.
    pub detail: Option<String>,
    /// The label's cell, "A54".
    pub cell: String,
    /// Antal: 0 is a type the offer prices but doesn't include.
    pub quantity: SheetValue,
    /// Stk. pris.
    pub unit: SheetValue,
    /// Samlet.
    pub total: SheetValue,
}

/// A step of the offer's estimated schedule (Estimeret tidsplan): "Myndighedsbehandling", "7 - 8 uger".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferStep {
    pub label: String,
    /// As the sheet writes it; a duration is words and ranges, never a figure to add up.
    pub duration: String,
}

/// An option the offer prices (Tilvalgspriser), under its group heading where it has one ("Døre").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferOption {
    pub group: Option<String>,
    pub label: String,
    pub cell: String,
    pub price: SheetValue,
}

/// What the offer's own calculation says it costs and earns (Budgetfordeling, or Gearing where there is none): the
/// margin sold, to set against the budget's now.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferCalculation {
    /// The sheet it was read from.
    pub sheet: String,
    /// Kostpris i alt, ex. VAT.
    pub cost: SheetValue,
    /// Dækningsbidrag.
    pub contribution: SheetValue,
    /// Dækningsgrad as the sheet holds it, a fraction: 0.375 is 37.5 %.
    pub margin: SheetValue,
    /// Antal timer: the hours the calculation prices.
    pub hours: SheetValue,
    /// The mark-up on cost (Gearing), 1.6 where the price is 1.6 times the cost.
    pub gearing: SheetValue,
}

/// The offer the project was sold on (a sheet named "Tilbud"), read beside its Budgetark.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    /// The sheet's name in the workbook.
    pub sheet: String,
    /// Why the sheet couldn't be read; the rest is empty then.
    pub problem: Option<SheetProblem>,
    /// Tilbuds nummer, "017-2025".
    pub number: Option<String>,
    /// The offer's date, "YYYY-MM-DD".
    pub date: Option<String>,
    /// How many days the offer holds ("Tilbud er gældende 60 dage").
    pub valid_days: Option<u32>,
    /// Entreprisesum ekskl. moms, the VAT, and incl. VAT.
    pub excl_vat: SheetValue,
    pub vat: SheetValue,
    pub incl_vat: SheetValue,
    /// The price table in the sheet's order, types at 0 included.
    pub lines: Vec<OfferLine>,
    pub more_lines: usize,
    /// Every line's total added up, those past [`OFFER_LINES_SHOWN`] too, against `incl_vat`.
    pub lines_total: SheetValue,
    pub schedule: Vec<OfferStep>,
    pub options: Vec<OfferOption>,
    pub more_options: usize,
    /// Forudsætninger & forbehold, one per line.
    pub terms: Vec<String>,
    pub more_terms: usize,
    pub calculation: Option<OfferCalculation>,
    /// Texts left out because they looked like contact details.
    pub withheld: usize,
    /// The Plan was too large to carry the lines, options and terms; the totals stay.
    pub left_out: bool,
    /// Other sheets in the workbook with the name, which weren't read.
    pub also: Vec<String>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Amount;

    fn v(text: &str) -> SheetValue {
        SheetValue::of(Amount::parse(text).unwrap())
    }

    #[test]
    fn a_payment_plan_crosses_the_reading_process_unchanged() {
        let plan = PaymentPlan {
            sheet: "Faktureringsskema".into(),
            contract: Some(ContractSum {
                label: "Kontraktsum".into(),
                cell: "A8".into(),
                amount: v("500000"),
            }),
            items: vec![PaymentItem {
                kind: PaymentKind::ChangeOrder,
                label: "Tillægsaftale nr. 1".into(),
                cell: "A20".into(),
                incl_vat: v("12500"),
                excl_vat: v("10000"),
                invoice: Some(Invoice {
                    date: Some("2026-03-02".into()),
                    number: Some("1043".into()),
                    amount: SheetValue::Error,
                }),
            }],
            total: v("10000"),
            stated: StatedTotals {
                invoiced: Some(SheetValue::Blank),
                ..StatedTotals::default()
            },
            ..PaymentPlan::default()
        };
        let json = serde_json::to_string(&plan).unwrap();
        assert!(json.contains(r#""kind":"change-order""#), "{json}");
        assert!(
            json.contains(r#""exclVat":{"state":"amount","amount":"10000"}"#),
            "{json}"
        );
        assert!(json.contains(r#""notInvoiced":null"#), "{json}");
        let back: PaymentPlan = serde_json::from_str(&json).unwrap();
        assert_eq!(back, plan);
    }

    #[test]
    fn hours_cross_the_reading_process_unchanged() {
        let hours = HoursPlan {
            sheet: "Timeregistrering".into(),
            budget: Some(v("76.7")),
            produced: Some(SheetValue::Blank),
            week: Some(HoursWeek::default()),
            sections: vec![HoursSection {
                label: Some("Altaner".into()),
                hours: v("13.333333"),
                tasks: vec![HoursTask {
                    label: "Montage".into(),
                    cell: "B14".into(),
                    hours: v("13.333333"),
                    warning: None,
                }],
            }],
            ..HoursPlan::default()
        };
        let json = serde_json::to_string(&hours).unwrap();
        assert!(json.contains(r#""produced":{"state":"blank"}"#), "{json}");
        assert!(json.contains(r#""consumed":null"#), "{json}");
        let back: HoursPlan = serde_json::from_str(&json).unwrap();
        assert_eq!(back, hours);
    }
}
