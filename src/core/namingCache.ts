/**
 * Local tab-naming cache schema, bounds and positive/negative lookup helpers
 * (ADR 0020, `docs/planning/contracts.md` §5.2.3).
 *
 * Pure module: it models the app-owned schema-version-1 JSON stored at
 * `<appDataDir>/naming-cache.json`, validates/parses/bounds it, and applies
 * positive/negative result updates without touching the filesystem. Entries
 * are newest first, unique by exact structure identity and capped at 200;
 * serialized output stays within 262,144 UTF-8 bytes. A missing, malformed,
 * wrong-schema or oversized document always degrades to an empty cache.
 * Timeout/offline/rate-limit/upstream failures are never passed here as
 * negative results; only a completed `200 name: null` response is cached.
 */

import {
  TAB_NAMING_IDENTITY_MAX_CHARS,
  TAB_NAMING_NAME_MAX_CHARS,
  normalizeStructureIdentity,
  type NamingCacheLookup,
} from "./tabNaming";

export {
  TAB_NAMING_IDENTITY_MAX_CHARS,
  TAB_NAMING_NAME_MAX_CHARS,
  type NamingCacheLookup,
} from "./tabNaming";

/** Schema version of `<appDataDir>/naming-cache.json`. */
export const TAB_NAMING_CACHE_SCHEMA_VERSION = 1 as const;

/** File name of the app-data naming cache under `<appDataDir>`. */
export const TAB_NAMING_CACHE_FILE_NAME = "naming-cache.json";

/** Maximum naming-cache entries retained (newest first). */
export const TAB_NAMING_CACHE_MAX_ENTRIES = 200;

/** Maximum serialized naming-cache file size in UTF-8 bytes. */
export const TAB_NAMING_CACHE_MAX_BYTES = 262144;

/** One schema-1 naming-cache entry. */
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
  /** Contract schema version: always `1`. */
  schema_version: typeof TAB_NAMING_CACHE_SCHEMA_VERSION;
  /** ISO-8601 UTC last-write timestamp. */
  updated_at: string;
  /** Newest-first entries unique by identity (at most 200). */
  entries: NamingCacheEntry[];
}

const EPOCH_TIMESTAMP = new Date(0).toISOString();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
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

function sanitizeValueName(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  return trimmed.length > TAB_NAMING_NAME_MAX_CHARS
    ? trimmed.slice(0, TAB_NAMING_NAME_MAX_CHARS)
    : trimmed;
}

function sanitizeEntry(raw: unknown): NamingCacheEntry | null {
  if (!isRecord(raw)) return null;
  const identity = normalizeStructureIdentity(raw.identity);
  if (identity === null || identity.length > TAB_NAMING_IDENTITY_MAX_CHARS) return null;
  const cachedAt = validTimestamp(raw.cached_at);
  if (cachedAt === null) return null;
  const name = sanitizeValueName(raw.name);
  if (name === undefined) return null;
  return { identity, name, cached_at: cachedAt };
}

function normalizeEntries(value: unknown, limit: number): NamingCacheEntry[] {
  if (!Array.isArray(value)) return [];
  const byIdentity = new Map<string, NamingCacheEntry>();
  for (const item of value) {
    const entry = sanitizeEntry(item);
    if (entry === null) continue;
    const existing = byIdentity.get(entry.identity);
    if (existing === undefined) {
      byIdentity.set(entry.identity, entry);
      continue;
    }
    if (Date.parse(entry.cached_at) > Date.parse(existing.cached_at)) {
      byIdentity.set(entry.identity, entry);
    }
  }
  const entries = Array.from(byIdentity.values());
  entries.sort((left, right) => Date.parse(right.cached_at) - Date.parse(left.cached_at));
  return entries.slice(0, limit);
}

function normalizeDocument(doc: NamingCacheDocument): NamingCacheDocument {
  const updatedAt = validTimestamp(doc.updated_at) ?? EPOCH_TIMESTAMP;
  return {
    schema_version: TAB_NAMING_CACHE_SCHEMA_VERSION,
    updated_at: updatedAt,
    entries: normalizeEntries(doc.entries, TAB_NAMING_CACHE_MAX_ENTRIES),
  };
}

/**
 * Builds an empty schema-version-1 cache document with the supplied write time.
 *
 * @param now - injected clock/timestamp; defaults to the current time.
 * @returns `{ schema_version: 1, updated_at, entries: [] }`.
 */
export function emptyNamingCache(now: Date | string = new Date()): NamingCacheDocument {
  return {
    schema_version: TAB_NAMING_CACHE_SCHEMA_VERSION,
    updated_at: timestampOf(now),
    entries: [],
  };
}

/**
 * Parses and validates raw cache JSON. Missing, empty, malformed, wrong-schema,
 * oversized or structurally invalid documents yield an empty schema-1 cache.
 * Malformed entries are dropped, duplicates are resolved to the newest entry,
 * entries are sorted newest first and capped at 200.
 *
 * @param raw - raw file text, or `null`/`undefined` when absent.
 * @returns a valid schema-version-1 cache document.
 */
export function parseNamingCache(raw: string | null | undefined): NamingCacheDocument {
  const fallback = (): NamingCacheDocument => emptyNamingCache(new Date(0));
  if (typeof raw !== "string" || raw.trim().length === 0) return fallback();
  if (utf8ByteLength(raw) > TAB_NAMING_CACHE_MAX_BYTES) return fallback();

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return fallback();
  }

  if (!isRecord(parsed)) return fallback();
  if (parsed.schema_version !== TAB_NAMING_CACHE_SCHEMA_VERSION) return fallback();
  const updatedAt = validTimestamp(parsed.updated_at);
  if (updatedAt === null) return fallback();
  if (!Array.isArray(parsed.entries)) return fallback();

  return {
    schema_version: TAB_NAMING_CACHE_SCHEMA_VERSION,
    updated_at: updatedAt,
    entries: normalizeEntries(parsed.entries, TAB_NAMING_CACHE_MAX_ENTRIES),
  };
}

/**
 * Serializes a cache document after applying schema validation, identity
 * dedupe, newest-first ordering, the 200-entry cap and the 262,144-byte file
 * bound. Oldest entries are evicted until the UTF-8 JSON fits.
 *
 * @param doc - cache document to serialize.
 * @returns bounded UTF-8 JSON text ready for the app-data file.
 */
export function serializeNamingCache(doc: NamingCacheDocument): string {
  let candidate = normalizeDocument(doc);
  let text = JSON.stringify(candidate);

  while (utf8ByteLength(text) > TAB_NAMING_CACHE_MAX_BYTES && candidate.entries.length > 0) {
    candidate = { ...candidate, entries: candidate.entries.slice(0, -1) };
    text = JSON.stringify(candidate);
  }

  return text;
}

/**
 * Looks up one exact structure identity in the cache: `positive` with a
 * non-empty name, `negative` for a completed no-match entry, or `miss`.
 *
 * @param doc - current schema-1 cache document.
 * @param identity - candidate `smiles:<canonical SMILES>` identity.
 * @returns the cache lookup state for that identity.
 */
export function lookupNamingCache(doc: NamingCacheDocument, identity: string): NamingCacheLookup {
  const normalized = normalizeStructureIdentity(identity);
  if (normalized === null) return { state: "miss" };
  const entry = doc.entries.find((item) => item.identity === normalized);
  if (entry === undefined) return { state: "miss" };
  return entry.name === null ? { state: "negative" } : { state: "positive", name: entry.name };
}

/**
 * Records a completed lookup result (a positive common name or `null` for a
 * completed no-match) newest first, replacing any previous entry for the same
 * identity, bounded to 200 entries. Invalid identities/blank names leave the
 * normalized cache unchanged; inputs are never mutated. Transient failures must
 * never be passed here.
 *
 * @param doc - current cache document.
 * @param identity - exact structure identity the lookup was for.
 * @param name - normalized common name, or `null` for a completed no-match.
 * @param now - injected clock/timestamp for `cached_at`/`updated_at`.
 * @returns the updated cache document.
 */
export function updateNamingCache(
  doc: NamingCacheDocument,
  identity: string,
  name: string | null,
  now: Date | string = new Date(),
): NamingCacheDocument {
  const current = normalizeDocument(doc);
  const normalizedIdentity = normalizeStructureIdentity(identity);
  if (normalizedIdentity === null) return current;

  const normalizedName = sanitizeValueName(name);
  if (normalizedName === undefined) return current;

  const timestamp = timestampOf(now);
  const entry: NamingCacheEntry = {
    identity: normalizedIdentity,
    name: normalizedName,
    cached_at: timestamp,
  };

  return {
    schema_version: TAB_NAMING_CACHE_SCHEMA_VERSION,
    updated_at: timestamp,
    entries: normalizeEntries([entry, ...current.entries], TAB_NAMING_CACHE_MAX_ENTRIES),
  };
}
