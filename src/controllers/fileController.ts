/**
 * The File menu command controller: the dispatch table behind `FileMenu` and
 * the Export dialog, extracted from `App.tsx` as a pure, dependency-injected
 * unit.
 *
 * The controller owns no React state and no Tauri I/O. Every effect it needs —
 * the dialog/busy flags, the editor, the tab set, the file dialogs, the saver
 * and the error reporter — is injected, so the dispatch rules are exercised
 * directly in `fileController.test.ts`.
 *
 * ## Dispatch table
 *
 * `handleFileAction(id)` maps each `FileMenuId` to exactly one command:
 *
 * | id        | command                                              |
 * | --------- | ---------------------------------------------------- |
 * | `new`     | `startNewDocument`                                   |
 * | `open`    | `openKetFile` (a `.ket`-only dialog, then `openProject`) |
 * | `import`  | `importStructureFile` (structure dialog, then `importStructure`) |
 * | `save`    | `saveActiveTab("save")`                              |
 * | `save-as` | `saveActiveTab("save-as")`                           |
 * | `export`  | `setExportOpen(true)` — opens the Export dialog      |
 *
 * ## Guard
 *
 * While a dialog is open or another command owns the editor, every File menu
 * action is swallowed. The open and import dialogs also refuse to start while
 * a command is running, so a second click cannot stack dialogs.
 *
 * ## Export contract
 *
 * `exportDocument(format)` closes the Export dialog first, then writes a
 * separate file through Ketcher and the injected saver. Export never changes
 * the active tab's path, format or dirty flag: it only reads the tab to derive
 * the file name. A failure is reported through `showError` and leaves the tab
 * untouched.
 */

import type { Ketcher } from "ketcher-core";

import {
  applyExport,
  exportFileName,
  type DocumentState,
  type ExportFormat,
} from "../core/document";
import type { FileMenuId } from "../core/fileMenu";
import { addRecent, removeRecent } from "../core/recentList";
import {
  activeTab,
  addTab,
  ALREADY_OPEN_MESSAGE,
  createTab,
  importedTab,
  isUntouchedTab,
  pathBaseName,
  resolveOpenTarget,
  updateTab,
  type TabSet,
  type TabState,
} from "../core/tabs";

/** The dialog options the open/import commands pass to the injected dialog. */
export interface FileDialogOptions {
  /** Dialog title shown by the host. */
  title: string;
  /** These commands always open a single file. */
  multiple: false;
  /** Extension groups the host may filter on. */
  filters: { name: string; extensions: string[] }[];
}

/**
 * Everything the file controller reads or triggers. `App.tsx` binds these to
 * its refs, callbacks and Tauri adapters; the tests supply fakes.
 */
export interface FileCommandsDeps {
  /** True while any app dialog owns the screen. */
  isDialogOpen: () => boolean;
  /** True while another command owns the editor. */
  isBusy: () => boolean;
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
  /** Reads a chosen file as UTF-8 text. */
  readText: (path: string) => Promise<string>;
  /** Switches the editor to another tab. */
  activateTabById: (id: string) => void | Promise<void>;
  /** Shows the already-open notice. */
  setNotice: (notice: { title: string; message: string }) => void;
  /** Applies a recent-list change and persists it. */
  updateRecent: (transform: (list: string[]) => string[]) => void;
  /** File → New. */
  startNewDocument: () => void | Promise<void>;
  /** Saves the active tab; Save As asks for a destination. */
  saveActiveTab: (mode: "save" | "save-as") => void | Promise<unknown>;
  /** Shows or hides the Export dialog. */
  setExportOpen: (open: boolean) => void;
  /** Writes an export blob to a user-chosen file. */
  saveBlobAs: (blob: Blob, filename: string) => Promise<void>;
  /** Reports a user-visible error. */
  showError: (message: string) => void;
  /** Host file-open dialog; resolves to a path, a list, or `null`. */
  openDialog: (options: FileDialogOptions) => Promise<string | string[] | null>;
}

/** The public commands the app shell wires to the File menu and Export dialog. */
export interface FileCommands {
  /** Dispatches one File menu item, unless a dialog or command is running. */
  handleFileAction: (id: FileMenuId) => void;
  /** Writes an export without touching the active tab's document state. */
  exportDocument: (format: ExportFormat) => Promise<void>;
  /** File → Open: a `.ket`-only dialog, then the shared Open plumbing. */
  openKetFile: () => Promise<void>;
  /** File → Import: a structure dialog, then the shared Import plumbing. */
  importStructureFile: () => Promise<void>;
  /** Opens a remembered document, pruning it when it cannot be opened. */
  openRecentDocument: (path: string) => Promise<void>;
}

/** Serialises an unknown throwable into a readable message. */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 0 ? message : "unknown error";
}

/** The Save / Export helpers work on a document view of the active tab. */
function documentView(tab: TabState): DocumentState & { name: string | null } {
  return { path: tab.path, name: tab.name, format: "ket", dirty: tab.dirty };
}

/**
 * Creates the file controller over the injected environment.
 *
 * The returned object is stateless: every call reads the current editor, tab
 * set and flags through the dependencies, so one instance survives
 * re-renders. The dispatch table and the Export contract documented on this
 * module are what `App.tsx` relies on, so do not reorder the guard or the
 * dialog-close step.
 *
 * @param deps - dialog, editor, tab, saver and UI seams the controller drives.
 * @returns the File menu and Export commands used by the app shell.
 */
export function createFileCommands(deps: FileCommandsDeps): FileCommands {
  /**
   * Shared Open plumbing: commit and flush the outgoing tab, reuse an untouched
   * empty tab (else allocate one), load the file behind the loading flag, then
   * record the target tab, its snapshot and the new index. A dirty tab is never
   * replaced and Open never prompts.
   */
  const openFileIntoTab = async (
    chosen: string,
    build: (id: string, text: string) => TabState,
  ): Promise<boolean> => {
    const ketcher = deps.getKetcher();
    if (!ketcher || deps.busyRef.current) return false;

    deps.busyRef.current = true;
    try {
      const outgoing = activeTab(deps.getTabSet());
      const outgoingKet = await ketcher.getKet();
      const committed = updateTab(deps.getTabSet(), outgoing.id, { ket: outgoingKet });
      deps.setTabSet(committed);

      const outgoingTab = committed.tabs.find((tab) => tab.id === outgoing.id);
      if (outgoingTab) await deps.writeTabSnapshot(outgoingTab, Date.now());

      const text = await deps.readText(chosen);
      const reuse = outgoingTab !== undefined && isUntouchedTab(outgoingTab);
      const targetId = reuse ? outgoing.id : deps.allocateTabId();
      const target = build(targetId, text);

      await deps.loadTabIntoEditor(target);

      const next = reuse
        ? updateTab(deps.getTabSet(), targetId, {
            path: target.path,
            name: target.name,
            ket: target.ket,
            dirty: target.dirty,
          })
        : addTab(deps.getTabSet(), target);
      deps.setTabSet(next);

      const opened = next.tabs.find((tab) => tab.id === targetId);
      if (opened) await deps.writeTabSnapshot(opened, Date.now());
      await deps.writeTabIndex(
        next.tabs.map((entry) => entry.id),
        next.activeId,
      );
      deps.restartScheduler();
      return true;
    } catch (error) {
      deps.loadingRef.current = false;
      deps.showError(`Could not open ${chosen}: ${describeError(error)}`);
      return false;
    } finally {
      deps.busyRef.current = false;
    }
  };

  /**
   * A `.ket` file becomes the tab's document: it owns the path and stays clean.
   * A path already held by a tab is not opened again: that tab is activated and
   * the notice shows, before any file read (§5.10). The guard returns `true`
   * because the request is satisfied — a recent entry must not be pruned.
   */
  const openProject = async (path: string): Promise<boolean> => {
    const found = resolveOpenTarget(deps.getTabSet(), path);
    if (found.kind === "activate") {
      if (deps.getTabSet().activeId !== found.tabId) await deps.activateTabById(found.tabId);
      deps.setNotice({ title: "Already open", message: ALREADY_OPEN_MESSAGE });
      return true;
    }

    const opened = await openFileIntoTab(path, (id, text) =>
      createTab(id, {
        path,
        name: pathBaseName(path),
        ket: text,
        dirty: false,
      }),
    );
    // A remembered entry moves to the front when reopened (§5.9).
    if (opened) deps.updateRecent((list) => addRecent(list, path));
    return opened;
  };

  /**
   * Any other structure is imported clean: its content equals the source file,
   * so no `.ket` path backs it until the first Save As.
   */
  const importStructure = (path: string): Promise<boolean> =>
    openFileIntoTab(path, (id, text) => importedTab(id, text, pathBaseName(path)));

  /** A recent entry opens through Open; a missing file is pruned (§5.9). */
  const openRecentDocument = async (path: string): Promise<void> => {
    if (deps.isBusy()) return;
    const opened = await openProject(path);
    if (!opened) deps.updateRecent((list) => removeRecent(list, path));
  };

  const openKetFile = async (): Promise<void> => {
    if (!deps.getKetcher() || deps.isBusy()) return;

    try {
      const chosen = await deps.openDialog({
        title: "Open",
        multiple: false,
        filters: [{ name: "Ketcher files", extensions: ["ket"] }],
      });
      if (typeof chosen !== "string") return;

      await openProject(chosen);
    } catch (error) {
      deps.showError(`Could not open the file: ${describeError(error)}`);
    }
  };

  const importStructureFile = async (): Promise<void> => {
    if (!deps.getKetcher() || deps.isBusy()) return;

    try {
      const chosen = await deps.openDialog({
        title: "Import",
        multiple: false,
        filters: [{ name: "Structures", extensions: ["mol", "smi", "inchi", "sdf", "rxn"] }],
      });
      if (typeof chosen !== "string") return;

      await importStructure(chosen);
    } catch (error) {
      deps.showError(`Could not import the file: ${describeError(error)}`);
    }
  };

  return {
    openKetFile,
    importStructureFile,
    openRecentDocument,
    handleFileAction(id: FileMenuId): void {
      // One dialog or command at a time: a second File action while one runs
      // must not stack another dialog over the first.
      if (deps.isDialogOpen() || deps.isBusy()) return;

      switch (id) {
        case "new":
          void deps.startNewDocument();
          return;
        case "open":
          void openKetFile();
          return;
        case "import":
          void importStructureFile();
          return;
        case "save":
          void deps.saveActiveTab("save");
          return;
        case "save-as":
          void deps.saveActiveTab("save-as");
          return;
        case "export":
          deps.setExportOpen(true);
          return;
      }
    },
    async exportDocument(format: ExportFormat): Promise<void> {
      // The export dialog must close before the save dialog can appear.
      deps.setExportOpen(false);
      const ketcher = deps.getKetcher();
      if (!ketcher) return;

      try {
        // Export is a separate file: the tab's path, format and dirty flag are
        // unchanged.
        const tab = activeTab(deps.getTabSet());
        const view = documentView(tab);
        const { request } = applyExport(view, format);
        const name = exportFileName(view.path, request.extension, view.name);

        switch (request.source) {
          case "getMolfile": {
            const argument = request.argument === "v3000" ? "v3000" : "v2000";
            const text = await ketcher.getMolfile(argument);
            await deps.saveBlobAs(new Blob([text], { type: "chemical/x-mdl-molfile" }), name);
            break;
          }
          case "getSmiles": {
            const text = await ketcher.getSmiles();
            await deps.saveBlobAs(new Blob([text], { type: "chemical/x-daylight-smiles" }), name);
            break;
          }
          case "getInchi": {
            const text = await ketcher.getInchi();
            await deps.saveBlobAs(new Blob([text], { type: "chemical/x-inchi" }), name);
            break;
          }
          case "generateImage": {
            // Render through Indigo so the blob goes to the saver; `exportImage`
            // downloads directly and only supports SVG in Ketcher 3.18.
            const outputFormat = request.argument === "svg" ? "svg" : "png";
            const ket = await ketcher.getKet();
            const image = await ketcher.generateImage(ket, { outputFormat });
            await deps.saveBlobAs(image, name);
            break;
          }
        }
      } catch (error) {
        deps.showError(
          `Could not export ${format.toUpperCase()}: ${describeError(error)}. Try another format or another destination.`,
        );
      }
    },
  };
}
