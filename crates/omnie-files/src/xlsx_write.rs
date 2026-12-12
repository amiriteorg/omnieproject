//! Writing an export as an Excel workbook (DESK-007): the tables a page shows, one sheet each, with amounts as
//! numbers Excel adds up and text Excel never evaluates.
//!
//! The webview says what goes in each cell, as it does for CSV (ADR-0008 decision 9); this only writes the file
//! format. A text cell is an inline string, which Excel shows and never reads as a formula, so text needs no
//! guard: what a cell holds is what it shows. An amount is the exact decimal the webview was given, written as
//! a number with a thousands format; Excel keeps it as a double (15 significant digits), so a sum Excel works
//! out may differ from Omnie's exact one in the last øre of a very large figure, which the export can't change.
//!
//! The file is the minimal SpreadsheetML package Excel, Numbers, LibreOffice and Google Sheets read: content
//! types, the workbook and its relationships, one worksheet per sheet and a style sheet. The same input gives
//! the same bytes (every entry is dated 1980-01-01), so an export can be checked against another.

use std::fmt::Write as _;
use std::io::{Cursor, Write as _};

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

/// A workbook to write: its sheets in order, the first one open.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Book {
    pub sheets: Vec<Page>,
}

/// One sheet: its name on the tab, its rows from the top, and how many rows and columns stay in view when the
/// rest scrolls.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Page {
    pub name: String,
    pub rows: Vec<Line>,
    #[serde(default)]
    pub freeze_rows: u32,
    #[serde(default)]
    pub freeze_columns: u32,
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
    Text { text: String },
    /// An exact decimal ("-1234.5"), written as a number shown with thousands and two decimals.
    Amount { amount: String },
    /// A whole number of things (months, projects), shown with thousands and no decimals.
    Count { count: u32 },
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
    put("xl/workbook.xml", &workbook(book))?;
    put("xl/_rels/workbook.xml.rels", &workbook_rels(book.sheets.len()))?;
    put("xl/styles.xml", STYLES)?;
    for (i, page) in book.sheets.iter().enumerate() {
        put(&format!("xl/worksheets/sheet{}.xml", i + 1), &worksheet(page, i == 0))?;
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
        for (r, line) in page.rows.iter().enumerate() {
            if line.cells.len() > MAX_COLUMNS {
                return Err(WriteError::Columns { sheet: s, row: r });
            }
            for (c, value) in line.cells.iter().enumerate() {
                bytes = bytes.saturating_add(match value {
                    Some(Value::Text { text }) => text.len(),
                    Some(Value::Amount { amount }) => amount.len(),
                    Some(Value::Count { .. }) | None => 0,
                });
                if bytes > MAX_TEXT_BYTES {
                    return Err(WriteError::TooLarge);
                }
                if let Some(Value::Amount { amount }) = value
                    && !decimal(amount)
                {
                    return Err(WriteError::Amount {
                        sheet: s,
                        row: r,
                        cell: c,
                    });
                }
            }
        }
    }
    Ok(())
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

// The style sheet's cell formats, by index: 0 text, 1 bold, 2 amount, 3 bold amount, 4 title, 5 note, 6 head,
// 7 count, 8 bold count.
const TEXT: u8 = 0;
const BOLD: u8 = 1;
const AMOUNT: u8 = 2;
const BOLD_AMOUNT: u8 = 3;
const TITLE: u8 = 4;
const NOTE: u8 = 5;
const HEAD: u8 = 6;
const COUNT: u8 = 7;
const BOLD_COUNT: u8 = 8;

fn style(look: Look, value: &Value) -> u8 {
    if matches!(value, Value::Count { .. }) {
        return match look {
            Look::Plain | Look::Note => COUNT,
            Look::Title | Look::Section | Look::Header | Look::Strong => BOLD_COUNT,
        };
    }
    let amount = matches!(value, Value::Amount { .. });
    match (look, amount) {
        (Look::Plain, false) => TEXT,
        (Look::Plain | Look::Note, true) => AMOUNT,
        (Look::Title, false) => TITLE,
        (Look::Header, false) => HEAD,
        (Look::Strong | Look::Section, false) => BOLD,
        (Look::Title | Look::Section | Look::Header | Look::Strong, true) => BOLD_AMOUNT,
        (Look::Note, false) => NOTE,
    }
}

/// How wide a cell's content shows, in characters, for the column's width: an amount with its thousands
/// separators and two decimals.
fn shown_width(value: &Value) -> usize {
    match value {
        Value::Text { text } => text.chars().count(),
        Value::Amount { amount } => {
            let whole = amount
                .trim_start_matches('-')
                .split('.')
                .next()
                .unwrap_or_default()
                .len();
            usize::from(amount.starts_with('-')) + whole + whole.saturating_sub(1) / 3 + 3
        }
        Value::Count { count } => {
            let digits = count.to_string().len();
            digits + digits.saturating_sub(1) / 3
        }
    }
}

/// Each column's width: its widest cell, titles and notes aside (they run on over the empty cells beside them),
/// from 8 to 60 characters.
fn widths(page: &Page) -> Vec<usize> {
    let mut widths: Vec<usize> = Vec::new();
    for line in page
        .rows
        .iter()
        .filter(|l| !matches!(l.look, Look::Title | Look::Section | Look::Note))
    {
        for (c, value) in line.cells.iter().enumerate() {
            let Some(value) = value else { continue };
            if widths.len() <= c {
                widths.resize(c + 1, 0);
            }
            if let Some(w) = widths.get_mut(c) {
                *w = (*w).max(shown_width(value));
            }
        }
    }
    widths.into_iter().map(|w| (w + 2).clamp(8, 60)).collect()
}

fn worksheet(page: &Page, first: bool) -> String {
    let mut xml = String::from(XML_HEAD);
    xml.push_str(r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#);
    let selected = if first { r#" tabSelected="1""# } else { "" };
    let (rows, cols) = (page.freeze_rows, page.freeze_columns);
    if rows == 0 && cols == 0 {
        let _ = write!(
            xml,
            r#"<sheetViews><sheetView{selected} workbookViewId="0"/></sheetViews>"#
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
            r#"<sheetViews><sheetView{selected} workbookViewId="0"><pane{}{} topLeftCell="{first}" activePane="{pane}" state="frozen"/><selection pane="{pane}" activeCell="{first}" sqref="{first}"/></sheetView></sheetViews>"#,
            split("xSplit", cols),
            split("ySplit", rows),
        );
    }
    let widths = widths(page);
    if !widths.is_empty() {
        xml.push_str("<cols>");
        for (i, w) in widths.iter().enumerate() {
            let _ = write!(
                xml,
                r#"<col min="{n}" max="{n}" width="{w}" customWidth="1"/>"#,
                n = i + 1
            );
        }
        xml.push_str("</cols>");
    }
    xml.push_str("<sheetData>");
    for (r, line) in page.rows.iter().enumerate() {
        // An empty text is no cell, and a row of no cells isn't written.
        let mut cells = String::new();
        for (c, value) in line.cells.iter().enumerate() {
            let Some(value) = value else { continue };
            let at = format!("{}{}", column(c), r + 1);
            let s = style(line.look, value);
            match value {
                Value::Text { text } => {
                    let text = clean(text);
                    if text.is_empty() {
                        continue;
                    }
                    let _ = write!(
                        cells,
                        r#"<c r="{at}" s="{s}" t="inlineStr"><is><t xml:space="preserve">"#
                    );
                    escape(&text, &mut cells);
                    cells.push_str("</t></is></c>");
                }
                Value::Amount { amount } => {
                    let _ = write!(cells, r#"<c r="{at}" s="{s}"><v>{amount}</v></c>"#);
                }
                Value::Count { count } => {
                    let _ = write!(cells, r#"<c r="{at}" s="{s}"><v>{count}</v></c>"#);
                }
            }
        }
        if !cells.is_empty() {
            let _ = write!(xml, r#"<row r="{}">{cells}</row>"#, r + 1);
        }
    }
    xml.push_str("</sheetData></worksheet>");
    xml
}

fn workbook(book: &Book) -> String {
    let mut xml = String::from(XML_HEAD);
    xml.push_str(r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>"#);
    for (i, page) in book.sheets.iter().enumerate() {
        xml.push_str(r#"<sheet name=""#);
        escape(&page.name, &mut xml);
        let _ = write!(xml, r#"" sheetId="{n}" r:id="rId{n}"/>"#, n = i + 1);
    }
    xml.push_str("</sheets></workbook>");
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

// Fonts: 0 plain, 1 bold, 2 bold and larger (titles), 3 grey (notes). Format 164 is an amount: thousands, two
// decimals, a minus before a negative; Excel shows it in the reader's own separators (1.234,50 in Danish).
const STYLES: &str = concat!(
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n",
    r#"<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#,
    r##"<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>"##,
    r#"<fonts count="4">"#,
    r#"<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>"#,
    r#"<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>"#,
    r#"<font><b/><sz val="13"/><name val="Calibri"/><family val="2"/></font>"#,
    r#"<font><sz val="11"/><color rgb="FF6B6B6B"/><name val="Calibri"/><family val="2"/></font>"#,
    "</fonts>",
    r#"<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>"#,
    r#"<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color auto="1"/></bottom><diagonal/></border></borders>"#,
    r#"<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>"#,
    r#"<cellXfs count="9">"#,
    r#"<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>"#,
    r#"<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>"#,
    r#"<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>"#,
    r#"<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>"#,
    r#"<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>"#,
    r#"<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>"#,
    r#"<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>"#,
    r#"<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>"#,
    r#"<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>"#,
    "</cellXfs>",
    r#"<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>"#,
    "</styleSheet>"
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
                    })],
                    look: Look::Title,
                },
                // A table's title runs on too (the review of #33: it made the number column 25 wide).
                Line {
                    cells: vec![Some(Value::Text {
                        text: "Omkostninger efter type".into(),
                    })],
                    look: Look::Section,
                },
                Line {
                    cells: vec![
                        Some(Value::Text { text: "Nr.".into() }),
                        Some(Value::Amount {
                            amount: "-1234567.5".into(),
                        }),
                    ],
                    look: Look::Plain,
                },
            ],
            freeze_rows: 0,
            freeze_columns: 0,
        };
        // "-1.234.567,50" is 13 characters, plus 2.
        assert_eq!(widths(&page), [8, 15]);
    }
}
