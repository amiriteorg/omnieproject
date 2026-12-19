//! Invented workbooks and bad inputs for the native tests and the wasm parity run. No real client data. The
//! xlsx files come from `omnie_files::xlsx_write`; the ods, xls and xlsb files are built in memory the way
//! `crates/omnie-files/tests/readers.rs` builds them (no spreadsheet file is committed anywhere).
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::indexing_slicing)]

mod formats;

use omnie_files::xlsx_write::{Book, Line, Look, Page, Value, write_xlsx};
use omnie_files::{Cell, Sheet};

type Row = Vec<Option<Cell>>;

fn t(text: &str) -> Option<Cell> {
    Some(Cell::text(text))
}

fn n(text: &str) -> Option<Cell> {
    Some(Cell::number(text))
}

fn named(name: &str, rows: Vec<Row>) -> Sheet {
    Sheet {
        name: name.into(),
        hidden: false,
        date1904: false,
        rows,
    }
}

const HEAD: [&str; 4] = ["Altaner", "Budget PROJEKT", "Revideret projekt", "Indt./udg. til dato"];

fn head_row(extra: &[&str]) -> Row {
    let mut row = vec![None];
    row.extend(HEAD.iter().chain(extra.iter()).map(|h| t(h)));
    row
}

/// The smallest sheet the Budgetark parser reads.
fn simple() -> Sheet {
    sheet_of("001 - Testvej 1", ["1000", "1100", "500"], ["600", "650.25", "300"])
}

/// The smallest sheet again, for another project: its title, then the figures of Indtægter i alt and Omkostninger i alt
/// (Budget PROJEKT, Revideret projekt, til dato).
fn sheet_of(title: &str, income: [&str; 3], costs: [&str; 3]) -> Sheet {
    let [i1, i2, i3] = income;
    let [c1, c2, c3] = costs;
    named(
        "Forside",
        vec![
            vec![None, t(title)],
            head_row(&[]),
            vec![None, t("Indtægter")],
            vec![None, t("Entreprisesum"), n(i1), n(i2), n(i3)],
            vec![None, t("Indtægter i alt"), n(i1), n(i2), n(i3)],
            vec![None, t("1 - Materialer"), n(c1), n(c2), n(c3)],
            vec![None, t("Omkostninger i alt"), n(c1), n(c2), n(c3)],
        ],
    )
}

/// Cost lines, groups and months, with Danish letters in the names, and an unsigned change order.
fn with_months() -> Sheet {
    let row = |label: &str, figures: [Option<&str>; 7]| {
        let mut row = vec![None, t(label)];
        row.extend(figures.iter().map(|f| f.and_then(n)));
        row
    };
    let sums = [
        Some("1000"),
        Some("1000"),
        Some("600"),
        None,
        Some("200"),
        Some("400"),
        None,
    ];
    let with_change = [
        Some("1050"),
        Some("1050"),
        Some("600"),
        None,
        Some("200"),
        Some("400"),
        None,
    ];
    let costs = [
        Some("450"),
        Some("450"),
        Some("220"),
        Some("10"),
        Some("130"),
        Some("80"),
        None,
    ];
    named(
        "Forside",
        vec![
            vec![None, t("002 - Prøvevej 2")],
            head_row(&["Før opstart", "Marts 2026", "April", "Maj"]),
            vec![None, t("Indtægter")],
            row("Entreprisesum", sums),
            // A change order not yet signed, for Tillæg: approved revenue leaves it out, the sheet's own total counts it.
            row(
                "Tillægsaftale nr. 1 Ekstra trappe (ikke underskrevet)",
                [Some("50"), Some("50"), Some("0"), None, None, None, None],
            ),
            row("Indtægter i alt", with_change),
            vec![None, t("Eksterne omkostninger")],
            row(
                "1 - Beton",
                [
                    Some("100"),
                    Some("100"),
                    Some("130"),
                    Some("10"),
                    Some("60"),
                    Some("60"),
                    None,
                ],
            ),
            row(
                "2 - Stål",
                [Some("200"), Some("200"), Some("50"), None, Some("50"), None, None],
            ),
            row(
                "Altaner TOTAL:",
                [
                    Some("300"),
                    Some("300"),
                    Some("180"),
                    Some("10"),
                    Some("110"),
                    Some("60"),
                    None,
                ],
            ),
            row("3 - VVS", [Some("50"), Some("50"), None, None, None, None, None]),
            row(
                "Eksterne omkostninger",
                [
                    Some("350"),
                    Some("350"),
                    Some("180"),
                    Some("10"),
                    Some("110"),
                    Some("60"),
                    None,
                ],
            ),
            row(
                "Montage altaner (Timeløn)",
                [Some("100"), Some("100"), Some("40"), None, Some("20"), Some("20"), None],
            ),
            row("Omkostninger i alt", costs),
        ],
    )
}

fn payments() -> Sheet {
    named(
        "Faktureringsskema",
        vec![
            vec![t("Kunde: Testkunde ApS"), None, None, t("Tilbudsnr.:"), n("4711")],
            vec![t("kunde@example.invalid"), None, None, t("Sælger:"), t("NN")],
            vec![t("Projekt: Testvej 1")],
            vec![
                t("Kontraktsum, jf. entreprisekontrakt af 1. marts 2026"),
                None,
                n("1000"),
            ],
            vec![None, t("Inkl. moms"), t("Ekskl. moms"), t("Dato"), t("Nr."), t("Beløb")],
            vec![
                t("Betaling ved underskrift"),
                n("500"),
                n("400"),
                n("46083"),
                t("1043"),
                n("400"),
            ],
            vec![t("Betaling ved godkendt aflevering"), n("750"), n("600")],
            vec![t("Faktureret:"), None, n("400")],
            vec![t("Ej Faktureret:"), None, n("700")],
        ],
    )
}

fn hours() -> Sheet {
    named(
        "Timeregistrering",
        vec![
            vec![t("001 - Testvej 1")],
            vec![None, t("Antal timer"), t("Antal"), t("Samlet timer")],
            vec![t("Altaner")],
            vec![t("Montage af altan"), n("6.5"), n("2"), n("13")],
            vec![t("Samlet timetal budget"), None, None, n("13")],
            vec![t("Samlet timetal produceret"), None, None, n("0")],
            vec![t("Forbrugte timer (kommer fra Øko)"), None, None, n("0")],
        ],
    )
}

fn page(sheet: &Sheet) -> Page {
    Page {
        name: sheet.name.clone(),
        rows: sheet
            .rows
            .iter()
            .map(|row| Line {
                cells: row
                    .iter()
                    .map(|cell| match cell {
                        Some(Cell::Text { text }) => Some(Value::Text {
                            text: text.clone(),
                            input: false,
                        }),
                        Some(Cell::Number { text }) => Some(Value::Amount {
                            amount: text.clone(),
                            input: false,
                        }),
                        _ => None,
                    })
                    .collect(),
                look: Look::Plain,
            })
            .collect(),
        freeze_rows: 0,
        freeze_columns: 0,
        hidden_columns: vec![],
    }
}

fn workbook(sheets: &[Sheet]) -> Vec<u8> {
    let book = Book {
        sheets: sheets.iter().map(page).collect(),
    };
    write_xlsx(&book).unwrap_or_default()
}

/// A deterministic run of bytes that is no file format.
fn noise(len: usize) -> Vec<u8> {
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    (0..len)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state.to_le_bytes()[3]
        })
        .collect()
}

/// Workbooks that read as a Budgetark or say why not: (file name, bytes).
pub fn workbooks() -> Vec<(&'static str, Vec<u8>)> {
    let book = workbook(&[simple()]);
    let cut = book.get(..book.len() / 2).unwrap_or_default().to_vec();
    vec![
        ("001 - Testvej 1.xlsx", book),
        ("002 - Prøvevej 2.xlsx", workbook(&[with_months()])),
        ("003 - Med skemaer.xlsx", workbook(&[simple(), payments(), hours()])),
        ("004 - Kun skema.xlsx", workbook(&[payments()])),
        ("005 - Afbrudt.xlsx", cut),
        ("006 - Testvej 1.ods", formats::ods(&simple())),
        ("007 - Testvej 1.xls", formats::xls(&simple())),
        ("008 - Testvej 1.xlsb", formats::xlsb(&simple())),
        (
            "009 - Tredjevej 3.xlsx",
            workbook(&[sheet_of(
                "003 - Tredjevej 3",
                ["2500", "2600.50", "900"],
                ["1800", "1900", "1250.75"],
            )]),
        ),
    ]
}

/// Files that are encrypted, or the shapes that once made calamine panic or fail oddly (the inputs of
/// `crates/omnie-files/tests/readers.rs`): (file name, bytes).
pub fn hostile() -> Vec<(&'static str, Vec<u8>)> {
    let mut cfb_zeros = vec![0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    cfb_zeros.extend([0u8; 600]);
    vec![
        ("encrypted-package.xlsx", formats::encrypted_package()),
        ("encrypted-entry.xlsx", formats::encrypted_entry()),
        ("cfb-zeros.xls", cfb_zeros),
        ("pk-not-really.xlsx", b"PK\x03\x04 not really".to_vec()),
        ("three-bytes.xlsx", vec![1, 2, 3]),
        ("three-bytes.pdf", vec![1, 2, 3]),
    ]
}

/// Each valid workbook cut at a few offsets and with bytes flipped, deterministically: (file name, bytes).
pub fn mangled() -> Vec<(String, Vec<u8>)> {
    let mut out = Vec::new();
    for (file, bytes) in workbooks().into_iter().filter(|(f, _)| !f.contains("005")) {
        let len = bytes.len();
        // The extension stays last: the reader picks its format by it.
        let (stem, ext) = file.rsplit_once('.').unwrap();
        let named = |what: String| format!("{stem} ({what}).{ext}");
        for (label, at) in [
            ("q1", len / 4),
            ("half", len / 2),
            ("q3", len * 3 / 4),
            ("minus1", len - 1),
        ] {
            out.push((named(format!("cut {label}")), bytes[..at].to_vec()));
        }
        for k in 1..=3usize {
            // One byte inverted, at a fixed spread of positions.
            let mut one = bytes.clone();
            let at = (len * k / 4 + k * 7) % len;
            one[at] ^= 0xFF;
            out.push((named(format!("flip byte {at}")), one));
        }
        // Every 97th byte inverted (the header's too), then every 13th.
        for step in [97usize, 13] {
            let mut many = bytes.clone();
            for at in (0..len).step_by(step) {
                many[at] ^= 0xA5;
            }
            out.push((named(format!("flip every {step}th")), many));
        }
    }
    out
}

/// One byte over the reader's limit, which must be refused without being read.
pub fn too_large() -> (&'static str, Vec<u8>) {
    let len = usize::try_from(omnie_files::limits::FILE_BYTES).unwrap() + 1;
    ("too-large.xlsx", vec![0; len])
}

/// Bad inputs: (file name, bytes).
pub fn bad_inputs() -> Vec<(&'static str, Vec<u8>)> {
    vec![
        ("random.xlsx", noise(4096)),
        ("empty.xlsx", Vec::new()),
        ("random.csv", noise(300)),
        ("zip-header-only.xlsx", b"PK\x03\x04".to_vec()),
    ]
}
