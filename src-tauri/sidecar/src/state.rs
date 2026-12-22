//! Shared application state, injected into handlers via `axum::extract::State`.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use crate::service::jobs::JobStore;
use crate::service::ml::catalog::{self, Catalog};
use crate::service::ml::download::DownloadManager;
use crate::service::ml::preload::{elapsed_ms, PreloadReport};
use crate::service::ml::registry::ModelRegistry;
use crate::service::names::NameLookupService;
use crate::service::search::SearchService;

/// Injected into every axum handler.
///
/// # Fields
///
/// * `port` — listening port (used by `transport::info` for `api_path` and by
///   `transport::health`).
/// * `started_at` — when the sidecar began serving, for the health uptime.
/// * `models_dir` — root of the optional model store (`CHEMISTRY_MODELS_DIR`).
/// * `jobs` — in-memory recognition jobs for the Ketcher compatibility routes.
/// * `catalog` — the bundled model catalog, or the actionable error from a
///   broken `CHEMISTRY_MODEL_CATALOG` override.
/// * `downloads` — the process-wide resumable downloader.
/// * `search` — the process-wide PubChem search proxy and rate-limit gate.
/// * `names` — the process-wide PubChem common-name lookup proxy and its
///   in-flight/cooldown rate-limit gate for tab naming.
///
/// The model registry is loaded lazily on first use and cached — including its
/// failure — for the process lifetime, but the install/verify flow can drop a
/// stale cache through [`Self::refresh_and_preload_ocsr`]. Constructing the state
/// never touches the filesystem or ONNX Runtime, so the sidecar starts without
/// models.
#[derive(Clone)]
pub struct AppState {
    pub port: u16,
    pub started_at: Instant,
    pub models_dir: PathBuf,
    jobs: Arc<JobStore>,
    registry: RegistryCache,
    catalog: Arc<Result<Arc<Catalog>, String>>,
    downloads: DownloadManager,
    search: SearchService,
    names: NameLookupService,
}

impl AppState {
    /// Creates the state for a sidecar serving `port` with model root
    /// `models_dir`.
    ///
    /// The catalog comes from `CHEMISTRY_MODEL_CATALOG` when set (a test and
    /// support override) and from the bundled catalog otherwise. An
    /// unreadable or invalid override is stored as an error instead of
    /// panicking, so Indigo keeps serving and the model routes answer `500`.
    pub fn new(port: u16, models_dir: impl Into<PathBuf>) -> Self {
        let state = Self::with_catalog_result(
            port,
            models_dir,
            load_catalog(),
            SearchService::new(),
            NameLookupService::new(),
        );
        state.install_preload_hook();
        state
    }

    /// Creates the state with an explicit catalog.
    ///
    /// The model-delivery tests use this to point the downloader at dummy
    /// artifacts served from loopback, so the suite never reads the checkout's
    /// `models/` and never touches the real network.
    pub fn with_catalog(port: u16, models_dir: impl Into<PathBuf>, catalog: Catalog) -> Self {
        Self::with_catalog_result(
            port,
            models_dir,
            Ok(Arc::new(catalog)),
            SearchService::new(),
            NameLookupService::new(),
        )
    }

    /// Creates the state with an explicit catalog error.
    ///
    /// Test seam for the broken-override contract: the model routes answer the
    /// actionable `500` while `/v2/info` and `/v2/health` degrade to "no
    /// models" without touching the environment.
    #[cfg(test)]
    pub fn with_catalog_error(
        port: u16,
        models_dir: impl Into<PathBuf>,
        message: impl Into<String>,
    ) -> Self {
        Self::with_catalog_result(
            port,
            models_dir,
            Err(message.into()),
            SearchService::new(),
            NameLookupService::new(),
        )
    }

    /// Creates the state with an injected search proxy service.
    ///
    /// Test seam for the molecule-search suite: the PubChem client points at a
    /// loopback stub with injected timeout/clock values. Uses the bundled
    /// catalog and installs no model preload hook.
    #[cfg(test)]
    pub fn with_search(port: u16, models_dir: impl Into<PathBuf>, search: SearchService) -> Self {
        Self::with_catalog_result(
            port,
            models_dir,
            Ok(Arc::new(catalog::bundled_catalog().clone())),
            search,
            NameLookupService::new(),
        )
    }

    /// Creates the state with an injected common-name lookup service.
    ///
    /// Test seam for the tab-naming sidecar suite: the PubChem name client
    /// points at a loopback stub with injected timeout/clock values. Uses the
    /// bundled catalog and installs no model preload hook.
    #[cfg(test)]
    pub fn with_names(port: u16, models_dir: impl Into<PathBuf>, names: NameLookupService) -> Self {
        Self::with_catalog_result(
            port,
            models_dir,
            Ok(Arc::new(catalog::bundled_catalog().clone())),
            SearchService::new(),
            names,
        )
    }

    fn with_catalog_result(
        port: u16,
        models_dir: impl Into<PathBuf>,
        catalog: Result<Arc<Catalog>, String>,
        search: SearchService,
        names: NameLookupService,
    ) -> Self {
        let models_dir = models_dir.into();
        Self {
            port,
            started_at: Instant::now(),
            models_dir: models_dir.clone(),
            jobs: Arc::new(JobStore::new()),
            registry: RegistryCache::new(models_dir),
            catalog: Arc::new(catalog),
            downloads: DownloadManager::new(),
            search,
            names,
        }
    }

    /// Wires the downloader's successful-install hook to the OCSR preload.
    ///
    /// The background worker runs the hook after the manifest is published and
    /// before it reports `ready`, so `/v2/models` only says ready once the
    /// encoder/decoder pair is open (or the preload has failed and reported
    /// why). The hook captures the registry cache, not the whole state, so no
    /// clone cycle is created. Test apps built through
    /// [`Self::with_catalog`] keep the hook off so the model-delivery suite does
    /// not open dummy ONNX graphs.
    fn install_preload_hook(&self) {
        let registry = self.registry.clone();
        self.downloads().set_installed_hook(move || {
            let report = registry.refresh_and_preload();
            log_preload("model install", &report);
        });
    }

    /// Returns the process-wide recognition job store.
    ///
    /// Uploads create jobs and polls read them; both handlers share this one
    /// store through the cloned state.
    pub fn jobs(&self) -> Arc<JobStore> {
        Arc::clone(&self.jobs)
    }

    /// Returns the active model catalog, or the actionable override error.
    ///
    /// The model routes map the error to HTTP `500`; `/v2/info` and
    /// `/v2/health` degrade to "no models installed" instead.
    pub fn catalog(&self) -> anyhow::Result<Arc<Catalog>> {
        match self.catalog.as_ref() {
            Ok(catalog) => Ok(Arc::clone(catalog)),
            Err(message) => Err(anyhow::anyhow!("{message}")),
        }
    }

    /// Returns the shared model downloader.
    ///
    /// Cloning the state shares the same run state and cancellation flag.
    pub fn downloads(&self) -> &DownloadManager {
        &self.downloads
    }

    /// Returns the shared PubChem search proxy service.
    ///
    /// Cloning the state shares the same HTTP client and in-process rate-limit
    /// window, so the in-flight cap and 1 s cooldown are process-wide.
    pub fn search(&self) -> &SearchService {
        &self.search
    }

    /// Returns the shared PubChem common-name lookup proxy service.
    ///
    /// Cloning the state shares the same HTTP client and in-process
    /// rate-limit window, so the in-flight cap and 1 s cooldown are
    /// process-wide and a restart clears them.
    pub fn names(&self) -> &NameLookupService {
        &self.names
    }

    /// Returns the validated model registry, loading it on first use.
    ///
    /// The error is the actionable registry message (manifest path, model root
    /// and `CHEMISTRY_MODELS_DIR`); handlers map it to HTTP 503.
    pub fn model_registry(&self) -> anyhow::Result<Arc<ModelRegistry>> {
        self.registry.get()
    }

    /// Preloads the OCSR pair for the current model root.
    ///
    /// This is the readiness/timing probe from ADR 0013. It reuses the cached
    /// pair when available and never panics: a missing or broken install,
    /// including a missing model root, becomes
    /// [`crate::service::ml::preload::PreloadStatus::Unavailable`] with the
    /// actionable error, so the sidecar keeps serving with recognition reported
    /// as unavailable.
    pub fn preload_ocsr(&self) -> PreloadReport {
        self.registry.preload()
    }

    /// Drops a stale registry and preloads the OCSR pair.
    ///
    /// Called after a successful download/verify, when the manifest or
    /// artifacts may have changed since the registry was cached.
    pub fn refresh_and_preload_ocsr(&self) -> PreloadReport {
        self.registry.refresh_and_preload()
    }

    /// Refreshes only when the cached registry cannot serve the current
    /// install, then preloads.
    ///
    /// This is the no-op download and verify path: an already-open pair is
    /// reused instead of paying the cold load again, while a registry cached
    /// from before the install (error or no OCSR entry) is reloaded.
    pub fn ensure_ocsr_preloaded(&self) -> PreloadReport {
        self.registry.ensure_preload()
    }
}

/// Cached registry result: a loaded registry or its actionable load error.
type CachedRegistry = Result<Arc<ModelRegistry>, String>;

/// Lazily loaded model registry with a droppable cache.
///
/// The registry is expensive to build because it opens the classifier session,
/// so a success is kept. The install/verify flow drops it after the model root
/// changes; a failure is kept until then as well, matching the previous
/// behavior for recognition endpoints. OCSR failures are *not* cached inside a
/// registry (see [`crate::service::ml::registry::ModelRegistry::ocsr`]).
#[derive(Clone)]
struct RegistryCache {
    models_dir: PathBuf,
    loaded: Arc<Mutex<Option<CachedRegistry>>>,
}

impl RegistryCache {
    fn new(models_dir: PathBuf) -> Self {
        Self {
            models_dir,
            loaded: Arc::new(Mutex::new(None)),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Option<CachedRegistry>> {
        self.loaded
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Returns the cached registry, loading it once when absent.
    fn get(&self) -> anyhow::Result<Arc<ModelRegistry>> {
        if let Some(result) = self.lock().as_ref() {
            return result
                .clone()
                .map_err(|message| anyhow::anyhow!("{message}"));
        }

        let loaded = ModelRegistry::load(&self.models_dir)
            .map(Arc::new)
            .map_err(|error| format!("{error:#}"));

        let mut slot = self.lock();
        if let Some(existing) = slot.as_ref() {
            // Another request won the race; use its result.
            return existing
                .clone()
                .map_err(|message| anyhow::anyhow!("{message}"));
        }
        *slot = Some(loaded.clone());
        loaded.map_err(|message| anyhow::anyhow!("{message}"))
    }

    /// Drops the cached registry, success or failure.
    fn reset(&self) {
        *self.lock() = None;
    }

    fn preload(&self) -> PreloadReport {
        let started = Instant::now();
        let registry = match self.get() {
            Ok(registry) => registry,
            Err(error) => {
                return failed_preload(error, started);
            }
        };
        registry.preload_ocsr()
    }

    fn refresh_and_preload(&self) -> PreloadReport {
        self.reset();
        self.preload()
    }

    fn ensure_preload(&self) -> PreloadReport {
        let started = Instant::now();
        let registry = match self.get() {
            Ok(registry) if registry.ocsr_declared() => registry,
            _ => {
                self.reset();
                match self.get() {
                    Ok(registry) => registry,
                    Err(error) => return failed_preload(error, started),
                }
            }
        };
        registry.preload_ocsr()
    }
}

fn failed_preload(error: anyhow::Error, started: Instant) -> PreloadReport {
    let message = format!("{error:#}");
    let rendered = format!(
        "OCSR preload unavailable after {} ms: {message}",
        elapsed_ms(started)
    );
    let safe = crate::observability::scrub_message(&rendered);
    tracing::warn!("{safe} {}", crate::observability::error_event("ml", &safe));
    PreloadReport::unavailable(message, elapsed_ms(started))
}

fn log_preload(trigger: &str, report: &PreloadReport) {
    match report.status {
        crate::service::ml::preload::PreloadStatus::Loaded => tracing::info!(
            "OCSR preload after {trigger}: model {}, {} ms, cached: {} {}",
            report.model.as_deref().unwrap_or("<unknown>"),
            report.elapsed_ms,
            report.cached,
            crate::observability::event_fields(
                "ocsr_preload",
                &[
                    ("state", "loaded".into()),
                    (
                        "model",
                        report.model.clone().unwrap_or_else(|| "<unknown>".into())
                    ),
                    ("elapsed_ms", report.elapsed_ms.to_string()),
                    ("cached", report.cached.to_string()),
                ]
            )
        ),
        crate::service::ml::preload::PreloadStatus::NotDeclared => tracing::info!(
            "OCSR preload after {trigger}: the manifest does not declare the OCSR model {}",
            crate::observability::event_fields(
                "ocsr_preload",
                &[
                    ("state", "not_declared".into()),
                    ("elapsed_ms", report.elapsed_ms.to_string()),
                ]
            )
        ),
        crate::service::ml::preload::PreloadStatus::Unavailable => {
            let message = format!(
                "OCSR preload after {trigger} is unavailable: {}",
                report.error.as_deref().unwrap_or("<unknown>")
            );
            let safe = crate::observability::scrub_message(&message);
            tracing::warn!("{safe} {}", crate::observability::error_event("ml", &safe));
        }
    }
}

/// Loads the catalog override or falls back to the bundled catalog.
fn load_catalog() -> Result<Arc<Catalog>, String> {
    let Some(path) = std::env::var_os("CHEMISTRY_MODEL_CATALOG") else {
        return Ok(Arc::new(catalog::bundled_catalog().clone()));
    };
    let path = PathBuf::from(path);
    let raw = std::fs::read_to_string(&path).map_err(|error| {
        format!(
            "could not read CHEMISTRY_MODEL_CATALOG {}: {error}",
            path.display()
        )
    })?;
    Catalog::from_json(&raw).map(Arc::new).map_err(|error| {
        format!(
            "invalid CHEMISTRY_MODEL_CATALOG {}: {error:#}",
            path.display()
        )
    })
}
