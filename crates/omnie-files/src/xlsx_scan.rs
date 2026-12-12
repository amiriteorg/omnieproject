//! What calamine will allocate to open an `.xlsx` workbook, worked out from its parts before calamine reads
//! them.
//!
//! calamine 0.39 streams a worksheet's cells, but reads the rest of the workbook whole when it opens it
//! (`Xlsx::new`): the shared strings, the theme, the styles, the workbook's relationships, and its lists of
//! sheets and defined names. The archive's limits bound the bytes it inflates, not what it builds from them:
//!
//! - each cell style (`<xf>`) becomes a `Style` of a few hundred bytes with its own copy of its number
//!   format's code and its font's name. One 1 MB format code and 400 styles that use it took 406 MB; 32 MB of
//!   empty `<xf/>`, 949 MB;
//! - each sheet's path is the workbook's folder and its relationship's target, copied once per sheet. One
//!   1 MB target and 400 sheets that point at it took 412 MB before the sheet limit could be checked;
//! - shared strings, fonts, fills, borders, relationships and defined names each fill a list that grows by
//!   doubling.
//!
//! So this module reads those parts as calamine does: the same lookup of a part by its path, the same
//! `quick-xml` settings, attributes read the same way (`xml_attrs.rs`), and the same loops, so that it sees the
//! same elements. It counts the sheets, and refuses more than [`limits::SHEETS`] before calamine lists them,
//! and adds up an upper bound of what calamine keeps, a growing list at three times its contents, refusing a
//! total above [`limits::MEMORY_BYTES`]. It also refuses styles that would make calamine read one number
//! format's code over and over, more than [`FORMAT_READING`] bytes in all. Where calamine would fail, the walk
//! refuses the file rather than stop counting: a walk that stopped where it merely thought calamine would
//! let through whatever came after.
//!
//! The walk mirrors calamine 0.39 (the workspace pins it exactly); a calamine upgrade must re-check it.

use std::collections::HashMap;
use std::mem::size_of;

use quick_xml::events::{BytesStart, Event};
use quick_xml::reader::Reader;

use crate::error::{Limit, ReadError, limits, within_memory};
use crate::xml_attrs::{attrs, decoded_len, digits, local_name_matches, raw_attr, raw_attrs, reader};
use crate::zip_scan::Parts;

/// A `Vec` or map that grows by doubling holds, while it moves, its old buffer and the new one: up to three
/// times what it ends with.
const GROWTH: u64 = 3;
/// A map entry's share of its table, with the table's spare room and its growth.
const MAP_ENTRY: u64 = 4;
/// The longest built-in number format code calamine knows, and "General".
const BUILTIN_FORMAT: u64 = 64;

/// Bytes of number format code calamine may read through while it reads the styles: about a second's work.
/// For each style it looks up the format the style's first `numFmtId` names and reads its code through
/// (`detect_custom_number_format`), so one long code named by many styles is read many times.
pub(crate) const FORMAT_READING: u64 = 1 << 28;

fn bad(what: &str) -> ReadError {
    ReadError::Corrupt(format!("xlsx: {what}"))
}

fn unreadable(part: &str) -> ReadError {
    bad(&format!("{part} that calamine can't read"))
}

fn len64(n: usize) -> u64 {
    u64::try_from(n).unwrap_or(u64::MAX)
}

fn size<T>() -> u64 {
    len64(size_of::<T>())
}

/// Opens the archive's parts as calamine will, and refuses the file if it has more than [`limits::SHEETS`]
/// sheets or calamine would need more than [`limits::MEMORY_BYTES`] to open it, with what the archive's
/// directory keeps (`directory`, from [`crate::zip_scan::Directory`]).
pub(crate) fn scan(bytes: &[u8], directory: u64) -> Result<(), ReadError> {
    let mut parts = Parts::open(bytes)?;
    within_memory(estimate(&mut parts)?.saturating_add(directory))
}

/// An upper bound, in bytes, on what `Xlsx::new` keeps.
fn estimate(parts: &mut Parts<'_>) -> Result<u64, ReadError> {
    // read_package_relationships: the workbook part's folder and name.
    let package = parts
        .part("_rels/.rels")?
        .ok_or_else(|| bad("no package relationships"))?;
    let target = document_target(&package)?;
    drop(package);
    let (folder, name) = match target.rfind('/') {
        Some(i) => target.split_at(i + 1),
        None => ("", target.as_str()),
    };
    let folder = folder.strip_prefix('/').unwrap_or(folder).to_string();
    let name = if name.is_empty() { "workbook.xml" } else { name }.to_string();
    // While calamine reads a part, its buffers hold the largest XML event, at most the part.
    let mut total: u64 = 0;
    // read_shared_strings
    if let Some(xml) = parts.part(&format!("{folder}sharedStrings.xml"))? {
        total = total.saturating_add(shared_strings(&xml)?);
    }
    // read_styles, which reads the theme first; a theme calamine can't read is replaced by the default one.
    if let Some(xml) = parts.part(&format!("{folder}theme/theme1.xml"))? {
        // A color for each slot element, of at least six bytes (`<dk1/>`).
        total = total
            .saturating_add((len64(xml.len()) / 6).saturating_mul(size::<calamine::Color>() * GROWTH))
            .saturating_add(len64(xml.len()));
    }
    if let Some(xml) = parts.part(&format!("{folder}styles.xml"))? {
        // Two buffers: one for the element read, one for the list it is in.
        total = total.saturating_add(styles(&xml)?).saturating_add(len64(xml.len()) * 2);
    }
    // read_relationships: calamine fails if there are none.
    let xml = parts
        .part(&format!("{folder}_rels/{name}.rels"))?
        .ok_or_else(|| bad("no workbook relationships"))?;
    let (cost, relationships) = relationships(&xml)?;
    total = total.saturating_add(cost).saturating_add(len64(xml.len()));
    // read_workbook
    if let Some(xml) = parts.part(&format!("{folder}{name}"))? {
        total = total
            .saturating_add(workbook(&xml, &relationships, len64(folder.len()))?)
            .saturating_add(len64(xml.len()));
    }
    Ok(total)
}

/// The office document's target in `_rels/.rels`, unescaped. calamine fails where it finds none.
fn document_target(xml: &[u8]) -> Result<String, ReadError> {
    let unread = || unreadable("package relationships");
    let mut reader = reader(xml);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == "Relationships" => break,
            Ok(Event::Eof) | Err(_) => return Err(unread()),
            _ => {}
        }
    }
    let mut target = None;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == "Relationship" => {
                let [typ, value] = attrs(&e, ["Type", "Target"])?;
                if typ.is_some_and(|t| t.ends_with("/relationships/officeDocument"))
                    && let Some(value) = value
                {
                    let text = quick_xml::escape::unescape(value).map_err(|_| unread())?;
                    target = Some(text.into_owned());
                }
            }
            Ok(Event::End(e)) if e.local_name().as_ref() == "Relationships" => {
                return target.ok_or_else(|| bad("no relationship to the workbook"));
            }
            Ok(Event::Eof) | Err(_) => return Err(unread()),
            _ => {}
        }
    }
}

/// read_shared_strings: a `String` for each `<si>`, its text no longer than the part's (unescaping only
/// shortens it), in a buffer that may be twice its length; calamine's buffers for the largest event; and a
/// reservation of up to 8,192 strings.
fn shared_strings(xml: &[u8]) -> Result<u64, ReadError> {
    let unread = || unreadable("shared strings");
    let mut reader = reader(xml);
    let text = len64(xml.len()).saturating_mul(3);
    let slot = size::<String>() * GROWTH;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == "sst" => break,
            Ok(Event::Eof) | Err(_) => return Err(unread()),
            _ => {}
        }
    }
    let mut items: u64 = 8192;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == "si" => {
                items += 1;
                if !read_string(&mut reader, &e) {
                    return Err(unread());
                }
            }
            Ok(Event::End(e)) if e.local_name().as_ref() == "sst" => break,
            Ok(Event::Eof) | Err(_) => return Err(unread()),
            _ => {}
        }
    }
    Ok(items.saturating_mul(slot).saturating_add(text))
}

/// `read_string_with_bufs`: reads to the end of the item, as calamine does; `false` where it stops on an error.
fn read_string(reader: &mut Reader<&[u8]>, item: &BytesStart<'_>) -> bool {
    let mut phonetic = false;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == "rPh" => phonetic = true,
            Ok(Event::End(e)) if e.name() == item.name() => return true,
            Ok(Event::End(e)) if e.local_name().as_ref() == "rPh" => phonetic = false,
            Ok(Event::Start(e)) if e.local_name().as_ref() == "t" && !phonetic => {
                if raw_attr(&e, "xml:space").is_err() {
                    return false;
                }
                loop {
                    match reader.read_event() {
                        Ok(Event::End(end)) if end.name() == e.name() => break,
                        Ok(Event::Eof) | Err(_) => return false,
                        _ => {}
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => return false,
            _ => {}
        }
    }
}

/// Skips to the end of the element whose start was just read, by its local name, as calamine's loops do.
/// `false` where calamine would stop on an error.
fn skip_to_end(reader: &mut Reader<&[u8]>, local: &str) -> bool {
    loop {
        match reader.read_event() {
            Ok(Event::End(e)) if e.local_name().as_ref() == local => return true,
            Ok(Event::Eof) | Err(_) => return false,
            _ => {}
        }
    }
}

/// `parse_border`: a side element (`<left>`, …) is read to its own end.
fn skip_border(reader: &mut Reader<&[u8]>) -> bool {
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let side = e.local_name();
                let side = side.as_ref();
                if matches!(side, "left" | "right" | "top" | "bottom" | "diagonal") && !skip_to_end(reader, side) {
                    return false;
                }
            }
            Ok(Event::End(e)) if e.local_name().as_ref() == "border" => return true,
            Ok(Event::Eof) | Err(_) => return false,
            _ => {}
        }
    }
}

/// `parse_font`: the length of the font's name, the last `<name val>` in it.
fn font_name(reader: &mut Reader<&[u8]>) -> Result<u64, ReadError> {
    let mut name: u64 = 0;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == "name" => {
                if let Some(value) = raw_attr(&e, "val")? {
                    name = decoded_len(value)?;
                }
            }
            Ok(Event::End(e)) if e.local_name().as_ref() == "font" => return Ok(name),
            Ok(Event::Eof) | Err(_) => return Err(unreadable("a font")),
            _ => {}
        }
    }
}

/// read_styles: the number formats, fonts, fills and borders, and a `Style` for each `<xf>` in `<cellXfs>`
/// with its own copy of its font's name and its number format's code. Refuses styles that would make calamine
/// read more than [`FORMAT_READING`] bytes of format code.
fn styles(xml: &[u8]) -> Result<u64, ReadError> {
    let unread = || unreadable("styles");
    let mut reader = reader(xml);
    let mut reading: u64 = 0;
    // Each number format's code, by its id as written.
    let mut formats: HashMap<String, u64> = HashMap::new();
    let mut fonts: Vec<u64> = Vec::new();
    let mut cost: u64 = 0;
    let style = size::<calamine::Style>() + 1;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == "numFmts" => loop {
                match reader.read_event() {
                    Ok(Event::Start(e)) if e.local_name().as_ref() == "numFmt" => {
                        let [id, code] = attrs(&e, ["numFmtId", "formatCode"])?;
                        if let (Some(id), Some(code)) = (id, code) {
                            let len = decoded_len(code)?;
                            cost = cost
                                .saturating_add(len64(id.len()))
                                .saturating_add(len)
                                .saturating_add(2 * size::<String>() * MAP_ENTRY);
                            formats.insert(id.to_string(), len);
                        }
                    }
                    Ok(Event::End(e)) if e.local_name().as_ref() == "numFmts" => break,
                    Ok(Event::Eof) | Err(_) => return Err(unread()),
                    _ => {}
                }
            },
            Ok(Event::Start(e)) if e.local_name().as_ref() == "fonts" => loop {
                match reader.read_event() {
                    Ok(Event::Start(e)) if e.local_name().as_ref() == "font" => {
                        let name = font_name(&mut reader)?;
                        cost = cost
                            .saturating_add(name)
                            .saturating_add(size::<calamine::Font>() * GROWTH);
                        fonts.push(name);
                    }
                    Ok(Event::End(e)) if e.local_name().as_ref() == "fonts" => break,
                    Ok(Event::Eof) | Err(_) => return Err(unread()),
                    _ => {}
                }
            },
            Ok(Event::Start(e)) if e.local_name().as_ref() == "fills" => loop {
                match reader.read_event() {
                    Ok(Event::Start(e)) if e.local_name().as_ref() == "fill" => {
                        if !skip_to_end(&mut reader, "fill") {
                            return Err(unread());
                        }
                        cost = cost.saturating_add(size::<calamine::Fill>() * GROWTH);
                    }
                    Ok(Event::End(e)) if e.local_name().as_ref() == "fills" => break,
                    Ok(Event::Eof) | Err(_) => return Err(unread()),
                    _ => {}
                }
            },
            Ok(Event::Start(e)) if e.local_name().as_ref() == "borders" => loop {
                match reader.read_event() {
                    Ok(Event::Start(e)) if e.local_name().as_ref() == "border" => {
                        if !skip_border(&mut reader) {
                            return Err(unread());
                        }
                        cost = cost.saturating_add(size::<calamine::Borders>() * GROWTH);
                    }
                    Ok(Event::End(e)) if e.local_name().as_ref() == "borders" => break,
                    Ok(Event::Eof) | Err(_) => return Err(unread()),
                    _ => {}
                }
            },
            Ok(Event::Start(e)) if e.local_name().as_ref() == "cellXfs" => loop {
                match reader.read_event() {
                    Ok(Event::Start(e)) if e.local_name().as_ref() == "xf" => {
                        // The cell's format: the format the first `numFmtId` names, its code read through.
                        if let Some(id) = raw_attr(&e, "numFmtId")? {
                            reading = reading.saturating_add(formats.get(id).copied().unwrap_or(0));
                            if reading > FORMAT_READING {
                                return Err(bad("number formats that would take too long to read"));
                            }
                        }
                        // The style: the last of each attribute, up to the fourth one found.
                        let [format, font, _, _] = attrs(&e, ["numFmtId", "fontId", "fillId", "borderId"])?;
                        let name = font
                            .and_then(digits::<usize>)
                            .and_then(|i| fonts.get(i))
                            .copied()
                            .unwrap_or(0);
                        let code = match format {
                            Some(id) if digits::<u32>(id).is_some() => {
                                formats.get(id).copied().unwrap_or(BUILTIN_FORMAT)
                            }
                            _ => 0,
                        };
                        if !skip_to_end(&mut reader, "xf") {
                            return Err(unread());
                        }
                        cost = cost
                            .saturating_add(style * GROWTH)
                            .saturating_add(name)
                            .saturating_add(code);
                    }
                    Ok(Event::End(e)) if e.local_name().as_ref() == "cellXfs" => break,
                    Ok(Event::Eof) | Err(_) => return Err(unread()),
                    _ => {}
                }
            },
            Ok(Event::End(e)) if e.local_name().as_ref() == "styleSheet" => break,
            Ok(Event::Eof) | Err(_) => return Err(unread()),
            _ => {}
        }
    }
    Ok(cost)
}

/// A workbook relationship: its target's length as written, and its type's last segment.
struct Relationship {
    target: u64,
    absolute: bool,
    kind: String,
}

/// read_relationships: a map of each relationship's id to its target and type, all as written.
fn relationships(xml: &[u8]) -> Result<(u64, HashMap<String, Relationship>), ReadError> {
    let mut reader = reader(xml);
    let mut map = HashMap::new();
    let mut cost: u64 = 0;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == "Relationship" => {
                let [id, kind, target] = attrs(&e, ["Id", "Type", "Target"])?;
                if let Some(id) = id {
                    let kind = kind.unwrap_or("");
                    let target = target.unwrap_or("");
                    cost = cost
                        .saturating_add(len64(id.len() + kind.len() + target.len()))
                        .saturating_add(3 * size::<String>() * MAP_ENTRY);
                    map.insert(
                        id.to_string(),
                        Relationship {
                            target: len64(target.len()),
                            absolute: target.starts_with('/'),
                            kind: kind.rsplit('/').next().unwrap_or("").to_string(),
                        },
                    );
                }
            }
            Ok(Event::End(e)) if e.local_name().as_ref() == "Relationships" => break,
            Ok(Event::Eof) | Err(_) => return Err(unreadable("workbook relationships")),
            _ => {}
        }
    }
    Ok((cost, map))
}

/// read_workbook: each `<sheet>`'s name, twice, and its path (the workbook's folder and its relationship's
/// target); each `<definedName>`'s name and text. More than [`limits::SHEETS`] sheets is refused.
fn workbook(xml: &[u8], relationships: &HashMap<String, Relationship>, folder: u64) -> Result<u64, ReadError> {
    let unread = || unreadable("a workbook");
    let mut reader = reader(xml);
    let mut sheets: u64 = 0;
    let mut cost: u64 = 0;
    let sheet = size::<calamine::Sheet>() + 2 * size::<String>();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.local_name().as_ref() == "sheet" => {
                sheets += 1;
                if sheets > limits::SHEETS {
                    return Err(ReadError::TooLarge(Limit::Sheets));
                }
                let mut name: u64 = 0;
                let mut id = "";
                for attr in raw_attrs(&e) {
                    let (key, value) = attr?;
                    match key {
                        "name" => name = decoded_len(value)?,
                        "state" if !matches!(value, "visible" | "hidden" | "veryHidden") => {
                            return Err(bad("a sheet whose state isn't one calamine knows"));
                        }
                        key if local_name_matches(key, "id") => id = value,
                        _ => {}
                    }
                }
                let relationship = relationships
                    .get(id)
                    .ok_or_else(|| bad("a sheet whose relationship isn't in the workbook's relationships"))?;
                if !matches!(
                    relationship.kind.as_str(),
                    "worksheet" | "chartsheet" | "dialogsheet" | "xlMacrosheet" | "xlIntlMacrosheet"
                ) {
                    return Err(bad("a sheet of a kind calamine doesn't know"));
                }
                let path = if relationship.absolute {
                    relationship.target.saturating_sub(1)
                } else {
                    folder.saturating_add(relationship.target)
                };
                // The name, its copy for the sheet list (a decoded name's buffer may be twice its length),
                // and the path.
                cost = cost
                    .saturating_add(name.saturating_mul(3))
                    .saturating_add(path)
                    .saturating_add(sheet * GROWTH);
            }
            Ok(Event::Start(e)) if e.local_name().as_ref() == "definedName" => {
                let Some(name) = raw_attr(&e, "name")? else { continue };
                let name = decoded_len(name)?;
                // The text up to the element's end, in a buffer that may be twice its length.
                let mut text: u64 = 0;
                loop {
                    match reader.read_event() {
                        Ok(Event::Text(t)) => text = text.saturating_add(len64(t.len())),
                        Ok(Event::GeneralRef(r)) => text = text.saturating_add(len64(r.len()).saturating_add(2)),
                        Ok(Event::End(end)) if end.name() == e.name() => break,
                        Ok(Event::Eof) | Err(_) => return Err(unread()),
                        _ => {}
                    }
                }
                cost = cost
                    .saturating_add(name)
                    .saturating_add(text.saturating_mul(2))
                    .saturating_add(2 * size::<String>() * GROWTH);
            }
            Ok(Event::End(e)) if e.local_name().as_ref() == "workbook" => break,
            Ok(Event::Eof) | Err(_) => return Err(unread()),
            _ => {}
        }
    }
    Ok(cost)
}

#[cfg(test)]
mod tests {
    use std::io::{Cursor, Write};

    use super::*;

    const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

    /// An archive of the parts given, as the zip crate writes it.
    fn archive(parts: &[(&str, &str)]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, data) in parts {
            w.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            w.write_all(data.as_bytes()).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    /// A workbook's parts: `_rels/.rels`, its relationships, its `<workbook>` body and `styles.xml`.
    fn workbook_parts(relationships: &str, workbook: &str, styles: &str) -> Vec<u8> {
        let package = format!(
            r#"<Relationships><Relationship Id="rId1" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#
        );
        archive(&[
            ("_rels/.rels", &package),
            ("xl/_rels/workbook.xml.rels", relationships),
            ("xl/workbook.xml", &format!("<workbook>{workbook}</workbook>")),
            ("xl/styles.xml", &format!("<styleSheet>{styles}</styleSheet>")),
        ])
    }

    fn estimate_of(zip: &[u8]) -> Result<u64, ReadError> {
        estimate(&mut Parts::open(zip).unwrap())
    }

    #[test]
    fn where_calamine_would_fail_the_walk_refuses_rather_than_stop_counting() {
        let sheet = format!(r#"<Relationship Id="rId1" Type="{REL}/worksheet" Target="worksheets/sheet1.xml"/>"#);
        let rels = format!("<Relationships>{sheet}</Relationships>");
        let one = r#"<sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets>"#;
        assert!(estimate_of(&workbook_parts(&rels, one, "")).is_ok());
        // A sheet whose relationship isn't listed.
        let missing = r#"<sheets><sheet name="S" sheetId="1" r:id="rId9"/></sheets>"#;
        assert!(estimate_of(&workbook_parts(&rels, missing, "")).is_err());
        // A sheet of a kind calamine doesn't know, and a state it doesn't know.
        let chart =
            format!(r#"<Relationships><Relationship Id="rId1" Type="{REL}/drawing" Target="x"/></Relationships>"#);
        assert!(estimate_of(&workbook_parts(&chart, one, "")).is_err());
        let state = r#"<sheets><sheet name="S" sheetId="1" state="gone" r:id="rId1"/></sheets>"#;
        assert!(estimate_of(&workbook_parts(&rels, state, "")).is_err());
        // Relationships, styles and a workbook that end before calamine has read them.
        assert!(estimate_of(&workbook_parts(&format!("<Relationships>{sheet}"), one, "")).is_err());
        assert!(estimate_of(&workbook_parts(&rels, one, "<numFmts>")).is_err());
        assert!(estimate_of(&workbook_parts(&rels, r#"<definedName name="N">A1"#, "")).is_err());
        // No package relationships, or none to the workbook.
        assert!(estimate_of(&archive(&[("xl/workbook.xml", "<workbook/>")])).is_err());
    }
}
