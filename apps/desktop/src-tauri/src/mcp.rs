//! Omnie Project for other agents (AI-001): the app's own binary started with `--mcp` serves Omnie's MCP
//! server on stdin and stdout. Agent hosts such as T3 Code, Invincible, Claude Code and Codex start it from
//! their MCP settings; it opens no window and listens on no network port.
//!
//! It follows the rules for a provider on the internet (ADR-0008 decision 8), because an agent sends what it
//! reads to its own model provider:
//! - it serves nothing until the organization has consented to agents (Kilder → AI og agenter);
//! - it serves the Budgetark's figures only.
//!
//! e-conomic isn't read for it at all: until e-conomic's answer to D-5 covers AI, everything read from
//! e-conomic would be withheld from an agent anyway, so reading it would only spend a call against
//! e-conomic for nothing.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use omnie_ai::mcp::{Snapshot, SnapshotSource, SourceError, serve_stdio};
use omnie_ai::{Consents, ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE, ECONOMIC_DATA_TO_AI};
use omnie_core::contract::Currency;
use omnie_core::overview::portfolio;

use crate::plans::PlanCache;
use crate::settings::{Settings, settings_location};

/// The argument that starts the MCP server instead of the app.
pub(crate) const MCP_FLAG: &str = "--mcp";

// If e-conomic's figures may ever go to agents, this server must read e-conomic too; until then it doesn't.
const _: () = assert!(
    !(ECONOMIC_DATA_TO_AI && ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE),
    "read e-conomic for agents first"
);

/// How an agent host starts the server: this executable with `--mcp`.
pub(crate) fn mcp_command() -> (String, Vec<String>) {
    let exe = std::env::current_exe()
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    (exe, vec![MCP_FLAG.to_owned()])
}

struct AppSource {
    settings_path: PathBuf,
    home: PathBuf,
    plans: Arc<Mutex<PlanCache>>,
}

impl AppSource {
    /// The settings as saved now: consent and the folder can change while an agent is connected.
    fn settings(&self) -> Settings {
        Settings::load(&self.settings_path, &self.home)
    }
}

impl SnapshotSource for AppSource {
    async fn consents(&self) -> Result<Consents, SourceError> {
        Ok(self.settings().ai.consents())
    }

    async fn snapshot(&self) -> Result<Snapshot, SourceError> {
        let Some(folder) = self.settings().budget_folder else {
            return Ok(Snapshot {
                currency: Currency::Dkk,
                projects: Vec::new(),
            });
        };
        let cache = Arc::clone(&self.plans);
        let plans = tauri::async_runtime::spawn_blocking(move || {
            cache.lock().unwrap_or_else(PoisonError::into_inner).load(&folder)
        })
        .await
        .map_err(|_| SourceError::Unavailable)?;
        Ok(Snapshot {
            currency: Currency::Dkk,
            projects: portfolio(&plans.plans, None, |_| None, Currency::Dkk),
        })
    }
}

/// Serves the MCP server until the agent disconnects, and returns the exit code.
#[allow(clippy::print_stderr)] // stdout carries the protocol; problems go to stderr, which the host logs.
pub(crate) fn run_mcp() -> i32 {
    let Some((settings_path, home)) = settings_location() else {
        eprintln!("omnie-desktop --mcp: no home or settings folder");
        return 1;
    };
    // Each spreadsheet is read in its own short-lived process, as in the app (isolated.rs).
    let source = AppSource {
        settings_path,
        home,
        plans: Arc::new(Mutex::new(PlanCache::isolated())),
    };
    match tauri::async_runtime::block_on(serve_stdio(source)) {
        Ok(()) => 0,
        Err(error) => {
            eprintln!("omnie-desktop --mcp: {error}");
            1
        }
    }
}
