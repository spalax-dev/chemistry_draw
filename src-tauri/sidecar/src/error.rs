//! Application error type.
//!
//! Each variant maps to a distinct HTTP status code via [`IntoResponse`].

use axum::{
    http::StatusCode,
    response::{IntoResponse, Json},
};
use serde::Serialize;

/// Error propagated from service to transport.
///
/// | Variant | HTTP | Meaning |
/// |---------|------|---------|
/// | `BadRequest` | 400 | Invalid input (bad SMILES, undecodable image, etc.) |
/// | `NotFound` | 404 | Resource not found |
/// | `Conflict` | 409 | Operation conflicts with the current state (download/verify active) |
/// | `Unprocessable` | 422 | Input understood, result cannot be produced (incomplete OCSR decode) |
/// | `ServiceUnavailable` | 503 | Model missing, corrupt or contract mismatch |
/// | `Internal` | 500 | Native library error, I/O error, etc. |
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    /// Invalid input from the client.
    #[error("bad request: {0}")]
    BadRequest(String),

    /// Requested resource does not exist.
    #[error("not found: {0}")]
    NotFound(String),

    /// The request conflicts with the current server state.
    ///
    /// Used by the model routes: a download or verify is already running, a
    /// cancel has nothing to cancel, or the installed catalog is newer than
    /// the bundled one. The current status stays available from
    /// `GET /v2/models`.
    #[error("conflict: {0}")]
    Conflict(String),

    /// The input was understood but the requested result cannot be produced.
    ///
    /// Used when an OCSR decode reaches `max_len` without its end token: an
    /// unfinished structure is not a result. The body carries the actionable
    /// cause; this is a client-facing outcome, not an internal failure, so it is
    /// logged at `warn!` level.
    #[error("unprocessable: {0}")]
    Unprocessable(String),

    /// The inference model is not usable: missing, corrupt or incompatible.
    ///
    /// This is a configuration problem, not an internal failure, so it is not
    /// logged at `error!` level and keeps the actionable cause in the body.
    #[error("service unavailable: {0}")]
    ServiceUnavailable(String),

    /// Unexpected backend failure. Logged at `error!` level.
    #[error("internal error: {0}")]
    Internal(String),
}

impl AppError {
    /// Builds a [`AppError::BadRequest`], which responds with **HTTP 400**.
    ///
    /// Choose it when the client supplied unusable input — malformed SMILES,
    /// an unknown output format, or a structure the native library refuses to
    /// parse — where retrying the same request cannot succeed.
    pub fn bad_request(e: impl std::fmt::Display) -> Self {
        Self::BadRequest(e.to_string())
    }
    /// Builds a [`AppError::NotFound`], which responds with **HTTP 404**.
    ///
    /// Choose it when a path or body references a resource that does not
    /// exist, such as an unknown upload/job id.
    pub fn not_found(msg: impl Into<String>) -> Self {
        Self::NotFound(msg.into())
    }
    pub fn unprocessable(e: impl std::fmt::Display) -> Self {
        Self::Unprocessable(e.to_string())
    }
    pub fn service_unavailable(e: impl std::fmt::Display) -> Self {
        Self::ServiceUnavailable(e.to_string())
    }
    pub fn conflict(e: impl std::fmt::Display) -> Self {
        Self::Conflict(e.to_string())
    }
    /// Builds a [`AppError::Internal`], which responds with **HTTP 500**.
    ///
    /// Choose it for backend failures that are not the client's fault — a
    /// native Indigo error, a missing library or an I/O failure. The message is
    /// logged at `error!` level by [`IntoResponse`]; never leak secrets in it.
    pub fn internal(e: impl std::fmt::Display) -> Self {
        Self::Internal(e.to_string())
    }
}

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

impl IntoResponse for AppError {
    fn into_response(self) -> axum::response::Response {
        let (status, msg) = match &self {
            AppError::BadRequest(m) => (StatusCode::BAD_REQUEST, m.clone()),
            AppError::NotFound(m) => (StatusCode::NOT_FOUND, m.clone()),
            AppError::Conflict(m) => (StatusCode::CONFLICT, m.clone()),
            AppError::Unprocessable(m) => (StatusCode::UNPROCESSABLE_ENTITY, m.clone()),
            AppError::ServiceUnavailable(m) => (StatusCode::SERVICE_UNAVAILABLE, m.clone()),
            AppError::Internal(m) => (StatusCode::INTERNAL_SERVER_ERROR, m.clone()),
        };
        let message = crate::observability::scrub_message(&self.to_string());
        match &self {
            // An incomplete decode and a missing/corrupt model are expected,
            // actionable outcomes, not internal failures: WARN with the cause so
            // the log keeps the message the body reports.
            AppError::Unprocessable(_) => {
                tracing::warn!(
                    "{message} {}",
                    crate::observability::error_event("recognition", &message)
                )
            }
            AppError::ServiceUnavailable(_) => {
                tracing::warn!(
                    "{message} {}",
                    crate::observability::error_event("ml", &message)
                )
            }
            AppError::Internal(_) => {
                tracing::error!(
                    "{message} {}",
                    crate::observability::error_event("transport", &message)
                )
            }
            AppError::BadRequest(_) | AppError::NotFound(_) | AppError::Conflict(_) => {}
        }
        (status, Json(ErrorBody { error: msg })).into_response()
    }
}

impl From<anyhow::Error> for AppError {
    fn from(e: anyhow::Error) -> Self {
        AppError::Internal(e.to_string())
    }
}
