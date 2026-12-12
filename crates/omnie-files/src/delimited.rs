//! Delimited text (`.csv`, `.tsv`, `.txt`) as one sheet of text cells.
//!
//! - **Encoding:** a byte order mark says UTF-8, UTF-16 LE or UTF-16 BE, and the text must be valid in it.
//!   Without one, the file is UTF-8 if it is valid UTF-8, and otherwise Windows-1252 (what Excel on Danish
//!   Windows writes as "CSV") if the bytes that aren't UTF-8 outnumber the multi-byte UTF-8 characters (a pair
//!   of Windows-1252 letters, Ø and a no-break space, can happen to be one). A file with at least as many UTF-8
//!   characters as stray bytes is refused: neither reading garbles only the stray bytes. So is text with a NUL
//!   in it, which is what UTF-16 without a byte order mark looks like.
//! - **Delimiter:** tab, `;` or `|`, when it is the only one of the three anywhere in the file outside quotes,
//!   or the others appear only inside its own quoted values.
//!   A comma is never taken for a delimiter by guessing: in a Danish file it is the decimal comma
//!   ("1.234,56"), in an English one it may group thousands ("1,234.56"), and a guess that splits an amount
//!   silently gives a wrong figure. Excel on Danish Windows writes `;`.
//! - **Refused, for a person to decide ([`ReadError::NeedsDelimiter`]):**
//!   - more than one of tab, `;` and `|` outside quotes;
//!   - any comma outside quotes but the decimal comma of a Danish amount that is a value of its own, in a
//!     record the delimiter splits into two values or more. A comma file with a stray `;`, `|` or tab on its
//!     lines can't be told from a `;`, `|` or tab file with commas in its text, whatever lines come with it;
//!     so a `;` export with "Husleje, januar" unquoted in it is for a person to decide too;
//!   - with a delimiter, amounts that are all like `12,34`, none with a thousands dot: as without one, an amount,
//!     or two whole numbers on either side of a comma?
//!   - anything but the delimiter or a line break after a closing quote: RFC 4180 doesn't allow it, the csv
//!     crate glues it onto the value, and it is what a quote left open looks like when it closes in the middle
//!     of a later line;
//!   - a quoted value that runs over a line break and holds a comma, tab, `;` or `|`: what a quote left open
//!     looks like, since the value then swallows the records after it. A two-line address with a comma in it
//!     ("Vej 1,\n8000 Aarhus") is refused with it;
//!   - line breaks of more than one kind (CRLF, LF, CR) outside quotes: one of them is likely inside a value,
//!     where it would end the record early. And U+0085, U+2028 or U+2029 anywhere, quoted or not, which the
//!     reader doesn't end lines at, but an editor may have;
//!   - a record whose only value holds a comma, tab, `;` or `|` inside quotes: a line quoted whole, as when a
//!     `;` file is opened as a comma file and saved again, or a comma file with every line quoted. With no
//!     delimiter, any comma, tab, `;` or `|`, quoted or not;
//!   - with no delimiter, any comma: a one-column file of Danish amounts ("7.461,1") is a headerless English
//!     comma file of a price and a quantity just as well.
//!
//!   A Danish decimal comma has digits, with thousands dots, from the start of a field (the line's start, or
//!   after the delimiter), then the comma, then one or two digits that end the field: "1.234,56", "-99,5". A
//!   first group of 0 before a thousands dot ("0.500,12") isn't one. So a `;`, `|` or tab file of Danish
//!   amounts reads when one of them shows a thousands dot, and its other amounts may then be like "12,34".
//!   That is the one guess left: a comma file whose values hold the delimiter beside numbers, so that each of
//!   its commas sits between digits as an amount's would ("ref;1.234,56", "1.000,5;B", then "ref;1,5"), is
//!   read wrong.
//! - **Named delimiter:** [`crate::open_delimited`] reads a file with the delimiter a person names (tab, `;`,
//!   `|` or `,`), or as one column. Nothing is guessed then.
//! - **Cells:** every field is text, as typed, even one that looks like a number: reading "1.234,56" needs to
//!   know the number style ([`crate::typed`]). An empty field is an empty cell. A quote opens a quoted field
//!   only at the field's start, and a doubled quote inside one is a quote, as in RFC 4180; a file that ends
//!   inside a quoted field is refused, since its last field would swallow the rows after it. With a delimiter
//!   a person names, text after a closing quote is kept with the value, as the csv crate reads it.
//!
//! The sheet limits apply to the fields that hold something; a file beyond one is refused, not cut short.

use std::borrow::Cow;

use encoding_rs::{Encoding, UTF_8, UTF_16BE, UTF_16LE, WINDOWS_1252};

use crate::cell::{Cell, Sheet, SheetBuilder};
use crate::error::ReadError;

/// The delimiters a file is sniffed for. Never the comma (see the module's docs).
const CANDIDATES: [u8; 3] = *b"\t;|";
/// The delimiters a person may name.
const NAMED: [u8; 4] = *b"\t;|,";
/// The delimiter of a one-column file: a byte the text can't hold ([`decode`] refuses a NUL).
const ONE_COLUMN: u8 = 0;

fn strict(encoding: &'static Encoding, bytes: &[u8]) -> Result<String, ReadError> {
    encoding
        .decode_without_bom_handling_and_without_replacement(bytes)
        .map(Cow::into_owned)
        .ok_or_else(|| ReadError::Corrupt(format!("the text isn't valid {}", encoding.name())))
}

/// The valid UTF-8 sequences of two bytes or more in the bytes, and the bytes that aren't UTF-8.
fn utf8_counts(mut bytes: &[u8]) -> (usize, usize) {
    let multibyte = |text: &str| text.chars().filter(|c| !c.is_ascii()).count();
    let mut valid_multibyte = 0;
    let mut invalid = 0;
    loop {
        match std::str::from_utf8(bytes) {
            Ok(text) => return (valid_multibyte + multibyte(text), invalid),
            Err(e) => {
                let (valid, rest) = bytes.split_at(e.valid_up_to());
                valid_multibyte += std::str::from_utf8(valid).map_or(0, multibyte);
                // The invalid bytes, or an incomplete sequence at the end.
                let bad = e.error_len().unwrap_or(rest.len());
                invalid += bad;
                bytes = rest.get(bad..).unwrap_or(&[]);
            }
        }
    }
}

pub(crate) fn decode(bytes: &[u8]) -> Result<String, ReadError> {
    let text = if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        strict(UTF_8, rest)?
    } else if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        strict(UTF_16LE, rest)?
    } else if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        strict(UTF_16BE, rest)?
    } else {
        match std::str::from_utf8(bytes) {
            Ok(text) => text.to_string(),
            Err(_) => {
                let (valid, invalid) = utf8_counts(bytes);
                if invalid <= valid {
                    return Err(ReadError::Corrupt(
                        "the text is UTF-8 with bytes that aren't: its encoding can't be told".into(),
                    ));
                }
                WINDOWS_1252.decode_without_bom_handling(bytes).0.into_owned()
            }
        }
    };
    if text.contains('\0') {
        return Err(ReadError::Corrupt(
            "the text has NUL characters: UTF-16 without a byte order mark, or not text".into(),
        ));
    }
    Ok(text)
}

fn reader(text: &str, delimiter: u8) -> csv::Reader<&[u8]> {
    csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .delimiter(delimiter)
        .from_reader(text.as_bytes())
}

/// Where a byte leaves the text, by the csv crate's rules: a quote opens a quoted field only at the start of a
/// field, a doubled quote inside one is a quote, and the next lone quote closes it.
#[derive(Clone, Copy, PartialEq)]
enum Quotes {
    FieldStart,
    Unquoted,
    Quoted,
    QuoteInQuoted,
}

fn step(state: Quotes, b: u8, delimiter: u8) -> Quotes {
    match (state, b) {
        (Quotes::FieldStart, b'"') | (Quotes::QuoteInQuoted, b'"') => Quotes::Quoted,
        (Quotes::Quoted, b'"') => Quotes::QuoteInQuoted,
        (Quotes::Quoted, _) => Quotes::Quoted,
        (_, b) if b == delimiter || b == b'\n' || b == b'\r' => Quotes::FieldStart,
        (_, _) => Quotes::Unquoted,
    }
}

/// Where a field can begin or end besides the record's own start and end: the delimiter and line breaks.
fn is_field_edge(b: u8, delimiter: u8) -> bool {
    b == delimiter || b == b'\n' || b == b'\r'
}

/// Whether the comma at `at` sits inside a Danish amount: digits, with thousands dots, from the start of the
/// field (after an optional minus), then the comma, then one or two digits that end the field.
fn is_decimal_comma(raw: &[u8], at: usize, delimiter: u8) -> bool {
    let after = raw.get(at.saturating_add(1)..).unwrap_or(&[]);
    let fraction = after.iter().take_while(|b| b.is_ascii_digit()).count();
    let ends = after.get(fraction).is_none_or(|&b| is_field_edge(b, delimiter));
    if !(1..=2).contains(&fraction) || !ends {
        return false;
    }
    let before = raw.get(..at).unwrap_or(&[]);
    let whole = before
        .iter()
        .rev()
        .take_while(|b| b.is_ascii_digit() || **b == b'.')
        .count();
    let start = before.len().saturating_sub(whole);
    let number = before.get(start..).unwrap_or(&[]);
    let mut groups = number.split(|&b| b == b'.');
    let grouped = number.contains(&b'.');
    let first_ok = groups
        .next()
        .is_some_and(|g| !g.is_empty() && (grouped <= (g.len() <= 3 && !g.starts_with(b"0"))));
    let rest_ok = groups.all(|g| g.len() == 3);
    let sign = start.checked_sub(1).and_then(|i| before.get(i)).copied();
    let edge = match sign {
        None => true,
        Some(b'-') => start
            .checked_sub(2)
            .and_then(|i| before.get(i))
            .is_none_or(|&b| is_field_edge(b, delimiter)),
        Some(b) => is_field_edge(b, delimiter),
    };
    first_ok && rest_ok && edge
}

/// Whether `byte` appears outside quotes anywhere in the text, with quotes placed as `delimiter` reads it.
fn appears(text: &str, byte: u8, delimiter: u8) -> bool {
    let mut state = Quotes::FieldStart;
    for &b in text.as_bytes() {
        if b == byte && state != Quotes::Quoted {
            return true;
        }
        state = step(state, b, delimiter);
    }
    false
}

/// The one candidate delimiter in the text outside quotes, if there is exactly one.
pub(crate) enum Sniffed {
    Delimiter(u8),
    /// More than one: only a person can say which separates the values.
    Several,
    Nothing,
}

/// The candidates that appear outside quotes, by their own reading. One that appears only inside the quoted
/// values of another's reading (a `|` in `"MobilePay | Jens"` of a quoted `;` export) is explained by it.
pub(crate) fn sniff(text: &str) -> Sniffed {
    let found: Vec<u8> = CANDIDATES.into_iter().filter(|&d| appears(text, d, d)).collect();
    let mut explaining = found
        .iter()
        .copied()
        .filter(|&d| found.iter().all(|&other| other == d || !appears(text, other, d)));
    match (found.is_empty(), explaining.next(), explaining.next()) {
        (true, _, _) => Sniffed::Nothing,
        (false, Some(d), None) => Sniffed::Delimiter(d),
        (false, _, _) => Sniffed::Several,
    }
}

/// What the commas say about reading the text with a delimiter.
#[derive(Debug, PartialEq)]
enum CommasSay {
    /// Every comma is the decimal comma of a Danish amount, and one at least shows a thousands dot.
    Amounts,
    /// A comma that may separate values: anywhere but in a Danish amount in a record the delimiter splits.
    MaySeparate,
    /// Every comma is in an amount like `12,34`: an amount, or two whole numbers?
    BarePairs,
    /// A record's only value holds a comma, tab, `;` or `|` inside quotes: a line quoted whole, as when a `;`
    /// file is opened as a comma file and saved again, or a comma file with every line quoted.
    QuotedLine,
}

fn commas(text: &str, delimiter: u8) -> CommasSay {
    let bytes = text.as_bytes();
    let mut reader = reader(text, delimiter);
    let mut record = csv::StringRecord::new();
    let (mut grouped, mut bare) = (false, false);
    loop {
        let start = usize::try_from(reader.position().byte()).unwrap_or(usize::MAX);
        if !matches!(reader.read_record(&mut record), Ok(true)) {
            break;
        }
        let end = usize::try_from(reader.position().byte()).unwrap_or(usize::MAX);
        let raw = bytes.get(start..end).unwrap_or_default();
        let mut values = record.iter().filter(|field| !field.is_empty());
        let (first, split) = (values.next(), values.next().is_some());
        let mut state = Quotes::FieldStart;
        for (i, &b) in raw.iter().enumerate() {
            if b == b',' && state != Quotes::Quoted {
                if !split || !is_decimal_comma(raw, i, delimiter) {
                    return CommasSay::MaySeparate;
                }
                let before = raw.get(..i).unwrap_or_default();
                let number = before.iter().rev().take_while(|b| b.is_ascii_digit() || **b == b'.');
                if number.filter(|b| **b == b'.').count() > 0 {
                    grouped = true;
                } else {
                    bare = true;
                }
            }
            state = step(state, b, delimiter);
        }
        // An unquoted comma on such a line was refused above; a quoted one, or a quoted delimiter, is refused here.
        if !split && first.is_some_and(|value| value.bytes().any(|b| b == b',' || CANDIDATES.contains(&b))) {
            return CommasSay::QuotedLine;
        }
    }
    if bare && !grouped {
        CommasSay::BarePairs
    } else {
        CommasSay::Amounts
    }
}

/// What a quote left open, or a line break inside a value, looks like. A file that ends inside quotes is left to
/// [`read_text`], which says so more exactly.
fn quoting_trouble(text: &str, delimiter: u8) -> Option<&'static str> {
    if text.contains(['\u{85}', '\u{2028}', '\u{2029}']) {
        return Some("it has a line separator the reader doesn't end lines at");
    }
    let bytes = text.as_bytes();
    let mut state = Quotes::FieldStart;
    // The kinds of line break outside quotes: CRLF, LF and CR.
    let mut breaks = [false; 3];
    let (mut line_break, mut separator) = (false, false);
    for (i, &b) in bytes.iter().enumerate() {
        let next = step(state, b, delimiter);
        if state == Quotes::QuoteInQuoted && !matches!(b, b'"' | b'\n' | b'\r') && b != delimiter {
            return Some("text follows a closing quote: a quote may be missing");
        }
        if state == Quotes::FieldStart && next == Quotes::Quoted {
            (line_break, separator) = (false, false);
        } else if state == Quotes::Quoted && next == Quotes::Quoted {
            line_break |= b == b'\n' || b == b'\r';
            separator |= matches!(b, b',' | b'\t' | b';' | b'|');
            if line_break && separator {
                return Some(
                    "a quoted value runs over several lines and holds a comma, tab, ; or |: a quote may be missing",
                );
            }
        } else if state != Quotes::Quoted {
            let after_cr = i.checked_sub(1).and_then(|j| bytes.get(j)) == Some(&b'\r');
            match b {
                b'\r' if bytes.get(i.saturating_add(1)) == Some(&b'\n') => breaks[0] = true,
                b'\r' => breaks[2] = true,
                b'\n' if !after_cr => breaks[1] = true,
                _ => {}
            }
        }
        state = next;
    }
    (breaks.iter().filter(|&&kind| kind).count() > 1)
        .then_some("its lines end in more than one way: a line break may be inside a value")
}

/// Whether the text ends inside a quoted field. The csv crate itself reads such a file to its end as one field,
/// without an error.
fn ends_in_quotes(text: &str, delimiter: u8) -> bool {
    text.as_bytes()
        .iter()
        .fold(Quotes::FieldStart, |state, &b| step(state, b, delimiter))
        == Quotes::Quoted
}

/// Whether the text has a comma outside quotes, as the delimiter places them.
fn has_comma(bytes: &[u8], delimiter: u8) -> bool {
    let mut state = Quotes::FieldStart;
    for &b in bytes {
        if b == b',' && state != Quotes::Quoted {
            return true;
        }
        state = step(state, b, delimiter);
    }
    false
}

/// Reads delimited text, sniffing the delimiter (never the comma), or refuses it when only a person can say
/// how it splits.
pub(crate) fn read(bytes: &[u8], name: String) -> Result<Sheet, ReadError> {
    let text = decode(bytes)?;
    let needs = |why: &str| Err(ReadError::NeedsDelimiter(why.into()));
    let delimiter = match sniff(&text) {
        Sniffed::Several => return needs("it has more than one of tab, ; and | between its values"),
        Sniffed::Delimiter(d) => d,
        Sniffed::Nothing => ONE_COLUMN,
    };
    if ends_in_quotes(&text, delimiter) {
        return read_text(&text, name, delimiter);
    }
    if let Some(why) = quoting_trouble(&text, delimiter) {
        return needs(why);
    }
    if delimiter == ONE_COLUMN {
        if has_comma(text.as_bytes(), ONE_COLUMN) {
            return needs("its commas could separate columns or belong to values");
        }
        // With no delimiter outside quotes, one inside them, or a comma, is a line quoted whole.
        if text.bytes().any(|b| b == b',' || CANDIDATES.contains(&b)) {
            return needs("a quoted line holds a comma, tab, ; or |: it may be a whole line of values");
        }
        return read_text(&text, name, ONE_COLUMN);
    }
    match commas(&text, delimiter) {
        CommasSay::MaySeparate => needs("a comma in it could separate columns, as well as the delimiter"),
        CommasSay::BarePairs => needs("every amount in it is like 12,34: an amount, or two whole numbers?"),
        CommasSay::QuotedLine => needs("a quoted line holds a comma, tab, ; or |: it may be a whole line of values"),
        CommasSay::Amounts => read_text(&text, name, delimiter),
    }
}

/// Reads delimited text with the delimiter a person chose (`None` for one column), instead of a guess. A file
/// that ends inside a quoted field is still refused.
pub(crate) fn read_with(bytes: &[u8], name: String, delimiter: Option<u8>) -> Result<Sheet, ReadError> {
    let delimiter = match delimiter {
        Some(d) if NAMED.contains(&d) => d,
        Some(_) => return Err(ReadError::Unsupported),
        None => ONE_COLUMN,
    };
    let text = decode(bytes)?;
    read_text(&text, name, delimiter)
}

fn read_text(text: &str, name: String, delimiter: u8) -> Result<Sheet, ReadError> {
    if ends_in_quotes(text, delimiter) {
        return Err(ReadError::Corrupt("the file ends inside a quoted field".into()));
    }
    let mut records = reader(text, delimiter);
    let mut record = csv::StringRecord::new();
    let mut builder = SheetBuilder::default();
    let mut row: u64 = 0;
    while records
        .read_record(&mut record)
        .map_err(|e| ReadError::Corrupt(e.to_string()))?
    {
        for (col, field) in record.iter().enumerate() {
            if !field.is_empty() {
                builder.put(row, u64::try_from(col).unwrap_or(u64::MAX), Some(Cell::text(field)))?;
            }
        }
        row += 1;
    }
    Ok(builder.finish(name, false, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniffs_the_delimiter_but_never_the_comma() {
        let sniff = |text: &str| match sniff(text) {
            Sniffed::Delimiter(d) => d,
            Sniffed::Several => b'?',
            Sniffed::Nothing => ONE_COLUMN,
        };
        assert_eq!(sniff("a;b;c\n1;2;3\n"), b';');
        assert_eq!(sniff("a\tb\n1\t2\n"), b'\t');
        assert_eq!(sniff("a|b\n1|2\n"), b'|');
        assert_eq!(sniff("Konto;Beløb\n1;1.234,56\n2;99,50\n"), b';');
        // A quoted delimiter is part of its field.
        assert_eq!(sniff("\"a;b\";c\n\"d;e\";f\n"), b';');
        assert_eq!(sniff("one column\nno delimiter\n"), ONE_COLUMN);
        // Two delimiters, for a person to decide.
        assert_eq!(sniff("a\tb;c\n1\t2;5\n"), b'?');
        assert_eq!(sniff("A|x;y\nB|z;w\n"), b'?');
        // Commas never: a comma file has no sniffed delimiter.
        assert_eq!(sniff("a,b,c\n1,2,3\n"), ONE_COLUMN);
    }

    /// Every file the first five reviews raised: read as it should be, or refused. Never split at an amount.
    #[test]
    fn commas_that_may_belong_to_amounts_are_never_split() {
        let read = |text: &str| read(text.as_bytes(), "x.csv".into());
        let shape = |text: &str| read(text).map(|s| (s.rows.len(), s.rows.iter().map(Vec::len).max().unwrap_or(0)));
        let refused = |text: &str| matches!(read(text), Err(ReadError::NeedsDelimiter(_)));
        // A one-column file of Danish amounts is a headerless English comma file of a price and a quantity just
        // as well ("7.461,1", the seventh review): a person says which. Without commas, one column.
        assert!(refused("Beløb\n1.234,56\n99,50\n"));
        assert!(refused("7.461,1\n"));
        assert_eq!(shape("Navn\nJens Hansen\nHansen Jens\n").unwrap(), (3, 1));
        assert!(refused("Navn\nJens Hansen\n\"Hansen, Jens\"\n"));
        // A one-comma-per-line file of a stray delimiter: 62 lines, one ; on line 2, refused whole.
        let mut long = String::from("Dato,Beløb\n2026-01-01,1;2\n");
        for i in 0..60 {
            long.push_str(&format!("2026-01-{:02},{i}.50\n", i % 28 + 1));
        }
        assert!(refused(&long));
        // A Danish semicolon file with a title line without commas still reads, once an amount shows a
        // thousands dot.
        assert_eq!(
            shape("Kontoudtog januar\nKonto;Beløb\n1010;1.099,50\n1020;99,50\n").unwrap(),
            (4, 2)
        );
        assert!(refused("Kontoudtog januar\nKonto;Beløb\n1010;99,50\n"));
        // Every other file with commas, refused: only a person can say how it splits.
        for text in [
            "Beløb, kr.\r\n99,50\r\n-12,00\r\n450,75\r\n",
            "Beløb, kr.\n1234,56\n-99,5\n25000\n",
            "Beløb\n1.234,56 kr.\n99,50 kr.\n",
            "Beløb\n1 234,56\n99,50\n",
            "Amount\n1,234.56\n12,345.00\n",
            "Dato,Tekst,Beløb\n01-01-2026,Løn,99,50\n",
            "Dato,Tekst,Beløb, kr.\r\n01-01-2026,Løn,99,50\r\n02-01-2026,Husleje,-1.234,56\r\n",
            "Dato,Beløb, kr.\n01-01-2026,99,50\n02-01-2026,-1.234,56\n",
            "01-01-2026,Løn,99,50\n02-01-2026,Husleje,-1.234,56\n",
            "Dato,Beløb, kr.,Saldo, kr.\n01-01-2026,99,50,1.099,50\n",
            "2026-01-01,Salary,1,234.56\n2026-01-02,Rent,2,000.00\n",
            "Date,Amount (USD, net)\n2026-01-01,1,234.56\n2026-01-02,12,000.00\n",
            "a,b,c\n1,2,3\n4,5,6\n",
            "id,qty\n1,5\n2,10\n",
            "-5,10\n-3,20\n",
            // A stray ;, | or tab in a comma file, or a title line above one (fifth review).
            "Date,Description,Amount\n2026-01-01,Transfer | ref 123,100.00\n2026-01-02,Rent,900.00\n",
            "Dato,Tekst,Beløb\n01-01-2026,Løn; januar,\"99,50\"\n02-01-2026,Husleje,\"-1.234,56\"\n",
            "Navn,Beløb\nJens\tHansen,100\nIb,200\n",
            "Konto: 1234-567; Periode: januar\nDato,Tekst,Beløb\n01-01-2026,Løn,\"99,50\"\n",
            "Tekst,Beløb\nRef;123,45\n",
            // Two delimiters, and lines with commas that are all bare pairs under a title.
            "A|x;y\nB|z;w\n",
            "Lager 2026\n1001,5\n1002,12\n1003,7\n",
            "1001,5\n1002,12\n1003\n",
            "Beløb\n99,50\n12,00\n",
        ] {
            assert!(refused(text), "{text:?}");
        }
        // A comma in text, unquoted, in a semicolon or tab file: a comma file with a stray delimiter on its lines
        // looks the same (the seventh review), so a person says which. Quoted, it reads.
        for text in [
            "Konto;Beløb, kr.\n1010;1.234,56\n1020;99,50\n",
            "Tekst\tBeløb\nHusleje, januar\t12.500,00\nLøn\t25.000,00\nVarer\t99,50\n",
            "Tekst\tBeløb\nHusleje, januar\t12.500,00\n",
        ] {
            assert!(refused(text), "{text:?}");
        }
        assert_eq!(
            shape("Konto;\"Beløb, kr.\"\n1010;1.234,56\n1020;99,50\n").unwrap(),
            (3, 2)
        );
        assert_eq!(
            shape("Tekst\tBeløb\n\"Husleje, januar\"\t12.500,00\nLøn\t25.000,00\n").unwrap(),
            (3, 2)
        );
        // A person can name the comma, or one column, for a refused file.
        let mut named = crate::open_delimited(b"id,qty\n1,5\n2,10\n".to_vec(), "x.csv", Some(b',')).unwrap();
        let sheet = crate::SheetReader::read(&mut named, 0).unwrap();
        assert_eq!((sheet.rows.len(), sheet.rows.iter().map(Vec::len).max()), (3, Some(2)));
        let mut one = crate::open_delimited("Beløb, kr.\n99,50\n".as_bytes().to_vec(), "x.csv", None).unwrap();
        let sheet = crate::SheetReader::read(&mut one, 0).unwrap();
        assert_eq!((sheet.rows.len(), sheet.rows.iter().map(Vec::len).max()), (2, Some(1)));
        assert!(matches!(
            crate::open_delimited(b"a.b".to_vec(), "x.csv", Some(b'.')),
            Err(ReadError::Unsupported)
        ));
    }

    /// The sixth review's files: a stray delimiter on every line of a comma file, a delimiter that first appears
    /// late, a quoted comma above bare pairs, a quote left open, and a thousands group of 0.
    #[test]
    fn the_sixth_reviews_files_are_refused_or_read_right() {
        let read = |text: &str| read(text.as_bytes(), "x.csv".into());
        let refused = |text: &str| matches!(read(text), Err(ReadError::NeedsDelimiter(_)));
        let notes = |n: usize| (0..n).map(|i| format!("Bemærkning {i}\n")).collect::<String>();
        let piped = (0..56).map(|i| format!("{i}|x\n")).collect::<String>();
        for text in [
            // B1: a comma file with a stray delimiter on every line, trailing or leading.
            "1,Alice,admin|user,1200.00\n2,Bob,user|guest,99.50\n".to_owned(),
            "Date,Description,Amount;\n2026-01-01,Rent,1200.00;\n2026-01-02,Food,99.50;\n".to_owned(),
            "Dato,Tekst,Beløb\t\n01-01-2026,Løn,\"99,50\"\t\n".to_owned(),
            "\tDate,Amount\n\t2026-01-01,1200.00\n".to_owned(),
            // B2 and N4: two delimiters, however late the second appears or however the first scores.
            format!("{piped}1010;99,50\n1020;12,00\n"),
            "Report|2026\na|b;c;d\ne|f;g;h\n".to_owned(),
            // S1: a quoted comma above or below bare pairs.
            "\"Lager, januar 2026\"\n1001,5\n1002,12\n1003,7\n".to_owned(),
            "1001,5\n1002,12\n\"Printed 06-12-2026, 10:00\"\n".to_owned(),
            "\"Beløb, kr.\"\n10,20\n30,40\n".to_owned(),
            // S2: a quote left open, whose value swallows the rows after it.
            "Vare;Beløb\n\"Tilbud;99,50\nKabel;12,00\nSkærm 24\";1.999,00\nMus;150,00\n".to_owned(),
            // N3: a first thousands group of 0 isn't a Danish amount.
            "1.250,5\n2.125,12\n0.500,3\n".to_owned(),
        ] {
            assert!(refused(&text), "{text:?}");
        }
        // B2: a delimiter that first appears after many lines splits them all.
        for (late, d) in [
            (
                format!("{}Dato;Tekst;Beløb\n01-01-2026;Løn;25.000,00\n", notes(50)),
                ';',
            ),
            (format!("{}a\tb\n1\t2\n", notes(55)), '\t'),
        ] {
            let sheet = read(&late).unwrap();
            let last = sheet.rows.last().unwrap();
            assert_eq!(last.len(), if d == ';' { 3 } else { 2 }, "{late:?}");
            assert!(
                sheet
                    .rows
                    .iter()
                    .flatten()
                    .flatten()
                    .all(|c| !format!("{c:?}").contains(d)),
                "{late:?}"
            );
        }
        // A value over two lines, without the delimiter in it, still reads.
        let sheet = read("Navn;Adresse\nJens;\"Vej 1\n8000 Aarhus\"\n").unwrap();
        assert_eq!((sheet.rows.len(), sheet.rows.iter().map(Vec::len).max()), (2, Some(2)));
    }

    /// The seventh review's files: bare pairs under a title that holds the delimiter, a comma file with a stray
    /// delimiter on its rows and a title or footer, and a quote left open that closes in the middle of a value.
    /// And a quoted export whose values hold another delimiter, which reads.
    #[test]
    fn the_seventh_reviews_files_are_refused_or_read_right() {
        let read = |text: &str| read(text.as_bytes(), "x.csv".into());
        let refused = |text: &str| matches!(read(text), Err(ReadError::NeedsDelimiter(_)));
        for text in [
            "Lager; januar 2026\n1001,5\n1002,12\n1003,7\n",
            "Lager | januar 2026\n1001,5\n1002,12\n1003,7\n",
            "Lager\t2026\n1001,5\n1002,12\n1003,7\n",
            "Lager;\n1001,5\n1002,12\n",
            "1001,5\n1002,12\nSide 1 | 1\n",
            "Saldo; 2026\n-5,10\n-3,20\n",
            "Lager; januar 2026\r\n1001,5\r\n1002,12\r\n",
            "Brugere | eksport 2026-12-06\n1,Alice,admin|user,1200.00\n2,Bob,user|guest,99.50\n",
            "1,Alice,admin|user,1200.00\n2,Bob,user|guest,99.50\nExported|2026-12-06\n",
            "Users\t2026\n1,Alice,admin\tuser,1200.00\n2,Bob,user\tguest,99.50\n",
            "1,Alice,admin;user,1200.00\n2,Bob,user;guest,99.50\nvip;2026,12\n",
            "Brugere | eksport\n1,Alice,admin|user,1200.00\n2,Bob,user|guest,99.50\n3,Carl,dev|ops,5.00\nSide | 1\n",
            "Vare;Note\nKabel;\"Tilbud\n24\" skærm;1.999,00\nMus;150,00\n",
            "Vare\tNote\r\nKabel\t\"Tilbud\r\n24\" skærm\t1.999,00\r\nMus\t150,00\r\n",
            "Navn\n\"Jens\" Hansen\n",
            // What the reviewer's generated comma files still read wrong under a majority rule.
            "ref;1,5\r\nref;1,7\r\nref;1,1\r\n",
            "a;b,qty\rref;1,36\rUdskrevet; 06-12-2026\r",
            "Report|Q4\r6872,admin|user,,5\rSide 1 | 1\r",
        ] {
            assert!(refused(text), "{text:?}");
        }
        for bytes in [
            [&[0xEF, 0xBB, 0xBF][..], b"Lager; januar 2026\n1001,5\n1002,12\n"].concat(),
            [
                &[0xFF, 0xFE][..],
                &"Lager; 2026\n1001,5\n"
                    .encode_utf16()
                    .flat_map(u16::to_le_bytes)
                    .collect::<Vec<_>>(),
            ]
            .concat(),
        ] {
            assert!(matches!(
                super::read(&bytes, "x.csv".into()),
                Err(ReadError::NeedsDelimiter(_))
            ));
        }
        // A quoted export whose values hold another candidate, and a value over two lines that closes cleanly.
        let shape = |text: &str| read(text).map(|s| (s.rows.len(), s.rows.iter().map(Vec::len).max().unwrap_or(0)));
        assert_eq!(
            shape("\"Dato\";\"Tekst\";\"Beløb\"\n\"01-01-2026\";\"MobilePay | Jens\";\"99,50\"\n").unwrap(),
            (2, 3)
        );
        assert_eq!(
            shape("\"Dato\"\t\"Tekst\"\n\"01-01-2026\"\t\"Husleje; januar\"\n").unwrap(),
            (2, 2)
        );
        assert_eq!(
            shape("Navn;Adresse;Beløb\nJens;\"Vej 1\n8000 Aarhus\";1.099,50\n").unwrap(),
            (2, 3)
        );
    }

    /// The eighth review's files: lines quoted whole, line breaks of more than one kind, a quoted value that
    /// swallows a table, an amount's edge that isn't the delimiter, and line separators the reader ignores.
    #[test]
    fn the_eighth_reviews_files_are_refused_or_read_right() {
        let read = |text: &str| read(text.as_bytes(), "x.csv".into());
        let refused = |text: &str| matches!(read(text), Err(ReadError::NeedsDelimiter(_)));
        let table = (0..1000).map(|i| format!("{i}|{i}.000,50|x\n")).collect::<String>();
        for text in [
            // Blocker 1: lines quoted whole, as a ; file saved again from a spreadsheet set for commas.
            "Dato;Tekst;Beløb\n\"01-01-2026;Løn;25.000,50\"\n02-01-2026;Husleje;12500\n\"03-01-2026;El;1.234,56\"\n"
                .to_owned(),
            "\"Dato;Tekst;Beløb\"\n\"01-01-2026;Løn;25.000,50\"\n".to_owned(),
            "Dato\tBeløb\n\"01-01-2026\t1.234,56\"\n02-01-2026\t500\n".to_owned(),
            "Users\t2026\n\"06.12.2026;Husleje;1.234,56\"\n\"01-01-2026;El;99,50\"\n".to_owned(),
            "\"Dato,Tekst,Beløb\"\n\"01-01-2026,Løn,99.50\"\n".to_owned(),
            "Titel;x\n\"Dato,Tekst,Beløb\"\n\"01-01-2026,Løn,99.50\"\n".to_owned(),
            // Blocker 2: a line break of another kind inside a value.
            "Dato;Tekst;Beløb\r\n01-01-2026;Husleje\nJanuar;1.234,56\r\n02-01-2026;Løn;25.000,00\r\n".to_owned(),
            "Dato;Tekst;Beløb\n01-01-2026;Hus\rleje;1.234,56\n02-01-2026;Løn;25.000,00\n".to_owned(),
            "Dato;Tekst;Beløb\r01-01-2026;Hus\nleje;1.234,56\r02-01-2026;Løn;25.000,00\r".to_owned(),
            "Dato\tBeløb\r\n01-01-2026\tHus\nleje\t1.234,56\r\n".to_owned(),
            // Should-fix 3: a quoted value over several lines that holds a table.
            "Titel;\"Rapport\na|b|c\n1|2|3\nslut\"\n".to_owned(),
            format!("Titel;\"Rapport\n{table}slut\"\n"),
            "Kunde;\"Jensen A/S\nDato,Tekst,Beløb\n01-01-2026,Løn,99.50\n02-01-2026,Husleje,1200.00\nSide 1\"\n"
                .to_owned(),
            "\"Rapport\nDato,Tekst,Beløb\n01-01-2026,Løn,99.50\nslut\"\n".to_owned(),
            "Vare;Beløb;Note\nSkærm;1.999,00;\"24\nKabel,150,00\nStik,12,50 3m\"\nMus;150,00;ok\n".to_owned(),
            // Nit 7: only the delimiter is an amount's edge.
            "a;\"b\n\";x|1.005,12;y\n".to_owned(),
            // Nit 8: line separators the reader doesn't end lines at.
            "Dato;Beløb\u{85}01-01;1.234\u{85}02-01;99\u{85}".to_owned(),
            "Dato;Beløb\u{2028}01-01;1.234,56\n".to_owned(),
        ] {
            assert!(refused(&text), "{text:?}");
        }
        let shape = |text: &str| read(text).map(|s| (s.rows.len(), s.rows.iter().map(Vec::len).max().unwrap_or(0)));
        // A note over two lines, as Excel writes Alt+Enter, in a CRLF file: the line break inside quotes doesn't count.
        assert_eq!(
            shape("Navn;Note;Beløb\r\nJens;\"Ring\nefter kl. 9\";1.099,50\r\nIb;ok;12,00\r\n").unwrap(),
            (3, 3)
        );
        // An amount with "kr" after it reads, quoted. One column of amounts doesn't, quoted or not: a comma file
        // quoted line by line looks the same.
        assert!(refused("Beløb\n\"1.234,56\"\n\"-1.234,5\"\n"));
        assert_eq!(
            shape("Tekst;Beløb\nLøn;\"12.500,00 kr\"\nEl;1.234,56\n").unwrap(),
            (3, 2)
        );
    }

    #[test]
    fn says_what_the_commas_say_with_a_delimiter() {
        assert_eq!(
            commas("Konto;Beløb\n1010;1.234,56\n1020;99,50\n", b';'),
            CommasSay::Amounts
        );
        assert_eq!(commas("Konto;Beløb\n1010;\"a,b\"\n", b';'), CommasSay::Amounts);
        // Amounts all like 12,34 don't tell an amount from two numbers; a thousands dot does.
        assert_eq!(
            commas("Konto;Beløb\n1010;99,50\n1020;12,00\n", b';'),
            CommasSay::BarePairs
        );
        // A comma in text, or on a line the delimiter doesn't split, may separate values.
        assert_eq!(
            commas("Tekst;Beløb\nHusleje, januar;1.234,56\n", b';'),
            CommasSay::MaySeparate
        );
        assert_eq!(
            commas("Kontoudtog, januar\nKonto;Beløb\n1010;1.234,56\n", b';'),
            CommasSay::MaySeparate
        );
        assert_eq!(commas("Lager;\n1.001,5\n", b';'), CommasSay::MaySeparate);
    }

    #[test]
    fn tells_a_danish_decimal_comma_from_any_other() {
        for (text, at) in [("1.234,56", 5), ("-1.234,5", 6), ("x;1.234,56", 7), ("99,50", 2)] {
            assert!(is_decimal_comma(text.as_bytes(), at, b';'), "{text}");
        }
        for (text, at) in [
            ("1,2,3", 1),
            ("1.23,45", 4),
            ("2026-01-01,1234.56", 10),
            ("1,234", 1),
            ("x,1", 1),
            ("1,", 1),
        ] {
            assert!(!is_decimal_comma(text.as_bytes(), at, b';'), "{text}");
        }
        assert!(has_comma("Beløb, kr.\n".as_bytes(), ONE_COLUMN));
        assert!(has_comma("Beløb\n1.234,56\n".as_bytes(), ONE_COLUMN));
        assert!(!has_comma(b"\"a,b\"\n", ONE_COLUMN));
        // A quote opens a field only at its start, which the delimiter places.
        assert!(!has_comma(b"x;\"a,b\"\n", b';'));
        assert!(has_comma(b"x;\"a,b\"\n", ONE_COLUMN));
        assert!(!is_decimal_comma(b"0.500,12", 5, b';'));
        assert!(is_decimal_comma(b"0,12", 1, b';'));
        // Only the file's own delimiter is an amount's edge.
        assert!(is_decimal_comma(b"x;1.005,12", 7, b';'));
        assert!(!is_decimal_comma(b"x|1.005,12", 7, b';'));
    }

    #[test]
    fn decodes_by_byte_order_mark_then_utf8_then_windows_1252() {
        let decode = |bytes: &[u8]| decode(bytes).unwrap();
        assert_eq!(decode(&[0xEF, 0xBB, 0xBF, b'a']), "a");
        assert_eq!(decode(&[0xFF, 0xFE, 0xE6, 0x00]), "æ");
        assert_eq!(decode(&[0xFE, 0xFF, 0x00, 0xE6]), "æ");
        assert_eq!(decode("Beløb".as_bytes()), "Beløb");
        assert_eq!(decode(&[b'B', b'e', b'l', 0xF8, b'b', 0x80]), "Beløb€");
        // Text that isn't valid in the encoding its byte order mark states.
        assert!(super::decode(&[0xEF, 0xBB, 0xBF, b'a', 0xF8]).is_err());
        assert!(super::decode(&[0xFF, 0xFE, 0xE6]).is_err());
    }

    #[test]
    fn counts_valid_utf8_among_invalid_bytes() {
        assert_eq!(utf8_counts(b"plain"), (0, 0));
        assert_eq!(utf8_counts(&[b'B', b'e', b'l', 0xF8, b'b']), (0, 1));
        assert_eq!(utf8_counts(&[0xF8, b' ', 0xC3, 0xB8]), (1, 1));
        assert_eq!(utf8_counts(&[0xC3, 0xB8, 0xF8]), (1, 1));
        // Ø and a no-break space in Windows-1252 are a valid UTF-8 pair.
        assert_eq!(utf8_counts(&[0xD8, 0xA0, b'x', 0xF8, 0xC6, b'r']), (1, 2));
        // A sequence cut short at the end isn't one.
        assert_eq!(utf8_counts(&[b'a', 0xF8, 0xC3]), (0, 2));
    }

    #[test]
    fn tells_a_quoted_field_left_open() {
        assert!(ends_in_quotes("a;\"b\nc", b';'));
        assert!(ends_in_quotes("\"a\"\"", b';'));
        assert!(!ends_in_quotes("a;\"b\"\"c\"\n", b';'));
        assert!(!ends_in_quotes("a;5\" x\n", b';'));
        assert!(!ends_in_quotes("\"a\"b;c", b';'));
    }
}
