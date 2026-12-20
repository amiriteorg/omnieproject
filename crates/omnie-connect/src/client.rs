//! A typed client for the Omnie Connect API v1, the Rust twin of `packages/connect-client`.
//!
//! Before Project uses a response, it is checked twice:
//! - against the contract;
//! - for a figure response, against the request it answers: the same connection, project and period.
//!
//! Anything that doesn't fit is an error, never a guess. Every call returns its error as a value, so a
//! caller can't forget that a source can be unavailable (ADR-0002).

use std::fmt;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use omnie_core::contract::{
    ConnectSession, ConnectSessionRequest, ConnectSessionStatus, ConnectionList, ErrorBody, ErrorCode, Id,
    OrganizationName, Period, ProjectCostTotals, ProjectEntries, ProjectInvoiced, ProjectInvoices, SourceProjectList,
    is_id,
};
use omnie_core::time::{BusinessDate, Timestamp};
use reqwest::header::{ACCEPT, AUTHORIZATION, HeaderMap, HeaderValue, USER_AGENT};
use serde::Serialize;
use serde::de::DeserializeOwned;

/// A response body larger than this is refused rather than read into memory. The largest real answer is
/// a page of 1,000 entries, well under 1 MB; parsing a body costs several times its size.
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(10);

/// Why a call failed: Connect's own error codes, plus what can go wrong on the way.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectErrorCode {
    Unauthorized,
    NotFound,
    BadRequest,
    CapabilityMissing,
    NeedsReconnect,
    SourceUnavailable,
    RateLimited,
    Internal,
    /// Connect answered something the contract doesn't allow, or a figure for another question.
    InvalidResponse,
    Network,
    Timeout,
    /// The request was refused before it was sent: an identifier or period the contract doesn't allow.
    InvalidRequest,
}

impl From<ErrorCode> for ConnectErrorCode {
    fn from(code: ErrorCode) -> Self {
        match code {
            ErrorCode::Unauthorized => ConnectErrorCode::Unauthorized,
            ErrorCode::NotFound => ConnectErrorCode::NotFound,
            ErrorCode::BadRequest => ConnectErrorCode::BadRequest,
            ErrorCode::CapabilityMissing => ConnectErrorCode::CapabilityMissing,
            ErrorCode::NeedsReconnect => ConnectErrorCode::NeedsReconnect,
            ErrorCode::SourceUnavailable => ConnectErrorCode::SourceUnavailable,
            ErrorCode::RateLimited => ConnectErrorCode::RateLimited,
            ErrorCode::Internal => ConnectErrorCode::Internal,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, thiserror::Error)]
#[serde(rename_all = "camelCase")]
#[error("Omnie Connect: {code:?} (HTTP status {status:?})")]
pub struct ConnectError {
    pub code: ConnectErrorCode,
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_seconds: Option<u64>,
}

impl ConnectError {
    fn new(code: ConnectErrorCode, status: Option<u16>) -> Self {
        ConnectError {
            code,
            status,
            retry_after_seconds: None,
        }
    }
}

pub type ConnectResult<T> = Result<T, ConnectError>;

/// Why a client couldn't be made. Says which setting is wrong, never its value.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ClientConfigError {
    #[error("the Connect URL must be https, or http on localhost")]
    BaseUrl,
    #[error("the organization ID must be a lower-case UUID")]
    OrganizationId,
    #[error("the Connect token is empty or can't be sent in a header")]
    Token,
    #[error("the HTTP client couldn't start")]
    Http,
}

/// Milliseconds since 1970, from whichever clock the caller trusts.
pub type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;

pub struct ConnectOptions {
    /// `https://…`, or `http://127.0.0.1` or `http://localhost` for development and tests.
    pub base_url: String,
    pub token: String,
    pub organization_id: String,
    /// How long a call may take, including reading the body. Default 10 s.
    pub timeout: Option<Duration>,
    pub clock: Option<Clock>,
}

impl fmt::Debug for ConnectOptions {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ConnectOptions")
            .field("base_url", &self.base_url)
            .field("token", &"[hidden]")
            .field("organization_id", &self.organization_id)
            .field("timeout", &self.timeout)
            .finish_non_exhaustive()
    }
}

fn system_clock() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|elapsed| i64::try_from(elapsed.as_millis()).ok())
        .unwrap_or(0)
}

fn is_port(text: &str) -> bool {
    (1..=5).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit())
}

/// The same rule as the TypeScript client: `https://host[:port][/path]`, or plain http to the local
/// machine only. Nothing else (no user info, query, fragment or other scheme) gets the token.
pub(crate) fn valid_base_url(base: &str) -> bool {
    let (rest, local_only) = if let Some(rest) = base.strip_prefix("https://") {
        (rest, false)
    } else if let Some(rest) = base.strip_prefix("http://") {
        (rest, true)
    } else {
        return false;
    };
    let (authority, path) = match rest.find('/') {
        Some(at) => rest.split_at(at),
        None => (rest, ""),
    };
    let (host, port) = match authority.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (authority, None),
    };
    let host_ok = if local_only {
        host == "127.0.0.1" || host == "localhost"
    } else {
        !host.is_empty()
            && host
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-')
    };
    let path_ok = path.bytes().all(|b| b.is_ascii_alphanumeric() || b"._~/-".contains(&b));
    host_ok && port.is_none_or(is_port) && path_ok
}

fn is_uuid(text: &str) -> bool {
    let groups: Vec<&str> = text.split('-').collect();
    groups.iter().map(|g| g.len()).eq([8, 4, 4, 4, 12])
        && groups
            .iter()
            .all(|g| g.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

/// encodeURIComponent: everything but `A–Z a–z 0–9 - _ . ! ~ * ' ( )` is percent-encoded as UTF-8.
fn encode_component(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(char::from(byte));
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// A period to ask for: inclusive business dates, from no later than to.
fn period(from: &str, to: &str) -> ConnectResult<Period> {
    match (BusinessDate::parse(from), BusinessDate::parse(to)) {
        (Ok(from), Ok(to)) if from <= to => Ok(Period { from, to }),
        _ => Err(ConnectError::new(ConnectErrorCode::InvalidRequest, None)),
    }
}

trait Retrieved {
    fn retrieved_at(&self) -> Option<&Timestamp>;
}
impl Retrieved for ConnectionList {
    fn retrieved_at(&self) -> Option<&Timestamp> {
        None
    }
}
macro_rules! retrieved {
    ($($type:ty),+) => {$(
        impl Retrieved for $type {
            fn retrieved_at(&self) -> Option<&Timestamp> {
                Some(&self.retrieved_at)
            }
        }
    )+};
}
retrieved!(
    SourceProjectList,
    ProjectCostTotals,
    ProjectInvoiced,
    ProjectInvoices,
    ProjectEntries
);
macro_rules! not_retrieved {
    ($($type:ty),+) => {$(
        impl Retrieved for $type {
            fn retrieved_at(&self) -> Option<&Timestamp> {
                None
            }
        }
    )+};
}
not_retrieved!(ConnectSession, ConnectSessionStatus);

pub struct ConnectClient {
    base: String,
    headers: HeaderMap,
    http: reqwest::Client,
    clock: Clock,
}

impl fmt::Debug for ConnectClient {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ConnectClient")
            .field("base", &self.base)
            .finish_non_exhaustive()
    }
}

impl ConnectClient {
    /// Whether a connect link Connect handed back points at Connect itself: this client's own scheme, host
    /// and port, with no user info. The link carries a single-use secret, so the app opens nothing else, even
    /// a link the contract allows. The link must read exactly as the parser understood it, so the string that
    /// is opened is the string that was checked: a link another parser might read differently (a backslash,
    /// an upper-case host, a default port written out) is refused rather than normalised.
    pub fn is_own_link(&self, link: &str) -> bool {
        let (Ok(base), Ok(parsed)) = (reqwest::Url::parse(&self.base), reqwest::Url::parse(link)) else {
            return false;
        };
        parsed.as_str() == link
            && parsed.origin() == base.origin()
            && parsed.username().is_empty()
            && parsed.password().is_none()
    }

    pub fn new(options: ConnectOptions) -> Result<ConnectClient, ClientConfigError> {
        let base = options.base_url.trim_end_matches('/').to_owned();
        if !valid_base_url(&base) {
            return Err(ClientConfigError::BaseUrl);
        }
        if !is_uuid(&options.organization_id) {
            return Err(ClientConfigError::OrganizationId);
        }
        if options.token.is_empty() {
            return Err(ClientConfigError::Token);
        }
        let mut authorization =
            HeaderValue::from_str(&format!("Bearer {}", options.token)).map_err(|_| ClientConfigError::Token)?;
        authorization.set_sensitive(true);
        let organization =
            HeaderValue::from_str(&options.organization_id).map_err(|_| ClientConfigError::OrganizationId)?;
        let mut headers = HeaderMap::new();
        headers.insert(AUTHORIZATION, authorization);
        headers.insert("Omnie-Organization", organization);
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        headers.insert(
            USER_AGENT,
            HeaderValue::from_static(concat!("omnie-project/", env!("CARGO_PKG_VERSION"))),
        );
        // Connect never redirects; following one would send the token and organization elsewhere.
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(options.timeout.unwrap_or(DEFAULT_TIMEOUT))
            .build()
            .map_err(|_| ClientConfigError::Http)?;
        Ok(ConnectClient {
            base,
            headers,
            http,
            clock: options.clock.unwrap_or_else(|| Arc::new(system_clock)),
        })
    }

    /// Connections bound to the organization.
    pub async fn list_connections(&self) -> ConnectResult<ConnectionList> {
        self.get(&["connections"], &[]).await
    }

    /// The source's projects, with their figures to date where the connection has `project-to-date`.
    pub async fn list_source_projects(&self, connection_id: &str) -> ConnectResult<SourceProjectList> {
        self.get(&["connections", connection_id, "projects"], &[]).await
    }

    /// Booked cost for a period, by cost type, with a close fingerprint.
    pub async fn project_cost_totals(
        &self,
        connection_id: &str,
        source_project_id: &str,
        from: &str,
        to: &str,
    ) -> ConnectResult<ProjectCostTotals> {
        let asked = period(from, to)?;
        let value: ProjectCostTotals = self
            .get(
                &[
                    "connections",
                    connection_id,
                    "projects",
                    source_project_id,
                    "cost-totals",
                ],
                &[("from", from), ("to", to)],
            )
            .await?;
        answers(
            (&value.connection_id, &value.source_project_id, &value.period),
            connection_id,
            source_project_id,
            &asked,
        )?;
        Ok(value)
    }

    /// Net invoiced for a period.
    pub async fn project_invoiced(
        &self,
        connection_id: &str,
        source_project_id: &str,
        from: &str,
        to: &str,
    ) -> ConnectResult<ProjectInvoiced> {
        let asked = period(from, to)?;
        let value: ProjectInvoiced = self
            .get(
                &["connections", connection_id, "projects", source_project_id, "invoiced"],
                &[("from", from), ("to", to)],
            )
            .await?;
        answers(
            (&value.connection_id, &value.source_project_id, &value.period),
            connection_id,
            source_project_id,
            &asked,
        )?;
        Ok(value)
    }

    /// The invoices and credit notes for a period, one by one, with what is still to be paid (1.4.0).
    pub async fn project_invoices(
        &self,
        connection_id: &str,
        source_project_id: &str,
        from: &str,
        to: &str,
    ) -> ConnectResult<ProjectInvoices> {
        let asked = period(from, to)?;
        let value: ProjectInvoices = self
            .get(
                &["connections", connection_id, "projects", source_project_id, "invoices"],
                &[("from", from), ("to", to)],
            )
            .await?;
        answers(
            (&value.connection_id, &value.source_project_id, &value.period),
            connection_id,
            source_project_id,
            &asked,
        )?;
        Ok(value)
    }

    /// The booked entries behind the totals, 1,000 per page.
    pub async fn project_entries(
        &self,
        connection_id: &str,
        source_project_id: &str,
        from: &str,
        to: &str,
        cursor: Option<&str>,
    ) -> ConnectResult<ProjectEntries> {
        let asked = period(from, to)?;
        if cursor.is_some_and(|c| c.chars().count() > 200) {
            return Err(ConnectError::new(ConnectErrorCode::InvalidRequest, None));
        }
        let mut query = vec![("from", from), ("to", to)];
        if let Some(cursor) = cursor {
            query.push(("cursor", cursor));
        }
        let value: ProjectEntries = self
            .get(
                &["connections", connection_id, "projects", source_project_id, "entries"],
                &query,
            )
            .await?;
        answers(
            (&value.connection_id, &value.source_project_id, &value.period),
            connection_id,
            source_project_id,
            &asked,
        )?;
        Ok(value)
    }

    /// Starts a connection for the organization (1.3.0): a single-use link to open in the person's browser,
    /// open for 15 minutes, whose page names the organization. The only request that isn't a read; it writes
    /// nothing to any source.
    pub async fn create_connect_session(&self, organization_name: &OrganizationName) -> ConnectResult<ConnectSession> {
        let request = ConnectSessionRequest {
            organization_name: organization_name.clone(),
        };
        let body =
            serde_json::to_vec(&request).map_err(|_| ConnectError::new(ConnectErrorCode::InvalidRequest, None))?;
        self.request(reqwest::Method::POST, &["connect-sessions"], &[], Some(body))
            .await
    }

    /// Whether a connection started with [`ConnectClient::create_connect_session`] has been made.
    pub async fn connect_session(&self, id: &Id) -> ConnectResult<ConnectSessionStatus> {
        self.get(&["connect-sessions", id.as_str()], &[]).await
    }

    async fn get<T: DeserializeOwned + Retrieved>(
        &self,
        segments: &[&str],
        query: &[(&str, &str)],
    ) -> ConnectResult<T> {
        self.request(reqwest::Method::GET, segments, query, None).await
    }

    async fn request<T: DeserializeOwned + Retrieved>(
        &self,
        method: reqwest::Method,
        segments: &[&str],
        query: &[(&str, &str)],
        json_body: Option<Vec<u8>>,
    ) -> ConnectResult<T> {
        // Identifiers go into the path only if they have the contract's shape: nothing can add a segment.
        if !segments.iter().all(|s| is_id(s)) {
            return Err(ConnectError::new(ConnectErrorCode::InvalidRequest, None));
        }
        let mut url = format!("{}/v1/{}", self.base, segments.join("/"));
        if !query.is_empty() {
            let pairs: Vec<String> = query
                .iter()
                .map(|(k, v)| format!("{}={}", encode_component(k), encode_component(v)))
                .collect();
            url.push('?');
            url.push_str(&pairs.join("&"));
        }

        let mut request = self.http.request(method, &url).headers(self.headers.clone());
        if let Some(body) = json_body {
            request = request
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(body);
        }
        let response = request.send().await.map_err(transport)?;
        let status = response.status().as_u16();
        // A redirect is refused, as fetch's `redirect: "error"` refuses it in the TypeScript client.
        if (300..400).contains(&status) {
            return Err(ConnectError::new(ConnectErrorCode::Network, None));
        }
        let body = read_body(response).await;

        if status == 200 {
            let body = body.map_err(|code| {
                ConnectError::new(
                    code,
                    if code == ConnectErrorCode::Timeout {
                        None
                    } else {
                        Some(200)
                    },
                )
            })?;
            let value: T = omnie_core::strict::from_slice(&body)
                .map_err(|_| ConnectError::new(ConnectErrorCode::InvalidResponse, Some(200)))?;
            if let Some(retrieved_at) = value.retrieved_at()
                && omnie_core::contract::retrieved_too_late(retrieved_at, (self.clock)())
            {
                return Err(ConnectError::new(ConnectErrorCode::InvalidResponse, Some(200)));
            }
            return Ok(value);
        }
        let error = match body {
            Err(ConnectErrorCode::Timeout) => return Err(ConnectError::new(ConnectErrorCode::Timeout, None)),
            Err(_) => None,
            Ok(body) => omnie_core::strict::from_slice::<ErrorBody>(&body).ok(),
        };
        match error {
            Some(ErrorBody { error }) => Err(ConnectError {
                code: error.code.into(),
                status: Some(status),
                retry_after_seconds: error.retry_after_seconds.map(|s| s.get()),
            }),
            None => Err(ConnectError::new(ConnectErrorCode::InvalidResponse, Some(status))),
        }
    }
}

fn transport(error: reqwest::Error) -> ConnectError {
    let code = if error.is_timeout() {
        ConnectErrorCode::Timeout
    } else {
        ConnectErrorCode::Network
    };
    ConnectError::new(code, None)
}

/// Reads the body, refusing one that grows past [`MAX_BODY_BYTES`].
async fn read_body(mut response: reqwest::Response) -> Result<Vec<u8>, ConnectErrorCode> {
    if response.content_length().is_some_and(|n| n > MAX_BODY_BYTES as u64) {
        return Err(ConnectErrorCode::InvalidResponse);
    }
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if body.len().saturating_add(chunk.len()) > MAX_BODY_BYTES {
                    return Err(ConnectErrorCode::InvalidResponse);
                }
                body.extend_from_slice(&chunk);
            }
            Ok(None) => return Ok(body),
            Err(error) if error.is_timeout() => return Err(ConnectErrorCode::Timeout),
            Err(_) => return Err(ConnectErrorCode::InvalidResponse),
        }
    }
}

/// A figure response must answer the question asked: the same connection, project and period (the rule is
/// omnie_core::project_figures::answers, shared with the web build).
fn answers(
    got: (&omnie_core::contract::Id, &omnie_core::contract::Id, &Period),
    connection_id: &str,
    source_project_id: &str,
    asked: &Period,
) -> ConnectResult<()> {
    if omnie_core::project_figures::answers(got, connection_id, source_project_id, asked) {
        Ok(())
    } else {
        Err(ConnectError::new(ConnectErrorCode::InvalidResponse, Some(200)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_connect_link_opens_only_on_connects_own_origin() {
        let client = |base: &str| {
            ConnectClient::new(ConnectOptions {
                base_url: base.into(),
                organization_id: "0b7f3c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f".into(),
                token: "token".into(),
                timeout: None,
                clock: None,
            })
            .unwrap()
        };
        let live = client("https://e-conomic.omnie.dk");
        assert!(live.is_own_link("https://e-conomic.omnie.dk/connect?link=abc"));
        for other in [
            // Read as this host by one parser and as evil.example by another (macOS reads `\` as user info).
            "https://e-conomic.omnie.dk\\@evil.example/connect?link=abc",
            "https://e-conomic.omnie.dk\\connect?link=abc",
            "https://E-CONOMIC.omnie.dk/connect?link=abc",
            "https://e-conomic.omnie.dk:443/connect?link=abc",
            "https://e-conomic.omnie.dk/connect?link=a b",
            "http://e-conomic.omnie.dk/connect?link=abc",
            "https://evil.example/connect?link=abc",
            "https://e-conomic.omnie.dk@evil.example/x",
            "https://user:pass@e-conomic.omnie.dk/connect",
            "https://e-conomic.omnie.dk.evil.example/connect",
            "https://e-conomic.omnie.dk:8443/connect",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "not a url",
        ] {
            assert!(!live.is_own_link(other), "{other}");
        }
        let local = client("http://127.0.0.1:8787");
        assert!(local.is_own_link("http://127.0.0.1:8787/connect?link=abc"));
        assert!(!local.is_own_link("http://127.0.0.1:9999/connect?link=abc"));
    }

    #[test]
    fn base_urls_follow_the_typescript_rule() {
        for ok in [
            "https://e-conomic.omnie.dk",
            "https://e-conomic.omnie.dk:8443/connect",
            "http://127.0.0.1:8787",
            "http://localhost",
        ] {
            assert!(valid_base_url(ok), "{ok}");
        }
        for bad in [
            "http://e-conomic.omnie.dk",
            "https://E-CONOMIC.omnie.dk",
            "https://user@host",
            "https://host?x=1",
            "https://host#x",
            "https://",
            "ftp://host",
            "https://host:",
            "https://host:123456",
            "http://127.0.0.1.evil.example",
            "https://host/a b",
        ] {
            assert!(!valid_base_url(bad), "{bad}");
        }
    }

    #[test]
    fn query_values_are_encoded_like_encode_uri_component() {
        assert_eq!(encode_component("2026-01-01"), "2026-01-01");
        assert_eq!(encode_component("a b&c=d/é"), "a%20b%26c%3Dd%2F%C3%A9");
        assert_eq!(encode_component("!~*'()"), "!~*'()");
    }

    #[test]
    fn the_token_never_shows_in_debug_output() {
        let options = ConnectOptions {
            base_url: "https://e-conomic.omnie.dk".into(),
            token: "secret-token-value".into(),
            organization_id: "7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b".into(),
            timeout: None,
            clock: None,
        };
        assert!(!format!("{options:?}").contains("secret-token-value"));
        let client = ConnectClient::new(options).unwrap();
        assert!(!format!("{client:?}").contains("secret-token-value"));
    }

    #[test]
    fn settings_are_checked_before_anything_is_sent() {
        let make = |base: &str, org: &str, token: &str| {
            ConnectClient::new(ConnectOptions {
                base_url: base.into(),
                token: token.into(),
                organization_id: org.into(),
                timeout: None,
                clock: None,
            })
            .err()
        };
        let org = "7c1e2f4a-0b3d-4e5f-8a9b-1c2d3e4f5a6b";
        assert_eq!(make("http://example.com", org, "t"), Some(ClientConfigError::BaseUrl));
        assert_eq!(
            make("https://example.com", "7C1E2F4A-0B3D-4E5F-8A9B-1C2D3E4F5A6B", "t"),
            Some(ClientConfigError::OrganizationId)
        );
        assert_eq!(make("https://example.com", org, ""), Some(ClientConfigError::Token));
        assert_eq!(
            make("https://example.com", org, "line\nbreak"),
            Some(ClientConfigError::Token)
        );
        assert_eq!(make("https://example.com/", org, "t"), None);
    }
}
