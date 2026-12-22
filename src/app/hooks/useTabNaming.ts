/**
 * Tab naming app hook (ADR 0020, `docs/planning/contracts.md` §5.2).
 *
 * Binds the pure debounced all-tab naming scheduler to the local Indigo
 * describe adapter, the shipped curated index, the bounded app-data naming
 * cache and the sidecar common-name client. Every open tab is named in the
 * background from its committed `ket` state; a saved-file/imported name or an
 * empty canvas resolves immediately. The hook never mutates tabs, never blocks
 * drawing/saving/switching and never throws on sidecar/network failure.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import {
  emptyNamingCache,
  lookupNamingCache,
  updateNamingCache,
  type NamingCacheDocument,
} from "../../core/namingCache";
import { createNamingScheduler, type NamingScheduler } from "../../core/namingScheduler";
import {
  UNTITLED_TAB_NAME,
  curatedCommonName,
  fileContextName,
  namingSaveAsSuggestion,
  resolveTabNaming,
  type ResolvedTabNaming,
} from "../../core/tabNaming";
import { isEmptyCanvasKet, type TabState } from "../../core/tabs";
import { describeKet } from "../../services/namingDescribe";
import { lookupCommonName } from "../../services/namingClient";
import { loadNamingCache, saveNamingCache } from "../../services/namingCacheStore";

/** Shell inputs the naming hook reads. */
export interface UseTabNamingOptions {
  /** Every open tab from the committed tab set (all tabs are named). */
  tabs: readonly TabState[];
  /** Resolved sidecar base (`http://127.0.0.1:<port>/v2/`), or `null`. */
  apiBase: string | null;
}

/** Naming state and helpers consumed by the tab strip and Save As flow. */
export interface TabNamingController {
  /** Latest resolved automatic/file naming per tab id. */
  namingByTabId: Readonly<Record<string, ResolvedTabNaming>>;
  /**
   * Resolves the visible naming for one tab immediately, applying saved-file
   * and empty-canvas precedence even before the background effect runs.
   */
  namingForTab: (tab: TabState) => ResolvedTabNaming;
  /** Builds the editable Save As `.ket` filename suggestion for one tab. */
  suggestedSaveAsName: (tab: TabState) => string;
}

/**
 * Binds background automatic naming for every open tab and exposes the latest
 * resolved name/layer plus Save As suggestion helpers.
 *
 * @param options - all open tabs and the resolved sidecar base.
 * @returns naming state keyed by tab id and immediate resolution helpers.
 */
export function useTabNaming({ tabs, apiBase }: UseTabNamingOptions): TabNamingController {
  const [namingByTabId, setNamingByTabIdState] = useState<Record<string, ResolvedTabNaming>>({});
  const apiBaseRef = useRef<string | null>(apiBase);
  const lastApiBaseRef = useRef<string | null>(apiBase);
  const schedulerRef = useRef<NamingScheduler | null>(null);

  useEffect(() => {
    let cacheDoc: NamingCacheDocument | null = null;
    let cacheLoad: Promise<NamingCacheDocument> | null = null;

    const ensureCache = (): Promise<NamingCacheDocument> => {
      if (cacheLoad === null) {
        cacheLoad = loadNamingCache()
          .then((doc) => {
            cacheDoc = doc;
            return doc;
          })
          .catch(() => {
            const empty = emptyNamingCache(new Date(0));
            cacheDoc = empty;
            return empty;
          });
      }
      return cacheLoad;
    };

    const scheduler = createNamingScheduler({
      describe: (ket) => describeKet({ apiBase: apiBaseRef.current, ket }),
      curatedName: (identity) => curatedCommonName(identity),
      lookupCache: async (identity) => {
        await ensureCache();
        return lookupNamingCache(cacheDoc ?? emptyNamingCache(new Date(0)), identity);
      },
      lookupOnline: (identity) => lookupCommonName({ apiBase: apiBaseRef.current, identity }),
      onTabNaming: (tabId, naming) => {
        setNamingByTabIdState((previous) => ({
          ...previous,
          [tabId]: naming,
        }));
      },
      onCacheWrite: (identity, name) => {
        const current = cacheDoc ?? emptyNamingCache(new Date(0));
        const next = updateNamingCache(current, identity, name, new Date());
        cacheDoc = next;
        void saveNamingCache(next).catch(() => {
          // Cache persistence is non-fatal; the in-memory session cache remains usable.
        });
      },
    });
    schedulerRef.current = scheduler;

    return () => {
      scheduler.dispose();
      schedulerRef.current = null;
    };
  }, []);

  useEffect(() => {
    apiBaseRef.current = apiBase;
    const apiBaseChanged = lastApiBaseRef.current !== apiBase;
    lastApiBaseRef.current = apiBase;
    schedulerRef.current?.sync(tabs, apiBaseChanged ? { force: true } : undefined);
  }, [tabs, apiBase]);

  const namingForTab = useCallback(
    (tab: TabState): ResolvedTabNaming => {
      const file = fileContextName(tab);
      if (file !== null) return { name: file, layer: "file" };
      if (isEmptyCanvasKet(tab.ket)) return { name: UNTITLED_TAB_NAME, layer: "untitled" };

      const stored = namingByTabId[tab.id];
      if (stored !== undefined) return stored;

      return resolveTabNaming({
        path: tab.path,
        name: tab.name,
        emptyCanvas: false,
      });
    },
    [namingByTabId],
  );

  const suggestedSaveAsName = useCallback(
    (tab: TabState): string => namingSaveAsSuggestion(namingForTab(tab).name),
    [namingForTab],
  );

  return {
    namingByTabId,
    namingForTab,
    suggestedSaveAsName,
  };
}
