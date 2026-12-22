/**
 * The side effects that bind the application shell to the editor and the
 * window.
 *
 * It owns the tab-set restore, the editor wiring (dirty tracking, debounced
 * per-tab autosave and the close guard), the Ketcher `file-saver` routing and
 * the document shortcut listener. The window title mirrors the resolved
 * automatic/file naming from `namingForTab` and keeps the dirty `*` marker.
 * Editor changes also commit the active tab's `.ket` after a short debounce
 * (independent of the 2 s autosave) so the background naming scheduler can
 * follow canvas content without blocking drawing or saving. It decides nothing
 * else: the state, refs and command handlers are passed in, and the ordering
 * and dependency semantics of every effect are kept identical to the
 * composition that used to inline them. `useAppShell` calls this hook once and
 * returns the view model; `App.tsx` stays a composition root.
 */

import { useEffect, useRef } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Ketcher } from "ketcher-core";

import { createAutosaveScheduler, type AutosaveScheduler } from "../core/autosave";
import { describeError } from "../core/errorText";
import type { SaveOutcome } from "../core/document";
import type { ResolvedTabNaming } from "../core/tabNaming";
import { activeTab, closeTab, updateTab, type TabSet, type TabState } from "../core/tabs";
import { clearTabSnapshot, writeTabIndex, type RestoredTabSet } from "../services/tabStore";
import { registerFileSaver, resetFileSaver } from "../services/fileSaver";
import { highestTabNumber, restoredTabSet, windowTitleTarget } from "../controllers/tabController";
import { matchShortcut } from "../core/shortcuts";

/**
 * Short debounce that snapshots the active canvas `.ket` into its tab so the
 * background naming scheduler (which debounces again by
 * `TAB_NAMING_DEBOUNCE_MS`) follows drawing without blocking edits or saving.
 */
const NAMING_KET_COMMIT_MS = 150;

/** The shared state, refs and handlers the shell effects bind. */
export interface UseShellEffectsOptions {
  /** The mounted editor reported ready (Ketcher `onInit` fired). */
  ready: boolean;
  /** The current tab set, mirrored to the window title while dirty. */
  tabSet: TabSet;
  /** The tab restore read, started before the editor initializes. */
  restorePromise: Promise<RestoredTabSet | null>;
  /** Allocates the next stable tab id. */
  allocateTabId: () => string;
  /** Loads a tab's content into the one editor without marking it dirty. */
  loadTabIntoEditor: (tab: TabState) => Promise<void>;
  /** Updates the rendered tab set and the handler mirror. */
  setTabs: (next: TabSet) => void;
  /** The next numeric id the allocator will hand out. */
  nextTabIdRef: { current: number };
  /** The live tab set, read through its ref during a handler. */
  tabsRef: { current: TabSet };
  /** True while a programmatic `setMolecule` runs; change events are ignored. */
  loadingRef: { current: boolean };
  /** The mounted editor, read through its ref so handlers keep stable deps. */
  ketcherRef: { current: Ketcher | null };
  /** The per-tab autosave scheduler, read through its ref. */
  schedulerRef: { current: AutosaveScheduler | null };
  /** A save/file command is running. */
  busyRef: { current: boolean };
  /** Writes the active tab's snapshot, unless a guard or a tab change wins. */
  flushActiveTab: () => Promise<void>;
  /** The window close guard: stay, discard or save, then destroy. */
  handleCloseRequest: (event: { preventDefault: () => void }) => Promise<void>;
  /** Routes a blob Ketcher asked to save; `.ket` writes the active tab. */
  saveRoutedBlob: (blob: Blob, filename: string) => Promise<void>;
  /** Reports a user-visible error. */
  showError: (text: string) => void;
  /** Saves the active tab; Save As asks for a destination. */
  saveActiveTab: (mode: "save" | "save-as") => Promise<SaveOutcome>;
  /** File → Open: a `.ket`-only dialog, then the shared Open plumbing. */
  openKetFile: () => Promise<void>;
  /** File → New and the New shortcut. */
  startNewDocument: () => Promise<void>;
  /** Closes one tab, prompting for that tab when it is dirty. */
  closeTabById: (id: string) => Promise<void>;
  /** Cmd/Ctrl+Tab and Cmd/Ctrl+Shift+Tab. */
  cycleTabs: (direction: 1 | -1) => void;
  /** True while any app dialog owns the screen. */
  dialogOpenRef: { current: boolean };
  /** True while the File popup is open; shortcuts close it like a dialog. */
  fileMenuOpenRef: { current: boolean };
  /** Sets the File popup flag directly. */
  setFileMenuOpen: (open: boolean) => void;
  /** Resolves the visible name of one tab for the desktop window title. */
  namingForTab: (tab: TabState) => ResolvedTabNaming;
}

/**
 * Binds the shell's four binding effects in their original order.
 *
 * The effects run in the order they are declared: tab-set restore, editor
 * wiring, `file-saver` routing, then the document shortcut listener. The hook
 * returns nothing; it only subscribes and cleans up.
 *
 * @param options the shared editor/tab refs, dialog refs and command handlers.
 */
export function useShellEffects({
  ready,
  tabSet,
  restorePromise,
  allocateTabId,
  loadTabIntoEditor,
  setTabs,
  nextTabIdRef,
  tabsRef,
  loadingRef,
  ketcherRef,
  schedulerRef,
  busyRef,
  flushActiveTab,
  handleCloseRequest,
  saveRoutedBlob,
  showError,
  saveActiveTab,
  openKetFile,
  startNewDocument,
  closeTabById,
  cycleTabs,
  dialogOpenRef,
  fileMenuOpenRef,
  setFileMenuOpen,
  namingForTab,
}: UseShellEffectsOptions): void {
  // The close listener is registered once; a ref keeps it on the latest
  // handler (whose naming/dialog copy updates as automatic names resolve).
  const handleCloseRequestRef = useRef(handleCloseRequest);
  useEffect(() => {
    handleCloseRequestRef.current = handleCloseRequest;
  }, [handleCloseRequest]);

  // Window title mirrors the active tab and keeps `tabTitle`'s dirty marker;
  // only the desktop shell writes it (see `controllers/tabController.ts`).
  useEffect(() => {
    const title = windowTitleTarget(tabSet, isTauri(), (tab) => namingForTab(tab).name);
    if (title === null) return;
    getCurrentWindow()
      .setTitle(title)
      .catch((error) => console.warn("[zuro] could not set the window title:", error));
  }, [tabSet, namingForTab]);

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
          console.warn("[zuro] could not restore the active tab:", error);
          if (cancelled) return;

          const droppedId = set.activeId;
          const fallback = closeTab(set, droppedId, allocateTabId());
          setTabs(fallback);
          try {
            await loadTabIntoEditor(activeTab(fallback));
          } catch (inner) {
            console.warn("[zuro] could not load the fallback tab:", inner);
          }
          await clearTabSnapshot(droppedId).catch(() => undefined);
          setTabs(tabsRef.current);
        }

        await writeTabIndex(
          tabsRef.current.tabs.map((tab) => tab.id),
          tabsRef.current.activeId,
        ).catch((error) => console.warn("[zuro] could not write the tab index:", error));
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
  }, [
    ready,
    restorePromise,
    allocateTabId,
    loadTabIntoEditor,
    setTabs,
    nextTabIdRef,
    tabsRef,
    loadingRef,
  ]);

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

    let namingCommitTimer: ReturnType<typeof setTimeout> | null = null;
    const clearNamingCommit = () => {
      if (namingCommitTimer !== null) {
        clearTimeout(namingCommitTimer);
        namingCommitTimer = null;
      }
    };

    const onChange = () => {
      // A programmatic load is not a user edit: never dirty the incoming tab.
      if (loadingRef.current) return;
      scheduler?.notifyChange();

      const tab = activeTab(tabsRef.current);
      if (!tab.dirty) setTabs(updateTab(tabsRef.current, tab.id, { dirty: true }));

      // Snapshot the canvas after a short idle so automatic naming follows the
      // new committed content; the naming scheduler applies its own 500 ms
      // debounce and never blocks drawing or saving.
      clearNamingCommit();
      const tabId = tab.id;
      namingCommitTimer = setTimeout(() => {
        namingCommitTimer = null;
        if (loadingRef.current) return;
        void (async () => {
          try {
            const ket = await ketcher.getKet();
            if (loadingRef.current) return;
            const current = tabsRef.current;
            if (current.activeId !== tabId) return;
            const target = current.tabs.find((entry) => entry.id === tabId);
            if (target === undefined || target.ket === ket) return;
            setTabs(updateTab(current, tabId, { ket }));
          } catch {
            // A naming content snapshot failure never blocks or dirties the editor.
          }
        })();
      }, NAMING_KET_COMMIT_MS);
    };

    ketcher.changeEvent.add(onChange);
    scheduler?.start();

    let cancelled = false;
    let unlisten: (() => void) | null = null;

    if (desktop) {
      void getCurrentWindow()
        .onCloseRequested((event) => handleCloseRequestRef.current(event))
        .then((stop) => {
          if (cancelled) stop();
          else unlisten = stop;
        })
        .catch((error) => console.warn("[zuro] close guard unavailable:", error));
    }

    return () => {
      cancelled = true;
      clearNamingCommit();
      scheduler?.stop();
      schedulerRef.current = null;
      ketcher.changeEvent.remove(onChange);
      unlisten?.();
    };
  }, [ready, flushActiveTab, setTabs, tabsRef, ketcherRef, loadingRef, schedulerRef]);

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
    busyRef,
  ]);
}
