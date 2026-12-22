//! Structured sidecar log events and privacy scrubbing (ADR 0018).
//!
//! The sidecar keeps its existing human-readable tracing messages and adds
//! stable `event=<name>` plus `key=value` fields (contracts §6.6.4):
//!
//! - lifecycle: `sidecar_start` (`port`, `version`), `sidecar_stop` (`reason`);
//! - host/sidecar process events are emitted by the host as `sidecar_spawn`,
//!   `sidecar_ready`, `sidecar_exit` and `panic`;
//! - model store: `model_state` (`state`, `ready`, `installed_bytes`,
//!   `total_bytes`), `download_start`, `download_complete`, `download_failed`
//!   and `download_cancel` (same counters and a scrubbed `error` on failure);
//! - warn/error events: `event=error component=<component> message=<scrubbed>`
//!   where `component` is `host`, `frontend`, `transport`, `recognition`, `ml`
//!   or `ffi`.
//!
//! # Line format and privacy
//!
//! Fields requiring whitespace are quoted/encoded by [`encode_value`] so one
//! event stays on one line. [`scrub_message`] redacts sensitive keys/tokens
//! (secret, token, password, credential, authorization, cookie, api key,
//! session), data URLs/image payloads and raw document/structure payloads
//! (molfile, InChI, SDF and obvious SMILES tokens), then truncates to at most
//! [`MAX_MESSAGE_CHARS`] characters. Logs never include secrets, images or raw
//! document content; document paths/titles are avoided except where a path is
//! required for an actionable filesystem error.

/// Maximum characters kept in one scrubbed log/error message.
pub const MAX_MESSAGE_CHARS: usize = 500;

/// Replacement text for scrubbed sensitive values and payloads.
pub const REDACTED: &str = "[redacted]";

/// Encodes one `key=value` field value for a single-line sidecar log entry.
///
/// Safe ASCII identifier/path characters are emitted directly; whitespace,
/// quotes, `=` or control characters trigger double-quote encoding with
/// `\\n`/`\\r`/`\\t`/`\\\"`/`\\\\` escapes.
pub fn encode_value(value: &str) -> String {
    let safe = !value.is_empty()
        && value.chars().all(|character| {
            character.is_ascii_alphanumeric()
                || matches!(
                    character,
                    '.' | '_' | '-' | '/' | ':' | '@' | '+' | '%' | ','
                )
        });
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

/// Scrubs and truncates a sidecar log message to [`MAX_MESSAGE_CHARS`].
///
/// Redacts sensitive key assignments and bearer tokens, data URLs/image
/// payloads and raw structure/document payloads, keeps the result on one line
/// and truncates to at most [`MAX_MESSAGE_CHARS`] characters.
pub fn scrub_message(message: &str) -> String {
    if contains_raw_structure(message) {
        return REDACTED.to_string();
    }

    let single_line: String = message
        .chars()
        .map(|character| match character {
            '\n' | '\r' | '\t' => ' ',
            other => other,
        })
        .collect();
    let without_data_urls = redact_payload_segments(&single_line, "data:");
    let without_base64 = redact_payload_segments(&without_data_urls, "base64,");
    let without_assignments = redact_sensitive_assignments(&without_base64);
    let without_bearer = redact_auth_scheme(&without_assignments, "bearer ");
    let without_basic = redact_auth_scheme(&without_bearer, "basic ");
    redact_smiles_runs(&without_basic)
        .chars()
        .take(MAX_MESSAGE_CHARS)
        .collect()
}

/// Formats stable structured event fields (`event=<name> key=value ...`).
///
/// Each field value is scrubbed via [`scrub_message`] and encoded via
/// [`encode_value`]; fields keep their declaration order.
pub fn event_fields(event: &str, fields: &[(&str, String)]) -> String {
    let mut line = format!("event={}", encode_value(event));
    for (key, value) in fields {
        line.push(' ');
        line.push_str(key);
        line.push('=');
        line.push_str(&encode_value(&scrub_message(value)));
    }
    line
}

/// Formats a structured warn/error event (`event=error component=...`).
///
/// `component` is one of `host`, `frontend`, `transport`, `recognition`, `ml`
/// or `ffi`; `message` is scrubbed and truncated before encoding.
pub fn error_event(component: &str, message: &str) -> String {
    event_fields(
        "error",
        &[
            ("component", component.to_string()),
            ("message", scrub_message(message)),
        ],
    )
}

/// Formats a molecule-search failure event (`event=search_failed`).
///
/// Stable fields are `code` (`invalid_query`, `rate_limited`, `timeout`,
/// `unavailable` or `upstream_error`) and `upstream_status` (the HTTP status
/// when one was received, otherwise `none`). The query, upstream URL and raw
/// upstream body are never part of the event.
pub fn search_failure_event(code: &str, upstream_status: Option<u16>) -> String {
    event_fields(
        "search_failed",
        &[
            ("code", code.to_string()),
            (
                "upstream_status",
                upstream_status
                    .map(|status| status.to_string())
                    .unwrap_or_else(|| "none".to_string()),
            ),
        ],
    )
}

/// Formats a common-name lookup failure event (`event=name_lookup_failed`).
///
/// Stable fields are `code` (`invalid_identity`, `rate_limited`, `timeout`,
/// `unavailable` or `upstream_error`) and `upstream_status` (the HTTP status
/// when one was received, otherwise `none`). The identity/SMILES, upstream
/// URL, raw upstream body, document content, images, paths, tab names and
/// secrets are never part of the event.
pub fn name_lookup_failure_event(code: &str, upstream_status: Option<u16>) -> String {
    event_fields(
        "name_lookup_failed",
        &[
            ("code", code.to_string()),
            (
                "upstream_status",
                upstream_status
                    .map(|status| status.to_string())
                    .unwrap_or_else(|| "none".to_string()),
            ),
        ],
    )
}

/// Formats a `model_state` event with the documented counters.
///
/// Fields are `state`, `ready`, `installed_bytes` and `total_bytes`.
pub fn model_state_event(
    state: &str,
    ready: bool,
    installed_bytes: u64,
    total_bytes: u64,
) -> String {
    event_fields(
        "model_state",
        &[
            ("state", state.to_string()),
            ("ready", ready.to_string()),
            ("installed_bytes", installed_bytes.to_string()),
            ("total_bytes", total_bytes.to_string()),
        ],
    )
}

/// Formats a download lifecycle event with the documented model counters.
///
/// `event` is one of `download_start`, `download_complete`, `download_failed`
/// or `download_cancel`; fields are `state`, `ready`, `installed_bytes`,
/// `total_bytes` and, when present, a scrubbed `error`.
pub fn download_event(
    event: &str,
    state: &str,
    ready: bool,
    installed_bytes: u64,
    total_bytes: u64,
    error: Option<&str>,
) -> String {
    let mut fields = vec![
        ("state", state.to_string()),
        ("ready", ready.to_string()),
        ("installed_bytes", installed_bytes.to_string()),
        ("total_bytes", total_bytes.to_string()),
    ];
    if let Some(error) = error {
        fields.push(("error", error.to_string()));
    }
    event_fields(event, &fields)
}

/// True when the text carries raw molfile, InChI, SDF or similar payloads.
fn contains_raw_structure(message: &str) -> bool {
    ["V2000", "V3000", "M  END", "$$$$", "InChI="]
        .iter()
        .any(|marker| message.contains(marker))
}

/// Replaces every `needle`-prefixed payload segment with [`REDACTED`].
fn redact_payload_segments(input: &str, needle: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let mut output = String::with_capacity(input.len());
    let mut cursor = 0;
    let mut search = 0;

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
            let character = input[end..].chars().next().expect("valid char boundary");
            end += character.len_utf8();
        }
        output.push_str(&input[cursor..start]);
        output.push_str(REDACTED);
        let next_cursor = if end == start {
            start + needle.len()
        } else {
            end
        };
        cursor = next_cursor;
        search = next_cursor;
    }
    output.push_str(&input[cursor..]);
    output
}

fn is_sensitive_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    [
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
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn is_key_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-'
}

fn is_value_delimiter(byte: u8) -> bool {
    byte.is_ascii_whitespace()
        || matches!(
            byte,
            b',' | b';' | b'&' | b')' | b']' | b'}' | b'"' | b'\'' | b'<'
        )
}

fn redact_sensitive_assignments(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut output = String::with_capacity(input.len());
    let mut copied = 0;
    let mut index = 0;

    while index < bytes.len() {
        let at_boundary = index == 0 || !is_key_byte(bytes[index - 1]);
        if at_boundary && is_key_byte(bytes[index]) {
            let key_end = {
                let mut end = index;
                while end < bytes.len() && is_key_byte(bytes[end]) {
                    end += 1;
                }
                end
            };
            let mut separator = key_end;
            while separator < bytes.len() && (bytes[separator] == b' ' || bytes[separator] == b'\t')
            {
                separator += 1;
            }
            if separator < bytes.len()
                && (bytes[separator] == b'=' || bytes[separator] == b':')
                && is_sensitive_key(&input[index..key_end])
            {
                let mut value_start = separator + 1;
                while value_start < bytes.len()
                    && (bytes[value_start] == b' ' || bytes[value_start] == b'\t')
                {
                    value_start += 1;
                }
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
    if bytes[start] == b'"' || bytes[start] == b'\'' {
        let quote = bytes[start];
        let mut end = start + 1;
        while end < bytes.len() {
            if bytes[end] == b'\\' && end + 1 < bytes.len() {
                end += 2;
                continue;
            }
            if bytes[end] == quote {
                end += 1;
                break;
            }
            end += 1;
        }
        return (start, end);
    }

    let lower = input[start..].to_ascii_lowercase();
    let prefix_len = if lower.starts_with("bearer ") {
        Some("bearer ".len())
    } else if lower.starts_with("basic ") {
        Some("basic ".len())
    } else {
        None
    };
    if let Some(prefix_len) = prefix_len {
        let mut token_start = start + prefix_len;
        while token_start < bytes.len()
            && (bytes[token_start] == b' ' || bytes[token_start] == b'\t')
        {
            token_start += 1;
        }
        let mut end = token_start;
        while end < bytes.len() && !is_value_delimiter(bytes[end]) {
            let character = input[end..].chars().next().expect("valid char boundary");
            end += character.len_utf8();
        }
        return (start, end);
    }

    let mut end = start;
    while end < bytes.len() && !is_value_delimiter(bytes[end]) {
        let character = input[end..].chars().next().expect("valid char boundary");
        end += character.len_utf8();
    }
    (start, end)
}

fn redact_auth_scheme(input: &str, scheme: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let bytes = input.as_bytes();
    let mut output = String::with_capacity(input.len());
    let mut cursor = 0;
    let mut search = 0;

    while let Some(relative) = lower[search..].find(scheme) {
        let start = search + relative;
        let preceded_by_key = start > 0 && is_key_byte(bytes[start - 1]);
        if preceded_by_key {
            search = start + scheme.len();
            continue;
        }
        let mut token_start = start + scheme.len();
        while token_start < bytes.len()
            && (bytes[token_start] == b' ' || bytes[token_start] == b'\t')
        {
            token_start += 1;
        }
        let mut end = token_start;
        while end < bytes.len() && !is_value_delimiter(bytes[end]) {
            let character = input[end..].chars().next().expect("valid char boundary");
            end += character.len_utf8();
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
    matches!(
        byte,
        b'C' | b'N'
            | b'O'
            | b'S'
            | b'P'
            | b'F'
            | b'I'
            | b'B'
            | b'H'
            | b'c'
            | b'n'
            | b'o'
            | b's'
            | b'p'
    ) || byte.is_ascii_digit()
        || matches!(
            byte,
            b'[' | b']'
                | b'('
                | b')'
                | b'='
                | b'#'
                | b'@'
                | b'+'
                | b'-'
                | b'/'
                | b'\\'
                | b'.'
                | b'%'
        )
}

fn looks_like_smiles(run: &str) -> bool {
    if run.len() < 4 {
        return false;
    }
    let has_atom = run.chars().any(|character| {
        matches!(
            character,
            'C' | 'N' | 'O' | 'S' | 'P' | 'F' | 'I' | 'B' | 'H' | 'c' | 'n' | 'o' | 's' | 'p'
        )
    });
    let has_structure = run.chars().any(|character| {
        character.is_ascii_digit()
            || matches!(character, '=' | '#' | '[' | ']' | '(' | ')' | '@' | '+')
    });
    has_atom && has_structure
}

fn redact_smiles_runs(input: &str) -> String {
    let bytes = input.as_bytes();
    let redacted = REDACTED.as_bytes();
    let mut output = String::with_capacity(input.len());
    let mut cursor = 0;
    let mut index = 0;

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

fn is_smiles_start(byte: u8) -> bool {
    matches!(
        byte,
        b'C' | b'N'
            | b'O'
            | b'S'
            | b'P'
            | b'F'
            | b'I'
            | b'B'
            | b'H'
            | b'c'
            | b'n'
            | b'o'
            | b's'
            | b'p'
            | b'['
            | b'('
    )
}
