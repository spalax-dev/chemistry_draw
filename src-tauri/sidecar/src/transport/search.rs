//! `POST /v2/search/pubchem` — the single online molecule-search proxy route
//! (ADR 0019, contracts §3.7).
//!
//! Request body is exactly `{ "query": "<string>" }`; other fields are
//! ignored and never forwarded. `query` is required, trimmed and 1–256 Unicode
//! characters; malformed JSON, a non-object body, a non-string/missing query
//! or an empty/over-long trimmed query is `400 invalid_query` with the search
//! error envelope and no upstream call.
//!
//! The handler delegates the PubChem client, 5 s total timeout, in-process
//! rate limit, normalization, identity helper and redacted failure logging to
//! [`crate::service::search`]. Success is `200 { "results": [...] }` (at most
//! 10 normalized results; no match is an empty array, not an error). Errors
//! are `{ "error", "code", "retry_after_seconds" }` with
//! `400 invalid_query`, `429 rate_limited` or `503
//! timeout | unavailable | upstream_error`; the message never contains the
//! query, upstream URL or raw response body.

use axum::body::Bytes;
use axum::extract::State;
use axum::Json;
use serde_json::Value;

use crate::service::search::{validate_query, SearchError, SearchResponse};
use crate::state::AppState;

/// `POST /v2/search/pubchem` — normalized PubChem lookup through the proxy.
///
/// Parses only `query` from the JSON object, validates it and runs the
/// service. Any parse/validation failure answers `400 invalid_query` without
/// touching the network.
pub async fn post_search(
    State(state): State<AppState>,
    body: Bytes,
) -> Result<Json<SearchResponse>, SearchError> {
    tracing::info!("POST /v2/search/pubchem");
    let query = parse_query(&body)?;
    let response = state.search().search(&query).await?;
    Ok(Json(response))
}

/// Extracts and validates the trimmed query from the JSON body.
///
/// Only the `query` field is read; unknown fields are ignored and never
/// forwarded. Malformed JSON, non-object bodies and missing/non-string
/// queries all map to `invalid_query`.
fn parse_query(body: &[u8]) -> Result<String, SearchError> {
    let value: Value = serde_json::from_slice(body).map_err(|_| SearchError::invalid_query())?;
    let object = value.as_object().ok_or_else(SearchError::invalid_query)?;
    let raw = object
        .get("query")
        .and_then(Value::as_str)
        .ok_or_else(SearchError::invalid_query)?;
    validate_query(raw)
}
