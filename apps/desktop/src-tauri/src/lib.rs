//! Omnie Project, the desktop app (ADR-0008). The Rust side does all the work: it reads Omnie Connect and
//! the Budgetark folder, keeps the pairings, and answers the webview's few commands with figures and
//! codes. The webview only renders, in Danish or English.

mod ai;
mod budget_edits;
mod closes;
mod commands;
mod commitments;
mod connecting;
mod crew;
mod economic;
mod export;
mod isolated;
mod mcp;
mod phases;
mod plans;
mod record_file;
mod settings;
mod setup;
mod update;

use std::sync::Arc;

use omnie_connect::config::{LiveConfig, LiveConfigError};
use omnie_connect::{ConnectClient, ConnectOptions};
use omnie_workspace::links::{FileLinks, LinksError};
use tauri::Manager;

use crate::settings::Settings;

/// The organization's live side: its Connect client and its pairings.
pub(crate) struct Live {
    pub client: ConnectClient,
    pub links: FileLinks,
}

/// Why live e-conomic isn't available, as a code the webview translates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum LiveProblem {
    NotConfigured,
    InvalidConfig,
    TokenReadableByOthers,
    PairingsUnreadable,
    Unreadable,
}

impl From<&LiveConfigError> for LiveProblem {
    fn from(error: &LiveConfigError) -> Self {
        match error {
            LiveConfigError::MissingConfig(_) | LiveConfigError::MissingToken(_) => LiveProblem::NotConfigured,
            LiveConfigError::TokenReadableByOthers(_) => LiveProblem::TokenReadableByOthers,
            LiveConfigError::BadConfig(_) | LiveConfigError::BadToken(_) | LiveConfigError::RelativeFolder => {
                LiveProblem::InvalidConfig
            }
            LiveConfigError::Unreadable { .. } => LiveProblem::Unreadable,
        }
    }
}

/// The data set the pairings belong to: the same file `bun run live` uses for a real organization, so the
/// two apps share them.
const DATA_SET: &str = "organization";

pub(crate) fn open_live(settings: &Settings) -> Result<Live, LiveProblem> {
    let config = LiveConfig::load(&settings.connect_dir).map_err(|e| LiveProblem::from(&e))?;
    let client = ConnectClient::new(ConnectOptions {
        base_url: config.url,
        token: config.token,
        organization_id: config.organization_id.clone(),
        timeout: Some(std::time::Duration::from_secs(30)),
        clock: None,
    })
    .map_err(|_| LiveProblem::InvalidConfig)?;
    let links = FileLinks::open(FileLinks::path_for(
        &settings.connect_dir,
        &config.organization_id,
        DATA_SET,
    ))
    .map_err(|e| match e {
        LinksError::Unreadable(_) => LiveProblem::PairingsUnreadable,
        _ => LiveProblem::Unreadable,
    })?;
    Ok(Live { client, links })
}

/// Every allocation in the app is counted. The count is unlimited, except in a reading process, which caps
/// itself at [`isolated::MEMORY_LIMIT`] before it opens a spreadsheet (isolated.rs).
#[global_allocator]
pub(crate) static ALLOCATOR: cap::Cap<std::alloc::System> = cap::Cap::new(std::alloc::System, usize::MAX);

pub(crate) struct AppState {
    pub settings: tokio::sync::Mutex<Settings>,
    /// The Budgetarks read so far, by file; a file is read again only when it changes.
    pub plans: Arc<std::sync::Mutex<plans::PlanCache>>,
    pub settings_path: std::path::PathBuf,
    /// The crew plan's file, beside the settings (crew.rs), and the lock each read and save holds.
    pub crew_path: std::path::PathBuf,
    pub crew_lock: tokio::sync::Mutex<()>,
    /// The budget edits' file, beside the settings (budget_edits.rs), and the lock each read and save holds.
    pub edits_path: std::path::PathBuf,
    pub edits_lock: tokio::sync::Mutex<()>,
    /// The projects' phases' file, beside the settings (phases.rs), and the lock each read and save holds.
    pub phases_path: std::path::PathBuf,
    pub phases_lock: tokio::sync::Mutex<()>,
    /// The projects' commitments' file, beside the settings (commitments.rs), and the lock each read and save holds.
    pub commitments_path: std::path::PathBuf,
    pub commitments_lock: tokio::sync::Mutex<()>,
    /// The folder of the monthly closes' files (one per year, beside the settings: closes.rs), and the lock each read and save
    /// holds.
    pub closes_dir: std::path::PathBuf,
    /// The closes' fingerprint key's file, where there is no keychain to keep it (closes.rs).
    pub closes_key_path: std::path::PathBuf,
    /// Held by each read and save; it holds the key as last read, so a close's fingerprints read the keychain once (closes.rs).
    pub closes_lock: tokio::sync::Mutex<closes::HeldKey>,
    /// The list as the person last saw it: what a question to an AI is about.
    pub last_rows: tokio::sync::Mutex<Vec<omnie_core::overview::ProjectRow>>,
    /// The request last prepared for an AI, shown to the person and waiting to be sent.
    pub pending: tokio::sync::Mutex<Option<(u64, omnie_ai::Outgoing)>>,
    /// The connection the person is making in their browser, while it isn't made yet (connecting.rs).
    pub connecting: tokio::sync::Mutex<Option<omnie_core::contract::Id>>,
    /// The last preview's number: each preview gets the next one, never one used before.
    pub previews: std::sync::atomic::AtomicU64,
    /// Opened on first use and again after the settings change.
    pub live: tokio::sync::Mutex<Option<Result<Arc<Live>, LiveProblem>>>,
}

// A start-up failure has no window to show it in, so it goes to stderr.
#[allow(clippy::print_stderr)]
pub fn run() {
    // Started by the app itself to read one spreadsheet: no window, just the answer (isolated.rs).
    if let Some(code) = isolated::run_from_args() {
        std::process::exit(code);
    }
    // Started by an agent host (T3 Code, Invincible, Claude Code, Codex) as Omnie's MCP server (mcp.rs).
    if std::env::args_os().nth(1).is_some_and(|a| a == mcp::MCP_FLAG) {
        std::process::exit(mcp::run_mcp());
    }
    let built = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Updates: checked and verified in Rust, installed only when the person asks (update.rs).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            // The same place the --mcp mode reads, which runs without Tauri (settings.rs).
            let (settings_path, home) = match settings::settings_location() {
                Some(location) => location,
                None => (
                    app.path().app_config_dir()?.join("settings.json"),
                    app.path().home_dir()?,
                ),
            };
            let settings = Settings::load(&settings_path, &home);
            app.manage(AppState {
                settings: tokio::sync::Mutex::new(settings),
                last_rows: tokio::sync::Mutex::new(Vec::new()),
                pending: tokio::sync::Mutex::new(None),
                connecting: tokio::sync::Mutex::new(None),
                previews: std::sync::atomic::AtomicU64::new(0),
                plans: Arc::new(std::sync::Mutex::new(plans::PlanCache::isolated())),
                crew_path: crew::crew_path(&settings_path),
                crew_lock: tokio::sync::Mutex::new(()),
                edits_path: budget_edits::edits_path(&settings_path),
                edits_lock: tokio::sync::Mutex::new(()),
                phases_path: phases::phases_path(&settings_path),
                phases_lock: tokio::sync::Mutex::new(()),
                commitments_path: commitments::commitments_path(&settings_path),
                commitments_lock: tokio::sync::Mutex::new(()),
                closes_dir: closes::closes_dir(&settings_path),
                closes_key_path: closes::key_path(&settings_path),
                closes_lock: tokio::sync::Mutex::new(None),
                settings_path,
                live: tokio::sync::Mutex::new(None),
            });
            app.manage(update::Updates::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::portfolio,
            commands::pair,
            commands::unpair,
            commands::settings,
            commands::choose_budget_folder,
            commands::view_workbook,
            ai::ai_settings,
            ai::ai_save_provider,
            ai::ai_remove_provider,
            ai::ai_set_key,
            ai::ai_set_consent,
            ai::ai_prepare,
            ai::ai_send,
            connecting::connect_economic,
            setup::connect_setup,
            setup::connect_setup_check,
            connecting::connect_economic_status,
            export::save_export,
            export::save_workbook,
            crew::crew,
            crew::crew_save,
            budget_edits::budget_edits,
            budget_edits::budget_edit_set,
            budget_edits::budget_edit_remove,
            phases::phases,
            phases::phase_set,
            phases::phase_remove,
            commitments::commitments,
            commitments::commitments_save,
            closes::closes,
            closes::closes_save,
            closes::closes_key_id,
            closes::closes_fingerprint,
            economic::economic_project,
            update::update_check,
            update::update_install,
            update::restart,
        ])
        .run(tauri::generate_context!());
    if let Err(error) = built {
        // No window to show it in: the terminal or the system log gets it.
        eprintln!("Omnie Project couldn't start: {error}");
        std::process::exit(1);
    }
}
