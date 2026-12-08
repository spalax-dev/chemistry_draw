//! Tests for the OCSR install/verify preload (ADR 0013).
//!
//! Three properties are pinned:
//!
//! - a successful preload loads the pair only once and later calls reuse it;
//! - absent models report `unavailable` without blocking or panicking;
//! - a failed preload leaves the cache empty, so a later inference/preload
//!   retries instead of inheriting the failure.
//!
//! The real OCSR pair is gitignored and absent in CI, so the "loads once" and
//! "retry after failure" cases exercise the same [`PreloadSlot`] the registry
//! uses, plus a registry-level retry against a staged manifest whose artifact
//! changes between calls. The endpoint test uses the real verify route with an
//! absent model root.

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::StatusCode;
use serde_json::{json, Value};

use crate::service::ml::preload::{PreloadSlot, PreloadStatus};
use crate::service::ml::registry::ModelRegistry;
use crate::tests::model_delivery::installed_model_root;
use crate::tests::*;

/// A model root that must not exist, so the registry reports a configuration
/// error instead of reading the checkout's `models/`.
fn absent_root(label: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock must be after the UNIX epoch")
        .as_nanos();
    let path = std::env::temp_dir().join(format!(
        "chemistry-draw-preload-{}-{label}-{nanos}",
        std::process::id()
    ));
    assert!(
        !path.exists(),
        "test needs an absent model directory: {path:?}"
    );
    path
}

/// A successful preload stores the pair once; a second call reuses it.
#[test]
fn test_preload_installed_models_load_pair_once() {
    let slot: PreloadSlot<&str> = PreloadSlot::new();
    let loads = Arc::new(AtomicUsize::new(0));

    let counter = Arc::clone(&loads);
    let first = slot.get_or_try_init(|| {
        counter.fetch_add(1, Ordering::SeqCst);
        Ok::<_, String>("encoder/decoder pair")
    });
    assert_eq!(
        first.copied(),
        Ok("encoder/decoder pair"),
        "the first successful load must return the pair"
    );

    let counter = Arc::clone(&loads);
    let second = slot.get_or_try_init(|| {
        counter.fetch_add(1, Ordering::SeqCst);
        Ok::<_, String>("a second, different pair")
    });
    assert_eq!(
        second.copied(),
        Ok("encoder/decoder pair"),
        "a cached pair must be reused, not replaced by a second load"
    );
    assert_eq!(
        loads.load(Ordering::SeqCst),
        1,
        "an installed pair must be loaded exactly once"
    );
    assert!(slot.is_loaded(), "the loaded pair must be observable");
}

/// A failed preload is not cached: the next attempt retries and can succeed.
#[test]
fn test_preload_failure_does_not_poison_later_inference() {
    let slot: PreloadSlot<&str> = PreloadSlot::new();

    let failed = slot.get_or_try_init(|| Err::<&str, _>("cold load failed"));
    assert_eq!(failed.copied(), Err("cold load failed"));
    assert!(
        !slot.is_loaded(),
        "a failed preload must leave the slot empty for a retry"
    );

    let recovered = slot.get_or_try_init(|| Ok::<_, &str>("encoder/decoder pair"));
    assert_eq!(
        recovered.copied(),
        Ok("encoder/decoder pair"),
        "a later inference must be able to load the pair after a failed preload"
    );
}

/// The registry retries after a failed preload instead of caching the error.
///
/// The staged install is first missing its encoder, then the artifact is
/// restored. Both attempts fail (the fixture is not a real ONNX graph), but the
/// second error must come from the next stage of loading, proving the loader ran
/// again rather than returning the cached "missing artifact" failure.
#[test]
fn test_preload_registry_retries_after_failed_preload() {
    let root = installed_model_root("preload-retry");

    // The OCSR entry is parsed by `ModelRegistry::load`; drop the classifier so
    // the registry does not try to open the dummy classifier graph first.
    let manifest_path = root.path().join("manifest.json");
    let raw = fs::read_to_string(&manifest_path).expect("the staged manifest must be readable");
    let mut manifest: Value =
        serde_json::from_str(&raw).expect("the staged manifest must be valid JSON");
    manifest["models"]
        .as_object_mut()
        .expect("the staged manifest must carry a models map")
        .remove("image-classifier");
    fs::write(&manifest_path, manifest.to_string())
        .expect("the OCSR-only manifest must be written");

    let encoder = root.path().join("ocsr-handdrawn-fp32/encoder.onnx");
    let encoder_bytes = fs::read(&encoder).expect("the staged encoder must exist");
    fs::remove_file(&encoder).expect("the staged encoder must be removable");

    let registry =
        ModelRegistry::load(&root.path()).expect("the OCSR-only manifest must load a registry");

    let first = registry.preload_ocsr();
    assert_eq!(
        first.status,
        PreloadStatus::Unavailable,
        "a missing encoder must report unavailable, not panic"
    );
    let first_error = first
        .error
        .expect("an unavailable preload must carry the actionable error");
    assert!(
        first_error.contains("missing"),
        "the first failure must name the missing artifact, got: {first_error}"
    );

    fs::write(&encoder, encoder_bytes).expect("the staged encoder must be restorable");
    let second = registry.preload_ocsr();
    assert_eq!(
        second.status,
        PreloadStatus::Unavailable,
        "the restored dummy artifact is still not a loadable graph"
    );
    let second_error = second
        .error
        .expect("the retried preload must carry the actionable error");
    assert_ne!(
        first_error, second_error,
        "the second preload must run the loader again instead of returning the cached failure"
    );
    assert!(
        !second_error.contains("is missing"),
        "the retry must move past the missing-artifact failure, got: {second_error}"
    );
}

/// Missing models are reported as `unavailable` by verify without blocking or
/// turning the request into an error.
#[tokio::test]
async fn test_preload_missing_models_report_unavailable_without_blocking() {
    let app = test_app_with_models(absent_root("missing-models"));

    let (status, body) = post_json(&app, "/v2/models/verify", json!({})).await;

    assert_eq!(
        status,
        StatusCode::OK,
        "verify must answer 200 even when the models are absent, got: {body}"
    );
    assert_eq!(
        body["ok"], false,
        "an absent install must still report a failed verification, got: {body}"
    );
    assert_eq!(
        body["ocsr_preload"]["status"], "unavailable",
        "an absent OCSR pair must be reported as unavailable, got: {body}"
    );
    assert_eq!(
        body["ocsr_preload"]["model"],
        Value::Null,
        "an unavailable pair has no provenance id, got: {body}"
    );
    assert_eq!(
        body["ocsr_preload"]["cached"], false,
        "an absent pair was never cached, got: {body}"
    );
    let error = body["ocsr_preload"]["error"]
        .as_str()
        .unwrap_or_else(|| panic!("an unavailable preload must carry an error, got: {body}"));
    assert!(
        error.contains("CHEMISTRY_MODELS_DIR"),
        "the error must keep the actionable model-root hint, got: {error}"
    );
    let elapsed = body["ocsr_preload"]["elapsed_ms"]
        .as_u64()
        .unwrap_or_else(|| panic!("the preload must report elapsed_ms, got: {body}"));
    assert!(
        elapsed < 10_000,
        "reporting missing models must not block on a model load, took {elapsed} ms"
    );
}
