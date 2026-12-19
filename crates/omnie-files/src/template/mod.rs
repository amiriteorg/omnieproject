//! The Budgetark workbook's other sheets (DESK-068): the payment plan ("Faktureringsskema",
//! [`parse_payment_plan`]), the hours ("Timeregistrering", [`parse_hours`]) and the offer ("Tilbud", [`parse_offer`],
//! with its calculation, [`parse_calculation`]), found beside the Projektbudget by [`find_companions`].
//!
//! Nothing here is found by a fixed cell address: real files shift columns, and merged and empty cells move things.
//! Each figure is found by its label or its column heading, compared as [`header_key`] compares them (case, spacing
//! and punctuation don't matter: "Inkl.moms" is "Inkl. moms", "Faktureret :" is "Faktureret:").
//!
//! These parsers are not ports of `packages/budgetark`: they exist only here, and their output is the read model's
//! own (`omnie_core::sheets`).
//!
//! Privacy: the payment plan's header block names the customer (name, e-mail, phone, CVR). It is never read: the
//! parser reads only the contract sum's line above the column headings, and below them every text it keeps passes
//! [`looks_personal`] first.

mod find;
mod hours;
mod offer;
mod payment_plan;

pub use find::{Companions, find_companions};
pub use hours::parse_hours;
pub use offer::{parse_calculation, parse_offer};
pub use payment_plan::parse_payment_plan;

use omnie_core::Amount;
use omnie_core::overview::SheetValue;

use crate::budgetark::{civil_from_days, header_key, js};
use std::collections::HashMap;

use unicode_normalization::UnicodeNormalization;

use crate::cell::{Cell, Sheet, cell_ref};
use crate::number::{excel_amount, plain_decimal};
use crate::typed::{NumberStyle, parse_amount};

/// A label or heading as it is compared.
fn key(text: &str) -> String {
    header_key(text)
}

/// A cell's text, its spaces collapsed; `None` for a blank cell, text that is only spaces, and anything that isn't
/// text (a formula placeholder that came out as "" is blank too).
fn text_at(sheet: &Sheet, row: usize, col: usize) -> Option<String> {
    match sheet.cell(row, col) {
        Some(Cell::Text { text }) => {
            let text = js::collapse(text);
            (!text.is_empty()).then_some(text)
        }
        _ => None,
    }
}

/// An exact decimal as a figure: too large where it has more than 18 integer digits.
fn figure(plain: &str) -> SheetValue {
    match Amount::parse(plain) {
        Ok(amount) => SheetValue::of(amount),
        Err(_) => SheetValue::TooLarge,
    }
}

/// A cell as a figure, to `places` decimals: a number; text typed as one ("125.000,00", "18,0", "18.5"); blank
/// where the cell is blank or only spaces; an error where it holds anything else (text, #REF!, TRUE).
fn value(cell: Option<&Cell>, places: usize) -> SheetValue {
    match cell {
        None => SheetValue::Blank,
        Some(Cell::Number { text }) => excel_amount(text, places).map_or(SheetValue::Error, |plain| figure(&plain)),
        Some(Cell::Text { text }) => {
            let text = js::trim(text);
            if text.is_empty() {
                return SheetValue::Blank;
            }
            parse_amount(text, NumberStyle::Danish)
                .or_else(|| parse_amount(text, NumberStyle::English))
                .and_then(|a| excel_amount(&a.to_string(), places))
                .map_or(SheetValue::Error, |plain| figure(&plain))
        }
        Some(Cell::Error { .. } | Cell::Bool { .. }) => SheetValue::Error,
    }
}

/// Whether a cell holds a figure (a number, or text that reads as one).
fn is_figure(cell: Option<&Cell>) -> bool {
    matches!(value(cell, 6), SheetValue::Amount { .. } | SheetValue::TooLarge)
}

/// A text cell: its column, its text (spaces collapsed) and its key.
#[derive(Debug, Clone)]
struct Text {
    col: usize,
    text: String,
    key: String,
    /// [`looks_personal`], worked out once per distinct text of the sheet.
    personal: bool,
}

/// A sheet with what every lookup needs worked out once: each row's texts and keys, and from each cell, the next
/// figure and the next cell with anything in it to its right. Every lookup after is a step, so a parse is linear in
/// the sheet's size however its cells are filled (a sheet of 200,000 labels included).
struct Grid<'a> {
    sheet: &'a Sheet,
    texts: Vec<Vec<Text>>,
    /// `next_figure[r][c]`: the first column at or after `c` holding a figure.
    next_figure: Vec<Vec<Option<usize>>>,
    /// `next_filled[r][c]`: the first column at or after `c` holding anything (a text of only spaces is nothing).
    next_filled: Vec<Vec<Option<usize>>>,
}

impl<'a> Grid<'a> {
    fn new(sheet: &'a Sheet) -> Grid<'a> {
        let mut texts = Vec::with_capacity(sheet.rows.len());
        let mut next_figure = Vec::with_capacity(sheet.rows.len());
        let mut next_filled = Vec::with_capacity(sheet.rows.len());
        let mut seen: HashMap<String, (String, bool)> = HashMap::new();
        for (r, row) in sheet.rows.iter().enumerate() {
            texts.push(
                (0..row.len())
                    .filter_map(|c| {
                        text_at(sheet, r, c).map(|text| {
                            let (key, personal) = seen
                                .entry(text.clone())
                                .or_insert_with(|| (key(&text), looks_personal(&text)))
                                .clone();
                            Text {
                                col: c,
                                key,
                                personal,
                                text,
                            }
                        })
                    })
                    .collect(),
            );
            let (mut figure, mut filled) = (vec![None; row.len() + 1], vec![None; row.len() + 1]);
            for c in (0..row.len()).rev() {
                let cell = sheet.cell(r, c);
                let blank = match cell {
                    None => true,
                    Some(Cell::Text { text }) => js::trim(text).is_empty(),
                    _ => false,
                };
                let next = |v: &Vec<Option<usize>>| v.get(c + 1).copied().flatten();
                let here_figure = !blank && (!matches!(cell, Some(Cell::Text { .. })) || is_figure(cell));
                let f = if here_figure { Some(c) } else { next(&figure) };
                let l = if blank { next(&filled) } else { Some(c) };
                if let (Some(fs), Some(ls)) = (figure.get_mut(c), filled.get_mut(c)) {
                    *fs = f;
                    *ls = l;
                }
            }
            next_figure.push(figure);
            next_filled.push(filled);
        }
        Grid {
            sheet,
            texts,
            next_figure,
            next_filled,
        }
    }

    fn rows(&self) -> usize {
        self.sheet.rows.len()
    }

    fn texts(&self, row: usize) -> &[Text] {
        self.texts.get(row).map_or(&[], Vec::as_slice)
    }

    fn cell(&self, row: usize, col: usize) -> Option<&Cell> {
        self.sheet.cell(row, col)
    }

    fn after(table: &[Vec<Option<usize>>], row: usize, col: usize) -> Option<usize> {
        table.get(row)?.get(col.checked_add(1)?).copied().flatten()
    }

    /// The column of the first figure right of a cell in its row: text that isn't a number is passed over
    /// ("Budget", "timer").
    fn figure_right(&self, row: usize, col: usize) -> Option<usize> {
        Grid::after(&self.next_figure, row, col)
    }

    /// The first figure right of a cell, as [`Grid::figure_right`] finds it; blank where there is none.
    fn value_right(&self, row: usize, col: usize, places: usize) -> SheetValue {
        self.figure_right(row, col)
            .map_or(SheetValue::Blank, |c| value(self.cell(row, c), places))
    }

    /// The first cell right of a label with anything in it, and its figure: text that isn't a figure ("ca. 110.000")
    /// is unknown, and its cell is added to `unreadable`. `None` where the row has nothing further right.
    fn filled_right(
        &self,
        row: usize,
        col: usize,
        places: usize,
        unreadable: &mut Vec<String>,
    ) -> Option<(usize, SheetValue)> {
        let c = Grid::after(&self.next_filled, row, col)?;
        let found = value(self.cell(row, c), places);
        if found == SheetValue::Error {
            unreadable.push(cell_ref(row, c));
        }
        Some((c, found))
    }

    /// A total's figure: the first cell right of its label with anything in it, or where there is none, the number
    /// under the label. Text there that isn't a figure ("ca. 40") is unknown, never not filled in, and its cell is
    /// added to `unreadable`.
    fn total_beside(&self, row: usize, col: usize, places: usize, unreadable: &mut Vec<String>) -> SheetValue {
        match Grid::after(&self.next_filled, row, col) {
            Some(c) => {
                let found = value(self.cell(row, c), places);
                if found == SheetValue::Error {
                    unreadable.push(cell_ref(row, c));
                }
                found
            }
            None => match self.cell(row.saturating_add(1), col) {
                cell @ Some(Cell::Number { .. }) => value(cell, places),
                _ => SheetValue::Blank,
            },
        }
    }
}

fn is_zero(v: SheetValue) -> bool {
    matches!(v, SheetValue::Amount { amount } if amount.is_zero())
}

/// Blank or 0: nothing in it.
fn is_empty(v: SheetValue) -> bool {
    v == SheetValue::Blank || is_zero(v)
}

/// A date cell: "YYYY-MM-DD" where it is a date (a day number, from 1900 or 1904 as the workbook counts, or a date
/// typed as text: "02.03.2026", "2/3-26", "2026-03-02"); anything else in it is text, never kept as a date
/// ("afventer", a phone number typed there), for the row's check and its notes. Both `None` for a blank or an error.
fn date_cell(cell: Option<&Cell>, date1904: bool) -> (Option<String>, Option<String>) {
    match cell {
        Some(Cell::Number { text }) => match js::day_serial(text) {
            Some(serial) => {
                let (y, m, d) = civil_from_days(serial - if date1904 { 24_107 } else { 25_569 });
                (Some(format!("{y:04}-{m:02}-{d:02}")), None)
            }
            None => (None, plain_decimal(text)),
        },
        Some(Cell::Text { text }) => {
            let text = js::collapse(text);
            if text.is_empty() {
                (None, None)
            } else {
                match date_from_text(&text) {
                    Some(iso) => (Some(iso), None),
                    None => (None, Some(text)),
                }
            }
        }
        _ => (None, None),
    }
}

/// "02.03.2026", "2-3-26", "2/3/2026" (day first, as Danish dates are) and "2026-03-02", as "2026-03-02".
fn date_from_text(text: &str) -> Option<String> {
    let parts: Vec<&str> = text.split(['.', '-', '/']).map(str::trim).collect();
    let [a, b, c] = parts.as_slice() else { return None };
    let number = |s: &str| -> Option<u32> {
        (!s.is_empty() && s.len() <= 4 && s.bytes().all(|b| b.is_ascii_digit()))
            .then(|| s.parse().ok())
            .flatten()
    };
    let (year, month, day) = if a.len() == 4 {
        (number(a)?, number(b)?, number(c)?)
    } else {
        let year = number(c)?;
        let year = if c.len() == 2 { 2000 + year } else { year };
        (year, number(b)?, number(a)?)
    };
    ((1900..=2200).contains(&year) && (1..=12).contains(&month) && (1..=31).contains(&day))
        .then(|| format!("{year:04}-{month:02}-{day:02}"))
}

/// A cell's text or number as text: an invoice number.
fn plain_text(cell: Option<&Cell>) -> Option<String> {
    match cell {
        Some(Cell::Text { text }) => {
            let text = js::collapse(text);
            (!text.is_empty()).then_some(text)
        }
        Some(Cell::Number { text }) => plain_decimal(text),
        _ => None,
    }
}

/// Words that name a person's contact or bank details, as whole words ("Kunde", "Bygherrens", "Tlf/mobil", "Telefonnr.",
/// "Kundenavn", "kontonr"), or glued to a name that follows them with its capital ("KundeJens"). Not as the start of
/// a longer word: "Mobilkran", "Bygherremøde", "Kundeønske" and "Kontaktflade" are ordinary work. "Mobil" alone is a
/// phone only before a number or as a label ("Mobil 1234", "Mobil:"), not as a word ("Mobil stillads").
const CONTACT_WORDS: [&str; 36] = [
    "kunde",
    "kunden",
    "kundens",
    "kundenavn",
    "kundenr",
    "bygherre",
    "bygherren",
    "bygherrens",
    "kontakt",
    "kontaktperson",
    "tlf",
    "tlfnr",
    "telefon",
    "telefonnr",
    "telefonnummer",
    "mobilnr",
    "mobilnummer",
    "email",
    "adresse",
    "cvr",
    "cvrnr",
    "senr",
    "attention",
    "privat",
    "privatadresse",
    "kontonr",
    "kontonummer",
    "regnr",
    "iban",
    "swift",
    "bankkonto",
    "att",
    "ejer",
    "ejeren",
    "ejers",
    "konto",
];

/// The header block's other labels, as a text's first word written as a label ("Mail:", "Att.", "Projekt:", "EAN:",
/// "Reg."), not as a word in a sentence ("Mail fra Øko om faktura").
const LABEL_WORDS: [&str; 14] = [
    "mail",
    "att",
    "navn",
    "projekt",
    "adm",
    "administrator",
    "sælger",
    "rådgiver",
    "tilbudsnr",
    "tilbudsnummer",
    "ean",
    "eannr",
    "reg",
    "mobil",
];

/// The endings of a Danish street's name, before its house number ("Eksempelvej 12", "Nyhavn 12", "Strandboulevarden
/// 1", "Skovbrynet 12", "Rosenparken 4"); alone as a word, after another capitalised one ("Holmens Kanal 2", "Ved
/// Stranden 12", "Israels Plads 3", "Islands Brygge 12").
const STREETS: [&str; 43] = [
    "vej",
    "vejen",
    "gade",
    "gaden",
    "allé",
    "alléen",
    "alle",
    "alleen",
    "vænge",
    "vænget",
    "stræde",
    "strædet",
    "plads",
    "pladsen",
    "boulevard",
    "boulevarden",
    "torv",
    "torvet",
    "bakke",
    "bakken",
    "kanal",
    "kanalen",
    "strand",
    "stranden",
    "havn",
    "havnen",
    "bryn",
    "brynet",
    "park",
    "parken",
    "toft",
    "toften",
    "vang",
    "vangen",
    "sti",
    "stien",
    "holm",
    "holmen",
    "brygge",
    "bryggen",
    "linie",
    "linien",
    "strøget",
];

/// The endings that make a street of a word in lower case too ("strandvejen 12"): never a common word on its own
/// ("plads 20", "kranplads 2").
const LOWER_STREETS: [&str; 21] = [
    "vej",
    "vejen",
    "gade",
    "gaden",
    "allé",
    "alléen",
    "alle",
    "alleen",
    "stræde",
    "strædet",
    "boulevard",
    "boulevarden",
    "brygge",
    "bryggen",
    "strand",
    "stranden",
    "kanal",
    "kanalen",
    "torvet",
    "havnen",
    "strøget",
];

/// Towns written in lower case or short beside a postcode ("2100 kbh ø", "Kbh. Ø 2100", "2800 kgs lyngby").
const TOWNS: [&str; 19] = [
    "kbh",
    "københavn",
    "frb",
    "frederiksberg",
    "aarhus",
    "århus",
    "odense",
    "aalborg",
    "esbjerg",
    "vejle",
    "kolding",
    "horsens",
    "randers",
    "roskilde",
    "hellerup",
    "valby",
    "kgs",
    "kongens",
    "lyngby",
];

/// Words before a number that may make it a reference, not a phone: "Ordre 12345678", "Faktura 10432026", "Sag
/// 2026-0042", "uge 51-52 2026", "Pos. 12345678". Only in a shape a Danish phone number can't have (see
/// [`is_reference`]).
const REFERENCES: [&str; 16] = [
    "uge",
    "sag",
    "sagsnr",
    "tilbud",
    "tilbudsnr",
    "ordre",
    "ordrenr",
    "faktura",
    "fakturanr",
    "bilag",
    "bilagsnr",
    "varenr",
    "rekv",
    "rekvnr",
    "pos",
    "ref",
];

/// Words before a number that make it an amount: "Kontraktsum 12500000", "Tillæg ekskl. moms 12.345.678". Only in a
/// shape a Danish phone number can't have.
const AMOUNT_WORDS: [&str; 11] = [
    "kr",
    "dkk",
    "kontraktsum",
    "beløb",
    "alt",
    "total",
    "sum",
    "pris",
    "moms",
    "ekskl",
    "inkl",
];

/// Characters that show as nothing, dropped before anything is looked for ("22\u{200B}33…" is "2233…").
fn is_invisible(c: char) -> bool {
    matches!(c, '\u{00AD}' | '\u{200B}'..='\u{200F}' | '\u{2060}'..='\u{2064}' | '\u{FEFF}')
}

/// Characters between a number's digit groups: spaces of any kind (tabs and line breaks too), dashes of any kind
/// ("-", "‐", "‑", "‒", "–", "—", "−"), ".", "/", brackets ("(22) 33 44 55"), the middle dot, and, in a phone's shape
/// only ([`is_weak`]), ",", "_", ":", ";", "|", "~", "'", "*", "+" and "\\". Up to three of them in a row are one
/// separator ("010203 - 1234", "22  33  44  55").
fn is_number_separator(c: char) -> bool {
    c.is_whitespace()
        || matches!(
            c,
            '-' | '\u{2010}'
                ..='\u{2015}'
                    | '\u{2212}'
                    | '.'
                    | '/'
                    | '('
                    | ')'
                    | '\u{00B7}'
                    | '\u{2022}'
                    | ','
                    | '_'
                    | ':'
                    | ';'
                    | '|'
                    | '~'
                    | '\''
                    | '*'
                    | '+'
                    | '\\'
        )
}

/// What a run of separator characters stands for: ":" for a clock's or a phone's colon, "," for another of the
/// separators a phone's shape alone may have, "." for a dot, "/" for a slash, "-" for a dash, " " for spaces and
/// brackets.
fn separator_kind(run: &[char]) -> char {
    if run.contains(&':') && run.iter().all(|&c| c == ':' || c.is_whitespace()) {
        ':'
    } else if run
        .iter()
        .any(|&c| matches!(c, ',' | '_' | ':' | ';' | '|' | '~' | '\'' | '*' | '+' | '\\'))
    {
        ','
    } else if run.contains(&'.') || run.iter().any(|&c| matches!(c, '\u{00B7}' | '\u{2022}')) {
        '.'
    } else if run.contains(&'/') {
        '/'
    } else if run
        .iter()
        .any(|&c| matches!(c, '-' | '\u{2010}'..='\u{2015}' | '\u{2212}'))
    {
        '-'
    } else {
        ' '
    }
}

/// Whether a separator is one a phone's shape alone may have: not between a list of single digits.
fn is_weak(s: char) -> bool {
    matches!(s, ',' | ':')
}

/// Whether three digit groups are a date: day, month and year ("15.04.2026", "10/11 2026") or year, month and day
/// ("2026-03-01").
fn is_date(groups: &[&str], seps: &[char]) -> bool {
    let n = |g: &str| g.parse::<u32>().ok();
    let ([a, b, c], [s1, s2]) = (groups, seps) else {
        return false;
    };
    let date_sep = |s: char| matches!(s, '.' | '-' | '/');
    let (day, month, year, ok) = if a.len() == 4 {
        (
            n(c),
            n(b),
            n(a),
            date_sep(*s1) && date_sep(*s2) && b.len() <= 2 && c.len() <= 2,
        )
    } else {
        (
            n(a),
            n(b),
            n(c),
            date_sep(*s1) && (date_sep(*s2) || *s2 == ' ') && a.len() <= 2 && b.len() <= 2 && c.len() == 4,
        )
    };
    ok && day.is_some_and(|d| (1..=31).contains(&d))
        && month.is_some_and(|m| (1..=12).contains(&m))
        && year.is_some_and(|y| (1900..=2200).contains(&y))
}

/// The word just before `at`, looked for only in the 24 characters before it (so a long text costs no more than a
/// short one), lower case.
fn word_before(chars: &[char], at: usize) -> String {
    let from = at.saturating_sub(24);
    let before: String = chars
        .get(from..at)
        .unwrap_or(&[])
        .iter()
        .collect::<String>()
        .to_lowercase();
    before
        .split(|c: char| !c.is_alphanumeric())
        .rfind(|w| !w.is_empty())
        .unwrap_or("")
        .to_owned()
}

/// Whether text right after a number makes it an amount: "kr", "DKK", ",-".
fn amount_after(chars: &[char], end: usize) -> bool {
    let after: String = chars
        .get(end..)
        .unwrap_or(&[])
        .iter()
        .take(5)
        .collect::<String>()
        .to_lowercase();
    let after = after.trim_start();
    after.starts_with("kr") || after.starts_with("dkk") || after.starts_with(",-")
}

/// Whether ten digits are a CPR number: a valid day and month, then four.
fn is_cpr(digits: &str) -> bool {
    let n = |r: std::ops::Range<usize>| digits.get(r).and_then(|d| d.parse::<u32>().ok());
    digits.len() == 10
        && n(0..2).is_some_and(|d| (1..=31).contains(&d))
        && n(2..4).is_some_and(|m| (1..=12).contains(&m))
}

/// Whether a run's groups hold a Danish phone's shape: 2-2-2-2, 4-4 or 2-3-3 however separated, or one block of eight
/// that doesn't start with 0 or 1 (Danish numbers start with 2 to 9).
fn has_phone_shape(refs: &[&str]) -> bool {
    let pairs = refs.windows(4).any(|w| w.iter().all(|g| g.len() == 2));
    let halves = refs.windows(2).any(|w| w.iter().all(|g| g.len() == 4));
    let thirds = refs
        .windows(3)
        .any(|w| matches!(w, [a, b, c] if a.len() == 2 && b.len() == 3 && c.len() == 3));
    let block = refs
        .iter()
        .any(|g| g.len() == 8 && !g.starts_with('0') && !g.starts_with('1'));
    pairs || halves || thirds || block
}

/// Whether a run a reference word names is a reference, never a phone: after "uge", weeks (1 to 53) and a year
/// ("uge 51-52 2026"); after another reference word, one block of eight starting 0 or 1 ("Ordre 12345678") or a year
/// and four ("Sag 2026-0042"). A phone's shape after it ("Ordre 22 33 44 55", "Faktura 22334455") is a phone: privacy
/// wins.
fn is_reference(word: &str, refs: &[&str], seps: &[char]) -> bool {
    if !REFERENCES.contains(&word) {
        return false;
    }
    let year = |g: &str| g.len() == 4 && g.parse::<u32>().is_ok_and(|y| (1900..=2200).contains(&y));
    let case_year = |g: &str| g.len() == 4 && g.parse::<u32>().is_ok_and(|y| (1990..=2035).contains(&y));
    // A year (1990 to 2035), a dash and four starting with 0: a case or offer number ("Sag 2026-0042"). Not 2045-6789: 20xx and 21xx
    // are Danish mobiles.
    if word != "uge"
        && matches!((refs, seps), ([a, b], [s]) if case_year(a) && b.len() == 4 && b.starts_with('0') && matches!(s, '-' | '/'))
    {
        return true;
    }
    if has_phone_shape(refs) {
        return false;
    }
    if word == "uge" {
        // Weeks 1 to 53 and at most one year, and nothing a phone's or CPR's shape once the spaces are taken out
        // ("uge 20 21 2022" is 20212022).
        let weeks = refs
            .iter()
            .all(|g| (g.len() <= 2 && g.parse::<u32>().is_ok_and(|w| (1..=53).contains(&w))) || year(g));
        let years = refs.iter().filter(|g| g.len() == 4).count();
        // A year comes last ("uge 51-52 2026"), never among the weeks ("uge 1 2026 22 33").
        let year_last = refs.iter().rev().skip(1).all(|g| g.len() <= 2);
        let mut joined: Vec<String> = vec![String::new()];
        for (k, g) in refs.iter().enumerate() {
            if let Some(last) = joined.last_mut() {
                last.push_str(g);
            }
            if seps.get(k).is_some_and(|s| !matches!(s, ' ' | '\u{00A0}' | '\u{202F}')) {
                joined.push(String::new());
            }
        }
        let parts: Vec<&str> = joined.iter().map(String::as_str).collect();
        return weeks && years <= 1 && year_last && !has_phone_shape(&parts) && !parts.iter().any(|p| is_cpr(p));
    }
    matches!((refs, seps), ([one], []) if one.len() == 8)
}

/// Whether a text holds a phone, CVR, CPR or bank account number. Every run of digit groups is looked at once, and
/// the work per run is bounded, so a text of any length is read in linear time.
///
/// A phone: eight digits in whole groups however spaced, dashed or dotted (2-2-2-2, 4-4, 2-3-3, one block of 8;
/// with "," or "_" between them only as 2-2-2-2 or 4-4); with "+" before, eight or more; ten starting "45" or twelve
/// starting "0045". A CPR number: six and four ("010203-1234", "010203 1234") or ten digits in whole groups that read
/// as a day and a month and four more ("0102031234", "0102 03 1234"). Not one: a date; an amount (",00" after it, or
/// "kr" after it or an amount's word before it where it isn't a phone's shape: "12.500.000 kr", "Kontraktsum
/// 12500000"); a reference ([`is_reference`]). A space before thousands parts a label's number from an amount ("Rate
/// 2 1.250.000").
fn has_long_number(chars: &[char]) -> bool {
    let mut i = 0;
    while i < chars.len() {
        if !chars.get(i).is_some_and(char::is_ascii_digit) {
            i += 1;
            continue;
        }
        let start = i;
        // The run's end and its digits counted first, without allocating: most runs are short and done with here.
        let mut digits = 0_usize;
        while let Some(&c) = chars.get(i) {
            if c.is_ascii_digit() {
                digits += 1;
                i += 1;
            } else if is_number_separator(c) {
                // Up to three separator characters, then a digit: one separator.
                let len = chars
                    .get(i..)
                    .unwrap_or(&[])
                    .iter()
                    .take(3)
                    .take_while(|&&c| is_number_separator(c))
                    .count();
                if chars.get(i + len).is_some_and(char::is_ascii_digit) {
                    i += len;
                } else {
                    break;
                }
            } else {
                break;
            }
        }
        if digits < 8 {
            continue;
        }
        // The run's groups and where each starts.
        let (mut groups, mut seps, mut starts): (Vec<String>, Vec<char>, Vec<usize>) =
            (vec![String::new()], Vec::new(), vec![start]);
        let run = chars.get(start..i).unwrap_or(&[]);
        let mut k = 0;
        while k < run.len() {
            let c = run.get(k).copied().unwrap_or(' ');
            if c.is_ascii_digit() {
                if let Some(g) = groups.last_mut() {
                    g.push(c);
                }
                k += 1;
            } else {
                let len = run
                    .get(k..)
                    .unwrap_or(&[])
                    .iter()
                    .take_while(|c| !c.is_ascii_digit())
                    .count();
                seps.push(separator_kind(run.get(k..k + len).unwrap_or(&[])));
                groups.push(String::new());
                k += len;
                starts.push(start + k);
            }
        }
        // "Rate 2 1.250.000": a label's number, a space, then a true thousands amount (dots between groups of exactly
        // three to the end): parted there. Never after "+", and never where the whole run has a phone's shape
        // ("22 33.44.55", "22 334.455").
        let plus = start > 0 && chars.get(start - 1) == Some(&'+');
        let refs: Vec<&str> = groups.iter().map(String::as_str).collect();
        let thousands_from = |k: usize| {
            let after = refs.get(k + 1..).unwrap_or(&[]);
            let dots = seps.get(k + 1..).unwrap_or(&[]);
            after.len() >= 2
                && after.first().is_some_and(|g| (1..=3).contains(&g.len()))
                && after.iter().skip(1).all(|g| g.len() == 3)
                && dots.iter().all(|&d| d == '.')
        };
        let split = if plus || has_phone_shape(&refs) {
            None
        } else {
            // Only a label's own number, one group of one or two digits, before it ("Jens 22 33 4.455" is no amount).
            Some(0).filter(|&k| {
                matches!(seps.get(k), Some(' ' | '\u{00A0}' | '\u{202F}'))
                    && refs.first().is_some_and(|g| g.len() <= 2)
                    && thousands_from(k)
            })
        };
        let parts: Vec<(usize, Vec<String>, Vec<char>)> = match split {
            Some(k) => vec![
                (
                    start,
                    groups.get(..=k).unwrap_or(&[]).to_vec(),
                    seps.get(..k).unwrap_or(&[]).to_vec(),
                ),
                (
                    starts.get(k + 1).copied().unwrap_or(start),
                    groups.get(k + 1..).unwrap_or(&[]).to_vec(),
                    seps.get(k + 1..).unwrap_or(&[]).to_vec(),
                ),
            ],
            None => vec![(start, groups.clone(), seps.clone())],
        };
        for (from, groups, seps) in &parts {
            let end = from + groups.iter().map(String::len).sum::<usize>() + seps.len();
            let plus = *from > 0 && chars.get(from - 1) == Some(&'+');
            if run_is_personal(chars, *from, end, plus, groups, seps) {
                return true;
            }
        }
    }
    false
}

fn run_is_personal(chars: &[char], start: usize, end: usize, plus: bool, groups: &[String], seps: &[char]) -> bool {
    let refs: Vec<&str> = groups.iter().map(String::as_str).collect();
    if refs.iter().map(|g| g.len()).sum::<usize>() < 8 {
        return false;
    }
    if plus {
        return true;
    }
    let before = word_before(chars, start);
    if is_reference(&before, &refs, seps) {
        return false;
    }
    // A decimal part: one ",00" at the end of an amount ("22,33,44,55" has three commas: a phone).
    let decimal = matches!((seps.last(), refs.last()), (Some(','), Some(d)) if d.len() <= 2)
        && seps.iter().filter(|&&s| is_weak(s)).count() == 1;
    let cued = amount_after(chars, end) || AMOUNT_WORDS.contains(&before.as_str());
    if (decimal || cued) && !has_phone_shape(&refs) {
        return false;
    }
    // "Kontraktsum 12.500.000": thousands 2-3-3 with dots, starting with 1, and a cue: eight digits starting with 1
    // are no Danish number, and no CPR or account either. Starting with 2 to 9 they could be a phone: held.
    let whole = refs.len() - usize::from(decimal);
    let dotted_from_one = whole == 3
        && matches!(refs.get(..3), Some([a, b, c]) if a.len() == 2 && a.starts_with('1') && b.len() == 3 && c.len() == 3)
        && seps.get(..2).is_some_and(|d| d.iter().all(|&s| s == '.'));
    if (decimal || cued) && dotted_from_one {
        return false;
    }
    // "0046 701234567": an international number dialled with 00, ten digits or more.
    if refs.first().is_some_and(|g| g.starts_with("00")) && refs.iter().map(|g| g.len()).sum::<usize>() >= 10 {
        return true;
    }
    // "1234 1234567890": a bank's registration number and an account number.
    if refs
        .windows(2)
        .any(|w| matches!(w, [a, b] if a.len() == 4 && (7..=10).contains(&b.len())))
    {
        return true;
    }
    // Dates out, the rest split where they were. A date followed by a dash and four digits is a birth date and a
    // CPR's last four, however separated ("01.02.2003-1234", "01.02.2003 1234", "1/2/2003 1234").
    let mut keep = vec![true; refs.len()];
    let mut g = 0;
    while g + 2 < refs.len() {
        if is_date(refs.get(g..g + 3).unwrap_or(&[]), seps.get(g..g + 2).unwrap_or(&[])) {
            if seps.get(g + 2).is_some_and(|&s| matches!(s, '-' | ' ' | '/' | '.'))
                && refs.get(g + 3).is_some_and(|n| n.len() == 4)
            {
                return true;
            }
            keep.iter_mut().skip(g).take(3).for_each(|k| *k = false);
            g += 3;
        } else {
            g += 1;
        }
    }
    // Times of day out ("07:30-15:30"): an hour and minutes with a colon, not between other colons (a phone written
    // "22:33:44:55" has nothing else between its pairs), and only where every colon in the run joins such a pair
    // ("22:33 44:55" is a phone: 44:55 is no time).
    let clock_at = |g: usize| {
        matches!(refs.get(g..g + 2), Some([h, m]) if h.len() <= 2 && m.len() == 2
            && h.parse::<u32>().is_ok_and(|h| h <= 23) && m.parse::<u32>().is_ok_and(|m| m <= 59))
    };
    let all_clocks = seps
        .iter()
        .enumerate()
        .filter(|(_, s)| **s == ':')
        .all(|(g, _)| clock_at(g));
    let mut g = 0;
    while all_clocks && g + 1 < refs.len() {
        let colon = seps.get(g) == Some(&':');
        let alone = g.checked_sub(1).and_then(|p| seps.get(p)) != Some(&':') && seps.get(g + 1) != Some(&':');
        if colon && alone && clock_at(g) {
            keep.iter_mut().skip(g).take(2).for_each(|k| *k = false);
            g += 2;
        } else {
            g += 1;
        }
    }
    for (k, r) in refs.iter().enumerate() {
        if !keep.get(k).copied().unwrap_or(false) {
            continue;
        }
        // One block: a phone with the country code, or ten digits (an account number, a CPR number).
        if r.len() == 10 || (r.len() == 12 && r.starts_with("0045")) {
            return true;
        }
        // Six and four, however separated: a CPR number.
        let next = refs.get(k + 1);
        if r.len() == 6 && next.is_some_and(|n| n.len() == 4) && keep.get(k + 1).copied().unwrap_or(false) {
            return true;
        }
        // Whole groups of eight digits in all (with "," or "_" between them only as 2-2-2-2 or 4-4), or of ten that
        // read as a CPR number.
        let mut sum = 0;
        let mut joined = String::new();
        for b in k..refs.len() {
            if !keep.get(b).copied().unwrap_or(false) {
                break;
            }
            let part = refs.get(b).copied().unwrap_or("");
            sum += part.len();
            joined.push_str(part);
            if sum == 8 {
                let inner = seps.get(k..b).unwrap_or(&[]);
                // A list of single digits ("1,2,3,4,5,6,7,8") is no phone; groups of two or more are.
                let shaped = refs
                    .get(k..=b)
                    .is_some_and(|w| w.iter().all(|x| x.len() >= 2) || w.len() == 1);
                if !inner.iter().any(|&s| is_weak(s)) || shaped {
                    return true;
                }
            }
            if sum == 10 && is_cpr(&joined) {
                return true;
            }
            if sum >= 10 {
                break;
            }
        }
    }
    false
}

/// An e-mail address however it is written: "@" (and look-alikes, once normalised), "(at)", "[at]", "{at}", "<at>",
/// "(a)", "snabel-a", " at " before a domain or a mail provider ("jens at example.dk", "jens hansen at gmail", "at …
/// dot dk"), " på " before a provider ("jens på gmail"), or a domain on its own ("jens.hansen gmail.com"). Not the
/// Danish "at" before an ordinary word ("Husk at mail tegninger", "Nok at live op").
fn has_address(lower: &str) -> bool {
    if ["@", "(at)", "[at]", "{at}", "<at>", "(a)", "snabel-a", "snabel a"]
        .iter()
        .any(|m| lower.contains(m))
    {
        return true;
    }
    if lower.contains(" at ") && (lower.contains(" dot ") || lower.contains(" punktum ")) {
        return true;
    }
    const PROVIDERS: [&str; 8] = [
        "gmail", "hotmail", "outlook", "yahoo", "icloud", "jubii", "stofanet", "msn",
    ];
    const DOMAINS: [&str; 9] = ["dk", "com", "net", "org", "se", "no", "de", "eu", "info"];
    let bare = |t: &str| t.trim_matches(|c: char| !c.is_alphanumeric()).to_owned();
    let domain = |token: &str| {
        let token = bare(token);
        let parts: Vec<&str> = token.split('.').collect();
        parts.len() >= 2
            && parts
                .iter()
                .all(|p| !p.is_empty() && p.chars().all(|c| c.is_alphanumeric() || c == '-'))
            && parts.last().is_some_and(|t| DOMAINS.contains(t))
            && parts.iter().any(|p| p.chars().any(char::is_alphabetic))
    };
    let provider = |t: &str| PROVIDERS.contains(&bare(t).split('.').next().unwrap_or(""));
    // Words split at anything but letters, digits, dots and dashes ("jens#firma.dk", "https://firma.dk").
    let tokens: Vec<&str> = lower
        .split(|c: char| !(c.is_alphanumeric() || c == '.' || c == '-'))
        .filter(|t| !t.is_empty() && *t != "." && *t != "-")
        .collect();
    // "jens at firma dk", "jens at firma . dk": " at ", then a domain's ending within three words, at the end.
    let at_domain = tokens.iter().rposition(|t| *t == "at").is_some_and(|a| {
        let after = tokens.len() - a - 1;
        (1..=3).contains(&after) && tokens.last().is_some_and(|t| DOMAINS.contains(&bare(t).as_str()))
    });
    // "Mail jens.hansen", "jens.hansen (mail)": a mail label beside a first and last name joined by a dot.
    let named = |name: &str| {
        name.split('.').count() == 2
            && name
                .split('.')
                .all(|p| !p.is_empty() && p.chars().all(char::is_alphabetic))
    };
    let mailish = |m: &str| matches!(m, "mail" | "email" | "e-mail");
    let mail_name = tokens
        .windows(2)
        .any(|w| matches!(w, [a, b] if (mailish(a) && named(b)) || (named(a) && mailish(b))));
    // "jens at firma": " at " and a single last word that isn't a Danish infinitive (those end in "e": "Husk at
    // bestille"), so a name at a mail host.
    let last_after_at =
        matches!(tokens.as_slice(), [.., "at", last] if !bare(last).ends_with('e') || bare(last) == "live");
    last_after_at
        || at_domain
        || mail_name
        // "jens på live": Live, a mail host, after "på".
        || tokens.windows(2).any(|w| matches!(w, ["på", next] if bare(next) == "live"))
        // A domain or a mail host's name anywhere ("jens.hansen gmail.com", "jens hansen gmail", "jens hos gmail").
        || tokens.iter().any(|t| domain(t) || provider(t))
}

/// A contact word as a whole word anywhere ("Kunde", "Bygherrens", "Tlf/mobil", "Telefonnr.", "SE-nr.", "kontonr"),
/// or glued to a capitalised name ("KundeJens"); "mobil" before a number; another label as a text's first word,
/// written as one ("Mail:", "Att.", "EAN:", "Reg."). Without allocating per word: it runs on every text of a sheet.
fn has_contact_words(text: &str, lower: &str) -> bool {
    let joined;
    let lower = if lower.contains("e-mail") {
        joined = lower.replace("e-mail", "email");
        joined.as_str()
    } else {
        lower
    };
    let mut previous = "";
    let mut rest = lower;
    while let Some(start) = rest.find(char::is_alphanumeric) {
        let tail = rest.get(start..).unwrap_or("");
        let end = tail.find(|c: char| !c.is_alphanumeric()).unwrap_or(tail.len());
        let w = tail.get(..end).unwrap_or("");
        let after = tail.get(end..).unwrap_or("").trim_start();
        if CONTACT_WORDS.contains(&w) || (previous == "se" && w == "nr") || (previous == "cvr" && w == "nr") {
            return true;
        }
        if w == "mobil"
            && (after.starts_with(|c: char| c.is_ascii_digit() || c == ':' || c == '.') || after.starts_with("nr"))
        {
            return true;
        }
        previous = w;
        rest = tail.get(end..).unwrap_or("");
    }
    // "c/o" anywhere; a title, a greeting or "v/" before a name ("Hr. Jensen", "Fru Hansen", "Kære Jens", "Mvh Jens",
    // "v/ Jens Hansen"); not "v/" before an ordinary word ("Betaling v/ aflevering").
    if lower.contains("c/o") {
        return true;
    }
    let words: Vec<&str> = text.split_whitespace().collect();
    let titled = words.windows(2).any(|w| {
        let [title, name] = w else { return false };
        let t = title.to_lowercase();
        let t = t.trim_end_matches(['.', ':', ',']);
        let capital = name.chars().next().is_some_and(char::is_uppercase);
        let alphabetic = name.chars().next().is_some_and(char::is_alphabetic);
        (matches!(t, "hr" | "fru" | "frk") && alphabetic)
            || (matches!(t, "ing" | "dr" | "kære" | "mvh" | "hilsen" | "v/") && capital)
    }) || text
        .split("v/")
        .skip(1)
        .any(|after| after.chars().next().is_some_and(char::is_uppercase));
    if titled {
        return true;
    }
    // Glued to a name: a contact word, then a capital ("KundeJens Hansen").
    let glued = text.split(|c: char| !c.is_alphanumeric()).any(|word| {
        CONTACT_WORDS.iter().any(|c| {
            let n = c.chars().count();
            word.to_lowercase().starts_with(c) && word.chars().nth(n).is_some_and(char::is_uppercase)
        })
    });
    if glued {
        return true;
    }
    let trimmed = lower.trim_start();
    let end = trimmed.find(|c: char| !c.is_alphanumeric()).unwrap_or(trimmed.len());
    let (first, rest) = trimmed.split_at(end);
    LABEL_WORDS.contains(&first) && rest.chars().next().is_none_or(|c| matches!(c, ':' | '.' | ';'))
}

/// A street and house number ("Eksempelvej 12", "Holmens Kanal 2", "strandvejen 12", "Strandvejen 12-14",
/// "Strandvejen nr. 12"; never a common word in lower case, "plads 20", nor "Byggeplads 3"); or a postcode and its
/// town ("2100 København Ø", "DK-2100", "2100 kbh ø", "2800 kgs lyngby", "Kbh. Ø 2100", "Jens Hansen 4700 Næstved":
/// any capitalised word after a postcode but a measure's or direction's, so "Lift 2100 Nord" and "Dør 2100 H" are no
/// address).
fn has_street(text: &str) -> bool {
    let tokens: Vec<&str> = text
        .split(|c: char| c.is_whitespace() || c == ',')
        .filter(|t| !t.is_empty())
        .collect();
    let bare = |t: &str| t.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    let house = |t: &str| {
        let digits = t.chars().take_while(char::is_ascii_digit).count();
        let rest: String = t.chars().skip(digits).collect();
        // "12-14", "12/3": a range or a floor and door.
        let range = rest
            .strip_prefix(['-', '/'])
            .is_some_and(|r| !r.is_empty() && r.chars().all(|c| c.is_ascii_digit() || c.is_alphabetic()));
        (1..=4).contains(&digits) && (range || rest.chars().all(|c| c.is_alphabetic() || matches!(c, '.' | ',' | ')')))
    };
    let postcode = |t: &str| {
        let t = t.trim_matches(|c: char| !c.is_alphanumeric() && c != '-');
        let t = t.strip_prefix("DK-").or_else(|| t.strip_prefix("dk-")).unwrap_or(t);
        t.len() == 4
            && t.chars().all(|c| c.is_ascii_digit())
            && t.parse::<u32>().is_ok_and(|n| (1000..=9990).contains(&n))
    };
    let known = |t: &str| TOWNS.contains(&bare(t).as_str());
    let capital = |t: &str| t.chars().next().is_some_and(char::is_uppercase);
    tokens.iter().enumerate().any(|(i, word)| {
        let next = tokens.get(i + 1).copied().unwrap_or("");
        // "Strandvejen nr. 12": the number after "nr.".
        let number = if bare(next) == "nr" {
            tokens.get(i + 2).copied().unwrap_or("")
        } else {
            next
        };
        let prev = i.checked_sub(1).and_then(|p| tokens.get(p)).copied().unwrap_or("");
        let name = bare(word);
        let compound = |list: &[&str]| {
            list.iter()
                .any(|s| name.ends_with(s) && name.chars().count() > s.chars().count())
        };
        let street = house(number)
            && !name.starts_with("byggeplads")
            && ((capital(word)
                && STREETS
                    .iter()
                    .any(|s| name.ends_with(s) && (name.chars().count() > s.chars().count() || capital(prev))))
                || compound(&LOWER_STREETS)
                // "islands brygge 12", "ved stranden 12", "Vej 12": a street's ending as a word of its own.
                || LOWER_STREETS.contains(&name.as_str())
                // "Bakken 12", "Kløvermarken 12", "Engen 4": a capitalised name ending as a place's name does.
                || (capital(word) && PLACE_ENDINGS.iter().any(|s| name.ends_with(s))));
        // "Ved Kirken 3", "Over Bækken 2": "Ved", "Over" or "Bag", a capitalised name, a house number.
        let after_word = tokens.get(i + 2).copied().unwrap_or("");
        let beside = matches!(name.as_str(), "ved" | "over" | "bag") && capital(next) && house(after_word);
        // "Postboks 123", "postnr 8000": a box or a postcode, named.
        let named_box = matches!(name.as_str(), "postboks" | "postnr" | "postnummer")
            && next.chars().next().is_some_and(|c| c.is_ascii_digit());
        let prev2 = i.checked_sub(2).and_then(|p| tokens.get(p)).copied().unwrap_or("");
        // A capitalised word after a postcode, anywhere, is a town: privacy first. Only a measure's or a direction's
        // word is none ("Lift 2100 Nord", "Dør 2100 H", "Nettopris 2100 Excl").
        let measure = MEASURES.contains(&bare(next).as_str());
        // "Jens, 2100": a postcode after a comma at the end, its town cut off.
        let cut_off = next.is_empty()
            && text
                .trim_end()
                .strip_suffix(word)
                .is_some_and(|before| before.trim_end().ends_with(','));
        // "Jens bor i 8000": a postcode after "i" or "bor".
        let lived = matches!(bare(prev).as_str(), "i" | "bor");
        let post = postcode(word)
            && (known(next)
                || cut_off
                || lived
                || word.starts_with("DK-")
                || word.starts_with("dk-")
                || known(prev)
                || known(prev2)
                || (capital(next) && !measure && bare(next).chars().all(char::is_alphabetic)));
        // "Kongevejen12": a street's name glued to its house number.
        let split = word.find(|c: char| c.is_ascii_digit()).unwrap_or(word.len());
        let (letters, digits) = word.split_at(split);
        let letters = letters.to_lowercase();
        let glued = !digits.is_empty()
            && letters.chars().all(char::is_alphabetic)
            && digits.chars().take_while(char::is_ascii_digit).count() <= 4
            && STREETS
                .iter()
                .chain(LOWER_STREETS.iter())
                .any(|s| letters.ends_with(s) && letters.chars().count() > s.chars().count());
        street || post || beside || named_box || glued
    })
}

/// The endings of a place's name in Danish, which a street is often named as ("Bakken", "Kløvermarken", "Engen",
/// "Toften", "Lunden", "Stien", "Haven", "Æblehaven", "Bøgeløkken", "Højen", "Skrænten", "Holmen", "Skovkanten"):
/// capitalised, before a house number.
const PLACE_ENDINGS: [&str; 16] = [
    "bakken",
    "bakke",
    "marken",
    "haven",
    "engen",
    "toften",
    "lunden",
    "stien",
    "løkken",
    "høj",
    "højen",
    "skrænten",
    "ager",
    "agre",
    "holmen",
    "kanten",
];

/// "Kbh Ø", "Kgs. Lyngby": a town's short name is part of an address on its own, with or without a number.
fn has_short_town(lower: &str) -> bool {
    lower
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| matches!(w, "kbh" | "kgs" | "frb"))
}

/// Words after a number that measure or point, not towns: "Lift 2100 Nord", "Dør 2100 H", "Nettopris 2100 Excl".
const MEASURES: [&str; 11] = [
    "nord", "syd", "øst", "vest", "excl", "ekskl", "inkl", "h", "b", "mm", "cm",
];

/// Whether a text could be a person's contact details, and so is held back: an e-mail address however written, a
/// phone, CVR, CPR or bank account number however written, a street and house number or a postcode and town, or a
/// contact word ("Kunde", "Bygherre", "Kontakt", "Tlf", "Telefon", "E-mail", "Adresse", "CVR", "SE-nr.", "kontonr")
/// or label ("Mail:", "Mobil:", "Att.", "Projekt:", "EAN:", "Reg."). The text is compatibility-normalised first and
/// characters that show as nothing are dropped, so full-width digits, look-alike signs and hidden spaces read as what
/// they look like. Privacy wins a genuine conflict: a text that only looks so is held back too, and counted.
///
/// What it can't see: a bare name with nothing else beside it ("Jens Hansen", "jens.hansen" alone in a note), or a
/// street whose name has neither a street's nor a place's ending and isn't among the few it knows, looks like any
/// other words and is shown on the page and in the export, though never sent to an AI (whose context never carries the
/// sheets' texts).
pub fn looks_personal(text: &str) -> bool {
    // It runs on every distinct text of a sheet: normalised only where it isn't already, and the work that needs a
    // digit only where there is one.
    let normalised: String;
    let text = if !text.chars().any(is_invisible)
        && unicode_normalization::is_nfkc_quick(text.chars()) == unicode_normalization::IsNormalized::Yes
    {
        text
    } else {
        normalised = text.nfkc().filter(|&c| !is_invisible(c)).collect();
        normalised.as_str()
    };
    let lower = text.to_lowercase();
    if has_address(&lower) || has_contact_words(text, &lower) || has_short_town(&lower) {
        return true;
    }
    if !text.bytes().any(|b| b.is_ascii_digit()) {
        return false;
    }
    let chars: Vec<char> = text.chars().collect();
    has_long_number(&chars) || has_street(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    /// The probe corpus of every review of #111 (invented strings only), locked: each text in `HELD` stays held
    /// and each in `SHOWN` stays shown, so a rule loosened later that lets any of them through fails the build.
    /// Privacy first: `SHOWN` holds only texts that can't be a phone, CPR, address or e-mail (seven or nine digits,
    /// eight starting with 0 or 1 after a reference word, 2-3-3 thousands starting with 1 with an amount's cue, dates,
    /// times of day, measures, a label's number before a true amount, words), the two the reviews asked for by rule
    /// ("Sag 2026-0042", week numbers after "uge"), and bare names, which no rule can tell from words.
    fn contact_details_look_personal_and_ordinary_labels_dont() {
        const HELD: &[&str] = &[
            "Jens 312299 / 1234",
            "Holmens Kanal 2",
            "2100 kbh ø",
            "4522334455",
            "0102031234",
            "jens hansen at gmail",
            "22,33,44,55",
            "22_33_44_55",
            "+45 22334455",
            "22 33 44 55",
            "2233 4455",
            "jens@example.dk",
            "Strandvejen 12",
            "Kunde - Jens Hansen",
            "KUNDE:",
            "Kunde – Jens Hansen",
            "Kunde/Jens Hansen",
            "Kunde(Jens Hansen)",
            "Bygherre Jens Hansen tlf",
            "BYGHERRE: Jens",
            "Kunde\tJens",
            "Kunde_Jens Hansen",
            "KundeJens Hansen",
            "Kunde:Jens",
            "Kunde.Jens",
            "kunde-jens hansen",
            "Kunde- og bygherre Jens",
            "Bygherre-Jens Hansen",
            "Kontaktperson-Jens",
            "Kontakt_Jens",
            "Sag 22334455",
            "Ordre 22 33 44 55",
            "uge 22 33 44 55",
            "Sag 22 33 44 55 Jens Hansen",
            "Faktura 22334455",
            "Bilag 22334455",
            "Jens Hansen sag 22334455",
            "Jens uge 22 33 44 55",
            "Ring til Jens, sag 22334455",
            "Jens Hansen ordre 4522334455",
            "ordre +45 22334455",
            "Jens 22 33 44 55 uge 12",
            "uge 12 22 33 44 55",
            "uge 12, Jens 22 33 44 55",
            "Sag 1, 22334455",
            "Sag 1: 22334455",
            "Sag nr 22334455",
            "sag: 22334455",
            "Faktura til 22334455",
            "Jens Hansen kr 22334455",
            "Jens 22334455 kr",
            "Jens total 22334455",
            "Jens alt 22334455",
            "Jens 22.334.455",
            "Jens 22 334 455 kr",
            "Jens ex 22334455",
            "Jens Pris 22334455",
            "Jens 22.33.44.55,-",
            "Jens 22 33 44 55,00",
            "Jens 22-33-44-55 kr",
            "Ring 22334455 kr. efter 16",
            "Ring 22334455 kroner",
            "Jens 12.000.000",
            "Ring 22.000.000",
            "Ring 22 000 000",
            "Ring 12.345.678",
            "Ring 22.33.44.55",
            "Ring 22334455 inkl moms",
            "strandvejen 12, 2100 københavn ø",
            "strandvejen 12",
            "Strandvejen 12 st. tv.",
            "Bor på Strandvejen 12",
            "STRANDVEJEN 12",
            "Strandvejen 12a",
            "Strandvejen 12-14",
            "Strandvejen nr. 12",
            "Strandvejen, 12",
            "Jens, Strandvejen 12",
            "Nørregade 7, 1165 København K",
            "1165 København K",
            "1165 Kbh K",
            "1165 kbh. k",
            "2800 Kgs. Lyngby",
            "2800 kgs lyngby",
            "8000 aarhus c",
            "8000 Aarhus C",
            "dk-2100",
            "DK 2100 København",
            "Kbh Ø",
            "Jens, 2100",
            "Vesterbrogade 12, 1620 kbh v",
            "Øster Allé 12",
            "Gl. Kongevej 12",
            "H.C. Andersens Boulevard 2",
            "Jens bor Strandvej 12",
            "Vej 12",
            "Ved Stranden 12",
            "ved stranden 12",
            "Amaliegade 12 2.th",
            "Jens Hansen, Amagerbrogade 12",
            "Lyngbyvej 12",
            "Kongens Nytorv 1",
            "Nytorv 1",
            "Gammeltorv 1",
            "Strøget 12",
            "Langelinie 12",
            "Bredgade 12",
            "Ørestads Boulevard 12",
            "Islands Brygge 12",
            "Havneholmen 12",
            "Kalvebod Brygge 12",
            "Sydhavnsgade 12",
            "Teglholmen 12",
            "jens at gmail",
            "jens at gmail dot com",
            "jens.hansen gmail.com",
            "gmail.com",
            "jens hansen at gmail.com",
            "Jens AT gmail",
            "jens på gmail",
            "jens hos gmail",
            "jens.hansen@",
            "jens snabel a gmail",
            "jens(at)gmail",
            "jens at mail.dk",
            "jens at firma.dk",
            "jens at firma",
            "jens hansen gmail",
            "jens@firma",
            "jens.hansen [at] firma.dk",
            "jens{at}firma.dk",
            "jens<at>firma.dk",
            "jens AT firma DOT dk",
            "jens at firma punktum dk",
            "jens.hansen@firma.dk",
            "www.firma.dk",
            "firma.dk",
            "010203-1234",
            "010203 1234",
            "010203–1234",
            "0102 03 1234",
            "01.02.03-1234",
            "01-02-03-1234",
            "Jens 010203-1234",
            "2233-4455",
            "22-33-4455",
            "223 34 455",
            "+4522334455",
            "0045 22334455",
            "45 22 33 44 55",
            "0045 22 33 44 55",
            "(+45) 22334455",
            "+45-22-33-44-55",
            "22 33 44 55 / 66 77 88 99",
            "Tlf: 22334455",
            "T: 22334455",
            "M: 22 33 44 55",
            "Mob. 22334455",
            "Ring 22·33·44·55",
            "Ring 22 33 44 5 5",
            "Ring 2 2 3 3 4 4 5 5",
            "Ring 22334 455",
            "22.33.44.55",
            "Ring 22,33,44,55 i morgen",
            "22 33 44 55 (Jens)",
            "Jens: 22334455",
            "22_33 44_55",
            "2233_4455",
            "2233,4455",
            "22,334,455",
            "22,3344,55",
            "Ring 22334455.",
            "CVR 12345678",
            "Ordre 0102031234",
            "Sag 010203-1234",
            "Faktura 0102031234",
            "Ref 3112901234",
            "Pos. 0102031234",
            "Sag 0102 03 1234",
            "Ordre 010203 1234",
            "Ordre 01.02.03-1234",
            "Sag 0102031234 Jens",
            "Pos. 22334455",
            "Sag 2045-6789",
            "Ordre 2134-5678",
            "Faktura 2012/3456",
            "Tilbud 2199-0011",
            "Sag 2026 0042",
            "Sag 2233-4455",
            "Ref 2045-6789 Jens Hansen",
            "uge 2026 22334455",
            "uge 12 2026 22334455",
            "uge 22 33 44 5 5",
            "uge 21 21 2122",
            "uge 20 21 2022",
            "uge 12, 22 33 44 55",
            "uge 22 334 455",
            "uge 2026-2233",
            "Ring 22 334 455",
            "Kontraktsum 22.334.455",
            "Moms 22 334 455",
            "kr 22 334 455",
            "Ring 22 33.44.55",
            "Ring 22 33 44.55",
            "Ring 2233 44.55",
            "Ring 22 334.455",
            "Jens 2 22.334.455",
            "Ring 22.33 44.55",
            "Jens 22 33 4.455",
            "+45 22 33.44.55",
            "Ring 2 2233.4455",
            "+46 70 123 45 67",
            "+47 412 34 567",
            "+49 30 12345678",
            "0046 701234567",
            "0047 41234567",
            "0049 30 12345678",
            "Ring 070-123 45 67",
            "Ring 004741234567",
            "Ordre +46 701234567",
            "Sag +4741234567",
            "Mobil 22334455",
            "Mobil22334455",
            "Mobil, 22334455",
            "Mobil 2233 4455",
            "mobil nr 22334455",
            "Mobil.",
            "Mobil: Jens",
            "Ring 2100 Nordhavn",
            "Jens, 2100 Kbh",
            "Jens Hansen 6000 Kolding",
            "Jens Hansen 4700 Næstved",
            "Jens Hansen, 4700 Næstved",
            "Jens 4700 Næstved",
            "Bor i 4700 Næstved",
            "4700 Næstved",
            "Strandvejen 12 4700 Næstved",
            "Jens Hansen 2100 København",
            "Jens Hansen 2100 Testby",
            "Att Jens Hansen",
            "Att. Jens Hansen",
            "att jens",
            "Att: Jens",
            "ATT Jens Hansen",
            "jens at live",
            "jens at mail",
            "jens at live.dk",
            "jens på hotmail.com",
            "jens på live",
            "jens på mail.dk",
            "jens.hansen på yahoo",
            "BYGHERREMØDE uge 12",
            "KUNDEØNSKE",
            "KONTAKTFLADE",
            "TELEFONMØDE",
            "KundeService",
            "BygherreMøde",
            "KontaktPerson",
            "TlfJens",
            "Reg 1234 1234567890",
            "Reg. 1234 1234567890",
            "Konto 1234 1234567890",
            "Konto 1234 12345678",
            "Konto 1234 1234567",
            "Ring 2233 4.455",
            "Bank: 1234-1234567890",
            "DK50 0040 0440 1162 43",
            "IBAN DK5000400440116243",
            "kontonr 1234",
            "Faktureret 2 12.500.000 kr",
            "12.500.000",
            "Kontraktsum 22334455",
            "22334455 kr",
            "2233 4455 kr",
            "22.33.44.55 kr",
            "Ring 22•33•44•55",
            "0102·03·1234",
            "010203·1234",
            "lyngbyvej 12",
            "amagerbrogade 12",
            "islands brygge 12",
            "gammel kongevej 12-14",
            "strandvejen nr 12",
            "Vejen 12",
            "vej 12",
            "jens (at) firma",
            "jens [a] firma.dk",
            "jens (snabel-a) firma",
            "+45 22 33 44.55",
            "+45 2233 44.55",
            "Jens Hansen 22 33.44.55",
            "22 33.44.55",
            "Ring på 22 33 44 55. Mvh Jens",
            "Ring 22 33 44 55.",
            "Ring 2233 4455. Tak",
            "Ring 22334455. Tak",
            "Jens 010203 1234.",
            "Ring 22 33 44 55.00",
            "Rate 2 22.33.44.55",
            "Rate 2 22.334.455",
            "Jens 22 33 4 4.55",
            "Jens 2 2.3 3.4 4.5 5",
            "Sag 2045 6789",
            "Ordre 12345678 22334455",
            "Ordre 12345678, 22334455",
            "Ordre 1234567890",
            "Pos 1 22334455",
            "Ref 2045-6789",
            "Ref: 2100-4455",
            "Sagsnr 2026-2233",
            "Ordre 2026/2233",
            "Ordrenr 22334455",
            "Ordre nr. 22334455",
            "Ordre nr. 12345678",
            "uge 21 22 2324",
            "uge 2026 2233",
            "uge 22 33 4455",
            "uge 22 3344 55",
            "Moms 22.334.455",
            "Jens 22 334 455",
            "Ring 223 34 455",
            "Kunde: Jens",
            "Tillæg 12 125.000",
            "Rate 22 33.44.55",
            "Jens Hansen 9000 Aalborg",
            "Jens Hansen 5000 Odense C",
            "Jens Hansen 8600 Silkeborg",
            "Hos Jens 3000 Helsingør",
            "Levering 7100 Vejle",
            "Jens; 4700 Næstved",
            "Jens - 4700 Næstved",
            "Jens (4700 Næstved)",
            "Jens\n4700 Næstved",
            "Jens, 4700 Næstved",
            "4700 Næstved, Jens",
            "kunde@example.invalid",
            "Tlf.: 12 34 56 78",
            "+45 12345678",
            "Projekt: Eksempelvej 1",
            "Bygherre: A/S Eksempel",
            "Sælger: NN",
            "Aftalt med Jens Hansen, tlf 12-34-56-78",
            "Ring til Jens på 12.34.56.78",
            "Ring 12 34 56 78",
            "12345678",
            "+45 1234 567",
            "DK-12 34 56 78",
            "jens.hansen(at)example.invalid",
            "skriv til jens at example.dk",
            "SE-nr. 1234",
            "CVR-nr. 1234",
            "Kunde: Testkunde ApS",
            "Kontakt Øko før fakturering",
            "Mobil 1234",
            "E-mail: se aftale",
            "Mail: se aftale",
            "Att. nyt tilbud følger",
            "Faktura til kundens CVR 1234",
            "Faktura med SE-nr. 1234",
            "Tlf.",
            "22334455",
            "afventer Jens Hansen, Eksempelvej 12",
            "jens＠example.dk",
            "jens﹫example.dk",
            "jens(a)example.dk",
            "jens(snabel-a)example.dk",
            "jens at example dot dk",
            "Eksempelvej 12, 2100 København Ø",
            "Stationsalléen 3B",
            "Bygherrens kontakt: NN",
            "Kundenavn: NN",
            "Bygherre/kunde: NN",
            "Telefonnr. se aftale",
            "Tlf/mobil se aftale",
            "22–33–44–55",
            "22—33—44—55",
            "２２３３４４５５",
            "22 334 455",
            "12.345.678",
            "1043 22334455",
            "004522334455",
            "22\u{200b}33\u{200b}44\u{200b}55",
            "Ring 20260301",
            "Nyhavn 12",
            "Strandboulevarden 1",
            "Skovbrynet 12",
            "Rosenparken 4",
            "Israels Plads 3",
            "DK-2100 København Ø",
            "Kbh. Ø 2100",
            "@",
            "Kunde ønsker ekstra dør",
            "Kundenr. 1234",
            "Tilbud 20260301",
            "Ref 22334455",
            "Bilag 010203-1234",
            "Faktura 4522334455",
            "Ekstra 12.500.000",
            "Kontraktsum 22 33 44 55",
            "Jens Hansen, 2100 Testby",
            "jens{at}firma",
            "jens<at>firma",
            "Reg. 1234 kontonr 1234567890",
            "Mobil: se aftale",
            "Mobil 22",
            "Afventer at Øko.dk",
            "Tilbud 2026-1234",
            "tlf.nr 22334455",
            "22 33 44 55 (mobil)",
            "ring på 22334455",
            "22-33-44-55",
            "2233 4455 ext 12",
            "Ring +45 toogtyve 22334455",
            "ring på 2233 4455",
            "ring 22 33 44 55 efter kl 16",
            "Jens 22334455",
            "Jens Hansen 22 33 44 55",
            "22334455 Jens",
            "Mobilnr. 22334455",
            "mob 22334455",
            "Tlf.nr.: 22 33 44 55",
            "Telefon 22-33-44-55",
            "Ring 22/33/44/55",
            "Ring 22\\33\\44\\55",
            "Ring 22:33:44:55",
            "Ring 22;33;44;55",
            "Ring 22 | 33 | 44 | 55",
            "Ring (22) 33 44 55",
            "Ring 22 33 44 55/Jens",
            "Ring 223 344 55",
            "Ring 2 233 4455",
            "Ring 22 3 3 4 4 55",
            "Ring 22.3344.55",
            "Ring 2233.4455",
            "Ring 22334-455",
            "Ring 22 33 445 5",
            "+45 2233 4455",
            "+45 223 34 455",
            "(0045) 22334455",
            "00 45 22 33 44 55",
            "45-22334455",
            "+45.22.33.44.55",
            "Ring 22 33 44 55 eller 66 77 88 99",
            "Jens/22334455",
            "Jens:22334455",
            "Jens(22334455)",
            "Jens-22334455",
            "Jens_22334455",
            "Jens#22334455",
            "nr 22334455",
            "Nr. 22334455",
            "Ring 22334455!",
            "Ring 22334455?",
            "Ring '22334455'",
            "\"22334455\"",
            "Ring 2233-44-55",
            "Ring 22-334-455",
            "Ring 22 33 44 55 kl 8",
            "Ring 30 12 34 56",
            "Ring 40 50 60 70",
            "Ring 81 23 45 67",
            "Ring 9876 5432",
            "Uge 22 33 44 55",
            "UGE 22334455",
            "uge 22-33-44-55",
            "uge 22, 33, 44, 55",
            "uge 22,33,44,55",
            "uge 12 og 22334455",
            "uge 12 tlf 22334455",
            "uge 2026 22 33 44 55",
            "uge 2233 4455",
            "uge 22 2026 44 55",
            "uge 12 2026 2233 4455",
            "uge 1 2026 22 33",
            "uge 2026/2233",
            "uge 22.33.44.55",
            "uge 22·33·44·55",
            "Sag 2026-2233",
            "Sag 2026-0233 4455",
            "Sag 2026-0042 22334455",
            "Sag 2026-0042 Jens 22 33 44 55",
            "Ordre 10 20 30 40",
            "Ordre 1020 3040",
            "Ordre 01 02 03 04",
            "Faktura 0102 0304",
            "Ordre 12345678 tlf",
            "Rate 9 1.234.567 Jens 22334455",
            "Rate 2 1.250.000 22334455",
            "Kontraktsum 22334455 kr",
            "Beløb 22334455",
            "I alt 22334455",
            "kr. 22334455",
            "DKK 22334455",
            "22334455,00",
            "22334455,-",
            "22.334.455,00",
            "22 334 455,00 kr",
            "Ring 22334455,00",
            "22 33 44 55,00 kr",
            "Jens 0102031234",
            "cpr 0102031234",
            "CPR-nr. 010203-1234",
            "010203/1234",
            "010203.1234",
            "010203_1234",
            "010203 - 1234",
            "01 02 03 1234",
            "01 02 03-1234",
            "01.02.03 1234",
            "01/02/03-1234",
            "01-02-03 1234",
            "0102-03-1234",
            "0102 031234",
            "010 203 1234",
            "01020 31234",
            "Født 010203-1234",
            "Jens Hansen 010203 1234",
            "uge 01 02 03 1234",
            "Sag 0102031234",
            "Rate 2 010203-1234",
            "Faktura 010203-1234 15.04.2026",
            "15.04.2026 010203-1234",
            "Dato 01.02.2003-1234",
            "3112991234",
            "311299-1234",
            "Ring 311299 1234",
            "uge 31 12 99 1234",
            "uge 3112991234",
            "Ved Kanalen 3, 1. th.",
            "ved kanalen 3",
            "Søndergade 12A st.",
            "Søndergade 12 A",
            "Søndergade 12, st.",
            "Postboks 123, 8000 Aarhus C",
            "Postboks 123",
            "Jens Hansen, Kongevejen 12",
            "Kongevejen 12",
            "Jens Hansen Kongevejen 12",
            "Kongevej 12, 1. tv",
            "Torvet 3",
            "torvet 3",
            "Havnen 4",
            "havnen 4",
            "Bakken 12",
            "Højen 2",
            "Skrænten 7",
            "Engen 4",
            "Haven 3",
            "Toften 9",
            "Marken 5",
            "Lunden 2",
            "Stien 3",
            "Kløvermarken 12",
            "Æblehaven 4",
            "Bøgeløkken 3",
            "Fasanvænget 5",
            "Kirkebakken 2",
            "Ved Kirken 3",
            "Ved Søen 4",
            "Over Bækken 2",
            "Nørre Voldgade 12",
            "Gothersgade 12",
            "Strandlinien 3",
            "Vestergade 12-14, 2. sal",
            "Hovedgaden 1 8000 Aarhus",
            "8000 Aarhus",
            "8000 aarhus",
            "Aarhus C 8000",
            "Jens 8000 aarhus",
            "Jens bor i 8000",
            "postnr 8000",
            "Postnr. 8000 Aarhus",
            "8000 Århus C",
            "Jens 2100 Ø",
            "2100 Ø",
            "Ring 2100 København Ø",
            "Lift 2100 København",
            "Dør 2100 Kbh",
            "Vej nr. 12",
            "Strandvejen 12, Jens",
            "Jens Hansen Strandvejen 12 2100",
            "Jens Hansen, 2100",
            "c/o Jens Hansen, Strandvejen 12",
            "Strandvej 12A, 2.tv., 2100 Kbh Ø",
            "jens(at)firma(dot)dk",
            "jens [snabel-a] firma.dk",
            "jens [snabel-a] firma",
            "jens snabel-a firma dk",
            "jens snabela firma.dk",
            "jens AT firma.dk",
            "jens @ firma . dk",
            "jens @ firma",
            "jens (at) firma (dot) dk",
            "jens[at]firma[dot]dk",
            "jens#firma.dk",
            "jens at firma dk",
            "jens at firma . dk",
            "jens.hansen at firma",
            "jens.hansen(at)firma",
            "j.h@f.dk",
            "mail: jens",
            "Mail jens.hansen",
            "jens_hansen@firma",
            "jens at firmaet",
            "jens at firmaets",
            "Jens at Firma",
            "skriv til jens at firma.dk",
            "jens.hansen firma.dk",
            "firma.com",
            "jens.hansen@firma.com",
            "firma.dk/kontakt",
            "https://firma.dk",
            "jens hansen gmail com",
            "jens hotmail",
            "outlook.com",
            "jens på outlook",
            "jens på firma.dk",
            "jens hos firma.dk",
            "jens AT firma PUNKTUM dk",
            "jens snabel a firma punktum dk",
            "Hr. Jensen",
            "Fru Hansen",
            "Ing. Poulsen",
            "v/ Jens Hansen",
            "c/o Jens Hansen",
            "Hr Jensen",
            "hr. jensen",
            "Fru. Hansen",
            "Att. Hr. Jensen",
            "v/Jens Hansen",
            "c/o Hansen",
            "Kære Jens",
            "Mvh Jens Hansen",
            "Ejer: Jens Hansen",
            "Ejer Jens Hansen",
            "Navn: Jens Hansen",
            "Bestyrelsen v/ Jens",
            "Hr. Jensen 22334455",
            "Fru Hansen, Strandvejen 12",
            "Glas 8000 Aarhus",
            "010203 -1234",
            "010203- 1234",
            "010203 / 1234",
            "010203 – 1234",
            "Jens 010203 - 1234",
            "0102 03 - 1234",
            "01 02 03 - 1234",
            "010203  1234",
            "010203\t1234",
            "010203\n1234",
            "010203:1234",
            "22  33  44  55",
            "2233  4455",
            "22 - 33 - 44 - 55",
            "2233 - 4455",
            "22\t33\t44\t55",
            "22\n33\n44\n55",
            "Ring 22, 33, 44, 55",
            "Ring 2233, 4455",
            "22\u{2009}33\u{2009}44\u{2009}55",
            "22\u{3000}33\u{3000}44\u{3000}55",
            "Ring 22 33 44 55",
            "Ring 22334455",
            "Jens22334455",
            "22334455Jens",
            "+ 45 22334455",
            "0045-22334455",
            "+45 (0) 22334455",
            "Ring 2233–4455",
            "Ring 22 ‒ 33 ‒ 44 ‒ 55",
            "Ring 22‐33‐44‐55",
            "Ring 22−33−44−55",
            "Ring 22~33~44~55",
            "Ring 22'33'44'55",
            "Ring 22*33*44*55",
            "Ring 22+33+44+55",
            "jens at firma.dk.",
            "jens(at)firma",
            "jens[at]firma",
            "jens at firma dot dk",
            "jens et firma.dk",
            "jens a firma.dk",
            "jens [snabel a] firma",
            "jens.hansen@firma",
            "JENS@FIRMA.DK",
            "jens ＠ firma",
            "jens﹫firma",
            "jens@",
            "@firma.dk",
            "Ejer: Jens",
            "22;33;44;55",
            "22 | 33 | 44 | 55",
            "Tillæg 2 - 1.250.000",
            "01.02.2003/1234",
            "1.2.2003 1234",
            "01.02.2003 1234",
            "01.02.2003.1234",
            "01-02-2003 1234",
            "01/02/2003 1234",
            "Født 01.02.2003 1234",
            "01.02.2003, 1234",
            "01.02.2003 / 1234",
            "Jens 01.02.2003/1234",
            "31.12.1999 1234",
            "1/2/2003 1234",
            "01.02.2003-1234",
            "Kongevejen 12/3 tv",
            "Kongevejen 12/3",
            "Strandvejen 12/2 th",
            "Kongevejen 12/14",
            "Kongevejen 12/3 2800",
            "Kongevejen12",
            "Kongevejen12, 3. tv",
            "Kontraktsum 12.334.455 Jens 22334455",
            "12.500.000 kr - Jens 2233 4455",
            "Konto 12.345.678 kr",
            "Faktura 1043 - 1.250.000",
            "Faktura 1043 1.250.000",
            "Arbejdstid 07.00-15.00",
            "Ring 22 33 44 55 kl. 07:30",
            "Ring 22:33 44:55",
            "Ring 22:33-44:55",
            "uge 12 2026 22",
            "Jens 1.2.03 1234",
            "tlf: 2233 4455 / 2233 4456",
            "Tlf 22 33 44 55 (privat)",
            "22334455 (Jens)",
            "Jens (22 33 44 55)",
            "Ring Jens på 22.33.44.55 i morgen",
            "22-33-44-55 Jens H.",
            "mobil:22334455",
            "tlf.22334455",
            "Tel. +45 22 33 44 55",
            "22334455/66778899",
            "2233 4455/4456",
            "22 33 44 55 kl. 8-16",
            "22 33 44 55, Jens",
            "Jens: 22 33 44 55.",
            "tlf 22 33 44 55 el. 66 77 88 99",
            "ring 22 33 44 55 (efter 16)",
            "Tlf. 22 33 44 55 - Jens",
            "22 33 44 55 - Jens Hansen",
            "Tlf:22-33-44-55",
            "(+45) 22 33 44 55",
            "+45 22 33 44 55 (mobil)",
            "tlf. nr.: 2233 4455",
            "22 33 44 55 / Jens",
            "2233 4455 (arb.)",
            "JensHansen22334455",
            "tlf22334455",
            "Ring22334455",
            "abc22334455xyz",
            "Jens_Hansen_22334455",
            "Jens2233 4455",
            "22334455jens",
            "J22334455",
            "x22 33 44 55",
            "Jens22 33 44 55",
            "Jens2233-4455",
            "Tlf22-33-44-55",
            "id22334455",
            "Jens.22334455",
            "22334455.Jens",
            "01.02.03/1234",
            "01/02/03/1234",
            "01.02.03.1234",
            "01-02-03/1234",
            "01/02-03-1234",
            "1.2.03-1234",
            "01/02/2003-1234",
            "CPR: 01.02.03-1234",
            "Født 01.02.03 - 1234",
            "01.02.03 – 1234",
            "010203—1234",
            "cpr.nr. 0102031234",
            "01 02 03 12 34",
            "0102 0312 34",
            "31.12.99-1234",
            "31/12/99 1234",
            "31.12.1999-1234",
            "31121999-1234",
            "010203/ 1234",
            "010203 /1234",
            "01.02.03.12.34",
            "01/02/03 12 34",
            "0102.03.1234",
            "01020.31234",
            "01.02.03 - 1234",
            "01/02/03 / 1234",
            "Jens 01.02.03-1234",
            "cpr 01.02.03 1234",
            "1/2/03-1234",
            "31.12.99/1234",
            "311299/1234",
            "311299.1234",
            "jens dot hansen at firma dot dk",
            "Jens.Hansen@Firma.Dk",
            "JENS AT FIRMA DOT DK",
            "jens punktum hansen snabel-a firma punktum dk",
            "jens at firma dot com",
            "jens hansen at firma",
            "jens@firma.dk;",
            "mailto:jens@firma.dk",
            "<jens@firma.dk>",
            "jens @firma",
            "jens@ firma",
            "jens.hansen@firma-byg.dk",
            "j@f",
            "jens at firma-byg dk",
            "jens at firma.nu",
            "jens at firma.se",
            "jens at firma dot se",
            "jens@firma.io",
            "Mail: jens",
            "E-mail jens.hansen",
            "email: jens hansen",
            "jens.hansen (mail)",
            "jens at firma byg dk",
            "jens at firma.dk i morgen",
            "jens AT firma",
            "jens hansen @ firma byg",
            "jens (a) firma dk",
            "jens snabel-a firma",
            "JENS SNABEL-A FIRMA PUNKTUM DK",
            "jens.hansen gmail",
            "Jens@Firma",
            "jens@firma.",
            "jens @ firma dk",
            "jens at firma dot dk.",
            "jens at firma, dk",
            "jens at firma .dk",
            "jens hansen at firma dot dk tak",
            "jens (snabel a) firma (punktum) dk",
            "e-mail: jens(at)firma",
            "mail jens at firma",
            "Kongevejen 12, 3. tv.",
            "Kongevejen 12 st.th",
            "Kongevejen 12, st. th.",
            "Kongevejen 12A, 1.mf",
            "Kongevejen 12 3tv",
            "kongevejen 12, 3. tv",
            "Kongevej 12 3.tv 2800 Lyngby",
            "Kongevejen nr 12",
            "Kongevejen 12-14",
            "Kongevejen, 12",
            "Kongevejen 12B",
            "Kongevej 12, 2800",
            "Strandboulevarden 12",
            "Amagertorv 12",
            "Frederiksberg Allé 12",
            "H.C. Andersens Boulevard 12",
            "Sankt Annæ Plads 12",
            "Peter Bangs Vej 12",
            "Ved Stranden 12, 1.",
            "Østerbrogade 12 4.th",
            "Kongens Nytorv 12",
            "Holmen 12",
            "Kirkestræde 4",
            "Møllestien 3",
            "Skovbrynet 5",
            "Elmevænget 4",
            "Rosenhaven 7",
            "Skovkanten 3",
            "Solsikkemarken 5",
            "Kastanjeallé 3",
            "Birkealle 4",
            "Egeparken 6",
            "Teglværksvej 12",
            "Industrivej 12",
            "DK-2800",
            "2800 Lyngby",
            "Kongevejen 12 2800",
            "kongevejen 12 st tv",
            "KONGEVEJEN 12",
            "Kongevejen 12, 3.",
            "Kongevejen 12 3. sal",
            "Bygaden 3",
            "Kongevejen 12 - 3. tv",
            "Kongevejen 12,3tv",
            "Kongevejen 12 (3. tv)",
            "Ved Kanalen 12",
            "Bag Haverne 3",
            "Over Gaden 5",
            "Lille Kongensgade 3",
            "Store Kongensgade 12",
            "Nørrebrogade 12, kld.",
            "Hovedvejen 12, 8000 Aarhus C",
            "Strandvejen 12 i Hellerup",
            "bor på Kongevejen 12",
            "Kongevejen 12 (Jens)",
            "Kontakt: J. Hansen",
            "J. Hansen 22334455",
            "Att: J. Hansen",
            "Hr. J. Hansen",
            "Fru J. Hansen",
            "Kunde J. Hansen",
            "v/ J. Hansen",
            "c/o J. Hansen",
            "Mvh J.H.",
            "Ejer J. Hansen",
            "Levering 07.30-15.30",
            "Arb.nr. 2026-0042",
            "Rate 2 - 1.250.000",
            "Ordre 1043/2026",
            "Faktura 2026-1043",
            "Faktura 1043, 1044, 1045",
            "Ordre 1043 1044",
        ];
        const SHOWN: &[&str] = &[
            "Kontraktsum 12.500.000",
            "Tillæg ekskl. moms 12.345.678",
            "Ekstra 12.500.000,00",
            "Faktureret i alt 12.500.000 kr",
            "Byggesagsgebyr 12.500.000 kr. - ikke indeholdt",
            "2233445",
            "Bilag 01020312",
            "Ordre 12345678",
            "Ordre 19876543",
            "Faktura 10432026",
            "Pos. 12345678",
            "Ref 12345678",
            "Sag 2026-0042",
            "uge 1 2 3 4 5 6 7 8",
            "uge 51-52 2026",
            "Mobilkran 2 dage",
            "Mobil stillads uge 12",
            "Lift 2100 Nord",
            "Nettopris 2100 Excl",
            "Husk at mail tegninger til Øko",
            "Nok at live op",
            "Kundeønske: ekstra Dør",
            "Rate 2 1.250.000",
            "Tillæg 2 1.234.567",
            "Plads 20",
            "kranplads 2",
            "Ring 2 22.33.44",
            "Kontraktsum 2.233.445",
            "Rate 12 1.250.000",
            "uge 12-13 2026",
            "Montage af værn ved plads 20, plads 21 og plads 22",
            "Montage ved kranplads 2",
            "Altan 1,2,3,4,5,6,7,8",
            "Altan 1_2_3_4_5_6_7_8",
            "Byggeplads 3 dage",
            "Plads 20 til kran",
            "Mobilkran",
            "Bygherremøde",
            "Kundemøde",
            "Telefonmøde",
            "Kontaktflade",
            "Adresseændring",
            "Kundeønske: ekstra dør",
            "Altan 1200 B",
            "Dør 2100 H",
            "Vindue 1000 B x 1200 H",
            "Rate 3 12.03.2026",
            "Betaling 2 15.04.2026",
            "Faktura 1043 15.04.2026",
            "uge 10/11 2026",
            "Montage 01.03.2026-15.04.2026",
            "Kontraktsum 12500000",
            "Mail fra Øko om faktura",
            "1234567",
            "Faktura sendt 15.04.2026",
            "Husk at fakturere ved aflevering",
            "Projektleder skal godkende",
            "Betaling ved underskrift",
            "Tillægsaftale nr. 2 - ekstra dør",
            "Indekseres IKKE jf. kontrakt",
            "Tilbud er gældende 60 dage",
            "Faktura 2026-03-01",
            "Projektet omfatter 4 altaner",
            "uge 22 33",
            "Sag 2026/0022",
            "Sag 1999-0123",
            "Sag 2026–0042",
            "Ordre 10203040",
            "Ordre 01020304",
            "Ordre 12345678 Jens",
            "Rate 2 2.233.445",
            "Rate 2 2.334.455",
            "Rate 22 1.234.567",
            "Jens 2 2.334.455",
            "Ring 2 2.334.455",
            "Jens 22 2.334.455",
            "Tillæg 2 1.234.567 kr",
            "Rate 2 1.250.000,00",
            "Rate 2 1.250.000 kr",
            "22,33",
            "Ring 2233445",
            "Ring 223344555",
            "Ring 2233 44555",
            "010203-123",
            "Lift 2100 nord",
            "jens.hansen",
            "Arkitekt Jens Hansen",
            "Jens Hansen",
            "Jens Hansen ApS",
            "Rate 1 500.000",
            "Rate 3 2.500.000",
            "Tillæg 4 125.000",
            "Altan 12 stk",
            "uge 12",
            "uge 12-14",
            "uge 51 2026 - uge 2 2027",
            "Faktura 1043",
            "Ordre 2026-0042",
            "Montage 15.04.2026",
            "Kontraktsum 1.250.000",
            "Betaling ved aflevering",
            "Lift 2100 Syd",
            "Dør 2100 B",
            "Vindue 1200 H x 900 B",
            "Profil 2100 mm",
            "Gelænder 1100 cm",
            "Ekstra dør",
            "Torvet",
            "Stilladsleje 4 uger",
            "Betaling v/ aflevering",
            "Ring 07:30-15:30",
            "Montage kl. 07:30-15:30",
            "jens at firma i morgen",
            "Jens at Firma ApS",
            "skriv jens at firma nu",
            "Kontraktsum 12.010.203",
            "I alt 19.876.543",
            "kr 12.345.678",
            "Faktura 1043: 1.250.000",
            "uge 2026 12",
            "Granly 4",
            "Jens Hansen, Kongevejen",
            "Kongevejen tolv",
            "J. Hansen",
            "JH",
            "Jens H.",
            "J.H.",
            "Hansen, Jens",
            "Jens Hansen (JH)",
            "J.Hansen",
            "J Hansen",
            "Tillæg nr. 3",
            "Rate 2 af 4",
            "Montage uge 12-14",
            "Levering 07:30-15:30",
            "Tillæg 3",
            "Rate 1 af 4 - 25%",
            "Montage uge 12 - 14",
            "Levering kl. 7-15",
            "Levering 7:30-15:30",
            "Montage 15.04.2026 kl. 07:30",
            "Faktura 1043 af 15.04.2026",
            "Ordre 2026-0042, uge 12",
            "Altan 1-12",
            "Altan 12, 3. sal",
            "Opgang 3, 2. sal",
            "Etape 2 af 3",
            "Byggeplads Nord",
            "Kran 2 x 8 timer",
            "Stillads 12 m",
            "Glas 8 mm",
            "Faktureret 02.03.2026 · nr. 1043",
            "Betaling 30 dage netto",
            "Ekstra 2.500.000",
            "Altaner 2.-5. sal",
            "Profil 2100x900",
            "Vindue 1200x900",
            "Dør 2100 x 900",
            "Tillæg 12: Gelænder",
            "Rate 2: 30%",
            "Ekstra arbejde 2 timer à 450 kr",
            "Timer 37,5",
            "Rate 3/4",
            "Mandag-fredag 07:00-15:30",
            "Uge 12-14 2026",
            "Pos. 2.3.4",
            "Kap. 12.3.4.5",
            "Tegning A-101 rev. 3",
            "KS-skema 12",
            "BBR 12345",
            "Matr. nr. 12a",
            "kl. 8-16",
            "Leveret 12/3 kl. 10:00",
            "Hus 12",
            "Blok B, opgang 12",
            "Tillæg 2: 1.250.000",
            "Rate 2 af 4: 1.250.000",
            "Kontraktsum 12.500.000,00",
            "Kontraktsum 2.500.000",
            "Kontraktsum kr. 12.500.000",
            "I alt 12.500.000",
            "Montage 07:30 - 15:30",
            "Levering 7.30-15.30",
            "Uge 12, 13 og 14",
            "Rate 2 (25%)",
            "Tillæg 3 - gelænder",
            "Montage 12.-14. marts",
            "Levering 2.-3. sal",
            "Altan nr. 12 og 14",
            "Rate 2 af 4 (uge 12)",
            "Arbejdstid 7-15:30",
            "Levering kl. 07:30 - 15:30 uge 12",
            "Tillæg 1-3",
            "Opgang A-D",
            "Pris 1.234,50 kr/m2",
            "Areal 12,5 m2",
            "Rate 4 af 4 - slutrate",
        ];
        for text in HELD {
            assert!(looks_personal(text), "should be held: {text:?}");
        }
        for text in SHOWN {
            assert!(!looks_personal(text), "should be shown: {text:?}");
        }
        // A long text of short digit runs is no contact detail.
        assert!(!looks_personal("1-1x".repeat(8000).as_str()));
    }

    #[test]
    fn dates_read_from_day_numbers_and_danish_text_and_anything_else_is_text() {
        let date = |cell: Cell, date1904: bool| date_cell(Some(&cell), date1904);
        let iso = |d: &str| (Some(d.to_owned()), None);
        assert_eq!(date(Cell::number("46083"), false), iso("2026-03-02"));
        assert_eq!(date(Cell::number("44621"), true), iso("2026-03-02"));
        assert_eq!(date(Cell::text("02.03.2026"), false), iso("2026-03-02"));
        assert_eq!(date(Cell::text("2/3-26"), false), iso("2026-03-02"));
        assert_eq!(date(Cell::text("2026-03-02"), false), iso("2026-03-02"));
        // Not a date: text, never kept as one (the review of #111: "Tlf." and a phone number typed there).
        assert_eq!(
            date(Cell::text("ultimo marts"), false),
            (None, Some("ultimo marts".to_owned()))
        );
        assert_eq!(date(Cell::text("Tlf."), false), (None, Some("Tlf.".to_owned())));
        assert_eq!(
            date(Cell::number("22334455"), false),
            (None, Some("22334455".to_owned()))
        );
        assert_eq!(date(Cell::text(" "), false), (None, None));
        assert_eq!(date_cell(None, false), (None, None));
    }

    #[test]
    fn figures_read_exactly_from_numbers_and_typed_text() {
        let shown = |v: SheetValue| match v {
            SheetValue::Amount { amount } => amount.to_string(),
            other => format!("{other:?}"),
        };
        assert_eq!(shown(value(Some(&Cell::number("13.333333333333332")), 6)), "13.333333");
        assert_eq!(shown(value(Some(&Cell::number("125000.00000000001")), 2)), "125000");
        assert_eq!(shown(value(Some(&Cell::text("125.000,00")), 2)), "125000");
        assert_eq!(shown(value(Some(&Cell::text("18,0")), 6)), "18");
        assert_eq!(shown(value(Some(&Cell::text("")), 2)), "Blank");
        assert_eq!(shown(value(Some(&Cell::text("se note")), 2)), "Error");
        assert_eq!(shown(value(Some(&Cell::Error { text: "#REF!".into() }), 2)), "Error");
        assert_eq!(shown(value(Some(&Cell::number("1e30")), 2)), "TooLarge");
    }
}

#[cfg(test)]
mod size {
    use super::*;
    use std::time::{Duration, Instant};

    /// A sheet `width` cells wide and 1,000 rows long, every cell but the headings `word`.
    fn swollen(word: &str, width: usize) -> Sheet {
        let t = |s: &str| Some(Cell::text(s));
        let mut first = vec![
            None,
            t("Antal timer"),
            t("Antal"),
            t("Samlet timer"),
            t("Inkl. moms"),
            t("Ekskl. moms"),
            t("Dato"),
            t("Nr."),
            t("Beløb"),
        ];
        first.resize(width, t(word));
        let mut rows = vec![first];
        rows.extend((0..999).map(|_| vec![t(word); width]));
        Sheet {
            name: "Stor".into(),
            hidden: false,
            date1904: false,
            rows,
        }
    }

    /// The quickest of `runs` reads of a sheet, both parsers: a busy machine's pause isn't read as slowness.
    fn quickest(sheet: &Sheet, runs: usize) -> Duration {
        (0..runs)
            .map(|_| {
                let start = Instant::now();
                let _ = parse_hours(sheet);
                let _ = parse_payment_plan(sheet);
                start.elapsed()
            })
            .min()
            .unwrap_or_default()
    }

    /// The reviews of #111: sheets at the reader's limits are read in linear time. Measured against themselves, not
    /// the clock, so a busy machine doesn't fail them and a quadratic read can't pass: eight times the work must take
    /// about eight times as long (under twenty-four), where a quadratic read takes sixty-four. One test, so the two
    /// never run at once and slow each other down; a generous bound on the clock besides, far under the quadratic's
    /// minutes.
    #[test]
    fn sheets_at_the_limits_are_read_in_linear_time() {
        let runs = if cfg!(debug_assertions) { 1 } else { 3 };
        // A sheet of 200,000 labels that each set a parser looking further, 200 wide against 25 wide: where a label
        // makes it look along its row, the wide one takes sixty-four times as long.
        for word in [
            "Færdiggørelses %",
            "Forrige uge",
            "Faktureret:",
            "Budget",
            "Ventetid",
            "Kontakt 12 34 56 78",
        ] {
            let (narrow, wide) = (swollen(word, 25), swollen(word, 200));
            assert_eq!(wide.rows.iter().map(Vec::len).sum::<usize>(), 200_000);
            let (a, b) = (quickest(&narrow, runs), quickest(&wide, runs));
            println!("{word}: {a:?} 25 wide, {b:?} 200 wide");
            assert!(b < a * 24, "{word}: {a:?} 25 wide, {b:?} 200 wide");
            assert!(b < Duration::from_secs(60), "{word}: {b:?}");
            let payments = parse_payment_plan(&wide);
            if let Ok(p) = payments {
                assert!(p.notes.len() <= omnie_core::sheets::NOTES_SHOWN);
            }
        }
        // Long distinct texts, each a run of eight-digit numbers a reference word names ("Ordre 12345678 " again and
        // again), so every number is looked at and the word before it read: the check must look back a few characters,
        // never over the whole text. Eight times as long: under twenty-four times the time, where looking back over the
        // whole text takes sixty-four.
        let sheet = |repeats: usize| {
            let t = |s: String| Some(Cell::text(s));
            let mut rows = vec![vec![
                None,
                t("Inkl. moms".into()),
                t("Ekskl. moms".into()),
                t("Dato".into()),
                t("Nr.".into()),
                t("Beløb".into()),
            ]];
            rows.extend((0..20).map(|i| {
                vec![
                    t(format!("{}{i}", "Ordre 12345678 ".repeat(repeats))),
                    Some(Cell::number("1")),
                    Some(Cell::number("1")),
                ]
            }));
            Sheet {
                name: "Lang".into(),
                hidden: false,
                date1904: false,
                rows,
            }
        };
        let (short, long) = (sheet(250), sheet(2000));
        let (a, b) = (quickest(&short, 3), quickest(&long, 3));
        println!("long texts: {a:?} for 250 numbers a text, {b:?} for 2000");
        assert!(b < a * 24, "{a:?} for 250 numbers a text, {b:?} for 2000");
        assert!(b < Duration::from_secs(60), "{b:?}");
    }
}
