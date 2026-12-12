//! Bemanding, the crew plan: who works on which project, and in which weeks. The owner's decision (2026-12-07): it is
//! kept on this computer only, readable by the user alone (the desktop's file is mode 0600; on Windows, as private as the
//! user's own AppData folder; the web build keeps it in the browser's private storage). The rules are here. It is never
//! sent anywhere: not to an AI model, not to e-conomic or Omnie Connect, and not over MCP. Only the person's own export
//! writes it elsewhere. A test in the desktop app holds that the modules which send things never name it.
//!
//! Nothing here reads a file, and the plan has no clock: a week is a date the person picked.

use serde::{Deserialize, Serialize};

/// The file's name: beside settings.json on the desktop, in the person's directory in the browser's storage.
pub const FILE: &str = "crew.json";
/// The most the plan may hold: far beyond a builder's crew and its season, and small enough to read at once.
pub const MAX_PEOPLE: usize = 500;
pub const MAX_ASSIGNMENTS: usize = 10_000;
/// The longest a plan may run in one go: two years of weeks.
pub const MAX_WEEKS: u16 = 104;
/// The file is never read if larger than this (the limits above come to well under it).
pub const MAX_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrewPlan {
    pub people: Vec<Person>,
    pub assignments: Vec<Assignment>,
}

/// Someone on the crew: their name and, if given, their trade ("Tømrer").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Person {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub role: String,
}

/// A person on a project for `weeks` weeks from the week starting on Monday `from` (YYYY-MM-DD). The project is
/// its number, the one its Budgetark and e-conomic share, with its name as it was when planned, so the plan still
/// reads when the project is no longer in the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Assignment {
    pub id: String,
    pub person: String,
    pub project: String,
    #[serde(default)]
    pub project_name: String,
    pub from: String,
    pub weeks: u16,
}

/// Why the plan can't be read or saved, as a code the webview translates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CrewError {
    /// The file is there but can't be read, or isn't a plan: it is left as it is, never replaced by an empty one.
    Unreadable,
    /// What the webview sent breaks one of the rules below.
    Invalid,
    /// Within the rules, but its file would be larger than `load` reads: saving it would lock the plan out.
    TooLarge,
    NotSaved,
}

impl CrewError {
    pub fn code(self) -> &'static str {
        match self {
            CrewError::Unreadable => "crew-unreadable",
            CrewError::Invalid => "invalid-request",
            CrewError::TooLarge => "crew-too-large",
            CrewError::NotSaved => "crew-not-saved",
        }
    }
}

/// The plan as a file's text holds it. A file over [`MAX_BYTES`], or one that isn't a plan, or that breaks a rule, is
/// [`CrewError::Unreadable`]: it is left as it is by the caller, never replaced by an empty one.
pub fn parse(text: &str) -> Result<CrewPlan, CrewError> {
    if text.len() as u64 > MAX_BYTES {
        return Err(CrewError::Unreadable);
    }
    let plan: CrewPlan = serde_json::from_str(text).map_err(|_| CrewError::Unreadable)?;
    check(&plan).map_err(|_| CrewError::Unreadable)?;
    Ok(plan)
}

/// The text of the file to write for this plan, whole: refused, with nothing to write, if a rule is broken or the file
/// would be larger than [`parse`] reads: the plan saved before stays (the review of #63).
pub fn serialize(plan: &CrewPlan) -> Result<String, CrewError> {
    check(plan)?;
    let text = serde_json::to_string_pretty(plan).map_err(|_| CrewError::NotSaved)?;
    if text.len() as u64 > MAX_BYTES {
        return Err(CrewError::TooLarge);
    }
    Ok(text)
}

/// The rules a plan keeps: within the limits, every id unique and every assignment's person on the crew, names
/// that are text a person typed, and weeks that start on a Monday.
pub fn check(plan: &CrewPlan) -> Result<(), CrewError> {
    if plan.people.len() > MAX_PEOPLE || plan.assignments.len() > MAX_ASSIGNMENTS {
        return Err(CrewError::Invalid);
    }
    let mut ids = std::collections::HashSet::new();
    for p in &plan.people {
        if !is_id(&p.id) || !ids.insert(p.id.as_str()) || !is_text(&p.name, 1, 80) || !is_text(&p.role, 0, 60) {
            return Err(CrewError::Invalid);
        }
    }
    let people: std::collections::HashSet<&str> = plan.people.iter().map(|p| p.id.as_str()).collect();
    for a in &plan.assignments {
        let fine = is_id(&a.id)
            && ids.insert(a.id.as_str())
            && people.contains(a.person.as_str())
            && is_text(&a.project, 1, 40)
            && is_text(&a.project_name, 0, 200)
            && is_monday(&a.from)
            && (1..=MAX_WEEKS).contains(&a.weeks);
        if !fine {
            return Err(CrewError::Invalid);
        }
    }
    Ok(())
}

/// An id the webview makes: 1 to 64 of a–z, A–Z, 0–9 and '-'.
pub fn is_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// Text as typed, trimmed, of `min` to `max` characters: no control characters, and none of the marks that reorder
/// text unseen, so a name reads the same in the plan, the list and an export.
fn is_text(text: &str, min: usize, max: usize) -> bool {
    let count = text.chars().count();
    (min..=max).contains(&count) && text.trim() == text && !text.chars().any(|c| c.is_control() || is_reordering(c))
}

fn is_reordering(c: char) -> bool {
    matches!(c, '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// A date written YYYY-MM-DD, from 2000 to 2100, that falls on a Monday.
pub fn is_monday(date: &str) -> bool {
    let b = date.as_bytes();
    if b.len() != 10 || b.get(4) != Some(&b'-') || b.get(7) != Some(&b'-') {
        return false;
    }
    let digits = |r: std::ops::Range<usize>| -> Option<i64> {
        date.get(r)
            .filter(|s| s.bytes().all(|c| c.is_ascii_digit()))?
            .parse()
            .ok()
    };
    let (Some(y), Some(m), Some(d)) = (digits(0..4), digits(5..7), digits(8..10)) else {
        return false;
    };
    if !(2000..=2100).contains(&y) || !(1..=12).contains(&m) || d < 1 || d > days_in_month(y, m) {
        return false;
    }
    // 1970-01-01 was a Thursday: day 0, and Monday is 4 days on.
    (days_from_civil(y, m, d) - 4).rem_euclid(7) == 0
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        2 if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Days since 1970-01-01 in the proleptic Gregorian calendar (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(id: &str, name: &str) -> Person {
        Person {
            id: id.into(),
            name: name.into(),
            role: "Tømrer".into(),
        }
    }

    fn assignment(id: &str, person: &str, from: &str, weeks: u16) -> Assignment {
        Assignment {
            id: id.into(),
            person: person.into(),
            project: "036".into(),
            project_name: "Altaner, Søndergade".into(),
            from: from.into(),
            weeks,
        }
    }

    fn plan() -> CrewPlan {
        CrewPlan {
            people: vec![person("p1", "Ida Holm"), person("p2", "Bo Lind")],
            assignments: vec![
                assignment("a1", "p1", "2026-12-14", 3),
                assignment("a2", "p2", "2027-01-04", 1),
            ],
        }
    }

    #[test]
    fn mondays_are_mondays() {
        for monday in ["2026-12-14", "2027-01-04", "2024-02-26", "2000-01-03", "2100-12-27"] {
            assert!(is_monday(monday), "{monday}");
        }
        for not in [
            "2026-12-13",
            "2024-02-29",
            "2027-01-01",
            "1999-12-27",
            "2101-01-03",
            "2026-13-07",
            "2026-1-05",
            "+026-12-14",
        ] {
            assert!(!is_monday(not), "{not}");
        }
    }

    #[test]
    fn a_files_text_is_read_and_written_by_the_same_rules_as_the_desktops_file() {
        let text = serialize(&plan()).unwrap();
        assert_eq!(parse(&text), Ok(plan()));
        assert_eq!(parse(r#"{"people":[],"assignments":[]}"#), Ok(CrewPlan::default()));
        for bad in [
            "",
            "{\"people\": [",
            r#"{"people":[],"assignments":[],"more":1}"#,
            r#"{"people":[],"assignments":[{"id":"a","person":"x","project":"1","from":"2026-12-14","weeks":1}]}"#,
        ] {
            assert_eq!(parse(bad), Err(CrewError::Unreadable), "{bad:?}");
        }
        assert_eq!(
            parse(&" ".repeat(usize::try_from(MAX_BYTES).unwrap() + 1)),
            Err(CrewError::Unreadable)
        );
        let mut tuesday = plan();
        tuesday.assignments[0].from = "2026-12-15".into();
        assert_eq!(serialize(&tuesday), Err(CrewError::Invalid));
        let wide = |n: usize| "€".repeat(n);
        let huge = CrewPlan {
            people: (0..MAX_PEOPLE).map(|i| person(&format!("p{i}"), &wide(80))).collect(),
            assignments: (0..MAX_ASSIGNMENTS)
                .map(|i| Assignment {
                    id: format!("a{i}"),
                    person: format!("p{}", i % MAX_PEOPLE),
                    project: wide(40),
                    project_name: wide(200),
                    from: "2026-12-14".into(),
                    weeks: 1,
                })
                .collect(),
        };
        assert_eq!(serialize(&huge), Err(CrewError::TooLarge));
    }
}
