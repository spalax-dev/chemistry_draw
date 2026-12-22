//! `POST /v2/names/pubchem` — the single online PubChem common-name lookup
//! proxy route for tab naming (ADR 0020, contracts §3.8).
//!
//! Request body is exactly `{ "identity": "smiles:<canonical SMILES>" }`;
//! other fields are ignored and never forwarded. `identity` is a required,
//! trimmed string carrying the `smiles:` namespace prefix and a non-empty
//! canonical SMILES within the documented 1–4096 character bound.
//!
//! Malformed JSON, a non-object body, a missing/non-string identity or an
//! invalid identity is `400 invalid_identity` with the name-lookup error
//! envelope and no upstream call. The handler delegates the PubChem client,
//! 5 s total timeout, process-wide in-flight/cooldown rate limit,
//! found/no-match normalization and privacy-safe failure logging to
//! [`crate::service::names`]. Success is
//! `200 { "identity", "source": "pubchem", "name" }` where `name` is `null`
//! for a completed no-match (not an error). Errors are
//! `{ "error", "code", "retry_after_seconds" }` with `400 invalid_identity`,
//! `429 rate_limited` or `503 timeout | unavailable | upstream_error`; the
//! message never contains the identity/SMILES, upstream URL or raw body.

use axum::body::Bytes;
use axum::extract::State;
use axum::Json;
use serde_json::Value;

use crate::service::names::{validate_identity, NameLookupError, NameLookupResponse};
use crate::state::AppState;

/// `POST /v2/names/pubchem` — normalized PubChem common-name lookup.
///
/// Parses only `identity` from the JSON object, validates it and runs the
/// service. Any parse/validation failure answers `400 invalid_identity`
/// without touching the network. The response and failure logs never contain
/// document content, images, file paths, tab names or secrets.
pub async fn post_names(
    State(state): State<AppState>,
    body: Bytes,
) -> Result<Json<NameLookupResponse>, NameLookupError> {
    tracing::info!("POST /v2/names/pubchem");
    let identity = parse_identity(&body)?;
    let response = state.names().lookup(&identity).await?;
    Ok(Json(response))
}

/// Extracts and validates the trimmed identity from the JSON body.
///
/// Only the `identity` field is read; unknown fields are ignored and never
/// forwarded. Malformed JSON, non-object bodies and missing/non-string
/// identities all map to `invalid_identity`.
fn parse_identity(body: &[u8]) -> Result<String, NameLookupError> {
    let value: Value =
        serde_json::from_slice(body).map_err(|_| NameLookupError::invalid_identity())?;
    let object = value
        .as_object()
        .ok_or_else(NameLookupError::invalid_identity)?;
    let raw = object
        .get("identity")
        .and_then(Value::as_str)
        .ok_or_else(NameLookupError::invalid_identity)?;
    validate_identity(raw)
}
