//! Workbooks, read a sheet at a time, whatever the file format.
//!
//! | Format | Read by | Checked by |
//! |---|---|---|
//! | `.xlsx`, `.xlsm` | calamine: the workbook's parts at open, then one sheet's cells at a time, streamed | the central directory ([`crate::limits`]); `xlsx_scan.rs`, what calamine builds at open; then the sheet limits, cell by cell |
//! | `.xlsb` | the same | the same, with `xlsb_scan.rs` |
//! | `.xls` | calamine, the whole workbook at open | `xls_scan.rs`: an estimate of what calamine will allocate, and of how long its formulas take to decode |
//! | `.ods` | calamine, the whole workbook at open | the central directory, and `ods_scan.rs` as for `.xls` |
//! | `.csv`, `.tsv`, `.txt` | `delimited.rs` | the file size, then the sheet limits |
//! | `.json`, `.ndjson`, `.jsonl` | `json.rs` | the file size, then the sheet limits, object by object |
//!
//! Only values are read: what Excel cached for a formula, never the formula; macros and external links are
//! never touched. calamine is run inside [`std::panic::catch_unwind`]: it indexes into some records without
//! checking their length, and a malformed file must be an error, not a crash. (A panic still prints through
//! the panic hook.)
//!
//! **What the limits promise, and what they don't.** [`open`] takes the file's bytes, already in memory, and
//! refuses more than [`limits::FILE_BYTES`] of them: a caller must check the file's size before it reads the
//! file. A delimited or JSON file is then read within the sheet limits.
//!
//! A spreadsheet is pre-scanned before calamine reads it. The pre-scan reads the parts calamine reads when it
//! opens the file, the way calamine 0.39 reads them, and refuses the known ways a small file makes calamine
//! allocate or work far beyond its size. It adds up an estimate of what calamine keeps, with 16 MiB set aside
//! for what it doesn't itemize (the allocator's rounding, decompression state, I/O buffers), and refuses the
//! file above [`limits::MEMORY_BYTES`]; and it refuses formulas (`.xls`, and `.xlsb` defined names), number
//! formats (`.xlsx`), runs of `.xls` CONTINUE records and `.xls` sheet walks that would keep calamine busy for
//! more than about a second. Where it can't tell what calamine would do, it refuses the file.
//!
//! That is not a hard bound on what reading a file takes. The pre-scans are a second reading of formats
//! calamine reads its own way, and they leave out:
//!
//! - the file's bytes, and the pre-scan's own copy of one archive part at a time (at most
//!   [`limits::ENTRY_BYTES`]);
//! - reading a sheet of `.xlsx` or `.xlsb`: the sheet, within the sheet limits, and calamine's buffers for one
//!   cell and one XML event or record, each at most an archive part;
//! - `.xlsb`: a worksheet record can declare up to 2²⁸ − 1 bytes, and calamine 0.39 allocates (and zeroes) a
//!   buffer that size before its read of the record fails: up to 256 MiB, once, briefly, for a malformed
//!   file. The parts read at open are checked for this; the worksheets, read later, aren't;
//! - `.xlsx` and `.xlsb`: the TypeScript reader's limit of 200,000 shared strings (they are in the estimate,
//!   but their number isn't limited);
//! - and whatever calamine does that a pre-scan's reading of it gets wrong.
//!
//! So a caller that reads files it doesn't trust must run the reader in a process with hard limits on its
//! memory and time, and take that process ending as the file being refused. The desktop app does: it reads
//! each spreadsheet in a separate process, with a time limit and a cap on what its allocator hands out.
//!
//! The 1904 date system: a date cell is read as its serial number in the workbook's own system, and the
//! sheet says which system that is ([`Sheet::date1904`]). An ODS date (an ISO date) is written as a 1900
//! serial. An ODS or xlsx duration is read as text in its ISO form ("PT12H"). An ODS error cell is read as
//! text: calamine 0.39 gives it as a string.

use std::fmt;
use std::io::Cursor;
use std::panic::{AssertUnwindSafe, catch_unwind};

use calamine::{Data, DataRef, Ods, Reader, SheetType, SheetVisible, Xls, Xlsb, Xlsx};
use serde::{Deserialize, Serialize};

use crate::cell::{Cell, Sheet, SheetBuilder, SheetInfo};
use crate::error::{Limit, ReadError, limits};
use crate::number::{excel_number_text, plain_decimal};
use crate::{delimited, json, ods_scan, xls_scan, xlsb_scan, xlsx_scan, zip_scan};

/// A workbook's sheets, read one at a time: finding the sheet that holds the data needn't keep every sheet in
/// memory. Only worksheets are listed: chart, dialog and macro sheets are left out.
pub trait SheetReader {
    fn sheets(&self) -> &[SheetInfo];
    fn read(&mut self, index: usize) -> Result<Sheet, ReadError>;
}

/// The kind of file a workbook was read from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    /// Excel 2007 and later (`.xlsx`, and `.xlsm`, whose macros are never run).
    Xlsx,
    /// Excel's binary workbook.
    Xlsb,
    /// Excel 97–2003.
    Xls,
    /// OpenDocument (LibreOffice).
    Ods,
    /// Delimited text: `.csv`, `.tsv`, `.txt`.
    Csv,
    /// A JSON array of objects, or NDJSON.
    Json,
}

type Bytes = Cursor<Vec<u8>>;

enum Source {
    Xlsx(Box<Xlsx<Bytes>>),
    Xlsb(Box<Xlsb<Bytes>>),
    Xls(Box<Xls<Bytes>>),
    Ods(Box<Ods<Bytes>>),
    Single(Box<Sheet>),
}

/// A workbook opened from a file's bytes.
pub struct Workbook {
    format: Format,
    sheets: Vec<SheetInfo>,
    date1904: bool,
    source: Source,
}

impl fmt::Debug for Workbook {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Workbook")
            .field("format", &self.format)
            .field("sheets", &self.sheets)
            .field("date1904", &self.date1904)
            .finish_non_exhaustive()
    }
}

/// Runs calamine so that a panic on a malformed file is an error.
fn guarded<T>(f: impl FnOnce() -> Result<T, ReadError>) -> Result<T, ReadError> {
    catch_unwind(AssertUnwindSafe(f))
        .unwrap_or_else(|_| Err(ReadError::Corrupt("the reader stopped on malformed content".into())))
}

fn corrupt(e: impl fmt::Display) -> ReadError {
    ReadError::Corrupt(e.to_string())
}

fn extension(file_name: &str) -> String {
    match file_name.rsplit_once('.') {
        Some((_, ext)) => ext.to_ascii_lowercase(),
        None => String::new(),
    }
}

fn stem(file_name: &str) -> String {
    let base = file_name.rsplit(['/', '\\']).next().unwrap_or(file_name);
    match base.rsplit_once('.') {
        Some((stem, _)) if !stem.is_empty() => stem.to_string(),
        _ => base.to_string(),
    }
}

const CFB_MAGIC: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

/// Opens a file from its bytes. The kind of a spreadsheet is told by its content (a renamed `.xls` that is
/// really an `.xlsx` opens as one); text formats by the file name's extension.
///
/// The bytes are already in memory: check the file's size against [`limits::FILE_BYTES`] before reading it.
///
/// A spreadsheet is pre-scanned before calamine reads it, and refused if it shows one of the known ways a small
/// file makes calamine allocate or work far beyond its size ([`limits::MEMORY_BYTES`]). The pre-scan is not a
/// hard bound: to read a file you don't trust, call this, and read its sheets, in a process with hard limits on
/// its memory and time, and take that process ending as the file being refused.
pub fn open(bytes: Vec<u8>, file_name: &str) -> Result<Workbook, ReadError> {
    if u64::try_from(bytes.len()).unwrap_or(u64::MAX) > limits::FILE_BYTES {
        return Err(ReadError::TooLarge(Limit::FileBytes));
    }
    if bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PK\x05\x06") {
        return open_zip(bytes);
    }
    if bytes.starts_with(&CFB_MAGIC) {
        return open_xls(bytes);
    }
    let single = |format: Format, sheet: Sheet| Workbook {
        format,
        sheets: vec![SheetInfo {
            name: sheet.name.clone(),
            hidden: false,
        }],
        date1904: false,
        source: Source::Single(Box::new(sheet)),
    };
    match extension(file_name).as_str() {
        "csv" | "tsv" | "txt" => Ok(single(Format::Csv, delimited::read(&bytes, stem(file_name))?)),
        "json" | "ndjson" | "jsonl" => Ok(single(Format::Json, json::read(&bytes, stem(file_name))?)),
        "xlsx" | "xlsm" | "xlsb" | "xls" | "ods" => Err(ReadError::Corrupt("not a spreadsheet file".into())),
        _ => Err(ReadError::Unsupported),
    }
}

/// Opens delimited text with the delimiter a person chose (tab, `;`, `|` or `,`), or as one column (`None`):
/// for a comma file, which [`open`] never splits by guessing, or one it refused. Nothing is guessed: the file is
/// split exactly as told. A delimiter other than tab, `;`, `|` or `,` is [`ReadError::Unsupported`].
pub fn open_delimited(bytes: Vec<u8>, file_name: &str, delimiter: Option<u8>) -> Result<Workbook, ReadError> {
    if u64::try_from(bytes.len()).unwrap_or(u64::MAX) > limits::FILE_BYTES {
        return Err(ReadError::TooLarge(Limit::FileBytes));
    }
    let sheet = delimited::read_with(&bytes, stem(file_name), delimiter)?;
    Ok(Workbook {
        format: Format::Csv,
        sheets: vec![SheetInfo {
            name: sheet.name.clone(),
            hidden: false,
        }],
        date1904: false,
        source: Source::Single(Box::new(sheet)),
    })
}

fn sheet_list(metadata: &[calamine::Sheet]) -> Result<Vec<SheetInfo>, ReadError> {
    if u64::try_from(metadata.len()).unwrap_or(u64::MAX) > limits::SHEETS {
        return Err(ReadError::TooLarge(Limit::Sheets));
    }
    let sheets: Vec<SheetInfo> = metadata
        .iter()
        .filter(|s| s.typ == SheetType::WorkSheet)
        .map(|s| SheetInfo {
            name: s.name.clone(),
            hidden: matches!(s.visible, SheetVisible::Hidden | SheetVisible::VeryHidden),
        })
        .collect();
    if sheets.is_empty() {
        return Err(ReadError::Corrupt("the workbook has no worksheets".into()));
    }
    // Sheets are read by name, so two with one name would read the first twice. Excel refuses this; only a
    // crafted file has it.
    let mut names: Vec<&str> = metadata.iter().map(|s| s.name.as_str()).collect();
    names.sort_unstable();
    if names.windows(2).any(|w| w.first() == w.get(1)) {
        return Err(ReadError::Corrupt("two sheets have the same name".into()));
    }
    Ok(sheets)
}

fn open_zip(bytes: Vec<u8>) -> Result<Workbook, ReadError> {
    let directory = zip_scan::scan(&bytes)?;
    let names = &directory.names;
    let has = |name: &[u8]| names.iter().any(|n| n.as_slice() == name);
    if has(b"mimetype") && has(b"content.xml") {
        ods_scan::scan(&bytes, directory.cost)?;
        return guarded(|| {
            let ods: Ods<Bytes> = Ods::new(Cursor::new(bytes)).map_err(|e| match e {
                calamine::OdsError::Password => ReadError::Encrypted,
                e => corrupt(e),
            })?;
            let sheets = sheet_list(ods.sheets_metadata())?;
            Ok(Workbook {
                format: Format::Ods,
                sheets,
                date1904: false,
                source: Source::Ods(Box::new(ods)),
            })
        });
    }
    // The part calamine's Xlsb reader opens, found the way it finds it.
    if names.iter().any(|n| zip_scan::normalize(n) == b"xl/workbook.bin") {
        xlsb_scan::scan(&bytes, directory.cost)?;
        return guarded(|| {
            let xlsb: Xlsb<Bytes> = Xlsb::new(Cursor::new(bytes)).map_err(|e| match e {
                calamine::XlsbError::Password => ReadError::Encrypted,
                e => corrupt(e),
            })?;
            let sheets = sheet_list(xlsb.sheets_metadata())?;
            let date1904 = xlsb.has_1904_epoch();
            Ok(Workbook {
                format: Format::Xlsb,
                sheets,
                date1904,
                source: Source::Xlsb(Box::new(xlsb)),
            })
        });
    }
    xlsx_scan::scan(&bytes, directory.cost)?;
    guarded(|| {
        let xlsx: Xlsx<Bytes> = Xlsx::new(Cursor::new(bytes)).map_err(|e| match e {
            calamine::XlsxError::Password => ReadError::Encrypted,
            e => corrupt(e),
        })?;
        let sheets = sheet_list(xlsx.sheets_metadata())?;
        let date1904 = xlsx.has_1904_epoch();
        Ok(Workbook {
            format: Format::Xlsx,
            sheets,
            date1904,
            source: Source::Xlsx(Box::new(xlsx)),
        })
    })
}

fn open_xls(bytes: Vec<u8>) -> Result<Workbook, ReadError> {
    xls_scan::scan(&bytes)?;
    guarded(|| {
        let xls: Xls<Bytes> = Xls::new(Cursor::new(bytes)).map_err(|e| match e {
            calamine::XlsError::Password => ReadError::Encrypted,
            e => corrupt(e),
        })?;
        let sheets = sheet_list(xls.sheets_metadata())?;
        let date1904 = xls.has_1904_epoch();
        Ok(Workbook {
            format: Format::Xls,
            sheets,
            date1904,
            source: Source::Xls(Box::new(xls)),
        })
    })
}

/// Days from 1970-01-01 to a date (proleptic Gregorian).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// An ISO date or date and time ("2026-01-31", "2026-01-31T12:00:00") as a day serial in the workbook's date
/// system, written exactly: the time of day to ten places.
fn iso_serial(iso: &str, date1904: bool) -> Option<String> {
    let (date, time) = match iso.split_once('T') {
        Some((date, time)) => (date, Some(time)),
        None => (iso, None),
    };
    let mut parts = date.split('-');
    let year: i64 = parts.next()?.parse().ok()?;
    let month: i64 = parts.next()?.parse().ok()?;
    let day: i64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let epoch = if date1904 {
        days_from_civil(1904, 1, 1)
    } else {
        days_from_civil(1899, 12, 30)
    };
    let days = days_from_civil(year, month, day) - epoch;
    if days < 0 {
        return None;
    }
    let seconds: i64 = match time {
        None => 0,
        Some(t) => {
            let t = t.trim_end_matches('Z');
            let mut hms = t.split(':');
            let h: i64 = hms.next()?.parse().ok()?;
            let m: i64 = hms.next()?.parse().ok()?;
            // Whole seconds: the fraction of a second of a date header doesn't change its day.
            let s: i64 = hms.next().unwrap_or("0").split('.').next()?.parse().ok()?;
            if !(0..24).contains(&h) || !(0..60).contains(&m) || !(0..61).contains(&s) {
                return None;
            }
            h * 3600 + m * 60 + s
        }
    };
    let fraction = (seconds * 10_000_000_000 + 43_200) / 86_400;
    plain_decimal(&format!("{days}.{fraction:010}"))
}

fn from_data(value: &Data, date1904: bool) -> Option<Cell> {
    match value {
        Data::Empty => None,
        Data::Int(i) => Some(Cell::number(i.to_string())),
        Data::Float(f) => Some(number(*f)),
        Data::DateTime(d) => Some(number(d.as_f64())),
        Data::String(s) => Some(Cell::text(s.clone())),
        Data::Bool(b) => Some(Cell::Bool { value: *b }),
        Data::Error(e) => Some(Cell::Error { text: e.to_string() }),
        Data::DateTimeIso(s) => Some(iso_serial(s, date1904).map_or_else(|| Cell::text(s.clone()), Cell::number)),
        Data::DurationIso(s) => Some(Cell::text(s.clone())),
    }
}

fn from_data_ref(value: &DataRef<'_>, date1904: bool) -> Option<Cell> {
    match value {
        DataRef::Empty => None,
        DataRef::Int(i) => Some(Cell::number(i.to_string())),
        DataRef::Float(f) => Some(number(*f)),
        DataRef::DateTime(d) => Some(number(d.as_f64())),
        DataRef::String(s) => Some(Cell::text(s.clone())),
        DataRef::SharedString(s) => Some(Cell::text(*s)),
        DataRef::Bool(b) => Some(Cell::Bool { value: *b }),
        DataRef::Error(e) => Some(Cell::Error { text: e.to_string() }),
        DataRef::DateTimeIso(s) => Some(iso_serial(s, date1904).map_or_else(|| Cell::text(s.clone()), Cell::number)),
        DataRef::DurationIso(s) => Some(Cell::text(s.clone())),
    }
}

/// A double as Excel shows it; NaN and infinities, which Excel can't hold, as #NUM!.
fn number(value: f64) -> Cell {
    match excel_number_text(value) {
        Some(text) => Cell::number(text),
        None => Cell::Error { text: "#NUM!".into() },
    }
}

fn range_sheet(range: &calamine::Range<Data>, info: &SheetInfo, date1904: bool) -> Result<Sheet, ReadError> {
    let mut builder = SheetBuilder::default();
    let (row0, col0) = range.start().unwrap_or((0, 0));
    for (r, c, value) in range.used_cells() {
        let row = u64::from(row0).saturating_add(u64::try_from(r).unwrap_or(u64::MAX));
        let col = u64::from(col0).saturating_add(u64::try_from(c).unwrap_or(u64::MAX));
        builder.put(row, col, from_data(value, date1904))?;
    }
    Ok(builder.finish(info.name.clone(), info.hidden, date1904))
}

impl Workbook {
    pub fn format(&self) -> Format {
        self.format
    }

    /// Whether date cells count from 1904.
    pub fn date1904(&self) -> bool {
        self.date1904
    }

    /// The formulas of one sheet's top-left `rows` × `columns` cells, for reading on screen: `(row, column, text)`, the
    /// text as the workbook keeps it, without the leading `=`. Only formulas are read, never run. At most `keep` bytes
    /// of text are kept; the second value says the rest were left out.
    ///
    /// An `.xlsx` is streamed, its shared formulas written out for each cell, and the walk stops at the first row past
    /// `rows`. An `.xls` or `.ods` has its formulas in memory already (calamine decodes them when it opens one). In an
    /// `.xlsb` a shared or array formula's cells are left out: writing them out needs the whole sheet's at once. A
    /// delimited or JSON file has none.
    pub fn formulas(&mut self, index: usize, rows: usize, columns: usize, keep: usize) -> Result<Formulas, ReadError> {
        let info = self.sheets.get(index).ok_or(ReadError::NoSuchSheet(index))?.clone();
        let mut kept = Formulas::default();
        let mut bytes = 0_usize;
        // Whether to go on: false once `keep` is reached.
        let mut add = |row: usize, col: usize, text: String, kept: &mut Formulas| -> bool {
            if text.is_empty() || row >= rows || col >= columns {
                return true;
            }
            bytes = bytes.saturating_add(text.len());
            if bytes > keep {
                kept.left_out = true;
                return false;
            }
            kept.cells.push((row, col, text));
            true
        };
        let at = |n: u32| usize::try_from(n).unwrap_or(usize::MAX);
        match &mut self.source {
            Source::Xlsx(xlsx) => guarded(|| {
                let mut cells = xlsx.worksheet_cells_reader(&info.name).map_err(corrupt)?;
                while let Some(cell) = cells.next_formula().map_err(corrupt)? {
                    let (row, col) = cell.get_position();
                    if at(row) >= rows {
                        break;
                    }
                    if !add(at(row), at(col), cell.get_value().clone(), &mut kept) {
                        break;
                    }
                }
                Ok(())
            })?,
            Source::Xlsb(xlsb) => guarded(|| {
                let mut cells = xlsb.worksheet_cells_reader(&info.name).map_err(corrupt)?;
                while let Some(cell) = cells.next_formula().map_err(corrupt)? {
                    let (row, col) = cell.get_position();
                    if !add(at(row), at(col), cell.get_value().clone(), &mut kept) {
                        break;
                    }
                }
                Ok(())
            })?,
            Source::Xls(xls) => guarded(|| {
                range_formulas(
                    &xls.worksheet_formula(&info.name).map_err(corrupt)?,
                    &mut add,
                    &mut kept,
                )
            })?,
            Source::Ods(ods) => guarded(|| {
                range_formulas(
                    &ods.worksheet_formula(&info.name).map_err(corrupt)?,
                    &mut add,
                    &mut kept,
                )
            })?,
            Source::Single(_) => {}
        }
        Ok(kept)
    }
}

/// A sheet's formulas, as [`Workbook::formulas`] reads them.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Formulas {
    /// `(row, column, text)`, zero-based, in row order.
    pub cells: Vec<(usize, usize, String)>,
    /// More formulas were there than were kept.
    pub left_out: bool,
}

fn range_formulas(
    range: &calamine::Range<String>,
    add: &mut impl FnMut(usize, usize, String, &mut Formulas) -> bool,
    kept: &mut Formulas,
) -> Result<(), ReadError> {
    let (row0, col0) = range.start().unwrap_or((0, 0));
    for (r, c, text) in range.used_cells() {
        let row = usize::try_from(row0).unwrap_or(usize::MAX).saturating_add(r);
        let col = usize::try_from(col0).unwrap_or(usize::MAX).saturating_add(c);
        if !add(row, col, text.clone(), kept) {
            break;
        }
    }
    Ok(())
}

impl SheetReader for Workbook {
    fn sheets(&self) -> &[SheetInfo] {
        &self.sheets
    }

    fn read(&mut self, index: usize) -> Result<Sheet, ReadError> {
        let info = self.sheets.get(index).ok_or(ReadError::NoSuchSheet(index))?.clone();
        let date1904 = self.date1904;
        match &mut self.source {
            Source::Xlsx(xlsx) => guarded(|| {
                let mut cells = xlsx.worksheet_cells_reader(&info.name).map_err(corrupt)?;
                let mut builder = SheetBuilder::default();
                while let Some(cell) = cells.next_cell().map_err(corrupt)? {
                    let (row, col) = cell.get_position();
                    builder.put(
                        u64::from(row),
                        u64::from(col),
                        from_data_ref(cell.get_value(), date1904),
                    )?;
                }
                Ok(builder.finish(info.name.clone(), info.hidden, date1904))
            }),
            Source::Xlsb(xlsb) => guarded(|| {
                let mut cells = xlsb.worksheet_cells_reader(&info.name).map_err(corrupt)?;
                let mut builder = SheetBuilder::default();
                while let Some(cell) = cells.next_cell().map_err(corrupt)? {
                    let (row, col) = cell.get_position();
                    builder.put(
                        u64::from(row),
                        u64::from(col),
                        from_data_ref(cell.get_value(), date1904),
                    )?;
                }
                Ok(builder.finish(info.name.clone(), info.hidden, date1904))
            }),
            Source::Xls(xls) => {
                guarded(|| range_sheet(&xls.worksheet_range(&info.name).map_err(corrupt)?, &info, date1904))
            }
            Source::Ods(ods) => {
                guarded(|| range_sheet(&ods.worksheet_range(&info.name).map_err(corrupt)?, &info, date1904))
            }
            Source::Single(sheet) => Ok(sheet.as_ref().clone()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_dates_become_serials_in_the_workbooks_date_system() {
        assert_eq!(iso_serial("2026-01-01", false).as_deref(), Some("46023"));
        assert_eq!(iso_serial("2026-01-01", true).as_deref(), Some("44561"));
        assert_eq!(iso_serial("2026-01-01T12:00:00", false).as_deref(), Some("46023.5"));
        assert_eq!(iso_serial("2026-01-01T06:00:00Z", false).as_deref(), Some("46023.25"));
        assert_eq!(iso_serial("1899-12-29", false), None);
        assert_eq!(iso_serial("2026-13-01", false), None);
        assert_eq!(iso_serial("today", false), None);
    }

    #[test]
    fn names_and_extensions() {
        assert_eq!(extension("a/b/Budget 801.XLSX"), "xlsx");
        assert_eq!(stem("a/b/801 - AB Eksempel.csv"), "801 - AB Eksempel");
        assert_eq!(stem("noext"), "noext");
    }
}
