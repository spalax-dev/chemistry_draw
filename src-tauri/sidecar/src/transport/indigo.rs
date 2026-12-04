//! Handlers for `/v2/indigo/*` endpoints.
//!
//! Each handler delegates to [`indigo_ops`], mapping [`AppError`] to HTTP.

use axum::{
    extract::State,
    http::{header, StatusCode},
    response::{IntoResponse, Json, Response},
};

use crate::error::AppError;
use crate::service::{indigo_ops, types::*};
use crate::state::AppState;

/// `GET /v2/indigo/info` — Indigo version and API path.
///
/// Delegates to [`super::info::get_info`]; the JSON body carries
/// `Indigo.version`, `imago_versions`, `indigo_version` and the `api_path`
/// Ketcher should call. Infallible: no request body and no fallible backend
/// call.
pub async fn get_indigo_info(State(state): State<AppState>) -> Json<serde_json::Value> {
    super::info::get_info(State(state)).await
}

/// `POST /v2/indigo/convert` — converts a structure between formats.
///
/// Request body is [`IndigoRequest`] (`struct`, optional `output_format`
/// defaulting to `chemical/x-mdl-molfile`, `options`). Response is
/// [`IndigoResponse`]: `struct` holds the converted structure and `format`
/// echoes the requested output format.
///
/// Errors: an unreadable input structure maps to
/// [`AppError::BadRequest`]; Indigo session or backend failures map to
/// [`AppError::Internal`].
pub async fn post_convert(
    Json(payload): Json<IndigoRequest>,
) -> Result<Json<IndigoResponse>, AppError> {
    tracing::info!("POST /v2/indigo/convert fmt={}", payload.output_format);
    let result = indigo_ops::convert(&payload.struct_, &payload.output_format)?;
    Ok(Json(IndigoResponse {
        struct_: result,
        format: payload.output_format,
    }))
}

/// `POST /v2/indigo/aromatize` — aromatizes a structure.
///
/// Request body is [`IndigoRequest`] (`struct`, optional `output_format`,
/// `options`). Response is [`IndigoResponse`] with the aromatized `struct` and
/// the echoed `format`.
///
/// Errors: an unreadable input structure maps to [`AppError::BadRequest`];
/// Indigo session or backend failures map to [`AppError::Internal`].
pub async fn post_aromatize(
    Json(payload): Json<IndigoRequest>,
) -> Result<Json<IndigoResponse>, AppError> {
    tracing::info!("POST /v2/indigo/aromatize");
    let result = indigo_ops::aromatize(&payload.struct_, &payload.output_format)?;
    Ok(Json(IndigoResponse {
        struct_: result,
        format: payload.output_format,
    }))
}

/// `POST /v2/indigo/dearomatize` — dearomatizes a structure.
///
/// Request body is [`IndigoRequest`] (`struct`, optional `output_format`,
/// `options`). Response is [`IndigoResponse`] with the dearomatized `struct`
/// and the echoed `format`.
///
/// Errors: an unreadable input structure maps to [`AppError::BadRequest`];
/// Indigo session or backend failures map to [`AppError::Internal`].
pub async fn post_dearomatize(
    Json(payload): Json<IndigoRequest>,
) -> Result<Json<IndigoResponse>, AppError> {
    tracing::info!("POST /v2/indigo/dearomatize");
    let result = indigo_ops::dearomatize(&payload.struct_, &payload.output_format)?;
    Ok(Json(IndigoResponse {
        struct_: result,
        format: payload.output_format,
    }))
}

/// `POST /v2/indigo/layout` — flattens a structure into 2D coordinates.
///
/// Request body is [`IndigoRequest`] (`struct`, optional `output_format`,
/// `options`). Response is [`IndigoResponse`] with the laid-out `struct` and
/// the echoed `format`.
///
/// Errors: an unreadable input structure maps to [`AppError::BadRequest`];
/// Indigo session or backend failures map to [`AppError::Internal`].
pub async fn post_layout(
    Json(payload): Json<IndigoRequest>,
) -> Result<Json<IndigoResponse>, AppError> {
    tracing::info!("POST /v2/indigo/layout");
    let result = indigo_ops::layout(&payload.struct_, &payload.output_format)?;
    Ok(Json(IndigoResponse {
        struct_: result,
        format: payload.output_format,
    }))
}

/// `POST /v2/indigo/clean` — cleans up 2D coordinates.
///
/// Request body is [`IndigoRequest`] (`struct`, optional `output_format`,
/// `options`). Response is [`IndigoResponse`] with the cleaned `struct` and the
/// echoed `format`.
///
/// Errors: an unreadable input structure maps to [`AppError::BadRequest`];
/// Indigo session or backend failures map to [`AppError::Internal`].
pub async fn post_clean(
    Json(payload): Json<IndigoRequest>,
) -> Result<Json<IndigoResponse>, AppError> {
    tracing::info!("POST /v2/indigo/clean");
    let result = indigo_ops::clean(&payload.struct_, &payload.output_format)?;
    Ok(Json(IndigoResponse {
        struct_: result,
        format: payload.output_format,
    }))
}

/// `POST /v2/indigo/calculate_cip` — assigns CIP stereo labels.
///
/// Request body is [`IndigoRequest`] (`struct`, optional `output_format`,
/// `options`). Response is [`IndigoResponse`] with the CIP-annotated `struct`
/// and the echoed `format`.
///
/// Errors: an unreadable input structure maps to [`AppError::BadRequest`];
/// Indigo session or backend failures map to [`AppError::Internal`].
pub async fn post_calculate_cip(
    Json(payload): Json<IndigoRequest>,
) -> Result<Json<IndigoResponse>, AppError> {
    tracing::info!("POST /v2/indigo/calculate_cip");
    let result = indigo_ops::calculate_cip(&payload.struct_, &payload.output_format)?;
    Ok(Json(IndigoResponse {
        struct_: result,
        format: payload.output_format,
    }))
}

/// `POST /v2/indigo/automap` — maps atoms between a reaction's reactants and
/// products.
///
/// Request body is [`IndigoRequest`] where `struct` holds the reaction
/// (RXN/SMILES) and `output_format` the desired form. Response is
/// [`IndigoResponse`] with the mapped reaction and the echoed `format`.
///
/// Errors: an unreadable reaction maps to [`AppError::BadRequest`]; Indigo
/// session or backend failures map to [`AppError::Internal`].
pub async fn post_automap(
    Json(payload): Json<IndigoRequest>,
) -> Result<Json<IndigoResponse>, AppError> {
    tracing::info!("POST /v2/indigo/automap");
    let result = indigo_ops::automap(&payload.struct_, &payload.output_format)?;
    Ok(Json(IndigoResponse {
        struct_: result,
        format: payload.output_format,
    }))
}

/// `POST /v2/indigo/render` — renders a structure to a raster or SVG image.
///
/// Request body is [`RenderRequest`] (`struct`, optional `output_format`
/// defaulting to `image/svg+xml`, `query`, `options`). The response is a
/// `text/plain` body containing the image bytes encoded as standard base64;
/// the content type is taken from `options["render-output-format"]`
/// (`image/png;base64` for `png`, `image/svg+xml;base64` for `svg`) and falls
/// back to `output_format` when absent.
///
/// Errors: an unreadable input structure maps to [`AppError::BadRequest`];
/// Indigo session or backend failures map to [`AppError::Internal`].
pub async fn post_render(Json(payload): Json<RenderRequest>) -> Result<Response, AppError> {
    let fmt = match payload
        .options
        .get("render-output-format")
        .and_then(|v| v.as_str())
    {
        Some("png") => "image/png;base64",
        Some("svg") => "image/svg+xml;base64",
        Some(other) => other,
        None => &payload.output_format,
    };
    tracing::info!("POST /v2/indigo/render fmt={fmt}");

    let (buf, _) = indigo_ops::render(&payload.struct_, fmt)?;
    tracing::info!("render buf size={}", buf.len());

    use base64::Engine;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
    Ok((StatusCode::OK, [(header::CONTENT_TYPE, "text/plain")], b64).into_response())
}

/// `POST /v2/indigo/calculate` — computes molecular properties.
///
/// Request body is [`CalculateRequest`] (`struct`, `properties` defaulting to
/// `["molecular-weight"]`, `options`). Response is [`CalculateResponse`] with
/// one optional field per requested property
/// (`molecular-weight`, `gross`, `most-abundant-mass`, `monoisotopic-mass`,
/// `mass-composition`); unrequested fields are omitted.
///
/// Errors: an unreadable input structure maps to [`AppError::BadRequest`];
/// Indigo session or backend failures map to [`AppError::Internal`].
pub async fn post_calculate(
    Json(payload): Json<CalculateRequest>,
) -> Result<Json<CalculateResponse>, AppError> {
    tracing::info!("POST /v2/indigo/calculate props={:?}", payload.properties);
    Ok(Json(indigo_ops::calculate(
        &payload.struct_,
        &payload.properties,
    )?))
}

/// `POST /v2/indigo/check` — runs validation checks on a structure.
///
/// Request body is [`CheckRequest`] (`struct`, `types` defaulting to the full
/// Indigo check list, `options`). The service injects the `valence` and
/// `chiral_flag` checks Ketcher sometimes omits. The response body is the
/// Indigo check report serialized as JSON, sent as `application/json`.
///
/// Errors: an unreadable input structure maps to [`AppError::BadRequest`];
/// Indigo session or backend failures map to [`AppError::Internal`].
pub async fn post_check(Json(payload): Json<CheckRequest>) -> Result<Response, AppError> {
    let result = indigo_ops::check(&payload.struct_, &payload.types)?;
    Ok((
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/json")],
        result,
    )
        .into_response())
}
