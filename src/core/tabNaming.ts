/**
 * Pure tab-naming contract helpers (ADR 0020,
 * `docs/planning/contracts.md` §5.2).
 *
 * Owns the fixed naming-layer precedence, the canonical
 * `smiles:<canonical SMILES>` structure identity, the deterministic
 * formula/component descriptor grammar, the tooltip layer labels, the Save As
 * filename sanitizer, the sidecar name-lookup error/result shapes and the
 * read-only curated common-name index loader. It imports neither React, Tauri,
 * DOM storage, network code nor a logger; naming never modifies document
 * state and only canonical structure identities may leave the machine.
 */

import curatedCommonNamesJson from "./commonNames.json";
import { pathBaseName } from "./tabs";

/** Debounce before automatic naming reacts to a committed canvas change. */
export const TAB_NAMING_DEBOUNCE_MS = 500;

/** Maximum accepted structure-identity length in characters (including `smiles:`). */
export const TAB_NAMING_IDENTITY_MAX_CHARS = 4096;

/** Maximum accepted common-name length in characters. */
export const TAB_NAMING_NAME_MAX_CHARS = 256;

/** Namespace prefix of the canonical structure identity (`smiles:<SMILES>`). */
export const NAMING_IDENTITY_PREFIX = "smiles:";

/** Maximum accepted normalized molecular-formula length in characters. */
export const NAMING_FORMULA_MAX_CHARS = 64;

/** Fallback filename stem when a Save As suggestion sanitizes to empty. */
export const NAMING_SAVE_FALLBACK_STEM = "untitled";

/** Document extension appended to the Save As filename suggestion. */
export const NAMING_SAVE_EXTENSION = ".ket";

/** Visible name of an empty canvas or a tab without an automatic name. */
export const UNTITLED_TAB_NAME = "Untitled";

/** Schema version of the shipped read-only curated common-name index. */
export const CURATED_COMMON_NAMES_SCHEMA_VERSION = 1 as const;

/**
 * Supplying naming layer. Precedence is the order of
 * {@link NAMING_LAYER_ORDER}; no candidate list or cycling UI exists.
 */
export type NamingLayer = "file" | "curated" | "cached" | "online" | "descriptor" | "untitled";

/** Fixed layer precedence: the first usable layer supplies the visible name. */
export const NAMING_LAYER_ORDER: readonly NamingLayer[] = [
  "file",
  "curated",
  "cached",
  "online",
  "descriptor",
  "untitled",
];

/** Distinct human labels for the tab tooltip/accessible naming layer text. */
export const NAMING_LAYER_LABELS: Readonly<Record<NamingLayer, string>> = {
  file: "Saved file",
  curated: "Curated common name",
  cached: "Cached common name",
  online: "Online common name",
  descriptor: "Local descriptor",
  untitled: "Untitled",
};

/** One resolved tab name and the layer that supplied it. */
export interface ResolvedTabNaming {
  /** Visible tab name (without the dirty marker). */
  name: string;
  /** Fixed layer that supplied {@link name}. */
  layer: NamingLayer;
}

/** Cache lookup for one exact structure identity. */
export type NamingCacheLookup =
  { state: "positive"; name: string } | { state: "negative" } | { state: "miss" };

/** Inputs for resolving one tab's visible name by fixed precedence. */
export interface ResolveTabNamingInput {
  /** Saved/opened `.ket` path, or `null` when never saved. */
  path?: string | null;
  /** Imported source file base name for a path-less tab, or `null`. */
  name?: string | null;
  /** Whether the committed canvas is the empty-KET structure. */
  emptyCanvas?: boolean;
  /** Exact curated local common/INN name for the current identity, or `null`. */
  curatedName?: string | null;
  /** Cached lookup outcome for the current identity, or `null`/missing. */
  cached?: NamingCacheLookup | null;
  /** Live online common name for the current identity, or `null`. */
  onlineName?: string | null;
  /** Deterministic local descriptor for the current structure, or `null`. */
  descriptor?: string | null;
  /** Previously displayed automatic name, retained when current extraction fails. */
  previous?: ResolvedTabNaming | null;
}

/** One validated formula and canonical SMILES structure description. */
export interface NamingStructureDescription {
  /** Trimmed canonical SMILES (`chemical/x-daylight-smiles`). */
  canonicalSmiles: string;
  /** `smiles:<canonical SMILES>` identity used for lookups and caching. */
  identity: string;
  /** Normalized gross molecular formula. */
  formula: string;
  /** Number of dot-separated disconnected components. */
  components: number;
  /** Deterministic descriptor (`formula` or `<n> structures · <formula>`). */
  descriptor: string;
}

/** Minimal local Indigo describe output consumed by the naming scheduler. */
export interface NamingStructureInput {
  /** Trimmed canonical SMILES from Indigo. */
  canonicalSmiles: string;
  /** Gross molecular formula from Indigo. */
  formula: string;
}

/** One curated local common/INN name entry (`commonNames.json` schema 1). */
export interface CuratedNameEntry {
  /** Exact `smiles:<canonical SMILES>` structure identity. */
  identity: string;
  /** Non-empty common or INN name. */
  name: string;
}

/** Parsed read-only curated common-name index, keyed by exact identity. */
export type CuratedNameIndex = ReadonlyMap<string, string>;

/** Documented machine-readable name-lookup failure codes (`contracts.md` §3.8). */
export type NamingErrorCode =
  "invalid_identity" | "rate_limited" | "timeout" | "unavailable" | "upstream_error";

/** Fixed user-safe messages keyed by the documented name-lookup error code. */
export const NAMING_ERROR_MESSAGES: Readonly<Record<NamingErrorCode, string>> = {
  invalid_identity: "Send a valid structure identity between 1 and 4096 characters.",
  rate_limited: "Too many name lookups at once. Wait a moment and try again.",
  timeout: "The PubChem name lookup timed out. Try again.",
  unavailable: "PubChem is unreachable. Check your network connection and try again.",
  upstream_error: "PubChem returned an unexpected response. Try again.",
};

/** Normalized, user-safe name-lookup failure. */
export interface NamingError {
  /** Stable failure code from the sidecar contract or client fallback. */
  code: NamingErrorCode;
  /** User-safe message that never includes the identity, SMILES or raw body. */
  message: string;
  /** Non-negative retry hint in seconds for rate limits, or `null`. */
  retry_after_seconds: number | null;
}

/** Successful sidecar name-lookup result. */
export interface NamingLookupSuccess {
  /** Always `true`. */
  ok: true;
  /** Echoed normalized `smiles:<canonical SMILES>` identity. */
  identity: string;
  /** Always `"pubchem"` for the online lookup. */
  source: "pubchem";
  /** Single normalized common/INN name, or `null` for a completed no-match. */
  name: string | null;
}

/** Failed sidecar name-lookup result. */
export interface NamingLookupFailure {
  /** Always `false`. */
  ok: false;
  /** Normalized, non-blocking failure. */
  error: NamingError;
}

/** Discriminated result returned by the naming HTTP client. */
export type NamingClientResult = NamingLookupSuccess | NamingLookupFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAutomaticLayer(layer: NamingLayer): boolean {
  return layer === "curated" || layer === "cached" || layer === "online" || layer === "descriptor";
}

function boundedDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length > TAB_NAMING_NAME_MAX_CHARS
    ? trimmed.slice(0, TAB_NAMING_NAME_MAX_CHARS).trim()
    : trimmed;
}

function normalizeFormula(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const compact = value.replace(/\s+/g, "");
  if (compact.length === 0 || compact.length > NAMING_FORMULA_MAX_CHARS) return null;
  const hasControl = [...compact].some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f;
  });
  if (hasControl) return null;
  return compact;
}

/**
 * Trims and validates one canonical SMILES string. Empty values, whitespace,
 * control/non-ASCII characters and values whose `smiles:`-prefixed identity
 * would exceed the documented 4096-character bound return `null`; the app
 * never invents chemistry for invalid input.
 *
 * @param value - candidate canonical SMILES of unknown type.
 * @returns the trimmed canonical SMILES, or `null` when unusable.
 */
export function normalizeCanonicalSmiles(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length + NAMING_IDENTITY_PREFIX.length > TAB_NAMING_IDENTITY_MAX_CHARS) {
    return null;
  }
  if (!/^[\x21-\x7e]+$/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Builds the canonical structure identity `smiles:<canonical SMILES>` from a
 * raw SMILES string, enforcing the documented prefix and length bound.
 *
 * @param value - candidate canonical SMILES of unknown type.
 * @returns the exact `smiles:` identity, or `null` when unusable.
 */
export function structureIdentityForCanonicalSmiles(value: unknown): string | null {
  const smiles = normalizeCanonicalSmiles(value);
  if (smiles === null) return null;
  return `${NAMING_IDENTITY_PREFIX}${smiles}`;
}

/**
 * Trims and validates an exact structure identity. Only the documented
 * `smiles:<canonical SMILES>` namespace is accepted; InChIKey or bare SMILES
 * values are rejected rather than guessed.
 *
 * @param value - candidate identity of unknown type.
 * @returns the normalized identity, or `null` when invalid.
 */
export function normalizeStructureIdentity(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > TAB_NAMING_IDENTITY_MAX_CHARS ||
    !trimmed.startsWith(NAMING_IDENTITY_PREFIX)
  ) {
    return null;
  }
  const identity = structureIdentityForCanonicalSmiles(
    trimmed.slice(NAMING_IDENTITY_PREFIX.length),
  );
  return identity !== null && identity.length <= TAB_NAMING_IDENTITY_MAX_CHARS ? identity : null;
}

/**
 * Returns whether `value` is a valid `smiles:<canonical SMILES>` identity.
 *
 * @param value - candidate value of unknown type.
 * @returns `true` only for a valid identity within the documented bounds.
 */
export function isValidStructureIdentity(value: unknown): value is string {
  return typeof value === "string" && normalizeStructureIdentity(value) === value;
}

/**
 * Counts the disconnected components of a canonical SMILES: non-empty
 * dot-separated segments. Invalid or empty input yields `0` rather than a
 * guessed component count.
 *
 * @param canonicalSmiles - canonical SMILES string.
 * @returns the component count, or `0` when the SMILES is unusable.
 */
export function structureComponentCount(canonicalSmiles: string): number {
  const smiles = normalizeCanonicalSmiles(canonicalSmiles);
  if (smiles === null) return 0;
  return smiles.split(".").filter((part) => part.length > 0).length;
}

/**
 * Builds the deterministic local descriptor grammar: `<formula>` for one
 * component or `<n> structures · <formula>` for more than one component.
 *
 * @param formula - gross molecular formula.
 * @param componentCount - dot-separated component count; defaults to `1`.
 * @returns the descriptor, or `null` when the formula/count is unusable.
 */
export function namingDescriptor(formula: unknown, componentCount = 1): string | null {
  const normalized = normalizeFormula(formula);
  if (normalized === null) return null;
  if (!Number.isInteger(componentCount) || componentCount <= 0) return null;
  return componentCount > 1 ? `${componentCount} structures · ${normalized}` : normalized;
}

/**
 * Validates canonical SMILES and gross formula and derives the identity,
 * component count and deterministic descriptor. Returns `null` instead of
 * inventing chemistry when any field is unusable.
 *
 * @param input - canonical SMILES and gross formula from local Indigo data.
 * @returns the validated structure description, or `null`.
 */
export function describeNamingStructure(
  input: NamingStructureInput,
): NamingStructureDescription | null {
  const canonicalSmiles = normalizeCanonicalSmiles(input.canonicalSmiles);
  const formula = normalizeFormula(input.formula);
  if (canonicalSmiles === null || formula === null) return null;
  const identity = structureIdentityForCanonicalSmiles(canonicalSmiles);
  if (identity === null) return null;
  const components = structureComponentCount(canonicalSmiles);
  if (components <= 0) return null;
  const descriptor = namingDescriptor(formula, components);
  if (descriptor === null) return null;
  return { canonicalSmiles, identity, formula, components, descriptor };
}

/**
 * Derives the file-context/manual name: a saved/opened `.ket` path's base
 * name (without extension) wins, then an imported path-less source name.
 *
 * @param tab - tab path and imported source name, or `null` values.
 * @returns the file-context name, or `null` when the tab has neither.
 */
export function fileContextName(tab: {
  path?: string | null;
  name?: string | null;
}): string | null {
  if (typeof tab.path === "string" && tab.path.trim().length > 0) {
    const base = pathBaseName(tab.path.trim());
    if (base.trim().length > 0) return base;
  }
  if (typeof tab.name === "string" && tab.name.trim().length > 0) {
    return tab.name.trim();
  }
  return null;
}

/**
 * Resolves one tab's visible name by the fixed layer precedence:
 * saved/imported file context, curated local common name, cached positive name,
 * live online name, deterministic descriptor, then the previous automatic name
 * (when current extraction failed), then `Untitled`. A cached no-match entry
 * skips any online candidate and shows the descriptor.
 *
 * @param input - file context, empty flag and automatic layer candidates.
 * @returns the single winning name and its supplying layer.
 */
export function resolveTabNaming(input: ResolveTabNamingInput): ResolvedTabNaming {
  const file = fileContextName({ path: input.path ?? null, name: input.name ?? null });
  if (file !== null) return { name: file, layer: "file" };

  if (input.emptyCanvas === true) return { name: UNTITLED_TAB_NAME, layer: "untitled" };

  const curated = boundedDisplayName(input.curatedName);
  if (curated !== null) return { name: curated, layer: "curated" };

  if (input.cached?.state === "positive") {
    const cached = boundedDisplayName(input.cached.name);
    if (cached !== null) return { name: cached, layer: "cached" };
  }

  const online = input.cached?.state === "negative" ? null : boundedDisplayName(input.onlineName);
  if (online !== null) return { name: online, layer: "online" };

  const descriptor = boundedDisplayName(input.descriptor);
  if (descriptor !== null) return { name: descriptor, layer: "descriptor" };

  const previous = input.previous;
  if (previous !== null && previous !== undefined && isAutomaticLayer(previous.layer)) {
    const previousName = boundedDisplayName(previous.name);
    if (previousName !== null) return { name: previousName, layer: previous.layer };
  }

  return { name: UNTITLED_TAB_NAME, layer: "untitled" };
}

/**
 * Returns the documented distinct human label for one naming layer.
 *
 * @param layer - supplying naming layer.
 * @returns the tooltip/accessible layer label.
 */
export function namingLayerLabel(layer: NamingLayer): string {
  return NAMING_LAYER_LABELS[layer];
}

/**
 * Builds the tab tooltip text naming the layer that supplied `resolved`.
 *
 * @param resolved - resolved tab name and supplying layer.
 * @returns tooltip text containing the layer's distinct human label.
 */
export function namingTooltip(resolved: ResolvedTabNaming): string {
  return `Name source: ${namingLayerLabel(resolved.layer)}`;
}

/**
 * Sanitizes one automatic name into a filesystem-safe filename stem: removes
 * filesystem-invalid characters (`< > : " / \ | ? *`) and control characters,
 * collapses whitespace, strips trailing dots/spaces and falls back to
 * `untitled` when empty.
 *
 * @param automaticName - automatic tab name, or `null`/`undefined` when absent.
 * @returns the sanitized filename stem.
 */
export function sanitizeNamingFileStem(automaticName: string | null | undefined): string {
  const withoutInvalid = [...(automaticName ?? "")]
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      if (code <= 0x1f || code === 0x7f) return false;
      return !'<>:"/\\|?*'.includes(char);
    })
    .join("");
  const cleaned = withoutInvalid
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .trim();
  return cleaned.length > 0 ? cleaned : NAMING_SAVE_FALLBACK_STEM;
}

/**
 * Builds the Save As filename suggestion for an unsaved tab:
 * `<sanitized automatic name>.ket`. The native dialog keeps it editable and
 * the document format remains `.ket`.
 *
 * @param automaticName - current automatic name, or `null`/`undefined`.
 * @returns the suggested `.ket` filename.
 */
export function namingSaveAsSuggestion(automaticName: string | null | undefined): string {
  return `${sanitizeNamingFileStem(automaticName)}${NAMING_SAVE_EXTENSION}`;
}

/**
 * Validates and parses the shipped curated common-name index. Malformed
 * documents yield an empty index; malformed, duplicate, over-bound or
 * incorrectly prefixed entries are ignored and the first valid occurrence of
 * an identity wins.
 *
 * @param raw - parsed JSON value or JSON text of unknown shape.
 * @returns the read-only exact-identity lookup map.
 */
export function parseCuratedCommonNames(raw: unknown): CuratedNameIndex {
  let value = raw;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return new Map();
    }
  }
  if (!isRecord(value)) return new Map();
  if (value.schema_version !== CURATED_COMMON_NAMES_SCHEMA_VERSION) return new Map();
  if (!Array.isArray(value.entries)) return new Map();

  const index = new Map<string, string>();
  for (const item of value.entries) {
    if (!isRecord(item)) continue;
    if (typeof item.identity !== "string" || typeof item.name !== "string") continue;
    const identity = item.identity;
    if (identity !== identity.trim()) continue;
    if (normalizeStructureIdentity(identity) !== identity) continue;
    if (identity.length > TAB_NAMING_IDENTITY_MAX_CHARS) continue;
    const name = item.name.trim();
    if (name.length === 0 || name.length > TAB_NAMING_NAME_MAX_CHARS) continue;
    if (index.has(identity)) continue;
    index.set(identity, name);
  }
  return index;
}

/** Parsed read-only curated local common-name index bundled with the app. */
export const CURATED_COMMON_NAMES: CuratedNameIndex =
  parseCuratedCommonNames(curatedCommonNamesJson);

/**
 * Looks up one exact canonical structure identity in the shipped curated
 * index. Invalid identities and unknown entries return `null`; the lookup
 * never guesses or performs fuzzy matching.
 *
 * @param identity - `smiles:<canonical SMILES>` structure identity.
 * @returns the curated common/INN name, or `null`.
 */
export function curatedCommonName(identity: string): string | null {
  const normalized = normalizeStructureIdentity(identity);
  if (normalized === null) return null;
  return CURATED_COMMON_NAMES.get(normalized) ?? null;
}

/**
 * Builds one normalized, user-safe naming failure for a documented code,
 * clamping the rate-limit retry hint to a non-negative integer or `null`.
 *
 * @param code - documented name-lookup error code.
 * @param retryAfterSeconds - optional retry hint in seconds.
 * @returns `{ code, message, retry_after_seconds }`.
 */
export function namingErrorFor(
  code: NamingErrorCode,
  retryAfterSeconds: number | null = null,
): NamingError {
  const retry =
    typeof retryAfterSeconds === "number" &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds >= 0
      ? Math.ceil(retryAfterSeconds)
      : null;
  return { code, message: NAMING_ERROR_MESSAGES[code], retry_after_seconds: retry };
}
