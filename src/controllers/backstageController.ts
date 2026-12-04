/**
 * The backstage command controller: the start surface's open/close state and
 * the workflow commands it dispatches, extracted from `App.tsx` as a pure,
 * dependency-injected unit.
 *
 * The controller owns no React state and no Tauri I/O. Every effect it needs —
 * the overlay flag, the editor, the tab set, the recent list and the error
 * reporter — is injected, so the ordering rules below are exercised directly in
 * `backstageController.test.ts`.
 *
 * ## Ordering contract
 *
 * The overlay and the editor share the screen, so the order of operations is
 * part of the behaviour:
 *
 * - Opening the backstage cancels any armed template tool **before** the
 *   overlay opens, so the tool cannot follow the pointer onto it.
 * - New, Open, Import, a recent entry, a tab switch and **More templates**
 *   close the overlay **before** they delegate to the file workflow, so the
 *   dialog those commands may open renders above the start surface.
 * - Save, Save As and Export are **not** controller commands: they keep the
 *   overlay open and render their own dialogs above it.
 * - A template insert closes the overlay only after the new tab is committed
 *   and snapshotted; when the insert fails the overlay stays open, the editor
 *   is restored to the active tab and the error is reported.
 */

import type { Ketcher } from "ketcher-core";

import { removeRecent } from "../core/recentList";
import { activeTab, addTab, createTab, updateTab, type TabSet, type TabState } from "../core/tabs";
import type { LibraryTemplate } from "../core/templateLibrary";

/** The messages the controller shows when an editor command fails. */
const RESTORE_ERROR_TEMPLATE = "Could not insert";

/**
 * Everything the backstage controller reads or triggers. `App.tsx` binds these
 * to its refs and callbacks; the tests supply fakes.
 */
export interface BackstageControllerDeps {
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
  /** Allocates the next stable tab id. */
  allocateTabId: () => string;
  /** Loads a tab into the single editor without dirtying it. */
  loadTabIntoEditor: (tab: TabState) => Promise<void>;
  /** Restarts the debounced autosave after a document change. */
  restartScheduler: () => void;
  /** Writes one tab snapshot; `at` is the timestamp the store records. */
  writeTabSnapshot: (tab: TabState, at: number) => Promise<void>;
  /** Writes the tab index after a change. */
  writeTabIndex: (ids: string[], activeId: string) => Promise<void>;
  /** Clock used for snapshot timestamps; injectable for tests. */
  now: () => number;
  /** Cancels an armed template tool in the editor. */
  cancelActiveTool: (ketcher: Ketcher | null) => void;
  /** Shows or hides the start surface. */
  setBackstageOpen: (open: boolean) => void;
  /** File → New. */
  startNewDocument: () => void | Promise<void>;
  /** File → Open. */
  openKetFile: () => void | Promise<void>;
  /** File → Import. */
  importStructureFile: () => void | Promise<void>;
  /** Opens a remembered document, pruning it when it cannot be opened. */
  openRecentDocument: (path: string) => void | Promise<void>;
  /** Applies a recent-list change and persists it. */
  updateRecent: (transform: (list: string[]) => string[]) => void;
  /** Switches the editor to another tab. */
  activateTabById: (id: string) => void | Promise<void>;
  /** Opens Ketcher's own Structure Library; `false` when the store is missing. */
  openStructureLibrary: (ketcher: Ketcher | null) => boolean;
  /** Reports a user-visible error. */
  showError: (message: string) => void;
  /** Schedules a callback for the next animation frame. */
  requestFrame: (callback: () => void) => void;
}

/** The public commands the backstage wires to its props and cards. */
export interface BackstageController {
  /** Opens the start surface, cancelling any armed template tool first. */
  openBackstage: () => void;
  /** Hides the start surface. */
  closeBackstage: () => void;
  /** Closes the overlay, then starts a new document. */
  handleBackstageNew: () => void;
  /** Closes the overlay, then opens a `.ket` file. */
  handleBackstageOpen: () => void;
  /** Closes the overlay, then imports a structure file. */
  handleBackstageImport: () => void;
  /** Closes the overlay, then opens a remembered document. */
  handleBackstageOpenRecent: (path: string) => void;
  /** Drops one remembered path from the recent list. */
  handleBackstageRemoveRecent: (path: string) => void;
  /** Closes the overlay, then switches to another tab. */
  handleBackstageSwitchTab: (id: string) => void;
  /** Closes the overlay, then opens Ketcher's Structure Library next frame. */
  handleMoreTemplates: (openLibrary?: () => boolean) => void;
  /** Inserts a library template into a fresh tab, closing only on success. */
  insertTemplate: (template: LibraryTemplate) => Promise<void>;
}

/** Serialises an unknown throwable into a readable message. */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 0 ? message : "unknown error";
}

/**
 * Creates the backstage controller over the injected environment.
 *
 * The returned object is stateless: every call reads the current editor, tab
 * set and refs through the dependencies, so one instance survives re-renders.
 * The ordering documented on this module is guaranteed by each command and is
 * what `App.tsx` relies on, so do not reorder the calls.
 *
 * @param deps - editor, tab, recent-list and UI seams the controller drives.
 * @returns the backstage commands used by the app shell.
 */
export function createBackstageController(deps: BackstageControllerDeps): BackstageController {
  const openBackstage = (): void => {
    // A template armed in the Structure Library must not follow the pointer
    // over the backstage (§5.11, "Tool reset").
    deps.cancelActiveTool(deps.getKetcher());
    deps.setBackstageOpen(true);
  };

  const closeBackstage = (): void => deps.setBackstageOpen(false);

  return {
    openBackstage,
    closeBackstage,
    handleBackstageNew(): void {
      deps.setBackstageOpen(false);
      void deps.startNewDocument();
    },
    handleBackstageOpen(): void {
      deps.setBackstageOpen(false);
      void deps.openKetFile();
    },
    handleBackstageImport(): void {
      deps.setBackstageOpen(false);
      void deps.importStructureFile();
    },
    handleBackstageOpenRecent(path: string): void {
      deps.setBackstageOpen(false);
      void deps.openRecentDocument(path);
    },
    handleBackstageRemoveRecent(path: string): void {
      deps.updateRecent((list) => removeRecent(list, path));
    },
    handleBackstageSwitchTab(id: string): void {
      deps.setBackstageOpen(false);
      void deps.activateTabById(id);
    },
    handleMoreTemplates(openLibrary?: () => boolean): void {
      deps.setBackstageOpen(false);
      // The store lookup is deferred one frame to let the overlay unmount, so
      // the library dialog is not trapped under the backstage. The caller may
      // narrow the lookup to the editor it holds.
      deps.requestFrame(() => {
        const open = openLibrary ?? (() => deps.openStructureLibrary(deps.getKetcher()));
        if (!open()) {
          deps.showError("Could not open the structure library.");
        }
      });
    },
    async insertTemplate(template: LibraryTemplate): Promise<void> {
      const ketcher = deps.getKetcher();
      if (!ketcher || deps.busyRef.current) return;

      deps.busyRef.current = true;
      let editorReplaced = false;
      try {
        const outgoing = activeTab(deps.getTabSet());
        const outgoingKet = await ketcher.getKet();
        const committed = updateTab(deps.getTabSet(), outgoing.id, { ket: outgoingKet });
        deps.setTabSet(committed);

        const outgoingTab = committed.tabs.find((tab) => tab.id === outgoing.id);
        if (outgoingTab) await deps.writeTabSnapshot(outgoingTab, deps.now());

        const id = deps.allocateTabId();
        let ket: string;
        deps.loadingRef.current = true;
        try {
          // From here the canvas no longer shows the active tab, so a failure
          // (even one thrown by `setMolecule` itself) must restore it.
          editorReplaced = true;
          await ketcher.setMolecule(template.ket);
          ket = await ketcher.getKet();
        } finally {
          deps.loadingRef.current = false;
        }

        const tab = createTab(id, {
          ket,
          path: null,
          name: template.name,
          dirty: true,
        });
        const next = addTab(deps.getTabSet(), tab);
        deps.setTabSet(next);

        await deps.writeTabSnapshot(tab, deps.now());
        await deps.writeTabIndex(
          next.tabs.map((entry) => entry.id),
          next.activeId,
        );
        deps.restartScheduler();
        deps.setBackstageOpen(false);
      } catch (error) {
        deps.loadingRef.current = false;
        // The canvas may already hold the template while `tabs` still points
        // at the previous document: put the active tab back before reporting.
        if (editorReplaced) {
          try {
            await deps.loadTabIntoEditor(activeTab(deps.getTabSet()));
          } catch (restoreError) {
            console.error("[chemistry-draw] could not restore the editor:", restoreError);
          }
        }
        deps.showError(`${RESTORE_ERROR_TEMPLATE} ${template.name}: ${describeError(error)}`);
      } finally {
        deps.busyRef.current = false;
      }
    },
  };
}
