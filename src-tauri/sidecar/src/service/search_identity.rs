//! Canonical identity helper for molecule search results (ADR 0019,
//! `docs/planning/contracts.md` §3.7 and §5.1).
//!
//! The canonical identity string is either `inchikey:<UPPER-CASE InChIKey>`
//! when an InChIKey is derivable or can be validated, or `<source>:<id>`
//! (`pubchem:<cid>`, `library:<slug>`) when it cannot. The fallback is
//! deterministic and stable for cached results because cache entries keep the
//! original `source` and `id`.
//!
//! # Bundled Indigo capability
//!
//! The pinned Indigo 1.49 native build exposes no InChI/InChIKey entry point in
//! its C ABI (the library only links the internal C++ InChI wrapper), so the
//! sidecar cannot derive an InChIKey from a SMILES string with the bundled
//! build. This module never synthesizes a key: it accepts an upstream PubChem
//! `InChIKey` only after strict 27-character `14-10-1` syntax validation and
//! otherwise falls back to `pubchem:<id>` with `inchikey: null`. If a future
//! Indigo build exposes derivation, [`derive_inchikey_via_indigo`] is the
//! single place to wire it in; its `None` result today is intentional.

/// Length of a canonical InChIKey string (`AAAAAAAAAAAAAA-BBBBBBBBBB-C`).
pub const INCHIKEY_LEN: usize = 27;

/// A normalized search identity: the optional InChIKey plus the identity key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedIdentity {
    /// Upper-case 27-character InChIKey when available; otherwise `None`.
    pub inchikey: Option<String>,
    /// `inchikey:<KEY>` or `<source>:<id>` fallback used for deduplication.
    pub identity: String,
}

/// Validates and normalizes an InChIKey candidate to upper case.
///
/// Accepts exactly 27 characters in the canonical `14-10-1` layout with ASCII
/// uppercase letters and dashes; surrounding whitespace and lower case are
/// normalized. Returns `None` for malformed keys so callers fall back to
/// `source:id` rather than inventing a value.
pub fn normalize_inchikey(candidate: &str) -> Option<String> {
    let upper = candidate.trim().to_ascii_uppercase();
    let bytes = upper.as_bytes();
    if bytes.len() != INCHIKEY_LEN {
        return None;
    }
    for (index, byte) in bytes.iter().enumerate() {
        let valid = if index == 14 || index == 25 {
            *byte == b'-'
        } else {
            byte.is_ascii_uppercase()
        };
        if !valid {
            return None;
        }
    }
    Some(upper)
}

/// Attempts to derive an InChIKey from `smiles` through bundled Indigo.
///
/// The bundled Indigo C ABI used by the sidecar exports no InChI/InChIKey
/// entry point, so derivation is unavailable and this returns `None`. It is
/// deliberately not a fake hash: callers fall back to a validated upstream
/// key (when supplied) or the deterministic `<source>:<id>` identity.
pub fn derive_inchikey_via_indigo(_smiles: &str) -> Option<String> {
    None
}

/// Resolves the canonical identity for one search result.
///
/// Precedence: an InChIKey derived through Indigo, then a strictly validated
/// upstream InChIKey, then the deterministic `<source>:<id>` fallback. The
/// returned InChIKey is always upper case and [`none`] when no valid key
/// exists.
///
/// [`none`]: Option::None
pub fn resolve_identity(
    source: &str,
    id: &str,
    smiles: &str,
    upstream_inchikey: Option<&str>,
) -> ResolvedIdentity {
    let derived = derive_inchikey_via_indigo(smiles);
    let validated_upstream = upstream_inchikey.and_then(normalize_inchikey);
    let key = derived.or(validated_upstream);
    match key {
        Some(key) => ResolvedIdentity {
            identity: format!("inchikey:{key}"),
            inchikey: Some(key),
        },
        None => ResolvedIdentity {
            identity: format!("{source}:{id}"),
            inchikey: None,
        },
    }
}
