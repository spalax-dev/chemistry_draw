/**
 * Tab commands extracted from `App.tsx`: starting a new document, cycling the
 * tab strip and the pure decisions behind the restore and window-title effects.
 *
 * `startNewDocument` and `cycleTabs` are dependency-injected so the tab rules
 * can be exercised without React or Tauri. `App.tsx` binds the live refs, the
 * editor and the tab store; `tabController.test.ts` supplies fakes. The remaining
 * helpers are pure and drive the two small effects that used to inline their
 * decisions.
 *
 * ## New document
 *
 * New reuses an untouched empty active tab, so an empty canvas is never stacked
 * on top of itself; any document or edit opens a new tab. The decision is made
 * before `getKet`, so the reuse branch never commits the outgoing tab. A reused
 * tab is emptied behind the loading flag, and both branches persist the tab
 * snapshot and index and restart the autosave scheduler.
 *
 * ## Cycles and restore
 *
 * `cycleTabs` wraps in both directions and is a no-op with fewer than two tabs.
 * `restoredTabSet` picks the restored set or a fresh empty one, and
 * `highestTabNumber` keeps newly allocated ids ahead of the restored ones.
 * `windowTitleTarget` decides whether a title is written at all: only the
 * desktop shell mirrors the active tab, using the resolved automatic/file
 * naming when supplied and keeping the dirty `*` marker.
 */

import type { Ketcher } from "ketcher-core";

import {
  activeTab,
  addTab,
  createTab,
  EMPTY_KET,
  emptyTabSet,
  isEmptyCanvasKet,
  newDocumentTarget,
  tabTitle,
  updateTab,
  type TabSet,
  type TabState,
} from "../core/tabs";

/**
 * Everything the tab controller reads or triggers. `App.tsx` binds these to its
 * refs, callbacks and tab store; the tests supply fakes.
 */
export interface TabCommandsDeps {
  /** The single mounted Ketcher editor, or `null` before it initialises. */
  getKetcher: () => Ketcher | null;
  /** Shared flag that marks the editor as owned by a running command. */
  busyRef: { current: boolean };
  /** Shared flag that marks a programmatic `setMolecule` as not a user edit. */
  loadingRef: { current: boolean };
  /** The live tab set the editor is showing. */
  getTabSet: () => TabSet;
  /** Publishes a new tab set to the rendered state and the handler mirror. */
  setTabSet: (next: TabSet) => void;
  /** Allocates the next stable tab id. */
  allocateTabId: () => string;
  /** Loads a tab into the single editor without dirtying it. */
  loadTabIntoEditor: (tab: TabState) => Promise<void> | void;
  /** Restarts the debounced autosave after a document change. */
  restartScheduler: () => void;
  /** Writes one tab snapshot; `at` is the timestamp the store records. */
  writeTabSnapshot: (tab: TabState, at: number) => Promise<void>;
  /** Writes the tab index after a change. */
  writeTabIndex: (ids: string[], activeId: string) => Promise<void>;
  /** Reports a user-visible error. */
  showError: (message: string) => void;
  /** Switches the editor to another tab. */
  activateTabById: (id: string) => void | Promise<void>;
  /** The clock used for snapshot timestamps; injected for tests. */
  now: () => number;
}

/** The tab commands `App.tsx` wires to the tab strip and the keyboard. */
export interface TabCommands {
  /** File → New and Cmd/Ctrl+N/T: reuse an untouched empty tab or add one. */
  startNewDocument: () => Promise<void>;
  /** Cmd/Ctrl+Tab and Cmd/Ctrl+Shift+Tab: move one tab, wrapping around. */
  cycleTabs: (direction: 1 | -1) => void;
}

/**
 * The tab that becomes active after a cycle: the neighbour in `direction`,
 * wrapping at both ends. Returns `null` with fewer than two tabs. A missing
 * active id follows the same arithmetic as the original effect, so the first
 * tab is the next target and the second-to-last the previous one.
 */
export function cycleTabId(set: TabSet, direction: 1 | -1): string | null {
  if (set.tabs.length < 2) return null;

  const index = set.tabs.findIndex((tab) => tab.id === set.activeId);
  return set.tabs[(index + direction + set.tabs.length) % set.tabs.length].id;
}

/**
 * The set restore shows: the persisted one, or a fresh empty set when nothing
 * was restored. `emptyId` names that fallback tab.
 */
export function restoredTabSet(restored: TabSet | null, emptyId: string): TabSet {
  return restored ?? emptyTabSet(emptyId);
}

/**
 * The highest numeric suffix among `tab-<n>` ids, or `0` when the set uses no
 * such ids. Restore uses it to keep newly allocated ids ahead of the restored
 * ones so a stale snapshot cannot collide with a new tab.
 */
export function highestTabNumber(set: TabSet): number {
  let highest = 0;
  for (const tab of set.tabs) {
    const match = /^tab-(\d+)$/.exec(tab.id);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest;
}

/**
 * The window title to write for the active tab, or `null` outside the desktop
 * shell. Uses the supplied resolved tab name (ADR 0020, §5.2.1) when given,
 * otherwise the path/imported `tabTitle` fallback, and keeps the dirty `*`
 * marker. `useShellEffects` skips the window call when this is `null`.
 *
 * @param set - current tab set.
 * @param desktop - whether the desktop shell should mirror the title.
 * @param resolveName - optional resolved visible name (without `*`) for one tab.
 * @returns the title string, or `null` outside the desktop shell.
 */
export function windowTitleTarget(
  set: TabSet,
  desktop: boolean,
  resolveName?: (tab: TabState) => string,
): string | null {
  if (!desktop) return null;
  if (resolveName === undefined) return tabTitle(activeTab(set));
  const tab = activeTab(set);
  const base = resolveName(tab);
  return tab.dirty ? `${base}*` : base;
}

/** Serialises an unknown throwable into a readable message. */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 0 ? message : "unknown error";
}

/**
 * Creates the tab controller over the injected environment.
 *
 * The returned object is stateless: every call reads the current editor, tab
 * set and flags through the dependencies, so one instance survives re-renders.
 * The new-document and cycle rules documented on this module are what `App.tsx`
 * relies on.
 *
 * @param deps - editor, tab, store, scheduler and error seams.
 * @returns the new-document and tab-cycle commands used by the app shell.
 */
export function createTabCommands(deps: TabCommandsDeps): TabCommands {
  const startNewDocument = async (): Promise<void> => {
    const ketcher = deps.getKetcher();
    if (!ketcher || deps.busyRef.current) return;

    deps.busyRef.current = true;
    try {
      const outgoing = activeTab(deps.getTabSet());
      const target = newDocumentTarget(deps.getTabSet());

      if (target.kind === "reuse") {
        // The reused tab is empty by definition; reload only if the canvas
        // still carries a structure, behind the loading flag.
        if (!isEmptyCanvasKet(await ketcher.getKet())) {
          deps.loadingRef.current = true;
          try {
            await ketcher.setMolecule(EMPTY_KET);
          } finally {
            deps.loadingRef.current = false;
          }
        }

        const next = updateTab(deps.getTabSet(), target.tabId, {
          path: null,
          name: null,
          dirty: false,
          ket: EMPTY_KET,
        });
        deps.setTabSet(next);

        const reused = next.tabs.find((tab) => tab.id === target.tabId);
        if (reused) await deps.writeTabSnapshot(reused, deps.now());
        await deps.writeTabIndex(
          next.tabs.map((entry) => entry.id),
          next.activeId,
        );
        deps.restartScheduler();
        return;
      }

      const ket = await ketcher.getKet();
      const committed = updateTab(deps.getTabSet(), outgoing.id, { ket });
      deps.setTabSet(committed);

      const outgoingTab = committed.tabs.find((tab) => tab.id === outgoing.id);
      if (outgoingTab) await deps.writeTabSnapshot(outgoingTab, deps.now());

      const tab = createTab(deps.allocateTabId());
      await deps.loadTabIntoEditor(tab);
      const next = addTab(deps.getTabSet(), tab);
      deps.setTabSet(next);

      await deps.writeTabSnapshot(tab, deps.now());
      await deps.writeTabIndex(
        next.tabs.map((entry) => entry.id),
        next.activeId,
      );
      deps.restartScheduler();
    } catch (error) {
      deps.loadingRef.current = false;
      deps.showError(`Could not start a new document: ${describeError(error)}`);
    } finally {
      deps.busyRef.current = false;
    }
  };

  const cycleTabs = (direction: 1 | -1): void => {
    const id = cycleTabId(deps.getTabSet(), direction);
    if (id !== null) void deps.activateTabById(id);
  };

  return { startNewDocument, cycleTabs };
}
