/**
 * Deterministic tab-naming fixtures and Playwright helpers for US-005
 * (ADR 0020, `docs/planning/contracts.md` §3.8 and §5.2).
 *
 * This module owns the curated local common-name fixtures, the canonical
 * SMILES/formula/component describe fixtures, the `POST /v2/names/pubchem`
 * found/no-match/error fixtures, the schema-version-1
 * `<appDataDir>/naming-cache.json` documents, the tab layer/tooltip labels and
 * the Save As filename suggestion fixtures. The sidecar and Tauri mocks consume
 * these values, so every test starts from the same documented shapes without
 * contacting PubChem, launching a sidecar or touching the developer's
 * filesystem.
 */
import type { Locator, Page } from "@playwright/test";

import { ETHANOL_KET, ETHANOL_MOLFILE } from "./documents.ts";
import {
  CAFFEINE_MOLFILE,
  SEARCH_ASPIRIN_KET,
  SEARCH_ASPIRIN_MOLFILE,
  SEARCH_CAFFEINE_KET,
  SEARCH_NO_MATCH_KET,
  SEARCH_THREE_COMPONENT_KET,
} from "./search.ts";
import { SUPPORT_APP_DATA_DIR } from "./support.ts";
import type { TauriMockController } from "./tauri.ts";

/** Loopback sidecar route for the online PubChem common-name lookup (ADR 0020). */
export const NAMING_PUBCHEM_ROUTE = "/v2/names/pubchem";

/** Namespace prefix of the canonical structure identity (`smiles:<SMILES>`). */
export const NAMING_IDENTITY_PREFIX = "smiles:";

/** Debounce before automatic naming reacts to a canvas content change. */
export const TAB_NAMING_DEBOUNCE_MS = 500;

/** Schema version of `<appDataDir>/naming-cache.json`. */
export const TAB_NAMING_CACHE_SCHEMA_VERSION = 1 as const;

/** File name of the app-data naming cache. */
export const TAB_NAMING_CACHE_FILE_NAME = "naming-cache.json";

/** Maximum naming-cache entries retained. */
export const TAB_NAMING_CACHE_MAX_ENTRIES = 200;

/** Maximum serialized naming-cache file size in UTF-8 bytes. */
export const TAB_NAMING_CACHE_MAX_BYTES = 262144;

/** Maximum accepted structure-identity length in characters. */
export const TAB_NAMING_IDENTITY_MAX_CHARS = 4096;

/** Maximum accepted common-name length in characters. */
export const TAB_NAMING_NAME_MAX_CHARS = 256;

/** Fixed ISO-8601 UTC timestamp used by naming-cache fixtures. */
export const NAMING_FIXED_TIMESTAMP = "2026-12-22T12:00:00.000Z";

/** Bounded client abort timeout for the naming lookup request (6 s). */
export const NAMING_CLIENT_TIMEOUT_MS = 6000;

/** Default fallback stem when a suggested Save As name sanitizes to empty. */
export const NAMING_SAVE_FALLBACK_STEM = "untitled";

/** Document extension appended to the Save As filename suggestion. */
export const NAMING_SAVE_EXTENSION = ".ket";

/** One curated local common-name index entry (`commonNames.json` schema 1). */
export interface CuratedNameEntry {
  /** Exact `smiles:<canonical SMILES>` structure identity. */
  identity: string;
  /** Non-empty common or INN name. */
  name: string;
}

/** Deterministic molecule fixture for identity, descriptor and naming layers. */
export interface NamingMoleculeFixture {
  /** Trimmed canonical SMILES of the whole canvas structure. */
  canonicalSmiles: string;
  /** `smiles:`-prefixed identity used for curated/cache/sidecar lookups. */
  identity: string;
  /** Indigo gross molecular formula. */
  formula: string;
  /** Number of dot-separated disconnected components in the canonical SMILES. */
  components: number;
  /** Deterministic local descriptor (`formula` or `n structures · formula`). */
  descriptor: string;
  /** Curated local common/INN name, or `null` when the index has no entry. */
  curatedName: string | null;
  /** Expected PubChem common name for the found fixture, or `null` for no-match. */
  onlineName: string | null;
}

/**
 * Builds the deterministic local descriptor from a formula and component count.
 *
 * One component renders just the formula (`C9H8O4`); more than one renders
 * `<n> structures · <formula>` with a base-10 count and a middle dot.
 *
 * @param formula - gross molecular formula.
 * @param componentCount - disconnected component count; defaults to 1.
 * @returns the documented descriptor string.
 */
export function namingDescriptorFixture(formula: string, componentCount = 1): string {
  return componentCount > 1 ? `${componentCount} structures · ${formula}` : formula;
}

function namingMolecule(
  fixture: Omit<NamingMoleculeFixture, "identity" | "components" | "descriptor">,
): NamingMoleculeFixture {
  const components = fixture.canonicalSmiles.split(".").length;
  return {
    ...fixture,
    identity: `${NAMING_IDENTITY_PREFIX}${fixture.canonicalSmiles}`,
    components,
    descriptor: namingDescriptorFixture(fixture.formula, components),
  };
}

/** Canonical SMILES of the contract Aspirin example. */
export const NAMING_ASPIRIN_SMILES = "CC(=O)Oc1ccccc1C(=O)O";

/** Aspirin fixture: curated local name and one-component descriptor. */
export const NAMING_ASPIRIN: NamingMoleculeFixture = namingMolecule({
  canonicalSmiles: NAMING_ASPIRIN_SMILES,
  formula: "C9H8O4",
  curatedName: "Aspirin",
  onlineName: "Aspirin",
});

/** Caffeine fixture: curated local name and one-component descriptor. */
export const NAMING_CAFFEINE: NamingMoleculeFixture = namingMolecule({
  canonicalSmiles: "CN1C=NC2=C1C(=O)N(C)C(=O)N2C",
  formula: "C8H10N4O2",
  curatedName: "Caffeine",
  onlineName: "Caffeine",
});

/** Ethanol fixture: not curated, descriptor first then online upgrade. */
export const NAMING_ETHANOL: NamingMoleculeFixture = namingMolecule({
  canonicalSmiles: "CCO",
  formula: "C2H6O",
  curatedName: null,
  onlineName: "Ethanol",
});

/** Unknown molecule fixture whose PubChem lookup completes with no match. */
export const NAMING_NO_MATCH: NamingMoleculeFixture = namingMolecule({
  canonicalSmiles: "CCN",
  formula: "C2H7N",
  curatedName: null,
  onlineName: null,
});

/** Three-component fixture for the `3 structures · <formula>` descriptor. */
export const NAMING_THREE_STRUCTURES: NamingMoleculeFixture = namingMolecule({
  canonicalSmiles: "CCO.CCO.CCO",
  formula: "C6H18O3",
  curatedName: null,
  onlineName: null,
});

/** All deterministic naming molecule fixtures. */
export const NAMING_MOLECULES: readonly NamingMoleculeFixture[] = [
  NAMING_ASPIRIN,
  NAMING_CAFFEINE,
  NAMING_ETHANOL,
  NAMING_NO_MATCH,
  NAMING_THREE_STRUCTURES,
];

/** Fallback online name used when a found fixture does not name one. */
export const NAMING_DEFAULT_ONLINE_NAME = "Ethanol";

/** Curated local common-name index fixture (`commonNames.json` schema 1). */
export const CURATED_COMMON_NAME_FIXTURE: readonly CuratedNameEntry[] = [
  { identity: NAMING_ASPIRIN.identity, name: "Aspirin" },
  { identity: NAMING_CAFFEINE.identity, name: "Caffeine" },
];

/**
 * Returns fresh copies of the deterministic curated local index entries.
 *
 * @returns the curated fixture entries for Aspirin and Caffeine.
 */
export function curatedCommonNamesFixture(): CuratedNameEntry[] {
  return CURATED_COMMON_NAME_FIXTURE.map((entry) => ({ ...entry }));
}

/**
 * Resolves one curated common name by exact structure-identity match.
 *
 * @param identity - `smiles:<canonical SMILES>` identity.
 * @returns the curated name, or `null` when the index has no exact match.
 */
export function curatedCommonNameForIdentity(identity: string): string | null {
  return CURATED_COMMON_NAME_FIXTURE.find((entry) => entry.identity === identity)?.name ?? null;
}

/**
 * Resolves the expected online common name for a fixture identity.
 *
 * @param identity - `smiles:<canonical SMILES>` identity.
 * @returns the fixture online name, or `null` for an unknown/no-match identity.
 */
export function namingOnlineNameForIdentity(identity: string): string | null {
  return NAMING_MOLECULES.find((molecule) => molecule.identity === identity)?.onlineName ?? null;
}

/** One `POST /v2/names/pubchem` success body (`contracts.md` §3.8). */
export interface PubChemNameResponse {
  /** Echoed `smiles:` structure identity. */
  identity: string;
  /** Always `pubchem` for the online name lookup. */
  source: "pubchem";
  /** Single normalized common/INN name, or `null` for a completed no-match. */
  name: string | null;
}

/** Documented name-lookup error codes (`contracts.md` §3.8). */
export type NamingErrorCode =
  "invalid_identity" | "rate_limited" | "timeout" | "unavailable" | "upstream_error";

/** Name-lookup error envelope: standard `error` plus additive route fields. */
export interface NamingErrorEnvelope {
  /** Actionable message without identity, SMILES, URL, body or structure text. */
  error: string;
  /** Stable machine-readable failure code. */
  code: NamingErrorCode;
  /** Non-negative wait hint, or `null` when not applicable. */
  retry_after_seconds: number | null;
}

/** Deterministic outcomes exposed by the mocked name lookup route. */
export type NamingOutcome =
  | "found"
  | "no_match"
  | "invalid_identity"
  | "rate_limited"
  | "timeout"
  | "unavailable"
  | "upstream_error"
  | "malformed"
  | "offline";

/** Configuration for one mocked `/v2/names/pubchem` response. */
export interface NamingFixture {
  /** Response outcome; defaults to `"found"`. */
  outcome: NamingOutcome;
  /** Explicit identity to echo; defaults to the request identity. */
  identity?: string;
  /** Common name for `"found"`; defaults to the identity's fixture name. */
  name?: string | null;
  /** Bounded retry hint for `"rate_limited"`; defaults to `5`. */
  retryAfterSeconds?: number;
}

/** Resolved mock response: JSON envelope, raw malformed body or network abort. */
export type NamingMockResponse =
  | { kind: "json"; status: number; body: PubChemNameResponse | NamingErrorEnvelope }
  | { kind: "raw"; status: number; body: string; contentType: string }
  | { kind: "abort" };

/** Deterministic error messages keyed by the documented error code. */
export const NAMING_ERROR_MESSAGES: Readonly<Record<NamingErrorCode, string>> = {
  invalid_identity: "Send a valid structure identity between 1 and 4096 characters.",
  rate_limited: "Too many name lookups at once. Wait a moment and try again.",
  timeout: "The PubChem name lookup timed out. Try again.",
  unavailable: "PubChem is unreachable. Check your network connection and try again.",
  upstream_error: "PubChem returned an unexpected response. Try again.",
};

/**
 * Builds a normalized `POST /v2/names/pubchem` success body.
 *
 * @param identity - echoed `smiles:` structure identity.
 * @param name - normalized common/INN name, or `null` for a no-match result.
 * @returns a fresh `{ identity, source: "pubchem", name }` body.
 */
export function namingLookupResponseFixture(
  identity: string,
  name: string | null,
): PubChemNameResponse {
  return { identity, source: "pubchem", name };
}

/**
 * Builds the documented `200` no-match body with `name: null`.
 *
 * @param identity - echoed `smiles:` structure identity.
 * @returns a fresh `{ identity, source: "pubchem", name: null }` body.
 */
export function namingNoMatchResponseFixture(identity: string): PubChemNameResponse {
  return namingLookupResponseFixture(identity, null);
}

/**
 * Builds the documented error envelope for one naming failure code.
 *
 * The message never includes the identity/SMILES, an upstream URL/body or a
 * secret.
 *
 * @param code - documented naming error code.
 * @param retryAfterSeconds - bounded retry hint for `rate_limited`; defaults to `5`.
 * @returns `{ error, code, retry_after_seconds }`.
 */
export function namingErrorFixture(
  code: NamingErrorCode,
  retryAfterSeconds?: number,
): NamingErrorEnvelope {
  return {
    error: NAMING_ERROR_MESSAGES[code],
    code,
    retry_after_seconds: code === "rate_limited" ? (retryAfterSeconds ?? 5) : null,
  };
}

/**
 * Maps one documented naming error code to its HTTP status.
 *
 * @param code - documented naming error code.
 * @returns `400` for `invalid_identity`, `429` for `rate_limited`, else `503`.
 */
export function namingErrorStatus(code: NamingErrorCode): number {
  if (code === "invalid_identity") return 400;
  if (code === "rate_limited") return 429;
  return 503;
}

/**
 * Resolves the mocked `/v2/names/pubchem` response for one fixture outcome.
 *
 * `found` returns the normalized response echoing the request identity (unless
 * the fixture pins one), `no_match` returns `200` with `name: null`, `malformed`
 * returns a truncated JSON body for client resilience and `offline` aborts the
 * request as an unreachable sidecar/network.
 *
 * @param fixture - outcome and optional identity/name/retry hint; defaults to found.
 * @param identity - request identity to echo when the fixture does not pin one.
 * @returns the JSON, raw or abort action the sidecar mock applies.
 */
export function namingMockResponse(
  fixture: Partial<NamingFixture> = {},
  identity: string = NAMING_ETHANOL.identity,
): NamingMockResponse {
  const outcome = fixture.outcome ?? "found";
  const echoedIdentity = fixture.identity ?? identity;
  if (outcome === "offline") return { kind: "abort" };
  if (outcome === "found") {
    const name =
      fixture.name === undefined
        ? (namingOnlineNameForIdentity(echoedIdentity) ?? NAMING_DEFAULT_ONLINE_NAME)
        : fixture.name;
    return {
      kind: "json",
      status: 200,
      body: namingLookupResponseFixture(echoedIdentity, name),
    };
  }
  if (outcome === "no_match") {
    return {
      kind: "json",
      status: 200,
      body: namingNoMatchResponseFixture(echoedIdentity),
    };
  }
  if (outcome === "malformed") {
    return {
      kind: "raw",
      status: 200,
      body: '{"identity":"smiles:","source":"pubchem","name":',
      contentType: "application/json; charset=utf-8",
    };
  }
  const retry = outcome === "rate_limited" ? fixture.retryAfterSeconds : undefined;
  return {
    kind: "json",
    status: namingErrorStatus(outcome),
    body: namingErrorFixture(outcome, retry),
  };
}

/** One schema-1 naming-cache entry (`contracts.md` §5.2.3). */
export interface NamingCacheEntry {
  /** Exact `smiles:<canonical SMILES>` structure identity. */
  identity: string;
  /** Common name, or `null` for a completed no-match lookup. */
  name: string | null;
  /** ISO-8601 UTC time the lookup result was cached. */
  cached_at: string;
}

/** Schema-version-1 `<appDataDir>/naming-cache.json` document. */
export interface NamingCacheDocument {
  /** Contract schema version; always `1`. */
  schema_version: 1;
  /** ISO-8601 UTC last-write timestamp. */
  updated_at: string;
  /** Newest-first entries unique by identity (at most 200 by contract). */
  entries: NamingCacheEntry[];
}

/**
 * Builds one schema-1 naming-cache entry with overrides.
 *
 * @param overrides - fields to replace; defaults to the positive Aspirin entry.
 * @returns a fresh naming-cache entry.
 */
export function namingCacheEntryFixture(
  overrides: Partial<NamingCacheEntry> = {},
): NamingCacheEntry {
  return {
    identity: overrides.identity ?? NAMING_ASPIRIN.identity,
    name: overrides.name === undefined ? "Aspirin" : overrides.name,
    cached_at: overrides.cached_at ?? NAMING_FIXED_TIMESTAMP,
  };
}

/** Deterministic positive cache entry for Aspirin. */
export const NAMING_CACHE_POSITIVE_ENTRY: NamingCacheEntry = namingCacheEntryFixture();

/** Deterministic negative (`name: null`) cache entry for the no-match fixture. */
export const NAMING_CACHE_NEGATIVE_ENTRY: NamingCacheEntry = namingCacheEntryFixture({
  identity: NAMING_NO_MATCH.identity,
  name: null,
  cached_at: "2026-12-22T11:59:00.000Z",
});

/**
 * Builds an empty schema-version-1 naming-cache document.
 *
 * @param updatedAt - ISO-8601 UTC timestamp; defaults to the fixed fixture time.
 * @returns `{ schema_version: 1, updated_at, entries: [] }`.
 */
export function emptyNamingCacheDocumentFixture(
  updatedAt: string = NAMING_FIXED_TIMESTAMP,
): NamingCacheDocument {
  return {
    schema_version: TAB_NAMING_CACHE_SCHEMA_VERSION,
    updated_at: updatedAt,
    entries: [],
  };
}

/**
 * Builds a schema-version-1 naming-cache document with entries.
 *
 * @param overrides - entry list or timestamp replacements; defaults to one
 * positive Aspirin entry and one negative no-match entry.
 * @returns a fresh cache document with cloned entries.
 */
export function namingCacheDocumentFixture(
  overrides: { entries?: NamingCacheEntry[]; updated_at?: string } = {},
): NamingCacheDocument {
  return {
    schema_version: TAB_NAMING_CACHE_SCHEMA_VERSION,
    updated_at: overrides.updated_at ?? NAMING_FIXED_TIMESTAMP,
    entries: structuredClone(
      overrides.entries ?? [NAMING_CACHE_POSITIVE_ENTRY, NAMING_CACHE_NEGATIVE_ENTRY],
    ),
  };
}

/**
 * Serializes a schema-version-1 naming-cache document as JSON text.
 *
 * @param overrides - optional entry list or timestamp replacements.
 * @returns UTF-8 JSON text ready for the mocked app-data file.
 */
export function namingCacheJsonFixture(
  overrides: { entries?: NamingCacheEntry[]; updated_at?: string } = {},
): string {
  return JSON.stringify(namingCacheDocumentFixture(overrides));
}

/** Truncated, malformed cache JSON for safe-fallback tests. */
export const NAMING_CACHE_CORRUPT_JSON =
  '{"schema_version":1,"updated_at":"2026-12-22T12:00:00.000Z","entries":[';

/** Valid JSON with an unsupported cache schema version for safe-fallback tests. */
export const NAMING_CACHE_WRONG_SCHEMA_JSON = JSON.stringify({
  schema_version: 2,
  updated_at: NAMING_FIXED_TIMESTAMP,
  entries: [],
});

/**
 * Builds a parseable cache JSON document larger than the 262,144-byte cap.
 *
 * @returns JSON text whose serialized size exceeds `TAB_NAMING_CACHE_MAX_BYTES`.
 */
export function oversizedNamingCacheJsonFixture(): string {
  const padding = "x".repeat(TAB_NAMING_CACHE_MAX_BYTES);
  return JSON.stringify({
    schema_version: TAB_NAMING_CACHE_SCHEMA_VERSION,
    updated_at: NAMING_FIXED_TIMESTAMP,
    entries: [],
    padding,
  });
}

/**
 * Resolves the naming-cache path under one app-data root.
 *
 * @param appDataDir - app-data directory; defaults to the mocked Tauri root.
 * @returns `<appDataDir>/naming-cache.json` with normalised separators.
 */
export function namingCachePath(appDataDir: string = SUPPORT_APP_DATA_DIR): string {
  return `${appDataDir.replace(/\/+$/, "")}/${TAB_NAMING_CACHE_FILE_NAME}`;
}

/**
 * Writes one cache document or raw JSON text to the mocked app-data file.
 *
 * @param tauri - installed Tauri mock controller.
 * @param cache - schema-1 document or raw JSON text (for corrupt fixtures).
 * @param appDataDir - app-data root; defaults to the mocked Tauri root.
 */
export async function seedNamingCache(
  tauri: TauriMockController,
  cache: NamingCacheDocument | string,
  appDataDir: string = SUPPORT_APP_DATA_DIR,
): Promise<void> {
  const text = typeof cache === "string" ? cache : JSON.stringify(cache);
  await tauri.setFile(namingCachePath(appDataDir), text);
}

/**
 * Reads the raw mocked `<appDataDir>/naming-cache.json` text.
 *
 * @param tauri - installed Tauri mock controller.
 * @param appDataDir - app-data root; defaults to the mocked Tauri root.
 * @returns the file text, or `null` when the cache file is missing.
 */
export async function readNamingCacheRaw(
  tauri: TauriMockController,
  appDataDir: string = SUPPORT_APP_DATA_DIR,
): Promise<string | null> {
  return tauri.getFile(namingCachePath(appDataDir));
}

/**
 * Parses the mocked `<appDataDir>/naming-cache.json` file.
 *
 * @param tauri - installed Tauri mock controller.
 * @param appDataDir - app-data root; defaults to the mocked Tauri root.
 * @returns the parsed document, or `null` when the file is missing.
 * @throws SyntaxError when a corrupt fixture is intentionally present on disk.
 */
export async function readNamingCache(
  tauri: TauriMockController,
  appDataDir: string = SUPPORT_APP_DATA_DIR,
): Promise<NamingCacheDocument | null> {
  const raw = await readNamingCacheRaw(tauri, appDataDir);
  if (raw === null) return null;
  return JSON.parse(raw) as NamingCacheDocument;
}

/**
 * Removes the mocked naming cache file when present.
 *
 * @param tauri - installed Tauri mock controller.
 * @param appDataDir - app-data root; defaults to the mocked Tauri root.
 */
export async function clearNamingCacheFile(
  tauri: TauriMockController,
  appDataDir: string = SUPPORT_APP_DATA_DIR,
): Promise<void> {
  const path = namingCachePath(appDataDir);
  if ((await tauri.getFile(path)) !== null) await tauri.removeFile(path);
}

/** Fixed precedence identifiers for the naming layers (ADR 0020 §1). */
export type NamingLayer = "file" | "curated" | "cached" | "online" | "descriptor" | "untitled";

/** Fixed layer precedence, first usable layer wins. */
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

/** One deterministic tab-name scenario pairing a layer, visible name and tooltip. */
export interface NamingLayerScenario {
  /** Supplying naming layer. */
  layer: NamingLayer;
  /** Representative visible tab name for the layer. */
  name: string;
  /** Distinct layer label expected in the tooltip/accessible name. */
  tooltip: string;
}

/** Deterministic scenarios for every tooltip/accessible naming layer. */
export const NAMING_LAYER_SCENARIOS: readonly NamingLayerScenario[] = [
  { layer: "file", name: "ethanol", tooltip: NAMING_LAYER_LABELS.file },
  {
    layer: "curated",
    name: NAMING_ASPIRIN.curatedName ?? "Aspirin",
    tooltip: NAMING_LAYER_LABELS.curated,
  },
  { layer: "cached", name: "Caffeine", tooltip: NAMING_LAYER_LABELS.cached },
  {
    layer: "online",
    name: NAMING_ETHANOL.onlineName ?? "Ethanol",
    tooltip: NAMING_LAYER_LABELS.online,
  },
  { layer: "descriptor", name: NAMING_ASPIRIN.descriptor, tooltip: NAMING_LAYER_LABELS.descriptor },
  { layer: "untitled", name: "Untitled", tooltip: NAMING_LAYER_LABELS.untitled },
];

/**
 * Returns the tooltip/accessible label for one naming layer.
 *
 * @param layer - supplying naming layer.
 * @returns the distinct human layer label.
 */
export function namingLayerLabel(layer: NamingLayer): string {
  return NAMING_LAYER_LABELS[layer];
}

/**
 * Sanitizes one automatic name into a filesystem-safe filename stem.
 *
 * Removes filesystem-invalid characters (`< > : " / \ | ? *`) and control
 * characters, collapses whitespace, strips trailing dots/spaces and falls back
 * to `untitled` when the result is empty.
 *
 * @param automaticName - automatic tab name, or `null` when there is none.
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
 * Builds the Save As filename suggestion for an unsaved tab.
 *
 * The result is `<sanitized stem>.ket`; the native save dialog keeps it
 * editable and the document format stays `.ket`.
 *
 * @param automaticName - current automatic name, or `null` when absent.
 * @returns the suggested `.ket` filename.
 */
export function namingSaveAsSuggestionFixture(automaticName: string | null | undefined): string {
  return `${sanitizeNamingFileStem(automaticName)}${NAMING_SAVE_EXTENSION}`;
}

/** Deterministic Save As suggestion examples covering the documented sanitizer. */
export const NAMING_SAVE_AS_EXAMPLES: readonly {
  /** Input automatic name; `null` models an absent automatic name. */
  automaticName: string | null;
  /** Documented `<sanitized>.ket` suggestion. */
  suggested: string;
}[] = [
  { automaticName: "Aspirin", suggested: "Aspirin.ket" },
  { automaticName: "3 structures · C8H10N4O2", suggested: "3 structures · C8H10N4O2.ket" },
  { automaticName: null, suggested: "untitled.ket" },
  { automaticName: "  a<b>:c/d\\e|f?g*h..  ", suggested: "abcdefgh.ket" },
];

/**
 * Reads the Save As dialog `defaultPath` values recorded by the Tauri mock.
 *
 * @param tauri - installed Tauri mock controller.
 * @returns the suggested paths passed to `plugin:dialog|save`, in order.
 */
export async function namingSaveDialogDefaults(tauri: TauriMockController): Promise<string[]> {
  const snapshot = await tauri.snapshot();
  return snapshot.saveCalls.map((call) =>
    typeof call.defaultPath === "string" ? call.defaultPath : "",
  );
}

/**
 * Locates the document tabs inside the app tab strip.
 *
 * @param page - Playwright page with the app shell.
 * @returns the document tab locator (excludes Ketcher library tabs).
 */
export function namingDocumentTabs(page: Page): Locator {
  return page.getByRole("tablist", { name: "Documents" }).getByRole("tab");
}

/**
 * Locates a document tab by its visible text or accessible label.
 *
 * @param page - Playwright page with the app shell.
 * @param name - exact or regular-expression tab name.
 * @returns the matching document tab locator.
 */
export function namingDocumentTab(page: Page, name: string | RegExp): Locator {
  return namingDocumentTabs(page).filter({ hasText: name });
}

/**
 * Describes the local Indigo describe fixture for one molecule.
 *
 * @param molecule - deterministic naming molecule fixture.
 * @returns `{ canonicalSmiles, grossFormula, components }` as supplied by the
 * local Indigo convert/calculate fixture routes.
 */
export function namingDescribeFixture(molecule: NamingMoleculeFixture): {
  canonicalSmiles: string;
  grossFormula: string;
  components: number;
} {
  return {
    canonicalSmiles: molecule.canonicalSmiles,
    grossFormula: molecule.formula,
    components: molecule.components,
  };
}

interface NamingDescribeSource {
  molecule: NamingMoleculeFixture;
  ket?: string;
  molfile?: string;
}

const NAMING_DESCRIBE_SOURCES: readonly NamingDescribeSource[] = [
  { molecule: NAMING_ETHANOL, ket: ETHANOL_KET, molfile: ETHANOL_MOLFILE },
  { molecule: NAMING_ASPIRIN, ket: SEARCH_ASPIRIN_KET, molfile: SEARCH_ASPIRIN_MOLFILE },
  { molecule: NAMING_CAFFEINE, ket: SEARCH_CAFFEINE_KET, molfile: CAFFEINE_MOLFILE },
  { molecule: NAMING_NO_MATCH, ket: SEARCH_NO_MATCH_KET },
  { molecule: NAMING_THREE_STRUCTURES, ket: SEARCH_THREE_COMPONENT_KET },
];

function ketSignature(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as {
      root?: { nodes?: Array<{ $ref?: unknown }> };
    } & Record<string, unknown>;
    const refs = (parsed.root?.nodes ?? [])
      .map((node) => node.$ref)
      .filter((ref): ref is string => typeof ref === "string");
    if (refs.length === 0) return null;
    const parts: string[] = [];
    for (const ref of refs) {
      const molecule = parsed[ref] as
        | {
            type?: unknown;
            atoms?: Array<{ label?: unknown }>;
            bonds?: Array<{ type?: unknown; atoms?: unknown }>;
          }
        | undefined;
      if (
        !molecule ||
        molecule.type !== "molecule" ||
        !Array.isArray(molecule.atoms) ||
        !Array.isArray(molecule.bonds)
      ) {
        return null;
      }
      const atoms = molecule.atoms.map((atom) => String(atom.label ?? "")).join(",");
      const bonds = molecule.bonds
        .map((bond) => {
          const indices = Array.isArray(bond.atoms) ? bond.atoms.join("-") : "";
          return `${indices}:${String(bond.type ?? "")}`;
        })
        .join(",");
      parts.push(`${atoms}|${bonds}`);
    }
    return parts.join(";");
  } catch {
    return null;
  }
}

function molfileSignature(text: string): string | null {
  const lines = text.split(/\r?\n/);
  const countsIndex = lines.findIndex((line) => line.includes("V2000"));
  if (countsIndex < 0) return null;
  const counts = lines[countsIndex];
  const atomCount = Number.parseInt(counts.slice(0, 3).trim(), 10);
  const bondCount = Number.parseInt(counts.slice(3, 6).trim(), 10);
  if (!Number.isInteger(atomCount) || !Number.isInteger(bondCount) || atomCount < 0) return null;
  const atoms: string[] = [];
  for (let index = 0; index < atomCount; index += 1) {
    const line = lines[countsIndex + 1 + index] ?? "";
    atoms.push(line.slice(31, 34).trim().toUpperCase());
  }
  const bonds: string[] = [];
  for (let index = 0; index < bondCount; index += 1) {
    const line = lines[countsIndex + 1 + atomCount + index] ?? "";
    const first = Number.parseInt(line.slice(0, 3).trim(), 10);
    const second = Number.parseInt(line.slice(3, 6).trim(), 10);
    const type = Number.parseInt(line.slice(6, 9).trim(), 10);
    bonds.push(`${first - 1}-${second - 1}:${type}`);
  }
  return `${atoms.join(",")}|${bonds.join(",")}`;
}

const NAMING_BY_SMILES = new Map<string, NamingMoleculeFixture>(
  NAMING_MOLECULES.map((molecule) => [molecule.canonicalSmiles, molecule]),
);
const NAMING_BY_KET_SIGNATURE = new Map<string, NamingMoleculeFixture>();
const NAMING_BY_MOLFILE_SIGNATURE = new Map<string, NamingMoleculeFixture>();
for (const source of NAMING_DESCRIBE_SOURCES) {
  if (source.ket) {
    const signature = ketSignature(source.ket);
    if (signature) NAMING_BY_KET_SIGNATURE.set(signature, source.molecule);
  }
  if (source.molfile) {
    const signature = molfileSignature(source.molfile);
    if (signature) NAMING_BY_MOLFILE_SIGNATURE.set(signature, source.molecule);
  }
}

/**
 * Resolves the deterministic Indigo describe fixture for a structure input.
 *
 * Accepts a canonical SMILES (or `smiles:` identity), a KET document or a V2000
 * molfile matching one of the committed naming fixtures; matching ignores atom
 * coordinates so a Ketcher re-serialized structure still resolves.
 *
 * @param struct - structure input forwarded to the mocked Indigo route.
 * @returns the matching naming molecule fixture, or `null` when unknown.
 */
export function namingDescribeForStructure(struct: string): NamingMoleculeFixture | null {
  const trimmed = typeof struct === "string" ? struct.trim() : "";
  if (trimmed.length === 0) return null;
  const identitySmiles = trimmed.startsWith(NAMING_IDENTITY_PREFIX)
    ? trimmed.slice(NAMING_IDENTITY_PREFIX.length)
    : trimmed;
  const bySmiles = NAMING_BY_SMILES.get(identitySmiles);
  if (bySmiles) return bySmiles;
  if (trimmed.startsWith("{")) {
    const signature = ketSignature(trimmed);
    if (signature) return NAMING_BY_KET_SIGNATURE.get(signature) ?? null;
  }
  if (trimmed.includes("V2000")) {
    const signature = molfileSignature(trimmed);
    if (signature) return NAMING_BY_MOLFILE_SIGNATURE.get(signature) ?? null;
  }
  return null;
}
