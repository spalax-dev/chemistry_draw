/**
 * The Save controller: Save, Save As and the routed blob Ketcher asks to save.
 * Extracted from `App.tsx` as a pure, dependency-injected unit.
 *
 * The controller owns no React state and no Tauri I/O. Every effect it needs —
 * the mounted editor, the live tab set, the destination dialog, the filesystem
 * writers, the recent list and the error reporter — is injected, so the write
 * ordering is exercised directly in `saveController.test.ts`.
 *
 * ## Save versus Save As
 *
 * Both commands write `.ket` only. Save reuses the active tab's path and never
 * asks for a destination; Save As always asks, and a cancelled dialog aborts
 * the write. A tab with no path yet prompts on either command. A destination
 * already owned by another tab is refused with the already-open notice before
 * anything is written. Export is untouched: it writes a separate file and never
 * reaches this module or changes a tab's path, format or dirty flag.
 *
 * ## Write contract
 *
 * The content is written to disk **before** the tab is updated. A successful
 * write cleans that tab and its snapshot, and only that tab: every other tab
 * keeps its path, content and dirty flag. A failed write reports through
 * `showError` and leaves the tab dirty, so the work is never silently lost.
 *
 * ## Save As filename suggestion
 *
 * Save As on an unsaved tab (`path: null`) pre-fills the native dialog with the
 * sanitized `<automatic name>.ket` suggestion from the injected naming helper
 * (ADR 0020, §5.2.5); the automatic name is only a suggestion and the dialog
 * text stays editable. Choosing a path — the suggested one or an edited name —
 * writes the `.ket` file and commits the tab's path, establishing the
 * manual/file-context name that then wins over automatic naming. There is no
 * inline rename UI; saving through Save As is the rename mechanism.
 *
 * ## Routed blob
 *
 * Ketcher's native Save As and image save hand a blob to `saveRoutedBlob`. Only
 * a `.ket` blob belongs to the document: it is routed, written first, then
 * recorded on the active tab. Every other extension is an export and goes to
 * the file saver without touching the tab.
 */

import type { Ketcher } from "ketcher-core";

import { saveAsTarget, saveRequest, type SaveOutcome } from "../core/document";
import { documentView } from "../core/document";
import { addRecent } from "../core/recentList";
import { routeSavedBlob } from "../core/saveRoute";
import {
  activeTab,
  ALREADY_OPEN_MESSAGE,
  canSaveToPath,
  updateTab,
  type TabSet,
  type TabState,
} from "../core/tabs";

/** The destination dialog options Save and Save As pass to the injected dialog. */
export interface SaveDialogOptions {
  /** Dialog title shown by the host. */
  title: string;
  /** Prefilled file name. */
  defaultPath: string;
  /** Extension groups the host may filter on. `.ket` is the only one. */
  filters: { name: string; extensions: string[] }[];
}

/**
 * Everything the Save controller reads or triggers. `App.tsx` binds these to
 * its refs, callbacks and Tauri adapters; the tests supply fakes.
 */
export interface SaveCommandsDeps {
  /** The single mounted Ketcher editor, or `null` before it initialises. */
  getKetcher: () => Ketcher | null;
  /** Shared flag that marks the editor as owned by a running command. */
  busyRef: { current: boolean };
  /** The live tab set the editor is showing. */
  getTabSet: () => TabSet;
  /** Publishes a new tab set to the rendered state and the handler mirror. */
  setTabSet: (next: TabSet) => void;
  /** True under Tauri, where a destination dialog and the filesystem exist. */
  isDesktop: () => boolean;
  /** True when the app registered a saver handler for Ketcher's own save. */
  hasHandler: () => boolean;
  /** Host destination dialog; resolves to a path, or `null` when cancelled. */
  saveDialog: (options: SaveDialogOptions) => Promise<string | null>;
  /** Downloads or writes a blob outside the document path (browser fallback). */
  saveBlobAs: (blob: Blob, filename: string) => Promise<void>;
  /** Overwrites an already chosen path with UTF-8 text. */
  writeTextFileAt: (path: string, text: string) => Promise<void>;
  /** Shows the already-open notice. */
  setNotice: (notice: { title: string; message: string }) => void;
  /** Applies a recent-list change and persists it. */
  updateRecent: (transform: (list: string[]) => string[]) => void;
  /** Writes one tab snapshot; `at` is the timestamp the store records. */
  writeTabSnapshot: (tab: TabState, at: number) => Promise<void>;
  /** Reports a user-visible error. */
  showError: (message: string) => void;
  /** Clock used for snapshot timestamps; injectable for tests. */
  now: () => number;
  /**
   * Builds the editable Save As `.ket` filename suggestion from a tab's
   * resolved automatic name. Only used for unsaved tabs (`path: null`).
   */
  suggestSaveAsName?: (tab: TabState) => string;
}

/** The Save commands `App.tsx` wires to the File menu, shortcuts and saver. */
export interface SaveCommands {
  /** Saves the active tab; Save As asks for a destination. */
  saveActiveTab: (mode: "save" | "save-as") => Promise<SaveOutcome>;
  /** Routes a blob Ketcher asked to save; `.ket` writes the active tab. */
  saveRoutedBlob: (blob: Blob, filename: string) => Promise<void>;
}

/** Serialises an unknown throwable into a readable message. */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 0 ? message : "unknown error";
}

/**
 * Creates the Save controller over the injected environment.
 *
 * The returned object is stateless: every call reads the current editor, tab
 * set and flags through the dependencies, so one instance survives re-renders.
 * The write-first ordering and the Save/Save As split documented on this module
 * are what `App.tsx` relies on, so do not reorder the calls.
 *
 * @param deps - editor, tab, dialog, saver and error seams the controller drives.
 * @returns the Save and routed-blob commands used by the app shell.
 */
export function createSaveCommands(deps: SaveCommandsDeps): SaveCommands {
  /** Saves the active tab; Save As asks for a destination. */
  const saveActiveTab = async (mode: "save" | "save-as"): Promise<SaveOutcome> => {
    const ketcher = deps.getKetcher();
    if (!ketcher || deps.busyRef.current) return "cancelled";

    deps.busyRef.current = true;
    try {
      const tab = activeTab(deps.getTabSet());
      const view = documentView(tab);
      const request = saveRequest(view, view.name);
      const ket = await ketcher.getKet();

      if (!deps.isDesktop()) {
        // Browser fallback: download, and a download has no writable path.
        await deps.saveBlobAs(new Blob([ket], { type: "application/json" }), request.path);
        deps.setTabSet(updateTab(deps.getTabSet(), tab.id, { ket, dirty: false }));
        return "saved";
      }

      let path = tab.path;
      if (mode === "save-as" || path === null) {
        const suggested =
          tab.path === null && deps.suggestSaveAsName !== undefined
            ? deps.suggestSaveAsName(tab)
            : request.path;
        const chosen = await deps.saveDialog({
          title: mode === "save-as" ? "Save structure as" : "Save structure",
          defaultPath: suggested,
          filters: [
            {
              name: "Ketcher files",
              extensions: [request.extension.replace(/^\./, "")],
            },
          ],
        });
        if (chosen === null) return "cancelled";
        path = saveAsTarget(chosen);
      }

      // A path owned by another tab is refused before the write; the active
      // tab's own path still saves (§5.10).
      if (!canSaveToPath(deps.getTabSet(), path, tab.id)) {
        deps.setNotice({ title: "Already open", message: ALREADY_OPEN_MESSAGE });
        return "cancelled";
      }

      await deps.writeTextFileAt(path, ket);
      deps.updateRecent((list) => addRecent(list, path));

      const next = updateTab(deps.getTabSet(), tab.id, { path, ket, dirty: false });
      deps.setTabSet(next);
      const saved = next.tabs.find((entry) => entry.id === tab.id);
      if (saved) await deps.writeTabSnapshot(saved, deps.now());
      return "saved";
    } catch (error) {
      deps.showError(
        `Could not save the document: ${describeError(error)}. Check that the folder is writable and try again.`,
      );
      return "failed";
    } finally {
      deps.busyRef.current = false;
    }
  };

  /**
   * Routes a blob Ketcher asked to save through the aliased `file-saver`.
   * `.ket` writes the active tab; every other format is an export.
   */
  const saveRoutedBlob = async (blob: Blob, filename: string): Promise<void> => {
    const tab = activeTab(deps.getTabSet());
    const route = routeSavedBlob(filename, documentView(tab), {
      desktop: deps.isDesktop(),
      hasHandler: deps.hasHandler(),
    });

    switch (route.kind) {
      case "document-save": {
        // Dormant while native Save As is hidden: the app's Save path enforces
        // `canSaveToPath`, and this branch only runs when Ketcher's own save
        // handler is reachable.
        let path = route.path;
        if (path === null) {
          const chosen = await deps.saveDialog({
            title: "Save structure",
            defaultPath: route.defaultName,
            filters: [{ name: "Ketcher files", extensions: ["ket"] }],
          });
          if (chosen === null) return;
          path = saveAsTarget(chosen);
        }

        const text = await blob.text();
        await deps.writeTextFileAt(path, text);
        deps.updateRecent((list) => addRecent(list, path));

        const next = updateTab(deps.getTabSet(), tab.id, { path, ket: text, dirty: false });
        deps.setTabSet(next);
        const saved = next.tabs.find((entry) => entry.id === tab.id);
        if (saved) await deps.writeTabSnapshot(saved, deps.now());
        return;
      }
      case "export-save":
      case "download":
        await deps.saveBlobAs(blob, route.defaultName);
        return;
    }
  };

  return { saveActiveTab, saveRoutedBlob };
}
