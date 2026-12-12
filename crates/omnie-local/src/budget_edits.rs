//! Budget edits: a project's revised cost budget, line by line, as the person sets it in Omnie (the owner's choice for
//! the release after 0.12.0, "Edit budgets in Omnie"). Each one is the amount, an optional short note, the Budgetark's
//! own figure when it was set (so a sheet changed since can be told), and when. It never writes to the Budgetark: that
//! file is only read (ADR-0008 decision 5). The rules are here; the desktop keeps the file (apps/desktop/src-tauri,
//! mode 0600, written whole or not at all) and the web build keeps it in OPFS. It is never sent anywhere: not to an AI
//! model, not to e-conomic or Omnie Connect, and not over MCP; the webview applies it to what it shows (lib/adjust.ts).
//! A test in the desktop app holds that the modules which send things never name it.
//!
//! Nothing here reads a clock or a file: the time is passed in as seconds since 1970 (`now`).

use std::collections::HashSet;

use omnie_core::Amount;
use serde::{Deserialize, Serialize};

/// The file's name: beside settings.json on the desktop, in the person's directory in the browser's storage.
pub const FILE: &str = "budget-edits.json";
/// The most edits the file may hold: far beyond a builder's projects and their lines.
pub const MAX_EDITS: usize = 5_000;
/// The file is never read if larger than this. The limits below can, at their widest, come to more: `serialize` then
/// refuses (`TooMany`) rather than write a file `parse` would refuse, so what is saved can always be read.
pub const MAX_BYTES: u64 = 4 * 1024 * 1024;
/// An edit's amount: at most 12 whole digits (999.999.999.999,99 kr.) and two decimals (øre).
pub const MAX_WHOLE_DIGITS: usize = 12;
pub const MAX_DECIMALS: usize = 2;
/// A project's number, a line's number and name as plans.rs cuts them, with the "…" a cut one ends in.
pub const PROJECT_CHARS: usize = 41;
pub const NUMBER_CHARS: usize = 21;
pub const NAME_CHARS: usize = 81;
/// The note: a short reason, as typed.
pub const NOTE_CHARS: usize = 200;
/// A project's name as plans.rs cuts it, with its "…", and a Budgetark's file name.
pub const PROJECT_NAME_CHARS: usize = 201;
pub const FILE_CHARS: usize = 255;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BudgetEdits {
    pub edits: Vec<BudgetEdit>,
}

/// Which cost line of a project's Budgetark: its number in the sheet (if it has one) and its name, as the Plan gives
/// them. A line renamed or renumbered in the sheet is no longer found, and the webview says so.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LineRef {
    pub number: Option<String>,
    pub name: String,
}

/// A line's revised budget as set in Omnie: `amount` in place of the sheet's, which was `sheet` when it was set (null
/// for a blank cell), at `at` (UTC, "2026-12-09T16:40:12Z", stamped here). The project is its number, with its name
/// and its Budgetark's file as they were when the edit was made: another project that later takes the number is
/// told apart by its name, and the webview doesn't use the edit for it until the person keeps it (lib/adjust.ts).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BudgetEdit {
    pub project: String,
    #[serde(default)]
    pub project_name: String,
    #[serde(default)]
    pub file: String,
    pub line: LineRef,
    pub amount: String,
    #[serde(default)]
    pub note: String,
    pub sheet: Option<String>,
    pub at: String,
}

/// Which project an edit is for, as its Budgetark names it now: its number, name and file.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectId {
    pub project: String,
    pub project_name: String,
    pub file: String,
}

/// Why the edits can't be read or saved, as a code the webview translates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EditsError {
    /// The file is there but can't be read, or isn't edits: it is left as it is, never replaced by an empty one.
    Unreadable,
    /// What the webview sent breaks one of the rules below.
    Invalid,
    /// The amount isn't one: not a plain decimal, below zero, more than two decimals or more than 12 whole digits.
    InvalidAmount,
    /// One more would pass [`MAX_EDITS`].
    TooMany,
    NotSaved,
}

impl EditsError {
    pub fn code(self) -> &'static str {
        match self {
            EditsError::Unreadable => "budget-edits-unreadable",
            EditsError::Invalid => "invalid-request",
            EditsError::InvalidAmount => "budget-edit-invalid-amount",
            EditsError::TooMany => "budget-edits-too-many",
            EditsError::NotSaved => "budget-edits-not-saved",
        }
    }
}

/// The edits as a file's text holds them. A file over [`MAX_BYTES`], or one that isn't edits, or that breaks a rule, is
/// [`EditsError::Unreadable`]: it is left as it is by the caller, never replaced by an empty one.
pub fn parse(text: &str) -> Result<BudgetEdits, EditsError> {
    if text.len() as u64 > MAX_BYTES {
        return Err(EditsError::Unreadable);
    }
    let edits: BudgetEdits = serde_json::from_str(text).map_err(|_| EditsError::Unreadable)?;
    check(&edits).map_err(|_| EditsError::Unreadable)?;
    Ok(edits)
}

/// The text of the file to write for these edits, whole: refused, with nothing to write, if a rule is broken or the
/// file would be larger than [`parse`] reads, so what is saved can always be read.
pub fn serialize(edits: &BudgetEdits) -> Result<String, EditsError> {
    check(edits)?;
    let text = serde_json::to_string_pretty(edits).map_err(|_| EditsError::NotSaved)?;
    if text.len() as u64 > MAX_BYTES {
        return Err(EditsError::TooMany);
    }
    Ok(text)
}

/// The rules the edits keep: within the limit, one per project and line, every amount exact and within its bounds,
/// and text as plans.rs gives it.
pub fn check(edits: &BudgetEdits) -> Result<(), EditsError> {
    if edits.edits.len() > MAX_EDITS {
        return Err(EditsError::TooMany);
    }
    let mut seen = HashSet::new();
    for edit in &edits.edits {
        check_one(edit)?;
        if !seen.insert((edit.project.as_str(), &edit.line)) {
            return Err(EditsError::Invalid);
        }
    }
    Ok(())
}

pub fn check_one(edit: &BudgetEdit) -> Result<(), EditsError> {
    let fine = is_text(&edit.project, 1, PROJECT_CHARS)
        && edit.project.trim() == edit.project
        && is_text(&edit.project_name, 0, PROJECT_NAME_CHARS)
        && is_text(&edit.file, 0, FILE_CHARS)
        && edit.line.number.as_deref().is_none_or(|n| is_text(n, 1, NUMBER_CHARS))
        && is_text(&edit.line.name, 0, NAME_CHARS)
        && is_text(&edit.note, 0, NOTE_CHARS)
        && edit.note.trim() == edit.note
        && edit.sheet.as_deref().is_none_or(is_sheet_amount)
        && is_stamp(&edit.at);
    if !fine {
        return Err(EditsError::Invalid);
    }
    parse_amount(&edit.amount).map(|_| ())
}

/// An edit's amount, exactly: a plain decimal as the webview writes it ("1234.5"; never "1.234,50", which it parses
/// first), zero or more, at most two decimals and 12 whole digits. A revised budget below zero isn't one a person
/// sets here: a credit belongs in the Budgetark.
pub fn parse_amount(text: &str) -> Result<Amount, EditsError> {
    let amount = Amount::parse(text).map_err(|_| EditsError::InvalidAmount)?;
    let (whole, fraction) = text.split_once('.').unwrap_or((text, ""));
    if amount.is_negative() || text.starts_with('-') || whole.len() > MAX_WHOLE_DIGITS || fraction.len() > MAX_DECIMALS
    {
        return Err(EditsError::InvalidAmount);
    }
    Ok(amount)
}

/// The sheet's own figure as the Plan gives it: any amount the contract can write, below zero too.
fn is_sheet_amount(text: &str) -> bool {
    Amount::parse(text).is_ok_and(|a| a.to_contract_string().is_some())
}

/// Text of `min` to `max` characters with no control characters and none of the marks that reorder text unseen.
fn is_text(text: &str, min: usize, max: usize) -> bool {
    let count = text.chars().count();
    (min..=max).contains(&count) && !text.chars().any(|c| c.is_control() || is_reordering(c))
}

fn is_reordering(c: char) -> bool {
    matches!(c, '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// "YYYY-MM-DDTHH:MM:SSZ", as [`stamp`] writes it.
/// …and a moment there was: a year from 1970 to 9999, a month, a day that month has, and a time of day (no leap
/// second: [`stamp`] never writes one).
pub fn is_stamp(text: &str) -> bool {
    let b = text.as_bytes();
    let shaped = b.len() == 20
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            10 => *c == b'T',
            13 | 16 => *c == b':',
            19 => *c == b'Z',
            _ => c.is_ascii_digit(),
        });
    if !shaped {
        return false;
    }
    let n = |r: std::ops::Range<usize>| text.get(r).and_then(|s| s.parse::<i64>().ok()).unwrap_or(-1);
    let (y, m, d) = (n(0..4), n(5..7), n(8..10));
    (1970..=9999).contains(&y)
        && (1..=12).contains(&m)
        && (1..=days_in_month(y, m)).contains(&d)
        && (0..=23).contains(&n(11..13))
        && (0..=59).contains(&n(14..16))
        && (0..=59).contains(&n(17..19))
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        2 if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// A moment as "YYYY-MM-DDTHH:MM:SSZ" in UTC, from seconds since 1970.
pub fn stamp(seconds: u64) -> String {
    let days = i64::try_from(seconds / 86_400).unwrap_or(0);
    let rest = seconds % 86_400;
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60
    )
}

/// The date `days` after 1970-01-01 in the proleptic Gregorian calendar (Howard Hinnant's algorithm).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

/// The edits with this one set: in place of the one for the same project and line, or added.
pub fn with_edit(mut edits: BudgetEdits, edit: BudgetEdit) -> Result<BudgetEdits, EditsError> {
    check_one(&edit)?;
    match edits
        .edits
        .iter()
        .position(|e| e.project == edit.project && e.line == edit.line)
    {
        Some(at) => {
            if let Some(old) = edits.edits.get_mut(at) {
                *old = edit;
            }
        }
        None if edits.edits.len() >= MAX_EDITS => return Err(EditsError::TooMany),
        None => edits.edits.push(edit),
    }
    Ok(edits)
}

/// The edits without the one for this project and line (unchanged if there is none).
pub fn without_edit(mut edits: BudgetEdits, project: &str, line: &LineRef) -> BudgetEdits {
    edits.edits.retain(|e| !(e.project == project && &e.line == line));
    edits
}

/// Text from a sheet or a file name as an edit keeps it, as plans.rs's `cut` makes a name: line breaks a space, other
/// control characters and the marks that reorder text unseen dropped, and at most `max` characters, with "…" where cut.
/// A file named with such a mark is then kept, not refused.
pub fn clean(text: &str, max: usize) -> String {
    let mut chars = text.chars().filter_map(|c| match c {
        c if is_reordering(c) => None,
        c if c.is_whitespace() && c.is_control() => Some(' '),
        c if c.is_control() => None,
        '\u{2028}' | '\u{2029}' => Some(' '),
        c => Some(c),
    });
    let mut kept: String = chars.by_ref().take(max.saturating_sub(1)).collect();
    if let Some(last) = chars.next() {
        if chars.next().is_some() {
            kept.push('…');
        } else {
            kept.push(last);
        }
    }
    kept
}

/// The edit to save: the project as named now, cleaned; stamped `now` (seconds since 1970, passed in), or, where `at` is given, at that time: the time the
/// edit was first made, kept when it is kept as it is (Behold justering) or put back (Fortryd). `at` comes from the
/// app's own page, which sends the time it read from this file (Gem sends none). A time that isn't one is refused; one
/// later than `now` (made while the clock was ahead) is now, so the edit can still be kept or put back.
pub fn stamped(
    who: ProjectId,
    line: LineRef,
    amount: String,
    note: String,
    sheet: Option<String>,
    at: Option<String>,
    now: u64,
) -> Result<BudgetEdit, EditsError> {
    let now = stamp(now);
    let at = match at {
        Some(at) if is_stamp(&at) => at.min(now),
        Some(_) => return Err(EditsError::Invalid),
        None => now,
    };
    Ok(BudgetEdit {
        project: who.project,
        project_name: clean(&who.project_name, PROJECT_NAME_CHARS),
        file: clean(&who.file, FILE_CHARS),
        line,
        amount,
        note,
        sheet,
        at,
    })
}

/// What the webview sends to set a line's revised budget: the arguments of the desktop's `budget_edit_set`, by the names
/// it sends them under. `at` is the time the edit was first made, sent when it is kept as it is or put back.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetEdit {
    pub who: ProjectId,
    pub line: LineRef,
    pub amount: String,
    pub note: String,
    pub sheet: Option<String>,
    pub at: Option<String>,
}

/// What the webview sends to take a line's edit away: the arguments of the desktop's `budget_edit_remove`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemoveEdit {
    pub project: String,
    pub line: LineRef,
}

/// Sets a line's revised budget in `edits`, stamped `now` (seconds since 1970; or at `at` when it is kept or put back):
/// the amount checked as the desktop checks it, the project cleaned, and the one edit for the line replaced or added.
pub fn set(edits: BudgetEdits, request: SetEdit, now: u64) -> Result<BudgetEdits, EditsError> {
    let SetEdit {
        who,
        line,
        amount,
        note,
        sheet,
        at,
    } = request;
    let amount = parse_amount(&amount)?.to_string();
    let edit = stamped(who, line, amount, note, sheet, at, now)?;
    with_edit(edits, edit)
}

/// Removes a line's edit, so the Budgetark's own figure stands again.
pub fn remove(edits: BudgetEdits, request: &RemoveEdit) -> BudgetEdits {
    without_edit(edits, &request.project, &request.line)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The time the tests pass in: 2026-12-11T10:40:12Z, seconds since 1970.
    const NOW: u64 = 1_796_985_612;

    fn line(number: Option<&str>, name: &str) -> LineRef {
        LineRef {
            number: number.map(Into::into),
            name: name.into(),
        }
    }

    fn edit(project: &str, number: Option<&str>, name: &str, amount: &str) -> BudgetEdit {
        BudgetEdit {
            project: project.into(),
            project_name: "Strandvejen 12".into(),
            file: "036 - Strandvejen 12.xlsx".into(),
            line: line(number, name),
            amount: amount.into(),
            note: "Ekstra glas, aftalt".into(),
            sheet: Some("201628".into()),
            at: "2026-12-09T16:40:12Z".into(),
        }
    }

    fn edits() -> BudgetEdits {
        BudgetEdits {
            edits: vec![
                edit("036", Some("14"), "Glas", "250000"),
                edit("036", None, "Montage altaner (Timeløn)", "650000.5"),
            ],
        }
    }

    #[test]
    fn the_project_is_read_as_the_webview_sends_it() {
        let who: ProjectId = serde_json::from_str(
            r#"{"project":"036","projectName":"Strandvejen 12","file":"036 - Strandvejen 12.xlsx"}"#,
        )
        .unwrap();
        assert_eq!(
            (who.project.as_str(), who.project_name.as_str(), who.file.as_str()),
            ("036", "Strandvejen 12", "036 - Strandvejen 12.xlsx")
        );
        assert!(
            serde_json::from_str::<ProjectId>(r#"{"project":"036","projectName":"x","file":"y","more":1}"#).is_err()
        );
        assert!(serde_json::from_str::<ProjectId>(r#"{"project":"036","file":"y"}"#).is_err());
    }

    #[test]
    fn a_file_or_project_name_with_marks_that_reorder_text_is_cleaned_not_refused() {
        let who = ProjectId {
            project: "036".into(),
            project_name: "Strand\u{202E}vejen\n12".into(),
            file: format!("036 \u{2066}Strandvejen{}.xlsx", "x".repeat(300)),
        };
        let e = stamped(
            who,
            line(Some("14"), "Glas"),
            "1".into(),
            String::new(),
            None,
            None,
            NOW,
        )
        .unwrap();
        assert_eq!(e.project_name, "Strandvejen 12");
        assert!(e.file.starts_with("036 Strandvejen"));
        assert_eq!(e.file.chars().count(), FILE_CHARS);
        assert!(e.file.ends_with('…'));
        assert_eq!(check_one(&e), Ok(()));
        // Exactly at the limit, nothing is cut.
        assert_eq!(clean(&"x".repeat(FILE_CHARS), FILE_CHARS), "x".repeat(FILE_CHARS));
    }

    #[test]
    fn an_edit_kept_or_put_back_keeps_when_it_was_made() {
        let who = || ProjectId {
            project: "036".into(),
            project_name: "Østerbrogade 88".into(),
            file: "036.xlsx".into(),
        };
        let at = |when: Option<&str>| {
            stamped(
                who(),
                line(Some("14"), "Glas"),
                "250000".into(),
                String::new(),
                Some("201628".into()),
                when.map(Into::into),
                NOW,
            )
        };
        let kept = at(Some("2026-12-09T16:40:12Z")).unwrap();
        assert_eq!(kept.at, "2026-12-09T16:40:12Z");
        assert_eq!(kept.project_name, "Østerbrogade 88");
        // Without a time, the `now` it is given.
        let fresh = at(None).unwrap();
        assert_eq!(fresh.at, stamp(NOW));
        assert!(fresh.at.as_str() > "2026-12-09T16:40:12Z");
        // Not a time: refused.
        assert_eq!(at(Some("9. december")), Err(EditsError::Invalid));
        assert_eq!(at(Some("2025-13-45T99:99:99Z")), Err(EditsError::Invalid));
        // One still to come (made while the clock was ahead) is kept as now, not refused.
        let ahead = at(Some("2999-01-01T00:00:00Z")).unwrap();
        assert!(is_stamp(&ahead.at) && ahead.at.as_str() < "2999-01-01T00:00:00Z");
    }

    #[test]
    fn amounts_are_parsed_exactly_and_within_their_bounds() {
        for fine in ["0", "1", "1234.5", "1234.05", "250000", "999999999999.99"] {
            assert_eq!(parse_amount(fine).map(|a| a.to_string()), Ok(fine.to_owned()), "{fine}");
        }
        // Written as the app writes amounts: no trailing zeros.
        assert_eq!(parse_amount("1234.50").map(|a| a.to_string()), Ok("1234.5".to_owned()));
        for bad in [
            "",
            "-1",
            "-0",
            "1.234,50",
            "1,5",
            "1 000",
            "+1",
            "1e3",
            "01",
            "1.",
            ".5",
            "1.005",
            "1000000000000",
            "NaN",
        ] {
            assert_eq!(parse_amount(bad), Err(EditsError::InvalidAmount), "{bad:?}");
        }
    }

    #[test]
    fn setting_replaces_the_lines_edit_or_adds_one_and_removing_takes_it_away() {
        let set = with_edit(edits(), edit("036", Some("14"), "Glas", "260000")).unwrap();
        assert_eq!(set.edits.len(), 2);
        assert_eq!(set.edits[0].amount, "260000");
        // The same name in another project, or under another number, is another line.
        let more = with_edit(set.clone(), edit("038", Some("14"), "Glas", "1")).unwrap();
        let more = with_edit(more, edit("036", Some("15"), "Glas", "1")).unwrap();
        assert_eq!(more.edits.len(), 4);
        let removed = without_edit(more, "036", &line(Some("14"), "Glas"));
        assert_eq!(removed.edits.len(), 3);
        assert!(
            !removed
                .edits
                .iter()
                .any(|e| e.project == "036" && e.line == line(Some("14"), "Glas"))
        );
        // Removing one there isn't changes nothing.
        assert_eq!(without_edit(set.clone(), "999", &line(None, "x")), set);
        assert_eq!(
            with_edit(edits(), edit("036", Some("14"), "Glas", "-1")),
            Err(EditsError::InvalidAmount)
        );
    }

    #[test]
    fn no_more_than_the_limit() {
        let full = BudgetEdits {
            edits: (0..MAX_EDITS)
                .map(|i| edit("036", None, &format!("Linje {i}"), "1"))
                .collect(),
        };
        assert!(check(&full).is_ok());
        assert_eq!(
            with_edit(full.clone(), edit("036", None, "Endnu en", "1")),
            Err(EditsError::TooMany)
        );
        // At the limit, one already there can still be changed.
        assert!(with_edit(full, edit("036", None, "Linje 7", "2")).is_ok());
    }

    #[test]
    fn a_moment_is_written_in_utc() {
        assert_eq!(stamp(0), "1970-01-01T00:00:00Z");
        assert_eq!(stamp(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(stamp(1_796_834_412), "2026-12-09T16:40:12Z");
        assert_eq!(stamp(4_102_444_799), "2099-12-31T23:59:59Z");
        assert!(is_stamp(&stamp(NOW)));
        assert!(!is_stamp("2026-12-09 16:40:12Z"));
        // Shaped as one, but no moment there was.
        for not in [
            "0000-00-00T00:00:00Z",
            "2025-13-45T99:99:99Z",
            "2026-12-31T23:59:60Z",
            "2026-02-29T12:00:00Z",
            "2026-04-31T12:00:00Z",
            "2026-12-00T12:00:00Z",
            "2026-12-09T24:00:00Z",
            "2026-12-09T12:60:00Z",
            "1969-12-31T23:59:59Z",
        ] {
            assert!(!is_stamp(not), "{not}");
        }
        for fine in [
            "2024-02-29T00:00:00Z",
            "1970-01-01T00:00:00Z",
            "2026-12-31T23:59:59Z",
            "9999-12-31T23:59:59Z",
        ] {
            assert!(is_stamp(fine), "{fine}");
        }
    }

    #[test]
    fn the_stamp_is_the_time_passed_in_and_never_the_clock() {
        assert_eq!(stamp(NOW), "2026-12-11T10:40:12Z");
        let request = |at: Option<&str>| SetEdit {
            who: ProjectId {
                project: "036".into(),
                project_name: "Strandvejen 12".into(),
                file: "036.xlsx".into(),
            },
            line: line(Some("14"), "Glas"),
            amount: "250000".into(),
            note: String::new(),
            sheet: Some("201628".into()),
            at: at.map(Into::into),
        };
        // Twice with the same time: the same file, byte for byte.
        let first = set(BudgetEdits::default(), request(None), NOW).unwrap();
        let again = set(BudgetEdits::default(), request(None), NOW).unwrap();
        assert_eq!(serialize(&first), serialize(&again));
        assert_eq!(first.edits[0].at, "2026-12-11T10:40:12Z");
        // A later time stamps later; an earlier `at` is kept, a later one is the time given.
        let later = set(BudgetEdits::default(), request(None), NOW + 60).unwrap();
        assert_eq!(later.edits[0].at, "2026-12-11T10:41:12Z");
        let kept = set(BudgetEdits::default(), request(Some("2026-12-09T16:40:12Z")), NOW).unwrap();
        assert_eq!(kept.edits[0].at, "2026-12-09T16:40:12Z");
        let ahead = set(BudgetEdits::default(), request(Some("2999-01-01T00:00:00Z")), NOW).unwrap();
        assert_eq!(ahead.edits[0].at, "2026-12-11T10:40:12Z");
    }

    #[test]
    fn the_webviews_arguments_set_and_remove_a_line_by_the_codes_the_desktop_sends() {
        let set_json = r#"{"who":{"project":"036","projectName":"Strandvejen 12","file":"036.xlsx"},
            "line":{"number":"14","name":"Glas"},"amount":"250000","note":"","sheet":"201628","at":null}"#;
        let request: SetEdit = serde_json::from_str(set_json).unwrap();
        let set_once = set(BudgetEdits::default(), request, NOW).unwrap();
        assert_eq!(set_once.edits.len(), 1);
        assert!(serde_json::from_str::<SetEdit>(&set_json.replace("\"at\":null", "\"at\":null,\"more\":1")).is_err());
        let bad_amount = SetEdit {
            amount: "1.234,50".into(),
            ..serde_json::from_str(set_json).unwrap()
        };
        assert_eq!(
            set(BudgetEdits::default(), bad_amount, NOW).map_err(EditsError::code),
            Err("budget-edit-invalid-amount")
        );
        let remove_request: RemoveEdit =
            serde_json::from_str(r#"{"project":"036","line":{"number":"14","name":"Glas"}}"#).unwrap();
        assert_eq!(remove(set_once, &remove_request), BudgetEdits::default());
    }

    #[test]
    fn a_files_text_is_read_and_written_by_the_same_rules_as_the_desktops_file() {
        let text = serialize(&edits()).unwrap();
        assert_eq!(parse(&text), Ok(edits()));
        assert_eq!(parse(r#"{"edits":[]}"#), Ok(BudgetEdits::default()));
        for bad in [
            "",
            "{\"edits\": [",
            r#"{"edits":[],"more":1}"#,
            r#"{"edits":[{"project":"1","line":{"number":null,"name":"x"},"amount":"-1","sheet":null,"at":"2026-12-09T16:40:12Z"}]}"#,
        ] {
            assert_eq!(parse(bad), Err(EditsError::Unreadable), "{bad:?}");
        }
        assert_eq!(
            parse(&" ".repeat(usize::try_from(MAX_BYTES).unwrap() + 1)),
            Err(EditsError::Unreadable)
        );
        let many = BudgetEdits {
            edits: (0..=MAX_EDITS)
                .map(|i| edit("036", None, &format!("Linje {i}"), "1"))
                .collect(),
        };
        assert_eq!(serialize(&many), Err(EditsError::TooMany));
        let mut broken = edits();
        broken.edits[0].amount = "-5".into();
        assert_eq!(serialize(&broken), Err(EditsError::InvalidAmount));
    }
}
