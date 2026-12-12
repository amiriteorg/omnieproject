//! AI in the app (AI-001, ADR-0008 decision 8): the providers a person sets up, their keys in the system
//! keychain, the organization's consent, and a question in two steps: build the exact request and show
//! it, then send that request and nothing else. The webview never sees a key and never talks to a
//! provider; the Rust side does both.

use std::sync::Arc;

use omnie_ai::{
    AiErrorCode, ApiKey, Consent, Consents, ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE, ECONOMIC_DATA_TO_AI, KeyRef, KeyStore,
    Keychain, Kind, Location, Outgoing, Provider, ProviderConfig, ProviderId, Question, Sender, SenderOptions, Stop,
    prepare,
};
use omnie_core::contract::Currency;
use omnie_core::overview::ProjectRow;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::AppState;
use crate::mcp::mcp_command;

/// What the app keeps about AI in its settings: the providers and the organization's consents. Never a key.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AiSettings {
    #[serde(default)]
    pub providers: Vec<ProviderConfig>,
    #[serde(default)]
    pub consents: Vec<Consent>,
}

impl AiSettings {
    pub(crate) fn consents(&self) -> Consents {
        Consents::new(self.consents.iter().cloned())
    }

    fn without_provider_consent(&mut self, id: &ProviderId) {
        self.consents
            .retain(|c| !matches!(c, Consent::Provider { id: cid, .. } if cid == id));
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderJson {
    id: String,
    kind: Kind,
    base_url: String,
    model: String,
    location: Location,
    takes_key: bool,
    consented: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AiSettingsJson {
    providers: Vec<ProviderJson>,
    mcp_consented: bool,
    /// Whether anything read from e-conomic may go to a model at all (D-5). Shown, never changed here.
    economic_to_ai: bool,
    economic_may_leave: bool,
    /// How an agent's host (T3 Code, Invincible, Claude Code, Codex) starts Omnie's MCP server.
    mcp: McpCommandJson,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct McpCommandJson {
    command: String,
    args: Vec<String>,
}

fn code(error: impl std::fmt::Debug) -> String {
    // Errors reach the webview as kebab-case codes; the Debug form of these enums is their variant name.
    let name = format!("{error:?}");
    let name = name.split(['(', ' ', '{']).next().unwrap_or("unexpected");
    let mut out = String::new();
    for (i, c) in name.chars().enumerate() {
        if c.is_ascii_uppercase() {
            if i > 0 {
                out.push('-');
            }
            out.push(c.to_ascii_lowercase());
        } else {
            out.push(c);
        }
    }
    out
}

fn json(settings: &AiSettings) -> AiSettingsJson {
    let providers = settings
        .providers
        .iter()
        .filter_map(|config| {
            let provider = Provider::new(config.clone()).ok()?;
            Some(ProviderJson {
                id: provider.id().as_str().to_owned(),
                kind: provider.kind(),
                base_url: provider.base_url().to_owned(),
                model: provider.model().to_owned(),
                location: provider.location(),
                takes_key: provider.key().is_some(),
                consented: settings.consents().covers(&provider),
            })
        })
        .collect();
    let (command, args) = mcp_command();
    AiSettingsJson {
        providers,
        mcp_consented: settings.consents().covers_mcp(),
        economic_to_ai: ECONOMIC_DATA_TO_AI,
        economic_may_leave: ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE,
        mcp: McpCommandJson { command, args },
    }
}

#[tauri::command]
pub(crate) async fn ai_settings(state: State<'_, AppState>) -> Result<AiSettingsJson, String> {
    Ok(json(&state.settings.lock().await.ai))
}

/// A provider as the person enters it. `id` is absent for a new one.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ProviderInput {
    id: Option<String>,
    kind: Kind,
    base_url: String,
    model: String,
    takes_key: bool,
}

fn keychain() -> Result<Arc<Keychain>, String> {
    Keychain::new()
        .map(Arc::new)
        .map_err(|_| "keychain-unavailable".to_owned())
}

/// Removes a provider's key from the keychain; none there is fine. Any other failure is reported, and the
/// caller changes nothing: a key left behind could otherwise be sent by a later provider given the same ID.
async fn delete_key(id: &ProviderId) -> Result<(), String> {
    let key = KeyRef::for_provider(id);
    tauri::async_runtime::spawn_blocking(move || {
        keychain()?.delete(&key).map_err(|_| "keychain-unavailable".to_owned())
    })
    .await
    .map_err(|_| "keychain-unavailable".to_owned())?
}

/// Adds a provider, or changes one. A provider whose address changes loses its key and the organization's
/// consent: both were given for where it was.
#[tauri::command]
pub(crate) async fn ai_save_provider(
    state: State<'_, AppState>,
    input: ProviderInput,
) -> Result<AiSettingsJson, String> {
    let mut settings = state.settings.lock().await;
    let id = match &input.id {
        Some(id) => ProviderId::parse(id).map_err(code)?,
        None => {
            let stem = match input.kind {
                Kind::Anthropic => "anthropic",
                Kind::OpenaiCompatible => "openai-compatible",
            };
            let taken = |candidate: &str| settings.ai.providers.iter().any(|p| p.id == candidate);
            let free = (1..1000_u32)
                .map(|n| format!("{stem}-{n}"))
                .find(|c| !taken(c))
                .ok_or("too-many-providers")?;
            ProviderId::parse(&free).map_err(code)?
        }
    };
    let config = ProviderConfig {
        id: id.as_str().to_owned(),
        kind: input.kind,
        base_url: input.base_url,
        model: input.model,
        key: input.takes_key.then(|| KeyRef::for_provider(&id)),
    };
    let provider = Provider::new(config.clone()).map_err(code)?;
    let before = settings.ai.providers.iter().position(|p| p.id == config.id);
    let moved = before
        .and_then(|i| settings.ai.providers.get(i))
        .and_then(|old| Provider::new(old.clone()).ok())
        .is_some_and(|old| old.base_url() != provider.base_url());
    // A new provider starts with no key, even under an ID an earlier one had; one that moved or stopped taking
    // a key loses the one it had. Removed before anything is saved, so a keychain that refuses changes nothing.
    if before.is_none() || moved || !input.takes_key {
        delete_key(&id).await?;
    }
    let mut next = settings.clone();
    match before {
        Some(i) => {
            if let Some(slot) = next.ai.providers.get_mut(i) {
                *slot = config;
            }
        }
        None => next.ai.providers.push(config),
    }
    if moved || !input.takes_key {
        next.ai.without_provider_consent(&id);
    }
    next.save(&state.settings_path)
        .map_err(|_| "settings-not-saved".to_owned())?;
    *settings = next;
    // A request prepared for the provider as it was isn't sent to it as it is now.
    *state.pending.lock().await = None;
    Ok(json(&settings.ai))
}

#[tauri::command]
pub(crate) async fn ai_remove_provider(state: State<'_, AppState>, id: String) -> Result<AiSettingsJson, String> {
    let id = ProviderId::parse(&id).map_err(code)?;
    // The key goes first, and outside the settings lock: if the keychain refuses, the provider stays.
    delete_key(&id).await?;
    let mut settings = state.settings.lock().await;
    let mut next = settings.clone();
    next.ai.providers.retain(|p| p.id != id.as_str());
    next.ai.without_provider_consent(&id);
    next.save(&state.settings_path)
        .map_err(|_| "settings-not-saved".to_owned())?;
    *settings = next;
    *state.pending.lock().await = None;
    Ok(json(&settings.ai))
}

/// Stores a provider's key in the system keychain. The key goes in and never comes back out to the webview.
#[tauri::command]
pub(crate) async fn ai_set_key(state: State<'_, AppState>, id: String, key: String) -> Result<(), String> {
    let id = ProviderId::parse(&id).map_err(code)?;
    let takes_key = state
        .settings
        .lock()
        .await
        .ai
        .providers
        .iter()
        .any(|p| p.id == id.as_str() && p.key.is_some());
    if !takes_key {
        return Err("no-such-provider".into());
    }
    let value = ApiKey::new(key.trim()).map_err(|_| "invalid-key".to_owned())?;
    let entry = KeyRef::for_provider(&id);
    tauri::async_runtime::spawn_blocking(move || {
        keychain()?
            .set(&entry, &value)
            .map_err(|_| "keychain-unavailable".to_owned())
    })
    .await
    .map_err(|_| "keychain-unavailable".to_owned())?
}

/// Whom the consent is for: a provider by its id, or other agents through the MCP server.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", tag = "recipient", deny_unknown_fields)]
pub(crate) enum ConsentTarget {
    Provider { id: String },
    Mcp,
}

/// Records or withdraws the organization's consent. Consent for a provider is for its current address.
#[tauri::command]
pub(crate) async fn ai_set_consent(
    state: State<'_, AppState>,
    target: ConsentTarget,
    given: bool,
) -> Result<AiSettingsJson, String> {
    let mut settings = state.settings.lock().await;
    let consent = match target {
        ConsentTarget::Mcp => Consent::Mcp,
        ConsentTarget::Provider { id } => {
            let config = settings
                .ai
                .providers
                .iter()
                .find(|p| p.id == id)
                .cloned()
                .ok_or("no-such-provider".to_owned())?;
            let provider = Provider::new(config).map_err(code)?;
            Consent::Provider {
                id: provider.id().clone(),
                base_url: provider.base_url().to_owned(),
            }
        }
    };
    let mut next = settings.clone();
    next.ai.consents.retain(|c| *c != consent);
    if given {
        next.ai.consents.push(consent);
    }
    next.save(&state.settings_path)
        .map_err(|_| "settings-not-saved".to_owned())?;
    *settings = next;
    Ok(json(&settings.ai))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreviewJson {
    id: u64,
    destination: String,
    location: Location,
    /// The names of the headers sent; the key's header is named but its value is never shown.
    headers: Vec<&'static str>,
    key_header: Option<&'static str>,
    /// The figures, as they are in the body, for reading.
    figures: String,
    question: String,
    /// The exact bytes that will be sent, as they are.
    body: String,
}

/// Builds the exact request a question will send, from the list as the person last saw it, and keeps it
/// to be sent. Nothing leaves the machine here.
#[tauri::command]
pub(crate) async fn ai_prepare(
    state: State<'_, AppState>,
    provider_id: String,
    question: String,
    project: Option<String>,
) -> Result<PreviewJson, String> {
    let config = state
        .settings
        .lock()
        .await
        .ai
        .providers
        .iter()
        .find(|p| p.id == provider_id)
        .cloned()
        .ok_or("no-such-provider".to_owned())?;
    let consents = state.settings.lock().await.ai.consents();
    let provider = Provider::new(config).map_err(code)?;
    let question = Question::parse(&question).map_err(code)?;
    let rows = state.last_rows.lock().await.clone();
    let outgoing = prepare_about(&provider, &consents, &question, rows, project.as_deref())?;
    let figures = serde_json::to_string_pretty(outgoing.context()).map_err(|_| "rejected".to_owned())?;
    // Never reused, so a send can only ever be for the request the person saw last.
    let id = state
        .previews
        .fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        .saturating_add(1);
    let mut pending = state.pending.lock().await;
    let preview = PreviewJson {
        id,
        destination: outgoing.destination().to_owned(),
        location: outgoing.location(),
        // The sender adds its user-agent to the request's own headers.
        headers: outgoing
            .headers()
            .iter()
            .map(|(name, _)| *name)
            .chain(["user-agent"])
            .collect(),
        key_header: outgoing.key_header(),
        figures,
        question: outgoing.question().as_str().to_owned(),
        body: outgoing.body().to_owned(),
    };
    *pending = Some((id, outgoing));
    Ok(preview)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AnswerJson {
    text: String,
    stop: Stop,
}

/// Sends the request the person was shown, and only that. Consent is checked again first: it may have
/// been withdrawn since.
#[tauri::command]
pub(crate) async fn ai_send(state: State<'_, AppState>, id: u64) -> Result<AnswerJson, String> {
    let outgoing: Outgoing = match state.pending.lock().await.take() {
        Some((pending_id, outgoing)) if pending_id == id => outgoing,
        _ => return Err("nothing-to-send".into()),
    };
    if outgoing.location() == Location::Internet
        && !state.settings.lock().await.ai.consents().covers(outgoing.provider())
    {
        return Err(code(AiErrorCode::RefusedByPolicy));
    }
    let keys: Arc<dyn KeyStore> = keychain()?;
    let sender = Sender::new(keys, SenderOptions::default()).map_err(|_| "unavailable".to_owned())?;
    let answer = sender.send(&outgoing).await.map_err(|e| code(e.code))?;
    Ok(AnswerJson {
        text: answer.text,
        stop: answer.stop,
    })
}

/// The rows a question is about: every project in the last read, or, asked from a project's page, that project's
/// row alone, so no other project's figures go with it. A project gone from the last read is `no-such-project`.
fn scoped(rows: Vec<ProjectRow>, project: Option<&str>) -> Result<Vec<ProjectRow>, String> {
    let Some(key) = project else {
        return Ok(rows);
    };
    let one: Vec<ProjectRow> = rows.into_iter().filter(|r| r.key == key).collect();
    if one.is_empty() {
        return Err("no-such-project".to_owned());
    }
    Ok(one)
}

/// What a question sends: about every project, or about one alone, and then refused if nothing of it may go.
fn prepare_about(
    provider: &Provider,
    consents: &Consents,
    question: &Question,
    rows: Vec<ProjectRow>,
    project: Option<&str>,
) -> Result<Outgoing, String> {
    let rows = scoped(rows, project)?;
    let outgoing = prepare(provider, consents, question, Currency::Dkk, &rows).map_err(|e| code(e.code))?;
    if nothing_of_it(project, outgoing.context()) {
        return Err("nothing-of-project".to_owned());
    }
    Ok(outgoing)
}

/// Asked about one project of which nothing may go (one only in e-conomic, while e-conomic's figures go to no
/// model): said, not sent as a question with no figures, which would also hint that the project has no Budgetark.
fn nothing_of_it(project: Option<&str>, context: &omnie_ai::policy::Context) -> bool {
    project.is_some() && context.projects.is_empty()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(key: &str) -> ProjectRow {
        use omnie_core::overview::{Figure, Missing, Status};
        let missing = Figure::Missing {
            reason: Missing::Incomplete,
        };
        ProjectRow {
            key: key.into(),
            number: key.into(),
            name: String::new(),
            plan: None,
            economic: None,
            revenue: missing,
            cost_budget: missing,
            cost_to_date: missing,
            invoiced: missing,
            left_to_invoice: missing,
            budget_left: missing,
            status: Status::NoBudgetark,
        }
    }

    #[test]
    fn a_question_from_a_project_sends_that_project_alone() {
        let rows = vec![row("plan:036"), row("plan:038"), row("plan:039")];
        let keys = |r: &[ProjectRow]| r.iter().map(|r| r.key.clone()).collect::<Vec<_>>();
        assert_eq!(
            keys(&scoped(rows.clone(), None).unwrap()),
            ["plan:036", "plan:038", "plan:039"]
        );
        assert_eq!(keys(&scoped(rows.clone(), Some("plan:038")).unwrap()), ["plan:038"]);
        assert_eq!(scoped(rows, Some("plan:999")).unwrap_err(), "no-such-project");
    }

    // The review of #37: a project only in e-conomic, while e-conomic's figures go to no model, has nothing of it
    // to send; asked about, that is said rather than an empty question sent.
    #[test]
    fn a_project_with_nothing_to_send_is_said_not_sent() {
        use omnie_ai::policy::{Audience, context};
        let economic_only = row("economic:e-conomic-1/47");
        let ctx = context(
            Currency::Dkk,
            std::slice::from_ref(&economic_only),
            Audience::ThisMachine,
        );
        if !omnie_ai::ECONOMIC_DATA_TO_AI {
            assert!(ctx.projects.is_empty(), "the premise: nothing of it is sent");
            assert!(nothing_of_it(Some("economic:e-conomic-1/47"), &ctx));
        }
        // Asked about every project, an empty list is still a question about the list.
        assert!(!nothing_of_it(None, &ctx));
    }

    // The re-check of #37: the refusal is wired into what a question sends, not only a helper.
    #[test]
    fn a_question_about_a_project_with_nothing_to_send_is_refused() {
        let provider = Provider::new(ProviderConfig {
            id: "local".into(),
            kind: Kind::OpenaiCompatible,
            base_url: "http://localhost:11434/v1".into(),
            model: "llama4".into(),
            key: None,
        })
        .unwrap();
        let consents = Consents::default();
        let question = Question::parse("Hvordan går det?").unwrap();
        let rows = vec![row("economic:e-conomic-1/47"), row("plan:036")];
        let about = |key| prepare_about(&provider, &consents, &question, rows.clone(), Some(key));
        if !omnie_ai::ECONOMIC_DATA_TO_AI {
            assert_eq!(about("economic:e-conomic-1/47").unwrap_err(), "nothing-of-project");
        }
        assert_eq!(about("plan:999").unwrap_err(), "no-such-project");
        // About every project, the list goes, empty or not.
        assert!(prepare_about(&provider, &consents, &question, rows.clone(), None).is_ok());
    }

    #[test]
    fn errors_reach_the_webview_as_kebab_case_codes() {
        assert_eq!(code(AiErrorCode::RefusedByPolicy), "refused-by-policy");
        assert_eq!(code(AiErrorCode::KeyUnavailable), "key-unavailable");
        assert_eq!(code(AiErrorCode::Unauthorized), "unauthorized");
    }
}
