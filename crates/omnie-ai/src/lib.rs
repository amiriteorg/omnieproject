//! Omnie Project's AI model providers and agents (ADR-0008 decision 8, AI-001).
//!
//! - AI is off by default and never required. It never approves anything (FIN-014) and never computes an
//!   authoritative figure: it answers from the same read model the screens use.
//! - A question goes through three steps, and the person sees the second before the third:
//!   1. [`Provider::new`] checks the provider's settings and finds where it runs.
//!   2. [`prepare`] applies the disclosure policy ([`policy`]) and builds the exact request, an [`Outgoing`].
//!   3. [`Sender::send`] sends that request and nothing else.
//! - Keys live in the operating system's keychain ([`Keychain`]).
//! - Other agents read through an MCP server on stdio ([`mcp::serve_stdio`]), under the rules for a
//!   provider on the internet.
//!
//! Errors are codes, never sentences: the app shows them in Danish or English.

mod error;
pub mod keys;
pub mod mcp;
mod outgoing;
pub mod policy;
mod provider;
mod send;

pub use error::{AiError, AiErrorCode};
pub use keys::{ApiKey, KEYCHAIN_SERVICE, KeyError, KeyRef, KeyStore, Keychain, MemoryKeyStore};
pub use outgoing::{
    ANTHROPIC_MAX_TOKENS, MAX_QUESTION_CHARS, MAX_REQUEST_BYTES, Outgoing, Question, QuestionError, SYSTEM_PROMPT,
    prepare,
};
pub use policy::{Consent, Consents, ECONOMIC_DATA_MAY_LEAVE_THE_MACHINE, ECONOMIC_DATA_TO_AI};
pub use provider::{ConfigError, Kind, Location, Provider, ProviderConfig, ProviderId};
pub use send::{
    ANTHROPIC_VERSION, Answer, DEFAULT_TIMEOUT, MAX_RESPONSE_BYTES, Sender, SenderError, SenderOptions, Stop,
};
