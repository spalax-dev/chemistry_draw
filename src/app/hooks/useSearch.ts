/**
 * Search state and actions for the application shell (ADR 0019,
 * `docs/planning/contracts.md` §5.1).
 *
 * Binds React state around the pure local-first orchestrator, the sidecar
 * search client, the bounded app-data cache store and the first-use notice
 * state. It exposes lookup results, non-blocking errors, cache/star/clear and
 * placement-recording actions for the presentational Search dialog; it owns no
 * UI, dialog chrome or canvas-placement logic.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import type { LibraryTemplate } from "../../core/templateLibrary";
import { SEARCH_FIRST_USE_NOTICE, SEARCH_PERSISTENT_DISCLOSURE } from "../../core/searchDisclosure";
import {
  normalizeSearchQuery,
  searchErrorFor,
  searchLocalFirst,
  type SearchError,
  type SearchResult,
  type SearchStage,
} from "../../core/search";
import {
  clearSearchCache,
  emptySearchCache,
  setSearchCacheStarred,
  updateSearchCacheRecent,
  type SearchCacheDocument,
} from "../../core/searchCache";
import { searchPubChem } from "../../services/searchClient";
import { loadSearchCache, saveSearchCache } from "../../services/searchCacheStore";
import { dismissSearchNotice, isSearchNoticeSeen } from "../../services/searchDisclosure";
import { loadLibraryTemplates } from "../../services/structureLibrary";

/** Shell inputs the search hook reads. */
export interface UseSearchOptions {
  /** Resolved sidecar base (`http://127.0.0.1:<port>/v2/`), or `null`. */
  apiBase: string | null;
  /** Local Structure Library templates, or `null` while still loading. */
  templates: readonly LibraryTemplate[] | null;
  /**
   * Whether the Search dialog is open. State stays mounted with the shell; the
   * cache is read lazily for a non-empty query so opening with an empty query
   * performs no cache read or network call.
   */
  open?: boolean;
}

/** Search state and actions consumed by the Search dialog and shell. */
export interface SearchController {
  /** Trimmed query of the currently displayed results. */
  query: string;
  /** Usable results from the winning local-first stage (at most 10). */
  results: SearchResult[];
  /** Winning stage: empty, library, cache or pubchem. */
  stage: SearchStage;
  /** True while a local cache read or remote fallback is in flight. */
  loading: boolean;
  /** Normalized non-blocking error for the alert banner, or `null`. */
  error: SearchError | null;
  /** Current recent/starred cache document. */
  cache: SearchCacheDocument;
  /** Whether the first-use notice was acknowledged in this or an earlier session. */
  noticeSeen: boolean;
  /** Always-visible local-first/query-only privacy disclosure text. */
  disclosure: string;
  /** Non-blocking first-use notice copy. */
  firstUseNotice: typeof SEARCH_FIRST_USE_NOTICE;
  /** Runs the local-first search for a query; empty input clears results. */
  search: (rawQuery: string) => Promise<void>;
  /** Clears the query/results/error and ignores any in-flight search result. */
  clearSearch: () => void;
  /** Dismisses and persists the first-use notice acknowledgement. */
  dismissNotice: () => void;
  /** Stars or unstars an online/cached result and persists the cache. */
  toggleStar: (result: SearchResult) => Promise<void>;
  /**
   * Records a placed PubChem result in the recent cache with the query alias.
   *
   * @param result - placed online/cached result.
   * @param query - query that retrieved it; defaults to the current query.
   */
  recordPlacement: (result: SearchResult, query?: string) => Promise<void>;
  /** Clears both cache lists, persists the empty schema and drops cached hits. */
  clearCache: () => Promise<void>;
}

function syncResultCacheFlags(
  results: readonly SearchResult[],
  cache: SearchCacheDocument,
): SearchResult[] {
  return results.map((result) => {
    if (result.source !== "pubchem") return result;
    const starred = cache.starred.some((entry) => entry.identity === result.identity);
    const inRecent = cache.recent.some((entry) => entry.identity === result.identity);
    if (result.cached) {
      if (starred) return { ...result, starred: true, cache_bucket: "starred" };
      if (inRecent) return { ...result, starred: false, cache_bucket: "recent" };
      return { ...result, starred: false };
    }
    return { ...result, starred };
  });
}

/**
 * Binds the shell's local-first molecule search state.
 *
 * @param options - sidecar base, current library templates and dialog-open flag.
 * @returns search/cache/notice state and actions for the Search dialog.
 */
export function useSearch({ apiBase, templates }: UseSearchOptions): SearchController {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [stage, setStage] = useState<SearchStage>("empty");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<SearchError | null>(null);
  const [cache, setCacheState] = useState<SearchCacheDocument>(() => emptySearchCache(new Date(0)));
  const [noticeSeen, setNoticeSeen] = useState<boolean>(() => isSearchNoticeSeen());

  const cacheRef = useRef<SearchCacheDocument>(cache);
  const templatesRef = useRef<readonly LibraryTemplate[] | null>(templates);
  const apiBaseRef = useRef<string | null>(apiBase);
  const queryRef = useRef("");
  const stageRef = useRef<SearchStage>("empty");
  const requestIdRef = useRef(0);

  const setCache = useCallback((doc: SearchCacheDocument) => {
    cacheRef.current = doc;
    setCacheState(doc);
  }, []);

  useEffect(() => {
    templatesRef.current = templates;
  }, [templates]);

  useEffect(() => {
    apiBaseRef.current = apiBase;
  }, [apiBase]);

  const search = useCallback(
    async (rawQuery: string): Promise<void> => {
      const trimmed = normalizeSearchQuery(rawQuery);
      queryRef.current = trimmed;
      setQuery(trimmed);
      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      setError(null);

      if (trimmed.length === 0) {
        stageRef.current = "empty";
        setStage("empty");
        setResults([]);
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        let library = templatesRef.current;
        if (library === null) {
          // The deferred library build may still be in flight when a local
          // query arrives; awaiting the shared promise keeps local hits ahead
          // of the cache/PubChem fallback.
          library = await loadLibraryTemplates();
          templatesRef.current = library;
          if (requestIdRef.current !== requestId) return;
        }
        const outcome = await searchLocalFirst(trimmed, {
          library: library ?? [],
          loadCache: async () => {
            const doc = await loadSearchCache();
            if (requestIdRef.current === requestId) setCache(doc);
            else cacheRef.current = doc;
            return doc;
          },
          searchRemote: (remoteQuery) =>
            searchPubChem({ apiBase: apiBaseRef.current, query: remoteQuery }),
        });
        if (requestIdRef.current !== requestId) return;
        stageRef.current = outcome.stage;
        setStage(outcome.stage);
        setResults(outcome.results);
        setError(outcome.error);
      } catch {
        if (requestIdRef.current !== requestId) return;
        stageRef.current = "pubchem";
        setStage("pubchem");
        setResults([]);
        setError(searchErrorFor("unavailable"));
      } finally {
        if (requestIdRef.current === requestId) setLoading(false);
      }
    },
    [setCache],
  );

  const clearSearch = useCallback(() => {
    // cancel any in-flight search response by advancing the request id.
    requestIdRef.current += 1;
    queryRef.current = "";
    setQuery("");
    stageRef.current = "empty";
    setStage("empty");
    setResults([]);
    setError(null);
    setLoading(false);
  }, []);

  const dismissNotice = useCallback(() => {
    dismissSearchNotice();
    setNoticeSeen(true);
  }, []);

  const toggleStar = useCallback(
    async (result: SearchResult): Promise<void> => {
      if (result.source !== "pubchem") return;
      const current = cacheRef.current;
      const currentlyStarred =
        result.starred || current.starred.some((entry) => entry.identity === result.identity);
      const next = setSearchCacheStarred(
        current,
        result,
        !currentlyStarred,
        queryRef.current,
        new Date(),
      );
      setCache(next);
      setResults((list) => syncResultCacheFlags(list, next));
      await saveSearchCache(next);
    },
    [setCache],
  );

  const recordPlacement = useCallback(
    async (result: SearchResult, query?: string): Promise<void> => {
      if (result.source !== "pubchem") return;
      const alias = query ?? queryRef.current;
      const next = updateSearchCacheRecent(cacheRef.current, result, alias, new Date());
      setCache(next);
      setResults((list) => syncResultCacheFlags(list, next));
      await saveSearchCache(next);
    },
    [setCache],
  );

  const clearCache = useCallback(async (): Promise<void> => {
    const next = clearSearchCache(new Date());
    setCache(next);
    if (stageRef.current === "cache") {
      stageRef.current = "empty";
      setStage("empty");
      setResults([]);
    } else {
      setResults((list) => syncResultCacheFlags(list, next));
    }
    await saveSearchCache(next);
  }, [setCache]);

  return {
    query,
    results,
    stage,
    loading,
    error,
    cache,
    noticeSeen,
    disclosure: SEARCH_PERSISTENT_DISCLOSURE,
    firstUseNotice: SEARCH_FIRST_USE_NOTICE,
    search,
    clearSearch,
    dismissNotice,
    toggleStar,
    recordPlacement,
    clearCache,
  };
}
