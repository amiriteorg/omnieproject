//! The workbook export in the browser's module, natively (ADR-0009): `write_workbook_bytes` against
//! `omnie_files::xlsx_write::write_xlsx` called directly, and the codes. The wasm parity run (tests/parity.mjs) holds
//! the wasm build to the same cases, byte for byte.

#[path = "common/book_cases.rs"]
mod book_cases;
#[path = "common/document_cases.rs"]
mod document_cases;

use book_cases::{Want, cases};
use omnie_files::xlsx_write::{Book, write_xlsx};
use omnie_files::{Cell, SheetReader, open};
use omnie_wasm::{write_document_bytes, write_workbook_bytes};

#[test]
fn every_case_gives_the_bytes_or_the_code_the_desktop_gives() {
    let mut bytes_cases = 0;
    let mut code_cases = 0;
    for case in cases() {
        let got = write_workbook_bytes(&case.json);
        match case.want {
            Want::Bytes => {
                let book: Book = serde_json::from_str(&case.json).unwrap();
                assert_eq!(got.unwrap(), write_xlsx(&book).unwrap(), "{}", case.name);
                bytes_cases += 1;
            }
            Want::Code(code) => {
                assert_eq!(got.unwrap_err(), code, "{}", case.name);
                code_cases += 1;
            }
        }
    }
    assert!(bytes_cases >= 3 && code_cases >= 5);
}

#[test]
fn the_same_book_gives_the_same_bytes() {
    let json = &cases()[0].json;
    assert_eq!(write_workbook_bytes(json), write_workbook_bytes(json));
}

#[test]
fn the_bytes_read_back_with_the_sheets_the_page_named() {
    let all = cases();
    let bytes = write_workbook_bytes(&all[0].json).unwrap();
    assert!(bytes.starts_with(b"PK\x03\x04"));
    let mut read = open(bytes, "export.xlsx").unwrap();
    let names: Vec<String> = read.sheets().iter().map(|s| s.name.clone()).collect();
    assert_eq!(names.first().map(String::as_str), Some("Projekter"));
    assert_eq!(names.len(), 7);
    let list = read.read(0).unwrap();
    // The list's sheet starts with its name; its column heads are in row 3.
    assert_eq!(list.cell(0, 0), Some(&Cell::text("Projekter")));
    assert_eq!(list.cell(2, 0), Some(&Cell::text("Nr.")));
}

#[test]
fn the_webviews_calculation_is_written_with_its_formulas_and_reads_back() {
    // apps/desktop/src/lib/calculation-case.json, which the webview's tests build (calculation-file.test.ts): every
    // formula one the writer takes, and each read back beside the figure Omnie cached for it.
    let json = include_str!("../../../apps/desktop/src/lib/calculation-case.json");
    let bytes = write_workbook_bytes(json).unwrap();
    let view = omnie_files::view::view_from_bytes(bytes.clone(), "kalkulation.xlsx", bytes.len() as u64, None).unwrap();
    let sheet = view.sheet.unwrap();
    assert_eq!(view.sheets[0].name, "Kalkulation");
    let n = |s: &str| Some(omnie_files::view::ViewCell::Number { n: s.into() });
    let t = |s: &str| Some(omnie_files::view::ViewCell::Text(s.into()));
    assert_eq!(sheet.rows[0][0], t("omnie-calculation:1"));
    // Row 11 (from 1): Stålkonsol, 2 × 450.5 = 901 for one unit, × 12 = 10812.
    assert_eq!(
        sheet.rows[10][1..8],
        [
            t("Stålkonsol"),
            n("2"),
            t("stk"),
            n("450.5"),
            t("2"),
            n("901"),
            n("10812")
        ]
    );
    let formula = |r: usize, c: usize| {
        sheet
            .formulas
            .iter()
            .find(|(fr, fc, _)| (*fr, *fc) == (r, c))
            .map(|(_, _, f)| f.as_str())
    };
    assert_eq!(formula(10, 6), Some("C11*E11"));
    assert_eq!(formula(12, 6), Some("SUMPRODUCT(C11:C14,E11:E14)*C13/100"));
    assert_eq!(formula(9, 8), Some("ROUND(G10*100/(100-$C$5),ROUND(-LOG10($C$6),0))"));
    assert_eq!(formula(3, 9), Some("SUM(H10,H15)"));
    // A line or a surcharge written in the type's empty last row is worked out as the others.
    assert_eq!(
        formula(13, 6),
        Some("IF(E14=\"\",IF(D14=$A$8,SUMPRODUCT(C11:C14,E11:E14)*C14/100,\"\"),C14*E14)")
    );
    // Every figure is a formula: 4 totals, 4 for each type and 2 for its empty last row, 2 for each line, 1 for each
    // budget line and what is on none.
    assert_eq!(sheet.formulas.len(), 4 + 2 * (4 + 2) + 5 * 2 + 3 + 1);
    assert!(!sheet.formulas_left_out);
}

#[test]
fn the_webviews_budget_is_written_with_its_formulas_and_reads_back() {
    // apps/desktop/src/lib/budget-case.json, which the webview's tests build (budget-file.test.ts): a revision beside
    // the budget it revises, each figure a formula the writer takes, read back beside the figure Omnie cached for it.
    let json = include_str!("../../../apps/desktop/src/lib/budget-case.json");
    let bytes = write_workbook_bytes(json).unwrap();
    let view = omnie_files::view::view_from_bytes(bytes.clone(), "budget.xlsx", bytes.len() as u64, None).unwrap();
    let sheet = view.sheet.unwrap();
    assert_eq!(view.sheets[0].name, "Budget");
    let n = |s: &str| Some(omnie_files::view::ViewCell::Number { n: s.into() });
    let t = |s: &str| Some(omnie_files::view::ViewCell::Text(s.into()));
    assert_eq!(sheet.rows[0][0], t("omnie-budget:1"));
    // Row 12 (from 1): Montage, 1250000 before, 1450000 now, 200000 more.
    assert_eq!(
        sheet.rows[11][1..6],
        [t("1"), t("Montage"), n("1250000"), n("1450000"), n("200000")]
    );
    let formula = |r: usize, c: usize| {
        sheet
            .formulas
            .iter()
            .find(|(fr, fc, _)| (*fr, *fc) == (r, c))
            .map(|(_, _, f)| f.as_str())
    };
    assert_eq!(formula(5, 5), Some("E6-D6"));
    assert_eq!(formula(6, 3), Some("D17"));
    assert_eq!(formula(8, 4), Some("IF(E6>0,E8/E6*100,\"\")"));
    assert_eq!(formula(8, 5), Some("IF(D9=\"\",\"\",IF(E9=\"\",\"\",E9-D9))"));
    assert_eq!(formula(14, 5), Some("0-D15"));
    assert_eq!(formula(16, 4), Some("SUM(E12:E16)"));
    // Every figure is a formula: the revenue's change, 3 each for cost, DB, DG and the total, and the change of each
    // line, the three kept and the one removed.
    assert_eq!(sheet.formulas.len(), 1 + 3 * 4 + 4);
    assert!(!sheet.formulas_left_out);
}

#[test]
fn every_document_gives_the_bytes_or_the_code() {
    let mut bytes_cases = 0;
    let mut code_cases = 0;
    for case in document_cases::cases() {
        let got = write_document_bytes(&case.json);
        match case.want {
            document_cases::Want::Bytes => {
                let document: omnie_files::pdf_write::Document = serde_json::from_str(&case.json).unwrap();
                assert_eq!(
                    got.unwrap(),
                    omnie_files::pdf_write::write_pdf(&document).unwrap(),
                    "{}",
                    case.name
                );
                bytes_cases += 1;
            }
            document_cases::Want::Code(code) => {
                assert_eq!(got.unwrap_err(), code, "{}", case.name);
                code_cases += 1;
            }
        }
    }
    assert!(bytes_cases >= 3 && code_cases >= 5);
}

#[test]
fn the_webviews_offer_is_a_pdf_that_says_its_prices() {
    // apps/desktop/src/lib/offer-case.json, which the webview's tests build (offer-document.test.ts).
    let json = include_str!("../../../apps/desktop/src/lib/offer-case.json");
    let bytes = write_document_bytes(json).unwrap();
    let pdf = std::str::from_utf8(&bytes).unwrap();
    assert!(pdf.starts_with("%PDF-1.7\n") && pdf.ends_with("%%EOF\n"));
    for said in [
        "(Tilbud: Altaner, Testvej 12)",
        "(44.400,00)",
        "(I alt inkl. moms)",
        "(Side 1 af 1)",
        "(Tilbud nr.)",
    ] {
        assert!(pdf.contains(said), "{said}");
    }
    // Saved, so no draft's mark; and the no-break space before "kr." is WinAnsi's \240.
    assert!(!pdf.contains("(UDKAST)"));
    assert!(pdf.contains("(65.000,00\\240kr.)"));
}
