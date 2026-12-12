//! The readers' limits and errors.

use std::fmt;

use serde::Serialize;

/// What a reader reads at most. The first eight are `packages/budgetark`'s `LIMITS` and `MAX_SHEETS`; the
/// last two are this crate's own, for what the TypeScript reader doesn't need (see each).
pub mod limits {
    /// The file itself.
    pub const FILE_BYTES: u64 = 20 * 1024 * 1024;
    /// Entries in a zip-based workbook (xlsx, xlsm, xlsb, ods).
    pub const ENTRIES: u64 = 2000;
    /// Any one entry, inflated, as the archive declares it.
    pub const ENTRY_BYTES: u64 = 32 * 1024 * 1024;
    /// All entries together, inflated, as the archive declares them.
    pub const TOTAL_BYTES: u64 = 64 * 1024 * 1024;
    /// Rows in a sheet: a cell's row number is at most this.
    pub const ROWS: u64 = 5000;
    /// Columns in a sheet: a cell's column is at most the 200th (GR).
    pub const COLUMNS: u64 = 200;
    /// Cells in a sheet.
    pub const CELLS: u64 = 200_000;
    /// Sheets in a workbook, of any kind.
    pub const SHEETS: u64 = 100;
    /// Text in one sheet's cells, in UTF-8 bytes. JavaScript shares one string between the cells that show
    /// it; here each cell owns its text, so a shared string repeated in many cells is counted each time.
    pub const SHEET_TEXT_BYTES: u64 = 32 * 1024 * 1024;
    /// The most the pre-scans' estimate of what opening a spreadsheet makes calamine allocate may come to.
    /// calamine reads `.xls` and `.ods` whole, every sheet at once, and the rest of an `.xlsx` or `.xlsb` but
    /// its cells, so this crate estimates that amount from the file before calamine reads it (`xls_scan.rs`,
    /// `ods_scan.rs`, `xlsx_scan.rs`, `xlsb_scan.rs`). It is an estimate, not a cap on the process: what it
    /// leaves out is in the `workbook` module's documentation.
    pub const MEMORY_BYTES: u64 = 256 * 1024 * 1024;
}

/// What the pre-scans' estimates leave out, set aside from [`limits::MEMORY_BYTES`]: the allocator's rounding
/// of each block, decompression state and I/O buffers. Measured at a few MiB on files whose estimate came near
/// the limit.
pub(crate) const UNITEMIZED_BYTES: u64 = 16 * 1024 * 1024;

/// Whether a pre-scan's estimate of what calamine allocates is within [`limits::MEMORY_BYTES`].
pub(crate) fn within_memory(estimate: u64) -> Result<(), ReadError> {
    if estimate.saturating_add(UNITEMIZED_BYTES) > limits::MEMORY_BYTES {
        return Err(ReadError::TooLarge(Limit::Memory));
    }
    Ok(())
}

/// Which limit a file or sheet is beyond.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Limit {
    FileBytes,
    Entries,
    EntryBytes,
    TotalBytes,
    Rows,
    Columns,
    Cells,
    Sheets,
    SheetText,
    Memory,
}

impl Limit {
    /// The limit's value.
    pub fn max(self) -> u64 {
        match self {
            Limit::FileBytes => limits::FILE_BYTES,
            Limit::Entries => limits::ENTRIES,
            Limit::EntryBytes => limits::ENTRY_BYTES,
            Limit::TotalBytes => limits::TOTAL_BYTES,
            Limit::Rows => limits::ROWS,
            Limit::Columns => limits::COLUMNS,
            Limit::Cells => limits::CELLS,
            Limit::Sheets => limits::SHEETS,
            Limit::SheetText => limits::SHEET_TEXT_BYTES,
            Limit::Memory => limits::MEMORY_BYTES,
        }
    }
}

impl fmt::Display for Limit {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let what = match self {
            Limit::FileBytes => "file size in bytes",
            Limit::Entries => "entries in the archive",
            Limit::EntryBytes => "bytes in one archive entry",
            Limit::TotalBytes => "bytes in the whole archive",
            Limit::Rows => "rows",
            Limit::Columns => "columns",
            Limit::Cells => "cells",
            Limit::Sheets => "sheets",
            Limit::SheetText => "bytes of text in a sheet",
            Limit::Memory => "bytes needed to read the file",
        };
        write!(f, "{what} (at most {})", self.max())
    }
}

/// Why a file or a sheet wasn't read. Codes, for the app to put into words; the `Display` text is for logs.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ReadError {
    /// The file as a whole is beyond a limit: nothing more is read from it. (`XlsxLimitError` in TypeScript.)
    #[error("the file is beyond the reader's limit on {0}")]
    TooLarge(Limit),
    /// This sheet is beyond a limit; the workbook's other sheets can still be read.
    #[error("the sheet is beyond the reader's limit on {0}")]
    SheetTooLarge(Limit),
    /// Not a kind of file these readers read.
    #[error("not a file type the reader reads")]
    Unsupported,
    /// Encrypted, or protected by a password.
    #[error("the file is encrypted or protected by a password")]
    Encrypted,
    /// The file or sheet is broken, or isn't what it says it is. The text is a diagnostic for logs.
    #[error("the file can't be read: {0}")]
    Corrupt(String),
    /// Delimited text that only a person can split, or that looks damaged: a comma that could separate
    /// columns, amounts all like `12,34`, two delimiters, a line quoted whole, or what a quote left open in the
    /// middle of the file or a line break inside a value looks like (the `delimited` module lists every reason).
    /// The text says why. For the delimiter, read it with [`crate::open_delimited`] and the one they name, or
    /// as one column; a file damaged by a stray quote or line break needs repairing first, since a named
    /// delimiter reads it as written.
    #[error("name the delimiter to read it: {0}")]
    NeedsDelimiter(String),
    /// No sheet with that index.
    #[error("the workbook has no sheet {0}")]
    NoSuchSheet(usize),
}

impl ReadError {
    /// Past the workbook's limits nothing more is read from it, so a search through its sheets stops.
    pub fn stops_workbook(&self) -> bool {
        matches!(self, ReadError::TooLarge(_))
    }
}
