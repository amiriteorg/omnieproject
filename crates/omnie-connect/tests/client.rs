//! The Connect client against a real HTTP server on 127.0.0.1, serving canned answers. Nothing leaves
//! the machine, and every figure here is invented.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use omnie_connect::{ConnectClient, ConnectErrorCode, ConnectOptions};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const ORG: &str = "7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b";
const TOKEN: &str = "test-token-0123456789abcdefghijklmnopqrstuvwxyz";
// 2026-12-06T10:00:00Z
const NOW_MS: i64 = 1_796_551_200_000;

#[derive(Clone)]
struct Reply {
    status: u16,
    headers: Vec<(&'static str, String)>,
    body: String,
    delay: Option<Duration>,
}

fn json(status: u16, body: &str) -> Reply {
    Reply {
        status,
        headers: vec![("Content-Type", "application/json".into())],
        body: body.into(),
        delay: None,
    }
}

/// Serves `reply` to every request and records each request's head (request line and headers).
async fn serve(reply: Reply) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&seen);
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let reply = reply.clone();
            let log = Arc::clone(&log);
            tokio::spawn(async move {
                let mut head = Vec::new();
                let mut buffer = [0_u8; 1024];
                while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                    let Ok(n) = socket.read(&mut buffer).await else { return };
                    if n == 0 {
                        return;
                    }
                    head.extend_from_slice(&buffer[..n]);
                }
                // The body too, if the request says it has one.
                let text = String::from_utf8_lossy(&head).to_ascii_lowercase();
                let length = text
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length:"))
                    .and_then(|n| n.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                let head_end = head.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
                while head.len() < head_end + length {
                    let Ok(n) = socket.read(&mut buffer).await else { return };
                    if n == 0 {
                        break;
                    }
                    head.extend_from_slice(&buffer[..n]);
                }
                log.lock().unwrap().push(String::from_utf8_lossy(&head).into_owned());
                if let Some(delay) = reply.delay {
                    tokio::time::sleep(delay).await;
                }
                let mut response = format!(
                    "HTTP/1.1 {} X\r\nContent-Length: {}\r\nConnection: close\r\n",
                    reply.status,
                    reply.body.len()
                );
                for (name, value) in &reply.headers {
                    response.push_str(&format!("{name}: {value}\r\n"));
                }
                response.push_str("\r\n");
                response.push_str(&reply.body);
                let _ = socket.write_all(response.as_bytes()).await;
            });
        }
    });
    (address, seen)
}

fn client(base: &str) -> ConnectClient {
    client_with(base, Duration::from_secs(5))
}

fn client_with(base: &str, timeout: Duration) -> ConnectClient {
    ConnectClient::new(ConnectOptions {
        base_url: base.into(),
        token: TOKEN.into(),
        organization_id: ORG.into(),
        timeout: Some(timeout),
        clock: Some(Arc::new(|| NOW_MS)),
    })
    .unwrap()
}

const CONNECTIONS: &str = r#"{"items":[{"id":"e-conomic-1","provider":"e-conomic","displayName":"Eksempel Byg ApS","status":"active","capabilities":["projects","project-to-date"],"currency":"DKK","connectedAt":"2026-11-01T09:30:00Z","lastSuccessfulReadAt":null}]}"#;

fn projects(retrieved_at: &str) -> String {
    format!(
        r#"{{"items":[{{"sourceProjectId":"17","number":"17","name":"Eksempelvej 4","closed":false,"toDate":{{"cost":"125000.5","invoiced":"100000","agreedPrice":null}}}}],"currency":"DKK","retrievedAt":"{retrieved_at}"}}"#
    )
}

#[tokio::test]
async fn sends_the_token_and_organization_and_reads_the_contract() {
    let (base, seen) = serve(json(200, CONNECTIONS)).await;
    let list = client(&base).list_connections().await.unwrap();
    assert_eq!(list.items.len(), 1);
    assert_eq!(list.items[0].display_name.as_str(), "Eksempel Byg ApS");
    let head = seen.lock().unwrap()[0].to_ascii_lowercase();
    assert!(head.starts_with("get /v1/connections http/1.1\r\n"), "{head}");
    assert!(head.contains(&format!("authorization: bearer {TOKEN}\r\n")));
    assert!(head.contains(&format!("omnie-organization: {ORG}\r\n")));
    assert!(head.contains("accept: application/json\r\n"));
}

#[tokio::test]
async fn reads_figures_to_date_without_turning_null_into_zero() {
    let (base, seen) = serve(json(200, &projects("2026-12-06T09:59:00Z"))).await;
    let list = client(&base).list_source_projects("e-conomic-1").await.unwrap();
    let to_date = list.items[0].to_date.as_ref().unwrap();
    assert_eq!(to_date.cost.unwrap().to_string(), "125000.5");
    assert_eq!(to_date.agreed_price, None);
    assert!(seen.lock().unwrap()[0].starts_with("GET /v1/connections/e-conomic-1/projects HTTP/1.1"));
}

#[tokio::test]
async fn connect_errors_keep_their_code_status_and_retry_time() {
    let body = r#"{"error":{"code":"rate_limited","message":"Try again","retryAfterSeconds":30}}"#;
    let (base, _) = serve(json(429, body)).await;
    let error = client(&base).list_connections().await.unwrap_err();
    assert_eq!(error.code, ConnectErrorCode::RateLimited);
    assert_eq!(error.status, Some(429));
    assert_eq!(error.retry_after_seconds, Some(30));

    let (base, _) = serve(json(
        409,
        r#"{"error":{"code":"needs_reconnect","message":"Reconnect"}}"#,
    ))
    .await;
    let error = client(&base).list_connections().await.unwrap_err();
    assert_eq!(
        (error.code, error.status, error.retry_after_seconds),
        (ConnectErrorCode::NeedsReconnect, Some(409), None)
    );
}

#[tokio::test]
async fn anything_outside_the_contract_is_an_invalid_response() {
    for (status, body) in [
        (500, "<html>oops</html>"),
        (200, "not json"),
        (200, r#"{"items":[{"id":"x"}]}"#),
        (
            200,
            r#"{"items":[{"sourceProjectId":"17","number":"17","name":"","closed":false,"toDate":{"cost":125000.5,"invoiced":null,"agreedPrice":null}}],"retrievedAt":"2026-12-06T09:00:00Z"}"#,
        ),
        (503, r#"{"error":{"code":"teapot","message":""}}"#),
    ] {
        let (base, _) = serve(json(status, body)).await;
        let error = client(&base).list_source_projects("e-conomic-1").await.unwrap_err();
        assert_eq!(
            (error.code, error.status),
            (ConnectErrorCode::InvalidResponse, Some(status)),
            "{body}"
        );
    }
}

#[tokio::test]
async fn figures_retrieved_in_the_future_are_refused() {
    // Up to five minutes ahead of the local clock is clock skew; beyond that, old figures would look fresh.
    let (base, _) = serve(json(200, &projects("2026-12-06T10:05:00Z"))).await;
    assert!(client(&base).list_source_projects("e-conomic-1").await.is_ok());
    let (base, _) = serve(json(200, &projects("2026-12-06T10:05:00.001Z"))).await;
    let error = client(&base).list_source_projects("e-conomic-1").await.unwrap_err();
    assert_eq!(error.code, ConnectErrorCode::InvalidResponse);
}

#[tokio::test]
async fn a_redirect_is_never_followed() {
    let (target, target_seen) = serve(json(200, CONNECTIONS)).await;
    let mut redirect = json(302, "");
    redirect.headers.push(("Location", format!("{target}/v1/connections")));
    let (base, _) = serve(redirect).await;
    let error = client(&base).list_connections().await.unwrap_err();
    assert_eq!((error.code, error.status), (ConnectErrorCode::Network, None));
    assert!(
        target_seen.lock().unwrap().is_empty(),
        "the token went to the redirect target"
    );
}

#[tokio::test]
async fn a_slow_answer_times_out() {
    let mut slow = json(200, CONNECTIONS);
    slow.delay = Some(Duration::from_secs(3));
    let (base, _) = serve(slow).await;
    let error = client_with(&base, Duration::from_millis(200))
        .list_connections()
        .await
        .unwrap_err();
    assert_eq!((error.code, error.status), (ConnectErrorCode::Timeout, None));
}

#[tokio::test]
async fn no_server_is_a_network_error() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let error = client(&format!("http://127.0.0.1:{port}"))
        .list_connections()
        .await
        .unwrap_err();
    assert_eq!((error.code, error.status), (ConnectErrorCode::Network, None));
}

#[tokio::test]
async fn a_huge_body_is_refused_unread() {
    let body = format!(r#"{{"items":[],"padding":"{}"}}"#, "x".repeat(5 * 1024 * 1024));
    let (base, _) = serve(json(200, &body)).await;
    let error = client(&base).list_connections().await.unwrap_err();
    assert_eq!(error.code, ConnectErrorCode::InvalidResponse);
}

#[tokio::test]
async fn bad_identifiers_and_periods_are_refused_before_sending() {
    let (base, seen) = serve(json(200, CONNECTIONS)).await;
    let client = client(&base);
    for id in ["", "../connections", "a/b", "a?b", &"x".repeat(65)] {
        let error = client.list_source_projects(id).await.unwrap_err();
        assert_eq!(
            (error.code, error.status),
            (ConnectErrorCode::InvalidRequest, None),
            "{id:?}"
        );
    }
    for (from, to) in [
        ("2026-02-30", "2026-03-01"),
        ("2026-03-01", "2026-02-01"),
        ("2026-1-1", "2026-02-01"),
    ] {
        let error = client
            .project_cost_totals("e-conomic-1", "17", from, to)
            .await
            .unwrap_err();
        assert_eq!(error.code, ConnectErrorCode::InvalidRequest, "{from}..{to}");
    }
    let long_cursor = "c".repeat(201);
    let error = client
        .project_entries("e-conomic-1", "17", "2026-01-01", "2026-01-31", Some(&long_cursor))
        .await
        .unwrap_err();
    assert_eq!(error.code, ConnectErrorCode::InvalidRequest);
    assert!(seen.lock().unwrap().is_empty());
}

const COST_TOTALS: &str = r#"{"connectionId":"e-conomic-1","sourceProjectId":"17","period":{"from":"2026-01-01","to":"2026-11-30"},"currency":"DKK","vat":"excl","lines":[{"costTypeNumber":"1","costTypeName":"Materialer","amount":"1000.25"}],"total":"1000.25","fingerprint":{"entryCount":1,"highestEntryNumber":7,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"retrievedAt":"2026-12-06T09:00:00Z"}"#;

#[tokio::test]
async fn a_figure_must_answer_the_question_asked() {
    let (base, seen) = serve(json(200, COST_TOTALS)).await;
    let client = client(&base);
    let totals = client
        .project_cost_totals("e-conomic-1", "17", "2026-01-01", "2026-11-30")
        .await
        .unwrap();
    assert_eq!(totals.total.to_string(), "1000.25");
    assert!(
        seen.lock().unwrap()[0].starts_with(
            "GET /v1/connections/e-conomic-1/projects/17/cost-totals?from=2026-01-01&to=2026-11-30 HTTP/1.1"
        )
    );
    for (project, from, to) in [
        ("18", "2026-01-01", "2026-11-30"),
        ("17", "2026-01-01", "2026-10-31"),
        ("17", "2025-12-01", "2026-11-30"),
    ] {
        let error = client
            .project_cost_totals("e-conomic-1", project, from, to)
            .await
            .unwrap_err();
        assert_eq!(
            (error.code, error.status),
            (ConnectErrorCode::InvalidResponse, Some(200)),
            "{project} {from}..{to}"
        );
    }
}

const INVOICES: &str = r#"{"connectionId":"e-conomic-1","sourceProjectId":"17","period":{"from":"2026-01-01","to":"2026-11-30"},"currency":"DKK","items":[{"number":"553","date":"2026-11-02","dueDate":"2026-11-10","netAmount":"4000","grossAmount":"5000","remainder":"1250.5"},{"number":"554","date":"2026-11-20","dueDate":null,"netAmount":"-400","grossAmount":"-500","remainder":"0"}],"retrievedAt":"2026-12-06T09:00:00Z"}"#;

#[tokio::test]
async fn reads_a_projects_invoices_one_by_one_for_the_question_asked() {
    let (base, seen) = serve(json(200, INVOICES)).await;
    let client = client(&base);
    let invoices = client
        .project_invoices("e-conomic-1", "17", "2026-01-01", "2026-11-30")
        .await
        .unwrap();
    assert!(
        seen.lock().unwrap()[0]
            .starts_with("GET /v1/connections/e-conomic-1/projects/17/invoices?from=2026-01-01&to=2026-11-30 HTTP/1.1")
    );
    let [open, credit] = invoices.items.as_slice() else {
        panic!("two invoices")
    };
    assert_eq!(
        (
            open.number.as_str(),
            open.remainder.to_string(),
            open.due_date.as_ref().map(|d| d.as_str().to_owned())
        ),
        ("553", "1250.5".to_owned(), Some("2026-11-10".to_owned()))
    );
    assert_eq!(
        (credit.net_amount.to_string(), credit.due_date.is_none()),
        ("-400".to_owned(), true)
    );
    let error = client
        .project_invoices("e-conomic-1", "18", "2026-01-01", "2026-11-30")
        .await
        .unwrap_err();
    assert_eq!(
        (error.code, error.status),
        (ConnectErrorCode::InvalidResponse, Some(200))
    );
}

#[tokio::test]
async fn the_cursor_is_encoded_like_encode_uri_component() {
    let body = r#"{"connectionId":"e-conomic-1","sourceProjectId":"17","period":{"from":"2026-01-01","to":"2026-01-31"},"currency":"DKK","vat":"excl","items":[],"nextCursor":null,"retrievedAt":"2026-12-06T09:00:00Z"}"#;
    let (base, seen) = serve(json(200, body)).await;
    client(&base)
        .project_entries("e-conomic-1", "17", "2026-01-01", "2026-01-31", Some("a b&c=d/é"))
        .await
        .unwrap();
    assert!(
        seen.lock().unwrap()[0]
            .contains("/entries?from=2026-01-01&to=2026-01-31&cursor=a%20b%26c%3Dd%2F%C3%A9 HTTP/1.1")
    );
}

const SESSION_ID: &str = "AbCdEfGhIjKlMnOpQrStUv";
const LINK_SECRET: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";

#[tokio::test]
async fn starts_a_connection_with_a_post_that_names_the_organization() {
    use omnie_core::contract::OrganizationName;
    let body = format!(
        r#"{{"id":"{SESSION_ID}","url":"https://e-conomic.omnie.dk/connect?link={LINK_SECRET}","expiresAt":"2026-12-06T10:15:00.000Z"}}"#
    );
    let (base, seen) = serve(json(200, &body)).await;
    let name = OrganizationName::parse("Altan & Co \"Byg\"").unwrap();
    let session = client(&base).create_connect_session(&name).await.unwrap();
    assert_eq!(session.id.as_str(), SESSION_ID);
    assert_eq!(
        session.url.as_str(),
        format!("https://e-conomic.omnie.dk/connect?link={LINK_SECRET}")
    );
    assert!(
        !format!("{session:?}").contains(LINK_SECRET),
        "the link's secret stays out of Debug output"
    );
    let request = seen.lock().unwrap()[0].clone();
    let head = request.to_ascii_lowercase();
    assert!(head.starts_with("post /v1/connect-sessions http/1.1\r\n"), "{head}");
    assert!(head.contains(&format!("omnie-organization: {ORG}\r\n")));
    assert!(head.contains("content-type: application/json\r\n"), "{head}");
    assert!(
        request.ends_with("\r\n\r\n{\"organizationName\":\"Altan & Co \\\"Byg\\\"\"}"),
        "{request}"
    );
}

#[test]
fn an_organization_name_is_what_connect_takes() {
    use omnie_core::contract::OrganizationName;
    for good in [
        "Altan ApS",
        "Ø",
        " a ",
        &"x".repeat(200),
        &"€".repeat(200),
        &"😀".repeat(200),
    ] {
        assert!(OrganizationName::parse(good).is_ok(), "{good:?}");
    }
    // 200 code points at most, as zod counts them: an emoji is one.
    for bad in [
        "",
        " ",
        "\t",
        "\u{FEFF}",
        "a\nb",
        "a\u{0}b",
        "a\u{7f}",
        "a\u{85}",
        "\u{3000}",
        "\u{200B}",
        "a\u{200B}b",
        "\u{202E}abc",
        "x\u{AD}y",
        &"x".repeat(201),
        &"😀".repeat(201),
    ] {
        assert!(OrganizationName::parse(bad).is_err(), "{bad:?}");
    }
}

#[tokio::test]
async fn reads_whether_the_connection_was_made() {
    use omnie_core::contract::{ConnectSessionState, Id};
    let body = r#"{"status":"connected","connectionId":"e-conomic-777","expiresAt":"2026-12-06T10:15:00.000Z"}"#;
    let (base, seen) = serve(json(200, body)).await;
    let id = Id::parse(SESSION_ID).unwrap();
    let status = client(&base).connect_session(&id).await.unwrap();
    assert_eq!(status.status, ConnectSessionState::Connected);
    assert_eq!(status.connection_id.unwrap().as_str(), "e-conomic-777");
    assert!(seen.lock().unwrap()[0].starts_with(&format!("GET /v1/connect-sessions/{SESSION_ID} HTTP/1.1")));
    let (base, _) = serve(json(
        200,
        r#"{"status":"failed","connectionId":null,"expiresAt":"2026-12-06T10:15:00Z"}"#,
    ))
    .await;
    let failed = client(&base).connect_session(&id).await.unwrap();
    assert_eq!(
        (failed.status, failed.connection_id),
        (ConnectSessionState::Failed, None)
    );
    // Anything else is an invalid response, never a guess.
    let (base, _) = serve(json(
        200,
        r#"{"status":"done","connectionId":null,"expiresAt":"2026-12-06T10:15:00Z"}"#,
    ))
    .await;
    let error = client(&base).connect_session(&id).await.unwrap_err();
    assert_eq!(error.code, ConnectErrorCode::InvalidResponse);
}
