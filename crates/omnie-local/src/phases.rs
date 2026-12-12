//! Phases: where a project is in its lifecycle (master plan §3.2, DESK-076), as the person sets it on the project's
//! page. Each change is the phase and the date it took effect, with when it was recorded. A project's phase is its
//! change with the latest date (of two on one date, the one recorded last); a project with none has no phase, never a
//! guessed one. The rules are here; the desktop keeps the file (apps/desktop/src-tauri, mode 0600, written whole or not
//! at all) and the web build keeps it in OPFS. It is never sent anywhere: not to an AI model, not to e-conomic or Omnie
//! Connect, and not over MCP; only the webview shows it. A test in the desktop app holds that no other module names it.
//!
//! Nothing here reads a clock or a file: the time is passed in as seconds since 1970 (`now`), for the stamp a change
//! is recorded at and for the "today" that no phase's date may pass.

use serde::{Deserialize, Serialize};

/// The file's name: beside settings.json on the desktop, in the person's directory in the browser's storage.
pub const FILE: &str = "phases.json";
/// The default lifecycle (master plan §3.2), as `PHASES` in packages/domain/src/workspace.ts names it; a test holds
/// the two lists the same.
pub const PHASES: [&str; 10] = [
    "tilbud",
    "solgt",
    "overdragelse",
    "myndighedsbehandling",
    "byggetilladelse",
    "opstart",
    "udfoerelse",
    "aflevering",
    "afsluttet",
    "garanti",
];
/// The most changes the file may hold: far beyond a builder's projects and their phases.
pub const MAX_CHANGES: usize = 5_000;
/// The file is never read if larger than this. The limits below can, at their widest, come to more: `serialize` then
/// refuses (`TooMany`) rather than write a file `parse` would refuse, so what is saved can always be read.
pub const MAX_BYTES: u64 = 2 * 1024 * 1024;
/// A project's number and name as plans.rs cuts them, with the "…" a cut one ends in.
pub const PROJECT_CHARS: usize = 41;
pub const PROJECT_NAME_CHARS: usize = 201;
/// The earliest date a phase may take effect: before it, a date is a slip of the keyboard, not a project's.
pub const EARLIEST: &str = "1990-01-01";
/// The most hours any place on Earth is ahead of UTC (UTC+14, Kiribati): a date that isn't yet today there is in the
/// future wherever the app runs. The webview holds the date to its own today; this is the backstop it can't pass.
pub const AHEAD_SECONDS: u64 = 14 * 3600;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Phases {
    pub changes: Vec<PhaseChange>,
    /// The number the next change gets: above every change's, kept even when the newest is removed, so a number is
    /// never given twice and Fortryd can never take away a change other than the one it was for. (A file without it
    /// reads as 0, and the next number is then worked out from the changes; nothing has shipped without it, so no file
    /// in use lacks it.)
    #[serde(default)]
    pub next_id: u64,
}

/// A project's phase from a date: `phase` one of [`PHASES`], from `from` ("YYYY-MM-DD", never in the future), recorded
/// at `at` (UTC, "2026-12-11T10:40:12Z", stamped here). The project is its number, the one its Budgetark and
/// e-conomic share, with its name as it was then, so its history still reads when the project is no longer in the
/// list. `id` tells changes apart, so the last one can be undone: each new one gets the next number.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PhaseChange {
    pub id: u64,
    pub project: String,
    #[serde(default)]
    pub project_name: String,
    pub phase: String,
    pub from: String,
    pub at: String,
}

/// Why the phases can't be read or saved, as a code the webview translates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PhasesError {
    /// The file is there but can't be read, or isn't phases: it is left as it is, never replaced by an empty one.
    Unreadable,
    /// What the webview sent breaks one of the rules below.
    Invalid,
    /// Not one of the lifecycle's phases.
    UnknownPhase,
    /// Not a date, before [`EARLIEST`], or a date still to come.
    InvalidDate,
    /// One more would pass [`MAX_CHANGES`], or the file would be larger than `load` reads.
    TooMany,
    NotSaved,
}

impl PhasesError {
    pub fn code(self) -> &'static str {
        match self {
            PhasesError::Unreadable => "phases-unreadable",
            PhasesError::Invalid => "invalid-request",
            PhasesError::UnknownPhase => "phase-unknown",
            PhasesError::InvalidDate => "phase-invalid-date",
            PhasesError::TooMany => "phases-too-many",
            PhasesError::NotSaved => "phases-not-saved",
        }
    }
}

/// The phases as a file's text holds them. A file over [`MAX_BYTES`], or one that isn't phases, or that breaks a rule, is
/// [`PhasesError::Unreadable`]: it is left as it is by the caller, never replaced by an empty one. Read back, a date is
/// held only to be one: the file may have been written on a day further on.
pub fn parse(text: &str) -> Result<Phases, PhasesError> {
    if text.len() as u64 > MAX_BYTES {
        return Err(PhasesError::Unreadable);
    }
    let phases: Phases = serde_json::from_str(text).map_err(|_| PhasesError::Unreadable)?;
    check(&phases, None).map_err(|_| PhasesError::Unreadable)?;
    Ok(phases)
}

/// The text of the file to write for these phases, whole: refused, with nothing to write, if a rule is broken or the
/// file would be larger than [`parse`] reads, so what is saved can always be read.
pub fn serialize(phases: &Phases) -> Result<String, PhasesError> {
    check(phases, None)?;
    let text = serde_json::to_string_pretty(phases).map_err(|_| PhasesError::NotSaved)?;
    if text.len() as u64 > MAX_BYTES {
        return Err(PhasesError::TooMany);
    }
    Ok(text)
}

/// valid; with `latest`, no date after it.
pub fn check(phases: &Phases, latest: Option<&str>) -> Result<(), PhasesError> {
    if phases.changes.len() > MAX_CHANGES {
        return Err(PhasesError::TooMany);
    }
    let mut ids = std::collections::HashSet::new();
    for change in &phases.changes {
        check_one(change, latest)?;
        if !ids.insert(change.id) || (phases.next_id > 0 && change.id >= phases.next_id) {
            return Err(PhasesError::Invalid);
        }
    }
    Ok(())
}

pub fn check_one(change: &PhaseChange, latest: Option<&str>) -> Result<(), PhasesError> {
    let fine = is_text(&change.project, 1, PROJECT_CHARS)
        && change.project.trim() == change.project
        && is_text(&change.project_name, 0, PROJECT_NAME_CHARS)
        && is_stamp(&change.at);
    if !fine {
        return Err(PhasesError::Invalid);
    }
    if !PHASES.contains(&change.phase.as_str()) {
        return Err(PhasesError::UnknownPhase);
    }
    let in_range = is_date(&change.from)
        && change.from.as_str() >= EARLIEST
        && latest.is_none_or(|latest| change.from.as_str() <= latest);
    if !in_range {
        return Err(PhasesError::InvalidDate);
    }
    Ok(())
}

/// Text of `min` to `max` characters with no control characters and none of the marks that reorder text unseen.
fn is_text(text: &str, min: usize, max: usize) -> bool {
    let count = text.chars().count();
    (min..=max).contains(&count) && !text.chars().any(|c| c.is_control() || is_reordering(c))
}

fn is_reordering(c: char) -> bool {
    matches!(c, '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// "YYYY-MM-DD", a day there was: a year from 1970 to 9999, a month, and a day that month has.
pub fn is_date(text: &str) -> bool {
    let b = text.as_bytes();
    let shaped = b.len() == 10
        && b.iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            _ => c.is_ascii_digit(),
        });
    if !shaped {
        return false;
    }
    let n = |r: std::ops::Range<usize>| text.get(r).and_then(|s| s.parse::<i64>().ok()).unwrap_or(-1);
    let (y, m, d) = (n(0..4), n(5..7), n(8..10));
    (1970..=9999).contains(&y) && (1..=12).contains(&m) && (1..=days_in_month(y, m)).contains(&d)
}

/// "YYYY-MM-DDTHH:MM:SSZ", as [`stamp`] writes it, a moment there was.
pub fn is_stamp(text: &str) -> bool {
    let b = text.as_bytes();
    let shaped = b.len() == 20
        && text.get(0..10).is_some_and(is_date)
        && b.iter().enumerate().skip(10).all(|(i, c)| match i {
            10 => *c == b'T',
            13 | 16 => *c == b':',
            19 => *c == b'Z',
            _ => c.is_ascii_digit(),
        });
    if !shaped {
        return false;
    }
    let n = |r: std::ops::Range<usize>| text.get(r).and_then(|s| s.parse::<i64>().ok()).unwrap_or(-1);
    (0..=23).contains(&n(11..13)) && (0..=59).contains(&n(14..16)) && (0..=59).contains(&n(17..19))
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

/// The latest date that is today somewhere on Earth, `seconds` after 1970: what no phase may be set after.
pub fn latest_today(seconds: u64) -> String {
    stamp(seconds.saturating_add(AHEAD_SECONDS))
        .get(0..10)
        .unwrap_or_default()
        .to_owned()
}

/// The phases with one change more: the project's phase `phase` from `from`, recorded at `at` and numbered after the
/// last; refused if it breaks a rule, or `from` is after `latest`.
pub fn with_change(
    mut phases: Phases,
    project: String,
    project_name: String,
    phase: String,
    from: String,
    at: String,
    latest: &str,
) -> Result<(Phases, u64), PhasesError> {
    if phases.changes.len() >= MAX_CHANGES {
        return Err(PhasesError::TooMany);
    }
    // The kept next number, or (for a file without one) after the highest there is; never one given before.
    let after_highest = phases
        .changes
        .iter()
        .map(|c| c.id)
        .max()
        .map_or(Some(1), |last| last.checked_add(1))
        .ok_or(PhasesError::TooMany)?;
    let id = phases.next_id.max(after_highest);
    let next_id = id.checked_add(1).ok_or(PhasesError::TooMany)?;
    let change = PhaseChange {
        id,
        project,
        project_name: clean(&project_name, PROJECT_NAME_CHARS),
        phase,
        from,
        at,
    };
    check_one(&change, Some(latest))?;
    phases.changes.push(change);
    phases.next_id = next_id;
    Ok((phases, id))
}

/// The phases without this project's change `id` (unchanged if there is none): the last change, undone.
pub fn without_change(mut phases: Phases, project: &str, id: u64) -> Phases {
    phases.changes.retain(|c| !(c.project == project && c.id == id));
    phases
}

/// A project's name as a change keeps it, as plans.rs's `cut` makes a name: line breaks a space, other control
/// characters and the marks that reorder text unseen dropped, and at most `max` characters, with "…" where cut.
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

/// What the webview sends to set a project's phase: the arguments of the desktop's `phase_set`, by the names it sends
/// them under.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetPhase {
    pub project: String,
    pub project_name: String,
    pub phase: String,
    pub from: String,
}

/// What the webview sends to undo a change (Fortryd): the arguments of the desktop's `phase_remove`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RemovePhase {
    pub project: String,
    pub id: u64,
}

/// Sets a project's phase from a date, recorded at `now` (seconds since 1970, passed in): numbered after the last, and
/// refused if the date is after the latest day that is today anywhere on Earth at `now`.
pub fn set(phases: Phases, request: SetPhase, now: u64) -> Result<Phases, PhasesError> {
    let SetPhase {
        project,
        project_name,
        phase,
        from,
    } = request;
    with_change(
        phases,
        project,
        project_name,
        phase,
        from,
        stamp(now),
        &latest_today(now),
    )
    .map(|(phases, _)| phases)
}

/// Removes one of a project's changes (Fortryd, after setting it).
pub fn remove(phases: Phases, request: &RemovePhase) -> Phases {
    without_change(phases, &request.project, request.id)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use super::*;

    const AT: &str = "2026-12-11T10:40:12Z";
    const TODAY: &str = "2026-12-11";
    /// The time the tests pass in: 2026-12-11T10:40:12Z, seconds since 1970.
    const NOW: u64 = 1_796_985_612;

    fn change(id: u64, project: &str, phase: &str, from: &str) -> PhaseChange {
        PhaseChange {
            id,
            project: project.into(),
            project_name: "Strandvejen 12".into(),
            phase: phase.into(),
            from: from.into(),
            at: AT.into(),
        }
    }

    fn phases() -> Phases {
        Phases {
            changes: vec![
                change(1, "036", "solgt", "2026-03-02"),
                change(2, "036", "udfoerelse", "2026-09-14"),
                change(3, "041", "tilbud", "2026-11-30"),
            ],
            next_id: 4,
        }
    }

    fn set_at(phases: Phases, phase: &str, from: &str) -> Result<(Phases, u64), PhasesError> {
        with_change(
            phases,
            "036".into(),
            "Strandvejen 12".into(),
            phase.into(),
            from.into(),
            AT.into(),
            TODAY,
        )
    }

    #[test]
    fn a_date_still_to_come_is_refused_and_today_or_before_is_not() {
        for fine in [TODAY, "2026-12-10", "2026-01-01", EARLIEST] {
            assert!(set_at(phases(), "aflevering", fine).is_ok(), "{fine}");
        }
        for future in ["2026-12-12", "2027-01-01", "2999-12-31", "9999-12-31"] {
            assert_eq!(
                set_at(phases(), "aflevering", future),
                Err(PhasesError::InvalidDate),
                "{future}"
            );
        }
        for not in [
            "",
            "11-12-2026",
            "2026-12-1",
            "2026-02-29",
            "2026-13-01",
            "2026-12-00",
            "1989-12-31",
            "2026/12/11",
        ] {
            assert_eq!(
                set_at(phases(), "aflevering", not),
                Err(PhasesError::InvalidDate),
                "{not:?}"
            );
        }
        // Nothing refused is added.
        assert!(set_at(phases(), "aflevering", "2027-01-01").is_err());
    }

    #[test]
    fn the_latest_date_is_today_where_the_day_has_come_first() {
        // 2026-12-11 09:59:59 UTC is already 23:59:59 on the 11th at UTC+14; at 10:00:00 the 12th has come there.
        assert_eq!(latest_today(1_796_983_199), "2026-12-11");
        assert_eq!(latest_today(1_796_983_200), "2026-12-12");
        assert_eq!(stamp(1_796_983_200), "2026-12-11T10:00:00Z");
        // Today here is never later than that, so it is never refused.
        for now in [0, 951_782_400, NOW, 4_102_444_799] {
            assert!(stamp(now).get(0..10).unwrap() <= latest_today(now).as_str(), "{now}");
        }
    }

    #[test]
    fn an_unknown_phase_is_refused() {
        for unknown in [
            "",
            "Udførelse",
            "UDFOERELSE",
            "udførelse",
            "faerdig",
            "tilbud ",
            "garanti\n",
        ] {
            assert_eq!(
                set_at(phases(), unknown, TODAY),
                Err(PhasesError::UnknownPhase),
                "{unknown:?}"
            );
        }
        for phase in PHASES {
            assert!(set_at(phases(), phase, TODAY).is_ok(), "{phase}");
        }
    }

    #[test]
    fn a_change_is_numbered_after_the_last_and_undone_by_its_number() {
        let (more, id) = set_at(phases(), "aflevering", TODAY).unwrap();
        assert_eq!(id, 4);
        assert_eq!((more.changes.len(), more.next_id), (4, 5));
        // Undone, its change is gone (the next number stays on); another project's change of the number, or one there
        // isn't, changes nothing.
        assert_eq!(without_change(more.clone(), "036", id).changes, phases().changes);
        assert_eq!(without_change(more.clone(), "041", id), more);
        assert_eq!(without_change(more.clone(), "036", 99), more);
        // A project's name is cleaned, not refused.
        let (named, _) = with_change(
            Phases::default(),
            "036".into(),
            "Strand\u{202E}vejen\n12".into(),
            "solgt".into(),
            TODAY.into(),
            AT.into(),
            TODAY,
        )
        .unwrap();
        assert_eq!(named.changes[0].project_name, "Strandvejen 12");
        assert_eq!(named.changes[0].id, 1);
    }

    #[test]
    fn a_moment_is_written_in_utc() {
        assert_eq!(stamp(0), "1970-01-01T00:00:00Z");
        assert_eq!(stamp(951_782_400), "2000-02-29T00:00:00Z");
        assert!(is_stamp(&stamp(NOW)));
        for not in [
            "2026-12-11 10:40:12Z",
            "2026-02-29T12:00:00Z",
            "2026-12-11T24:00:00Z",
            "2026-12-11T10:60:00Z",
        ] {
            assert!(!is_stamp(not), "{not}");
        }
    }

    /// The lifecycle is the domain's: the same phases, in the same order, as `PHASES` in packages/domain.
    #[test]
    fn the_phases_are_the_domains() {
        let app = Path::new(env!("CARGO_MANIFEST_DIR"));
        let domain = fs::read_to_string(app.join("../../packages/domain/src/workspace.ts")).unwrap();
        let list = domain
            .split_once("export const PHASES = [")
            .and_then(|(_, rest)| rest.split_once("] as const"))
            .map(|(list, _)| list)
            .unwrap();
        let names: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
        assert_eq!(names, PHASES);
    }

    #[test]
    fn the_time_passed_in_is_the_stamp_and_the_day_no_date_may_pass() {
        let request = |from: &str| SetPhase {
            project: "036".into(),
            project_name: "Strandvejen 12".into(),
            phase: "aflevering".into(),
            from: from.into(),
        };
        let once = set(Phases::default(), request(TODAY), NOW).unwrap();
        assert_eq!(once.changes[0].at, AT);
        assert_eq!((once.changes[0].id, once.next_id), (1, 2));
        // 2026-12-11T10:40:12Z is the 12th at UTC+14: the 12th is the latest day, the 13th is still to come.
        assert!(set(Phases::default(), request("2026-12-12"), NOW).is_ok());
        assert_eq!(
            set(Phases::default(), request("2026-12-13"), NOW).map_err(PhasesError::code),
            Err("phase-invalid-date")
        );
        // The same date a few hours earlier (09:59:59Z) is not yet the 12th anywhere.
        assert_eq!(
            set(Phases::default(), request("2026-12-12"), 1_796_983_199).map_err(PhasesError::code),
            Err("phase-invalid-date")
        );
        // A change undone leaves its number given.
        let undone = remove(
            once,
            &RemovePhase {
                project: "036".into(),
                id: 1,
            },
        );
        assert!(undone.changes.is_empty());
        assert_eq!(set(undone, request(TODAY), NOW).map(|p| p.changes[0].id), Ok(2));
    }

    #[test]
    fn a_files_text_is_read_and_written_by_the_same_rules_as_the_desktops_file() {
        let text = serialize(&phases()).unwrap();
        assert_eq!(parse(&text), Ok(phases()));
        for bad in [
            "",
            "{\"changes\": [",
            r#"{"changes":[],"more":1}"#,
            r#"{"changes":[{"id":1,"project":"036","phase":"faerdig","from":"2026-03-02","at":"2026-12-11T10:40:12Z"}]}"#,
        ] {
            assert_eq!(parse(bad), Err(PhasesError::Unreadable), "{bad:?}");
        }
        assert_eq!(
            parse(&" ".repeat(usize::try_from(MAX_BYTES).unwrap() + 1)),
            Err(PhasesError::Unreadable)
        );
        let many = Phases {
            changes: (0..=MAX_CHANGES as u64)
                .map(|i| change(i, "036", "solgt", TODAY))
                .collect(),
            next_id: 0,
        };
        assert_eq!(serialize(&many), Err(PhasesError::TooMany));
    }
}
