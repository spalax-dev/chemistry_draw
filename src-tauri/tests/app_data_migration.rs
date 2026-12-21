//! Integration tests for the legacy app-data migration (ADR 0016, ACT-04).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use zuro_lib::app_data_migration::{
    legacy_app_data_dir, migrate_legacy_app_data, MigrationReport, CURRENT_APP_IDENTIFIER,
    LEGACY_APP_IDENTIFIER,
};

const KET_ONE: &str = r#"{"root":{"nodes":[]}}"#;
const KET_TWO: &str = r#"{"root":{"nodes":[{"type":"atom"}]}}"#;

static NEXT_PROFILE: AtomicU64 = AtomicU64::new(0);

/// A temporary app-data base containing the current and legacy identifier dirs.
struct TempProfile {
    base: PathBuf,
    current: PathBuf,
    legacy: PathBuf,
}

impl TempProfile {
    fn new() -> Self {
        let id = NEXT_PROFILE.fetch_add(1, Ordering::SeqCst);
        let base = std::env::temp_dir().join(format!(
            "zuro-app-data-migration-{}-{id}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).expect("temp base");
        Self {
            current: base.join(CURRENT_APP_IDENTIFIER),
            legacy: base.join(LEGACY_APP_IDENTIFIER),
            base,
        }
    }
}

impl Drop for TempProfile {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.base);
    }
}

fn write(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create fixture directory");
    }
    fs::write(path, content).expect("write fixture file");
}

fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_else(|error| panic!("read {}: {error}", path.display()))
}

fn meta_json(name: &str) -> String {
    format!(r#"{{"name":"{name}","path":null,"savedAt":1,"dirty":false}}"#)
}

fn seed_legacy_recovery(legacy: &Path) {
    let tabs = legacy.join("recovery").join("tabs");
    write(
        &tabs.join("index.json"),
        r#"{"order":["tab-1","tab-2"],"activeId":"tab-1"}"#,
    );
    write(&tabs.join("tab-1.json"), &meta_json("benzene"));
    write(&tabs.join("tab-1.ket"), KET_ONE);
    write(&tabs.join("tab-2.json"), &meta_json("toluene"));
    write(&tabs.join("tab-2.ket"), KET_TWO);
    // Orphan files left behind by a cleared tab are not in index.json.
    write(&tabs.join("tab-cleared.json"), &meta_json("cleared"));
    write(&tabs.join("tab-cleared.ket"), KET_ONE);
}

fn seed_legacy_models(legacy: &Path) {
    let models = legacy.join("models");
    write(&models.join("manifest.json"), r#"{"schema":1,"models":{}}"#);
    write(
        &models.join("image-classifier").join("model.onnx"),
        "classifier",
    );
}

#[test]
fn test_legacy_app_data_dir_is_sibling_when_current_uses_zuro_identifier() {
    let base = PathBuf::from("home")
        .join("user")
        .join(".local")
        .join("share");
    let current = base.join(CURRENT_APP_IDENTIFIER);

    assert_eq!(CURRENT_APP_IDENTIFIER, "dev.spalax.zuro");
    assert_eq!(LEGACY_APP_IDENTIFIER, "dev.spalax.ChemistryDraw");
    assert_eq!(
        legacy_app_data_dir(&current),
        Some(base.join(LEGACY_APP_IDENTIFIER))
    );
}

#[test]
fn test_legacy_app_data_dir_returns_none_when_current_is_not_zuro_identifier() {
    assert_eq!(legacy_app_data_dir(Path::new("/tmp/other-app")), None);
}

#[test]
fn test_migrate_legacy_app_data_copies_recovery_and_models_when_legacy_exists() {
    let profile = TempProfile::new();
    seed_legacy_recovery(&profile.legacy);
    seed_legacy_models(&profile.legacy);
    write(
        &profile.legacy.join("previews").join("hash.svg"),
        "<svg>preview</svg>",
    );
    write(
        &profile
            .legacy
            .join("models")
            .join("image-classifier")
            .join("model.onnx.part"),
        "partial",
    );
    write(
        &profile.legacy.join("models").join("manifest.json.tmp"),
        "temp",
    );

    let report = migrate_legacy_app_data(&profile.current);

    let tabs = profile.current.join("recovery").join("tabs");
    assert_eq!(
        read(&tabs.join("index.json")),
        r#"{"order":["tab-1","tab-2"],"activeId":"tab-1"}"#
    );
    assert_eq!(read(&tabs.join("tab-1.json")), meta_json("benzene"));
    assert_eq!(read(&tabs.join("tab-1.ket")), KET_ONE);
    assert_eq!(read(&tabs.join("tab-2.json")), meta_json("toluene"));
    assert_eq!(read(&tabs.join("tab-2.ket")), KET_TWO);
    assert!(!tabs.join("tab-cleared.json").exists());
    assert!(!tabs.join("tab-cleared.ket").exists());
    assert_eq!(
        read(
            &profile
                .current
                .join("models")
                .join("image-classifier")
                .join("model.onnx")
        ),
        "classifier"
    );
    assert_eq!(
        read(&profile.current.join("models").join("manifest.json")),
        r#"{"schema":1,"models":{}}"#
    );
    assert!(!profile.current.join("previews").exists());
    assert!(!profile
        .current
        .join("models")
        .join("image-classifier")
        .join("model.onnx.part")
        .exists());
    assert!(!profile
        .current
        .join("models")
        .join("manifest.json.tmp")
        .exists());
    assert_eq!(report.failed, 0);
    assert!(report.copied > 0);

    // The legacy directory is left intact for rollback and inspection.
    assert_eq!(
        read(
            &profile
                .legacy
                .join("recovery")
                .join("tabs")
                .join("tab-1.ket")
        ),
        KET_ONE
    );
    assert_eq!(
        read(
            &profile
                .legacy
                .join("models")
                .join("image-classifier")
                .join("model.onnx")
        ),
        "classifier"
    );
}

#[test]
fn test_migrate_legacy_app_data_preserves_existing_new_data_when_destinations_exist() {
    let profile = TempProfile::new();
    seed_legacy_recovery(&profile.legacy);
    seed_legacy_models(&profile.legacy);

    let new_tabs = profile.current.join("recovery").join("tabs");
    write(
        &new_tabs.join("index.json"),
        r#"{"order":["tab-1"],"activeId":"tab-1"}"#,
    );
    write(&new_tabs.join("tab-1.json"), &meta_json("newer-meta"));
    // tab-1.ket is missing: the retry completes the partial migration.
    write(
        &profile.current.join("models").join("manifest.json"),
        r#"{"schema":1,"models":{"new":true}}"#,
    );
    write(
        &profile
            .current
            .join("models")
            .join("image-classifier")
            .join("model.onnx"),
        "newer-classifier",
    );

    let report = migrate_legacy_app_data(&profile.current);

    assert_eq!(
        read(&new_tabs.join("index.json")),
        r#"{"order":["tab-1"],"activeId":"tab-1"}"#
    );
    assert_eq!(read(&new_tabs.join("tab-1.json")), meta_json("newer-meta"));
    assert_eq!(read(&new_tabs.join("tab-1.ket")), KET_ONE);
    // The new index wins, so tab-2 is not copied into the new state.
    assert!(!new_tabs.join("tab-2.json").exists());
    assert!(!new_tabs.join("tab-2.ket").exists());
    assert_eq!(
        read(&profile.current.join("models").join("manifest.json")),
        r#"{"schema":1,"models":{"new":true}}"#
    );
    assert_eq!(
        read(
            &profile
                .current
                .join("models")
                .join("image-classifier")
                .join("model.onnx")
        ),
        "newer-classifier"
    );
    assert_eq!(report.failed, 0);
}

#[test]
fn test_migrate_legacy_app_data_is_idempotent_when_run_twice() {
    let profile = TempProfile::new();
    seed_legacy_recovery(&profile.legacy);
    seed_legacy_models(&profile.legacy);

    let first = migrate_legacy_app_data(&profile.current);
    assert!(first.copied > 0);
    assert_eq!(first.failed, 0);

    let second = migrate_legacy_app_data(&profile.current);

    assert_eq!(
        second,
        MigrationReport {
            copied: 0,
            skipped: second.skipped,
            failed: 0,
        }
    );
    assert_eq!(
        read(
            &profile
                .current
                .join("models")
                .join("image-classifier")
                .join("model.onnx")
        ),
        "classifier"
    );
    assert_eq!(
        read(
            &profile
                .legacy
                .join("recovery")
                .join("tabs")
                .join("tab-1.ket")
        ),
        KET_ONE
    );
}

#[test]
fn test_migrate_legacy_app_data_is_noop_when_legacy_dir_missing() {
    let profile = TempProfile::new();

    let report = migrate_legacy_app_data(&profile.current);

    assert_eq!(report, MigrationReport::default());
    assert!(!profile.current.exists());
}

#[test]
fn test_migrate_legacy_app_data_skips_corrupt_and_partial_sources() {
    let profile = TempProfile::new();
    let tabs = profile.legacy.join("recovery").join("tabs");
    write(
        &tabs.join("index.json"),
        r#"{"order":["tab-ok","tab-partial","tab-bad-meta","tab-bad-ket","../escape"],"activeId":"tab-ok"}"#,
    );
    write(&tabs.join("tab-ok.json"), &meta_json("ok"));
    write(&tabs.join("tab-ok.ket"), KET_ONE);
    write(&tabs.join("tab-partial.json"), &meta_json("partial"));
    write(&tabs.join("tab-bad-meta.json"), "{not json");
    write(&tabs.join("tab-bad-meta.ket"), KET_ONE);
    write(&tabs.join("tab-bad-ket.json"), &meta_json("bad-ket"));
    write(&tabs.join("tab-bad-ket.ket"), "{not json");
    write(
        &profile.legacy.join("models").join("manifest.json"),
        "{not json",
    );
    write(
        &profile
            .legacy
            .join("models")
            .join("image-classifier")
            .join("model.onnx"),
        "classifier",
    );

    let report = migrate_legacy_app_data(&profile.current);

    let new_tabs = profile.current.join("recovery").join("tabs");
    assert_eq!(read(&new_tabs.join("tab-ok.json")), meta_json("ok"));
    assert_eq!(read(&new_tabs.join("tab-ok.ket")), KET_ONE);
    assert!(!new_tabs.join("tab-partial.json").exists());
    assert!(!new_tabs.join("tab-partial.ket").exists());
    assert!(!new_tabs.join("tab-bad-meta.json").exists());
    assert!(!new_tabs.join("tab-bad-ket.ket").exists());
    assert!(!profile
        .current
        .join("recovery")
        .join("escape.json")
        .exists());
    assert!(!profile
        .current
        .join("models")
        .join("manifest.json")
        .exists());
    assert_eq!(
        read(
            &profile
                .current
                .join("models")
                .join("image-classifier")
                .join("model.onnx")
        ),
        "classifier"
    );
    assert_eq!(report.failed, 0);
    assert!(report.skipped > 0);
}

#[test]
fn test_migrate_legacy_app_data_does_not_resurrect_cleared_snapshot_in_new_state() {
    let profile = TempProfile::new();
    let legacy_tabs = profile.legacy.join("recovery").join("tabs");
    write(
        &legacy_tabs.join("index.json"),
        r#"{"order":["tab-old"],"activeId":"tab-old"}"#,
    );
    write(&legacy_tabs.join("tab-old.json"), &meta_json("old"));
    write(&legacy_tabs.join("tab-old.ket"), KET_ONE);

    let new_tabs = profile.current.join("recovery").join("tabs");
    write(
        &new_tabs.join("index.json"),
        r#"{"order":["tab-new"],"activeId":"tab-new"}"#,
    );
    write(&new_tabs.join("tab-new.json"), &meta_json("new"));
    write(&new_tabs.join("tab-new.ket"), KET_TWO);

    let report = migrate_legacy_app_data(&profile.current);

    assert!(!new_tabs.join("tab-old.json").exists());
    assert!(!new_tabs.join("tab-old.ket").exists());
    assert_eq!(read(&new_tabs.join("tab-new.ket")), KET_TWO);
    assert_eq!(
        read(&new_tabs.join("index.json")),
        r#"{"order":["tab-new"],"activeId":"tab-new"}"#
    );
    assert_eq!(read(&legacy_tabs.join("tab-old.ket")), KET_ONE);
    assert_eq!(report.failed, 0);
}

#[test]
fn test_migrate_legacy_app_data_does_not_resurrect_cleared_snapshot_in_legacy_state() {
    let profile = TempProfile::new();
    let legacy_tabs = profile.legacy.join("recovery").join("tabs");
    write(
        &legacy_tabs.join("index.json"),
        r#"{"order":[],"activeId":"tab-old"}"#,
    );
    write(&legacy_tabs.join("tab-old.json"), &meta_json("old"));
    write(&legacy_tabs.join("tab-old.ket"), KET_ONE);

    let report = migrate_legacy_app_data(&profile.current);

    assert!(!profile
        .current
        .join("recovery")
        .join("tabs")
        .join("tab-old.ket")
        .exists());
    assert!(!profile
        .current
        .join("recovery")
        .join("tabs")
        .join("index.json")
        .exists());
    assert_eq!(read(&legacy_tabs.join("tab-old.ket")), KET_ONE);
    assert_eq!(report.failed, 0);
}

#[test]
fn test_migrate_legacy_app_data_logs_failure_when_destination_is_blocked() {
    let profile = TempProfile::new();
    seed_legacy_recovery(&profile.legacy);
    seed_legacy_models(&profile.legacy);
    // A regular file where the model directory should be makes model copies fail.
    write(&profile.current.join("models"), "blocked");

    let report = migrate_legacy_app_data(&profile.current);

    assert!(report.failed > 0);
    // Recovery still migrated despite the model failure.
    assert_eq!(
        read(
            &profile
                .current
                .join("recovery")
                .join("tabs")
                .join("tab-1.ket")
        ),
        KET_ONE
    );
    assert_eq!(read(&profile.current.join("models")), "blocked");
    assert_eq!(
        read(
            &profile
                .legacy
                .join("models")
                .join("image-classifier")
                .join("model.onnx")
        ),
        "classifier"
    );
}
