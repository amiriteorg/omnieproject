//! Reading contract JSON the way zod reads it. serde's derived types accept shapes that JSON from zod's
//! world never means: a struct written as an array of its fields in order, or an enum value written as a
//! map such as `{"EUR": null}`. This deserializer drives the same derived types but allows only:
//! - an object where a struct is expected;
//! - a string where an enum value is expected;
//! - an array where a list is expected.
//!
//! It reads from a parsed `serde_json::Value`, so duplicate keys behave as in `JSON.parse`: the last
//! one wins.
//!
//! Where it is stricter than zod, it fails closed: the whole answer is refused, even when the difference
//! is in a field zod would drop.
//! - A whole number written with a fraction or an exponent (`2.0`, `2e0`), or as `-0`.
//! - A number beyond the range of a double (`1e400`); zod reads it as Infinity.
//! - Nesting deeper than 128 levels (serde_json's limit).
//! - A lone UTF-16 surrogate escape such as `\ud800`. `JSON.stringify` writes these for a string that
//!   holds one, so a broken text in the source would make the whole answer unusable here. Connect sending
//!   well-formed strings closes that gap (ADR-0008 decision 4).

use std::fmt;

use serde::de::{self, DeserializeOwned, DeserializeSeed, IntoDeserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{Number, Value};

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{0}")]
pub struct StrictError(String);

impl de::Error for StrictError {
    fn custom<T: fmt::Display>(message: T) -> Self {
        StrictError(message.to_string())
    }
}

/// Parses `bytes` as JSON and reads a contract type from it, the way zod would.
pub fn from_slice<T: DeserializeOwned>(bytes: &[u8]) -> Result<T, StrictError> {
    let value: Value = serde_json::from_slice(bytes).map_err(|e| StrictError(e.to_string()))?;
    from_value(&value)
}

/// Reads a contract type from an already parsed JSON value, the way zod would.
pub fn from_value<T: DeserializeOwned>(value: &Value) -> Result<T, StrictError> {
    T::deserialize(Strict(value))
}

struct Strict<'a>(&'a Value);

fn kind(value: &Value) -> de::Unexpected<'_> {
    match value {
        Value::Null => de::Unexpected::Unit,
        Value::Bool(b) => de::Unexpected::Bool(*b),
        Value::Number(_) => de::Unexpected::Other("a number"),
        Value::String(s) => de::Unexpected::Str(s),
        Value::Array(_) => de::Unexpected::Seq,
        Value::Object(_) => de::Unexpected::Map,
    }
}

fn number<'de, V: Visitor<'de>>(n: &Number, visitor: V) -> Result<V::Value, StrictError> {
    if let Some(u) = n.as_u64() {
        visitor.visit_u64(u)
    } else if let Some(i) = n.as_i64() {
        visitor.visit_i64(i)
    } else if let Some(f) = n.as_f64() {
        visitor.visit_f64(f)
    } else {
        Err(de::Error::custom("unreadable number"))
    }
}

struct Seq<'a>(std::slice::Iter<'a, Value>);

impl<'de, 'a> SeqAccess<'de> for Seq<'a> {
    type Error = StrictError;
    fn next_element_seed<T: DeserializeSeed<'de>>(&mut self, seed: T) -> Result<Option<T::Value>, StrictError> {
        self.0.next().map(|v| seed.deserialize(Strict(v))).transpose()
    }
    fn size_hint(&self) -> Option<usize> {
        Some(self.0.len())
    }
}

struct Map<'a> {
    entries: serde_json::map::Iter<'a>,
    value: Option<&'a Value>,
}

impl<'de, 'a> MapAccess<'de> for Map<'a> {
    type Error = StrictError;
    fn next_key_seed<K: DeserializeSeed<'de>>(&mut self, seed: K) -> Result<Option<K::Value>, StrictError> {
        match self.entries.next() {
            Some((key, value)) => {
                self.value = Some(value);
                seed.deserialize(key.as_str().into_deserializer()).map(Some)
            }
            None => Ok(None),
        }
    }
    fn next_value_seed<V: DeserializeSeed<'de>>(&mut self, seed: V) -> Result<V::Value, StrictError> {
        let value = self
            .value
            .take()
            .ok_or_else(|| de::Error::custom("a value without a key"))?;
        seed.deserialize(Strict(value))
    }
    fn size_hint(&self) -> Option<usize> {
        Some(self.entries.len())
    }
}

impl<'de, 'a> de::Deserializer<'de> for Strict<'a> {
    type Error = StrictError;

    fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, StrictError> {
        match self.0 {
            Value::Null => visitor.visit_unit(),
            Value::Bool(b) => visitor.visit_bool(*b),
            Value::Number(n) => number(n, visitor),
            Value::String(s) => visitor.visit_str(s),
            Value::Array(items) => visitor.visit_seq(Seq(items.iter())),
            Value::Object(map) => visitor.visit_map(Map {
                entries: map.iter(),
                value: None,
            }),
        }
    }

    fn deserialize_option<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, StrictError> {
        match self.0 {
            Value::Null => visitor.visit_none(),
            _ => visitor.visit_some(self),
        }
    }

    /// A struct is an object, never an array of its fields.
    fn deserialize_struct<V: Visitor<'de>>(
        self,
        _name: &'static str,
        _fields: &'static [&'static str],
        visitor: V,
    ) -> Result<V::Value, StrictError> {
        self.deserialize_map(visitor)
    }

    fn deserialize_map<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, StrictError> {
        match self.0 {
            Value::Object(map) => visitor.visit_map(Map {
                entries: map.iter(),
                value: None,
            }),
            other => Err(de::Error::invalid_type(kind(other), &"an object")),
        }
    }

    fn deserialize_seq<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, StrictError> {
        match self.0 {
            Value::Array(items) => visitor.visit_seq(Seq(items.iter())),
            other => Err(de::Error::invalid_type(kind(other), &"an array")),
        }
    }

    fn deserialize_tuple<V: Visitor<'de>>(self, _len: usize, visitor: V) -> Result<V::Value, StrictError> {
        self.deserialize_seq(visitor)
    }

    /// An enum value is a string, never a map.
    fn deserialize_enum<V: Visitor<'de>>(
        self,
        _name: &'static str,
        _variants: &'static [&'static str],
        visitor: V,
    ) -> Result<V::Value, StrictError> {
        match self.0 {
            Value::String(s) => visitor.visit_enum(s.as_str().into_deserializer()),
            other => Err(de::Error::invalid_type(kind(other), &"a string")),
        }
    }

    fn deserialize_str<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, StrictError> {
        match self.0 {
            Value::String(s) => visitor.visit_str(s),
            other => Err(de::Error::invalid_type(kind(other), &"a string")),
        }
    }

    fn deserialize_string<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, StrictError> {
        self.deserialize_str(visitor)
    }

    fn deserialize_bool<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, StrictError> {
        match self.0 {
            Value::Bool(b) => visitor.visit_bool(*b),
            other => Err(de::Error::invalid_type(kind(other), &"a boolean")),
        }
    }

    fn deserialize_newtype_struct<V: Visitor<'de>>(
        self,
        _name: &'static str,
        visitor: V,
    ) -> Result<V::Value, StrictError> {
        visitor.visit_newtype_struct(self)
    }

    fn deserialize_ignored_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, StrictError> {
        visitor.visit_unit()
    }

    serde::forward_to_deserialize_any! {
        i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char bytes byte_buf unit unit_struct tuple_struct identifier
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{Currency, ErrorBody, Period, ProjectToDate};

    #[test]
    fn a_struct_is_an_object_and_an_enum_value_a_string() {
        assert!(from_slice::<Period>(br#"{"from":"2026-01-01","to":"2026-11-30"}"#).is_ok());
        assert!(from_slice::<Period>(br#"["2026-01-01","2026-11-30"]"#).is_err());
        assert!(from_slice::<ProjectToDate>(br#"["1",null,null]"#).is_err());
        assert_eq!(from_slice::<Currency>(br#""EUR""#).unwrap(), Currency::Eur);
        assert!(from_slice::<Currency>(br#"{"EUR":null}"#).is_err());
        assert!(from_slice::<ErrorBody>(br#"{"error":["rate_limited","m",30]}"#).is_err());
        assert!(from_slice::<ErrorBody>(br#"{"error":{"code":{"rate_limited":null},"message":"m"}}"#).is_err());
    }

    #[test]
    fn the_last_of_two_equal_keys_wins_as_in_json_parse() {
        let period: Period = from_slice(br#"{"from":"2026-02-01","from":"2026-01-01","to":"2026-11-30"}"#).unwrap();
        assert_eq!(period.from.as_str(), "2026-01-01");
    }

    #[test]
    fn stricter_than_zod_where_json_stringify_never_writes_it() {
        let totals = |count: &str| {
            format!(
                r#"{{"entryCount":{count},"highestEntryNumber":null,"sha256":"{}"}}"#,
                "a".repeat(64)
            )
        };
        assert!(from_slice::<crate::contract::Fingerprint>(totals("2").as_bytes()).is_ok());
        assert!(from_slice::<crate::contract::Fingerprint>(totals("2.0").as_bytes()).is_err());
        assert!(from_slice::<crate::contract::Fingerprint>(totals("2e0").as_bytes()).is_err());
    }
}
