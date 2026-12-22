//! Integration tests for the host support diagnostics contract (ADR 0018).
//!
//! These tests exercise the pure `support_info` helper, the log-file metadata
//! listing, the privacy scrub/event formatting and the host log rotation
//! invariants. They never launch Tauri and never read log contents.

use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use zuro_lib::support::{
    encode_log_value, error_event, event_fields, list_log_files, scrub_message, support_info,
    SupportInfo, LOG_FILE_NAME, MAX_LOG_FILES, MAX_LOG_FILE_BYTES, MAX_MESSAGE_CHARS, REDACTED,
    RUNTIME_DESCRIPTION,
};

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new() -> Self {
        let id = NEXT_TEMP.fetch_add(1, Ordering::SeqCst);
        let path =
            std::env::temp_dir().join(format!("zuro-support-host-{}-{id}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp dir");
        Self { path }
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn write_with_mtime(path: &Path, content: &str, mtime: SystemTime) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create parent");
    }
    fs::write(path, content).expect("write fixture");
    File::options()
        .write(true)
        .open(path)
        .expect("open fixture")
        .set_modified(mtime)
        .expect("set mtime");
}

#[test]
fn test_list_log_files_returns_base_names_newest_first() {
    let dir = TempDir::new();
    let base = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
    write_with_mtime(
        &dir.path().join("zuro.log"),
        "newest",
        base + Duration::from_secs(3),
    );
    write_with_mtime(
        &dir.path().join("zuro.log.1"),
        "older",
        base + Duration::from_secs(1),
    );
    write_with_mtime(
        &dir.path().join("zuro.log.2"),
        "middle",
        base + Duration::from_secs(2),
    );
    // Same mtime as zuro.log.1: tie-break by ascending name.
    write_with_mtime(
        &dir.path().join("aaa.log"),
        "tie",
        base + Duration::from_secs(1),
    );
    fs::create_dir_all(dir.path().join("nested")).expect("create nested dir");
    write_with_mtime(
        &dir.path().join("nested").join("hidden.log"),
        "nested",
        base + Duration::from_secs(9),
    );

    let files = list_log_files(dir.path());

    assert_eq!(
        files,
        vec![
            "zuro.log".to_string(),
            "zuro.log.2".to_string(),
            "aaa.log".to_string(),
            "zuro.log.1".to_string(),
        ]
    );
    assert!(files
        .iter()
        .all(|name| !name.contains('/') && !name.contains('\\')));
}

#[test]
fn test_list_log_files_returns_empty_when_directory_missing_or_empty() {
    let dir = TempDir::new();
    assert_eq!(list_log_files(dir.path()), Vec::<String>::new());
    assert_eq!(
        list_log_files(&dir.path().join("missing")),
        Vec::<String>::new()
    );
}

#[test]
fn test_support_info_returns_documented_fields_and_log_metadata_only() {
    let dir = TempDir::new();
    let log_dir = dir.path().join("logs");
    write_with_mtime(
        &log_dir.join("zuro.log"),
        "SUPER-SECRET-CONTENT C1=CC=CC=C1",
        UNIX_EPOCH + Duration::from_secs(2_000),
    );
    write_with_mtime(
        &log_dir.join("zuro.log.1"),
        "older log body",
        UNIX_EPOCH + Duration::from_secs(1_000),
    );

    let info = support_info("0.1.8", Some(log_dir.clone()));
    let json = serde_json::to_value(&info).expect("serialize support info");

    assert_eq!(info.app_version, "0.1.8");
    let expected_os = match std::env::consts::OS {
        "linux" => "Linux",
        "windows" => "Windows",
        "macos" => "macOS",
        other => other,
    };
    assert_eq!(info.os.as_deref(), Some(expected_os));
    assert_eq!(info.arch.as_deref(), Some(std::env::consts::ARCH));
    assert_eq!(info.runtime.as_deref(), Some(RUNTIME_DESCRIPTION));
    assert_eq!(
        info.log_dir.as_deref(),
        Some(log_dir.to_string_lossy().as_ref())
    );
    assert_eq!(
        info.log_files,
        vec!["zuro.log".to_string(), "zuro.log.1".to_string()]
    );

    let mut keys: Vec<_> = json.as_object().expect("object").keys().cloned().collect();
    keys.sort();
    assert_eq!(
        keys,
        vec![
            "app_version",
            "arch",
            "log_dir",
            "log_files",
            "os",
            "os_version",
            "runtime",
        ]
    );
    let serialized = json.to_string();
    assert!(!serialized.contains("SUPER-SECRET-CONTENT"));
    assert!(!serialized.contains("C1=CC=CC=C1"));
    assert!(!serialized.contains("older log body"));
    assert!(info
        .log_files
        .iter()
        .all(|name| !name.contains('/') && !name.contains('\\')));
}

#[test]
fn test_support_info_handles_missing_directory_and_unresolved_log_dir() {
    let dir = TempDir::new();
    let missing = dir.path().join("not-there");

    let with_missing = support_info("0.1.8", Some(missing.clone()));
    assert_eq!(
        with_missing.log_dir.as_deref(),
        Some(missing.to_string_lossy().as_ref())
    );
    assert_eq!(with_missing.log_files, Vec::<String>::new());

    let without_dir = support_info("0.1.8", None);
    assert_eq!(without_dir.log_dir, None);
    assert_eq!(without_dir.log_files, Vec::<String>::new());
    assert_eq!(without_dir.app_version, "0.1.8");
}

#[test]
fn test_support_info_serializes_contract_field_names() {
    let info = SupportInfo {
        app_version: "0.1.8".into(),
        os: Some("Linux".into()),
        os_version: Some("6.x".into()),
        arch: Some("x86_64".into()),
        runtime: Some("Tauri v2".into()),
        log_dir: Some("/tmp/logs".into()),
        log_files: vec!["zuro.log".into()],
    };
    let json = serde_json::to_value(info).expect("serialize");
    assert_eq!(json["app_version"], "0.1.8");
    assert_eq!(json["os"], "Linux");
    assert_eq!(json["os_version"], "6.x");
    assert_eq!(json["arch"], "x86_64");
    assert_eq!(json["runtime"], "Tauri v2");
    assert_eq!(json["log_dir"], "/tmp/logs");
    assert_eq!(json["log_files"][0], "zuro.log");
}

#[test]
fn test_host_log_rotation_and_location_stay_documented() {
    assert_eq!(MAX_LOG_FILE_BYTES, 2_000_000);
    assert_eq!(MAX_LOG_FILES, 5);
    assert_eq!(LOG_FILE_NAME, "zuro.log");

    let source = include_str!("../src/lib.rs");
    assert!(source.contains("TargetKind::LogDir"));
    assert!(source.contains("file_name: Some(\"zuro\".into())"));
    assert!(source.contains("max_file_size(support::MAX_LOG_FILE_BYTES)"));
    assert!(source.contains("RotationStrategy::KeepSome(support::MAX_LOG_FILES)"));
}

#[test]
fn test_encode_log_value_keeps_single_line_and_quotes_unsafe_values() {
    assert_eq!(encode_log_value("0.1.8"), "0.1.8");
    assert_eq!(encode_log_value("/tmp/logs"), "/tmp/logs");
    assert_eq!(encode_log_value("a b"), "\"a b\"");
    assert_eq!(encode_log_value("a=b"), "\"a=b\"");
    assert_eq!(encode_log_value("line1\nline2"), "\"line1\\nline2\"");
    assert_eq!(encode_log_value("quote\"slash\\"), "\"quote\\\"slash\\\\\"");
}

#[test]
fn test_event_fields_formats_stable_event_and_key_values() {
    let line = event_fields(
        "app_start",
        &[
            ("version", "0.1.8".into()),
            ("port", "9321".into()),
            ("note", "hello world".into()),
        ],
    );
    assert_eq!(
        line,
        "event=app_start version=0.1.8 port=9321 note=\"hello world\""
    );
    assert!(!line.contains('\n'));
}

#[test]
fn test_error_event_redacts_and_keeps_component() {
    let line = error_event("host", "failed password=hunter2\nnext token=abc");
    assert!(line.starts_with("event=error component=host message="));
    assert!(!line.contains("hunter2"));
    assert!(!line.contains("token=abc"));
    assert!(!line.contains('\n'));
    assert!(line.contains(REDACTED));
}

#[test]
fn test_scrub_message_redacts_secrets_and_image_payloads() {
    let input = "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9 \
                 password=hunter2 token=abc123 api_key=K-42 cookie=sid=9 \
                 session=sess-1 data:image/png;base64,iVBORw0KGgoAAAANSUhEUg";
    let scrubbed = scrub_message(input);
    for secret in [
        "eyJhbGciOiJIUzI1NiJ9",
        "hunter2",
        "abc123",
        "K-42",
        "sid=9",
        "sess-1",
        "iVBORw0KGgoAAAANSUhEUg",
    ] {
        assert!(!scrubbed.contains(secret), "leaked {secret}: {scrubbed}");
    }
    assert!(scrubbed.contains(REDACTED));
    assert!(!scrubbed.contains('\n'));
}

#[test]
fn test_scrub_message_redacts_raw_document_and_structure_payloads() {
    let molfile =
        "error near\n  -INDIGO-06132617352D\n  14 15  0  0  0  0  0  0  0  0999 V2000\nM  END\n";
    let inchi = "failed InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3";
    let smiles = "failed for C1=CC=CC=C1";
    let sdf = "data\n$$$$\nmore";

    for (input, marker) in [
        (molfile, "V2000"),
        (inchi, "1S/C2H6O"),
        (smiles, "C1=CC=CC=C1"),
        (sdf, "$$$$"),
    ] {
        let scrubbed = scrub_message(input);
        assert!(!scrubbed.contains(marker), "leaked {marker}: {scrubbed}");
        assert!(
            !scrubbed.contains('\n'),
            "lost single-line rule: {scrubbed}"
        );
    }
}

#[test]
fn test_scrub_message_truncates_long_messages_to_500_chars() {
    let input = "é".repeat(650);
    let scrubbed = scrub_message(&input);
    assert_eq!(scrubbed.chars().count(), MAX_MESSAGE_CHARS);
}
