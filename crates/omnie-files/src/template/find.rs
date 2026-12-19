//! Finds the payment plan and the hours in the workbook the Budgetark was found in.
//!
//! Each is looked for first by its sheet's name ("Faktureringsskema", "Timeregistrering", compared as headings
//! are, so "faktureringsskema " and "FAKTURERINGSSKEMA (2)" are it too; one named exactly so is read before the
//! others, and the others are named in `also`), then, where no sheet has the name, by its
//! labels: the first other sheet its parser reads. A sheet that has the name but can't be read is reported with
//! why ([`SheetProblem`]); a workbook without either is read exactly as before. The Budgetark's own sheet is never
//! one of them, and at most [`MAX_TRIED`] sheets are looked at, visible ones first.

use omnie_core::overview::SheetValue;
use omnie_core::sheets::{HoursPlan, Offer, OfferCalculation, PaymentPlan, SheetProblem};

use super::offer::{parse_calculation, parse_offer};
use super::{hours::parse_hours, key, looks_personal, payment_plan::parse_payment_plan};
use crate::budgetark::MAX_TRIED;
use crate::cell::Sheet;
use crate::workbook::SheetReader;

/// What the workbook has beside its Budgetark.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Companions {
    pub payment_plan: Option<PaymentPlan>,
    pub hours: Option<HoursPlan>,
    pub offer: Option<Offer>,
}

/// The sheets, read once each when first needed: `None` until read, then the sheet or `None` if it couldn't be.
struct Sheets<'a, R: SheetReader + ?Sized> {
    workbook: &'a mut R,
    read: Vec<Option<Option<Sheet>>>,
    /// Past the workbook's limits: nothing more is read.
    stopped: bool,
}

impl<R: SheetReader + ?Sized> Sheets<'_, R> {
    fn get(&mut self, index: usize) -> Option<&Sheet> {
        if self.read.get(index).is_some_and(Option::is_none) && !self.stopped {
            let sheet = match self.workbook.read(index) {
                Ok(sheet) => Some(sheet),
                Err(err) => {
                    self.stopped = err.stops_workbook();
                    None
                }
            };
            if let Some(slot) = self.read.get_mut(index) {
                *slot = Some(sheet);
            }
        }
        self.read.get(index)?.as_ref()?.as_ref()
    }
}

/// One kind of sheet: the names it goes by, its parser, and how to say it couldn't be read.
fn find_one<R: SheetReader + ?Sized, T>(
    sheets: &mut Sheets<'_, R>,
    order: &[usize],
    names: &[&str],
    parse: impl Fn(&Sheet) -> Result<T, SheetProblem>,
    problem: impl Fn(String, SheetProblem) -> T,
    also: impl Fn(&mut T, Vec<String>),
) -> Option<T> {
    let infos: Vec<String> = sheets.workbook.sheets().iter().map(|s| s.name.clone()).collect();
    // Every sheet with the name, one named exactly so first ("Faktureringsskema" before "Faktureringsskema (gammel)").
    let mut named: Vec<usize> = order
        .iter()
        .copied()
        .filter(|&i| {
            infos
                .get(i)
                .is_some_and(|name| names.iter().any(|n| key(name).contains(n)))
        })
        .collect();
    named.sort_by_key(|&i| !infos.get(i).is_some_and(|name| names.contains(&key(name).as_str())));
    if let Some(&index) = named.first() {
        let name = infos.get(index).cloned().unwrap_or_default();
        let mut found = match sheets.get(index) {
            Some(sheet) => parse(sheet).unwrap_or_else(|p| problem(name, p)),
            None => problem(name, SheetProblem::new("unreadable", &[])),
        };
        // The others are said, so a person knows which one was read.
        also(
            &mut found,
            named.iter().skip(1).filter_map(|&i| infos.get(i).cloned()).collect(),
        );
        return Some(found);
    }
    for &index in order {
        if let Some(Ok(found)) = sheets.get(index).map(&parse) {
            return Some(found);
        }
    }
    None
}

/// The payment plan and the hours of the workbook whose Budgetark is the sheet named `budgetark`.
pub fn find_companions<R: SheetReader + ?Sized>(workbook: &mut R, budgetark: &str) -> Companions {
    let infos = workbook.sheets().to_vec();
    let mut order: Vec<usize> = (0..infos.len())
        .filter(|&i| infos.get(i).is_some_and(|s| s.name != budgetark))
        .collect();
    order.sort_by_key(|&i| (infos.get(i).is_some_and(|s| s.hidden), i));
    order.truncate(MAX_TRIED);
    let mut sheets = Sheets {
        workbook,
        read: vec![None; infos.len()],
        stopped: false,
    };
    let payment_plan = find_one(
        &mut sheets,
        &order,
        &["faktureringsskema", "betalingsplan"],
        parse_payment_plan,
        |sheet, problem| PaymentPlan {
            sheet,
            problem: Some(problem),
            ..PaymentPlan::default()
        },
        |plan, others| plan.also = others,
    );
    let hours = find_one(
        &mut sheets,
        &order,
        &["timeregistrering"],
        parse_hours,
        |sheet, problem| HoursPlan {
            sheet,
            problem: Some(problem),
            ..HoursPlan::default()
        },
        |hours, others| hours.also = others,
    );
    let mut offer = find_one(
        &mut sheets,
        &order,
        &["tilbud"],
        parse_offer,
        |sheet, problem| Offer {
            sheet,
            problem: Some(problem),
            ..Offer::default()
        },
        |offer, others| offer.also = others,
    );
    // The offer's calculation, by its sheet's name only: a sheet of figures is no calculation for being one.
    if let Some(offer) = offer.as_mut().filter(|o| o.problem.is_none()) {
        offer.calculation = calculation(&mut sheets, &order);
    }
    let mut companions = Companions {
        payment_plan,
        hours,
        offer,
    };
    // A sheet's name is shown ("Fra arket …") and exported: one that looks like contact details is held back too.
    if let Some(plan) = companions.payment_plan.as_mut() {
        plan.withheld += hold_names(&mut plan.sheet, &mut plan.also);
    }
    if let Some(hours) = companions.hours.as_mut() {
        hours.withheld += hold_names(&mut hours.sheet, &mut hours.also);
    }
    if let Some(offer) = companions.offer.as_mut() {
        offer.withheld += hold_names(&mut offer.sheet, &mut offer.also);
        if let Some(calculation) = offer.calculation.as_mut() {
            offer.withheld += hold_names(&mut calculation.sheet, &mut Vec::new());
        }
    }
    companions
}

/// The first sheet in `order` whose name has `name` in it, one named exactly so first.
fn named<R: SheetReader + ?Sized>(sheets: &Sheets<'_, R>, order: &[usize], name: &str) -> Option<usize> {
    let infos = sheets.workbook.sheets();
    let has = |i: usize, exact: bool| {
        infos.get(i).is_some_and(|s| {
            let k = key(&s.name);
            if exact { k == name } else { k.contains(name) }
        })
    };
    order
        .iter()
        .copied()
        .find(|&i| has(i, true))
        .or_else(|| order.iter().copied().find(|&i| has(i, false)))
}

/// The calculation: "Budgetfordeling" where the workbook has it, with the mark-up from "Gearing"; otherwise "Gearing".
fn calculation<R: SheetReader + ?Sized>(sheets: &mut Sheets<'_, R>, order: &[usize]) -> Option<OfferCalculation> {
    let read = |sheets: &mut Sheets<'_, R>, index: Option<usize>| -> Option<OfferCalculation> {
        sheets.get(index?).map(parse_calculation)?.ok()
    };
    let gearing_at = named(sheets, order, "gearing");
    let budget_at = named(sheets, order, "budgetfordeling");
    let gearing = read(sheets, gearing_at);
    match read(sheets, budget_at) {
        Some(mut calculation) => {
            if calculation.gearing == SheetValue::Blank
                && let Some(g) = gearing.as_ref()
            {
                calculation.gearing = g.gearing;
            }
            Some(calculation)
        }
        None => gearing,
    }
}

/// Empties a sheet name that looks like contact details and drops other names that do: how many were held back.
fn hold_names(sheet: &mut String, also: &mut Vec<String>) -> usize {
    let mut held = 0;
    if looks_personal(sheet) {
        sheet.clear();
        held += 1;
    }
    let before = also.len();
    also.retain(|name| !looks_personal(name));
    held + before - also.len()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ReadError;
    use crate::cell::{Cell, SheetInfo};

    struct Book {
        infos: Vec<SheetInfo>,
        sheets: Vec<Result<Sheet, ReadError>>,
        reads: Vec<usize>,
    }

    impl SheetReader for Book {
        fn sheets(&self) -> &[SheetInfo] {
            &self.infos
        }
        fn read(&mut self, index: usize) -> Result<Sheet, ReadError> {
            self.reads.push(index);
            self.sheets
                .get(index)
                .cloned()
                .unwrap_or(Err(ReadError::NoSuchSheet(index)))
        }
    }

    fn sheet(name: &str, rows: Vec<Vec<&str>>) -> Sheet {
        Sheet {
            name: name.into(),
            hidden: false,
            date1904: false,
            rows: rows
                .into_iter()
                .map(|r| r.into_iter().map(|t| (!t.is_empty()).then(|| Cell::text(t))).collect())
                .collect(),
        }
    }

    fn book(sheets: Vec<Result<Sheet, ReadError>>, names: &[&str]) -> Book {
        Book {
            infos: names
                .iter()
                .map(|n| SheetInfo {
                    name: (*n).into(),
                    hidden: false,
                })
                .collect(),
            sheets,
            reads: Vec::new(),
        }
    }

    fn payments(name: &str) -> Sheet {
        sheet(
            name,
            vec![
                vec!["", "Inkl. moms", "Ekskl. moms", "Dato", "Nr.", "Beløb"],
                vec!["Betaling ved underskrift", "1.250", "1.000"],
            ],
        )
    }

    fn hours(name: &str) -> Sheet {
        sheet(
            name,
            vec![vec!["", "Antal timer", "Samlet timer"], vec!["Montage", "2", "2"]],
        )
    }

    #[test]
    fn finds_both_by_name_however_it_is_written() {
        let mut b = book(
            vec![
                Ok(sheet("Projektbudget", vec![])),
                Ok(payments(" faktureringsskema ")),
                Ok(hours("TIMEREGISTRERING (2)")),
            ],
            &["Projektbudget", " faktureringsskema ", "TIMEREGISTRERING (2)"],
        );
        let found = find_companions(&mut b, "Projektbudget");
        let plan = found.payment_plan.unwrap();
        assert_eq!((plan.sheet.as_str(), plan.items.len()), (" faktureringsskema ", 1));
        assert_eq!(found.hours.unwrap().sections.len(), 1);
        assert!(!b.reads.contains(&0), "the Budgetark's own sheet isn't read again");
    }

    fn offer(name: &str) -> Sheet {
        sheet(
            name,
            vec![
                vec!["Type", "Antal", "Stk. pris inkl. moms", "Samlet inkl. moms"],
                vec!["Type A", "1", "125.000", "125.000"],
                vec!["Entreprisesum inkl. moms", "", "", "125.000"],
            ],
        )
    }

    #[test]
    fn finds_the_offer_and_its_calculation_with_the_mark_up_beside_it() {
        let names = ["Projektbudget", "Tilbud", "Gearing", "Type A", "Budgetfordeling"];
        let mut b = book(
            vec![
                Ok(sheet("Projektbudget", vec![])),
                Ok(offer("Tilbud")),
                Ok(sheet(
                    "Gearing",
                    vec![vec!["GEARING", "1,6"], vec!["DB i Procent og DKK", "0,3", "30.000"]],
                )),
                Ok(sheet("Type A", vec![vec!["Kostpris i alt", "99"]])),
                Ok(sheet(
                    "Budgetfordeling",
                    vec![
                        vec!["Budgetpost", "Type A", "I alt"],
                        vec!["Kostpris i alt", "70.000", "70.000"],
                        vec!["Dækningsbidrag", "", "30.000"],
                    ],
                )),
            ],
            &names,
        );
        let found = find_companions(&mut b, "Projektbudget");
        let offer = found.offer.unwrap();
        assert_eq!((offer.sheet.as_str(), offer.lines.len()), ("Tilbud", 1));
        let calculation = offer.calculation.unwrap();
        assert_eq!(calculation.sheet, "Budgetfordeling");
        let v = |t: &str| SheetValue::of(omnie_core::Amount::parse(t).unwrap());
        assert_eq!(
            (calculation.cost, calculation.contribution, calculation.gearing),
            (v("70000"), v("30000"), v("1.6"))
        );
    }

    #[test]
    fn without_a_budgetfordeling_the_calculation_is_gearing_and_without_a_tilbud_there_is_no_offer() {
        let mut b = book(
            vec![
                Ok(sheet("Projektbudget", vec![])),
                Ok(offer("Tilbud")),
                Ok(sheet(
                    "Gearing",
                    vec![vec!["GEARING", "1,6"], vec!["DB i Procent og DKK", "0,3", "30.000"]],
                )),
            ],
            &["Projektbudget", "Tilbud", "Gearing"],
        );
        let calculation = find_companions(&mut b, "Projektbudget")
            .offer
            .unwrap()
            .calculation
            .unwrap();
        assert_eq!(calculation.sheet, "Gearing");
        assert_eq!(calculation.cost, SheetValue::Blank);
        let mut none = book(
            vec![Ok(sheet("Projektbudget", vec![])), Ok(hours("Timeregistrering"))],
            &["Projektbudget", "Timeregistrering"],
        );
        assert_eq!(find_companions(&mut none, "Projektbudget").offer, None);
    }

    #[test]
    fn finds_them_by_their_labels_when_no_sheet_has_the_name() {
        let mut b = book(
            vec![
                Ok(sheet("Noter", vec![vec!["Husk stillads"]])),
                Ok(hours("Ark2")),
                Ok(payments("Ark3")),
                Ok(sheet("Forside", vec![])),
            ],
            &["Noter", "Ark2", "Ark3", "Forside"],
        );
        let found = find_companions(&mut b, "Forside");
        assert_eq!(found.payment_plan.unwrap().sheet, "Ark3");
        assert_eq!(found.hours.unwrap().sheet, "Ark2");
        // Each sheet is read once, though both kinds were looked for in it.
        let mut reads = b.reads.clone();
        reads.sort_unstable();
        reads.dedup();
        assert_eq!(reads.len(), b.reads.len());
    }

    #[test]
    fn of_two_sheets_with_the_name_the_exact_one_is_read_and_the_other_is_named() {
        let mut b = book(
            vec![
                Ok(sheet("Projektbudget", vec![])),
                Ok(payments("Faktureringsskema (gammel)")),
                Ok(payments("Faktureringsskema")),
            ],
            &["Projektbudget", "Faktureringsskema (gammel)", "Faktureringsskema"],
        );
        let plan = find_companions(&mut b, "Projektbudget").payment_plan.unwrap();
        assert_eq!(plan.sheet, "Faktureringsskema");
        assert_eq!(plan.also, ["Faktureringsskema (gammel)"]);
    }

    /// The re-review of #111: sheet names are shown and exported, so they pass the same check.
    #[test]
    fn a_sheet_name_that_looks_like_contact_details_is_held_back() {
        let mut b = book(
            vec![
                Ok(sheet("Projektbudget", vec![])),
                Ok(payments("Faktureringsskema")),
                Ok(payments("Faktureringsskema Jens tlf 22334455")),
                Ok(hours("Timeregistrering Eksempelvej 12")),
            ],
            &[
                "Projektbudget",
                "Faktureringsskema",
                "Faktureringsskema Jens tlf 22334455",
                "Timeregistrering Eksempelvej 12",
            ],
        );
        let found = find_companions(&mut b, "Projektbudget");
        let plan = found.payment_plan.unwrap();
        assert_eq!(
            (plan.sheet.as_str(), plan.also.len(), plan.withheld),
            ("Faktureringsskema", 0, 1)
        );
        let hours = found.hours.unwrap();
        assert_eq!((hours.sheet.as_str(), hours.withheld), ("", 1));
        assert_eq!(hours.sections.len(), 1, "the sheet is still read");
    }

    #[test]
    fn a_named_sheet_that_cant_be_read_says_why() {
        let mut b = book(
            vec![
                Ok(sheet("Forside", vec![])),
                Ok(sheet("Faktureringsskema", vec![vec!["Faktureringsskema"]])),
                Err(ReadError::Corrupt("x".into())),
            ],
            &["Forside", "Faktureringsskema", "Timeregistrering"],
        );
        let found = find_companions(&mut b, "Forside");
        assert_eq!(found.payment_plan.unwrap().problem.unwrap().code, "no-header");
        assert_eq!(found.hours.unwrap().problem.unwrap().code, "unreadable");
    }

    #[test]
    fn a_workbook_without_them_has_neither() {
        let mut b = book(
            vec![Ok(sheet("Forside", vec![])), Ok(sheet("Noter", vec![vec!["Husk"]]))],
            &["Forside", "Noter"],
        );
        assert_eq!(find_companions(&mut b, "Forside"), Companions::default());
    }
}
