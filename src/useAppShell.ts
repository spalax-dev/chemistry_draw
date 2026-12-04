/**
 * The application shell: every piece of state, ref, effect and command wiring
 * the app owns, returned as one typed object.
 *
 * It keeps the Ketcher mount and lifecycle, the tab set and dirty tracking, the
 * debounced per-tab autosave, the window/tab close guards, the recent-document
 * list and the backstage data. The command controllers are instantiated by
 * `useAppCommands`; this hook composes that result with the state hooks and the
 * effects that bind them. `App.tsx` is only a composition root: it calls this
 * hook and hands the result to the presentational `AppView`. I/O stays in the
 * imported modules; this hook wires them to the editor and the window.
 */

import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { createAutosaveScheduler } from "./autosave";
import { describeError } from "./appErrors";
import { activeTab, closeTab, updateTab } from "./tabs";
import { clearTabSnapshot, writeTabIndex } from "./tabStore";
import { registerFileSaver, resetFileSaver } from "./fileSaver";
import { highestTabNumber, restoredTabSet, windowTitleTarget } from "./tabCommands";
import { matchShortcut } from "./shortcuts";
import { useAppCommands } from "./useAppCommands";
import { useDialogs } from "./useDialogs";
import { useEditorSession } from "./useEditorSession";
import { useLibrary } from "./useLibrary";
import { useRecents } from "./useRecents";
import { useTabs } from "./useTabs";

/**
 * Builds the app shell. All hooks are unconditional so call order is stable
 * across renders; the returned object is handed to `AppView` as its only prop.
 *
 * @returns the observable state, the command handlers and the render data the
 * presentational shell needs.
 */
export function useAppShell() {
  /** The backstage is the start surface, so every launch begins here. */
  const [backstageOpen, setBackstageOpen] = useState(true);

  const {
    ready,
    provider,
    indigoInfo,
    apiBase,
    ketcherRef,
    schedulerRef,
    busyRef,
    closingRef,
    loadingRef,
    handleInit,
    handleError,
  } = useEditorSession();

  const { templates, renderTemplatePreview } = useLibrary({ ready, backstageOpen, ketcherRef });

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

  // Window title mirrors the active tab and keeps `tabTitle`'s dirty marker;
  // only the desktop shell writes it (see `tabCommands.ts`).
  useEffect(() => {
    const title = windowTitleTarget(tabSet, isTauri());
    if (title === null) return;
    getCurrentWindow()
      .setTitle(title)
      .catch((error) => console.warn("[chemistry-draw] could not set the window title:", error));
  }, [tabSet]);

  const {
    loadTabIntoEditor,
    flushActiveTab,
    activateTabById,
    saveActiveTab,
    saveRoutedBlob,
    startNewDocument,
    cycleTabs,
    handleFileAction,
    exportDocument,
    openKetFile,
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
    answerCloseChoice,
    handleCloseRequest,
    closeTabById,
  } = useAppCommands({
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
  });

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
  }, [
    ready,
    handleCloseRequest,
    flushActiveTab,
    setTabs,
    tabsRef,
    ketcherRef,
    loadingRef,
    schedulerRef,
  ]);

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
