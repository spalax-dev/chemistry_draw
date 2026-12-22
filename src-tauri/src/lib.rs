//! Tauri host for Zuro (ADR 0016).
//!
//! Owns the desktop application lifecycle only; it does no chemistry. It
//! registers the logging, opener, dialog, filesystem and shell plugins, picks a
//! free port, spawns the `indigo-server` sidecar with the native library path,
//! forwards the sidecar's stdout/stderr into the shared log, and kills the
//! sidecar when the app exits so its port is released. A missing sidecar is
//! reported, never fatal: setup logs the failure and the window still opens.
//!
//! Log lines and the rotated log file use the Zuro identity. Ketcher/Indigo and
//! model attribution stay as credited; the model catalog URLs and external
//! repository links are intentionally unchanged by the rebrand.
//!
//! # Logs and support diagnostics (ADR 0018)
//!
//! The rotating log stays `<appDataDir>/logs/zuro.log` with `tauri-plugin-log`:
//! [`support::MAX_LOG_FILE_BYTES`] (2,000,000 bytes) per file and the last
//! [`support::MAX_LOG_FILES`] (5) files kept, plus stdout. Lifecycle lines
//! (`app_start`, `app_exit`, `sidecar_spawn`, `sidecar_ready`, `sidecar_exit`,
//! `panic`) append stable `event=<name>` and `key=value` fields while keeping
//! the existing `[zuro]` tag and readable text. Warn/error lines use
//! `event=error component=host message=<scrubbed>`; sidecar output forwarded
//! line by line is ANSI-stripped and scrubbed before logging. Logs never carry
//! secrets, images or document content.
//!
//! Setup first runs the non-destructive legacy app-data migration (ADR 0016,
//! [`app_data_migration`]) before resolving the model root or starting the
//! sidecar.

pub mod app_data_migration;
pub mod support;

#[allow(unused_imports)]
use std::sync::{Arc, Mutex};
use tauri::Manager;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

/// Port the sidecar ended up listening on.
#[derive(Clone)]
struct IndigoPort(Arc<Mutex<u16>>);

/// Handle to the sidecar process so it can be killed when the app exits.
/// Without this the child is orphaned and keeps its port bound.
#[derive(Clone, Default)]
struct SidecarProcess(Arc<Mutex<Option<CommandChild>>>);

#[tauri::command]
fn indigo_port(state: tauri::State<'_, IndigoPort>) -> u16 {
    *state.0.lock().unwrap_or_else(|e| e.into_inner())
}

/// Directory holding the rotated log files.
///
/// Exposed as a command so the UI (or a support workflow) can point users at
/// the logs without hardcoding platform-specific paths.
#[tauri::command]
fn log_dir(app: tauri::AppHandle) -> Option<String> {
    app.path()
        .app_log_dir()
        .ok()
        .map(|p| p.to_string_lossy().to_string())
}

/// Support diagnostics metadata for the About/support flow (ADR 0018).
///
/// Returns the app version, descriptive OS/version/architecture/runtime
/// strings, the app log directory and the base names of existing log files
/// (newest first). It is additive and read-only, grants no new capability and
/// never opens or returns log contents (`docs/planning/contracts.md` §6.6.1).
#[tauri::command]
fn support_info(app: tauri::AppHandle) -> support::SupportInfo {
    crate::support::support_info(
        app.package_info().version.to_string(),
        app.path().app_log_dir().ok(),
    )
}

/// Logs a scrubbed host warning with the structured error event fields.
pub(crate) fn host_warn(message: impl AsRef<str>) {
    let message = support::scrub_message(message.as_ref());
    log::warn!(
        "[zuro] {message} {}",
        support::error_event("host", &message)
    );
}

/// Logs a scrubbed host error with the structured error event fields.
pub(crate) fn host_error(message: impl AsRef<str>) {
    let message = support::scrub_message(message.as_ref());
    log::error!(
        "[zuro] {message} {}",
        support::error_event("host", &message)
    );
}

/// Native runtime directory: built by `task libs` on Linux and by
/// `scripts/fetch-windows-libs.ps1` on Windows.
const NATIVE_LIB_DIR: &str = if cfg!(windows) {
    "windows-x86_64"
} else {
    "linux-x86_64"
};

/// ONNX Runtime shared library name. The sidecar loads it dynamically through
/// `ORT_DYLIB_PATH`; it is shipped next to the Indigo libraries but never
/// linked at build time.
const ORT_DYLIB_NAME: &str = if cfg!(windows) {
    "onnxruntime.dll"
} else {
    "libonnxruntime.so"
};

/// Debug-only developer override fetched by `scripts/fetch-onnxruntime.sh`.
/// Release builds use only the bundled `lib/<platform>/` runtime.
#[cfg(debug_assertions)]
fn ort_dev_override() -> Option<std::path::PathBuf> {
    std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(|repo| repo.join(".ort").join(NATIVE_LIB_DIR).join(ORT_DYLIB_NAME))
}

#[cfg(not(debug_assertions))]
fn ort_dev_override() -> Option<std::path::PathBuf> {
    None
}

/// Remove ANSI SGR sequences (the sidecar's `tracing` output is colorized when
/// it detects a terminal). Log files should stay readable.
fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' && chars.peek() == Some(&'[') {
            chars.next(); // consume '['
                          // Skip parameter/intermediate bytes until the final byte (@-~).
            for c in chars.by_ref() {
                if ('@'..='~').contains(&c) {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Pick a port we can actually listen on. Prefers `preferred`, then any free
/// port. The sidecar does the real bind and reports back, but choosing an
/// unused port here means the frontend never probes a port that belongs to
/// another (stale) instance.
fn pick_free_port(preferred: u16) -> u16 {
    use std::net::TcpListener;

    if TcpListener::bind(("127.0.0.1", preferred)).is_ok() {
        return preferred;
    }
    if let Ok(listener) = TcpListener::bind(("127.0.0.1", 0)) {
        if let Ok(addr) = listener.local_addr() {
            return addr.port();
        }
    }
    preferred
}

fn kill_sidecar(process: &SidecarProcess) {
    let child = process.0.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(child) = child {
        log::info!(
            "[zuro] stopping indigo-server {}",
            support::event_fields("sidecar_stop", &[("reason", "app_exit".into())])
        );
        if let Err(e) = child.kill() {
            host_error(format!("could not stop indigo-server: {e}"));
        }
    }
}

/// Starts the Tauri application and runs the desktop event loop.
///
/// Builds the app with:
///
/// - **Plugins**, in order: `tauri-plugin-log` (stdout plus rotated files in
///   the app log dir, info level, [`support::MAX_LOG_FILE_BYTES`] per file and
///   the last [`support::MAX_LOG_FILES`] files kept), then
///   `tauri-plugin-opener`, `tauri-plugin-dialog`, `tauri-plugin-fs` and
///   `tauri-plugin-shell`.
/// - **Commands** exposed to the frontend: `indigo_port` (the port the sidecar
///   bound to), `log_dir` (the rotated-log directory for support workflows) and
///   `support_info` (app/OS/runtime versions, log directory and log file base
///   names without contents).
/// - **Managed state**: [`IndigoPort`] holds the current sidecar port and
///   [`SidecarProcess`] keeps the child handle for shutdown.
///
/// Lifecycle log lines keep the `[zuro]` tag and readable text and append
/// `event=<name>` plus `key=value` fields (`app_start`, `app_exit`,
/// `sidecar_spawn`, `sidecar_ready`, `sidecar_exit`, `panic`); host warnings
/// and errors use `event=error component=host message=<scrubbed>`.
///
/// The setup hook resolves the native library directory (`lib/<platform>`,
/// from `task libs` in development or the bundled resources in release),
/// chooses a free port (honouring `INDIGO_PORT`, defaulting to 9321), spawns the
/// `indigo-server` sidecar with that port and the platform library path, then
/// forwards its output into the log while watching for the `INDIGO_PORT=<port>`
/// line the sidecar prints. The final run loop kills the sidecar on
/// [`tauri::RunEvent::Exit`] so the port is not left bound.
///
/// A missing sidecar is not fatal: if the command cannot be created or the
/// spawn fails, the error is logged and setup returns `Ok(())`, so the window
/// opens and the frontend reports the engine as unavailable.
///
/// # Panics
///
/// Panics only if the Tauri context cannot be built, which means the packaged
/// app is broken and cannot start.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Log panics with their location instead of losing them on stderr.
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|location| {
                format!(
                    "{}:{}:{}",
                    location.file(),
                    location.line(),
                    location.column()
                )
            })
            .unwrap_or_else(|| "<unknown>".to_string());
        let message = support::scrub_message(&info.to_string());
        let fields = support::event_fields(
            "panic",
            &[
                ("component", "host".into()),
                ("location", location),
                ("message", message.clone()),
            ],
        );
        log::error!("[zuro] panic: {message} {fields}");
        default_hook(info);
    }));

    let app = tauri::Builder::default()
        // Registered first so the other plugins and the setup hook can log.
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir {
                        file_name: Some("zuro".into()),
                    }),
                ])
                .level(log::LevelFilter::Info)
                // Keep the last handful of files instead of growing forever.
                .max_file_size(support::MAX_LOG_FILE_BYTES)
                .rotation_strategy(RotationStrategy::KeepSome(support::MAX_LOG_FILES))
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![indigo_port, log_dir, support_info])
        .setup(|app| {
            let version = app.package_info().version.to_string();
            log::info!(
                "[zuro] starting version {version} {}",
                support::event_fields("app_start", &[("version", version.clone())])
            );
            if let Ok(dir) = app.path().app_log_dir() {
                log::info!(
                    "[zuro] logs directory: {} {}",
                    dir.display(),
                    support::event_fields("log_dir", &[("dir", dir.to_string_lossy().to_string())])
                );
            }
            // First-run legacy app-data migration runs before model-root
            // resolution and before the frontend can read recovery snapshots.
            match app.path().app_data_dir() {
                Ok(data_dir) => {
                    app_data_migration::migrate_legacy_app_data(&data_dir);
                }
                Err(error) => {
                    host_warn(format!(
                        "could not resolve the app data directory for legacy migration: {error}"
                    ));
                }
            }
            let preferred_port: u16 = std::env::var("INDIGO_PORT")
                .ok()
                .and_then(|p| p.parse().ok())
                .unwrap_or(9321);
            let port = pick_free_port(preferred_port);

            let port_state = IndigoPort(Arc::new(Mutex::new(port)));
            app.manage(port_state.clone());

            let sidecar_state = SidecarProcess::default();
            app.manage(sidecar_state.clone());

            // En dev: ruta absoluta desde el source tree
            // En prod: resource_dir contiene las .so/.dll copiadas por el bundle
            #[cfg(debug_assertions)]
            let lib_path = {
                let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
                manifest_dir
                    .join("lib")
                    .join(NATIVE_LIB_DIR)
                    .to_string_lossy()
                    .to_string()
            };
            #[cfg(not(debug_assertions))]
            let lib_path = {
                let p = app
                    .path()
                    .resource_dir()
                    .unwrap_or_else(|_| std::env::current_dir().unwrap_or_default());
                p.join("lib")
                    .join(NATIVE_LIB_DIR)
                    .to_string_lossy()
                    .to_string()
            };
            log::info!("[zuro] native library path = {lib_path}");

            // A missing sidecar is reported, never fatal: log it and keep the
            // window open so the frontend can show the engine-unavailable
            // message instead of the app crashing during setup.
            let sidecar_cmd = match app.shell().sidecar("indigo-server") {
                Ok(cmd) => Some(cmd.env("INDIGO_PORT", port.to_string())),
                Err(e) => {
                    host_error(format!(
                        "could not create the indigo-server sidecar command; \
                         starting without the engine: {e}"
                    ));
                    None
                }
            };

            if let Some(sidecar_cmd) = sidecar_cmd {
                // Windows resolves dependent DLLs from PATH; Linux uses LD_LIBRARY_PATH.
                #[cfg(windows)]
                let sidecar_cmd = {
                    let mut paths = vec![std::path::PathBuf::from(&lib_path)];
                    if let Some(existing) = std::env::var_os("PATH") {
                        paths.extend(std::env::split_paths(&existing));
                    }
                    match std::env::join_paths(paths) {
                        Ok(path) => sidecar_cmd.env("PATH", path),
                        Err(e) => {
                            host_warn(format!(
                                "could not prepend the native library path to PATH: {e}"
                            ));
                            sidecar_cmd
                        }
                    }
                };
                #[cfg(not(windows))]
                let sidecar_cmd = sidecar_cmd.env("LD_LIBRARY_PATH", &lib_path);

                // The sidecar loads ONNX Runtime dynamically. Debug builds prefer
                // the developer-fetched `.ort/<platform>/` override; both debug and
                // release fall back to the shipped copy next to the Indigo libs
                // (`lib/<platform>/` in the packaged resource directory). Leaving
                // ORT_DYLIB_PATH unset keeps Indigo working and makes the
                // classifier answer 503.
                let sidecar_cmd = {
                    let bundled = std::path::PathBuf::from(&lib_path).join(ORT_DYLIB_NAME);
                    let ort_dylib = ort_dev_override()
                        .filter(|path| path.is_file())
                        .or_else(|| bundled.is_file().then_some(bundled));

                    match ort_dylib {
                        Some(path) => {
                            log::info!("[zuro] ONNX Runtime dylib = {}", path.display());
                            sidecar_cmd.env("ORT_DYLIB_PATH", path.to_string_lossy().to_string())
                        }
                        None => {
                            host_warn(format!(
                                "ONNX Runtime not found in {}; the classifier will answer 503",
                                std::path::Path::new(&lib_path).display()
                            ));
                            sidecar_cmd
                        }
                    }
                };

                // Debug builds point the sidecar at the checkout's gitignored
                // models/; release builds use <app_data>/models and create it.
                // An explicit CHEMISTRY_MODELS_DIR from the host environment wins
                // in both profiles and is never created here: the downloader owns
                // that directory.
                #[cfg(debug_assertions)]
                let sidecar_cmd = {
                    let models_dir = std::env::var_os("CHEMISTRY_MODELS_DIR")
                        .map(std::path::PathBuf::from)
                        .or_else(|| {
                            std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                                .parent()
                                .map(|repo| repo.join("models"))
                        });

                    match models_dir {
                        Some(path) => {
                            log::info!("[zuro] model root = {}", path.display());
                            sidecar_cmd
                                .env("CHEMISTRY_MODELS_DIR", path.to_string_lossy().to_string())
                        }
                        None => sidecar_cmd,
                    }
                };

                #[cfg(not(debug_assertions))]
                let sidecar_cmd = {
                    let models_dir = match std::env::var_os("CHEMISTRY_MODELS_DIR") {
                        Some(explicit) => Some(std::path::PathBuf::from(explicit)),
                        None => match app.path().app_data_dir() {
                            Ok(data) => {
                                let path = data.join("models");
                                if let Err(error) = std::fs::create_dir_all(&path) {
                                    host_warn(format!(
                                        "could not create the model root {}: {error}",
                                        path.display()
                                    ));
                                }
                                Some(path)
                            }
                            Err(error) => {
                                host_warn(format!(
                                    "could not resolve the app data directory for \
                                     models: {error}; the sidecar will use its default model root"
                                ));
                                None
                            }
                        },
                    };

                    match models_dir {
                        Some(path) => {
                            log::info!("[zuro] model root = {}", path.display());
                            sidecar_cmd
                                .env("CHEMISTRY_MODELS_DIR", path.to_string_lossy().to_string())
                        }
                        None => sidecar_cmd,
                    }
                };

                tauri::async_runtime::spawn(async move {
                    log::info!(
                        "[zuro] spawning indigo-server {}",
                        support::event_fields(
                            "sidecar_spawn",
                            &[
                                ("port", port.to_string()),
                                ("version", env!("CARGO_PKG_VERSION").to_string()),
                            ]
                        )
                    );
                    match sidecar_cmd.spawn() {
                        Ok((mut rx, child)) => {
                            // Keep the handle so we can kill it on exit.
                            *sidecar_state.0.lock().unwrap_or_else(|e| e.into_inner()) =
                                Some(child);

                            while let Some(event) = rx.recv().await {
                                match event {
                                    CommandEvent::Stdout(line) => {
                                        let text = strip_ansi(&String::from_utf8_lossy(&line));
                                        // The sidecar reports the port it actually bound
                                        // to, which may differ if the preferred one was busy.
                                        if let Some(rest) = text.trim().strip_prefix("INDIGO_PORT=")
                                        {
                                            if let Ok(actual) = rest.trim().parse::<u16>() {
                                                if let Ok(mut current) = port_state.0.lock() {
                                                    *current = actual;
                                                }
                                                log::info!(
                                                    "[zuro] indigo-server port = {actual} {}",
                                                    support::event_fields(
                                                        "sidecar_ready",
                                                        &[
                                                            ("port", actual.to_string()),
                                                            (
                                                                "version",
                                                                env!("CARGO_PKG_VERSION")
                                                                    .to_string(),
                                                            ),
                                                        ]
                                                    )
                                                );
                                            }
                                        }
                                        log::info!(
                                            target: "indigo-server",
                                            "{}",
                                            support::scrub_message(text.trim_end())
                                        );
                                    }
                                    CommandEvent::Stderr(line) => {
                                        let text = strip_ansi(&String::from_utf8_lossy(&line));
                                        log::warn!(
                                            target: "indigo-server",
                                            "{}",
                                            support::scrub_message(text.trim_end())
                                        );
                                    }
                                    CommandEvent::Terminated(payload) => {
                                        let code = payload
                                            .code
                                            .map(|code| code.to_string())
                                            .unwrap_or_else(|| "none".to_string());
                                        let signal = payload
                                            .signal
                                            .map(|signal| signal.to_string())
                                            .unwrap_or_else(|| "none".to_string());
                                        let message = support::scrub_message(&format!(
                                            "indigo-server exited (code={code}, signal={signal})"
                                        ));
                                        let fields = support::event_fields(
                                            "sidecar_exit",
                                            &[
                                                ("code", code),
                                                ("signal", signal),
                                                ("component", "host".into()),
                                                ("message", message.clone()),
                                            ],
                                        );
                                        log::error!("[zuro] {message} {fields}");
                                        // Drop the stale handle so we don't try to kill
                                        // an already dead process.
                                        *sidecar_state
                                            .0
                                            .lock()
                                            .unwrap_or_else(|e| e.into_inner()) = None;
                                    }
                                    _ => {}
                                }
                            }
                        }
                        Err(e) => {
                            host_error(format!("sidecar spawn failed: {e}"));
                        }
                    }
                });
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        // Covers normal quit, last-window-closed and Ctrl+C in dev.
        if let tauri::RunEvent::Exit = event {
            log::info!(
                "[zuro] shutting down {}",
                support::event_fields("app_exit", &[])
            );
            if let Some(state) = app_handle.try_state::<SidecarProcess>() {
                kill_sidecar(state.inner());
            }
        }
    });
}
