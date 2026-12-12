//! Business dates and UTC timestamps in exactly the forms the Connect contract accepts (zod's
//! `z.iso.date()` and `z.iso.datetime()`): `YYYY-MM-DD` with a real calendar day, and
//! `YYYY-MM-DDTHH:MM:SS(.fraction)Z`, always UTC, seconds required.

use std::fmt;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("not a date or time in the contract's format")]
pub struct TimeFormatError;

fn number(text: &str) -> Option<u32> {
    if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

fn is_leap(year: u32) -> bool {
    year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400))
}

fn days_in_month(year: u32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap(year) => 29,
        2 => 28,
        _ => 0,
    }
}

fn parse_date(text: &str) -> Option<(u32, u32, u32)> {
    let mut parts = text.split('-');
    let (year, month, day) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() || year.len() != 4 || month.len() != 2 || day.len() != 2 {
        return None;
    }
    let (year, month, day) = (number(year)?, number(month)?, number(day)?);
    (day >= 1 && day <= days_in_month(year, month)).then_some((year, month, day))
}

/// Days since 1970-01-01 in the proleptic Gregorian calendar (H. Hinnant's `days_from_civil`).
fn days_from_civil(year: u32, month: u32, day: u32) -> i64 {
    let y = i64::from(year) - i64::from(month <= 2);
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = (i64::from(month) + 9) % 12;
    let doy = (153 * mp + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// A business date, `YYYY-MM-DD`. Ordered as the calendar is, which is also the text's order.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct BusinessDate(String);

impl BusinessDate {
    pub fn parse(text: &str) -> Result<BusinessDate, TimeFormatError> {
        parse_date(text)
            .map(|_| BusinessDate(text.to_owned()))
            .ok_or(TimeFormatError)
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// A UTC timestamp. Keeps the text it was read from, and its time in milliseconds since 1970 for
/// comparisons (a fraction beyond milliseconds is cut off, as JavaScript's `Date.parse` does).
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct Timestamp {
    text: String,
    unix_ms: i64,
}

impl Timestamp {
    pub fn parse(text: &str) -> Result<Timestamp, TimeFormatError> {
        Timestamp::read(text).ok_or(TimeFormatError)
    }

    fn read(text: &str) -> Option<Timestamp> {
        let (date, time) = text.split_once('T')?;
        let (year, month, day) = parse_date(date)?;
        let time = time.strip_suffix('Z')?;
        let (clock, fraction) = match time.split_once('.') {
            Some((clock, fraction)) => (clock, Some(fraction)),
            None => (time, None),
        };
        let mut fields = clock.split(':');
        let (hour, minute, second) = (fields.next()?, fields.next()?, fields.next()?);
        if fields.next().is_some() || hour.len() != 2 || minute.len() != 2 || second.len() != 2 {
            return None;
        }
        let (hour, minute, second) = (number(hour)?, number(minute)?, number(second)?);
        if hour > 23 || minute > 59 || second > 59 {
            return None;
        }
        let millis = match fraction {
            None => 0,
            Some(fraction) => {
                if fraction.is_empty() || !fraction.bytes().all(|b| b.is_ascii_digit()) {
                    return None;
                }
                let first: String = fraction.chars().chain(std::iter::repeat('0')).take(3).collect();
                first.parse::<i64>().ok()?
            }
        };
        let seconds = days_from_civil(year, month, day) * 86_400
            + i64::from(hour) * 3_600
            + i64::from(minute) * 60
            + i64::from(second);
        Some(Timestamp {
            text: text.to_owned(),
            unix_ms: seconds * 1_000 + millis,
        })
    }

    pub fn as_str(&self) -> &str {
        &self.text
    }

    /// Milliseconds since 1970-01-01T00:00:00Z.
    pub fn unix_ms(&self) -> i64 {
        self.unix_ms
    }
}

macro_rules! text_form {
    ($type:ty) => {
        impl fmt::Display for $type {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(self.as_str())
            }
        }
        impl fmt::Debug for $type {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                write!(f, "{}({:?})", stringify!($type), self.as_str())
            }
        }
        impl Serialize for $type {
            fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                serializer.serialize_str(self.as_str())
            }
        }
        impl<'de> Deserialize<'de> for $type {
            fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                let text = String::deserialize(deserializer)?;
                <$type>::parse(&text).map_err(serde::de::Error::custom)
            }
        }
    };
}
text_form!(BusinessDate);
text_form!(Timestamp);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_real_calendar_days() {
        for ok in ["2024-02-29", "2000-02-29", "0000-02-29", "2026-12-31", "1970-01-01"] {
            assert!(BusinessDate::parse(ok).is_ok(), "{ok}");
        }
        for bad in [
            "2026-02-29",
            "1900-02-29",
            "2026-13-01",
            "2026-04-31",
            "2026-1-01",
            "2026-01-00",
            "20260101",
            "+2026-01-01",
            "2026-01-01 ",
        ] {
            assert!(BusinessDate::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn timestamps_are_utc_with_seconds() {
        for bad in [
            "2026-12-06T10:00Z",
            "2026-12-06T10:00:00+01:00",
            "2026-12-06T24:00:00Z",
            "2026-12-06T10:00:60Z",
            "2026-02-29T10:00:00Z",
            "2026-12-06t10:00:00z",
            "2026-12-06T10:00:00.Z",
            "2026-12-06T10Z",
            "2026-12-06 10:00:00Z",
        ] {
            assert!(Timestamp::parse(bad).is_err(), "{bad}");
        }
        assert!(Timestamp::parse("2026-12-06T10:00:00.123456789Z").is_ok());
    }

    #[test]
    fn timestamps_count_milliseconds_as_javascript_does() {
        // Date.parse(...) for each of these.
        for (text, ms) in [
            ("1970-01-01T00:00:00Z", 0),
            ("2026-12-06T10:00:00Z", 1_796_551_200_000),
            ("2026-12-06T10:00:00.1Z", 1_796_551_200_100),
            ("2026-12-06T10:00:00.123456789Z", 1_796_551_200_123),
            ("2024-02-29T23:59:59.999Z", 1_709_251_199_999),
            ("0000-01-01T00:00:00Z", -62_167_219_200_000),
            ("1969-12-31T23:59:59Z", -1_000),
        ] {
            assert_eq!(Timestamp::parse(text).unwrap().unix_ms(), ms, "{text}");
        }
    }
}
