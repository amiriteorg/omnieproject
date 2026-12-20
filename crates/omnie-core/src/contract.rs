//! Omnie Connect API v1, contract 1.2.0, in Rust (ADR-0008 decision 4).
//!
//! The source of truth is the zod contract vendored at `packages/connect-client/src/contract.ts`. These
//! types accept exactly what it accepts. `tests/contract-cases.json`, written by zod
//! (`scripts/contract-cases.ts`), is replayed against them, and CI fails if it is out of date.
//!
//! Read contract JSON with [`crate::strict`], not with `serde_json` directly: serde's derived types also
//! accept a struct written as an array and an enum value written as a map, which zod refuses. Don't use
//! `#[serde(flatten)]`, `untagged` or internally tagged enums here: they go through `deserialize_any`,
//! which lets those shapes back in. The few JSON texts Rust refuses and zod reads are listed in `strict`.
//!
//! As in zod:
//! - Unknown fields are ignored, because v1 may add optional fields.
//! - A field marked nullable must be present, and may be `null`.
//! - An optional field may be absent, but never `null`.
//! - Lengths count Unicode code points.

use std::fmt;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::amount::Amount;
use crate::time::{BusinessDate, Timestamp};

pub const CONTRACT_VERSION: &str = "1.4.0";

/// The largest integer a JSON number carries exactly in JavaScript, and so the largest zod's `int()` takes.
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{0}")]
pub struct ContractError(&'static str);

/// An identifier: 1 to 64 of `A–Z a–z 0–9 _ -`. Safe as a URL path segment.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Id(String);

pub fn is_id(text: &str) -> bool {
    (1..=64).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

impl Id {
    pub fn parse(text: &str) -> Result<Id, ContractError> {
        if is_id(text) {
            Ok(Id(text.to_owned()))
        } else {
            Err(ContractError("not an identifier"))
        }
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Text of `MIN` to `MAX` Unicode code points.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Text<const MIN: usize, const MAX: usize>(String);

impl<const MIN: usize, const MAX: usize> Text<MIN, MAX> {
    pub fn parse(text: &str) -> Result<Self, ContractError> {
        let length = text.chars().count();
        if (MIN..=MAX).contains(&length) {
            Ok(Text(text.to_owned()))
        } else {
            Err(ContractError("text of the wrong length"))
        }
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// An open value: lower-case letters, digits and hyphens, starting with a letter or digit, at most 40.
fn is_open_value(text: &str) -> bool {
    let mut bytes = text.bytes();
    matches!(bytes.next(), Some(b) if b.is_ascii_lowercase() || b.is_ascii_digit())
        && text.len() <= 40
        && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

macro_rules! open_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident = $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Clone, PartialEq, Eq, Hash)]
        pub enum $name {
            $($variant,)+
            /// A value this client doesn't know. It means "unsupported", never "invalid" (contract rule).
            Other(String),
        }
        impl $name {
            pub fn parse(text: &str) -> Result<Self, ContractError> {
                match text {
                    $($text => Ok($name::$variant),)+
                    other if is_open_value(other) => Ok($name::Other(other.to_owned())),
                    _ => Err(ContractError(concat!("not a ", stringify!($name)))),
                }
            }
            pub fn as_str(&self) -> &str {
                match self {
                    $($name::$variant => $text,)+
                    $name::Other(other) => other,
                }
            }
        }
    };
}

open_enum!(
    /// Where a connection reads from.
    Provider { Economic = "e-conomic" }
);
open_enum!(
    /// What a connection can answer.
    Capability {
        Projects = "projects",
        ProjectToDate = "project-to-date",
        ProjectCostTotals = "project-cost-totals",
        ProjectInvoiced = "project-invoiced",
        ProjectEntries = "project-entries",
        ProjectInvoices = "project-invoices",
    }
);

/// A lowercase SHA-256 in hex.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct Sha256Hex(String);

impl Sha256Hex {
    pub fn parse(text: &str) -> Result<Self, ContractError> {
        if text.len() == 64 && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            Ok(Sha256Hex(text.to_owned()))
        } else {
            Err(ContractError("not a SHA-256"))
        }
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// A whole number from 0 to 2⁵³ − 1, zod's `int().nonnegative()`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct Count(u64);

impl Count {
    pub fn get(self) -> u64 {
        self.0
    }
}

impl<'de> Deserialize<'de> for Count {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = u64::deserialize(deserializer)?;
        if value <= MAX_SAFE_INTEGER {
            Ok(Count(value))
        } else {
            Err(serde::de::Error::custom("number too large"))
        }
    }
}

/// A whole number from 1 to 2⁵³ − 1, zod's `int().positive()`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct PositiveCount(u64);

impl PositiveCount {
    pub fn get(self) -> u64 {
        self.0
    }
}

impl<'de> Deserialize<'de> for PositiveCount {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = u64::deserialize(deserializer)?;
        if (1..=MAX_SAFE_INTEGER).contains(&value) {
            Ok(PositiveCount(value))
        } else {
            Err(serde::de::Error::custom("not a positive whole number"))
        }
    }
}

macro_rules! string_form {
    ($type:ty) => {
        impl fmt::Display for $type {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(self.as_str())
            }
        }
        impl fmt::Debug for $type {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                fmt::Debug::fmt(self.as_str(), f)
            }
        }
        impl Serialize for $type {
            fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
                serializer.serialize_str(self.as_str())
            }
        }
        impl<'de> Deserialize<'de> for $type {
            fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
                let text = String::deserialize(deserializer)?;
                <$type>::parse(&text).map_err(serde::de::Error::custom)
            }
        }
    };
}
string_form!(Id);
string_form!(Provider);
string_form!(Capability);
string_form!(Sha256Hex);

impl<const MIN: usize, const MAX: usize> fmt::Display for Text<MIN, MAX> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}
impl<const MIN: usize, const MAX: usize> fmt::Debug for Text<MIN, MAX> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(self.as_str(), f)
    }
}
impl<const MIN: usize, const MAX: usize> Serialize for Text<MIN, MAX> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}
impl<'de, const MIN: usize, const MAX: usize> Deserialize<'de> for Text<MIN, MAX> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        Text::parse(&text).map_err(serde::de::Error::custom)
    }
}

/// A nullable field: it must be present, and may be `null`.
fn nullable<'de, D: Deserializer<'de>, T: Deserialize<'de>>(deserializer: D) -> Result<Option<T>, D::Error> {
    Option::<T>::deserialize(deserializer)
}

/// An optional field: it may be absent (`#[serde(default)]`), but if present it is never `null`.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(deserializer: D) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

/// Bounded lists, like zod's `array().max(n)`.
fn at_most<'de, D: Deserializer<'de>, T: Deserialize<'de>, const MAX: usize>(
    deserializer: D,
) -> Result<Vec<T>, D::Error> {
    let items = Vec::<T>::deserialize(deserializer)?;
    if items.len() <= MAX {
        Ok(items)
    } else {
        Err(serde::de::Error::custom("too many items"))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Currency {
    #[serde(rename = "DKK")]
    Dkk,
    #[serde(rename = "EUR")]
    Eur,
    #[serde(rename = "SEK")]
    Sek,
    #[serde(rename = "NOK")]
    Nok,
}

/// Every figure endpoint answers excluding VAT.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Vat {
    #[serde(rename = "excl")]
    Excl,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionStatus {
    Active,
    NeedsReconnect,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub id: Id,
    pub provider: Provider,
    /// The company's name in the source.
    pub display_name: Text<1, 200>,
    pub status: ConnectionStatus,
    pub capabilities: Vec<Capability>,
    /// The source's base currency.
    pub currency: Currency,
    pub connected_at: Timestamp,
    #[serde(deserialize_with = "nullable")]
    pub last_successful_read_at: Option<Timestamp>,
}

impl Connection {
    pub fn can(&self, capability: &Capability) -> bool {
        self.capabilities.contains(capability)
    }
}

/// A retrieval time later than this ahead of the local clock would make old figures look fresh.
pub const CLOCK_SKEW_MS: i64 = 5 * 60 * 1000;

/// Whether an answer's retrieval time is too far ahead of the local clock (`now_ms`) to be used: the check both the
/// desktop's client (omnie-connect) and the web build's (omnie-wasm) make before they use an answer.
pub fn retrieved_too_late(retrieved_at: &Timestamp, now_ms: i64) -> bool {
    retrieved_at.unix_ms() > now_ms.saturating_add(CLOCK_SKEW_MS)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConnectionList {
    pub items: Vec<Connection>,
}

/// A project's figures from its start to now, as the source totals them. Excluding VAT, in the
/// list's currency. `None` means the source has nothing recorded; it is never a zero.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectToDate {
    #[serde(deserialize_with = "nullable")]
    pub cost: Option<Amount>,
    #[serde(deserialize_with = "nullable")]
    pub invoiced: Option<Amount>,
    #[serde(deserialize_with = "nullable")]
    pub agreed_price: Option<Amount>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceProject {
    pub source_project_id: Id,
    pub number: Text<1, 64>,
    pub name: Text<0, 300>,
    pub closed: bool,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub to_date: Option<ProjectToDate>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceProjectList {
    pub items: Vec<SourceProject>,
    /// The currency of every `to_date` figure; present whenever an item has one.
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub currency: Option<Currency>,
    pub retrieved_at: Timestamp,
}

/// Inclusive business dates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Period {
    pub from: BusinessDate,
    pub to: BusinessDate,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fingerprint {
    pub entry_count: Count,
    #[serde(deserialize_with = "nullable")]
    pub highest_entry_number: Option<Count>,
    pub sha256: Sha256Hex,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CostTypeTotal {
    #[serde(deserialize_with = "nullable")]
    pub cost_type_number: Option<Text<0, 32>>,
    #[serde(deserialize_with = "nullable")]
    pub cost_type_name: Option<Text<0, 200>>,
    pub amount: Amount,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectCostTotals {
    pub connection_id: Id,
    pub source_project_id: Id,
    pub period: Period,
    pub currency: Currency,
    pub vat: Vat,
    pub lines: Vec<CostTypeTotal>,
    pub total: Amount,
    pub fingerprint: Fingerprint,
    pub retrieved_at: Timestamp,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInvoiced {
    pub connection_id: Id,
    pub source_project_id: Id,
    pub period: Period,
    pub currency: Currency,
    pub vat: Vat,
    pub net_invoiced: Amount,
    pub invoice_count: Count,
    pub retrieved_at: Timestamp,
}

/// One invoice or credit note naming a project (1.4.0): what a payment plan needs to tell an instalment that is paid
/// from one that is open or overdue, and nothing about the customer. Amounts in the connection's currency; a credit
/// note's are negative. Whether it is paid, and whether it is late, is Project's to say from `remainder` and `due_date`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInvoice {
    pub number: Id,
    pub date: BusinessDate,
    #[serde(deserialize_with = "nullable")]
    pub due_date: Option<BusinessDate>,
    pub net_amount: Amount,
    pub gross_amount: Amount,
    pub remainder: Amount,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInvoices {
    pub connection_id: Id,
    pub source_project_id: Id,
    pub period: Period,
    pub currency: Currency,
    #[serde(deserialize_with = "at_most::<_, _, 1000>")]
    pub items: Vec<SourceInvoice>,
    pub retrieved_at: Timestamp,
}

/// An entry behind a total. Its text can hold personal data: shown, never stored (ADR-0002).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceEntry {
    pub entry_number: Count,
    pub date: BusinessDate,
    pub account_number: Count,
    #[serde(deserialize_with = "nullable")]
    pub cost_type_number: Option<Text<0, 32>>,
    pub text: Text<0, 500>,
    pub amount: Amount,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEntries {
    pub connection_id: Id,
    pub source_project_id: Id,
    pub period: Period,
    pub currency: Currency,
    pub vat: Vat,
    #[serde(deserialize_with = "at_most::<_, _, 1000>")]
    pub items: Vec<SourceEntry>,
    #[serde(deserialize_with = "nullable")]
    pub next_cursor: Option<Text<0, 200>>,
    pub retrieved_at: Timestamp,
}

/// The organization's name in Omnie Project, shown to the person who connects (1.3.0): 1 to 200 Unicode code
/// points, as zod counts them, with something besides white space, and none of the characters a name could hide
/// behind ([`is_hidden`]).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct OrganizationName(String);

impl OrganizationName {
    pub fn parse(text: &str) -> Result<OrganizationName, ContractError> {
        let length = text.chars().count();
        if (1..=200).contains(&length) && !text.chars().any(is_hidden) && !text.chars().all(char::is_whitespace) {
            Ok(OrganizationName(text.to_owned()))
        } else {
            Err(ContractError("not an organization name"))
        }
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Control characters, and the invisible or direction-changing ones: soft hyphen, zero-width characters,
/// bidirectional marks, embeddings, overrides and isolates, word joiners and the byte order mark. The contract
/// lists the same ranges.
pub fn is_hidden(c: char) -> bool {
    matches!(c,
        '\u{0}'..='\u{1F}' | '\u{7F}'..='\u{9F}' | '\u{AD}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}'
        | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}')
}

impl Serialize for OrganizationName {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for OrganizationName {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        OrganizationName::parse(&text).map_err(serde::de::Error::custom)
    }
}

/// What Omnie Project sends to start a connection (1.3.0).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectSessionRequest {
    pub organization_name: OrganizationName,
}

/// An address for the person's browser: `http://` or `https://`, then 1 to 500 visible ASCII characters. A
/// connect session's carries the link's secret.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct OpenUrl(String);

impl OpenUrl {
    pub fn parse(text: &str) -> Result<OpenUrl, ContractError> {
        let rest = text.strip_prefix("https://").or_else(|| text.strip_prefix("http://"));
        match rest {
            Some(rest) if (1..=500).contains(&rest.len()) && rest.bytes().all(|b| (b'!'..=b'~').contains(&b)) => {
                Ok(OpenUrl(text.to_owned()))
            }
            _ => Err(ContractError("not an address to open")),
        }
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
}
// The link carries the session's secret, so it never shows in `Debug` output.
impl fmt::Debug for OpenUrl {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("OpenUrl([hidden])")
    }
}

impl Serialize for OpenUrl {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for OpenUrl {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        OpenUrl::parse(&text).map_err(serde::de::Error::custom)
    }
}

/// A connection started from Omnie Project for its organization (1.3.0): open `url` in the person's browser,
/// and ask for its status with `id`, which isn't secret.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectSession {
    pub id: Id,
    pub url: OpenUrl,
    pub expires_at: Timestamp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectSessionState {
    /// Not closed yet, and still open.
    Pending,
    /// Closed with a connection: `connection_id` is the connection it made, unless that has been removed since.
    Connected,
    /// Closed without a connection.
    Expired,
    /// The person connected an agreement the organization can't use (its base currency isn't supported);
    /// Connect told them why.
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectSessionStatus {
    pub status: ConnectSessionState,
    #[serde(deserialize_with = "nullable")]
    pub connection_id: Option<Id>,
    pub expires_at: Timestamp,
}

/// Errors Connect answers with. `SourceUnavailable` and `RateLimited` are temporary; `NeedsReconnect`
/// needs an administrator to reconnect in Connect.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    Unauthorized,
    NotFound,
    BadRequest,
    CapabilityMissing,
    NeedsReconnect,
    SourceUnavailable,
    RateLimited,
    Internal,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorDetail {
    pub code: ErrorCode,
    pub message: Text<0, 500>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub retry_after_seconds: Option<PositiveCount>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ErrorBody {
    pub error: ErrorDetail,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn open_values_accept_the_unknown_but_not_the_malformed() {
        assert_eq!(Capability::parse("project-to-date").unwrap(), Capability::ProjectToDate);
        assert_eq!(
            Capability::parse("project-budget").unwrap(),
            Capability::Other("project-budget".into())
        );
        for bad in ["", "-x", "Project", "a_b", "x".repeat(41).as_str()] {
            assert!(Capability::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn nullable_must_be_present_and_optional_must_not_be_null() {
        let base = json!({ "cost": "1", "invoiced": null, "agreedPrice": null });
        assert!(serde_json::from_value::<ProjectToDate>(base).is_ok());
        assert!(serde_json::from_value::<ProjectToDate>(json!({ "cost": "1", "invoiced": null })).is_err());

        let project = json!({ "sourceProjectId": "1", "number": "1", "name": "", "closed": false });
        assert!(serde_json::from_value::<SourceProject>(project.clone()).is_ok());
        let mut with_null = project;
        with_null["toDate"] = serde_json::Value::Null;
        assert!(serde_json::from_value::<SourceProject>(with_null).is_err());
    }

    #[test]
    fn lengths_count_code_points() {
        assert!(Text::<0, 5>::parse("👨‍👩‍👧").is_ok());
        assert!(Text::<0, 4>::parse("👨‍👩‍👧").is_err());
        assert!(Text::<1, 3>::parse("").is_err());
    }
}
