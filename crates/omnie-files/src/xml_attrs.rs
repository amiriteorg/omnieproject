//! XML as calamine 0.39 reads it (`attrs.rs`, `xml_reader`), for the pre-scans that must see what it sees:
//! the same `quick-xml` settings, and attributes split at the first `=` into a trimmed key and a raw value,
//! with no namespace handling and no unescaping.

use quick_xml::events::BytesStart;
use quick_xml::reader::Reader;

use crate::error::ReadError;

fn malformed() -> ReadError {
    ReadError::Corrupt("a malformed XML attribute".into())
}

/// A reader with calamine's settings.
pub(crate) fn reader(xml: &[u8]) -> Reader<&[u8]> {
    let mut reader = Reader::from_reader(xml);
    let config = reader.config_mut();
    config.check_end_names = false;
    config.trim_text(false);
    config.check_comments = false;
    config.expand_empty_elements = true;
    reader
}

/// calamine's `RawAttrIter`: `key="value"` or `key='value'` pairs.
pub(crate) struct RawAttrs<'a> {
    raw: &'a str,
    pos: usize,
}

impl<'a> Iterator for RawAttrs<'a> {
    type Item = Result<(&'a str, &'a str), ReadError>;

    fn next(&mut self) -> Option<Self::Item> {
        let raw = self.raw;
        let bytes = raw.as_bytes();
        let mut pos = self.pos;
        while bytes.get(pos).is_some_and(u8::is_ascii_whitespace) {
            pos += 1;
        }
        if pos >= bytes.len() {
            self.pos = pos;
            return None;
        }
        let key_start = pos;
        while bytes.get(pos).is_some_and(|&b| b != b'=') {
            pos += 1;
        }
        // Once malformed, the attributes end: calamine stops on the error.
        self.pos = bytes.len();
        if pos >= bytes.len() {
            return Some(Err(malformed()));
        }
        let Some(key) = raw.get(key_start..pos).map(str::trim_ascii_end) else {
            return Some(Err(malformed()));
        };
        pos += 1;
        while bytes.get(pos).is_some_and(u8::is_ascii_whitespace) {
            pos += 1;
        }
        let quote = match bytes.get(pos) {
            Some(&q @ (b'"' | b'\'')) => q,
            _ => return Some(Err(malformed())),
        };
        pos += 1;
        let start = pos;
        while bytes.get(pos).is_some_and(|&b| b != quote) {
            pos += 1;
        }
        let Some(value) = raw.get(start..pos) else {
            return Some(Err(malformed()));
        };
        if pos < bytes.len() {
            pos += 1;
        }
        self.pos = pos;
        Some(Ok((key, value)))
    }
}

pub(crate) fn raw_attrs<'a>(e: &'a BytesStart<'_>) -> RawAttrs<'a> {
    RawAttrs {
        raw: e.attributes_raw(),
        pos: 0,
    }
}

/// calamine's `raw_attr`: the first attribute with this exact key.
pub(crate) fn raw_attr<'a>(e: &'a BytesStart<'_>, name: &str) -> Result<Option<&'a str>, ReadError> {
    for attr in raw_attrs(e) {
        let (key, value) = attr?;
        if key == name {
            return Ok(Some(value));
        }
    }
    Ok(None)
}

/// calamine's `get_attrs!`: each key's value, the later of two winning, but the walk stops as soon as it has
/// seen as many matches as there are keys (so `a="1" a="2" b="3"`, for `a` and `b`, gives `a` = 2 and no `b`).
pub(crate) fn attrs<'a, const N: usize>(
    e: &'a BytesStart<'_>,
    keys: [&str; N],
) -> Result<[Option<&'a str>; N], ReadError> {
    let mut values = [None; N];
    let mut found = 0;
    for attr in raw_attrs(e) {
        let (key, value) = attr?;
        if let Some(i) = keys.iter().position(|k| *k == key) {
            if let Some(slot) = values.get_mut(i) {
                *slot = Some(value);
            }
            found += 1;
            if found == N {
                break;
            }
        }
    }
    Ok(values)
}

/// calamine's `local_name_matches`: `id` matches `id` and `r:id`.
pub(crate) fn local_name_matches(key: &str, local: &str) -> bool {
    key == local || key.strip_suffix(local).is_some_and(|prefix| prefix.ends_with(':'))
}

/// The length of an attribute value once unescaped, as calamine's `decode_attr` makes it.
pub(crate) fn decoded_len(raw: &str) -> Result<u64, ReadError> {
    let text = quick_xml::escape::unescape(raw).map_err(|e| ReadError::Corrupt(e.to_string()))?;
    Ok(u64::try_from(text.len()).unwrap_or(u64::MAX))
}

/// Whether calamine's `atoi_simd::parse::<_, true, false>` reads this as a number: ASCII digits only.
pub(crate) fn digits<T: std::str::FromStr>(text: &str) -> Option<T> {
    if text.is_empty() || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use quick_xml::events::Event;

    fn start(xml: &str) -> BytesStart<'_> {
        match reader(xml.as_bytes()).read_event().unwrap() {
            Event::Start(e) => e,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn attributes_are_read_as_calamine_reads_them() {
        let e = start(r#"<xf numFmtId="1" numFmtId='2' fontId = "3" r:id="x"/>"#);
        assert_eq!(raw_attr(&e, "numFmtId").unwrap(), Some("1"));
        // get_attrs!: stops at the second match of two keys, before fontId.
        assert_eq!(attrs(&e, ["numFmtId", "fontId"]).unwrap(), [Some("2"), None]);
        assert_eq!(
            attrs(&e, ["fontId", "numFmtId", "x"]).unwrap(),
            [Some("3"), Some("2"), None]
        );
        assert!(local_name_matches("r:id", "id") && !local_name_matches("rid", "id"));
        assert_eq!(digits::<u32>("0007"), Some(7));
        assert_eq!(digits::<u32>("+7"), None);
        assert_eq!(decoded_len("a&amp;b").unwrap(), 3);
        let e = start(r#"<xf a="1" b/>"#);
        assert!(attrs(&e, ["b"]).is_err());
    }
}
