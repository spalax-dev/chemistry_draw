//! PubChem molecule search proxy service (ADR 0019, contracts §3.7).
//!
//! The webview never calls PubChem directly. This service owns the single
//! outbound HTTPS client:
//!
//! - fixed PUG REST base URL `https://pubchem.ncbi.nlm.nih.gov/rest/pug/`
//!   (name lookup → CID list, then property lookup for at most ten CIDs);
//! - fixed `User-Agent: Zuro/<version>` and `Accept: application/json`
//!   headers, no cookies, no credentials and no redirects;
//! - a **5 s total timeout** for the whole upstream exchange;
//! - an in-process rate limit of **one in-flight search** and at least **1 s**
//!   between upstream starts (restart clears it), answering `429
//!   rate_limited` with a rounded `retry_after_seconds` hint without calling
//!   upstream;
//! - normalized results (at most **10**, records without a non-empty SMILES
//!   dropped, deduplicated by `identity`) and cached-free lookups: this is a
//!   read-only proxy that mutates no document or cache state.
//!
//! Errors use the standard `{ "error": "..." }` envelope plus the additive
//! `code` and `retry_after_seconds` fields:
//! `400 invalid_query`, `429 rate_limited`, and
//! `503 timeout | unavailable | upstream_error`. Error messages are static
//! actionable copy and never contain the query, upstream URL, raw upstream
//! body or structure text. Failures log `event=search_failed code=<code>
//! upstream_status=<status>` through [`crate::observability::search_failure_event`]
//! without the query, URL or body; successful searches log neither queries
//! nor structures.

use std::collections::HashSet;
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

use crate::observability::search_failure_event;
use crate::service::search_identity::resolve_identity;

/// Fixed PubChem PUG REST base URL; only the query text leaves the machine.
pub const PUBCHEM_BASE_URL: &str = "https://pubchem.ncbi.nlm.nih.gov/rest/pug/";

/// Maximum accepted trimmed query length in Unicode scalar values.
pub const SEARCH_QUERY_MAX_CHARS: usize = 256;

/// Maximum normalized results returned per response.
pub const SEARCH_MAX_RESULTS: usize = 10;

/// Total timeout for the upstream name+property exchange.
pub const SEARCH_TIMEOUT: Duration = Duration::from_secs(5);

/// Minimum interval between upstream request starts and the in-flight cap.
pub const SEARCH_MIN_INTERVAL: Duration = Duration::from_secs(1);

/// Fixed `User-Agent` header sent to PubChem.
pub const SEARCH_USER_AGENT: &str = concat!("Zuro/", env!("CARGO_PKG_VERSION"));

/// Fixed `Accept` header sent to PubChem.
pub const SEARCH_ACCEPT: &str = "application/json";

/// Default upstream `Retry-After` hint when a 429 header is missing/invalid.
pub const UPSTREAM_RETRY_AFTER_DEFAULT_SECONDS: u64 = 5;

/// Maximum upstream `Retry-After` hint accepted from PubChem.
pub const UPSTREAM_RETRY_AFTER_MAX_SECONDS: u64 = 60;

/// PUG REST properties requested for the normalized result metadata.
const PUBCHEM_PROPERTIES: &str =
    "Title,IUPACName,CanonicalSMILES,IsomericSMILES,InChIKey,MolecularFormula,MolecularWeight";

/// Upper bound on one upstream response body to avoid unbounded buffering.
const MAX_UPSTREAM_BODY_BYTES: usize = 2 * 1024 * 1024;

/// Monotonic elapsed-time clock seam used for the rate-limit window.
pub type SearchClock = Arc<dyn Fn() -> Duration + Send + Sync>;

/// Runtime configuration for the search proxy.
///
/// The default matches the production contract: fixed PubChem base URL, 5 s
/// timeout, 1 s minimum interval and 10 results. Tests replace the base URL
/// with a loopback stub and inject a clock/timeout seam.
#[derive(Clone)]
pub struct SearchConfig {
    /// PUG REST base URL, ending with `/rest/pug/`.
    pub base_url: String,
    /// Total timeout across name lookup and property lookup.
    pub timeout: Duration,
    /// In-flight cap and minimum interval between upstream starts.
    pub min_interval: Duration,
    /// Maximum normalized results returned.
    pub max_results: usize,
    /// Optional monotonic clock; `None` uses real elapsed time.
    pub clock: Option<SearchClock>,
}

impl Default for SearchConfig {
    fn default() -> Self {
        Self {
            base_url: PUBCHEM_BASE_URL.to_string(),
            timeout: SEARCH_TIMEOUT,
            min_interval: SEARCH_MIN_INTERVAL,
            max_results: SEARCH_MAX_RESULTS,
            clock: None,
        }
    }
}

/// One normalized online search result.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SearchResult {
    /// Always `"pubchem"` for this proxy.
    pub source: &'static str,
    /// PubChem CID as a decimal string.
    pub id: String,
    /// PubChem title, falling back to IUPAC name and `PubChem CID <id>`.
    pub name: String,
    /// Source synonyms/IUPAC variations; may be empty.
    pub aliases: Vec<String>,
    /// Non-empty isomeric or canonical SMILES.
    pub smiles: String,
    /// Validated 27-character InChIKey, or `None` when not derivable.
    pub inchikey: Option<String>,
    /// `inchikey:<KEY>` or the `pubchem:<id>` fallback.
    pub identity: String,
    /// Molecular formula when published by PubChem.
    pub molecular_formula: Option<String>,
    /// Molecular weight when published by PubChem.
    pub molecular_weight: Option<f64>,
    /// IUPAC name when published by PubChem.
    pub iupac_name: Option<String>,
}

/// Successful `POST /v2/search/pubchem` body.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SearchResponse {
    /// Normalized, deduplicated results in upstream order (at most 10).
    pub results: Vec<SearchResult>,
}

/// Stable machine-readable search failure codes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchErrorCode {
    /// Missing/empty/whitespace/non-string/over-long query or malformed JSON.
    InvalidQuery,
    /// Local in-flight/cooldown limit or upstream HTTP 429.
    RateLimited,
    /// The 5 s total upstream timeout elapsed.
    Timeout,
    /// Offline, DNS, connection refused, TLS or unreachable host.
    Unavailable,
    /// Upstream 5xx, redirect or malformed/unusable upstream body.
    UpstreamError,
}

impl SearchErrorCode {
    /// Contract spelling used in the JSON `code` field and log event.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::InvalidQuery => "invalid_query",
            Self::RateLimited => "rate_limited",
            Self::Timeout => "timeout",
            Self::Unavailable => "unavailable",
            Self::UpstreamError => "upstream_error",
        }
    }
}

/// Search route error with status, code, retry hint and privacy-safe message.
#[derive(Debug, Clone)]
pub struct SearchError {
    status: StatusCode,
    code: SearchErrorCode,
    message: &'static str,
    retry_after_seconds: Option<u64>,
    upstream_status: Option<u16>,
}

impl SearchError {
    /// Builds the `400 invalid_query` error.
    pub fn invalid_query() -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code: SearchErrorCode::InvalidQuery,
            message: "the query must be a string of 1 to 256 characters",
            retry_after_seconds: None,
            upstream_status: None,
        }
    }

    /// Builds the local `429 rate_limited` error with a rounded retry hint.
    pub fn rate_limited(retry_after_seconds: u64) -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: SearchErrorCode::RateLimited,
            message: "too many search requests; wait a moment and try again",
            retry_after_seconds: Some(retry_after_seconds),
            upstream_status: None,
        }
    }

    /// Builds the `503 timeout` error.
    pub fn timeout() -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: SearchErrorCode::Timeout,
            message: "the PubChem search timed out; try again",
            retry_after_seconds: None,
            upstream_status: None,
        }
    }

    /// Builds the `503 unavailable` error.
    pub fn unavailable() -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: SearchErrorCode::Unavailable,
            message: "PubChem is unreachable; check your network connection and try again",
            retry_after_seconds: None,
            upstream_status: None,
        }
    }

    /// Builds the `503 upstream_error` error for a bad upstream response.
    pub fn upstream_error(upstream_status: Option<u16>) -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: SearchErrorCode::UpstreamError,
            message: "PubChem returned an unexpected response; try again",
            retry_after_seconds: None,
            upstream_status,
        }
    }

    /// Builds the `429 rate_limited` error for an upstream HTTP 429.
    pub fn upstream_rate_limited(retry_after_seconds: u64) -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            code: SearchErrorCode::RateLimited,
            message: "PubChem is rate-limiting searches; wait a moment and try again",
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
struct SearchErrorBody<'a> {
    error: &'a str,
    code: &'a str,
    retry_after_seconds: Option<u64>,
}

impl IntoResponse for SearchError {
    fn into_response(self) -> Response {
        // The event carries only stable fields; the static message is not
        // logged with the query/URL/body so logs never echo search content.
        let event = search_failure_event(self.code.as_str(), self.upstream_status);
        tracing::warn!("{event}");
        let body = SearchErrorBody {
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

struct SearchInner {
    base_url: String,
    timeout: Duration,
    min_interval: Duration,
    max_results: usize,
    clock: SearchClock,
    gate: Mutex<Gate>,
    client: OnceLock<Result<Client, String>>,
}

/// Clears the in-flight flag when the upstream exchange ends or is dropped.
struct InFlightGuard {
    inner: Arc<SearchInner>,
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

/// Process-wide PubChem search proxy service.
///
/// Cloning shares the HTTP client, the in-flight/cooldown gate and the clock,
/// so a restart clears the window and no cache/document state is mutated.
#[derive(Clone)]
pub struct SearchService {
    inner: Arc<SearchInner>,
}

impl Default for SearchService {
    fn default() -> Self {
        Self::new()
    }
}

impl SearchService {
    /// Builds the production service (fixed PubChem URL, 5 s, 1 s, 10 results).
    pub fn new() -> Self {
        Self::with_config(SearchConfig::default())
    }

    /// Builds a service from an explicit configuration (test seam and future
    /// policy wiring). The base URL is normalized to end with `/`.
    pub fn with_config(config: SearchConfig) -> Self {
        let mut base_url = config.base_url;
        if !base_url.ends_with('/') {
            base_url.push('/');
        }
        let clock = config.clock.unwrap_or_else(default_clock);
        Self {
            inner: Arc::new(SearchInner {
                base_url,
                timeout: config.timeout,
                min_interval: config.min_interval,
                max_results: config.max_results,
                clock,
                gate: Mutex::new(Gate {
                    in_flight: false,
                    last_started: None,
                }),
                client: OnceLock::new(),
            }),
        }
    }

    /// Runs one validated, rate-limited, bounded PubChem lookup.
    ///
    /// Trims and validates `raw_query` first; an empty or over-256-character
    /// query is `400 invalid_query` with no upstream call. Otherwise enforces
    /// the in-flight/cooldown gate (`429` without upstream), then performs the
    /// name lookup and property lookup inside one total timeout.
    pub async fn search(&self, raw_query: &str) -> Result<SearchResponse, SearchError> {
        let query = validate_query(raw_query)?;
        let client = self.client()?;
        let _guard = self.acquire()?;

        let results = match tokio::time::timeout(
            self.inner.timeout,
            fetch_results(client, &self.inner.base_url, &query, self.inner.max_results),
        )
        .await
        {
            Ok(Ok(results)) => results,
            Ok(Err(error)) => return Err(error),
            Err(_) => return Err(SearchError::timeout()),
        };

        Ok(SearchResponse { results })
    }

    /// Lazily builds the outbound client once; build failure maps to 503.
    fn client(&self) -> Result<&Client, SearchError> {
        let result = self.inner.client.get_or_init(|| {
            let mut headers = HeaderMap::new();
            headers.insert(ACCEPT, HeaderValue::from_static(SEARCH_ACCEPT));
            Client::builder()
                .user_agent(SEARCH_USER_AGENT)
                .default_headers(headers)
                .redirect(Policy::none())
                .build()
                .map_err(|error| error.to_string())
        });
        result.as_ref().map_err(|_| SearchError::unavailable())
    }

    /// Claims the single in-flight slot or returns `429` with a retry hint.
    fn acquire(&self) -> Result<InFlightGuard, SearchError> {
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
            return Err(SearchError::rate_limited(ceil_seconds(wait)));
        }
        if !cooldown_left.is_zero() {
            return Err(SearchError::rate_limited(ceil_seconds(cooldown_left)));
        }

        gate.in_flight = true;
        gate.last_started = Some(now);
        drop(gate);
        Ok(InFlightGuard {
            inner: Arc::clone(&self.inner),
        })
    }
}

/// Trims and validates a raw query per contracts §3.7.
///
/// Returns `400 invalid_query` for an empty/whitespace-only query or one over
/// [`SEARCH_QUERY_MAX_CHARS`] Unicode scalar values.
pub fn validate_query(raw: &str) -> Result<String, SearchError> {
    let trimmed = raw.trim();
    let count = trimmed.chars().count();
    if count == 0 || count > SEARCH_QUERY_MAX_CHARS {
        return Err(SearchError::invalid_query());
    }
    Ok(trimmed.to_string())
}

fn default_clock() -> SearchClock {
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
struct CidsEnvelope {
    #[serde(rename = "IdentifierList")]
    identifier_list: Option<CidsList>,
}

#[derive(serde::Deserialize)]
struct CidsList {
    #[serde(rename = "CID")]
    cid: Option<Vec<u64>>,
}

#[derive(serde::Deserialize)]
struct PropertyEnvelope {
    #[serde(rename = "PropertyTable")]
    property_table: Option<PropertyTable>,
}

#[derive(serde::Deserialize)]
struct PropertyTable {
    #[serde(rename = "Properties")]
    properties: Option<Vec<Value>>,
}

enum UpstreamReply {
    Success { status: u16, body: Vec<u8> },
    NotFound,
}

async fn fetch_results(
    client: &Client,
    base_url: &str,
    query: &str,
    max_results: usize,
) -> Result<Vec<SearchResult>, SearchError> {
    if max_results == 0 {
        return Ok(Vec::new());
    }

    let name_url = format!(
        "{base_url}compound/name/{}/cids/JSON",
        percent_encode_segment(query)
    );
    let (name_status, name_body) = match request_json(client, &name_url).await? {
        UpstreamReply::NotFound => return Ok(Vec::new()),
        UpstreamReply::Success { status, body } => (status, body),
    };
    let cids_envelope: CidsEnvelope = serde_json::from_slice(&name_body)
        .map_err(|_| SearchError::upstream_error(Some(name_status)))?;
    let cids = cids_envelope
        .identifier_list
        .and_then(|list| list.cid)
        .ok_or_else(|| SearchError::upstream_error(Some(name_status)))?;

    let mut seen_cids = HashSet::new();
    let selected: Vec<u64> = cids
        .into_iter()
        .filter(|cid| seen_cids.insert(*cid))
        .take(max_results)
        .collect();
    if selected.is_empty() {
        return Ok(Vec::new());
    }

    let cid_list: Vec<String> = selected.iter().map(u64::to_string).collect();
    let properties_url = format!(
        "{base_url}compound/cid/{}/property/{PUBCHEM_PROPERTIES}/JSON",
        cid_list.join(",")
    );
    let (properties_status, properties_body) = match request_json(client, &properties_url).await? {
        UpstreamReply::NotFound => return Ok(Vec::new()),
        UpstreamReply::Success { status, body } => (status, body),
    };
    let property_envelope: PropertyEnvelope = serde_json::from_slice(&properties_body)
        .map_err(|_| SearchError::upstream_error(Some(properties_status)))?;
    let properties = property_envelope
        .property_table
        .and_then(|table| table.properties)
        .ok_or_else(|| SearchError::upstream_error(Some(properties_status)))?;

    let mut results = Vec::new();
    let mut identities = HashSet::new();
    for (index, row) in properties.iter().enumerate() {
        let fallback_cid = selected.get(index).copied();
        if let Some(result) = normalize_record(row, fallback_cid, properties_status)? {
            if identities.insert(result.identity.clone()) {
                results.push(result);
                if results.len() >= max_results {
                    break;
                }
            }
        }
    }
    Ok(results)
}

async fn request_json(client: &Client, url: &str) -> Result<UpstreamReply, SearchError> {
    let response = client.get(url).send().await.map_err(map_request_error)?;
    let status = response.status();
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err(SearchError::upstream_rate_limited(parse_retry_after(
            response.headers(),
        )));
    }
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(UpstreamReply::NotFound);
    }
    if !status.is_success() {
        return Err(SearchError::upstream_error(Some(status.as_u16())));
    }
    let code = status.as_u16();
    let body = read_body(response, code).await?;
    Ok(UpstreamReply::Success { status: code, body })
}

async fn read_body(mut response: UpstreamResponse, status: u16) -> Result<Vec<u8>, SearchError> {
    let mut body = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                if body.len().saturating_add(chunk.len()) > MAX_UPSTREAM_BODY_BYTES {
                    return Err(SearchError::upstream_error(Some(status)));
                }
                body.extend_from_slice(&chunk);
            }
            Ok(None) => return Ok(body),
            Err(error) => return Err(map_request_error(error)),
        }
    }
}

fn map_request_error(error: reqwest::Error) -> SearchError {
    if error.is_timeout() {
        SearchError::timeout()
    } else {
        SearchError::unavailable()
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

fn normalize_record(
    row: &Value,
    fallback_cid: Option<u64>,
    status: u16,
) -> Result<Option<SearchResult>, SearchError> {
    let object = row
        .as_object()
        .ok_or_else(|| SearchError::upstream_error(Some(status)))?;

    let cid = match object.get("CID") {
        Some(Value::Number(number)) => number
            .as_u64()
            .ok_or_else(|| SearchError::upstream_error(Some(status)))?,
        Some(Value::String(text)) => text
            .trim()
            .parse::<u64>()
            .map_err(|_| SearchError::upstream_error(Some(status)))?,
        Some(Value::Null) | None => {
            fallback_cid.ok_or_else(|| SearchError::upstream_error(Some(status)))?
        }
        Some(_) => return Err(SearchError::upstream_error(Some(status))),
    };
    let id = cid.to_string();

    let isomeric = optional_string_field(object, "IsomericSMILES", status)?;
    let canonical = optional_string_field(object, "CanonicalSMILES", status)?;
    let Some(smiles) = isomeric.or(canonical) else {
        return Ok(None);
    };

    let title = optional_string_field(object, "Title", status)?;
    let iupac_name = optional_string_field(object, "IUPACName", status)?;
    let name = title
        .or_else(|| iupac_name.clone())
        .unwrap_or_else(|| format!("PubChem CID {id}"));

    let mut aliases = Vec::new();
    if let Some(iupac) = iupac_name.as_ref() {
        if iupac != &name {
            aliases.push(iupac.clone());
        }
    }

    let molecular_formula = optional_string_field(object, "MolecularFormula", status)?;
    let molecular_weight = optional_number_field(object.get("MolecularWeight"), status)?;
    let upstream_inchikey = optional_string_field(object, "InChIKey", status)?;
    let resolved = resolve_identity("pubchem", &id, &smiles, upstream_inchikey.as_deref());

    Ok(Some(SearchResult {
        source: "pubchem",
        id,
        name,
        aliases,
        smiles,
        inchikey: resolved.inchikey,
        identity: resolved.identity,
        molecular_formula,
        molecular_weight,
        iupac_name,
    }))
}

fn optional_string_field(
    object: &serde_json::Map<String, Value>,
    key: &str,
    status: u16,
) -> Result<Option<String>, SearchError> {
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
        Some(_) => Err(SearchError::upstream_error(Some(status))),
    }
}

fn optional_number_field(value: Option<&Value>, status: u16) -> Result<Option<f64>, SearchError> {
    match value {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(number)) => Ok(number.as_f64().filter(|value| value.is_finite())),
        Some(Value::String(text)) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            Ok(trimmed
                .parse::<f64>()
                .ok()
                .filter(|value| value.is_finite()))
        }
        Some(_) => Err(SearchError::upstream_error(Some(status))),
    }
}

/// Percent-encodes one query as a single URL path segment.
///
/// Keeps RFC 3986 unreserved bytes (`A-Z`, `a-z`, `0-9`, `-`, `.`, `_`, `~`)
/// and encodes every other UTF-8 byte as uppercase `%XX`, so the query text
/// cannot alter the fixed PubChem path or add a query string.
pub(crate) fn percent_encode_segment(input: &str) -> String {
    let mut encoded = String::with_capacity(input.len());
    for byte in input.as_bytes() {
        let unreserved = byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~');
        if unreserved {
            encoded.push(*byte as char);
        } else {
            use std::fmt::Write as _;
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    encoded
}
