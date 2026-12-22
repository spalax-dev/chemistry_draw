//! Model-pair preloading: single-flight loading and the readiness report.
//!
//! ADR 0013 (performance baseline and gate) records that the OCSR
//! encoder/decoder pair took about 92 s to open on the first recognition of the
//! 2026-11 close machine. The pair therefore preloads on **model install/verify**
//! instead of on the first recognition: the user is already waiting for the
//! model transaction, and the first recognition no longer pays the cold load.
//!
//! This module owns the two pieces that make that decision safe:
//!
//! - [`PreloadSlot`] caches a successful load for the process lifetime but does
//!   **not** cache a failure. A preload that fails (runtime missing, artifact
//!   corrupt, graph contract broken) leaves the slot empty, so a later
//!   recognition or a later install/verify retries instead of inheriting a
//!   poisoned cache.
//! - [`PreloadReport`] is the readiness/timing signal. `status` says whether the
//!   pair is ready, the manifest does not declare it, or it is unavailable;
//!   `elapsed_ms` and `cached` separate the cold load from a reused session.
//!   `POST /v2/models/verify` returns it inline and every trigger logs it, so a
//!   measurement driver can time the cold load without conflating it with warm
//!   inference.
//!
//! Every failure is reported as [`PreloadStatus::Unavailable`] with the
//! actionable error. The sidecar never blocks startup and never panics: when
//! the models are absent the slot simply stays empty and the model endpoints
//! keep answering `503`, exactly as they did before the preload existed.

use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use serde::Serialize;

/// A lazily initialised value that caches only success.
///
/// The first successful [`Self::get_or_try_init`] stores its value; later calls
/// return it without invoking the loader. A failing call returns the error and
/// stores nothing, so the next call retries. The mutex only serialises the
/// initialisation; once the value exists the fast path is a plain [`OnceLock`]
/// read.
pub struct PreloadSlot<T> {
    value: OnceLock<T>,
    init: Mutex<()>,
}

impl<T> Default for PreloadSlot<T> {
    fn default() -> Self {
        Self::new()
    }
}

impl<T> PreloadSlot<T> {
    /// Creates an empty slot.
    pub const fn new() -> Self {
        Self {
            value: OnceLock::new(),
            init: Mutex::new(()),
        }
    }

    /// Returns the cached value, if a load has already succeeded.
    pub fn get(&self) -> Option<&T> {
        self.value.get()
    }

    /// True when a load has already succeeded.
    pub fn is_loaded(&self) -> bool {
        self.value.get().is_some()
    }

    /// Returns the cached value, or runs `load` once and caches its success.
    ///
    /// Unlike [`OnceLock::get_or_init`], an error is not cached: the slot stays
    /// empty and the next call retries. A concurrent caller that loses the
    /// initialisation race re-reads the slot after the winner stores the value.
    pub fn get_or_try_init<E, F>(&self, load: F) -> std::result::Result<&T, E>
    where
        F: FnOnce() -> std::result::Result<T, E>,
    {
        if let Some(value) = self.value.get() {
            return Ok(value);
        }

        let _guard = self
            .init
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());

        if let Some(value) = self.value.get() {
            return Ok(value);
        }

        let value = load()?;
        let _ = self.value.set(value);
        Ok(self
            .value
            .get()
            .expect("the value was stored immediately before this read"))
    }
}

/// Readiness of the OCSR model pair after a preload attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PreloadStatus {
    /// The encoder/decoder pair is open and cached (or was already cached).
    Loaded,
    /// The manifest does not declare the OCSR model.
    NotDeclared,
    /// The models are absent, corrupt or the runtime cannot open them.
    Unavailable,
}

/// Readiness and timing signal for one OCSR preload attempt.
///
/// `elapsed_ms` includes hashing the artifacts, validating both graph contracts
/// and creating the sessions. `cached` is true when the pair was already open
/// before this call, which is the difference between the reported cold load and
/// warm reuse. A failed preload never panics and never blocks startup; it
/// reports [`PreloadStatus::Unavailable`] with the actionable `error`.
#[derive(Debug, Clone, Serialize)]
pub struct PreloadReport {
    /// Whether the pair is ready, absent from the manifest or unavailable.
    pub status: PreloadStatus,
    /// Provenance id of the loaded pair, when `status` is `loaded`.
    pub model: Option<String>,
    /// Wall-clock duration of the attempt, in milliseconds.
    pub elapsed_ms: u64,
    /// True when the pair was already cached before this attempt.
    pub cached: bool,
    /// Actionable failure message, when `status` is `unavailable`.
    pub error: Option<String>,
}

impl PreloadReport {
    /// Builds the report for a pair that is now loaded.
    pub fn loaded(model: impl Into<String>, elapsed_ms: u64, cached: bool) -> Self {
        Self {
            status: PreloadStatus::Loaded,
            model: Some(model.into()),
            elapsed_ms,
            cached,
            error: None,
        }
    }

    /// Builds the report for a manifest without an OCSR entry.
    pub fn not_declared(elapsed_ms: u64) -> Self {
        Self {
            status: PreloadStatus::NotDeclared,
            model: None,
            elapsed_ms,
            cached: false,
            error: None,
        }
    }

    /// Builds the report for a preload that could not open the pair.
    pub fn unavailable(error: impl Into<String>, elapsed_ms: u64) -> Self {
        Self {
            status: PreloadStatus::Unavailable,
            model: None,
            elapsed_ms,
            cached: false,
            error: Some(error.into()),
        }
    }

    /// True when the pair is ready for inference.
    pub fn is_loaded(&self) -> bool {
        self.status == PreloadStatus::Loaded
    }
}

/// Milliseconds elapsed since `started`, saturating at `u64::MAX`.
pub fn elapsed_ms(started: Instant) -> u64 {
    u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX)
}
