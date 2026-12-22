//! PubChem common-name lookup proxy service (ADR 0020, contracts §3.8).
//!
//! The webview never calls PubChem directly. This service owns the sidecar's
//! outbound common-name client for tab naming:
//!
//! - fixed PUG REST base URL `https://pubchem.ncbi.nlm.nih.gov/rest/pug/`;
//!   the only value sent upstream is the canonical SMILES part of the
//!   `smiles:<canonical SMILES>` structure identity, percent-encoded as one
//!   path segment for `compound/smiles/<encoded>/property/Title,IUPACName/JSON`;
//! - fixed `User-Agent: Zuro/<version>` and `Accept: application/json`
//!   headers, no cookies, no credentials and no redirects;
//! - a **5 s total timeout** for the upstream exchange;
//! - an in-process rate limit of **one in-flight name lookup** and at least
//!   **1 s** between upstream starts (restart clears it), answering
//!   `429 rate_limited` with a rounded `retry_after_seconds` hint without
//!   calling upstream;
//! - normalization to `{ identity, source: "pubchem", name }`: `name` is one
//!   trimmed, whitespace-collapsed common/INN name bounded to 256 characters,
//!   or `None` when PubChem has no match (an upstream 404 or empty record), so
//!   no match stays a normal `200` with `name: null`. The service never
//!   invents chemistry, returns no systematic-name fallback and never returns
//!   raw upstream payloads.
//!
//! Errors use the standard `{ "error": "..." }` envelope plus the additive
//! `code` and `retry_after_seconds` fields: `400 invalid_identity`,
//! `429 rate_limited`, and `503 timeout | unavailable | upstream_error`.
//! Error messages are static actionable copy and never contain the identity,
//! canonical SMILES, upstream URL, raw upstream body or structure text.
//! Failures log `event=name_lookup_failed code=<code>
//! upstream_status=<status>` through [`crate::observability::name_lookup_failure_event`]
//! without the identity/SMILES, URL or body; successful lookups log neither
//! identities, names nor structures.
//!
//! # Offline behavior and privacy
//!
//! Offline, DNS, connection-refused and TLS failures map to `503 unavailable`
//! and never clear or invent a name (the frontend keeps its local descriptor
//! and never negative-caches transient failures). Only the canonical SMILES
//! identity leaves the machine through this route; document (`.ket`) content,
//! images, file paths, tab names, labels, logs and secrets never enter the
//! request, response or logs.

use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, RETRY_AFTER};
use reqwest::redirect::Policy;
use reqwest::{Client, Response as UpstreamResponse};
use serde::Serialize;
use serde_json::Value;

use crate::observability::name_lookup_failure_event;
use crate::service::search::{
    percent_encode_segment, UPSTREAM_RETRY_AFTER_DEFAULT_SECONDS, UPSTREAM_RETRY_AFTER_MAX_SECONDS,
};

/// Fixed PubChem PUG REST base URL; only the canonical SMILES leaves the machine.
pub const PUBCHEM_NAMES_BASE_URL: &str = "https://pubchem.ncbi.nlm.nih.gov/rest/pug/";

/// Namespace prefix of the canonical structure identity (`smiles:<SMILES>`).
pub const NAME_IDENTITY_PREFIX: &str = "smiles:";

/// Maximum accepted trimmed identity length in Unicode scalar values.
pub const NAME_LOOKUP_IDENTITY_MAX_CHARS: usize = 4096;

/// Maximum normalized common-name length in Unicode scalar values.
pub const NAME_LOOKUP_NAME_MAX_CHARS: usize = 256;

/// Total timeout for the upstream name lookup exchange.
pub const NAME_LOOKUP_TIMEOUT: Duration = Duration::from_secs(5);

/// Minimum interval between upstream request starts and the in-flight cap.
pub const NAME_LOOKUP_MIN_INTERVAL: Duration = Duration::from_secs(1);

/// Fixed `User-Agent` header sent to PubChem.
pub const NAME_LOOKUP_USER_AGENT: &str = concat!("Zuro/", env!("CARGO_PKG_VERSION"));

/// Fixed `Accept` header sent to PubChem.
pub const NAME_LOOKUP_ACCEPT: &str = "application/json";

/// PUG REST properties requested for the normalized common name.
const PUBCHEM_NAME_PROPERTIES: &str = "Title,IUPACName";

/// Upper bound on one upstream response body to avoid unbounded buffering.
const MAX_UPSTREAM_BODY_BYTES: usize = 2 * 1024 * 1024;

/// Monotonic elapsed-time clock seam used for the rate-limit window.
pub type NameLookupClock = Arc<dyn Fn() -> Duration + Send + Sync>;

/// Runtime configuration for the common-name lookup service.
///
/// The default matches the production contract: fixed PubChem base URL, 5 s
/// timeout and 1 s minimum interval. Tests replace the base URL with a
/// loopback stub and inject a clock/timeout seam.
#[derive(Clone)]
pub struct NameLookupConfig {
    /// PUG REST base URL, ending with `/rest/pug/`.
    pub base_url: String,
    /// Total timeout for the upstream name lookup.
    pub timeout: Duration,
    /// In-flight cap and minimum interval between upstream starts.
    pub min_interval: Duration,
    /// Optional monotonic clock; `None` uses real elapsed time.
    pub clock: Option<NameLookupClock>,
}

impl Default for NameLookupConfig {
    fn default() -> Self {
        Self {
            base_url: PUBCHEM_NAMES_BASE_URL.to_string(),
            timeout: NAME_LOOKUP_TIMEOUT,
            min_interval: NAME_LOOKUP_MIN_INTERVAL,
            clock: None,
        }
    }
}

/// Successful `POST /v2/names/pubchem` body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NameLookupResponse {
    /// Echoed normalized `smiles:<canonical SMILES>` identity.
    pub identity: String,
    /// Always `"pubchem"` for this proxy.
    pub source: &'static str,
    /// One normalized common/INN name, or `None` for a completed no-match.
    pub name: Option<String>,
}

/// Stable machine-readable common-name lookup failure codes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NameLookupErrorCode {
    /// Missing/empty/malformed/over-long/non-string identity or malformed JSON.
    InvalidIdentity,
    /// Local in-flight/cooldown limit or upstream HTTP 429.
    RateLimited,
    /// The 5 s total upstream timeout elapsed.
    Timeout,
    /// Offline, DNS, connection refused, TLS or unreachable host.
    Unavailable,
    /// Upstream 5xx, redirect or malformed/unusable upstream body.
    UpstreamError,
}

impl NameLookupErrorCode {
    /// Contract spelling used in the JSON `code` field and log event.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidIdentity => "invalid_identity",
            Self::RateLimited => "rate_limited",
            Self::Timeout => "timeout",
            Self::Unavailable => "unavailable",
            Self::UpstreamError => "upstream_error",
        }
    }
}

/// Name-lookup route error with status, code, retry hint and privacy-safe message.
#[derive(Debug, Clone)]
pub struct NameLookupError {
    status: StatusCode,
    code: NameLookupErrorCode,
    message: &'static str,
    retry_after_seconds: Option<u64>,
    upstream_status: Option<u16>,
}

impl NameLookupError {
    /// Builds the `400 invalid_identity` error.
    pub fn invalid_identity() -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code: NameLookupErrorCode::InvalidIdentity,
            message: "Send a valid structure identity between 1 and 4096 characters.",
            retry_after_seconds: None,
            upstream_status: None,
        }
    }

    /// Builds the local `429 rate_limited` error with a rounded retry hint.
    pub fn rate_limited(retry_after_seconds: u64) -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: NameLookupErrorCode::RateLimited,
            message: "Too many name lookups at once. Wait a moment and try again.",
            retry_after_seconds: Some(retry_after_seconds),
            upstream_status: None,
        }
    }

    /// Builds the `503 timeout` error.
    pub fn timeout() -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: NameLookupErrorCode::Timeout,
            message: "The PubChem name lookup timed out. Try again.",
            retry_after_seconds: None,
            upstream_status: None,
        }
    }

    /// Builds the `503 unavailable` error.
    pub fn unavailable() -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: NameLookupErrorCode::Unavailable,
            message: "PubChem is unreachable. Check your network connection and try again.",
            retry_after_seconds: None,
            upstream_status: None,
        }
    }

    /// Builds the `503 upstream_error` error for a bad upstream response.
    pub fn upstream_error(upstream_status: Option<u16>) -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: NameLookupErrorCode::UpstreamError,
            message: "PubChem returned an unexpected response. Try again.",
            retry_after_seconds: None,
            upstream_status,
        }
    }

    /// Builds the `429 rate_limited` error for an upstream HTTP 429.
    pub fn upstream_rate_limited(retry_after_seconds: u64) -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: NameLookupErrorCode::RateLimited,
            message: "PubChem is rate-limiting name lookups. Wait a moment and try again.",
            retry_after_seconds: Some(retry_after_seconds),
            upstream_status: Some(429),
        }
    }

    /// Contract code spelling for this failure.
    pub fn code(&self) -> &'static str {
        self.code.as_str()
    }

    /// Bounded retry hint in seconds, when applicable.
    pub fn retry_after_seconds(&self) -> Option<u64> {
        self.retry_after_seconds
    }
}

#[derive(Serialize)]
struct NameLookupErrorBody<'a> {
    error: &'a str,
    code: &'a str,
    retry_after_seconds: Option<u64>,
}

impl IntoResponse for NameLookupError {
    fn into_response(self) -> Response {
        // The event carries only stable fields; the static message is not
        // logged with the identity/URL/body so logs never echo structure content.
        let event = name_lookup_failure_event(self.code.as_str(), self.upstream_status);
        tracing::warn!("{event}");
        let body = NameLookupErrorBody {
            error: self.message,
            code: self.code.as_str(),
            retry_after_seconds: self.retry_after_seconds,
        };
        (self.status, Json(body)).into_response()
    }
}

/// Shared rate-limit/in-flight window state.
struct Gate {
    in_flight: bool,
    last_started: Option<Duration>,
}

struct NameLookupInner {
    base_url: String,
    timeout: Duration,
    min_interval: Duration,
    clock: NameLookupClock,
    gate: Mutex<Gate>,
    client: OnceLock<Result<Client, String>>,
}

/// Clears the in-flight flag when the upstream exchange ends or is dropped.
struct InFlightGuard {
    inner: Arc<NameLookupInner>,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        let mut gate = self
            .inner
            .gate
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        gate.in_flight = false;
    }
}

/// Process-wide PubChem common-name lookup service.
///
/// Cloning shares the HTTP client, the in-flight/cooldown gate and the clock,
/// so a restart clears the window and no cache/document state is mutated.
#[derive(Clone)]
pub struct NameLookupService {
    inner: Arc<NameLookupInner>,
}

impl Default for NameLookupService {
    fn default() -> Self {
        Self::new()
    }
}

impl NameLookupService {
    /// Builds the production service (fixed PubChem URL, 5 s timeout, 1 s interval).
    pub fn new() -> Self {
        Self::with_config(NameLookupConfig::default())
    }

    /// Builds a service from an explicit configuration (test seam and future
    /// policy wiring). The base URL is normalized to end with `/`.
    pub fn with_config(config: NameLookupConfig) -> Self {
        let mut base_url = config.base_url;
        if !base_url.ends_with('/') {
            base_url.push('/');
        }
        let clock = config.clock.unwrap_or_else(default_clock);
        Self {
            inner: Arc::new(NameLookupInner {
                base_url,
                timeout: config.timeout,
                min_interval: config.min_interval,
                clock,
                gate: Mutex::new(Gate {
                    in_flight: false,
                    last_started: None,
                }),
                client: OnceLock::new(),
            }),
        }
    }

    /// Runs one validated, rate-limited, bounded PubChem common-name lookup.
    ///
    /// Trims and validates `raw_identity` first; an invalid identity is
    /// `400 invalid_identity` with no upstream call. Otherwise enforces the
    /// in-flight/cooldown gate (`429` without upstream), then sends only the
    /// canonical SMILES part of the identity inside one total timeout. A
    /// completed no-match returns `Ok` with `name: None`.
    pub async fn lookup(&self, raw_identity: &str) -> Result<NameLookupResponse, NameLookupError> {
        let identity = validate_identity(raw_identity)?;
        let Some(smiles) = identity.strip_prefix(NAME_IDENTITY_PREFIX) else {
            return Err(NameLookupError::invalid_identity());
        };
        let smiles = smiles.to_string();
        let client = self.client()?;
        let _guard = self.acquire()?;

        let name = match tokio::time::timeout(
            self.inner.timeout,
            fetch_name(client, &self.inner.base_url, &smiles),
        )
        .await
        {
            Ok(Ok(name)) => name,
            Ok(Err(error)) => return Err(error),
            Err(_) => return Err(NameLookupError::timeout()),
        };

        Ok(NameLookupResponse {
            identity,
            source: "pubchem",
            name,
        })
    }

    /// Lazily builds the outbound client once; build failure maps to 503.
    fn client(&self) -> Result<&Client, NameLookupError> {
        let result = self.inner.client.get_or_init(|| {
            let mut headers = HeaderMap::new();
            headers.insert(ACCEPT, HeaderValue::from_static(NAME_LOOKUP_ACCEPT));
            Client::builder()
                .user_agent(NAME_LOOKUP_USER_AGENT)
                .default_headers(headers)
                .redirect(Policy::none())
                .build()
                .map_err(|error| error.to_string())
        });
        result.as_ref().map_err(|_| NameLookupError::unavailable())
    }

    /// Claims the single in-flight slot or returns `429` with a retry hint.
    fn acquire(&self) -> Result<InFlightGuard, NameLookupError> {
        let now = (self.inner.clock)();
        let mut gate = self
            .inner
            .gate
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let cooldown_left = gate
            .last_started
            .map(|started| {
                self.inner
                    .min_interval
                    .saturating_sub(now.saturating_sub(started))
            })
            .unwrap_or_default();

        if gate.in_flight {
            let wait = if cooldown_left.is_zero() {
                Duration::from_millis(1)
            } else {
                cooldown_left
            };
            return Err(NameLookupError::rate_limited(ceil_seconds(wait)));
        }
        if !cooldown_left.is_zero() {
            return Err(NameLookupError::rate_limited(ceil_seconds(cooldown_left)));
        }

        gate.in_flight = true;
        gate.last_started = Some(now);
        drop(gate);
        Ok(InFlightGuard {
            inner: Arc::clone(&self.inner),
        })
    }
}

/// Trims and validates a raw structure identity per contracts §3.8.
///
/// Accepts only `smiles:<canonical SMILES>` where the total trimmed length is
/// 1–[`NAME_LOOKUP_IDENTITY_MAX_CHARS`] Unicode scalar values, the canonical
/// SMILES part is non-empty and every character is in the canonical SMILES
/// ASCII alphabet (no whitespace, control characters or non-ASCII text).
///
/// Returns the normalized trimmed identity, or `400 invalid_identity`.
pub fn validate_identity(raw: &str) -> Result<String, NameLookupError> {
    let trimmed = raw.trim();
    let count = trimmed.chars().count();
    if count == 0 || count > NAME_LOOKUP_IDENTITY_MAX_CHARS {
        return Err(NameLookupError::invalid_identity());
    }
    let Some(smiles) = trimmed.strip_prefix(NAME_IDENTITY_PREFIX) else {
        return Err(NameLookupError::invalid_identity());
    };
    if smiles.is_empty() || !smiles.chars().all(is_canonical_smiles_char) {
        return Err(NameLookupError::invalid_identity());
    }
    Ok(trimmed.to_string())
}

/// True for one character in the canonical SMILES ASCII alphabet.
fn is_canonical_smiles_char(character: char) -> bool {
    character.is_ascii_alphanumeric()
        || matches!(
            character,
            '[' | ']'
                | '('
                | ')'
                | '='
                | '#'
                | '@'
                | '+'
                | '-'
                | '/'
                | '\\'
                | '.'
                | '%'
                | ':'
                | '*'
                | '$'
                | '~'
        )
}

fn default_clock() -> NameLookupClock {
    let origin = Instant::now();
    Arc::new(move || origin.elapsed())
}

fn ceil_seconds(duration: Duration) -> u64 {
    if duration.is_zero() {
        return 0;
    }
    let whole = duration.as_secs();
    if duration.subsec_nanos() > 0 {
        whole.saturating_add(1)
    } else {
        whole
    }
}

#[derive(serde::Deserialize)]
struct NamePropertyEnvelope {
    #[serde(rename = "PropertyTable")]
    property_table: Option<NamePropertyTable>,
}

#[derive(serde::Deserialize)]
struct NamePropertyTable {
    #[serde(rename = "Properties")]
    properties: Option<Vec<Value>>,
}

async fn fetch_name(
    client: &Client,
    base_url: &str,
    smiles: &str,
) -> Result<Option<String>, NameLookupError> {
    let url = format!(
        "{base_url}compound/smiles/{}/property/{PUBCHEM_NAME_PROPERTIES}/JSON",
        percent_encode_segment(smiles)
    );
    let response = client.get(url).send().await.map_err(map_request_error)?;
    let status = response.status();
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err(NameLookupError::upstream_rate_limited(parse_retry_after(
            response.headers(),
        )));
    }
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !status.is_success() {
        return Err(NameLookupError::upstream_error(Some(status.as_u16())));
    }
    let code = status.as_u16();
    let body = read_body(response, code).await?;
    let envelope: NamePropertyEnvelope =
        serde_json::from_slice(&body).map_err(|_| NameLookupError::upstream_error(Some(code)))?;
    let properties = envelope
        .property_table
        .and_then(|table| table.properties)
        .ok_or_else(|| NameLookupError::upstream_error(Some(code)))?;
    let Some(row) = properties.first() else {
        return Ok(None);
    };
    let object = row
        .as_object()
        .ok_or_else(|| NameLookupError::upstream_error(Some(code)))?;
    let title = optional_string_field(object, "Title", code)?;
    let iupac_name = optional_string_field(object, "IUPACName", code)?;
    for candidate in [title, iupac_name].into_iter().flatten() {
        if let Some(name) = normalize_name(&candidate) {
            return Ok(Some(name));
        }
    }
    Ok(None)
}

async fn read_body(
    mut response: UpstreamResponse,
    status: u16,
) -> Result<Vec<u8>, NameLookupError> {
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if body.len().saturating_add(chunk.len()) > MAX_UPSTREAM_BODY_BYTES {
                    return Err(NameLookupError::upstream_error(Some(status)));
                }
                body.extend_from_slice(&chunk);
            }
            Ok(None) => return Ok(body),
            Err(error) => return Err(map_request_error(error)),
        }
    }
}

fn map_request_error(error: reqwest::Error) -> NameLookupError {
    if error.is_timeout() {
        NameLookupError::timeout()
    } else {
        NameLookupError::unavailable()
    }
}

fn parse_retry_after(headers: &HeaderMap) -> u64 {
    headers
        .get(RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<u64>().ok())
        .map(|seconds| seconds.min(UPSTREAM_RETRY_AFTER_MAX_SECONDS))
        .unwrap_or(UPSTREAM_RETRY_AFTER_DEFAULT_SECONDS)
}

fn optional_string_field(
    object: &serde_json::Map<String, Value>,
    key: &str,
    status: u16,
) -> Result<Option<String>, NameLookupError> {
    match object.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                Ok(None)
            } else {
                Ok(Some(trimmed.to_string()))
            }
        }
        Some(_) => Err(NameLookupError::upstream_error(Some(status))),
    }
}

/// Normalizes one common/INN name candidate to a bounded single-line string.
///
/// Trims, collapses whitespace runs to one space, removes control characters
/// and caps the result to [`NAME_LOOKUP_NAME_MAX_CHARS`] Unicode scalar
/// values. Returns `None` when nothing usable remains.
fn normalize_name(raw: &str) -> Option<String> {
    let mut cleaned = String::new();
    let mut pending_space = false;
    for character in raw.trim().chars() {
        if character.is_whitespace() {
            if !cleaned.is_empty() {
                pending_space = true;
            }
        } else if character.is_control() {
            continue;
        } else {
            if pending_space {
                cleaned.push(' ');
                pending_space = false;
            }
            cleaned.push(character);
        }
    }
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return None;
    }
    let capped: String = trimmed.chars().take(NAME_LOOKUP_NAME_MAX_CHARS).collect();
    let capped = capped.trim_end();
    if capped.is_empty() {
        None
    } else {
        Some(capped.to_string())
    }
}
