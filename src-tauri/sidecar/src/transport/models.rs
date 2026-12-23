//! Model delivery routes (B3): `GET /v2/models`, `POST /v2/models/download`,
//! `POST /v2/models/download/cancel` and `POST /v2/models/verify`.
//!
//! Handlers only resolve the active catalog, map downloader outcomes to HTTP
//! and serialize the service DTOs. `GET /v2/models` answers `200` even with no
//! model root, manifest or models; a broken `CHEMISTRY_MODEL_CATALOG` override
//! is the documented `500`. Downloads never block the handler: the worker runs
//! in the background and the client polls `GET /v2/models`.
//!
//! The install and verify boundaries also preload the OCSR model pair, per ADR
//! 0013 (performance baseline and gate): the first recognition must not pay the
//! ~92 s cold load. `POST /v2/models/download` preloads on the already-current
//! no-op path; the background worker runs the same preload before it reports
//! `ready`, so the status is the readiness signal. `POST /v2/models/verify`
//! returns an `ocsr_preload` object with the status, the elapsed milliseconds
//! and whether the pair was already cached, and it always answers `200` when
//! hashing succeeds: absent or broken models are reported as `unavailable`
//! rather than turning the request into an error.

use std::sync::Arc;

use axum::{extract::State, http::StatusCode, Json};
use serde::Serialize;

use crate::error::AppError;
use crate::service::ml::download::{ModelsStatus, StartError, StartOutcome, VerifyReport};
use crate::service::ml::preload::PreloadReport;
use crate::state::AppState;

/// `GET /v2/models` — catalog and download status.
pub async fn get_models(State(state): State<AppState>) -> Result<Json<ModelsStatus>, AppError> {
    tracing::info!("GET /v2/models");
    let catalog = state.catalog().map_err(AppError::internal)?;
    Ok(Json(
        state.downloads().models_status(&state.models_dir, &catalog),
    ))
}

/// `POST /v2/models/download` — starts or resumes a run (`202`), or is a
/// no-op when the install is already current (`200`).
pub async fn post_download(
    State(state): State<AppState>,
) -> Result<(StatusCode, Json<ModelsStatus>), AppError> {
    tracing::info!("POST /v2/models/download");
    let catalog = state.catalog().map_err(AppError::internal)?;

    let outcome = state
        .downloads()
        .start(state.models_dir.clone(), Arc::clone(&catalog))
        .await
        .map_err(start_error)?;

    // A no-op means the install is already current, so this request is the
    // install boundary that preloads the pair (ADR 0013). A started run
    // preloads from the worker before it reports `ready`.
    if outcome == StartOutcome::Noop {
        let report = state.ensure_ocsr_preloaded();
        tracing::info!(
            "model install was current; OCSR preload status {:?} in {} ms",
            report.status,
            report.elapsed_ms
        );
    }

    let status = state.downloads().models_status(&state.models_dir, &catalog);
    let code = match outcome {
        StartOutcome::Started => StatusCode::ACCEPTED,
        StartOutcome::Noop => StatusCode::OK,
    };
    Ok((code, Json(status)))
}

/// `POST /v2/models/download/cancel` — requests cancellation (`202`) or
/// conflicts when nothing is downloading (`409`).
pub async fn post_cancel(
    State(state): State<AppState>,
) -> Result<(StatusCode, Json<ModelsStatus>), AppError> {
    tracing::info!("POST /v2/models/download/cancel");
    let catalog = state.catalog().map_err(AppError::internal)?;

    state.downloads().cancel().map_err(start_error)?;

    Ok((
        StatusCode::ACCEPTED,
        Json(state.downloads().models_status(&state.models_dir, &catalog)),
    ))
}

/// `POST /v2/models/verify` — hashes the installed artifacts and returns the
/// report; a running download is a conflict (`409`).
///
/// A passing report also preloads the OCSR pair (ADR 0013) and returns the
/// readiness/timing signal as `ocsr_preload`. A failing report does not refresh
/// the registry: it only probes the current pair, so missing models come back
/// as `unavailable` without blocking the sidecar.
pub async fn post_verify(State(state): State<AppState>) -> Result<Json<VerifyResponse>, AppError> {
    tracing::info!("POST /v2/models/verify");
    let catalog = state.catalog().map_err(AppError::internal)?;

    if state.downloads().is_active() {
        return Err(AppError::conflict(
            "a model download is running; wait for it to finish or POST \
             /v2/models/download/cancel",
        ));
    }

    let report = state
        .downloads()
        .verify(&state.models_dir, &catalog)
        .await
        .map_err(AppError::internal)?;

    tracing::info!(
        "model verify ok={} checked_bytes={} {}",
        report.ok,
        report.checked_bytes,
        crate::observability::event_fields(
            "model_verify",
            &[
                ("ok", report.ok.to_string()),
                ("catalog_version", report.catalog_version.to_string()),
                ("checked_bytes", report.checked_bytes.to_string()),
            ]
        )
    );

    // The preload is bounded to the install/verify flow. On a passing report
    // the registry may be stale (models were just repaired), so refresh it;
    // on a failing report only probe the current registry so a missing install
    // reports `unavailable` instead of failing the verify request.
    let ocsr_preload = if report.ok {
        state.ensure_ocsr_preloaded()
    } else {
        state.preload_ocsr()
    };

    Ok(Json(VerifyResponse {
        report,
        ocsr_preload,
    }))
}

/// `POST /v2/models/verify` body: the artifact report plus the OCSR preload
/// readiness signal.
#[derive(Debug, Serialize)]
pub struct VerifyResponse {
    /// Artifact checks, flattened so the published report shape is unchanged.
    #[serde(flatten)]
    pub report: VerifyReport,
    /// Whether the OCSR pair is ready, not declared or unavailable, with the
    /// cold/warm timing signal.
    pub ocsr_preload: PreloadReport,
}

fn start_error(error: StartError) -> AppError {
    match error {
        StartError::Conflict(message) => AppError::conflict(message),
        StartError::Other(error) => AppError::internal(error),
    }
}
