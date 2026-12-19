//! A workbook as it is, one sheet at a time, for reading on screen: the sheet view, for any workbook the app reads,
//! a Budgetark or not.
//!
//! The values are the ones the workbook cached, as everywhere in this crate. Beside them are the formulas' text, so a
//! person can check how a figure is made: read, never run (nor a macro, nor an external link). A number is its exact
//! decimal text (a date is its serial day number, with the sheet's date system beside it); the page formats it.
//!
//! What is answered is bounded, so it fits the reading process's output (256 KiB) and the page stays quick:
//! - the empty rows and columns past the sheet's last value are left out;
//! - at most [`VIEW_ROWS`] rows and [`VIEW_COLUMNS`] columns, a text cell's first [`VIEW_CELL_CHARS`] characters and a
//!   formula's first [`VIEW_FORMULA_CHARS`];
//! - rows are added, each with its formulas, until their JSON would pass [`VIEW_BYTES`]; the rest are left out and
//!   said to be.
//!
//! The view goes to the screen only: nothing in it is kept, and none of it is sent to an AI or an agent.

use serde::{Deserialize, Serialize};

use crate::cell::{Cell, Sheet, SheetInfo};
use crate::error::ReadError;
use crate::plan::{FileCode, open_file};
use crate::workbook::{Format, Formulas, SheetReader, Workbook};

/// The most rows of one sheet shown.
pub const VIEW_ROWS: usize = 2000;
/// The most columns shown (column A to CV).
pub const VIEW_COLUMNS: usize = 100;
/// The most characters of one text cell shown; a longer one ends in "…".
pub const VIEW_CELL_CHARS: usize = 300;
/// The most characters of one formula shown; a longer one ends in "…".
pub const VIEW_FORMULA_CHARS: usize = 1000;
/// The most bytes of JSON the shown rows and their formulas may take.
pub const VIEW_BYTES: usize = 192 * 1024;
/// The most bytes of formula text read from a sheet before the rest is left out: more than [`VIEW_BYTES`] can show.
const FORMULA_READ_BYTES: usize = 1024 * 1024;

/// A cell as the page shows it, compact: text as a string, a boolean as one, a number as `{"n": "12.5"}`, an Excel
/// error as `{"e": "#REF!"}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ViewCell {
    Text(String),
    Bool(bool),
    Number { n: String },
    Error { e: String },
}

impl ViewCell {
    fn of(cell: &Cell) -> ViewCell {
        match cell {
            Cell::Number { text } => ViewCell::Number { n: text.clone() },
            Cell::Text { text } => ViewCell::Text(cut(text)),
            Cell::Error { text } => ViewCell::Error { e: cut(text) },
            Cell::Bool { value } => ViewCell::Bool(*value),
        }
    }
}

fn cut(text: &str) -> String {
    cut_to(text, VIEW_CELL_CHARS)
}

fn cut_to(text: &str, chars: usize) -> String {
    match text.char_indices().nth(chars) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_owned(),
    }
}

/// One sheet's values, from its top-left cell (A1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetCells {
    /// Its place in [`WorkbookView::sheets`].
    pub index: usize,
    /// Whether its numbers that are dates count from 1904 rather than 1900.
    pub date1904: bool,
    /// `rows[r][c]`, zero-based; an empty cell is `null`. Each row has the same number of cells.
    pub rows: Vec<Vec<Option<ViewCell>>>,
    /// The formulas of the cells shown, `[row, column, "SUM(B2:B9)"]`, without the leading `=`.
    pub formulas: Vec<(usize, usize, String)>,
    /// Some formulas couldn't be read or were too many to show: the cells without one may still have one.
    pub formulas_left_out: bool,
    /// How many rows and columns hold a value, counted to the last one: more than are shown, where the sheet was cut.
    pub total_rows: usize,
    pub total_columns: usize,
}

/// Why the sheet asked for isn't shown, while the workbook's list of sheets is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SheetProblem {
    /// Past the reader's limits for a sheet.
    TooLarge,
    Unreadable,
}

/// A workbook's sheets, and one of them shown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkbookView {
    pub format: Format,
    pub sheets: Vec<SheetInfo>,
    /// The sheet shown, or `None` with [`WorkbookView::problem`] saying why.
    pub sheet: Option<SheetCells>,
    pub problem: Option<SheetProblem>,
}

/// The sheet to show: the one asked for if there is one, else the first that isn't hidden, else the first.
fn chosen(sheets: &[SheetInfo], asked: Option<usize>) -> usize {
    match asked {
        Some(index) if index < sheets.len() => index,
        _ => sheets.iter().position(|s| !s.hidden).unwrap_or(0),
    }
}

/// The sheet's values and formulas, bounded as the module says.
pub fn sheet_cells(sheet: &Sheet, index: usize, formulas: &Formulas) -> SheetCells {
    let total_rows = sheet
        .rows
        .iter()
        .rposition(|row| row.iter().any(Option::is_some))
        .map_or(0, |r| r + 1);
    let total_columns = sheet
        .rows
        .iter()
        .take(total_rows)
        .filter_map(|row| row.iter().rposition(Option::is_some))
        .max()
        .map_or(0, |c| c + 1);
    let columns = total_columns.min(VIEW_COLUMNS);
    let mut rows = Vec::new();
    let mut shown_formulas = Vec::new();
    let mut by_row = formulas.cells.iter().filter(|(_, c, _)| *c < columns).peekable();
    // `[` and `]` twice, and a comma between items: what the JSON takes besides the cells and formulas.
    let mut bytes: usize = 4;
    for (r, row) in sheet.rows.iter().take(total_rows.min(VIEW_ROWS)).enumerate() {
        let cells: Vec<Option<ViewCell>> = (0..columns)
            .map(|c| row.get(c).and_then(Option::as_ref).map(ViewCell::of))
            .collect();
        while by_row.next_if(|(fr, _, _)| *fr < r).is_some() {}
        let mut its = Vec::new();
        while let Some((fr, fc, text)) = by_row.next_if(|(fr, _, _)| *fr == r) {
            its.push((*fr, *fc, cut_to(text, VIEW_FORMULA_CHARS)));
        }
        let size = serde_json::to_string(&cells).map_or(usize::MAX, |json| json.len()) + 1;
        let formula_size = its
            .iter()
            .map(|f| serde_json::to_string(f).map_or(usize::MAX, |json| json.len()) + 1)
            .fold(0_usize, usize::saturating_add);
        let total = bytes.saturating_add(size).saturating_add(formula_size);
        if total > VIEW_BYTES {
            break;
        }
        bytes = total;
        rows.push(cells);
        shown_formulas.extend(its);
    }
    SheetCells {
        index,
        date1904: sheet.date1904,
        rows,
        formulas: shown_formulas,
        formulas_left_out: formulas.left_out,
        total_rows,
        total_columns,
    }
}

/// The formulas of the part of a sheet that can be shown; a sheet whose formulas can't be read is shown without them,
/// and says so.
fn read_formulas(workbook: &mut Workbook, index: usize) -> Formulas {
    workbook
        .formulas(index, VIEW_ROWS, VIEW_COLUMNS, FORMULA_READ_BYTES)
        .unwrap_or(Formulas {
            cells: Vec::new(),
            left_out: true,
        })
}

/// A workbook's sheets and one sheet's values, from its bytes: `sheet` is the one asked for (by its place in the list),
/// or `None` for the first that isn't hidden. A workbook that can't be opened is an error; a sheet that can't be read
/// is a [`SheetProblem`], and the rest of the workbook can still be chosen.
pub fn view_from_bytes(bytes: Vec<u8>, file: &str, size: u64, sheet: Option<usize>) -> Result<WorkbookView, FileCode> {
    let mut workbook = open_file(bytes, file, size)?;
    let format = workbook.format();
    let sheets = workbook.sheets().to_vec();
    if sheets.is_empty() {
        return Ok(WorkbookView {
            format,
            sheets,
            sheet: None,
            problem: None,
        });
    }
    let index = chosen(&sheets, sheet);
    let (sheet, problem) = match workbook.read(index) {
        Ok(read) => {
            let formulas = read_formulas(&mut workbook, index);
            (Some(sheet_cells(&read, index, &formulas)), None)
        }
        Err(ReadError::TooLarge(_) | ReadError::SheetTooLarge(_)) => (None, Some(SheetProblem::TooLarge)),
        Err(_) => (None, Some(SheetProblem::Unreadable)),
    };
    Ok(WorkbookView {
        format,
        sheets,
        sheet,
        problem,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(text: &str) -> Option<Cell> {
        Some(Cell::text(text))
    }
    fn n(text: &str) -> Option<Cell> {
        Some(Cell::number(text))
    }
    fn sheet(rows: Vec<Vec<Option<Cell>>>) -> Sheet {
        Sheet {
            name: "Ark1".into(),
            hidden: false,
            date1904: false,
            rows,
        }
    }

    #[test]
    fn leaves_out_the_empty_rows_and_columns_past_the_last_value_and_pads_each_row() {
        let cells = sheet_cells(
            &sheet(vec![
                vec![t("Navn"), None, t("Beløb"), None, None],
                vec![],
                vec![t("Altan"), Some(Cell::Bool { value: true }), n("1234.5")],
                vec![None, Some(Cell::Error { text: "#REF!".into() })],
                vec![None, None],
                vec![],
            ]),
            3,
            &Formulas::default(),
        );
        assert_eq!((cells.index, cells.total_rows, cells.total_columns), (3, 4, 3));
        assert_eq!(cells.rows.len(), 4);
        assert!(cells.rows.iter().all(|r| r.len() == 3));
        assert_eq!(
            serde_json::to_string(&cells.rows).unwrap(),
            r##"[["Navn",null,"Beløb"],[null,null,null],["Altan",true,{"n":"1234.5"}],[null,{"e":"#REF!"},null]]"##
        );
    }

    #[test]
    fn formulas_go_with_their_row_and_are_cut_and_counted_with_it() {
        let rows = vec![vec![n("1"), n("2")], vec![n("3"), None], vec![n("4")]];
        let long = "A".repeat(VIEW_FORMULA_CHARS + 3);
        let formulas = Formulas {
            cells: vec![(0, 1, "A1*2".into()), (0, 7, "out of sight".into()), (2, 0, long)],
            left_out: true,
        };
        let cells = sheet_cells(&sheet(rows), 0, &formulas);
        assert_eq!(cells.formulas.len(), 2);
        assert_eq!(cells.formulas[0], (0, 1, "A1*2".to_owned()));
        assert_eq!(cells.formulas[1].2.chars().count(), VIEW_FORMULA_CHARS + 1);
        assert!(cells.formulas_left_out);
    }

    #[test]
    fn a_row_whose_formulas_pass_the_byte_cap_is_left_out_with_them() {
        let rows: Vec<Vec<Option<Cell>>> = (0..400).map(|r| vec![n(&r.to_string())]).collect();
        let formulas = Formulas {
            cells: (0..400).map(|r| (r, 0, "B".repeat(900))).collect(),
            left_out: false,
        };
        let cells = sheet_cells(&sheet(rows), 0, &formulas);
        assert!(cells.rows.len() < 400 && !cells.rows.is_empty());
        assert_eq!(cells.formulas.len(), cells.rows.len());
        assert!(serde_json::to_string(&cells).unwrap().len() <= VIEW_BYTES + 200);
    }

    #[test]
    fn an_empty_sheet_has_no_rows() {
        let cells = sheet_cells(&sheet(vec![vec![None, None], vec![]]), 0, &Formulas::default());
        assert_eq!((cells.total_rows, cells.total_columns, cells.rows.len()), (0, 0, 0));
    }

    #[test]
    fn long_text_is_cut_by_characters_and_says_so() {
        let long = "æ".repeat(VIEW_CELL_CHARS + 5);
        let cells = sheet_cells(&sheet(vec![vec![t(&long)]]), 0, &Formulas::default());
        let Some(Some(ViewCell::Text(shown))) = cells.rows[0].first() else {
            panic!("text")
        };
        assert_eq!(shown.chars().count(), VIEW_CELL_CHARS + 1);
        assert!(shown.ends_with('…'));
    }

    #[test]
    fn columns_past_the_limit_are_counted_but_not_shown() {
        let wide: Vec<Option<Cell>> = (0..VIEW_COLUMNS + 20).map(|c| n(&c.to_string())).collect();
        let cells = sheet_cells(&sheet(vec![wide, vec![t("under")]]), 0, &Formulas::default());
        assert_eq!(cells.total_columns, VIEW_COLUMNS + 20);
        assert!(cells.rows.iter().all(|r| r.len() == VIEW_COLUMNS));
        assert_eq!(cells.rows.len(), 2);
    }

    #[test]
    fn rows_past_the_limit_are_counted_but_not_shown() {
        let rows: Vec<Vec<Option<Cell>>> = (0..VIEW_ROWS + 10).map(|r| vec![n(&r.to_string())]).collect();
        let cells = sheet_cells(&sheet(rows), 0, &Formulas::default());
        assert_eq!(cells.total_rows, VIEW_ROWS + 10);
        assert_eq!(cells.rows.len(), VIEW_ROWS);
    }

    #[test]
    fn rows_stop_before_their_json_passes_the_byte_limit() {
        let text = "x".repeat(VIEW_CELL_CHARS);
        let rows: Vec<Vec<Option<Cell>>> = (0..1000).map(|_| (0..10).map(|_| t(&text)).collect()).collect();
        let cells = sheet_cells(&sheet(rows), 0, &Formulas::default());
        assert!(cells.rows.len() < 1000 && !cells.rows.is_empty());
        assert!(serde_json::to_string(&cells.rows).unwrap().len() <= VIEW_BYTES);
        assert_eq!(cells.total_rows, 1000);
    }

    #[test]
    fn the_sheet_shown_is_the_one_asked_for_else_the_first_not_hidden() {
        let info = |name: &str, hidden| SheetInfo {
            name: name.into(),
            hidden,
        };
        let sheets = [info("Skjult", true), info("Synlig", false), info("Anden", false)];
        assert_eq!(chosen(&sheets, None), 1);
        assert_eq!(chosen(&sheets, Some(0)), 0);
        assert_eq!(chosen(&sheets, Some(2)), 2);
        assert_eq!(chosen(&sheets, Some(9)), 1);
        assert_eq!(chosen(&[info("A", true)], None), 0);
    }

    #[test]
    fn a_csv_file_is_one_sheet_shown_whole() {
        let view = view_from_bytes(b"Navn;Antal\nAltan;3\n".to_vec(), "liste.csv", 20, None).unwrap();
        assert_eq!(view.format, Format::Csv);
        assert_eq!(view.sheets.len(), 1);
        assert_eq!(view.problem, None);
        let shown = view.sheet.unwrap();
        assert_eq!((shown.total_rows, shown.total_columns), (2, 2));
        assert_eq!(shown.rows[0][0], Some(ViewCell::Text("Navn".into())));
    }

    #[test]
    fn a_file_that_is_not_a_workbook_is_an_error_and_too_large_is_said_before_reading() {
        assert_eq!(
            view_from_bytes(b"hello".to_vec(), "x.pdf", 5, None),
            Err(FileCode::Unsupported)
        );
        assert_eq!(
            view_from_bytes(Vec::new(), "x.xlsx", u64::MAX, None),
            Err(FileCode::TooLarge)
        );
        assert_eq!(
            view_from_bytes(b"not a zip".to_vec(), "x.xlsx", 9, None),
            Err(FileCode::Unreadable)
        );
    }

    #[test]
    fn its_json_is_compact_and_camel_case() {
        let view = view_from_bytes(b"a\tb\n1\tx\n".to_vec(), "t.tsv", 8, Some(0)).unwrap();
        let json = serde_json::to_string(&view).unwrap();
        assert!(json.starts_with(r#"{"format":"csv","sheets":[{"#), "{json}");
        assert!(
            json.contains(r#""totalRows":"#) && json.contains(r#""problem":null"#),
            "{json}"
        );
    }
}
