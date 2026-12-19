//! `packages/budgetark/src/parse.ts`, ported line for line.
//!
//! Reads one project's Budgetark (the Forside sheet), the budget workbook Danish balcony contractors keep per
//! project. The layout is found by its header texts, not by fixed positions. Values are the cached results
//! Excel saved; formulas are never evaluated. Every figure keeps its cell, and anything that doesn't add up,
//! can't be read or needs a decision is reported as an import exception with that cell, never silently fixed
//! (plan §4.4, FIN-011).
//!
//! Free-text remarks below the totals are not read: they can hold personal data and nothing here needs them.
//!
//! The regular expressions of the TypeScript are written out by hand here (no regex engine), each next to
//! the expression it stands for, with JavaScript's meaning of `\s`, `.`, `\b` and the `i` flag (`js.rs`).

use std::collections::{HashMap, HashSet};

use unicode_normalization::UnicodeNormalization;

use super::cents::{close_enough, sum_amounts};
use super::js;
use super::types::{
    Amount, BudgetarkProject, Category, ChangeKind, Checks, ColumnRole, ExceptionCode, GroupKey, GroupTotal,
    HeaderCell, IgnoredColumn, ImportException, Layout, LayoutColumn, LayoutMonth, LayoutProblem, Line, Month,
    MonthChecks, ParseOptions, RevenueChange, Severity, TotalCheck, TotalField,
};
use crate::cell::{Cell, Row, Sheet, cell_ref, column_letters};
use crate::number::excel_amount;

/// Each column's header as the template writes it, and the names other versions of the sheet use. Headers
/// compare by their letters and digits only, so case, spacing and punctuation don't matter ("Budget reg" is
/// "Budget reg."). A name other than the template's is reported, so a person can check the column.
#[derive(Debug)]
pub struct ColumnSpec {
    pub role: ColumnRole,
    pub header: &'static str,
    pub variants: &'static [&'static str],
    pub required: bool,
}

/// The words that mark a change order unsigned (FIN-007), in any case, each where a word starts ("Strandvej underskrevet" and
/// "Rikke godkendt" are not): the sheet's own ("ikke underskrevet", "SKAL VÆRE UNDERSKREVET") and the other ways a sheet says
/// it isn't signed yet. Without one, a change isn't read as unsigned. The TypeScript parser's `UNSIGNED_MARKS` is the same list.
pub const UNSIGNED_MARKS: [&str; 7] = [
    "ikke underskre",
    "ikke-underskre",
    "ej underskre",
    "skal være underskrevet",
    "skal underskrives",
    "afventer underskrift",
    "mangler underskrift",
];

/// Marks that say so only as the change's status: at the end of its label or of its brackets ("Tillæg 4 (ikke godkendt)"),
/// never where they name the work ("Udskiftning af ikke godkendt vindue", "tidl. ikke godkendt, nu underskrevet").
pub const UNSIGNED_STATUS_MARKS: [&str; 1] = ["ikke godkendt"];

/// A letter that makes a mark after it part of another word: the TypeScript parser's `[a-zæøåäöüé]` with the `i` flag.
fn is_word_letter(c: char) -> bool {
    c.is_ascii_alphabetic() || "æøåäöüéÆØÅÄÖÜÉ".contains(c)
}

/// Whether what follows a status mark ends it: spaces, "." and "!" up to the label's end or a closing bracket
/// (`(?=[\s.!]*(?:[)\]]|$))`).
fn ends_status(rest: &[char]) -> bool {
    rest.iter()
        .find(|&&c| !(js::is_space(c) || c == '.' || c == '!'))
        .is_none_or(|&c| c == ')' || c == ']')
}

/// Whether a change order's label marks it unsigned: [`UNSIGNED_MARKS`] where a word starts, [`UNSIGNED_STATUS_MARKS`] as its
/// status. Hyphens other than "-" are read as "-" and a soft hyphen as nothing, so "ikke‑underskrevet" is one. The TypeScript
/// parser's `isUnsignedLabel`.
pub fn is_unsigned_label(label: &str) -> bool {
    let chars: Vec<char> = label
        .chars()
        .filter(|&c| c != '\u{ad}')
        .map(|c| if c == '\u{2010}' || c == '\u{2011}' { '-' } else { c })
        .collect();
    (0..chars.len()).any(|i| {
        let after_letter = i
            .checked_sub(1)
            .and_then(|p| chars.get(p))
            .is_some_and(|&c| is_word_letter(c));
        let Some(rest) = chars.get(i..) else {
            return false;
        };
        !after_letter
            && (UNSIGNED_MARKS.iter().any(|mark| js::match_ci(rest, mark).is_some())
                || UNSIGNED_STATUS_MARKS
                    .iter()
                    .any(|mark| js::match_ci(rest, mark).is_some_and(|n| rest.get(n..).is_some_and(ends_status))))
    })
}

/// `COLUMNS`, in its order (the order of `ColumnRole`).
pub const COLUMNS: [ColumnSpec; 6] = [
    ColumnSpec {
        role: ColumnRole::Sold,
        header: "Budget SALG",
        variants: &["Salgsbudget"],
        required: false,
    },
    ColumnSpec {
        role: ColumnRole::Project,
        header: "Budget PROJEKT",
        variants: &["Projektbudget"],
        required: true,
    },
    ColumnSpec {
        role: ColumnRole::Adjustment,
        header: "Budget reg.",
        variants: &["Budget regulering", "Regulering"],
        required: false,
    },
    ColumnSpec {
        role: ColumnRole::Revised,
        header: "Revideret projekt",
        variants: &["Revideret budget", "Revideret"],
        required: false,
    },
    ColumnSpec {
        role: ColumnRole::ToDate,
        header: "Indt./udg. til dato",
        variants: &["Indtægter/udgifter til dato", "Til dato"],
        required: true,
    },
    ColumnSpec {
        role: ColumnRole::BeforeStart,
        header: "Før opstart",
        variants: &[],
        required: false,
    },
];

fn spec(role: ColumnRole) -> &'static ColumnSpec {
    match role {
        ColumnRole::Sold => &COLUMNS[0],
        ColumnRole::Project => &COLUMNS[1],
        ColumnRole::Adjustment => &COLUMNS[2],
        ColumnRole::Revised => &COLUMNS[3],
        ColumnRole::ToDate => &COLUMNS[4],
        ColumnRole::BeforeStart => &COLUMNS[5],
    }
}

/// `headerKey`: lower case, æ ø å spelled out, compatibility-decomposed, then only a–z and 0–9.
pub fn header_key(s: &str) -> String {
    s.to_lowercase()
        .replace('æ', "ae")
        .replace('ø', "oe")
        .replace('å', "aa")
        .nfkd()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .collect()
}

/// Danish and English month names and their abbreviations.
fn month_index(name: &str) -> Option<u32> {
    Some(match name {
        "januar" | "january" | "jan" => 0,
        "februar" | "february" | "feb" => 1,
        "marts" | "march" | "mar" => 2,
        "april" | "apr" => 3,
        "maj" | "may" => 4,
        "juni" | "june" | "jun" => 5,
        "juli" | "july" | "jul" => 6,
        "august" | "aug" => 7,
        "september" | "sep" | "sept" => 8,
        "oktober" | "october" | "okt" | "oct" => 9,
        "november" | "nov" => 10,
        "december" | "dec" => 11,
        _ => return None,
    })
}

fn full_year(digits: &str) -> i64 {
    let n: i64 = digits.parse().unwrap_or(0);
    if digits.len() == 2 { 2000 + n } else { n }
}

fn in_years(y: i64) -> bool {
    (1990..=2100).contains(&y)
}

/// The calendar date of a day count from 1970-01-01 (proleptic Gregorian), as `new Date(days * 86400000)`.
pub(crate) fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, u32::try_from(month).unwrap_or(1), u32::try_from(day).unwrap_or(1))
}

fn is_month_letter(c: char) -> bool {
    c.is_ascii_alphabetic() || matches!(c, 'æ' | 'ø' | 'å' | 'Æ' | 'Ø' | 'Å')
}

/// `/^([a-zæøå]+)\.?(?:[\s\-/.']+'?(\d{2}|\d{4}))?$/i`: the name, and the year's digits if there are any.
fn match_named(label: &str) -> Option<(String, Option<String>)> {
    let chars: Vec<char> = label.chars().collect();
    let n = chars.iter().take_while(|&&c| is_month_letter(c)).count();
    if n == 0 {
        return None;
    }
    let name: String = chars.iter().take(n).collect();
    let tail = chars.get(n..)?;
    if tail.is_empty() || tail == ['.'] {
        return Some((name, None));
    }
    // Otherwise the tail is separators (at least one) and then exactly two or four digits: `.` and `'` are
    // separators too, so however the optional parts take them, the year is the trailing digits.
    let d = tail.iter().rev().take_while(|c| c.is_ascii_digit()).count();
    if d != 2 && d != 4 {
        return None;
    }
    let (separators, digits) = tail.split_at(tail.len() - d);
    if separators.is_empty()
        || !separators
            .iter()
            .all(|&c| js::is_space(c) || matches!(c, '-' | '/' | '.' | '\''))
    {
        return None;
    }
    Some((name, Some(digits.iter().collect())))
}

/// A label as runs of ASCII digits and single `-`, `/` or `.` separators; `None` if it has anything else.
fn date_tokens(label: &str) -> Option<Vec<String>> {
    let mut tokens: Vec<String> = Vec::new();
    for c in label.chars() {
        if c.is_ascii_digit() {
            match tokens.last_mut() {
                Some(last) if last.bytes().all(|b| b.is_ascii_digit()) => last.push(c),
                _ => tokens.push(c.to_string()),
            }
        } else if matches!(c, '-' | '/' | '.') {
            tokens.push(c.to_string());
        } else {
            return None;
        }
    }
    Some(tokens)
}

fn is_number_token(t: &str, lengths: &[usize]) -> bool {
    t.bytes().all(|b| b.is_ascii_digit()) && lengths.contains(&t.len())
}

fn is_separator_token(t: &str) -> bool {
    matches!(t, "-" | "/" | ".")
}

/// `/^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/` then `/^(?:\d{1,2}[-/.])?(\d{1,2})[-/.](\d{4})$/`: the year
/// and month.
fn match_numeric_month(label: &str) -> Option<(i64, i64)> {
    let tokens = date_tokens(label)?;
    let t: Vec<&str> = tokens.iter().map(String::as_str).collect();
    let year_month = match t.as_slice() {
        [y, s, m] | [y, s, m, _, _]
            if is_number_token(y, &[4]) && is_separator_token(s) && is_number_token(m, &[1, 2]) =>
        {
            let tail_ok = match t.as_slice() {
                [_, _, _, s2, d] => is_separator_token(s2) && is_number_token(d, &[1, 2]),
                _ => true,
            };
            tail_ok.then(|| (y.parse().unwrap_or(0), m.parse().unwrap_or(0)))
        }
        _ => None,
    };
    if year_month.is_some() {
        return year_month;
    }
    match t.as_slice() {
        [d, s1, m, s2, y]
            if is_number_token(d, &[1, 2])
                && is_separator_token(s1)
                && is_number_token(m, &[1, 2])
                && is_separator_token(s2)
                && is_number_token(y, &[4]) =>
        {
            Some((y.parse().unwrap_or(0), m.parse().unwrap_or(0)))
        }
        [m, s, y] if is_number_token(m, &[1, 2]) && is_separator_token(s) && is_number_token(y, &[4]) => {
            Some((y.parse().unwrap_or(0), m.parse().unwrap_or(0)))
        }
        _ => None,
    }
}

/// `withoutNote`, `/^(.*?) ?\([^()]*\p{Alphabetic}[^()]*\)$/u`: "November 2026 (foreløbig)" is "November 2026". A
/// last note in round brackets with a letter in it and no other bracket, after the space before it. The label is
/// already collapsed, so that space is one " " at most.
fn without_note(label: &str) -> &str {
    let Some(rest) = label.strip_suffix(')') else {
        return label;
    };
    let Some(open) = rest.rfind('(') else { return label };
    let note = &rest[open + 1..];
    if note.contains(')') || !note.chars().any(char::is_alphabetic) {
        return label;
    }
    let head = &label[..open];
    head.strip_suffix(' ').unwrap_or(head)
}

/// `readMonthHeader`: a month header is "januar", "januar 2026", "jan. 26", "Jan-26", "2026-01", "01/2026", a
/// date written as text, or a date cell (Excel stores a date as a day number). Anything else is not a month. A note
/// in brackets after the month, with a letter in it ("November 2026 (foreløbig)"), is the sheet's own remark: the
/// month is read without it and the label keeps it. A year in brackets is no note.
pub fn read_month_header(v: Option<&Cell>, date1904: bool) -> HeaderCell {
    let Some(v) = v else { return HeaderCell::Blank };
    let text = match v {
        Cell::Number { text } => {
            // Day numbers from 1954 to 2119: a number that size in a month header is a date, not a figure.
            return match js::day_serial(text) {
                Some(serial) => {
                    let (year, month, day) = civil_from_days(serial - if date1904 { 24_107 } else { 25_569 });
                    HeaderCell::Month {
                        index: month - 1,
                        year: Some(year),
                        label: format!("{year:04}-{month:02}-{day:02}"),
                    }
                }
                None => HeaderCell::Other { label: text.clone() },
            };
        }
        Cell::Bool { value } => {
            return HeaderCell::Other {
                label: value.to_string(),
            };
        }
        Cell::Error { text } => return HeaderCell::Other { label: text.clone() },
        Cell::Text { text } => text,
    };
    let label = js::collapse(text);
    if label.is_empty() {
        return HeaderCell::Blank;
    }
    if label.to_lowercase() == "mdr" {
        return HeaderCell::Unlabelled { label };
    }
    let head = without_note(&label);
    if let Some((name, year)) = match_named(head) {
        let year = year.as_deref().map(full_year);
        // A month name looked up as a plain table: unlike the TypeScript object, "constructor" is no month.
        return match month_index(&name.to_lowercase()) {
            Some(index) if year.is_none_or(in_years) => HeaderCell::Month { index, year, label },
            _ => HeaderCell::Other { label },
        };
    }
    if let Some((year, month)) = match_numeric_month(head)
        && (1..=12).contains(&month)
        && in_years(year)
    {
        return HeaderCell::Month {
            index: u32::try_from(month - 1).unwrap_or(0),
            year: Some(year),
            label,
        };
    }
    HeaderCell::Other { label }
}

/// `text(v)`: a cell as text, a boolean as Excel writes it.
fn text(v: Option<&Cell>) -> String {
    match v {
        None => String::new(),
        Some(Cell::Bool { value }) => if *value { "TRUE" } else { "FALSE" }.to_string(),
        Some(Cell::Number { text } | Cell::Text { text } | Cell::Error { text }) => text.clone(),
    }
}

/// `/^(?:sags\s*nr\.?\s*)?(\d{1,6})(?:[+.]\d+)*\s*-?\s*(.*)$/i`: "701 - Name", "Sags nr. 735 Name",
/// "Sagsnr. 717 - Name", "812+812.1 - Name". The project's number and the rest, untrimmed.
fn match_title(title: &str) -> Option<(String, String)> {
    let chars: Vec<char> = title.chars().collect();
    let len = chars.len();
    // ws_end[i]: the first position at or after i that isn't whitespace.
    let mut ws_end = vec![len; len + 1];
    for i in (0..len).rev() {
        let next = ws_end.get(i + 1).copied().unwrap_or(len);
        if let Some(slot) = ws_end.get_mut(i) {
            *slot = if chars.get(i).is_some_and(|&c| js::is_space(c)) {
                next
            } else {
                i
            };
        }
    }
    let ws = |i: usize| ws_end.get(i).copied().unwrap_or(len);
    // `(.*)$` can't cross a line terminator, so the rest must start after the last one.
    let rest_from = chars
        .iter()
        .rposition(|&c| js::is_line_terminator(c))
        .map_or(0, |p| p + 1);

    // The optional prefix: once it matches, giving it up can't help, since the number must then start at "s".
    let mut start = 0;
    if let Some(n) = js::match_ci(&chars, "sags") {
        let p = ws(n);
        if let Some(m) = chars.get(p..).and_then(|rest| js::match_ci(rest, "nr")) {
            let mut q = p + m;
            if chars.get(q) == Some(&'.') {
                q += 1;
            }
            start = ws(q);
        }
    }
    let run = js::digit_run(chars.get(start..)?);
    if run == 0 {
        return None;
    }
    for d in (1..=run.min(6)).rev() {
        let after = start + d;
        // `(?:[+.]\d+)*`: the ends it can stop at, in the order the regular expression tries them.
        let mut groups = Vec::new();
        let mut q = after;
        while chars.get(q).is_some_and(|&c| c == '+' || c == '.') {
            let k = js::digit_run(chars.get(q + 1..).unwrap_or(&[]));
            if k == 0 {
                break;
            }
            groups.push((q, k));
            q += 1 + k;
        }
        let mut ends = Vec::new();
        for &(q, k) in groups.iter().rev() {
            ends.push(q + 1 + k);
            for j in (1..k).rev() {
                ends.push(q + 1 + j);
            }
        }
        ends.push(after);
        for end in ends {
            // `\s*-?\s*` greedily, then `(.*)$`. Greedy reaches furthest; anything shorter fails if it does.
            let p1 = ws(end);
            let p2 = if chars.get(p1) == Some(&'-') { p1 + 1 } else { p1 };
            let p3 = ws(p2);
            if p3 >= rest_from {
                let number: String = chars.get(start..after)?.iter().collect();
                let rest: String = chars.get(p3..)?.iter().collect();
                return Some((number, rest));
            }
        }
    }
    None
}

/// `/^(\d{1,4})\s*-\s*(.+?):?$/`: a cost line's number and name.
fn match_cost_line(label: &str) -> Option<(String, String)> {
    let chars: Vec<char> = label.chars().collect();
    let d = js::digit_run(&chars);
    if d == 0 || d > 4 {
        return None;
    }
    let mut p = d;
    while chars.get(p).is_some_and(|&c| js::is_space(c)) {
        p += 1;
    }
    if chars.get(p) != Some(&'-') {
        return None;
    }
    let dash = p;
    p += 1;
    while chars.get(p).is_some_and(|&c| js::is_space(c)) {
        p += 1;
    }
    let mut rest = chars.get(p..)?;
    if rest.is_empty() {
        // `(.+?)` takes the last space back from `\s*` if there is one.
        if p > dash + 1 {
            rest = chars.get(p - 1..)?;
        } else {
            return None;
        }
    }
    if rest.iter().any(|&c| js::is_line_terminator(c)) {
        return None;
    }
    let name = match rest.split_last() {
        Some((':', before)) if !before.is_empty() => before,
        _ => rest,
    };
    Some((chars.iter().take(d).collect(), name.iter().collect()))
}

/// `/^aftal+e\s*seddel/i`.
fn is_aftaleseddel(label: &str) -> bool {
    let chars: Vec<char> = label.chars().collect();
    let Some(mut p) = js::match_ci(&chars, "aftal") else {
        return false;
    };
    while chars.get(p).is_some_and(|&c| js::eq_ci(c, 'l')) {
        p += 1;
    }
    if !chars.get(p).is_some_and(|&c| js::eq_ci(c, 'e')) {
        return false;
    }
    p += 1;
    while chars.get(p).is_some_and(|&c| js::is_space(c)) {
        p += 1;
    }
    chars
        .get(p..)
        .is_some_and(|rest| js::match_ci(rest, "seddel").is_some())
}

/// A row only the cost section has, which no change order is named: the Eksterne omkostninger heading, and the hours
/// and their rate. Where one comes after Indtægter i alt, the costs have started. A cost line, in-house labour or a
/// group's total isn't one: a change order may be numbered, be akkord work, or be a "Tillæg total" (the second review
/// of #57).
fn is_cost_marker(key: &str) -> bool {
    matches!(key, "eksterne omkostninger" | "antal timer" | "timesats")
}

/// `/timeløn|akkord|^montage\b/i`: in-house installation, paid by the hour (Timeløn) or by piece (Akkord).
fn is_labour(label: &str) -> bool {
    if js::contains_ci(label, "timeløn") || js::contains_ci(label, "akkord") {
        return true;
    }
    let chars: Vec<char> = label.chars().collect();
    js::match_ci(&chars, "montage").is_some_and(|n| !chars.get(n).is_some_and(|&c| js::is_word(c)))
}

struct MonthHeader {
    label: String,
    /// 0–11, or `None` for an unlabelled ("mdr") column.
    index: Option<u32>,
    year: Option<i64>,
    col: usize,
    cell: String,
}

/// Years follow the calendar: a month that isn't later than the previous one starts the next year.
fn assign_years(labelled: &[&MonthHeader], start_year: Option<i64>) -> Vec<Option<i64>> {
    let mut years: Vec<Option<i64>> = labelled.iter().map(|h| h.year).collect();
    let anchor = match years.iter().position(Option::is_some) {
        Some(anchor) => anchor,
        None => {
            let Some(start) = start_year else { return years };
            let Some(first) = years.first_mut() else { return years };
            *first = Some(start);
            0
        }
    };
    let index = |i: usize| labelled.get(i).and_then(|h| h.index).unwrap_or(0);
    for i in anchor + 1..years.len() {
        let wrapped = index(i) <= index(i - 1);
        let previous = years.get(i - 1).copied().flatten().unwrap_or(0);
        if let Some(slot) = years.get_mut(i)
            && slot.is_none()
        {
            *slot = Some(previous.saturating_add(i64::from(wrapped)));
        }
    }
    for i in (0..anchor).rev() {
        let wrapped = index(i + 1) <= index(i);
        let next = years.get(i + 1).copied().flatten().unwrap_or(0);
        if let Some(slot) = years.get_mut(i)
            && slot.is_none()
        {
            *slot = Some(next.saturating_sub(i64::from(wrapped)));
        }
    }
    years
}

fn has_values(l: &Line) -> bool {
    [
        &l.sold,
        &l.project,
        &l.adjustment,
        &l.revised,
        &l.to_date,
        &l.before_start,
    ]
    .into_iter()
    .chain(l.months.iter())
    .any(|a| a.as_deref().is_some_and(|a| a != "0"))
}

fn filled(a: Option<&str>) -> bool {
    a.is_some_and(|a| a != "0")
}

fn field(l: &Line, f: TotalField) -> Option<&str> {
    match f {
        TotalField::Project => l.project.as_deref(),
        TotalField::Revised => l.revised.as_deref(),
        TotalField::ToDate => l.to_date.as_deref(),
    }
}

#[derive(PartialEq)]
enum Section {
    Before,
    Revenue,
    Costs,
    After,
}

struct Columns {
    sold: Option<usize>,
    project: Option<usize>,
    adjustment: Option<usize>,
    revised: Option<usize>,
    to_date: Option<usize>,
    before_start: Option<usize>,
}

struct Reader<'a> {
    rows: &'a [Row],
    cols: Columns,
    label_col: usize,
    month_headers: Vec<MonthHeader>,
    /// Indexes into `month_headers` of the headers with a month.
    labelled: Vec<usize>,
    exceptions: Vec<ImportException>,
    /// Cells in a figure column that hold no number, by row, in the order first met.
    bad_cells: Vec<(usize, Vec<String>)>,
}

impl Reader<'_> {
    fn at(&self, r: usize, c: usize) -> Option<&Cell> {
        self.rows.get(r)?.get(c)?.as_ref()
    }

    fn label_text(&self, r: usize) -> String {
        text(self.at(r, self.label_col))
    }

    /// An empty cell is 0, as in the sheet's own sums. An Excel error such as #REF!, or text such as a
    /// number typed as text, is not, and is reported. A dash is how a sheet writes nothing; in a column not
    /// yet used for a month (`strict` off), text is a note.
    fn amount(&mut self, r: usize, col: Option<usize>, strict: bool) -> Option<Amount> {
        let c = col?;
        let v = self.at(r, c)?;
        let blank = matches!(v, Cell::Text { text } if text.chars().all(|ch| js::is_space(ch) || matches!(ch, '-' | '–' | '—')));
        let bad =
            matches!(v, Cell::Error { .. } | Cell::Bool { .. }) || (strict && matches!(v, Cell::Text { .. }) && !blank);
        let value = match v {
            Cell::Number { text } => excel_amount(text, 2),
            _ => None,
        };
        if bad || (matches!(v, Cell::Number { .. }) && value.is_none()) {
            let cell = cell_ref(r, c);
            match self.bad_cells.iter_mut().find(|(row, _)| *row == r) {
                Some((_, cells)) => cells.push(cell),
                None => self.bad_cells.push((r, vec![cell])),
            }
            return None;
        }
        value
    }

    fn line(&mut self, r: usize) -> Line {
        let unlabelled: Vec<(usize, String)> = self
            .month_headers
            .iter()
            .filter(|h| h.index.is_none())
            .map(|h| (h.col, h.label.clone()))
            .collect();
        for (col, label) in unlabelled {
            if let Some(a) = self.amount(r, Some(col), false)
                && a != "0"
            {
                self.exceptions.push(ImportException::new(
                    ExceptionCode::ValueInUnlabelledMonth,
                    Severity::Warning,
                    Some(cell_ref(r, col)),
                    &[("label", label)],
                ));
            }
        }
        let label = js::trim(&self.label_text(r)).to_string();
        let cell = cell_ref(r, self.label_col);
        let sold = self.amount(r, self.cols.sold, true);
        let project = self.amount(r, self.cols.project, true);
        let adjustment = self.amount(r, self.cols.adjustment, true);
        let revised = self.amount(r, self.cols.revised, true);
        let to_date = self.amount(r, self.cols.to_date, true);
        let before_start = self.amount(r, self.cols.before_start, true);
        let month_cols: Vec<usize> = self
            .labelled
            .iter()
            .filter_map(|&i| self.month_headers.get(i))
            .map(|h| h.col)
            .collect();
        let months = month_cols
            .into_iter()
            .map(|col| self.amount(r, Some(col), true))
            .collect();
        Line {
            label,
            cell,
            sold,
            project,
            adjustment,
            revised,
            to_date,
            before_start,
            months,
        }
    }
}

fn warning(code: ExceptionCode, cell: Option<String>, params: &[(&str, String)]) -> ImportException {
    ImportException::new(code, Severity::Warning, cell, params)
}

/// `parseBudgetark`: the project the sheet describes, or why the sheet isn't a Budgetark.
pub fn parse_budgetark(sheet: &Sheet, options: &ParseOptions) -> Result<BudgetarkProject, LayoutProblem> {
    let rows = sheet.rows.as_slice();
    let mut exceptions: Vec<ImportException> = Vec::new();

    // The header row is the first with Budget PROJEKT's header; the label column is just left of the figures.
    let project_spec = spec(ColumnRole::Project);
    let project_keys: Vec<String> = std::iter::once(project_spec.header)
        .chain(project_spec.variants.iter().copied())
        .map(header_key)
        .collect();
    let mut found_header = None;
    for (r, row) in rows.iter().enumerate().take(30) {
        if let Some(c) = row
            .iter()
            .position(|v| project_keys.contains(&header_key(&text(v.as_ref()))))
        {
            found_header = Some((r, c));
            break;
        }
    }
    let Some((header_row, project_col)) = found_header else {
        return Err(LayoutProblem::NoHeader {});
    };
    let header: &Row = rows.get(header_row).ok_or(LayoutProblem::NoHeader {})?;
    let keys: Vec<String> = header.iter().map(|v| header_key(&text(v.as_ref()))).collect();
    let heads: Vec<HeaderCell> = header
        .iter()
        .map(|v| read_month_header(v.as_ref(), sheet.date1904))
        .collect();
    // Figure columns come before the months. A notes column further right may carry a name like "Regulering",
    // and taking it for a figure column would move the month run past every month.
    let first_month = heads
        .iter()
        .enumerate()
        .position(|(c, h)| c > project_col && matches!(h, HeaderCell::Month { .. } | HeaderCell::Unlabelled { .. }));
    let figure_limit = first_month.unwrap_or(header.len());
    let column_of = |name: &str| {
        let key = header_key(name);
        keys.iter().enumerate().position(|(c, k)| c < figure_limit && *k == key)
    };
    struct FoundColumn {
        role: ColumnRole,
        col: usize,
        cell: String,
        header: String,
        variant: bool,
    }
    let mut found: Vec<FoundColumn> = Vec::new();
    for spec in &COLUMNS {
        let mut col = column_of(spec.header);
        let mut variant = false;
        for v in spec.variants {
            if col.is_some() {
                break;
            }
            col = column_of(v);
            variant = col.is_some();
        }
        if let Some(col) = col {
            found.push(FoundColumn {
                role: spec.role,
                col,
                cell: cell_ref(header_row, col),
                header: js::trim(&text(header.get(col).and_then(Option::as_ref))).to_string(),
                variant,
            });
        }
    }
    let col_of = |role: ColumnRole| found.iter().find(|f| f.role == role).map(|f| f.col);
    let missing: Vec<ColumnRole> = COLUMNS
        .iter()
        .map(|s| s.role)
        .filter(|&role| col_of(role).is_none())
        .collect();
    let missing_required: Vec<&str> = missing
        .iter()
        .map(|&role| spec(role))
        .filter(|s| s.required)
        .map(|s| s.header)
        .collect();
    if !missing_required.is_empty() {
        return Err(LayoutProblem::MissingColumns {
            missing: missing_required.join(", "),
            row: (header_row + 1).to_string(),
        });
    }
    let cols = Columns {
        sold: col_of(ColumnRole::Sold),
        project: col_of(ColumnRole::Project),
        adjustment: col_of(ColumnRole::Adjustment),
        revised: col_of(ColumnRole::Revised),
        to_date: col_of(ColumnRole::ToDate),
        before_start: col_of(ColumnRole::BeforeStart),
    };
    let first_figure = found.iter().map(|f| f.col).min().unwrap_or(0);
    let last_figure = found.iter().map(|f| f.col).max().unwrap_or(0);
    if first_figure == 0 || header_row < 1 {
        return Err(LayoutProblem::NoTitle {
            cell: cell_ref(header_row.saturating_sub(1), first_figure.saturating_sub(1)),
        });
    }
    let label_col = first_figure - 1;
    for f in &found {
        if f.variant {
            exceptions.push(ImportException::new(
                ExceptionCode::HeaderVariant,
                Severity::Info,
                Some(f.cell.clone()),
                &[("header", spec(f.role).header.to_string()), ("found", f.header.clone())],
            ));
        }
    }
    let no_regulation = missing.contains(&ColumnRole::Adjustment) && missing.contains(&ColumnRole::Revised);
    for &role in &missing {
        let regulation = matches!(role, ColumnRole::Adjustment | ColumnRole::Revised);
        exceptions.push(ImportException::new(
            ExceptionCode::ColumnMissing,
            if no_regulation && regulation {
                Severity::Warning
            } else {
                Severity::Info
            },
            Some(cell_ref(header_row, label_col)),
            &[("header", spec(role).header.to_string())],
        ));
    }

    // The month run starts right of the figure columns and ends at the last month or "mdr" column; a column
    // after it with another header is a note.
    let run_start = last_figure + 1;
    let mut last_month_column = run_start - 1;
    for (c, h) in heads.iter().enumerate().skip(run_start) {
        if matches!(h, HeaderCell::Month { .. } | HeaderCell::Unlabelled { .. }) {
            last_month_column = c;
        }
    }
    let mut month_headers: Vec<MonthHeader> = Vec::new();
    let mut ignored: Vec<IgnoredColumn> = Vec::new();
    for (c, h) in heads.iter().enumerate().skip(run_start) {
        match h {
            HeaderCell::Blank => {}
            HeaderCell::Other { label } => {
                // Inside the month run, a header that isn't a month would drop that month's figures.
                if c < last_month_column {
                    exceptions.push(ImportException::new(
                        ExceptionCode::MonthHeader,
                        Severity::Error,
                        Some(cell_ref(header_row, c)),
                        &[("label", label.clone())],
                    ));
                } else {
                    ignored.push(IgnoredColumn {
                        cell: cell_ref(header_row, c),
                        header: label.clone(),
                    });
                }
            }
            HeaderCell::Month { index, year, label } => month_headers.push(MonthHeader {
                label: label.clone(),
                index: Some(*index),
                year: *year,
                col: c,
                cell: cell_ref(header_row, c),
            }),
            HeaderCell::Unlabelled { label } => month_headers.push(MonthHeader {
                label: label.clone(),
                index: None,
                year: None,
                col: c,
                cell: cell_ref(header_row, c),
            }),
        }
    }
    let labelled: Vec<usize> = month_headers
        .iter()
        .enumerate()
        .filter(|(_, h)| h.index.is_some())
        .map(|(i, _)| i)
        .collect();
    let labelled_headers: Vec<&MonthHeader> = labelled.iter().filter_map(|&i| month_headers.get(i)).collect();
    let yearless = !labelled_headers.is_empty() && labelled_headers.iter().all(|h| h.year.is_none());
    let years = assign_years(&labelled_headers, options.start_year);
    let months: Vec<Month> = labelled_headers
        .iter()
        .zip(&years)
        .map(|(h, y)| Month {
            label: h.label.clone(),
            index: h.index.unwrap_or(0),
            cell: h.cell.clone(),
            month: match (y, h.index) {
                (Some(y), Some(index)) => Some(format!("{y}-{:02}", index + 1)),
                _ => None,
            },
        })
        .collect();

    // Months run forward, each once. One out of place (a copied header, a wrong year) would put figures in
    // another month, so the sheet can't be used until it is fixed. A header without a year that isn't later
    // than the one before it is read as next year's, which is right only from December to January: anywhere
    // else ("Maj, April", "April, April") it is a header out of place, not a new year. A header that states
    // its year ("November", "Februar 2026") makes the pair a gap, and the plain order check covers it.
    for (pair, heads) in months.windows(2).zip(labelled_headers.windows(2)) {
        let ([before, here], [a, b]) = (pair, heads) else {
            continue;
        };
        let guessed = b.year.is_none();
        let wraps = b.index.unwrap_or(0) <= a.index.unwrap_or(0);
        let new_year = a.index == Some(11) && b.index == Some(0);
        if let (Some(previous_month), Some(month)) = (&before.month, &here.month)
            && (month <= previous_month || (guessed && wraps && !new_year))
        {
            exceptions.push(ImportException::new(
                ExceptionCode::MonthOrder,
                Severity::Error,
                Some(here.cell.clone()),
                &[
                    ("label", here.label.clone()),
                    ("month", month.clone()),
                    ("previous", before.label.clone()),
                    ("previousMonth", previous_month.clone()),
                    ("previousCell", before.cell.clone()),
                ],
            ));
        }
    }
    let first_labelled_cell = labelled_headers.first().map(|h| h.cell.clone());
    let layout_months: Vec<LayoutMonth> = month_headers
        .iter()
        .enumerate()
        .map(|(i, h)| LayoutMonth {
            cell: h.cell.clone(),
            header: h.label.clone(),
            month: labelled
                .iter()
                .position(|&l| l == i)
                .and_then(|li| months.get(li))
                .and_then(|m| m.month.clone()),
        })
        .collect();

    let mut reader = Reader {
        rows,
        cols,
        label_col,
        month_headers,
        labelled,
        exceptions,
        bad_cells: Vec::new(),
    };

    // Title "701 - Name", "Sags nr. 735 Name" or "Sagsnr. 717 - Name", in the label column above the header.
    // "812+812.1 - Name": the first number is the project's; the rest stays out of the name.
    let title_cell = cell_ref(header_row - 1, label_col);
    let title = js::trim(&reader.label_text(header_row - 1)).to_string();
    let mut title_match = match_title(&title);
    if title_match.is_none()
        && let Some(fallback) = options.fallback_title.as_deref().filter(|f| !f.is_empty())
    {
        title_match = match_title(js::trim(fallback));
        if title_match.is_some() {
            reader
                .exceptions
                .push(warning(ExceptionCode::TitleFromFileName, Some(title_cell.clone()), &[]));
        }
    }
    let Some((number, name)) = title_match else {
        return Err(LayoutProblem::NoTitle { cell: title_cell });
    };
    let name = js::trim(&name).to_string();
    let description = js::trim(&reader.label_text(header_row)).to_string();

    let mut contract: Option<Line> = None;
    let mut revenue_total: Option<Line> = None;
    let mut revenue_totals_also: Vec<Line> = Vec::new();
    let mut cost_total: Option<Line> = None;
    let mut hours: Option<Line> = None;
    let mut rate: Option<Line> = None;
    let mut changes: Vec<RevenueChange> = Vec::new();
    let mut categories: Vec<Category> = Vec::new();
    let mut group_totals: Vec<GroupTotal> = Vec::new();
    let mut pending_group: Vec<Category> = Vec::new();
    let mut section = Section::Before;
    let mut after_external_total = false;
    // Indtægter i alt is the last row of the revenue section whose label starts so: an earlier one ("Indtægter i alt
    // ekskl. tillæg") is no total, nor a change order, and is said as a problem. Taking the first lost the change orders
    // under it, and the lines added up without them. Once one is found, the look stops at a marker only the costs have
    // ([`is_cost_marker`]): a memo row "Indtægter i alt inkl. moms" past it is never the total. As it can't be told from
    // one either, each such row before Omkostninger i alt is said as a problem, and what the lines add up to is unknown
    // (the reviews of #57).
    let (revenue_total_row, ambiguous_totals) = {
        let mut in_revenue = false;
        let mut last = None;
        let mut stopped = false;
        let mut past: HashSet<usize> = HashSet::new();
        for r in header_row + 1..rows.len() {
            let key = js::collapse(&reader.label_text(r)).to_lowercase();
            if key.is_empty() {
                continue;
            }
            if key.starts_with("bemærkninger") || key.starts_with("omkostninger i alt") {
                break;
            }
            if !in_revenue {
                in_revenue = key == "indtægter";
            } else if key.starts_with("indtægter i alt") {
                if stopped {
                    past.insert(r);
                } else {
                    last = Some(r);
                }
            } else if last.is_some() && is_cost_marker(&key) {
                stopped = true;
            }
        }
        (last, past)
    };

    for r in header_row + 1..rows.len() {
        if section == Section::After {
            break;
        }
        let label = js::collapse(&reader.label_text(r));
        let key = label.to_lowercase();
        if label.is_empty() {
            continue;
        }
        if key.starts_with("bemærkninger") {
            break;
        }
        match section {
            Section::Before => {
                if key == "indtægter" {
                    section = Section::Revenue;
                }
                continue;
            }
            Section::Revenue => {
                let l = reader.line(r);
                if key.starts_with("indtægter i alt") && Some(r) != revenue_total_row {
                    reader.exceptions.push(ImportException::new(
                        ExceptionCode::ExtraRevenueTotal,
                        Severity::Error,
                        Some(l.cell.clone()),
                        &[("label", label.clone())],
                    ));
                    revenue_totals_also.push(l);
                } else if key.starts_with("indtægter i alt") {
                    revenue_total = Some(l);
                    section = Section::Costs;
                } else if key.starts_with("entreprisesum") {
                    contract = Some(l);
                } else if has_values(&l) {
                    let kind = if is_aftaleseddel(&label) {
                        ChangeKind::Aftaleseddel
                    } else if js::starts_with_ci(&label, "tillæg") || js::starts_with_ci(&label, "allonge") {
                        if js::contains_ci(&label, "tilvalg") {
                            ChangeKind::Tilvalg
                        } else {
                            ChangeKind::Tillaeg
                        }
                    } else {
                        ChangeKind::Other
                    };
                    let signed = !is_unsigned_label(&label);
                    if !signed {
                        reader.exceptions.push(warning(
                            ExceptionCode::UnsignedChange,
                            Some(l.cell.clone()),
                            &[("label", label.clone())],
                        ));
                    }
                    changes.push(RevenueChange { line: l, kind, signed });
                }
                continue;
            }
            Section::Costs | Section::After => {}
        }
        // Costs.
        let l = reader.line(r);
        if ambiguous_totals.contains(&r) {
            reader.exceptions.push(ImportException::new(
                ExceptionCode::AmbiguousRevenueTotal,
                Severity::Error,
                Some(l.cell.clone()),
                &[("label", label.clone())],
            ));
            revenue_totals_also.push(l.clone());
        }
        let group = if after_external_total {
            GroupKey::Other
        } else {
            GroupKey::OtherExternal
        };
        if key.starts_with("omkostninger i alt") {
            cost_total = Some(l);
            section = Section::After;
        } else if let Some(base) =
            js::strip_suffix_ci(&label, "total:").or_else(|| js::strip_suffix_ci(&label, "total"))
        {
            let group_label = js::trim(label.get(..base).unwrap_or("")).to_string();
            // The sheet doesn't say which lines a TOTAL covers (that is in its formula), and some lines sit
            // between groups. The group is the longest run of lines right above it that adds up to the total
            // in every column; lines above that run stand alone. No run that adds up means no group, and the
            // total check below reports it.
            let fields: [fn(&Line) -> Option<String>; 4] = [
                |l| l.project.clone(),
                |l| l.adjustment.clone(),
                |l| l.revised.clone(),
                |l| l.to_date.clone(),
            ];
            let mut size = 0;
            for k in (1..=pending_group.len()).rev() {
                let run = pending_group.get(pending_group.len() - k..).unwrap_or(&[]);
                if fields.iter().all(|f| {
                    let values: Vec<Option<String>> = run.iter().map(|c| f(&c.line)).collect();
                    close_enough(
                        &sum_amounts(values.iter().map(Option::as_deref)),
                        f(&l).as_deref().unwrap_or("0"),
                        k,
                    )
                }) {
                    size = k;
                    break;
                }
            }
            let alone = pending_group.len() - size;
            let grouped = pending_group.split_off(alone);
            categories.append(&mut pending_group);
            categories.extend(grouped.into_iter().map(|c| Category {
                group: GroupKey::Sheet {
                    label: group_label.clone(),
                },
                ..c
            }));
            group_totals.push(GroupTotal {
                label: group_label,
                line: l,
            });
        } else if key == "eksterne omkostninger" {
            if has_values(&l) {
                group_totals.push(GroupTotal {
                    label: label.clone(),
                    line: l,
                });
                categories.append(&mut pending_group);
                after_external_total = true;
            }
        } else if key == "antal timer" {
            hours = Some(l);
        } else if key == "timesats" {
            rate = Some(l);
        } else if is_labour(&label) {
            // In-house installation, paid by the hour (Timeløn) or by piece (Akkord). It has no cost number.
            categories.push(Category {
                line: l,
                number: None,
                name: label.clone(),
                group: GroupKey::Labour,
                labour: true,
            });
        } else if let Some((number, name)) = match_cost_line(&label) {
            let c = Category {
                line: l,
                number: Some(number),
                name: js::trim(&name).to_string(),
                group,
                labour: false,
            };
            if after_external_total {
                categories.push(c);
            } else {
                pending_group.push(c);
            }
        } else if has_values(&l) {
            // A cost line without a number, such as a buffer: a budget line that no source cost type feeds.
            let cell = l.cell.clone();
            let c = Category {
                line: l,
                number: None,
                name: label.strip_suffix(':').unwrap_or(&label).to_string(),
                group,
                labour: false,
            };
            if after_external_total {
                categories.push(c);
            } else {
                pending_group.push(c);
            }
            reader.exceptions.push(warning(
                ExceptionCode::UncodedLine,
                Some(cell),
                &[("label", label.clone())],
            ));
        }
    }
    categories.append(&mut pending_group);
    let categories = merge_duplicates(categories, &mut reader.exceptions);
    let (Some(contract), Some(revenue_total), Some(cost_total)) =
        (contract.clone(), revenue_total.clone(), cost_total.clone())
    else {
        let missing: Vec<&str> = [
            (contract.is_none(), "Entreprisesum"),
            (revenue_total.is_none(), "Indtægter i alt"),
            (cost_total.is_none(), "Omkostninger i alt"),
        ]
        .into_iter()
        .filter(|(gone, _)| *gone)
        .map(|(_, name)| name)
        .collect();
        return Err(LayoutProblem::MissingRows {
            missing: missing.join(", "),
        });
    };

    // Month headers without a year matter only if a month column holds an amount. A new case's sheet still
    // has the template's placeholder month ("januar") and nothing in it: no months yet, nothing to date.
    let month_data = std::iter::once(&contract)
        .chain(changes.iter().map(|c| &c.line))
        .chain(categories.iter().map(|c| &c.line))
        .any(|l| l.months.iter().any(|v| filled(v.as_deref())));
    if yearless && month_data {
        reader.exceptions.push(match options.start_year {
            None => ImportException::new(ExceptionCode::MissingYear, Severity::Error, first_labelled_cell, &[]),
            Some(year) => warning(
                ExceptionCode::YearInferred,
                first_labelled_cell,
                &[("year", year.to_string())],
            ),
        });
    }
    let no_months = yearless && !month_data;
    let strip = |l: &Line| {
        let mut l = l.clone();
        if no_months {
            l.months = Vec::new();
        }
        l
    };

    // The hourly rate row is derived (cost ÷ hours) and not used, so its #DIV/0! cells are only noted.
    // Anywhere else a bad cell would make a figure wrong, so the sheet can't be used until it is fixed.
    let bad_cells = std::mem::take(&mut reader.bad_cells);
    for (r, cells) in bad_cells {
        let label = js::trim(&reader.label_text(r)).to_string();
        let rate_row = label.to_lowercase() == "timesats";
        reader.exceptions.push(ImportException::new(
            ExceptionCode::ErrorCells,
            if rate_row { Severity::Info } else { Severity::Error },
            Some(cell_ref(r, label_col)),
            &[
                ("cells", cells.join(", ")),
                ("count", cells.len().to_string()),
                ("label", label),
            ],
        ));
    }
    // A sales calculation is a contract value and costs in Budget SALG. Half of one isn't: the approved budget
    // stands in, and the import says which half is there.
    let sales_revenue = filled(contract.sold.as_deref());
    let sales_cost = categories.iter().any(|c| filled(c.line.sold.as_deref()));
    let has_sales = sales_revenue && sales_cost;
    if !has_sales {
        let sold_cell = reader.cols.sold.map(|c| cell_ref(header_row, c));
        reader.exceptions.push(
            if sales_revenue || sales_cost || changes.iter().any(|c| filled(c.line.sold.as_deref())) {
                warning(
                    ExceptionCode::PartialSales,
                    sold_cell,
                    &[("missing", if sales_revenue { "costs" } else { "contract" }.to_string())],
                )
            } else {
                warning(ExceptionCode::NoSoldBaseline, sold_cell, &[])
            },
        );
    }

    // Totals must add up: a mismatch means a formula or a typed-over cell the sheet doesn't show. Without a
    // Revideret projekt column the budget's own totals are checked instead.
    let mut totals: Vec<TotalCheck> = Vec::new();
    let budget_field = if reader.cols.revised.is_some() {
        TotalField::Revised
    } else {
        TotalField::Project
    };
    let mut check =
        |parts: &[&Line], total: &Line, f: TotalField, what: &str, exceptions: &mut Vec<ImportException>| {
            let sum = sum_amounts(parts.iter().map(|p| field(p, f)));
            let expected = field(total, f).unwrap_or("0").to_string();
            let ok = close_enough(&sum, &expected, parts.len());
            totals.push(TotalCheck {
                what: what.to_string(),
                field: f,
                cell: total.cell.clone(),
                parts: parts.len(),
                sum: sum.clone(),
                total: expected.clone(),
                ok,
            });
            if !ok {
                let field_name = match f {
                    TotalField::Project => "project",
                    TotalField::Revised => "revised",
                    TotalField::ToDate => "toDate",
                };
                // A group TOTAL with no run of lines above it that adds up: its lines count on their own.
                exceptions.push(if parts.is_empty() {
                    warning(
                        ExceptionCode::GroupUnmatched,
                        Some(total.cell.clone()),
                        &[
                            ("what", what.to_string()),
                            ("field", field_name.to_string()),
                            ("total", expected),
                        ],
                    )
                } else {
                    warning(
                        ExceptionCode::TotalMismatch,
                        Some(total.cell.clone()),
                        &[
                            ("what", what.to_string()),
                            ("field", field_name.to_string()),
                            ("sum", sum),
                            ("total", expected),
                        ],
                    )
                });
            }
        };
    let revenue_parts: Vec<&Line> = std::iter::once(&contract)
        .chain(changes.iter().map(|c| &c.line))
        .collect();
    let cost_parts: Vec<&Line> = categories.iter().map(|c| &c.line).collect();
    let mut exceptions = std::mem::take(&mut reader.exceptions);
    check(&revenue_parts, &revenue_total, budget_field, "revenue", &mut exceptions);
    check(
        &revenue_parts,
        &revenue_total,
        TotalField::ToDate,
        "revenue",
        &mut exceptions,
    );
    check(&cost_parts, &cost_total, budget_field, "costs", &mut exceptions);
    check(&cost_parts, &cost_total, TotalField::ToDate, "costs", &mut exceptions);
    for g in &group_totals {
        let external = g.label.to_lowercase() == "eksterne omkostninger";
        let members: Vec<&Line> = categories
            .iter()
            .filter(|c| {
                if external {
                    !c.labour && c.group != GroupKey::Other
                } else {
                    matches!(&c.group, GroupKey::Sheet { label } if *label == g.label)
                }
            })
            .map(|c| &c.line)
            .collect();
        check(&members, &g.line, budget_field, &g.label, &mut exceptions);
    }
    let month_lines: Vec<&Line> = revenue_parts
        .iter()
        .copied()
        .chain(cost_parts.iter().copied())
        .collect();
    let mut mismatched = 0;
    for l in &month_lines {
        let sum = sum_amounts(std::iter::once(l.before_start.as_deref()).chain(l.months.iter().map(Option::as_deref)));
        let total = l.to_date.as_deref().unwrap_or("0");
        if !close_enough(&sum, total, l.months.len() + 1) {
            mismatched += 1;
            exceptions.push(warning(
                ExceptionCode::ToDateMismatch,
                Some(l.cell.clone()),
                &[("label", l.label.clone()), ("sum", sum), ("total", total.to_string())],
            ));
        }
    }

    let found_columns: Vec<LayoutColumn> = found
        .into_iter()
        .map(|f| LayoutColumn {
            role: f.role,
            cell: f.cell,
            header: f.header,
            variant: f.variant,
        })
        .collect();
    Ok(BudgetarkProject {
        sheet: sheet.name.clone(),
        number,
        name,
        description,
        months: if no_months { Vec::new() } else { months },
        contract: strip(&contract),
        changes: changes
            .iter()
            .map(|c| RevenueChange {
                line: strip(&c.line),
                ..c.clone()
            })
            .collect(),
        revenue_total: strip(&revenue_total),
        revenue_totals_also: revenue_totals_also.iter().map(strip).collect(),
        categories: categories
            .iter()
            .map(|c| Category {
                line: strip(&c.line),
                ..c.clone()
            })
            .collect(),
        group_totals: group_totals
            .iter()
            .map(|g| GroupTotal {
                label: g.label.clone(),
                line: strip(&g.line),
            })
            .collect(),
        hours: hours.as_ref().map(strip),
        rate: rate.as_ref().map(strip),
        cost_total: strip(&cost_total),
        exceptions,
        has_sales,
        layout: Layout {
            header_row: header_row + 1,
            label_column: column_letters(label_col),
            columns: found_columns,
            missing,
            months: if no_months { Vec::new() } else { layout_months },
            ignored,
        },
        checks: Checks {
            totals,
            months: MonthChecks {
                lines: month_lines.len(),
                mismatched,
            },
        },
    })
}

/// `categoryKey`: what identifies a category: its number, in-house labour, or the label of a line without
/// a number.
pub fn category_key(c: &Category) -> String {
    match &c.number {
        Some(n) => n.clone(),
        None if c.labour => "labour".to_string(),
        None => format!("x:{}", c.name.to_lowercase()),
    }
}

/// Two lines feeding the same cost type (the same number, or two in-house labour lines) can't be told apart
/// in the source's actuals, so they become one category, and the import says which cells it joined.
fn merge_duplicates(categories: Vec<Category>, exceptions: &mut Vec<ImportException>) -> Vec<Category> {
    let mut order: Vec<String> = Vec::new();
    let mut groups: HashMap<String, Vec<Category>> = HashMap::new();
    for c in categories {
        let key = category_key(&c);
        match groups.get_mut(&key) {
            Some(group) => group.push(c),
            None => {
                order.push(key.clone());
                groups.insert(key, vec![c]);
            }
        }
    }
    let mut out = Vec::with_capacity(order.len());
    for key in order {
        let Some(group) = groups.remove(&key) else { continue };
        let Some(first) = group.first() else { continue };
        if group.len() == 1 {
            out.extend(group);
            continue;
        }
        let sum_of = |pick: &dyn Fn(&Line) -> Option<String>| -> Option<String> {
            let values: Vec<Option<String>> = group.iter().map(|c| pick(&c.line)).collect();
            if values.iter().all(Option::is_none) {
                None
            } else {
                Some(sum_amounts(values.iter().map(Option::as_deref)))
            }
        };
        let label = group
            .iter()
            .map(|c| c.line.label.as_str())
            .collect::<Vec<_>>()
            .join(" + ");
        exceptions.push(warning(
            ExceptionCode::MergedLines,
            Some(first.line.cell.clone()),
            &[
                ("label", label.clone()),
                (
                    "cells",
                    group
                        .iter()
                        .map(|c| c.line.cell.as_str())
                        .collect::<Vec<_>>()
                        .join(", "),
                ),
            ],
        ));
        let months = (0..first.line.months.len())
            .map(|i| sum_of(&|l| l.months.get(i).cloned().flatten()))
            .collect();
        out.push(Category {
            line: Line {
                label,
                cell: first.line.cell.clone(),
                sold: sum_of(&|l| l.sold.clone()),
                project: sum_of(&|l| l.project.clone()),
                adjustment: sum_of(&|l| l.adjustment.clone()),
                revised: sum_of(&|l| l.revised.clone()),
                to_date: sum_of(&|l| l.to_date.clone()),
                before_start: sum_of(&|l| l.before_start.clone()),
                months,
            },
            number: first.number.clone(),
            name: group.iter().map(|c| c.name.as_str()).collect::<Vec<_>>().join(" + "),
            group: first.group.clone(),
            labour: first.labour,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn month(text: &str) -> HeaderCell {
        read_month_header(Some(&Cell::text(text)), false)
    }

    fn index_year(text: &str) -> Option<(u32, Option<i64>)> {
        match month(text) {
            HeaderCell::Month { index, year, .. } => Some((index, year)),
            _ => None,
        }
    }

    #[test]
    fn knows_danish_and_english_month_names_short_or_long_with_or_without_a_year() {
        assert_eq!(index_year("Januar"), Some((0, None)));
        assert_eq!(index_year("jan. 26"), Some((0, Some(2026))));
        assert_eq!(index_year("jan.26"), Some((0, Some(2026))));
        assert_eq!(index_year("Sept 2025"), Some((8, Some(2025))));
        assert_eq!(index_year("okt-25"), Some((9, Some(2025))));
        assert_eq!(index_year("Oct '25"), Some((9, Some(2025))));
        assert_eq!(index_year("Maj 2026"), Some((4, Some(2026))));
        assert_eq!(index_year("2026-03"), Some((2, Some(2026))));
        assert_eq!(index_year("3/2026"), Some((2, Some(2026))));
        assert_eq!(index_year("31.01.2026"), Some((0, Some(2026))));
        assert_eq!(month("mdr"), HeaderCell::Unlabelled { label: "mdr".into() });
        assert_eq!(month("Q3"), HeaderCell::Other { label: "Q3".into() });
        assert_eq!(
            month("13/2026"),
            HeaderCell::Other {
                label: "13/2026".into()
            }
        );
        assert_eq!(
            month("Bemærkning"),
            HeaderCell::Other {
                label: "Bemærkning".into()
            }
        );
        assert_eq!(
            month("Jan 1989"),
            HeaderCell::Other {
                label: "Jan 1989".into()
            }
        );
        assert_eq!(
            month("constructor"),
            HeaderCell::Other {
                label: "constructor".into()
            }
        );
        assert_eq!(month("   "), HeaderCell::Blank);
    }

    #[test]
    fn counts_date_cells_from_1904_when_the_workbook_does() {
        let cell = |t: &str| Cell::number(t);
        assert_eq!(
            read_month_header(Some(&cell("46023")), false),
            HeaderCell::Month {
                index: 0,
                year: Some(2026),
                label: "2026-01-01".into()
            }
        );
        assert_eq!(
            read_month_header(Some(&cell("44561")), true),
            HeaderCell::Month {
                index: 0,
                year: Some(2026),
                label: "2026-01-01".into()
            }
        );
        assert_eq!(
            read_month_header(Some(&cell("12")), false),
            HeaderCell::Other { label: "12".into() }
        );
    }

    #[test]
    fn reads_titles_as_the_regular_expression_does() {
        let t = |s: &str| match_title(s);
        assert_eq!(t("701 - Name"), Some(("701".into(), "Name".into())));
        assert_eq!(t("Sags nr. 735 Name"), Some(("735".into(), "Name".into())));
        assert_eq!(t("Sagsnr. 717 - Name"), Some(("717".into(), "Name".into())));
        assert_eq!(
            t("812+812.1 - EF Eksempelgade"),
            Some(("812".into(), "EF Eksempelgade".into()))
        );
        assert_eq!(t("7012345 - x"), Some(("701234".into(), "5 - x".into())));
        assert_eq!(t("701 -\nName"), Some(("701".into(), "Name".into())));
        assert_eq!(t("701 Name\nMore"), None);
        assert_eq!(t("Sags nr."), None);
        assert_eq!(t("701"), Some(("701".into(), String::new())));
    }

    #[test]
    fn reads_cost_lines_as_the_regular_expression_does() {
        let c = |s: &str| match_cost_line(s);
        assert_eq!(
            c("15 - Fragt på altan materialer:"),
            Some(("15".into(), "Fragt på altan materialer".into()))
        );
        assert_eq!(c("2 -Stål"), Some(("2".into(), "Stål".into())));
        assert_eq!(c("15 - :"), Some(("15".into(), ":".into())));
        assert_eq!(c("15 - a::"), Some(("15".into(), "a:".into())));
        assert_eq!(c("12345 - x"), None);
        assert_eq!(c("15 -"), None);
        assert_eq!(c("Buffer"), None);
    }

    #[test]
    fn header_keys_compare_letters_and_digits() {
        assert_eq!(header_key("Indt./udg. til dato"), "indtudgtildato");
        assert_eq!(header_key("Før opstart"), "foeropstart");
        assert_eq!(header_key("Revideret  Projekt"), "revideretprojekt");
        assert_eq!(header_key("Résumé ﬁ²"), "resumefi2");
    }
}
