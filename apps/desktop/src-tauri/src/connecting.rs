//! Connecting e-conomic from Omnie (contract 1.3.0). The app asks Omnie Connect for a single-use link for its
//! organization, opens it in the person's own browser, and asks whether the connection was made. The person
//! approves read access in e-conomic there, and Connect binds the new connection to the organization, so it
//! shows in the list and its projects are read like any other.
//!
//! The page the link opens names the organization the connection is for: the name the person types beside the
//! button, kept in the app's settings for next time. The link carries a secret, so it stays on the Rust side:
//! the webview only learns whether it is still waiting, connected, expired or failed.

use omnie_connect::{ConnectError, ConnectErrorCode};
use omnie_core::contract::{ConnectSessionState, Id, OrganizationName};
use serde::Serialize;
use tauri::State;

use crate::AppState;
use crate::commands::live_client;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConnectingJson {
    status: ConnectSessionState,
    connection_id: Option<String>,
    expires_at: String,
}

/// Connect's error code, as the webview translates it ("needs_reconnect", "unauthorized", …).
fn code(error: &ConnectError) -> String {
    serde_json::to_value(error.code)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_else(|| "unexpected".into())
}

/// Starts connecting e-conomic for the organization named `organization_name`: remembers the name, asks
/// Connect for the link and opens it in the person's browser.
#[tauri::command]
pub(crate) async fn connect_economic(
    state: State<'_, AppState>,
    organization_name: String,
) -> Result<ConnectingJson, String> {
    let name = OrganizationName::parse(organization_name.trim()).map_err(|_| "organization-name-invalid".to_owned())?;
    {
        let mut settings = state.settings.lock().await;
        if settings.organization_name.as_deref() != Some(name.as_str()) {
            settings.organization_name = Some(name.as_str().to_owned());
            settings
                .save(&state.settings_path)
                .map_err(|_| "settings-not-saved".to_owned())?;
        }
    }
    let live = live_client(&state).await?;
    // One start at a time: a second start waits for the first and replaces it, so the session the app watches
    // is always the last link it opened.
    let mut slot = state.connecting.lock().await;
    let session = live.client.create_connect_session(&name).await.map_err(|e| code(&e))?;
    // The link carries a single-use secret: it is opened only if it points at Connect itself.
    if !live.client.is_own_link(session.url.as_str()) {
        return Err("link-not-connect".to_owned());
    }
    let url = session.url.as_str().to_owned();
    // Opening waits for the system's launcher (on macOS, /usr/bin/open), so it runs off the async runtime.
    tauri::async_runtime::spawn_blocking(move || open::that_detached(url))
        .await
        .map_err(|_| "browser-unavailable".to_owned())?
        .map_err(|_| "browser-unavailable".to_owned())?;
    *slot = Some(session.id);
    Ok(ConnectingJson {
        status: ConnectSessionState::Pending,
        connection_id: None,
        expires_at: session.expires_at.as_str().to_owned(),
    })
}

/// Whether the connection the person is making has been made. `None` when nothing is being connected.
#[tauri::command]
pub(crate) async fn connect_economic_status(state: State<'_, AppState>) -> Result<Option<ConnectingJson>, String> {
    let Some(id): Option<Id> = state.connecting.lock().await.clone() else {
        return Ok(None);
    };
    let live = live_client(&state).await?;
    let status = match live.client.connect_session(&id).await {
        Ok(status) => status,
        Err(error) => {
            // Connect no longer knows the session (gone, or another organization's since the settings changed):
            // stop watching it, so opening the page doesn't ask about it again.
            if error.code == ConnectErrorCode::NotFound {
                end_if_current(&mut *state.connecting.lock().await, &id);
            }
            return Err(code(&error));
        }
    };
    if status.status != ConnectSessionState::Pending {
        end_if_current(&mut *state.connecting.lock().await, &id);
    }
    Ok(Some(ConnectingJson {
        status: status.status,
        connection_id: status.connection_id.map(|c| c.as_str().to_owned()),
        expires_at: status.expires_at.as_str().to_owned(),
    }))
}

/// Stops watching a session that has ended, if it is still the one being watched: a later start may have
/// replaced it while its answer was on the way.
fn end_if_current(slot: &mut Option<Id>, id: &Id) {
    if slot.as_ref() == Some(id) {
        *slot = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_late_answer_never_ends_a_newer_session() {
        let first = Id::parse("first-session").unwrap();
        let second = Id::parse("second-session").unwrap();
        let mut slot = Some(second.clone());
        end_if_current(&mut slot, &first);
        assert!(slot.as_ref() == Some(&second));
        end_if_current(&mut slot, &second);
        assert!(slot.is_none());
    }
}
