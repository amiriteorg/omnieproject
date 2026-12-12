//! The JavaScript string semantics the TypeScript parser relies on, so the port reads exactly what it reads:
//! what `\s` and `trim()` count as whitespace, `Number()` of a cell's text, and how a regular expression with
//! the `i` flag (and no `u` flag) compares characters.

/// JavaScript's `\s`, and what `String.prototype.trim` removes: WhiteSpace and LineTerminator.
pub(crate) fn is_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{000B}' | '\u{000C}' | '\r' | ' ' | '\u{00A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

/// What `.` in a regular expression doesn't match.
pub(crate) fn is_line_terminator(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

/// `s.trim()`.
pub(crate) fn trim(s: &str) -> &str {
    s.trim_matches(is_space)
}

/// `s.replace(/\s+/g, " ").trim()`.
pub(crate) fn collapse(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut space = false;
    for c in trim(s).chars() {
        if is_space(c) {
            space = true;
        } else {
            if space {
                out.push(' ');
                space = false;
            }
            out.push(c);
        }
    }
    out
}

/// How a regular expression with the `i` flag (and without `u`) compares a character: its upper case, if
/// that is one character and doesn't turn a non-ASCII character into an ASCII one (ECMA-262 Canonicalize).
fn canonical(c: char) -> char {
    let mut upper = c.to_uppercase();
    match (upper.next(), upper.next()) {
        (Some(u), None) if !(u32::from(c) >= 128 && u32::from(u) < 128) => u,
        _ => c,
    }
}

pub(crate) fn eq_ci(a: char, b: char) -> bool {
    a == b || canonical(a) == canonical(b)
}

/// Whether `pattern` matches at the start of `chars`, case-insensitively, and how many characters it took.
pub(crate) fn match_ci(chars: &[char], pattern: &str) -> Option<usize> {
    let mut n = 0;
    for p in pattern.chars() {
        if !chars.get(n).is_some_and(|&c| eq_ci(c, p)) {
            return None;
        }
        n += 1;
    }
    Some(n)
}

/// `/^pattern/i.test(s)`, for a pattern of plain characters.
pub(crate) fn starts_with_ci(s: &str, pattern: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    match_ci(&chars, pattern).is_some()
}

/// `/pattern/i.test(s)`, for a pattern of plain characters.
pub(crate) fn contains_ci(s: &str, pattern: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    (0..chars.len()).any(|i| chars.get(i..).is_some_and(|rest| match_ci(rest, pattern).is_some()))
}

/// `/pattern$/i`: the length of `s` without a case-insensitive `pattern` at its end, if it ends with one.
pub(crate) fn strip_suffix_ci(s: &str, pattern: &str) -> Option<usize> {
    let chars: Vec<char> = s.chars().collect();
    let n = pattern.chars().count();
    let start = chars.len().checked_sub(n)?;
    match_ci(chars.get(start..)?, pattern)?;
    Some(chars.iter().take(start).map(|c| c.len_utf8()).sum())
}

/// `\w` without the `u` flag.
pub(crate) fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// The number of ASCII digits at the start of `chars`.
pub(crate) fn digit_run(chars: &[char]) -> usize {
    chars.iter().take_while(|c| c.is_ascii_digit()).count()
}

fn is_decimal_literal(s: &str) -> bool {
    // StrDecimalLiteral without "Infinity": [+-]? (digits [. digits?] | . digits) ([eE] [+-]? digits)?
    let body = s.strip_prefix(['+', '-']).unwrap_or(s);
    let (mantissa, exponent) = match body.split_once(['e', 'E']) {
        Some((mantissa, exponent)) => (mantissa, Some(exponent)),
        None => (body, None),
    };
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
    let mantissa_ok = match mantissa.split_once('.') {
        Some((int, frac)) => (digits(int) && (frac.is_empty() || digits(frac))) || (int.is_empty() && digits(frac)),
        None => digits(mantissa),
    };
    let exponent_ok = exponent.is_none_or(|e| digits(e.strip_prefix(['+', '-']).unwrap_or(e)));
    mantissa_ok && exponent_ok
}

/// JavaScript's `Number(text)` where it matters to the parser: a month header's day number. `Some(n)` is
/// `Math.floor(Number(text))` when that is a finite number from 20000 to 80000; anything else is `None`.
pub(crate) fn day_serial(text: &str) -> Option<i64> {
    const LOW: i64 = 20_000;
    const HIGH: i64 = 80_000;
    let s = trim(text);
    if s.is_empty() {
        return None; // Number("") is 0
    }
    let radix = match s.get(..2) {
        Some("0x" | "0X") => Some(16),
        Some("0o" | "0O") => Some(8),
        Some("0b" | "0B") => Some(2),
        _ => None,
    };
    if let Some(radix) = radix {
        let digits = s.get(2..)?;
        if digits.is_empty() {
            return None;
        }
        let mut value: i64 = 0;
        for c in digits.chars() {
            let d = i64::from(c.to_digit(radix)?);
            // Anything past the range only needs to be known to be past it.
            value = value.saturating_mul(i64::from(radix)).saturating_add(d).min(HIGH + 1);
        }
        return (LOW..=HIGH).contains(&value).then_some(value);
    }
    if !is_decimal_literal(s) {
        return None; // NaN, or ±Infinity
    }
    // Rust's parse rounds to the nearest double as JavaScript does; the comparisons and floor are exact.
    let value: f64 = s.parse().ok()?;
    if !(20_000.0..=80_000.0).contains(&value) {
        return None;
    }
    format!("{}", value.floor()).parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whitespace_and_trim_are_javascripts() {
        assert_eq!(trim("\u{00A0} a b\u{3000}\n"), "a b");
        assert_eq!(collapse("  Budget \t\n PROJEKT  "), "Budget PROJEKT");
        assert!(!is_space('\u{200B}'));
    }

    #[test]
    fn case_insensitive_matching_follows_the_regexp_rules() {
        assert!(starts_with_ci("TILLÆG nr. 2", "tillæg"));
        assert!(contains_ci("Montage (AKKORD)", "akkord"));
        // A non-ASCII character never matches an ASCII one, even if its upper case is ASCII.
        assert!(!starts_with_ci("ſags", "sags"));
        assert_eq!(strip_suffix_ci("Altaner TOTAL:", "total:"), Some(8));
        assert_eq!(strip_suffix_ci("Ståltotal", "total"), Some("Stål".len()));
    }

    #[test]
    fn day_serials_read_as_number_does() {
        assert_eq!(day_serial("46023"), Some(46023));
        assert_eq!(day_serial(" 46023.75 "), Some(46023));
        assert_eq!(day_serial("4.6023E4"), Some(46023));
        assert_eq!(day_serial("0xB3C7"), Some(46023));
        assert_eq!(day_serial("19999.99999999999999999"), Some(20000));
        assert_eq!(day_serial("19999.9"), None);
        assert_eq!(day_serial("80000.5"), None);
        assert_eq!(day_serial("Infinity"), None);
        assert_eq!(day_serial("inf"), None);
        assert_eq!(day_serial("1_000"), None);
        assert_eq!(day_serial(""), None);
        assert_eq!(day_serial(".5e5"), Some(50000));
        assert_eq!(day_serial("50000."), Some(50000));
    }
}
