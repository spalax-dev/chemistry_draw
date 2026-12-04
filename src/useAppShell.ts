/**
 * The application shell: every piece of state, ref, effect and command wiring
 * the app owns, returned as one typed object.
 *
 * It keeps the Ketcher mount and lifecycle, the tab set and dirty tracking, the
 * debounced per-tab autosave, the window/tab close guards, the recent-document
 * list and the backstage data. `App.tsx` is only a composition root: it calls
 * this hook and hands the result to the presentational `AppView`. I/O stays in
 * the imported modules; this hook wires them to the editor and the window.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { RemoteStructServiceProvider, type Ketcher } from "ketcher-core";
import { message } from "@tauri-apps/plugin-dialog";
import { isTauri } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { getCurrentWindow } from "@tauri-apps/api/window";

import type { CloseChoice, ExportFormat } from "./document";
import { createAutosaveScheduler, type AutosaveScheduler } from "./autosave";
import { describeError, friendly } from "./appErrors";
import { resolveApiBase, type IndigoInfo } from "./indigoInfo";
import { libraryBuild, loadLibraryTemplates } from "./structureLibrary";
import { activeTab, closeTab, updateTab, type TabState } from "./tabs";
import {
  clearDirtyTabSnapshots,
  clearTabSnapshot,
  writeTabIndex,
  writeTabSnapshot,
} from "./tabStore";
import {
  hasFileSaverHandler,
  registerFileSaver,
  resetFileSaver,
  saveBlobAs,
  writeTextFileAt,
} from "./fileSaver";
import { previewKetWithoutSgroups, type LibraryTemplate } from "./templateLibrary";
import { applyKetcherAppOptions, cancelActiveTool, openStructureLibrary } from "./ketcherOptions";
import { createBackstageController } from "./backstageController";
import { createCloseCommands } from "./closeCommands";
import { createEditorLifecycle } from "./editorLifecycle";
import { createFileCommands } from "./fileCommands";
import { createSaveCommands } from "./saveCommands";
import {
  createTabCommands,
  highestTabNumber,
  restoredTabSet,
  windowTitleTarget,
} from "./tabCommands";
import { matchShortcut } from "./shortcuts";
import { useDialogs } from "./useDialogs";
import { useRecents } from "./useRecents";
import { useTabs } from "./useTabs";
import type { FileMenuId } from "./fileMenu";

/**
 * Builds the app shell. All hooks are unconditional so call order is stable
 * across renders; the returned object is handed to `AppView` as its only prop.
 *
 * @returns the observable state, the command handlers and the render data the
 * presentational shell needs.
 */
export function useAppShell() {
  const lastError = useRef<{ msg: string; at: number }>({ msg: "", at: 0 });
  const [ready, setReady] = useState(false);
  const [provider, setProvider] = useState<RemoteStructServiceProvider | null>(null);
  /** The backstage is the start surface, so every launch begins here. */
  const [backstageOpen, setBackstageOpen] = useState(true);
  const [indigoInfo, setIndigoInfo] = useState<IndigoInfo>({ version: null, port: null });
  /** The resolved sidecar base (`http://127.0.0.1:<port>/v2/`), null until ready. */
  const [apiBase, setApiBase] = useState<string | null>(null);

  const ketcherRef = useRef<Ketcher | null>(null);
  /**
   * The real Structure Library entries, `null` until the deferred build lands
   * (§5.11). Welcome paints skeletons meanwhile and later opens reuse the cache.
   */
  const [templates, setTemplates] = useState<LibraryTemplate[] | null>(null);
  /** Mirrors `templates` so the retry effect reads it without a dependency. */
  const templatesRef = useRef<LibraryTemplate[] | null>(null);

  // The library is read once the editor reports ready, after paint.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void loadLibraryTemplates().then((entries) => {
      if (cancelled) return;
      templatesRef.current = entries;
      setTemplates(entries);
    });
    return () => {
      cancelled = true;
    };
  }, [ready]);

  // A later backstage open retries an empty library build. The effect is keyed
  // on the open flag and readiness, never on `templates`, so an again-empty
  // read cannot loop; `libraryBuild` makes a concurrent retry a no-op and
  // `templates` returns to `null` so the skeletons stay while the retry runs.
  useEffect(() => {
    if (!backstageOpen || !ready) return;
    if (libraryBuild !== null) return;
    const current = templatesRef.current;
    if (current === null || current.length > 0) return;

    templatesRef.current = null;
    setTemplates(null);
    void loadLibraryTemplates().then((entries) => {
      templatesRef.current = entries;
      setTemplates(entries);
    });
  }, [backstageOpen, ready]);

  const { tabSet, tabsRef, nextTabIdRef, restorePromise, setTabs, allocateTabId } = useTabs();

  const {
    exportOpen,
    setExportOpen,
    closeExport,
    closePrompt,
    setClosePrompt,
    errorText,
    showError,
    clearError,
    notice,
    setNotice,
    clearNotice,
    fileMenuOpen,
    fileMenuOpenRef,
    setFileMenuOpen,
    handleFileMenuOpenChange,
    dialogOpenRef,
  } = useDialogs({ backstageOpen });

  const closeChoiceRef = useRef<((choice: CloseChoice) => void) | null>(null);
  const busyRef = useRef(false);
  const closingRef = useRef(false);
  /** True while a programmatic `setMolecule` runs; change events are ignored. */
  const loadingRef = useRef(false);
  const schedulerRef = useRef<AutosaveScheduler | null>(null);

  useEffect(() => {
    let cancelled = false;
    resolveApiBase().then(({ apiBase, info }) => {
      if (cancelled) return;
      console.info("[chemistry-draw] Indigo API:", apiBase);
      setApiBase(apiBase);
      setProvider(new RemoteStructServiceProvider(apiBase));
      setIndigoInfo(info);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleInit = useCallback((ketcher: Ketcher) => {
    ketcherRef.current = ketcher;
    // Ketcher 3.21 narrowed `editor.options()` to render options: `app` is
    // Redux store state, read by the server-backed toolbar controls. Enable
    // server mode through the option-store adapter instead of rebuilding the
    // render; the canvas, selection and undo history are left untouched.
    if (!applyKetcherAppOptions(ketcher, { server: true })) {
      console.warn(
        "[chemistry-draw] could not enable Ketcher server mode; server-backed controls stay disabled.",
      );
    }
    setReady(true);
  }, []);

  /**
   * The Recent structures previews live in `useRecents.ts`; it owns the recent
   * paths, their persisted list and the Welcome rows. The editor is read through
   * `ketcherRef` so its effect keeps the same dependency array as before.
   */
  const { recent, recentRows, recentRowsLoading, updateRecent } = useRecents({
    backstageOpen,
    ready,
    apiBase,
    ketcherRef,
  });

  /**
   * Renders one library entry's KET to a preview object URL through Ketcher.
   * Only the copy drops its SGroups: the card still inserts the original KET.
   */
  const renderTemplatePreview = useCallback(async (ket: string): Promise<string> => {
    const ketcher = ketcherRef.current;
    if (!ketcher) throw new Error("The editor is not ready to render a template preview.");
    const previewKet = previewKetWithoutSgroups(ket);
    const image = await ketcher.generateImage(previewKet, { outputFormat: "svg" });
    return URL.createObjectURL(image);
  }, []);

  const handleError = useCallback((raw: unknown) => {
    const msg = typeof raw === "string" ? raw : String(raw);
    console.error("Ketcher error:", msg);
    const now = Date.now();
    if (msg === lastError.current.msg && now - lastError.current.at < 5000) return;
    lastError.current = { msg, at: now };
    const hint = friendly(msg);
    const text = hint || msg;
    const title = hint ? "Structure problem" : "Error";
    message(text, { title, kind: "error" }).catch(() => {
      alert(`${title}: ${text}`);
    });
  }, []);

  // Window title mirrors the active tab and keeps `tabTitle`'s dirty marker;
  // only the desktop shell writes it (see `tabCommands.ts`).
  useEffect(() => {
    const title = windowTitleTarget(tabSet, isTauri());
    if (title === null) return;
    getCurrentWindow()
      .setTitle(title)
      .catch((error) => console.warn("[chemistry-draw] could not set the window title:", error));
  }, [tabSet]);

  /**
   * The single-editor lifecycle lives in `editorLifecycle.ts`; this factory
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
    [setTabs, showError, tabsRef],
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
   * Save holds the destination and `.ket` rules in `saveCommands.ts`; this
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
      }),
    [setTabs, showError, updateRecent, setNotice, tabsRef],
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
   * Tab commands live in `tabCommands.ts`; this factory binds the editor, the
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
      loadTabIntoEditor,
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
   * File commands live in `fileCommands.ts`; this factory binds the editor,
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
      dialogOpenRef,
      loadTabIntoEditor,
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
   * Backstage commands live in `backstageController.ts`; this factory binds the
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
      importStructureFile,
      loadTabIntoEditor,
      openKetFile,
      openRecentDocument,
      restartScheduler,
      setTabs,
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
   * `closeCommands.ts`; this factory binds the live tabs, flags, scheduler,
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
      }),
    [
      activateTabById,
      allocateTabId,
      loadTabIntoEditor,
      restartScheduler,
      saveActiveTab,
      setClosePrompt,
      setTabs,
      showError,
      tabsRef,
    ],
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

  // Restore the tab set silently once the editor exists, then show its content.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    // Also swallow any change event the editor emits while it settles, so a
    // fresh empty tab is not dirtied before the restore lands.
    loadingRef.current = true;

    void (async () => {
      try {
        const restored = await restorePromise.catch(() => null);
        if (cancelled) return;

        const set = restoredTabSet(restored, allocateTabId());
        // Keep newly allocated ids ahead of the restored ones.
        nextTabIdRef.current = Math.max(nextTabIdRef.current - 1, highestTabNumber(set)) + 1;

        setTabs(set);

        // A snapshot can pass the validator and still fail to load (a `.ket`
        // dialog, a structure the server rejects). Drop that tab and keep the
        // app usable with the remaining tabs, or one empty tab.
        try {
          await loadTabIntoEditor(activeTab(set));
        } catch (error) {
          console.warn("[chemistry-draw] could not restore the active tab:", error);
          if (cancelled) return;

          const droppedId = set.activeId;
          const fallback = closeTab(set, droppedId, allocateTabId());
          setTabs(fallback);
          try {
            await loadTabIntoEditor(activeTab(fallback));
          } catch (inner) {
            console.warn("[chemistry-draw] could not load the fallback tab:", inner);
          }
          await clearTabSnapshot(droppedId).catch(() => undefined);
          setTabs(tabsRef.current);
        }

        await writeTabIndex(
          tabsRef.current.tabs.map((tab) => tab.id),
          tabsRef.current.activeId,
        ).catch((error) => console.warn("[chemistry-draw] could not write the tab index:", error));
      } finally {
        if (!cancelled) {
          loadingRef.current = false;
        }
      }
    })();

    return () => {
      cancelled = true;
      loadingRef.current = false;
    };
  }, [ready, restorePromise, allocateTabId, loadTabIntoEditor, setTabs, nextTabIdRef, tabsRef]);

  // Editor wiring: dirty tracking, per-tab autosave and the close guard.
  useEffect(() => {
    if (!ready) return;
    const ketcher = ketcherRef.current;
    if (!ketcher) return;

    const desktop = isTauri();
    const scheduler = desktop
      ? createAutosaveScheduler({
          isDirty: () => activeTab(tabsRef.current).dirty,
          write: () => void flushActiveTab(),
        })
      : null;
    schedulerRef.current = scheduler;

    const onChange = () => {
      // A programmatic load is not a user edit: never dirty the incoming tab.
      if (loadingRef.current) return;
      scheduler?.notifyChange();

      const tab = activeTab(tabsRef.current);
      if (!tab.dirty) setTabs(updateTab(tabsRef.current, tab.id, { dirty: true }));
    };

    ketcher.changeEvent.add(onChange);
    scheduler?.start();

    let cancelled = false;
    let unlisten: (() => void) | null = null;

    if (desktop) {
      void getCurrentWindow()
        .onCloseRequested(handleCloseRequest)
        .then((stop) => {
          if (cancelled) stop();
          else unlisten = stop;
        })
        .catch((error) => console.warn("[chemistry-draw] close guard unavailable:", error));
    }

    return () => {
      cancelled = true;
      scheduler?.stop();
      schedulerRef.current = null;
      ketcher.changeEvent.remove(onChange);
      unlisten?.();
    };
  }, [ready, handleCloseRequest, flushActiveTab, setTabs, tabsRef]);

  // Ketcher's native Save As and image save call the aliased `file-saver`;
  // this handler routes the blob once the editor is ready.
  useEffect(() => {
    if (!ready) return;

    registerFileSaver({
      handle: saveRoutedBlob,
      onError: (error) =>
        showError(
          `Could not save the file: ${describeError(error)}. Check that the folder is writable and try again.`,
        ),
    });

    return () => resetFileSaver();
  }, [ready, saveRoutedBlob, showError]);

  // Document shortcuts. Ketcher binds its hotkeys on the editor container in the
  // bubble phase (`initKeydownListener`, `ketcher-react/dist/index.js`), so this
  // listener runs in the capture phase and stops the event before Ketcher sees
  // it: `preventDefault()` alone would leave its native Save As dialog opening
  // (§5.9). `matchShortcut` owns the decision and always consumes a matched
  // combination, even while a dialog is open or a save is running, so a repeated
  // shortcut never falls through to Ketcher. Only the command is skipped then.
  useEffect(() => {
    if (!ready) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const match = matchShortcut({
        ctrlOrMeta: event.ctrlKey || event.metaKey,
        alt: event.altKey,
        shift: event.shiftKey,
        key: event.key,
        dialogOpen: dialogOpenRef.current,
        busy: busyRef.current,
        fileMenuOpen: fileMenuOpenRef.current,
      });
      if (match === null) return;

      if (match.consume) {
        event.preventDefault();
        event.stopPropagation();
      }

      switch (match.command) {
        case "dismiss-file-menu":
          fileMenuOpenRef.current = false;
          setFileMenuOpen(false);
          return;
        case "close-tab":
          void closeTabById(tabsRef.current.activeId);
          return;
        case "new":
        case "new-tab":
          void startNewDocument();
          return;
        case "next-tab":
          cycleTabs(1);
          return;
        case "prev-tab":
          cycleTabs(-1);
          return;
        case "open":
          void openKetFile();
          return;
        case "save":
          void saveActiveTab("save");
          return;
        case "save-as":
          void saveActiveTab("save-as");
          return;
        case "none":
          return;
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    ready,
    saveActiveTab,
    openKetFile,
    startNewDocument,
    closeTabById,
    cycleTabs,
    dialogOpenRef,
    fileMenuOpenRef,
    setFileMenuOpen,
    tabsRef,
  ]);

  return {
    tabSet,
    recent,
    fileMenuOpen,
    handleFileMenuOpenChange,
    handleFileAction,
    openRecentDocument,
    activateTabById,
    closeTabById,
    startNewDocument,
    provider,
    handleError,
    handleInit,
    backstageOpen,
    openBackstage,
    closeBackstage,
    handleBackstageNew,
    handleBackstageImport,
    handleBackstageOpen,
    insertTemplate,
    handleMoreTemplates,
    templates,
    renderTemplatePreview,
    ready,
    recentRows,
    recentRowsLoading,
    handleBackstageOpenRecent,
    handleBackstageRemoveRecent,
    handleBackstageSwitchTab,
    indigoInfo,
    exportOpen,
    closeExport,
    exportDocument,
    closePrompt,
    answerCloseChoice,
    errorText,
    clearError,
    notice,
    clearNotice,
  };
}

/** The single typed object `AppView` receives as its props. */
export type AppShell = ReturnType<typeof useAppShell>;
