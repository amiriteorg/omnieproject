//! What decoding one `.xls` formula costs calamine 0.39, worked out from its tokens.
//!
//! calamine decodes every formula into text when it opens a workbook (`parse_formula` in its `xls.rs`), and
//! some tokens rewrite the text built so far: a space attribute (`PtgAttrSpace`, 4 bytes) inserts up to 255
//! characters one at a time at the start of its operand, a parenthesis or unary sign inserts one there, and an
//! operator, a sum or a function moves its operands' text. Each of those moves everything after the insertion
//! point, so a formula of 2,000 space attributes takes seconds, and the time grows with the square of its
//! length.
//!
//! [`cost`] walks the tokens as calamine does (the same sizes, BIFF8 or earlier) and bounds the formula's text
//! and those moves. The caller adds the moves up over every formula calamine decodes and refuses a workbook
//! past a budget. Where calamine would stop on a token, the walk stops too.

use std::fmt::Write as _;

use crate::error::ReadError;

/// `PtgAttrSpace` tokens in one formula, at most. Excel writes one for each run of spaces or line breaks the
/// user typed into the formula.
pub(crate) const MAX_SPACE_TOKENS: u64 = 256;

/// calamine's function table (`FTAB_LEN`), and its longest name ("CUBEMEMBERPROPERTY").
const FUNCTIONS: u16 = 485;
const FUNCTION_NAME: u64 = 18;

/// The longest cell reference text: `$` column (up to 3 letters) `$` row (up to 5 digits), and an area's two.
const REF: u64 = 10;
const AREA: u64 = 2 * REF + 1;

/// What a formula's decoding knows of the workbook.
pub(crate) struct Context<'a> {
    /// BIFF8; earlier versions have shorter references.
    pub(crate) biff8: bool,
    /// The bytes of each defined name, in order (a name token refers to one by index).
    pub(crate) names: &'a [u64],
    /// The bytes of the longest sheet name as a formula quotes it.
    pub(crate) sheet: u64,
}

/// A formula's cost.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Cost {
    /// An upper bound on its text, in bytes.
    pub(crate) text: u64,
    /// An upper bound on the bytes calamine moves while it builds the text.
    pub(crate) moves: u64,
}

fn u16_at(b: &[u8], o: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*b.get(o)?, *b.get(o + 1)?]))
}

fn u32_at(b: &[u8], o: usize) -> Option<u32> {
    Some(u32::from_le_bytes([
        *b.get(o)?,
        *b.get(o + 1)?,
        *b.get(o + 2)?,
        *b.get(o + 3)?,
    ]))
}

/// The decimal text of a double, as calamine writes it (`{}`), in bytes: up to 327 for a tiny one.
fn float_len(bytes: &[u8]) -> u64 {
    struct Count(u64);
    impl std::fmt::Write for Count {
        fn write_str(&mut self, s: &str) -> std::fmt::Result {
            self.0 = self.0.saturating_add(u64::try_from(s.len()).unwrap_or(u64::MAX));
            Ok(())
        }
    }
    let mut raw = [0u8; 8];
    for (to, from) in raw.iter_mut().zip(bytes) {
        *to = *from;
    }
    let mut count = Count(0);
    let _ = write!(count, "{}", f64::from_le_bytes(raw));
    count.0
}

/// The cost of a formula as a `Formula`, `ShrFmla` or `Array` record holds it: `cce`, then the tokens.
pub(crate) fn cost(formula: &[u8], cx: &Context<'_>) -> Result<Cost, ReadError> {
    let cce = u16_at(formula, 0).map_or(0, usize::from);
    // calamine panics on a cce past the record's end, and the workbook isn't read.
    let mut rgce = formula.get(2..2 + cce).unwrap_or(&[]);
    // Text pushed so far, operations that move it, and characters inserted one at a time.
    let mut text: u64 = 0;
    let mut moves: u64 = 0;
    let mut inserted: u64 = 0;
    let mut space_tokens: u64 = 0;
    let wide = |pre: usize, biff8: usize| if cx.biff8 { biff8 } else { pre };
    while let Some((&ptg, rest)) = rgce.split_first() {
        // (operand bytes, text it adds, whether it moves the text built so far)
        let (size, adds, moving): (usize, u64, bool) = match ptg {
            0x3A | 0x5A | 0x7A | 0x3C | 0x5C | 0x7C => (6, cx.sheet + 1 + REF, false),
            0x3B | 0x5B | 0x7B | 0x3D | 0x5D | 0x7D => (10, cx.sheet + 1 + AREA, false),
            0x01 => (4, 0, false),
            0x03..=0x11 => (0, 2, true),
            0x12 | 0x13 | 0x15 => (0, 2, true),
            0x14 => (0, 1, false),
            0x16 => (0, 0, false),
            0x17 => {
                let Some(&cch) = rest.first() else { break };
                let cch = usize::from(cch);
                let size = if cx.biff8 {
                    let wide_chars = rest.get(1).is_some_and(|flags| flags & 1 != 0);
                    2 + cch * if wide_chars { 2 } else { 1 }
                } else {
                    1 + cch
                };
                // Up to 6 bytes a character: two bytes each, decoded at up to 3 bytes a byte (see
                // `xls_scan.rs`).
                (size, 2 + 6 * u64::try_from(cch).unwrap_or(u64::MAX), false)
            }
            0x18 => (5, 0, false),
            0x19 => match rest.first() {
                Some(0x01 | 0x02 | 0x08 | 0x20 | 0x21) => (3, 0, false),
                Some(0x04) => {
                    let n = u16_at(rest, 1).map_or(0, usize::from);
                    (3 + 2 * (n + 1), 0, false)
                }
                Some(0x10) => (3, 5, true),
                Some(0x40 | 0x41) => {
                    // calamine stops on a space type it doesn't know.
                    if !rest.get(1).is_some_and(|t| *t <= 0x06) {
                        break;
                    }
                    let cch = u64::from(rest.get(2).copied().unwrap_or(0));
                    space_tokens += 1;
                    if space_tokens > MAX_SPACE_TOKENS {
                        return Err(ReadError::Corrupt(format!(
                            "xls: a formula with more than {MAX_SPACE_TOKENS} space attributes"
                        )));
                    }
                    inserted = inserted.saturating_add(cch);
                    (3, cch, false)
                }
                _ => break,
            },
            0x1C => (1, 13, false),
            0x1D => (1, 5, false),
            0x1E => (2, 5, false),
            0x1F => (8, rest.get(..8).map_or(0, float_len), false),
            0x20 | 0x40 | 0x60 => (7, 10, false),
            0x21 | 0x41 | 0x61 => {
                let iftab = u16_at(rest, 0).unwrap_or(u16::MAX);
                if iftab >= FUNCTIONS {
                    break;
                }
                (2, FUNCTION_NAME + 2, true)
            }
            0x22 | 0x42 | 0x62 => (3, FUNCTION_NAME + 2, true),
            0x23 | 0x43 | 0x63 => {
                let index = u32_at(rest, 0).and_then(|i| usize::try_from(i).ok()?.checked_sub(1));
                (4, index.and_then(|i| cx.names.get(i)).copied().unwrap_or(5), false)
            }
            0x24 | 0x44 | 0x64 | 0x2C | 0x4C | 0x6C => (wide(3, 4), REF, false),
            0x25 | 0x45 | 0x65 | 0x2D | 0x4D | 0x6D => (wide(6, 8), AREA, false),
            0x2A | 0x4A | 0x6A => (wide(3, 4), 5, false),
            0x2B | 0x4B | 0x6B => (wide(6, 8), 5, false),
            0x39 | 0x59 => (6, 10, false),
            _ => break,
        };
        let Some(next) = rest.get(size..) else { break };
        rgce = next;
        // One more byte per token for the comma a function call may put after it.
        text = text.saturating_add(adds).saturating_add(1);
        if moving {
            moves = moves.saturating_add(2);
        }
    }
    // Every move, and every inserted character, shifts at most the whole text.
    Ok(Cost {
        text,
        moves: moves.saturating_add(inserted).saturating_mul(text),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn formula(tokens: &[u8]) -> Vec<u8> {
        let mut out = u16::try_from(tokens.len()).unwrap().to_le_bytes().to_vec();
        out.extend(tokens);
        out
    }

    const CX: Context<'static> = Context {
        biff8: true,
        names: &[3, 40],
        sheet: 8,
    };

    #[test]
    fn a_plain_formula_costs_little() {
        // A1 + 1
        let cost = cost(&formula(&[0x24, 0, 0, 0, 0xC0, 0x1E, 1, 0, 0x03]), &CX).unwrap();
        assert!(cost.text >= 4 && cost.text < 40, "{cost:?}");
        assert!(cost.moves < 200, "{cost:?}");
    }

    #[test]
    fn space_attributes_cost_a_move_per_character() {
        let mut tokens = vec![0x1E, 1, 0];
        for _ in 0..4 {
            tokens.extend([0x19, 0x40, 0x00, 0xFF]);
        }
        let cost = cost(&formula(&tokens), &CX).unwrap();
        assert!(cost.text >= 4 * 255);
        assert!(cost.moves >= 4 * 255 * cost.text);
        let mut many = vec![0x1E, 1, 0];
        for _ in 0..=MAX_SPACE_TOKENS {
            many.extend([0x19, 0x40, 0x00, 0x01]);
        }
        assert!(super::cost(&formula(&many), &CX).is_err());
    }

    #[test]
    fn names_and_sheets_count_at_their_length() {
        // Name 2 (40 bytes), and a 3D reference (sheet of 8 bytes).
        let cost = cost(&formula(&[0x23, 2, 0, 0, 0, 0x3A, 0, 0, 0, 0, 0, 0]), &CX).unwrap();
        assert!(cost.text >= 40 + 8 + 1 + 2);
        // A number shown in full: 5e-324 is "0.000…5", 326 characters.
        let tiny = f64::from_bits(1).to_le_bytes();
        let mut tokens = vec![0x1F];
        tokens.extend(tiny);
        assert!(cost_of(&tokens).text > 320);
    }

    fn cost_of(tokens: &[u8]) -> Cost {
        cost(&formula(tokens), &CX).unwrap()
    }

    #[test]
    fn the_walk_stops_where_calamine_does() {
        // An unknown token, a cce past the end, a token cut short.
        assert_eq!(cost_of(&[0xFF, 0x1E, 1, 0]), Cost::default());
        assert_eq!(cost(&[0xFF, 0x00, 0x1E], &CX).unwrap(), Cost::default());
        assert_eq!(cost_of(&[0x1F, 0, 0]), Cost::default());
    }
}
