/**
 * Pure debounced all-tab naming scheduler and per-identity lookup dedupe
 * (ADR 0020, `docs/planning/contracts.md` §5.2.4).
 *
 * Every open tab is named in the background from its committed `ket` state,
 * not only the active tab. Saved-file/empty transitions resolve immediately;
 * automatic naming waits 500 ms per changed tab, extracts local Indigo data
 * through the injected describe callback, then resolves the curated index,
 * naming cache, local descriptor and deduped online lookup. Stale results are
 * ignored by revision, failures retain any previous automatic name/descriptor,
 * and the scheduler never mutates the supplied tab objects. It imports no
 * React, Tauri, DOM storage or network code.
 */

import {
  TAB_NAMING_DEBOUNCE_MS,
  UNTITLED_TAB_NAME,
  describeNamingStructure,
  fileContextName,
  namingErrorFor,
  resolveTabNaming,
  type NamingCacheLookup,
  type NamingClientResult,
  type NamingStructureInput,
  type ResolvedTabNaming,
} from "./tabNaming";
import { isEmptyCanvasKet } from "./tabs";

/** Minimal committed tab state the scheduler names. */
export interface NamingSchedulerTab {
  /** Stable tab identifier. */
  id: string;
  /** Saved/opened `.ket` path, or `null` when never saved. */
  path: string | null;
  /** Imported source file base name, or `null` when unnamed. */
  name: string | null;
  /** Last committed `.ket` text. */
  ket: string;
}

/** Injectable seams for {@link createNamingScheduler}. */
export interface NamingSchedulerDeps {
  /** Extracts canonical SMILES + gross formula through the local Indigo adapter. */
  describe: (ket: string) => Promise<NamingStructureInput | null>;
  /** Exact curated local common-name lookup for one structure identity. */
  curatedName: (identity: string) => string | null;
  /** Reads the naming cache for one exact structure identity. */
  lookupCache: (identity: string) => NamingCacheLookup | Promise<NamingCacheLookup>;
  /** Performs the sidecar online common-name lookup for one identity. */
  lookupOnline: (identity: string) => Promise<NamingClientResult>;
  /** Receives each resolved tab name/layer update. */
  onTabNaming: (tabId: string, naming: ResolvedTabNaming) => void;
  /**
   * Receives completed successful lookup results (positive name or `null`
   * no-match) exactly once per identity so the caller can persist the cache.
   * Transient failures are never reported here.
   */
  onCacheWrite?: (identity: string, name: string | null) => void;
  /** Debounce in milliseconds; defaults to {@link TAB_NAMING_DEBOUNCE_MS}. */
  debounceMs?: number;
  /** Injectable timer registration for tests; defaults to `setTimeout`. */
  setTimeout?: (callback: () => void, ms: number) => unknown;
  /** Injectable timer cancellation for tests; defaults to `clearTimeout`. */
  clearTimeout?: (handle: unknown) => void;
}

/** Options for one {@link NamingScheduler.sync} call. */
export interface NamingSchedulerSyncOptions {
  /** Re-schedule every tab even when its committed state is unchanged. */
  force?: boolean;
}

/** Debounced all-tab naming scheduler. */
export interface NamingScheduler {
  /**
   * Reconciles the scheduler with the current open tabs, scheduling only the
   * new/changed tabs (or all tabs with `force`) and cancelling removed ones.
   */
  sync(tabs: readonly NamingSchedulerTab[], options?: NamingSchedulerSyncOptions): void;
  /** Cancels all timers and ignores any in-flight results. */
  dispose(): void;
}

interface TabRecord {
  snapshot: NamingSchedulerTab;
  revision: number;
  timer: unknown | null;
  previousAutomatic: ResolvedTabNaming | null;
}

function copySnapshot(tab: NamingSchedulerTab): NamingSchedulerTab {
  return { id: tab.id, path: tab.path, name: tab.name, ket: tab.ket };
}

function isAutomaticLayer(layer: ResolvedTabNaming["layer"]): boolean {
  return layer === "curated" || layer === "cached" || layer === "online" || layer === "descriptor";
}

/**
 * Creates a debounced naming scheduler with injectable I/O seams. The
 * scheduler owns only timer/revision/dedupe state and never mutates tab state,
 * never creates or closes tabs and never throws into the caller.
 *
 * @param deps - describe/curated/cache/online seams and update callbacks.
 * @returns the scheduler operations.
 */
export function createNamingScheduler(deps: NamingSchedulerDeps): NamingScheduler {
  const debounceMs = deps.debounceMs ?? TAB_NAMING_DEBOUNCE_MS;
  const setTimer =
    deps.setTimeout ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  const clearTimer =
    deps.clearTimeout ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  const tabs = new Map<string, TabRecord>();
  const pendingOnline = new Map<string, Promise<NamingClientResult>>();
  const sessionOutcomes = new Map<string, string | null>();
  let disposed = false;

  const clearRecordTimer = (record: TabRecord): void => {
    if (record.timer !== null) {
      clearTimer(record.timer);
      record.timer = null;
    }
  };

  const isCurrent = (tabId: string, revision: number): boolean => {
    if (disposed) return false;
    const record = tabs.get(tabId);
    return record !== undefined && record.revision === revision;
  };

  const emit = (record: TabRecord, resolved: ResolvedTabNaming): void => {
    record.previousAutomatic = isAutomaticLayer(resolved.layer) ? resolved : null;
    try {
      deps.onTabNaming(record.snapshot.id, resolved);
    } catch {
      // A presentation callback failure never blocks background naming.
    }
  };

  const requestOnline = (identity: string): Promise<NamingClientResult> => {
    const existing = pendingOnline.get(identity);
    if (existing !== undefined) return existing;

    const request = (async (): Promise<NamingClientResult> => {
      let result: NamingClientResult;
      try {
        result = await deps.lookupOnline(identity);
      } catch {
        result = { ok: false, error: namingErrorFor("unavailable") };
      }
      if (result.ok) {
        sessionOutcomes.set(identity, result.name);
        try {
          deps.onCacheWrite?.(identity, result.name);
        } catch {
          // Cache persistence is non-fatal and never blocks naming.
        }
      }
      return result;
    })();

    pendingOnline.set(identity, request);
    const cleanup = (): void => {
      if (pendingOnline.get(identity) === request) pendingOnline.delete(identity);
    };
    void request.then(cleanup, cleanup);
    return request;
  };

  const runLocal = async (
    tabId: string,
    revision: number,
    snapshot: NamingSchedulerTab,
  ): Promise<void> => {
    if (!isCurrent(tabId, revision)) return;

    let input: NamingStructureInput | null = null;
    try {
      input = await deps.describe(snapshot.ket);
    } catch {
      // Keep the null input so extraction failure falls back safely.
    }
    if (!isCurrent(tabId, revision)) return;

    const described = input === null ? null : describeNamingStructure(input);
    if (described === null) {
      const record = tabs.get(tabId);
      if (record === undefined) return;
      if (record.previousAutomatic !== null) return;
      emit(record, { name: UNTITLED_TAB_NAME, layer: "untitled" });
      return;
    }

    let curated: string | null = null;
    try {
      curated = deps.curatedName(described.identity);
    } catch {
      // A curated-index failure behaves like a miss.
    }
    if (!isCurrent(tabId, revision)) return;
    if (curated !== null && curated.trim().length > 0) {
      const record = tabs.get(tabId);
      if (record === undefined) return;
      emit(record, { name: curated.trim(), layer: "curated" });
      return;
    }

    let cacheLookup: NamingCacheLookup = { state: "miss" };
    try {
      cacheLookup = await deps.lookupCache(described.identity);
    } catch {
      // A cache read failure behaves like a miss and does not block naming.
    }
    if (!isCurrent(tabId, revision)) return;
    const record = tabs.get(tabId);
    if (record === undefined) return;

    if (cacheLookup.state === "positive") {
      emit(record, { name: cacheLookup.name, layer: "cached" });
      return;
    }

    emit(record, { name: described.descriptor, layer: "descriptor" });
    if (cacheLookup.state === "negative") return;

    const completed = sessionOutcomes.get(described.identity);
    if (completed !== undefined) {
      if (completed !== null && isCurrent(tabId, revision)) {
        const currentRecord = tabs.get(tabId);
        if (currentRecord !== undefined) {
          emit(currentRecord, { name: completed, layer: "online" });
        }
      }
      return;
    }

    const result = await requestOnline(described.identity);
    if (!isCurrent(tabId, revision)) return;
    if (!result.ok || result.name === null) return;
    const currentRecord = tabs.get(tabId);
    if (currentRecord === undefined) return;
    emit(currentRecord, { name: result.name, layer: "online" });
  };

  const schedule = (record: TabRecord): void => {
    const { snapshot } = record;
    const emptyCanvas = isEmptyCanvasKet(snapshot.ket);
    if (fileContextName(snapshot) !== null || emptyCanvas) {
      const resolved = resolveTabNaming({
        path: snapshot.path,
        name: snapshot.name,
        emptyCanvas,
      });
      emit(record, resolved);
      return;
    }

    const revision = record.revision;
    record.timer = setTimer(() => {
      const current = tabs.get(snapshot.id);
      if (current === undefined || current.revision !== revision) return;
      current.timer = null;
      void runLocal(snapshot.id, revision, current.snapshot).catch(() => {
        // Background naming is non-fatal.
      });
    }, debounceMs);
  };

  return {
    sync(tabList: readonly NamingSchedulerTab[], options: NamingSchedulerSyncOptions = {}): void {
      if (disposed) return;

      const presentIds = new Set(tabList.map((tab) => tab.id));
      for (const [id, record] of tabs) {
        if (presentIds.has(id)) continue;
        clearRecordTimer(record);
        record.revision += 1;
        tabs.delete(id);
      }

      for (const tab of tabList) {
        const existing = tabs.get(tab.id);
        const changed =
          existing === undefined ||
          options.force === true ||
          existing.snapshot.ket !== tab.ket ||
          existing.snapshot.path !== tab.path ||
          existing.snapshot.name !== tab.name;
        if (!changed) continue;

        if (existing !== undefined) clearRecordTimer(existing);
        const record: TabRecord = {
          snapshot: copySnapshot(tab),
          revision: (existing?.revision ?? 0) + 1,
          timer: null,
          previousAutomatic: existing?.previousAutomatic ?? null,
        };
        tabs.set(tab.id, record);
        schedule(record);
      }
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const [id, record] of tabs) {
        clearRecordTimer(record);
        record.revision += 1;
        tabs.delete(id);
      }
      pendingOnline.clear();
      sessionOutcomes.clear();
    },
  };
}
