//! Non-destructive first-run migration of the legacy `dev.spalax.ChemistryDraw`
//! app-data directory into the Zuro `dev.spalax.zuro` directory (ADR 0016).
//!
//! The Tauri host runs [`migrate_legacy_app_data`] during setup before
//! model-root resolution. The migration copies only:
//!
//! - valid per-tab recovery snapshots under `recovery/tabs/` (`index.json`,
//!   each indexed tab's `<id>.json` metadata and `<id>.ket` structure);
//! - cached model artifacts and `manifest.json` under `models/`.
//!
//! Previews are a regenerable cache and are never migrated. The legacy
//! directory is read-only: it is never moved, renamed, modified or deleted.
//! Existing files in the new directory always win, so the copy is idempotent
//! and completes missing items on a later launch after a partial failure.
//! Missing, partial or corrupt legacy inputs are skipped, and a tab that the
//! effective `index.json` no longer lists (a cleared snapshot) is never
//! resurrected. Any I/O error is counted and logged, never propagated: the
//! application still starts and retries on the next launch.

use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

/// Bundle identifier of the current Zuro app-data directory.
pub const CURRENT_APP_IDENTIFIER: &str = "dev.spalax.zuro";

/// Bundle identifier of the legacy Chemistry Draw app-data directory.
pub const LEGACY_APP_IDENTIFIER: &str = "dev.spalax.ChemistryDraw";

/// Suffix of the temporary sibling used while copying one file.
const TEMP_SUFFIX: &str = ".zuro-migration-part";

/// Name of the model-store commit record, copied after the artifacts.
const MANIFEST_FILE: &str = "manifest.json";

/// Outcome counters for one migration run.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct MigrationReport {
    /// Files copied into the new app-data directory.
    pub copied: usize,
    /// Legacy entries skipped because they were already present, invalid,
    /// partial or excluded (previews, `.part` and `.tmp` files).
    pub skipped: usize,
    /// Entries that could not be copied because of an I/O error (logged).
    pub failed: usize,
}

/// Derives the legacy app-data directory from the current Zuro app-data path.
///
/// The OS app-data directory is `<base>/<bundle-identifier>` on Linux
/// (`$XDG_DATA_HOME`), Windows (`%APPDATA%`) and macOS (`Application Support`),
/// so the legacy directory is the sibling of the current directory named
/// [`LEGACY_APP_IDENTIFIER`]. Returns `None` when `current` does not end in
/// [`CURRENT_APP_IDENTIFIER`] or has no parent; no migration is attempted then.
pub fn legacy_app_data_dir(current: &Path) -> Option<PathBuf> {
    if current.file_name()? != OsStr::new(CURRENT_APP_IDENTIFIER) {
        return None;
    }
    current
        .parent()
        .map(|parent| parent.join(LEGACY_APP_IDENTIFIER))
}

/// Copies the supported legacy app-data entries from `legacy` into `current`.
///
/// Non-destructive and idempotent: `legacy` is only read and an existing
/// destination is never overwritten. Only `recovery/tabs/` snapshots and the
/// `models/` store are considered; `previews/` and anything else are ignored.
/// Each I/O failure is logged and counted, and the remaining entries are still
/// attempted.
pub fn migrate_app_data(legacy: &Path, current: &Path) -> MigrationReport {
    let mut report = MigrationReport::default();
    migrate_recovery_tabs(
        &legacy.join("recovery").join("tabs"),
        &current.join("recovery").join("tabs"),
        &mut report,
    );
    migrate_model_store(&legacy.join("models"), &current.join("models"), &mut report);
    report
}

/// Migrates the legacy app-data sibling of `current_app_data_dir` into it.
///
/// Resolves the legacy directory with [`legacy_app_data_dir`], runs
/// [`migrate_app_data`] when the legacy directory exists, and logs a summary or
/// failure. Never panics or returns an error: a missing legacy directory is a
/// no-op (clean install) and I/O failures are logged and retried next launch.
pub fn migrate_legacy_app_data(current_app_data_dir: &Path) -> MigrationReport {
    let Some(legacy_dir) = legacy_app_data_dir(current_app_data_dir) else {
        crate::host_warn(format!(
            "app-data migration skipped: {} is not under {}",
            current_app_data_dir.display(),
            CURRENT_APP_IDENTIFIER
        ));
        return MigrationReport::default();
    };
    if !legacy_dir.is_dir() {
        return MigrationReport::default();
    }

    let report = migrate_app_data(&legacy_dir, current_app_data_dir);
    if report.failed > 0 {
        crate::host_warn(format!(
            "legacy app-data migration from {} incomplete: {} copied, {} skipped, \
             {} failed; retrying next launch",
            legacy_dir.display(),
            report.copied,
            report.skipped,
            report.failed
        ));
    } else if report.copied > 0 {
        log::info!(
            "[zuro] migrated {} item(s) from legacy app-data {} {}",
            report.copied,
            legacy_dir.display(),
            crate::support::event_fields(
                "app_data_migration",
                &[
                    ("copied", report.copied.to_string()),
                    ("skipped", report.skipped.to_string()),
                    ("failed", report.failed.to_string()),
                ]
            )
        );
    }
    report
}

fn migrate_recovery_tabs(legacy_dir: &Path, current_dir: &Path, report: &mut MigrationReport) {
    let legacy_index = legacy_dir.join("index.json");
    let Some(legacy_ids) = read_tab_index(&legacy_index) else {
        return;
    };
    if legacy_ids.is_empty() {
        // The legacy tab set is empty: orphan files are cleared snapshots.
        return;
    }

    let current_index = current_dir.join("index.json");
    let copy_ids = if current_index.exists() {
        // Existing new state wins, including a cleared or updated tab set.
        read_tab_index(&current_index).unwrap_or_default()
    } else {
        legacy_ids
    };

    for id in copy_ids {
        if !is_safe_tab_id(&id) {
            report.skipped += 1;
            continue;
        }
        let metadata = legacy_dir.join(format!("{id}.json"));
        let structure = legacy_dir.join(format!("{id}.ket"));
        if !valid_tab_snapshot(&metadata, &structure) {
            report.skipped += 1;
            continue;
        }
        // Metadata is the commit record, so it is copied after the structure.
        copy_file_if_missing(&structure, &current_dir.join(format!("{id}.ket")), report);
        copy_file_if_missing(&metadata, &current_dir.join(format!("{id}.json")), report);
    }

    if !current_index.exists() {
        copy_file_if_missing(&legacy_index, &current_index, report);
    }
}

fn migrate_model_store(legacy_dir: &Path, current_dir: &Path, report: &mut MigrationReport) {
    if !legacy_dir.is_dir() {
        return;
    }
    copy_dir_contents(legacy_dir, current_dir, true, report);

    // The manifest is the model store's commit record and is copied last.
    let manifest = legacy_dir.join(MANIFEST_FILE);
    if is_regular_file(&manifest) {
        if valid_model_manifest(&manifest) {
            copy_file_if_missing(&manifest, &current_dir.join(MANIFEST_FILE), report);
        } else {
            report.skipped += 1;
        }
    }
}

fn copy_dir_contents(
    source_dir: &Path,
    current_dir: &Path,
    is_root: bool,
    report: &mut MigrationReport,
) {
    let entries = match fs::read_dir(source_dir) {
        Ok(entries) => entries,
        Err(error) => {
            crate::host_warn(format!(
                "could not read legacy directory {}: {error}",
                source_dir.display()
            ));
            report.failed += 1;
            return;
        }
    };

    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                crate::host_warn(format!(
                    "could not read a legacy entry in {}: {error}",
                    source_dir.display()
                ));
                report.failed += 1;
                continue;
            }
        };
        let name = entry.file_name();
        if is_root && name == OsStr::new(MANIFEST_FILE) {
            continue;
        }
        let name_text = name.to_string_lossy();
        if name_text.ends_with(".part") || name_text.ends_with(".tmp") {
            report.skipped += 1;
            continue;
        }

        let source = entry.path();
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(error) => {
                crate::host_warn(format!(
                    "could not inspect legacy entry {}: {error}",
                    source.display()
                ));
                report.failed += 1;
                continue;
            }
        };
        if file_type.is_dir() {
            copy_dir_contents(&source, &current_dir.join(&name), false, report);
        } else if file_type.is_file() {
            copy_file_if_missing(&source, &current_dir.join(&name), report);
        } else {
            report.skipped += 1;
        }
    }
}

fn copy_file_if_missing(source: &Path, destination: &Path, report: &mut MigrationReport) {
    if destination.exists() {
        report.skipped += 1;
        return;
    }
    if !is_regular_file(source) {
        report.skipped += 1;
        return;
    }
    let Some(parent) = destination.parent() else {
        crate::host_warn(format!(
            "could not migrate {}: destination has no parent",
            source.display()
        ));
        report.failed += 1;
        return;
    };
    if let Err(error) = fs::create_dir_all(parent) {
        crate::host_warn(format!(
            "could not create {} for migration: {error}",
            parent.display()
        ));
        report.failed += 1;
        return;
    }

    // Copy through a sibling temporary file so a partial copy never blocks a
    // retry on the next launch.
    let mut temporary = destination.as_os_str().to_os_string();
    temporary.push(TEMP_SUFFIX);
    let temporary = PathBuf::from(temporary);
    if let Err(error) = fs::copy(source, &temporary) {
        let _ = fs::remove_file(&temporary);
        crate::host_warn(format!(
            "could not copy legacy file {}: {error}",
            source.display()
        ));
        report.failed += 1;
        return;
    }
    if destination.exists() {
        let _ = fs::remove_file(&temporary);
        report.skipped += 1;
        return;
    }
    if let Err(error) = fs::rename(&temporary, destination) {
        let _ = fs::remove_file(&temporary);
        crate::host_warn(format!(
            "could not install migrated file {}: {error}",
            destination.display()
        ));
        report.failed += 1;
        return;
    }
    report.copied += 1;
}

fn is_regular_file(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|metadata| metadata.file_type().is_file())
        .unwrap_or(false)
}

fn is_safe_tab_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

/// Reads a tab index and returns its safe ids in order.
///
/// `None` means missing, unreadable, malformed or missing the required
/// `order`/`activeId` shape; an empty vector is a valid cleared tab set.
fn read_tab_index(path: &Path) -> Option<Vec<String>> {
    let raw = fs::read_to_string(path).ok()?;
    let parsed: Value = serde_json::from_str(&raw).ok()?;
    let record = parsed.as_object()?;
    let order = record.get("order")?.as_array()?;
    record.get("activeId")?.as_str()?;
    let ids: Option<Vec<String>> = order
        .iter()
        .map(|value| value.as_str().map(str::to_string))
        .collect();
    let ids = ids?;
    Some(ids.into_iter().filter(|id| is_safe_tab_id(id)).collect())
}

fn valid_tab_snapshot(metadata: &Path, structure: &Path) -> bool {
    if !is_regular_file(metadata) || !is_regular_file(structure) {
        return false;
    }
    let Ok(meta_raw) = fs::read_to_string(metadata) else {
        return false;
    };
    let Ok(meta) = serde_json::from_str::<Value>(&meta_raw) else {
        return false;
    };
    let Some(meta) = meta.as_object() else {
        return false;
    };
    let path_ok = meta
        .get("path")
        .is_some_and(|value| value.is_null() || value.is_string());
    let saved_ok = meta
        .get("savedAt")
        .and_then(Value::as_f64)
        .is_some_and(f64::is_finite);
    let dirty_ok = meta.get("dirty").and_then(Value::as_bool).is_some();
    if !(path_ok && saved_ok && dirty_ok) {
        return false;
    }

    let Ok(ket_raw) = fs::read_to_string(structure) else {
        return false;
    };
    if ket_raw.trim().is_empty() {
        return true;
    }
    match serde_json::from_str::<Value>(&ket_raw) {
        Ok(Value::Object(map)) => map.contains_key("root"),
        _ => false,
    }
}

fn valid_model_manifest(path: &Path) -> bool {
    match fs::read_to_string(path) {
        Ok(raw) => matches!(serde_json::from_str::<Value>(&raw), Ok(Value::Object(_))),
        Err(_) => false,
    }
}
