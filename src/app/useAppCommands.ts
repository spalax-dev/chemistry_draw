/**
 * The command wiring for the application shell.
 *
 * It builds every dependency-injected controller the shell needs — the editor
 * lifecycle, Save, tab, File, backstage and close controllers — from the shared
 * state, refs and handlers, and returns their handlers under the names the
 * presentational shell already uses.
 *
 * It holds **no domain decisions of its own**. The rules live in the tested
 * controllers (`controllers/editorLifecycle.ts`, `controllers/saveController.ts`, `controllers/tabController.ts`,
 * `controllers/fileController.ts`, `controllers/backstageController.ts`, `controllers/closeController.ts`); this hook
 * only instantiates them with the live refs and mirrors the wrappers the shell
 * calls. The factories are built inside the handlers, never during render, so
 * each command reads the refs at call time; the one instance-per-render
 * factories (File) reuse the stable callbacks passed in.
 */

import { useCallback, useRef } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Ketcher } from "ketcher-core";

import type { AutosaveScheduler } from "../core/autosave";
import type { CloseChoice, ExportFormat } from "../core/document";
import type { FileMenuId } from "../core/fileMenu";
import type { SaveOutcome } from "../core/document";
import {
  clearDirtyTabSnapshots,
  clearTabSnapshot,
  writeTabIndex,
  writeTabSnapshot,
} from "../services/tabStore";
import { hasFileSaverHandler, saveBlobAs, writeTextFileAt } from "../services/fileSaver";
import type { LibraryTemplate } from "../core/templateLibrary";
import { cancelActiveTool, openStructureLibrary } from "../services/ketcherOptions";
import { createBackstageController } from "../controllers/backstageController";
import { createCloseCommands, type ClosePrompt } from "../controllers/closeController";
import { createEditorLifecycle } from "../controllers/editorLifecycle";
import { createFileCommands } from "../controllers/fileController";
import { createSaveCommands } from "../controllers/saveController";
import { createTabCommands } from "../controllers/tabController";
import type { ResolvedTabNaming } from "../core/tabNaming";
import type { TabSet, TabState } from "../core/tabs";

/** The shared state, refs and handlers the command controllers bind. */
export interface UseAppCommandsOptions {
  /** The mounted editor, read through its ref so handlers keep stable deps. */
  ketcherRef: { current: Ketcher | null };
  /** The per-tab autosave scheduler, read through its ref. */
  schedulerRef: { current: AutosaveScheduler | null };
  /** A save/file command is running. */
  busyRef: { current: boolean };
  /** A close is in progress. */
  closingRef: { current: boolean };
  /** True while a programmatic `setMolecule` runs. */
  loadingRef: { current: boolean };
  /** The live tab set, read through its ref during a handler. */
  tabsRef: { current: TabSet };
  /** Updates the rendered tab set and the handler mirror. */
  setTabs: (next: TabSet) => void;
  /** Allocates the next stable tab id. */
  allocateTabId: () => string;
  /** True while any app dialog owns the screen. */
  dialogOpenRef: { current: boolean };
  /** Opens or closes the Export dialog. */
  setExportOpen: (open: boolean) => void;
  /** Publishes the close prompt, or clears it. */
  setClosePrompt: (prompt: ClosePrompt | null) => void;
  /** Shows the already-open notice. */
  setNotice: (notice: { title: string; message: string } | null) => void;
  /** Reports a user-visible error. */
  showError: (text: string) => void;
  /** Shows or hides the start surface. */
  setBackstageOpen: (open: boolean) => void;
  /** Applies a recent-list change and persists it. */
  updateRecent: (transform: (list: string[]) => string[]) => void;
  /** Resolves the visible name/layer of one tab for dialog copy. */
  namingForTab: (tab: TabState) => ResolvedTabNaming;
  /** Builds the editable Save As `.ket` filename suggestion for one tab. */
  suggestedSaveAsName: (tab: TabState) => string;
}

/** The command handlers the shell renders and the effects bind. */
export interface UseAppCommandsResult {
  /** Loads a tab's content into the one editor without marking it dirty. */
  loadTabIntoEditor: (tab: TabState) => Promise<void>;
  /** Restarts the debounced autosave after a document change. */
  restartScheduler: () => void;
  /** Writes the active tab's snapshot, unless a guard or a tab change wins. */
  flushActiveTab: () => Promise<void>;
  /** Switches the editor to another tab. */
  activateTabById: (id: string) => Promise<void>;
  /** Saves the active tab; Save As asks for a destination. */
  saveActiveTab: (mode: "save" | "save-as") => Promise<SaveOutcome>;
  /** Routes a blob Ketcher asked to save; `.ket` writes the active tab. */
  saveRoutedBlob: (blob: Blob, filename: string) => Promise<void>;
  /** File → New and the New shortcut. */
  startNewDocument: () => Promise<void>;
  /** Cmd/Ctrl+Tab and Cmd/Ctrl+Shift+Tab. */
  cycleTabs: (direction: 1 | -1) => void;
  /** Dispatches one File menu item. */
  handleFileAction: (id: FileMenuId) => void;
  /** Writes an export without touching the active tab's document state. */
  exportDocument: (format: ExportFormat) => Promise<void>;
  /** File → Open: a `.ket`-only dialog, then the shared Open plumbing. */
  openKetFile: () => Promise<void>;
  /** File → Import: a structure dialog, then the shared Import plumbing. */
  importStructureFile: () => Promise<void>;
  /** Opens a remembered document, pruning it when it cannot be opened. */
  openRecentDocument: (path: string) => Promise<void>;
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
  handleMoreTemplates: () => void;
  /** Inserts a library template into a fresh tab, closing only on success. */
  insertTemplate: (template: LibraryTemplate) => Promise<void>;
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

/**
 * Binds the shell's command controllers.
 *
 * @param options the shared editor/tab refs, dialog setters and handlers.
 * @returns the command handlers the shell renders and the effects bind.
 */
export function useAppCommands({
  ketcherRef,
  schedulerRef,
  busyRef,
  closingRef,
  loadingRef,
  tabsRef,
  setTabs,
  allocateTabId,
  dialogOpenRef,
  setExportOpen,
  setClosePrompt,
  setNotice,
  showError,
  setBackstageOpen,
  updateRecent,
  namingForTab,
  suggestedSaveAsName,
}: UseAppCommandsOptions): UseAppCommandsResult {
  /** Holds the resolver of the pending close prompt. */
  const closeChoiceRef = useRef<((choice: CloseChoice) => void) | null>(null);

  /**
   * The single-editor lifecycle lives in `controllers/editorLifecycle.ts`; this factory
   * binds the mounted editor, the live tab set and the closing/busy/loading
   * flags. It is built inside the handlers, never during render, so the refs
   * are read only when a command runs. The flush guard order and the load/switch
   * contract are documented on that module.
   */
  const makeEditorLifecycle = useCallback(
    () =>
      createEditorLifecycle({
        getKetcher: () => ketcherRef.current,
        getTabSet: () => tabsRef.current,
        setTabSet: setTabs,
        loadingRef,
        busyRef,
        closingRef,
        getScheduler: () => schedulerRef.current,
        writeTabSnapshot,
        writeTabIndex,
        cancelActiveTool,
        showError,
        now: Date.now,
      }),
    [busyRef, closingRef, ketcherRef, loadingRef, schedulerRef, setTabs, showError, tabsRef],
  );

  const loadTabIntoEditor = useCallback(
    (tab: TabState) => makeEditorLifecycle().loadTabIntoEditor(tab),
    [makeEditorLifecycle],
  );
  const restartScheduler = useCallback(
    () => makeEditorLifecycle().restartScheduler(),
    [makeEditorLifecycle],
  );
  const flushActiveTab = useCallback(
    () => makeEditorLifecycle().flushActiveTab(),
    [makeEditorLifecycle],
  );
  const activateTabById = useCallback(
    (id: string) => makeEditorLifecycle().activateTabById(id),
    [makeEditorLifecycle],
  );

  /**
   * Save holds the destination and `.ket` rules in `controllers/saveController.ts`; this
   * factory binds the editor, the tab set, the dialogs, the saver and
   * `setTabs`. It is built inside the handlers so each call reads the live refs.
   */
  const makeSaveCommands = useCallback(
    () =>
      createSaveCommands({
        getKetcher: () => ketcherRef.current,
        busyRef,
        getTabSet: () => tabsRef.current,
        setTabSet: setTabs,
        isDesktop: isTauri,
        hasHandler: hasFileSaverHandler,
        saveDialog,
        saveBlobAs,
        writeTextFileAt,
        setNotice,
        updateRecent,
        writeTabSnapshot,
        showError,
        now: Date.now,
        suggestSaveAsName: suggestedSaveAsName,
      }),
    [
      busyRef,
      ketcherRef,
      setTabs,
      showError,
      suggestedSaveAsName,
      updateRecent,
      setNotice,
      tabsRef,
    ],
  );
  const saveActiveTab = useCallback(
    (mode: "save" | "save-as") => makeSaveCommands().saveActiveTab(mode),
    [makeSaveCommands],
  );
  const saveRoutedBlob = useCallback(
    (blob: Blob, filename: string) => makeSaveCommands().saveRoutedBlob(blob, filename),
    [makeSaveCommands],
  );

  /**
   * Tab commands live in `controllers/tabController.ts`; this factory binds the editor, the
   * live tab set, the flags and the tab store. It is built inside the handlers
   * so each call reads the current refs. The new-document and cycle rules are
   * documented on that module.
   */
  const makeTabCommands = useCallback(
    () =>
      createTabCommands({
        getKetcher: () => ketcherRef.current,
        busyRef,
        loadingRef,
        getTabSet: () => tabsRef.current,
        setTabSet: setTabs,
        allocateTabId,
        loadTabIntoEditor,
        restartScheduler,
        writeTabSnapshot,
        writeTabIndex,
        showError,
        activateTabById,
        now: Date.now,
      }),
    [
      activateTabById,
      allocateTabId,
      busyRef,
      ketcherRef,
      loadTabIntoEditor,
      loadingRef,
      restartScheduler,
      setTabs,
      showError,
      tabsRef,
    ],
  );
  const startNewDocument = useCallback(
    () => makeTabCommands().startNewDocument(),
    [makeTabCommands],
  );
  const cycleTabs = useCallback(
    (direction: 1 | -1) => makeTabCommands().cycleTabs(direction),
    [makeTabCommands],
  );

  /**
   * File commands live in `controllers/fileController.ts`; this factory binds the editor,
   * the tab set, the file dialogs and the saver. It is built once from stable
   * callbacks, so one instance serves every render.
   */
  const makeFileCommands = useCallback(
    () =>
      createFileCommands({
        isDialogOpen: () => dialogOpenRef.current,
        isBusy: () => busyRef.current,
        getKetcher: () => ketcherRef.current,
        getTabSet: () => tabsRef.current,
        setTabSet: setTabs,
        loadingRef,
        busyRef,
        allocateTabId,
        loadTabIntoEditor,
        restartScheduler,
        writeTabSnapshot,
        writeTabIndex,
        readText: readTextFile,
        activateTabById,
        setNotice,
        updateRecent,
        startNewDocument,
        saveActiveTab,
        setExportOpen,
        saveBlobAs,
        showError,
        openDialog,
      }),
    [
      activateTabById,
      allocateTabId,
      busyRef,
      dialogOpenRef,
      ketcherRef,
      loadTabIntoEditor,
      loadingRef,
      restartScheduler,
      saveActiveTab,
      setExportOpen,
      setNotice,
      setTabs,
      showError,
      startNewDocument,
      tabsRef,
      updateRecent,
    ],
  );
  const handleFileAction = useCallback(
    (id: FileMenuId) => makeFileCommands().handleFileAction(id),
    [makeFileCommands],
  );
  const exportDocument = useCallback(
    (format: ExportFormat) => makeFileCommands().exportDocument(format),
    [makeFileCommands],
  );
  const openKetFile = useCallback(() => makeFileCommands().openKetFile(), [makeFileCommands]);
  const importStructureFile = useCallback(
    () => makeFileCommands().importStructureFile(),
    [makeFileCommands],
  );
  const openRecentDocument = useCallback(
    (path: string) => makeFileCommands().openRecentDocument(path),
    [makeFileCommands],
  );

  /**
   * Backstage commands live in `controllers/backstageController.ts`; this factory binds the
   * editor, the tab set and the file handlers. It is built inside the handlers,
   * never during render, so the refs are read only when a command runs. The
   * overlay ordering (cancel before open, close before New/Open/Import/switch,
   * close only after a successful insert) is documented on that module.
   */
  const makeBackstageController = useCallback(
    () =>
      createBackstageController({
        getKetcher: () => ketcherRef.current,
        getTabSet: () => tabsRef.current,
        setTabSet: setTabs,
        loadingRef,
        busyRef,
        allocateTabId,
        loadTabIntoEditor,
        restartScheduler,
        writeTabSnapshot,
        writeTabIndex,
        now: Date.now,
        cancelActiveTool,
        setBackstageOpen,
        startNewDocument,
        openKetFile,
        importStructureFile,
        openRecentDocument,
        updateRecent,
        activateTabById,
        openStructureLibrary,
        showError,
        requestFrame: (callback) => requestAnimationFrame(callback),
      }),
    [
      activateTabById,
      allocateTabId,
      busyRef,
      importStructureFile,
      ketcherRef,
      loadTabIntoEditor,
      loadingRef,
      openKetFile,
      openRecentDocument,
      restartScheduler,
      setTabs,
      setBackstageOpen,
      showError,
      startNewDocument,
      tabsRef,
      updateRecent,
    ],
  );

  const openBackstage = useCallback(
    () => makeBackstageController().openBackstage(),
    [makeBackstageController],
  );
  const closeBackstage = useCallback(
    () => makeBackstageController().closeBackstage(),
    [makeBackstageController],
  );
  const handleBackstageNew = useCallback(
    () => makeBackstageController().handleBackstageNew(),
    [makeBackstageController],
  );
  const handleBackstageOpen = useCallback(
    () => makeBackstageController().handleBackstageOpen(),
    [makeBackstageController],
  );
  const handleBackstageImport = useCallback(
    () => makeBackstageController().handleBackstageImport(),
    [makeBackstageController],
  );
  const handleBackstageOpenRecent = useCallback(
    (path: string) => makeBackstageController().handleBackstageOpenRecent(path),
    [makeBackstageController],
  );
  const handleBackstageRemoveRecent = useCallback(
    (path: string) => makeBackstageController().handleBackstageRemoveRecent(path),
    [makeBackstageController],
  );
  const handleBackstageSwitchTab = useCallback(
    (id: string) => makeBackstageController().handleBackstageSwitchTab(id),
    [makeBackstageController],
  );
  const handleMoreTemplates = useCallback(
    () => makeBackstageController().handleMoreTemplates(),
    [makeBackstageController],
  );
  const insertTemplate = useCallback(
    (template: LibraryTemplate) => makeBackstageController().insertTemplate(template),
    [makeBackstageController],
  );

  /**
   * Close holds the prompt answers and the scheduler freeze/resume in
   * `controllers/closeController.ts`; this factory binds the live tabs, flags, scheduler,
   * snapshot erasers, window and error reporter. It is built inside the
   * handlers so each call reads the current refs.
   */
  const makeCloseCommands = useCallback(
    () =>
      createCloseCommands({
        getTabSet: () => tabsRef.current,
        setTabSet: setTabs,
        busyRef,
        closingRef,
        loadingRef,
        getScheduler: () => schedulerRef.current,
        setClosePrompt,
        closeChoiceRef,
        clearDirtyTabSnapshots,
        clearTabSnapshot,
        writeTabIndex,
        saveActiveTab,
        activateTabById,
        allocateTabId,
        loadTabIntoEditor,
        restartScheduler,
        window: { destroy: () => getCurrentWindow().destroy() },
        showError,
        displayNameForTab: (tab) => namingForTab(tab).name,
      }),
    [
      activateTabById,
      allocateTabId,
      busyRef,
      closingRef,
      loadTabIntoEditor,
      loadingRef,
      namingForTab,
      restartScheduler,
      saveActiveTab,
      schedulerRef,
      setClosePrompt,
      setTabs,
      showError,
      tabsRef,
    ],
  );
  const askCloseChoice = useCallback(
    (prompt: ClosePrompt) => makeCloseCommands().askCloseChoice(prompt),
    [makeCloseCommands],
  );
  const answerCloseChoice = useCallback(
    (choice: CloseChoice) => makeCloseCommands().answerCloseChoice(choice),
    [makeCloseCommands],
  );
  const handleCloseRequest = useCallback(
    (event: { preventDefault: () => void }) => makeCloseCommands().handleCloseRequest(event),
    [makeCloseCommands],
  );
  const closeTabById = useCallback(
    (id: string) => makeCloseCommands().closeTabById(id),
    [makeCloseCommands],
  );
  const destroyWindow = useCallback(() => makeCloseCommands().destroyWindow(), [makeCloseCommands]);

  return {
    loadTabIntoEditor,
    restartScheduler,
    flushActiveTab,
    activateTabById,
    saveActiveTab,
    saveRoutedBlob,
    startNewDocument,
    cycleTabs,
    handleFileAction,
    exportDocument,
    openKetFile,
    importStructureFile,
    openRecentDocument,
    openBackstage,
    closeBackstage,
    handleBackstageNew,
    handleBackstageOpen,
    handleBackstageImport,
    handleBackstageOpenRecent,
    handleBackstageRemoveRecent,
    handleBackstageSwitchTab,
    handleMoreTemplates,
    insertTemplate,
    askCloseChoice,
    answerCloseChoice,
    handleCloseRequest,
    closeTabById,
    destroyWindow,
  };
}
