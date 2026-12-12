//! Sends an [`Outgoing`] and reads the answer: one non-streaming call per question.
//!
//! - Anthropic: `POST {base}/v1/messages` with `x-api-key` and `anthropic-version: 2026-10-21`.
//! - OpenAI-compatible: `POST {base}/chat/completions` with `Authorization: Bearer <key>` when there is a key.
//!
//! The key is read from the keychain just before the call, goes into its header marked sensitive, and is
//! never part of the body, the URL, an error or `Debug` output. Redirects are refused, because following one
//! would send the key and the figures somewhere else. Every call has a time limit and a cap on the answer's
//! size.

use std::fmt;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue, RETRY_AFTER, USER_AGENT};
use serde::{Deserialize, Serialize};

use crate::error::{AiError, AiErrorCode};
use crate::keys::{ApiKey, KeyStore};
use crate::outgoing::Outgoing;
use crate::provider::{Kind, Location};

/// The Anthropic API version every request names (Claude API, version 2026-10-21).
pub const ANTHROPIC_VERSION: &str = "2026-10-21";
/// An answer larger than this is refused rather than read into memory. An answer of 8,192 tokens is well
/// under 100 KB.
pub const MAX_RESPONSE_BYTES: usize = 1024 * 1024;
/// How long a call may take, including reading the answer. A model on this machine can be slow.
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(180);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// Why the answer stopped where it did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Stop {
    /// The model finished.
    Complete,
    /// The answer reached its length limit and is cut off.
    Truncated,
    /// The model or the provider's filter declined to answer.
    Declined,
    /// Anything else the provider reported.
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub text: String,
    pub stop: Stop,
}

#[derive(Debug, Clone, Default)]
pub struct SenderOptions {
    /// Default [`DEFAULT_TIMEOUT`].
    pub timeout: Option<Duration>,
}

/// The HTTP client couldn't start.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("the HTTP client couldn't start")]
pub struct SenderError;

/// Sends questions. It holds two HTTP clients: one for this machine, which never uses a proxy and resolves
/// `localhost` to the loopback addresses only, and one for the internet, which speaks https only.
pub struct Sender {
    this_machine: reqwest::Client,
    internet: reqwest::Client,
    keys: Arc<dyn KeyStore>,
}

impl fmt::Debug for Sender {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Sender").finish_non_exhaustive()
    }
}

impl Sender {
    pub fn new(keys: Arc<dyn KeyStore>, options: SenderOptions) -> Result<Sender, SenderError> {
        let timeout = options.timeout.unwrap_or(DEFAULT_TIMEOUT);
        let base = || {
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(timeout)
                .connect_timeout(CONNECT_TIMEOUT)
        };
        let loopback = [
            SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0),
            SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), 0),
        ];
        let this_machine = base()
            .no_proxy()
            .resolve_to_addrs("localhost", &loopback)
            .build()
            .map_err(|_| SenderError)?;
        let internet = base().https_only(true).build().map_err(|_| SenderError)?;
        Ok(Sender {
            this_machine,
            internet,
            keys,
        })
    }

    /// Sends exactly `outgoing`'s body to its destination, and nothing else.
    pub async fn send(&self, outgoing: &Outgoing) -> Result<Answer, AiError> {
        let key = match outgoing.provider().key() {
            Some(key_ref) => {
                // The keychain blocks, and may wait for the person: keep it off the async workers.
                let keys = Arc::clone(&self.keys);
                let key_ref = key_ref.clone();
                let key = tokio::task::spawn_blocking(move || keys.get(&key_ref))
                    .await
                    .map_err(|_| AiError::new(AiErrorCode::KeyUnavailable))?
                    .map_err(|_| AiError::new(AiErrorCode::KeyUnavailable))?;
                Some(key)
            }
            None => None,
        };
        let headers = headers(outgoing, key.as_ref())?;
        drop(key);
        let client = match outgoing.location() {
            Location::ThisMachine => &self.this_machine,
            Location::Internet => &self.internet,
        };
        let response = client
            .post(outgoing.destination())
            .headers(headers)
            .body(outgoing.body().to_owned())
            .send()
            .await
            .map_err(transport)?;
        let status = response.status().as_u16();
        if status != 200 {
            return Err(status_error(status, retry_after(response.headers())));
        }
        let body = read_body(response).await.map_err(|code| AiError {
            code,
            status: (code != AiErrorCode::Timeout).then_some(200),
            retry_after_seconds: None,
        })?;
        let answer = match outgoing.provider().kind() {
            Kind::Anthropic => anthropic_answer(&body),
            Kind::OpenaiCompatible => chat_completions_answer(&body),
        };
        answer.ok_or_else(|| AiError::with_status(AiErrorCode::InvalidResponse, 200))
    }
}

fn headers(outgoing: &Outgoing, key: Option<&ApiKey>) -> Result<HeaderMap, AiError> {
    let mut headers = HeaderMap::new();
    for (name, value) in outgoing.headers() {
        headers.insert(HeaderName::from_static(name), HeaderValue::from_static(value));
    }
    headers.insert(
        USER_AGENT,
        HeaderValue::from_static(concat!("omnie-project/", env!("CARGO_PKG_VERSION"))),
    );
    if let (Some(key), Some(name)) = (key, outgoing.key_header()) {
        let value = match outgoing.provider().kind() {
            Kind::Anthropic => HeaderValue::from_str(key.expose()),
            Kind::OpenaiCompatible => HeaderValue::from_str(&format!("Bearer {}", key.expose())),
        };
        let mut value = value.map_err(|_| AiError::new(AiErrorCode::KeyUnavailable))?;
        value.set_sensitive(true);
        headers.insert(HeaderName::from_static(name), value);
    }
    Ok(headers)
}

fn transport(error: reqwest::Error) -> AiError {
    AiError::new(if error.is_timeout() {
        AiErrorCode::Timeout
    } else {
        AiErrorCode::Unavailable
    })
}

fn retry_after(headers: &HeaderMap) -> Option<u64> {
    headers.get(RETRY_AFTER)?.to_str().ok()?.trim().parse::<u64>().ok()
}

/// A status other than 200, as a code. The body is not read: its message is the provider's sentence.
fn status_error(status: u16, retry_after_seconds: Option<u64>) -> AiError {
    let code = match status {
        401 | 403 => AiErrorCode::Unauthorized,
        429 => AiErrorCode::RateLimited,
        408 => AiErrorCode::Timeout,
        400 | 402 | 404 | 413 | 422 => AiErrorCode::Rejected,
        300..=399 | 500..=599 => AiErrorCode::Unavailable,
        _ => AiErrorCode::InvalidResponse,
    };
    AiError {
        code,
        status: Some(status),
        retry_after_seconds: matches!(code, AiErrorCode::RateLimited | AiErrorCode::Unavailable)
            .then_some(retry_after_seconds)
            .flatten(),
    }
}

/// Reads the body, refusing one that grows past [`MAX_RESPONSE_BYTES`].
async fn read_body(mut response: reqwest::Response) -> Result<Vec<u8>, AiErrorCode> {
    if response.content_length().is_some_and(|n| n > MAX_RESPONSE_BYTES as u64) {
        return Err(AiErrorCode::InvalidResponse);
    }
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if body.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
                    return Err(AiErrorCode::InvalidResponse);
                }
                body.extend_from_slice(&chunk);
            }
            Ok(None) => return Ok(body),
            Err(error) if error.is_timeout() => return Err(AiErrorCode::Timeout),
            Err(_) => return Err(AiErrorCode::InvalidResponse),
        }
    }
}

fn answer(text: String, stop: Stop) -> Option<Answer> {
    // A finished answer with no text isn't an answer.
    (stop != Stop::Complete || !text.trim().is_empty()).then_some(Answer { text, stop })
}

/// Anthropic Messages: the text blocks of `content`, in order. Thinking blocks are skipped.
fn anthropic_answer(body: &[u8]) -> Option<Answer> {
    #[derive(Deserialize)]
    struct Block {
        #[serde(rename = "type")]
        kind: String,
        text: Option<String>,
    }
    #[derive(Deserialize)]
    struct Response {
        content: Vec<Block>,
        stop_reason: Option<String>,
    }
    let response: Response = serde_json::from_slice(body).ok()?;
    let mut text = String::new();
    for block in response.content.into_iter().filter(|b| b.kind == "text") {
        text.push_str(&block.text?);
    }
    let stop = match response.stop_reason.as_deref() {
        Some("end_turn" | "stop_sequence") => Stop::Complete,
        Some("max_tokens" | "model_context_window_exceeded") => Stop::Truncated,
        Some("refusal") => Stop::Declined,
        _ => Stop::Other,
    };
    answer(text, stop)
}

/// Chat Completions: the first choice's message.
fn chat_completions_answer(body: &[u8]) -> Option<Answer> {
    #[derive(Deserialize)]
    struct Message {
        content: Option<String>,
    }
    #[derive(Deserialize)]
    struct Choice {
        message: Message,
        finish_reason: Option<String>,
    }
    #[derive(Deserialize)]
    struct Response {
        choices: Vec<Choice>,
    }
    let response: Response = serde_json::from_slice(body).ok()?;
    let choice = response.choices.into_iter().next()?;
    let stop = match choice.finish_reason.as_deref() {
        Some("stop") => Stop::Complete,
        Some("length") => Stop::Truncated,
        Some("content_filter") => Stop::Declined,
        _ => Stop::Other,
    };
    answer(choice.message.content.unwrap_or_default(), stop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn statuses_become_codes() {
        let code = |status| status_error(status, Some(7)).code;
        assert_eq!(code(401), AiErrorCode::Unauthorized);
        assert_eq!(code(403), AiErrorCode::Unauthorized);
        assert_eq!(code(429), AiErrorCode::RateLimited);
        assert_eq!(code(408), AiErrorCode::Timeout);
        for rejected in [400, 402, 404, 413, 422] {
            assert_eq!(code(rejected), AiErrorCode::Rejected, "{rejected}");
        }
        for unavailable in [301, 302, 307, 500, 502, 503, 504, 529] {
            assert_eq!(code(unavailable), AiErrorCode::Unavailable, "{unavailable}");
        }
        for odd in [201, 204, 418, 451] {
            assert_eq!(code(odd), AiErrorCode::InvalidResponse, "{odd}");
        }
        assert_eq!(status_error(429, Some(7)).retry_after_seconds, Some(7));
        assert_eq!(status_error(401, Some(7)).retry_after_seconds, None);
    }

    #[test]
    fn anthropic_answers_keep_text_and_skip_thinking() {
        let body = br#"{"id":"msg_1","type":"message","role":"assistant","model":"m","content":[{"type":"thinking","thinking":"","signature":"s"},{"type":"text","text":"Projekt 12 "},{"type":"text","text":"er over budget."}],"stop_reason":"end_turn","usage":{"input_tokens":1,"output_tokens":1}}"#;
        assert_eq!(
            anthropic_answer(body),
            Some(Answer {
                text: "Projekt 12 er over budget.".into(),
                stop: Stop::Complete
            })
        );
        let refused = br#"{"content":[],"stop_reason":"refusal","stop_details":{"type":"refusal","category":null}}"#;
        assert_eq!(anthropic_answer(refused).map(|a| a.stop), Some(Stop::Declined));
        let cut = br#"{"content":[{"type":"text","text":"Projekt"}],"stop_reason":"max_tokens"}"#;
        assert_eq!(anthropic_answer(cut).map(|a| a.stop), Some(Stop::Truncated));
        for bad in [
            &br#"{"content":[],"stop_reason":"end_turn"}"#[..],
            br#"{"content":[{"type":"text"}],"stop_reason":"end_turn"}"#,
            br#"{"content":"text","stop_reason":"end_turn"}"#,
            br#"{"stop_reason":"end_turn"}"#,
            b"not json",
        ] {
            assert_eq!(anthropic_answer(bad), None, "{}", String::from_utf8_lossy(bad));
        }
    }

    #[test]
    fn chat_completions_answers_take_the_first_choice() {
        let body = br#"{"id":"c","object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":"Two projects."},"finish_reason":"stop"}]}"#;
        assert_eq!(
            chat_completions_answer(body),
            Some(Answer {
                text: "Two projects.".into(),
                stop: Stop::Complete
            })
        );
        let filtered = br#"{"choices":[{"message":{"content":null},"finish_reason":"content_filter"}]}"#;
        assert_eq!(chat_completions_answer(filtered).map(|a| a.stop), Some(Stop::Declined));
        let cut = br#"{"choices":[{"message":{"content":"Two"},"finish_reason":"length"}]}"#;
        assert_eq!(chat_completions_answer(cut).map(|a| a.stop), Some(Stop::Truncated));
        for bad in [
            &br#"{"choices":[]}"#[..],
            br#"{"choices":[{"message":{"content":""},"finish_reason":"stop"}]}"#,
            br#"{"choices":[{"finish_reason":"stop"}]}"#,
            br#"{"error":{"message":"m"}}"#,
        ] {
            assert_eq!(chat_completions_answer(bad), None, "{}", String::from_utf8_lossy(bad));
        }
    }
}
