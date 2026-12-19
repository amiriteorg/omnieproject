//! The offer the project was sold on ("Tilbud") and its calculation ("Budgetfordeling", or "Gearing").
//!
//! How each part of the offer is found, every one by its label, never by a fixed cell:
//! - **The price table** is the first row with the headings "Antal", "Stk. pris …" and "Samlet …" (without all three
//!   the sheet is `missing-columns`, without "Antal" `no-header`). Under it, until a label starting "Entreprisesum":
//!   a row whose label (its first text left of "Antal") has a figure in any of the three columns is a line; a label
//!   alone under a line is that line's detail ("korte indspændinger - inkl. Indbliksskærm"); a heading with
//!   "Fællesudgifter" in it makes the lines after it shared costs. Lines at quantity 0 are kept: the offer priced them.
//! - **The totals**: "Entreprisesum ekskl. moms", "Moms" and "Entreprisesum inkl. moms" under the table, or where the
//!   sheet has none, "Samlet pris ekskl. moms", "Moms 25%" and "Samlet pris inkl. moms" anywhere; each the first figure
//!   right of its label.
//! - **The number and the date**, above the table only: "Tilbuds nummer: 017-2025" (after the colon, or the next
//!   cell), and a date beside a label ending " d." ("Frederiksberg d.") or "Dato".
//! - **The schedule** under "Estimeret tidsplan": each row a label and the text beside it ("7 - 8 uger").
//! - **The options** under "Tilvalgspriser": a label with a figure right of it is an option at that price, a label
//!   without one the heading of those under it ("Døre"); a footnote ("*Pris kun gældende …") is passed over.
//! - **The terms** under "Forudsætninger & forbehold": each line starting with a dash or a bullet, until one doesn't.
//!   "Tilbud er gældende 60 dage" among them is how long the offer holds.
//!
//! Privacy: the block above the table names the customer and the person who wrote the offer (name, phone, e-mail).
//! Only the number and the date are read from it. The description and the presentation of the firm are never read.
//! Every text kept is tested by [`super::looks_personal`] first, and one that looks like contact details is counted in
//! `withheld`, never kept.

use omnie_core::overview::SheetValue;
use omnie_core::sheets::{
    OFFER_LINES_SHOWN, OFFER_OPTIONS_SHOWN, OFFER_STEPS_SHOWN, OFFER_TERMS_SHOWN, Offer, OfferCalculation, OfferLine,
    OfferLineKind, OfferOption, OfferStep, SheetProblem,
};

use super::{Grid, Text, date_cell, looks_personal, plain_text, value};
use crate::cell::{Sheet, cell_ref};

/// Amounts to two places, hours and fractions to six.
const MONEY: usize = 2;
const FINE: usize = 6;

/// The headings that start a part of the offer: a part runs until the next.
const SECTIONS: [&str; 8] = [
    "projektbeskrivelse",
    "entreprisesum",
    "betalingsplan",
    "estimerettidsplan",
    "tidsplan",
    "tilvalgspriser",
    "forudsaetningerforbehold",
    "forudsaetningerogforbehold",
];

fn is_section(key: &str) -> bool {
    SECTIONS.contains(&key)
}

/// A row's first text, if it has one.
fn first<'g>(grid: &'g Grid<'_>, row: usize) -> Option<&'g Text> {
    grid.texts(row).first()
}

/// A row with nothing in it at all.
fn is_blank(grid: &Grid<'_>, row: usize) -> bool {
    grid.sheet.rows.get(row).is_none_or(|cells| {
        (0..cells.len()).all(|c| match grid.cell(row, c) {
            None => true,
            Some(crate::cell::Cell::Text { text }) => crate::budgetark::js::trim(text).is_empty(),
            Some(_) => false,
        })
    })
}

/// A kept text, or `None` and one more withheld where it looks like contact details.
fn keep(text: &Text, withheld: &mut usize) -> Option<String> {
    if text.personal {
        *withheld += 1;
        None
    } else {
        Some(text.text.clone())
    }
}

/// The price table's columns.
struct Table {
    row: usize,
    quantity: usize,
    unit: usize,
    total: usize,
}

fn table(grid: &Grid<'_>) -> Result<Table, SheetProblem> {
    let row = (0..grid.rows())
        .find(|&r| grid.texts(r).iter().any(|t| t.key == "antal"))
        .ok_or_else(|| SheetProblem::new("no-header", &[]))?;
    let col = |want: &dyn Fn(&str) -> bool| grid.texts(row).iter().find(|t| want(&t.key)).map(|t| t.col);
    let quantity = col(&|k| k == "antal");
    let unit = col(&|k| k.starts_with("stkpris") || k.starts_with("prisprstk") || k.starts_with("enhedspris"));
    let total = col(&|k| k.starts_with("samlet") || k.starts_with("ialt"));
    match (quantity, unit, total) {
        (Some(quantity), Some(unit), Some(total)) => Ok(Table {
            row,
            quantity,
            unit,
            total,
        }),
        _ => {
            let missing: Vec<&str> = [(unit, "Stk. pris"), (total, "Samlet")]
                .iter()
                .filter(|(c, _)| c.is_none())
                .map(|(_, name)| *name)
                .collect();
            Err(SheetProblem::new("missing-columns", &[("columns", missing.join(", "))]))
        }
    }
}

/// The lines under the table's headings, and the row its totals start on.
fn lines(grid: &Grid<'_>, table: &Table, offer: &mut Offer) -> usize {
    let mut kind = OfferLineKind::Item;
    // The row of the last line, while the row under it may still be its detail.
    let mut detail_for: Option<usize> = None;
    let mut all = 0usize;
    let mut total = SheetValue::Blank;
    let mut row = table.row + 1;
    while row < grid.rows() {
        let label = grid.texts(row).iter().find(|t| t.col < table.quantity);
        if let Some(label) = label
            && label.key.starts_with("entreprisesum")
        {
            break;
        }
        let figures = [table.quantity, table.unit, table.total].map(|c| value(grid.cell(row, c), MONEY));
        let has_figure = figures.iter().any(|v| *v != SheetValue::Blank);
        match (label, has_figure) {
            (Some(label), true) => {
                let [quantity, unit, line_total] = figures;
                total = total.plus(line_total);
                all += 1;
                detail_for = None;
                if offer.lines.len() < OFFER_LINES_SHOWN
                    && let Some(text) = keep(label, &mut offer.withheld)
                {
                    offer.lines.push(OfferLine {
                        kind,
                        label: text,
                        detail: None,
                        cell: cell_ref(row, label.col),
                        quantity,
                        unit,
                        total: line_total,
                    });
                    detail_for = Some(row);
                }
            }
            (Some(label), false) => {
                if label.key.contains("faellesudgift") {
                    kind = OfferLineKind::Shared;
                    detail_for = None;
                } else if detail_for.is_some_and(|r| r + 1 == row) {
                    let detail = keep(label, &mut offer.withheld);
                    if let Some(line) = offer.lines.last_mut() {
                        line.detail = detail;
                    }
                    detail_for = None;
                } else if is_section(&label.key) {
                    break;
                }
            }
            _ => {}
        }
        row += 1;
    }
    offer.more_lines = all.saturating_sub(offer.lines.len());
    offer.lines_total = total;
    row
}

/// The first figure right of the first label in `rows` whose key is one of `keys`.
fn figure_by(grid: &Grid<'_>, rows: std::ops::Range<usize>, keys: &[&str]) -> Option<SheetValue> {
    rows.into_iter().find_map(|r| {
        grid.texts(r)
            .iter()
            .find(|t| keys.contains(&t.key.as_str()))
            .map(|t| grid.value_right(r, t.col, MONEY))
    })
}

/// "Tilbuds nummer: 017-2025" and the offer's date, from the rows above the table.
fn heading(grid: &Grid<'_>, above: usize, offer: &mut Offer) {
    for r in 0..above {
        for t in grid.texts(r) {
            if offer.number.is_none() && (t.key.starts_with("tilbudsnummer") || t.key.starts_with("tilbudsnr")) {
                let after = t.text.split_once(':').map(|(_, n)| n.trim().to_owned());
                let number = match after.filter(|n| !n.is_empty()) {
                    Some(number) => Some(number),
                    None => grid
                        .sheet
                        .rows
                        .get(r)
                        .and_then(|cells| (t.col + 1..cells.len()).find_map(|c| plain_text(grid.cell(r, c)))),
                };
                match number {
                    Some(number) if looks_personal(&number) => offer.withheld += 1,
                    Some(number) => offer.number = Some(number),
                    None => {}
                }
            }
            let dated = t.text.ends_with(" d.") || t.key == "dato";
            if offer.date.is_none() && dated {
                let cells = grid.sheet.rows.get(r).map_or(0, Vec::len);
                offer.date = (t.col + 1..cells)
                    .find(|&c| grid.cell(r, c).is_some())
                    .and_then(|c| date_cell(grid.cell(r, c), grid.sheet.date1904).0);
            }
        }
    }
}

/// The rows after a heading whose key is one of `keys`, up to the next part: where the part starts.
fn part(grid: &Grid<'_>, from: usize, keys: &[&str]) -> Option<usize> {
    (from..grid.rows()).find(|&r| first(grid, r).is_some_and(|t| keys.contains(&t.key.as_str())))
}

fn schedule(grid: &Grid<'_>, from: usize, offer: &mut Offer) {
    let Some(start) = part(grid, from, &["estimerettidsplan", "tidsplan"]) else {
        return;
    };
    for r in start + 1..grid.rows() {
        if is_blank(grid, r) {
            continue;
        }
        let Some(label) = first(grid, r) else { break };
        let cells = grid.sheet.rows.get(r).map_or(0, Vec::len);
        let duration = (label.col + 1..cells).find_map(|c| plain_text(grid.cell(r, c)));
        let Some(duration) = duration else { break };
        if is_section(&label.key) || offer.schedule.len() >= OFFER_STEPS_SHOWN {
            break;
        }
        if looks_personal(&duration) {
            offer.withheld += 1;
            continue;
        }
        if let Some(label) = keep(label, &mut offer.withheld) {
            offer.schedule.push(OfferStep { label, duration });
        }
    }
}

fn options(grid: &Grid<'_>, from: usize, offer: &mut Offer) {
    let Some(start) = part(grid, from, &["tilvalgspriser"]) else {
        return;
    };
    let mut group: Option<String> = None;
    let mut all = 0usize;
    for r in start + 1..grid.rows() {
        let Some(label) = first(grid, r) else { continue };
        if is_section(&label.key) {
            break;
        }
        if label.text.starts_with('*') {
            continue;
        }
        let price = grid.value_right(r, label.col, MONEY);
        if price == SheetValue::Blank {
            group = keep(label, &mut offer.withheld);
            continue;
        }
        all += 1;
        if offer.options.len() < OFFER_OPTIONS_SHOWN
            && let Some(text) = keep(label, &mut offer.withheld)
        {
            offer.options.push(OfferOption {
                group: group.clone(),
                label: text,
                cell: cell_ref(r, label.col),
                price,
            });
        }
    }
    offer.more_options = all.saturating_sub(offer.options.len());
}

/// "Tilbud er gældende 60 dage": 60.
fn valid_days(term: &str) -> Option<u32> {
    let lower = term.to_lowercase();
    let after = lower.split_once("gældende")?.1;
    let digits: String = after
        .trim_start_matches(|c: char| !c.is_ascii_digit() && !c.is_alphabetic())
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    let rest = after.split_once(digits.as_str())?.1.trim_start();
    (!digits.is_empty() && rest.starts_with("dag"))
        .then(|| digits.parse().ok())
        .flatten()
}

fn terms(grid: &Grid<'_>, from: usize, offer: &mut Offer) {
    let Some(start) = part(
        grid,
        from,
        &["forudsaetningerforbehold", "forudsaetningerogforbehold", "forbehold"],
    ) else {
        return;
    };
    let (mut all, mut held) = (0usize, 0usize);
    for r in start + 1..grid.rows() {
        if is_blank(grid, r) {
            continue;
        }
        let Some(line) = first(grid, r) else { break };
        let Some(term) = line.text.strip_prefix(['-', '–', '•', '·', '*']) else {
            break;
        };
        let term = term.trim();
        if term.is_empty() {
            continue;
        }
        if offer.valid_days.is_none() {
            offer.valid_days = valid_days(term);
        }
        all += 1;
        if looks_personal(term) {
            held += 1;
        } else if offer.terms.len() < OFFER_TERMS_SHOWN {
            offer.terms.push(term.to_owned());
        }
    }
    offer.more_terms = all.saturating_sub(offer.terms.len() + held);
    offer.withheld += held;
}

/// Reads an offer sheet. Its name isn't looked at: [`super::find_companions`] decides which sheet is one.
pub fn parse_offer(sheet: &Sheet) -> Result<Offer, SheetProblem> {
    let grid = Grid::new(sheet);
    let table = table(&grid)?;
    let mut offer = Offer {
        sheet: sheet.name.clone(),
        ..Offer::default()
    };
    heading(&grid, table.row, &mut offer);
    let totals = lines(&grid, &table, &mut offer);
    let after = totals..grid.rows();
    let anywhere = 0..grid.rows();
    offer.excl_vat = figure_by(&grid, after.clone(), &["entreprisesumeksklmoms"])
        .or_else(|| figure_by(&grid, anywhere.clone(), &["samletpriseksklmoms"]))
        .unwrap_or_default();
    offer.vat = figure_by(&grid, after.clone(), &["moms"])
        .or_else(|| figure_by(&grid, anywhere.clone(), &["moms25"]))
        .unwrap_or_default();
    offer.incl_vat = figure_by(&grid, after, &["entreprisesuminklmoms"])
        .or_else(|| figure_by(&grid, anywhere, &["samletprisinklmoms"]))
        .unwrap_or_default();
    schedule(&grid, totals, &mut offer);
    options(&grid, totals, &mut offer);
    terms(&grid, totals, &mut offer);
    Ok(offer)
}

/// Reads a calculation sheet: "Budgetfordeling" (its "I alt" column), or "Gearing" ("DB i Procent og DKK", the
/// fraction then the amount). `no-header` where it has none of the figures.
pub fn parse_calculation(sheet: &Sheet) -> Result<OfferCalculation, SheetProblem> {
    let grid = Grid::new(sheet);
    // Budgetfordeling's "I alt" column: the figures of a row are by type, and the total is there.
    let total_col = (0..grid.rows()).find_map(|r| grid.texts(r).iter().find(|t| t.key == "ialt").map(|t| t.col));
    let read = |keys: &[&str], places: usize| -> Option<SheetValue> {
        (0..grid.rows()).find_map(|r| {
            let label = grid.texts(r).iter().find(|t| keys.contains(&t.key.as_str()))?;
            let at_total = total_col
                .filter(|&c| c > label.col)
                .map(|c| value(grid.cell(r, c), places))
                .filter(|v| *v != SheetValue::Blank);
            Some(at_total.unwrap_or_else(|| grid.value_right(r, label.col, places)))
        })
    };
    let mut calculation = OfferCalculation {
        sheet: sheet.name.clone(),
        cost: read(&["kostprisialt"], MONEY).unwrap_or_default(),
        contribution: read(&["daekningsbidrag"], MONEY).unwrap_or_default(),
        margin: read(&["daekningsgrad"], FINE).unwrap_or_default(),
        hours: read(&["antaltimer"], FINE).unwrap_or_default(),
        gearing: read(&["gearing"], FINE).unwrap_or_default(),
    };
    // Gearing's own line: "DB i Procent og DKK", 0.375, then 97056.
    if let Some((r, col)) = (0..grid.rows()).find_map(|r| {
        grid.texts(r)
            .iter()
            .find(|t| t.key == "dbiprocentogdkk")
            .map(|t| (r, t.col))
    }) {
        if calculation.margin == SheetValue::Blank {
            calculation.margin = grid.value_right(r, col, FINE);
        }
        if calculation.contribution == SheetValue::Blank
            && let Some(c) = grid.figure_right(r, col)
        {
            calculation.contribution = grid.value_right(r, c, MONEY);
        }
    }
    let found = [
        calculation.cost,
        calculation.contribution,
        calculation.margin,
        calculation.gearing,
    ]
    .iter()
    .any(|v| *v != SheetValue::Blank);
    if found {
        Ok(calculation)
    } else {
        Err(SheetProblem::new("no-header", &[]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cell::Cell;
    use omnie_core::Amount;

    /// A sheet from rows of cells: "" is blank, "#n" a number, anything else text.
    fn sheet(name: &str, rows: &[&[&str]]) -> Sheet {
        Sheet {
            name: name.into(),
            hidden: false,
            date1904: false,
            rows: rows
                .iter()
                .map(|r| {
                    r.iter()
                        .map(|t| match *t {
                            "" => None,
                            t if t.starts_with('#') => Some(Cell::Number { text: t[1..].into() }),
                            t => Some(Cell::text(t)),
                        })
                        .collect()
                })
                .collect(),
        }
    }

    fn amount(text: &str) -> SheetValue {
        SheetValue::of(Amount::parse(text).unwrap())
    }

    /// An invented offer in the pilot's layout.
    fn offer_sheet() -> Sheet {
        sheet(
            "Tilbud",
            &[
                &["Tilbud"],
                &["", "", "", "", "", "Testby d.", "", "", "#46362"],
                &[
                    "Testvej 1, 1. th. 9999 Testby",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "",
                    "Tilbuds nummer: 042-2026",
                ],
                &["Att. Jens Hansen, mobil 22334455"],
                &["", "Samlet pris ekskl. Moms", "", "", "", "", "", "#100000"],
                &["Mail: jens@example.dk"],
                &["Projektbeskrivelse"],
                &["En lang beskrivelse, der aldrig læses."],
                &["Entreprisesum"],
                &[
                    "Type / Størrelse / Dør",
                    "",
                    "",
                    "Antal",
                    "Stk. pris inkl. moms",
                    "",
                    "Samlet inkl. moms",
                    "",
                    "Pris pr. altan",
                ],
                &[
                    "Type A ca. 1500 x 4100 mm",
                    "",
                    "",
                    "#1",
                    "#70000",
                    "",
                    "#70000",
                    "",
                    "#125000",
                ],
                &["korte indspændinger"],
                &["Type B ca. 1300 x 3420 mm", "", "", "#0", "#0", "", "#0", "", "#55000"],
                &["Strandvejen 12, 4. sal"],
                &["Fællesudgifter"],
                &["Myndighedsbehandling", "", "", "#1", "#30000", "", "#30000"],
                &["Byggeplads", "", "", "#1", "#25000", "", "#25000"],
                &["Entreprisesum ekskl. moms", "", "", "", "", "", "#100000"],
                &["Moms", "", "", "", "", "", "#25000"],
                &["Entreprisesum inkl. moms", "", "", "", "", "", "#125000"],
                &["Betalingsplan"],
                &["Betaling ved underskrift", "", "", "", "", "", "", "", "#50000"],
                &["Estimeret tidsplan"],
                &["Opmåling", "", "", "", "", "", "", "", "2 - 3 uger"],
                &["Myndighedsbehandling", "", "", "", "", "", "", "", "7 - 8 uger"],
                &["Tilvalgspriser"],
                &["Døre", "", "", "", "", "", "", "", "inkl. moms"],
                &["Ny trælysning", "", "", "", "", "", "", "", "#4500"],
                &["*Pris kun ved én leverandør"],
                &["Miljøscreening", "", "", "", "", "", "", "", "#17000", "#14625"],
                &["Forudsætninger & forbehold"],
                &["- Indvendigt malerarbejde indgår ikke."],
                &["- Ring til Jens på 22334455 før opstart."],
                &["- Tilbud er gældende 60 dage"],
                &["Om firmaet"],
                &["- En punktopstilling, der ikke er et forbehold."],
            ],
        )
    }

    #[test]
    fn reads_the_offer_by_its_labels() {
        let offer = parse_offer(&offer_sheet()).unwrap();
        assert_eq!(offer.number.as_deref(), Some("042-2026"));
        assert_eq!(offer.date.as_deref(), Some("2026-12-06"));
        assert_eq!(offer.valid_days, Some(60));
        assert_eq!(
            (offer.excl_vat, offer.vat, offer.incl_vat),
            (amount("100000"), amount("25000"), amount("125000"))
        );
        let lines: Vec<(&str, OfferLineKind, SheetValue)> = offer
            .lines
            .iter()
            .map(|l| (l.label.as_str(), l.kind, l.quantity))
            .collect();
        assert_eq!(
            lines,
            [
                ("Type A ca. 1500 x 4100 mm", OfferLineKind::Item, amount("1")),
                ("Type B ca. 1300 x 3420 mm", OfferLineKind::Item, amount("0")),
                ("Myndighedsbehandling", OfferLineKind::Shared, amount("1")),
                ("Byggeplads", OfferLineKind::Shared, amount("1")),
            ]
        );
        assert_eq!(offer.lines[0].detail.as_deref(), Some("korte indspændinger"));
        assert_eq!(offer.lines[0].cell, "A11");
        assert_eq!(
            (offer.lines[0].unit, offer.lines[0].total),
            (amount("70000"), amount("70000"))
        );
        // The lines add up to the total incl. VAT: the table's prices are incl. VAT, as its headings say.
        assert_eq!(offer.lines_total, amount("125000"));
        assert_eq!(offer.more_lines, 0);
        assert_eq!(
            offer.schedule,
            [
                OfferStep {
                    label: "Opmåling".into(),
                    duration: "2 - 3 uger".into()
                },
                OfferStep {
                    label: "Myndighedsbehandling".into(),
                    duration: "7 - 8 uger".into()
                },
            ]
        );
        let options: Vec<(Option<&str>, &str, SheetValue)> = offer
            .options
            .iter()
            .map(|o| (o.group.as_deref(), o.label.as_str(), o.price))
            .collect();
        assert_eq!(
            options,
            [
                (Some("Døre"), "Ny trælysning", amount("4500")),
                (Some("Døre"), "Miljøscreening", amount("17000")),
            ]
        );
        assert_eq!(
            offer.terms,
            ["Indvendigt malerarbejde indgår ikke.", "Tilbud er gældende 60 dage"]
        );
    }

    #[test]
    fn never_keeps_contact_details() {
        let offer = parse_offer(&offer_sheet()).unwrap();
        let json = serde_json::to_string(&offer).unwrap();
        for held in [
            "Jens",
            "22334455",
            "example.dk",
            "Strandvejen",
            "Testvej",
            "beskrivelse",
        ] {
            assert!(!json.contains(held), "{held} in {json}");
        }
        // Type B's detail (an address) and the term with a phone number.
        assert_eq!(offer.withheld, 2);
        assert_eq!(offer.lines[1].detail, None);
    }

    #[test]
    fn says_what_it_cannot_find() {
        let none = sheet("Tilbud", &[&["Tilbud"], &["Noget andet", "#1"]]);
        assert_eq!(parse_offer(&none).unwrap_err().code, "no-header");
        let half = sheet("Tilbud", &[&["Type", "Antal", "Pris"]]);
        let problem = parse_offer(&half).unwrap_err();
        assert_eq!(problem.code, "missing-columns");
        assert_eq!(problem.params["columns"], "Stk. pris, Samlet");
    }

    #[test]
    fn falls_back_to_the_summary_above_the_table() {
        let mut rows = offer_sheet().rows;
        rows.truncate(17);
        let sheet = Sheet { rows, ..offer_sheet() };
        let offer = parse_offer(&sheet).unwrap();
        assert_eq!(offer.excl_vat, amount("100000"));
        assert_eq!(offer.vat, SheetValue::Blank);
    }

    #[test]
    fn reads_the_calculation_from_its_total_column_or_gearing() {
        let budget = sheet(
            "Budgetfordeling",
            &[
                &["Budgetpost", "Type A", "Type B", "Byggeplads", "I alt"],
                &["Antal timer", "#56.7", "#0", "#0", "#56.7"],
                &["Kostpris i alt", "#87460", "#0", "#33400", "#161760"],
                &["Dækningsbidrag", "", "", "", "#97056"],
                &["Dækningsgrad", "", "", "", "#0.375"],
            ],
        );
        let c = parse_calculation(&budget).unwrap();
        assert_eq!(
            (c.cost, c.contribution, c.margin, c.hours),
            (amount("161760"), amount("97056"), amount("0.375"), amount("56.7"))
        );
        assert_eq!(c.gearing, SheetValue::Blank);
        let gearing = sheet(
            "Gearing",
            &[
                &["", "", "GEARING", "#1.6"],
                &["", "DB i Procent og DKK", "#0.375", "#97056"],
            ],
        );
        let g = parse_calculation(&gearing).unwrap();
        assert_eq!(
            (g.gearing, g.margin, g.contribution, g.cost),
            (amount("1.6"), amount("0.375"), amount("97056"), SheetValue::Blank)
        );
        assert_eq!(
            parse_calculation(&sheet("Statik", &[&["Pris", "#1"]]))
                .unwrap_err()
                .code,
            "no-header"
        );
    }

    #[test]
    fn reads_how_long_the_offer_holds() {
        assert_eq!(valid_days("Tilbud er gældende 60 dage"), Some(60));
        assert_eq!(valid_days("Tilbuddet er gældende i 30 dage fra dato"), None);
        assert_eq!(valid_days("Gældende 14 dage."), Some(14));
        assert_eq!(valid_days("Gældende til 1. maj"), None);
    }
}
