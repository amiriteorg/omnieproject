//! Pairings of Budgetark projects (by project number) with e-conomic projects, one to one: the rules, with no file
//! access, so the desktop (omnie-workspace's `FileLinks`, which keeps them in a file) and the web build (ADR-0009 W5b,
//! which keeps them in OPFS) pair the same way. Moved here from omnie-workspace unchanged in behaviour. Not in
//! omnie-local: the crates that reach Omnie Connect must not depend on that one, and omnie-workspace does reach it.
//!
//! The format is the file `bun run live` writes (`apps/api/src/live.ts`, `FileLinks`): project numbers and identifiers
//! only, never figures (ADR-0002).

use std::collections::{BTreeMap, BTreeSet};

use crate::contract::{Connection, ErrorCode, is_id};
use crate::overview::{SourceRow, small_number};
use crate::time::Timestamp;
use serde::{Deserialize, Serialize};

/// A project number as a pairing file holds it: 1 to 64 of `A–Z a–z 0–9 . _ -`.
pub fn is_project_number(text: &str) -> bool {
    (1..=64).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Link {
    pub connection_id: String,
    pub source_project_id: String,
    /// `Some(By::Number)`: paired automatically because the numbers match (001 is 1). `None`: by a person.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<By>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum By {
    Number,
}

impl Link {
    pub fn new(connection_id: &str, source_project_id: &str) -> Link {
        Link {
            connection_id: connection_id.to_owned(),
            source_project_id: source_project_id.to_owned(),
            by: None,
        }
    }
    fn same(&self, other: &Link) -> bool {
        self.connection_id == other.connection_id && self.source_project_id == other.source_project_id
    }
}

#[derive(Debug, Default, Clone, Copy)]
pub struct SetOptions<'a> {
    /// The project expected to hold the e-conomic project now; it moves from there in the same step.
    pub replaces: Option<&'a str>,
    /// An automatic pairing: made only if the project isn't paired, a person hasn't removed a pairing of
    /// it, and no project holds that e-conomic project, all checked when it's applied.
    pub by_number: bool,
    /// Removing a pairing is remembered unless this is `Some(false)`, for one whose Budgetark simply isn't
    /// loaded any more.
    pub decline: Option<bool>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PairingsFile {
    version: u8,
    links: BTreeMap<String, Link>,
    /// Projects whose pairing a person removed: pairing by number leaves them alone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    declined: Option<Vec<String>>,
}

/// Not a project number: the change is refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NotAProjectNumber;

/// An organization's pairings, and the projects a person unpaired.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Pairings {
    pub links: BTreeMap<String, Link>,
    pub declined: BTreeSet<String>,
}

impl Pairings {
    /// The pairings a file's text holds, or `None` if it isn't a pairing file this version reads.
    pub fn parse(text: &str) -> Option<Pairings> {
        let file: PairingsFile = serde_json::from_str(text).ok()?;
        let valid = file.version == 1
            && file
                .links
                .iter()
                .all(|(n, l)| is_project_number(n) && is_id(&l.connection_id) && is_id(&l.source_project_id))
            && file.declined.iter().flatten().all(|n| is_project_number(n));
        valid.then(|| Pairings {
            links: file.links,
            declined: file.declined.unwrap_or_default().into_iter().collect(),
        })
    }

    /// The file's text: pretty JSON and a final newline, as `bun run live` writes it.
    pub fn to_text(&self) -> String {
        let file = PairingsFile {
            version: 1,
            links: self.links.clone(),
            declined: (!self.declined.is_empty()).then(|| self.declined.iter().cloned().collect()),
        };
        // Strings and maps of strings only: serializing can't fail.
        let mut text = serde_json::to_string_pretty(&file).unwrap_or_default();
        text.push('\n');
        text
    }

    /// Pairs (or with `None` unpairs) a project, as the pairings stand now: the pairings it makes, or `None` where
    /// the change is refused (another project holds that e-conomic project and `replaces` doesn't name it, or an
    /// automatic pairing finds the project paired, unpaired by a person, or the e-conomic project taken).
    pub fn apply(
        &self,
        project_number: &str,
        link: Option<Link>,
        options: SetOptions<'_>,
    ) -> Result<Option<Pairings>, NotAProjectNumber> {
        if !is_project_number(project_number) {
            return Err(NotAProjectNumber);
        }
        let holders: Vec<String> = match &link {
            Some(link) => self
                .links
                .iter()
                .filter(|(n, other)| n.as_str() != project_number && other.same(link))
                .map(|(n, _)| n.clone())
                .collect(),
            None => Vec::new(),
        };
        if options.by_number {
            // A pairing a person has made, or removed, wins over one by number.
            if link.is_none()
                || self.links.contains_key(project_number)
                || self.declined.contains(project_number)
                || !holders.is_empty()
            {
                return Ok(None);
            }
        } else if !holders.is_empty() && holders.iter().any(|n| Some(n.as_str()) != options.replaces) {
            return Ok(None);
        }
        let mut next = self.clone();
        // A project a person took the e-conomic project away from stays unpaired.
        for n in holders {
            next.links.remove(&n);
            next.declined.insert(n);
        }
        match link {
            Some(link) => {
                let by = options.by_number.then_some(By::Number);
                next.links.insert(project_number.to_owned(), Link { by, ..link });
                if !options.by_number {
                    next.declined.remove(project_number);
                }
            }
            None => {
                next.links.remove(project_number);
                if options.decline != Some(false) {
                    next.declined.insert(project_number.to_owned());
                }
            }
        }
        Ok(Some(next))
    }
}

/// Why a connection's projects aren't listed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ConnectionProblem {
    /// An administrator must reconnect it in Omnie Connect.
    NeedsReconnect,
    /// The connection can't list projects.
    CapabilityMissing,
    /// Temporarily unreadable: try again later.
    Unavailable,
}

impl ConnectionProblem {
    /// A connection whose projects couldn't be read, by Connect's error code (`None`: no usable error, the answer was
    /// unreadable or Connect couldn't be reached). The same mapping as the desktop's (omnie-workspace `problem_of`).
    pub fn of(code: Option<&ErrorCode>) -> ConnectionProblem {
        match code {
            Some(ErrorCode::NeedsReconnect) => ConnectionProblem::NeedsReconnect,
            Some(ErrorCode::CapabilityMissing | ErrorCode::NotFound) => ConnectionProblem::CapabilityMissing,
            _ => ConnectionProblem::Unavailable,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ConnectionState {
    pub connection: Connection,
    pub problem: Option<ConnectionProblem>,
}

/// What a read of the organization's e-conomic projects found, connection by connection.
#[derive(Debug, Clone, PartialEq)]
pub struct SourcesRead {
    pub connections: Vec<ConnectionState>,
    pub projects: Vec<SourceRow>,
    /// The oldest retrieval time among the lists: how fresh the figures are at worst.
    pub retrieved_at: Option<Timestamp>,
}

impl SourcesRead {
    /// Every connection was read: nothing hides a project with the same number.
    pub fn complete(&self) -> bool {
        self.connections.iter().all(|c| c.problem.is_none())
    }
}

/// Whether any Budgetark is left for pairing by number to try. If none is, e-conomic isn't read for it.
pub fn waiting_for_pairing(plan_numbers: &[String], pairings: &Pairings) -> bool {
    plan_numbers
        .iter()
        .any(|n| small_number(n).is_some() && !pairings.links.contains_key(n) && !pairings.declined.contains(n))
}

/// The pairings by number a read allows, the rules `bun run live` uses:
/// - only on a complete read, since a connection that couldn't be read might hold the same number;
/// - only when exactly one Budgetark and exactly one e-conomic project have the number, counted before
///   anything is taken, because a number in two places is for a person to decide.
///
/// Whether each is made is `Pairings::apply`'s to say (never a project a person unpaired, never an e-conomic project
/// another project holds), as the pairings stand when it is applied.
pub fn by_number_candidates(plan_numbers: &[String], read: &SourcesRead) -> Vec<(String, Link)> {
    if !read.complete() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for number in plan_numbers {
        let Some(value) = small_number(number) else { continue };
        let twins = plan_numbers.iter().filter(|n| small_number(n) == Some(value)).count();
        if twins != 1 {
            continue;
        }
        let mut matches = read
            .projects
            .iter()
            .filter(|r| small_number(r.project.number.as_str()) == Some(value));
        let (Some(only), None) = (matches.next(), matches.next()) else {
            continue;
        };
        out.push((
            number.clone(),
            Link::new(&only.connection_id, only.project.source_project_id.as_str()),
        ));
    }
    out
}

/// Pairs each Budgetark with the e-conomic project of the same number (001 is 1), in memory: the pairings it leaves,
/// and how many it made.
pub fn pair_by_number(plan_numbers: &[String], read: &SourcesRead, pairings: &Pairings) -> (Pairings, usize) {
    let mut current = pairings.clone();
    let mut made = 0_usize;
    for (number, link) in by_number_candidates(plan_numbers, read) {
        let options = SetOptions {
            by_number: true,
            ..SetOptions::default()
        };
        if let Ok(Some(next)) = current.apply(&number, Some(link), options) {
            current = next;
            made = made.saturating_add(1);
        }
    }
    (current, made)
}

/// Why a pairing shows nowhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum StaleReason {
    /// Its Budgetark isn't loaded.
    ProjectNotLoaded,
    /// The organization no longer has its connection.
    ConnectionGone,
    /// Its connection was read and no longer lists its e-conomic project.
    SourceGone,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StalePairing {
    pub project_number: String,
    pub connection_id: String,
    pub source_project_id: String,
    pub reason: StaleReason,
}

/// Pairings that show nowhere, so a person can remove them.
///
/// `loaded` is every project number the Budgetark folder holds, or `None` when the folder wasn't read in
/// full (none chosen, unreadable, or a file whose number couldn't be read): a pairing is said not to be loaded
/// only when the whole folder is known not to hold its project.
pub fn stale_pairings(loaded: Option<&[String]>, read: Option<&SourcesRead>, pairings: &Pairings) -> Vec<StalePairing> {
    let mut stale = Vec::new();
    for (number, link) in &pairings.links {
        let reason = if loaded.is_some_and(|numbers| !numbers.contains(number)) {
            Some(StaleReason::ProjectNotLoaded)
        } else if let Some(read) = read {
            let state = read
                .connections
                .iter()
                .find(|c| c.connection.id.as_str() == link.connection_id);
            match state {
                None => Some(StaleReason::ConnectionGone),
                Some(c) if c.problem.is_none() => {
                    let listed = read.projects.iter().any(|r| {
                        r.connection_id == link.connection_id
                            && r.project.source_project_id.as_str() == link.source_project_id
                    });
                    (!listed).then_some(StaleReason::SourceGone)
                }
                Some(_) => None,
            }
        } else {
            None
        };
        if let Some(reason) = reason {
            stale.push(StalePairing {
                project_number: number.clone(),
                connection_id: link.connection_id.clone(),
                source_project_id: link.source_project_id.clone(),
                reason,
            });
        }
    }
    stale
}
