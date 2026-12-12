//! Excel numbers as exact decimal text (plan §2.2): no float arithmetic touches an amount.
//!
//! [`plain_decimal`], [`round_decimal`] and [`excel_amount`] are `packages/budgetark/src/number.ts`, ported
//! exactly: they turn a number's text into an exact decimal string and round it half away from zero, in
//! text.
//!
//! # Where a number's text comes from, and how it differs from the TypeScript reader
//!
//! A spreadsheet holds a number as a binary double. The TypeScript reader takes the text Excel wrote into the
//! XML, which has up to 17 significant digits ("1.0049999999999999"), and rounds that. calamine hands this
//! crate the double itself, and [`excel_number_text`] writes it with **15 significant digits**, correctly
//! rounded, then in plain notation: the digits Excel shows, and the value its `ROUND` works from.
//!
//! So a cell typed as 1.005, which Excel stores as the double 1.00499999999999989…, reads here as "1.005"
//! and rounds to "1.01" at two places, as `=ROUND(A1, 2)` gives in Excel. The TypeScript reader rounds the
//! 17-digit text to "1". That difference is deliberate: an amount the app shows should be the one the
//! person sees in Excel. It only shows on values whose 16th and 17th digits are float noise next to a
//! rounding boundary; the Budgetark parity cases (`tests/budgetark-cases.json`) give the parser text, so
//! they don't depend on it.
//!
//! A double exactly halfway at the 16th significant digit (possible only for some 16-digit integers and
//! binary fractions such as 0.5) rounds to even. NaN and infinities have no decimal text.

/// A double as Excel shows it: 15 significant digits, in plain notation without trailing zeros.
/// `1.0049999999999999` → `"1.005"`, `0.30000000000000004` → `"0.3"`, `-1e-20` → `"-0.00000000000000000001"`.
pub fn excel_number_text(value: f64) -> Option<String> {
    if !value.is_finite() {
        return None;
    }
    // `{:.14e}` is correctly rounded: one digit before the point and 14 after, then the exponent.
    plain_decimal(&format!("{value:.14e}"))
}

fn is_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// The parts of `^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$`: sign, integer digits, fraction digits, exponent.
fn excel_number_parts(text: &str) -> Option<(bool, &str, &str, &str)> {
    let (negative, rest) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let (mantissa, exponent) = match rest.find(['e', 'E']) {
        Some(at) => (rest.get(..at)?, Some(rest.get(at + 1..)?)),
        None => (rest, None),
    };
    let (int, frac) = match mantissa.split_once('.') {
        Some((int, frac)) => (int, Some(frac)),
        None => (mantissa, None),
    };
    if !is_digits(int) || frac.is_some_and(|f| !is_digits(f)) {
        return None;
    }
    let exponent = match exponent {
        Some(e) => {
            let digits = e.strip_prefix(['+', '-']).unwrap_or(e);
            if !is_digits(digits) {
                return None;
            }
            e
        }
        None => "0",
    };
    Some((negative, int, frac.unwrap_or(""), exponent))
}

/// Whether text is a number as Excel writes one.
pub fn is_excel_number(text: &str) -> bool {
    excel_number_parts(text).is_some()
}

fn strip_leading_zeros(digits: &str) -> &str {
    let trimmed = digits.trim_start_matches('0');
    if trimmed.is_empty() && !digits.is_empty() {
        "0"
    } else if trimmed.is_empty() {
        ""
    } else {
        trimmed
    }
}

fn join(whole: &str, fraction: &str, negative: bool) -> String {
    let whole = if whole.is_empty() { "0" } else { whole };
    let body = if fraction.is_empty() {
        whole.to_string()
    } else {
        format!("{whole}.{fraction}")
    };
    if negative && body.bytes().any(|b| (b'1'..=b'9').contains(&b)) {
        format!("-{body}")
    } else {
        body
    }
}

/// `"1.5E-2"` → `"0.015"`, `"-12.30"` → `"-12.3"`; `None` if it isn't a number. Surrounding whitespace is
/// ignored, as JavaScript's `trim` does.
pub fn plain_decimal(text: &str) -> Option<String> {
    let (negative, int, frac, exponent) = excel_number_parts(crate::budgetark::js::trim(text))?;
    // JavaScript's Number() of the exponent: digits with an optional sign. Past ±400 the number is refused, so
    // a larger exponent only needs to be known to be larger.
    let magnitude = exponent.trim_start_matches(['+', '-']).trim_start_matches('0');
    let exp: i64 = if magnitude.len() > 6 {
        1_000_000
    } else {
        magnitude.parse().unwrap_or(0)
    };
    if exp > 400 {
        return None;
    }
    let exp = if exponent.starts_with('-') { -exp } else { exp };
    let mut digits = format!("{int}{frac}");
    let mut point = i64::try_from(int.len()).ok()?.checked_add(exp)?;
    if point < 0 {
        digits = format!("{}{digits}", "0".repeat(usize::try_from(-point).ok()?));
        point = 0;
    }
    let point = usize::try_from(point).ok()?;
    if point > digits.len() {
        digits.push_str(&"0".repeat(point - digits.len()));
    }
    let whole = strip_leading_zeros(digits.get(..point)?);
    let fraction = digits.get(point..)?.trim_end_matches('0');
    Some(join(whole, fraction, negative))
}

/// Rounds a plain decimal string half away from zero to `places` fraction digits. Text that already has no
/// more than `places` fraction digits comes back unchanged.
pub fn round_decimal(plain: &str, places: usize) -> String {
    let negative = plain.starts_with('-');
    let abs = if negative { plain.get(1..).unwrap_or("") } else { plain };
    let mut parts = abs.split('.');
    let int = parts.next().unwrap_or("0");
    let frac = parts.next().unwrap_or("");
    if frac.chars().count() <= places {
        return plain.to_string();
    }
    let frac_chars: Vec<char> = frac.chars().collect();
    let kept: String = frac_chars.iter().take(places).collect();
    let mut digits: Vec<u8> = format!("{int}{kept}").into_bytes();
    let up = frac_chars.get(places).is_some_and(|&c| c >= '5');
    if up {
        let mut carry = true;
        for d in digits.iter_mut().rev() {
            // As in JavaScript, where a character that isn't a digit is NaN: it becomes 0 and carries.
            let value = if d.is_ascii_digit() { *d - b'0' } else { 9 };
            if value + 1 < 10 {
                *d = b'0' + value + 1;
                carry = false;
                break;
            }
            *d = b'0';
        }
        if carry {
            digits.insert(0, b'1');
        }
    }
    let digits = String::from_utf8_lossy(&digits).into_owned();
    let cut = digits.len().saturating_sub(places);
    let whole = strip_leading_zeros(digits.get(..cut).unwrap_or(""));
    let fraction = digits.get(cut..).unwrap_or("").trim_end_matches('0');
    join(whole, fraction, negative)
}

/// An Excel number's text as an exact amount, rounded half away from zero to `places`: `"258144.09999999998"`
/// → `"258144.1"`. `None` if the text isn't a number.
pub fn excel_amount(text: &str, places: usize) -> Option<String> {
    plain_decimal(text).map(|plain| round_decimal(&plain, places))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn turns_excel_float_text_into_exact_decimals_rounded_half_away_from_zero() {
        assert_eq!(
            plain_decimal("-1.0000000009313226E-2").as_deref(),
            Some("-0.010000000009313226")
        );
        assert_eq!(plain_decimal("1.5E3").as_deref(), Some("1500"));
        assert_eq!(plain_decimal(" 12 ").as_deref(), Some("12"));
        assert_eq!(plain_decimal("-0").as_deref(), Some("0"));
        assert_eq!(plain_decimal("1e401"), None);
        assert_eq!(plain_decimal("1e400").map(|s| s.len()), Some(401));
        assert_eq!(excel_amount("258144.09999999998", 2).as_deref(), Some("258144.1"));
        assert_eq!(excel_amount("0.005", 2).as_deref(), Some("0.01"));
        assert_eq!(excel_amount("-0.005", 2).as_deref(), Some("-0.01"));
        assert_eq!(excel_amount("-0.004", 2).as_deref(), Some("0"));
        assert_eq!(excel_amount("999.995", 2).as_deref(), Some("1000"));
        assert_eq!(round_decimal("12.3", 2), "12.3");
        assert_eq!(excel_amount("abc", 2), None);
    }

    #[test]
    fn writes_a_double_with_excels_fifteen_digits() {
        assert_eq!(excel_number_text(1840000.0).as_deref(), Some("1840000"));
        assert_eq!(excel_number_text(0.300_000_000_000_000_04).as_deref(), Some("0.3"));
        assert_eq!(excel_number_text(-1e-20).as_deref(), Some("-0.00000000000000000001"));
        assert_eq!(excel_number_text(-0.0).as_deref(), Some("0"));
        assert_eq!(
            excel_number_text(123_456_789_012_345_680.0).as_deref(),
            Some("123456789012346000")
        );
        assert_eq!(excel_number_text(f64::NAN), None);
        assert_eq!(excel_number_text(f64::INFINITY), None);
    }

    /// Typed as 1.005, stored as 1.0049999999999999: Excel's ROUND(…, 2) gives 1.01, and so does this crate.
    /// The TypeScript reader, which rounds the 17-digit XML text, gives 1 (see the module docs).
    #[test]
    fn rounds_a_typed_1_005_to_1_01_as_excel_does() {
        let stored: f64 = "1.005".parse().unwrap();
        assert_eq!(format!("{stored:.17}"), "1.00499999999999989");
        let text = excel_number_text(stored).unwrap();
        assert_eq!(text, "1.005");
        assert_eq!(excel_amount(&text, 2).as_deref(), Some("1.01"));
        // What the TypeScript reader does with the XML text of the same double:
        assert_eq!(excel_amount("1.0049999999999999", 2).as_deref(), Some("1"));
    }
}
