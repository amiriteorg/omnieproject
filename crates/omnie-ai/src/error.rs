//! Errors as codes, never sentences: the app turns a code into Danish or English text.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum AiErrorCode {
    /// The provider refused the key (HTTP 401 or 403).
    Unauthorized,
    /// The provider asks to wait (HTTP 429). `retry_after_seconds` says how long, when it said.
    RateLimited,
    /// The provider couldn't be reached, failed (HTTP 5xx, Anthropic's 529), or redirected.
    Unavailable,
    /// The provider answered something that isn't an answer: another shape, or larger than the cap.
    InvalidResponse,
    /// No answer within the time allowed.
    Timeout,
    /// Not sent: the policy doesn't allow it, such as a provider on the internet without the
    /// organization's consent.
    RefusedByPolicy,
    /// Not answered as asked: the provider refused the request itself (HTTP 400, 402, 404, 413 or 422,
    /// such as an unknown model or a question too large for it), or it was too large to send.
    Rejected,
    /// The provider's key couldn't be read from the keychain: none is stored, or the keychain refused.
    KeyUnavailable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(rename_all = "camelCase")]
#[error("AI provider: {code:?} (HTTP status {status:?})")]
pub struct AiError {
    pub code: AiErrorCode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_seconds: Option<u64>,
}

impl AiError {
    pub(crate) fn new(code: AiErrorCode) -> AiError {
        AiError {
            code,
            status: None,
            retry_after_seconds: None,
        }
    }

    pub(crate) fn with_status(code: AiErrorCode, status: u16) -> AiError {
        AiError {
            code,
            status: Some(status),
            retry_after_seconds: None,
        }
    }
}
