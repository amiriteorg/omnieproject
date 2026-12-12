//! Exact money amounts (ADR-0008 decision 3).
//!
//! An [`Amount`] is an integer count of 10⁻¹² units held in an `i128`. Every amount the Connect contract
//! allows (at most 18 integer and 12 fraction digits) is a raw value below 10³⁰, so it is held exactly,
//! and so is any sum of up to ten million of them. Arithmetic is checked: an overflow is an error, never
//! a wrapped value. Floating point never touches an amount.
#![warn(clippy::arithmetic_side_effects)]

use std::fmt;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// Fraction digits held: every amount is a whole number of 10⁻¹² units.
pub const SCALE: u32 = 12;
/// The contract's bounds for an amount on the wire (Connect API v1, `AmountString`).
pub const MAX_INTEGER_DIGITS: usize = 18;
pub const MAX_FRACTION_DIGITS: usize = 12;

const ONE: i128 = 1_000_000_000_000;
const ONE_UNSIGNED: u128 = 1_000_000_000_000;
// The smallest magnitude with 19 integer digits: anything from here up can't be written as a contract amount.
const CONTRACT_LIMIT: u128 = 1_000_000_000_000_000_000 * ONE_UNSIGNED;

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub struct Amount(i128);

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum AmountError {
    #[error("not a decimal amount with at most 18 integer and 12 fraction digits")]
    Invalid,
    #[error("the result is too large to hold exactly")]
    Overflow,
}

fn digits(text: &str) -> Option<i128> {
    text.bytes().try_fold(0_i128, |acc, b| {
        if b.is_ascii_digit() {
            acc.checked_mul(10)?.checked_add(i128::from(b.checked_sub(b'0')?))
        } else {
            None
        }
    })
}

impl Amount {
    pub const ZERO: Amount = Amount(0);

    /// Parses the contract's amount format exactly: an optional minus, then `0` or a number without
    /// leading zeros of at most 18 digits, then optionally a point and 1 to 12 digits. Nothing else:
    /// no plus sign, spaces, exponent, thousands separator or decimal comma.
    pub fn parse(text: &str) -> Result<Amount, AmountError> {
        let (negative, rest) = match text.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, text),
        };
        let (integer, fraction) = match rest.split_once('.') {
            Some((integer, fraction)) => (integer, Some(fraction)),
            None => (rest, None),
        };
        if integer.is_empty() || integer.len() > MAX_INTEGER_DIGITS || (integer.len() > 1 && integer.starts_with('0')) {
            return Err(AmountError::Invalid);
        }
        let whole = digits(integer).ok_or(AmountError::Invalid)?;
        let mut raw = whole.checked_mul(ONE).ok_or(AmountError::Invalid)?;
        if let Some(fraction) = fraction {
            if fraction.is_empty() || fraction.len() > MAX_FRACTION_DIGITS {
                return Err(AmountError::Invalid);
            }
            let missing =
                u32::try_from(MAX_FRACTION_DIGITS.saturating_sub(fraction.len())).map_err(|_| AmountError::Invalid)?;
            let part = digits(fraction)
                .and_then(|f| f.checked_mul(10_i128.checked_pow(missing)?))
                .ok_or(AmountError::Invalid)?;
            raw = raw.checked_add(part).ok_or(AmountError::Invalid)?;
        }
        Ok(Amount(if negative {
            raw.checked_neg().ok_or(AmountError::Invalid)?
        } else {
            raw
        }))
    }

    /// The amount as a contract amount string, or `None` if it has more than 18 integer digits (a sum can).
    pub fn to_contract_string(self) -> Option<String> {
        (self.0.unsigned_abs() < CONTRACT_LIMIT).then(|| self.to_string())
    }

    pub fn checked_add(self, other: Amount) -> Result<Amount, AmountError> {
        self.0.checked_add(other.0).map(Amount).ok_or(AmountError::Overflow)
    }

    pub fn checked_sub(self, other: Amount) -> Result<Amount, AmountError> {
        self.0.checked_sub(other.0).map(Amount).ok_or(AmountError::Overflow)
    }

    pub fn checked_neg(self) -> Result<Amount, AmountError> {
        self.0.checked_neg().map(Amount).ok_or(AmountError::Overflow)
    }

    /// The exact sum, or an error if it can't be held.
    pub fn try_sum<I: IntoIterator<Item = Amount>>(amounts: I) -> Result<Amount, AmountError> {
        amounts.into_iter().try_fold(Amount::ZERO, Amount::checked_add)
    }

    pub fn is_zero(self) -> bool {
        self.0 == 0
    }

    pub fn is_negative(self) -> bool {
        self.0 < 0
    }
}

/// Plain notation, unrounded, without exponent or trailing zeros, like the TypeScript engine's
/// `decimalString`: `"0"`, `"-50000.25"`, `"21.181818181818"`.
impl fmt::Display for Amount {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let magnitude = self.0.unsigned_abs();
        let whole = magnitude.checked_div(ONE_UNSIGNED).unwrap_or(0);
        let fraction = magnitude.checked_rem(ONE_UNSIGNED).unwrap_or(0);
        if self.0 < 0 {
            f.write_str("-")?;
        }
        write!(f, "{whole}")?;
        if fraction != 0 {
            let padded = format!("{fraction:012}");
            write!(f, ".{}", padded.trim_end_matches('0'))?;
        }
        Ok(())
    }
}

impl fmt::Debug for Amount {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Amount({self})")
    }
}

impl std::str::FromStr for Amount {
    type Err = AmountError;
    fn from_str(text: &str) -> Result<Amount, AmountError> {
        Amount::parse(text)
    }
}

/// Writes any amount, sums beyond the contract's 18 integer digits included, for display. Only contract
/// amounts are read back: where the contract's format is required, use [`Amount::to_contract_string`].
impl Serialize for Amount {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

/// Only a JSON string in the contract's format: a JSON number may already have lost precision.
impl<'de> Deserialize<'de> for Amount {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Amount, D::Error> {
        let text = String::deserialize(deserializer)?;
        Amount::parse(&text).map_err(serde::de::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn a(text: &str) -> Amount {
        Amount::parse(text).unwrap()
    }

    #[test]
    fn parses_and_writes_plain_decimals() {
        for (input, written) in [
            ("0", "0"),
            ("-0", "0"),
            ("-0.000", "0"),
            ("1250000", "1250000"),
            ("-50000.25", "-50000.25"),
            ("1.50", "1.5"),
            ("0.000000000001", "0.000000000001"),
            ("999999999999999999.999999999999", "999999999999999999.999999999999"),
            ("-999999999999999999.999999999999", "-999999999999999999.999999999999"),
        ] {
            assert_eq!(a(input).to_string(), written, "{input}");
        }
    }

    #[test]
    fn refuses_anything_outside_the_contract_format() {
        for input in [
            "",
            "-",
            ".",
            "1.",
            ".5",
            "+1",
            " 1",
            "1 ",
            "01",
            "-01",
            "00",
            "1e3",
            "1,5",
            "1.000.000",
            "1_000",
            "0x10",
            "NaN",
            "Infinity",
            "1.0000000000001",
            "1000000000000000000",
            "١٢٣",
            "1.5\n",
            "--1",
        ] {
            assert_eq!(Amount::parse(input), Err(AmountError::Invalid), "{input:?}");
        }
    }

    #[test]
    fn only_a_json_string_is_an_amount() {
        assert_eq!(serde_json::from_str::<Amount>("\"12.5\"").unwrap(), a("12.5"));
        assert!(serde_json::from_str::<Amount>("12.5").is_err());
        assert!(serde_json::from_str::<Amount>("null").is_err());
        assert_eq!(serde_json::to_string(&a("-3.10")).unwrap(), "\"-3.1\"");
    }

    #[test]
    fn sums_beyond_the_contract_still_add_exactly_but_are_not_contract_amounts() {
        let max = a("999999999999999999.999999999999");
        let sum = Amount::try_sum([max, max, a("0.000000000002")]).unwrap();
        assert_eq!(sum.to_string(), "2000000000000000000");
        assert_eq!(sum.to_contract_string(), None);
        assert_eq!(
            max.to_contract_string().as_deref(),
            Some("999999999999999999.999999999999")
        );
        // Ten million of the largest amounts still fit.
        assert!(Amount::try_sum(std::iter::repeat_n(max, 10_000_000)).is_ok());
    }

    #[test]
    fn overflow_is_an_error_never_a_wrap() {
        let huge = Amount(i128::MAX);
        assert_eq!(huge.checked_add(a("0.000000000001")), Err(AmountError::Overflow));
        assert_eq!(Amount(i128::MIN).checked_neg(), Err(AmountError::Overflow));
        assert_eq!(Amount(i128::MIN).checked_sub(a("1")), Err(AmountError::Overflow));
        assert_eq!(
            Amount(i128::MIN).to_string(),
            "-170141183460469231731687303.715884105728"
        );
    }

    fn contract_amount() -> impl Strategy<Value = String> {
        (
            any::<bool>(),
            "(0|[1-9][0-9]{0,17})",
            proptest::option::of("[0-9]{1,12}"),
        )
            .prop_map(|(neg, int, frac)| {
                let mut s = String::new();
                if neg {
                    s.push('-');
                }
                s.push_str(&int);
                if let Some(frac) = frac {
                    s.push('.');
                    s.push_str(&frac);
                }
                s
            })
    }

    proptest! {
        #[test]
        fn writing_then_reading_gives_the_same_amount(text in contract_amount()) {
            let amount = Amount::parse(&text).unwrap();
            let written = amount.to_contract_string().unwrap();
            prop_assert_eq!(Amount::parse(&written).unwrap(), amount);
            prop_assert!(!written.ends_with('.'));
            prop_assert!(!written.contains('.') || !written.ends_with('0'));
        }

        #[test]
        fn adding_then_subtracting_returns_the_start(x in contract_amount(), y in contract_amount()) {
            let (x, y) = (Amount::parse(&x).unwrap(), Amount::parse(&y).unwrap());
            let sum = x.checked_add(y).unwrap();
            prop_assert_eq!(sum, y.checked_add(x).unwrap());
            prop_assert_eq!(sum.checked_sub(y).unwrap(), x);
        }

        #[test]
        fn order_matches_the_decimal_order(x in contract_amount(), y in contract_amount()) {
            let (ax, ay) = (Amount::parse(&x).unwrap(), Amount::parse(&y).unwrap());
            // Compare as decimals by subtracting: the sign of the exact difference is the order.
            let difference = ax.checked_sub(ay).unwrap();
            prop_assert_eq!(ax.cmp(&ay), difference.0.cmp(&0));
        }
    }
}
