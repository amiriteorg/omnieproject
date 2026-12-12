//! What calamine will allocate to open an OpenDocument spreadsheet, worked out from `content.xml` before
//! calamine reads it.
//!
//! calamine 0.39 reads an `.ods` file whole when it opens it: every table, into a dense range of cells and a
//! second one of formulas. Repeat counts make that cheap to inflate. A cell with
//! `table:number-columns-repeated="16384"` in a row with `table:number-rows-repeated="6000"` is a few hundred
//! bytes of XML and, to calamine, 98 million cells (about 5 GB); text repeats with them, and
//! `<text:s text:c="…"/>` is any number of spaces. calamine caps a table at 1,048,576 rows, 16,384 columns and
//! 100 million cells, which is far beyond what the desktop app should take on for a 20 MB file.
//!
//! So this module walks `content.xml` the way calamine 0.39's `parse_content`, `read_table`, `read_row` and
//! `get_datatype` do, event by event with the same `quick-xml` settings, and adds up what those functions
//! keep: the cells each row pushes, the dense ranges (taken from row 0 and column 0, which is never less than
//! calamine's), every string with its repeats, formulas included, the tables' names, the table styles, and the
//! named ranges and expressions. A file whose total is above
//! [`limits::MEMORY_BYTES`] is refused before calamine sees it. Where the walk can't tell what calamine would
//! do (an attribute or count it can't read) it refuses the file rather than guess.
//!
//! The walk mirrors calamine 0.39 (the workspace pins it exactly); a calamine upgrade must re-check it.

use std::io::{Cursor, Read};
use std::mem::size_of;

use quick_xml::events::{BytesStart, Event};
use quick_xml::reader::Reader;

use crate::error::{Limit, ReadError, limits, within_memory};
use crate::xml_attrs::{decoded_len, raw_attr, raw_attrs, reader as new_reader};

/// A growing list holds up to three times its contents while it moves.
const GROWTH: u64 = 3;
/// A table style's entry in calamine's map of them (its name, and a visibility), with the map's spare room.
const STYLE_ENTRY: u64 = 4 * 32;

/// calamine's own caps (`ods.rs`).
const MAX_ROWS: u64 = 1_048_576;
const MAX_COLUMNS: u64 = 16_384;

fn bad(what: impl std::fmt::Display) -> ReadError {
    ReadError::Corrupt(format!("content.xml: {what}"))
}

/// Reads `content.xml` (within the archive's limits) and refuses the file if calamine would need more than
/// [`limits::MEMORY_BYTES`] to open it, with what the archive's directory keeps (`directory`, from
/// [`crate::zip_scan::Directory`]).
pub(crate) fn scan(bytes: &[u8], directory: u64) -> Result<(), ReadError> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(bad)?;
    let options = zip::ZipReadOptions::new().enforce_header_consistency(true);
    let entry = archive.by_name_with_options("content.xml", options).map_err(bad)?;
    let mut content = Vec::new();
    entry
        .take(limits::ENTRY_BYTES + 1)
        .read_to_end(&mut content)
        .map_err(bad)?;
    if u64::try_from(content.len()).unwrap_or(u64::MAX) > limits::ENTRY_BYTES {
        return Err(ReadError::TooLarge(Limit::EntryBytes));
    }
    // calamine's buffer holds the largest XML event, at most the whole of content.xml.
    let buffer = u64::try_from(content.len()).unwrap_or(u64::MAX);
    within_memory(estimate(&content)?.saturating_add(buffer).saturating_add(directory))
}

fn byte_len(n: usize) -> u64 {
    u64::try_from(n).unwrap_or(u64::MAX)
}

fn count(text: &str) -> Result<u64, ReadError> {
    text.parse::<u64>()
        .map_err(|_| bad("a repeat count that isn't a number"))
}

/// An upper bound, in bytes, on what calamine keeps while it opens the file.
pub(crate) fn estimate(xml: &[u8]) -> Result<u64, ReadError> {
    let mut reader = new_reader(xml);
    let mut total: u64 = 0;
    let mut tables: u64 = 0;
    // The length of the name of the style being read, if it has one.
    let mut style: Option<u64> = None;
    loop {
        match reader.read_event().map_err(bad)? {
            Event::Start(e) if e.name().as_ref() == "style:style" => {
                style = raw_attr(&e, "style:name")?.map(decoded_len).transpose()?;
            }
            // A table style's visibility, in a map by the style's name.
            Event::Start(e) if e.name().as_ref() == "style:table-properties" => {
                if let Some(name) = style {
                    total = total.saturating_add(name).saturating_add(STYLE_ENTRY);
                }
            }
            Event::Start(e) if e.name().as_ref() == "table:table" => {
                if let Some(name) = raw_attr(&e, "table:name")? {
                    tables += 1;
                    if tables > limits::SHEETS {
                        return Err(ReadError::TooLarge(Limit::Sheets));
                    }
                    // The name twice: in the sheet list and as the table's key.
                    total = total
                        .saturating_add(decoded_len(name)?.saturating_mul(2))
                        .saturating_add(table(&mut reader)?);
                }
            }
            Event::Start(e) if e.name().as_ref() == "table:named-expressions" => {
                total = total.saturating_add(named_expressions(&mut reader)?);
            }
            Event::Eof => return Ok(total),
            _ => {}
        }
    }
}

/// `read_named_expressions`: a name and its formula for each named range or expression, in a growing list.
/// calamine fails on anything else inside, whitespace included, and so does the walk.
fn named_expressions(reader: &mut Reader<&[u8]>) -> Result<u64, ReadError> {
    let slot = byte_len(2 * size_of::<String>()) * GROWTH;
    let mut cost: u64 = 0;
    loop {
        match reader.read_event().map_err(bad)? {
            Event::Start(e) if matches!(e.name().as_ref(), "table:named-range" | "table:named-expression") => {
                cost = cost.saturating_add(slot);
                for attr in raw_attrs(&e) {
                    let (key, raw) = attr?;
                    if matches!(key, "table:name" | "table:cell-range-address" | "table:expression") {
                        cost = cost.saturating_add(decoded_len(raw)?);
                    }
                }
            }
            Event::End(e) if matches!(e.name().as_ref(), "table:named-range" | "table:named-expression") => {}
            Event::End(e) if e.name().as_ref() == "table:named-expressions" => return Ok(cost),
            _ => return Err(bad("unexpected content in the named ranges")),
        }
    }
}

/// `read_table` and `get_range`.
fn table(reader: &mut Reader<&[u8]>) -> Result<u64, ReadError> {
    // A pushed cell is one `Data` and one formula `String`, in the row buffers and again in the ranges.
    let slot = byte_len(size_of::<calamine::Data>() + size_of::<String>());
    let mut rows: u64 = 0;
    let mut row_elements: u64 = 0;
    let mut pushed: u64 = 0;
    let mut text: u64 = 0;
    let mut last_row_end: u64 = 0;
    let mut widest: u64 = 0;
    loop {
        match reader.read_event().map_err(bad)? {
            Event::Start(e) if e.name().as_ref() == "table:table-row" => {
                let repeats = match raw_attr(&e, "table:number-rows-repeated")? {
                    Some(v) => count(&quick_xml::escape::unescape(v).map_err(bad)?)?,
                    None => 1,
                };
                let capped = repeats.min(MAX_ROWS.saturating_sub(rows));
                let r = row(reader)?;
                row_elements += 1;
                pushed = pushed.saturating_add(r.width);
                // Once in the row buffers, then once per repeat in the range.
                text = text.saturating_add(r.text.saturating_mul(capped.saturating_add(1)));
                if r.used {
                    last_row_end = rows.saturating_add(capped);
                    widest = widest.max(r.width);
                }
                rows = rows.saturating_add(capped);
            }
            Event::End(e) if e.name().as_ref() == "table:table" => break,
            Event::Eof => return Err(bad("a table without its end")),
            _ => {}
        }
    }
    let area = last_row_end.saturating_mul(widest);
    Ok(row_elements
        .saturating_mul(16)
        .saturating_add(pushed.saturating_mul(slot))
        .saturating_add(area.saturating_mul(slot))
        .saturating_add(text))
}

struct RowSize {
    /// Cells pushed for the row: up to its last cell that isn't empty, and empty runs between.
    width: u64,
    /// Text and formulas of the row's cells, each times its column repeats.
    text: u64,
    /// The row has a cell that isn't empty.
    used: bool,
}

/// `read_row`.
fn row(reader: &mut Reader<&[u8]>) -> Result<RowSize, ReadError> {
    let mut size = RowSize {
        width: 0,
        text: 0,
        used: false,
    };
    let mut pending_empty: u64 = 0;
    loop {
        match reader.read_event().map_err(bad)? {
            Event::Start(e) if matches!(e.name().as_ref(), "table:table-cell" | "table:covered-table-cell") => {
                let repeats = match raw_attr(&e, "table:number-columns-repeated")? {
                    Some(v) => count(v)?,
                    None => 1,
                };
                let c = cell(reader, &e)?;
                size.width = size
                    .width
                    .saturating_add(pending_empty.min(MAX_COLUMNS.saturating_sub(size.width)));
                pending_empty = 0;
                let capped = repeats.min(MAX_COLUMNS.saturating_sub(size.width));
                if c.empty {
                    pending_empty = capped;
                } else {
                    size.width = size.width.saturating_add(capped);
                    size.text = size.text.saturating_add(c.text.saturating_mul(capped));
                    size.used = true;
                }
            }
            Event::Text(t) if t.as_bytes().iter().all(|b| matches!(b, b' ' | b'\t' | b'\r' | b'\n')) => {}
            Event::End(e) if e.name().as_ref() == "table:table-row" => return Ok(size),
            // calamine stops on anything else in a row.
            _ => return Err(bad("unexpected content in a row")),
        }
    }
}

struct CellSize {
    empty: bool,
    text: u64,
}

enum Value {
    Empty,
    Scalar,
    Text { len: u64, empty_string: bool },
}

/// `get_datatype`, then the skip `read_row` does after it.
fn cell(reader: &mut Reader<&[u8]>, e: &BytesStart<'_>) -> Result<CellSize, ReadError> {
    let mut is_value_set = false;
    let mut is_string = false;
    let mut is_error = false;
    let mut value = Value::Empty;
    let mut formula: u64 = 0;
    for attr in raw_attrs(e) {
        let (key, raw) = attr?;
        match key {
            "office:value" | "office:boolean-value" if !is_value_set => {
                value = Value::Scalar;
                is_value_set = true;
            }
            "office:string-value" | "office:date-value" | "office:time-value" if !is_value_set => {
                let len = decoded_len(raw)?;
                value = Value::Text {
                    len,
                    empty_string: key == "office:string-value" && len == 0,
                };
                is_value_set = true;
            }
            "office:value-type" if !is_value_set => is_string = raw == "string",
            "calcext:value-type" => is_error = raw == "error",
            "table:formula" => formula = decoded_len(raw)?,
            _ => {}
        }
    }
    let reads_content =
        (!is_value_set && is_string) || (is_error && matches!(value, Value::Text { empty_string: true, .. }));
    if !reads_content {
        reader.read_to_end(e.name()).map_err(bad)?;
        let text = match value {
            Value::Text { len, .. } => len,
            Value::Empty | Value::Scalar => 0,
        };
        return Ok(CellSize {
            empty: matches!(value, Value::Empty) && formula == 0,
            text: text.saturating_add(formula),
        });
    }
    // The cell's content is its text, up to the first end of a cell.
    let mut text: u64 = formula;
    loop {
        match reader.read_event().map_err(bad)? {
            // Raw text is never shorter than what it decodes to.
            Event::Text(t) => text = text.saturating_add(byte_len(t.len())),
            Event::GeneralRef(r) => text = text.saturating_add(byte_len(r.len()).saturating_add(2)),
            Event::End(end) if matches!(end.name().as_ref(), "table:table-cell" | "table:covered-table-cell") => {
                return Ok(CellSize { empty: false, text });
            }
            Event::Start(s) if s.name().as_ref() == "office:annotation" => loop {
                match reader.read_event().map_err(bad)? {
                    Event::End(end) if end.name().as_ref() == "office:annotation" => break,
                    Event::Eof => return Err(bad("an annotation without its end")),
                    _ => {}
                }
            },
            Event::Start(s) if s.name().as_ref() == "text:s" => {
                let spaces = match raw_attr(&s, "text:c")? {
                    Some(v) => count(&quick_xml::escape::unescape(v).map_err(bad)?)?,
                    None => 1,
                };
                text = text.saturating_add(spaces);
            }
            Event::Start(s) if matches!(s.name().as_ref(), "text:p" | "text:tab" | "text:line-break") => {
                text = text.saturating_add(1);
            }
            Event::Eof => return Err(bad("a cell without its end")),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn content(table: &str) -> String {
        format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet>{table}</office:spreadsheet></office:body></office:document-content>"#
        )
    }

    #[test]
    fn a_small_table_costs_little() {
        let xml = content(
            r#"<table:table table:name="S"><table:table-row><table:table-cell office:value-type="float" office:value="1"/><table:table-cell office:value-type="string"><text:p>Budget</text:p></table:table-cell></table:table-row></table:table>"#,
        );
        let bytes = estimate(xml.as_bytes()).unwrap();
        assert!(bytes < 1024, "{bytes}");
    }

    #[test]
    fn repeats_count_as_the_cells_they_become() {
        let xml = content(
            r#"<table:table table:name="S"><table:table-row table:number-rows-repeated="6000"><table:table-cell table:number-columns-repeated="16384" office:value-type="float" office:value="1"/></table:table-row></table:table>"#,
        );
        assert!(estimate(xml.as_bytes()).unwrap() > limits::MEMORY_BYTES);
        // Trailing empty cells and rows, as LibreOffice writes them, cost nothing.
        let xml = content(
            r#"<table:table table:name="S"><table:table-row><table:table-cell office:value-type="float" office:value="1"/><table:table-cell table:number-columns-repeated="16383"/></table:table-row><table:table-row table:number-rows-repeated="1048575"><table:table-cell table:number-columns-repeated="16384"/></table:table-row></table:table>"#,
        );
        assert!(estimate(xml.as_bytes()).unwrap() < 1024);
    }

    #[test]
    fn named_ranges_styles_and_table_names_are_counted() {
        let table = r#"<table:table table:name="S"><table:table-row><table:table-cell office:value-type="float" office:value="1"/></table:table-row></table:table>"#;
        let plain = estimate(content(table).as_bytes()).unwrap();
        let named: String = (0..1000)
            .map(|_| r#"<table:named-range table:name="Navn" table:cell-range-address="$S.$A$1"/>"#)
            .collect();
        let xml = content(&format!(
            "{table}<table:named-expressions>{named}</table:named-expressions>"
        ));
        assert!(estimate(xml.as_bytes()).unwrap() >= plain + 1000 * (48 + 4 + 7));
        let styles: String = (0..1000)
            .map(|i| {
                format!(
                    r#"<style:style style:name="ta{i}"><style:table-properties table:display="true"/></style:style>"#
                )
            })
            .collect();
        let xml = content(&format!("{styles}{table}"));
        assert!(estimate(xml.as_bytes()).unwrap() >= plain + 1000 * 32);
        let long = format!(r#"<table:table table:name="{}">"#, "x".repeat(10_000));
        let xml = content(&table.replace(r#"<table:table table:name="S">"#, &long));
        assert!(estimate(xml.as_bytes()).unwrap() > plain + 19_000);
    }

    #[test]
    fn named_expressions_calamine_cant_read_are_refused_rather_than_end_the_walk() {
        // calamine fails on anything inside `<table:named-expressions>` but the names and their ends, even
        // whitespace. A walk that stopped there wouldn't count the table after it.
        let bomb = r#"<table:table table:name="S"><table:table-row table:number-rows-repeated="6000"><table:table-cell table:number-columns-repeated="16384" office:value-type="float" office:value="1"/></table:table-row></table:table>"#;
        let named = r#"<table:named-expressions> <table:named-range table:name="N"/></table:named-expressions>"#;
        assert!(estimate(content(&format!("{named}{bomb}")).as_bytes()).is_err());
        let named = r#"<table:named-expressions><table:named-range table:name="N"/></table:named-expressions>"#;
        let small = r#"<table:table table:name="S"><table:table-row><table:table-cell office:value-type="float" office:value="1"/></table:table-row></table:table>"#;
        assert!(estimate(content(&format!("{named}{small}")).as_bytes()).is_ok());
    }

    #[test]
    fn spaces_written_as_a_count_are_counted() {
        let xml = content(
            r#"<table:table table:name="S"><table:table-row><table:table-cell office:value-type="string"><text:p><text:s text:c="999999999999"/></text:p></table:table-cell></table:table-row></table:table>"#,
        );
        assert!(estimate(xml.as_bytes()).unwrap() > limits::MEMORY_BYTES);
        let xml = content(
            r#"<table:table table:name="S"><table:table-row><table:table-cell office:value-type="string"><text:p><text:s text:c="lots"/></text:p></table:table-cell></table:table-row></table:table>"#,
        );
        assert!(estimate(xml.as_bytes()).is_err());
    }
}
