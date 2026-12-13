//! Månedsafslutning, the monthly close (docs/MASTER_PLAN.md §3.1, FIN-008; ADR-0002 decision 6): what Omnie's own figures
//! for each project on the list were when a month was closed, kept so the next month can be set against them. The owner's
//! decision: kept on this computer only, like Omnie's other records, in one file. The rules are here; the desktop keeps the
//! file (apps/desktop/src-tauri, mode 0600, written whole or not at all) and the web build keeps it in OPFS. It is never
//! sent anywhere: not to an AI model, not to e-conomic or Omnie Connect, and not over MCP. A test in the desktop app holds
//! that the modules which send things never name it.
//!
//! What a close keeps (docs/plans/monthly-close.md): per project, its key and number and Omnie's own figures,
//! each known or missing with why (never a missing one as 0, FIN-011): Hvor ender vi?'s expected cost, result and ratio
//! where e-conomic's booked cost didn't set them, the Budgetark's budget (in all and line by line) and approved revenue, the
//! budget edits made in Omnie, and what is on order, in all and by line. From e-conomic only a fingerprint: a SHA-256 and how
//! many values went into it, or why it wasn't read. Never e-conomic's amounts (ADR-0002 decision 6, until e-conomic consents,
//! D-5). And when it was made (no person's name), and the version of the calculation that made it.
//!
//! A close is never changed or removed. The file only grows: a save adds one close and refuses any other change, and closing
//! a month again adds a restatement, which names the close it replaces (`restates`). Like the other records, the file
//! carries a revision, which every save names and moves on by one, so a save made from an older one is refused. Nothing
//! here reads a file or a clock: the time is passed in as seconds since 1970 (`now`).

use std::collections::{HashMap, HashSet};

use omnie_core::Amount;
use serde::{Deserialize, Serialize};

/// The closes are kept one file per year of the months closed (`closes-2026.json`), beside settings.json on the desktop and in
/// the person's directory in the browser's storage, each by the rules here: a year's file holds that year's closes alone.
/// Split so the file never fills up for good, and the app reads only the years it needs (this one and the last): a busy year,
/// 200 projects of 60 lines closed and restated every month, is about 11.5 MB (the test `a_busy_year_of_closes_fits_and_reads_back`).
pub const FILE_PREFIX: &str = "closes-";
/// A year's file is never read if larger than this. A save that would make it larger is refused (`TooMany`), so what is saved
/// can always be read.
pub const MAX_BYTES: u64 = 16 * 1024 * 1024;
/// The most closes a year's file may hold, restatements included.
pub const MAX_CLOSES: usize = 400;
/// The most projects one close may hold, and lines and things on order one project may.
pub const MAX_PROJECTS: usize = 2_000;
pub const MAX_LINES: usize = 1_000;
pub const MAX_ORDERED: usize = 1_000;
/// An amount as the webview writes it: a plain decimal, exact, of at most this many characters.
pub const AMOUNT_CHARS: usize = 40;
/// A status or a reason: a code of a–z, 0–9 and '-'.
pub const CODE_CHARS: usize = 48;
/// A project's key as the list makes it, and its number.
pub const PROJECT_CHARS: usize = 300;
pub const PROJECT_NUMBER_CHARS: usize = 64;
/// The most values a fingerprint may say it was made of.
pub const MAX_COUNT: u64 = 1_000_000;
/// How far ahead of UTC a person's own month may be: a close of their month is never refused as one still to come.
const AHEAD_SECONDS: u64 = 14 * 3600;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Closes {
    /// Which save of the file this is: 0 before the first, one more with each.
    pub revision: u64,
    /// Every close, in the order made; never changed, never removed.
    pub closes: Vec<Close>,
}

/// One close of a month, as saved: stamped by the rules with when it was made.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Close {
    pub id: String,
    /// The month closed, "YYYY-MM".
    pub period: String,
    /// When, to the second, in UTC ("2026-12-13T10:40:12Z").
    pub made_at: String,
    /// The version of the webview's calculation that made the figures (lib/closes.ts).
    pub calculation: u32,
    /// The close of the same month this one replaces, which stays as it was: none for a month's first close.
    pub restates: Option<String>,
    pub projects: Vec<ClosedProject>,
}

/// What the webview sends to close a month: a close as it is to be kept, but the time, which the rules stamp.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewClose {
    pub id: String,
    pub period: String,
    pub calculation: u32,
    pub restates: Option<String>,
    pub projects: Vec<ClosedProject>,
}

/// A project as the close kept it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClosedProject {
    /// The list's key (`plan:<number>` or `economic:<connection>/<project>`) and its number.
    pub key: String,
    pub number: String,
    // No status: the list works it out from e-conomic's cost to date, and beside the budget kept it would bound that amount
    // (ADR-0002 decision 6; the review of #50).
    /// Hvor ender vi?: the expected cost, the expected result and its ratio (percent, one decimal).
    pub expected_cost: Figure,
    pub expected_result: Figure,
    pub ratio: Figure,
    /// The cost budget the forecast used (the Budgetark's, with the budget edits made in Omnie), and of that, the edits.
    pub budget: Figure,
    pub edited: Figure,
    /// The approved revenue, from the Budgetark.
    pub revenue: Figure,
    /// What is ordered and not yet invoiced, as recorded in Omnie, in all.
    pub ordered: Figure,
    /// The cost lines' budgets as the forecast used them, in the sheet's order: each line by a 16-hex hash of its number and name
    /// (lib/closes.ts `lineHash`, all the split of a later change needs to match a line) and its budget, exactly. None where a
    /// budget couldn't be read (the budget in all is then missing too).
    pub lines: Vec<LineBudget>,
    /// What is ordered, by the line it is on (none: on no line).
    pub on_order: Vec<OnOrder>,
    /// For a project paired with e-conomic: the fingerprint of e-conomic's figures for the month and those before, or why
    /// there is none. None for one that isn't paired.
    pub economic: Option<Economic>,
}

/// A figure: known, as an exact decimal ("1520000.5"), or missing, with why (never 0, FIN-011).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum Figure {
    Known(String),
    Missing(String),
}

/// A cost line's budget: the hash that names the line, and the budget as an exact decimal. Written as a pair, `["…", "201628"]`,
/// so a busy year's file stays small.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LineBudget(pub String, pub String);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OnOrder {
    /// The line it is on, by its hash; none for on no line.
    pub line: Option<String>,
    /// Exact, above zero.
    pub amount: String,
}

/// All a close keeps from e-conomic: a fingerprint of its figures for the closed month and the months before, or, where they
/// weren't read in full, why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum Economic {
    Fingerprint(Fingerprint),
    NotRead(String),
}

/// The scheme of a fingerprint as a close is made with it: an HMAC-SHA256 under this installation's own key ([`FingerprintKey`]).
/// A plain hash over a few amounts could be worked back to them by trying amounts, which would in effect keep e-conomic's
/// figures (ADR-0002 decision 6); without the key, which is kept apart from the closes, it can't.
pub const SCHEME: &str = "hmac-sha256/1";

/// A fingerprint: the scheme, which key (its id, never the key), the MAC in lowercase hex, and how many values went in. One made
/// before fingerprints were keyed has a plain `sha256` and no scheme: it is read, and never compared, nor made now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Fingerprint {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scheme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mac: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    pub count: u64,
}

impl Fingerprint {
    /// Made with [`SCHEME`]: a key id and a MAC, and no plain hash.
    pub fn is_keyed(&self) -> bool {
        self.scheme.as_deref() == Some(SCHEME)
            && self.key.as_deref().is_some_and(is_key_id)
            && self.mac.as_deref().is_some_and(is_sha256)
            && self.sha256.is_none()
    }

    /// Made before fingerprints were keyed: a plain SHA-256 alone.
    pub fn is_plain(&self) -> bool {
        self.scheme.is_none()
            && self.key.is_none()
            && self.mac.is_none()
            && self.sha256.as_deref().is_some_and(is_sha256)
    }
}

/// The key fingerprints are made with: 32 random bytes made on this computer the first time a close needs one, and an id that
/// names it in each fingerprint (random too, never derived from the key). Kept apart from the closes: on the desktop in the
/// operating system's keychain, or where there is none in its own file ([`KEY_FILE`]); in the web build in its own file in
/// OPFS. Never in the closes' files, never sent anywhere. Its `Debug` output hides the key.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FingerprintKey {
    /// 16 lowercase hex characters.
    pub id: String,
    /// 64 lowercase hex characters: the 32 bytes.
    pub key: String,
}

impl std::fmt::Debug for FingerprintKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FingerprintKey")
            .field("id", &self.id)
            .field("key", &"[hidden]")
            .finish()
    }
}

/// The key's own file, beside the closes' files but never in them.
pub const KEY_FILE: &str = "closes.key";
/// The key's file is never read if larger than this.
pub const KEY_MAX_BYTES: u64 = 1024;

/// A key id: 16 lowercase hex characters.
pub fn is_key_id(text: &str) -> bool {
    text.len() == 16 && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Whether a key is one: an id, and 32 bytes as 64 lowercase hex characters.
pub fn is_key(k: &FingerprintKey) -> bool {
    is_key_id(&k.id) && is_sha256(&k.key)
}

/// The key as its file's text (or the keychain's entry) holds it; anything else is [`ClosesError::KeyUnreadable`], left as it
/// is by the caller, never replaced.
pub fn parse_key(text: &str) -> Result<FingerprintKey, ClosesError> {
    if text.len() as u64 > KEY_MAX_BYTES {
        return Err(ClosesError::KeyUnreadable);
    }
    let k: FingerprintKey = serde_json::from_str(text).map_err(|_| ClosesError::KeyUnreadable)?;
    if is_key(&k) {
        Ok(k)
    } else {
        Err(ClosesError::KeyUnreadable)
    }
}

/// The text to keep the key as.
pub fn serialize_key(k: &FingerprintKey) -> Result<String, ClosesError> {
    if !is_key(k) {
        return Err(ClosesError::Invalid);
    }
    serde_json::to_string(k).map_err(|_| ClosesError::NotSaved)
}

/// The key to use when the page offers a new one (made with its own random bytes): the one kept, where there is one, which is
/// never replaced; else the one offered, to be kept (`true`). One offered that isn't a key is refused.
pub fn keep_key(
    current: Option<FingerprintKey>,
    offered: FingerprintKey,
) -> Result<(FingerprintKey, bool), ClosesError> {
    if !is_key(&offered) {
        return Err(ClosesError::Invalid);
    }
    Ok(match current {
        Some(kept) => (kept, false),
        None => (offered, true),
    })
}

/// What the webview sends to close a month: the close, and the revision of the file it was made from.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveClose {
    pub close: NewClose,
    pub base: u64,
}

/// Why the closes can't be read or saved, as a code the webview translates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClosesError {
    /// The file is there but can't be read, or isn't closes: it is left as it is, never replaced by an empty one.
    Unreadable,
    /// What the webview sent breaks one of the rules below.
    Invalid,
    /// More than [`MAX_CLOSES`], or a file larger than [`parse`] reads.
    TooMany,
    /// The file has been saved since the page read it (another window): nothing is saved, and the page reads it again.
    Changed,
    /// A save would change or take away a close already kept.
    Immutable,
    /// A close of a month that has one doesn't restate the newest, or one of a month that has none restates one.
    NotNewest,
    /// A month still to come.
    Future,
    NotSaved,
    /// No key is kept for the fingerprints on this computer (a new one, or a cleared keychain).
    KeyMissing,
    /// The key's file, or the keychain's entry, isn't a key: left as it is.
    KeyUnreadable,
    /// The keychain is locked or refused, so the key can't be read or kept now.
    KeyUnavailable,
}

impl ClosesError {
    pub fn code(self) -> &'static str {
        match self {
            ClosesError::Unreadable => "closes-unreadable",
            ClosesError::Invalid => "invalid-request",
            ClosesError::TooMany => "closes-too-many",
            ClosesError::Changed => "closes-changed",
            ClosesError::Immutable => "closes-immutable",
            ClosesError::NotNewest => "close-not-newest",
            ClosesError::Future => "close-future-month",
            ClosesError::NotSaved => "closes-not-saved",
            ClosesError::KeyMissing => "closes-key-missing",
            ClosesError::KeyUnreadable => "closes-key-unreadable",
            ClosesError::KeyUnavailable => "closes-key-unavailable",
        }
    }
}

/// The closes as a file's text holds them. A file over [`MAX_BYTES`], or one that isn't closes, or that breaks a rule, is
/// [`ClosesError::Unreadable`]: it is left as it is by the caller, never replaced by an empty one.
pub fn parse(text: &str) -> Result<Closes, ClosesError> {
    if text.len() as u64 > MAX_BYTES {
        return Err(ClosesError::Unreadable);
    }
    let all: Closes = serde_json::from_str(text).map_err(|_| ClosesError::Unreadable)?;
    check(&all).map_err(|_| ClosesError::Unreadable)?;
    Ok(all)
}

/// The text of the file to write, whole and compact: refused, with nothing to write, if a rule is broken or the file would
/// be larger than [`parse`] reads, so what is saved can always be read.
pub fn serialize(all: &Closes) -> Result<String, ClosesError> {
    check(all)?;
    let text = serde_json::to_string(all).map_err(|_| ClosesError::NotSaved)?;
    if text.len() as u64 > MAX_BYTES {
        return Err(ClosesError::TooMany);
    }
    Ok(text)
}

/// The rules the file keeps: within the limits, every id unique, every close within the rules of [`check_close`], and each
/// month's closes a chain: its first restates none, and each after it restates the one before.
pub fn check(all: &Closes) -> Result<(), ClosesError> {
    if all.closes.len() > MAX_CLOSES {
        return Err(ClosesError::TooMany);
    }
    let mut ids = HashSet::new();
    let mut newest: HashMap<&str, &str> = HashMap::new();
    // One year's file: every close of the same year.
    let year = all.closes.first().and_then(|c| c.period.get(..4));
    for close in &all.closes {
        if close.period.get(..4) != year {
            return Err(ClosesError::Invalid);
        }
        check_close(close)?;
        if !ids.insert(close.id.as_str()) {
            return Err(ClosesError::Invalid);
        }
        if close.restates.as_deref() != newest.get(close.period.as_str()).copied() {
            return Err(ClosesError::NotNewest);
        }
        newest.insert(close.period.as_str(), close.id.as_str());
    }
    Ok(())
}

/// One close's rules: an id the webview makes, a month written YYYY-MM, a time as the rules stamp it, a calculation version
/// from 1, at most [`MAX_PROJECTS`] projects, each key once, and each project within the rules of [`check_project`].
pub fn check_close(close: &Close) -> Result<(), ClosesError> {
    let fine = is_id(&close.id)
        && is_month(&close.period)
        && is_stamp(&close.made_at)
        && close.calculation >= 1
        && close.restates.as_deref().is_none_or(is_id)
        && close.projects.len() <= MAX_PROJECTS;
    if !fine {
        return Err(ClosesError::Invalid);
    }
    let mut keys = HashSet::new();
    for project in &close.projects {
        check_project(project)?;
        if !keys.insert(project.key.as_str()) {
            return Err(ClosesError::Invalid);
        }
    }
    Ok(())
}

/// A project's rules: its key and number as the list has them, every figure known as an exact decimal
/// or missing with a code, its lines as plans.rs names them, what is on order above zero, and a fingerprint of 64 hex
/// characters.
pub fn check_project(p: &ClosedProject) -> Result<(), ClosesError> {
    let figures = [
        &p.expected_cost,
        &p.expected_result,
        &p.ratio,
        &p.budget,
        &p.edited,
        &p.revenue,
        &p.ordered,
    ];
    let fine = is_text(&p.key, 1, PROJECT_CHARS)
        && p.key.trim() == p.key
        && is_text(&p.number, 1, PROJECT_NUMBER_CHARS)
        && figures.into_iter().all(is_figure)
        && p.lines.len() <= MAX_LINES
        && p.lines
            .iter()
            .all(|LineBudget(line, budget)| is_key_id(line) && is_amount(budget))
        && p.on_order.len() <= MAX_ORDERED
        && p.on_order.iter().all(|o| {
            o.line.as_deref().is_none_or(is_key_id)
                && is_amount(&o.amount)
                && Amount::parse(&o.amount).is_ok_and(|a| !a.is_negative() && !a.is_zero())
        })
        && p.economic.as_ref().is_none_or(|e| match e {
            Economic::Fingerprint(f) => (f.is_keyed() || f.is_plain()) && f.count <= MAX_COUNT,
            Economic::NotRead(why) => is_code(why),
        });
    if fine { Ok(()) } else { Err(ClosesError::Invalid) }
}

/// The file with one more close: the month's first, or a restatement of its newest close, made from revision `base` and
/// stamped `now` (seconds since 1970, passed in). Refused as [`ClosesError::Changed`] where the file has been saved since,
/// [`ClosesError::Immutable`] where its id is one kept already (it would stand in for it), [`ClosesError::Future`] for a
/// month still to come, and [`ClosesError::NotNewest`] where it restates another close than the month's newest. Every
/// close kept before is kept as it was ([`follows`]); the new file is one revision on.
pub fn save(current: Closes, request: SaveClose, now: u64) -> Result<Closes, ClosesError> {
    if request.base != current.revision {
        return Err(ClosesError::Changed);
    }
    let new = request.close;
    if current.closes.iter().any(|c| c.id == new.id) {
        return Err(ClosesError::Immutable);
    }
    if !is_month(&new.period) {
        return Err(ClosesError::Invalid);
    }
    // A month written YYYY-MM sorts as text: the person's month may be ahead of UTC's, by at most 14 hours.
    let latest = stamp(now.saturating_add(AHEAD_SECONDS));
    if latest.get(..7).is_none_or(|month| new.period.as_str() > month) {
        return Err(ClosesError::Future);
    }
    // A close is made with keyed fingerprints only; a plain one is read where an earlier close has it, never made now.
    let plain = new
        .projects
        .iter()
        .any(|p| matches!(&p.economic, Some(Economic::Fingerprint(f)) if !f.is_keyed()));
    if plain {
        return Err(ClosesError::Invalid);
    }
    let newest = current
        .closes
        .iter()
        .rev()
        .find(|c| c.period == new.period)
        .map(|c| c.id.as_str());
    if new.restates.as_deref() != newest {
        return Err(ClosesError::NotNewest);
    }
    let mut next = current.clone();
    next.closes.push(Close {
        id: new.id,
        period: new.period,
        made_at: stamp(now),
        calculation: new.calculation,
        restates: new.restates,
        projects: new.projects,
    });
    next.revision = next.revision.checked_add(1).ok_or(ClosesError::NotSaved)?;
    check(&next)?;
    follows(&current, &next)?;
    Ok(next)
}

/// Whether `after` keeps every close of `before`, unchanged and in its place: a file may only grow. Anything else is
/// [`ClosesError::Immutable`], whoever made it.
pub fn follows(before: &Closes, after: &Closes) -> Result<(), ClosesError> {
    let kept = after.closes.get(..before.closes.len());
    if kept == Some(before.closes.as_slice()) {
        Ok(())
    } else {
        Err(ClosesError::Immutable)
    }
}

/// A year's file name, `closes-2026.json`, for a year from 2000 to 2100; none for another.
pub fn file_name(year: u32) -> Option<String> {
    (2000..=2100)
        .contains(&year)
        .then(|| format!("{FILE_PREFIX}{year}.json"))
}

/// The year of a month written YYYY-MM, whose file its closes are kept in.
pub fn year_of(period: &str) -> Option<u32> {
    if is_month(period) {
        period.get(..4)?.parse().ok()
    } else {
        None
    }
}

/// An id the webview makes: 1 to 64 of a–z, A–Z, 0–9 and '-'.
pub fn is_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// A code: 1 to 48 of a–z, 0–9 and '-'.
fn is_code(code: &str) -> bool {
    (1..=CODE_CHARS).contains(&code.len())
        && code
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// An amount as the webview writes it: a plain decimal, exactly ("-1520000.5"), never "1.234,50".
fn is_amount(text: &str) -> bool {
    text.len() <= AMOUNT_CHARS
        && Amount::parse(text).is_ok()
        && text.bytes().all(|b| b.is_ascii_digit() || b == b'.' || b == b'-')
}

fn is_figure(f: &Figure) -> bool {
    match f {
        Figure::Known(amount) => is_amount(amount),
        Figure::Missing(why) => is_code(why),
    }
}

fn is_sha256(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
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

// The time as the other records stamp it (UTC, to the second). Written here again rather than taken from another record's
// module, so this one names no other record (crates/omnie-local/tests/isolation.rs and the desktop's privacy tests).

/// Seconds since 1970 as "YYYY-MM-DDTHH:MM:SSZ".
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

/// Whether a text is a time as [`stamp`] writes one.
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
    let days = match m {
        2 if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    (1970..=9999).contains(&y)
        && (1..=12).contains(&m)
        && (1..=days).contains(&d)
        && (0..=23).contains(&n(11..13))
        && (0..=59).contains(&n(14..16))
        && (0..=59).contains(&n(17..19))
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

#[cfg(test)]
mod tests {
    use super::*;

    /// 2026-12-13T10:40:12Z.
    const NOW: u64 = 1_797_158_412;

    fn known(a: &str) -> Figure {
        Figure::Known(a.into())
    }

    fn project(key: &str) -> ClosedProject {
        ClosedProject {
            key: key.into(),
            number: key.trim_start_matches("plan:").into(),
            expected_cost: known("1657477.75"),
            expected_result: known("652522.25"),
            ratio: known("28.2"),
            budget: known("1520000"),
            edited: known("0"),
            revenue: known("2310000"),
            ordered: known("48000.5"),
            lines: vec![LineBudget(GLAS.into(), "201628".into())],
            on_order: vec![OnOrder {
                line: Some(GLAS.into()),
                amount: "48000.5".into(),
            }],
            economic: Some(Economic::Fingerprint(keyed(7))),
        }
    }

    /// The hash lib/closes.ts names line 14 Glas by.
    const GLAS: &str = "5c1b2f3a4d6e7f80";

    fn keyed(count: u64) -> Fingerprint {
        Fingerprint {
            scheme: Some(SCHEME.into()),
            key: Some("a1b2c3d4e5f60718".into()),
            mac: Some("a".repeat(64)),
            sha256: None,
            count,
        }
    }

    fn plain() -> Fingerprint {
        Fingerprint {
            scheme: None,
            key: None,
            mac: None,
            sha256: Some("b".repeat(64)),
            count: 7,
        }
    }

    fn close(id: &str, period: &str, restates: Option<&str>) -> NewClose {
        NewClose {
            id: id.into(),
            period: period.into(),
            calculation: 1,
            restates: restates.map(Into::into),
            projects: vec![project("plan:036"), project("plan:038")],
        }
    }

    fn request(new: NewClose, base: u64) -> SaveClose {
        SaveClose { close: new, base }
    }

    #[test]
    fn the_stamp_is_the_time_passed_in() {
        assert_eq!(stamp(NOW), "2026-12-13T10:40:12Z");
        assert!(is_stamp(&stamp(NOW)));
        assert!(!is_stamp("2026-02-30T10:00:00Z"));
    }

    #[test]
    fn a_close_is_stamped_kept_one_revision_on_and_reads_back() {
        let first = save(Closes::default(), request(close("k1", "2026-11", None), 0), NOW).unwrap();
        assert_eq!(first.revision, 1);
        assert_eq!(first.closes[0].made_at, "2026-12-13T10:40:12Z");
        let text = serialize(&first).unwrap();
        assert_eq!(parse(&text), Ok(first.clone()));
        // Every figure is known or missing with why, as the webview sent it; never a missing one as 0.
        assert!(text.contains(r#""expectedCost":{"known":"1657477.75"}"#), "{text}");
        assert_eq!(parse(r#"{"revision":0,"closes":[]}"#), Ok(Closes::default()));
    }

    #[test]
    fn closing_a_month_again_is_a_restatement_of_its_newest_close_and_the_earlier_stays() {
        let one = save(Closes::default(), request(close("k1", "2026-11", None), 0), NOW).unwrap();
        // Another month beside it: its first close restates none.
        let two = save(one.clone(), request(close("k2", "2026-10", None), 1), NOW).unwrap();
        // The same month again without naming the close it replaces, or naming another: refused.
        assert_eq!(
            save(two.clone(), request(close("k3", "2026-11", None), 2), NOW),
            Err(ClosesError::NotNewest)
        );
        assert_eq!(
            save(two.clone(), request(close("k3", "2026-11", Some("k2")), 2), NOW),
            Err(ClosesError::NotNewest)
        );
        let three = save(two, request(close("k3", "2026-11", Some("k1")), 2), NOW).unwrap();
        assert_eq!(three.closes.len(), 3);
        assert_eq!(three.closes[0], one.closes[0], "the restated close is kept as it was");
        // Its restatement is now the newest: the next restates it, not the first.
        assert_eq!(
            save(three.clone(), request(close("k4", "2026-11", Some("k1")), 3), NOW),
            Err(ClosesError::NotNewest)
        );
        assert!(save(three, request(close("k4", "2026-11", Some("k3")), 3), NOW).is_ok());
        // A first close that names one restates nothing there is.
        assert_eq!(
            save(Closes::default(), request(close("k1", "2026-11", Some("k0")), 0), NOW),
            Err(ClosesError::NotNewest)
        );
    }

    #[test]
    fn a_years_file_holds_that_years_closes_alone() {
        let one = save(Closes::default(), request(close("k1", "2026-11", None), 0), NOW).unwrap();
        assert_eq!(
            save(one, request(close("k2", "2025-12", None), 1), NOW),
            Err(ClosesError::Invalid)
        );
    }

    #[test]
    fn a_save_made_from_an_older_revision_is_refused() {
        let saved = save(Closes::default(), request(close("k1", "2026-11", None), 0), NOW).unwrap();
        assert_eq!(
            save(saved.clone(), request(close("k2", "2026-10", None), 0), NOW),
            Err(ClosesError::Changed)
        );
        assert_eq!(
            save(saved, request(close("k2", "2026-10", None), 9), NOW),
            Err(ClosesError::Changed)
        );
    }

    #[test]
    fn a_save_that_would_change_or_drop_a_close_kept_is_refused() {
        let one = save(Closes::default(), request(close("k1", "2026-11", None), 0), NOW).unwrap();
        // The same id again would stand in for the close kept.
        let mut changed = close("k1", "2026-10", None);
        changed.projects[0].expected_cost = known("1");
        assert_eq!(save(one.clone(), request(changed, 1), NOW), Err(ClosesError::Immutable));
        // Whatever else would change one, or take one away, or put another before it: never a file that follows.
        let two = save(one.clone(), request(close("k2", "2026-10", None), 1), NOW).unwrap();
        let mut edited = two.clone();
        edited.closes[0].projects[0].expected_result = known("0");
        let mut dropped = two.clone();
        dropped.closes.remove(0);
        let mut emptied = two.clone();
        emptied.closes.clear();
        let mut reordered = two.clone();
        reordered.closes.swap(0, 1);
        let mut restamped = two.clone();
        restamped.closes[0].made_at = "2026-12-14T00:00:00Z".into();
        for (case, after) in [
            ("a figure changed", &edited),
            ("one dropped", &dropped),
            ("all dropped", &emptied),
            ("reordered", &reordered),
            ("restamped", &restamped),
        ] {
            assert_eq!(follows(&two, after), Err(ClosesError::Immutable), "{case}");
        }
        assert_eq!(follows(&one, &two), Ok(()));
        assert_eq!(follows(&two, &two), Ok(()));
    }

    #[test]
    fn a_month_still_to_come_is_never_closed_but_this_one_may_be() {
        // NOW is in December 2026.
        assert!(save(Closes::default(), request(close("k1", "2026-12", None), 0), NOW).is_ok());
        assert_eq!(
            save(Closes::default(), request(close("k1", "2027-01", None), 0), NOW),
            Err(ClosesError::Future)
        );
        // Late on the last day in UTC, the next month has begun east of it: that month may be closed.
        let last_evening = 1_798_754_400; // 2026-12-31T22:00:00Z
        assert!(
            save(
                Closes::default(),
                request(close("k1", "2027-01", None), 0),
                last_evening
            )
            .is_ok()
        );
        assert_eq!(
            save(
                Closes::default(),
                request(close("k1", "2027-02", None), 0),
                last_evening
            ),
            Err(ClosesError::Future)
        );
    }

    #[test]
    fn what_breaks_a_rule_is_refused() {
        let with = |change: &dyn Fn(&mut NewClose)| {
            let mut c = close("k1", "2026-11", None);
            change(&mut c);
            save(Closes::default(), request(c, 0), NOW)
        };
        for (case, bad) in [
            ("bad id", with(&|c| c.id = "k 1".into())),
            ("not a month", with(&|c| c.period = "2026-13".into())),
            ("a date", with(&|c| c.period = "2026-11-30".into())),
            ("calculation 0", with(&|c| c.calculation = 0)),
            (
                "the same project twice",
                with(&|c| c.projects.push(project("plan:036"))),
            ),
            ("an empty key", with(&|c| c.projects[0].key = String::new())),
            ("an untrimmed key", with(&|c| c.projects[0].key = " plan:036".into())),
            (
                "a Danish amount",
                with(&|c| c.projects[0].budget = known("1.520.000,00")),
            ),
            ("an exponent", with(&|c| c.projects[0].budget = known("1e6"))),
            ("an empty amount", with(&|c| c.projects[0].revenue = known(""))),
            (
                "a missing figure without a code",
                with(&|c| c.projects[0].revenue = Figure::Missing("Ikke læst".into())),
            ),
            (
                "nothing on order",
                with(&|c| c.projects[0].on_order[0].amount = "0".into()),
            ),
            (
                "less than nothing on order",
                with(&|c| c.projects[0].on_order[0].amount = "-5".into()),
            ),
            (
                "a line hash that isn't one",
                with(&|c| c.projects[0].lines[0].0 = "Glas".into()),
            ),
            (
                "a line budget that isn't an amount",
                with(&|c| c.projects[0].lines[0].1 = "201.628,00".into()),
            ),
            (
                "what is on order on a line that isn't a hash",
                with(&|c| c.projects[0].on_order[0].line = Some("14 Glas".into())),
            ),
            (
                "a fingerprint that isn't one",
                with(&|c| {
                    let mut f = keyed(1);
                    f.mac = Some("A".repeat(64));
                    c.projects[0].economic = Some(Economic::Fingerprint(f));
                }),
            ),
            (
                "a count beyond the limit",
                with(&|c| c.projects[0].economic = Some(Economic::Fingerprint(keyed(MAX_COUNT + 1)))),
            ),
            (
                "another scheme",
                with(&|c| {
                    let mut f = keyed(1);
                    f.scheme = Some("hmac-sha256/2".into());
                    c.projects[0].economic = Some(Economic::Fingerprint(f));
                }),
            ),
            (
                "a key id that isn't one",
                with(&|c| {
                    let mut f = keyed(1);
                    f.key = Some("A1B2".into());
                    c.projects[0].economic = Some(Economic::Fingerprint(f));
                }),
            ),
            (
                "a plain hash beside the MAC",
                with(&|c| {
                    let mut f = keyed(1);
                    f.sha256 = Some("b".repeat(64));
                    c.projects[0].economic = Some(Economic::Fingerprint(f));
                }),
            ),
            (
                "a plain fingerprint, made now",
                with(&|c| c.projects[0].economic = Some(Economic::Fingerprint(plain()))),
            ),
            (
                "not read, without a code",
                with(&|c| c.projects[0].economic = Some(Economic::NotRead(String::new()))),
            ),
        ] {
            assert_eq!(bad, Err(ClosesError::Invalid), "{case}");
        }
        // At the edges it is kept: a negative result, a project with no figures known and no e-conomic, none on order.
        let edge = with(&|c| {
            let p = &mut c.projects[0];
            p.expected_result = known("-345272.75");
            p.expected_cost = Figure::Missing("economic-figure".into());
            p.ordered = Figure::Missing("not-read".into());
            p.lines.clear();
            p.on_order.clear();
            p.economic = None;
            c.projects[1].economic = Some(Economic::NotRead("economic-unavailable".into()));
        });
        assert!(edge.is_ok(), "{edge:?}");
    }

    #[test]
    fn a_file_that_isnt_closes_is_unreadable() {
        let one = serialize(&save(Closes::default(), request(close("k1", "2026-11", None), 0), NOW).unwrap()).unwrap();
        for bad in [
            String::new(),
            "{\"revision\": 0, \"closes\": [".into(),
            r#"{"revision":0,"closes":[],"more":1}"#.into(),
            r#"{"revision":-1,"closes":[]}"#.into(),
            one.replace(r#""known":"1520000""#, r#""known":"1.520.000""#),
            one.replace(r#""madeAt":"2026-12-13T10:40:12Z""#, r#""madeAt":"i går""#),
            one.replace(r#""restates":null"#, r#""restates":"k0""#),
            one.replace(r#""number":"036""#, r#""number":"036","status":"on-track""#),
        ] {
            assert_eq!(parse(&bad), Err(ClosesError::Unreadable), "{bad:?}");
        }
        assert!(parse(&one).is_ok(), "the premise: the file unchanged reads");
        assert_eq!(
            parse(&" ".repeat(usize::try_from(MAX_BYTES).unwrap() + 1)),
            Err(ClosesError::Unreadable)
        );
    }

    #[test]
    fn more_than_the_file_may_hold_is_not_saved() {
        // At the count.
        let mut many = Closes::default();
        // One year's file: its months, each closed and restated again and again, each restating the one before.
        let mut newest: HashMap<String, String> = HashMap::new();
        for i in 0..MAX_CLOSES {
            let period = format!("2026-{:02}", i % 12 + 1);
            let id = format!("k{i}");
            many.closes.push(Close {
                id: id.clone(),
                period: period.clone(),
                made_at: stamp(NOW),
                calculation: 1,
                restates: newest.insert(period, id),
                projects: vec![],
            });
        }
        many.revision = 1;
        assert!(
            check(&many).is_ok(),
            "the premise: at the count, every other rule holds"
        );
        // One more close of November, restating its newest.
        let last = newest.get("2026-11").cloned();
        assert_eq!(
            save(many, request(close("kx", "2026-11", last.as_deref()), 1), NOW),
            Err(ClosesError::TooMany)
        );
        // Within the count, at the widest text: larger than parse reads, so not written.
        let wide_project = |i: usize| {
            let mut p = project(&format!("plan:{i}"));
            p.lines = (0..MAX_LINES)
                .map(|_| LineBudget(GLAS.into(), "999999999999999999.99".into()))
                .collect();
            p
        };
        let wide = Closes {
            revision: 1,
            closes: vec![Close {
                id: "k1".into(),
                period: "2026-11".into(),
                made_at: stamp(NOW),
                calculation: 1,
                restates: None,
                projects: (0..500).map(wide_project).collect(),
            }],
        };
        assert!(check(&wide).is_ok(), "the premise: every other rule holds");
        assert_eq!(serialize(&wide), Err(ClosesError::TooMany));
    }

    #[test]
    fn a_fingerprint_made_before_they_were_keyed_is_read_but_never_made() {
        // A file with one: read as it is.
        let mut one = save(Closes::default(), request(close("k1", "2026-11", None), 0), NOW).unwrap();
        one.closes[0].projects[0].economic = Some(Economic::Fingerprint(plain()));
        let text = serialize(&one).unwrap();
        assert!(text.contains(r#""fingerprint":{"sha256":""#), "{text}");
        assert_eq!(parse(&text), Ok(one.clone()));
        // A keyed one says its scheme and its key's id, never the key.
        let keyed_text =
            serialize(&save(Closes::default(), request(close("k1", "2026-11", None), 0), NOW).unwrap()).unwrap();
        assert!(
            keyed_text.contains(r#""fingerprint":{"scheme":"hmac-sha256/1","key":"a1b2c3d4e5f60718","mac":""#),
            "{keyed_text}"
        );
    }

    #[test]
    fn the_key_is_kept_once_never_replaced_and_its_debug_hides_it() {
        let a = FingerprintKey {
            id: "a1b2c3d4e5f60718".into(),
            key: "11".repeat(32),
        };
        let b = FingerprintKey {
            id: "0f1e2d3c4b5a6978".into(),
            key: "22".repeat(32),
        };
        assert_eq!(keep_key(None, a.clone()), Ok((a.clone(), true)));
        assert_eq!(keep_key(Some(a.clone()), b.clone()), Ok((a.clone(), false)));
        let text = serialize_key(&a).unwrap();
        assert_eq!(parse_key(&text), Ok(a.clone()));
        assert!(!format!("{a:?}").contains(&a.key), "the key never in Debug");
        for bad in [
            String::new(),
            "{".into(),
            text.replace("1111", "XXXX"),
            text.replace("a1b2c3d4e5f60718", "a1b2"),
            r#"{"id":"a1b2c3d4e5f60718","key":"11","more":1}"#.into(),
            " ".repeat(2000),
        ] {
            assert_eq!(parse_key(&bad), Err(ClosesError::KeyUnreadable), "{bad:?}");
        }
        let mut short = b;
        short.key = "22".repeat(16);
        assert_eq!(keep_key(None, short), Err(ClosesError::Invalid));
        assert_eq!(ClosesError::KeyMissing.code(), "closes-key-missing");
    }

    /// A busy year, as the review of #50 sized it: 200 projects of 60 lines, every month closed and restated once (24 closes),
    /// realistic line names and amounts, a keyed fingerprint each. One year's file must hold it, and read back, so ten years of
    /// them can be kept. The time to read it is said.
    #[test]
    fn a_busy_year_of_closes_fits_and_reads_back() {
        let project = |p: usize| ClosedProject {
            key: format!("plan:{p:03}"),
            number: format!("{p:03}"),
            expected_cost: known("1657477.75"),
            expected_result: known("652522.25"),
            ratio: known("28.2"),
            budget: known("1520000"),
            edited: known("0"),
            revenue: known("2310000"),
            ordered: known("48000.5"),
            lines: (0..60)
                .map(|l| {
                    LineBudget(
                        format!("{:016x}", 0x5c1b_2f3a_4d6e_7f80_u64 + l),
                        format!("{}.5", 201_628 + l),
                    )
                })
                .collect(),
            on_order: vec![OnOrder {
                line: Some(GLAS.into()),
                amount: "48000.5".into(),
            }],
            economic: Some(Economic::Fingerprint(keyed(6))),
        };
        let mut year = Closes::default();
        let mut newest: HashMap<String, String> = HashMap::new();
        for i in 0..24 {
            let period = format!("2026-{:02}", i % 12 + 1);
            let id = format!("k{i}");
            year.closes.push(Close {
                id: id.clone(),
                period: period.clone(),
                made_at: stamp(NOW),
                calculation: 1,
                restates: newest.insert(period, id),
                projects: (0..200).map(project).collect(),
            });
        }
        year.revision = 24;
        let text = serialize(&year).expect("a busy year fits one file");
        let started = std::time::Instant::now();
        let back = parse(&text).expect("and reads back");
        eprintln!(
            "a busy year: {} closes, {} kB, read in {} ms",
            back.closes.len(),
            text.len() / 1000,
            started.elapsed().as_millis()
        );
        assert!(text.len() as u64 <= MAX_BYTES);
        assert_eq!(file_name(2026).as_deref(), Some("closes-2026.json"));
        assert_eq!(year_of("2026-11"), Some(2026));
        assert_eq!(file_name(1999), None);
        assert_eq!(back, year);
    }
}
