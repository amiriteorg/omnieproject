//! The hours ("Timeregistrering"): the hours budget by section and task, and the totals block under it.
//!
//! How each part is found:
//! - **Column headings:** the first row with "Antal timer" (hours per unit) or "Samlet timer" (total hours); it must
//!   have both (`missing-columns` names the one it lacks). "Antal" (quantity) and "Samlet kostpris" are read where the
//!   row has them, only to tell a task from a section heading. Without the row the sheet is `no-header`. The title
//!   and over-headings above it are never read.
//! - **Tasks and sections**, under the headings until the totals block: a row's label is its first text left of
//!   the figure columns. A label with a figure is a task, its hours "Samlet timer"; a label without one is a section
//!   heading ("Altaner", "Stål"). A label left of the headings on their own row is the first section's heading (in v5,
//!   "Byggeplads/opstart" is there). Text right of the figure columns is the row's warning ("Kontrollér antal, tallet er
//!   for højt"). Only tasks with hours other than 0 are kept.
//! - **Totals:** each by its label anywhere under the headings, its figure the first one right of the label, or
//!   where there is none, the one under it: "Samlet timetal budget", "Kontrol: timer i tilbudskalkulationen",
//!   "Difference (skal være 0)", "Samlet timetal produceret", "Forbrugte timer", "Afvigelse", "Byggeledertimer",
//!   "Ventetid", "Vejrligstimer", "Antal montører i denne uge". "Færdiggørelses %" has "Budget" and "Realiseret" in
//!   its row or the two under it, each with its figure; a figure from 0 to 1 is a fraction (Excel keeps 35 % as
//!   0.35), above 1 already a percentage. The weekly table is the row with "Forrige uge", "Denne uge" and "Ugens
//!   ændring", and under it "Timer produceret", "Timer forbrugte" and "Afvigelse".
//!
//! **Not filled in.** Today the sheets often hold 0 where nobody has filled anything in yet, and a 0 there is not
//! a fact. So the totals are read in blocks, and a block whose every figure is 0 or blank is not filled in
//! ([`SheetValue::Blank`]): produced, consumed, deviation and completion realised; the three from Øko (site manager,
//! waiting, weather); the weekly table; and on their own, the hours budget, the completion budget and the number of
//! fitters. Once any figure of a block is filled in, a 0 beside it is a real 0. A cell that holds an error is
//! unknown, never 0. The offer check and its difference are read as they are: 0 there is the check passing.
//!
//! Hours are exact decimals to six places, so 13.333333333333332 is 13.333333 and three of them add up to 39.999999;
//! the page rounds to tenths.

use omnie_core::Amount;
use omnie_core::overview::SheetValue;
use omnie_core::sheets::{
    HOURS_SECTIONS_SHOWN, HOURS_TASKS_SHOWN, HoursPlan, HoursSection, HoursTask, HoursWeek, SheetProblem, WeekFigures,
};

use super::{Grid, is_empty, value};
use crate::cell::{Cell, Sheet, cell_ref};
use crate::number::plain_decimal;

/// Hours to six places: exact enough for any sum a sheet makes, and no float on the way.
const PLACES: usize = 6;

fn find_in(grid: &Grid<'_>, row: usize, name: &str) -> Option<usize> {
    grid.texts(row).iter().find(|t| t.key == name).map(|t| t.col)
}

/// The totals block's lines.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Total {
    Budget,
    OfferCheck,
    Difference,
    Produced,
    Consumed,
    Deviation,
    SiteManager,
    Waiting,
    Weather,
    Completion,
    Week,
    Fitters,
}

/// A totals line by its label, matched whole as labels compare, "(kommer fra Øko)" aside: "Ventetid" is one, "Ventetid
/// på kran" (a task) isn't.
fn total_of(label_key: &str) -> Option<Total> {
    let k = label_key.strip_suffix("kommerfraoeko").unwrap_or(label_key);
    Some(match k {
        "samlettimetalbudget" => Total::Budget,
        "kontroltimeritilbudskalkulationen" | "kontrol" => Total::OfferCheck,
        "differenceskalvaere0" | "difference" => Total::Difference,
        "samlettimetalproduceret" => Total::Produced,
        "forbrugtetimer" => Total::Consumed,
        "afvigelse" => Total::Deviation,
        "byggeledertimer" => Total::SiteManager,
        "ventetid" => Total::Waiting,
        "vejrligstimer" | "vejrlig" => Total::Weather,
        "faerdiggoerelses" | "faerdiggoerelsesgrad" => Total::Completion,
        "forrigeuge" => Total::Week,
        "antalmontoereridenneuge" | "antalmontoerer" => Total::Fitters,
        _ => return None,
    })
}

/// A completion figure as a percentage: 0.35 is 35 %, 35 stays 35.
fn percentage(v: SheetValue) -> SheetValue {
    let SheetValue::Amount { amount } = v else { return v };
    let one = Amount::parse("1").unwrap_or_default();
    let abs = if amount.is_negative() {
        amount.checked_neg().unwrap_or(amount)
    } else {
        amount
    };
    if abs > one {
        return v;
    }
    plain_decimal(&format!("{amount}E2"))
        .and_then(|text| Amount::parse(&text).ok())
        .map_or(SheetValue::Error, SheetValue::of)
}

/// The not-filled-in rule: a block whose every figure is 0 or blank is not filled in.
fn block(values: &mut [&mut Option<SheetValue>]) {
    let filled = values.iter().any(|v| v.is_some_and(|v| !is_empty(v)));
    if !filled {
        for v in values.iter_mut() {
            if v.is_some() {
                **v = Some(SheetValue::Blank);
            }
        }
    }
}

/// Reads an hours sheet. Its name isn't looked at: [`super::find_companions`] decides which sheet is one.
pub fn parse_hours(sheet: &Sheet) -> Result<HoursPlan, SheetProblem> {
    let grid = Grid::new(sheet);
    let header = (0..grid.rows())
        .find(|&r| {
            grid.texts(r)
                .iter()
                .any(|t| t.key == "antaltimer" || t.key == "samlettimer")
        })
        .ok_or_else(|| SheetProblem::new("no-header", &[]))?;
    let per_unit = find_in(&grid, header, "antaltimer");
    let total_col = find_in(&grid, header, "samlettimer");
    let (Some(per_unit), Some(total_col)) = (per_unit, total_col) else {
        let missing = if per_unit.is_none() {
            "Antal timer"
        } else {
            "Samlet timer"
        };
        return Err(SheetProblem::new("missing-columns", &[("columns", missing.to_owned())]));
    };
    let quantity = find_in(&grid, header, "antal");
    let cost = grid
        .texts(header)
        .iter()
        .find(|t| t.key.starts_with("samletkostpris"))
        .map(|t| t.col);
    let figure_cols: Vec<usize> = [Some(per_unit), Some(total_col), quantity, cost]
        .into_iter()
        .flatten()
        .collect();
    let first_figure = figure_cols.iter().copied().min().unwrap_or(per_unit);
    let last_figure = figure_cols.iter().copied().max().unwrap_or(total_col);

    let mut plan = HoursPlan {
        sheet: sheet.name.clone(),
        ..HoursPlan::default()
    };
    let figure_at = |r: usize, c: usize| value(grid.cell(r, c), PLACES) != SheetValue::Blank;

    // Where the totals block starts: the first row under the headings with a totals line's label that isn't a task
    // (a task has hours per unit). Only there on are totals read, so a task named like one stays a task.
    let tasks_end = (header.saturating_add(1)..grid.rows())
        .find(|&r| {
            let task = matches!(grid.cell(r, per_unit), Some(Cell::Number { .. } | Cell::Error { .. }));
            !task && grid.texts(r).iter().any(|t| total_of(&t.key).is_some())
        })
        .unwrap_or(grid.rows());

    // The totals, each from its first line, every row's texts looked at once.
    let mut week_header: Option<(usize, usize, usize, usize)> = None;
    let mut completion_seen = false;
    let mut unreadable: Vec<String> = Vec::new();
    for r in tasks_end..grid.rows() {
        for t in grid.texts(r) {
            let Some(total) = total_of(&t.key) else { continue };
            let read = |slot: &mut Option<SheetValue>, unreadable: &mut Vec<String>| {
                if slot.is_none() {
                    *slot = Some(grid.total_beside(r, t.col, PLACES, unreadable));
                }
            };
            match total {
                Total::Budget => read(&mut plan.budget, &mut unreadable),
                Total::OfferCheck => read(&mut plan.offer_check, &mut unreadable),
                Total::Difference => read(&mut plan.difference, &mut unreadable),
                Total::Produced => read(&mut plan.produced, &mut unreadable),
                Total::Consumed => read(&mut plan.consumed, &mut unreadable),
                Total::SiteManager => read(&mut plan.site_manager, &mut unreadable),
                Total::Waiting => read(&mut plan.waiting, &mut unreadable),
                Total::Weather => read(&mut plan.weather, &mut unreadable),
                Total::Fitters => read(&mut plan.fitters, &mut unreadable),
                // The totals block's Afvigelse; the weekly table's is read with the table.
                Total::Deviation if week_header.is_none_or(|(w, ..)| r < w) => {
                    read(&mut plan.deviation, &mut unreadable)
                }
                Total::Deviation => {}
                Total::Completion if !completion_seen => {
                    completion_seen = true;
                    for rr in r..=r.saturating_add(2) {
                        for b in grid.texts(rr) {
                            let slot = match b.key.as_str() {
                                "budget" => &mut plan.completion_budget,
                                "realiseret" => &mut plan.completion_actual,
                                _ => continue,
                            };
                            if slot.is_none() {
                                *slot = Some(percentage(grid.total_beside(rr, b.col, PLACES, &mut unreadable)));
                            }
                        }
                    }
                }
                Total::Completion => {}
                Total::Week if week_header.is_none() => {
                    if let (Some(this), Some(change)) =
                        (find_in(&grid, r, "denneuge"), find_in(&grid, r, "ugensaendring"))
                    {
                        week_header = Some((r, t.col, this, change));
                    }
                }
                Total::Week => {}
            }
        }
    }
    if let Some((w, previous, this, change)) = week_header {
        let mut week = HoursWeek::default();
        let mut any = false;
        for r in w.saturating_add(1)..=w.saturating_add(6) {
            for t in grid.texts(r) {
                let figures = WeekFigures {
                    previous: value(grid.cell(r, previous), PLACES),
                    this: value(grid.cell(r, this), PLACES),
                    change: value(grid.cell(r, change), PLACES),
                };
                match t.key.as_str() {
                    "timerproduceret" => week.produced = figures,
                    "timerforbrugte" => week.consumed = figures,
                    "afvigelse" => week.deviation = figures,
                    _ => continue,
                }
                any = true;
            }
        }
        if any {
            let all = [week.produced, week.consumed, week.deviation];
            let filled = all
                .iter()
                .any(|f| [f.previous, f.this, f.change].into_iter().any(|v| !is_empty(v)));
            if !filled {
                week = HoursWeek::default();
            }
            plan.week = Some(week);
        }
    }
    plan.unreadable = unreadable;

    // The tasks, section by section. In the v5 template the first section's heading ("Byggeplads/opstart") is on the
    // headings' row, left of them. A label that looks like contact details is held back and counted.
    let mut withheld = 0_usize;
    // A row is held back whole where any text in it, in any column, looks like contact details.
    let personal = |r: usize| grid.texts(r).iter().any(|t| t.personal);
    let section_label = |label: &str, held: bool, withheld: &mut usize| -> Option<String> {
        if held {
            *withheld += 1;
            Some(String::new())
        } else {
            Some(label.to_owned())
        }
    };
    let mut sections: Vec<HoursSection> = Vec::new();
    let mut current: Option<HoursSection> =
        grid.texts(header)
            .iter()
            .find(|t| t.col < first_figure)
            .map(|t| HoursSection {
                label: section_label(&t.text, personal(header), &mut withheld),
                hours: SheetValue::Blank,
                tasks: Vec::new(),
            });
    let mut total = SheetValue::Blank;
    let mut kept = 0_usize;
    for r in header.saturating_add(1)..tasks_end {
        let row_texts = grid.texts(r);
        let Some(label) = row_texts.iter().find(|t| t.col < first_figure) else {
            continue;
        };
        let has_figure = figure_cols.iter().any(|&c| figure_at(r, c));
        let held = personal(r);
        if !has_figure {
            if let Some(done) = current.take() {
                sections.push(done);
            }
            current = Some(HoursSection {
                label: section_label(&label.text, held, &mut withheld),
                hours: SheetValue::Blank,
                tasks: Vec::new(),
            });
            continue;
        }
        let hours = value(grid.cell(r, total_col), PLACES);
        total = total.plus(hours);
        let section = current.get_or_insert_with(|| HoursSection {
            label: None,
            hours: SheetValue::Blank,
            tasks: Vec::new(),
        });
        section.hours = section.hours.plus(hours);
        if is_empty(hours) {
            continue;
        }
        if kept >= HOURS_TASKS_SHOWN {
            plan.more_tasks += 1;
            continue;
        }
        kept += 1;
        let warning = row_texts.iter().find(|t| t.col > last_figure).and_then(|t| {
            if held {
                withheld += 1;
                None
            } else {
                Some(t.text.clone())
            }
        });
        section.tasks.push(HoursTask {
            label: if held {
                withheld += 1;
                String::new()
            } else {
                label.text.clone()
            },
            cell: cell_ref(r, label.col),
            hours,
            warning,
        });
    }
    if let Some(done) = current.take() {
        sections.push(done);
    }
    sections.retain(|s| !s.tasks.is_empty());
    for extra in sections.iter().skip(HOURS_SECTIONS_SHOWN) {
        plan.more_tasks += extra.tasks.len();
    }
    sections.truncate(HOURS_SECTIONS_SHOWN);
    plan.sections = sections;
    plan.tasks_total = total;
    plan.withheld = withheld;

    // The not-filled-in rule (see the module's docs).
    let HoursPlan {
        budget,
        produced,
        consumed,
        deviation,
        completion_actual,
        completion_budget,
        site_manager,
        waiting,
        weather,
        fitters,
        ..
    } = &mut plan;
    block(&mut [produced, consumed, deviation, completion_actual]);
    block(&mut [site_manager, waiting, weather]);
    block(&mut [budget]);
    block(&mut [completion_budget]);
    block(&mut [fitters]);
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cell::{Cell, Row};

    fn t(text: &str) -> Option<Cell> {
        Some(Cell::text(text))
    }
    fn n(text: &str) -> Option<Cell> {
        Some(Cell::number(text))
    }
    fn h(text: &str) -> SheetValue {
        SheetValue::of(Amount::parse(text).unwrap())
    }

    /// An invented hours sheet, `shift` columns to the right. `progress` fills in produced and consumed.
    fn sheet(shift: usize, progress: bool) -> Sheet {
        let row = |cells: Vec<Option<Cell>>| -> Row {
            let mut row: Row = vec![None; shift];
            row.extend(cells);
            row
        };
        let (produced, consumed) = if progress { ("40", "38.5") } else { ("0", "0") };
        let rows = vec![
            row(vec![t("001 - Eksempelvej 1")]),
            row(vec![
                t("1 altan"),
                t("Timer Tilbudskalkulation"),
                None,
                None,
                None,
                t("Timer Projektkalkulation"),
            ]),
            row(vec![
                None,
                t("Antal timer"),
                t("Antal"),
                t("Samlet timer"),
                t("Samlet kostpris"),
                t("Antal"),
            ]),
            row(vec![t("Byggeplads/opstart")]),
            row(vec![
                t("Etablering af byggeplads"),
                n("4"),
                n("1"),
                n("4"),
                n("0"),
                n("1"),
            ]),
            row(vec![t("Oprydning"), n("2"), n("0"), n("0"), n("0")]),
            row(vec![t("Altaner")]),
            row(vec![
                t("Montage af altan, inkl. trægulv og værn, 2,5 til 5 m"),
                n("17"),
                n("1"),
                n("18"),
                n("0"),
                n("2"),
                t("Kontrollér antal, tallet er for højt"),
            ]),
            row(vec![
                t("Montage af værn"),
                n("6.666666666666667"),
                n("2"),
                n("13.333333333333332"),
                n("0"),
                n("2"),
                t(""),
            ]),
            row(vec![t("Stål")]),
            row(vec![
                t("Montage af konsoller"),
                n("13.333333333333332"),
                n("3"),
                n("41.4"),
                n("0"),
                n("3"),
            ]),
            row(vec![t("Platform")]),
            row(vec![t("Platform op og ned"), n("0"), n("0"), n("0"), n("0")]),
            row(vec![]),
            row(vec![t("Samlet timetal budget"), None, None, n("76.733333333333334")]),
            row(vec![
                t("Kontrol: timer i tilbudskalkulationen"),
                None,
                None,
                n("76.733333333333334"),
            ]),
            row(vec![t("Difference (skal være 0)"), None, None, n("0")]),
            row(vec![t("Samlet timetal produceret"), None, None, n(produced)]),
            row(vec![t("Forbrugte timer (kommer fra Øko)"), None, None, n(consumed)]),
            row(vec![t("Afvigelse"), None, None, n(if progress { "1.5" } else { "0" })]),
            row(vec![t("Byggeledertimer (kommer fra Øko)"), None, None, n("0")]),
            row(vec![t("Ventetid (kommer fra Øko)"), None, None, None]),
            row(vec![t("Vejrligstimer (kommer fra Øko)"), None, None, n("0")]),
            row(vec![
                t("Færdiggørelses %"),
                t("Budget"),
                n("0.5"),
                t("Realiseret"),
                n(if progress { "0.52" } else { "0" }),
            ]),
            row(vec![None, t("Forrige uge"), t("Denne uge"), t("Ugens ændring")]),
            row(vec![t("Timer produceret"), n("0"), n("0"), n("0")]),
            row(vec![t("Timer forbrugte"), n("0"), n("0"), n("0")]),
            row(vec![t("Afvigelse"), n("0"), n("0"), n("0")]),
            row(vec![t("Antal montører i denne uge"), n("0")]),
        ];
        Sheet {
            name: "Timeregistrering".into(),
            hidden: false,
            date1904: false,
            rows,
        }
    }

    #[test]
    fn reads_the_budget_by_section_with_hours_only_and_non_zero_tasks_only() {
        let plan = parse_hours(&sheet(0, false)).unwrap();
        type Shown<'a> = (Option<&'a str>, SheetValue, Vec<(&'a str, SheetValue)>);
        let shown: Vec<Shown<'_>> = plan
            .sections
            .iter()
            .map(|s| {
                (
                    s.label.as_deref(),
                    s.hours,
                    s.tasks.iter().map(|t| (t.label.as_str(), t.hours)).collect(),
                )
            })
            .collect();
        assert_eq!(
            shown,
            [
                (
                    Some("Byggeplads/opstart"),
                    h("4"),
                    vec![("Etablering af byggeplads", h("4"))]
                ),
                (
                    Some("Altaner"),
                    h("31.333333"),
                    vec![
                        ("Montage af altan, inkl. trægulv og værn, 2,5 til 5 m", h("18")),
                        ("Montage af værn", h("13.333333")),
                    ]
                ),
                (Some("Stål"), h("41.4"), vec![("Montage af konsoller", h("41.4"))]),
            ],
            "Platform has no hours, so it isn't listed"
        );
        assert_eq!(
            plan.sections[1].tasks[0].warning.as_deref(),
            Some("Kontrollér antal, tallet er for højt")
        );
        assert_eq!(
            plan.sections[1].tasks[1].warning, None,
            "a formula warning that came out as \"\" is none"
        );
        assert_eq!(plan.sections[1].tasks[0].cell, "A8");
        assert_eq!(plan.tasks_total, h("76.733333"));
        assert_eq!(plan.budget, Some(h("76.733333")));
        assert_eq!(plan.offer_check, Some(h("76.733333")));
        assert_eq!(plan.difference, Some(h("0")), "the check's 0 is a fact");
    }

    #[test]
    fn zeros_nobody_has_filled_in_are_not_filled_in() {
        let plan = parse_hours(&sheet(0, false)).unwrap();
        assert_eq!(plan.produced, Some(SheetValue::Blank));
        assert_eq!(plan.consumed, Some(SheetValue::Blank));
        assert_eq!(plan.deviation, Some(SheetValue::Blank));
        assert_eq!(plan.completion_actual, Some(SheetValue::Blank));
        assert_eq!(plan.completion_budget, Some(h("50")), "0.5 is 50 %");
        assert_eq!(plan.site_manager, Some(SheetValue::Blank));
        assert_eq!(plan.waiting, Some(SheetValue::Blank));
        assert_eq!(plan.weather, Some(SheetValue::Blank));
        assert_eq!(plan.fitters, Some(SheetValue::Blank));
        assert_eq!(plan.week, Some(HoursWeek::default()));
    }

    #[test]
    fn once_a_block_is_filled_in_its_zeros_are_real() {
        let mut s = sheet(0, true);
        s.rows[20] = vec![t("Byggeledertimer (kommer fra Øko)"), None, None, n("6")];
        s.rows[26] = vec![t("Timer forbrugte"), n("10"), n("0"), n("-10")];
        let plan = parse_hours(&s).unwrap();
        assert_eq!(plan.produced, Some(h("40")));
        assert_eq!(plan.consumed, Some(h("38.5")));
        assert_eq!(plan.deviation, Some(h("1.5")));
        assert_eq!(plan.completion_actual, Some(h("52")));
        assert_eq!(plan.site_manager, Some(h("6")));
        assert_eq!(
            plan.waiting,
            Some(SheetValue::Blank),
            "a blank cell is still not filled in"
        );
        assert_eq!(plan.weather, Some(h("0")), "a 0 beside a filled-in figure is a real 0");
        let week = plan.week.unwrap();
        assert_eq!(week.consumed.previous, h("10"));
        assert_eq!(week.consumed.this, h("0"));
        assert_eq!(week.consumed.change, h("-10"));
    }

    /// The v5 layout: the first section's heading is on the headings' row, in the label column.
    #[test]
    fn a_section_heading_on_the_headings_row_names_the_first_section() {
        let mut s = sheet(0, false);
        s.rows[2][0] = t("Byggeplads/opstart");
        s.rows.remove(3);
        let plan = parse_hours(&s).unwrap();
        let labels: Vec<Option<&str>> = plan.sections.iter().map(|x| x.label.as_deref()).collect();
        assert_eq!(labels, [Some("Byggeplads/opstart"), Some("Altaner"), Some("Stål")]);
        assert_eq!(plan.sections[0].tasks[0].label, "Etablering af byggeplads");
        assert_eq!(plan.tasks_total, h("76.733333"));
    }

    /// The review of #111: a task named like a totals line stays a task, and the line itself is still read.
    #[test]
    fn a_task_named_like_a_total_stays_a_task() {
        let mut s = sheet(0, true);
        s.rows
            .insert(9, vec![t("Ventetid på kran"), n("2"), n("1"), n("2"), n("0")]);
        s.rows.insert(10, vec![t("Ventetid"), n("1"), n("1"), n("1"), n("0")]);
        // A task with its total only, no hours per unit, named like a total too.
        s.rows
            .insert(11, vec![t("Ventetid på kran, ekstra"), None, None, n("1"), n("0")]);
        let plan = parse_hours(&s).unwrap();
        let altaner: Vec<&str> = plan.sections[1].tasks.iter().map(|x| x.label.as_str()).collect();
        assert_eq!(
            altaner,
            [
                "Montage af altan, inkl. trægulv og værn, 2,5 til 5 m",
                "Montage af værn",
                "Ventetid på kran",
                "Ventetid",
                "Ventetid på kran, ekstra"
            ]
        );
        assert_eq!(plan.sections.len(), 3, "Stål is still read after them");
        assert_eq!(
            plan.waiting,
            Some(SheetValue::Blank),
            "the totals' own Ventetid, not the task's 2"
        );
        assert_eq!(plan.budget, Some(h("76.733333")));
    }

    #[test]
    fn contact_details_in_a_label_or_a_warning_are_held_back_and_counted() {
        let mut s = sheet(0, false);
        s.rows[6] = vec![t("Kontakt Jens 12 34 56 78")];
        s.rows[8] = vec![
            t("Ring til Jens 12-34-56-78"),
            n("6.666666666666667"),
            n("2"),
            n("13.333333333333332"),
            n("0"),
            n("2"),
            t("Aftalt med kunde@example.invalid"),
        ];
        let plan = parse_hours(&s).unwrap();
        let json = serde_json::to_string(&plan).unwrap();
        for held in ["Jens", "12 34 56 78", "12-34-56-78", "example.invalid"] {
            assert!(!json.contains(held), "{held} in {json}");
        }
        assert_eq!(plan.withheld, 3);
        assert_eq!(
            plan.sections[1].label.as_deref(),
            Some(""),
            "held back, not \"no section\""
        );
        assert_eq!(plan.sections[1].tasks[1].label, "");
        assert_eq!(plan.sections[1].tasks[1].warning, None);
    }

    /// Round 4 of #111: ordinary work in a task's label is shown, not held back: a lower-case "plads" before a number
    /// (a position on site, no street), and words that start with a contact word ("Mobilkran", "Bygherremøde").
    #[test]
    fn ordinary_task_labels_are_shown() {
        let mut s = sheet(0, false);
        s.rows[7][0] = t("Montage af altan ved plads 20, plads 21 og plads 22 med mobilkran");
        s.rows[8][0] = t("Bygherremøde og Mobilkran");
        let plan = parse_hours(&s).unwrap();
        let labels: Vec<&str> = plan.sections[1].tasks.iter().map(|x| x.label.as_str()).collect();
        assert_eq!(
            labels,
            [
                "Montage af altan ved plads 20, plads 21 og plads 22 med mobilkran",
                "Bygherremøde og Mobilkran"
            ]
        );
        assert_eq!(plan.withheld, 0);
    }

    /// The re-review of #111: a task's warning with contact details holds its label back too.
    #[test]
    fn contact_details_anywhere_in_a_task_row_hold_its_label_back() {
        let mut s = sheet(0, false);
        s.rows[8] = vec![
            t("Jens Hansen"),
            n("6.666666666666667"),
            n("2"),
            n("13.333333333333332"),
            n("0"),
            n("2"),
            t("tlf 22 33 44 55"),
        ];
        let plan = parse_hours(&s).unwrap();
        assert!(!serde_json::to_string(&plan).unwrap().contains("Jens"));
        assert_eq!(plan.sections[1].tasks[1].label, "");
        assert_eq!(plan.sections[1].tasks[1].warning, None);
        assert_eq!(plan.withheld, 2);
        assert_eq!(plan.sections[1].hours, h("31.333333"), "its hours stay");
    }

    #[test]
    fn text_where_a_totals_figure_belongs_is_unknown_with_its_cell_never_not_filled_in() {
        let mut s = sheet(0, false);
        s.rows[17] = vec![t("Samlet timetal produceret"), None, None, t("ca. 40")];
        let plan = parse_hours(&s).unwrap();
        assert_eq!(plan.produced, Some(SheetValue::Error));
        assert_eq!(plan.unreadable, ["D18"]);
        assert_eq!(
            plan.consumed,
            Some(h("0")),
            "an unknown beside it isn't nothing filled in"
        );
    }

    #[test]
    fn shifted_columns_read_the_same() {
        let plain = parse_hours(&sheet(0, true)).unwrap();
        let shifted = parse_hours(&sheet(4, true)).unwrap();
        assert_eq!(shifted.sections.len(), plain.sections.len());
        assert_eq!(shifted.tasks_total, plain.tasks_total);
        assert_eq!(shifted.produced, plain.produced);
        assert_eq!(shifted.completion_actual, plain.completion_actual);
        assert_eq!(shifted.sections[0].tasks[0].cell, "E5");
    }

    #[test]
    fn an_error_cell_is_unknown_never_0() {
        let mut s = sheet(0, false);
        s.rows[17] = vec![
            t("Samlet timetal produceret"),
            None,
            None,
            Some(Cell::Error { text: "#REF!".into() }),
        ];
        s.rows[7][3] = Some(Cell::Error { text: "#DIV/0!".into() });
        let plan = parse_hours(&s).unwrap();
        assert_eq!(plan.produced, Some(SheetValue::Error));
        assert_eq!(
            plan.consumed,
            Some(h("0")),
            "an unknown beside it isn't nothing filled in"
        );
        assert_eq!(plan.tasks_total, SheetValue::Error);
        assert_eq!(plan.sections[1].hours, SheetValue::Error);
    }

    #[test]
    fn a_sheet_without_its_lines_says_which_are_missing() {
        let mut s = sheet(0, false);
        s.rows.truncate(14);
        let plan = parse_hours(&s).unwrap();
        assert_eq!(plan.budget, None, "no such line: none, not blank");
        assert_eq!(plan.produced, None);
        assert_eq!(plan.week, None);
        s.rows[2] = vec![None, t("Antal timer"), t("Antal")];
        let problem = parse_hours(&s).unwrap_err();
        assert_eq!(
            (problem.code.as_str(), problem.params["columns"].as_str()),
            ("missing-columns", "Samlet timer")
        );
        let none = Sheet {
            rows: vec![vec![t("Timeregistrering")]],
            ..s
        };
        assert_eq!(parse_hours(&none).unwrap_err().code, "no-header");
    }

    #[test]
    fn the_title_above_the_headings_is_never_read() {
        let json = serde_json::to_string(&parse_hours(&sheet(0, true)).unwrap()).unwrap();
        assert!(!json.contains("Eksempelvej"), "{json}");
        assert!(!json.contains("1 altan"), "{json}");
    }
}
