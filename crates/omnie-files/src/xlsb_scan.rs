//! What calamine will allocate, and how long it will work, to open an `.xlsb` workbook, estimated from its
//! parts before calamine reads them.
//!
//! calamine 0.39 streams a worksheet's cells, but reads the rest of the workbook whole when it opens it
//! (`Xlsb::new`): the shared strings, the number formats and cell styles, the workbook's relationships, its
//! sheets, its extern sheets and its defined names. Its record reader keeps one buffer per part that never
//! shrinks, and several of its readers read from the whole buffer rather than the current record:
//!
//! - a shared string (`BrtSSTItem`) shorter than the string it claims reads the rest from bytes the previous,
//!   longer record left behind: a 14 KB file of 400 two-byte records, each repeating a 1.5-million-character
//!   string, used 1.7 GB. A number format (`BrtFmt`) is read the same way;
//! - an extern sheet list (`BrtExternSheet`) is cut from the whole buffer, and each entry is a copy of a
//!   sheet's name: one 1-million-character name and 2,000 entries used 1.95 GB;
//! - each sheet's path is its relationship's target, copied once per sheet: one 1 MB target and 400 sheets
//!   used 412 MB before the sheet limit could be checked;
//! - each defined name's formula is decoded to text, with extern sheets' and other names' text in it, and
//!   tokens that rewrite the text so far (one formula of 300,000 parentheses took 3.4 s). A formula nested in
//!   a formula is decoded by a recursive call, so deep nesting would overflow the stack.
//! - a record's declared length (up to 2²⁸ − 1 bytes) is allocated, and zeroed, before calamine finds that
//!   the part is shorter.
//!
//! So this module reads those parts as calamine does, with a copy of its buffer, and refuses before calamine
//! sees the file: a string or number format record that claims more than its own length, a record longer than
//! the rest of its part, more than [`limits::SHEETS`] sheets, a formula nested more than [`MAX_DEPTH`] deep,
//! formulas that would make calamine move more than [`FORMULA_MOVES`] bytes, and an estimate above
//! [`limits::MEMORY_BYTES`] of what calamine keeps (a growing list counted at three times its contents, and
//! decoded text at 3 bytes for each byte it is decoded from: behind a UTF-8 byte order mark, calamine decodes
//! a string as UTF-8). Text the walk looks up, a sheet's relationship id, is decoded the way calamine decodes
//! it. Where calamine would fail, the walk refuses the file rather than stop counting: a walk that stopped
//! where it merely thought calamine would let through whatever came after.
//!
//! The worksheets are read later, one record at a time, and are not scanned here: a worksheet record that
//! declares more than its part holds still makes calamine allocate up to 256 MiB, once, before it fails.
//!
//! The walk mirrors calamine 0.39 (the workspace pins it exactly); a calamine upgrade must re-check it. It
//! refuses the patterns above; it is not a hard bound (see the `workbook` module).

use std::collections::HashMap;
use std::mem::size_of;

use quick_xml::events::Event;

use crate::error::{Limit, ReadError, limits, within_memory};
use crate::xls_formula::Cost;
use crate::xls_scan::FORMULA_MOVES;
use crate::xml_attrs::{attrs, reader};
use crate::zip_scan::Parts;

/// A formula inside a formula, at most this deep. calamine decodes each level with a recursive call.
pub(crate) const MAX_DEPTH: u32 = 64;

/// A growing list holds up to three times its contents while it moves; a map entry about four.
const GROWTH: u64 = 3;
const MAP_ENTRY: u64 = 4;
/// Spare room in a decoded string, beyond what [`decoded`] counts.
const DECODED: u64 = 16;
/// The longest cell reference text (`$XFD$4294967296`), and an area's two.
const REF: u64 = 15;
const AREA: u64 = 2 * REF + 1;
/// calamine's function table (`FTAB_LEN`), and its longest name with its parentheses.
const FUNCTIONS: u16 = 485;
const FUNCTION: u64 = 20;

fn bad(what: &str) -> ReadError {
    ReadError::Corrupt(format!("xlsb: {what}"))
}

fn ended() -> ReadError {
    bad("a part that ends inside a record, or before the record calamine reads up to")
}

/// The UTF-8 bytes a string of `units` UTF-16 code units can take once calamine decodes it. calamine decodes
/// with `encoding_rs`'s `decode`, which sniffs a byte order mark: behind a UTF-8 one the bytes are read as
/// UTF-8, and each byte that isn't becomes a 3-byte replacement character. So up to 3 bytes for each of the
/// string's `2 · units` bytes.
fn decoded(units: u64) -> u64 {
    units.saturating_mul(6)
}

/// A relationship id as calamine decodes it to look it up: a leading byte order mark is dropped, and one
/// can make the rest decode as UTF-8 or UTF-16BE.
fn relationship_id(bytes: &[u8]) -> String {
    encoding_rs::UTF_16LE.decode(bytes).0.into_owned()
}

fn len64(n: usize) -> u64 {
    u64::try_from(n).unwrap_or(u64::MAX)
}

fn size<T>() -> u64 {
    len64(size_of::<T>())
}

fn u16_at(b: &[u8], o: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*b.get(o)?, *b.get(o.checked_add(1)?)?]))
}

fn u32_at(b: &[u8], o: usize) -> Option<u32> {
    let s = b.get(o..o.checked_add(4)?)?;
    Some(u32::from_le_bytes([*s.first()?, *s.get(1)?, *s.get(2)?, *s.get(3)?]))
}

/// A part's records, read as calamine's `RecordIter` reads them, into a copy of its buffer.
struct Records<'a> {
    part: &'a [u8],
    pos: usize,
    /// calamine's buffer: as long as the longest record since it was last cleared, its bytes past the current
    /// record left from earlier ones.
    buf: Vec<u8>,
}

impl<'a> Records<'a> {
    fn new(part: &'a [u8]) -> Self {
        Records {
            part,
            pos: 0,
            buf: Vec::new(),
        }
    }

    fn byte(&mut self) -> Option<u8> {
        let b = *self.part.get(self.pos)?;
        self.pos += 1;
        Some(b)
    }

    /// `read_type`. calamine fails at the part's end, and so does the walk.
    fn read_type(&mut self) -> Result<u16, ReadError> {
        let b = self.byte().ok_or_else(ended)?;
        if b & 0x80 == 0 {
            return Ok(u16::from(b));
        }
        let c = self.byte().ok_or_else(ended)?;
        Ok(u16::from(b & 0x7F) + (u16::from(c & 0x7F) << 7))
    }

    /// `fill_buffer`: the record's length, its bytes now at the buffer's start. A record longer than the rest
    /// of the part is refused: calamine would make its buffer that long first.
    fn fill(&mut self) -> Result<usize, ReadError> {
        let mut b = self.byte().ok_or_else(ended)?;
        let mut len = usize::from(b & 0x7F);
        for i in 1..4 {
            if b & 0x80 == 0 {
                break;
            }
            b = self.byte().ok_or_else(ended)?;
            len += usize::from(b & 0x7F) << (7 * i);
        }
        let end = self.pos.saturating_add(len);
        let Some(bytes) = self.part.get(self.pos..end) else {
            return Err(bad("a record longer than the rest of its part"));
        };
        if self.buf.len() < len {
            self.buf.resize(len, 0);
        }
        if let Some(head) = self.buf.get_mut(..len) {
            head.copy_from_slice(bytes);
        }
        self.pos = end;
        Ok(len)
    }

    /// `next_skip_blocks`: the next record of a type, skipping the blocks between the bounds given.
    fn next_skip_blocks(&mut self, typ: u16, bounds: &[(u16, u16)]) -> Result<usize, ReadError> {
        loop {
            let t = self.read_type()?;
            let len = self.fill()?;
            if t == typ {
                return Ok(len);
            }
            if let Some(&(_, end)) = bounds.iter().find(|(start, _)| *start == t) {
                while self.read_type()? != end {
                    self.fill()?;
                }
                self.fill()?;
            }
        }
    }

    /// The characters of a wide string at `at` in the buffer, if all of it lies within the current record of
    /// `len` bytes. calamine reads it from the whole buffer; one that reaches past the record is refused.
    fn wide_string(&self, at: usize, len: usize, what: &str) -> Result<u64, ReadError> {
        let cch = if len >= at + 4 { u32_at(&self.buf, at) } else { None };
        match cch {
            Some(cch) if u64::from(cch) * 2 + len64(at) + 4 <= len64(len) => Ok(u64::from(cch)),
            _ => Err(bad(what)),
        }
    }
}

/// Opens the archive's parts as calamine will, and refuses the file before calamine reads it (see above).
/// `directory` is what the archive's directory keeps ([`crate::zip_scan::Directory`]).
pub(crate) fn scan(bytes: &[u8], directory: u64) -> Result<(), ReadError> {
    let mut parts = Parts::open(bytes)?;
    // calamine's buffer for each part grows to its longest record, at most the part; and an XML part's
    // buffer holds its largest event.
    let mut total: u64 = directory;
    if let Some(part) = parts.part("xl/sharedStrings.bin")? {
        total = total
            .saturating_add(shared_strings(&part)?)
            .saturating_add(len64(part.len()));
    }
    if let Some(part) = parts.part("xl/styles.bin")? {
        total = total.saturating_add(styles(&part)?).saturating_add(len64(part.len()));
    }
    let (cost, relationships) = match parts.exact("xl/_rels/workbook.bin.rels")? {
        Some(xml) => {
            let (cost, map) = relationships(&xml)?;
            (cost.saturating_add(len64(xml.len())), map)
        }
        None => (0, HashMap::new()),
    };
    total = total.saturating_add(cost);
    let part = parts.part("xl/workbook.bin")?.ok_or_else(|| bad("no workbook part"))?;
    total = total
        .saturating_add(workbook(&part, &relationships)?)
        .saturating_add(len64(part.len()));
    within_memory(total)
}

/// read_shared_strings: each string, decoded, in a growing list.
fn shared_strings(part: &[u8]) -> Result<u64, ReadError> {
    let mut r = Records::new(part);
    r.next_skip_blocks(0x009F, &[])?;
    let count = u32_at(&r.buf, 4).ok_or_else(|| bad("a shared string table cut short"))?;
    let mut cost: u64 = 0;
    for _ in 0..count {
        let len = r.next_skip_blocks(0x0013, &[(0x0023, 0x0024)])?;
        // A flags byte, then the string.
        let cch = r.wide_string(1, len, "a shared string that claims more than its record holds")?;
        cost = cost
            .saturating_add(decoded(cch))
            .saturating_add(DECODED)
            .saturating_add(size::<String>() * GROWTH);
    }
    Ok(cost)
}

/// read_styles: the number formats (decoded and dropped; a map of at most 65,536 small entries) and a cell
/// format for each style.
fn styles(part: &[u8]) -> Result<u64, ReadError> {
    let mut r = Records::new(part);
    let mut cost: u64 = 0;
    loop {
        match r.read_type()? {
            0x0267 => {
                r.fill()?;
                let count = u32_at(&r.buf, 0).ok_or_else(|| bad("a list of number formats cut short"))?;
                cost = cost.saturating_add(65_536 * 8 * MAP_ENTRY);
                for _ in 0..count {
                    let len = r.next_skip_blocks(0x002C, &[])?;
                    // The format's id, then its code.
                    r.wide_string(2, len, "a number format that claims more than its record holds")?;
                }
            }
            0x0269 => {
                r.fill()?;
                let count = u32_at(&r.buf, 0).ok_or_else(|| bad("a list of cell formats cut short"))?;
                for _ in 0..count {
                    r.next_skip_blocks(0x002F, &[])?;
                    if r.buf.len() < 4 {
                        return Err(bad("a cell format cut short"));
                    }
                    cost = cost.saturating_add(GROWTH);
                }
                return Ok(cost);
            }
            _ => {}
        }
        r.buf.clear();
    }
}

/// A relationship's target, as calamine keeps it: unescaped.
struct Target {
    len: u64,
    /// Its first folder, which says what kind of sheet it is.
    folder: String,
}

/// read_relationships: each relationship's id and unescaped target, in a map. calamine fails on XML it can't
/// read, and so does the walk.
fn relationships(xml: &[u8]) -> Result<(u64, HashMap<String, Target>), ReadError> {
    let mut reader = reader(xml);
    let mut map = HashMap::new();
    let mut cost: u64 = 0;
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) if e.name().as_ref() == "Relationship" => {
                let [id, target] = attrs(&e, ["Id", "Target"])?;
                if let (Some(id), Some(target)) = (id, target) {
                    let target = quick_xml::escape::unescape(target)
                        .map_err(|_| bad("a relationship target that can't be unescaped"))?;
                    cost = cost
                        .saturating_add(len64(id.len() + target.len()))
                        .saturating_add(2 * size::<String>() * MAP_ENTRY);
                    map.insert(
                        id.to_string(),
                        Target {
                            len: len64(target.len()),
                            folder: target.split('/').next().unwrap_or("").to_string(),
                        },
                    );
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => return Err(bad("the workbook's relationships aren't readable XML")),
            _ => {}
        }
    }
    Ok((cost, map))
}

/// read_workbook: the sheets, then the extern sheets and defined names, up to the first record that follows
/// them.
fn workbook(part: &[u8], relationships: &HashMap<String, Target>) -> Result<u64, ReadError> {
    let mut r = Records::new(part);
    let mut cost: u64 = 0;
    // Each sheet's name, as a formula quotes it.
    let mut sheets: Vec<u64> = Vec::new();
    let sheet = size::<calamine::Sheet>() + 2 * size::<String>();
    loop {
        match r.read_type()? {
            // BrtBundleSh
            0x009C => {
                let len = r.fill()?;
                let id_len = u32_at(&r.buf, 8)
                    .filter(|_| len >= 12)
                    .ok_or_else(|| bad("a sheet record cut short"))?;
                if id_len != u32::MAX {
                    let id_end = 12 + usize::try_from(id_len).unwrap_or(usize::MAX).saturating_mul(2);
                    let id = r
                        .buf
                        .get(12..id_end)
                        .filter(|_| len >= id_end)
                        .ok_or_else(|| bad("a sheet's relationship id cut short"))?;
                    let target = relationships
                        .get(&relationship_id(id))
                        .ok_or_else(|| bad("a sheet whose relationship isn't in the workbook's relationships"))?;
                    if !matches!(u32_at(&r.buf, 0), Some(0..=2)) {
                        return Err(bad("a sheet whose state isn't one calamine knows"));
                    }
                    if !matches!(
                        target.folder.as_str(),
                        "worksheets" | "chartsheets" | "dialogsheets" | "macrosheets"
                    ) {
                        return Err(bad("a sheet of a kind calamine doesn't know"));
                    }
                    let cch = r.wide_string(id_end, len, "a sheet name that claims more than its record holds")?;
                    // As a formula quotes it: up to 3 bytes for each of its bytes, and the quotes.
                    sheets.push(decoded(cch) + 2);
                    if len64(sheets.len()) > limits::SHEETS {
                        return Err(ReadError::TooLarge(Limit::Sheets));
                    }
                    // The name twice, and the path: "xl/" and the target.
                    cost = cost
                        .saturating_add(decoded(cch).saturating_add(DECODED).saturating_mul(2))
                        .saturating_add(target.len.saturating_add(3))
                        .saturating_add(sheet * GROWTH);
                }
            }
            // BrtEndBundleShs
            0x0090 => {
                r.fill()?;
                break;
            }
            // BrtWbProp, and every other record.
            _ => {
                r.fill()?;
            }
        }
        r.buf.clear();
    }
    let mut names = Names {
        sheets: Vec::new(),
        names: Vec::new(),
    };
    let mut moves: u64 = 0;
    loop {
        match r.read_type()? {
            // BrtExternSheet: as many entries as it says, cut from the whole buffer, each a sheet's quoted name.
            0x016A => {
                r.fill()?;
                let count = u32_at(&r.buf, 0).ok_or_else(|| bad("an extern sheet list cut short"))?;
                if count < 1_000_000 {
                    cost = cost.saturating_add(
                        len64(names.sheets.len())
                            .saturating_add(u64::from(count))
                            .saturating_mul(size::<String>()),
                    );
                }
                let mut entries = Vec::new();
                for xti in r
                    .buf
                    .get(4..)
                    .unwrap_or(&[])
                    .chunks(12)
                    .take(usize::try_from(count).unwrap_or(usize::MAX))
                {
                    let at = u32_at(xti, 4).ok_or_else(|| bad("an extern sheet entry cut short"))?;
                    let text = match at {
                        0xFFFF_FFFE => 13,
                        0xFFFF_FFFF => 17,
                        p => usize::try_from(p)
                            .ok()
                            .and_then(|p| sheets.get(p))
                            .copied()
                            .unwrap_or(8),
                    };
                    cost = cost.saturating_add(text).saturating_add(size::<String>());
                    entries.push(text);
                }
                names.sheets = entries;
            }
            // BrtName
            0x0027 => {
                let len = r.fill()?;
                let cch = r.wide_string(9, len, "a defined name that claims more than its record holds")?;
                // The name (its length, then its characters), the formula's length, the formula.
                let length_at = 13 + 2 * usize::try_from(cch).unwrap_or(usize::MAX / 4);
                let start = length_at + 4;
                let rgce_len = u32_at(&r.buf, length_at)
                    .filter(|_| start <= len)
                    .ok_or_else(|| bad("a defined name cut short"))?;
                let end = start.saturating_add(usize::try_from(rgce_len).unwrap_or(usize::MAX));
                let rgce = r
                    .buf
                    .get(start..end)
                    .filter(|_| end <= len)
                    .ok_or_else(|| bad("a defined name's formula cut short"))?;
                let formula = formula(rgce, &names, 0)?;
                // The name; the formula, in a buffer reserved at its tokens' length that may double.
                cost = cost
                    .saturating_add(decoded(cch).saturating_add(DECODED))
                    .saturating_add(formula.text.saturating_mul(2))
                    .saturating_add(len64(rgce.len()))
                    .saturating_add(2 * size::<String>() * GROWTH);
                moves = moves.saturating_add(formula.moves);
                names.names.push(decoded(cch));
            }
            0x009D | 0x0225 | 0x018D | 0x0180 | 0x009A | 0x0252 | 0x0229 | 0x009B | 0x0084 => break,
            _ => {
                r.fill()?;
            }
        }
    }
    if moves > FORMULA_MOVES {
        return Err(bad("defined names that would take too long to decode"));
    }
    Ok(cost)
}

/// What a defined name's formula can refer to: the extern sheets' and the earlier names' text, in bytes.
struct Names {
    sheets: Vec<u64>,
    names: Vec<u64>,
}

/// The decimal text of a double, as calamine writes it (`{}`), in bytes.
fn float_len(bytes: &[u8]) -> u64 {
    let mut raw = [0u8; 8];
    for (to, from) in raw.iter_mut().zip(bytes) {
        *to = *from;
    }
    len64(f64::from_le_bytes(raw).to_string().len())
}

fn undecodable() -> ReadError {
    bad("a defined name whose formula calamine can't decode")
}

/// calamine's xlsb `parse_formula`: the formula's text and the bytes moved while it is built. calamine fails
/// (or panics) on a token it doesn't know or one cut short, and fails the workbook; so does the walk.
fn formula(mut rgce: &[u8], cx: &Names, depth: u32) -> Result<Cost, ReadError> {
    if depth > MAX_DEPTH {
        return Err(bad("a formula nested too deeply"));
    }
    let mut text: u64 = 0;
    let mut moving: u64 = 0;
    let mut inner: u64 = 0;
    let sheet = |rest: &[u8]| u16_at(rest, 0).and_then(|i| cx.sheets.get(usize::from(i))).copied();
    while let Some((&ptg, rest)) = rgce.split_first() {
        // (operand bytes, text it adds, whether it moves the text built so far)
        let (size, adds, moves): (usize, u64, bool) = match ptg {
            0x3A | 0x5A | 0x7A | 0x3B | 0x5B | 0x7B | 0x3C | 0x5C | 0x7C | 0x3D | 0x5D | 0x7D => {
                let name = sheet(rest).ok_or_else(undecodable)?;
                match ptg & 0x1F {
                    0x1A => (8, name + 1 + REF, false),
                    0x1B => (14, name + 1 + AREA, false),
                    0x1C => (8, name + 6, false),
                    _ => (14, name + 6, false),
                }
            }
            0x01 => (4, 0, false),
            0x03..=0x13 | 0x15 => (0, 2, true),
            0x14 => (0, 1, false),
            0x16 => (0, 0, false),
            0x17 => {
                let cch = u16_at(rest, 0).ok_or_else(undecodable)?;
                (2 + 2 * usize::from(cch), 2 + decoded(u64::from(cch)), false)
            }
            0x18 => match rest.first() {
                Some(0x19) => (13, 0, false),
                Some(0x1D) => (5, 0, false),
                _ => return Err(undecodable()),
            },
            0x19 => match rest.first() {
                Some(0x01 | 0x02 | 0x08 | 0x20 | 0x21 | 0x40 | 0x41 | 0x80) => (3, 0, false),
                Some(0x04) => (11, 0, false),
                Some(0x10) => (3, 5, true),
                _ => return Err(undecodable()),
            },
            0x1C => (1, 13, false),
            0x1D => (1, 5, false),
            0x1E => (2, 5, false),
            0x1F => (8, rest.get(..8).map_or(0, float_len), false),
            0x20 | 0x40 | 0x60 => (14, 0, false),
            0x21 | 0x41 | 0x61 => {
                if !u16_at(rest, 0).is_some_and(|i| i < FUNCTIONS) {
                    return Err(undecodable());
                }
                (2, FUNCTION, true)
            }
            0x22 | 0x42 | 0x62 => {
                if !u16_at(rest, 1).is_some_and(|i| i < FUNCTIONS) {
                    return Err(undecodable());
                }
                (3, FUNCTION, true)
            }
            0x23 | 0x43 | 0x63 => {
                let name = u32_at(rest, 0)
                    .and_then(|i| usize::try_from(i).ok()?.checked_sub(1))
                    .and_then(|i| cx.names.get(i))
                    .copied()
                    .unwrap_or(0);
                (4, name, false)
            }
            0x24 | 0x44 | 0x64 | 0x2C | 0x4C | 0x6C => (6, REF, false),
            0x25 | 0x45 | 0x65 | 0x2D | 0x4D | 0x6D => (12, AREA, false),
            0x2A | 0x4A | 0x6A => (6, 5, false),
            0x2B | 0x4B | 0x6B => (12, 5, false),
            // A formula in the formula, decoded by a recursive call and appended.
            0x26..=0x29 | 0x46..=0x49 | 0x66..=0x69 => {
                let skip = if matches!(ptg, 0x29 | 0x49 | 0x69) { 0 } else { 4 };
                let cce = u16_at(rest, skip).ok_or_else(undecodable)?;
                let end = skip + 2 + usize::from(cce);
                let nested = rest.get(skip + 2..end).ok_or_else(undecodable)?;
                let cost = formula(nested, cx, depth + 1)?;
                inner = inner.saturating_add(cost.moves);
                (end, cost.text, false)
            }
            0x39 | 0x59 | 0x79 => (6, 16, false),
            _ => return Err(undecodable()),
        };
        let next = rest.get(size..).ok_or_else(undecodable)?;
        rgce = next;
        // One more byte per token for the comma a function call may put after it.
        text = text.saturating_add(adds).saturating_add(1);
        if moves {
            moving = moving.saturating_add(2);
        }
    }
    Ok(Cost {
        text,
        moves: moving.saturating_mul(text).saturating_add(inner),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_record_longer_than_its_part_is_refused() {
        // Type 0x13, a length of 2^28 - 1 in four bytes, and two bytes of data.
        let mut r = Records::new(&[0x13, 0xFF, 0xFF, 0xFF, 0x7F, 1, 2]);
        assert_eq!(r.read_type().unwrap(), 0x13);
        assert!(r.fill().is_err());
        let mut r = Records::new(&[0x13, 0x02, 1, 2]);
        assert_eq!(r.read_type().unwrap(), 0x13);
        assert_eq!(r.fill().unwrap(), 2);
        // The part's end, where calamine fails.
        assert!(r.read_type().is_err());
    }

    #[test]
    fn the_buffer_keeps_what_longer_records_left() {
        let mut r = Records::new(&[0x13, 7, 0, 1, 0, 0, 0, b'a', 0, 0x13, 2, 0, 1]);
        r.next_skip_blocks(0x13, &[]).unwrap();
        assert_eq!(r.wide_string(1, 7, "x").unwrap(), 1);
        let len = r.next_skip_blocks(0x13, &[]).unwrap();
        assert_eq!((len, r.buf.len()), (2, 7));
        assert!(r.wide_string(1, len, "x").is_err());
    }

    #[test]
    fn formulas_cost_their_text_and_nesting_is_bounded() {
        let names = Names {
            sheets: vec![40],
            names: vec![9],
        };
        // 'Sheet'!A1 & N
        let cost = formula(&[0x3A, 0, 0, 0, 0, 0, 0, 0, 0, 0x23, 1, 0, 0, 0, 0x08], &names, 0).unwrap();
        assert!(cost.text > 40 + 1 + 2 + 9, "{cost:?}");
        // A string of 10 characters: up to 3 bytes for each of its 20 bytes, and its quotes.
        let mut string = vec![0x17, 10, 0];
        string.extend([0xEF, 0xBB, 0xBF]);
        string.extend([0xFF; 17]);
        assert!(formula(&string, &names, 0).unwrap().text >= 62);
        // A token calamine doesn't know, one cut short, and nesting past the limit are refused.
        assert!(formula(&[0xFF], &names, 0).is_err());
        assert!(formula(&[0x1E, 1], &names, 0).is_err());
        assert!(formula(&[0x1E, 1, 0], &names, MAX_DEPTH + 1).is_err());
    }

    #[test]
    fn a_relationship_id_is_decoded_as_calamine_decodes_it() {
        let utf16 = |s: &str| -> Vec<u8> { s.encode_utf16().flat_map(u16::to_le_bytes).collect() };
        assert_eq!(relationship_id(&utf16("rId1")), "rId1");
        let mut bom = vec![0xFF, 0xFE];
        bom.extend(utf16("rId1"));
        assert_eq!(relationship_id(&bom), "rId1");
        // A UTF-8 byte order mark: the rest is read as UTF-8.
        assert_eq!(relationship_id(&[0xEF, 0xBB, 0xBF, b'r', b'I', b'd', b'1']), "rId1");
    }
}
