//! Privacy-safe host support diagnostics (`support_info`, ADR 0018).
//!
//! The Tauri host exposes `support_info` as an additive, read-only IPC command
//! (`docs/planning/contracts.md` §6.6.1). It reports the app version, descriptive
//! OS/version/architecture/runtime strings, the application log directory and
//! the base names of existing log files ordered newest first (mtime, then
//! name). It resolves paths and lists directory metadata only: it never opens,
//! reads or returns log contents.
//!
//! # Log location and rotation invariants
//!
//! `tauri-plugin-log` writes `zuro.log` inside the Tauri app log directory
//! (`<appDataDir>/logs/zuro.log`; Linux
//! `~/.local/share/dev.spalax.zuro/logs/zuro.log`, Windows
//! `%LOCALAPPDATA%\dev.spalax.zuro\logs\zuro.log`), keeps the last
//! [`MAX_LOG_FILES`] files of at most [`MAX_LOG_FILE_BYTES`] bytes each, and
//! mirrors lines to stdout. New structured lifecycle, model-state and error
//! fields use the existing tags and line format (`event=<name>` plus
//! `key=value` fields); see [`event_fields`] and [`error_event`].
//!
//! Privacy rules for every host log line:
//!
//! - sensitive keys and tokens (secrets, credentials, passwords, authorization
//!   headers, cookies, API keys, sessions) are replaced with [`REDACTED`];
//! - data URLs, image payloads and raw structure/document text are redacted;
//! - long messages are truncated to [`MAX_MESSAGE_CHARS`] characters and stay
//!   single-line;
//! - document paths and titles are not logged except where a path is required
//!   for an actionable filesystem error.

use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// Byte cap of each rotating host log file (`tauri-plugin-log` invariant).
pub const MAX_LOG_FILE_BYTES: u128 = 2_000_000;

/// Number of rotating host log files kept by `tauri-plugin-log`.
pub const MAX_LOG_FILES: usize = 5;

/// Base name of the rotating host log file (`<appDataDir>/logs/zuro.log`).
pub const LOG_FILE_NAME: &str = "zuro.log";

/// Maximum characters kept in one scrubbed log/error message.
pub const MAX_MESSAGE_CHARS: usize = 500;

/// Replacement text for scrubbed sensitive values and payloads.
pub const REDACTED: &str = "[redacted]";

/// Runtime description reported to the support diagnostics summary.
pub const RUNTIME_DESCRIPTION: &str = "Tauri v2";

/// Host command response for `support_info` (contract §6.6.1).
///
/// `app_version`, `os`, `os_version`, `arch` and `runtime` are descriptive
/// strings; the latter four are `None` only when the host cannot resolve them.
/// `log_dir` is `None` when the app log directory cannot be resolved, and
/// `log_files` contains base names only (never paths or contents), newest
/// first, or an empty list when the directory is missing or empty.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct SupportInfo {
    /// Application version from the Tauri package info.
    pub app_version: String,
    /// Operating-system label (for example `Linux` or `Windows`).
    pub os: Option<String>,
    /// Operating-system version string when it can be resolved locally.
    pub os_version: Option<String>,
    /// CPU architecture label (for example `x86_64`).
    pub arch: Option<String>,
    /// Runtime description (`Tauri v2`).
    pub runtime: Option<String>,
    /// Application log directory, or `None` when unresolved.
    pub log_dir: Option<String>,
    /// Existing log file base names, newest first (mtime, then name).
    pub log_files: Vec<String>,
}

/// Builds the `support_info` response without touching log file contents.
///
/// Resolves descriptive OS/version/architecture/runtime metadata and lists
/// only the base names of regular files under `log_dir`. A missing or
/// unreadable directory yields `log_files: []` while `log_dir` remains the
/// string form of the resolved path.
pub fn support_info(app_version: impl Into<String>, log_dir: Option<PathBuf>) -> SupportInfo {
    let (resolved_dir, log_files) = match log_dir {
        Some(path) => (
            Some(path.to_string_lossy().to_string()),
            list_log_files(&path),
        ),
        None => (None, Vec::new()),
    };
    SupportInfo {
        app_version: app_version.into(),
        os: Some(os_label().to_string()),
        os_version: os_version(),
        arch: Some(std::env::consts::ARCH.to_string()),
        runtime: Some(RUNTIME_DESCRIPTION.to_string()),
        log_dir: resolved_dir,
        log_files,
    }
}

fn os_label() -> &'static str {
    match std::env::consts::OS {
        "linux" => "Linux",
        "windows" => "Windows",
        "macos" => "macOS",
        other => other,
    }
}

fn os_version() -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        std::fs::read_to_string("/proc/sys/kernel/osrelease")
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

/// Lists regular-file base names in `log_dir`, newest first by mtime then name.
///
/// Returns `[]` when the directory is missing, unreadable or empty. Directory
/// entries, subdirectories and non-UTF-8 names are skipped. Only metadata is
/// read: no file content is opened or returned.
pub fn list_log_files(log_dir: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(log_dir) else {
        return Vec::new();
    };
    let mut files: Vec<(SystemTime, String)> = entries
        .filter_map(|entry| {
            let entry = entry.ok()?;
            if !entry.file_type().ok()?.is_file() {
                return None;
            }
            let name = entry.file_name().to_str()?.to_string();
            let modified = entry
                .metadata()
                .ok()
                .and_then(|metadata| metadata.modified().ok())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            Some((modified, name))
        })
        .collect();
    files.sort_by(|(left_time, left_name), (right_time, right_name)| {
        right_time
            .cmp(left_time)
            .then_with(|| left_name.cmp(right_name))
    });
    files.into_iter().map(|(_, name)| name).collect()
}

const SAFE_VALUE_CHARS: &str = "._-/:@+%,";

/// Encodes one `key=value` field value for a single-line log entry.
///
/// Values made only of safe ASCII identifier/path characters are emitted
/// directly; anything containing whitespace, quotes, `=`, or control
/// characters is double-quoted with `\\n`/`\\r`/`\\t`/`\\\"`/`\\\\` escapes so
/// the line stays parseable and single-line.
pub fn encode_log_value(value: &str) -> String {
    let safe = !value.is_empty()
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || SAFE_VALUE_CHARS.contains(c));
    if safe {
        return value.to_string();
    }
    let mut quoted = String::with_capacity(value.len() + 2);
    quoted.push('"');
    for character in value.chars() {
        match character {
            '\\' => quoted.push_str("\\\\"),
            '"' => quoted.push_str("\\\""),
            '\n' => quoted.push_str("\\n"),
            '\r' => quoted.push_str("\\r"),
            '\t' => quoted.push_str("\\t"),
            control if control.is_control() => {
                use std::fmt::Write as _;
                let _ = write!(quoted, "\\u{{{:x}}}", control as u32);
            }
            other => quoted.push(other),
        }
    }
    quoted.push('"');
    quoted
}

const RAW_STRUCTURE_MARKERS: &[&str] = &["V2000", "V3000", "M  END", "$$$$", "InChI="];
const SENSITIVE_KEY_PARTS: &[&str] = &[
    "secret",
    "token",
    "password",
    "passwd",
    "credential",
    "authorization",
    "cookie",
    "api_key",
    "api-key",
    "apikey",
    "session",
];
const VALUE_DELIMITERS: &[u8] = b",;&)]}\"'<";
const SMILES_BYTES: &str = "CNOSPFIBHcnosp0123456789[]()=#@+-./%\\";
const SMILES_ATOMS: &str = "CNOSPFIBHcnosp";
const SMILES_STARTS: &str = "CNOSPFIBHcnosp[(";
const SMILES_STRUCTURE: &str = "=#[]()@+";

/// Scrubs and truncates a host log message to at most [`MAX_MESSAGE_CHARS`].
///
/// Replaces sensitive key assignments and bearer tokens with [`REDACTED`],
/// redacts data URLs and raw structure/document payloads (molfile, InChI, SDF
/// and obvious SMILES tokens), collapses newlines so the result stays
/// single-line, and truncates to [`MAX_MESSAGE_CHARS`] characters.
pub fn scrub_message(message: &str) -> String {
    if RAW_STRUCTURE_MARKERS
        .iter()
        .any(|marker| message.contains(marker))
    {
        return REDACTED.to_string();
    }
    let single_line: String = message
        .chars()
        .map(|c| {
            if matches!(c, '\n' | '\r' | '\t') {
                ' '
            } else {
                c
            }
        })
        .collect();
    let text = redact_payload_segments(&single_line, "data:");
    let text = redact_payload_segments(&text, "base64,");
    let text = redact_sensitive_assignments(&text);
    let text = redact_auth_scheme(&text, "bearer ");
    let text = redact_auth_scheme(&text, "basic ");
    redact_smiles_runs(&text)
        .chars()
        .take(MAX_MESSAGE_CHARS)
        .collect()
}

/// Formats stable structured event fields for a host log line.
///
/// Returns `event=<name>` followed by `key=value` fields in declaration order.
/// Every value is scrubbed via [`scrub_message`] and encoded via
/// [`encode_log_value`]; values with whitespace are quoted so a line stays
/// single-line.
pub fn event_fields(event: &str, fields: &[(&str, String)]) -> String {
    let mut line = format!("event={}", encode_log_value(event));
    for (key, value) in fields {
        line.push(' ');
        line.push_str(key);
        line.push('=');
        line.push_str(&encode_log_value(&scrub_message(value)));
    }
    line
}

/// Formats a structured warn/error event (`event=error component=...`).
///
/// `component` names the source (`host`, `frontend`, `transport`,
/// `recognition`, `ml` or `ffi`); `message` is scrubbed and truncated to
/// [`MAX_MESSAGE_CHARS`] characters before encoding.
pub fn error_event(component: &str, message: &str) -> String {
    event_fields(
        "error",
        &[
            ("component", component.to_string()),
            ("message", scrub_message(message)),
        ],
    )
}

fn redact_payload_segments(input: &str, needle: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let mut output = String::with_capacity(input.len());
    let (mut cursor, mut search) = (0, 0);
    while let Some(relative) = lower[search..].find(needle) {
        let start = search + relative;
        let mut end = start + needle.len();
        while end < input.len() {
            let byte = input.as_bytes()[end];
            if byte.is_ascii_whitespace()
                || matches!(byte, b'"' | b'\'' | b')' | b']' | b'}' | b'<')
            {
                break;
            }
            end += input[end..].chars().next().map_or(1, char::len_utf8);
        }
        output.push_str(&input[cursor..start]);
        output.push_str(REDACTED);
        cursor = end;
        search = end;
    }
    output.push_str(&input[cursor..]);
    output
}

fn is_sensitive_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    SENSITIVE_KEY_PARTS
        .iter()
        .any(|needle| lower.contains(needle))
}

fn is_key_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-'
}

fn is_value_delimiter(byte: u8) -> bool {
    byte.is_ascii_whitespace() || VALUE_DELIMITERS.contains(&byte)
}

fn skip_spaces(bytes: &[u8], mut index: usize) -> usize {
    while index < bytes.len() && (bytes[index] == b' ' || bytes[index] == b'\t') {
        index += 1;
    }
    index
}

fn redact_sensitive_assignments(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut output = String::with_capacity(input.len());
    let (mut copied, mut index) = (0, 0);
    while index < bytes.len() {
        let at_boundary = index == 0 || !is_key_byte(bytes[index - 1]);
        if at_boundary && is_key_byte(bytes[index]) {
            let mut key_end = index;
            while key_end < bytes.len() && is_key_byte(bytes[key_end]) {
                key_end += 1;
            }
            let separator = skip_spaces(bytes, key_end);
            let has_separator = separator < bytes.len()
                && matches!(bytes[separator], b'=' | b':')
                && is_sensitive_key(&input[index..key_end]);
            if has_separator {
                let value_start = skip_spaces(bytes, separator + 1);
                let (start, end) = value_span(input, value_start);
                output.push_str(&input[copied..start]);
                output.push_str(REDACTED);
                copied = end;
                index = end.max(key_end);
                continue;
            }
            index = key_end;
            continue;
        }
        index += 1;
    }
    output.push_str(&input[copied..]);
    output
}

fn value_span(input: &str, start: usize) -> (usize, usize) {
    let bytes = input.as_bytes();
    if start >= bytes.len() {
        return (start, start);
    }
    if matches!(bytes[start], b'"' | b'\'') {
        let quote = bytes[start];
        let mut end = start + 1;
        while end < bytes.len() {
            if bytes[end] == b'\\' && end + 1 < bytes.len() {
                end += 2;
                continue;
            }
            end += 1;
            if bytes[end - 1] == quote {
                break;
            }
        }
        return (start, end);
    }
    let lower = input[start..].to_ascii_lowercase();
    let after_prefix = if lower.starts_with("bearer ") {
        Some("bearer ".len())
    } else if lower.starts_with("basic ") {
        Some("basic ".len())
    } else {
        None
    };
    let mut scan_start = start;
    if let Some(prefix_len) = after_prefix {
        scan_start = skip_spaces(bytes, start + prefix_len);
    }
    let mut end = scan_start;
    while end < bytes.len() && !is_value_delimiter(bytes[end]) {
        end += input[end..].chars().next().map_or(1, char::len_utf8);
    }
    (start, end)
}

fn redact_auth_scheme(input: &str, scheme: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let bytes = input.as_bytes();
    let mut output = String::with_capacity(input.len());
    let (mut cursor, mut search) = (0, 0);
    while let Some(relative) = lower[search..].find(scheme) {
        let start = search + relative;
        if start > 0 && is_key_byte(bytes[start - 1]) {
            search = start + scheme.len();
            continue;
        }
        let token_start = skip_spaces(bytes, start + scheme.len());
        let mut end = token_start;
        while end < bytes.len() && !is_value_delimiter(bytes[end]) {
            end += input[end..].chars().next().map_or(1, char::len_utf8);
        }
        output.push_str(&input[cursor..token_start]);
        output.push_str(REDACTED);
        cursor = end;
        search = end;
    }
    output.push_str(&input[cursor..]);
    output
}

fn is_smiles_byte(byte: u8) -> bool {
    SMILES_BYTES.as_bytes().contains(&byte)
}

fn is_smiles_start(byte: u8) -> bool {
    SMILES_STARTS.as_bytes().contains(&byte)
}

fn looks_like_smiles(run: &str) -> bool {
    run.len() >= 4
        && run.chars().any(|c| SMILES_ATOMS.contains(c))
        && run
            .chars()
            .any(|c| c.is_ascii_digit() || SMILES_STRUCTURE.contains(c))
}

fn redact_smiles_runs(input: &str) -> String {
    let bytes = input.as_bytes();
    let redacted = REDACTED.as_bytes();
    let mut output = String::with_capacity(input.len());
    let (mut cursor, mut index) = (0, 0);
    while index < bytes.len() {
        if bytes[index..].starts_with(redacted) {
            index += redacted.len();
            continue;
        }
        if is_smiles_byte(bytes[index]) {
            let mut end = index;
            while end < bytes.len()
                && !bytes[end..].starts_with(redacted)
                && is_smiles_byte(bytes[end])
            {
                end += 1;
            }
            let mut run_start = index;
            while run_start < end && !is_smiles_start(bytes[run_start]) {
                run_start += 1;
            }
            if run_start < end && looks_like_smiles(&input[run_start..end]) {
                output.push_str(&input[cursor..run_start]);
                output.push_str(REDACTED);
                cursor = end;
            }
            index = end;
        } else {
            index += 1;
        }
    }
    output.push_str(&input[cursor..]);
    output
}
