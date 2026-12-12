//! What calamine will allocate, and how long it will work, to open an Excel 97–2003 workbook (`.xls`), worked
//! out from its records before calamine reads it.
//!
//! calamine 0.39 reads an `.xls` file whole when it opens it, every sheet at once (`Xls::new`):
//!
//! - each sheet's cells into a dense range from its first to its last cell, and its formulas into a second
//!   one. A cell's row and column are 16-bit, so two cells far apart make a range of up to 100 million cells
//!   (calamine's own cap), about 3 GB, from a file of a few hundred bytes;
//! - a shared string is copied into every cell that shows it;
//! - a text cell's buffer is as long as the length its record declares (up to 65,535), whatever the record
//!   holds, so a 9-byte record can keep 64 KB;
//! - every formula is decoded into text, a shared formula once per cell that uses it. A token can become much
//!   more text than its bytes: a 5-byte name reference is up to 255 characters. Some tokens rewrite the text
//!   so far, which takes time that grows with the square of the formula's length (`xls_formula.rs`);
//! - every defined name (`Lbl`) gets its sheet's name, up to 1,530 bytes, in front of its formula;
//! - every ExternSheet entry and every cell format (XF) goes into a growing list: a 20 MB file of them is
//!   tens of megabytes more;
//! - a shared formula's range is indexed by column: a 13-byte record can add 64 index entries;
//! - merged ranges, and a reservation of up to 8,192 cells for each sheet's `Dimensions` record.
//!
//! So this module reads the workbook stream's records the way calamine 0.39's `parse_workbook` does (the same
//! record iteration, continuation records, sheet offsets, nested substreams, and shared string layout), and
//! adds up an upper bound of each of those, a growing `Vec` counted at three times its contents. calamine
//! decodes text with `encoding_rs`'s `decode`, which sniffs a byte order mark, and under a code page other than
//! UTF-16 it pads each byte of a compressed string with a NUL first: so text is counted at [`PER_BYTE`] bytes
//! for each byte it is decoded from, and a name of `n` characters at [`PER_CHARACTER`] times `n`. Formula text
//! is counted at [`formula_expansion`] bytes per record byte, which no token exceeds. Before calamine sees the
//! file, it is refused if:
//!
//! - that total is above [`limits::MEMORY_BYTES`];
//! - its formulas would make calamine move more than [`FORMULA_MOVES`] bytes of text, or one of them has more
//!   than [`MAX_SPACE_TOKENS`](crate::xls_formula::MAX_SPACE_TOKENS) space attributes;
//! - a record is longer than BIFF8's [`MAX_RECORD`], or more than [`MAX_CONTINUES`] CONTINUE records follow
//!   one record (or the shared string tables, together);
//! - the sheets' records, walked from each sheet's offset, come to more than [`MAX_WALK`] bytes: calamine
//!   walks a sheet once for each sheet record that points at it;
//! - or the walk can't follow its records.
//!
//! The walk mirrors calamine 0.39 (the workspace pins it exactly); a calamine upgrade must re-check it.

use std::io::{Cursor, Read};
use std::mem::size_of;

use crate::error::{Limit, ReadError, limits, within_memory};
use crate::xls_formula::{self, Context};

/// Bytes of decoded text for each byte it is decoded from: a code page's character is up to 3 UTF-8 bytes,
/// and calamine pads a compressed string's bytes with NULs under a code page other than UTF-16; behind a UTF-8
/// byte order mark, each byte that isn't UTF-8 becomes a 3-byte replacement character.
const PER_BYTE: u64 = 4;
/// Bytes of a decoded sheet or defined name for each of its characters: two bytes each, at up to 3 bytes a
/// byte.
const PER_CHARACTER: u64 = 6;

/// Bytes of formula text per byte of formula record, at the least: a space attribute (4 bytes) becomes up to
/// 255 spaces, a number (9 bytes) up to 327 digits, a name reference (5 bytes) a name of up to 130 characters,
/// a 3D reference (7 bytes) a sheet name of up to 180 characters, quoted, and a cell.
pub(crate) const FORMULA_EXPANSION: u64 = 160;

/// Bytes of formula text per byte of formula record in a workbook: [`FORMULA_EXPANSION`], or more where a
/// name reference (5 bytes) or a 3D reference (7 bytes) can become more, given the workbook's longest name and
/// its longest sheet name as a formula quotes it.
fn formula_expansion(longest_name: u64, quoted_sheet: u64) -> u64 {
    // A token's text, and the comma after it.
    let name = longest_name.saturating_add(1).div_ceil(5);
    let sheet = quoted_sheet.saturating_add(1 + 10 + 1).div_ceil(7);
    FORMULA_EXPANSION.max(name).max(sheet)
}

/// BIFF8's largest record body ([MS-XLS] 2.1.4). calamine accepts up to 65,535 bytes, and the formula and
/// string costs below are per record byte.
pub(crate) const MAX_RECORD: usize = 8224;

/// CONTINUE records after any one record, and after the SST records together. calamine takes them off the
/// front of a list one at a time, so a record's CONTINUE records cost the square of their number (200,000
/// empty ones, 800 KB, ran for a minute). A full 20 MB shared string table needs some 2,550.
pub(crate) const MAX_CONTINUES: usize = 8192;

/// Bytes calamine may move while it decodes the formulas of one workbook (see `xls_formula.rs`): about a
/// second's work.
pub(crate) const FORMULA_MOVES: u64 = 4 << 30;

/// Bytes of sheet records calamine may walk, all sheets together. Each sheet's records lie between its offset
/// and its EOF, apart from the others', so a workbook's come to less than its stream; but sheet records can
/// point at the same offset, and 100 of them at one 19.6 MB sheet took 4.2 s.
pub(crate) const MAX_WALK: u64 = 2 * limits::FILE_BYTES;

fn bad(what: impl std::fmt::Display) -> ReadError {
    ReadError::Corrupt(format!("xls: {what}"))
}

fn u16_at(b: &[u8], o: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*b.get(o)?, *b.get(o.checked_add(1)?)?]))
}

fn u32_at(b: &[u8], o: usize) -> Option<u32> {
    Some(u32::from_le_bytes([
        *b.get(o)?,
        *b.get(o + 1)?,
        *b.get(o + 2)?,
        *b.get(o + 3)?,
    ]))
}

fn len64(n: usize) -> u64 {
    u64::try_from(n).unwrap_or(u64::MAX)
}

/// One record, with the CONTINUE records after it, as calamine's `RecordIter` yields it.
struct Record<'a> {
    typ: u16,
    data: &'a [u8],
    cont: Vec<&'a [u8]>,
}

struct Records<'a> {
    stream: &'a [u8],
}

impl<'a> Iterator for Records<'a> {
    type Item = Result<Record<'a>, ReadError>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.stream.len() < 4 {
            return if self.stream.is_empty() {
                None
            } else {
                Some(Err(bad("a record cut short")))
            };
        }
        let typ = u16_at(self.stream, 0)?;
        let len = usize::from(u16_at(self.stream, 2)?);
        if len > MAX_RECORD {
            return Some(Err(bad("a record longer than BIFF8 allows")));
        }
        let Some(data) = self.stream.get(4..4 + len) else {
            return Some(Err(bad("a record cut short")));
        };
        self.stream = self.stream.get(4 + len..).unwrap_or(&[]);
        let mut cont = Vec::new();
        while self.stream.len() > 4 && u16_at(self.stream, 0) == Some(0x003C) {
            let len = usize::from(u16_at(self.stream, 2)?);
            if len > MAX_RECORD {
                return Some(Err(bad("a record longer than BIFF8 allows")));
            }
            if cont.len() == MAX_CONTINUES {
                return Some(Err(bad("a record with too many CONTINUE records")));
            }
            let Some(part) = self.stream.get(4..4 + len) else {
                return Some(Err(bad("a record cut short")));
            };
            cont.push(part);
            self.stream = self.stream.get(4 + len..).unwrap_or(&[]);
        }
        Some(Ok(Record { typ, data, cont }))
    }
}

/// calamine's `Record` cursor over a record and its continuations.
struct Cursor2<'a> {
    data: &'a [u8],
    cont: std::vec::IntoIter<&'a [u8]>,
}

impl<'a> Cursor2<'a> {
    fn next_part(&mut self) -> bool {
        match self.cont.next() {
            Some(part) => {
                self.data = part;
                true
            }
            None => false,
        }
    }

    fn skip(&mut self, mut len: u64) -> Result<(), ReadError> {
        while len > 0 {
            if self.data.is_empty() && !self.next_part() {
                return Err(bad("a shared string cut short"));
            }
            let n = len.min(len64(self.data.len()));
            self.data = self.data.get(usize::try_from(n).unwrap_or(usize::MAX)..).unwrap_or(&[]);
            len -= n;
        }
        Ok(())
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8], ReadError> {
        let (head, rest) = self
            .data
            .split_at_checked(n)
            .ok_or_else(|| bad("a shared string cut short"))?;
        self.data = rest;
        Ok(head)
    }
}

/// The UTF-8 bytes each shared string can take, in order: `parse_sst` and `read_rich_extended_string`.
fn shared_strings(record: Record<'_>) -> Result<Vec<u64>, ReadError> {
    let mut r = Cursor2 {
        data: record.data.get(8..).ok_or_else(|| bad("a short SST"))?,
        cont: record.cont.into_iter(),
    };
    let mut out = Vec::new();
    while !r.data.is_empty() || r.next_part() {
        if r.data.is_empty() {
            out.push(0);
            continue;
        }
        let head = r.take(3)?;
        let cch = u64::from(u16_at(head, 0).unwrap_or(0));
        let flags = head.get(2).copied().unwrap_or(0);
        let mut runs: u64 = 0;
        let mut ext: u64 = 0;
        if flags & 0x8 != 0 {
            runs = u64::from(u16_at(r.take(2)?, 0).unwrap_or(0));
        }
        if flags & 0x4 != 0 {
            let raw = u32_at(r.take(4)?, 0).unwrap_or(0);
            // calamine reads it as an i32 and casts it to usize: a negative size is a huge skip that fails.
            ext = if raw & 0x8000_0000 != 0 {
                u64::MAX
            } else {
                u64::from(raw)
            };
        }
        // read_dbcs: characters of one or two bytes, a continuation restarting with its own flags byte.
        let mut left = cch;
        let mut wide = flags & 0x1 != 0;
        let mut consumed: u64 = 0;
        while left > 0 {
            let per = if wide { 2 } else { 1 };
            let chars = left.min(len64(r.data.len()) / per);
            r.data = r
                .data
                .get(usize::try_from(chars * per).unwrap_or(usize::MAX)..)
                .unwrap_or(&[]);
            consumed += chars * per;
            left -= chars;
            if left > 0 {
                if !r.next_part() {
                    return Err(bad("a shared string cut short"));
                }
                let flag = r.take(1)?;
                wide = flag.first().is_some_and(|f| f & 0x1 != 0);
            }
        }
        r.skip(runs * 4)?;
        r.skip(ext)?;
        out.push(consumed.saturating_mul(PER_BYTE).max(cch));
    }
    Ok(out)
}

#[derive(Default)]
struct Bounds {
    min_row: u64,
    max_row: u64,
    min_col: u64,
    max_col: u64,
    any: bool,
}

impl Bounds {
    fn add(&mut self, row: u16, col: u16) {
        let (row, col) = (u64::from(row), u64::from(col));
        if self.any {
            self.min_row = self.min_row.min(row);
            self.max_row = self.max_row.max(row);
            self.min_col = self.min_col.min(col);
            self.max_col = self.max_col.max(col);
        } else {
            *self = Bounds {
                min_row: row,
                max_row: row,
                min_col: col,
                max_col: col,
                any: true,
            };
        }
    }

    fn area(&self) -> u64 {
        if self.any {
            (self.max_row - self.min_row + 1).saturating_mul(self.max_col - self.min_col + 1)
        } else {
            0
        }
    }
}

/// A `Vec` that grows by doubling holds, while it moves, its old buffer and the new one twice as large: up to
/// three times what it ends with.
const GROWTH: u64 = 3;

/// The allocator's own bytes for one small allocation, at most: its rounding to a size class, and its records.
const ALLOCATION: u64 = 16;

/// calamine's `Xti`, an ExternSheet entry: three 16-bit fields.
const XTI: u64 = 6;
/// A cell format: its format id (16 bits) in a growing list, then calamine's `CellFormat` (a byte).
const XF: u64 = 2 * GROWTH + 1;

/// What calamine keeps of one sheet.
struct SheetCost {
    /// Bytes kept from the sheet's first record to the workbook's end.
    kept: u64,
    /// Bytes of its value range, which reading the sheet copies once more.
    range: u64,
    /// Bytes moved while its formulas are decoded.
    moves: u64,
    /// Bytes of records walked, from the sheet's offset to its EOF.
    walked: u64,
}

/// What calamine keeps of one sheet, in bytes.
fn sheet(stream: &[u8], strings: &[u64], cx: &Context<'_>, expansion: u64) -> Result<SheetCost, ReadError> {
    let data_slot = len64(size_of::<calamine::Data>());
    let cell_slot = len64(size_of::<calamine::Cell<calamine::Data>>());
    let formula_slot = len64(size_of::<calamine::Cell<String>>());
    let dimension_slot = len64(size_of::<calamine::Dimensions>());
    // A ShrFmla or Array record: its range and its bytes; and the index's entry for each column it covers.
    let shared_slot = dimension_slot + len64(size_of::<Vec<u8>>());
    let index_slot = len64(size_of::<(u32, u32, usize)>());
    let mut cells = Bounds::default();
    let mut formulas = Bounds::default();
    let mut cell_count: u64 = 0;
    let mut formula_count: u64 = 0;
    let mut text: u64 = 0;
    let mut formula_text: u64 = 0;
    let mut shared_cells: u64 = 0;
    let mut shared_largest: u64 = 0;
    let mut shared_bytes: u64 = 0;
    let mut shared_index: u64 = 0;
    let mut shared_moves: u64 = 0;
    let mut moves: u64 = 0;
    let mut merged: u64 = 0;
    let mut reserved: u64 = 0;
    let mut formula_pos: (u16, u16) = (0, 0);
    let mut seen_bof = false;
    let mut depth: u64 = 0;
    let mut records = Records { stream };
    for record in records.by_ref() {
        let r = record?;
        if depth > 0 {
            match r.typ {
                0x0809 => depth += 1,
                0x000A => depth -= 1,
                _ => {}
            }
            continue;
        }
        let d = r.data;
        let pos = || Some((u16_at(d, 0)?, u16_at(d, 2)?));
        let mut cell = |p: Option<(u16, u16)>, bytes: u64| {
            if let Some((row, col)) = p {
                cells.add(row, col);
                cell_count += 1;
                text = text.saturating_add(bytes);
            }
        };
        match r.typ {
            0x0809 => {
                if seen_bof {
                    depth += 1;
                } else {
                    seen_bof = true;
                }
            }
            // Dimensions: calamine reserves up to 8,192 cells for the sheet.
            0x0200 => reserved = reserved.saturating_add(8192),
            // Number, BoolErr, Rk.
            0x0203 | 0x0205 | 0x027E => cell(pos(), 0),
            // Label and RString: the buffer is as long as the declared length, or the decoded text.
            0x0204 | 0x00D6 => {
                let declared = u64::from(u16_at(d, 6).unwrap_or(0));
                cell(pos(), declared.max(len64(d.len()).saturating_mul(PER_BYTE)));
            }
            // LabelSst: the shared string, copied.
            0x00FD => {
                let index = u32_at(d, 6).and_then(|i| usize::try_from(i).ok());
                if let Some(bytes) = index.and_then(|i| strings.get(i)) {
                    cell(pos(), *bytes);
                }
            }
            // MulRk: one cell per column from the first to the last.
            0x00BD => {
                if let (Some(row), Some(first), Some(last)) = (
                    u16_at(d, 0),
                    u16_at(d, 2),
                    d.len().checked_sub(2).and_then(|at| u16_at(d, at)),
                ) && last >= first
                {
                    cells.add(row, first);
                    cells.add(row, last);
                    cell_count += u64::from(last - first) + 1;
                }
            }
            // MergeCells: the ranges its count declares, as far as the record holds them.
            0x00E5 => {
                let declared = u64::from(u16_at(d, 0).unwrap_or(0));
                merged = merged.saturating_add(declared.min(len64(d.len()) / 8 + 1));
            }
            // String: a formula's text result, in the formula's cell.
            0x0207 => {
                let declared = u64::from(u16_at(d, 0).unwrap_or(0));
                cell(Some(formula_pos), declared.max(len64(d.len()).saturating_mul(PER_BYTE)));
            }
            // Formula: a value (counted as a cell), and the formula decoded to text.
            0x0006 => {
                if let Some(p) = pos() {
                    formula_pos = p;
                    cell(Some(p), 0);
                    formulas.add(p.0, p.1);
                    formula_count += 1;
                    let rgce = d.get(20..).unwrap_or(&[]);
                    let shared = u16_at(rgce, 0)
                        .is_some_and(|cce| cce > 0 && rgce.len() >= 2 + usize::from(cce) && rgce.get(2) == Some(&0x01));
                    if shared {
                        shared_cells += 1;
                    } else {
                        formula_text = formula_text.saturating_add(len64(d.len()).saturating_mul(expansion));
                        moves = moves.saturating_add(xls_formula::cost(rgce, cx)?.moves);
                    }
                }
            }
            // ShrFmla and Array: kept as bytes, decoded once per cell that uses them, and indexed by column
            // (each column of a range narrower than 64 columns, or the range once).
            0x04BC | 0x0221 => {
                let offset = if r.typ == 0x04BC { 8 } else { 12 };
                if d.len() >= 6 && d.len() > offset {
                    shared_largest = shared_largest.max(len64(d.len()));
                    shared_bytes = shared_bytes.saturating_add(len64(d.len()));
                    let first = d.get(4).copied().unwrap_or(0);
                    let last = d.get(5).copied().unwrap_or(0);
                    let width = u64::from(last.saturating_sub(first));
                    let entries = if width >= 64 { 2 } else { width + 1 };
                    shared_index = shared_index
                        .saturating_add(shared_slot)
                        .saturating_add(entries.saturating_mul(index_slot));
                    let formula = d.get(offset..).unwrap_or(&[]);
                    shared_moves = shared_moves.max(xls_formula::cost(formula, cx)?.moves);
                }
            }
            0x000A => break,
            _ => {}
        }
    }
    formula_text = formula_text
        .saturating_add(shared_cells.saturating_mul(shared_largest).saturating_mul(expansion))
        .saturating_add(shared_bytes);
    moves = moves.saturating_add(shared_cells.saturating_mul(shared_moves));
    let range = cells.area().saturating_mul(data_slot).saturating_add(text);
    let kept = range
        // A reservation is exact; the cells pushed past it grow the buffer.
        .saturating_add(
            cell_count
                .saturating_mul(GROWTH)
                .saturating_add(reserved)
                .saturating_mul(cell_slot),
        )
        .saturating_add(formulas.area().saturating_mul(len64(size_of::<String>())))
        .saturating_add(formula_count.saturating_mul(formula_slot).saturating_mul(GROWTH))
        .saturating_add(formula_text.saturating_mul(2))
        .saturating_add(shared_index.saturating_mul(GROWTH))
        // The column index's map: one entry for each of up to 256 columns.
        .saturating_add(if shared_index > 0 { 256 * 64 } else { 0 })
        .saturating_add(merged.saturating_mul(dimension_slot).saturating_mul(GROWTH));
    let walked = len64(stream.len() - records.stream.len());
    Ok(SheetCost {
        kept,
        range,
        moves,
        walked,
    })
}

/// Opens the compound file, reads its workbook stream within the file's limit, and refuses the file if
/// calamine would need more than [`limits::MEMORY_BYTES`] to open it.
pub(crate) fn scan(bytes: &[u8]) -> Result<(), ReadError> {
    let mut file = cfb::CompoundFile::open(Cursor::new(bytes)).map_err(bad)?;
    if file.is_stream("EncryptedPackage") || file.is_stream("/EncryptedPackage") {
        return Err(ReadError::Encrypted);
    }
    let stream = file
        .open_stream("Workbook")
        .or_else(|_| file.open_stream("Book"))
        .map_err(bad)?;
    let mut workbook = Vec::new();
    stream
        .take(limits::FILE_BYTES + 1)
        .read_to_end(&mut workbook)
        .map_err(bad)?;
    if len64(workbook.len()) > limits::FILE_BYTES {
        return Err(bad("a workbook stream longer than the file"));
    }
    within_memory(estimate(&workbook)?)
}

/// An upper bound, in bytes, on what calamine keeps while it opens the workbook stream. Refuses a workbook whose
/// formulas would take calamine too long to decode.
pub(crate) fn estimate(workbook: &[u8]) -> Result<u64, ReadError> {
    let string_slot = len64(size_of::<String>());
    let mut positions = Vec::new();
    let mut strings: Vec<u64> = Vec::new();
    let mut strings_total: u64 = 0;
    let mut sst_continues: usize = 0;
    let mut biff8 = true;
    let mut longest_sheet_name: u64 = 0;
    let mut names: Vec<u64> = Vec::new();
    let mut names_total: u64 = 0;
    let mut lists: u64 = 0;
    for record in (Records { stream: workbook }) {
        let r = record?;
        match r.typ {
            0x002F if u16_at(r.data, 0).is_some_and(|t| t != 0) => return Err(ReadError::Encrypted),
            // BOF: the BIFF version, as calamine's parse_bof tells it; it changes how formulas are read.
            0x0809 => {
                let version = u16_at(r.data, 0).unwrap_or(0);
                let kind = u16_at(r.data, 2).unwrap_or(0);
                biff8 = !matches!(version, 0x0200 | 0x0002 | 0x0007 | 0x0300 | 0x0400 | 0x0500)
                    && !(version == 0 && kind == 0x1000);
            }
            0x0085 => {
                positions.push(u32_at(r.data, 0).ok_or_else(|| bad("a short sheet record"))?);
                if len64(positions.len()) > limits::SHEETS {
                    return Err(ReadError::TooLarge(Limit::Sheets));
                }
                // Up to 255 characters.
                let cch = u64::from(r.data.get(6).copied().unwrap_or(0));
                longest_sheet_name = longest_sheet_name.max(PER_CHARACTER * cch);
            }
            // Lbl: a defined name. Its name (up to 255 characters, decoded into a buffer reserved at its
            // length), its formula (a reference of up to 32 bytes, in a buffer of up to 64), and its slot in
            // calamine's list of `(name, (sheet, formula))`.
            0x0018 => {
                if r.data.len() < 14 {
                    return Err(bad("a short defined name"));
                }
                let cch = u64::from(r.data.get(3).copied().unwrap_or(0));
                names.push(PER_CHARACTER * cch);
                names_total = names_total
                    .saturating_add((PER_CHARACTER + 1) * cch)
                    .saturating_add(64)
                    .saturating_add(len64(size_of::<(String, (Option<usize>, String))>()) * GROWTH)
                    .saturating_add(3 * ALLOCATION);
            }
            // ExternSheet: the entries the record holds, up to the count it states.
            0x0017 => {
                let count = u64::from(u16_at(r.data, 0).ok_or_else(|| bad("a short ExternSheet"))?);
                let held = len64(r.data.len().saturating_sub(2) / 6);
                lists = lists.saturating_add(count.min(held).saturating_mul(XTI * GROWTH));
            }
            0x00E0 => {
                if r.data.len() < 4 {
                    return Err(bad("a short XF record"));
                }
                lists = lists.saturating_add(XF);
            }
            0x00FC => {
                sst_continues += r.cont.len();
                if sst_continues > MAX_CONTINUES {
                    return Err(bad("shared strings with too many CONTINUE records"));
                }
                strings = shared_strings(r)?;
                // Each table is read whole before the one before it is dropped.
                strings_total = strings_total
                    .saturating_add(strings.iter().fold(0u64, |sum, s| sum.saturating_add(*s)))
                    .saturating_add(len64(strings.len()).saturating_mul(string_slot * GROWTH));
            }
            0x000A => break,
            _ => {}
        }
    }
    // The defined names' formulas get their sheet's name in front: `format!("{sheet}!{formula}")`, in a buffer
    // that grows by doubling from nothing.
    names_total = names_total
        .saturating_add(len64(names.len()).saturating_mul(2u64.saturating_mul(longest_sheet_name.saturating_add(33))));
    let cx = Context {
        biff8,
        names: &names,
        // Quoted: an apostrophe on each side, and each apostrophe in it doubled. An apostrophe is one byte
        // decoded from at least one, so quoted the name is still up to 3 bytes a byte.
        sheet: longest_sheet_name + 2,
    };
    let expansion = formula_expansion(names.iter().copied().max().unwrap_or(0), cx.sheet);
    let mut total = len64(workbook.len())
        .saturating_add(strings_total)
        .saturating_add(names_total)
        .saturating_add(lists);
    let mut largest_range: u64 = 0;
    let mut moves: u64 = 0;
    let mut walked: u64 = 0;
    for position in positions {
        let start = usize::try_from(position).map_err(|_| bad("a sheet outside the stream"))?;
        let stream = workbook.get(start..).ok_or_else(|| bad("a sheet outside the stream"))?;
        let cost = sheet(stream, &strings, &cx, expansion)?;
        total = total.saturating_add(cost.kept);
        largest_range = largest_range.max(cost.range);
        moves = moves.saturating_add(cost.moves);
        walked = walked.saturating_add(cost.walked);
        if walked > MAX_WALK {
            return Err(bad("sheets that share their records, walked again for each"));
        }
    }
    if moves > FORMULA_MOVES {
        return Err(bad("formulas that would take too long to decode"));
    }
    Ok(total.saturating_add(largest_range))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(typ: u16, data: &[u8]) -> Vec<u8> {
        let mut out = typ.to_le_bytes().to_vec();
        out.extend(u16::try_from(data.len()).unwrap().to_le_bytes());
        out.extend(data);
        out
    }

    fn workbook(sheet: &[u8]) -> Vec<u8> {
        workbook_with(&[], sheet)
    }

    /// A workbook with more records in its globals, after its sheet record.
    fn workbook_with(more: &[u8], sheet: &[u8]) -> Vec<u8> {
        workbook_named(&[1, 0], more, sheet)
    }

    /// The same, with the sheet's name as its record holds it: its length, flags and characters.
    fn workbook_named(name: &[u8], more: &[u8], sheet: &[u8]) -> Vec<u8> {
        let mut globals = record(0x0809, &[0; 16]);
        let sheet_at = globals.len() + 4 + 6 + name.len() + more.len() + 4;
        let mut bound = u32::try_from(sheet_at).unwrap().to_le_bytes().to_vec();
        // Visible, a worksheet.
        bound.extend([0, 0]);
        bound.extend(name);
        globals.extend(record(0x0085, &bound));
        globals.extend(more);
        globals.extend(record(0x000A, &[]));
        globals.extend(record(0x0809, &[0; 16]));
        globals.extend(sheet);
        globals.extend(record(0x000A, &[]));
        globals
    }

    fn number(row: u16, col: u16) -> Vec<u8> {
        let mut d = row.to_le_bytes().to_vec();
        d.extend(col.to_le_bytes());
        d.extend([0; 10]);
        record(0x0203, &d)
    }

    #[test]
    fn a_few_cells_cost_little() {
        let mut cells = number(0, 0);
        cells.extend(number(40, 20));
        assert!(estimate(&workbook(&cells)).unwrap() < 100_000);
    }

    #[test]
    fn two_cells_far_apart_cost_the_range_between_them() {
        let mut cells = number(0, 0);
        cells.extend(number(65_535, 16_000));
        assert!(estimate(&workbook(&cells)).unwrap() > limits::MEMORY_BYTES);
    }

    #[test]
    fn reservations_and_merged_ranges_are_counted() {
        let plain = estimate(&workbook(&number(0, 0))).unwrap();
        // Dimensions: calamine reserves up to 8,192 cells.
        let mut cells = record(0x0200, &[0; 14]);
        cells.extend(number(0, 0));
        assert!(estimate(&workbook(&cells)).unwrap() >= plain + 8192 * 32);
        // MergeCells: 1,000 ranges of 16 bytes.
        let mut merged = 1000u16.to_le_bytes().to_vec();
        merged.extend([0u8; 8000]);
        let mut cells = record(0x00E5, &merged);
        cells.extend(number(0, 0));
        assert!(estimate(&workbook(&cells)).unwrap() >= plain + 1000 * 16);
    }

    #[test]
    fn extern_sheets_and_cell_formats_are_counted() {
        let plain = estimate(&workbook(&number(0, 0))).unwrap();
        // 1,000 ExternSheet records of 1,370 entries: calamine keeps each entry, 6 bytes, in a growing list.
        let mut entries = 1370u16.to_le_bytes().to_vec();
        entries.extend([0; 6 * 1370]);
        let externs: Vec<u8> = std::iter::repeat_n(record(0x0017, &entries), 1000).flatten().collect();
        let cost = estimate(&workbook_with(&externs, &number(0, 0))).unwrap();
        assert!(
            cost >= plain + len64(externs.len()) + 1000 * 1370 * 6 * GROWTH,
            "{cost} {plain}"
        );
        // A million XF records: each a format id in a growing list, then a cell format.
        let xfs: Vec<u8> = std::iter::repeat_n(record(0x00E0, &[0; 4]), 1_000_000)
            .flatten()
            .collect();
        let cost = estimate(&workbook_with(&xfs, &number(0, 0))).unwrap();
        assert!(cost >= plain + len64(xfs.len()) + 1_000_000 * 7, "{cost} {plain}");
    }

    /// A Formula record whose tokens are those given.
    fn formula(tokens: &[u8]) -> Vec<u8> {
        let mut d = vec![0; 20];
        d.extend(u16::try_from(tokens.len()).unwrap().to_le_bytes());
        d.extend(tokens);
        record(0x0006, &d)
    }

    #[test]
    fn text_is_counted_at_four_bytes_for_each_byte_it_is_decoded_from() {
        // Under a code page other than UTF-16, calamine pads each byte of a compressed string with a NUL and
        // decodes the pair: up to 3 bytes and the NUL.
        let plain = estimate(&workbook(&number(0, 0))).unwrap();
        let mut label = vec![0; 6];
        label.extend(8000u16.to_le_bytes());
        label.push(0);
        label.extend([0x80; 8000]);
        let labels: Vec<u8> = std::iter::repeat_n(record(0x0204, &label), 1000).flatten().collect();
        // The sheet's text is kept, and copied once more when the sheet is read.
        let cost = estimate(&workbook(&labels)).unwrap();
        assert!(
            cost >= plain + len64(labels.len()) + 2 * 1000 * 4 * 8000,
            "{cost} {plain}"
        );
        // A shared string, copied into 1,000 cells.
        let mut sst = 1u32.to_le_bytes().to_vec();
        sst.extend(1u32.to_le_bytes());
        sst.extend(8000u16.to_le_bytes());
        sst.push(0);
        sst.extend([0x80; 8000]);
        let mut cell = vec![0; 6];
        cell.extend(0u32.to_le_bytes());
        let cells: Vec<u8> = (0..1000u16)
            .flat_map(|row| {
                let mut c = cell.clone();
                c[..2].copy_from_slice(&row.to_le_bytes());
                record(0x00FD, &c)
            })
            .collect();
        let cost = estimate(&workbook_with(&record(0x00FC, &sst), &cells)).unwrap();
        assert!(cost >= plain + (1 + 2 * 1000) * 4 * 8000, "{cost} {plain}");
    }

    #[test]
    fn names_are_counted_at_six_bytes_a_character_in_the_formulas_that_use_them() {
        // A defined name of 255 two-byte characters behind a UTF-8 byte order mark: calamine decodes the
        // bytes as UTF-8, each one that isn't to a 3-byte replacement character.
        let mut lbl = vec![0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0xEF, 0xBB, 0xBF];
        lbl.extend([0xFF; 510 - 3]);
        let names = record(0x0018, &lbl);
        // 10 formulas of 1,600 references to it.
        let refs: Vec<u8> = std::iter::repeat_n([0x23, 1, 0, 0, 0], 1600).flatten().collect();
        let cells: Vec<u8> = std::iter::repeat_n(formula(&refs), 10).flatten().collect();
        let cost = estimate(&workbook_with(&names, &cells)).unwrap();
        assert!(cost >= 10 * 1600 * 1530 * 2, "{cost}");
        // A sheet name of the same kind, in 10 formulas of 1,100 3D references.
        let mut name = vec![255, 1, 0xEF, 0xBB, 0xBF];
        name.extend([0xFF; 510 - 3]);
        let externs = record(0x0017, &[1, 0, 0, 0, 0, 0, 0, 0]);
        let refs: Vec<u8> = std::iter::repeat_n([0x3A, 0, 0, 0, 0, 0, 0], 1100).flatten().collect();
        let cells: Vec<u8> = std::iter::repeat_n(formula(&refs), 10).flatten().collect();
        let cost = estimate(&workbook_named(&name, &externs, &cells)).unwrap();
        assert!(cost >= 10 * 1100 * 1530 * 2, "{cost}");
    }

    #[test]
    fn sheets_that_share_their_records_are_walked_within_a_budget() {
        // 30 sheet records that point at one sheet of 2 MB of records: calamine walks it 30 times.
        let mut globals = record(0x0809, &[0; 16]);
        let sheet_at = globals.len() + 30 * (4 + 8) + 4;
        let mut bound = u32::try_from(sheet_at).unwrap().to_le_bytes().to_vec();
        bound.extend([0, 0, 1, 0]);
        for _ in 0..30 {
            globals.extend(record(0x0085, &bound));
        }
        globals.extend(record(0x000A, &[]));
        globals.extend(record(0x0809, &[0; 16]));
        globals.extend(std::iter::repeat_n(record(0x0867, &[]), 500_000).flatten());
        globals.extend(record(0x000A, &[]));
        assert!(estimate(&globals).is_err());
        // One sheet of the same records is walked once.
        assert!(
            estimate(&workbook(
                &std::iter::repeat_n(record(0x0867, &[]), 500_000)
                    .flatten()
                    .collect::<Vec<u8>>()
            ))
            .is_ok()
        );
    }

    #[test]
    fn a_short_label_that_declares_a_long_text_costs_the_declared_length() {
        let mut label = vec![0, 0, 0, 0, 0, 0];
        label.extend(65_535u16.to_le_bytes());
        label.push(0);
        let one = record(0x0204, &label);
        let cells: Vec<u8> = std::iter::repeat_n(one, 5000).flatten().collect();
        assert!(estimate(&workbook(&cells)).unwrap() > 300_000_000);
    }
}
