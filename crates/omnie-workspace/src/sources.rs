//! Reading the organization's e-conomic projects through Omnie Connect, connection by connection. A
//! connection that can't be read is reported with its problem, and the others are listed all the same.
//! Reads happen only when a person does something (ADR-0002); nothing read is stored.

use omnie_connect::{ConnectClient, ConnectError, ConnectErrorCode};
use omnie_core::contract::{Capability, Connection};
// Moved to omnie-core so the web build can use it (ADR-0009 W1); re-exported so callers don't change.
use omnie_core::overview::SourceRow;
pub use omnie_core::overview::small_number;
use omnie_core::time::Timestamp;
use serde::Serialize;

use crate::links::{FileLinks, Link, LinksError, SetOptions};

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

impl From<&ConnectError> for ConnectionProblem {
    fn from(error: &ConnectError) -> Self {
        match error.code {
            ConnectErrorCode::NeedsReconnect => ConnectionProblem::NeedsReconnect,
            ConnectErrorCode::CapabilityMissing | ConnectErrorCode::NotFound => ConnectionProblem::CapabilityMissing,
            _ => ConnectionProblem::Unavailable,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ConnectionState {
    pub connection: Connection,
    pub problem: Option<ConnectionProblem>,
}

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

pub async fn read_sources(client: &ConnectClient) -> Result<SourcesRead, ConnectError> {
    let list = client.list_connections().await?;
    let mut connections = Vec::with_capacity(list.items.len());
    let mut projects = Vec::new();
    let mut retrieved_at: Option<Timestamp> = None;
    for connection in list.items {
        if !connection.can(&Capability::Projects) {
            connections.push(ConnectionState {
                connection,
                problem: Some(ConnectionProblem::CapabilityMissing),
            });
            continue;
        }
        match client.list_source_projects(connection.id.as_str()).await {
            Err(error) => connections.push(ConnectionState {
                connection,
                problem: Some((&error).into()),
            }),
            Ok(list) => {
                if retrieved_at
                    .as_ref()
                    .is_none_or(|r| list.retrieved_at.unix_ms() < r.unix_ms())
                {
                    retrieved_at = Some(list.retrieved_at.clone());
                }
                for project in list.items {
                    projects.push(SourceRow {
                        connection_id: connection.id.as_str().to_owned(),
                        connection_name: connection.display_name.as_str().to_owned(),
                        project,
                        currency: list.currency,
                    });
                }
                connections.push(ConnectionState {
                    connection,
                    problem: None,
                });
            }
        }
    }
    Ok(SourcesRead {
        connections,
        projects,
        retrieved_at,
    })
}

/// Whether any Budgetark is left for pairing by number to try. If none is, e-conomic isn't read for it.
pub fn waiting_for_pairing(plan_numbers: &[String], links: &FileLinks) -> bool {
    let (all, declined) = (links.all(), links.declined());
    plan_numbers
        .iter()
        .any(|n| small_number(n).is_some() && !all.contains_key(n) && !declined.contains(n))
}

/// Pairs each Budgetark with the e-conomic project of the same number (001 is 1), the rules
/// `bun run live` uses:
/// - only on a complete read, since a connection that couldn't be read might hold the same number;
/// - only when exactly one Budgetark and exactly one e-conomic project have the number, counted before
///   anything is taken, because a number in two places is for a person to decide;
/// - never a project a person unpaired, and never an e-conomic project another project holds.
///
/// Returns how many pairings were made.
pub fn pair_by_number(plan_numbers: &[String], read: &SourcesRead, links: &FileLinks) -> Result<usize, LinksError> {
    if !read.complete() {
        return Ok(0);
    }
    let mut made = 0_usize;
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
        let link = Link::new(&only.connection_id, only.project.source_project_id.as_str());
        if links.set(
            number,
            Some(link),
            SetOptions {
                by_number: true,
                ..SetOptions::default()
            },
        )? {
            made = made.saturating_add(1);
        }
    }
    Ok(made)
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
pub fn stale_pairings(loaded: Option<&[String]>, read: Option<&SourcesRead>, links: &FileLinks) -> Vec<StalePairing> {
    let mut stale = Vec::new();
    for (number, link) in links.all() {
        let reason = if loaded.is_some_and(|numbers| !numbers.contains(&number)) {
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
                project_number: number,
                connection_id: link.connection_id,
                source_project_id: link.source_project_id,
                reason,
            });
        }
    }
    stale
}
