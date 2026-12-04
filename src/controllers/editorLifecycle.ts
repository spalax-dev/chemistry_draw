/**
 * The single-editor lifecycle controller: loading a tab into the one Ketcher
 * canvas, restarting the autosave scheduler, flushing the active tab's snapshot
 * and switching tabs. Extracted from `App.tsx` as a pure, dependency-injected
 * unit.
 *
 * The controller owns no React state and no Tauri I/O. Every effect it needs —
 * the mounted editor, the live tab set, the closing/busy/loading flags, the
 * snapshot writers, the scheduler and the error reporter — is injected, so the
 * ordering rules below are exercised directly in `editorLifecycle.test.ts`.
 *
 * ## Flush contract
 *
 * `flushActiveTab` runs from the autosave debounce, so it must never race the
 * state transitions around it:
 *
 * 1. The guard order is `closing`, then `busy`, then `loading`: a close prompt,
 *    a Save/switch or a programmatic load owns the editor and the flush is
 *    skipped.
 * 2. Only a dirty active tab is flushed; a clean tab has nothing to write.
 * 3. The outgoing tab id is captured **before** the `getKet` await. If the
 *    active tab changes while the editor serializes, the content belongs to the
 *    new tab and the snapshot is discarded instead of written into the old one.
 * 4. The guard is re-checked after every await: a close, a command or a load
 *    may have started while the editor serialized.
 * 5. A Save may have cleaned the tab during the await; the current tab is
 *    re-read and a clean tab is not dirtied again.
 *
 * ## Load and switch contract
 *
 * `loadTabIntoEditor` sets the loading flag around `setMolecule`, so a
 * programmatic load never dirties the incoming tab: the editor's change event
 * sees the flag and ignores the load. `activateTabById` serializes and flushes
 * the outgoing tab **before** it loads the target and only then commits the new
 * active id; the outgoing tab keeps its dirty flag and the incoming tab's flag
 * is left exactly as it was.
 */

import type { Ketcher } from "ketcher-core";

import type { AutosaveScheduler } from "../core/autosave";
import {
  activateTab,
  activeTab,
  commitEditor,
  EMPTY_KET,
  updateTab,
  type TabSet,
  type TabState,
} from "../core/tabs";

/**
 * Everything the lifecycle controller reads or triggers. `App.tsx` binds these
 * to its refs and callbacks; the tests supply fakes.
 */
export interface EditorLifecycleDeps {
  /** The single mounted Ketcher editor, or `null` before it initialises. */
  getKetcher: () => Ketcher | null;
  /** The live tab set the editor is showing. */
  getTabSet: () => TabSet;
  /** Publishes a new tab set to the rendered state and the handler mirror. */
  setTabSet: (next: TabSet) => void;
  /** Shared flag that marks a programmatic `setMolecule` as not a user edit. */
  loadingRef: { current: boolean };
  /** Shared flag that marks the editor as owned by a running command. */
  busyRef: { current: boolean };
  /** Shared flag that marks a window/tab close in progress. */
  closingRef: { current: boolean };
  /** The active autosave scheduler, or `null` outside Tauri/before ready. */
  getScheduler: () => AutosaveScheduler | null;
  /** Writes one tab snapshot; `at` is the timestamp the store records. */
  writeTabSnapshot: (tab: TabState, at: number) => Promise<void>;
  /** Writes the tab index after a change. */
  writeTabIndex: (ids: string[], activeId: string) => Promise<void>;
  /** Cancels an armed template tool before a tab switch. */
  cancelActiveTool: (ketcher: Ketcher | null) => void;
  /** Reports a user-visible error. */
  showError: (message: string) => void;
  /** Clock used for snapshot timestamps; injectable for tests. */
  now: () => number;
}

/** The editor lifecycle operations `App.tsx` wires to the editor and autosave. */
export interface EditorLifecycle {
  /** Loads a tab's content into the one editor without marking it dirty. */
  loadTabIntoEditor: (tab: TabState) => Promise<void>;
  /** Restarts the debounced autosave after a document change. */
  restartScheduler: () => void;
  /** Writes the active tab's snapshot, unless a guard or a tab change wins. */
  flushActiveTab: () => Promise<void>;
  /** Flushes the outgoing tab, loads the target and then activates it. */
  activateTabById: (id: string) => Promise<void>;
}

/** Serialises an unknown throwable into a readable message. */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 0 ? message : "unknown error";
}

/**
 * Creates the editor lifecycle controller over the injected environment.
 *
 * The returned object is stateless: every call reads the current editor, tab
 * set and flags through the dependencies, so one instance survives re-renders.
 * The flush guard order and the load/switch contract documented on this module
 * are what `App.tsx` relies on, so do not reorder the calls.
 *
 * @param deps - editor, tab, flag, snapshot and scheduler seams the controller drives.
 * @returns the load, restart, flush and activate operations used by the app shell.
 */
export function createEditorLifecycle(deps: EditorLifecycleDeps): EditorLifecycle {
  const loadTabIntoEditor = async (tab: TabState): Promise<void> => {
    const ketcher = deps.getKetcher();
    if (!ketcher) return;

    deps.loadingRef.current = true;
    try {
      await ketcher.setMolecule(tab.ket.trim().length > 0 ? tab.ket : EMPTY_KET);
    } finally {
      deps.loadingRef.current = false;
    }
  };

  const restartScheduler = (): void => {
    const scheduler = deps.getScheduler();
    if (scheduler === null) return;
    scheduler.stop();
    scheduler.start();
  };

  const flushActiveTab = async (): Promise<void> => {
    const ketcher = deps.getKetcher();
    if (!ketcher) return;

    // A close prompt, a Save/switch or a programmatic load owns the editor:
    // a debounce firing now must not write a snapshot the caller is about to
    // clear or replace.
    if (deps.closingRef.current || deps.busyRef.current || deps.loadingRef.current) return;

    const outgoing = activeTab(deps.getTabSet());
    if (!outgoing.dirty) return;

    try {
      const ket = await ketcher.getKet();
      // The guard is re-checked after every await: a close may have started
      // while the editor serialized.
      if (deps.closingRef.current || deps.busyRef.current || deps.loadingRef.current) return;
      if (deps.getTabSet().activeId !== outgoing.id) return;

      // A Save may have completed while the editor serialized: that tab is
      // clean now and the pending autosave must not dirty it again.
      const current = deps.getTabSet().tabs.find((tab) => tab.id === outgoing.id);
      if (!current || !current.dirty) return;

      const next = commitEditor(deps.getTabSet(), outgoing.id, ket);
      deps.setTabSet(next);

      const written = next.tabs.find((tab) => tab.id === outgoing.id);
      if (!written) return;
      await deps.writeTabSnapshot(written, deps.now());
      // Do not let a flush that started before a Discard republish the index
      // after the survivors were fixed.
      if (deps.closingRef.current || deps.busyRef.current || deps.loadingRef.current) return;
      await deps.writeTabIndex(
        next.tabs.map((tab) => tab.id),
        next.activeId,
      );
    } catch (error) {
      console.warn("[chemistry-draw] autosave failed:", error);
    }
  };

  const activateTabById = async (id: string): Promise<void> => {
    const ketcher = deps.getKetcher();
    if (!ketcher || deps.busyRef.current) return;
    if (deps.getTabSet().activeId === id) return;

    const target = deps.getTabSet().tabs.find((tab) => tab.id === id);
    if (!target) return;

    // An armed template tool must not follow the pointer onto the tab that is
    // about to be loaded (§5.11, "Tool reset").
    deps.cancelActiveTool(ketcher);

    deps.busyRef.current = true;
    try {
      const outgoing = activeTab(deps.getTabSet());
      const ket = await ketcher.getKet();

      const committed = updateTab(deps.getTabSet(), outgoing.id, { ket });
      deps.setTabSet(committed);

      const outgoingTab = committed.tabs.find((tab) => tab.id === outgoing.id);
      if (outgoingTab) await deps.writeTabSnapshot(outgoingTab, deps.now());

      await loadTabIntoEditor(target);

      const next = activateTab(deps.getTabSet(), id);
      deps.setTabSet(next);
      await deps.writeTabIndex(
        next.tabs.map((tab) => tab.id),
        next.activeId,
      );
      restartScheduler();
    } catch (error) {
      deps.loadingRef.current = false;
      deps.showError(`Could not switch document: ${describeError(error)}`);
    } finally {
      deps.busyRef.current = false;
    }
  };

  return { loadTabIntoEditor, restartScheduler, flushActiveTab, activateTabById };
}
