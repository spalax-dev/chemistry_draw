/**
 * Tauri app-data adapter for the bounded search cache (ADR 0019,
 * `docs/planning/contracts.md` §5.1.2).
 *
 * Stores `<appDataDir>/search-cache.json` (schema version 1) under
 * `dev.spalax.zuro` through the existing `$APPDATA/**` fs scope. Writes go to
 * `<file>.tmp` and are renamed over the previous file; missing, malformed,
 * oversized or unreadable files degrade to an empty cache. Any write failure is
 * non-fatal and keeps the document in memory for the session. Outside Tauri the
 * same in-memory session cache is used and no filesystem call is made.
 */

import { isTauri } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";
import { mkdir, readTextFile, remove, rename, writeTextFile } from "@tauri-apps/plugin-fs";

import {
  SEARCH_CACHE_FILE_NAME,
  clearSearchCache as clearSearchCacheDocument,
  emptySearchCache,
  parseSearchCache,
  serializeSearchCache,
  type SearchCacheDocument,
} from "../core/searchCache";

/** Injectable Tauri/path/fs/clock seams used by {@link createSearchCacheStore}. */
export interface SearchCacheStoreDeps {
  /** Whether the app runs inside Tauri (desktop filesystem available). */
  isTauri: () => boolean;
  /** Resolves the `dev.spalax.zuro` app-data directory. */
  appDataDir: () => Promise<string>;
  /** Joins path segments. */
  join: (...parts: string[]) => Promise<string>;
  /** Reads UTF-8 text at a path; missing files reject. */
  readTextFile: (path: string) => Promise<string>;
  /** Writes UTF-8 text to a path. */
  writeTextFile: (path: string, contents: string) => Promise<void>;
  /** Atomically renames the temporary file over the cache path. */
  rename: (from: string, to: string) => Promise<void>;
  /** Creates the app-data directory when needed. */
  mkdir: (path: string) => Promise<void>;
  /** Removes a stale temporary file on failure (best effort). */
  remove: (path: string) => Promise<void>;
  /** Injected clock for `updated_at`/`cached_at` writes. */
  now: () => Date | string;
  /** Scrubbed warning sink for a failed write (never given cache content). */
  warn: (message: string) => void;
}

/** Persistent search-cache adapter operations. */
export interface SearchCacheStore {
  /** Loads the cache; any missing/invalid/unreadable file yields an empty cache. */
  load(): Promise<SearchCacheDocument>;
  /** Persists a bounded schema-1 cache atomically; failures are non-fatal. */
  save(doc: SearchCacheDocument): Promise<void>;
  /** Persists and returns the empty schema-1 cache document. */
  clear(): Promise<SearchCacheDocument>;
}

function defaultDeps(): SearchCacheStoreDeps {
  return {
    isTauri,
    appDataDir,
    join: (...parts) => join(...parts),
    readTextFile: (path) => readTextFile(path),
    writeTextFile: (path, contents) => writeTextFile(path, contents),
    rename: (from, to) => rename(from, to),
    mkdir: (path) => mkdir(path, { recursive: true }),
    remove: (path) => remove(path),
    now: () => new Date(),
    warn: (message) => console.warn(message),
  };
}

function cloneDocument(doc: SearchCacheDocument): SearchCacheDocument {
  return structuredClone(doc);
}

/**
 * Creates a search-cache store with injectable boundary seams. The store keeps
 * one in-memory session document as the fallback whenever the filesystem is
 * unavailable or a write fails.
 *
 * @param overrides - partial replacement of the production Tauri/clock seams.
 * @returns the cache store operations.
 */
export function createSearchCacheStore(
  overrides: Partial<SearchCacheStoreDeps> = {},
): SearchCacheStore {
  const deps = { ...defaultDeps(), ...overrides };
  let fallback: SearchCacheDocument | null = null;
  let sessionOnly = false;

  const paths = async (): Promise<{ directory: string; file: string; temp: string }> => {
    const directory = await deps.appDataDir();
    const file = await deps.join(directory, SEARCH_CACHE_FILE_NAME);
    return { directory, file, temp: `${file}.tmp` };
  };

  const emptyFallback = (): SearchCacheDocument => emptySearchCache(new Date(0));

  const load = async (): Promise<SearchCacheDocument> => {
    if (sessionOnly || !deps.isTauri()) {
      if (fallback === null) fallback = emptyFallback();
      return cloneDocument(fallback);
    }

    try {
      const cachePaths = await paths();
      const parsed = parseSearchCache(await deps.readTextFile(cachePaths.file));
      fallback = parsed;
      return cloneDocument(parsed);
    } catch {
      fallback = emptyFallback();
      return cloneDocument(fallback);
    }
  };

  const save = async (doc: SearchCacheDocument): Promise<void> => {
    const text = serializeSearchCache(doc);
    const persisted = parseSearchCache(text);
    fallback = persisted;

    if (!deps.isTauri()) {
      sessionOnly = true;
      return;
    }

    let cachePaths: { directory: string; file: string; temp: string } | null = null;
    try {
      cachePaths = await paths();
      await deps.mkdir(cachePaths.directory);
      await deps.writeTextFile(cachePaths.temp, text);
      await deps.rename(cachePaths.temp, cachePaths.file);
      sessionOnly = false;
    } catch {
      sessionOnly = true;
      deps.warn("[zuro] could not write the search cache; keeping it in memory for this session.");
      if (cachePaths !== null) {
        try {
          await deps.remove(cachePaths.temp);
        } catch {
          // Best-effort cleanup of the partial temporary file.
        }
      }
    }
  };

  return {
    load,
    save,
    async clear(): Promise<SearchCacheDocument> {
      const cleared = clearSearchCacheDocument(deps.now());
      await save(cleared);
      return cloneDocument(fallback ?? cleared);
    },
  };
}

/** Production app-data store used by the application shell. */
export const searchCacheStore: SearchCacheStore = createSearchCacheStore();

/**
 * Loads the persisted search cache through the production store.
 *
 * @returns the schema-1 cache document, or an empty cache on any failure.
 */
export function loadSearchCache(): Promise<SearchCacheDocument> {
  return searchCacheStore.load();
}

/**
 * Persists a bounded search cache through the production store. Failures are
 * logged in a scrubbed form and kept in memory; the promise never rejects.
 *
 * @param doc - cache document to persist.
 */
export function saveSearchCache(doc: SearchCacheDocument): Promise<void> {
  return searchCacheStore.save(doc);
}

/**
 * Clears the persisted cache (empty schema-1 document) through the production
 * store.
 *
 * @returns the persisted empty cache document.
 */
export function clearSearchCacheFile(): Promise<SearchCacheDocument> {
  return searchCacheStore.clear();
}
