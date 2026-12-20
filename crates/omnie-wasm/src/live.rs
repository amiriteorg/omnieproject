//! e-conomic in the web build (ADR-0009 W5b): the list with e-conomic's projects, from the answers the web worker
//! fetched through the portal (`/connect/v1/…`), as the desktop's `portfolio` command builds it
//! (apps/desktop/src-tauri/src/commands.rs). The worker fetches; this checks every answer against the contract and the
//! clock, pairs by number, and builds the rows, with the desktop's own functions. Nothing here keeps anything: the
//! pairings come in as their file's text, the pairings made by number go out as a list, and the figures go back to the
//! worker's memory only. The worker writes those pairings with [`apply_by_number`] on the file as it is when it writes,
//! as the desktop checks each again under its lock (omnie-workspace `pair_by_number`): a pairing a person saved while
//! e-conomic was being read wins.

use std::collections::BTreeMap;

use omnie_core::contract::{
    Capability, ConnectionList, ConnectionStatus, ErrorBody, ErrorCode, SourceProjectList, is_id, retrieved_too_late,
};
use omnie_core::overview::{Pairing, Plan, ProjectRow, SourceRow, Totals, portfolio as build_portfolio, totals};
use omnie_core::pairing::{
    By, ConnectionProblem, ConnectionState, Link, Pairings, SetOptions, SourcesRead, StalePairing,
    by_number_candidates, is_project_number, stale_pairings, waiting_for_pairing,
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

/// The connections answer, checked: the connections, or why there are none to read. A refusal is read as the desktop
/// reads it (commands.rs `portfolio`): by Connect's error code, `unauthorized` or `not_found` (a token for another
/// organization) as the token's problem and `rate_limited` as a wait; the portal's own 502 `connect_unavailable` (the
/// stored token refused) as the token's problem too; anything else as Connect unavailable.
fn connections_of(answer: &Answered) -> Result<ConnectionList, ReadProblem> {
    if answer.status == 200 {
        return omnie_core::strict::from_slice::<ConnectionList>(answer.body.as_bytes())
            .map_err(|_| ReadProblem::Unavailable);
    }
    if let Ok(body) = omnie_core::strict::from_slice::<ErrorBody>(answer.body.as_bytes()) {
        return Err(match body.error.code {
            ErrorCode::Unauthorized | ErrorCode::NotFound => ReadProblem::Unauthorized,
            ErrorCode::RateLimited => ReadProblem::RateLimited,
            _ => ReadProblem::Unavailable,
        });
    }
    let portal_code = serde_json::from_str::<serde_json::Value>(&answer.body)
        .ok()
        .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_owned));
    Err(match (answer.status, portal_code.as_deref()) {
        (502, Some("connect_unavailable")) => ReadProblem::Unauthorized,
        (429, _) => ReadProblem::RateLimited,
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
    can_read_invoices: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnpairedJson {
    connection_id: String,
    source_project_id: String,
    number: String,
    name: String,
}

/// A pairing made by number, for the worker to write with [`apply_by_number`].
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MadeJson {
    project_number: String,
    connection_id: String,
    source_project_id: String,
}

/// What [`live`] answers: the fields of the desktop's `PortfolioJson` that e-conomic and the pairings decide, and the
/// pairings made by number (the rows already show them), for the worker to write.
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
    made_by_number: Vec<MadeJson>,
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
        made_by_number: Vec::new(),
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
        for (number, link) in by_number_candidates(&numbers, read) {
            if let Ok(Some(next)) = pairings.apply(&number, Some(link.clone()), by_number()) {
                pairings = next;
                answer.made_by_number.push(MadeJson {
                    project_number: number,
                    connection_id: link.connection_id,
                    source_project_id: link.source_project_id,
                });
            }
        }
        answer.paired_by_number = answer.made_by_number.len();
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
                can_read_invoices: c.connection.can(&Capability::ProjectInvoices),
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

fn by_number() -> SetOptions<'static> {
    SetOptions {
        by_number: true,
        ..SetOptions::default()
    }
}

/// What the worker gives [`apply_by_number`]: the pairings file's text as it is now (`null` where there is none) and
/// the pairings `live` made.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplyInput {
    pub pairings: Option<String>,
    pub made: Vec<MadeJson>,
}

/// What [`apply_by_number`] answers: the file's new text (`null` where nothing changed) and how many were written.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    pairings: Option<String>,
    written: usize,
}

/// The pairings made by number, applied to the file as it is now, each checked again as the desktop checks it under
/// its lock: never a project paired or unpaired by a person meanwhile, never an e-conomic project taken meanwhile.
/// `Err("pairings-unreadable")` where the text isn't a pairing file; it is left as it is.
pub fn apply_by_number(input: &ApplyInput) -> Result<Applied, &'static str> {
    let mut pairings = match input.pairings.as_deref() {
        None => Pairings::default(),
        Some(text) => Pairings::parse(text).ok_or("pairings-unreadable")?,
    };
    let mut written = 0_usize;
    for made in &input.made {
        let link = Link::new(&made.connection_id, &made.source_project_id);
        match pairings.apply(&made.project_number, Some(link), by_number()) {
            Ok(Some(next)) => {
                pairings = next;
                written = written.saturating_add(1);
            }
            Ok(None) => {}
            Err(_) => return Err("invalid-request"),
        }
    }
    Ok(Applied {
        pairings: (written > 0).then(|| pairings.to_text()),
        written,
    })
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

/// A pairing a person makes or removes (the desktop's `pair` and `unpair` commands, commands.rs), on the pairings file's
/// text as it is now.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangeInput {
    pub pairings: Option<String>,
    pub number: String,
    /// The e-conomic project to pair with; `null` removes the pairing.
    pub link: Option<LinkJson>,
    /// The project that holds the e-conomic project now, where the person chose to move it from there.
    #[serde(default)]
    pub replaces: Option<String>,
    /// Removing: the Budgetark simply isn't loaded any more, so pairing by number may pair it again.
    #[serde(default)]
    pub forget: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LinkJson {
    pub connection_id: String,
    pub source_project_id: String,
}

/// What [`change`] answers: the outcome, as the desktop's `PairOutcome` says it, and the file's new text (`null` where
/// nothing changed).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    outcome: &'static str,
    /// For `taken`: the project that holds the e-conomic project, so the person can move it from there.
    holder: Option<String>,
    pairings: Option<String>,
}

/// Pairs or unpairs a project by hand, with the desktop's rules: `invalid-request` for a number or an ID the pairing file
/// can't hold, `pairings-unreadable` where the file isn't one (it is left as it is); `taken`, with the holder, where
/// another project holds the e-conomic project and `replaces` doesn't name it.
pub fn change(input: &ChangeInput) -> Result<Changed, &'static str> {
    let valid = is_project_number(&input.number)
        && input.replaces.as_deref().is_none_or(is_project_number)
        && input
            .link
            .as_ref()
            .is_none_or(|l| is_id(&l.connection_id) && is_id(&l.source_project_id));
    if !valid {
        return Err("invalid-request");
    }
    let pairings = match input.pairings.as_deref() {
        None => Pairings::default(),
        Some(text) => Pairings::parse(text).ok_or("pairings-unreadable")?,
    };
    let link = input
        .link
        .as_ref()
        .map(|l| Link::new(&l.connection_id, &l.source_project_id));
    let options = SetOptions {
        replaces: input.replaces.as_deref(),
        decline: link.is_none().then_some(!input.forget),
        ..SetOptions::default()
    };
    match pairings.apply(&input.number, link, options) {
        Err(_) => Err("invalid-request"),
        Ok(Some(next)) => Ok(Changed {
            outcome: if input.link.is_some() { "paired" } else { "unpaired" },
            holder: None,
            pairings: (next != pairings).then(|| next.to_text()),
        }),
        Ok(None) => {
            let holder = input.link.as_ref().and_then(|l| {
                pairings
                    .links
                    .iter()
                    .find(|(n, other)| {
                        **n != input.number
                            && other.connection_id == l.connection_id
                            && other.source_project_id == l.source_project_id
                    })
                    .map(|(n, _)| n.clone())
            });
            Ok(Changed {
                outcome: "taken",
                holder,
                pairings: None,
            })
        }
    }
}
