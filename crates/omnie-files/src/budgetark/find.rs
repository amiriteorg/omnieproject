//! `packages/budgetark/src/find.ts`, ported: finds the Budgetark in a workbook.
//!
//! A workbook often has other sheets as well (an invoicing schedule, a copy, notes), and the Budgetark isn't
//! always the first one. Every worksheet is tried, visible ones first; the first that reads as a Budgetark is
//! used, and the import says which one when there was a choice.

use super::parse::parse_budgetark;
use super::types::{
    BudgetarkProject, ExceptionCode, Found, FoundBudgetark, ImportException, LayoutProblem, NotFound, ParseOptions,
    Severity, SheetAttempt,
};
use crate::cell::{Sheet, SheetInfo};
use crate::workbook::SheetReader;

/// At most this many sheets are tried.
pub const MAX_TRIED: usize = 20;

/// `findBudgetark`.
pub fn find_budgetark<R: SheetReader + ?Sized>(workbook: &mut R, options: &ParseOptions) -> FoundBudgetark {
    let infos: Vec<SheetInfo> = workbook.sheets().to_vec();
    let mut order: Vec<usize> = (0..infos.len()).collect();
    order.sort_by_key(|&i| (infos.get(i).is_some_and(|s| s.hidden), i));
    order.truncate(MAX_TRIED);
    // In the order the sheets were tried.
    let mut attempts: Vec<(usize, SheetAttempt)> = Vec::new();
    let mut chosen: Option<(usize, Sheet, BudgetarkProject)> = None;
    let mut also_budgetark: Vec<String> = Vec::new();
    let mut limited = false;
    for index in order {
        let Some(info) = infos.get(index) else { continue };
        let attempt = |used: bool, problem: Option<LayoutProblem>, unreadable: bool| SheetAttempt {
            name: info.name.clone(),
            hidden: info.hidden,
            used,
            problem,
            unreadable,
        };
        let sheet = match workbook.read(index) {
            Ok(sheet) => sheet,
            Err(err) => {
                attempts.push((index, attempt(false, None, true)));
                // Past the workbook's limits nothing more can be read: stop, rather than read the rest to refuse it.
                if err.stops_workbook() {
                    limited = true;
                    break;
                }
                continue;
            }
        };
        match parse_budgetark(&sheet, options) {
            Ok(project) => {
                if chosen.is_some() {
                    also_budgetark.push(info.name.clone());
                } else {
                    chosen = Some((index, sheet, project));
                }
                let used = chosen.as_ref().is_some_and(|(i, _, _)| *i == index);
                attempts.push((index, attempt(used, None, false)));
            }
            Err(problem) => attempts.push((index, attempt(false, Some(problem), false))),
        }
    }
    let sheets: Vec<SheetAttempt> = infos
        .iter()
        .enumerate()
        .map(|(index, s)| match attempts.iter().find(|(i, _)| *i == index) {
            Some((_, a)) => a.clone(),
            None => SheetAttempt {
                name: s.name.clone(),
                hidden: s.hidden,
                used: false,
                problem: None,
                unreadable: false,
            },
        })
        .collect();
    let Some((_, sheet, project)) = chosen else {
        // The problem of the sheet that got furthest; the first of those if several got as far.
        let mut problem: Option<LayoutProblem> = None;
        for p in attempts.iter().filter_map(|(_, a)| a.problem.as_ref()) {
            if problem.as_ref().is_none_or(|best| p.progress() > best.progress()) {
                problem = Some(p.clone());
            }
        }
        return FoundBudgetark::NotFound(NotFound {
            problem,
            sheets,
            limited,
        });
    };
    let mut notes: Vec<ImportException> = Vec::new();
    if infos.len() > 1 {
        notes.push(ImportException::new(
            ExceptionCode::SheetChosen,
            Severity::Info,
            None,
            &[("sheet", sheet.name.clone()), ("count", infos.len().to_string())],
        ));
    }
    if !also_budgetark.is_empty() {
        notes.push(ImportException::new(
            ExceptionCode::SeveralBudgetark,
            Severity::Warning,
            None,
            &[("sheet", sheet.name.clone()), ("others", also_budgetark.join(", "))],
        ));
    }
    if sheet.hidden {
        notes.push(ImportException::new(
            ExceptionCode::SheetHidden,
            Severity::Warning,
            None,
            &[("sheet", sheet.name.clone())],
        ));
    }
    let mut exceptions = notes.clone();
    exceptions.extend(project.exceptions);
    FoundBudgetark::Found(Box::new(Found {
        sheet,
        project: BudgetarkProject { exceptions, ..project },
        notes,
        sheets,
    }))
}
