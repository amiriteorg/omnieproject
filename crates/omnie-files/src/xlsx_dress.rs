//! How a workbook's cells look ([`crate::xlsx_write`]): each a few choices, put in the file's style sheet the first time
//! a cell asks for them, so a file holds the looks it uses and no others.

use std::fmt::Write as _;

/// The writing: its weight, size and colour.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Ink {
    Plain,
    Bold,
    Title,
    Section,
    /// What steps back: a number, a currency, a note.
    Quiet,
    /// A column's head.
    Head,
}

/// What is behind it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Fill {
    None,
    /// For the person to change.
    Input,
    /// A total's band.
    Band,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Edges {
    None,
    /// A hairline under a row.
    Row,
    /// The strong line under the heads.
    Head,
    /// A total's line above it.
    Total,
}

/// How a number is shown, by its decimals where it has any.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Shown {
    General,
    Amount(u8),
    Percent(u8),
    Day,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Dress {
    pub ink: Ink,
    pub fill: Fill,
    pub edges: Edges,
    pub shown: Shown,
    /// Set to the right, as figures and their heads are.
    pub right: bool,
    /// Long text runs over more lines rather than be cut.
    pub wraps: bool,
    /// Text after a column of figures stands a little clear of them.
    pub indent: bool,
}

impl Dress {
    pub(crate) const PLAIN: Dress = Dress {
        ink: Ink::Plain,
        fill: Fill::None,
        edges: Edges::None,
        shown: Shown::General,
        right: false,
        wraps: false,
        indent: false,
    };

    fn xml(self) -> String {
        let format = match self.shown {
            Shown::General => 0,
            Shown::Amount(0) => 3,
            Shown::Amount(_) => 164,
            Shown::Percent(0) => 165,
            Shown::Percent(1) => 166,
            Shown::Percent(_) => 167,
            Shown::Day => 168,
        };
        let mut xml = format!(
            r#"<xf numFmtId="{format}" fontId="{}" fillId="{}" borderId="{}" xfId="0""#,
            match self.ink {
                Ink::Plain => 0,
                Ink::Bold => 1,
                Ink::Title => 2,
                Ink::Quiet => 3,
                Ink::Head => 4,
                Ink::Section => 5,
            },
            match self.fill {
                Fill::None => 0,
                Fill::Input => 2,
                Fill::Band => 3,
            },
            match self.edges {
                Edges::None => 0,
                Edges::Row => 1,
                Edges::Total => 2,
                Edges::Head => 3,
            }
        );
        if format != 0 {
            xml.push_str(r#" applyNumberFormat="1""#);
        }
        xml.push_str(r#" applyFont="1""#);
        if self.fill != Fill::None {
            xml.push_str(r#" applyFill="1""#);
        }
        if self.edges != Edges::None {
            xml.push_str(r#" applyBorder="1""#);
        }
        // A head sits on its line; everything else in the middle of its row.
        let down = if self.ink == Ink::Head { "bottom" } else { "center" };
        let _ = write!(xml, r#" applyAlignment="1"><alignment vertical="{down}""#);
        if self.right {
            xml.push_str(r#" horizontal="right""#);
        } else if self.indent {
            xml.push_str(r#" horizontal="left""#);
        }
        if self.wraps {
            xml.push_str(r#" wrapText="1""#);
        }
        if self.indent {
            xml.push_str(r#" indent="1""#);
        }
        xml.push_str("/></xf>");
        xml
    }
}

/// The looks a workbook uses, in the order they were first asked for; 0 is Excel's own plain cell.
pub(crate) struct Styles {
    used: Vec<Dress>,
}

impl Styles {
    pub(crate) fn new() -> Self {
        Styles { used: vec![] }
    }

    /// The number a cell names its look by.
    pub(crate) fn of(&mut self, dress: Dress) -> usize {
        if let Some(at) = self.used.iter().position(|d| *d == dress) {
            return at + 1;
        }
        self.used.push(dress);
        self.used.len()
    }

    pub(crate) fn xml(&self) -> String {
        let mut xml = String::from(BEFORE);
        let _ = write!(
            xml,
            r#"<cellXfs count="{}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>"#,
            self.used.len() + 1
        );
        for d in &self.used {
            xml.push_str(&d.xml());
        }
        xml.push_str(AFTER);
        xml
    }
}

// Arial, as it looks the same in Excel, Numbers, Google Sheets and a preview, with or without Office. Formats: 164 is an
// amount with its two decimals, 165 to 167 a percent with none, one and two, 168 a day; Excel shows each in the reader's
// own separators (1.234,50 in Danish). The dxf is a figure below zero.
const BEFORE: &str = concat!(
    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n",
    r#"<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">"#,
    r##"<numFmts count="5"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="0\ %"/>"##,
    r#"<numFmt numFmtId="166" formatCode="0.0\ %"/><numFmt numFmtId="167" formatCode="0.00\ %"/><numFmt numFmtId="168" formatCode="dd\-mm\-yyyy"/></numFmts>"#,
    r#"<fonts count="6">"#,
    r#"<font><sz val="10"/><color rgb="FF1C1C1A"/><name val="Arial"/><family val="2"/></font>"#,
    r#"<font><b/><sz val="10"/><color rgb="FF0F0F0E"/><name val="Arial"/><family val="2"/></font>"#,
    r#"<font><b/><sz val="18"/><color rgb="FF0F0F0E"/><name val="Arial"/><family val="2"/></font>"#,
    r#"<font><sz val="10"/><color rgb="FF6B6B66"/><name val="Arial"/><family val="2"/></font>"#,
    r#"<font><b/><sz val="9"/><color rgb="FF55554F"/><name val="Arial"/><family val="2"/></font>"#,
    r#"<font><b/><sz val="13"/><color rgb="FF0F0F0E"/><name val="Arial"/><family val="2"/></font>"#,
    r#"</fonts>"#,
    r#"<fills count="4">"#,
    r#"<fill><patternFill patternType="none"/></fill>"#,
    r#"<fill><patternFill patternType="gray125"/></fill>"#,
    r#"<fill><patternFill patternType="solid"><fgColor rgb="FFFFF8DC"/><bgColor indexed="64"/></patternFill></fill>"#,
    r#"<fill><patternFill patternType="solid"><fgColor rgb="FFF4F4F1"/><bgColor indexed="64"/></patternFill></fill>"#,
    r#"</fills>"#,
    r#"<borders count="4">"#,
    r#"<border><left/><right/><top/><bottom/><diagonal/></border>"#,
    r#"<border><left/><right/><top/><bottom style="thin"><color rgb="FFE4E4DF"/></bottom><diagonal/></border>"#,
    r#"<border><left/><right/><top style="thin"><color rgb="FF1C1C1A"/></top><bottom style="thin"><color rgb="FFE4E4DF"/></bottom><diagonal/></border>"#,
    r#"<border><left/><right/><top/><bottom style="medium"><color rgb="FF1C1C1A"/></bottom><diagonal/></border>"#,
    r#"</borders>"#,
    r#"<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>"#,
);
const AFTER: &str = concat!(
    r#"</cellXfs>"#,
    r#"<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>"#,
    r#"<dxfs count="1"><dxf><font><color rgb="FFC42F1A"/></font></dxf></dxfs>"#,
    r#"</styleSheet>"#,
);

/// How many decimals an exact decimal has, the zeros at its end left out.
pub(crate) fn decimals(text: &str) -> usize {
    text.split_once('.')
        .map_or(0, |(_, fraction)| fraction.trim_end_matches('0').len())
}

/// An exact decimal's hundredth, exact too: 62.5 is 0.625.
pub(crate) fn hundredth(text: &str) -> String {
    let (minus, digits) = text.strip_prefix('-').map_or(("", text), |d| ("-", d));
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
    let whole = format!("{whole:0>3}");
    let (units, moved) = whole.split_at(whole.len() - 2);
    let units = units.trim_start_matches('0');
    let all = format!("{moved}{fraction}");
    let after = all.trim_end_matches('0');
    let units = if units.is_empty() { "0" } else { units };
    if after.is_empty() {
        format!("{minus}{units}")
    } else {
        format!("{minus}{units}.{after}")
    }
}

/// The number Excel has for a day ("2026-12-22"), counted from 1900 as it counts; none for what isn't one, or is before
/// 1 March 1900, up to where Excel's own count is a day off.
pub(crate) fn serial(day: &str) -> Option<i64> {
    let bytes = day.as_bytes();
    let dashed = bytes.len() == 10 && bytes.get(4) == Some(&b'-') && bytes.get(7) == Some(&b'-');
    let part = |from: usize, to: usize| -> Option<i64> {
        day.get(from..to)
            .filter(|p| p.bytes().all(|b| b.is_ascii_digit()))?
            .parse()
            .ok()
    };
    let (year, month, date) = (part(0, 4)?, part(5, 7)?, part(8, 10)?);
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let long = match month {
        4 | 6 | 9 | 11 => 30,
        2 if leap => 29,
        2 => 28,
        1..=12 => 31,
        _ => return None,
    };
    if !dashed || !(1..=long).contains(&date) {
        return None;
    }
    // Days from 1 March of year 0, a year taken to start in March, so a leap day is its last.
    let (y, m) = if month > 2 {
        (year, month - 3)
    } else {
        (year - 1, month + 9)
    };
    let days = 365 * y + y / 4 - y / 100 + y / 400 + (153 * m + 2) / 5 + date - 1;
    let from_1900 = days - 693_899;
    (from_1900 >= 61).then_some(from_1900)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]
    use super::*;

    #[test]
    fn a_day_is_the_number_excel_has_for_it() {
        for (day, n) in [
            ("1900-03-01", 61),
            ("2000-02-29", 36_585),
            ("2026-01-01", 46_023),
            ("2026-12-22", 46_378),
        ] {
            assert_eq!(serial(day), Some(n), "{day}");
        }
        for bad in [
            "",
            "2026-02-29",
            "2026-13-01",
            "2026-00-10",
            "2026-4-1",
            "22-12-2026",
            "2026-12-32",
            "1900-02-28",
            "2026-12-2२",
        ] {
            assert_eq!(serial(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_percent_is_its_hundredth_exactly() {
        for (percent, share) in [
            ("62.5", "0.625"),
            ("100", "1"),
            ("0", "0"),
            ("7", "0.07"),
            ("-1.20", "-0.012"),
            ("1234.5", "12.345"),
            ("0.333333333333", "0.00333333333333"),
        ] {
            assert_eq!(hundredth(percent), share);
        }
        assert_eq!((decimals("62.50"), decimals("7"), decimals("7.00")), (1, 0, 0));
    }

    #[test]
    fn a_look_is_in_the_file_once() {
        let mut styles = Styles::new();
        let bold = Dress {
            ink: Ink::Bold,
            ..Dress::PLAIN
        };
        assert_eq!(
            (styles.of(Dress::PLAIN), styles.of(bold), styles.of(Dress::PLAIN)),
            (1, 2, 1)
        );
        assert!(styles.xml().contains(r#"<cellXfs count="3">"#));
    }
}
