//! The workbook export in the browser's module, natively (ADR-0009): `write_workbook_bytes` against
//! `omnie_files::xlsx_write::write_xlsx` called directly, and the codes. The wasm parity run (tests/parity.mjs) holds
//! the wasm build to the same cases, byte for byte.

#[path = "common/book_cases.rs"]
mod book_cases;

use book_cases::{Want, cases};
use omnie_files::xlsx_write::{Book, write_xlsx};
use omnie_files::{Cell, SheetReader, open};
use omnie_wasm::write_workbook_bytes;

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
    assert_eq!(names.len(), 6);
    let list = read.read(0).unwrap();
    assert_eq!(list.cell(0, 0), Some(&Cell::text("Nr.")));
}
