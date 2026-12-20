//! The commands the webview may call (capabilities/default.json). Each answers with data and codes,
//! never sentences: the webview translates.

use std::path::PathBuf;
use std::sync::Arc;

use omnie_connect::ConnectErrorCode;
use omnie_core::contract::{Capability, ConnectionStatus, Currency, is_id};
use omnie_core::overview::{Pairing, ProjectRow, Totals, portfolio as build_portfolio, totals};
use omnie_workspace::links::{By, Link, LinksError, SetOptions, is_project_number};
use omnie_workspace::sources::{
    ConnectionProblem, StalePairing, pair_by_number, read_sources, stale_pairings, waiting_for_pairing,
};
use serde::Serialize;
use tauri::State;
use tauri_plugin_dialog::DialogExt;

use crate::plans::{FileProblem, PlansRead};
use crate::settings::Unreadable;
use crate::{AppState, Live, LiveProblem, open_live};

/// Budgetark figures are in Danish kroner; e-conomic's are used only when the list is in the same currency.
const CURRENCY: Currency = Currency::Dkk;

/// The organization's live side, or the code the webview shows when it isn't available.
pub(crate) async fn live_client(state: &AppState) -> Result<Arc<Live>, String> {
    live(state).await.map_err(|_| "live-unavailable".to_owned())
}

/// The organization's Connect client and pairings, opened once. A problem isn't kept: once the person has
/// fixed the settings, the next read opens them again.
async fn live(state: &AppState) -> Result<Arc<Live>, LiveProblem> {
    let mut slot = state.live.lock().await;
    if let Some(Ok(opened)) = slot.as_ref() {
        return Ok(Arc::clone(opened));
    }
    let settings = state.settings.lock().await.clone();
    let opened = open_live(&settings).map(Arc::new);
    *slot = opened.clone().ok().map(Ok);
    opened
}

/// A pairing file problem, as a code the webview translates.
fn links_code(error: &LinksError) -> String {
    match error {
        LinksError::Unreadable(_) => "pairings-unreadable",
        LinksError::Io { .. } => "pairings-not-saved",
        LinksError::NotAProjectNumber => "invalid-request",
    }
    .to_owned()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConnectionJson {
    id: String,
    name: String,
    needs_reconnect: bool,
    problem: Option<ConnectionProblem>,
    /// Whether a project's costs by type may be read through it (economic.rs).
    can_read_costs: bool,
    /// Whether the connection can say what a project has invoiced in a period (Fra e-conomic).
    can_read_invoiced: bool,
    /// Whether it can give a project's invoices one by one, with what is still to be paid (the payment plan, PAY-001).
    can_read_invoices: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UnpairedJson {
    connection_id: String,
    source_project_id: String,
    number: String,
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum ReadProblem {
    /// Connect refused the token or the organization.
    Unauthorized,
    /// Connect couldn't be reached, timed out or answered something unusable.
    Unavailable,
    RateLimited,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PortfolioJson {
    /// Why live e-conomic isn't available at all; `None` when it is.
    live_problem: Option<LiveProblem>,
    /// Why this read of e-conomic failed.
    read_problem: Option<ReadProblem>,
    organization_name: Option<String>,
    connections: Vec<ConnectionJson>,
    retrieved_at: Option<String>,
    projects: Vec<ProjectRow>,
    stale: Vec<StalePairing>,
    unpaired: Vec<UnpairedJson>,
    budget_folder: Option<String>,
    files: FilesJson,
    paired_by_number: usize,
    /// The list's figures added up, exactly.
    totals: Totals,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FilesJson {
    read: usize,
    problems: Vec<FileProblem>,
}

/// The one list: every Budgetark and every e-conomic project. Opening it is what reads e-conomic (and
/// pairs by number when a Budgetark is waiting), never a timer (ADR-0002).
#[tauri::command]
pub(crate) async fn portfolio(state: State<'_, AppState>) -> Result<PortfolioJson, String> {
    let folder = state.settings.lock().await.budget_folder.clone();
    // Reading the folder is file work: off the async runtime.
    let plans = match folder.clone() {
        Some(folder) => {
            let cache = std::sync::Arc::clone(&state.plans);
            tauri::async_runtime::spawn_blocking(move || {
                cache
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .load(&folder)
            })
            .await
            .map_err(|_| "folder-read-failed".to_owned())?
        }
        None => PlansRead::default(),
    };
    let numbers: Vec<String> = plans.plans.iter().map(|p| p.number.clone()).collect();
    let mut json = PortfolioJson {
        live_problem: None,
        read_problem: None,
        organization_name: None,
        connections: Vec::new(),
        retrieved_at: None,
        projects: Vec::new(),
        stale: Vec::new(),
        unpaired: Vec::new(),
        budget_folder: folder.map(|f| f.display().to_string()),
        files: FilesJson {
            read: plans.plans.len(),
            problems: plans.problems.clone(),
        },
        paired_by_number: 0,
        totals: totals(&[]),
    };

    let live = match live(&state).await {
        Ok(live) => live,
        Err(problem) => {
            // Without the settings there are no pairings either: every Budgetark is shown on its own.
            json.live_problem = Some(problem);
            json.projects = build_portfolio(&plans.plans, None, |_| None, CURRENCY);
            state.last_rows.lock().await.clone_from(&json.projects);
            json.totals = totals(&json.projects);
            return Ok(json);
        }
    };
    let read = match read_sources(&live.client).await {
        Ok(read) => Some(read),
        Err(error) => {
            json.read_problem = Some(match error.code {
                // The client stays open, with the pairings file it owns: reopening it here could leave two
                // owners of one file and lose a pairing. A new token is read when the app starts again.
                ConnectErrorCode::Unauthorized | ConnectErrorCode::NotFound => ReadProblem::Unauthorized,
                ConnectErrorCode::RateLimited => ReadProblem::RateLimited,
                _ => ReadProblem::Unavailable,
            });
            None
        }
    };
    if let Some(read) = &read
        && waiting_for_pairing(&numbers, &live.links)
    {
        // Pairing by number never fails the list: the pairings are made again on the next read.
        json.paired_by_number = pair_by_number(&numbers, read, &live.links).unwrap_or_else(|error| {
            log_problem("pairing by number", &links_code(&error));
            0
        });
    }
    let links = live.links.all();
    let pairing_of = |number: &str| {
        links.get(number).map(|l| Pairing {
            connection_id: l.connection_id.clone(),
            source_project_id: l.source_project_id.clone(),
            by_number: l.by == Some(By::Number),
        })
    };
    let sources = read.as_ref().map(|r| r.projects.as_slice());
    json.projects = build_portfolio(&plans.plans, sources, pairing_of, CURRENCY);
    state.last_rows.lock().await.clone_from(&json.projects);
    json.stale = stale_pairings(plans.loaded.as_deref(), read.as_ref(), &live.links);
    if let Some(read) = &read {
        json.organization_name = read
            .connections
            .first()
            .map(|c| c.connection.display_name.as_str().to_owned());
        json.retrieved_at = read.retrieved_at.as_ref().map(|t| t.as_str().to_owned());
        json.connections = read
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
        json.unpaired = json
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
    json.totals = totals(&json.projects);
    Ok(json)
}

#[derive(Serialize)]
#[serde(rename_all = "kebab-case", tag = "outcome")]
pub(crate) enum PairOutcome {
    Paired,
    /// Another project holds that e-conomic project, and the request didn't name it: `holder` is the one,
    /// loaded or not, so the person can move it from there.
    Taken {
        holder: Option<String>,
    },
}

/// Something worth knowing went wrong, but not enough to fail what the person asked for. The app has no
/// window for it, so it goes to the system log.
#[allow(clippy::print_stderr)]
fn log_problem(what: &str, code: &str) {
    eprintln!("Omnie Project: {what} failed ({code})");
}

/// Pairs a Budgetark project with an e-conomic project, by hand. `replaces` names the project that holds
/// it now, if the person chose to move it.
/// The sheet view: one sheet of a spreadsheet in the Budgetark folder, a Budgetark or not, by its file name as the list
/// shows it, read in its own reading process as every file is. `sheet` is its place in the workbook's list of sheets, or
/// none for the first that isn't hidden. Only a file directly in the folder opens (`plans::listed_file`). An error is the
/// file's code, as the list says it (`not-in-folder` for a name that isn't one of the folder's spreadsheets).
#[tauri::command]
pub(crate) async fn view_workbook(
    state: State<'_, AppState>,
    file: String,
    sheet: Option<usize>,
) -> Result<omnie_files::view::WorkbookView, String> {
    let folder = state
        .settings
        .lock()
        .await
        .budget_folder
        .clone()
        .ok_or_else(|| "no-folder".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = crate::plans::listed_file(&folder, &file).ok_or_else(|| "not-in-folder".to_owned())?;
        let exe = std::env::current_exe().map_err(|_| "reader-not-started".to_owned())?;
        crate::isolated::view_isolated(&exe, &path, sheet).map_err(|code| {
            serde_json::to_value(code)
                .ok()
                .and_then(|v| v.as_str().map(str::to_owned))
                .unwrap_or_else(|| "unreadable".to_owned())
        })
    })
    .await
    .map_err(|_| "unreadable".to_owned())?
}

#[tauri::command]
pub(crate) async fn pair(
    state: State<'_, AppState>,
    number: String,
    connection_id: String,
    source_project_id: String,
    replaces: Option<String>,
) -> Result<PairOutcome, String> {
    if !is_project_number(&number)
        || !is_id(&connection_id)
        || !is_id(&source_project_id)
        || replaces.as_deref().is_some_and(|r| !is_project_number(r))
    {
        return Err("invalid-request".into());
    }
    let live = live(&state).await.map_err(|_| "live-unavailable".to_owned())?;
    let options = SetOptions {
        replaces: replaces.as_deref(),
        ..SetOptions::default()
    };
    match live
        .links
        .set(&number, Some(Link::new(&connection_id, &source_project_id)), options)
    {
        Ok(true) => Ok(PairOutcome::Paired),
        Ok(false) => {
            let holder = live
                .links
                .all()
                .into_iter()
                .find(|(n, l)| {
                    *n != number && l.connection_id == connection_id && l.source_project_id == source_project_id
                })
                .map(|(n, _)| n);
            Ok(PairOutcome::Taken { holder })
        }
        Err(error) => Err(links_code(&error)),
    }
}

/// Removes a pairing. Remembered, so pairing by number won't put it back, unless `forget` says the
/// Budgetark simply isn't loaded any more.
#[tauri::command]
pub(crate) async fn unpair(state: State<'_, AppState>, number: String, forget: bool) -> Result<(), String> {
    if !is_project_number(&number) {
        return Err("invalid-request".into());
    }
    let live = live(&state).await.map_err(|_| "live-unavailable".to_owned())?;
    let options = SetOptions {
        decline: Some(!forget),
        ..SetOptions::default()
    };
    live.links
        .set(&number, None, options)
        .map(|_| ())
        .map_err(|e| links_code(&e))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SettingsJson {
    connect_dir: String,
    budget_folder: Option<String>,
    organization_name: Option<String>,
    live_problem: Option<LiveProblem>,
    /// Only where the settings file couldn't be read: where a save moved it, or none until one has (the review of #64).
    #[serde(skip_serializing_if = "Option::is_none")]
    unreadable_settings: Option<UnreadableJson>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UnreadableJson {
    kept_as: Option<String>,
}

/// What the page is told of settings that couldn't be read: nothing where they were read; where they are kept once a save
/// moved them (`keptAs`), or none until then.
fn unreadable_json(unreadable: Unreadable) -> Option<UnreadableJson> {
    match unreadable {
        Unreadable::No => None,
        Unreadable::Kept => Some(UnreadableJson { kept_as: None }),
        Unreadable::SetAside(at) => Some(UnreadableJson {
            kept_as: Some(at.display().to_string()),
        }),
    }
}

#[tauri::command]
pub(crate) async fn settings(state: State<'_, AppState>) -> Result<SettingsJson, String> {
    let settings = state.settings.lock().await.clone();
    let live_problem = live(&state).await.err();
    let unreadable_settings = unreadable_json(settings.unreadable);
    Ok(SettingsJson {
        connect_dir: settings.connect_dir.display().to_string(),
        budget_folder: settings.budget_folder.map(|f| f.display().to_string()),
        organization_name: settings.organization_name,
        live_problem,
        unreadable_settings,
    })
}

/// Asks the person for the Budgetark folder with the system's own folder picker, and remembers it.
/// Returns the folder, or `None` if they cancelled.
#[tauri::command]
pub(crate) async fn choose_budget_folder(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let (send, receive) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |picked| {
        let _ = send.send(picked.and_then(|p| p.into_path().ok()));
    });
    let Some(folder): Option<PathBuf> = receive.await.ok().flatten() else {
        return Ok(None);
    };
    if !folder.is_absolute() {
        return Err("invalid-folder".into());
    }
    let mut settings = state.settings.lock().await;
    settings.budget_folder = Some(folder.clone());
    settings.save(&state.settings_path).map_err(|e| e.code().to_owned())?;
    Ok(Some(folder.display().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The review of #66: how the settings command says what became of settings that couldn't be read.
    #[test]
    fn unreadable_settings_are_said_as_kept_as() {
        let said = |u| serde_json::to_value(unreadable_json(u)).unwrap();
        assert_eq!(said(Unreadable::No), serde_json::Value::Null);
        assert_eq!(said(Unreadable::Kept), serde_json::json!({ "keptAs": null }));
        let at = std::path::PathBuf::from("/x/dk.omnie.project/settings.json.unreadable-1797158412");
        assert_eq!(
            said(Unreadable::SetAside(at)),
            serde_json::json!({ "keptAs": "/x/dk.omnie.project/settings.json.unreadable-1797158412" })
        );
    }
}
