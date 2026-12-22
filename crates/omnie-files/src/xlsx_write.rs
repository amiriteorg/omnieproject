//! Writing an export as an Excel workbook (DESK-007): the tables a page shows, one sheet each, with amounts as
//! numbers Excel adds up and text Excel never evaluates.
//!
//! The webview says what goes in each cell, as it does for CSV (ADR-0008 decision 9); this only writes the file
//! format. A text cell is an inline string, which Excel shows and never reads as a formula, so text needs no
//! guard: what a cell holds is what it shows. An amount is the exact decimal the webview was given, written as
//! a number with a thousands format; Excel keeps it as a double (15 significant digits), so a sum Excel works
//! out may differ from Omnie's exact one in the last øre of a very large figure, which the export can't change.
//!
//! A formula (a sales calculation's totals, module 1c) is the one cell Excel works out. Its text is held to what
//! Omnie writes, checked here whatever the webview sent ([`formula`]): references to cells of the same sheet,
//! numbers, the empty text, arithmetic and comparisons, and seven functions (`SUM`, `SUBTOTAL`, `SUMIF`, `SUMPRODUCT`,
//! `ROUND`, `IF`, `LOG10`). So no formula reaches another sheet, another file, a link, a name, a command (DDE) or anything
//! Excel fetches. Beside it is the figure Omnie worked out, cached as its value, so a reader that doesn't calculate
//! (a preview, or LibreOffice by default) shows the right figure; the workbook asks Excel to calculate on open.
//! An input cell (`input`), one a person is meant to change, is filled a pale yellow.
//!
//! It is dressed to be read fast and sent on as it is (the owner, 2026-12-22: "a visual hierachy making reading it faster,
//! more pleasant"). What a table is about stands out, what goes with it steps back ([`Reads`]): a large title over
//! quiet heads on one strong line, a row's name in bold, its number and notes in grey, a hairline under each row instead
//! of Excel's grid, and totals set off. A figure shows only the decimals its column needs, a share is a percent with a
//! bar behind it, a date is a date, and a negative is red. A sheet's one table has a filter, and on paper it is A4, one
//! page wide, the heads on every page and its number at the foot. What a cell holds is the same with or without it.
//!
//! The file is the minimal SpreadsheetML package Excel, Numbers, LibreOffice and Google Sheets read: content
//! types, the workbook and its relationships, one worksheet per sheet and a style sheet. The same input gives
//! the same bytes (every entry is dated 1980-01-01), so an export can be checked against another.

use std::fmt::Write as _;
use std::io::{Cursor, Write as _};

use crate::xlsx_dress::{Dress, Edges, Fill, Ink, Shown, Styles, decimals, hundredth, serial};
use serde::Deserialize;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipWriter};

/// The most sheets a workbook may have.
pub const MAX_SHEETS: usize = 8;
/// The most rows a sheet may have: a list of 500 projects, or a Plan's 100 lines and 120 months, is far below.
pub const MAX_ROWS: usize = 10_000;
/// The most cells a row may have: the list has 16.
pub const MAX_COLUMNS: usize = 64;
/// The most text a workbook may hold, every cell's together, in bytes: as much as a CSV export may hold.
pub const MAX_TEXT_BYTES: usize = 16 * 1024 * 1024;
/// The most rows and columns frozen at a sheet's top and left.
pub const MAX_FROZEN: u32 = 20;
/// Excel's own limit on a cell's text, in UTF-16 units: longer text is cut.
pub const MAX_CELL_UNITS: usize = 32_767;
/// The most digits an amount may have before and after its decimal point (Omnie's amounts have at most 12
/// after it).
const MAX_WHOLE_DIGITS: usize = 30;
const MAX_FRACTION_DIGITS: usize = 12;
/// The most characters a formula may have: a total of 50 types' cells is some 400.
pub const MAX_FORMULA_CHARS: usize = 1024;
/// The functions a formula may call: classic ones every spreadsheet has, none of which reaches outside the sheet.
const FUNCTIONS: [&str; 7] = ["SUM", "SUBTOTAL", "SUMIF", "SUMPRODUCT", "ROUND", "IF", "LOG10"];
/// Excel's last column (XFD) and row.
const LAST_COLUMN: usize = 16_384;
const LAST_ROW: usize = 1_048_576;

/// A workbook to write: its sheets in order, the first one open.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Book {
    pub sheets: Vec<Page>,
}

/// One sheet: its name on the tab, its rows from the top, and how many rows and columns stay in view when the
/// rest scrolls.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Page {
    pub name: String,
    pub rows: Vec<Line>,
    #[serde(default)]
    pub freeze_rows: u32,
    #[serde(default)]
    pub freeze_columns: u32,
    /// Columns kept out of sight (0 is A): what a person needn't read, such as the keys a file is read back by.
    #[serde(default)]
    pub hidden_columns: Vec<u32>,
    /// What the eye is led to in its tables.
    #[serde(default)]
    pub reads: Reads,
}

/// How a sheet's tables are read: which columns (0 is A) lead and which step back. It changes how they look, never what
/// they hold.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reads {
    /// What a row is: its name, in bold.
    #[serde(default)]
    pub lead: Vec<u32>,
    /// What goes with it: its number, a currency, where a figure is from, a note. In grey.
    #[serde(default)]
    pub quiet: Vec<u32>,
    /// Shares of a whole, with a bar behind each from 0 to 100 %.
    #[serde(default)]
    pub bars: Vec<u32>,
    /// Every amount with its two decimals, also where a column has none: hours, where 7,00 stands beside 7,50.
    #[serde(default)]
    pub exact: bool,
}

/// One row: its cells from the left (`None` is an empty cell) and how it looks.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Line {
    pub cells: Vec<Option<Value>>,
    #[serde(default)]
    pub look: Look,
}

/// What a cell holds.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum Value {
    /// Text, shown as it is.
    Text {
        text: String,
        #[serde(default)]
        input: bool,
    },
    /// An exact decimal ("-1234.5"), written as a number shown with thousands and two decimals; none where its table's
    /// column has only whole ones.
    Amount {
        amount: String,
        #[serde(default)]
        input: bool,
    },
    /// A whole number of things (months, projects), shown with thousands and no decimals.
    Count {
        count: u32,
        #[serde(default)]
        input: bool,
    },
    /// An exact decimal shown as it is, with no fixed decimals: a quantity, a percent, a factor.
    Number {
        number: String,
        #[serde(default)]
        input: bool,
    },
    /// A share in percent, an exact decimal ("62.5" is 62,5 %), written as Excel has it (0.625).
    Percent { percent: String },
    /// A day ("2026-12-22"), written as Excel has it, so it sorts and filters as one.
    Date {
        date: String,
        #[serde(default)]
        input: bool,
    },
    /// A formula Excel works out ([`formula`] says which it takes), without the leading `=`, shown as an amount;
    /// `amount` is the figure Omnie worked out, an exact decimal, or `None` where there is none (Excel shows the
    /// formula's empty text).
    Formula {
        formula: String,
        #[serde(default)]
        amount: Option<String>,
    },
}

impl Value {
    fn input(&self) -> bool {
        match self {
            Value::Text { input, .. }
            | Value::Amount { input, .. }
            | Value::Count { input, .. }
            | Value::Number { input, .. }
            | Value::Date { input, .. } => *input,
            Value::Percent { .. } | Value::Formula { .. } => false,
        }
    }
}

/// How a row looks.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Look {
    /// A row of figures.
    #[default]
    Plain,
    /// The sheet's title: larger and bold. Its text may run on over the empty cells beside it.
    Title,
    /// A table's title: bold. Its text may run on over the empty cells beside it.
    Section,
    /// A table's column heads: bold, with a line under them.
    Header,
    /// Bold: a total, or a table's title.
    Strong,
    /// A note under a table: grey. Its text may run on over the empty cells beside it.
    Note,
}

/// Why a workbook wasn't written. It names where, never what a cell holds.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum WriteError {
    #[error("a workbook needs 1 to {MAX_SHEETS} sheets")]
    Sheets,
    #[error("sheet {0}: its name isn't one Excel takes, or another sheet has it")]
    SheetName(usize),
    #[error("sheet {0}: more than {MAX_ROWS} rows")]
    Rows(usize),
    #[error("sheet {sheet}, row {row}: more than {MAX_COLUMNS} cells")]
    Columns { sheet: usize, row: usize },
    #[error("sheet {0}: more than {MAX_FROZEN} rows or columns frozen")]
    Frozen(usize),
    #[error("sheet {sheet}, row {row}, cell {cell}: not an exact decimal")]
    Amount { sheet: usize, row: usize, cell: usize },
    #[error("sheet {sheet}, row {row}, cell {cell}: not a day")]
    Date { sheet: usize, row: usize, cell: usize },
    #[error("sheet {sheet}, row {row}, cell {cell}: not a formula Omnie writes")]
    Formula { sheet: usize, row: usize, cell: usize },
    #[error("sheet {0}: a hidden column past the last one a row may have")]
    HiddenColumn(usize),
    #[error("more than {MAX_TEXT_BYTES} bytes of text")]
    TooLarge,
    #[error("the archive couldn't be written")]
    Archive,
}

/// The workbook as the bytes of an `.xlsx` file.
pub fn write_xlsx(book: &Book) -> Result<Vec<u8>, WriteError> {
    check(book)?;
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .last_modified_time(DateTime::default());
    let mut put = |name: &str, xml: &str| -> Result<(), WriteError> {
        zip.start_file(name, options).map_err(|_| WriteError::Archive)?;
        zip.write_all(xml.as_bytes()).map_err(|_| WriteError::Archive)
    };
    put("[Content_Types].xml", &content_types(book.sheets.len()))?;
    put("_rels/.rels", ROOT_RELS)?;
    put("xl/workbook.xml", &workbook(book, has_formulas(book)))?;
    put("xl/_rels/workbook.xml.rels", &workbook_rels(book.sheets.len()))?;
    let mut styles = Styles::new();
    let sheets: Vec<String> = book
        .sheets
        .iter()
        .enumerate()
        .map(|(i, page)| worksheet(page, i, &mut styles))
        .collect();
    put("xl/styles.xml", &styles.xml())?;
    for (i, xml) in sheets.iter().enumerate() {
        put(&format!("xl/worksheets/sheet{}.xml", i + 1), xml)?;
    }
    zip.finish().map(Cursor::into_inner).map_err(|_| WriteError::Archive)
}

fn check(book: &Book) -> Result<(), WriteError> {
    if book.sheets.is_empty() || book.sheets.len() > MAX_SHEETS {
        return Err(WriteError::Sheets);
    }
    let mut names: Vec<String> = Vec::new();
    let mut bytes = 0usize;
    for (s, page) in book.sheets.iter().enumerate() {
        let folded = page.name.to_lowercase();
        if !sheet_name(&page.name) || names.contains(&folded) {
            return Err(WriteError::SheetName(s));
        }
        names.push(folded);
        if page.rows.len() > MAX_ROWS {
            return Err(WriteError::Rows(s));
        }
        if page.freeze_rows > MAX_FROZEN || page.freeze_columns > MAX_FROZEN {
            return Err(WriteError::Frozen(s));
        }
        if page.hidden_columns.len() > MAX_COLUMNS
            || page
                .hidden_columns
                .iter()
                .any(|&c| usize::try_from(c).map_or(true, |c| c >= MAX_COLUMNS))
        {
            return Err(WriteError::HiddenColumn(s));
        }
        for (r, line) in page.rows.iter().enumerate() {
            if line.cells.len() > MAX_COLUMNS {
                return Err(WriteError::Columns { sheet: s, row: r });
            }
            for (c, value) in line.cells.iter().enumerate() {
                bytes = bytes.saturating_add(match value {
                    Some(Value::Text { text, .. }) => text.len(),
                    Some(Value::Amount { amount, .. }) => amount.len(),
                    Some(Value::Number { number, .. }) => number.len(),
                    Some(Value::Percent { percent }) => percent.len(),
                    Some(Value::Date { date, .. }) => date.len(),
                    Some(Value::Formula { formula, amount }) => formula.len() + amount.as_ref().map_or(0, String::len),
                    Some(Value::Count { .. }) | None => 0,
                });
                if bytes > MAX_TEXT_BYTES {
                    return Err(WriteError::TooLarge);
                }
                let at = (s, r, c);
                match value {
                    Some(
                        Value::Amount { amount, .. }
                        | Value::Number { number: amount, .. }
                        | Value::Percent { percent: amount },
                    ) if !decimal(amount) => {
                        return Err(amount_error(at));
                    }
                    Some(Value::Date { date, .. }) if serial(date).is_none() => {
                        return Err(WriteError::Date {
                            sheet: s,
                            row: r,
                            cell: c,
                        });
                    }
                    Some(Value::Formula {
                        amount: Some(amount), ..
                    }) if !decimal(amount) => {
                        return Err(amount_error(at));
                    }
                    Some(Value::Formula { formula: text, .. }) if !formula(text) => {
                        return Err(WriteError::Formula {
                            sheet: s,
                            row: r,
                            cell: c,
                        });
                    }
                    _ => {}
                }
            }
        }
    }
    Ok(())
}

fn amount_error((sheet, row, cell): (usize, usize, usize)) -> WriteError {
    WriteError::Amount { sheet, row, cell }
}

fn has_formulas(book: &Book) -> bool {
    book.sheets.iter().any(|page| {
        page.rows
            .iter()
            .any(|line| line.cells.iter().any(|v| matches!(v, Some(Value::Formula { .. }))))
    })
}

/// A formula as Omnie writes one, its text without the leading `=`: references to this sheet's cells (`C9`,
/// `$C$5`) and ranges of them (`G10:G14`), plain numbers, the empty text (`""`), `+ - * /`, comparisons, brackets,
/// commas between arguments, and the [`FUNCTIONS`]. Nothing else, so nothing that reaches past the sheet: no
/// sheet or file names (`!`, `[`, `'`), no defined names, no other text, no spaces, no DDE (`|`), no `@` or `#`.
/// Checked a character at a time, brackets balanced; what it computes is the caller's to say.
pub fn formula(text: &str) -> bool {
    let bytes = text.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_FORMULA_CHARS {
        return false;
    }
    // It starts and ends with a value (or a bracket, or a minus before one): never with "=", which Excel would read
    // as part of the formula, nor with an operator left hanging.
    let starts = bytes
        .first()
        .is_some_and(|b| b.is_ascii_alphanumeric() || matches!(b, b'$' | b'(' | b'-' | b'"'));
    let ends = bytes
        .last()
        .is_some_and(|b| b.is_ascii_alphanumeric() || matches!(b, b')' | b'"'));
    if !(starts && ends) {
        return false;
    }
    let mut depth = 0usize;
    let mut i = 0;
    while let Some(&b) = bytes.get(i) {
        match b {
            b'(' => {
                depth += 1;
                i += 1;
            }
            b')' => {
                let Some(less) = depth.checked_sub(1) else {
                    return false;
                };
                depth = less;
                i += 1;
            }
            b'+' | b'-' | b'*' | b'/' | b',' | b'<' | b'>' | b'=' => i += 1,
            b'"' => {
                // Only the empty text.
                if bytes.get(i + 1) != Some(&b'"') {
                    return false;
                }
                i += 2;
            }
            b'0'..=b'9' => {
                let start = i;
                while bytes.get(i).is_some_and(u8::is_ascii_digit) {
                    i += 1;
                }
                if bytes.get(i) == Some(&b'.') {
                    i += 1;
                    let fraction = i;
                    while bytes.get(i).is_some_and(u8::is_ascii_digit) {
                        i += 1;
                    }
                    if i == fraction {
                        return false;
                    }
                }
                // A number stands alone: "1E5" or "12A" is not one.
                if i - start > 30
                    || bytes
                        .get(i)
                        .is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'$' || *b == b'.')
                {
                    return false;
                }
            }
            b'A'..=b'Z' | b'$' => {
                let start = i;
                while bytes
                    .get(i)
                    .is_some_and(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || *b == b'$')
                {
                    i += 1;
                }
                let word = text.get(start..i).unwrap_or_default();
                if bytes.get(i) == Some(&b'(') {
                    if !FUNCTIONS.contains(&word) {
                        return false;
                    }
                } else {
                    if !reference(word) {
                        return false;
                    }
                    // A range: a reference, a colon, a reference.
                    if bytes.get(i) == Some(&b':') {
                        i += 1;
                        let from = i;
                        while bytes
                            .get(i)
                            .is_some_and(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || *b == b'$')
                        {
                            i += 1;
                        }
                        if !reference(text.get(from..i).unwrap_or_default()) {
                            return false;
                        }
                    }
                }
                if bytes
                    .get(i)
                    .is_some_and(|b| b.is_ascii_lowercase() || *b == b'_' || *b == b'.')
                {
                    return false;
                }
            }
            _ => return false,
        }
    }
    depth == 0
}

/// A cell of this sheet, as `C9` or `$C$9`: one to three letters up to XFD, then a row from 1 to Excel's last.
fn reference(word: &str) -> bool {
    let rest = word.strip_prefix('$').unwrap_or(word);
    let letters = rest.bytes().take_while(u8::is_ascii_uppercase).count();
    let (column_letters, rest) = rest.split_at(letters);
    let digits = rest.strip_prefix('$').unwrap_or(rest);
    if !(1..=3).contains(&column_letters.len())
        || digits.is_empty()
        || digits.len() > 7
        || digits.starts_with('0')
        || !digits.bytes().all(|b| b.is_ascii_digit())
    {
        return false;
    }
    let column = column_letters
        .bytes()
        .fold(0usize, |n, b| n * 26 + usize::from(b - b'A') + 1);
    let row: usize = digits.parse().unwrap_or(0);
    column <= LAST_COLUMN && (1..=LAST_ROW).contains(&row)
}

/// A name Excel takes for a sheet: 1 to 31 characters, not "History" (Excel keeps it), and only letters,
/// digits, spaces and `-.,()&` (so none of the characters Excel refuses, and nothing it would read as an
/// escape).
fn sheet_name(name: &str) -> bool {
    let units: usize = name.chars().map(char::len_utf16).sum();
    (1..=31).contains(&units)
        && !name.eq_ignore_ascii_case("history")
        && name.trim() == name
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '.' | ',' | '(' | ')' | '&'))
}

/// An exact decimal as Omnie writes one: an optional minus, digits, and an optional point with digits.
fn decimal(text: &str) -> bool {
    let digits = text.strip_prefix('-').unwrap_or(text);
    let (whole, fraction) = match digits.split_once('.') {
        Some((whole, fraction)) => (whole, Some(fraction)),
        None => (digits, None),
    };
    let all_digits = |s: &str, most: usize| (1..=most).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit());
    all_digits(whole, MAX_WHOLE_DIGITS) && fraction.is_none_or(|f| all_digits(f, MAX_FRACTION_DIGITS))
}

/// A cell's text as the file may hold it: control characters (line breaks and tabs too) as spaces, as in the CSV
/// export, the two characters XML can't hold dropped, cut at Excel's limit.
fn clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len().min(MAX_CELL_UNITS * 4));
    let mut units = 0;
    for c in text.chars() {
        if matches!(c, '\u{FFFE}' | '\u{FFFF}') {
            continue;
        }
        let c = if c.is_control() { ' ' } else { c };
        units += c.len_utf16();
        if units > MAX_CELL_UNITS {
            break;
        }
        out.push(c);
    }
    out
}

/// Text into XML, escaped for an element or an attribute. Excel reads `_x0041_` in a cell as the character it
/// codes ("A"), so the underscore that starts such a run is itself escaped (`_x005F_`) and the text shows as
/// written.
fn escape(text: &str, out: &mut String) {
    for (i, c) in text.char_indices() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '_' if text.get(i..).is_some_and(coded) => out.push_str("_x005F_"),
            _ => out.push(c),
        }
    }
}

/// Whether text starts with `_xHHHH_`.
fn coded(text: &str) -> bool {
    matches!(
        text.as_bytes().get(..7),
        Some([b'_', b'x' | b'X', a, b, c, d, b'_']) if [a, b, c, d].iter().all(|h| h.is_ascii_hexdigit())
    )
}

/// The column's letters: 0 is A, 25 is Z, 26 is AA.
fn column(index: usize) -> String {
    let mut letters = Vec::new();
    let mut n = index + 1;
    while n > 0 {
        let rest = (n - 1) % 26;
        letters.push(char::from(b'A' + u8::try_from(rest).unwrap_or(0)));
        n = (n - 1) / 26;
    }
    letters.iter().rev().collect()
}

/// How a cell outside a table looks: titles, notes, and the lines above one.
fn dress(look: Look, value: &Value) -> Dress {
    let ink = match (look, value) {
        (Look::Title, Value::Text { .. }) => Ink::Title,
        (Look::Section, Value::Text { .. }) => Ink::Section,
        (Look::Note, _) => Ink::Quiet,
        (Look::Plain, _) => Ink::Plain,
        (Look::Title | Look::Section | Look::Header | Look::Strong, _) => Ink::Bold,
    };
    let input = value.input();
    Dress {
        ink,
        fill: if input { Fill::Input } else { Fill::None },
        edges: if input { Edges::Row } else { Edges::None },
        shown: shown(value, 2),
        ..Dress::PLAIN
    }
}

/// How a value is shown, an amount or a percent with `decimals`.
fn shown(value: &Value, decimals: u8) -> Shown {
    match value {
        Value::Text { .. } | Value::Number { .. } => Shown::General,
        Value::Count { .. } => Shown::Amount(0),
        Value::Amount { .. } | Value::Formula { .. } => Shown::Amount(decimals),
        Value::Percent { .. } => Shown::Percent(decimals),
        Value::Date { .. } => Shown::Day,
    }
}

/// A cell in a table's own rows, `value` where it holds something: on the table's lines, as its column is read.
fn row_dress(look: Look, value: Option<&Value>, column: &Column) -> Dress {
    let sum = look == Look::Strong;
    let input = value.is_some_and(Value::input);
    Dress {
        ink: if sum || (column.leads && !input) {
            Ink::Bold
        } else if column.quiet && !input {
            Ink::Quiet
        } else {
            Ink::Plain
        },
        fill: if input {
            Fill::Input
        } else if sum {
            Fill::Band
        } else {
            Fill::None
        },
        edges: if sum { Edges::Total } else { Edges::Row },
        shown: value.map_or(Shown::General, |v| shown(v, column.decimals)),
        right: matches!(value, Some(Value::Number { .. })),
        wraps: !input && matches!(value, Some(Value::Text { .. }) | None),
        indent: column.after_figures && !input && matches!(value, Some(Value::Text { .. })),
    }
}

/// One of a table's columns.
struct Column {
    /// It holds figures, so its head stands over them.
    figures: bool,
    leads: bool,
    quiet: bool,
    /// Text right after a column of figures.
    after_figures: bool,
    /// How many decimals its amounts or percents are shown with.
    decimals: u8,
}

/// The columns of a table with these heads over these rows.
fn columns_of(page: &Page, head: &Line, rows: &[&Line], columns: usize) -> Vec<Column> {
    let named = |list: &[u32], c: usize| list.iter().any(|&l| usize::try_from(l).is_ok_and(|l| l == c));
    // Where a person changes figures, a column of whole ones may get others: it keeps its decimals.
    let worked = rows.iter().any(|l| l.cells.iter().flatten().any(Value::input));
    let mut found: Vec<Column> = Vec::with_capacity(columns);
    for c in 0..columns {
        let cells = || rows.iter().filter_map(|l| l.cells.get(c).and_then(Option::as_ref));
        let texts = cells()
            .filter(|v| matches!(v, Value::Text { .. } | Value::Date { .. }))
            .count();
        // A day nobody worked is empty, and still a column of figures: its head is a number.
        let numbered = || matches!(head.cells.get(c), Some(Some(Value::Text { text, .. })) if text.starts_with(|c: char| c.is_ascii_digit()));
        let figures = if cells().count() == 0 {
            numbered()
        } else {
            cells().count() > texts * 2
        };
        let decimals = cells()
            .map(|v| match v {
                Value::Amount { amount, .. } => {
                    if worked || page.reads.exact || decimals(amount) > 0 {
                        2
                    } else {
                        0
                    }
                }
                Value::Formula { amount, .. } => match amount {
                    Some(a) if !worked && !page.reads.exact && decimals(a) == 0 => 0,
                    _ => 2,
                },
                Value::Percent { percent } => u8::try_from(decimals(percent).min(2)).unwrap_or(2),
                _ => 0,
            })
            .max()
            .unwrap_or(0);
        found.push(Column {
            figures,
            leads: named(&page.reads.lead, c),
            quiet: named(&page.reads.quiet, c),
            after_figures: !figures && !cells().any(Value::input) && found.last().is_some_and(|l: &Column| l.figures),
            decimals,
        });
    }
    found
}

/// A table on a sheet: its heads' row, the rows under it (to the next heading, note or empty row), how many columns it
/// has, and how each is read.
struct Table {
    head: usize,
    end: usize,
    /// The last row before the first total: what a filter sorts.
    body: usize,
    columns: Vec<Column>,
}

fn tables(page: &Page) -> Vec<Table> {
    let mut found = Vec::new();
    for (head, line) in page.rows.iter().enumerate().filter(|(_, l)| l.look == Look::Header) {
        let rows: Vec<&Line> = page
            .rows
            .iter()
            .skip(head + 1)
            .take_while(|l| matches!(l.look, Look::Plain | Look::Strong) && l.cells.iter().any(Option::is_some))
            .collect();
        let columns = rows
            .iter()
            .map(|l| l.cells.len())
            .max()
            .unwrap_or(0)
            .max(line.cells.len());
        let plain = rows.iter().take_while(|l| l.look == Look::Plain).count();
        found.push(Table {
            head,
            end: head + rows.len(),
            body: head + plain,
            columns: columns_of(page, line, &rows, columns),
        });
    }
    found
}

/// How high a row is, in points: a title's and a head's room, and as many lines as a table's longest text takes in its
/// column (it wraps there), so nothing is cut off on screen or paper.
fn height(line: &Line, table: bool, widths: &[usize]) -> usize {
    let lines = || {
        line.cells
            .iter()
            .enumerate()
            .filter_map(|(c, v)| match v {
                Some(Value::Text { text, .. }) => {
                    let wide = widths.get(c).copied().unwrap_or(8).saturating_sub(1).max(1);
                    Some(text.chars().count().div_ceil(wide).max(1))
                }
                _ => None,
            })
            .max()
            .unwrap_or(1)
            .min(20)
    };
    match line.look {
        Look::Title => 30,
        Look::Section => 26,
        Look::Header => 13 * lines() + 9,
        Look::Note => 16,
        Look::Plain | Look::Strong if table => 15 * lines() + 4,
        Look::Plain | Look::Strong => 18,
    }
}

/// How wide a cell's content shows, in characters, for the column's width: an amount with its thousands
/// separators and `decimals`.
fn shown_width(value: &Value, decimals: u8) -> usize {
    let after = if decimals == 0 { 0 } else { usize::from(decimals) + 1 };
    match value {
        Value::Text { text, .. } => text.chars().count(),
        Value::Number { number, .. } => number.len(),
        Value::Percent { percent } => percent.split('.').next().unwrap_or_default().len() + after + 2,
        Value::Date { .. } => 11,
        // A formula's figure, or a total's width where it has none.
        Value::Formula { amount: None, .. } => 12,
        Value::Amount { amount, .. }
        | Value::Formula {
            amount: Some(amount), ..
        } => {
            let whole = amount
                .trim_start_matches('-')
                .split('.')
                .next()
                .unwrap_or_default()
                .len();
            usize::from(amount.starts_with('-')) + whole + whole.saturating_sub(1) / 3 + after
        }
        Value::Count { count, .. } => {
            let digits = count.to_string().len();
            digits + digits.saturating_sub(1) / 3
        }
    }
}

/// Each column's width: its widest cell, titles and notes aside (they run on over the empty cells beside them),
/// from 8 to 60 characters.
fn widths(page: &Page, tables: &[Table]) -> Vec<usize> {
    let mut widths: Vec<usize> = Vec::new();
    for (r, line) in page
        .rows
        .iter()
        .enumerate()
        .filter(|(_, l)| !matches!(l.look, Look::Title | Look::Section | Look::Note))
    {
        let table = tables.iter().find(|t| (t.head..=t.end).contains(&r));
        for (c, value) in line.cells.iter().enumerate() {
            let Some(value) = value else { continue };
            if widths.len() <= c {
                widths.resize(c + 1, 0);
            }
            // A head wraps, so a long one over short figures doesn't make its column wide: half its length, or its longest
            // word. And its filter's button takes some room.
            let column = table.and_then(|t| t.columns.get(c));
            let shown = match (line.look, value) {
                (Look::Header, Value::Text { text, .. }) => {
                    let word = text.split_whitespace().map(|w| w.chars().count()).max().unwrap_or(0);
                    word.max(text.chars().count().div_ceil(2)) + 2
                }
                // Bold is wider than plain, by about a tenth.
                (Look::Plain, Value::Text { text, .. }) if column.is_some_and(|c| c.leads) => {
                    text.chars().count().saturating_mul(11).div_ceil(10)
                }
                _ => {
                    shown_width(value, column.map_or(2, |c| c.decimals))
                        + usize::from(column.is_some_and(|c| c.after_figures))
                }
            };
            if let Some(w) = widths.get_mut(c) {
                *w = (*w).max(shown);
            }
        }
    }
    widths.into_iter().map(|w| (w + 2).clamp(8, 60)).collect()
}

/// Where Excel looks for what came after 2007: a bar of one colour from 0 to 100 %, which the older rule beside it can only
/// draw fading out.
const X14: &str = r#"xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main""#;
/// The bar behind a share.
const BAR: &str = "FFDCDCD6";

fn worksheet(page: &Page, index: usize, styles: &mut Styles) -> String {
    let mut xml = String::from(XML_HEAD);
    xml.push_str(r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>"#);
    let tables = tables(page);
    let selected = if index == 0 { r#" tabSelected="1""# } else { "" };
    let (rows, cols) = (page.freeze_rows, page.freeze_columns);
    if rows == 0 && cols == 0 {
        let _ = write!(
            xml,
            r#"<sheetViews><sheetView showGridLines="0"{selected} workbookViewId="0"/></sheetViews>"#
        );
    } else {
        let pane = match (rows, cols) {
            (_, 0) => "bottomLeft",
            (0, _) => "topRight",
            _ => "bottomRight",
        };
        let split = |name: &str, n: u32| {
            if n > 0 {
                format!(r#" {name}="{n}""#)
            } else {
                String::new()
            }
        };
        // The first cell past the frozen ones is where the view starts and what is selected, so nothing frozen is.
        let first = format!("{}{}", column(usize::try_from(cols).unwrap_or(0)), rows + 1);
        let _ = write!(
            xml,
            r#"<sheetViews><sheetView showGridLines="0"{selected} workbookViewId="0"><pane{}{} topLeftCell="{first}" activePane="{pane}" state="frozen"/><selection pane="{pane}" activeCell="{first}" sqref="{first}"/></sheetView></sheetViews>"#,
            split("xSplit", cols),
            split("ySplit", rows),
        );
    }
    let widths = widths(page, &tables);
    let hidden = |i: usize| {
        page.hidden_columns
            .iter()
            .any(|&c| usize::try_from(c).is_ok_and(|c| c == i))
    };
    let last_hidden = page
        .hidden_columns
        .iter()
        .filter_map(|&c| usize::try_from(c).ok())
        .max()
        .map_or(0, |c| c + 1);
    let columns = widths.len().max(last_hidden);
    if columns > 0 {
        xml.push_str("<cols>");
        for i in 0..columns {
            let w = widths.get(i).copied().unwrap_or(8);
            let gone = if hidden(i) { r#" hidden="1""# } else { "" };
            let _ = write!(
                xml,
                r#"<col min="{n}" max="{n}" width="{w}"{gone} customWidth="1"/>"#,
                n = i + 1
            );
        }
        xml.push_str("</cols>");
    }
    xml.push_str("<sheetData>");
    for (r, line) in page.rows.iter().enumerate() {
        let table = tables.iter().find(|t| (t.head..=t.end).contains(&r));
        // An empty text is no cell (an empty input is a filled cell with nothing in it, so it shows where to type), and a
        // row of no cells isn't written.
        let mut cells = String::new();
        let across = table.map_or(line.cells.len(), |t| t.columns.len());
        for c in 0..across {
            let value = line.cells.get(c).and_then(Option::as_ref);
            let at = format!("{}{}", column(c), r + 1);
            let own = match (table.and_then(|t| Some((t, t.columns.get(c)?))), value) {
                (Some((t, column)), _) if t.head == r => Dress {
                    ink: Ink::Head,
                    edges: Edges::Head,
                    right: column.figures,
                    wraps: true,
                    indent: column.after_figures,
                    ..Dress::PLAIN
                },
                (Some((_, column)), v) => row_dress(line.look, v, column),
                (None, Some(v)) => dress(line.look, v),
                (None, None) => continue,
            };
            let s = styles.of(own);
            // A table's empty cell carries its line, so the line runs the whole way.
            let Some(value) = value else {
                let _ = write!(cells, r#"<c r="{at}" s="{s}"/>"#);
                continue;
            };
            match value {
                Value::Text { text, input } => {
                    let text = clean(text);
                    if text.is_empty() {
                        if *input || table.is_some() {
                            let _ = write!(cells, r#"<c r="{at}" s="{s}"/>"#);
                        }
                        continue;
                    }
                    let _ = write!(
                        cells,
                        r#"<c r="{at}" s="{s}" t="inlineStr"><is><t xml:space="preserve">"#
                    );
                    escape(&text, &mut cells);
                    cells.push_str("</t></is></c>");
                }
                Value::Amount { amount, .. } | Value::Number { number: amount, .. } => {
                    let _ = write!(cells, r#"<c r="{at}" s="{s}"><v>{amount}</v></c>"#);
                }
                Value::Percent { percent } => {
                    let _ = write!(cells, r#"<c r="{at}" s="{s}"><v>{}</v></c>"#, hundredth(percent));
                }
                Value::Date { date, .. } => {
                    let _ = write!(cells, r#"<c r="{at}" s="{s}"><v>{}</v></c>"#, serial(date).unwrap_or(0));
                }
                Value::Count { count, .. } => {
                    let _ = write!(cells, r#"<c r="{at}" s="{s}"><v>{count}</v></c>"#);
                }
                Value::Formula { formula, amount } => {
                    let _ = write!(cells, r#"<c r="{at}" s="{s}"><f>"#);
                    escape(formula, &mut cells);
                    cells.push_str("</f>");
                    if let Some(amount) = amount {
                        let _ = write!(cells, "<v>{amount}</v>");
                    }
                    cells.push_str("</c>");
                }
            }
        }
        if !cells.is_empty() {
            let ht = height(line, table.is_some(), &widths);
            let _ = write!(xml, r#"<row r="{}" ht="{ht}" customHeight="1">{cells}</row>"#, r + 1);
        }
    }
    xml.push_str("</sheetData>");
    if let Some((t, range)) = filtered(page, &tables) {
        let _ = write!(xml, r#"<autoFilter ref="{}"/>"#, range.replace('$', ""));
        debug_assert!(!t.columns.is_empty());
    }
    // A figure below zero is in red, by its value, so it stays right when a person changes it.
    let figures: Vec<String> = tables
        .iter()
        .filter(|t| t.end > t.head)
        .flat_map(|t| {
            t.columns.iter().enumerate().filter(|(_, f)| f.figures).map(|(c, _)| {
                let col = column(c);
                format!("{col}{}:{col}{}", t.head + 2, t.end + 1)
            })
        })
        .collect();
    if !figures.is_empty() {
        let _ = write!(
            xml,
            r#"<conditionalFormatting sqref="{}"><cfRule type="cellIs" dxfId="0" priority="1" operator="lessThan"><formula>0</formula></cfRule></conditionalFormatting>"#,
            figures.join(" ")
        );
    }
    // A bar behind each share, from 0 to 100 %: on its rows, not a total's.
    let bars: Vec<(String, String)> = tables
        .iter()
        .filter(|t| t.body > t.head)
        .flat_map(|t| {
            t.columns.iter().enumerate().filter_map(|(c, _)| {
                let wanted = page
                    .reads
                    .bars
                    .iter()
                    .any(|&b| usize::try_from(b).is_ok_and(|b| b == c));
                let col = column(c);
                wanted.then(|| format!("{col}{}:{col}{}", t.head + 2, t.body + 1))
            })
        })
        .enumerate()
        .map(|(i, range)| (format!("{{4F4D4E49-4500-4000-8000-{index:04X}{i:08X}}}"), range))
        .collect();
    for (i, (id, range)) in bars.iter().enumerate() {
        let _ = write!(
            xml,
            r#"<conditionalFormatting sqref="{range}"><cfRule type="dataBar" priority="{}"><dataBar minLength="0" maxLength="100"><cfvo type="num" val="0"/><cfvo type="num" val="1"/><color rgb="{BAR}"/></dataBar><extLst><ext {X14} uri="{{B025F937-C7B1-47D3-B67F-A62EFF666E3E}}"><x14:id>{id}</x14:id></ext></extLst></cfRule></conditionalFormatting>"#,
            i + 2
        );
    }
    let shown = (0..columns)
        .filter(|&i| !hidden(i))
        .map(|i| widths.get(i).copied().unwrap_or(8))
        .sum::<usize>();
    let way = if shown > 95 { "landscape" } else { "portrait" };
    let _ = write!(
        xml,
        r#"<printOptions horizontalCentered="0"/><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.7" header="0.3" footer="0.35"/><pageSetup paperSize="9" orientation="{way}" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L&amp;8&amp;A&amp;R&amp;8&amp;P / &amp;N</oddFooter></headerFooter>"#
    );
    if !bars.is_empty() {
        let _ = write!(
            xml,
            r#"<extLst><ext {X14} uri="{{78C0D931-6437-407d-A8EE-F0AAD7539E65}}"><x14:conditionalFormattings>"#
        );
        for (id, range) in &bars {
            let _ = write!(
                xml,
                r#"<x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="dataBar" id="{id}"><x14:dataBar minLength="0" maxLength="100" gradient="0"><x14:cfvo type="num"><xm:f>0</xm:f></x14:cfvo><x14:cfvo type="num"><xm:f>1</xm:f></x14:cfvo><x14:negativeFillColor rgb="FFE9C2BB"/><x14:axisColor rgb="FF6B6B66"/></x14:dataBar></x14:cfRule><xm:sqref>{range}</xm:sqref></x14:conditionalFormatting>"#
            );
        }
        xml.push_str("</x14:conditionalFormattings></ext></extLst>");
    }
    xml.push_str("</worksheet>");
    xml
}

/// The one table a sheet's filter is on, and where it is: a sheet with several tables has none, as a filter hides whole
/// rows, the others' too; nor has a short one, or one whose rows are formulas or inputs (a calculation, whose rows add up).
/// A total under them may be a formula: it is no part of what is filtered, and `SUBTOTAL` follows along.
fn filtered<'a>(page: &Page, tables: &'a [Table]) -> Option<(&'a Table, String)> {
    let [t] = tables else { return None };
    let worked = page.rows.iter().skip(t.head + 1).take(t.body - t.head).any(|l| {
        l.cells
            .iter()
            .flatten()
            .any(|v| v.input() || matches!(v, Value::Formula { .. }))
    });
    if worked || t.body < t.head + 3 || t.columns.is_empty() {
        return None;
    }
    Some((
        t,
        format!("$A${}:${}${}", t.head + 1, column(t.columns.len() - 1), t.body + 1),
    ))
}

fn workbook(book: &Book, formulas: bool) -> String {
    let mut xml = String::from(XML_HEAD);
    xml.push_str(r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>"#);
    for (i, page) in book.sheets.iter().enumerate() {
        xml.push_str(r#"<sheet name=""#);
        escape(&page.name, &mut xml);
        let _ = write!(xml, r#"" sheetId="{n}" r:id="rId{n}"/>"#, n = i + 1);
    }
    xml.push_str("</sheets>");
    let mut names = String::new();
    for (i, page) in book.sheets.iter().enumerate() {
        let tables = tables(page);
        let mut quoted = String::new();
        escape(&format!("'{}'", page.name), &mut quoted);
        if let Some((_, range)) = filtered(page, &tables) {
            let _ = write!(
                names,
                r#"<definedName name="_xlnm._FilterDatabase" localSheetId="{i}" hidden="1">{quoted}!{range}</definedName>"#
            );
        }
        if let [t] = tables.as_slice() {
            let _ = write!(
                names,
                r#"<definedName name="_xlnm.Print_Titles" localSheetId="{i}">{quoted}!${n}:${n}</definedName>"#,
                n = t.head + 1
            );
        }
    }
    if !names.is_empty() {
        let _ = write!(xml, "<definedNames>{names}</definedNames>");
    }
    // Excel works the formulas out when it opens the file, rather than show only the figures cached beside them.
    if formulas {
        xml.push_str(r#"<calcPr calcId="191029" fullCalcOnLoad="1"/>"#);
    }
    xml.push_str("</workbook>");
    xml
}

fn workbook_rels(sheets: usize) -> String {
    let mut xml = String::from(XML_HEAD);
    xml.push_str(r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#);
    for n in 1..=sheets {
        let _ = write!(
            xml,
            r#"<Relationship Id="rId{n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{n}.xml"/>"#
        );
    }
    let _ = write!(
        xml,
        r#"<Relationship Id="rId{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>"#,
        sheets + 1
    );
    xml
}

fn content_types(sheets: usize) -> String {
    let mut xml = String::from(XML_HEAD);
    xml.push_str(r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>"#);
    for n in 1..=sheets {
        let _ = write!(
            xml,
            r#"<Override PartName="/xl/worksheets/sheet{n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#
        );
    }
    xml.push_str("</Types>");
    xml
}

const XML_HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";

const ROOT_RELS: &str = concat!(
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n",
    r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#
);

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::indexing_slicing)]
    use super::*;

    #[test]
    fn columns_are_lettered_as_excel_letters_them() {
        let names: Vec<String> = [0, 1, 25, 26, 27, 51, 52, 701, 702]
            .iter()
            .map(|&i| column(i))
            .collect();
        assert_eq!(names, ["A", "B", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
    }

    #[test]
    fn only_exact_decimals_are_amounts() {
        for good in ["0", "-1234.5", "1610450.333333333333", "000.10", &"9".repeat(30)] {
            assert!(decimal(good), "{good}");
        }
        for bad in [
            "",
            "-",
            ".5",
            "5.",
            "1,5",
            "+1",
            "1e5",
            "1.2.3",
            " 1",
            "1 ",
            "NaN",
            "0x10",
            "1.1234567890123",
            "--1",
            &"9".repeat(31),
            "١٢",
        ] {
            assert!(!decimal(bad), "{bad:?}");
        }
    }

    #[test]
    fn text_is_escaped_and_never_read_as_a_code() {
        let mut out = String::new();
        escape(r#"<b>&"'_x0041_ _X004a_ _x12_ x_"#, &mut out);
        // "_x005F_" is Excel's code for "_": the run that follows is then plain text.
        assert_eq!(out, "&lt;b&gt;&amp;&quot;&apos;_x005F_x0041_ _x005F_X004a_ _x12_ x_");
    }

    #[test]
    fn control_characters_are_spaces_and_long_text_is_cut_at_excels_limit() {
        assert_eq!(clean("a\tb\r\nc\u{0}d\u{85}e\u{FFFE}f"), "a b  c d ef");
        assert_eq!(clean(&"x".repeat(40_000)).len(), MAX_CELL_UNITS);
        // Cut by UTF-16 units: an emoji counts two, and isn't split.
        let cut = clean(&"😀".repeat(20_000));
        assert_eq!(cut.chars().count(), MAX_CELL_UNITS / 2);
    }

    #[test]
    fn formulas_are_only_the_ones_omnie_writes() {
        for good in [
            "C9*E9",
            "SUM(G10:G14)",
            "SUMPRODUCT(C10:C14,E10:E14)*C12/100",
            "G10*$C$10",
            "ROUND(G10*100/(100-$C$5),ROUND(-LOG10($C$6),0))",
            "IF($J$4>0,ROUND(G10*$C$5/$J$4,ROUND(-LOG10($C$6),0)),\"\")",
            "IF(J5>0,(J5-J4)/J5*100,\"\")",
            "SUMIF($F$10:$F$40,F44,$H$10:$H$40)",
            "J4-SUM(H44:H46)",
            "SUM(H10,H22,H31)",
            "XFD1048576",
            "0.5*A1",
            "-A1",
            "A1<>B1",
        ] {
            assert!(formula(good), "{good}");
        }
        for bad in [
            "",
            "=A1",
            "A1 + B1",
            "Ark2!A1",
            "'Ark 2'!A1",
            "[1]Ark1!A1",
            "cmd|' /c calc'!A0",
            "HYPERLINK(\"https://x\",\"x\")",
            "WEBSERVICE(\"https://x\")",
            "INDIRECT(\"A1\")",
            "IMPORTXML(A1,A2)",
            "_xlfn.SUM(A1)",
            "sum(A1)",
            "Total",
            "TOTAL*2",
            "A0",
            "XFE1",
            "AAAA1",
            "A1048577",
            "A01",
            "\"x\"",
            "A1&B1",
            "A1%",
            "A1^2",
            "@A1",
            "#REF!",
            "{1,2}",
            "SUM(A1",
            "SUM(A1))",
            ")(",
            "1E5",
            "1.",
            ".5",
            "1.2.3",
            "A1:B",
            "A1:SUM(B1)",
            "LOG10(A1);A2",
            "A1+",
            "*A1",
            &format!("A1{}", "+A1".repeat(MAX_FORMULA_CHARS)),
        ] {
            assert!(!formula(bad), "{bad:?}");
        }
    }

    #[test]
    fn sheet_names_are_ones_excel_takes() {
        for good in ["Projekter", "Måneder", "Costs & months", "036 (2026)"] {
            assert!(sheet_name(good), "{good}");
        }
        for bad in [
            "",
            " Projekter",
            "a/b",
            "a:b",
            "a[1]",
            "a*",
            "a?",
            "'a'",
            "History",
            "HISTORY",
            "a_x0041_",
            &"x".repeat(32),
        ] {
            assert!(!sheet_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn widths_follow_the_widest_cell_but_not_titles_sections_or_notes() {
        let page = Page {
            name: "P".into(),
            rows: vec![
                Line {
                    cells: vec![Some(Value::Text {
                        text: "A long title that runs on".repeat(4),
                        input: false,
                    })],
                    look: Look::Title,
                },
                // A table's title runs on too (the review of #33: it made the number column 25 wide).
                Line {
                    cells: vec![Some(Value::Text {
                        text: "Omkostninger efter type".into(),
                        input: false,
                    })],
                    look: Look::Section,
                },
                Line {
                    cells: vec![
                        Some(Value::Text {
                            text: "Nr.".into(),
                            input: false,
                        }),
                        Some(Value::Amount {
                            amount: "-1234567.5".into(),
                            input: false,
                        }),
                    ],
                    look: Look::Plain,
                },
            ],
            ..Page::default()
        };
        // "-1.234.567,50" is 13 characters, plus 2.
        assert_eq!(widths(&page, &tables(&page)), [8, 15]);
    }
}
