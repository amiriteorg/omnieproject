//! Exact sums of the parser's amounts, in integer øre, as `sumAmounts` and `closeEnough` do with BigInt.
//!
//! An amount here is the text [`crate::number::excel_amount`] makes, rounded to two places. Excel's numbers
//! go up to about 1.8 × 10³⁰⁸, so a sum can't be held in an `i128` (or in `omnie_core::Amount`, which a
//! contract figure fits): the digits are added as base-10⁹ limbs instead. Nothing here is a float.

use std::cmp::Ordering;

const BASE: u64 = 1_000_000_000;

/// A whole number of øre of any size.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Cents {
    negative: bool,
    /// Little-endian base-10⁹ limbs without high zero limbs; zero has none.
    limbs: Vec<u32>,
}

fn limbs_from_digits(digits: &str) -> Vec<u32> {
    let bytes: Vec<u8> = digits.bytes().filter(u8::is_ascii_digit).collect();
    let mut limbs = Vec::with_capacity(bytes.len() / 9 + 1);
    for chunk in bytes.rchunks(9) {
        let mut limb: u32 = 0;
        for b in chunk {
            limb = limb * 10 + u32::from(b - b'0');
        }
        limbs.push(limb);
    }
    trim(&mut limbs);
    limbs
}

fn trim(limbs: &mut Vec<u32>) {
    while limbs.last() == Some(&0) {
        limbs.pop();
    }
}

fn compare(a: &[u32], b: &[u32]) -> Ordering {
    a.len().cmp(&b.len()).then_with(|| a.iter().rev().cmp(b.iter().rev()))
}

fn add(a: &[u32], b: &[u32]) -> Vec<u32> {
    let mut out = Vec::with_capacity(a.len().max(b.len()) + 1);
    let mut carry = 0;
    for i in 0..a.len().max(b.len()) {
        let sum = u64::from(a.get(i).copied().unwrap_or(0)) + u64::from(b.get(i).copied().unwrap_or(0)) + carry;
        out.push(u32::try_from(sum % BASE).unwrap_or(0));
        carry = sum / BASE;
    }
    if carry > 0 {
        out.push(u32::try_from(carry).unwrap_or(0));
    }
    out
}

/// `a - b` for `a >= b`.
fn sub(a: &[u32], b: &[u32]) -> Vec<u32> {
    let mut out = Vec::with_capacity(a.len());
    let mut borrow = 0;
    for (i, &x) in a.iter().enumerate() {
        let y = u64::from(b.get(i).copied().unwrap_or(0)) + borrow;
        let x = u64::from(x);
        let (digit, next) = if x >= y { (x - y, 0) } else { (x + BASE - y, 1) };
        out.push(u32::try_from(digit).unwrap_or(0));
        borrow = next;
    }
    trim(&mut out);
    out
}

impl Cents {
    /// `toCents`: the integer part times 100 plus the first two fraction digits (padded with zeros).
    pub(crate) fn parse(amount: &str) -> Cents {
        let (negative, abs) = match amount.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, amount),
        };
        let mut parts = abs.split('.');
        let int = parts.next().unwrap_or("");
        let frac: String = format!("{}00", parts.next().unwrap_or("")).chars().take(2).collect();
        let limbs = limbs_from_digits(&format!("{int}{frac}"));
        Cents {
            negative: negative && !limbs.is_empty(),
            limbs,
        }
    }

    pub(crate) fn plus(&self, other: &Cents) -> Cents {
        let (negative, limbs) = if self.negative == other.negative {
            (self.negative, add(&self.limbs, &other.limbs))
        } else {
            match compare(&self.limbs, &other.limbs) {
                Ordering::Less => (other.negative, sub(&other.limbs, &self.limbs)),
                _ => (self.negative, sub(&self.limbs, &other.limbs)),
            }
        };
        Cents {
            negative: negative && !limbs.is_empty(),
            limbs,
        }
    }

    pub(crate) fn minus(&self, other: &Cents) -> Cents {
        let flipped = Cents {
            negative: !other.negative && !other.limbs.is_empty(),
            limbs: other.limbs.clone(),
        };
        self.plus(&flipped)
    }

    /// Whether the magnitude is at most `limit` øre.
    pub(crate) fn within(&self, limit: u64) -> bool {
        compare(&self.limbs, &limbs_from_digits(&limit.to_string())) != Ordering::Greater
    }

    /// `fromCents`: kroner and øre, without trailing zeros in the øre.
    pub(crate) fn to_amount(&self) -> String {
        let mut digits = String::new();
        for (i, limb) in self.limbs.iter().rev().enumerate() {
            if i == 0 {
                digits.push_str(&limb.to_string());
            } else {
                digits.push_str(&format!("{limb:09}"));
            }
        }
        if digits.len() < 3 {
            digits = format!("{digits:0>3}");
        }
        let (int, frac) = digits.split_at(digits.len() - 2);
        let frac = frac.trim_end_matches('0');
        let body = if frac.is_empty() {
            int.to_string()
        } else {
            format!("{int}.{frac}")
        };
        if self.negative { format!("-{body}") } else { body }
    }
}

/// `sumAmounts`: the exact sum, a missing amount counting as nothing.
pub(crate) fn sum_amounts<'a, I: IntoIterator<Item = Option<&'a str>>>(values: I) -> String {
    values
        .into_iter()
        .fold(Cents::default(), |sum, v| match v {
            Some(v) => sum.plus(&Cents::parse(v)),
            None => sum,
        })
        .to_amount()
}

/// `closeEnough`: each cell was rounded to øre on its own, so a sum may differ from the sheet's own total by
/// half an øre per part. Anything beyond that is a real difference.
pub(crate) fn close_enough(a: &str, b: &str, parts: usize) -> bool {
    let limit = u64::try_from(parts.div_ceil(2)).unwrap_or(u64::MAX).saturating_add(1);
    Cents::parse(a).minus(&Cents::parse(b)).within(limit)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sum(values: &[Option<&str>]) -> String {
        sum_amounts(values.iter().copied())
    }

    #[test]
    fn adds_amounts_exactly_in_ore() {
        assert_eq!(sum(&[Some("0.1"), Some("0.2"), None, Some("-0.3")]), "0");
        assert_eq!(sum(&[Some("1620089"), Some("-113367.2"), Some("46400")]), "1553121.8");
        assert_eq!(sum(&[]), "0");
        assert_eq!(sum(&[Some("-0.05")]), "-0.05");
        assert_eq!(sum(&[Some("0.5"), Some("-0.55")]), "-0.05");
        assert_eq!(
            sum(&[Some("999999999999999999999999999999.99"), Some("0.01")]),
            "1000000000000000000000000000000"
        );
        let huge = format!("1{}", "0".repeat(300));
        assert_eq!(sum(&[Some(&huge), Some(&format!("-{huge}")), Some("12.34")]), "12.34");
    }

    #[test]
    fn close_enough_allows_half_an_ore_per_part() {
        assert!(close_enough("100.02", "100", 2));
        assert!(!close_enough("100.03", "100", 2));
        assert!(close_enough("100", "100.03", 3));
        assert!(!close_enough("100", "100.04", 3));
        assert!(close_enough("0", "0.01", 0));
    }
}
