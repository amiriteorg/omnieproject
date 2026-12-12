//! Reading the organization's e-conomic projects through Omnie Connect, connection by connection. A
//! connection that can't be read is reported with its problem, and the others are listed all the same.
//! Reads happen only when a person does something (ADR-0002); nothing read is stored.

use omnie_connect::{ConnectClient, ConnectError, ConnectErrorCode};
use omnie_core::contract::Capability;
// Moved to omnie-core so the web build can use it (ADR-0009 W1, W5b); re-exported so callers don't change.
use omnie_core::overview::SourceRow;
pub use omnie_core::overview::small_number;
use omnie_core::pairing;
pub use omnie_core::pairing::{ConnectionProblem, ConnectionState, SourcesRead, StalePairing, StaleReason};
use omnie_core::time::Timestamp;

use crate::links::{FileLinks, LinksError, SetOptions};

/// Why a connection that couldn't be read isn't listed, from Connect's error.
pub fn problem_of(error: &ConnectError) -> ConnectionProblem {
    match error.code {
        ConnectErrorCode::NeedsReconnect => ConnectionProblem::NeedsReconnect,
        ConnectErrorCode::CapabilityMissing | ConnectErrorCode::NotFound => ConnectionProblem::CapabilityMissing,
        _ => ConnectionProblem::Unavailable,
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
                problem: Some(problem_of(&error)),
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
    pairing::waiting_for_pairing(plan_numbers, &links.snapshot())
}

/// Pairs each Budgetark with the e-conomic project of the same number (001 is 1), by the rules of
/// `omnie_core::pairing::by_number_candidates`, each written as it is made, and each checked again when it is (a
/// pairing a person is saving meanwhile wins). Returns how many pairings were made.
pub fn pair_by_number(plan_numbers: &[String], read: &SourcesRead, links: &FileLinks) -> Result<usize, LinksError> {
    let mut made = 0_usize;
    for (number, link) in pairing::by_number_candidates(plan_numbers, read) {
        if links.set(
            &number,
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

/// Pairings that show nowhere, so a person can remove them (`omnie_core::pairing::stale_pairings`).
pub fn stale_pairings(loaded: Option<&[String]>, read: Option<&SourcesRead>, links: &FileLinks) -> Vec<StalePairing> {
    pairing::stale_pairings(loaded, read, &links.snapshot())
}
