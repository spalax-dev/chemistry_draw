/**
 * Canonical molecule-search identity helpers (ADR 0019,
 * `docs/planning/contracts.md` §5.1.1).
 *
 * Pure module: the canonical identity is `inchikey:<UPPER-CASE InChIKey>` when
 * a valid InChIKey is available (the sidecar derives or validates it through
 * Indigo; the frontend accepts it), otherwise a deterministic `source:id`
 * fallback (`library:<slug>` or `pubchem:<cid>`). It imports neither Tauri nor
 * the DOM.
 */

/** Documented InChIKey shape: 14-10-1 uppercase blocks separated by dashes. */
const INCHIKEY_PATTERN = /^[A-Z0-9]{14}-[A-Z0-9]{10}-[A-Z]$/;

/** Inputs needed to derive one canonical search identity. */
export interface SearchIdentityInput {
  /** Result source, for example `library` or `pubchem`. */
  source: string;
  /** Stable per-source result id (library slug or PubChem CID). */
  id: string;
  /** InChIKey provided by the sidecar or library entry, or `null`. */
  inchikey: string | null;
}

/**
 * Returns whether `value` is a 27-character dashed InChIKey in upper case.
 *
 * @param value - candidate value of unknown type.
 * @returns `true` only for the documented InChIKey shape.
 */
export function isValidInchikey(value: unknown): value is string {
  return typeof value === "string" && INCHIKEY_PATTERN.test(value);
}

/**
 * Normalizes an InChIKey provided by a trusted source: trims, upper-cases and
 * validates it. Invalid or empty values become `null` so identity falls back
 * to `<source>:<id>` instead of inventing chemistry.
 *
 * @param value - candidate InChIKey from the wire, cache or library entry.
 * @returns the canonical upper-case InChIKey, or `null` when invalid.
 */
export function normalizeInchikey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  return isValidInchikey(normalized) ? normalized : null;
}

/**
 * Derives the canonical search identity for a candidate result: InChIKey
 * identity when a valid key is present, otherwise `<source>:<id>`.
 *
 * @param input - source, stable id and optional InChIKey.
 * @returns `inchikey:<KEY>` or `<source>:<id>`.
 */
export function deriveSearchIdentity(input: SearchIdentityInput): string {
  const inchikey = normalizeInchikey(input.inchikey);
  if (inchikey !== null) return `inchikey:${inchikey}`;
  return `${input.source.trim()}:${input.id.trim()}`;
}
