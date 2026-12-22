/**
 * Local search cache schema, bounds and recent/starred helpers (ADR 0019,
 * `docs/planning/contracts.md` §5.1.2).
 *
 * Pure module: it models the app-owned schema-version-1 JSON stored at
 * `<appDataDir>/search-cache.json`, validates/parses/bounds it, and applies the
 * placement-recent, star/unstar and clear transitions without touching the
 * filesystem. A missing, malformed, wrong-schema or oversized document always
 * degrades to an empty schema-1 cache rather than guessing.
 */

import { deriveSearchIdentity, normalizeInchikey } from "./searchIdentity";

/** Schema version of `<appDataDir>/search-cache.json`. */
export const SEARCH_CACHE_SCHEMA_VERSION = 1 as const;

/** File name of the app-data search cache under `<appDataDir>`. */
export const SEARCH_CACHE_FILE_NAME = "search-cache.json";

/** Maximum recent online results retained (newest first). */
export const SEARCH_CACHE_MAX_RECENT = 20;

/** Maximum starred online results retained. */
export const SEARCH_CACHE_MAX_STARRED = 50;

/** Maximum serialized UTF-8 cache file size in bytes. */
export const SEARCH_CACHE_MAX_BYTES = 524288;

/** Maximum aliases stored on one cache entry. */
export const SEARCH_CACHE_MAX_ALIASES = 8;

/** Maximum characters per cached alias (and per stored query alias). */
export const SEARCH_CACHE_MAX_ALIAS_CHARS = 256;

/** Maximum characters per cached result name. */
export const SEARCH_CACHE_MAX_NAME_CHARS = 256;

/** Maximum characters per cached SMILES. */
export const SEARCH_CACHE_MAX_SMILES_CHARS = 4096;

/** Maximum characters per cached IUPAC name. */
export const SEARCH_CACHE_MAX_IUPAC_CHARS = 512;

/** Maximum characters per cached InChIKey. */
export const SEARCH_CACHE_MAX_INCHIKEY_CHARS = 27;

/** Maximum characters per cached molecular formula. */
export const SEARCH_CACHE_MAX_FORMULA_CHARS = 64;

/** One normalized online search result persisted in the cache (no UI flags). */
export interface SearchCacheEntry {
  /** Always `pubchem`; cache entries are online results only. */
  source: "pubchem";
  /** PubChem CID as a decimal string. */
  id: string;
  /** Display name/title. */
  name: string;
  /** Aliases retained for offline repeat matching, including stored queries. */
  aliases: string[];
  /** Usable non-empty SMILES. */
  smiles: string;
  /** Canonical 27-character InChIKey, or `null` when not derivable. */
  inchikey: string | null;
  /** `inchikey:<UPPER>` or `pubchem:<cid>` fallback. */
  identity: string;
  /** Molecular formula, or `null` when absent. */
  molecular_formula: string | null;
  /** Molecular weight as a finite number, or `null`. */
  molecular_weight: number | null;
  /** IUPAC name, or `null` when absent. */
  iupac_name: string | null;
  /** ISO-8601 UTC time the entry was cached or starred. */
  cached_at: string;
}

/** Schema-version-1 `<appDataDir>/search-cache.json` document. */
export interface SearchCacheDocument {
  /** Contract schema version: always `1`. */
  schema_version: typeof SEARCH_CACHE_SCHEMA_VERSION;
  /** ISO-8601 UTC last-write timestamp. */
  updated_at: string;
  /** Newest-first placed results (at most 20). */
  recent: SearchCacheEntry[];
  /** Newest/starred-first starred results (at most 50). */
  starred: SearchCacheEntry[];
}

/** Minimal online result shape accepted by cache update helpers. */
export interface SearchCacheCandidate {
  /** Result source; only `pubchem` entries are cached. */
  source: string;
  /** Stable PubChem CID. */
  id: string;
  /** Display name. */
  name: string;
  /** Source aliases or IUPAC variations; copied before use. */
  aliases?: readonly string[];
  /** Usable SMILES; empty/missing candidates are ignored. */
  smiles: string | null;
  /** Optional InChIKey. */
  inchikey?: string | null;
  /** Optional molecular formula. */
  molecular_formula?: string | null;
  /** Optional molecular weight. */
  molecular_weight?: number | null;
  /** Optional IUPAC name. */
  iupac_name?: string | null;
}

const EPOCH_TIMESTAMP = new Date(0).toISOString();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function truncate(value: string, maxChars: number): string {
  return value.length > maxChars ? value.slice(0, maxChars) : value;
}

function timestampOf(now: Date | string = new Date()): string {
  if (now instanceof Date) return now.toISOString();
  const parsed = Date.parse(now);
  return Number.isFinite(parsed) ? now : new Date().toISOString();
}

function validTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  return Number.isFinite(Date.parse(value)) ? value : null;
}

function sanitizeAliases(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const aliases: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed.length === 0) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    aliases.push(truncate(trimmed, SEARCH_CACHE_MAX_ALIAS_CHARS));
    if (aliases.length >= SEARCH_CACHE_MAX_ALIASES) break;
  }
  return aliases;
}

function withQueryAlias(aliases: unknown, query: string | undefined): string[] {
  const base = sanitizeAliases(aliases);
  const trimmed = typeof query === "string" ? query.trim() : "";
  if (trimmed.length === 0) return base;
  const bounded = truncate(trimmed, SEARCH_CACHE_MAX_ALIAS_CHARS);
  const key = bounded.toLowerCase();
  if (base.some((alias) => alias.toLowerCase() === key)) return base;
  if (base.length >= SEARCH_CACHE_MAX_ALIASES) {
    return [...base.slice(0, SEARCH_CACHE_MAX_ALIASES - 1), bounded];
  }
  return [...base, bounded];
}

function sanitizeOptionalString(value: unknown, maxChars: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : truncate(trimmed, maxChars);
}

function sanitizeWeight(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Validates and bounds one raw cache entry. Malformed or unusable entries
 * (wrong source, missing id/name/SMILES, invalid timestamp) return `null`; all
 * string/list/identity fields are normalized to the documented caps and extra
 * fields are dropped.
 *
 * @param raw - parsed JSON entry of unknown shape.
 * @returns the bounded cache entry, or `null` when unusable.
 */
export function sanitizeSearchCacheEntry(raw: unknown): SearchCacheEntry | null {
  if (!isRecord(raw)) return null;
  if (raw.source !== "pubchem") return null;
  if (typeof raw.id !== "string" || raw.id.trim().length === 0) return null;
  if (typeof raw.name !== "string" || raw.name.trim().length === 0) return null;
  if (typeof raw.smiles !== "string" || raw.smiles.trim().length === 0) return null;
  const cachedAt = validTimestamp(raw.cached_at);
  if (cachedAt === null) return null;

  const id = raw.id.trim();
  const inchikey = normalizeInchikey(raw.inchikey);
  return {
    source: "pubchem",
    id,
    name: truncate(raw.name.trim(), SEARCH_CACHE_MAX_NAME_CHARS),
    aliases: sanitizeAliases(raw.aliases),
    smiles: truncate(raw.smiles.trim(), SEARCH_CACHE_MAX_SMILES_CHARS),
    inchikey,
    identity: deriveSearchIdentity({ source: "pubchem", id, inchikey }),
    molecular_formula: sanitizeOptionalString(
      raw.molecular_formula,
      SEARCH_CACHE_MAX_FORMULA_CHARS,
    ),
    molecular_weight: sanitizeWeight(raw.molecular_weight),
    iupac_name: sanitizeOptionalString(raw.iupac_name, SEARCH_CACHE_MAX_IUPAC_CHARS),
    cached_at: cachedAt,
  };
}

function cloneEntry(entry: SearchCacheEntry): SearchCacheEntry {
  return { ...entry, aliases: [...entry.aliases] };
}

function dedupeEntries(entries: SearchCacheEntry[], limit: number): SearchCacheEntry[] {
  const seen = new Set<string>();
  const result: SearchCacheEntry[] = [];
  for (const entry of entries) {
    if (seen.has(entry.identity)) continue;
    seen.add(entry.identity);
    result.push(cloneEntry(entry));
    if (result.length >= limit) break;
  }
  return result;
}

function sanitizeEntries(value: unknown, limit: number): SearchCacheEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: SearchCacheEntry[] = [];
  for (const item of value) {
    const entry = sanitizeSearchCacheEntry(item);
    if (entry !== null) entries.push(entry);
  }
  return dedupeEntries(entries, limit);
}

function normalizeDocument(doc: SearchCacheDocument): SearchCacheDocument {
  const updatedAt = validTimestamp(doc.updated_at) ?? EPOCH_TIMESTAMP;
  return {
    schema_version: SEARCH_CACHE_SCHEMA_VERSION,
    updated_at: updatedAt,
    recent: sanitizeEntries(doc.recent, SEARCH_CACHE_MAX_RECENT),
    starred: sanitizeEntries(doc.starred, SEARCH_CACHE_MAX_STARRED),
  };
}

/**
 * Builds an empty schema-version-1 cache document with the supplied write time.
 *
 * @param now - injected clock/timestamp; defaults to the current time.
 * @returns `{ schema_version: 1, updated_at, recent: [], starred: [] }`.
 */
export function emptySearchCache(now: Date | string = new Date()): SearchCacheDocument {
  return {
    schema_version: SEARCH_CACHE_SCHEMA_VERSION,
    updated_at: timestampOf(now),
    recent: [],
    starred: [],
  };
}

/**
 * Builds the empty schema-version-1 document persisted by the Clear action.
 *
 * @param now - injected clock/timestamp; defaults to the current time.
 * @returns a fresh empty cache document.
 */
export function clearSearchCache(now: Date | string = new Date()): SearchCacheDocument {
  return emptySearchCache(now);
}

/**
 * Parses and validates raw cache JSON. Missing, empty, malformed, wrong-schema,
 * oversized or structurally invalid documents yield an empty schema-1 cache
 * (never a guess); invalid individual entries are dropped and valid entries are
 * bounded, deduped by identity and capped.
 *
 * @param raw - raw file text, or `null`/`undefined` when absent.
 * @returns a valid schema-version-1 cache document.
 */
export function parseSearchCache(raw: string | null | undefined): SearchCacheDocument {
  const fallback = (): SearchCacheDocument => emptySearchCache(new Date(0));
  if (typeof raw !== "string" || raw.trim().length === 0) return fallback();
  if (utf8ByteLength(raw) > SEARCH_CACHE_MAX_BYTES) return fallback();

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback();
  }

  if (!isRecord(parsed)) return fallback();
  if (parsed.schema_version !== SEARCH_CACHE_SCHEMA_VERSION) return fallback();
  const updatedAt = validTimestamp(parsed.updated_at);
  if (updatedAt === null) return fallback();
  if (!Array.isArray(parsed.recent) || !Array.isArray(parsed.starred)) return fallback();

  return {
    schema_version: SEARCH_CACHE_SCHEMA_VERSION,
    updated_at: updatedAt,
    recent: sanitizeEntries(parsed.recent, SEARCH_CACHE_MAX_RECENT),
    starred: sanitizeEntries(parsed.starred, SEARCH_CACHE_MAX_STARRED),
  };
}

/**
 * Serializes a cache document after applying all field/list caps, identity
 * dedupe and the 524,288-byte file bound. When the document is too large the
 * oldest tail entries (by `cached_at`, across recent and starred) are dropped
 * until the UTF-8 JSON fits.
 *
 * @param doc - cache document to serialize.
 * @returns bounded UTF-8 JSON text ready for the app-data file.
 */
export function serializeSearchCache(doc: SearchCacheDocument): string {
  let candidate = normalizeDocument(doc);
  let text = JSON.stringify(candidate);

  while (
    utf8ByteLength(text) > SEARCH_CACHE_MAX_BYTES &&
    (candidate.recent.length > 0 || candidate.starred.length > 0)
  ) {
    const recentTail = candidate.recent[candidate.recent.length - 1];
    const starredTail = candidate.starred[candidate.starred.length - 1];
    const dropRecent =
      recentTail !== undefined &&
      (starredTail === undefined ||
        Date.parse(recentTail.cached_at) <= Date.parse(starredTail.cached_at));
    candidate = {
      ...candidate,
      recent: dropRecent ? candidate.recent.slice(0, -1) : candidate.recent,
      starred: dropRecent ? candidate.starred : candidate.starred.slice(0, -1),
    };
    text = JSON.stringify(candidate);
  }

  return text;
}

/**
 * Records a placed online result in `recent`: moves/inserts it to the front,
 * sets `cached_at` and `updated_at`, keeps the trimmed query as an alias and
 * trims to 20 entries. Library results and records without usable SMILES are
 * ignored (returned unchanged); inputs are never mutated.
 *
 * @param doc - current cache document.
 * @param result - placed search result candidate.
 * @param query - the query that retrieved the result, retained as an alias.
 * @param now - injected clock/timestamp for `cached_at`/`updated_at`.
 * @returns the updated cache document.
 */
export function updateSearchCacheRecent(
  doc: SearchCacheDocument,
  result: SearchCacheCandidate,
  query?: string,
  now: Date | string = new Date(),
): SearchCacheDocument {
  if (result.source !== "pubchem") return doc;
  if (typeof result.smiles !== "string" || result.smiles.trim().length === 0) return doc;

  const timestamp = timestampOf(now);
  const entry = sanitizeSearchCacheEntry({
    ...result,
    aliases: withQueryAlias(result.aliases, query),
    cached_at: timestamp,
  });
  if (entry === null) return doc;

  const current = normalizeDocument(doc);
  return {
    schema_version: SEARCH_CACHE_SCHEMA_VERSION,
    updated_at: timestamp,
    recent: [entry, ...current.recent.filter((item) => item.identity !== entry.identity)].slice(
      0,
      SEARCH_CACHE_MAX_RECENT,
    ),
    starred: current.starred,
  };
}

/**
 * Adds/updates a starred online result in `starred` (with the query alias and
 * `cached_at`), or removes only that identity from `starred` when unstarring.
 * `recent` is never modified; library results are ignored; inputs are never
 * mutated.
 *
 * @param doc - current cache document.
 * @param result - star/unstar result candidate.
 * @param starred - `true` to star, `false` to unstar.
 * @param query - the query that retrieved the result, retained as an alias.
 * @param now - injected clock/timestamp for `cached_at`/`updated_at`.
 * @returns the updated cache document.
 */
export function setSearchCacheStarred(
  doc: SearchCacheDocument,
  result: SearchCacheCandidate,
  starred: boolean,
  query?: string,
  now: Date | string = new Date(),
): SearchCacheDocument {
  if (result.source !== "pubchem") return doc;
  if (typeof result.smiles !== "string" || result.smiles.trim().length === 0) return doc;

  const timestamp = timestampOf(now);
  const current = normalizeDocument(doc);
  const identity = deriveSearchIdentity({
    source: result.source,
    id: result.id,
    inchikey: result.inchikey ?? null,
  });

  if (!starred) {
    return {
      schema_version: SEARCH_CACHE_SCHEMA_VERSION,
      updated_at: timestamp,
      recent: current.recent,
      starred: current.starred.filter((item) => item.identity !== identity),
    };
  }

  const entry = sanitizeSearchCacheEntry({
    ...result,
    aliases: withQueryAlias(result.aliases, query),
    cached_at: timestamp,
  });
  if (entry === null) return doc;

  return {
    schema_version: SEARCH_CACHE_SCHEMA_VERSION,
    updated_at: timestamp,
    recent: current.recent,
    starred: [entry, ...current.starred.filter((item) => item.identity !== entry.identity)].slice(
      0,
      SEARCH_CACHE_MAX_STARRED,
    ),
  };
}

/**
 * Returns whether the cache's `starred` list contains the given canonical
 * identity.
 *
 * @param cache - cache document to inspect.
 * @param identity - canonical identity (`inchikey:...` or `pubchem:<id>`).
 * @returns `true` when a starred entry has that identity.
 */
export function isSearchResultStarred(cache: SearchCacheDocument, identity: string): boolean {
  return cache.starred.some((entry) => entry.identity === identity);
}
