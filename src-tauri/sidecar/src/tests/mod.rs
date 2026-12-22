// Shared utilities for sidecar integration tests.
// Each file in this directory tests a group of endpoints.

mod aromatize;
mod calculate;
mod check;
mod convert;
mod filter;
mod health;
mod info;
mod layout_clean;
// The suite lives in `models.rs`; the module is named `model_delivery` so the
// documented command `cargo test -p indigo-server tests::model_delivery`
// (docs/testing.md §8) selects it.
#[path = "models.rs"]
mod model_delivery;
mod names;
mod ocsr;
mod paths;
mod preload;
mod recognition;
mod render;
mod search;
mod stereochemistry;
mod structural_errors;
mod support;

use axum::{
    body::Body,
    http::{self, Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use std::sync::Once;
use tower::ServiceExt;

use crate::service::ml::catalog::Catalog;
use crate::{build_router, AppState};

static INIT: Once = Once::new();

fn init_tracing() {
    INIT.call_once(|| {
        tracing_subscriber::fmt()
            .with_test_writer()
            .with_max_level(tracing::Level::INFO)
            .init();
    });
}

/// Root of the optional ONNX model store.
///
/// `CHEMISTRY_MODELS_DIR` wins when set (the harness points it at the checkout's
/// gitignored `models/`); otherwise the default is `<repo>/models`. The
/// directory may not exist: a checkout without models must still build and pass
/// the non-gated suite.
pub fn models_dir() -> std::path::PathBuf {
    if let Some(dir) = std::env::var_os("CHEMISTRY_MODELS_DIR") {
        return std::path::PathBuf::from(dir);
    }

    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("the sidecar crate lives at <repo>/src-tauri/sidecar")
        .join("models")
}

/// Builds a test app with all routes, no CORS, using the default model root.
pub fn test_app() -> axum::Router {
    test_app_with_models(models_dir())
}

/// Builds a test app whose classifier resolves models from `models_dir`.
///
/// Use an explicit directory to exercise the missing-model (503) path without
/// depending on the developer's checkout.
pub fn test_app_with_models(models_dir: std::path::PathBuf) -> axum::Router {
    init_tracing();
    let state = AppState::new(9321, models_dir);
    build_router(state)
}

/// Builds a test app with an explicit model catalog and model root.
///
/// Model-delivery tests point both at temporary values, so they never read or
/// write the checkout's `models/` and never touch the real network.
pub fn test_app_with_catalog(models_dir: std::path::PathBuf, catalog: Catalog) -> axum::Router {
    init_tracing();
    let state = AppState::with_catalog(9321, models_dir, catalog);
    build_router(state)
}

/// Builds a test app together with its state, with an explicit catalog.
///
/// The model-delivery tests need the state to inject the downloader's
/// free-space probe; the router and the state share the same download manager.
pub fn test_app_and_state_with_catalog(
    models_dir: std::path::PathBuf,
    catalog: Catalog,
) -> (axum::Router, AppState) {
    init_tracing();
    let state = AppState::with_catalog(9321, models_dir, catalog);
    let app = build_router(state.clone());
    (app, state)
}

/// Builds a test app whose search proxy uses an injected service.
///
/// The search tests point the PubChem client at a loopback stub and inject a
/// deterministic clock/timeout seam, so no test contacts PubChem or another
/// host. The default bundled catalog is used and no model preload hook is
/// installed.
pub fn test_app_with_search(search: crate::service::search::SearchService) -> axum::Router {
    init_tracing();
    let state = AppState::with_search(9321, models_dir(), search);
    build_router(state)
}

/// Builds a test app whose common-name lookup service is injected.
///
/// `POST /v2/names/pubchem` tests point the PubChem name client at a loopback
/// stub and inject a deterministic clock/timeout seam, so no test contacts
/// PubChem or another host. The default bundled catalog is used and no model
/// preload hook is installed.
pub fn test_app_with_names(names: crate::service::names::NameLookupService) -> axum::Router {
    init_tracing();
    let state = AppState::with_names(9321, models_dir(), names);
    build_router(state)
}

/// Builds a test app whose catalog is the injected support-override error.
pub fn test_app_with_catalog_error(models_dir: std::path::PathBuf, message: &str) -> axum::Router {
    init_tracing();
    let state = AppState::with_catalog_error(9321, models_dir, message);
    build_router(state)
}

/// Builds a test app together with its state.
///
/// Tests that stage a terminal recognition job need the same job store the
/// router uses; going through the state's public store accessor keeps the
/// staged job observable through the real GET route.
pub fn test_app_and_state(models_dir: std::path::PathBuf) -> (axum::Router, AppState) {
    init_tracing();
    let state = AppState::new(9321, models_dir);
    let app = build_router(state.clone());
    (app, state)
}

pub async fn post_json(app: &axum::Router, path: &str, body: Value) -> (StatusCode, Value) {
    let req = Request::builder()
        .method(http::Method::POST)
        .uri(path)
        .header("Content-Type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();

    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let body_bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let body: Value = if body_bytes.is_empty() {
        json!({})
    } else {
        serde_json::from_slice(&body_bytes).unwrap_or(Value::Null)
    };
    (status, body)
}

/// Sends a raw body (image bytes) with an explicit `Content-Type`.
pub async fn post_bytes(
    app: &axum::Router,
    path: &str,
    content_type: &str,
    body: Vec<u8>,
) -> (StatusCode, Value) {
    let req = Request::builder()
        .method(http::Method::POST)
        .uri(path)
        .header("Content-Type", content_type)
        .body(Body::from(body))
        .unwrap();

    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let body_bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let body: Value = if body_bytes.is_empty() {
        json!({})
    } else {
        serde_json::from_slice(&body_bytes).unwrap_or(Value::Null)
    };
    (status, body)
}

pub async fn fetch_get(app: &axum::Router, path: &str) -> (StatusCode, Value) {
    let req = Request::builder()
        .method(http::Method::GET)
        .uri(path)
        .body(Body::empty())
        .unwrap();

    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let body_bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let body: Value = serde_json::from_slice(&body_bytes).unwrap_or(Value::Null);
    (status, body)
}

// ── Test molecules ────────────────────────────────────────

pub const BENZENE: &str = "c1ccccc1";
pub const BENZENE_KEKULE: &str = "C1=CC=CC=C1";
pub const CYCLOHEXANE: &str = "C1CCCCC1";
pub const ETHANOL: &str = "CCO";
pub const ACETIC_ACID: &str = "CC(=O)O";
pub const ALANINE: &str = "C[C@H](N)C(=O)O"; // quiral, L-alanina
pub const NOT_A_MOLECULE: &str = "not a molecule at all";
pub const EMPTY: &str = "";
pub const REACTION: &str = "C1=CC=CC=C1>>C1CCCCC1";

// ── Molfiles reales ────────────────────────────────────────────

/// Aspirin (acetylsalicylic acid) in V2000
pub const ASPIRIN_MOL: &str = "\n  -INDIGO-06132615352D\n\n 21 21  0  0  1  0  0  0  0  0999 V2000\n   -0.4230   -1.2970    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    0.4230   -1.2970    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    0.8460   -0.4880    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    0.4230    0.3210    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n   -0.4230    0.3210    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n   -0.8460   -0.4880    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    0.8460    1.2380    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    1.8120    1.2380    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n    0.4230    2.1560    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n   -0.4230    2.1560    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    1.8120   -0.4880    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n    1.8120    0.3210    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n   -0.8460    1.2380    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n   -0.4230   -1.9620    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0\n    0.8460   -1.9620    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0\n   -1.8120   -0.4880    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0\n   -1.8120    1.2380    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0\n   -0.8460    2.8210    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0\n    0.8460    2.8210    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0\n    2.3120   -1.2480    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0\n    2.4780    0.3210    0.0000 H   0  0  0  0  0  0  0  0  0  0  0  0\n  1  2  2  0  0  0  0\n  2  3  1  0  0  0  0\n  3  4  2  0  0  0  0\n  4  5  1  0  0  0  0\n  5  6  2  0  0  0  0\n  1  6  1  0  0  0  0\n  4  7  1  0  0  0  0\n  7  8  2  0  0  0  0\n  7  9  1  0  0  0  0\n  9 10  1  0  0  0  0\n 10 13  1  0  0  0  0\n  3 11  1  0  0  0  0\n 11 12  2  0  0  0  0\n  1 14  1  0  0  0  0\n  2 15  1  0  0  0  0\n  6 16  1  0  0  0  0\n 13 17  1  0  0  0  0\n 10 18  1  0  0  0  0\n  9 19  1  0  0  0  0\n 11 20  1  0  0  0  0\n 12 21  1  0  0  0  0\nM  END\n";

/// Caffeine in V2000
pub const CAFFEINE_MOL: &str = "\n  -INDIGO-06132617352D\n\n 14 15  0  0  1  0  0  0  0  0999 V2000\n    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    0.0000    1.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0\n    1.0000    1.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    2.0000    1.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0\n    2.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    1.0000   -0.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    0.0000    2.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n   -1.0000    1.5000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0\n    3.0000    1.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    3.0000   -0.5000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n    1.0000   -1.5000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n   -1.0000    2.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n   -1.0000    0.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n   -2.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n  1  2  1  0  0  0  0\n  2  3  1  0  0  0  0\n  3  4  2  0  0  0  0\n  4  5  1  0  0  0  0\n  5  6  2  0  0  0  0\n  1  6  1  0  0  0  0\n  2  7  1  0  0  0  0\n  7  8  1  0  0  0  0\n  8 13  2  0  0  0  0\n 13  1  1  0  0  0  0\n  3  9  1  0  0  0  0\n  5 10  2  0  0  0  0\n  6 11  1  0  0  0  0\n  8 12  1  0  0  0  0\n 13 14  1  0  0  0  0\nM  END\n";

// ── Estructuras inválidas ──────────────────────────────────────

/// Molfile con enlace duplicado entre átomos 1 y 2
pub const DUPLICATE_BOND_MOL: &str = "\n  test\n\n  3  3  0  0  0  0  0  0  0  0999 V2000\n    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    1.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    2.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n  1  2  1  0     0  0\n  1  2  1  0     0  0\n  2  3  1  0     0  0\nM  END\n";

/// Molfile with corrupted header (not V2000/V3000)
pub const CORRUPTED_HEADER_MOL: &str = "\n  test\n\n  garbage\n    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n  1  1  1  0     0  0\nM  END\n";

/// SMILES con anillo sin cerrar (inválido)
pub const INVALID_SMILES: &str = "C1CC";
