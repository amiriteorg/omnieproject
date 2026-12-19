//! The MCP server through rmcp's own client, over an in-memory transport: the same protocol an agent speaks
//! on stdio, without a process or a port. Every name and figure is invented.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use omnie_ai::mcp::{GET_PROJECT, LIST_PROJECTS, McpServer, Snapshot, SnapshotSource, SourceError};
use omnie_ai::policy::{self, Audience};
use omnie_ai::{Consent, Consents};
use omnie_core::Amount;
use omnie_core::contract::{Currency, Id, ProjectToDate, SourceProject, Text};
use omnie_core::overview::{Pairing, Plan, SourceRow, portfolio};
use rmcp::model::{CallToolRequestParams, CallToolResult, ErrorCode, JsonObject};
use rmcp::service::RunningService;
use rmcp::{RoleClient, ServiceError, ServiceExt};
use serde_json::{Value, json};

struct State {
    consents: Mutex<Consents>,
    snapshot: Result<Snapshot, SourceError>,
    reads: AtomicUsize,
}

#[derive(Clone)]
struct Shared(Arc<State>);

impl SnapshotSource for Shared {
    async fn consents(&self) -> Result<Consents, SourceError> {
        Ok(self.0.consents.lock().unwrap().clone())
    }

    async fn snapshot(&self) -> Result<Snapshot, SourceError> {
        self.0.reads.fetch_add(1, Ordering::SeqCst);
        self.0.snapshot.clone()
    }
}

fn a(text: &str) -> Amount {
    Amount::parse(text).unwrap()
}

/// A Budgetark paired with an e-conomic project, a Budgetark alone, and an e-conomic project alone.
fn snapshot() -> Snapshot {
    let plan = |number: &str, name: &str| Plan {
        number: number.into(),
        name: name.into(),
        file: format!("{number}.xlsx"),
        revenue: Some(a("800000")),
        revenue_unknown: Default::default(),
        cost_budget_unknown: Default::default(),
        cost_to_date_unknown: Default::default(),
        invoiced_to_date_unknown: Default::default(),
        cost_budget: Some(a("650000")),
        cost_budget_project: Some(a("650000")),
        unsigned: Default::default(),
        cost_to_date: Some(a("200000")),
        invoiced_to_date: None,
        needs_attention: false,
        problems: Vec::new(),
        more_problems: 0,
        finances: Default::default(),
        payment_plan: None,
        hours: None,
        offer: None,
        change_orders: None,
    };
    let source = |id: &str, number: &str, name: &str| SourceRow {
        connection_id: "e-conomic-1".into(),
        connection_name: "Fortrolig Byg ApS".into(),
        project: SourceProject {
            source_project_id: Id::parse(id).unwrap(),
            number: Text::parse(number).unwrap(),
            name: Text::parse(name).unwrap(),
            closed: false,
            to_date: Some(ProjectToDate {
                cost: Some(a("987654.321")),
                invoiced: Some(a("123456.789")),
                agreed_price: Some(a("555555.5")),
            }),
        },
        currency: Some(Currency::Dkk),
    };
    let projects = portfolio(
        &[plan("5101", "Rækkehuse Vest"), plan("5102", "Carport Nord")],
        Some(&[
            source("9001", "E-8801", "Hemmeligt Navn"),
            source("9002", "E-8802", "Andet Hemmeligt Navn"),
        ]),
        |number| {
            (number == "5101").then(|| Pairing {
                connection_id: "e-conomic-1".into(),
                source_project_id: "9001".into(),
                by_number: false,
            })
        },
        Currency::Dkk,
    );
    Snapshot {
        currency: Currency::Dkk,
        projects,
    }
}

const ECONOMIC: [&str; 7] = [
    "E-8801",
    "E-8802",
    "Hemmeligt Navn",
    "Fortrolig Byg ApS",
    "987654.321",
    "123456.789",
    "555555.5",
];

fn state(consents: Consents, snapshot: Result<Snapshot, SourceError>) -> Arc<State> {
    Arc::new(State {
        consents: Mutex::new(consents),
        snapshot,
        reads: AtomicUsize::new(0),
    })
}

fn consented() -> Arc<State> {
    state(Consents::new([Consent::Mcp]), Ok(snapshot()))
}

async fn connect(state: &Arc<State>) -> RunningService<RoleClient, ()> {
    let (server_io, client_io) = tokio::io::duplex(256 * 1024);
    let source = Shared(Arc::clone(state));
    tokio::spawn(async move {
        let server = McpServer::new(source).serve(server_io).await.unwrap();
        let _ = server.waiting().await;
    });
    ().serve(client_io).await.unwrap()
}

async fn call(client: &RunningService<RoleClient, ()>, name: &'static str, arguments: Value) -> CallToolResult {
    let mut params = CallToolRequestParams::new(name);
    if let Value::Object(arguments) = arguments {
        params = params.with_arguments(arguments);
    }
    client.call_tool(params).await.unwrap()
}

fn error_code(result: &CallToolResult) -> Option<&str> {
    (result.is_error == Some(true)).then(|| result.structured_content.as_ref()?["error"].as_str())?
}

fn all_text(result: &CallToolResult) -> String {
    format!(
        "{:?} {}",
        result.content,
        serde_json::to_string(&result.structured_content).unwrap()
    )
}

#[tokio::test]
async fn two_read_only_tools_and_the_rules_in_the_instructions() {
    let state = consented();
    let client = connect(&state).await;
    let info = client.peer_info().unwrap();
    assert_eq!(info.server_info.as_ref().unwrap().name, "omnie-project");
    let instructions = info.instructions.as_deref().unwrap();
    assert!(instructions.contains("Never treat a missing or withheld figure as zero"));
    assert!(instructions.contains("Nothing here approves or decides anything"));

    let tools = client.list_all_tools().await.unwrap();
    let names: Vec<&str> = tools.iter().map(|t| t.name.as_ref()).collect();
    assert_eq!(names, [LIST_PROJECTS, GET_PROJECT]);
    for tool in &tools {
        let hints = tool.annotations.as_ref().unwrap();
        assert_eq!(
            (hints.read_only_hint, hints.destructive_hint, hints.open_world_hint),
            (Some(true), Some(false), Some(false)),
            "{}",
            tool.name
        );
    }
    assert_eq!(tools[1].input_schema["required"], json!(["number"]));
    assert_eq!(state.reads.load(Ordering::SeqCst), 0, "listing tools reads no figures");
}

#[tokio::test]
async fn without_consent_nothing_is_served_or_even_read() {
    for consents in [
        Consents::none(),
        Consents::new([Consent::Provider {
            id: omnie_ai::ProviderId::parse("anthropic").unwrap(),
            base_url: "https://api.anthropic.com".into(),
        }]),
    ] {
        let state = state(consents, Ok(snapshot()));
        let client = connect(&state).await;
        for (name, arguments) in [(LIST_PROJECTS, json!({})), (GET_PROJECT, json!({"number": "5102"}))] {
            let result = call(&client, name, arguments).await;
            assert_eq!(error_code(&result), Some("refused-by-policy"), "{name}");
            assert!(!all_text(&result).contains("5102"));
        }
        assert_eq!(state.reads.load(Ordering::SeqCst), 0);
    }
}

#[tokio::test]
async fn consent_is_checked_on_every_call() {
    let state = consented();
    let client = connect(&state).await;
    assert_eq!(error_code(&call(&client, LIST_PROJECTS, json!({})).await), None);
    *state.consents.lock().unwrap() = Consents::none();
    assert_eq!(
        error_code(&call(&client, LIST_PROJECTS, json!({})).await),
        Some("refused-by-policy")
    );
}

#[tokio::test]
async fn list_projects_serves_what_an_internet_provider_would_get() {
    let state = consented();
    let client = connect(&state).await;
    let result = call(&client, LIST_PROJECTS, json!({})).await;
    assert_eq!(result.is_error, Some(false));
    let expected = serde_json::to_value(policy::context(
        Currency::Dkk,
        &snapshot().projects,
        Audience::OffTheMachine,
    ))
    .unwrap();
    assert_eq!(result.structured_content.as_ref(), Some(&expected));
    let served = all_text(&result);
    for value in ECONOMIC {
        assert!(!served.contains(value), "{value} leaked");
    }
    let projects = expected["projects"].as_array().unwrap();
    let numbers: Vec<&str> = projects.iter().map(|p| p["number"].as_str().unwrap()).collect();
    assert_eq!(numbers, ["5101", "5102"]);
    // The Budgetark's own figure, and a status from the Budgetark alone: never "not in e-conomic".
    assert_eq!(
        projects[0]["figures"]["costToDate"],
        json!({"state": "known", "amount": "200000", "source": "budgetark"})
    );
    for project in projects {
        assert!(project.get("economicProject").is_none());
        assert_eq!(project["status"], "on-track", "{project}");
    }
    assert_eq!(expected["economic"], json!({"withheld": "economic-terms"}));
}

#[tokio::test]
async fn get_project_finds_a_budgetark_project_by_number_only() {
    let state = consented();
    let client = connect(&state).await;

    let result = call(&client, GET_PROJECT, json!({"number": "5101"})).await;
    let found = result.structured_content.as_ref().unwrap();
    assert_eq!(found["projects"].as_array().unwrap().len(), 1);
    assert_eq!(found["projects"][0]["name"], "Rækkehuse Vest");
    assert!(found["projects"][0].get("economicProject").is_none());
    assert!(!all_text(&result).contains("Hemmeligt"));

    // A project only in e-conomic isn't served, and the answer doesn't say it exists.
    for missing in ["E-8802", "E-8801", "9999"] {
        let result = call(&client, GET_PROJECT, json!({ "number": missing })).await;
        assert_eq!(error_code(&result), Some("not-found"), "{missing}");
    }
    for bad in [
        json!({}),
        json!({"number": ""}),
        json!({"number": 5101}),
        json!({"number": "x".repeat(65)}),
        json!({"number": "5101", "extra": true}),
    ] {
        let result = call(&client, GET_PROJECT, bad.clone()).await;
        assert_eq!(error_code(&result), Some("invalid-arguments"), "{bad}");
    }
}

#[tokio::test]
async fn a_source_that_fails_is_unavailable() {
    let state = state(Consents::new([Consent::Mcp]), Err(SourceError::Unavailable));
    let client = connect(&state).await;
    assert_eq!(
        error_code(&call(&client, LIST_PROJECTS, json!({})).await),
        Some("unavailable")
    );
}

#[tokio::test]
async fn an_unknown_tool_is_a_protocol_error() {
    let state = consented();
    let client = connect(&state).await;
    let error = client
        .call_tool(CallToolRequestParams::new("delete_project").with_arguments(JsonObject::new()))
        .await
        .unwrap_err();
    match error {
        ServiceError::McpError(error) => assert_eq!(error.code, ErrorCode::INVALID_PARAMS),
        other => panic!("{other:?}"),
    }
    assert_eq!(state.reads.load(Ordering::SeqCst), 0);
}
