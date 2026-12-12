//! e-conomic in the web build (ADR-0009 W5b): the list with e-conomic's projects, from the answers the web worker
//! fetched through the portal (`/connect/v1/…`), as the desktop's `portfolio` command builds it
//! (apps/desktop/src-tauri/src/commands.rs). The worker fetches; this checks every answer against the contract and the
//! clock, pairs by number, and builds the rows, with the desktop's own functions. Nothing here keeps anything: the
//! pairings come in as their file's text and go out as new text where pairing by number changed them, and the figures
//! go back to the worker's memory only.

use std::collections::BTreeMap;

use omnie_core::contract::{
    Capability, ConnectionList, ConnectionStatus, ErrorBody, SourceProjectList, retrieved_too_late,
};
use omnie_core::overview::{Pairing, Plan, ProjectRow, SourceRow, Totals, portfolio as build_portfolio, totals};
use omnie_core::pairing::{
    By, ConnectionProblem, ConnectionState, Pairings, SourcesRead, StalePairing, pair_by_number, stale_pairings,
    waiting_for_pairing,
};
use omnie_core::time::Timestamp;
use serde::{Deserialize, Serialize};

use crate::CURRENCY;

/// An answer the worker had from the portal: its status and its body's text.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Answered {
    pub status: u16,
    pub body: String,
}

/// Why the read of the connections failed, as the desktop's `ReadProblem` says it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ReadProblem {
    /// The organization's token is revoked or wrong (the portal's 502 `connect_unavailable`).
    Unauthorized,
    /// Connect couldn't be reached, or answered something unusable.
    Unavailable,
    RateLimited,
}

/// The connections answer, checked: the connections, or why there are none to read.
fn connections_of(answer: &Answered) -> Result<ConnectionList, ReadProblem> {
    if answer.status == 200 {
        return omnie_core::strict::from_slice::<ConnectionList>(answer.body.as_bytes())
            .map_err(|_| ReadProblem::Unavailable);
    }
    Err(match answer.status {
        429 => ReadProblem::RateLimited,
        // The portal's own answer for a token Connect refuses: the person is still signed in.
        502 if serde_json::from_str::<serde_json::Value>(&answer.body)
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_owned))
            .as_deref()
            == Some("connect_unavailable") =>
        {
            ReadProblem::Unauthorized
        }
        _ => ReadProblem::Unavailable,
    })
}

/// What [`connections_to_read`] answers: the connections whose projects the worker is to fetch next, or why it can't.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ToRead {
    Ok(Vec<String>),
    ReadProblem(ReadProblem),
}

/// The connections whose projects the worker fetches next: those that can list projects (as the desktop's
/// `read_sources` asks only those).
pub fn connections_to_read(answer: &Answered) -> ToRead {
    match connections_of(answer) {
        Ok(list) => ToRead::Ok(
            list.items
                .iter()
                .filter(|c| c.can(&Capability::Projects))
                .map(|c| c.id.as_str().to_owned())
                .collect(),
        ),
        Err(problem) => ToRead::ReadProblem(problem),
    }
}

/// A connection's projects answer, checked against the contract and the clock: the list, or the connection's
/// problem.
fn projects_of(answer: Option<&Answered>, now_ms: i64) -> Result<SourceProjectList, ConnectionProblem> {
    let Some(answer) = answer else {
        return Err(ConnectionProblem::Unavailable);
    };
    if answer.status == 200 {
        let list = omnie_core::strict::from_slice::<SourceProjectList>(answer.body.as_bytes())
            .map_err(|_| ConnectionProblem::Unavailable)?;
        if retrieved_too_late(&list.retrieved_at, now_ms) {
            return Err(ConnectionProblem::Unavailable);
        }
        return Ok(list);
    }
    let code = omnie_core::strict::from_slice::<ErrorBody>(answer.body.as_bytes())
        .ok()
        .map(|b| b.error.code);
    Err(ConnectionProblem::of(code.as_ref()))
}

/// What the worker gives [`live`].
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LiveInput {
    /// The Budgetarks read, as `read_budgetark` answered them.
    pub plans: Vec<Plan>,
    /// Every project number the Budgetarks hold, or `null` where they weren't all read (stale pairings, as the
    /// desktop's `loaded`).
    pub loaded: Option<Vec<String>>,
    /// The connections answer.
    pub connections: Answered,
    /// Each connection's projects answer, by connection ID: those `connections_to_read` named.
    pub projects: BTreeMap<String, Answered>,
    /// The pairings file's text, or `null` where there is none yet.
    pub pairings: Option<String>,
    /// The page's clock, in milliseconds since 1970.
    pub now_ms: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionJson {
    id: String,
    name: String,
    needs_reconnect: bool,
    problem: Option<ConnectionProblem>,
    can_read_costs: bool,
    can_read_invoiced: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnpairedJson {
    connection_id: String,
    source_project_id: String,
    number: String,
    name: String,
}

/// What [`live`] answers: the fields of the desktop's `PortfolioJson` that e-conomic and the pairings decide, and the
/// pairings' new text where pairing by number changed them (the worker writes it whole), else `null`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveAnswer {
    /// `pairings-unreadable` where the pairings' text isn't a pairing file: every Budgetark is shown on its own, as the
    /// desktop does, and the file is left as it is.
    live_problem: Option<&'static str>,
    read_problem: Option<ReadProblem>,
    organization_name: Option<String>,
    connections: Vec<ConnectionJson>,
    retrieved_at: Option<String>,
    projects: Vec<ProjectRow>,
    stale: Vec<StalePairing>,
    unpaired: Vec<UnpairedJson>,
    paired_by_number: usize,
    totals: Totals,
    pairings: Option<String>,
}

/// The list with e-conomic, as the desktop's `portfolio` command builds it once its settings are open.
pub fn live(input: &LiveInput) -> LiveAnswer {
    let numbers: Vec<String> = input.plans.iter().map(|p| p.number.clone()).collect();
    let mut answer = LiveAnswer {
        live_problem: None,
        read_problem: None,
        organization_name: None,
        connections: Vec::new(),
        retrieved_at: None,
        projects: Vec::new(),
        stale: Vec::new(),
        unpaired: Vec::new(),
        paired_by_number: 0,
        totals: totals(&[]),
        pairings: None,
    };
    let pairings = match input.pairings.as_deref() {
        None => Pairings::default(),
        Some(text) => match Pairings::parse(text) {
            Some(pairings) => pairings,
            None => {
                answer.live_problem = Some("pairings-unreadable");
                answer.projects = build_portfolio(&input.plans, None, |_| None, CURRENCY);
                answer.totals = totals(&answer.projects);
                return answer;
            }
        },
    };
    let read = match connections_of(&input.connections) {
        Err(problem) => {
            answer.read_problem = Some(problem);
            None
        }
        Ok(list) => Some(sources_read(list, &input.projects, input.now_ms)),
    };
    let mut pairings = pairings;
    if let Some(read) = &read
        && waiting_for_pairing(&numbers, &pairings)
    {
        let (next, made) = pair_by_number(&numbers, read, &pairings);
        if made > 0 {
            answer.pairings = Some(next.to_text());
            pairings = next;
        }
        answer.paired_by_number = made;
    }
    let pairing_of = |number: &str| {
        pairings.links.get(number).map(|l| Pairing {
            connection_id: l.connection_id.clone(),
            source_project_id: l.source_project_id.clone(),
            by_number: l.by == Some(By::Number),
        })
    };
    let sources = read.as_ref().map(|r| r.projects.as_slice());
    answer.projects = build_portfolio(&input.plans, sources, pairing_of, CURRENCY);
    answer.stale = stale_pairings(input.loaded.as_deref(), read.as_ref(), &pairings);
    if let Some(read) = &read {
        answer.organization_name = read
            .connections
            .first()
            .map(|c| c.connection.display_name.as_str().to_owned());
        answer.retrieved_at = read.retrieved_at.as_ref().map(|t| t.as_str().to_owned());
        answer.connections = read
            .connections
            .iter()
            .map(|c| ConnectionJson {
                id: c.connection.id.as_str().to_owned(),
                name: c.connection.display_name.as_str().to_owned(),
                needs_reconnect: c.connection.status == ConnectionStatus::NeedsReconnect,
                problem: c.problem,
                can_read_costs: c.connection.can(&Capability::ProjectCostTotals),
                can_read_invoiced: c.connection.can(&Capability::ProjectInvoiced),
            })
            .collect();
        answer.unpaired = answer
            .projects
            .iter()
            .filter(|r| r.plan.is_none())
            .filter_map(|r| r.economic.as_ref())
            .map(|e| UnpairedJson {
                connection_id: e.connection_id.clone(),
                source_project_id: e.source_project_id.clone(),
                number: e.number.clone(),
                name: e.name.clone(),
            })
            .collect();
    }
    answer.totals = totals(&answer.projects);
    answer
}

/// The read, connection by connection, as the desktop's `read_sources` makes it from the client's answers.
fn sources_read(list: ConnectionList, projects: &BTreeMap<String, Answered>, now_ms: i64) -> SourcesRead {
    let mut connections = Vec::with_capacity(list.items.len());
    let mut rows = Vec::new();
    let mut retrieved_at: Option<Timestamp> = None;
    for connection in list.items {
        if !connection.can(&Capability::Projects) {
            connections.push(ConnectionState {
                connection,
                problem: Some(ConnectionProblem::CapabilityMissing),
            });
            continue;
        }
        match projects_of(projects.get(connection.id.as_str()), now_ms) {
            Err(problem) => connections.push(ConnectionState {
                connection,
                problem: Some(problem),
            }),
            Ok(list) => {
                if retrieved_at
                    .as_ref()
                    .is_none_or(|r| list.retrieved_at.unix_ms() < r.unix_ms())
                {
                    retrieved_at = Some(list.retrieved_at.clone());
                }
                for project in list.items {
                    rows.push(SourceRow {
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
    SourcesRead {
        connections,
        projects: rows,
        retrieved_at,
    }
}
