//! Disponeret, a project's open commitments: what has been ordered and not yet invoiced (docs/MASTER_PLAN.md §2.1,
//! §3.1 "Commitment tracking"), as the person records it on the project's page, so a coming loss shows in Hvor ender
//! vi? before the supplier's invoice is booked in e-conomic. Each one is a short description (what was ordered, from
//! whom), an exact amount in DKK, and, if given, the Budgetark cost line it belongs to and the month it is expected to be
//! invoiced. The owner's decision: kept on this computer only, like Omnie's other records, in one file for every project, by the
//! project's stable key (the list's `plan:<number>` or `economic:<connection>/<project>`). The rules are here; the
//! desktop keeps the file (apps/desktop/src-tauri, mode 0600, written whole or not at all) and the web build keeps it
//! in OPFS. It is never sent anywhere: not to an AI model, not to e-conomic or Omnie Connect, and not over MCP. A test
//! in the desktop app holds that the modules which send things never name it.
//!
//! A project's commitments are saved whole, from what the page read: the file carries a revision, which every save
//! names and moves on by one, and a save made from an older one is refused (another window has saved since), so no
//! save takes another's away. Nothing here reads a file or a clock.

use std::collections::{BTreeMap, HashSet};

use omnie_core::Amount;
use serde::{Deserialize, Serialize};

/// The file's name: beside settings.json on the desktop, in the person's directory in the browser's storage.
pub const FILE: &str = "commitments.json";
/// The most the file may hold, across every project: far beyond a builder's open orders.
pub const MAX_COMMITMENTS: usize = 5_000;
/// The file is never read if larger than this. The limits below can, at their widest, come to more: `serialize` then
/// refuses (`TooMany`) rather than write a file `parse` would refuse, so what is saved can always be read.
pub const MAX_BYTES: u64 = 4 * 1024 * 1024;
/// An amount: at most 12 whole digits (999.999.999.999,99 kr.) and two decimals (øre), above zero.
pub const MAX_WHOLE_DIGITS: usize = 12;
pub const MAX_DECIMALS: usize = 2;
/// The description: what was ordered and from whom, as typed.
pub const DESCRIPTION_CHARS: usize = 200;
/// A project's key as the list makes it (`plan:` and a number plans.rs cuts at 41, or `economic:` and two ids).
pub const PROJECT_CHARS: usize = 300;
/// A line's number and name as plans.rs cuts them, with the "…" a cut one ends in (as for a budget edit).
pub const NUMBER_CHARS: usize = 21;
pub const NAME_CHARS: usize = 81;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Commitments {
    /// Which save of the file this is: 0 before the first, one more with each.
    pub revision: u64,
    /// Each project's open commitments, by its key; a project with none isn't kept.
    pub projects: BTreeMap<String, Vec<Commitment>>,
}

/// Something ordered and not yet invoiced: `amount` an exact decimal ("48000.5"), and, if the person said, the cost line
/// of the project's Budgetark it belongs to and the month ("2027-01") it is expected to be invoiced in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Commitment {
    pub id: String,
    pub description: String,
    pub amount: String,
    #[serde(default)]
    pub line: Option<LineRef>,
    #[serde(default)]
    pub month: Option<String>,
}

/// Which cost line of a project's Budgetark: its number in the sheet (if it has one) and its name, as the Plan gives
/// them. A line renamed or renumbered in the sheet is no longer found, and the webview counts the commitment as one
/// without a line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LineRef {
    pub number: Option<String>,
    pub name: String,
}

/// What the webview sends to save a project's commitments: the project's key, all of its commitments as they are to
/// be (none takes the project out of the file), and the revision of the file they were made from.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveCommitments {
    pub project: String,
    pub commitments: Vec<Commitment>,
    pub base: u64,
}

/// Why the commitments can't be read or saved, as a code the webview translates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CommitmentsError {
    /// The file is there but can't be read, or isn't commitments: it is left as it is, never replaced by an empty one.
    Unreadable,
    /// What the webview sent breaks one of the rules below.
    Invalid,
    /// An amount isn't one: not a plain decimal, not above zero, more than two decimals or more than 12 whole digits.
    InvalidAmount,
    /// More than [`MAX_COMMITMENTS`], or a file larger than [`parse`] reads.
    TooMany,
    /// The file has been saved since the page read it (another window): nothing is saved, and the page reads it again.
    Changed,
    NotSaved,
}

impl CommitmentsError {
    pub fn code(self) -> &'static str {
        match self {
            CommitmentsError::Unreadable => "commitments-unreadable",
            CommitmentsError::Invalid => "invalid-request",
            CommitmentsError::InvalidAmount => "commitment-invalid-amount",
            CommitmentsError::TooMany => "commitments-too-many",
            CommitmentsError::Changed => "commitments-changed",
            CommitmentsError::NotSaved => "commitments-not-saved",
        }
    }
}

/// The commitments as a file's text holds them. A file over [`MAX_BYTES`], or one that isn't commitments, or that
/// breaks a rule, is [`CommitmentsError::Unreadable`]: it is left as it is by the caller, never replaced by an empty one.
pub fn parse(text: &str) -> Result<Commitments, CommitmentsError> {
    if text.len() as u64 > MAX_BYTES {
        return Err(CommitmentsError::Unreadable);
    }
    let all: Commitments = serde_json::from_str(text).map_err(|_| CommitmentsError::Unreadable)?;
    check(&all).map_err(|_| CommitmentsError::Unreadable)?;
    Ok(all)
}

/// The text of the file to write, whole: refused, with nothing to write, if a rule is broken or the file would be
/// larger than [`parse`] reads, so what is saved can always be read.
pub fn serialize(all: &Commitments) -> Result<String, CommitmentsError> {
    check(all)?;
    let text = serde_json::to_string_pretty(all).map_err(|_| CommitmentsError::NotSaved)?;
    if text.len() as u64 > MAX_BYTES {
        return Err(CommitmentsError::TooMany);
    }
    Ok(text)
}

/// The rules the file keeps: within the limit, every id unique in the file, every project a key with at least one
/// commitment, and every commitment within the rules of [`check_one`].
pub fn check(all: &Commitments) -> Result<(), CommitmentsError> {
    let count: usize = all.projects.values().map(Vec::len).sum();
    if count > MAX_COMMITMENTS {
        return Err(CommitmentsError::TooMany);
    }
    let mut ids = HashSet::new();
    for (project, list) in &all.projects {
        if !is_project(project) || list.is_empty() {
            return Err(CommitmentsError::Invalid);
        }
        for c in list {
            check_one(c)?;
            if !ids.insert(c.id.as_str()) {
                return Err(CommitmentsError::Invalid);
            }
        }
    }
    Ok(())
}

/// One commitment's rules: an id the webview makes, a description of 1 to 200 characters as typed and trimmed, an
/// exact amount above zero, a line as plans.rs names one, and a month written YYYY-MM.
pub fn check_one(c: &Commitment) -> Result<(), CommitmentsError> {
    let fine = is_id(&c.id)
        && is_text(&c.description, 1, DESCRIPTION_CHARS)
        && c.description.trim() == c.description
        && c.line.as_ref().is_none_or(|l| {
            l.number.as_deref().is_none_or(|n| is_text(n, 1, NUMBER_CHARS)) && is_text(&l.name, 0, NAME_CHARS)
        })
        && c.month.as_deref().is_none_or(is_month);
    if !fine {
        return Err(CommitmentsError::Invalid);
    }
    parse_amount(&c.amount).map(|_| ())
}

/// An amount, exactly: a plain decimal as the webview writes it ("1234.5"; never "1.234,50", which it parses first),
/// above zero, at most two decimals and 12 whole digits. Nothing ordered costs nothing, and a credit isn't a commitment.
pub fn parse_amount(text: &str) -> Result<Amount, CommitmentsError> {
    let amount = Amount::parse(text).map_err(|_| CommitmentsError::InvalidAmount)?;
    let (whole, fraction) = text.split_once('.').unwrap_or((text, ""));
    if amount.is_negative()
        || amount.is_zero()
        || text.starts_with('-')
        || whole.len() > MAX_WHOLE_DIGITS
        || fraction.len() > MAX_DECIMALS
    {
        return Err(CommitmentsError::InvalidAmount);
    }
    Ok(amount)
}

/// The file with one project's commitments saved as the webview sends them, whole (none: the project is taken out),
/// made from revision `base`: refused as [`CommitmentsError::Changed`] where the file has been saved since. The new
/// file is one revision on.
pub fn save(current: Commitments, request: SaveCommitments) -> Result<Commitments, CommitmentsError> {
    if !is_project(&request.project) {
        return Err(CommitmentsError::Invalid);
    }
    if request.base != current.revision {
        return Err(CommitmentsError::Changed);
    }
    let mut next = current;
    if request.commitments.is_empty() {
        next.projects.remove(&request.project);
    } else {
        next.projects.insert(request.project, request.commitments);
    }
    next.revision = next.revision.checked_add(1).ok_or(CommitmentsError::NotSaved)?;
    check(&next)?;
    Ok(next)
}

/// A project's key as the list makes it: 1 to 300 characters, trimmed, as text a person can read.
fn is_project(key: &str) -> bool {
    is_text(key, 1, PROJECT_CHARS) && key.trim() == key
}

/// An id the webview makes: 1 to 64 of a–z, A–Z, 0–9 and '-'.
pub fn is_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// Text of `min` to `max` characters with no control characters and none of the marks that reorder text unseen.
fn is_text(text: &str, min: usize, max: usize) -> bool {
    let count = text.chars().count();
    (min..=max).contains(&count) && !text.chars().any(|c| c.is_control() || is_reordering(c))
}

fn is_reordering(c: char) -> bool {
    matches!(c, '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

/// A month written YYYY-MM, from 2000 to 2100.
pub fn is_month(text: &str) -> bool {
    let b = text.as_bytes();
    if b.len() != 7 || b.get(4) != Some(&b'-') {
        return false;
    }
    let digits = |r: std::ops::Range<usize>| -> Option<u32> {
        text.get(r)
            .filter(|s| s.bytes().all(|c| c.is_ascii_digit()))?
            .parse()
            .ok()
    };
    matches!((digits(0..4), digits(5..7)), (Some(y), Some(m)) if (2000..=2100).contains(&y) && (1..=12).contains(&m))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn commitment(id: &str, amount: &str) -> Commitment {
        Commitment {
            id: id.into(),
            description: "Glas, Eksempel Glas ApS".into(),
            amount: amount.into(),
            line: Some(LineRef {
                number: Some("14".into()),
                name: "Glas".into(),
            }),
            month: Some("2027-01".into()),
        }
    }

    fn request(project: &str, list: Vec<Commitment>, base: u64) -> SaveCommitments {
        SaveCommitments {
            project: project.into(),
            commitments: list,
            base,
        }
    }

    #[test]
    fn a_save_from_the_revision_read_is_one_revision_on_and_reads_back() {
        let first = save(
            Commitments::default(),
            request("plan:036", vec![commitment("c1", "48000.5")], 0),
        )
        .unwrap();
        assert_eq!(first.revision, 1);
        let text = serialize(&first).unwrap();
        assert_eq!(parse(&text), Ok(first.clone()));
        // Another project beside it, then none for the first: it is taken out of the file.
        let second = save(first, request("plan:041", vec![commitment("c2", "1")], 1)).unwrap();
        let third = save(second, request("plan:036", vec![], 2)).unwrap();
        assert_eq!(third.revision, 3);
        assert_eq!(third.projects.keys().collect::<Vec<_>>(), ["plan:041"]);
        assert_eq!(parse(r#"{"revision":0,"projects":{}}"#), Ok(Commitments::default()));
    }

    #[test]
    fn a_save_made_from_an_older_revision_is_refused() {
        let saved = save(
            Commitments::default(),
            request("plan:036", vec![commitment("c1", "1")], 0),
        )
        .unwrap();
        assert_eq!(
            save(saved.clone(), request("plan:036", vec![], 0)),
            Err(CommitmentsError::Changed)
        );
        assert_eq!(
            save(saved, request("plan:036", vec![], 7)),
            Err(CommitmentsError::Changed)
        );
    }

    #[test]
    fn amounts_are_exact_above_zero_and_within_bounds() {
        for fine in ["1", "0.01", "48000.5", "999999999999.99"] {
            assert!(parse_amount(fine).is_ok(), "{fine}");
        }
        for bad in [
            "0",
            "0.00",
            "-5",
            "1.234,50",
            "1,5",
            "1.005",
            "1000000000000",
            "",
            "abc",
            "1e3",
        ] {
            assert_eq!(parse_amount(bad), Err(CommitmentsError::InvalidAmount), "{bad}");
        }
        assert_eq!(
            save(
                Commitments::default(),
                request("plan:036", vec![commitment("c1", "0")], 0)
            ),
            Err(CommitmentsError::InvalidAmount)
        );
    }

    #[test]
    fn what_breaks_a_rule_is_refused() {
        let with = |change: &dyn Fn(&mut Commitment)| {
            let mut c = commitment("c1", "100");
            change(&mut c);
            save(Commitments::default(), request("plan:036", vec![c], 0))
        };
        for (case, bad) in [
            ("empty description", with(&|c| c.description = String::new())),
            ("untrimmed", with(&|c| c.description = " Glas".into())),
            ("too long", with(&|c| c.description = "x".repeat(201))),
            ("control character", with(&|c| c.description = "Glas\nApS".into())),
            ("reordering mark", with(&|c| c.description = "Glas \u{202E}SpA".into())),
            ("bad id", with(&|c| c.id = "c 1".into())),
            ("not a month", with(&|c| c.month = Some("2027-13".into()))),
            ("a date, not a month", with(&|c| c.month = Some("2027-01-01".into()))),
            (
                "an empty line number",
                with(&|c| {
                    c.line = Some(LineRef {
                        number: Some(String::new()),
                        name: "Glas".into(),
                    })
                }),
            ),
        ] {
            assert_eq!(bad, Err(CommitmentsError::Invalid), "{case}");
        }
        // The same id twice, in one project or two.
        let twice = save(
            Commitments::default(),
            request("plan:036", vec![commitment("c1", "1"), commitment("c1", "2")], 0),
        );
        assert_eq!(twice, Err(CommitmentsError::Invalid));
        let one = save(
            Commitments::default(),
            request("plan:036", vec![commitment("c1", "1")], 0),
        )
        .unwrap();
        assert_eq!(
            save(one, request("plan:041", vec![commitment("c1", "2")], 1)),
            Err(CommitmentsError::Invalid)
        );
        assert_eq!(
            save(Commitments::default(), request("", vec![commitment("c1", "1")], 0)),
            Err(CommitmentsError::Invalid)
        );
        // At the limits it is kept.
        let edge = with(&|c| {
            c.description = "x".repeat(200);
            c.line = None;
            c.month = Some("2100-12".into());
        });
        assert!(edge.is_ok());
    }

    #[test]
    fn a_file_that_isnt_commitments_is_unreadable() {
        for bad in [
            "",
            "{\"revision\": 0, \"projects\": {",
            r#"{"revision":0,"projects":{},"more":1}"#,
            r#"{"revision":-1,"projects":{}}"#,
            r#"{"revision":1,"projects":{"plan:036":[]}}"#,
            r#"{"revision":1,"projects":{"plan:036":[{"id":"c1","description":"x","amount":"-1"}]}}"#,
        ] {
            assert_eq!(parse(bad), Err(CommitmentsError::Unreadable), "{bad:?}");
        }
        assert_eq!(
            parse(&" ".repeat(usize::try_from(MAX_BYTES).unwrap() + 1)),
            Err(CommitmentsError::Unreadable)
        );
    }

    #[test]
    fn more_than_the_file_may_hold_is_not_saved() {
        let many: Vec<Commitment> = (0..=MAX_COMMITMENTS)
            .map(|i| commitment(&format!("c{i}"), "1"))
            .collect();
        assert_eq!(
            save(Commitments::default(), request("plan:036", many, 0)),
            Err(CommitmentsError::TooMany)
        );
        // Within the count, at the widest text: larger than parse reads, so not written.
        let wide = Commitments {
            revision: 1,
            projects: [(
                "plan:036".to_owned(),
                (0..MAX_COMMITMENTS)
                    .map(|i| Commitment {
                        id: format!("c{i}"),
                        description: "€".repeat(DESCRIPTION_CHARS),
                        amount: "999999999999.99".into(),
                        line: Some(LineRef {
                            number: Some("€".repeat(NUMBER_CHARS)),
                            name: "€".repeat(NAME_CHARS),
                        }),
                        month: Some("2027-01".into()),
                    })
                    .collect(),
            )]
            .into(),
        };
        assert!(check(&wide).is_ok(), "the premise: every other rule holds");
        assert_eq!(serialize(&wide), Err(CommitmentsError::TooMany));
    }
}
