/**
 * The close controller: the window close guard, the per-tab close prompt and
 * window destruction. Extracted from `App.tsx` as a pure, dependency-injected
 * unit.
 *
 * The controller owns no React state and no Tauri I/O. Every effect it needs —
 * the prompt state and its resolver, the live tab set, the busy/closing flags,
 * the autosave scheduler, the snapshot erasers, the window and the error
 * reporter — is injected, so the decision flow is exercised directly in
 * `closeController.test.ts`.
 *
 * ## Prompt answers
 *
 * Both the window and the tab close ask the same prompt, which offers three
 * answers: `save`, `discard` or `cancel`. Cancel keeps everything; Save runs
 * the active tab's save and closes only when `closeAfterSave` reports success;
 * Discard closes without writing.
 *
 * ## Window close
 *
 * A close with no dirty tabs returns immediately, so the window closes. A close
 * with dirty tabs asks first, and a second close request that arrives while a
 * prompt or a save is running is ignored. Discard freezes autosave **before**
 * the cleanup: the scheduler is stopped and the busy flag turns later flushes
 * away, so nothing re-writes the snapshots the cleanup removes. The cleanup
 * drops only the dirty tabs' snapshots and keeps the clean survivors in the
 * index, then the window is destroyed. Autosave resumes in the `finally` if the
 * window survived (destroy failed) or the close was cancelled before Discard.
 *
 * ## Tab close
 *
 * Closing one dirty tab activates it first, asks the same prompt, saves when
 * asked, then closes the tab, clears only that tab's snapshot and rewrites the
 * index. A clean tab closes without a prompt.
 */

import type { AutosaveScheduler } from "../core/autosave";
import { closeAfterSave, type CloseChoice, type SaveOutcome } from "../core/document";
import {
  activeTab,
  closeTab,
  decideTabsCloseGuard,
  dirtyTabs,
  tabDisplayName,
  type TabSet,
  type TabState,
} from "../core/tabs";

/** The window close prompt: names the dirty set and whether Save is offered. */
export interface WindowClosePrompt {
  kind: "window";
  /** Base name of the document the prompt names. */
  documentName: string;
  /** How many tabs have unsaved edits. */
  dirtyCount: number;
  /** Whether the single dirty active tab can be saved. */
  allowSave: boolean;
}

/** The per-tab close prompt: names the tab being closed. */
export interface TabClosePrompt {
  kind: "tab";
  /** Base name of the document the prompt names. */
  documentName: string;
}

/** What the close guard asks the user to decide. */
export type ClosePrompt = WindowClosePrompt | TabClosePrompt;

/**
 * Everything the close controller reads or triggers. `App.tsx` binds these to
 * its refs, callbacks and Tauri adapters; the tests supply fakes.
 */
export interface CloseCommandsDeps {
  /** The live tab set the editor is showing. */
  getTabSet: () => TabSet;
  /** Publishes a new tab set to the rendered state and the handler mirror. */
  setTabSet: (next: TabSet) => void;
  /** Shared flag that marks the editor as owned by a running command. */
  busyRef: { current: boolean };
  /** Shared flag that marks a window/tab close in progress. */
  closingRef: { current: boolean };
  /** Shared flag that marks a programmatic `setMolecule` as not a user edit. */
  loadingRef: { current: boolean };
  /** The active autosave scheduler, or `null` outside Tauri/before ready. */
  getScheduler: () => AutosaveScheduler | null;
  /** Publishes the prompt to render, or clears it. */
  setClosePrompt: (prompt: ClosePrompt | null) => void;
  /** Holds the resolver of the pending answer. */
  closeChoiceRef: { current: ((choice: CloseChoice) => void) | null };
  /** Discard cleanup: drop the dirty snapshots, keep the survivors in the index. */
  clearDirtyTabSnapshots: (
    dirtyIds: string[],
    survivors: string[],
    activeId: string,
  ) => Promise<void>;
  /** Deletes one tab's snapshot. */
  clearTabSnapshot: (id: string) => Promise<void>;
  /** Writes the tab index after a change. */
  writeTabIndex: (ids: string[], activeId: string) => Promise<void>;
  /** Saves the active tab; Save As asks for a destination. */
  saveActiveTab: (mode: "save" | "save-as") => Promise<SaveOutcome>;
  /** Switches the editor to another tab. */
  activateTabById: (id: string) => Promise<void>;
  /** Allocates the next stable tab id. */
  allocateTabId: () => string;
  /** Loads a tab into the single editor without dirtying it. */
  loadTabIntoEditor: (tab: TabState) => Promise<void>;
  /** Restarts the debounced autosave after a document change. */
  restartScheduler: () => void;
  /** The host window command that destroys it. */
  window: { destroy: () => Promise<void> };
  /** Reports a user-visible error. */
  showError: (message: string) => void;
  /**
   * Resolves the visible tab name for prompt copy (automatic naming); falls
   * back to `tabDisplayName` when absent.
   */
  displayNameForTab?: (tab: TabState) => string;
}

/** The close operations `App.tsx` wires to the window guard and the tab strip. */
export interface CloseCommands {
  /** Shows the close prompt and resolves when the user answers. */
  askCloseChoice: (prompt: ClosePrompt) => Promise<CloseChoice>;
  /** Answers the pending close prompt, if any. */
  answerCloseChoice: (choice: CloseChoice) => void;
  /** The window close guard: stay, discard or save, then destroy. */
  handleCloseRequest: (event: { preventDefault: () => void }) => Promise<void>;
  /** Closes one tab, prompting for that tab when it is dirty. */
  closeTabById: (id: string) => Promise<void>;
  /** Destroys the window, reporting a failure through `showError`. */
  destroyWindow: () => Promise<void>;
}

/** Serialises an unknown throwable into a readable message. */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 0 ? message : "unknown error";
}

/**
 * Creates the close controller over the injected environment.
 *
 * The returned object is stateless apart from the injected prompt resolver.
 * Every call reads the current tab set and flags through the dependencies, so
 * one instance survives re-renders. The prompt answers and the scheduler
 * freeze/resume documented on this module are what `App.tsx` relies on.
 *
 * @param deps - prompt, tab, scheduler, snapshot, window and error seams.
 * @returns the window/tab close commands used by the app shell.
 */
export function createCloseCommands(deps: CloseCommandsDeps): CloseCommands {
  const displayName = (tab: TabState): string =>
    deps.displayNameForTab !== undefined ? deps.displayNameForTab(tab) : tabDisplayName(tab);

  const askCloseChoice = (prompt: ClosePrompt): Promise<CloseChoice> =>
    new Promise((resolve) => {
      deps.closeChoiceRef.current = resolve;
      deps.setClosePrompt(prompt);
    });

  const answerCloseChoice = (choice: CloseChoice): void => {
    deps.setClosePrompt(null);
    const resolve = deps.closeChoiceRef.current;
    deps.closeChoiceRef.current = null;
    resolve?.(choice);
  };

  const destroyWindow = async (): Promise<void> => {
    try {
      await deps.window.destroy();
    } catch (error) {
      deps.showError(`Could not close the window: ${describeError(error)}`);
    }
  };

  const handleCloseRequest = async (event: { preventDefault: () => void }): Promise<void> => {
    const set = deps.getTabSet();
    const dirty = dirtyTabs(set);
    if (dirty.length === 0) return;

    event.preventDefault();
    // A second close request while the prompt or a save is running is ignored.
    if (deps.closingRef.current || deps.busyRef.current) return;

    deps.closingRef.current = true;
    let stoppedScheduler = false;
    try {
      const allowSave = dirty.length === 1 && dirty[0].id === set.activeId;
      const named = allowSave ? activeTab(set) : dirty[0];
      const choice = await askCloseChoice({
        kind: "window",
        documentName: displayName(named),
        dirtyCount: dirty.length,
        allowSave,
      });

      const decision = decideTabsCloseGuard(deps.getTabSet(), choice);
      if (decision.action === "stay") return;
      if (decision.action === "discard") {
        // Freeze autosave before the cleanup: the scheduler is stopped and
        // `busyRef` turns every later flush away, so nothing re-writes the
        // snapshots and index that Discard is about to remove.
        deps.busyRef.current = true;
        deps.getScheduler()?.stop();
        stoppedScheduler = true;

        // Discard drops only the dirty documents: their snapshots go and the
        // index keeps the clean tabs, which still restore on next launch.
        const discarded = dirtyTabs(deps.getTabSet()).map((tab) => tab.id);
        const survivors = deps.getTabSet().tabs.filter((tab) => !tab.dirty);
        await deps.clearDirtyTabSnapshots(
          discarded,
          survivors.map((tab) => tab.id),
          deps.getTabSet().activeId,
        );
        await destroyWindow();
        return;
      }
      if (decision.action === "save") {
        const outcome = await deps.saveActiveTab("save");
        if (closeAfterSave(outcome) === "close") await destroyWindow();
      }
    } finally {
      deps.closingRef.current = false;
      // The window normally dies after a success; if it survives (destroy
      // failed) or the close was cancelled before Discard, autosave resumes.
      if (stoppedScheduler) {
        deps.busyRef.current = false;
        deps.getScheduler()?.start();
      }
    }
  };

  /** Closes one tab, prompting for that tab when it is dirty. */
  const closeTabById = async (id: string): Promise<void> => {
    const tab = deps.getTabSet().tabs.find((entry) => entry.id === id);
    if (!tab || deps.busyRef.current) return;

    if (tab.dirty) {
      if (deps.getTabSet().activeId !== id) await deps.activateTabById(id);
      if (deps.getTabSet().activeId !== id) return;

      const choice = await askCloseChoice({
        kind: "tab",
        documentName: displayName(tab),
      });
      if (choice === "cancel") return;
      if (choice === "save") {
        const outcome = await deps.saveActiveTab("save");
        if (closeAfterSave(outcome) !== "close") return;
      }
    }

    deps.busyRef.current = true;
    try {
      const wasActive = deps.getTabSet().activeId === id;
      const next = closeTab(deps.getTabSet(), id, deps.allocateTabId());
      deps.setTabSet(next);

      await deps.clearTabSnapshot(id);
      await deps.writeTabIndex(
        next.tabs.map((entry) => entry.id),
        next.activeId,
      );

      if (wasActive) await deps.loadTabIntoEditor(activeTab(next));
      deps.restartScheduler();
    } catch (error) {
      deps.loadingRef.current = false;
      deps.showError(`Could not close the document: ${describeError(error)}`);
    } finally {
      deps.busyRef.current = false;
    }
  };

  return { askCloseChoice, answerCloseChoice, handleCloseRequest, closeTabById, destroyWindow };
}
