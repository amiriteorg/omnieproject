//! The neutral model every reader produces: sheets of cells, as `packages/budgetark/src/xlsx.ts` has them.

use serde::{Deserialize, Serialize};

use crate::error::{Limit, ReadError, limits};

/// A cell's cached value. Serialized as TypeScript's `CellValue`: `{"kind":"number","text":"12.5"}`,
/// `{"kind":"string",…}`, `{"kind":"error",…}`, `{"kind":"boolean","value":true}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Cell {
    /// A number as decimal text: never a float (see [`crate::number`]). A date cell is its serial day number.
    Number { text: String },
    /// Text, as typed.
    #[serde(rename = "string")]
    Text { text: String },
    /// An Excel error such as `#DIV/0!` or `#REF!`.
    Error { text: String },
    #[serde(rename = "boolean")]
    Bool { value: bool },
}

impl Cell {
    pub fn number(text: impl Into<String>) -> Cell {
        Cell::Number { text: text.into() }
    }

    pub fn text(text: impl Into<String>) -> Cell {
        Cell::Text { text: text.into() }
    }

    fn text_len(&self) -> usize {
        match self {
            Cell::Number { text } | Cell::Text { text } | Cell::Error { text } => text.len(),
            Cell::Bool { .. } => 0,
        }
    }
}

/// `rows[r][c]`, zero-based; an empty cell is `None`.
pub type Row = Vec<Option<Cell>>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sheet {
    pub name: String,
    /// Hidden in the workbook (Excel's "hidden" and "very hidden").
    #[serde(default)]
    pub hidden: bool,
    /// The workbook counts dates from 1904 (old Excel for Mac), not 1900: a date cell's number means another day.
    #[serde(default)]
    pub date1904: bool,
    pub rows: Vec<Row>,
}

impl Sheet {
    /// The cell at a row and column, if there is one.
    pub fn cell(&self, row: usize, col: usize) -> Option<&Cell> {
        self.rows.get(row)?.get(col)?.as_ref()
    }
}

/// A sheet as the workbook lists it, before it is read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SheetInfo {
    pub name: String,
    pub hidden: bool,
}

/// `cell_ref(0, 0)` is `"A1"`, `cell_ref(1, 27)` is `"AB2"`.
pub fn cell_ref(row: usize, col: usize) -> String {
    format!("{}{}", column_letters(col), row.saturating_add(1))
}

pub(crate) fn column_letters(col: usize) -> String {
    let mut letters = Vec::new();
    let mut n = col.saturating_add(1);
    while n > 0 {
        let rem = (n - 1) % 26;
        letters.push(char::from(b'A' + u8::try_from(rem).unwrap_or(0)));
        n = (n - 1) / 26;
    }
    letters.iter().rev().collect()
}

/// Builds a sheet cell by cell and refuses it as soon as it passes a limit, before anything large is kept.
#[derive(Debug, Default)]
pub(crate) struct SheetBuilder {
    rows: Vec<Row>,
    cells: u64,
    text: u64,
}

impl SheetBuilder {
    /// Places a cell. An empty cell (`None`) still counts, and its position must be inside the limits, as in
    /// the TypeScript reader.
    pub(crate) fn put(&mut self, row: u64, col: u64, cell: Option<Cell>) -> Result<(), ReadError> {
        self.cells = self.cells.saturating_add(1);
        if self.cells > limits::CELLS {
            return Err(ReadError::SheetTooLarge(Limit::Cells));
        }
        if row >= limits::ROWS {
            return Err(ReadError::SheetTooLarge(Limit::Rows));
        }
        if col >= limits::COLUMNS {
            return Err(ReadError::SheetTooLarge(Limit::Columns));
        }
        let Some(cell) = cell else { return Ok(()) };
        self.text = self
            .text
            .saturating_add(u64::try_from(cell.text_len()).unwrap_or(u64::MAX));
        if self.text > limits::SHEET_TEXT_BYTES {
            return Err(ReadError::SheetTooLarge(Limit::SheetText));
        }
        // Both are below the limits checked above, so they fit in usize.
        let (row, col) = (usize::try_from(row).unwrap_or(0), usize::try_from(col).unwrap_or(0));
        if self.rows.len() <= row {
            self.rows.resize_with(row + 1, Vec::new);
        }
        if let Some(line) = self.rows.get_mut(row) {
            if line.len() <= col {
                line.resize(col + 1, None);
            }
            if let Some(slot) = line.get_mut(col) {
                *slot = Some(cell);
            }
        }
        Ok(())
    }

    pub(crate) fn finish(self, name: String, hidden: bool, date1904: bool) -> Sheet {
        Sheet {
            name,
            hidden,
            date1904,
            rows: self.rows,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cell_references_count_columns_like_excel() {
        assert_eq!(cell_ref(0, 0), "A1");
        assert_eq!(cell_ref(1, 25), "Z2");
        assert_eq!(cell_ref(1, 26), "AA2");
        assert_eq!(cell_ref(9, 27), "AB10");
        assert_eq!(cell_ref(0, 199), "GR1");
        assert_eq!(cell_ref(0, 16383), "XFD1");
    }

    #[test]
    fn cells_serialize_as_the_typescript_cell_values() {
        let cells = [
            Cell::number("1.5E-2"),
            Cell::text("Æble"),
            Cell::Error { text: "#DIV/0!".into() },
            Cell::Bool { value: true },
        ];
        assert_eq!(
            serde_json::to_string(&cells).unwrap(),
            r##"[{"kind":"number","text":"1.5E-2"},{"kind":"string","text":"Æble"},{"kind":"error","text":"#DIV/0!"},{"kind":"boolean","value":true}]"##
        );
    }

    #[test]
    fn the_builder_refuses_a_sheet_past_a_limit() {
        let mut b = SheetBuilder::default();
        assert_eq!(b.put(4999, 199, Some(Cell::number("1"))), Ok(()));
        assert_eq!(b.put(5000, 0, None), Err(ReadError::SheetTooLarge(Limit::Rows)));
        assert_eq!(b.put(0, 200, None), Err(ReadError::SheetTooLarge(Limit::Columns)));
        let sheet = SheetBuilder::default().finish("S".into(), false, false);
        assert!(sheet.rows.is_empty());
    }
}
