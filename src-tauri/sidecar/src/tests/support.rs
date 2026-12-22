//! Tests for structured sidecar log events and the privacy scrub helper
//! (ADR 0018, `docs/planning/contracts.md` §6.6.4).
//!
//! The event/scrub helpers are pure, so these tests run without models,
//! runtime or network and pin the required fields, truncation and absence of
//! secrets, images or raw document content. Source assertions keep required
//! lifecycle/model-state/error events wired into the sidecar paths.

use crate::observability::{
    download_event, encode_value, error_event, event_fields, model_state_event, scrub_message,
    MAX_MESSAGE_CHARS, REDACTED,
};

#[test]
fn test_encode_value_keeps_single_line_and_quotes_unsafe_values() {
    assert_eq!(encode_value("ready"), "ready");
    assert_eq!(encode_value("/tmp/models"), "/tmp/models");
    assert_eq!(encode_value("two words"), "\"two words\"");
    assert_eq!(encode_value("a=b"), "\"a=b\"");
    assert_eq!(encode_value("line1\r\nline2"), "\"line1\\r\\nline2\"");
    assert_eq!(encode_value("quote\"slash\\"), "\"quote\\\"slash\\\\\"");
}

#[test]
fn test_event_fields_formats_stable_event_and_key_values() {
    let line = event_fields(
        "sidecar_start",
        &[
            ("port", "9321".into()),
            ("version", "0.1.8".into()),
            ("note", "hello world".into()),
        ],
    );
    assert_eq!(
        line,
        "event=sidecar_start port=9321 version=0.1.8 note=\"hello world\""
    );
    assert!(!line.contains('\n'));
}

#[test]
fn test_model_state_event_carries_documented_counters() {
    let line = model_state_event("ready", true, 323_987_190, 323_987_190);
    assert_eq!(
        line,
        "event=model_state state=ready ready=true installed_bytes=323987190 total_bytes=323987190"
    );
}

#[test]
fn test_download_events_carry_counters_and_scrubbed_error() {
    let start = download_event("download_start", "downloading", false, 0, 323_987_190, None);
    assert_eq!(
        start,
        "event=download_start state=downloading ready=false installed_bytes=0 total_bytes=323987190"
    );

    let complete = download_event(
        "download_complete",
        "ready",
        true,
        323_987_190,
        323_987_190,
        None,
    );
    assert!(complete.starts_with("event=download_complete state=ready ready=true "));

    let cancelled = download_event("download_cancel", "cancelled", false, 42, 100, None);
    assert!(cancelled.starts_with("event=download_cancel state=cancelled ready=false "));

    let failed = download_event(
        "download_failed",
        "failed",
        false,
        12,
        100,
        Some("could not download https://example.test password=hunter2\nnext"),
    );
    assert!(failed.starts_with("event=download_failed state=failed ready=false "));
    assert!(failed.contains("installed_bytes=12"));
    assert!(failed.contains("total_bytes=100"));
    assert!(failed.contains("error="));
    assert!(failed.contains(REDACTED));
    assert!(!failed.contains("hunter2"));
    assert!(!failed.contains('\n'));
}

#[test]
fn test_error_event_has_component_and_scrubbed_message() {
    for component in ["host", "frontend", "transport", "recognition", "ml", "ffi"] {
        let line = error_event(component, "failed token=abc123 data:image/png;base64,AAAA");
        assert!(line.starts_with(&format!("event=error component={component} message=")));
        assert!(!line.contains("abc123"));
        assert!(!line.contains("base64,AAAA"));
        assert!(line.contains(REDACTED));
    }
}

#[test]
fn test_scrub_message_redacts_secrets_credentials_and_image_payloads() {
    let input = "secret=s3cr3t password: hunter2 passwd=pw credential=CREDVAL \
                 Authorization: Bearer eyJabc.def.ghi cookie=sessionid \
                 api-key=AK-9 session=sess-9 data:image/png;base64,iVBORw0KGgo";
    let scrubbed = scrub_message(input);
    for leaked in [
        "s3cr3t",
        "hunter2",
        "pw",
        "CREDVAL",
        "eyJabc.def.ghi",
        "sessionid",
        "AK-9",
        "sess-9",
        "iVBORw0KGgo",
    ] {
        assert!(!scrubbed.contains(leaked), "leaked {leaked}: {scrubbed}");
    }
    assert!(scrubbed.contains(REDACTED));
}

#[test]
fn test_scrub_message_redacts_raw_structures_documents_and_inchi() {
    let cases = [
        (
            "failed near\n  -INDIGO-000\n  14 15  0  0  0  0  0  0  0  0999 V2000\nM  END\n",
            "V2000",
        ),
        ("failed InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3", "1S/C2H6O"),
        ("failed smiles C1=CC=CC=C1", "C1=CC=CC=C1"),
        ("line1\n$$$$\nSDF record", "$$$$"),
        (
            "error with image data:image/jpeg;base64,/9j/4AAQSkZJRg",
            "/9j/4AAQSkZJRg",
        ),
    ];
    for (input, marker) in cases {
        let scrubbed = scrub_message(input);
        assert!(!scrubbed.contains(marker), "leaked {marker}: {scrubbed}");
        assert!(!scrubbed.contains('\n'), "not single-line: {scrubbed}");
    }
}

#[test]
fn test_scrub_message_truncates_to_500_chars() {
    let input = "x".repeat(900);
    let scrubbed = scrub_message(&input);
    assert_eq!(scrubbed.chars().count(), MAX_MESSAGE_CHARS);
}

#[test]
fn test_sidecar_sources_wire_required_structured_events() {
    let main = include_str!("../main.rs");
    assert!(main.contains("sidecar_start"));
    assert!(main.contains("sidecar_stop"));
    assert!(main.contains("\"panic\""));
    assert!(main.matches("event_fields").count() >= 2);

    let download = include_str!("../service/ml/download.rs");
    assert!(download.contains("model_state_event"));
    assert!(download.contains("\"download_start\""));
    assert!(download.contains("\"download_complete\""));
    assert!(download.contains("\"download_failed\""));
    assert!(download.contains("\"download_cancel\""));

    let error = include_str!("../error.rs");
    assert!(error.contains("error_event"));

    let imago = include_str!("../transport/imago.rs");
    assert!(imago.contains("error_event"));
}
