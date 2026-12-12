//! A read-only MCP server for other agents (Claude Code, Codex and others), on stdio only (ADR-0008
//! decision 8).
//!
//! - The person starts it from their own agent's configuration; the app adds the binary later. It never
//!   listens on a network port: this crate builds rmcp without its HTTP transports.
//! - Two tools: `list_projects`, and `get_project` by number. Nothing changes anything.
//! - An agent sends what it reads to its own model provider, usually on the internet, so the server
//!   follows the rules for a provider on the internet, always: it serves nothing until the organization
//!   has consented to `mcp`, checked on every call, and it withholds what was read from e-conomic as
//!   [`crate::policy`] describes.
//!
//! The data comes from a [`SnapshotSource`] the app implements, so this crate doesn't depend on Connect or
//! on files.

use std::fmt;
use std::future::Future;
use std::sync::Arc;

use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, Implementation, JsonObject, ListToolsResult,
    PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool, ToolAnnotations,
};
use rmcp::service::RequestContext;
use rmcp::{ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde::Serialize;
use serde_json::{Value, json};

use omnie_core::contract::Currency;
use omnie_core::overview::ProjectRow;

use crate::policy::{self, Audience, Consents, Context};

/// The read model at one moment: what the Projekter list shows.
#[derive(Debug, Clone, PartialEq)]
pub struct Snapshot {
    /// The organization's currency: every figure is in it.
    pub currency: Currency,
    pub projects: Vec<ProjectRow>,
}

/// The source couldn't give an answer. The app reduces its own errors (Connect, files) to this.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(rename_all = "kebab-case")]
pub enum SourceError {
    #[error("the source is unavailable")]
    Unavailable,
}

/// Where the server reads from. The app implements it on its read model.
pub trait SnapshotSource: Send + Sync + 'static {
    /// The organization's recorded consents, read again for every call: consent can be withdrawn while
    /// an agent is connected.
    fn consents(&self) -> impl Future<Output = Result<Consents, SourceError>> + Send;
    fn snapshot(&self) -> impl Future<Output = Result<Snapshot, SourceError>> + Send;
}

/// What a tool answers instead of figures: a code, never a sentence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ToolErrorCode {
    /// The organization hasn't consented to serving other agents.
    RefusedByPolicy,
    /// The source couldn't be read.
    Unavailable,
    /// `get_project`'s `number` is missing or not 1 to 64 characters.
    InvalidArguments,
    /// No project with that number is served. Projects that exist only in e-conomic aren't served while
    /// e-conomic's figures are withheld.
    NotFound,
}

pub const LIST_PROJECTS: &str = "list_projects";
pub const GET_PROJECT: &str = "get_project";

const INSTRUCTIONS: &str = "\
Read-only figures from Omnie Project, a project financial controlling tool for contractors. Each figure is \
\"known\" with an exact decimal amount and its source, \"missing\" with a reason, or \"withheld\" with a \
reason. Never treat a missing or withheld figure as zero. While \"economic\" is {\"withheld\": \
\"economic-terms\"}, the projects are their budget workbooks (Budgetarks) alone: nothing read from e-conomic, \
whose terms don't yet allow sending it off this machine, is in them, so say nothing about what e-conomic has. \
Amounts exclude VAT. Nothing here approves or decides anything: people do that in Omnie Project.";

fn tools() -> Vec<Tool> {
    let schema = |value: Value| match value {
        Value::Object(map) => map,
        _ => JsonObject::new(),
    };
    let read_only = ToolAnnotations::new()
        .read_only(true)
        .destructive(false)
        .idempotent(true)
        .open_world(false);
    vec![
        Tool::new(
            LIST_PROJECTS,
            "Every project with its status and key figures: revenue, cost budget, cost to date, invoiced, \
             left to invoice and budget left, each with its source. While e-conomic is withheld \
             (\"economic\": {\"withheld\": \"economic-terms\"}), these are the Budgetarks' own figures.",
            schema(json!({"type": "object", "properties": {}, "additionalProperties": false})),
        )
        .annotate(read_only.clone()),
        Tool::new(
            GET_PROJECT,
            "One project by its number, with the same figures and rules as list_projects.",
            schema(json!({
                "type": "object",
                "properties": {
                    "number": {"type": "string", "minLength": 1, "maxLength": 64, "description": "The project's number"}
                },
                "required": ["number"],
                "additionalProperties": false
            })),
        )
        .annotate(read_only),
    ]
}

/// The MCP server. Use [`serve_stdio`]; tests drive it over an in-memory transport.
pub struct McpServer<S> {
    source: Arc<S>,
}

impl<S> fmt::Debug for McpServer<S> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("McpServer").finish_non_exhaustive()
    }
}

impl<S> Clone for McpServer<S> {
    fn clone(&self) -> Self {
        McpServer {
            source: Arc::clone(&self.source),
        }
    }
}

fn tool_error(code: ToolErrorCode) -> CallToolResponse {
    CallToolResult::structured_error(json!({ "error": code })).into()
}

fn tool_result(context: &Context) -> CallToolResponse {
    match serde_json::to_value(context) {
        Ok(value) => CallToolResult::structured(value).into(),
        Err(_) => tool_error(ToolErrorCode::Unavailable),
    }
}

fn number_argument(arguments: Option<&JsonObject>) -> Option<String> {
    let arguments = arguments?;
    if arguments.keys().any(|key| key != "number") {
        return None;
    }
    let number = arguments.get("number")?.as_str()?;
    (1..=64).contains(&number.chars().count()).then(|| number.to_owned())
}

impl<S: SnapshotSource> McpServer<S> {
    pub fn new(source: S) -> McpServer<S> {
        McpServer {
            source: Arc::new(source),
        }
    }

    /// Runs one tool call. Consent first, then the snapshot, then the policy: nothing is read before
    /// consent is confirmed.
    pub async fn call(&self, name: &str, arguments: Option<&JsonObject>) -> Result<CallToolResponse, ErrorData> {
        if name != LIST_PROJECTS && name != GET_PROJECT {
            return Err(ErrorData::invalid_params("unknown-tool", None));
        }
        match self.source.consents().await {
            Ok(consents) if consents.covers_mcp() => {}
            Ok(_) => return Ok(tool_error(ToolErrorCode::RefusedByPolicy)),
            Err(_) => return Ok(tool_error(ToolErrorCode::Unavailable)),
        }
        let number = if name == GET_PROJECT {
            match number_argument(arguments) {
                Some(number) => Some(number),
                None => return Ok(tool_error(ToolErrorCode::InvalidArguments)),
            }
        } else {
            None
        };
        let Ok(snapshot) = self.source.snapshot().await else {
            return Ok(tool_error(ToolErrorCode::Unavailable));
        };
        let mut context = policy::context(snapshot.currency, &snapshot.projects, Audience::OffTheMachine);
        if let Some(number) = number {
            context.projects.retain(|project| project.number == number);
            if context.projects.is_empty() {
                return Ok(tool_error(ToolErrorCode::NotFound));
            }
        }
        Ok(tool_result(&context))
    }
}

impl<S: SnapshotSource> ServerHandler for McpServer<S> {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("omnie-project", env!("CARGO_PKG_VERSION")))
            .with_instructions(INSTRUCTIONS)
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(tools()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        self.call(&request.name, request.arguments.as_ref()).await
    }
}

/// The server couldn't start or stopped with an error.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("the MCP server stopped with an error")]
pub struct McpServeError;

/// Serves `source` to the agent on this process's stdin and stdout until the agent disconnects. Nothing
/// else may write to stdout meanwhile: it carries the protocol.
pub async fn serve_stdio<S: SnapshotSource>(source: S) -> Result<(), McpServeError> {
    let running = McpServer::new(source)
        .serve(rmcp::transport::stdio())
        .await
        .map_err(|_| McpServeError)?;
    running.waiting().await.map_err(|_| McpServeError)?;
    Ok(())
}
