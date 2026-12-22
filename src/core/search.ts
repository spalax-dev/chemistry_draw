/**
 * Local-first molecule search core: normalized results, the local Structure
 * Library search index, cached-result matching, deterministic identity merge
 * and the staged orchestrator (ADR 0019, `docs/planning/contracts.md` §5.1.1).
 *
 * Pure module: it imports no Tauri, DOM, React or network code. The local
 * library and recent/starred cache are searched before any remote fallback; a
 * query only reaches the injected remote callback when both local stages have
 * no usable match, and every result must carry a usable structure (KET for
 * library entries, SMILES for online results).
 */

import type { LibraryTemplate } from "./templateLibrary";
import { emptySearchCache, isSearchResultStarred, type SearchCacheDocument } from "./searchCache";
import { deriveSearchIdentity, normalizeInchikey } from "./searchIdentity";

/** Documented query length bound accepted by search. */
export const SEARCH_QUERY_MAX_CHARS = 256;

/** Maximum results displayed per stage/response. */
export const SEARCH_MAX_RESULTS = 10;

/** Source of one normalized search result. */
export type SearchSource = "library" | "pubchem";

/** Cache list a cached result came from. */
export type SearchCacheBucket = "recent" | "starred";

/** One normalized frontend search result (`docs/planning/contracts.md` §5.1.1). */
export interface SearchResult {
  /** Result source: a local library entry or PubChem. */
  source: SearchSource;
  /** Stable per-source id (library slug or PubChem CID). */
  id: string;
  /** Display name/title. */
  name: string;
  /** Aliases used for local/cache matching and display metadata. */
  aliases: string[];
  /** Usable isomeric/canonical SMILES for online results, else `null`. */
  smiles: string | null;
  /** Serialized KET for local library results, else `null`. */
  ket: string | null;
  /** Canonical 27-character InChIKey, or `null`. */
  inchikey: string | null;
  /** `inchikey:<UPPER>` or `<source>:<id>` fallback. */
  identity: string;
  /** Molecular formula when provided, else `null`. */
  molecular_formula: string | null;
  /** Molecular weight when provided, else `null`. */
  molecular_weight: number | null;
  /** IUPAC name when provided, else `null`. */
  iupac_name: string | null;
  /** Whether the result came from the local recent/starred cache. */
  cached: boolean;
  /** Cache bucket the result came from, or `null` for live/library results. */
  cache_bucket: SearchCacheBucket | null;
  /** Whether the online result is starred in the local cache. */
  starred: boolean;
}

/** Documented machine-readable search failure codes (`contracts.md` §3.7). */
export type SearchErrorCode =
  "invalid_query" | "rate_limited" | "timeout" | "unavailable" | "upstream_error";

/** Normalized, user-safe search failure shown as a non-blocking alert. */
export interface SearchError {
  /** Stable failure code from the sidecar contract or client fallback. */
  code: SearchErrorCode;
  /** User-safe message that never includes the query or structures. */
  message: string;
  /** Non-negative retry hint for rate limits, or `null`. */
  retry_after_seconds: number | null;
}

/** Fixed user-safe messages keyed by the documented error code. */
export const SEARCH_ERROR_MESSAGES: Readonly<Record<SearchErrorCode, string>> = {
  invalid_query: "Enter a search query between 1 and 256 characters.",
  rate_limited: "Too many searches at once. Wait a moment and try again.",
  timeout: "The PubChem search timed out. Try again.",
  unavailable: "PubChem is unreachable. Check your network connection and try again.",
  upstream_error: "PubChem returned an unexpected response. Try again.",
};

/** Stage that produced the displayed results. */
export type SearchStage = "empty" | "library" | "cache" | "pubchem";

/** Successful sidecar search client outcome. */
export interface SearchClientSuccess {
  /** Normalized, usable live results (already deduped/capped by the client). */
  ok: true;
  /** Live PubChem results. */
  results: SearchResult[];
}

/** Failed sidecar search client outcome. */
export interface SearchClientFailure {
  /** Always `false`. */
  ok: false;
  /** Normalized failure to render in the alert banner. */
  error: SearchError;
}

/** Discriminated result returned by the search HTTP client. */
export type SearchClientResult = SearchClientSuccess | SearchClientFailure;

/** Injected I/O seams for the pure local-first orchestrator. */
export interface SearchLocalFirstDeps {
  /** Local Structure Library templates (names, aliases and usable KETs). */
  library: readonly LibraryTemplate[];
  /** Lazily reads the recent/starred cache; only called after a library miss. */
  loadCache: () => Promise<SearchCacheDocument>;
  /** Calls the sidecar PubChem proxy; only called after a cache miss. */
  searchRemote: (query: string) => Promise<SearchClientResult>;
}

/** Outcome of one local-first search for a trimmed query. */
export interface SearchLocalFirstResult {
  /** Trimmed query that was searched (empty for an empty input). */
  query: string;
  /** Usable, merged results for the winning stage (at most 10). */
  results: SearchResult[];
  /** Winning stage: empty, library, cache or pubchem. */
  stage: SearchStage;
  /** Remote failure kept non-blocking, or `null` on success/local hits. */
  error: SearchError | null;
}

/** Structure input a result card can render as a preview. */
export interface SearchPreviewSource {
  /** Preview format: local KET or online SMILES (converted by Indigo). */
  kind: "ket" | "smiles";
  /** The non-empty structure text to render. */
  value: string;
}

/** Precomputed local Structure Library search index. */
export interface LibrarySearchIndex {
  /**
   * Searches the indexed library entries by normalized display name/alias.
   *
   * @param rawQuery - free-text query (trimmed and case-insensitive).
   * @returns deterministic usable results (exact matches before substrings).
   */
  search(rawQuery: string): SearchResult[];
}

interface IndexedLibraryEntry {
  result: SearchResult;
  name: string;
  aliases: string[];
  index: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeMatchText(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function matchRank(fields: readonly (string | null | undefined)[], query: string): number | null {
  if (query.length === 0) return null;
  let best: number | null = null;
  for (const field of fields) {
    if (typeof field !== "string") continue;
    const text = normalizeMatchText(field);
    if (text.length === 0) continue;
    const rank = text === query ? 0 : text.includes(query) ? 1 : null;
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  return best;
}

function stringOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function weightOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function aliasList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function cloneResult(result: SearchResult): SearchResult {
  return { ...result, aliases: [...result.aliases] };
}

/**
 * Trims a raw query. Empty/whitespace input becomes `""`, which all searches
 * treat as "no request, empty results".
 *
 * @param raw - user-entered query text.
 * @returns the trimmed query.
 */
export function normalizeSearchQuery(raw: string): string {
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * Builds one normalized error for a documented failure code, clamping the
 * rate-limit retry hint to a non-negative integer or `null`.
 *
 * @param code - documented search error code.
 * @param retryAfterSeconds - optional retry hint in seconds.
 * @returns `{ code, message, retry_after_seconds }`.
 */
export function searchErrorFor(
  code: SearchErrorCode,
  retryAfterSeconds: number | null = null,
): SearchError {
  const retry =
    typeof retryAfterSeconds === "number" &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds >= 0
      ? Math.ceil(retryAfterSeconds)
      : null;
  return { code, message: SEARCH_ERROR_MESSAGES[code], retry_after_seconds: retry };
}

/**
 * Formats a search error for the alert banner, appending the bounded retry
 * hint when a rate limit reports one.
 *
 * @param error - normalized search error.
 * @returns user-safe banner text.
 */
export function formatSearchError(error: SearchError): string {
  if (
    error.code === "rate_limited" &&
    error.retry_after_seconds !== null &&
    error.retry_after_seconds > 0
  ) {
    return `${error.message} Try again in ${error.retry_after_seconds} s.`;
  }
  return error.message;
}

/**
 * Maps one LibraryTemplate to a normalized usable library result with KET and
 * fallback identity (`library:<slug>` unless an InChIKey was supplied).
 *
 * @param template - library entry with a serialized KET.
 * @returns normalized search result.
 */
export function toLibrarySearchResult(template: LibraryTemplate): SearchResult {
  const inchikey = normalizeInchikey(template.inchikey ?? null);
  return {
    source: "library",
    id: template.id,
    name: template.name,
    aliases: template.aliases ? [...template.aliases] : [],
    smiles: stringOrNull(template.smiles ?? null),
    ket: template.ket,
    inchikey,
    identity: deriveSearchIdentity({ source: "library", id: template.id, inchikey }),
    molecular_formula: null,
    molecular_weight: null,
    iupac_name: null,
    cached: false,
    cache_bucket: null,
    starred: false,
  };
}

/**
 * Returns whether a result carries a usable structure: non-empty KET for a
 * library result or non-empty SMILES for an online result.
 *
 * @param result - normalized result to check.
 * @returns `true` when the result can be previewed and placed.
 */
export function isUsableSearchResult(result: SearchResult): boolean {
  if (result.source === "library") {
    return typeof result.ket === "string" && result.ket.trim().length > 0;
  }
  return typeof result.smiles === "string" && result.smiles.trim().length > 0;
}

/**
 * Selects the preview structure source for a result: KET for library entries
 * and SMILES for online/cached results, or `null` when unusable.
 *
 * @param result - normalized result.
 * @returns `{ kind, value }` for rendering, or `null`.
 */
export function searchPreviewSource(result: SearchResult): SearchPreviewSource | null {
  if (!isUsableSearchResult(result)) return null;
  if (result.source === "library") {
    return { kind: "ket", value: result.ket ?? "" };
  }
  return { kind: "smiles", value: result.smiles ?? "" };
}

/**
 * Normalizes one wire/cache record into a frontend SearchResult. Records without
 * a PubChem source, id, name or non-empty SMILES return `null`; missing optional
 * metadata becomes `null`/`[]` and identity is derived canonically.
 *
 * @param raw - raw record of unknown shape.
 * @param options - cached/starred display flags for cache-originated results.
 * @returns normalized usable result, or `null`.
 */
export function toOnlineSearchResult(
  raw: unknown,
  options: { cached?: boolean; cacheBucket?: SearchCacheBucket | null; starred?: boolean } = {},
): SearchResult | null {
  if (!isRecord(raw)) return null;
  if (raw.source !== "pubchem") return null;
  if (typeof raw.id !== "string" || raw.id.trim().length === 0) return null;
  if (typeof raw.name !== "string" || raw.name.trim().length === 0) return null;
  if (typeof raw.smiles !== "string" || raw.smiles.trim().length === 0) return null;

  const id = raw.id.trim();
  const inchikey = normalizeInchikey(raw.inchikey);
  return {
    source: "pubchem",
    id,
    name: raw.name.trim(),
    aliases: aliasList(raw.aliases),
    smiles: raw.smiles.trim(),
    ket: null,
    inchikey,
    identity: deriveSearchIdentity({ source: "pubchem", id, inchikey }),
    molecular_formula: stringOrNull(raw.molecular_formula),
    molecular_weight: weightOrNull(raw.molecular_weight),
    iupac_name: stringOrNull(raw.iupac_name),
    cached: options.cached === true,
    cache_bucket: options.cacheBucket ?? null,
    starred: options.starred === true,
  };
}

/**
 * Normalizes a raw array of PubChem records: drops unusable items, dedupes by
 * identity keeping the first occurrence, fills missing metadata from later
 * duplicates and caps at 10 results.
 *
 * @param rawResults - raw `results` array from the sidecar or a test fixture.
 * @returns normalized, merged live results.
 */
export function normalizePubChemResults(rawResults: unknown): SearchResult[] {
  if (!Array.isArray(rawResults)) return [];
  const candidates: SearchResult[] = [];
  for (const raw of rawResults) {
    const result = toOnlineSearchResult(raw);
    if (result !== null && isUsableSearchResult(result)) candidates.push(result);
  }
  return mergeSearchResults(candidates);
}

/**
 * Creates a precomputed local Structure Library search index from the templates
 * (display names + declared aliases). Only usable entries (non-empty KET) are
 * indexed; matches are exact-or-substring and case-insensitive, ranked exact
 * first then deterministic template order, capped at 10.
 *
 * @param library - local Structure Library templates.
 * @returns the reusable search index.
 */
export function createLibrarySearchIndex(library: readonly LibraryTemplate[]): LibrarySearchIndex {
  const entries: IndexedLibraryEntry[] = [];
  library.forEach((template, index) => {
    const result = toLibrarySearchResult(template);
    if (!isUsableSearchResult(result)) return;
    entries.push({
      result,
      name: normalizeMatchText(result.name),
      aliases: result.aliases.map(normalizeMatchText).filter((alias) => alias.length > 0),
      index,
    });
  });

  return {
    search(rawQuery: string): SearchResult[] {
      const query = normalizeMatchText(normalizeSearchQuery(rawQuery));
      if (query.length === 0) return [];

      const matches: Array<{ rank: number; index: number; result: SearchResult }> = [];
      for (const entry of entries) {
        const rank = matchRank([entry.name, ...entry.aliases], query);
        if (rank === null) continue;
        matches.push({ rank, index: entry.index, result: cloneResult(entry.result) });
      }

      matches.sort((left, right) => left.rank - right.rank || left.index - right.index);
      return matches.slice(0, SEARCH_MAX_RESULTS).map((match) => match.result);
    },
  };
}

/**
 * Convenience wrapper that searches the local library once for a query.
 *
 * @param library - local Structure Library templates.
 * @param rawQuery - free-text query.
 * @returns deterministic usable library results.
 */
export function searchLibrary(
  library: readonly LibraryTemplate[],
  rawQuery: string,
): SearchResult[] {
  return createLibrarySearchIndex(library).search(rawQuery);
}

/**
 * Searches the recent + starred cache by cached name, aliases, IUPAC name and
 * stored query aliases. Usable matches need a non-empty SMILES; exact matches
 * rank before substrings, starred results take precedence over recent ones and
 * duplicates merge by identity, capped at 10. Cached results are marked
 * `cached: true` with their bucket and starred flag.
 *
 * @param cache - schema-1 cache document.
 * @param rawQuery - free-text query.
 * @returns normalized cached matches.
 */
export function searchCache(cache: SearchCacheDocument, rawQuery: string): SearchResult[] {
  const query = normalizeMatchText(normalizeSearchQuery(rawQuery));
  if (query.length === 0) return [];

  const matches: Array<{
    rank: number;
    bucketOrder: number;
    index: number;
    result: SearchResult;
  }> = [];

  const collect = (entries: readonly unknown[], bucket: SearchCacheBucket, bucketOrder: number) => {
    entries.forEach((entry, index) => {
      if (!isRecord(entry)) return;
      const result = toOnlineSearchResult(entry, {
        cached: true,
        cacheBucket: bucket,
        starred: bucket === "starred",
      });
      if (result === null || !isUsableSearchResult(result)) return;
      const rank = matchRank([result.name, result.iupac_name, ...result.aliases], query);
      if (rank === null) return;
      matches.push({ rank, bucketOrder, index, result });
    });
  };

  collect(cache.starred, "starred", 0);
  collect(cache.recent, "recent", 1);
  matches.sort(
    (left, right) =>
      left.rank - right.rank || left.bucketOrder - right.bucketOrder || left.index - right.index,
  );

  return mergeSearchResults(
    matches.map((match) => match.result),
    SEARCH_MAX_RESULTS,
  );
}

function resultPrecedence(result: SearchResult): number {
  if (result.source === "library") return 0;
  if (result.cached) {
    return result.cache_bucket === "starred" || result.starred ? 1 : 2;
  }
  return 3;
}

function fillMissingMetadata(target: SearchResult, source: SearchResult): void {
  if (target.aliases.length === 0 && source.aliases.length > 0) {
    target.aliases = [...source.aliases];
  }
  if ((target.smiles === null || target.smiles.trim() === "") && source.smiles !== null) {
    target.smiles = source.smiles;
  }
  if ((target.ket === null || target.ket.trim() === "") && source.ket !== null) {
    target.ket = source.ket;
  }
  if (target.inchikey === null && source.inchikey !== null) {
    target.inchikey = source.inchikey;
  }
  if (target.molecular_formula === null) target.molecular_formula = source.molecular_formula;
  if (target.molecular_weight === null) target.molecular_weight = source.molecular_weight;
  if (target.iupac_name === null) target.iupac_name = source.iupac_name;
}

/**
 * Deterministically merges search candidates without mutating them: candidates
 * are deduped by canonical identity, the highest-precedence occurrence wins
 * (`library` > starred cache > recent cache > live PubChem), missing metadata is
 * filled from duplicates, first-occurrence order is preserved and the output is
 * capped (10 by default).
 *
 * @param candidates - result candidates in display order.
 * @param limit - maximum results returned.
 * @returns merged, normalized result copies.
 */
export function mergeSearchResults(
  candidates: readonly SearchResult[],
  limit: number = SEARCH_MAX_RESULTS,
): SearchResult[] {
  const merged: Array<{ identity: string; precedence: number; result: SearchResult }> = [];
  const indexByIdentity = new Map<string, number>();

  for (const candidate of candidates) {
    const identity =
      candidate.identity.trim().length > 0
        ? candidate.identity
        : deriveSearchIdentity({
            source: candidate.source,
            id: candidate.id,
            inchikey: candidate.inchikey,
          });
    const precedence = resultPrecedence(candidate);
    const existingIndex = indexByIdentity.get(identity);

    if (existingIndex === undefined) {
      indexByIdentity.set(identity, merged.length);
      merged.push({ identity, precedence, result: cloneResult(candidate) });
      continue;
    }

    const existing = merged[existingIndex];
    if (precedence < existing.precedence) {
      const winner = cloneResult(candidate);
      fillMissingMetadata(winner, existing.result);
      existing.result = winner;
      existing.precedence = precedence;
    } else {
      fillMissingMetadata(existing.result, candidate);
    }
  }

  return merged.slice(0, limit).map((entry) => entry.result);
}

/**
 * Runs the local-first staged search: local Structure Library first, then the
 * recent/starred cache only on a usable library miss, then the injected PubChem
 * callback only when both local stages miss. An empty query does no I/O; a
 * failed cache read degrades to empty cache; a remote failure returns a
 * normalized error without throwing and without affecting local search.
 *
 * @param rawQuery - user query (trimmed before use).
 * @param deps - library, cache loader and remote search callbacks.
 * @returns the winning stage, results and optional non-blocking error.
 */
export async function searchLocalFirst(
  rawQuery: string,
  deps: SearchLocalFirstDeps,
): Promise<SearchLocalFirstResult> {
  const query = normalizeSearchQuery(rawQuery);
  if (query.length === 0) {
    return { query: "", results: [], stage: "empty", error: null };
  }

  const local = searchLibrary(deps.library, query);
  if (local.length > 0) {
    return { query, results: local, stage: "library", error: null };
  }

  let cache: SearchCacheDocument;
  try {
    cache = await deps.loadCache();
  } catch {
    cache = emptySearchCache(new Date(0));
  }
  const cached = searchCache(cache, query);
  if (cached.length > 0) {
    return { query, results: cached, stage: "cache", error: null };
  }

  let remote: SearchClientResult;
  try {
    remote = await deps.searchRemote(query);
  } catch {
    remote = { ok: false, error: searchErrorFor("unavailable") };
  }
  if (!remote.ok) {
    return { query, results: [], stage: "pubchem", error: remote.error };
  }

  const annotated = remote.results.map((result) =>
    result.source === "pubchem" && !result.cached && isSearchResultStarred(cache, result.identity)
      ? { ...result, starred: true }
      : result,
  );
  return {
    query,
    results: mergeSearchResults(annotated, SEARCH_MAX_RESULTS),
    stage: "pubchem",
    error: null,
  };
}
