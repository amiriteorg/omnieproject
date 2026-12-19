//! The readers, on files built here in memory: xlsx and ods written with the `zip` crate, xls as BIFF8
//! records in a compound file written with `cfb`, CSV in several encodings and delimiters, JSON and NDJSON.
//! No spreadsheet file is ever committed (`.gitignore` refuses them), and no client file is read.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use std::io::{Cursor, Write};

use omnie_files::budgetark::{FoundBudgetark, ParseOptions, find_budgetark, parse_budgetark};
use omnie_files::{Cell, Format, Limit, ReadError, Sheet, SheetReader, cell_ref, limits, open, open_delimited};
use serde_json::Value;
use zip::write::SimpleFileOptions;

fn zip_file(entries: &[(&str, &[u8])], deflate: bool) -> Vec<u8> {
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let method = if deflate {
        zip::CompressionMethod::Deflated
    } else {
        zip::CompressionMethod::Stored
    };
    for (name, data) in entries {
        w.start_file(*name, SimpleFileOptions::default().compression_method(method))
            .unwrap();
        w.write_all(data).unwrap();
    }
    w.finish().unwrap().into_inner()
}

const NS: &str = r#"xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships""#;
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

struct XlsxSheet<'a> {
    name: &'a str,
    state: Option<&'a str>,
    xml: String,
}

fn xlsx(sheets: &[XlsxSheet<'_>], shared: &[&str], date1904: bool, chart: bool) -> Vec<u8> {
    let mut list = String::new();
    let mut rels = String::new();
    for (i, s) in sheets.iter().enumerate() {
        let state = s.state.map(|st| format!(r#" state="{st}""#)).unwrap_or_default();
        list.push_str(&format!(
            r#"<sheet name="{}" sheetId="{}"{state} r:id="rId{}"/>"#,
            s.name,
            i + 1,
            i + 1
        ));
        rels.push_str(&format!(
            r#"<Relationship Id="rId{}" Type="{REL}/worksheet" Target="worksheets/sheet{}.xml"/>"#,
            i + 1,
            i + 1
        ));
    }
    if chart {
        list.push_str(r#"<sheet name="Diagram" sheetId="99" r:id="rId99"/>"#);
        rels.push_str(&format!(
            r#"<Relationship Id="rId99" Type="{REL}/chartsheet" Target="chartsheets/sheet1.xml"/>"#
        ));
    }
    rels.push_str(&format!(
        r#"<Relationship Id="rIdS" Type="{REL}/sharedStrings" Target="sharedStrings.xml"/>"#
    ));
    rels.push_str(&format!(
        r#"<Relationship Id="rIdT" Type="{REL}/styles" Target="styles.xml"/>"#
    ));
    let pr = if date1904 { r#"<workbookPr date1904="1"/>"# } else { "" };
    let workbook =
        format!(r#"<?xml version="1.0" encoding="UTF-8"?><workbook {NS}>{pr}<sheets>{list}</sheets></workbook>"#);
    let workbook_rels = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rels}</Relationships>"#
    );
    let package_rels = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#
    );
    let strings: String = shared.iter().map(|s| format!("<si><t>{s}</t></si>")).collect();
    let sst = format!(r#"<?xml version="1.0" encoding="UTF-8"?><sst {NS}>{strings}</sst>"#);
    // Style 1 is a built-in date format (14), so a number in it is a date cell.
    let styles = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><styleSheet {NS}><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>"#
    );
    let content_types = r#"<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>"#;
    let mut entries: Vec<(String, Vec<u8>)> = vec![
        ("[Content_Types].xml".into(), content_types.as_bytes().to_vec()),
        ("_rels/.rels".into(), package_rels.into_bytes()),
        ("xl/workbook.xml".into(), workbook.into_bytes()),
        ("xl/_rels/workbook.xml.rels".into(), workbook_rels.into_bytes()),
        ("xl/sharedStrings.xml".into(), sst.into_bytes()),
        ("xl/styles.xml".into(), styles.into_bytes()),
    ];
    for (i, s) in sheets.iter().enumerate() {
        entries.push((format!("xl/worksheets/sheet{}.xml", i + 1), s.xml.clone().into_bytes()));
    }
    if chart {
        entries.push((
            "xl/chartsheets/sheet1.xml".into(),
            format!(r#"<chartsheet {NS}/>"#).into_bytes(),
        ));
    }
    let refs: Vec<(&str, &[u8])> = entries.iter().map(|(n, d)| (n.as_str(), d.as_slice())).collect();
    zip_file(&refs, true)
}

fn worksheet(cells: &str) -> String {
    format!(r#"<?xml version="1.0" encoding="UTF-8"?><worksheet {NS}><sheetData>{cells}</sheetData></worksheet>"#)
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// A sheet of the neutral model as worksheet XML: numbers as cached values, text inline.
fn worksheet_of(sheet: &Sheet) -> String {
    let mut xml = String::new();
    for (r, row) in sheet.rows.iter().enumerate() {
        let mut cells = String::new();
        for (c, cell) in row.iter().enumerate() {
            let at = cell_ref(r, c);
            match cell {
                None => {}
                Some(Cell::Number { text }) => {
                    cells.push_str(&format!(r#"<c r="{at}"><f>SUM(A1:A2)</f><v>{text}</v></c>"#))
                }
                Some(Cell::Text { text }) => {
                    cells.push_str(&format!(
                        r#"<c r="{at}" t="inlineStr"><is><t xml:space="preserve">{}</t></is></c>"#,
                        esc(text)
                    ));
                }
                Some(Cell::Error { text }) => cells.push_str(&format!(r#"<c r="{at}" t="e"><v>{}</v></c>"#, esc(text))),
                Some(Cell::Bool { value }) => {
                    cells.push_str(&format!(r#"<c r="{at}" t="b"><v>{}</v></c>"#, u8::from(*value)))
                }
            }
        }
        xml.push_str(&format!(r#"<row r="{}">{cells}</row>"#, r + 1));
    }
    worksheet(&xml)
}

/// A synthetic sheet from the parity cases.
fn synthetic(number: &str) -> Sheet {
    let file: Value = serde_json::from_str(include_str!("budgetark-cases.json")).unwrap();
    let case = file["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == format!("synthetic {number}"))
        .unwrap();
    let sheet = &file["sheets"][usize::try_from(case["sheet"].as_u64().unwrap()).unwrap()];
    let cell = |v: &Value| -> Option<Cell> {
        if v.is_null() {
            return None;
        }
        let text = v[1].as_str().map(str::to_string);
        Some(match v[0].as_str().unwrap() {
            "n" => Cell::Number { text: text.unwrap() },
            "s" => Cell::Text { text: text.unwrap() },
            "e" => Cell::Error { text: text.unwrap() },
            _ => Cell::Bool {
                value: v[1].as_bool().unwrap(),
            },
        })
    };
    Sheet {
        name: sheet["name"].as_str().unwrap().into(),
        hidden: false,
        date1904: false,
        rows: sheet["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| {
                file["rows"][usize::try_from(i.as_u64().unwrap()).unwrap()]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(cell)
                    .collect()
            })
            .collect(),
    }
}

fn number(text: &str) -> Option<Cell> {
    Some(Cell::number(text))
}

fn text(text: &str) -> Option<Cell> {
    Some(Cell::text(text))
}

#[test]
fn xlsx_gives_cached_values_never_formulas() {
    let cells = r#"<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><f>1/0</f><v>1.0049999999999999</v></c><c r="C1" t="e"><f>1/0</f><v>#DIV/0!</v></c><c r="D1" t="b"><v>1</v></c><c r="E1" s="1"><v>46023</v></c><c r="F1" t="str"><f>A1</f><v>Æble &amp; pære</v></c><c r="G1" t="inlineStr"><is><t>tekst</t></is></c></row><row r="3" ht="20" customHeight="1"/><row r="4"><c r="B4"><v>-1.0000000009313226E-2</v></c><c r="C4" s="0"/></row>"#;
    let file = xlsx(
        &[XlsxSheet {
            name: "Forside",
            state: None,
            xml: worksheet(cells),
        }],
        &["Budget PROJEKT"],
        false,
        false,
    );
    let mut book = open(file, "Budget.xlsx").unwrap();
    assert_eq!(book.format(), Format::Xlsx);
    assert!(!book.date1904());
    let sheet = book.read(0).unwrap();
    assert_eq!(sheet.name, "Forside");
    assert_eq!(
        sheet.rows[0],
        vec![
            text("Budget PROJEKT"),
            number("1.005"),
            Some(Cell::Error { text: "#DIV/0!".into() }),
            Some(Cell::Bool { value: true }),
            number("46023"),
            text("Æble & pære"),
            text("tekst"),
        ]
    );
    assert!(sheet.rows[1].is_empty() && sheet.rows[2].is_empty());
    assert_eq!(sheet.rows[3], vec![None, number("-0.0100000000093132")]);
}

#[test]
fn a_synthetic_budgetark_round_trips_through_a_real_archive() {
    let original = synthetic("801");
    let file = xlsx(
        &[XlsxSheet {
            name: "Forside",
            state: None,
            xml: worksheet_of(&original),
        }],
        &[],
        false,
        false,
    );
    let read = open(file, "801.xlsx").unwrap().read(0).unwrap();
    let options = ParseOptions::default();
    assert_eq!(parse_budgetark(&read, &options), parse_budgetark(&original, &options));
    assert!(parse_budgetark(&read, &options).is_ok());
}

#[test]
fn xlsx_lists_worksheets_with_their_state_and_skips_chart_sheets() {
    let sheet = |name, state| XlsxSheet {
        name,
        state,
        xml: worksheet(r#"<row r="1"><c r="A1"><v>1</v></c></row>"#),
    };
    let file = xlsx(
        &[
            sheet("Faktura", None),
            sheet("Skjult", Some("hidden")),
            sheet("Gemt", Some("veryHidden")),
        ],
        &[],
        true,
        true,
    );
    let mut book = open(file, "x.xlsx").unwrap();
    let listed: Vec<(String, bool)> = book.sheets().iter().map(|s| (s.name.clone(), s.hidden)).collect();
    assert_eq!(
        listed,
        [
            ("Faktura".into(), false),
            ("Skjult".into(), true),
            ("Gemt".into(), true)
        ]
    );
    assert!(book.date1904());
    let second = book.read(1).unwrap();
    assert!(second.hidden && second.date1904);
    assert_eq!(book.read(3), Err(ReadError::NoSuchSheet(3)));
}

#[test]
fn the_finder_reads_a_real_workbook_with_a_hidden_budgetark() {
    let faktura = worksheet(r#"<row r="1"><c r="A1" t="inlineStr"><is><t>Faktureringsskema</t></is></c></row>"#);
    let file = xlsx(
        &[
            XlsxSheet {
                name: "Faktura",
                state: None,
                xml: faktura,
            },
            XlsxSheet {
                name: "Forside",
                state: Some("hidden"),
                xml: worksheet_of(&synthetic("804")),
            },
        ],
        &[],
        false,
        false,
    );
    let mut book = open(file, "804.xlsx").unwrap();
    let FoundBudgetark::Found(found) = find_budgetark(&mut book, &ParseOptions::default()) else {
        panic!("not found")
    };
    assert_eq!(found.project.number, "804");
    let codes: Vec<Value> = found
        .notes
        .iter()
        .map(|n| serde_json::to_value(n.code).unwrap())
        .collect();
    assert_eq!(codes, ["sheet-chosen", "sheet-hidden"]);
}

#[test]
fn xlsx_sheets_beyond_the_limits_are_refused_whole() {
    let at = |reference: &str| {
        worksheet(&format!(
            r#"<row r="1"><c r="A1"><v>1</v></c></row><row><c r="{reference}"><v>2</v></c></row>"#
        ))
    };
    let row_5000 = xlsx(
        &[XlsxSheet {
            name: "S",
            state: None,
            xml: at("A5000"),
        }],
        &[],
        false,
        false,
    );
    assert!(open(row_5000, "x.xlsx").unwrap().read(0).is_ok());
    let row_5001 = xlsx(
        &[XlsxSheet {
            name: "S",
            state: None,
            xml: at("A5001"),
        }],
        &[],
        false,
        false,
    );
    assert_eq!(
        open(row_5001, "x.xlsx").unwrap().read(0),
        Err(ReadError::SheetTooLarge(Limit::Rows))
    );
    let column_201 = xlsx(
        &[XlsxSheet {
            name: "S",
            state: None,
            xml: at("GS1"),
        }],
        &[],
        false,
        false,
    );
    assert_eq!(
        open(column_201, "x.xlsx").unwrap().read(0),
        Err(ReadError::SheetTooLarge(Limit::Columns))
    );
    // 200,001 cells, an empty styled cell counting like any other.
    let mut cells = String::new();
    for r in 0..1001 {
        cells.push_str(&format!(r#"<row r="{}">"#, r + 1));
        for c in 0..200 {
            cells.push_str(&format!(r#"<c r="{}" s="0"/>"#, cell_ref(r, c)));
        }
        cells.push_str("</row>");
    }
    let many = xlsx(
        &[XlsxSheet {
            name: "S",
            state: None,
            xml: worksheet(&cells),
        }],
        &[],
        false,
        false,
    );
    assert_eq!(
        open(many, "x.xlsx").unwrap().read(0),
        Err(ReadError::SheetTooLarge(Limit::Cells))
    );
}

#[test]
fn a_shared_string_repeated_in_every_cell_is_counted_each_time() {
    let long = "x".repeat(200_000);
    let mut cells = String::new();
    for r in 0..200 {
        cells.push_str(&format!(
            r#"<row r="{}"><c r="A{}" t="s"><v>0</v></c></row>"#,
            r + 1,
            r + 1
        ));
    }
    let file = xlsx(
        &[XlsxSheet {
            name: "S",
            state: None,
            xml: worksheet(&cells),
        }],
        &[&long],
        false,
        false,
    );
    assert_eq!(
        open(file, "x.xlsx").unwrap().read(0),
        Err(ReadError::SheetTooLarge(Limit::SheetText))
    );
}

/// An xlsx archive from its parts: the `<sheets>` list, the workbook's relationships, the body of
/// `styles.xml` and the items of `sharedStrings.xml`. Every sheet's relationship points at one worksheet.
fn xlsx_parts(sheets: &str, relationships: &str, styles: &str, strings: &str) -> Vec<u8> {
    xlsx_parts_with(sheets, relationships, styles, strings, &[])
}

/// The same, with more entries.
fn xlsx_parts_with(sheets: &str, relationships: &str, styles: &str, strings: &str, more: &[(&str, &[u8])]) -> Vec<u8> {
    let entries = xlsx_part_list(sheets, relationships, styles, strings);
    let mut refs: Vec<(&str, &[u8])> = entries.iter().map(|(n, d)| (*n, d.as_slice())).collect();
    refs.extend(more);
    zip_file(&refs, true)
}

/// The parts of [`xlsx_parts`], before they go into an archive.
fn xlsx_part_list(sheets: &str, relationships: &str, styles: &str, strings: &str) -> Vec<(&'static str, Vec<u8>)> {
    let workbook =
        format!(r#"<?xml version="1.0" encoding="UTF-8"?><workbook {NS}><sheets>{sheets}</sheets></workbook>"#);
    let rels = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{relationships}</Relationships>"#
    );
    let package = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#
    );
    let styles = format!(r#"<?xml version="1.0" encoding="UTF-8"?><styleSheet {NS}>{styles}</styleSheet>"#);
    let sst = format!(r#"<?xml version="1.0" encoding="UTF-8"?><sst {NS}>{strings}</sst>"#);
    vec![
        ("_rels/.rels", package.into_bytes()),
        ("xl/workbook.xml", workbook.into_bytes()),
        ("xl/_rels/workbook.xml.rels", rels.into_bytes()),
        ("xl/styles.xml", styles.into_bytes()),
        ("xl/sharedStrings.xml", sst.into_bytes()),
        (
            "xl/worksheets/sheet1.xml",
            worksheet(r#"<row r="1"><c r="A1"><v>1</v></c></row>"#).into_bytes(),
        ),
    ]
}

const ONE_SHEET: &str = r#"<sheet name="S" sheetId="1" r:id="rId1"/>"#;

fn sheet_relationship(target: &str) -> String {
    format!(r#"<Relationship Id="rId1" Type="{REL}/worksheet" Target="{target}"/>"#)
}

#[test]
fn xlsx_styles_that_copy_a_long_format_code_or_font_name_are_refused() {
    let rel = sheet_relationship("worksheets/sheet1.xml");
    let long = "x".repeat(1024 * 1024);
    // calamine copies a style's format code and font name into the style: 300 styles, 300 MB.
    let xfs: String = (0..300).map(|_| r#"<xf numFmtId="164"/>"#).collect();
    let styles = format!(r#"<numFmts><numFmt numFmtId="164" formatCode="{long}"/></numFmts><cellXfs>{xfs}</cellXfs>"#);
    let file = xlsx_parts(ONE_SHEET, &rel, &styles, "");
    assert!(file.len() < 64 * 1024, "{}", file.len());
    // 300 styles reading a 1 MiB code: past the budget for reading format codes (256 MiB) first.
    assert_eq!(
        open(file, "x.xlsx").unwrap_err(),
        ReadError::Corrupt("xlsx: number formats that would take too long to read".into())
    );
    // 250 of them stay within that budget, but their copies don't fit the memory estimate.
    let xfs: String = (0..250).map(|_| r#"<xf numFmtId="164"/>"#).collect();
    let styles = format!(r#"<numFmts><numFmt numFmtId="164" formatCode="{long}"/></numFmts><cellXfs>{xfs}</cellXfs>"#);
    let file = xlsx_parts(ONE_SHEET, &rel, &styles, "");
    assert_eq!(open(file, "x.xlsx").unwrap_err(), ReadError::TooLarge(Limit::Memory));
    let xfs: String = (0..300).map(|_| r#"<xf fontId="0"/>"#).collect();
    let styles = format!(r#"<fonts><font><name val="{long}"/></font></fonts><cellXfs>{xfs}</cellXfs>"#);
    let file = xlsx_parts(ONE_SHEET, &rel, &styles, "");
    assert_eq!(open(file, "x.xlsx").unwrap_err(), ReadError::TooLarge(Limit::Memory));
    // The same styles with an ordinary format and font open.
    let xfs: String = (0..300).map(|_| r#"<xf numFmtId="164" fontId="0"/>"#).collect();
    let styles = format!(
        r##"<numFmts><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts><font><name val="Calibri"/></font></fonts><cellXfs>{xfs}</cellXfs>"##
    );
    let mut book = open(xlsx_parts(ONE_SHEET, &rel, &styles, ""), "x.xlsx").unwrap();
    assert_eq!(book.read(0).unwrap().rows[0], vec![number("1")]);
}

#[test]
fn xlsx_with_a_million_empty_styles_is_refused() {
    let mut xfs = String::from("<cellXfs>");
    for _ in 0..1_000_000 {
        xfs.push_str("<xf/>");
    }
    xfs.push_str("</cellXfs>");
    let file = xlsx_parts(ONE_SHEET, &sheet_relationship("worksheets/sheet1.xml"), &xfs, "");
    assert!(file.len() < 64 * 1024, "{}", file.len());
    assert_eq!(open(file, "x.xlsx").unwrap_err(), ReadError::TooLarge(Limit::Memory));
}

#[test]
fn xlsx_styles_that_make_calamine_reread_a_long_number_format_are_refused() {
    // A 1 MB format code whose id isn't a number: calamine copies it into no style, but reads it through
    // again for each style that names it. 1,500 styles: 1.5 GB of reading.
    let rel = sheet_relationship("worksheets/sheet1.xml");
    let code = "0".repeat(1_000_000);
    let styles = |n: usize| {
        let xfs: String = (0..n).map(|_| r#"<xf numFmtId="x"/>"#).collect();
        format!(r#"<numFmts><numFmt numFmtId="x" formatCode="{code}"/></numFmts><cellXfs>{xfs}</cellXfs>"#)
    };
    let file = xlsx_parts(ONE_SHEET, &rel, &styles(1500), "");
    assert!(file.len() < 64 * 1024, "{}", file.len());
    let result = open(file, "x.xlsx");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // 100 of them open.
    assert!(open(xlsx_parts(ONE_SHEET, &rel, &styles(100), ""), "x.xlsx").is_ok());
}

#[test]
fn xlsx_sheet_paths_are_counted_and_sheets_beyond_the_limit_refused_before_calamine_lists_them() {
    // calamine builds each sheet's path from its relationship's target: 100 sheets, a 3 MB target, 300 MB.
    let sheets: String = (0..100)
        .map(|i| format!(r#"<sheet name="S{i}" sheetId="{}" r:id="rId1"/>"#, i + 1))
        .collect();
    let long = sheet_relationship(&format!("worksheets/{}", "x".repeat(3 * 1024 * 1024)));
    let file = xlsx_parts(&sheets, &long, "", "");
    assert!(file.len() < 64 * 1024, "{}", file.len());
    assert_eq!(open(file, "x.xlsx").unwrap_err(), ReadError::TooLarge(Limit::Memory));
    // 100 sheets with a short target open; 101 are refused.
    let short = sheet_relationship("worksheets/sheet1.xml");
    assert_eq!(
        open(xlsx_parts(&sheets, &short, "", ""), "x.xlsx")
            .unwrap()
            .sheets()
            .len(),
        100
    );
    let more = format!(r#"{sheets}<sheet name="S100" sheetId="101" r:id="rId1"/>"#);
    assert_eq!(
        open(xlsx_parts(&more, &short, "", ""), "x.xlsx").unwrap_err(),
        ReadError::TooLarge(Limit::Sheets)
    );
}

#[test]
fn xlsx_shared_strings_are_counted_as_calamine_keeps_them() {
    // 5 million empty strings: 24 bytes each, in a list that grows by doubling.
    let mut items = String::with_capacity(25_000_000);
    for _ in 0..5_000_000 {
        items.push_str("<si/>");
    }
    let file = xlsx_parts(ONE_SHEET, &sheet_relationship("worksheets/sheet1.xml"), "", &items);
    assert!(file.len() < 256 * 1024, "{}", file.len());
    assert_eq!(open(file, "x.xlsx").unwrap_err(), ReadError::TooLarge(Limit::Memory));
}

/// Rewrites an entry's declared inflated size, in its local header and in the central directory.
fn declare_size(file: &mut [u8], name: &[u8], size: u32) {
    let mut patched = 0;
    for i in 0..file.len() - name.len() {
        if &file[i..i + name.len()] != name {
            continue;
        }
        if i >= 30 && file[i - 30..i - 26] == [0x50, 0x4b, 0x03, 0x04] {
            file[i - 8..i - 4].copy_from_slice(&size.to_le_bytes());
            patched += 1;
        }
        if i >= 46 && file[i - 46..i - 42] == [0x50, 0x4b, 0x01, 0x02] {
            file[i - 22..i - 18].copy_from_slice(&size.to_le_bytes());
            patched += 1;
        }
    }
    assert_eq!(patched, 2);
}

#[test]
fn archives_beyond_the_limits_are_refused_before_anything_is_inflated() {
    let too_many: Vec<(String, Vec<u8>)> = (0..2001).map(|i| (format!("f{i}"), Vec::new())).collect();
    let refs: Vec<(&str, &[u8])> = too_many.iter().map(|(n, d)| (n.as_str(), d.as_slice())).collect();
    assert_eq!(
        open(zip_file(&refs, false), "x.xlsx").unwrap_err(),
        ReadError::TooLarge(Limit::Entries)
    );
    let big = vec![b' '; 33 * 1024 * 1024];
    let one_big = zip_file(&[("xl/worksheets/sheet1.xml", &big)], true);
    assert!(one_big.len() < 1024 * 1024);
    assert_eq!(
        open(one_big, "x.xlsx").unwrap_err(),
        ReadError::TooLarge(Limit::EntryBytes)
    );
    let mut three = zip_file(&[("a", b"1"), ("b", b"2"), ("c", b"3")], false);
    for name in ["a", "b", "c"] {
        declare_size(&mut three, name.as_bytes(), 30 * 1024 * 1024);
    }
    assert_eq!(
        open(three, "x.xlsx").unwrap_err(),
        ReadError::TooLarge(Limit::TotalBytes)
    );
    let huge = vec![0u8; usize::try_from(limits::FILE_BYTES).unwrap() + 1];
    assert_eq!(open(huge, "x.csv").unwrap_err(), ReadError::TooLarge(Limit::FileBytes));
}

/// CRC-32, for the stored archives below.
fn crc32(data: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &b in data {
        crc ^= u32::from(b);
        for _ in 0..8 {
            crc = if crc & 1 != 0 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

/// An entry of [`stored_zip`]: its name, its data, and the extra field and comment of its central directory
/// record.
type StoredEntry<'a> = (&'a str, &'a [u8], &'a [u8], &'a [u8]);

/// An archive of stored entries.
fn stored_zip(entries: &[StoredEntry<'_>]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data, extra, comment) in entries {
        let offset = u32::try_from(out.len()).unwrap();
        let crc = crc32(data).to_le_bytes();
        let size = u32::try_from(data.len()).unwrap().to_le_bytes();
        let name_len = u16::try_from(name.len()).unwrap().to_le_bytes();
        // Local header: version 2.0, no flags, stored, no date.
        out.extend([0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        out.extend(crc);
        out.extend(size);
        out.extend(size);
        out.extend(name_len);
        out.extend([0, 0]);
        out.extend(name.as_bytes());
        out.extend(*data);
        central.extend([0x50, 0x4b, 0x01, 0x02, 20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        central.extend(crc);
        central.extend(size);
        central.extend(size);
        central.extend(name_len);
        central.extend(u16::try_from(extra.len()).unwrap().to_le_bytes());
        central.extend(u16::try_from(comment.len()).unwrap().to_le_bytes());
        // Disk, internal and external attributes, then the local header's offset.
        central.extend([0; 8]);
        central.extend(offset.to_le_bytes());
        central.extend(name.as_bytes());
        central.extend(*extra);
        central.extend(*comment);
    }
    let count = u16::try_from(entries.len()).unwrap().to_le_bytes();
    let at = u32::try_from(out.len()).unwrap().to_le_bytes();
    let len = u32::try_from(central.len()).unwrap().to_le_bytes();
    out.extend(central);
    out.extend([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0]);
    out.extend(count);
    out.extend(count);
    out.extend(len);
    out.extend(at);
    out.extend([0, 0]);
    out
}

/// An xlsx archive whose styles copy a 1 MB format code `styles` times, and `filler` more entries, each with
/// a name, an extra field (of empty fields) and a comment of `bytes` bytes.
fn xlsx_with_directory(styles: usize, filler: usize, bytes: usize) -> Vec<u8> {
    let xfs: String = (0..styles).map(|_| r#"<xf numFmtId="164"/>"#).collect();
    let code = "0".repeat(1_000_000);
    let styles = format!(r#"<numFmts><numFmt numFmtId="164" formatCode="{code}"/></numFmts><cellXfs>{xfs}</cellXfs>"#);
    let parts = xlsx_part_list(ONE_SHEET, &sheet_relationship("worksheets/sheet1.xml"), &styles, "");
    let names: Vec<String> = (0..filler)
        .map(|i| format!("filler/{i:05}/{}", "n".repeat(bytes - 13)))
        .collect();
    let extra: Vec<u8> = std::iter::repeat_n([0xFE, 0xCA, 0, 0], bytes / 4).flatten().collect();
    let comment = vec![b'c'; bytes];
    let mut entries: Vec<StoredEntry<'_>> = parts
        .iter()
        .map(|(n, d)| (*n, d.as_slice(), &[][..], &[][..]))
        .collect();
    entries.extend(
        names
            .iter()
            .map(|n| (n.as_str(), &[][..], extra.as_slice(), comment.as_slice())),
    );
    stored_zip(&entries)
}

#[test]
fn the_central_directory_counts_toward_what_reading_may_allocate() {
    // The zip crate, calamine and this crate keep the entries' names, comments and parsed extra fields while
    // calamine reads: 1,990 entries of 1,000 bytes of each are some 50 MB, on top of 210 MB of styles.
    let file = xlsx_with_directory(210, 1990, 1000);
    assert!(file.len() < 10 * 1024 * 1024, "{}", file.len());
    assert_eq!(open(file, "x.xlsx").unwrap_err(), ReadError::TooLarge(Limit::Memory));
    // The same styles with a directory of short entries open.
    let file = xlsx_with_directory(210, 1990, 16);
    assert!(open(file, "x.xlsx").is_ok());
}

#[test]
fn entries_with_names_extra_fields_or_comments_no_workbook_has_are_refused() {
    let entry = |name: &str, extra: &[u8], comment: &[u8]| {
        let parts = xlsx_part_list(ONE_SHEET, &sheet_relationship("worksheets/sheet1.xml"), "", "");
        let mut entries: Vec<StoredEntry<'_>> = parts
            .iter()
            .map(|(n, d)| (*n, d.as_slice(), &[][..], &[][..]))
            .collect();
        entries.push((name, &[], extra, comment));
        open(stored_zip(&entries), "x.xlsx")
    };
    let empty = |n: usize| -> Vec<u8> { std::iter::repeat_n([0xFE, 0xCA, 0, 0], n / 4).flatten().collect() };
    assert!(entry(&"n".repeat(1024), &empty(4096), &[b'c'; 1024]).is_ok());
    for result in [
        entry(&"n".repeat(1025), &[], &[]),
        entry("n", &empty(4100), &[]),
        entry("n", &[], &[b'c'; 1025]),
    ] {
        assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    }
}

#[test]
fn an_entry_that_inflates_past_its_declared_size_is_an_error() {
    let cells = r#"<row r="1"><c r="A1"><v>1</v></c></row>"#;
    let mut file = xlsx(
        &[XlsxSheet {
            name: "S",
            state: None,
            xml: worksheet(cells),
        }],
        &[],
        false,
        false,
    );
    declare_size(&mut file, b"xl/worksheets/sheet1.xml", 10);
    let result = open(file, "x.xlsx").and_then(|mut book| book.read(0));
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
}

#[test]
fn broken_and_foreign_files_are_errors_not_panics() {
    assert!(matches!(
        open(b"PK\x03\x04 not really".to_vec(), "x.xlsx"),
        Err(ReadError::Corrupt(_))
    ));
    assert!(matches!(open(vec![1, 2, 3], "x.xlsx"), Err(ReadError::Corrupt(_))));
    assert_eq!(open(vec![1, 2, 3], "x.pdf").unwrap_err(), ReadError::Unsupported);
    let mut cfb = vec![0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    cfb.extend([0u8; 600]);
    assert!(matches!(open(cfb, "x.xls"), Err(ReadError::Corrupt(_))));
    // An entry flagged as encrypted (bit 0 of its flags, in the central directory).
    let mut encrypted = zip_file(&[("xl/workbook.xml", b"<workbook/>")], false);
    let at = encrypted
        .windows(4)
        .position(|w| w == [0x50, 0x4b, 0x01, 0x02])
        .unwrap();
    encrypted[at + 8] |= 1;
    assert_eq!(open(encrypted, "x.xlsx").unwrap_err(), ReadError::Encrypted);
}

/// An xlsb record: its type and length as 7-bit varints, then its data.
fn xlsb_record(typ: u16, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    if typ < 0x80 {
        out.push(u8::try_from(typ).unwrap());
    } else {
        out.push(u8::try_from(typ & 0x7F).unwrap() | 0x80);
        out.push(u8::try_from(typ >> 7).unwrap());
    }
    let mut len = data.len();
    loop {
        let low = u8::try_from(len & 0x7F).unwrap();
        len >>= 7;
        if len == 0 {
            out.push(low);
            break;
        }
        out.push(low | 0x80);
    }
    out.extend(data);
    out
}

/// An XLWideString: its length in characters, then UTF-16.
fn wide(s: &str) -> Vec<u8> {
    let units: Vec<u16> = s.encode_utf16().collect();
    let mut out = u32::try_from(units.len()).unwrap().to_le_bytes().to_vec();
    out.extend(units.iter().flat_map(|u| u.to_le_bytes()));
    out
}

/// BrtBundleSh: a visible sheet, its relationship and its name.
fn bundle_sheet(relationship: &str, name: &str) -> Vec<u8> {
    let mut d = 0u32.to_le_bytes().to_vec();
    d.extend(1u32.to_le_bytes());
    d.extend(wide(relationship));
    d.extend(wide(name));
    xlsb_record(0x009C, &d)
}

/// An xlsb archive: `workbook.bin` from the sheet records and the records after them, the relationship
/// `rId1` to `target`, and the parts given.
fn xlsb(sheets: &[u8], names: &[u8], target: &str, parts: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut workbook = sheets.to_vec();
    workbook.extend(xlsb_record(0x0090, &[]));
    workbook.extend(names);
    workbook.extend(xlsb_record(0x009D, &[0; 4]));
    let rels = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/worksheet" Target="{target}"/></Relationships>"#
    );
    let mut entries: Vec<(&str, Vec<u8>)> = vec![
        ("xl/workbook.bin", workbook),
        ("xl/_rels/workbook.bin.rels", rels.into_bytes()),
    ];
    entries.extend(parts.iter().cloned());
    let refs: Vec<(&str, &[u8])> = entries.iter().map(|(n, d)| (*n, d.as_slice())).collect();
    zip_file(&refs, true)
}

/// sharedStrings.bin: BrtBeginSst, then a BrtSSTItem for each record body given.
fn xlsb_strings(items: &[Vec<u8>]) -> Vec<u8> {
    let count = u32::try_from(items.len()).unwrap().to_le_bytes();
    let mut sst = count.to_vec();
    sst.extend(count);
    let mut out = xlsb_record(0x009F, &sst);
    for item in items {
        out.extend(xlsb_record(0x0013, item));
    }
    out
}

/// A BrtSSTItem body: no flags, then the string.
fn xlsb_item(s: &str) -> Vec<u8> {
    let mut item = vec![0];
    item.extend(wide(s));
    item
}

/// A worksheet with a number at A1 and shared string 0 at B1.
fn xlsb_sheet() -> Vec<u8> {
    let mut out = xlsb_record(0x0094, &[0; 16]);
    out.extend(xlsb_record(0x0091, &[]));
    out.extend(xlsb_record(0x0000, &[0; 4]));
    let mut real = vec![0; 8];
    real.extend(2.5f64.to_le_bytes());
    out.extend(xlsb_record(0x0005, &real));
    let mut isst = 1u32.to_le_bytes().to_vec();
    isst.extend([0; 8]);
    out.extend(xlsb_record(0x0007, &isst));
    out.extend(xlsb_record(0x0092, &[]));
    out
}

#[test]
fn xlsb_lists_and_reads_its_sheets() {
    let file = xlsb(
        &bundle_sheet("rId1", "Forside"),
        &[],
        "worksheets/sheet1.bin",
        &[
            ("xl/sharedStrings.bin", xlsb_strings(&[xlsb_item("Budget")])),
            ("xl/worksheets/sheet1.bin", xlsb_sheet()),
        ],
    );
    let mut book = open(file, "x.xlsb").unwrap();
    assert_eq!(book.format(), Format::Xlsb);
    assert_eq!(book.sheets()[0].name, "Forside");
    assert_eq!(book.read(0).unwrap().rows[0], vec![number("2.5"), text("Budget")]);
    // An xlsx with an embedded part merely named like an xlsb's workbook is still an xlsx.
    let embedded = xlsx_parts_with(
        ONE_SHEET,
        &sheet_relationship("worksheets/sheet1.xml"),
        "",
        "",
        &[("xl/embeddings/workbook.bin", b"not a workbook")],
    );
    assert_eq!(open(embedded, "x.xlsx").unwrap().format(), Format::Xlsx);
}

#[test]
fn xlsb_records_that_reuse_the_bytes_of_earlier_ones_are_refused() {
    // A long string, then records shorter than the string they claim: calamine would repeat the long one.
    let long = xlsb_item(&"x".repeat(1_000_000));
    let short = long[..2].to_vec();
    let strings = xlsb_strings(&[long, short.clone(), short.clone(), short]);
    let parts = [
        ("xl/sharedStrings.bin", strings),
        ("xl/worksheets/sheet1.bin", xlsb_sheet()),
    ];
    let file = xlsb(&bundle_sheet("rId1", "S"), &[], "worksheets/sheet1.bin", &parts);
    let result = open(file, "x.xlsb");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // A number format the same way, in styles.bin.
    let mut code = 164u16.to_le_bytes().to_vec();
    code.extend(wide(&"0".repeat(100_000)));
    let mut styles = xlsb_record(0x0267, &2u32.to_le_bytes());
    styles.extend(xlsb_record(0x002C, &code));
    styles.extend(xlsb_record(0x002C, &code[..3]));
    let parts = [("xl/styles.bin", styles), ("xl/worksheets/sheet1.bin", xlsb_sheet())];
    let file = xlsb(&bundle_sheet("rId1", "S"), &[], "worksheets/sheet1.bin", &parts);
    let result = open(file, "x.xlsb");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
}

#[test]
fn xlsb_sheet_paths_and_extern_sheets_are_counted_before_calamine_builds_them() {
    // 100 sheets that point at one 3 MB target: 300 MB of paths.
    let sheets: Vec<u8> = (0..100).flat_map(|i| bundle_sheet("rId1", &format!("S{i}"))).collect();
    let long = format!("worksheets/{}", "x".repeat(3 * 1024 * 1024));
    assert_eq!(
        open(xlsb(&sheets, &[], &long, &[]), "x.xlsb").unwrap_err(),
        ReadError::TooLarge(Limit::Memory)
    );
    assert_eq!(
        open(xlsb(&sheets, &[], "worksheets/sheet1.bin", &[]), "x.xlsb")
            .unwrap()
            .sheets()
            .len(),
        100
    );
    let mut more = sheets.clone();
    more.extend(bundle_sheet("rId1", "S100"));
    assert_eq!(
        open(xlsb(&more, &[], "worksheets/sheet1.bin", &[]), "x.xlsb").unwrap_err(),
        ReadError::TooLarge(Limit::Sheets)
    );
    // A sheet with a 1-million-character name, and 300 extern sheet entries that each copy it.
    let mut entries = 300u32.to_le_bytes().to_vec();
    entries.extend([0u8; 300 * 12]);
    let file = xlsb(
        &bundle_sheet("rId1", &"x".repeat(1_000_000)),
        &xlsb_record(0x016A, &entries),
        "worksheets/sheet1.bin",
        &[],
    );
    assert!(file.len() < 64 * 1024, "{}", file.len());
    assert_eq!(open(file, "x.xlsb").unwrap_err(), ReadError::TooLarge(Limit::Memory));
}

/// BrtName: a defined name `N` with the formula given.
fn xlsb_name(rgce: &[u8]) -> Vec<u8> {
    let mut d = vec![0u8; 9];
    d.extend(wide("N"));
    d.extend(u32::try_from(rgce.len()).unwrap().to_le_bytes());
    d.extend(rgce);
    xlsb_record(0x0027, &d)
}

#[test]
fn xlsb_defined_names_that_would_take_long_to_decode_are_refused() {
    // A number in 40,000 parentheses: calamine inserts each at the front of the text.
    let mut parens = vec![0x1E, 1, 0];
    parens.extend(std::iter::repeat_n(0x15, 40_000));
    let file = xlsb(
        &bundle_sheet("rId1", "S"),
        &xlsb_name(&parens),
        "worksheets/sheet1.bin",
        &[],
    );
    let result = open(file, "x.xlsb");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // A formula nested in formulas 65 deep: calamine decodes each level with a recursive call.
    let mut nested = vec![0x1E, 1, 0];
    for _ in 0..65 {
        let mut outer = vec![0x29];
        outer.extend(u16::try_from(nested.len()).unwrap().to_le_bytes());
        outer.extend(nested);
        nested = outer;
    }
    let file = xlsb(
        &bundle_sheet("rId1", "S"),
        &xlsb_name(&nested),
        "worksheets/sheet1.bin",
        &[],
    );
    let result = open(file, "x.xlsb");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // A plain name opens.
    let file = xlsb(
        &bundle_sheet("rId1", "S"),
        &xlsb_name(&[0x1E, 1, 0]),
        "worksheets/sheet1.bin",
        &[],
    );
    assert!(open(file, "x.xlsb").is_ok());
}

/// BrtBundleSh whose relationship id starts with a UTF-16 byte order mark, which calamine's decoding drops:
/// it finds `rId1`.
fn bundle_sheet_with_bom(name: &str) -> Vec<u8> {
    let mut id = vec![0xFF, 0xFE];
    id.extend("rId1".encode_utf16().flat_map(u16::to_le_bytes));
    let mut d = 0u32.to_le_bytes().to_vec();
    d.extend(1u32.to_le_bytes());
    d.extend(u32::try_from(id.len() / 2).unwrap().to_le_bytes());
    d.extend(id);
    d.extend(wide(name));
    xlsb_record(0x009C, &d)
}

#[test]
fn xlsb_a_relationship_id_behind_a_byte_order_mark_is_scanned_as_calamine_reads_it() {
    // It opens, as calamine reads it.
    let file = xlsb(&bundle_sheet_with_bom("S"), &[], "worksheets/sheet1.bin", &[]);
    assert_eq!(open(file, "x.xlsb").unwrap().sheets()[0].name, "S");
    // A 1-million-character name, and 300 extern sheet entries that each copy it.
    let mut entries = 300u32.to_le_bytes().to_vec();
    entries.extend([0u8; 300 * 12]);
    let file = xlsb(
        &bundle_sheet_with_bom(&"x".repeat(1_000_000)),
        &xlsb_record(0x016A, &entries),
        "worksheets/sheet1.bin",
        &[],
    );
    assert_eq!(open(file, "x.xlsb").unwrap_err(), ReadError::TooLarge(Limit::Memory));
    // A number in 40,000 parentheses.
    let mut parens = vec![0x1E, 1, 0];
    parens.extend(std::iter::repeat_n(0x15, 40_000));
    let file = xlsb(
        &bundle_sheet_with_bom("S"),
        &xlsb_name(&parens),
        "worksheets/sheet1.bin",
        &[],
    );
    let result = open(file, "x.xlsb");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // A formula nested 65 deep.
    let mut nested = vec![0x1E, 1, 0];
    for _ in 0..65 {
        let mut outer = vec![0x29];
        outer.extend(u16::try_from(nested.len()).unwrap().to_le_bytes());
        outer.extend(nested);
        nested = outer;
    }
    let file = xlsb(
        &bundle_sheet_with_bom("S"),
        &xlsb_name(&nested),
        "worksheets/sheet1.bin",
        &[],
    );
    let result = open(file, "x.xlsb");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
}

#[test]
fn xlsb_a_sheet_whose_relationship_cant_be_found_is_refused() {
    let file = xlsb(&bundle_sheet("rId2", "S"), &[], "worksheets/sheet1.bin", &[]);
    let result = open(file, "x.xlsb");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
}

#[test]
fn xlsb_text_is_counted_at_three_bytes_for_each_byte_it_is_decoded_from() {
    // A string that starts with a UTF-8 byte order mark is decoded as UTF-8, and each byte that isn't UTF-8
    // becomes a 3-byte replacement character: 300 strings of 100,000 bytes take 90 MB, not 45.
    let mut item = vec![0];
    item.extend(50_000u32.to_le_bytes());
    item.extend([0xEF, 0xBB, 0xBF]);
    item.extend(std::iter::repeat_n(0xFF, 100_000 - 3));
    let strings = xlsb_strings(&vec![item; 300]);
    // And 100 sheets whose 1.5 MB paths take 150 MB, which leaves room for 45 MB of strings but not 90.
    let sheets: Vec<u8> = (0..100).flat_map(|i| bundle_sheet("rId1", &format!("S{i}"))).collect();
    let target = format!("worksheets/{}", "x".repeat(1_500_000));
    let file = xlsb(&sheets, &[], &target, &[("xl/sharedStrings.bin", strings)]);
    assert_eq!(open(file, "x.xlsb").unwrap_err(), ReadError::TooLarge(Limit::Memory));
    // The same paths and strings of 1,000 bytes open.
    let mut item = vec![0];
    item.extend(500u32.to_le_bytes());
    item.extend(std::iter::repeat_n(0xFF, 1000));
    let file = xlsb(
        &sheets,
        &[],
        &target,
        &[("xl/sharedStrings.bin", xlsb_strings(&vec![item; 300]))],
    );
    assert_eq!(open(file, "x.xlsb").unwrap().sheets().len(), 100);
}

fn ods(content: &str) -> Vec<u8> {
    let manifest = r#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>"#;
    let content = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0" office:version="1.3"><office:automatic-styles><style:style style:name="ta1" style:family="table"><style:table-properties table:display="true"/></style:style><style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style></office:automatic-styles><office:body><office:spreadsheet>{content}</office:spreadsheet></office:body></office:document-content>"#
    );
    zip_file(
        &[
            ("mimetype", b"application/vnd.oasis.opendocument.spreadsheet"),
            ("META-INF/manifest.xml", manifest.as_bytes()),
            ("content.xml", content.as_bytes()),
        ],
        true,
    )
}

#[test]
fn ods_gives_values_dates_as_serials_and_hidden_tables() {
    let tables = r#"<table:table table:name="Forside" table:style-name="ta1"><table:table-row><table:table-cell office:value-type="string"><text:p>Budget<text:s text:c="2"/>PROJEKT</text:p></table:table-cell><table:table-cell office:value-type="float" office:value="1.005"/><table:table-cell office:value-type="date" office:date-value="2026-01-01"/><table:table-cell office:value-type="boolean" office:boolean-value="true"/><table:table-cell table:formula="of:=1/0" office:value-type="string" office:string-value="" calcext:value-type="error"><text:p>#DIV/0!</text:p></table:table-cell></table:table-row><table:table-row table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="3"/></table:table-row><table:table-row><table:table-cell table:number-columns-repeated="2" office:value-type="float" office:value="7"/></table:table-row></table:table><table:table table:name="Skjult" table:style-name="ta2"><table:table-row><table:table-cell office:value-type="float" office:value="1"/></table:table-row></table:table>"#;
    let mut book = open(ods(tables), "x.ods").unwrap();
    assert_eq!(book.format(), Format::Ods);
    let listed: Vec<(String, bool)> = book.sheets().iter().map(|s| (s.name.clone(), s.hidden)).collect();
    assert_eq!(listed, [("Forside".into(), false), ("Skjult".into(), true)]);
    let sheet = book.read(0).unwrap();
    assert_eq!(
        sheet.rows[0],
        vec![
            text("Budget  PROJEKT"),
            number("1.005"),
            number("46023"),
            Some(Cell::Bool { value: true }),
            text("#DIV/0!")
        ]
    );
    assert!(sheet.rows[1].is_empty() && sheet.rows[2].is_empty());
    assert_eq!(sheet.rows[3], vec![number("7"), number("7")]);
    assert!(book.read(1).unwrap().hidden);
}

#[test]
fn ods_repeats_beyond_what_calamine_should_allocate_are_refused_before_it_reads() {
    let bomb = r#"<table:table table:name="S"><table:table-row table:number-rows-repeated="6000"><table:table-cell table:number-columns-repeated="16384" office:value-type="float" office:value="1"/></table:table-row></table:table>"#;
    let file = ods(bomb);
    assert!(file.len() < 4096);
    assert_eq!(open(file, "x.ods").unwrap_err(), ReadError::TooLarge(Limit::Memory));
    let spaces = r#"<table:table table:name="S"><table:table-row><table:table-cell office:value-type="string"><text:p><text:s text:c="4000000000"/></text:p></table:table-cell></table:table-row></table:table>"#;
    assert_eq!(
        open(ods(spaces), "x.ods").unwrap_err(),
        ReadError::TooLarge(Limit::Memory)
    );
    // Within calamine's means but past the sheet's own limits: that sheet alone is refused.
    let far = r#"<table:table table:name="S"><table:table-row table:number-rows-repeated="6000"><table:table-cell/></table:table-row><table:table-row><table:table-cell office:value-type="float" office:value="1"/></table:table-row></table:table>"#;
    assert_eq!(
        open(ods(far), "x.ods").unwrap().read(0),
        Err(ReadError::SheetTooLarge(Limit::Rows))
    );
}

#[test]
fn ods_named_ranges_count_toward_what_calamine_may_allocate() {
    // A table calamine builds into some 200 MB of cells, within the limit on its own.
    let big = r#"<table:table table:name="S"><table:table-row table:number-rows-repeated="3500"><table:table-cell table:number-columns-repeated="1000" office:value-type="float" office:value="1"/></table:table-row></table:table>"#;
    assert!(open(ods(big), "x.ods").is_ok());
    // A million named ranges more: 48 bytes each, in a list that grows by doubling.
    let mut named = String::from("<table:named-expressions>");
    for _ in 0..1_000_000 {
        named.push_str("<table:named-range/>");
    }
    named.push_str("</table:named-expressions>");
    let file = ods(&format!("{big}{named}"));
    assert!(file.len() < 256 * 1024, "{}", file.len());
    assert_eq!(open(file, "x.ods").unwrap_err(), ReadError::TooLarge(Limit::Memory));
}

/// BIFF8 records for an `.xls` workbook stream.
fn record(typ: u16, data: &[u8]) -> Vec<u8> {
    let mut out = typ.to_le_bytes().to_vec();
    out.extend(u16::try_from(data.len()).unwrap().to_le_bytes());
    out.extend(data);
    out
}

fn bof(kind: u16) -> Vec<u8> {
    let mut d = 0x0600u16.to_le_bytes().to_vec();
    d.extend(kind.to_le_bytes());
    d.extend([0; 12]);
    record(0x0809, &d)
}

fn xls(sheets: &[(&str, u8, Vec<u8>)], strings: &[&str], date1904: bool) -> Vec<u8> {
    xls_with(sheets, strings, date1904, &[])
}

/// An `.xls` file with more records in its globals, right after the shared string table.
fn xls_with(sheets: &[(&str, u8, Vec<u8>)], strings: &[&str], date1904: bool, globals: &[u8]) -> Vec<u8> {
    let mut sst = (u32::try_from(strings.len()).unwrap()).to_le_bytes().to_vec();
    sst.extend((u32::try_from(strings.len()).unwrap()).to_le_bytes());
    for s in strings {
        sst.extend(u16::try_from(s.len()).unwrap().to_le_bytes());
        sst.push(0);
        sst.extend(s.as_bytes());
    }
    let bound_len = |name: &str| 4 + 6 + 2 + name.len();
    let mut globals_len = bof(5).len() + record(0x00FC, &sst).len() + globals.len() + 4;
    if date1904 {
        globals_len += 6;
    }
    globals_len += sheets.iter().map(|(n, _, _)| bound_len(n)).sum::<usize>();
    let mut stream = bof(5);
    if date1904 {
        stream.extend(record(0x0022, &1u16.to_le_bytes()));
    }
    let mut at = globals_len;
    let bodies: Vec<Vec<u8>> = sheets
        .iter()
        .map(|(_, _, cells)| {
            let mut body = bof(0x10);
            body.extend(cells);
            body.extend(record(0x000A, &[]));
            body
        })
        .collect();
    for ((name, state, _), body) in sheets.iter().zip(&bodies) {
        let mut d = u32::try_from(at).unwrap().to_le_bytes().to_vec();
        d.extend([*state, 0, u8::try_from(name.len()).unwrap(), 0]);
        d.extend(name.as_bytes());
        stream.extend(record(0x0085, &d));
        at += body.len();
    }
    stream.extend(record(0x00FC, &sst));
    stream.extend(globals);
    stream.extend(record(0x000A, &[]));
    assert_eq!(stream.len(), globals_len);
    for body in bodies {
        stream.extend(body);
    }
    let mut file = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
    file.create_stream("Workbook").unwrap().write_all(&stream).unwrap();
    file.flush().unwrap();
    file.into_inner().into_inner()
}

fn xls_number(row: u16, col: u16, value: f64) -> Vec<u8> {
    let mut d = row.to_le_bytes().to_vec();
    d.extend(col.to_le_bytes());
    d.extend(0u16.to_le_bytes());
    d.extend(value.to_le_bytes());
    record(0x0203, &d)
}

fn xls_string(row: u16, col: u16, index: u32) -> Vec<u8> {
    let mut d = row.to_le_bytes().to_vec();
    d.extend(col.to_le_bytes());
    d.extend(0u16.to_le_bytes());
    d.extend(index.to_le_bytes());
    record(0x00FD, &d)
}

fn xls_bool_err(row: u16, col: u16, value: u8, error: bool) -> Vec<u8> {
    let mut d = row.to_le_bytes().to_vec();
    d.extend(col.to_le_bytes());
    d.extend(0u16.to_le_bytes());
    d.extend([value, u8::from(error)]);
    record(0x0205, &d)
}

#[test]
fn xls_gives_values_hidden_sheets_and_the_date_system() {
    let mut forside = xls_string(0, 0, 0);
    forside.extend(xls_number(0, 1, 1.005)); // stored as 1.00499999999999989…
    forside.extend(xls_bool_err(0, 2, 1, false));
    forside.extend(xls_bool_err(0, 3, 0x07, true));
    forside.extend(xls_number(2, 0, -12.5));
    let file = xls(
        &[("Forside", 0, forside), ("Skjult", 1, xls_number(0, 0, 1.0))],
        &["Budget PROJEKT"],
        true,
    );
    let mut book = open(file, "gammel.xls").unwrap();
    assert_eq!(book.format(), Format::Xls);
    assert!(book.date1904());
    let listed: Vec<(String, bool)> = book.sheets().iter().map(|s| (s.name.clone(), s.hidden)).collect();
    assert_eq!(listed, [("Forside".into(), false), ("Skjult".into(), true)]);
    let sheet = book.read(0).unwrap();
    assert_eq!(
        sheet.rows[0],
        vec![
            text("Budget PROJEKT"),
            number("1.005"),
            Some(Cell::Bool { value: true }),
            Some(Cell::Error { text: "#DIV/0!".into() })
        ]
    );
    assert_eq!(sheet.rows[2], vec![number("-12.5")]);
    assert!(sheet.date1904);
}

#[test]
fn xls_that_would_make_calamine_allocate_gigabytes_is_refused_before_it_reads() {
    let mut cells = xls_number(0, 0, 1.0);
    cells.extend(xls_number(65_535, 16_000, 2.0));
    let file = xls(&[("S", 0, cells)], &[], false);
    // A compound file's sectors are 4 KB: the whole file is a few of them.
    assert!(file.len() < 64 * 1024, "{}", file.len());
    assert_eq!(open(file, "x.xls").unwrap_err(), ReadError::TooLarge(Limit::Memory));
    // Far, but within what calamine can afford: that sheet alone is refused by the sheet limits.
    let mut cells = xls_number(0, 0, 1.0);
    cells.extend(xls_number(6000, 0, 2.0));
    let mut book = open(
        xls(&[("S", 0, cells), ("T", 0, xls_number(0, 0, 3.0))], &[], false),
        "x.xls",
    )
    .unwrap();
    assert_eq!(book.read(0), Err(ReadError::SheetTooLarge(Limit::Rows)));
    assert_eq!(book.read(1).unwrap().rows[0], vec![number("3")]);
}

/// A Formula record at (row, 0) whose tokens are a number and then `tokens`.
fn xls_formula(row: u16, tokens: &[u8]) -> Vec<u8> {
    let mut rgce = vec![0x1E, 7, 0];
    rgce.extend(tokens);
    let mut d = row.to_le_bytes().to_vec();
    d.extend([0; 4]);
    d.extend(7.0f64.to_le_bytes());
    d.extend([0; 6]);
    d.extend(u16::try_from(rgce.len()).unwrap().to_le_bytes());
    d.extend(rgce);
    record(0x0006, &d)
}

/// `count` PtgAttrSpace tokens of `spaces` spaces each.
fn spaces(count: usize, spaces: u8) -> Vec<u8> {
    std::iter::repeat_n([0x19, 0x40, 0x00, spaces], count)
        .flatten()
        .collect()
}

#[test]
fn xls_records_longer_than_biff8_allows_are_refused() {
    let longest = record(0x0867, &[0; 8224]);
    let book = open(xls(&[("S", 0, longest)], &[], false), "x.xls");
    assert!(book.is_ok(), "{book:?}");
    let longer = record(0x0867, &[0; 8225]);
    let result = open(xls(&[("S", 0, longer)], &[], false), "x.xls");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
}

#[test]
fn xls_runs_of_continue_records_are_refused() {
    let continues = |n: usize| -> Vec<u8> { std::iter::repeat_n(record(0x003C, &[]), n).flatten().collect() };
    // After the shared string table: calamine takes each off the front of a list.
    let book = open(xls_with(&[("S", 0, Vec::new())], &[], false, &continues(8192)), "x.xls");
    assert!(book.is_ok(), "{book:?}");
    let result = open(xls_with(&[("S", 0, Vec::new())], &[], false, &continues(8193)), "x.xls");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // After any other record.
    let mut cells = record(0x0867, &[0; 4]);
    cells.extend(continues(8193));
    let result = open(xls(&[("S", 0, cells)], &[], false), "x.xls");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
}

#[test]
fn xls_formulas_that_calamine_would_take_long_to_decode_are_refused() {
    // Spaces typed into a formula are read as they are.
    let typed = xls_formula(0, &spaces(3, 2));
    let mut book = open(xls(&[("S", 0, typed)], &[], false), "x.xls").unwrap();
    assert_eq!(book.read(0).unwrap().rows[0], vec![number("7")]);
    // More space attributes than a formula may have.
    let many = xls_formula(0, &spaces(257, 1));
    let result = open(xls(&[("S", 0, many)], &[], false), "x.xls");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // Each formula within that, but together more moving of text than the budget: 255 spaces inserted at
    // the front of a formula 65,000 characters long, 256 times, in each of 4 formulas.
    let cells: Vec<u8> = (0..4).flat_map(|row| xls_formula(row, &spaces(256, 255))).collect();
    let result = open(xls(&[("S", 0, cells)], &[], false), "x.xls");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
}

#[test]
fn xls_defined_names_are_counted_with_their_sheets_name() {
    // A 255-character sheet name, an ExternSheet that points at it, and 200,000 defined names that refer to
    // a cell on it: calamine writes the sheet's name in front of each.
    let name = "x".repeat(255);
    let mut globals = record(0x0017, &[1, 0, 0, 0, 0, 0, 0, 0]);
    let mut lbl = vec![0u8; 14];
    lbl[4] = 7;
    lbl.extend([0, 0x3A, 0, 0, 0, 0, 0, 0]);
    let one = record(0x0018, &lbl);
    for _ in 0..200_000 {
        globals.extend(&one);
    }
    let file = xls_with(&[(&name, 0, xls_number(0, 0, 1.0))], &[], false, &globals);
    assert!(file.len() < 6 * 1024 * 1024, "{}", file.len());
    assert_eq!(open(file, "x.xls").unwrap_err(), ReadError::TooLarge(Limit::Memory));
}

#[test]
fn xls_shared_formula_ranges_are_counted_as_calamine_indexes_them() {
    // 100,000 shared formulas, each over 64 columns: calamine indexes each one under every column.
    let mut cells = Vec::new();
    for i in 0..100_000u32 {
        let row = u16::try_from(i % 65_536).unwrap().to_le_bytes();
        cells.extend(record(0x04BC, &[row[0], row[1], row[0], row[1], 0, 63, 0, 0, 0x16]));
    }
    let file = xls(&[("S", 0, cells)], &[], false);
    assert!(file.len() < 2 * 1024 * 1024, "{}", file.len());
    assert_eq!(open(file, "x.xls").unwrap_err(), ReadError::TooLarge(Limit::Memory));
}

#[test]
fn an_encrypted_office_file_is_said_to_be_encrypted() {
    let mut file = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
    file.create_stream("EncryptionInfo")
        .unwrap()
        .write_all(&[0; 64])
        .unwrap();
    file.create_stream("EncryptedPackage")
        .unwrap()
        .write_all(&[0; 64])
        .unwrap();
    file.flush().unwrap();
    assert_eq!(
        open(file.into_inner().into_inner(), "kode.xlsx").unwrap_err(),
        ReadError::Encrypted
    );
}

fn csv_sheet(bytes: Vec<u8>) -> Sheet {
    open(bytes, "eksport.csv").unwrap().read(0).unwrap()
}

/// A comma file, read with the comma named: the reader never takes the comma for a delimiter by guessing.
fn comma_sheet(bytes: Vec<u8>) -> Sheet {
    open_delimited(bytes, "eksport.csv", Some(b','))
        .unwrap()
        .read(0)
        .unwrap()
}

#[test]
fn csv_in_several_encodings_and_delimiters() {
    let expected = vec![vec![text("Konto"), text("Beløb")], vec![text("1"), text("1.234,56")]];
    let utf8 = "Konto;Beløb\r\n1;1.234,56\r\n".as_bytes().to_vec();
    assert_eq!(csv_sheet(utf8.clone()).rows, expected);
    let mut bom = vec![0xEF, 0xBB, 0xBF];
    bom.extend(&utf8);
    assert_eq!(csv_sheet(bom).rows, expected);
    let utf16 = |little: bool| {
        let mut out = if little { vec![0xFF, 0xFE] } else { vec![0xFE, 0xFF] };
        for unit in "Konto\tBeløb\n1\t1.234,56\n".encode_utf16() {
            out.extend(if little { unit.to_le_bytes() } else { unit.to_be_bytes() });
        }
        out
    };
    assert_eq!(csv_sheet(utf16(true)).rows, expected);
    assert_eq!(csv_sheet(utf16(false)).rows, expected);
    let windows_1252 = vec![
        b'K', b'o', b'n', b't', b'o', b'|', b'B', b'e', b'l', 0xF8, b'b', b'\n', b'1', b'|', b'1', b'.', b'2', b'3',
        b'4', b',', b'5', b'6',
    ];
    assert_eq!(csv_sheet(windows_1252).rows, expected);
    let book = open("a\tb\nx\ty\n".as_bytes().to_vec(), "x.tsv").unwrap();
    assert_eq!(book.sheets()[0].name, "x");
    let quoted = comma_sheet(
        "navn,note\n\"Hansen, Jens\",\"to\nlinjer\"\n,\n3,\n"
            .as_bytes()
            .to_vec(),
    );
    assert_eq!(
        quoted.rows,
        vec![
            vec![text("navn"), text("note")],
            vec![text("Hansen, Jens"), text("to\nlinjer")],
            vec![],
            vec![text("3")]
        ]
    );
}

#[test]
fn csv_that_ends_inside_a_quoted_field_is_refused() {
    let unclosed = "Konto;Beløb\n\"1010;100\n1020;200\n1030;300\n";
    let result = open(unclosed.as_bytes().to_vec(), "eksport.csv");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // A quote inside an unquoted field is text, and a doubled quote inside a quoted one is a quote.
    let closed = "Konto;Note\n1010;5\" skrue\n1020;\"a;\"\"b\"\"\"\n";
    assert_eq!(
        csv_sheet(closed.as_bytes().to_vec()).rows,
        vec![
            vec![text("Konto"), text("Note")],
            vec![text("1010"), text("5\" skrue")],
            vec![text("1020"), text("a;\"b\"")]
        ]
    );
}

#[test]
fn a_semicolon_file_keeps_its_decimal_commas_when_some_rows_end_in_a_semicolon() {
    // One row in seven has a trailing semicolon; every amount has a decimal comma and a thousands dot.
    let file = |amount: &dyn Fn(usize) -> String| {
        let mut file = String::from("Konto;Beløb\n");
        for i in 0..14 {
            let end = if i % 7 == 6 { ";" } else { "" };
            file.push_str(&format!("10{i:02};{}{end}\n", amount(i)));
        }
        file
    };
    let rows = csv_sheet(file(&|i| format!("1.{i:03},50")).into_bytes()).rows;
    assert_eq!(rows[0], vec![text("Konto"), text("Beløb")]);
    assert_eq!(rows[1], vec![text("1000"), text("1.000,50")]);
    assert_eq!(rows[7], vec![text("1006"), text("1.006,50")]);
    // Amounts that are all like 12,34 could be two whole numbers each, as in a one-column file: a person says.
    assert!(matches!(
        open(file(&|i| format!("{i},50")).into_bytes(), "eksport.csv"),
        Err(ReadError::NeedsDelimiter(_))
    ));
}

#[test]
fn danish_files_keep_their_decimal_commas() {
    // One column of amounts: a person says whether it is one, or a comma file ("7.461,1" is a price and a
    // quantity in English), and with one column named, a comma between digits stays in its amount.
    assert!(matches!(
        open("Beløb\r\n1.234,56\r\n99,50\r\n".as_bytes().to_vec(), "eksport.csv"),
        Err(ReadError::NeedsDelimiter(_))
    ));
    let mut named = open_delimited(
        "Beløb\r\n1.234,56\r\n99,50\r\n".as_bytes().to_vec(),
        "eksport.csv",
        None,
    )
    .unwrap();
    assert_eq!(
        named.read(0).unwrap().rows,
        vec![vec![text("Beløb")], vec![text("1.234,56")], vec![text("99,50")]]
    );
    // A bank export without a header, every amount with a decimal comma, one with a thousands dot.
    assert_eq!(
        csv_sheet(
            "1010;99,50\n1020;12,00\n1030;-7,25\n1040;-1.234,56\n"
                .as_bytes()
                .to_vec()
        )
        .rows,
        vec![
            vec![text("1010"), text("99,50")],
            vec![text("1020"), text("12,00")],
            vec![text("1030"), text("-7,25")],
            vec![text("1040"), text("-1.234,56")]
        ]
    );
    // A header with a comma in it, quoted.
    let rows = csv_sheet(
        "Dato;Tekst;\"Beløb, kr.\"\n02-01-2026;Husleje;-12.500,00\n03-01-2026;El;-1.234,56\n"
            .as_bytes()
            .to_vec(),
    )
    .rows;
    assert_eq!(rows[0], vec![text("Dato"), text("Tekst"), text("Beløb, kr.")]);
    assert_eq!(rows[2], vec![text("03-01-2026"), text("El"), text("-1.234,56")]);
    // Text with a comma in it, quoted.
    assert_eq!(
        csv_sheet(
            "Tekst;Beløb\n\"Husleje, januar\";12.500,00\nLøn;25.000,00\n"
                .as_bytes()
                .to_vec()
        )
        .rows,
        vec![
            vec![text("Tekst"), text("Beløb")],
            vec![text("Husleje, januar"), text("12.500,00")],
            vec![text("Løn"), text("25.000,00")]
        ]
    );
    // Unquoted, any comma but an amount's could separate columns too: a comma file with a stray semicolon on its
    // lines looks the same. So could one after an amount with "kr" after it. A person says which.
    for file in [
        "Dato;Tekst;Beløb, kr.\n02-01-2026;Husleje;-12.500,00\n03-01-2026;El;-1.234,56\n",
        "Tekst;Beløb\nHusleje, januar;12.500,00\nLøn;25.000,00\n",
        "Tekst;Beløb\nLøn;12.500,00 kr\n",
        "1010;99,50\n1020;12,00\n1030;-7,25\n",
    ] {
        assert!(
            matches!(
                open(file.as_bytes().to_vec(), "eksport.csv"),
                Err(ReadError::NeedsDelimiter(_))
            ),
            "{file:?}"
        );
    }
}

#[test]
fn english_comma_files_read_when_the_comma_is_named() {
    // Guessed, a comma file is refused: its commas could be decimal commas or thousands separators.
    let file = "name,amount,note\nAlice,1234.56,\"rent, January\"\nBob,-99.5,\n";
    assert!(matches!(
        open(file.as_bytes().to_vec(), "x.csv"),
        Err(ReadError::NeedsDelimiter(_))
    ));
    let rows = comma_sheet(
        "name,amount,note\nAlice,1234.56,\"rent, January\"\nBob,-99.5,\n"
            .as_bytes()
            .to_vec(),
    )
    .rows;
    assert_eq!(
        rows,
        vec![
            vec![text("name"), text("amount"), text("note")],
            vec![text("Alice"), text("1234.56"), text("rent, January")],
            vec![text("Bob"), text("-99.5")]
        ]
    );
    // Numbers only, under a header.
    assert_eq!(
        comma_sheet("id,qty,price\n1,2,3.50\n2,10,12\n".as_bytes().to_vec()).rows,
        vec![
            vec![text("id"), text("qty"), text("price")],
            vec![text("1"), text("2"), text("3.50")],
            vec![text("2"), text("10"), text("12")]
        ]
    );
    // Quoted numbers.
    assert_eq!(
        comma_sheet("\"1\",\"2\"\n\"3\",\"4\"\n".as_bytes().to_vec()).rows,
        vec![vec![text("1"), text("2")], vec![text("3"), text("4")]]
    );
}

#[test]
fn csv_whose_encoding_cannot_be_told_is_refused() {
    // UTF-8, with one stray Windows-1252 byte: reading it all as Windows-1252 would garble "ø".
    let mut mixed = "Konto;By\n1010;Søborg\n".as_bytes().to_vec();
    mixed.extend([b'1', b'0', b'2', b'0', b';', b'K', 0xF8, b'g', b'e', b'\n']);
    let result = open(mixed, "eksport.csv");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // UTF-16 without a byte order mark: every other byte is NUL.
    let utf16: Vec<u8> = "Konto;Beløb\n1010;12,50\n"
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect();
    let result = open(utf16, "eksport.csv");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // A NUL in UTF-8 text.
    let result = open(b"Konto;Bel\0b\n1;2\n".to_vec(), "eksport.csv");
    assert!(matches!(result, Err(ReadError::Corrupt(_))), "{result:?}");
    // Windows-1252 in which one pair of bytes happens to be valid UTF-8 (Ø and a no-break space): the bytes
    // that aren't UTF-8 outnumber it.
    let windows_1252 = b"Navn;Bel\xF8b\n\xD8\xA0Hansen;1.012,50\n\xC6r\xF8;7,25\n".to_vec();
    assert_eq!(
        csv_sheet(windows_1252).rows,
        vec![
            vec![text("Navn"), text("Beløb")],
            vec![text("Ø\u{a0}Hansen"), text("1.012,50")],
            vec![text("Ærø"), text("7,25")]
        ]
    );
    // Windows-1252 with no UTF-8 in it still reads, Danish letters and the euro sign included.
    let windows_1252 = vec![
        b'B', b'y', b';', b'B', b'e', b'l', 0xF8, b'b', b'\n', 0xC6, b'r', b'\xF8', b';', 0x80, b'5', b'\n',
    ];
    assert_eq!(
        csv_sheet(windows_1252).rows,
        vec![vec![text("By"), text("Beløb")], vec![text("Ærø"), text("€5")]]
    );
}

#[test]
fn csv_beyond_the_limits_is_refused() {
    let rows: String = (0..5001).map(|i| format!("{i};x\n")).collect();
    assert_eq!(
        open(rows.into_bytes(), "x.csv").unwrap_err(),
        ReadError::SheetTooLarge(Limit::Rows)
    );
    let wide: String = (0..201).map(|i| i.to_string()).collect::<Vec<_>>().join(";");
    assert_eq!(
        open(format!("{wide}\n{wide}\n").into_bytes(), "x.csv").unwrap_err(),
        ReadError::SheetTooLarge(Limit::Columns)
    );
    let ok: String = (0..5000).map(|i| format!("{i};x\n")).collect();
    assert_eq!(csv_sheet(ok.into_bytes()).rows.len(), 5000);
}

#[test]
fn json_arrays_and_ndjson_become_a_sheet_with_a_header_row() {
    let array =
        r#"[{"konto": "1", "beløb": 1234.50, "note": null}, {"beløb": -1e3, "ny": true, "liste": [1, {"a": 2}]}]"#;
    let sheet = open(array.as_bytes().to_vec(), "x.json").unwrap().read(0).unwrap();
    assert_eq!(
        sheet.rows,
        vec![
            vec![text("konto"), text("beløb"), text("note"), text("ny"), text("liste")],
            vec![text("1"), number("1234.50")],
            vec![
                None,
                number("-1e3"),
                None,
                Some(Cell::Bool { value: true }),
                text(r#"[1, {"a": 2}]"#)
            ],
        ]
    );
    let ndjson = "{\"a\": 1}\n\n{\"b\": \"x\\ny\"}\r\n";
    let sheet = open(ndjson.as_bytes().to_vec(), "x.ndjson").unwrap().read(0).unwrap();
    assert_eq!(
        sheet.rows,
        vec![vec![text("a"), text("b")], vec![number("1")], vec![None, text("x\ny")]]
    );
    assert!(matches!(open(b"42".to_vec(), "x.json"), Err(ReadError::Corrupt(_))));
    assert!(matches!(open(b"[1, 2]".to_vec(), "x.json"), Err(ReadError::Corrupt(_))));
    assert!(matches!(
        open(b"[{\"a\": 1}] trailing".to_vec(), "x.json"),
        Err(ReadError::Corrupt(_))
    ));
}

#[test]
fn json_beyond_the_limits_is_refused_as_it_streams() {
    let objects: String = (0..5000)
        .map(|i| format!("{{\"n\": {i}}}"))
        .collect::<Vec<_>>()
        .join(",");
    assert_eq!(
        open(format!("[{objects}]").into_bytes(), "x.json").unwrap_err(),
        ReadError::SheetTooLarge(Limit::Rows)
    );
    let keys: String = (0..201).map(|i| format!("\"k{i}\": {i}")).collect::<Vec<_>>().join(",");
    assert_eq!(
        open(format!("{{{keys}}}").into_bytes(), "x.ndjson").unwrap_err(),
        ReadError::SheetTooLarge(Limit::Columns)
    );
}

#[test]
fn two_sheets_with_one_name_are_refused() {
    // Sheets are read by name: two named alike would read the first twice. Names differing in case are distinct.
    let sheets = |a: &str, b: &str| {
        format!(r#"<sheet name="{a}" sheetId="1" r:id="rId1"/><sheet name="{b}" sheetId="2" r:id="rId2"/>"#)
    };
    let rels = format!(
        "{}{}",
        sheet_relationship("worksheets/sheet1.xml"),
        r#"<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>"#
    );
    let file = xlsx_parts(&sheets("Budget", "Budget"), &rels, "", "");
    assert_eq!(
        open(file, "x.xlsx").unwrap_err(),
        ReadError::Corrupt("two sheets have the same name".into())
    );
    let file = xlsx_parts(&sheets("Ark", "ark"), &rels, "", "");
    assert_eq!(open(file, "x.xlsx").unwrap().sheets().len(), 2);
}

#[test]
fn the_sheet_view_shows_formulas_beside_the_values_shared_ones_written_out_for_each_cell() {
    let cells = r#"<row r="1"><c r="A1"><v>2</v></c><c r="B1"><f t="shared" ref="B1:B3" si="0">A1*2</f><v>4</v></c><c r="C1" t="str"><f>"Sum: "&amp;SUM(B1:B3)</f><v>Sum: 12</v></c></row><row r="2"><c r="A2"><v>1</v></c><c r="B2"><f t="shared" si="0"/><v>2</v></c></row><row r="3"><c r="A3"><v>3</v></c><c r="B3"><f t="shared" si="0"/><v>6</v></c></row>"#;
    let file = xlsx(
        &[XlsxSheet {
            name: "Ark1",
            state: None,
            xml: worksheet(cells),
        }],
        &[],
        false,
        false,
    );
    let size = u64::try_from(file.len()).unwrap();
    let view = omnie_files::view::view_from_bytes(file, "Formler.xlsx", size, None).unwrap();
    let shown = view.sheet.unwrap();
    assert_eq!(
        shown.rows[0][1],
        Some(omnie_files::view::ViewCell::Number { n: "4".into() })
    );
    assert_eq!(
        shown.formulas,
        vec![
            (0, 1, "A1*2".to_owned()),
            (0, 2, r#""Sum: "&SUM(B1:B3)"#.to_owned()),
            (1, 1, "A2*2".to_owned()),
            (2, 1, "A3*2".to_owned()),
        ]
    );
    assert!(!shown.formulas_left_out);

    // Only the part that can be shown is read, and no more text than asked for is kept.
    let mut book = open(
        xlsx(
            &[XlsxSheet {
                name: "Ark1",
                state: None,
                xml: worksheet(cells),
            }],
            &[],
            false,
            false,
        ),
        "Formler.xlsx",
    )
    .unwrap();
    let first_row = book.formulas(0, 1, 2, 1000).unwrap();
    assert_eq!(first_row.cells, vec![(0, 1, "A1*2".to_owned())]);
    let little = book.formulas(0, 10, 10, 6).unwrap();
    assert_eq!((little.cells.len(), little.left_out), (1, true));
}

#[test]
fn a_delimited_file_has_no_formulas() {
    let view = omnie_files::view::view_from_bytes(b"=SUM(A1)\n".to_vec(), "x.csv", 9, None).unwrap();
    let shown = view.sheet.unwrap();
    assert!(shown.formulas.is_empty() && !shown.formulas_left_out);
}
