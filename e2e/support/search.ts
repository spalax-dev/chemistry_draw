/**
 * Deterministic molecule-search fixtures and Playwright helpers for US-004
 * (ADR 0019, `docs/planning/contracts.md` §3.7 and §5.1).
 *
 * This module owns the normalized PubChem result and error fixtures, the
 * schema-version-1 `<appDataDir>/search-cache.json` cache documents, the
 * `localStorage["zuro.search.notice"]` first-use state helpers, the Indigo
 * convert inputs for search structures and the boundary locators used by the
 * committed browser suite. The sidecar and Tauri mocks consume these fixtures,
 * so every test starts from the same documented shapes without contacting
 * PubChem, launching a sidecar or touching the developer's filesystem.
 */
import type { Locator, Page } from "@playwright/test";

import { SUPPORT_APP_DATA_DIR } from "./support.ts";
import type { TauriMockController } from "./tauri.ts";

/** Loopback sidecar route for the online molecule fallback proxy (ADR 0019). */
export const SEARCH_PUBCHEM_ROUTE = "/v2/search/pubchem";

/** Maximum accepted query length in Unicode characters. */
export const SEARCH_QUERY_MAX_CHARS = 256;

/** Maximum normalized results returned per response or displayed stage. */
export const SEARCH_MAX_RESULTS = 10;

/** Schema version of `<appDataDir>/search-cache.json`. */
export const SEARCH_CACHE_SCHEMA_VERSION = 1 as const;

/** File name of the app-data search cache. */
export const SEARCH_CACHE_FILE_NAME = "search-cache.json";

/** Maximum recent cached results retained. */
export const SEARCH_CACHE_MAX_RECENT = 20;

/** Maximum starred cached results retained. */
export const SEARCH_CACHE_MAX_STARRED = 50;

/** Maximum serialized cache file size in UTF-8 bytes. */
export const SEARCH_CACHE_MAX_BYTES = 524288;

/** `localStorage` key recording that the first-use notice was dismissed. */
export const SEARCH_NOTICE_STORAGE_KEY = "zuro.search.notice";

/** Storage value written when the first-use notice is dismissed. */
export const SEARCH_NOTICE_SEEN = "seen";

/** Ketcher custom toolbar command id for the Search dialog entry point. */
export const SEARCH_TOOLBAR_BUTTON_ID = "zuro:search";

/** Accessible name of the app-owned Search dialog. */
export const SEARCH_DIALOG_NAME = "Search molecules";

/** Accessible name of the dialog's query input. */
export const SEARCH_QUERY_INPUT_NAME = "Search query";

/** Source labels rendered on search result cards. */
export const SEARCH_SOURCE_LABELS = {
  library: "Local library",
  pubchem: "PubChem",
  cachedPubChem: "Cached PubChem",
} as const;

/** Fixed ISO-8601 UTC timestamp used by cache fixtures. */
export const SEARCH_FIXED_TIMESTAMP = "2026-12-21T12:34:56.000Z";

/** One normalized online search result (`contracts.md` §3.7). */
export interface PubChemSearchResult {
  /** Always `pubchem` for online results. */
  source: "pubchem";
  /** PubChem CID as a decimal string. */
  id: string;
  /** PubChem title, falling back to IUPAC name or `PubChem CID <id>`. */
  name: string;
  /** Source synonyms or IUPAC variations; may be empty. */
  aliases: string[];
  /** Non-empty isomeric or canonical SMILES. */
  smiles: string;
  /** 27-character InChIKey, or `null` when not derivable. */
  inchikey: string | null;
  /** `inchikey:<UPPER>` or the `pubchem:<cid>` fallback. */
  identity: string;
  /** Molecular formula, or `null` when absent. */
  molecular_formula: string | null;
  /** Molecular weight as a number, or `null` when absent. */
  molecular_weight: number | null;
  /** IUPAC name, or `null` when absent. */
  iupac_name: string | null;
}

/** `POST /v2/search/pubchem` success body; no matches is an empty array. */
export interface PubChemSearchResponse {
  /** At most ten normalized, deduplicated results. */
  results: PubChemSearchResult[];
}

/** Documented search proxy error codes (`contracts.md` §3.7). */
export type SearchErrorCode =
  "invalid_query" | "rate_limited" | "timeout" | "unavailable" | "upstream_error";

/** Search error envelope: standard `error` plus the additive route fields. */
export interface SearchErrorEnvelope {
  /** Actionable message without the query, upstream body, URL or structure. */
  error: string;
  /** Stable machine-readable failure code. */
  code: SearchErrorCode;
  /** Non-negative wait hint, or `null` when not applicable. */
  retry_after_seconds: number | null;
}

/** One schema-1 cache entry: a normalized online result plus `cached_at`. */
export interface SearchCacheEntry extends PubChemSearchResult {
  /** ISO-8601 UTC time the entry was cached or starred. */
  cached_at: string;
}

/** Schema-version-1 `<appDataDir>/search-cache.json` document. */
export interface SearchCacheDocument {
  /** Contract schema version; always `1`. */
  schema_version: 1;
  /** ISO-8601 UTC last-write timestamp. */
  updated_at: string;
  /** Newest-first placed results (at most 20 by contract). */
  recent: SearchCacheEntry[];
  /** Starred results (at most 50 by contract). */
  starred: SearchCacheEntry[];
}

/** Deterministic outcomes exposed by the mocked search proxy. */
export type SearchOutcome =
  | "success"
  | "empty"
  | "invalid_query"
  | "rate_limited"
  | "timeout"
  | "unavailable"
  | "upstream_error"
  | "malformed"
  | "offline";

/** Configuration for one mocked `/v2/search/pubchem` response. */
export interface SearchFixture {
  /** Response outcome; defaults to `"success"`. */
  outcome: SearchOutcome;
  /** Normalized results for `"success"`; defaults to the Aspirin fixture. */
  results?: PubChemSearchResult[];
  /** Bounded retry hint for `"rate_limited"`; defaults to `5`. */
  retryAfterSeconds?: number;
}

/** Resolved mock response: JSON envelope, raw malformed body or network abort. */
export type SearchMockResponse =
  | { kind: "json"; status: number; body: PubChemSearchResponse | SearchErrorEnvelope }
  | { kind: "raw"; status: number; body: string; contentType: string }
  | { kind: "abort" };

/** Deterministic error messages keyed by the documented error code. */
export const SEARCH_ERROR_MESSAGES: Readonly<Record<SearchErrorCode, string>> = {
  invalid_query: "Enter a search query between 1 and 256 characters.",
  rate_limited: "Too many searches at once. Wait a moment and try again.",
  timeout: "The PubChem search timed out. Try again.",
  unavailable: "PubChem is unreachable. Check your network connection and try again.",
  upstream_error: "PubChem returned an unexpected response. Try again.",
};

/** Recognized caffeine SMILES pinned by the sidecar and recognition fixtures. */
export const CAFFEINE_SMILES = "CN1C=NC2=C1C(=O)N(C)C(=O)N2C";

/** V2000 caffeine molfile returned by the compatibility shim fixture. */
export const CAFFEINE_MOLFILE = `
  -INDIGO-06132617352D

 14 15  0  0  1  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    0.0000    1.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0
    1.0000    1.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.0000    1.0000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0
    2.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    1.0000   -0.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    0.0000    2.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
   -1.0000    1.5000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0
    3.0000    1.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    3.0000   -0.5000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
    1.0000   -1.5000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
   -1.0000    2.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
   -1.0000    0.5000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
   -2.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0  0  0  0
  2  3  1  0  0  0  0
  3  4  2  0  0  0  0
  4  5  1  0  0  0  0
  5  6  2  0  0  0  0
  1  6  1  0  0  0  0
  2  7  1  0  0  0  0
  7  8  1  0  0  0  0
  8 13  2  0  0  0  0
 13  1  1  0  0  0  0
  3  9  1  0  0  0  0
  5 10  2  0  0  0  0
  6 11  1  0  0  0  0
  8 12  1  0  0  0  0
 13 14  1  0  0  0  0
M  END
`;

/** Contract-example Aspirin normalized PubChem result. */
export const SEARCH_ASPIRIN: PubChemSearchResult = {
  source: "pubchem",
  id: "2244",
  name: "Aspirin",
  aliases: ["acetylsalicylic acid"],
  smiles: "CC(=O)Oc1ccccc1C(=O)O",
  inchikey: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
  identity: "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
  molecular_formula: "C9H8O4",
  molecular_weight: 180.16,
  iupac_name: "2-acetyloxybenzoic acid",
};

/** Second deterministic PubChem result used by multi-result fixtures. */
export const SEARCH_CAFFEINE: PubChemSearchResult = {
  source: "pubchem",
  id: "2519",
  name: "Caffeine",
  aliases: ["1,3,7-trimethylxanthine"],
  smiles: CAFFEINE_SMILES,
  inchikey: "RYYVLZVUVIJVGH-UHFFFAOYSA-N",
  identity: "inchikey:RYYVLZVUVIJVGH-UHFFFAOYSA-N",
  molecular_formula: "C8H10N4O2",
  molecular_weight: 194.19,
  iupac_name: "1,3,7-trimethylpurine-2,6-dione",
};

/** Deterministic result without an InChIKey (identity `pubchem:<id>` fallback). */
export const SEARCH_FALLBACK_IDENTITY: PubChemSearchResult = {
  source: "pubchem",
  id: "297",
  name: "Methane",
  aliases: ["marsh gas"],
  smiles: "C",
  inchikey: null,
  identity: "pubchem:297",
  molecular_formula: "CH4",
  molecular_weight: 16.04,
  iupac_name: "methane",
};

/** Compact KET atom entry used by the search placement fixtures. */
interface KetAtom {
  /** Element symbol. */
  label: string;
  /** 3D atom position; Z stays 0 for the 2D fixtures. */
  location: [number, number, number];
}

/** Compact KET bond entry used by the search placement fixtures. */
interface KetBond {
  /** Bond type: 1 single, 2 double. */
  type: number;
  /** Zero-based atom indices. */
  atoms: [number, number];
}

/**
 * Builds a compact Ketcher `.ket` JSON string for one deterministic molecule.
 *
 * @param atoms - atom labels and positions.
 * @param bonds - bond types and zero-based atom indices.
 * @returns serialized `.ket` text accepted by Ketcher's template tool.
 */
function moleculeKet(atoms: KetAtom[], bonds: KetBond[]): string {
  return JSON.stringify({
    ket_version: "2.0.0",
    root: { nodes: [{ $ref: "mol0" }], connections: [], templates: [] },
    mol0: { type: "molecule", atoms, bonds },
  });
}

const ASPIRIN_ATOMS: KetAtom[] = [
  { label: "C", location: [3.7, 0, 0] },
  { label: "C", location: [2.95, 1.3, 0] },
  { label: "C", location: [1.45, 1.3, 0] },
  { label: "C", location: [0.7, 0, 0] },
  { label: "C", location: [1.45, -1.3, 0] },
  { label: "C", location: [2.95, -1.3, 0] },
  { label: "C", location: [2.95, 2.6, 0] },
  { label: "O", location: [2.2, 3.4, 0] },
  { label: "O", location: [4.4, 2.8, 0] },
  { label: "O", location: [5.2, 0, 0] },
  { label: "C", location: [6.4, 0, 0] },
  { label: "O", location: [7.2, 1.0, 0] },
  { label: "C", location: [6.7, -1.2, 0] },
];

const ASPIRIN_BONDS: KetBond[] = [
  { type: 1, atoms: [0, 1] },
  { type: 2, atoms: [1, 2] },
  { type: 1, atoms: [2, 3] },
  { type: 2, atoms: [3, 4] },
  { type: 1, atoms: [4, 5] },
  { type: 2, atoms: [5, 0] },
  { type: 1, atoms: [0, 9] },
  { type: 1, atoms: [9, 10] },
  { type: 2, atoms: [10, 11] },
  { type: 1, atoms: [10, 12] },
  { type: 1, atoms: [1, 6] },
  { type: 2, atoms: [6, 7] },
  { type: 1, atoms: [6, 8] },
];

const CAFFEINE_ATOMS: KetAtom[] = [
  { label: "C", location: [0, 0, 0] },
  { label: "N", location: [0, 1, 0] },
  { label: "C", location: [1, 1.5, 0] },
  { label: "N", location: [2, 1, 0] },
  { label: "C", location: [2, 0, 0] },
  { label: "C", location: [1, -0.5, 0] },
  { label: "C", location: [0, 2, 0] },
  { label: "N", location: [-1, 1.5, 0] },
  { label: "C", location: [3, 1.5, 0] },
  { label: "O", location: [3, -0.5, 0] },
  { label: "O", location: [1, -1.5, 0] },
  { label: "C", location: [-1, 2.5, 0] },
  { label: "C", location: [-1, 0.5, 0] },
  { label: "C", location: [-2, 0, 0] },
];

const CAFFEINE_BONDS: KetBond[] = [
  { type: 1, atoms: [0, 1] },
  { type: 1, atoms: [1, 2] },
  { type: 2, atoms: [2, 3] },
  { type: 1, atoms: [3, 4] },
  { type: 2, atoms: [4, 5] },
  { type: 1, atoms: [0, 5] },
  { type: 1, atoms: [1, 6] },
  { type: 1, atoms: [6, 7] },
  { type: 2, atoms: [7, 12] },
  { type: 1, atoms: [12, 0] },
  { type: 1, atoms: [2, 8] },
  { type: 2, atoms: [4, 9] },
  { type: 1, atoms: [5, 10] },
  { type: 1, atoms: [7, 11] },
  { type: 1, atoms: [12, 13] },
];

/** Compact KET for the Aspirin fixture (13 heavy atoms, 13 bonds). */
export const SEARCH_ASPIRIN_KET = moleculeKet(ASPIRIN_ATOMS, ASPIRIN_BONDS);

/** Compact KET for the Caffeine fixture (14 heavy atoms, 15 bonds). */
export const SEARCH_CAFFEINE_KET = moleculeKet(CAFFEINE_ATOMS, CAFFEINE_BONDS);

/** Compact KET for the one-carbon fallback-identity fixture. */
export const SEARCH_FALLBACK_KET = moleculeKet([{ label: "C", location: [0, 0, 0] }], []);

/** Compact KET for the two-atom C-N chain used by the no-match naming fixture. */
export const SEARCH_NO_MATCH_KET = JSON.stringify({
  ket_version: "2.0.0",
  root: { nodes: [{ $ref: "mol0" }], connections: [], templates: [] },
  mol0: {
    type: "molecule",
    atoms: [
      { label: "C", location: [0, 0, 0] },
      { label: "C", location: [1.5, 0, 0] },
      { label: "N", location: [3, 0, 0] },
    ],
    bonds: [
      { type: 1, atoms: [0, 1] },
      { type: 1, atoms: [1, 2] },
    ],
  },
});

/**
 * Compact three-component KET fixture (three disconnected C-C-O fragments) for
 * the documented `3 structures · <formula>` local descriptor.
 */
export const SEARCH_THREE_COMPONENT_KET = JSON.stringify({
  ket_version: "2.0.0",
  root: {
    nodes: [{ $ref: "mol0" }, { $ref: "mol1" }, { $ref: "mol2" }],
    connections: [],
    templates: [],
  },
  mol0: {
    type: "molecule",
    atoms: [
      { label: "C", location: [0, 0, 0] },
      { label: "C", location: [1.5, 0, 0] },
      { label: "O", location: [3, 0, 0] },
    ],
    bonds: [
      { type: 1, atoms: [0, 1] },
      { type: 1, atoms: [1, 2] },
    ],
  },
  mol1: {
    type: "molecule",
    atoms: [
      { label: "C", location: [0, 5, 0] },
      { label: "C", location: [1.5, 5, 0] },
      { label: "O", location: [3, 5, 0] },
    ],
    bonds: [
      { type: 1, atoms: [0, 1] },
      { type: 1, atoms: [1, 2] },
    ],
  },
  mol2: {
    type: "molecule",
    atoms: [
      { label: "C", location: [0, 10, 0] },
      { label: "C", location: [1.5, 10, 0] },
      { label: "O", location: [3, 10, 0] },
    ],
    bonds: [
      { type: 1, atoms: [0, 1] },
      { type: 1, atoms: [1, 2] },
    ],
  },
});

/** V2000 molfile for the Aspirin fixture. */
export const SEARCH_ASPIRIN_MOLFILE = `
  zuro-e2e

 13 13  0  0  0  0  0  0  0  0999 V2000
    3.7000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.9500    1.3000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    1.4500    1.3000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    0.7000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    1.4500   -1.3000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.9500   -1.3000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.9500    2.6000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.2000    3.4000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
    4.4000    2.8000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
    5.2000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
    6.4000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    7.2000    1.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
    6.7000   -1.2000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0  0  0  0
  2  3  2  0  0  0  0
  3  4  1  0  0  0  0
  4  5  2  0  0  0  0
  5  6  1  0  0  0  0
  6  1  2  0  0  0  0
  1 10  1  0  0  0  0
 10 11  1  0  0  0  0
 11 12  2  0  0  0  0
 11 13  1  0  0  0  0
  2  7  1  0  0  0  0
  7  8  2  0  0  0  0
  7  9  1  0  0  0  0
M  END
`;

/** V2000 molfile for the one-carbon fallback-identity fixture. */
export const SEARCH_FALLBACK_MOLFILE = `
  zuro-e2e

  1  0  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
M  END
`;

/** KET text keyed by the fixture's isomeric SMILES. */
export const SEARCH_KET_BY_SMILES: Readonly<Record<string, string>> = {
  [SEARCH_ASPIRIN.smiles]: SEARCH_ASPIRIN_KET,
  [SEARCH_CAFFEINE.smiles]: SEARCH_CAFFEINE_KET,
  [SEARCH_FALLBACK_IDENTITY.smiles]: SEARCH_FALLBACK_KET,
  CCN: SEARCH_NO_MATCH_KET,
  "CCO.CCO.CCO": SEARCH_THREE_COMPONENT_KET,
};

/** V2000 molfile text keyed by the fixture's isomeric SMILES. */
export const SEARCH_MOLFILE_BY_SMILES: Readonly<Record<string, string>> = {
  [SEARCH_ASPIRIN.smiles]: SEARCH_ASPIRIN_MOLFILE,
  [SEARCH_CAFFEINE.smiles]: CAFFEINE_MOLFILE,
  [SEARCH_FALLBACK_IDENTITY.smiles]: SEARCH_FALLBACK_MOLFILE,
};

/**
 * Resolves the deterministic KET fixture for one of the known search SMILES.
 *
 * @param smiles - isomeric SMILES from a search result fixture.
 * @returns compact `.ket` JSON text, or `null` when the SMILES is unknown.
 */
export function searchKetForSmiles(smiles: string): string | null {
  return SEARCH_KET_BY_SMILES[smiles] ?? null;
}

/**
 * Resolves the deterministic V2000 molfile fixture for one of the known search
 * SMILES.
 *
 * @param smiles - isomeric SMILES from a search result fixture.
 * @returns V2000 molfile text, or `null` when the SMILES is unknown.
 */
export function searchMolfileForSmiles(smiles: string): string | null {
  return SEARCH_MOLFILE_BY_SMILES[smiles] ?? null;
}

/**
 * Returns fresh copies of the default normalized PubChem results.
 *
 * @returns a new array containing the Aspirin contract example.
 */
export function pubchemSearchResultsFixture(): PubChemSearchResult[] {
  return [structuredClone(SEARCH_ASPIRIN)];
}

/**
 * Builds one normalized result from the Aspirin fixture with overrides.
 *
 * @param overrides - fields to replace; `aliases` is copied so callers never
 * share array state with the fixture.
 * @returns a normalized result shaped like `contracts.md` §3.7.
 */
export function searchResultFixture(
  overrides: Partial<PubChemSearchResult> = {},
): PubChemSearchResult {
  const base = structuredClone(SEARCH_ASPIRIN);
  return {
    ...base,
    ...overrides,
    aliases: [...(overrides.aliases ?? base.aliases)],
  };
}

/**
 * Builds a normalized `POST /v2/search/pubchem` success body.
 *
 * @param results - normalized results; defaults to the Aspirin fixture.
 * @returns a fresh `{ results }` envelope.
 */
export function searchResponseFixture(
  results: readonly PubChemSearchResult[] = [SEARCH_ASPIRIN],
): PubChemSearchResponse {
  return { results: results.map((result) => structuredClone(result)) };
}

/**
 * Builds the documented `200 { "results": [] }` no-match response.
 *
 * @returns an empty search response body.
 */
export function searchEmptyResponseFixture(): PubChemSearchResponse {
  return { results: [] };
}

/**
 * Builds the documented error envelope for one search failure code.
 *
 * The message never includes the query, an upstream URL/body, structure text
 * or a secret.
 *
 * @param code - documented search error code.
 * @param retryAfterSeconds - bounded retry hint for `rate_limited`; defaults to `5`.
 * @returns `{ error, code, retry_after_seconds }`.
 */
export function searchErrorFixture(
  code: SearchErrorCode,
  retryAfterSeconds?: number,
): SearchErrorEnvelope {
  return {
    error: SEARCH_ERROR_MESSAGES[code],
    code,
    retry_after_seconds: code === "rate_limited" ? (retryAfterSeconds ?? 5) : null,
  };
}

/**
 * Maps one documented search error code to its HTTP status.
 *
 * @param code - documented search error code.
 * @returns `400` for `invalid_query`, `429` for `rate_limited`, otherwise `503`.
 */
export function searchErrorStatus(code: SearchErrorCode): number {
  if (code === "invalid_query") return 400;
  if (code === "rate_limited") return 429;
  return 503;
}

/**
 * Resolves the mocked `/v2/search/pubchem` response for a fixture outcome.
 *
 * Success results are normalized copies with only the documented fields.
 * `malformed` returns a truncated JSON body for client resilience tests, and
 * `offline` aborts the request as an unreachable sidecar/network.
 *
 * @param fixture - outcome and optional results/retry hint; defaults to success.
 * @returns the JSON, raw or abort action the sidecar mock applies.
 */
export function searchMockResponse(fixture: Partial<SearchFixture> = {}): SearchMockResponse {
  const outcome = fixture.outcome ?? "success";
  if (outcome === "offline") return { kind: "abort" };
  if (outcome === "success") {
    return {
      kind: "json",
      status: 200,
      body: searchResponseFixture(fixture.results ?? [SEARCH_ASPIRIN]),
    };
  }
  if (outcome === "empty") {
    return { kind: "json", status: 200, body: searchEmptyResponseFixture() };
  }
  if (outcome === "malformed") {
    return {
      kind: "raw",
      status: 200,
      body: '{"results":[{"id":"2244"',
      contentType: "application/json; charset=utf-8",
    };
  }
  const retry = outcome === "rate_limited" ? fixture.retryAfterSeconds : undefined;
  return {
    kind: "json",
    status: searchErrorStatus(outcome),
    body: searchErrorFixture(outcome, retry),
  };
}

/**
 * Resolves the search-cache path under one app-data root.
 *
 * @param appDataDir - app-data directory; defaults to the mocked Tauri root.
 * @returns `<appDataDir>/search-cache.json` with normalised separators.
 */
export function searchCachePath(appDataDir: string = SUPPORT_APP_DATA_DIR): string {
  return `${appDataDir.replace(/\/+$/, "")}/${SEARCH_CACHE_FILE_NAME}`;
}

/**
 * Builds one schema-1 cache entry from the Aspirin fixture with overrides.
 *
 * @param overrides - fields to replace; `aliases` is copied.
 * @returns a normalized online result plus `cached_at`.
 */
export function searchCacheEntryFixture(
  overrides: Partial<SearchCacheEntry> = {},
): SearchCacheEntry {
  const base = structuredClone(SEARCH_ASPIRIN);
  return {
    ...base,
    ...overrides,
    source: "pubchem",
    aliases: [...(overrides.aliases ?? base.aliases)],
    cached_at: overrides.cached_at ?? SEARCH_FIXED_TIMESTAMP,
  };
}

/** Deterministic recent cache entry; its aliases include the query `aspirin`. */
export const SEARCH_CACHE_RECENT_ENTRY: SearchCacheEntry = searchCacheEntryFixture({
  aliases: [...SEARCH_ASPIRIN.aliases, "aspirin"],
});

/** Deterministic starred cache entry; its aliases include the query `caffeine`. */
export const SEARCH_CACHE_STARRED_ENTRY: SearchCacheEntry = searchCacheEntryFixture({
  ...SEARCH_CAFFEINE,
  aliases: [...SEARCH_CAFFEINE.aliases, "caffeine"],
});

/**
 * Builds an empty schema-version-1 cache document with the fixed timestamp.
 *
 * @param updatedAt - ISO-8601 UTC timestamp; defaults to the fixed fixture time.
 * @returns `{ schema_version: 1, updated_at, recent: [], starred: [] }`.
 */
export function emptySearchCacheDocumentFixture(
  updatedAt: string = SEARCH_FIXED_TIMESTAMP,
): SearchCacheDocument {
  return {
    schema_version: SEARCH_CACHE_SCHEMA_VERSION,
    updated_at: updatedAt,
    recent: [],
    starred: [],
  };
}

/**
 * Builds a schema-version-1 cache document with recent and starred entries.
 *
 * @param overrides - list/timestamp replacements; defaults to one recent
 * Aspirin entry and one starred Caffeine entry.
 * @returns a fresh cache document with cloned entries.
 */
export function searchCacheDocumentFixture(
  overrides: {
    recent?: SearchCacheEntry[];
    starred?: SearchCacheEntry[];
    updated_at?: string;
  } = {},
): SearchCacheDocument {
  return {
    schema_version: SEARCH_CACHE_SCHEMA_VERSION,
    updated_at: overrides.updated_at ?? SEARCH_FIXED_TIMESTAMP,
    recent: structuredClone(overrides.recent ?? [SEARCH_CACHE_RECENT_ENTRY]),
    starred: structuredClone(overrides.starred ?? [SEARCH_CACHE_STARRED_ENTRY]),
  };
}

/**
 * Serializes the default schema-version-1 cache document as JSON text.
 *
 * @param overrides - optional list/timestamp replacements.
 * @returns UTF-8 JSON text ready for the mocked app-data file.
 */
export function searchCacheJsonFixture(
  overrides: {
    recent?: SearchCacheEntry[];
    starred?: SearchCacheEntry[];
    updated_at?: string;
  } = {},
): string {
  return JSON.stringify(searchCacheDocumentFixture(overrides));
}

/** Truncated, malformed cache JSON for safe-fallback tests. */
export const SEARCH_CACHE_CORRUPT_JSON =
  '{"schema_version":1,"updated_at":"2026-12-21T12:34:56.000Z","recent":[';

/** Valid JSON with an unsupported cache schema version for safe-fallback tests. */
export const SEARCH_CACHE_WRONG_SCHEMA_JSON = JSON.stringify({
  schema_version: 2,
  updated_at: SEARCH_FIXED_TIMESTAMP,
  recent: [],
  starred: [],
});

/**
 * Builds a parseable cache JSON document larger than the 524,288-byte cap.
 *
 * @returns JSON text whose serialized size exceeds `SEARCH_CACHE_MAX_BYTES`.
 */
export function oversizedSearchCacheJsonFixture(): string {
  const padding = "x".repeat(SEARCH_CACHE_MAX_BYTES);
  return JSON.stringify({
    schema_version: SEARCH_CACHE_SCHEMA_VERSION,
    updated_at: SEARCH_FIXED_TIMESTAMP,
    recent: [],
    starred: [],
    padding,
  });
}

/**
 * Writes one cache document or raw JSON text to the mocked app-data file.
 *
 * @param tauri - installed Tauri mock controller.
 * @param cache - schema-1 document or raw JSON text (for corrupt fixtures).
 * @param appDataDir - app-data root; defaults to the mocked Tauri root.
 */
export async function seedSearchCache(
  tauri: TauriMockController,
  cache: SearchCacheDocument | string,
  appDataDir: string = SUPPORT_APP_DATA_DIR,
): Promise<void> {
  const text = typeof cache === "string" ? cache : JSON.stringify(cache);
  await tauri.setFile(searchCachePath(appDataDir), text);
}

/**
 * Reads the raw mocked `<appDataDir>/search-cache.json` text.
 *
 * @param tauri - installed Tauri mock controller.
 * @param appDataDir - app-data root; defaults to the mocked Tauri root.
 * @returns the file text, or `null` when the cache file is missing.
 */
export async function readSearchCacheRaw(
  tauri: TauriMockController,
  appDataDir: string = SUPPORT_APP_DATA_DIR,
): Promise<string | null> {
  return tauri.getFile(searchCachePath(appDataDir));
}

/**
 * Parses the mocked `<appDataDir>/search-cache.json` file.
 *
 * @param tauri - installed Tauri mock controller.
 * @param appDataDir - app-data root; defaults to the mocked Tauri root.
 * @returns the parsed document, or `null` when the file is missing.
 * @throws SyntaxError when a corrupt fixture is intentionally present on disk.
 */
export async function readSearchCache(
  tauri: TauriMockController,
  appDataDir: string = SUPPORT_APP_DATA_DIR,
): Promise<SearchCacheDocument | null> {
  const raw = await readSearchCacheRaw(tauri, appDataDir);
  if (raw === null) return null;
  return JSON.parse(raw) as SearchCacheDocument;
}

/**
 * Removes the mocked cache file when present, leaving other app-data files.
 *
 * @param tauri - installed Tauri mock controller.
 * @param appDataDir - app-data root; defaults to the mocked Tauri root.
 */
export async function clearSearchCacheFile(
  tauri: TauriMockController,
  appDataDir: string = SUPPORT_APP_DATA_DIR,
): Promise<void> {
  const path = searchCachePath(appDataDir);
  if ((await tauri.getFile(path)) !== null) await tauri.removeFile(path);
}

/**
 * Clears the first-use notice key before navigation so a test sees first use.
 *
 * @param page - Playwright page receiving the init script.
 */
export async function resetSearchNoticeStorage(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Storage can be unavailable; the app degrades to in-memory state.
    }
  }, SEARCH_NOTICE_STORAGE_KEY);
}

/**
 * Seeds `localStorage["zuro.search.notice"] = "seen"` before navigation.
 *
 * @param page - Playwright page receiving the init script.
 */
export async function seedSearchNoticeSeen(page: Page): Promise<void> {
  await page.addInitScript(
    ({ key, value }) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // Storage can be unavailable; the app degrades to in-memory state.
      }
    },
    { key: SEARCH_NOTICE_STORAGE_KEY, value: SEARCH_NOTICE_SEEN },
  );
}

/**
 * Clears the first-use notice key in the current document (mid-test reset).
 *
 * @param page - Playwright page already on the app origin.
 */
export async function clearSearchNotice(page: Page): Promise<void> {
  await page.evaluate((key) => {
    try {
      localStorage.removeItem(key);
    } catch {
      // Storage can be unavailable; nothing to clear.
    }
  }, SEARCH_NOTICE_STORAGE_KEY);
}

/**
 * Reads the current first-use notice value from `localStorage`.
 *
 * @param page - Playwright page already on the app origin.
 * @returns `"seen"`, another stored value, or `null` when unset/unavailable.
 */
export async function readSearchNotice(page: Page): Promise<string | null> {
  return page.evaluate((key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }, SEARCH_NOTICE_STORAGE_KEY);
}

/**
 * Locates Ketcher's custom Search toolbar control (`zuro:search`).
 *
 * Ketcher renders custom buttons as a button wrapping the transparent glyph
 * `<img alt={title}>`; this matches the existing Models toolbar locator and
 * never substitutes for the real editor.
 *
 * @param page - Playwright page with the mounted Ketcher editor.
 * @returns the toolbar Search button locator.
 */
export function searchToolbarButton(page: Page): Locator {
  return page.locator('.Ketcher-root button:has(img[alt="Search"])');
}

/**
 * Locates the app-owned Search dialog by its documented accessible name.
 *
 * @param page - Playwright page.
 * @returns the Search dialog locator (`role="dialog"`).
 */
export function searchDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: SEARCH_DIALOG_NAME });
}

/**
 * Locates the Search dialog's query input by its documented accessible name.
 *
 * @param page - Playwright page.
 * @returns the `Search query` textbox locator inside the Search dialog.
 */
export function searchQueryInput(page: Page): Locator {
  return searchDialog(page).getByRole("textbox", { name: SEARCH_QUERY_INPUT_NAME });
}
