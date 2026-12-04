/**
 * Application shell: the React component that owns the single Ketcher editor
 * and every lifecycle concern around it.
 *
 * It mounts and unmounts the editor, tracks the dirty state of the active tab,
 * runs the debounced per-tab autosave, installs the window and tab close guards,
 * and owns the tab set. It also composes the surrounding chrome: the
 * `TabStrip` with the `FileMenu`, the start `Backstage`, and the export,
 * close-guard, error and notice dialogs.
 *
 * I/O stays in the imported modules (`document.ts`, `tabs.ts`, `tabStore.ts`,
 * `fileSaver.ts`); this file only wires them to the editor and the window.
 */

import "ketcher-react/dist/index.css";

import { useCallback, useEffect, useRef, useState } from "react";
import { Editor } from "ketcher-react";
import { RemoteStructServiceProvider, type CheckTypes, type Ketcher } from "ketcher-core";
import { message } from "@tauri-apps/plugin-dialog";
import { isTauri } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { getCurrentWindow } from "@tauri-apps/api/window";

import packageJson from "../package.json";
import type { CloseChoice, ExportFormat } from "./document";
import { createAutosaveScheduler, type AutosaveScheduler } from "./autosave";
import { describeError, friendly } from "./appErrors";
import { resolveApiBase, type IndigoInfo } from "./indigoInfo";
import { libraryBuild, loadLibraryTemplates } from "./structureLibrary";
import {
  activeTab,
  addTab,
  closeTab,
  createTab,
  emptyTabSet,
  EMPTY_KET,
  isEmptyCanvasKet,
  newDocumentTarget,
  tabTitle,
  updateTab,
  type TabSet,
  type TabState,
} from "./tabs";
import {
  clearDirtyTabSnapshots,
  clearTabSnapshot,
  readTabSet,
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
import { CloseGuardDialog, ErrorDialog, ExportDialog, NoticeDialog } from "./ui/DocumentDialogs";
import { Backstage } from "./ui/Backstage";
import { EDITOR_BUTTONS } from "./ui/editorButtons";
import { FileMenu } from "./ui/FileMenu";
import { TabStrip } from "./ui/TabStrip";
import { loadRecent, saveRecent } from "./recent";
import { loadRecentStructures, type RecentRow } from "./recentStructures";
import { previewKetWithoutSgroups, type LibraryTemplate } from "./templateLibrary";
import { applyKetcherAppOptions, cancelActiveTool, openStructureLibrary } from "./ketcherOptions";
import { createBackstageController } from "./backstageController";
import { createCloseCommands, type ClosePrompt } from "./closeCommands";
import { createEditorLifecycle } from "./editorLifecycle";
import { createFileCommands } from "./fileCommands";
import { createSaveCommands } from "./saveCommands";
import type { FileMenuId } from "./fileMenu";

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

/**
 * Root of the application.
 *
 * Owns the Ketcher mount from `onInit` to unmount, marks the active tab dirty on
 * real user edits, schedules autosave, and installs the window/tab close guard.
 * Restores the persisted tab set on launch and keeps the window title in sync.
 * Composes `TabStrip`, `FileMenu`, `Editor`, `Backstage` and the dialogs.
 */
function App() {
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
  const [tabSet, setTabSetState] = useState<TabSet>(() => emptyTabSet("tab-1"));
  const tabsRef = useRef(tabSet);
  const nextTabIdRef = useRef(1);
  /** Started before the editor initializes, resolved once it is ready. */
  const [restorePromise] = useState(() => readTabSet());

  /** Remembered `.ket` paths, newest first (`docs/architecture.md` §5.9). */
  const [recent, setRecent] = useState<string[]>(() => loadRecent());
  const recentRef = useRef<string[]>(recent);
  /** Welcome's Recent structures rows and their in-flight flag (§5.11). */
  const [recentRows, setRecentRows] = useState<RecentRow[]>([]);
  const [recentRowsLoading, setRecentRowsLoading] = useState(false);

  const [exportOpen, setExportOpen] = useState(false);
  const [closePrompt, setClosePrompt] = useState<ClosePrompt | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  /** Already-open notice (§5.10); the caller supplies title and message. */
  const [notice, setNotice] = useState<{ title: string; message: string } | null>(null);

  const closeChoiceRef = useRef<((choice: CloseChoice) => void) | null>(null);
  const dialogOpenRef = useRef(false);
  const busyRef = useRef(false);
  const closingRef = useRef(false);
  /** The File popup is open; keyboard shortcuts close it like a dialog. */
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuOpenRef = useRef(false);
  /** True while a programmatic `setMolecule` runs; change events are ignored. */
  const loadingRef = useRef(false);
  const schedulerRef = useRef<AutosaveScheduler | null>(null);

  /** Updates both the rendered state and the value event handlers read. */
  const setTabs = useCallback((next: TabSet) => {
    tabsRef.current = next;
    setTabSetState(next);
  }, []);

  const showError = useCallback((text: string) => setErrorText(text), []);

  /** Applies a recent-list change, persists it, and repaints the menu. */
  const updateRecent = useCallback((transform: (list: string[]) => string[]) => {
    const next = transform(recentRef.current);
    recentRef.current = next;
    saveRecent(next);
    setRecent(next);
  }, []);

  const allocateTabId = useCallback(() => `tab-${nextTabIdRef.current++}`, []);

  /** Keeps the rendered File menu and the shortcut handler in sync. */
  const handleFileMenuOpenChange = useCallback((open: boolean) => {
    fileMenuOpenRef.current = open;
    setFileMenuOpen(open);
  }, []);

  // Keep the keydown handler aware of the dialogs without re-subscribing.
  const dialogsOpen =
    backstageOpen || exportOpen || closePrompt !== null || errorText !== null || notice !== null;
  useEffect(() => {
    dialogOpenRef.current = dialogsOpen;
  }, [dialogsOpen]);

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
  }, [backstageOpen, recent, ready, apiBase]);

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

  // Window title mirrors the active tab and keeps `tabTitle`'s dirty marker.
  useEffect(() => {
    if (!isTauri()) return;
    getCurrentWindow()
      .setTitle(tabTitle(activeTab(tabSet)))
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
    [setTabs, showError],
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
    [setTabs, showError, updateRecent],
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
   * New reuses an untouched empty active tab, so an empty canvas is never
   * stacked on top of itself; any document or edit opens a new tab. The
   * decision is made before `getKet`, so the reuse branch never commits or
   * flushes the outgoing tab (the canvas may hold a stale structure after a
   * commit, which the semantic empty check catches).
   */
  const startNewDocument = useCallback(async () => {
    const ketcher = ketcherRef.current;
    if (!ketcher || busyRef.current) return;

    busyRef.current = true;
    try {
      const outgoing = activeTab(tabsRef.current);
      const target = newDocumentTarget(tabsRef.current);

      if (target.kind === "reuse") {
        // The reused tab is empty by definition; reload only if the canvas
        // still carries a structure, behind the loading flag.
        if (!isEmptyCanvasKet(await ketcher.getKet())) {
          loadingRef.current = true;
          try {
            await ketcher.setMolecule(EMPTY_KET);
          } finally {
            loadingRef.current = false;
          }
        }

        const next = updateTab(tabsRef.current, target.tabId, {
          path: null,
          name: null,
          dirty: false,
          ket: EMPTY_KET,
        });
        setTabs(next);

        const reused = next.tabs.find((tab) => tab.id === target.tabId);
        if (reused) await writeTabSnapshot(reused, Date.now());
        await writeTabIndex(
          next.tabs.map((entry) => entry.id),
          next.activeId,
        );
        restartScheduler();
        return;
      }

      const ket = await ketcher.getKet();
      const committed = updateTab(tabsRef.current, outgoing.id, { ket });
      setTabs(committed);

      const outgoingTab = committed.tabs.find((tab) => tab.id === outgoing.id);
      if (outgoingTab) await writeTabSnapshot(outgoingTab, Date.now());

      const tab = createTab(allocateTabId());
      await loadTabIntoEditor(tab);
      const next = addTab(tabsRef.current, tab);
      setTabs(next);

      await writeTabSnapshot(tab, Date.now());
      await writeTabIndex(
        next.tabs.map((entry) => entry.id),
        next.activeId,
      );
      restartScheduler();
    } catch (error) {
      loadingRef.current = false;
      showError(`Could not start a new document: ${describeError(error)}`);
    } finally {
      busyRef.current = false;
    }
  }, [allocateTabId, loadTabIntoEditor, restartScheduler, setTabs, showError]);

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
      loadTabIntoEditor,
      restartScheduler,
      saveActiveTab,
      setTabs,
      showError,
      startNewDocument,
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
      setTabs,
      showError,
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

  /** Cycles to the next (or previous) tab in strip order. */
  const cycleTabs = useCallback(
    (direction: 1 | -1) => {
      const set = tabsRef.current;
      if (set.tabs.length < 2) return;

      const index = set.tabs.findIndex((tab) => tab.id === set.activeId);
      const next = set.tabs[(index + direction + set.tabs.length) % set.tabs.length];
      void activateTabById(next.id);
    },
    [activateTabById],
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

        const set: TabSet = restored ?? emptyTabSet(allocateTabId());

        let highest = nextTabIdRef.current - 1;
        for (const tab of set.tabs) {
          const match = /^tab-(\d+)$/.exec(tab.id);
          if (match) highest = Math.max(highest, Number(match[1]));
        }
        nextTabIdRef.current = highest + 1;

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
  }, [ready, restorePromise, allocateTabId, loadTabIntoEditor, setTabs]);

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
  }, [ready, handleCloseRequest, flushActiveTab, setTabs]);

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
  // (§5.9). A matched combination is always swallowed, even while a dialog is
  // open or a save is running, so a repeated shortcut never falls through to
  // Ketcher. Only the command itself is skipped then.
  useEffect(() => {
    if (!ready) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;

      const key = event.key.toLowerCase();

      // The File popup behaves like a dialog for the shortcut guard: a matched
      // combination closes it and is consumed without running its command.
      const dismissFileMenu = (): boolean => {
        if (!fileMenuOpenRef.current) return false;
        fileMenuOpenRef.current = false;
        setFileMenuOpen(false);
        return true;
      };

      // Tab shortcuts never close the window while a dialog is open, but a
      // matched combination is consumed first so Ketcher cannot see it.
      if (key === "w" || key === "t") {
        event.preventDefault();
        event.stopPropagation();
        if (dismissFileMenu() || dialogOpenRef.current || busyRef.current) return;

        if (key === "w") void closeTabById(tabsRef.current.activeId);
        else void startNewDocument();
        return;
      }

      if (key === "tab") {
        event.preventDefault();
        event.stopPropagation();
        if (dismissFileMenu() || dialogOpenRef.current || busyRef.current) return;

        cycleTabs(event.shiftKey ? -1 : 1);
        return;
      }

      if (key !== "s" && key !== "o" && key !== "n") return;
      // Only Save As accepts Shift.
      if (event.shiftKey && key !== "s") return;

      event.preventDefault();
      event.stopPropagation();

      if (dismissFileMenu() || dialogOpenRef.current || busyRef.current) return;

      if (key === "s") void saveActiveTab(event.shiftKey ? "save-as" : "save");
      else if (key === "o") void openKetFile();
      else void startNewDocument();
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [ready, saveActiveTab, openKetFile, startNewDocument, closeTabById, cycleTabs]);

  return (
    <>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          height: "100vh",
          overflow: "hidden",
        }}
      >
        <TabStrip
          onOpenBackstage={openBackstage}
          leading={
            <FileMenu
              recent={recent}
              open={fileMenuOpen}
              onOpenChange={handleFileMenuOpenChange}
              onAction={handleFileAction}
              onOpenRecent={(path) => void openRecentDocument(path)}
            />
          }
          tabSet={tabSet}
          onActivate={(id) => void activateTabById(id)}
          onClose={(id) => void closeTabById(id)}
          onNew={() => void startNewDocument()}
        />
        <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
          {provider && (
            <Editor
              staticResourcesUrl={"."}
              structServiceProvider={provider}
              buttons={EDITOR_BUTTONS}
              errorHandler={handleError}
              onInit={handleInit}
            />
          )}
        </div>
      </div>
      {backstageOpen && (
        <Backstage
          onClose={closeBackstage}
          onNew={handleBackstageNew}
          onImport={handleBackstageImport}
          onOpen={handleBackstageOpen}
          onTemplate={(template) => void insertTemplate(template)}
          onMoreTemplates={handleMoreTemplates}
          templates={templates ?? []}
          templatesLoading={templates === null}
          renderPreview={renderTemplatePreview}
          editorReady={ready}
          recentStructures={recentRows}
          recentStructuresLoading={recentRowsLoading}
          onOpenRecent={handleBackstageOpenRecent}
          onRemoveRecent={handleBackstageRemoveRecent}
          tabs={tabSet}
          onSwitchTab={handleBackstageSwitchTab}
          indigoVersion={indigoInfo.version}
          indigoPort={indigoInfo.port}
          appVersion={packageJson.version}
        />
      )}
      {exportOpen && (
        <ExportDialog
          onExport={(format) => void exportDocument(format)}
          onCancel={() => setExportOpen(false)}
        />
      )}
      {closePrompt !== null && (
        <CloseGuardDialog
          documentName={closePrompt.documentName}
          dirtyCount={closePrompt.kind === "window" ? closePrompt.dirtyCount : 1}
          allowSave={closePrompt.kind === "window" ? closePrompt.allowSave : true}
          onChoice={answerCloseChoice}
        />
      )}
      {errorText !== null && <ErrorDialog message={errorText} onClose={() => setErrorText(null)} />}
      {notice !== null && (
        <NoticeDialog
          title={notice.title}
          message={notice.message}
          onClose={() => setNotice(null)}
        />
      )}
    </>
  );
}

export default App;
