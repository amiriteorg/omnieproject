//! Both provider kinds against a real HTTP server on 127.0.0.1, serving canned answers. Nothing leaves the
//! machine, no real provider is called and no real key is used. Every name and figure is invented.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic, clippy::indexing_slicing)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use omnie_ai::{
    AiErrorCode, ApiKey, Consents, KeyRef, KeyStore, Kind, MemoryKeyStore, Outgoing, Provider, ProviderConfig,
    ProviderId, Question, Sender, SenderOptions, Stop, prepare,
};
use omnie_core::Amount;
use omnie_core::contract::Currency;
use omnie_core::overview::{Figure, Plan, ProjectRow, Source, Status};
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const KEY: &str = "sk-test-not-a-real-key-6f1d2c9e8b7a";

#[derive(Clone)]
enum Body {
    Text(String),
    /// `bytes` of filler; with `declared`, a Content-Length says so up front.
    Large {
        bytes: usize,
        declared: bool,
    },
}

#[derive(Clone)]
struct Reply {
    status: u16,
    headers: Vec<(&'static str, String)>,
    body: Body,
    delay: Option<Duration>,
}

fn json(status: u16, body: &str) -> Reply {
    Reply {
        status,
        headers: vec![("Content-Type", "application/json".into())],
        body: Body::Text(body.into()),
        delay: None,
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

/// Reads one whole request: the head, then as many body bytes as its Content-Length says.
async fn read_request(socket: &mut tokio::net::TcpStream) -> Option<Vec<u8>> {
    let mut data = Vec::new();
    let mut buffer = [0_u8; 8192];
    loop {
        if let Some(end) = find(&data, b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&data[..end]).to_ascii_lowercase();
            let length = head
                .lines()
                .find_map(|line| line.strip_prefix("content-length:"))
                .and_then(|value| value.trim().parse::<usize>().ok())
                .unwrap_or(0);
            if data.len() >= end + 4 + length {
                return Some(data);
            }
        }
        let n = socket.read(&mut buffer).await.ok()?;
        if n == 0 {
            return None;
        }
        data.extend_from_slice(&buffer[..n]);
    }
}

/// Serves `reply` to every request and records each request whole: request line, headers and body.
async fn serve(reply: Reply) -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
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
                let Some(request) = read_request(&mut socket).await else {
                    return;
                };
                log.lock().unwrap().push(String::from_utf8_lossy(&request).into_owned());
                if let Some(delay) = reply.delay {
                    tokio::time::sleep(delay).await;
                }
                let mut head = format!("HTTP/1.1 {} X\r\nConnection: close\r\n", reply.status);
                for (name, value) in &reply.headers {
                    head.push_str(&format!("{name}: {value}\r\n"));
                }
                match reply.body {
                    Body::Text(text) => {
                        head.push_str(&format!("Content-Length: {}\r\n\r\n", text.len()));
                        let _ = socket.write_all(head.as_bytes()).await;
                        let _ = socket.write_all(text.as_bytes()).await;
                    }
                    Body::Large { bytes, declared } => {
                        if declared {
                            head.push_str(&format!("Content-Length: {bytes}\r\n"));
                        }
                        head.push_str("\r\n");
                        let _ = socket.write_all(head.as_bytes()).await;
                        let chunk = vec![b' '; 64 * 1024];
                        let mut left = bytes;
                        while left > 0 {
                            let n = left.min(chunk.len());
                            if socket.write_all(&chunk[..n]).await.is_err() {
                                return;
                            }
                            left -= n;
                        }
                    }
                }
                let _ = socket.shutdown().await;
            });
        }
    });
    (port, seen)
}

fn a(text: &str) -> Amount {
    Amount::parse(text).unwrap()
}

/// One project with a Budgetark only: every figure may go anywhere.
fn rows() -> Vec<ProjectRow> {
    let known = |amount: &str| Figure::Known {
        amount: a(amount),
        source: Source::Budgetark,
    };
    vec![ProjectRow {
        key: "plan:3107".into(),
        number: "3107".into(),
        name: "Tilbygning Vest".into(),
        plan: Some(Plan {
            number: "3107".into(),
            name: "Tilbygning Vest".into(),
            file: "3107.xlsx".into(),
            revenue: Some(a("1200000")),
            revenue_unknown: Default::default(),
            cost_budget_unknown: Default::default(),
            cost_to_date_unknown: Default::default(),
            invoiced_to_date_unknown: Default::default(),
            cost_budget: Some(a("950000")),
            cost_budget_project: Some(a("950000")),
            unsigned: Default::default(),
            cost_to_date: Some(a("400000.25")),
            invoiced_to_date: Some(a("300000")),
            needs_attention: false,
            problems: Vec::new(),
            more_problems: 0,
            finances: Default::default(),
            payment_plan: None,
            hours: None,
            offer: None,
            change_orders: None,
        }),
        economic: None,
        revenue: known("1200000"),
        cost_budget: known("950000"),
        cost_to_date: known("400000.25"),
        invoiced: known("300000"),
        left_to_invoice: Figure::Known {
            amount: a("900000"),
            source: Source::Calculated,
        },
        budget_left: Figure::Known {
            amount: a("549999.75"),
            source: Source::Calculated,
        },
        status: Status::NotInEconomic,
    }]
}

fn provider(kind: Kind, base: &str, key: bool) -> Provider {
    let id = ProviderId::parse("test-provider").unwrap();
    Provider::new(ProviderConfig {
        id: id.as_str().into(),
        kind,
        base_url: base.into(),
        model: "test-model-1".into(),
        key: key.then(|| KeyRef::for_provider(&id)),
    })
    .unwrap()
}

fn keys() -> Arc<MemoryKeyStore> {
    let keys = MemoryKeyStore::new();
    keys.set(
        &KeyRef::for_provider(&ProviderId::parse("test-provider").unwrap()),
        &ApiKey::new(KEY).unwrap(),
    )
    .unwrap();
    Arc::new(keys)
}

fn sender_with(timeout: Duration) -> Sender {
    Sender::new(keys(), SenderOptions { timeout: Some(timeout) }).unwrap()
}

fn sender() -> Sender {
    sender_with(Duration::from_secs(5))
}

fn outgoing(kind: Kind, port: u16, key: bool) -> Outgoing {
    let base = match kind {
        Kind::Anthropic => format!("http://127.0.0.1:{port}"),
        Kind::OpenaiCompatible => format!("http://127.0.0.1:{port}/v1"),
    };
    prepare(
        &provider(kind, &base, key),
        &Consents::none(),
        &Question::parse("Hvor meget er der tilbage at fakturere på 3107?").unwrap(),
        Currency::Dkk,
        &rows(),
    )
    .unwrap()
}

/// Splits a recorded request into its head (lower-cased) and its body.
fn split(request: &str) -> (String, String) {
    let (head, body) = request.split_once("\r\n\r\n").unwrap();
    (head.to_ascii_lowercase(), body.to_owned())
}

const ANTHROPIC_ANSWER: &str = r#"{"id":"msg_01","type":"message","role":"assistant","model":"test-model-1","content":[{"type":"thinking","thinking":"","signature":"x"},{"type":"text","text":"Der er 900000 DKK tilbage at fakturere på 3107."}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":10}}"#;
const CHAT_ANSWER: &str = r#"{"id":"chatcmpl-1","object":"chat.completion","created":1796551200,"model":"test-model-1","choices":[{"index":0,"message":{"role":"assistant","content":"900000 DKK is left to invoice on 3107."},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":10,"total_tokens":20}}"#;

#[tokio::test]
async fn anthropic_gets_the_messages_api_request_and_nothing_else() {
    let (port, seen) = serve(json(200, ANTHROPIC_ANSWER)).await;
    let outgoing = outgoing(Kind::Anthropic, port, true);
    let answer = sender().send(&outgoing).await.unwrap();
    assert_eq!(answer.text, "Der er 900000 DKK tilbage at fakturere på 3107.");
    assert_eq!(answer.stop, Stop::Complete);

    let requests = seen.lock().unwrap().clone();
    assert_eq!(requests.len(), 1, "one call per question");
    let (head, body) = split(&requests[0]);
    assert!(head.starts_with("post /v1/messages http/1.1\r\n"), "{head}");
    assert!(head.contains(&format!("\r\nx-api-key: {}\r\n", KEY.to_ascii_lowercase())));
    assert!(head.contains("\r\nanthropic-version: 2026-10-21\r\n"));
    assert!(head.contains("\r\ncontent-type: application/json\r\n"));
    assert!(!head.contains("authorization:"));
    assert_eq!(body, outgoing.body(), "exactly the body the person was shown");

    let body: Value = serde_json::from_str(&body).unwrap();
    let mut keys: Vec<&str> = body.as_object().unwrap().keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        ["max_tokens", "messages", "model", "system"],
        "no sampling parameters"
    );
    assert_eq!(body["model"], "test-model-1");
    assert_eq!(body["max_tokens"], 8192);
    assert_eq!(body["system"], omnie_ai::SYSTEM_PROMPT);
    assert_eq!(body["messages"].as_array().unwrap().len(), 1);
    assert_eq!(body["messages"][0]["role"], "user");
    let content = body["messages"][0]["content"].as_str().unwrap();
    assert!(content.contains("\"amount\": \"549999.75\""), "{content}");
    assert!(content.ends_with("<question>\nHvor meget er der tilbage at fakturere på 3107?\n</question>"));
}

#[tokio::test]
async fn openai_compatible_gets_chat_completions_with_a_bearer_key() {
    let (port, seen) = serve(json(200, CHAT_ANSWER)).await;
    let outgoing = outgoing(Kind::OpenaiCompatible, port, true);
    let answer = sender().send(&outgoing).await.unwrap();
    assert_eq!(answer.text, "900000 DKK is left to invoice on 3107.");
    assert_eq!(answer.stop, Stop::Complete);

    let requests = seen.lock().unwrap().clone();
    assert_eq!(requests.len(), 1);
    let (head, body) = split(&requests[0]);
    assert!(head.starts_with("post /v1/chat/completions http/1.1\r\n"), "{head}");
    assert!(head.contains(&format!("\r\nauthorization: bearer {}\r\n", KEY.to_ascii_lowercase())));
    assert!(head.contains("\r\ncontent-type: application/json\r\n"));
    assert!(!head.contains("x-api-key") && !head.contains("anthropic-version"));
    assert_eq!(body, outgoing.body());

    let body: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(body["model"], "test-model-1");
    assert_eq!(body["stream"], false);
    assert_eq!(body["messages"][0]["role"], "system");
    assert_eq!(body["messages"][0]["content"], omnie_ai::SYSTEM_PROMPT);
    assert_eq!(body["messages"][1]["role"], "user");
    for absent in ["max_tokens", "max_completion_tokens", "temperature", "tools"] {
        assert!(body.get(absent).is_none(), "{absent}");
    }
}

#[tokio::test]
async fn a_provider_without_a_key_sends_no_key_header() {
    let (port, seen) = serve(json(200, CHAT_ANSWER)).await;
    sender()
        .send(&outgoing(Kind::OpenaiCompatible, port, false))
        .await
        .unwrap();
    let (head, _) = split(&seen.lock().unwrap()[0]);
    assert!(!head.contains("authorization") && !head.contains("x-api-key"), "{head}");
}

#[tokio::test]
async fn the_key_appears_in_its_header_and_nowhere_else() {
    for kind in [Kind::Anthropic, Kind::OpenaiCompatible] {
        let reply = match kind {
            Kind::Anthropic => ANTHROPIC_ANSWER,
            Kind::OpenaiCompatible => CHAT_ANSWER,
        };
        let (port, seen) = serve(json(200, reply)).await;
        let outgoing = outgoing(kind, port, true);
        let sender = sender();
        let answer = sender.send(&outgoing).await.unwrap();

        let request = seen.lock().unwrap()[0].clone();
        assert_eq!(
            request.matches(KEY).count(),
            1,
            "{kind:?}: exactly once in the whole request"
        );
        let line = request.lines().find(|line| line.contains(KEY)).unwrap();
        let expected = match kind {
            Kind::Anthropic => format!("x-api-key: {KEY}"),
            Kind::OpenaiCompatible => format!("authorization: Bearer {KEY}"),
        };
        assert_eq!(line, expected);
        let (_, body) = split(&request);
        assert!(!body.contains(KEY));

        let preview = serde_json::to_string(&outgoing).unwrap();
        for printed in [
            format!("{outgoing:?}"),
            preview,
            outgoing.body().to_owned(),
            outgoing.destination().to_owned(),
            format!("{sender:?}"),
            format!("{answer:?}"),
        ] {
            assert!(!printed.contains(KEY), "{kind:?}: {printed}");
        }
    }
}

#[tokio::test]
async fn provider_errors_become_codes() {
    let cases = [
        (
            json(
                401,
                r#"{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}"#,
            ),
            AiErrorCode::Unauthorized,
        ),
        (
            json(403, r#"{"error":{"message":"forbidden"}}"#),
            AiErrorCode::Unauthorized,
        ),
        (
            json(404, r#"{"error":{"message":"model not found"}}"#),
            AiErrorCode::Rejected,
        ),
        (json(400, r#"{"error":{"message":"bad"}}"#), AiErrorCode::Rejected),
        (json(413, ""), AiErrorCode::Rejected),
        (json(500, ""), AiErrorCode::Unavailable),
        (
            json(
                529,
                r#"{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#,
            ),
            AiErrorCode::Unavailable,
        ),
        (json(200, "not json"), AiErrorCode::InvalidResponse),
        (
            json(200, r#"{"content":[],"stop_reason":"end_turn"}"#),
            AiErrorCode::InvalidResponse,
        ),
    ];
    for (reply, code) in cases {
        let status = reply.status;
        let (port, _) = serve(reply).await;
        let error = sender().send(&outgoing(Kind::Anthropic, port, true)).await.unwrap_err();
        assert_eq!((error.code, error.status), (code, Some(status)), "{status}");
        assert!(!format!("{error:?} {error}").contains(KEY));
    }
}

#[tokio::test]
async fn a_rate_limit_keeps_the_time_to_wait() {
    let mut reply = json(
        429,
        r#"{"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}"#,
    );
    reply.headers.push(("Retry-After", "30".into()));
    let (port, _) = serve(reply).await;
    let error = sender()
        .send(&outgoing(Kind::OpenaiCompatible, port, true))
        .await
        .unwrap_err();
    assert_eq!(
        (error.code, error.status, error.retry_after_seconds),
        (AiErrorCode::RateLimited, Some(429), Some(30))
    );
}

#[tokio::test]
async fn a_redirect_is_never_followed() {
    let (elsewhere, elsewhere_seen) = serve(json(200, ANTHROPIC_ANSWER)).await;
    let mut reply = json(307, "");
    reply
        .headers
        .push(("Location", format!("http://127.0.0.1:{elsewhere}/v1/messages")));
    let (port, seen) = serve(reply).await;
    let error = sender().send(&outgoing(Kind::Anthropic, port, true)).await.unwrap_err();
    assert_eq!((error.code, error.status), (AiErrorCode::Unavailable, Some(307)));
    assert_eq!(seen.lock().unwrap().len(), 1);
    assert!(
        elsewhere_seen.lock().unwrap().is_empty(),
        "the key and figures went nowhere else"
    );
}

#[tokio::test]
async fn a_slow_provider_times_out() {
    let mut reply = json(200, ANTHROPIC_ANSWER);
    reply.delay = Some(Duration::from_secs(3));
    let (port, _) = serve(reply).await;
    let error = sender_with(Duration::from_millis(300))
        .send(&outgoing(Kind::Anthropic, port, true))
        .await
        .unwrap_err();
    assert_eq!((error.code, error.status), (AiErrorCode::Timeout, None));
}

#[tokio::test]
async fn an_answer_larger_than_the_cap_is_refused() {
    for declared in [true, false] {
        let (port, _) = serve(Reply {
            status: 200,
            headers: vec![("Content-Type", "application/json".into())],
            body: Body::Large {
                bytes: omnie_ai::MAX_RESPONSE_BYTES + 1,
                declared,
            },
            delay: None,
        })
        .await;
        let error = sender()
            .send(&outgoing(Kind::OpenaiCompatible, port, true))
            .await
            .unwrap_err();
        assert_eq!(error.code, AiErrorCode::InvalidResponse, "declared: {declared}");
    }
}

#[tokio::test]
async fn no_server_is_unavailable() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let error = sender()
        .send(&outgoing(Kind::OpenaiCompatible, port, false))
        .await
        .unwrap_err();
    assert_eq!((error.code, error.status), (AiErrorCode::Unavailable, None));
}

#[tokio::test]
async fn a_key_missing_from_the_keychain_sends_nothing() {
    let (port, seen) = serve(json(200, ANTHROPIC_ANSWER)).await;
    let empty = Sender::new(Arc::new(MemoryKeyStore::new()), SenderOptions::default()).unwrap();
    let error = empty.send(&outgoing(Kind::Anthropic, port, true)).await.unwrap_err();
    assert_eq!(error.code, AiErrorCode::KeyUnavailable);
    assert!(seen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn localhost_reaches_this_machine() {
    let (port, seen) = serve(json(200, CHAT_ANSWER)).await;
    let provider = provider(Kind::OpenaiCompatible, &format!("http://localhost:{port}/v1"), false);
    let outgoing = prepare(
        &provider,
        &Consents::none(),
        &Question::parse("Which projects are over budget?").unwrap(),
        Currency::Dkk,
        &rows(),
    )
    .unwrap();
    assert_eq!(
        outgoing.destination(),
        format!("http://localhost:{port}/v1/chat/completions")
    );
    sender().send(&outgoing).await.unwrap();
    assert_eq!(seen.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn declined_and_truncated_answers_say_so() {
    let (port, _) = serve(json(
        200,
        r#"{"content":[],"stop_reason":"refusal","stop_details":{"type":"refusal","category":null,"explanation":null}}"#,
    ))
    .await;
    let answer = sender().send(&outgoing(Kind::Anthropic, port, true)).await.unwrap();
    assert_eq!((answer.text.as_str(), answer.stop), ("", Stop::Declined));

    let (port, _) = serve(json(
        200,
        r#"{"choices":[{"index":0,"message":{"role":"assistant","content":"900000 DKK is"},"finish_reason":"length"}]}"#,
    ))
    .await;
    let answer = sender()
        .send(&outgoing(Kind::OpenaiCompatible, port, true))
        .await
        .unwrap();
    assert_eq!(answer.stop, Stop::Truncated);
}
