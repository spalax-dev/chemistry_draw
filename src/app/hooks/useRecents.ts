/**
 * Recent-document state for the application shell.
 *
 * It owns the remembered `.ket` paths, the ref the save/backstage commands read
 * synchronously, the Welcome Recent structures rows and their loading flag, the
 * persisting `updateRecent`, and the effect that stats and previews each recent
 * file through the mounted editor. It contains no domain decisions: the save
 * and backstage commands decide what becomes recent and which file to open;
 * this hook only stores, persists and previews those values.
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { CheckTypes, Ketcher } from "ketcher-core";

import { loadRecent, saveRecent } from "../../services/recentStorage";
import { loadRecentStructures, type RecentRow } from "../../services/recentLoader";

/** Check types the Recent structures validation asks Indigo for (§5.11). */
const RECENT_CHECK_TYPES: CheckTypes[] = [
  "valence",
  "radicals",
  "pseudoatoms",
  "stereo",
  "query",
  "overlapping_atoms",
  "overlapping_bonds",
  "rgroups",
  "chiral",
  "3d",
];

/** The recent state and accessors the shell and the command factories share. */
export interface UseRecentsResult {
  /** Remembered `.ket` paths, newest first (`docs/architecture.md` §5.9). */
  recent: string[];
  /** Mirrors `recent` so `updateRecent` reads it outside a dependency. */
  recentRef: MutableRefObject<string[]>;
  /** Welcome's Recent structures rows (§5.11). */
  recentRows: RecentRow[];
  /** True while the Recent structures previews are loading. */
  recentRowsLoading: boolean;
  /** Applies a recent-list change, persists it, and repaints the menu. */
  updateRecent: (transform: (list: string[]) => string[]) => void;
}

/** The state the Recent structures effect is keyed on. */
export interface UseRecentsOptions {
  /** The backstage is open, so the Recent structures may paint. */
  backstageOpen: boolean;
  /** The editor reported ready. */
  ready: boolean;
  /** The resolved sidecar base, `null` until ready. */
  apiBase: string | null;
  /** The mounted editor, read through its ref so the effect keeps its deps. */
  ketcherRef: MutableRefObject<Ketcher | null>;
}

/**
 * Binds the shell's recent-document state and previews.
 *
 * @param options the backstage flag, readiness, the sidecar base and the editor ref.
 * @returns the recent paths, the rows, the loading flag and `updateRecent`.
 */
export function useRecents({
  backstageOpen,
  ready,
  apiBase,
  ketcherRef,
}: UseRecentsOptions): UseRecentsResult {
  /** Remembered `.ket` paths, newest first (`docs/architecture.md` §5.9). */
  const [recent, setRecent] = useState<string[]>(() => loadRecent());
  const recentRef = useRef<string[]>(recent);
  /** Welcome's Recent structures rows and their in-flight flag (§5.11). */
  const [recentRows, setRecentRows] = useState<RecentRow[]>([]);
  const [recentRowsLoading, setRecentRowsLoading] = useState(false);

  /** Applies a recent-list change, persists it, and repaints the menu. */
  const updateRecent = useCallback((transform: (list: string[]) => string[]) => {
    const next = transform(recentRef.current);
    recentRef.current = next;
    saveRecent(next);
    setRecent(next);
  }, []);

  /**
   * Builds the Welcome Recent structures rows (§5.11) once the backstage is
   * open: it stats and reads each recent `.ket`, validates the derived molfile
   * through the mounted editor's struct service and resolves a cached Indigo
   * preview. The run is skipped outside Tauri or before the editor and the
   * sidecar base are ready, restarts when the recent list changes while the
   * backstage stays open, and a cancelled run never repaints.
   */
  useEffect(() => {
    if (!backstageOpen) return;

    const ketcher = ketcherRef.current;
    if (!isTauri() || !ready || apiBase === null || !ketcher) {
      setRecentRows([]);
      setRecentRowsLoading(false);
      return;
    }

    let cancelled = false;
    setRecentRowsLoading(true);

    void loadRecentStructures(recent, {
      apiBase,
      check: (molfile) =>
        ketcher.structService.check({ struct: molfile, types: RECENT_CHECK_TYPES }),
    })
      .then((rows) => {
        if (!cancelled) setRecentRows(rows);
      })
      .catch((error) => {
        console.warn("[chemistry-draw] could not load the recent structures:", error);
        if (!cancelled) setRecentRows([]);
      })
      .finally(() => {
        if (!cancelled) setRecentRowsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [backstageOpen, recent, ready, apiBase, ketcherRef]);

  return { recent, recentRef, recentRows, recentRowsLoading, updateRecent };
}
