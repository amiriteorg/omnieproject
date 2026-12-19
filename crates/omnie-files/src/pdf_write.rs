//! Writing a document as a PDF (module 2): an offer to send a customer, and later a report. The webview says what
//! the document says, block by block and in the person's language, as it does for an export (ADR-0008 decision 9);
//! this lays the blocks out on A4 pages and writes the file format.
//!
//! The file is a plain PDF 1.7 that every reader opens. Its text is set in Helvetica and Helvetica-Bold, two of the
//! fonts every PDF reader has, so no font is embedded. Their WinAnsi encoding has the Danish letters and the rest of
//! Western European text. A letter it hasn't is written without its accent where it has one (ł as l, č as c), and
//! as `?` where it hasn't ([`printable`] says whether a text has such a letter). The text is measured with the
//! fonts' own widths (Adobe's Core 14 font metrics), so a long description wraps inside its column and an amount
//! sits flush right.
//!
//! The file holds text, lines and nothing else: no link, script, form, action, attachment or embedded file, so
//! nothing in it runs or fetches anything. What a block says is drawn as text, never read as an instruction.
//!
//! The same document gives the same bytes: no date or ID is written, so one export can be checked against another.
//! Every position is worked out in whole thousandths of a point, never in floating point.

use std::fmt::Write as _;

use serde::Deserialize;
use unicode_normalization::UnicodeNormalization;

/// The most blocks a document may have.
pub const MAX_BLOCKS: usize = 400;
/// The most rows a table may have: an offer's 50 types, or a report's 2,000 lines.
pub const MAX_ROWS: usize = 2_000;
/// The most columns a table may have.
pub const MAX_COLUMNS: usize = 8;
/// The most lines an address, the facts beside it or the sender's details may have.
pub const MAX_LINES: usize = 6;
/// The most rows of totals, and of lines to sign on.
pub const MAX_TOTALS: usize = 6;
pub const MAX_SIGN: usize = 3;
/// The most characters running text may have: an offer's terms run to a page or two.
pub const MAX_CHARS: usize = 20_000;
/// The most characters a table's cell, or the note under it, may have.
pub const MAX_CELL_CHARS: usize = 2_000;
/// The most characters a title or a heading may have: "Tilbud: " and a calculation's title of 200.
pub const MAX_TITLE_CHARS: usize = 300;
/// The most characters a line of an address, a fact, a line of the sender's, the footer or a line to sign on may
/// have; a column's head, and a total's label and amount, half as many. So every block but running text and a
/// table's rows fits on a page, and those two run on over pages.
pub const MAX_LINE_CHARS: usize = 160;
/// The most text a document may hold, every text's together, in bytes.
pub const MAX_TEXT_BYTES: usize = 1024 * 1024;
/// The most pages a document may run to.
pub const MAX_PAGES: usize = 200;
/// The most characters of a mark across each page ("UDKAST").
pub const MAX_MARK_CHARS: usize = 40;

/// A document to write: who it is from, what it says, and the footer on every page.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Document {
    /// What a reader's window calls it.
    pub title: String,
    /// The language it is in, `da` or `en`, which a screen reader reads it in.
    pub lang: String,
    /// Who it is from, across the top of the first page and in small at the top of the others.
    pub sender: Sender,
    /// A word set large and pale across every page, under the text: "UDKAST" on a draft. None on the real thing.
    #[serde(default)]
    pub mark: Option<String>,
    pub blocks: Vec<Block>,
    pub footer: Footer,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Sender {
    pub name: String,
    /// Address, phone, CVR and the like, at the top right of the first page.
    #[serde(default)]
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Footer {
    /// At the left of every page's foot.
    pub text: String,
    /// At the right: `{page}` is the page's number and `{pages}` how many there are ("Side {page} af {pages}").
    pub page: String,
}

/// A part of the document, from the top down.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Block {
    /// The document's title, large and bold.
    Title { text: String },
    /// A section's heading, kept on the page with what follows it.
    Heading { text: String },
    /// Running text. A line break starts a new paragraph.
    Text { text: String },
    /// Who it is to, at the left, and facts about it at the right (date, number, valid until).
    Addressed { to: Vec<String>, facts: Vec<Fact> },
    /// A table, its head repeated on each page it runs over.
    Table { columns: Vec<Column>, rows: Vec<TableRow> },
    /// Totals, flush right under a table: a strong one is bold, with a line over it.
    Totals { rows: Vec<TotalRow> },
    /// Lines to sign on, each with what it is for under it ("Dato og underskrift").
    Sign { lines: Vec<String> },
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Fact {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Column {
    pub label: String,
    /// Its share of the table's width, 1 to 12, and at least a twelfth of all the columns' shares.
    pub width: u8,
    /// Flush right: a figure.
    #[serde(default)]
    pub right: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TableRow {
    /// One per column.
    pub cells: Vec<String>,
    /// Smaller and grey under the first cell: a description.
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TotalRow {
    pub label: String,
    pub amount: String,
    #[serde(default)]
    pub strong: bool,
}

/// Why a document wasn't written. It names where, never what a text says.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PdfError {
    #[error("a document needs 1 to {MAX_BLOCKS} blocks")]
    Blocks,
    #[error("the language isn't da or en")]
    Lang,
    #[error(
        "block {0}: a table needs 1 to {MAX_COLUMNS} columns of width 1 to 12 (each at least a twelfth of them all), at most {MAX_ROWS} rows, and a cell for each column"
    )]
    Table(usize),
    #[error("block {0}: more lines than it may have")]
    Lines(usize),
    #[error("a text longer than it may be")]
    TooLong,
    #[error("more than {MAX_TEXT_BYTES} bytes of text")]
    TooLarge,
    #[error("more than {MAX_PAGES} pages")]
    Pages,
}

/// The document as the bytes of a `.pdf` file.
pub fn write_pdf(doc: &Document) -> Result<Vec<u8>, PdfError> {
    check(doc)?;
    let pages = lay_out(doc)?;
    Ok(file(doc, &pages))
}

/// Whether every letter of a text is one the PDF shows as it is: false where one is written without its accent or
/// as `?`. Characters that show as nothing (a zero-width space, a soft hyphen) are dropped, and change nothing seen.
pub fn printable(text: &str) -> bool {
    text.nfc().all(|c| c == '\n' || invisible(c) || win_ansi(c).is_some())
}

/// Characters that show as nothing, which the PDF leaves out: the soft hyphen (which Helvetica would draw as a hyphen),
/// zero-width spaces and joiners, direction marks and the byte-order mark.
fn invisible(c: char) -> bool {
    matches!(c, '\u{00ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

fn check(doc: &Document) -> Result<(), PdfError> {
    if doc.blocks.is_empty() || doc.blocks.len() > MAX_BLOCKS {
        return Err(PdfError::Blocks);
    }
    if doc.lang != "da" && doc.lang != "en" {
        return Err(PdfError::Lang);
    }
    if doc.sender.lines.len() > MAX_LINES {
        return Err(PdfError::Lines(0));
    }
    // Each text with the most characters it may have.
    let mut texts: Vec<(&str, usize)> = vec![
        (&doc.title, MAX_TITLE_CHARS),
        (&doc.sender.name, MAX_LINE_CHARS),
        (&doc.footer.text, MAX_LINE_CHARS / 2),
        (&doc.footer.page, MAX_LINE_CHARS / 2),
    ];
    texts.extend(doc.sender.lines.iter().map(|l| (l.as_str(), MAX_LINE_CHARS)));
    texts.extend(doc.mark.as_deref().map(|m| (m, MAX_MARK_CHARS)));
    let half = MAX_LINE_CHARS / 2;
    for (i, block) in doc.blocks.iter().enumerate() {
        match block {
            Block::Title { text } | Block::Heading { text } => texts.push((text, MAX_TITLE_CHARS)),
            Block::Text { text } => texts.push((text, MAX_CHARS)),
            Block::Addressed { to, facts } => {
                if to.len() > MAX_LINES || facts.len() > MAX_LINES {
                    return Err(PdfError::Lines(i));
                }
                texts.extend(to.iter().map(|l| (l.as_str(), MAX_LINE_CHARS)));
                texts.extend(
                    facts
                        .iter()
                        .flat_map(|f| [(f.label.as_str(), half), (f.value.as_str(), MAX_LINE_CHARS)]),
                );
            }
            Block::Table { columns, rows } => {
                let shares: u32 = columns.iter().map(|c| u32::from(c.width)).sum();
                let widths_ok = columns
                    .iter()
                    .all(|c| (1..=12).contains(&c.width) && u32::from(c.width) * 12 >= shares);
                let shape_ok = rows.iter().all(|r| r.cells.len() == columns.len());
                if columns.is_empty() || columns.len() > MAX_COLUMNS || rows.len() > MAX_ROWS || !widths_ok || !shape_ok
                {
                    return Err(PdfError::Table(i));
                }
                texts.extend(columns.iter().map(|c| (c.label.as_str(), half)));
                for row in rows {
                    texts.extend(row.cells.iter().map(|c| (c.as_str(), MAX_CELL_CHARS)));
                    texts.push((&row.note, MAX_CELL_CHARS));
                }
            }
            Block::Totals { rows } => {
                if rows.is_empty() || rows.len() > MAX_TOTALS {
                    return Err(PdfError::Lines(i));
                }
                texts.extend(
                    rows.iter()
                        .flat_map(|r| [(r.label.as_str(), half), (r.amount.as_str(), half)]),
                );
            }
            Block::Sign { lines } => {
                if lines.is_empty() || lines.len() > MAX_SIGN {
                    return Err(PdfError::Lines(i));
                }
                texts.extend(lines.iter().map(|l| (l.as_str(), MAX_LINE_CHARS)));
            }
        }
    }
    if texts.iter().any(|(t, most)| t.chars().count() > *most) {
        return Err(PdfError::TooLong);
    }
    if texts.iter().map(|(t, _)| t.len()).sum::<usize>() > MAX_TEXT_BYTES {
        return Err(PdfError::TooLarge);
    }
    Ok(())
}

// ── Text: WinAnsi bytes, measured with the fonts' widths ────────────────────────────────────────────────────────────

/// The WinAnsi code of a character the two fonts have, or none.
fn win_ansi(c: char) -> Option<u8> {
    let code = u32::from(c);
    if (0x20..0x7f).contains(&code) || (0xa0..=0xff).contains(&code) {
        return u8::try_from(code).ok();
    }
    // The codes Windows-1252 gives 0x80 to 0x9f.
    Some(match c {
        '€' => 0x80,
        '‚' => 0x82,
        'ƒ' => 0x83,
        '„' => 0x84,
        '…' => 0x85,
        '†' => 0x86,
        '‡' => 0x87,
        'ˆ' => 0x88,
        '‰' => 0x89,
        'Š' => 0x8a,
        '‹' => 0x8b,
        'Œ' => 0x8c,
        'Ž' => 0x8e,
        '‘' => 0x91,
        '’' => 0x92,
        '“' => 0x93,
        '”' => 0x94,
        '•' => 0x95,
        '–' => 0x96,
        '—' => 0x97,
        '˜' => 0x98,
        '™' => 0x99,
        'š' => 0x9a,
        '›' => 0x9b,
        'œ' => 0x9c,
        'ž' => 0x9e,
        'Ÿ' => 0x9f,
        _ => return None,
    })
}

/// A character as the bytes the PDF shows it with: itself, itself without its accent, a near letter, or `?`. A
/// control character, and the line and paragraph separators, are a space; what shows as nothing, and an accent left
/// over on its own, is left out.
fn push_char(out: &mut Vec<u8>, c: char) {
    if c.is_control() || c == '\u{2028}' || c == '\u{2029}' {
        out.push(b' ');
        return;
    }
    if invisible(c) || ('\u{0300}'..='\u{036f}').contains(&c) {
        return;
    }
    if let Some(b) = win_ansi(c) {
        out.push(b);
        return;
    }
    let near = match c {
        'ł' => Some(b'l'),
        'Ł' => Some(b'L'),
        'đ' => Some(b'd'),
        'Đ' => Some(b'D'),
        'ħ' => Some(b'h'),
        'Ħ' => Some(b'H'),
        'ı' => Some(b'i'),
        'ŧ' => Some(b't'),
        'Ŧ' => Some(b'T'),
        '\u{2010}' | '\u{2011}' | '\u{2212}' => Some(b'-'),
        '\u{202f}' => Some(0xa0),
        _ => None,
    };
    if let Some(b) = near {
        out.push(b);
        return;
    }
    // Its letters without their accents (č is c and a caron), where each of them is one the fonts have.
    let base: Option<Vec<u8>> = c
        .nfkd()
        .filter(|d| !('\u{0300}'..='\u{036f}').contains(d))
        .map(win_ansi)
        .collect();
    match base {
        Some(bytes) if !bytes.is_empty() => out.extend(bytes),
        _ => out.push(b'?'),
    }
}

/// One line of text as the PDF shows it: line breaks and other control characters are spaces. An accent typed apart
/// from its letter (e and a combining acute) is put together with it first, as é.
fn encode(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len());
    for c in text.nfc() {
        push_char(&mut out, c);
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Font {
    Regular,
    Bold,
}

impl Font {
    const fn resource(self) -> &'static str {
        match self {
            Font::Regular => "F1",
            Font::Bold => "F2",
        }
    }
}

/// A glyph's advance, in thousandths of the font's size.
fn advance(font: Font, byte: u8) -> i64 {
    let table = match font {
        Font::Regular => &REGULAR,
        Font::Bold => &BOLD,
    };
    byte.checked_sub(32)
        .and_then(|i| table.get(usize::from(i)))
        .map_or(0, |w| i64::from(*w))
}

/// How many lines, as a length to multiply a leading by.
fn count<T>(lines: &[T]) -> i64 {
    i64::try_from(lines.len()).unwrap_or(i64::MAX / 2)
}

/// How wide a line is at `size` (thousandths of a point), in thousandths of a point.
fn width(font: Font, size: i64, bytes: &[u8]) -> i64 {
    bytes.iter().map(|b| advance(font, *b)).sum::<i64>() * size / 1000
}

/// A text broken into lines no wider than `max`: at spaces, and inside a word only where the word alone is wider. A
/// line break starts a new line; an empty text is no line.
fn wrap(font: Font, size: i64, text: &str, max: i64) -> Vec<Vec<u8>> {
    // Widths are added up in thousandths of the size, and compared with the line's width in the same units.
    let room = max.saturating_mul(1000) / size.max(1);
    let space = advance(font, b' ');
    let mut lines = Vec::new();
    for paragraph in text.split('\n') {
        let mut line: Vec<u8> = Vec::new();
        let mut used = 0;
        for word in encode(paragraph).split(|b| *b == b' ').filter(|w| !w.is_empty()) {
            let wide: i64 = word.iter().map(|b| advance(font, *b)).sum();
            if !line.is_empty() && used + space + wide <= room {
                line.push(b' ');
                line.extend_from_slice(word);
                used += space + wide;
                continue;
            }
            if !line.is_empty() {
                lines.push(std::mem::take(&mut line));
                used = 0;
            }
            // A word wider than a line on its own is broken where it reaches the edge.
            for &b in word {
                let w = advance(font, b);
                if used + w > room && !line.is_empty() {
                    lines.push(std::mem::take(&mut line));
                    used = 0;
                }
                line.push(b);
                used += w;
            }
        }
        if !line.is_empty() {
            lines.push(line);
        }
    }
    lines
}

// ── Layout: A4, in thousandths of a point, measured down from the page's top ─────────────────────────────────────────

const PAGE_WIDTH: i64 = 595_276;
const PAGE_HEIGHT: i64 = 841_890;
/// 20 mm each side.
const MARGIN: i64 = 56_693;
const CONTENT: i64 = PAGE_WIDTH - 2 * MARGIN;
/// Where the text stops: 24 mm above the page's foot, which has the footer.
const BOTTOM: i64 = PAGE_HEIGHT - 68_031;
/// The footer's baseline: 12 mm above the foot.
const FOOTER: i64 = PAGE_HEIGHT - 34_016;

/// "…" in WinAnsi.
const ELLIPSIS: u8 = 0x85;

const INK: &str = "0.106 0.114 0.129";
const MUTED: &str = "0.42 0.44 0.47";
const HAIRLINE: &str = "0.82 0.83 0.85";
const MARK: &str = "0.93 0.93 0.94";

#[derive(Debug, Clone, Copy)]
struct Style {
    font: Font,
    /// Thousandths of a point.
    size: i64,
    /// From one baseline to the next.
    leading: i64,
    color: &'static str,
}

impl Style {
    /// From the top of a line to its baseline.
    const fn ascent(self) -> i64 {
        self.size * 4 / 5 + (self.leading - self.size) / 2
    }
}

const BODY: Style = Style {
    font: Font::Regular,
    size: 10_000,
    leading: 14_500,
    color: INK,
};
const SMALL: Style = Style {
    font: Font::Regular,
    size: 8_500,
    leading: 12_000,
    color: MUTED,
};
const SMALL_BOLD: Style = Style {
    font: Font::Bold,
    ..SMALL
};
const TITLE: Style = Style {
    font: Font::Bold,
    size: 22_000,
    leading: 27_000,
    color: INK,
};
const HEADING: Style = Style {
    font: Font::Bold,
    size: 11_500,
    leading: 16_000,
    color: INK,
};
const SENDER: Style = Style {
    font: Font::Bold,
    size: 15_000,
    leading: 19_000,
    color: INK,
};
const STRONG: Style = Style {
    font: Font::Bold,
    size: 11_000,
    leading: 16_000,
    color: INK,
};
const FOOT: Style = Style {
    font: Font::Regular,
    size: 8_000,
    leading: 10_000,
    color: MUTED,
};

/// Space between columns of a table, and between a label and its figure.
const GUTTER: i64 = 10_000;
/// Space above and below a table's row.
const ROW_PAD: i64 = 5_000;
/// Where a new page's text starts, under the sender's name in small; and the room it has.
const PAGE_TOP: i64 = MARGIN + SMALL.leading + 14_000;
const FRESH_ROOM: i64 = BOTTOM - PAGE_TOP;

#[derive(Debug, Clone)]
enum Op {
    /// A line of text whose baseline is `y` down from the page's top.
    Text {
        x: i64,
        y: i64,
        style: Style,
        text: Vec<u8>,
    },
    Rule {
        x1: i64,
        x2: i64,
        y: i64,
        weight: i64,
        color: &'static str,
    },
}

struct Layout<'a> {
    doc: &'a Document,
    pages: Vec<Vec<Op>>,
    /// Down from the current page's top, to where the next block starts.
    y: i64,
    /// Where the current page's text starts: a page with nothing past it needs no new page.
    top: i64,
}

impl Layout<'_> {
    /// Draws on the current page: the first is made before anything is drawn.
    fn draw(&mut self, op: Op) {
        if let Some(page) = self.pages.last_mut() {
            page.push(op);
        }
    }

    fn text(&mut self, x: i64, top: i64, style: Style, text: Vec<u8>) {
        let y = top + style.ascent();
        self.draw(Op::Text { x, y, style, text });
    }

    fn text_right(&mut self, right: i64, top: i64, style: Style, text: Vec<u8>) {
        let x = right - width(style.font, style.size, &text);
        self.text(x, top, style, text);
    }

    fn rule(&mut self, x1: i64, x2: i64, y: i64, weight: i64, color: &'static str) {
        self.draw(Op::Rule {
            x1,
            x2,
            y,
            weight,
            color,
        });
    }

    /// A new page, its top with the sender's name in small.
    fn new_page(&mut self) -> Result<(), PdfError> {
        if self.pages.len() >= MAX_PAGES {
            return Err(PdfError::Pages);
        }
        self.pages.push(Vec::new());
        // The sender's name, on one line: ending in "…" where it is longer (the first page has it whole).
        let ellipsis = width(SMALL.font, SMALL.size, &[ELLIPSIS]);
        let mut lines = wrap(SMALL.font, SMALL.size, &self.doc.sender.name, CONTENT - ellipsis).into_iter();
        if let Some(mut name) = lines.next() {
            if lines.next().is_some() {
                name.push(ELLIPSIS);
            }
            self.text(MARGIN, MARGIN, SMALL, name);
        }
        self.y = PAGE_TOP;
        self.top = self.y;
        Ok(())
    }

    /// Room for `height` more on this page, or a new page: where something is drawn on this one already, or the new
    /// page holds it (the first page has less room, under the sender). Never a new page for a block taller than a page:
    /// what may be that tall runs on a line at a time.
    fn room(&mut self, height: i64) -> Result<(), PdfError> {
        if self.y + height > BOTTOM && (self.y > self.top || height <= FRESH_ROOM) {
            self.new_page()?;
        }
        Ok(())
    }

    fn lines(&mut self, x: i64, max: i64, style: Style, text: &str) -> Result<(), PdfError> {
        for line in wrap(style.font, style.size, text, max) {
            self.line(x, style, line)?;
        }
        Ok(())
    }

    /// One line at the left, on this page or the next.
    fn line(&mut self, x: i64, style: Style, line: Vec<u8>) -> Result<(), PdfError> {
        self.room(style.leading)?;
        let y = self.y;
        self.text(x, y, style, line);
        self.y += style.leading;
        Ok(())
    }

    fn sender(&mut self) {
        let doc = self.doc;
        self.pages.push(Vec::new());
        let half = CONTENT / 2;
        let name = wrap(SENDER.font, SENDER.size, &doc.sender.name, half);
        let mut left = MARGIN;
        for line in name {
            self.text(MARGIN, left, SENDER, line);
            left += SENDER.leading;
        }
        let mut right = MARGIN + 3_000;
        for detail in &doc.sender.lines {
            for line in wrap(SMALL.font, SMALL.size, detail, half - GUTTER) {
                self.text_right(PAGE_WIDTH - MARGIN, right, SMALL, line);
                right += SMALL.leading;
            }
        }
        self.y = left.max(right) + 40_000;
        self.top = self.y;
    }

    fn block(&mut self, block: &Block) -> Result<(), PdfError> {
        match block {
            Block::Title { text } => {
                let lines = wrap(TITLE.font, TITLE.size, text, CONTENT);
                let count = i64::try_from(lines.len()).unwrap_or(i64::MAX);
                self.room(TITLE.leading.saturating_mul(count))?;
                for line in lines {
                    let y = self.y;
                    self.text(MARGIN, y, TITLE, line);
                    self.y += TITLE.leading;
                }
                self.y += 12_000;
            }
            Block::Heading { text } => {
                self.y += 14_000;
                // Kept with what follows it: room for itself and three lines of text.
                self.room(HEADING.leading + 3 * BODY.leading)?;
                self.lines(MARGIN, CONTENT, HEADING, text)?;
                self.y += 2_000;
            }
            Block::Text { text } => {
                for paragraph in text.split('\n') {
                    if paragraph.trim().is_empty() {
                        self.y += BODY.leading / 2;
                        continue;
                    }
                    self.lines(MARGIN, CONTENT, BODY, paragraph)?;
                    self.y += 5_000;
                }
                self.y += 6_000;
            }
            Block::Addressed { to, facts } => self.addressed(to, facts)?,
            Block::Table { columns, rows } => self.table(columns, rows)?,
            Block::Totals { rows } => self.totals(rows)?,
            Block::Sign { lines } => self.sign(lines)?,
        }
        Ok(())
    }

    fn addressed(&mut self, to: &[String], facts: &[Fact]) -> Result<(), PdfError> {
        let left_width = CONTENT * 11 / 20;
        let facts_x = MARGIN + left_width + GUTTER;
        let right = PAGE_WIDTH - MARGIN;
        let facts_width = right - facts_x;
        // Each fact's label in the first two fifths of its column, its value flush right in the rest.
        let label_width = facts_width * 2 / 5;
        let value_width = facts_width - label_width - GUTTER;
        let to_lines: Vec<Vec<u8>> = to
            .iter()
            .flat_map(|l| wrap(BODY.font, BODY.size, l, left_width))
            .collect();
        // Each fact's label and value in lines, and the height of the taller.
        struct FactLines {
            labels: Vec<Vec<u8>>,
            values: Vec<Vec<u8>>,
            height: i64,
        }
        let fact_lines: Vec<FactLines> = facts
            .iter()
            .map(|f| {
                let labels = wrap(SMALL.font, SMALL.size, &f.label, label_width);
                let values = wrap(BODY.font, BODY.size, &f.value, value_width);
                let height = (count(&labels) * SMALL.leading)
                    .max(count(&values) * BODY.leading)
                    .max(BODY.leading);
                FactLines { labels, values, height }
            })
            .collect();
        let height = (count(&to_lines) * BODY.leading).max(fact_lines.iter().map(|f| f.height).sum());
        if height > FRESH_ROOM {
            // Taller than a page: the address, then the facts under it, a line at a time.
            for line in to.iter().flat_map(|l| wrap(BODY.font, BODY.size, l, CONTENT)) {
                self.line(MARGIN, BODY, line)?;
            }
            self.y += BODY.leading / 2;
            for fact in facts {
                for line in wrap(SMALL.font, SMALL.size, &fact.label, CONTENT) {
                    self.line(MARGIN, SMALL, line)?;
                }
                for line in wrap(BODY.font, BODY.size, &fact.value, CONTENT) {
                    self.line(MARGIN, BODY, line)?;
                }
            }
            self.y += 26_000;
            return Ok(());
        }
        self.room(height)?;
        let start = self.y;
        let mut y = start;
        for line in to_lines {
            self.text(MARGIN, y, BODY, line);
            y += BODY.leading;
        }
        let mut fy = start;
        for FactLines {
            labels,
            values,
            height: h,
        } in fact_lines
        {
            // The label's first line sits on the value's first baseline, smaller.
            let mut ly = fy + BODY.ascent() - SMALL.ascent();
            for label in labels {
                self.text(facts_x, ly, SMALL, label);
                ly += SMALL.leading;
            }
            let mut vy = fy;
            for value in values {
                self.text_right(right, vy, BODY, value);
                vy += BODY.leading;
            }
            fy += h;
        }
        self.y = start + height + 26_000;
        Ok(())
    }

    fn table(&mut self, columns: &[Column], rows: &[TableRow]) -> Result<(), PdfError> {
        let shares: i64 = columns.iter().map(|c| i64::from(c.width)).sum();
        let gutters = i64::try_from(columns.len() - 1).unwrap_or(0) * GUTTER;
        let usable = CONTENT - gutters;
        // Each column's left edge and width; the last takes what rounding left over.
        let mut spans = Vec::with_capacity(columns.len());
        let mut x = MARGIN;
        for (i, column) in columns.iter().enumerate() {
            let w = if i + 1 == columns.len() {
                PAGE_WIDTH - MARGIN - x
            } else {
                usable * i64::from(column.width) / shares
            };
            spans.push((x, w));
            x += w + GUTTER;
        }
        let heads: Vec<Vec<Vec<u8>>> = columns
            .iter()
            .zip(&spans)
            .map(|(c, (_, w))| wrap(SMALL_BOLD.font, SMALL_BOLD.size, &c.label, *w))
            .collect();
        let head_height = i64::try_from(heads.iter().map(Vec::len).max().unwrap_or(0).max(1)).unwrap_or(1)
            * SMALL_BOLD.leading
            + 3_000;
        // The head, kept with the first line of a row.
        let head = |layout: &mut Self| -> Result<(), PdfError> {
            layout.room(head_height + BODY.leading + 2 * ROW_PAD)?;
            let top = layout.y;
            for ((column, (x, w)), lines) in columns.iter().zip(&spans).zip(&heads) {
                let mut y = top;
                for line in lines {
                    if column.right {
                        layout.text_right(x + w, y, SMALL_BOLD, line.clone());
                    } else {
                        layout.text(*x, y, SMALL_BOLD, line.clone());
                    }
                    y += SMALL_BOLD.leading;
                }
            }
            layout.y = top + head_height;
            let y = layout.y;
            layout.rule(MARGIN, PAGE_WIDTH - MARGIN, y, 800, INK);
            Ok(())
        };
        // What a new page holds under its head.
        let page_room = FRESH_ROOM - head_height;
        head(self)?;
        for row in rows {
            // Each column's lines; the first has the note under its text.
            let mut cells: Vec<Vec<(Style, Vec<u8>)>> = row
                .cells
                .iter()
                .zip(&spans)
                .map(|(text, (_, w))| {
                    wrap(BODY.font, BODY.size, text, *w)
                        .into_iter()
                        .map(|l| (BODY, l))
                        .collect()
                })
                .collect();
            if let (Some(first), Some((_, w))) = (cells.first_mut(), spans.first()) {
                first.extend(
                    wrap(SMALL.font, SMALL.size, &row.note, *w)
                        .into_iter()
                        .map(|l| (SMALL, l)),
                );
            }
            let height = cells
                .iter()
                .map(|lines| lines.iter().map(|(s, _)| s.leading).sum::<i64>())
                .max()
                .unwrap_or(0)
                .max(BODY.leading)
                + 2 * ROW_PAD;
            // A row a page holds starts on the next page where this one hasn't room for it; a taller one starts
            // here, where there is room for a few lines, and runs on, its head repeated.
            let fits_here = self.y + height <= BOTTOM;
            let page_holds_it = height <= page_room;
            let little_room = BOTTOM - self.y < 3 * BODY.leading + 2 * ROW_PAD;
            if !fits_here && self.y > self.top && (page_holds_it || little_room) {
                self.new_page()?;
                head(self)?;
            }
            let mut next = vec![0_usize; cells.len()];
            loop {
                let top = self.y + ROW_PAD;
                let mut band = BODY.leading;
                let mut done = true;
                for (((column, (x, w)), lines), at) in columns.iter().zip(&spans).zip(&cells).zip(next.iter_mut()) {
                    let mut y = top;
                    while let Some((style, line)) = lines.get(*at) {
                        if y + style.leading > BOTTOM && y > top {
                            done = false;
                            break;
                        }
                        if column.right {
                            self.text_right(x + w, y, *style, line.clone());
                        } else {
                            self.text(*x, y, *style, line.clone());
                        }
                        y += style.leading;
                        *at += 1;
                    }
                    band = band.max(y - top);
                }
                self.y = top + band + ROW_PAD;
                if done {
                    break;
                }
                self.new_page()?;
                head(self)?;
            }
            let y = self.y;
            self.rule(MARGIN, PAGE_WIDTH - MARGIN, y, 400, HAIRLINE);
        }
        self.y += 4_000;
        Ok(())
    }

    fn totals(&mut self, rows: &[TotalRow]) -> Result<(), PdfError> {
        let block = CONTENT * 9 / 20;
        let x = PAGE_WIDTH - MARGIN - block;
        let right = PAGE_WIDTH - MARGIN;
        // Each total: its style, its label and its amount in lines, whether the amount sits beside the label (or, too
        // wide for that, under it), and whether it is strong.
        struct Laid {
            style: Style,
            label: Vec<Vec<u8>>,
            amount: Vec<Vec<u8>>,
            beside: bool,
            strong: bool,
            height: i64,
        }
        let laid: Vec<Laid> = rows
            .iter()
            .map(|r| {
                let style = if r.strong { STRONG } else { BODY };
                let amount = encode(&r.amount);
                let wide = width(style.font, style.size, &amount);
                let beside = wide <= block * 2 / 3 - GUTTER;
                let (label, amount) = if beside {
                    (
                        wrap(style.font, style.size, &r.label, block - wide - GUTTER),
                        vec![amount],
                    )
                } else {
                    (
                        wrap(style.font, style.size, &r.label, block),
                        wrap(style.font, style.size, &r.amount, block),
                    )
                };
                let lines = if beside {
                    count(&label).max(1)
                } else {
                    count(&label) + count(&amount)
                };
                let height = lines * style.leading + if r.strong { 6_000 } else { 0 };
                Laid {
                    style,
                    label,
                    amount,
                    beside,
                    strong: r.strong,
                    height,
                }
            })
            .collect();
        // Kept together where a page holds them all.
        let all: i64 = laid.iter().map(|l| l.height).sum::<i64>() + 6_000;
        if all <= FRESH_ROOM {
            self.room(all)?;
        }
        self.y += 6_000;
        for Laid {
            style,
            label,
            amount,
            beside,
            strong,
            height,
        } in laid
        {
            self.room(height)?;
            if strong {
                self.y += 3_000;
                let y = self.y;
                self.rule(x, right, y, 800, INK);
                self.y += 3_000;
            }
            let top = self.y;
            for line in label {
                let y = self.y;
                self.text(x, y, style, line);
                self.y += style.leading;
            }
            let mut y = if beside { top } else { self.y };
            for line in amount {
                self.text_right(right, y, style, line);
                y += style.leading;
            }
            self.y = self.y.max(y);
        }
        self.y += 10_000;
        Ok(())
    }

    fn sign(&mut self, lines: &[String]) -> Result<(), PdfError> {
        let columns = count(lines).max(1);
        let gap = 24_000;
        let w = (CONTENT - gap * (columns - 1)) / columns;
        let labels: Vec<Vec<Vec<u8>>> = lines.iter().map(|l| wrap(SMALL.font, SMALL.size, l, w)).collect();
        let tallest = labels.iter().map(|l| count(l)).max().unwrap_or(0);
        // Room to sign above the line, and every label's lines under it.
        let height = 44_000 + tallest * SMALL.leading;
        self.room(height)?;
        let line_y = self.y + 40_000;
        for (i, label) in labels.into_iter().enumerate() {
            let x = MARGIN + i64::try_from(i).unwrap_or(0) * (w + gap);
            self.rule(x, x + w, line_y, 500, INK);
            let mut y = line_y + 4_000;
            for line in label {
                self.text(x, y, SMALL, line);
                y += SMALL.leading;
            }
        }
        self.y += height + 10_000;
        Ok(())
    }
}

fn lay_out(doc: &Document) -> Result<Vec<Vec<Op>>, PdfError> {
    let mut layout = Layout {
        doc,
        pages: Vec::new(),
        y: MARGIN,
        top: MARGIN,
    };
    layout.sender();
    for block in &doc.blocks {
        layout.block(block)?;
    }
    Ok(layout.pages)
}

// ── The file ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/// A length in thousandths of a point as PDF writes a number: "56.693", "-3", "0.5".
fn num(v: i64) -> String {
    let sign = if v < 0 { "-" } else { "" };
    let abs = v.unsigned_abs();
    let whole = abs / 1000;
    let frac = abs % 1000;
    if frac == 0 {
        return format!("{sign}{whole}");
    }
    let digits = format!("{frac:03}");
    format!("{sign}{whole}.{}", digits.trim_end_matches('0'))
}

/// Bytes as a PDF literal string: the three characters PDF reads specially escaped, and every byte past ASCII as
/// an octal escape, so the file's text is ASCII.
fn literal(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() + 2);
    out.push('(');
    for &b in bytes {
        match b {
            b'(' | b')' | b'\\' => {
                out.push('\\');
                out.push(char::from(b));
            }
            0x20..=0x7e => out.push(char::from(b)),
            _ => {
                let _ = write!(out, "\\{b:03o}");
            }
        }
    }
    out.push(')');
    out
}

/// A text as a PDF text string for the document's information: UTF-16, so the title keeps every letter.
fn text_string(text: &str) -> String {
    let mut out = String::from("<FEFF");
    for unit in text.encode_utf16() {
        if unit < 0x20 {
            out.push_str("0020");
        } else {
            let _ = write!(out, "{unit:04X}");
        }
    }
    out.push('>');
    out
}

fn content(doc: &Document, ops: &[Op], number: usize, pages: usize) -> String {
    let mut s = String::new();
    if let Some(mark) = doc.mark.as_deref().filter(|m| !m.trim().is_empty()) {
        // Large and pale across the page, at 45 degrees, drawn first so the text stays on top of it.
        let bytes = encode(mark);
        let units: i64 = bytes.iter().map(|b| advance(Font::Bold, *b)).sum::<i64>().max(1);
        // At most 110 points, and no wider than 640 points along the diagonal.
        let size = (640_000_i64 * 1000 / units).min(110_000);
        let w = units * size / 1000;
        let _ = writeln!(
            s,
            "q {MARK} rg 0.7071 0.7071 -0.7071 0.7071 {} {} cm BT /F2 {} Tf {} {} Td {} Tj ET Q",
            num(PAGE_WIDTH / 2),
            num(PAGE_HEIGHT / 2),
            num(size),
            num(-w / 2),
            num(-size * 7 / 20),
            literal(&bytes),
        );
    }
    for op in ops {
        match op {
            Op::Text { x, y, style, text } => {
                let _ = writeln!(
                    s,
                    "BT {} rg /{} {} Tf {} {} Td {} Tj ET",
                    style.color,
                    style.font.resource(),
                    num(style.size),
                    num(*x),
                    num(PAGE_HEIGHT - y),
                    literal(text),
                );
            }
            Op::Rule {
                x1,
                x2,
                y,
                weight,
                color,
            } => {
                let _ = writeln!(
                    s,
                    "{} w {color} RG {} {} m {} {} l S",
                    num(*weight),
                    num(*x1),
                    num(PAGE_HEIGHT - y),
                    num(*x2),
                    num(PAGE_HEIGHT - y),
                );
            }
        }
    }
    // The foot: the page's number at the right, and the document's text at the left, wrapped short of the number.
    let page = encode(
        &doc.footer
            .page
            .replace("{page}", &number.to_string())
            .replace("{pages}", &pages.to_string()),
    );
    let page_width = width(FOOT.font, FOOT.size, &page).min(CONTENT / 2);
    let mut foot = vec![(PAGE_WIDTH - MARGIN - page_width, FOOTER, page)];
    let mut y = FOOTER;
    for line in wrap(FOOT.font, FOOT.size, &doc.footer.text, CONTENT - page_width - GUTTER) {
        foot.push((MARGIN, y, line));
        y += FOOT.leading;
    }
    for (x, y, text) in foot {
        let _ = writeln!(
            s,
            "BT {} rg /F1 {} Tf {} {} Td {} Tj ET",
            FOOT.color,
            num(FOOT.size),
            num(x),
            num(PAGE_HEIGHT - y),
            literal(&text),
        );
    }
    s
}

fn file(doc: &Document, pages: &[Vec<Op>]) -> Vec<u8> {
    // 1 the catalog, 2 the page tree, 3 and 4 the fonts, 5 the information, then each page and its content.
    let count = pages.len();
    let mut objects: Vec<String> = Vec::with_capacity(5 + 2 * count);
    let kids: Vec<String> = (0..count).map(|i| format!("{} 0 R", 6 + 2 * i)).collect();
    objects.push(format!(
        "<< /Type /Catalog /Pages 2 0 R /Lang {} /ViewerPreferences << /DisplayDocTitle true >> >>",
        literal(doc.lang.as_bytes()),
    ));
    objects.push(format!(
        "<< /Type /Pages /Kids [{}] /Count {count} /MediaBox [0 0 {} {}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>",
        kids.join(" "),
        num(PAGE_WIDTH),
        num(PAGE_HEIGHT),
    ));
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_owned());
    objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>".to_owned());
    objects.push(format!("<< /Title {} /Producer (Omnie) >>", text_string(&doc.title)));
    for (i, ops) in pages.iter().enumerate() {
        objects.push(format!("<< /Type /Page /Parent 2 0 R /Contents {} 0 R >>", 7 + 2 * i));
        let stream = content(doc, ops, i + 1, count);
        objects.push(format!("<< /Length {} >>\nstream\n{stream}endstream", stream.len()));
    }

    let mut out = String::from("%PDF-1.7\n");
    let mut offsets = Vec::with_capacity(objects.len());
    // A comment of bytes past ASCII would mark the file as binary; every byte here is ASCII, so none is needed.
    for (i, object) in objects.iter().enumerate() {
        offsets.push(out.len());
        let _ = write!(out, "{} 0 obj\n{object}\nendobj\n", i + 1);
    }
    let xref = out.len();
    let _ = write!(out, "xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1);
    for offset in offsets {
        let _ = writeln!(out, "{offset:010} 00000 n ");
    }
    let _ = write!(
        out,
        "trailer\n<< /Size {} /Root 1 0 R /Info 5 0 R >>\nstartxref\n{xref}\n%%EOF\n",
        objects.len() + 1
    );
    out.into_bytes()
}

// Helvetica's and Helvetica-Bold's advances for WinAnsi codes 32 to 255, in thousandths of the size: Adobe's
// Core 14 font metrics (Helvetica.afm and Helvetica-Bold.afm, © Adobe Systems Incorporated, which may be used for
// any purpose). The codes WinAnsi leaves undefined are 0; no text is written with them.
const REGULAR: [u16; 224] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, //
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, //
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, //
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, //
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, //
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0, //
    556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, //
    0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667, //
    278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, //
    400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, //
    667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, //
    722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, //
    556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, //
    556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500, //
];
const BOLD: [u16; 224] = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, //
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, //
    975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, //
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, //
    333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, //
    611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0, //
    556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, //
    0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667, //
    278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, //
    400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, //
    722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, //
    722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, //
    556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, //
    611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556, //
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn danish_text_is_written_as_it_is_and_other_letters_as_near_as_the_fonts_go() {
        assert_eq!(
            encode("Æblegrød på 25 m² – 1.000 €"),
            b"\xc6blegr\xf8d p\xe5 25 m\xb2 \x96 1.000 \x80"
        );
        assert_eq!(encode("Łukasz Dvořák"), b"Lukasz Dvor\xe1k");
        assert_eq!(encode("ﬁn"), b"fin");
        assert_eq!(encode("a\tb\nc"), b"a b c");
        assert_eq!(encode("日本"), b"??");
        assert!(printable("Æblegrød på 25 m²\nnæste linje"));
        assert!(!printable("Dvořák"));
        // An accent typed apart is put with its letter; one that has no letter to go with is left out.
        assert_eq!(encode("e\u{301}"), b"\xe9");
        assert!(printable("e\u{301}"));
        assert_eq!(encode("q\u{301}"), b"q");
        assert!(!printable("q\u{301}"));
        // What shows as nothing stays nothing: never a "?" or a hyphen in the middle of a word.
        assert_eq!(encode("a\u{200b}b\u{ad}c\u{feff}\u{200e}d"), b"abcd");
        assert!(printable("a\u{200b}b\u{ad}c"));
        assert_eq!(encode("a\u{2028}b"), b"a b");
    }

    #[test]
    fn widths_are_the_fonts_own() {
        // "Hello" in Helvetica: H 722, e 556, l 222, l 222, o 556.
        assert_eq!(width(Font::Regular, 10_000, b"Hello"), 22_780);
        assert_eq!(width(Font::Bold, 1_000, b"0123456789"), 5_560);
    }

    #[test]
    fn text_wraps_at_spaces_and_inside_a_word_only_where_it_must() {
        let lines = wrap(Font::Regular, 10_000, "en to tre fire fem", 60_000);
        assert!(
            lines.iter().all(|l| width(Font::Regular, 10_000, l) <= 60_000),
            "{lines:?}"
        );
        assert_eq!(lines.join(&b' '), b"en to tre fire fem");
        let long = wrap(Font::Regular, 10_000, "Altanbeklædningsplademontagesættet", 50_000);
        assert!(long.len() > 1);
        assert!(long.iter().all(|l| width(Font::Regular, 10_000, l) <= 50_000));
        assert_eq!(long.concat(), encode("Altanbeklædningsplademontagesættet"));
        assert_eq!(
            wrap(Font::Regular, 10_000, "a\nb", 100_000),
            vec![b"a".to_vec(), b"b".to_vec()]
        );
        assert!(wrap(Font::Regular, 10_000, "", 100_000).is_empty());
    }

    #[test]
    fn numbers_and_strings_are_written_as_pdf_reads_them() {
        assert_eq!(num(56_693), "56.693");
        assert_eq!(num(-3_000), "-3");
        assert_eq!(num(500), "0.5");
        assert_eq!(literal(b"a(b)c\\\xe6"), "(a\\(b\\)c\\\\\\346)");
        assert_eq!(text_string("Å"), "<FEFF00C5>");
    }
}
