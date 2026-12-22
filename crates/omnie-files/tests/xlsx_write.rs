//! The xlsx writer, read back through this crate's own reader (calamine, behind its pre-scans): what was written
//! is what a spreadsheet reads. Invented figures only.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use std::io::{Cursor, Read};

use omnie_files::xlsx_write::MAX_FORMULA_CHARS;
use omnie_files::xlsx_write::{
    Book, Line, Look, MAX_COLUMNS, MAX_ROWS, MAX_SHEETS, MAX_TEXT_BYTES, Page, Reads, Value, WriteError, write_xlsx,
};
use omnie_files::{Cell, SheetReader, open};

fn text(s: &str) -> Option<Value> {
    Some(Value::Text {
        text: s.into(),
        input: false,
    })
}
fn amount(s: &str) -> Option<Value> {
    Some(Value::Amount {
        amount: s.into(),
        input: false,
    })
}
fn count(n: u32) -> Option<Value> {
    Some(Value::Count { count: n, input: false })
}
fn input(s: &str) -> Option<Value> {
    Some(Value::Number {
        number: s.into(),
        input: true,
    })
}
fn formula(f: &str, amount: Option<&str>) -> Option<Value> {
    Some(Value::Formula {
        formula: f.into(),
        amount: amount.map(Into::into),
    })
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
        ..Page::default()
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

/// How a cell looks, by the file's own style sheet: its font, fill, border and number format, each by its number there, and
/// how it is set.
fn look(file: &[u8], sheet: usize, cell: &str) -> (u32, u32, u32, u32, String) {
    let xml = entry(file, &format!("xl/worksheets/sheet{sheet}.xml"));
    let from = xml.find(&format!(r#"<c r="{cell}" s=""#)).expect(cell);
    let style: usize = xml[from..].split('"').nth(3).unwrap().parse().unwrap();
    let styles = entry(file, "xl/styles.xml");
    let xfs = styles.split("<cellXfs").nth(1).unwrap();
    let xf = xfs.split("<xf ").nth(style + 1).unwrap();
    let of = |name: &str| -> u32 {
        let at = xf.find(&format!(r#"{name}=""#)).unwrap();
        xf[at..].split('"').nth(1).unwrap().parse().unwrap()
    };
    let set = xf.split("<alignment ").nth(1).unwrap_or_default();
    (
        of("fontId"),
        of("fillId"),
        of("borderId"),
        of("numFmtId"),
        set.split("/>").next().unwrap().into(),
    )
}
const PLAIN: u32 = 0;
const BOLD: u32 = 1;
const QUIET: u32 = 3;
const HEAD: u32 = 4;
const INPUT: u32 = 2;
const BAND: u32 = 3;
const WHOLE: u32 = 3;
const EXACT: u32 = 164;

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
    assert!(sheet.contains(r#" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>"#));
    assert!(sheet.contains(
        r#"<pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="C2" sqref="C2"/>"#
    ));
    // An empty text holds nothing: in a table, only the row's line.
    assert!(!sheet.contains(r#"<t xml:space="preserve"></t>"#));
    assert_eq!(look(&file, 1, "D4").2, 1);
    // Amounts in the amount format, the total bold.
    assert_eq!(look(&file, 1, "C2").3, EXACT);
    assert_eq!((look(&file, 1, "C5").0, look(&file, 1, "C5").3), (BOLD, EXACT));
    assert!(sheet.contains("<v>1840000</v>") && sheet.contains("<v>1749549.833333333333</v>"));
    // A count in the whole-number format, bold in a bold row.
    assert_eq!((look(&file, 2, "B2").0, look(&file, 2, "B2").3), (PLAIN, WHOLE));
    let mut bold = book();
    bold.sheets[1].rows[1].look = Look::Strong;
    let bold = write_xlsx(&bold).unwrap();
    assert_eq!((look(&bold, 2, "B2").0, look(&bold, 2, "B2").3), (BOLD, WHOLE));
    // Only the first sheet is selected.
    assert!(sheet.contains(r#"tabSelected="1""#));
    assert!(!entry(&file, "xl/worksheets/sheet2.xml").contains("tabSelected"));
}

/// A workbook is dressed to be sent on as it is: what it looks like, held where a reader of the file would see it.
#[test]
fn a_workbook_is_dressed_to_be_sent_on() {
    let file = write_xlsx(&book()).unwrap();
    let sheet = entry(&file, "xl/worksheets/sheet1.xml");
    // No grid; quiet heads on a strong line, the one over figures at the right; the row's line under every cell of the
    // table, and a total on its band under a line.
    assert!(sheet.contains(r#"showGridLines="0""#));
    assert_eq!((look(&file, 1, "A1").0, look(&file, 1, "A1").2), (HEAD, 3));
    assert!(look(&file, 1, "C1").4.contains(r#"horizontal="right""#) && !look(&file, 1, "A1").4.contains("horizontal"));
    assert_eq!(
        (look(&file, 1, "D2").2, look(&file, 1, "A5").1, look(&file, 1, "A5").2),
        (1, BAND, 2)
    );
    // A filter on the table's own rows, never its total.
    assert!(sheet.contains(r#"<autoFilter ref="A1:D4"/>"#), "{sheet}");
    // A figure below zero in red, on the figures' column only.
    assert!(sheet.contains(r#"<conditionalFormatting sqref="C2:C5"><cfRule type="cellIs" dxfId="0""#));
    // On paper: A4, one page wide, the heads on every page, the page's number at the foot.
    assert!(sheet.contains(r#"<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>"#));
    assert!(sheet.contains("&amp;P / &amp;N"));
    let names = entry(&file, "xl/workbook.xml");
    assert!(
        names.contains(
            r#"<definedName name="_xlnm.Print_Titles" localSheetId="0">&apos;Projekter&apos;!$1:$1</definedName>"#
        ),
        "{names}"
    );
    assert!(names.contains(r#"<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">&apos;Projekter&apos;!$A$1:$D$4</definedName>"#));
    // A calculation, whose rows add up in formulas, has no filter to pull them apart.
    let worked = write_xlsx(&calculation()).unwrap();
    assert!(!entry(&worked, "xl/worksheets/sheet1.xml").contains("autoFilter"));
    // Two tables on a sheet: neither a filter nor heads repeated, as either would be the wrong one's.
    let mut two = book();
    let again = two.sheets[0].rows.clone();
    two.sheets[0].rows.push(line(Look::Plain, vec![]));
    two.sheets[0].rows.extend(again);
    let two = write_xlsx(&two).unwrap();
    assert!(!entry(&two, "xl/worksheets/sheet1.xml").contains("autoFilter"));
    assert!(!entry(&two, "xl/workbook.xml").contains("definedName"));
    // A text longer than its column wraps, and its row is as high as it needs.
    let mut long = book();
    long.sheets[0].rows[1].cells[3] = text(&"ord ".repeat(40));
    let long = write_xlsx(&long).unwrap();
    assert!(entry(&long, "xl/worksheets/sheet1.xml").contains(r#"<row r="2" ht="49" "#));
}

/// The owner, 2026-12-22: "a visual hierachy making reading it faster, more pleasant".
#[test]
fn a_table_leads_the_eye_and_says_no_more_than_it_needs() {
    let percent = |p: &str| Some(Value::Percent { percent: p.into() });
    let date = |d: &str| {
        Some(Value::Date {
            date: d.into(),
            input: false,
        })
    };
    let row = |nr: &str, name: &str, whole: &str, exact: &str, share: &str, day: &str| {
        line(
            Look::Plain,
            vec![
                text(nr),
                text(name),
                amount(whole),
                amount(exact),
                percent(share),
                text("Note"),
                date(day),
            ],
        )
    };
    let sheet = Page {
        reads: Reads {
            lead: vec![1],
            quiet: vec![0, 5],
            bars: vec![4],
            exact: false,
        },
        ..page(
            "Stade",
            vec![
                line(
                    Look::Header,
                    ["Nr.", "Projekt", "Udført", "Faktureret", "Stade", "Note", "Dato"]
                        .map(text)
                        .to_vec(),
                ),
                row("036", "Strandvejen 12", "1789800.00", "1700000", "95", "2026-12-22"),
                row("038", "Østerbrogade 88", "-1227668", "1309000.5", "52.5", "2026-11-30"),
                row("041", "Valby Langgade 60", "1486000", "1486000", "100", "2026-12-01"),
                line(
                    Look::Strong,
                    vec![None, text("I alt"), formula("SUBTOTAL(9,C2:C4)", Some("2048132"))],
                ),
            ],
        )
    };
    let book = Book { sheets: vec![sheet] };
    let file = write_xlsx(&book).unwrap();
    // The name leads, its number and note step back.
    assert_eq!(["A2", "B2", "F2"].map(|c| look(&file, 1, c).0), [QUIET, BOLD, QUIET]);
    // Whole amounts have no ",00"; where one of a column has øre, all have. So with a share's decimals.
    assert_eq!(
        ["C2", "D2", "E2", "C5"].map(|c| look(&file, 1, c).3),
        [WHOLE, EXACT, 166, WHOLE]
    );
    // A share is what Excel has it as, a day a day it can sort by.
    let xml = entry(&file, "xl/worksheets/sheet1.xml");
    assert!(xml.contains("<v>0.525</v>") && xml.contains("<v>46378</v>"), "{xml}");
    assert_eq!(look(&file, 1, "G2").3, 168);
    // A bar behind each share, from 0 to 100 %, not behind the total; the total outside the filter that it follows.
    assert!(xml.contains(r#"<conditionalFormatting sqref="E2:E4"><cfRule type="dataBar" priority="2">"#));
    assert!(xml.contains("<xm:sqref>E2:E4</xm:sqref>") && xml.ends_with("</ext></extLst></worksheet>"));
    assert!(xml.contains(r#"<autoFilter ref="A1:G4"/>"#));
    // Text beside a column of figures stands clear of them, its head too.
    assert!(
        ["F1", "F2"]
            .iter()
            .all(|c| look(&file, 1, c).4.contains(r#"indent="1""#))
    );
    // Hours keep their decimals, whole or not.
    let mut hours = book.clone();
    hours.sheets[0].reads.exact = true;
    assert_eq!(look(&write_xlsx(&hours).unwrap(), 1, "C2").3, EXACT);
    // And what isn't a day is refused.
    let mut wrong = book;
    wrong.sheets[0].rows[1].cells[6] = date("2026-02-30");
    assert_eq!(
        write_xlsx(&wrong),
        Err(WriteError::Date {
            sheet: 0,
            row: 1,
            cell: 6
        })
    );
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

/// A small invented calculation: one type of two lines, counted 4 times, at a 25 % DG.
fn calculation() -> Book {
    let key = |k: &str| text(k);
    Book {
        sheets: vec![Page {
            name: "Kalkulation".into(),
            rows: vec![
                line(Look::Title, vec![key("omnie-calculation"), text("Prøvevej 1")]),
                line(Look::Plain, vec![key("value"), text("DG %"), input("25")]),
                line(
                    Look::Header,
                    vec![
                        None,
                        text("Tekst"),
                        text("Antal"),
                        text("Enhedspris"),
                        text("Pr. enhed"),
                    ],
                ),
                line(
                    Look::Strong,
                    vec![
                        key("group"),
                        Some(Value::Text {
                            text: "Type A".into(),
                            input: true,
                        }),
                        Some(Value::Count { count: 4, input: true }),
                        None,
                        formula("SUM(E5:E7)", Some("36.6")),
                    ],
                ),
                line(
                    Look::Plain,
                    vec![
                        key("item"),
                        text("Stål"),
                        input("2.4"),
                        Some(Value::Amount {
                            amount: "12.5".into(),
                            input: true,
                        }),
                        formula("C5*D5", Some("30")),
                    ],
                ),
                line(
                    Look::Plain,
                    vec![
                        key("percent"),
                        text("Avance"),
                        input("22"),
                        None,
                        formula("SUMPRODUCT(C5:C7,D5:D7)*C6/100", Some("6.6")),
                    ],
                ),
                line(
                    Look::Plain,
                    vec![
                        key("end"),
                        Some(Value::Text {
                            text: String::new(),
                            input: true,
                        }),
                    ],
                ),
                line(
                    Look::Strong,
                    vec![
                        None,
                        text("Salgspris"),
                        None,
                        None,
                        formula("IF(C2<100,E4*C4*100/(100-C2),\"\")", Some("195.2")),
                    ],
                ),
                line(
                    Look::Strong,
                    vec![None, text("DG"), None, None, formula("IF(E8>0,E8,\"\")", None)],
                ),
            ],
            freeze_rows: 3,
            freeze_columns: 0,
            hidden_columns: vec![0],
            ..Page::default()
        }],
    }
}

#[test]
fn formulas_are_written_with_omnies_figures_and_read_back() {
    let file = write_xlsx(&calculation()).unwrap();
    let sheet = entry(&file, "xl/worksheets/sheet1.xml");
    // The formula, and Omnie's figure as its value, in the amount format; bold in a bold row.
    assert!(sheet.contains("<f>C5*D5</f><v>30</v></c>"), "{sheet}");
    assert!(sheet.contains("<f>SUM(E5:E7)</f><v>36.6</v></c>"));
    assert_eq!((look(&file, 1, "E5").0, look(&file, 1, "E5").3), (PLAIN, EXACT));
    assert_eq!((look(&file, 1, "E4").0, look(&file, 1, "E4").3), (BOLD, EXACT));
    // A comparison is escaped; a formula with no figure has no value.
    assert!(sheet.contains(r#"<f>IF(C2&lt;100,E4*C4*100/(100-C2),&quot;&quot;)</f><v>195.2</v>"#));
    assert!(sheet.contains("<f>IF(E8&gt;0,E8,&quot;&quot;)</f></c>"));
    // Inputs are filled: a number as it is, an amount, a count, bold text in a bold row.
    let filled = |cell: &str| {
        let l = look(&file, 1, cell);
        assert_eq!(l.1, INPUT, "{cell}");
        (l.0, l.3)
    };
    assert_eq!([filled("C5"), filled("D5")], [(PLAIN, 0), (PLAIN, EXACT)]);
    assert_eq!([filled("C4"), filled("B4")], [(BOLD, WHOLE), (BOLD, 0)]);
    // An empty input is a filled cell with nothing in it, and the row's line runs on past it.
    assert!(sheet.contains(r#"<row r="7" ht="19" customHeight="1"><c r="A7""#));
    assert_eq!(filled("B7"), (PLAIN, 0));
    assert_eq!((look(&file, 1, "C7").1, look(&file, 1, "E7").2), (0, 1));
    // The keys' column is hidden.
    assert!(
        sheet.contains(r#"<col min="1" max="1" width="9" hidden="1" customWidth="1"/>"#),
        "{sheet}"
    );
    // Excel works the formulas out on open; a workbook without any isn't told to.
    assert!(entry(&file, "xl/workbook.xml").contains(r#"<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>"#));
    assert!(!entry(&write_xlsx(&book()).unwrap(), "xl/workbook.xml").contains("calcPr"));
    // The styles have the fill and every format a cell refers to.
    let styles = entry(&file, "xl/styles.xml");
    let used = sheet
        .split(r#" s=""#)
        .skip(1)
        .map(|c| c.split('"').next().unwrap().parse::<usize>().unwrap());
    // Its own plain one, and the one every cell's style builds on, beside those the cells use.
    assert_eq!(styles.matches("<xf ").count(), used.max().unwrap() + 2);

    // Read back as a spreadsheet reads it: the figures cached, the formulas beside them.
    let mut read = open(file, "kalkulation.xlsx").unwrap();
    let values = read.read(0).unwrap();
    let n = |s: &str| Some(Cell::number(s));
    assert_eq!(
        values.rows[4][1..5],
        [Some(Cell::text("Stål")), n("2.4"), n("12.5"), n("30")]
    );
    assert_eq!(values.rows[3][4], n("36.6"));
    assert_eq!(
        values.rows[0][0],
        Some(Cell::text("omnie-calculation")),
        "the key is there, hidden"
    );
    let formulas = read.formulas(0, 100, 10, 1 << 20).unwrap();
    let at = |r: usize, c: usize| {
        formulas
            .cells
            .iter()
            .find(|(fr, fc, _)| (*fr, *fc) == (r, c))
            .map(|(_, _, f)| f.as_str())
    };
    assert_eq!(at(4, 4), Some("C5*D5"));
    assert_eq!(at(5, 4), Some("SUMPRODUCT(C5:C7,D5:D7)*C6/100"));
    assert_eq!(at(7, 4), Some(r#"IF(C2<100,E4*C4*100/(100-C2),"")"#));
}

#[test]
fn a_day_that_may_be_changed_is_filled_as_the_other_inputs_are() {
    let page = r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"date","date":"2026-12-22","input":true},{"kind":"date","date":"2026-12-22"}]}]}]}"#;
    let file = write_xlsx(&serde_json::from_str::<Book>(page).unwrap()).unwrap();
    let (open, shut) = (look(&file, 1, "A1"), look(&file, 1, "B1"));
    assert_eq!((open.1, shut.1), (INPUT, 0));
    assert_eq!(open.3, shut.3, "the same day format");
}

#[test]
fn a_formula_omnie_doesnt_write_is_refused_whatever_the_webview_sent() {
    for bad in [
        "HYPERLINK(\"https://example.com\")",
        "Ark2!A1",
        "cmd|' /c calc'!A0",
        "A1 + 1",
    ] {
        let mut b = calculation();
        b.sheets[0].rows[4].cells[4] = formula(bad, Some("30"));
        assert_eq!(
            write_xlsx(&b),
            Err(WriteError::Formula {
                sheet: 0,
                row: 4,
                cell: 4
            }),
            "{bad}"
        );
    }
    let mut b = calculation();
    b.sheets[0].rows[4].cells[4] = formula(&"A1+".repeat(MAX_FORMULA_CHARS / 3 + 1), None);
    assert!(matches!(write_xlsx(&b), Err(WriteError::Formula { .. })));
    // Its figure must be an exact decimal, as an amount's.
    let mut b = calculation();
    b.sheets[0].rows[4].cells[4] = formula("C5*D5", Some("3e1"));
    assert_eq!(
        write_xlsx(&b),
        Err(WriteError::Amount {
            sheet: 0,
            row: 4,
            cell: 4
        })
    );
    let mut b = calculation();
    b.sheets[0].rows[4].cells[2] = input("2,4");
    assert_eq!(
        write_xlsx(&b),
        Err(WriteError::Amount {
            sheet: 0,
            row: 4,
            cell: 2
        })
    );
    let mut b = calculation();
    b.sheets[0].hidden_columns = vec![u32::try_from(MAX_COLUMNS).unwrap()];
    assert_eq!(write_xlsx(&b), Err(WriteError::HiddenColumn(0)));
}

#[test]
fn the_new_cells_are_read_strictly_too() {
    let ok = r#"{"sheets":[{"name":"A","hiddenColumns":[0],"rows":[{"cells":[{"kind":"number","number":"2.4","input":true},{"kind":"formula","formula":"A1*2","amount":"4.8"},{"kind":"formula","formula":"A1*2"},{"kind":"count","count":3,"input":true}]}]}]}"#;
    let parsed: Book = serde_json::from_str(ok).unwrap();
    assert_eq!(parsed.sheets[0].hidden_columns, [0]);
    assert_eq!(
        parsed.sheets[0].rows[0].cells[2],
        Some(Value::Formula {
            formula: "A1*2".into(),
            amount: None
        })
    );
    for bad in [
        r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"formula","formula":"A1","input":true}]}]}]}"#,
        r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"formula","formula":"A1","amount":5}]}]}]}"#,
        r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"number","number":2.4}]}]}]}"#,
        r#"{"sheets":[{"name":"A","rows":[{"cells":[{"kind":"text","text":"x","input":"yes"}]}]}]}"#,
        r#"{"sheets":[{"name":"A","hiddenColumns":[-1],"rows":[]}]}"#,
    ] {
        assert!(serde_json::from_str::<Book>(bad).is_err(), "{bad}");
    }
}
