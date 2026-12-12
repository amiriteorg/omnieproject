//! ods, xls and xlsb files for a sheet, and the encrypted shapes, built in memory. The builders are those of
//! `crates/omnie-files/tests/readers.rs` (ods as a zip with `content.xml`, xls as BIFF8 records in a compound file
//! written with `cfb`, xlsb as BIFF12 records in a zip), applied to one invented `Sheet`.

use std::io::{Cursor, Write};

use omnie_files::{Cell, Sheet};
use zip::write::SimpleFileOptions;

fn zip_file(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in entries {
        w.start_file(
            *name,
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored),
        )
        .unwrap();
        w.write_all(data).unwrap();
    }
    w.finish().unwrap().into_inner()
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

pub fn ods(sheet: &Sheet) -> Vec<u8> {
    let mut rows = String::new();
    for row in &sheet.rows {
        rows.push_str("<table:table-row>");
        for cell in row {
            match cell {
                Some(Cell::Text { text }) => rows.push_str(&format!(
                    r#"<table:table-cell office:value-type="string"><text:p>{}</text:p></table:table-cell>"#,
                    escape(text)
                )),
                Some(Cell::Number { text }) => rows.push_str(&format!(
                    r#"<table:table-cell office:value-type="float" office:value="{text}"/>"#
                )),
                _ => rows.push_str("<table:table-cell/>"),
            }
        }
        rows.push_str("</table:table-row>");
    }
    let manifest = r#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>"#;
    let content = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" office:version="1.3"><office:automatic-styles/><office:body><office:spreadsheet><table:table table:name="{}">{rows}</table:table></office:spreadsheet></office:body></office:document-content>"#,
        escape(&sheet.name)
    );
    zip_file(&[
        ("mimetype", b"application/vnd.oasis.opendocument.spreadsheet"),
        ("META-INF/manifest.xml", manifest.as_bytes()),
        ("content.xml", content.as_bytes()),
    ])
}

fn record(typ: u16, data: &[u8]) -> Vec<u8> {
    let mut out = typ.to_le_bytes().to_vec();
    out.extend(u16::try_from(data.len()).unwrap().to_le_bytes());
    out.extend(data);
    out
}

fn bof(kind: u16) -> Vec<u8> {
    let mut d = 0x0600u16.to_le_bytes().to_vec();
    d.extend(kind.to_le_bytes());
    d.extend([0; 12]);
    record(0x0809, &d)
}

fn texts(sheet: &Sheet) -> Vec<&str> {
    let mut all: Vec<&str> = Vec::new();
    for cell in sheet.rows.iter().flatten().flatten() {
        if let Cell::Text { text } = cell
            && !all.contains(&text.as_str())
        {
            all.push(text);
        }
    }
    all
}

pub fn xls(sheet: &Sheet) -> Vec<u8> {
    let strings = texts(sheet);
    let mut sst = u32::try_from(strings.len()).unwrap().to_le_bytes().to_vec();
    sst.extend(u32::try_from(strings.len()).unwrap().to_le_bytes());
    for s in &strings {
        // Compressed (one byte per character) strings: Latin-1, which holds the Danish letters.
        let latin1: Vec<u8> = s.chars().map(|c| u8::try_from(u32::from(c)).unwrap()).collect();
        sst.extend(u16::try_from(latin1.len()).unwrap().to_le_bytes());
        sst.push(0);
        sst.extend(latin1);
    }
    let mut cells = Vec::new();
    for (r, row) in sheet.rows.iter().enumerate() {
        for (c, cell) in row.iter().enumerate() {
            let mut d = u16::try_from(r).unwrap().to_le_bytes().to_vec();
            d.extend(u16::try_from(c).unwrap().to_le_bytes());
            d.extend(0u16.to_le_bytes());
            match cell {
                Some(Cell::Text { text }) => {
                    let at = strings.iter().position(|s| *s == text).unwrap();
                    d.extend(u32::try_from(at).unwrap().to_le_bytes());
                    cells.extend(record(0x00FD, &d));
                }
                Some(Cell::Number { text }) => {
                    d.extend(text.parse::<f64>().unwrap().to_le_bytes());
                    cells.extend(record(0x0203, &d));
                }
                _ => {}
            }
        }
    }
    let name = sheet.name.as_bytes();
    let globals_len = bof(5).len() + 4 + 6 + 2 + name.len() + record(0x00FC, &sst).len() + 4;
    let mut body = bof(0x10);
    body.extend(cells);
    body.extend(record(0x000A, &[]));
    let mut stream = bof(5);
    let mut d = u32::try_from(globals_len).unwrap().to_le_bytes().to_vec();
    d.extend([0, 0, u8::try_from(name.len()).unwrap(), 0]);
    d.extend(name);
    stream.extend(record(0x0085, &d));
    stream.extend(record(0x00FC, &sst));
    stream.extend(record(0x000A, &[]));
    assert_eq!(stream.len(), globals_len);
    stream.extend(body);
    let mut file = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
    file.create_stream("Workbook").unwrap().write_all(&stream).unwrap();
    file.flush().unwrap();
    file.into_inner().into_inner()
}

fn xlsb_record(typ: u16, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    if typ < 0x80 {
        out.push(u8::try_from(typ).unwrap());
    } else {
        out.push(u8::try_from(typ & 0x7F).unwrap() | 0x80);
        out.push(u8::try_from(typ >> 7).unwrap());
    }
    let mut len = data.len();
    loop {
        let low = u8::try_from(len & 0x7F).unwrap();
        len >>= 7;
        if len == 0 {
            out.push(low);
            break;
        }
        out.push(low | 0x80);
    }
    out.extend(data);
    out
}

fn wide(s: &str) -> Vec<u8> {
    let units: Vec<u16> = s.encode_utf16().collect();
    let mut out = u32::try_from(units.len()).unwrap().to_le_bytes().to_vec();
    out.extend(units.iter().flat_map(|u| u.to_le_bytes()));
    out
}

pub fn xlsb(sheet: &Sheet) -> Vec<u8> {
    let strings = texts(sheet);
    let mut bundle = 0u32.to_le_bytes().to_vec();
    bundle.extend(1u32.to_le_bytes());
    bundle.extend(wide("rId1"));
    bundle.extend(wide(&sheet.name));
    let mut workbook = xlsb_record(0x009C, &bundle);
    workbook.extend(xlsb_record(0x0090, &[]));
    workbook.extend(xlsb_record(0x009D, &[0; 4]));
    let rels = r#"<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.bin"/></Relationships>"#;
    let count = u32::try_from(strings.len()).unwrap().to_le_bytes();
    let mut sst = count.to_vec();
    sst.extend(count);
    let mut shared = xlsb_record(0x009F, &sst);
    for s in &strings {
        let mut item = vec![0];
        item.extend(wide(s));
        shared.extend(xlsb_record(0x0013, &item));
    }
    let mut ws = xlsb_record(0x0094, &[0; 16]);
    ws.extend(xlsb_record(0x0091, &[]));
    for (r, row) in sheet.rows.iter().enumerate() {
        ws.extend(xlsb_record(0x0000, &u32::try_from(r).unwrap().to_le_bytes()));
        for (c, cell) in row.iter().enumerate() {
            let mut d = u32::try_from(c).unwrap().to_le_bytes().to_vec();
            d.extend([0; 4]);
            match cell {
                Some(Cell::Text { text }) => {
                    let at = strings.iter().position(|s| *s == text).unwrap();
                    d.extend(u32::try_from(at).unwrap().to_le_bytes());
                    ws.extend(xlsb_record(0x0007, &d));
                }
                Some(Cell::Number { text }) => {
                    d.extend(text.parse::<f64>().unwrap().to_le_bytes());
                    ws.extend(xlsb_record(0x0005, &d));
                }
                _ => {}
            }
        }
    }
    ws.extend(xlsb_record(0x0092, &[]));
    zip_file(&[
        ("xl/workbook.bin", &workbook),
        ("xl/_rels/workbook.bin.rels", rels.as_bytes()),
        ("xl/sharedStrings.bin", &shared),
        ("xl/worksheets/sheet1.bin", &ws),
    ])
}

/// An Office file encrypted as a whole: a compound file with `EncryptionInfo` and `EncryptedPackage`.
pub fn encrypted_package() -> Vec<u8> {
    let mut file = cfb::CompoundFile::create(Cursor::new(Vec::new())).unwrap();
    file.create_stream("EncryptionInfo")
        .unwrap()
        .write_all(&[0; 64])
        .unwrap();
    file.create_stream("EncryptedPackage")
        .unwrap()
        .write_all(&[0; 64])
        .unwrap();
    file.flush().unwrap();
    file.into_inner().into_inner()
}

/// A zip whose entry is flagged as encrypted (bit 0 of its flags, in the central directory).
pub fn encrypted_entry() -> Vec<u8> {
    let mut file = zip_file(&[("xl/workbook.xml", b"<workbook/>")]);
    let at = file.windows(4).position(|w| w == [0x50, 0x4b, 0x01, 0x02]).unwrap();
    file[at + 8] |= 1;
    file
}
