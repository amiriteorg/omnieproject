//! Amounts typed as text, in a stated number style: what a CSV export or a cell formatted as text holds.
//!
//! [`parse_amount`] reads one text in one style, exactly, into an [`omnie_core::Amount`]. [`detect_style`]
//! picks a style for a column of texts, and only when the column leaves no doubt: "1.234" is 1234 to a Dane
//! and 1.234 to an Englishman, so a column of such texts gets no style at all, rather than a guess.
//!
//! Accepted, in either style: an optional sign (`-`, `+` or `−`) before the number or a `-` after it
//! ("1.234,56-", as Danish bank exports write it); "kr", "kr." or "DKK" before or after it; spaces (also
//! non-breaking and narrow ones) around it. Thousands are grouped by three, with the style's separator or a
//! space, consistently; the decimal separator may appear once. Anything else is not an amount.

use omnie_core::Amount;

/// How a number is written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum NumberStyle {
    /// "1.234,56": a point groups thousands, a comma marks decimals.
    Danish,
    /// "1,234.56": a comma groups thousands, a point marks decimals.
    English,
}

impl NumberStyle {
    fn separators(self) -> (char, char) {
        match self {
            NumberStyle::Danish => ('.', ','),
            NumberStyle::English => (',', '.'),
        }
    }
}

fn is_space(c: char) -> bool {
    c.is_whitespace() || matches!(c, '\u{00A0}' | '\u{202F}' | '\u{2009}')
}

fn strip_currency(s: &str) -> &str {
    let s = s.trim_matches(is_space);
    for marker in ["kr.", "kr", "dkk"] {
        if let Some(head) = s.get(..marker.len())
            && head.eq_ignore_ascii_case(marker)
        {
            return s.get(marker.len()..).unwrap_or("").trim_matches(is_space);
        }
        if let Some(at) = s.len().checked_sub(marker.len())
            && let Some(tail) = s.get(at..)
            && tail.eq_ignore_ascii_case(marker)
        {
            return s.get(..at).unwrap_or("").trim_matches(is_space);
        }
    }
    s
}

/// The digits of a grouped integer part ("1.234.567" → "1234567"), if it is grouped correctly.
fn integer_digits(int: &str, group: char) -> Option<String> {
    let parts: Vec<&str> = int.split(|c: char| c == group || is_space(c)).collect();
    // One kind of grouping only: the style's separator or spaces, not both.
    if int.contains(group) && int.chars().any(is_space) {
        return None;
    }
    let (first, rest) = parts.split_first()?;
    let digits = |p: &str| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit());
    if !digits(first) || (!rest.is_empty() && first.len() > 3) || !rest.iter().all(|p| p.len() == 3 && digits(p)) {
        return None;
    }
    Some(parts.concat())
}

/// One text as an amount in one style; `None` if it isn't one, or doesn't fit an amount's 18 integer and 12
/// fraction digits.
pub fn parse_amount(text: &str, style: NumberStyle) -> Option<Amount> {
    let (group, decimal) = style.separators();
    let mut s = strip_currency(text);
    let mut negative = false;
    if let Some(rest) = s.strip_suffix('-') {
        negative = true;
        s = rest.trim_end_matches(is_space);
    }
    if let Some(rest) = s.strip_prefix(['-', '−']) {
        if negative {
            return None;
        }
        negative = true;
        s = rest.trim_start_matches(is_space);
    } else if let Some(rest) = s.strip_prefix('+') {
        if negative {
            return None;
        }
        s = rest.trim_start_matches(is_space);
    }
    let (int, frac) = match s.split_once(decimal) {
        Some((int, frac)) => (int, Some(frac)),
        None => (s, None),
    };
    let whole = integer_digits(int, group)?;
    let whole = whole.trim_start_matches('0');
    let mut plain = if whole.is_empty() {
        "0".to_string()
    } else {
        whole.to_string()
    };
    if let Some(frac) = frac {
        if frac.is_empty() || !frac.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        plain = format!("{plain}.{frac}");
    }
    if negative {
        plain = format!("-{plain}");
    }
    Amount::parse(&plain).ok()
}

fn is_blank(text: &str) -> bool {
    text.chars().all(|c| is_space(c) || matches!(c, '-' | '–' | '—'))
}

/// The style a column of typed amounts is written in, if the texts leave no doubt:
///
/// - every text that isn't blank (or a dash) must read as an amount in the style, and
/// - the other style must fail on one of them, or read one of them as a different amount.
///
/// If both styles read every text as the same amounts ("1234", "-5", "12 345"), the style doesn't matter, and
/// [`NumberStyle::Danish`], the app's default, is returned. `None` if no style reads them all, if they could be
/// read both ways as different amounts, or if there is nothing to read.
pub fn detect_style<'a, I: IntoIterator<Item = &'a str>>(texts: I) -> Option<NumberStyle> {
    let texts: Vec<&str> = texts.into_iter().filter(|t| !is_blank(t)).collect();
    if texts.is_empty() {
        return None;
    }
    let read = |style| {
        texts
            .iter()
            .map(|t| parse_amount(t, style))
            .collect::<Option<Vec<Amount>>>()
    };
    match (read(NumberStyle::Danish), read(NumberStyle::English)) {
        (Some(_), None) => Some(NumberStyle::Danish),
        (None, Some(_)) => Some(NumberStyle::English),
        (Some(danish), Some(english)) if danish == english => Some(NumberStyle::Danish),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn dk(text: &str) -> Option<String> {
        parse_amount(text, NumberStyle::Danish).map(|a| a.to_string())
    }

    fn en(text: &str) -> Option<String> {
        parse_amount(text, NumberStyle::English).map(|a| a.to_string())
    }

    #[test]
    fn reads_each_style_exactly() {
        assert_eq!(dk("1.234,56").as_deref(), Some("1234.56"));
        assert_eq!(en("1,234.56").as_deref(), Some("1234.56"));
        assert_eq!(dk("1234,5").as_deref(), Some("1234.5"));
        assert_eq!(en("1234.5").as_deref(), Some("1234.5"));
        assert_eq!(dk("-1.234.567,00").as_deref(), Some("-1234567"));
        assert_eq!(dk("1.234,56-").as_deref(), Some("-1234.56"));
        assert_eq!(dk("−12,5").as_deref(), Some("-12.5"));
        assert_eq!(dk("kr. 1.234,56").as_deref(), Some("1234.56"));
        assert_eq!(dk("1.234,56 kr").as_deref(), Some("1234.56"));
        assert_eq!(en("DKK 1,234").as_deref(), Some("1234"));
        assert_eq!(dk("12\u{00A0}345,00").as_deref(), Some("12345"));
        assert_eq!(dk("0,1").as_deref(), Some("0.1"));
        assert_eq!(dk(" 7 ").as_deref(), Some("7"));
    }

    #[test]
    fn refuses_what_isnt_an_amount_in_the_style() {
        for text in ["1.234,56", "12,5", "1,23,456", "1,2345"] {
            assert_eq!(en(text), None, "{text}");
        }
        for text in ["1,234.56", "12.5", "1.23.456", "1.2345", "1.234 567", ""] {
            assert_eq!(dk(text), None, "{text}");
        }
        for text in [
            "abc",
            "1e3",
            "--1",
            "-1-",
            "1,",
            ",5",
            "1.234,5,6",
            "0x10",
            "12 34",
            "1.234.567,1234567890123",
        ] {
            assert_eq!(dk(text), None, "{text}");
        }
        assert_eq!(dk("1234567890123456789"), None, "more than 18 integer digits");
    }

    #[test]
    fn picks_a_style_only_when_the_column_leaves_no_doubt() {
        assert_eq!(detect_style(["1.234,56", "99,50", "-"]), Some(NumberStyle::Danish));
        assert_eq!(detect_style(["1,234.56", "99.50"]), Some(NumberStyle::English));
        assert_eq!(detect_style(["1234", "-5", "12 345"]), Some(NumberStyle::Danish));
        // "1.234" and "2.500" are thousands to a Dane and decimals to an Englishman.
        assert_eq!(detect_style(["1.234", "2.500"]), None);
        assert_eq!(detect_style(["1.234", "2.500", "7,5"]), Some(NumberStyle::Danish));
        assert_eq!(detect_style(["1.234,56", "n/a"]), None);
        assert_eq!(detect_style(["", " ", "–"]), None);
    }

    proptest! {
        #[test]
        fn writing_an_amount_in_a_style_reads_back_the_same(int in 0u64..1_000_000_000_000, frac in 0u32..100, negative: bool) {
            let grouped = |sep: char| {
                let digits = int.to_string();
                let mut out = String::new();
                for (i, c) in digits.chars().enumerate() {
                    if i > 0 && (digits.len() - i) % 3 == 0 {
                        out.push(sep);
                    }
                    out.push(c);
                }
                out
            };
            let sign = if negative { "-" } else { "" };
            let expected = Amount::parse(&format!("{sign}{int}.{frac:02}")).unwrap();
            prop_assert_eq!(parse_amount(&format!("{sign}{},{frac:02}", grouped('.')), NumberStyle::Danish), Some(expected));
            prop_assert_eq!(parse_amount(&format!("{sign}{}.{frac:02}", grouped(',')), NumberStyle::English), Some(expected));
        }
    }
}
