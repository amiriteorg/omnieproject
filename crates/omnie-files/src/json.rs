//! JSON as one sheet: an array of objects (`[{…}, {…}]`), or NDJSON (one object per line).
//!
//! Row 1 holds the keys, in the order they are first seen; each object is a row below it, its values under
//! their keys. A number keeps its JSON text ("1840000.50", "1e3"): it is never parsed into a float. A string
//! is text, `true` and `false` are booleans, `null` is an empty cell, and a nested array or object is its JSON
//! text.
//!
//! Objects are read one at a time as they stream past, so a file beyond the sheet limits is refused when it
//! reaches one, before the rest is read.

use std::fmt;

use serde::de::{DeserializeSeed, Deserializer, Error as _, MapAccess, SeqAccess, Visitor};
use serde_json::value::RawValue;

use crate::cell::{Cell, Sheet, SheetBuilder};
use crate::delimited::decode;
use crate::error::ReadError;

#[derive(Default)]
struct Table {
    keys: Vec<String>,
    builder: SheetBuilder,
    row: u64,
    /// A limit hit while reading: kept here, since serde only carries a message.
    error: Option<ReadError>,
}

impl Table {
    fn column(&mut self, key: String) -> u64 {
        let index = match self.keys.iter().position(|k| *k == key) {
            Some(i) => i,
            None => {
                self.keys.push(key);
                self.keys.len() - 1
            }
        };
        u64::try_from(index).unwrap_or(u64::MAX)
    }

    fn put(&mut self, col: u64, raw: &RawValue) -> Result<(), String> {
        let text = raw.get();
        let cell = match text.as_bytes().first() {
            Some(b'"') => Some(Cell::text(
                serde_json::from_str::<String>(text).map_err(|e| e.to_string())?,
            )),
            Some(b't') => Some(Cell::Bool { value: true }),
            Some(b'f') => Some(Cell::Bool { value: false }),
            Some(b'n') => None,
            Some(b'[' | b'{') => Some(Cell::text(text)),
            _ => Some(Cell::number(text)),
        };
        self.builder.put(self.row, col, cell).map_err(|e| {
            let message = e.to_string();
            self.error = Some(e);
            message
        })
    }
}

struct Object<'t>(&'t mut Table);

impl<'de> DeserializeSeed<'de> for Object<'_> {
    type Value = ();

    fn deserialize<D: Deserializer<'de>>(self, deserializer: D) -> Result<(), D::Error> {
        deserializer.deserialize_map(self)
    }
}

impl<'de> Visitor<'de> for Object<'_> {
    type Value = ();

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("an object")
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<(), A::Error> {
        // The header row is row 0.
        self.0.row = self.0.row.saturating_add(1);
        while let Some(key) = map.next_key::<String>()? {
            let value: &RawValue = map.next_value()?;
            let col = self.0.column(key);
            self.0.put(col, value).map_err(A::Error::custom)?;
        }
        Ok(())
    }
}

struct Objects<'t>(&'t mut Table);

impl<'de> Visitor<'de> for Objects<'_> {
    type Value = ();

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("an array of objects")
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<(), A::Error> {
        while seq.next_element_seed(Object(self.0))?.is_some() {}
        Ok(())
    }
}

fn failed(table: &mut Table, e: serde_json::Error) -> ReadError {
    table.error.take().unwrap_or_else(|| ReadError::Corrupt(e.to_string()))
}

pub(crate) fn read(bytes: &[u8], name: String) -> Result<Sheet, ReadError> {
    let text = decode(bytes)?;
    let mut table = Table::default();
    let body = text.trim_start();
    if body.starts_with('[') {
        let mut de = serde_json::Deserializer::from_str(body);
        de.deserialize_seq(Objects(&mut table))
            .map_err(|e| failed(&mut table, e))?;
        de.end().map_err(|e| failed(&mut table, e))?;
    } else if body.starts_with('{') {
        for line in body.lines().filter(|l| !l.trim().is_empty()) {
            let mut de = serde_json::Deserializer::from_str(line);
            de.deserialize_map(Object(&mut table))
                .map_err(|e| failed(&mut table, e))?;
            de.end().map_err(|e| failed(&mut table, e))?;
        }
    } else {
        return Err(ReadError::Corrupt("not a JSON array of objects, or NDJSON".into()));
    }
    let keys = std::mem::take(&mut table.keys);
    for (col, key) in keys.into_iter().enumerate() {
        table
            .builder
            .put(0, u64::try_from(col).unwrap_or(u64::MAX), Some(Cell::text(key)))?;
    }
    Ok(table.builder.finish(name, false, false))
}
