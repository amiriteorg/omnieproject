//! The xlsx writer, read back through this crate's own reader (calamine, behind its pre-scans): what was written
//! is what a spreadsheet reads. Invented figures only.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use std::io::{Cursor, Read};

use omnie_files::xlsx_write::{
    Book, Line, Look, MAX_COLUMNS, MAX_ROWS, MAX_SHEETS, MAX_TEXT_BYTES, Page, Value, WriteError, write_xlsx,
};
use omnie_files::{Cell, SheetReader, open};

fn text(s: &str) -> Option<Value> {
    Some(Value::Text { text: s.into() })
}
fn amount(s: &str) -> Option<Value> {
    Some(Value::Amount { amount: s.into() })
}
fn count(n: u32) -> Option<Value> {
    Some(Value::Count { count: n })
}
fn line(look: Look, cells: Vec<Option<Value>>) -> Line {
    Line { cells, look }
}
fn page(name: &str, rows: Vec<Line>) -> Page {
    Page {
        name: name.into(),
        rows,
        freeze_rows: 1,
        freeze_columns: 2,
    }
}

fn book() -> Book {
    Book {
        sheets: vec![
            page(
                "Projekter",
                vec![
                    line(
                        Look::Header,
                        vec![text("Nr."), text("Projekt"), text("Solgt"), text("Note")],
                    ),
                    line(
                        Look::Plain,
                        vec![text("036"), text("Strandvejen 12"), amount("1840000"), None],
                    ),
                    line(
                        Look::Plain,
                        vec![
                            text("038"),
                            text("Ærø & Østerbro <\"x\">"),
                            amount("-90450.5"),
                            text("=1+1"),
                        ],
                    ),
                    line(
                        Look::Plain,
                        vec![text("_x0041_"), text("a\tb\nc"), amount("0.333333333333"), text("")],
                    ),
                    line(
                        Look::Strong,
                        vec![None, text("I alt"), amount("1749549.833333333333"), None],
                    ),
                ],
            ),
            page(
                "Måneder",
                vec![
                    line(Look::Title, vec![text("036 Strandvejen 12")]),
                    line(Look::Plain, vec![text("Måneder med tal"), count(12), count(1_234_567)]),
                ],
            ),
        ],
    }
}

fn entry(file: &[u8], name: &str) -> String {
    let mut zip = zip::ZipArchive::new(Cursor::new(file)).unwrap();
    let mut out = String::new();
    zip.by_name(name).unwrap().read_to_string(&mut out).unwrap();
    out
}

#[test]
fn a_workbook_reads_back_as_written() {
    let file = write_xlsx(&book()).unwrap();
    let mut read = open(file, "projekter.xlsx").unwrap();
    let names: Vec<String> = read.sheets().iter().map(|s| s.name.clone()).collect();
    assert_eq!(names, ["Projekter", "Måneder"]);
    let sheet = read.read(0).unwrap();
    let t = |s: &str| Some(Cell::text(s));
    let n = |s: &str| Some(Cell::number(s));
    assert_eq!(sheet.rows[0], vec![t("Nr."), t("Projekt"), t("Solgt"), t("Note")]);
    assert_eq!(sheet.rows[1][..3], [t("036"), t("Strandvejen 12"), n("1840000")]);
    // Text that looks like a formula, or like Excel's escape, stays the text it was; control characters are
    // spaces.
    assert_eq!(
        sheet.rows[2],
        vec![t("038"), t("Ærø & Østerbro <\"x\">"), n("-90450.5"), t("=1+1")]
    );
    assert_eq!(sheet.rows[3][..2], [t("_x0041_"), t("a b c")]);
    assert_eq!(sheet.rows[3][2], n("0.333333333333"));
    assert_eq!(
        sheet.rows[4][1..3],
        [t("I alt"), n("1749549.83333333")],
        "Excel keeps 15 significant digits"
    );
    let months = read.read(1).unwrap();
    assert_eq!(months.rows[0], vec![t("036 Strandvejen 12")]);
    assert_eq!(months.rows[1], vec![t("Måneder med tal"), n("12"), n("1234567")]);
}

#[test]
fn no_cell_is_a_formula_and_heads_stay_in_view() {
    let file = write_xlsx(&book()).unwrap();
    let sheet = entry(&file, "xl/worksheets/sheet1.xml");
    assert!(!sheet.contains("<f>") && !sheet.contains("<f "), "no formula element");
    assert!(sheet.contains(r#"<c r="D3" s="0" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>"#));
    assert!(sheet.contains(
        r#"<pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="C2" sqref="C2"/>"#
    ));
    // An empty text is no cell, not an empty one.
    assert!(!sheet.contains(r#"<t xml:space="preserve"></t>"#) && !sheet.contains(r#"r="D4""#));
    // Amounts in the amount format, the total bold.
    assert!(sheet.contains(r#"<c r="C2" s="2"><v>1840000</v></c>"#));
    assert!(sheet.contains(r#"<c r="C5" s="3"><v>1749549.833333333333</v></c>"#));
    // A count in the whole-number format, bold in a bold row.
    assert!(entry(&file, "xl/worksheets/sheet2.xml").contains(r#"<c r="B2" s="7"><v>12</v></c>"#));
    let mut bold = book();
    bold.sheets[1].rows[1].look = Look::Strong;
    let bold = write_xlsx(&bold).unwrap();
    assert!(entry(&bold, "xl/worksheets/sheet2.xml").contains(r#"<c r="B2" s="8"><v>12</v></c>"#));
    // Only the first sheet is selected.
    assert!(sheet.contains(r#"tabSelected="1""#));
    assert!(!entry(&file, "xl/worksheets/sheet2.xml").contains("tabSelected"));
}

#[test]
fn the_same_workbook_gives_the_same_bytes() {
    assert_eq!(write_xlsx(&book()).unwrap(), write_xlsx(&book()).unwrap());
}

#[test]
fn a_workbook_excel_couldnt_take_is_refused_before_anything_is_written() {
    let mut b = book();
    b.sheets[1].name = "projekter".into();
    assert_eq!(
        write_xlsx(&b),
        Err(WriteError::SheetName(1)),
        "names differ only in case"
    );
    let mut b = book();
    b.sheets[0].rows[1].cells[2] = amount("1,5");
    assert_eq!(
        write_xlsx(&b),
        Err(WriteError::Amount {
            sheet: 0,
            row: 1,
            cell: 2
        })
    );
    assert_eq!(write_xlsx(&Book { sheets: vec![] }), Err(WriteError::Sheets));
    let many = Book {
        sheets: (0..=MAX_SHEETS).map(|i| page(&format!("S{i}"), vec![])).collect(),
    };
    assert_eq!(write_xlsx(&many), Err(WriteError::Sheets));
    let mut b = book();
    b.sheets[0].freeze_rows = 21;
    assert_eq!(write_xlsx(&b), Err(WriteError::Frozen(0)));
    let mut b = book();
    b.sheets[1].rows = vec![line(Look::Plain, vec![]); MAX_ROWS + 1];
    assert_eq!(write_xlsx(&b), Err(WriteError::Rows(1)));
    let mut b = book();
    b.sheets[0].rows[2].cells = vec![None; MAX_COLUMNS + 1];
    assert_eq!(write_xlsx(&b), Err(WriteError::Columns { sheet: 0, row: 2 }));
    // Text past the limit, however it is spread over the cells.
    let mut b = book();
    let half = "x".repeat(MAX_TEXT_BYTES / 2);
    b.sheets[1].rows = vec![line(Look::Plain, vec![text(&half), text(&half), text("x")])];
    assert_eq!(write_xlsx(&b), Err(WriteError::TooLarge));
}

#[test]
fn the_webviews_json_is_read_strictly() {
    let json = r#"{"sheets":[{"name":"Projekter","freezeRows":1,"rows":[{"look":"header","cells":[{"kind":"text","text":"Nr."},null,{"kind":"amount","amount":"12.5"}]}]}]}"#;
    let parsed: Book = serde_json::from_str(json).unwrap();
    assert_eq!(parsed.sheets[0].rows[0].cells[1], None);
    assert_eq!(parsed.sheets[0].freeze_columns, 0);
    for bad in [
        r#"{"sheets":[],"extra":1}"#,
        r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"formula","text":"=1"}]}]}]}"#,
        r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"count","count":-1}]}]}]}"#,
        r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"count","count":1.5}]}]}]}"#,
        r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"count","count":"7"}]}]}]}"#,
        r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"text","text":"x","style":1}]}]}]}"#,
        r#"{"sheets":[{"name":"A","rows":[{"look":"bold","cells":[]}]}]}"#,
    ] {
        assert!(serde_json::from_str::<Book>(bad).is_err(), "{bad}");
    }
}
