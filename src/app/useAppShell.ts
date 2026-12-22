/**
 * The application shell: every piece of state, ref, effect and command wiring
 * the app owns, returned as one typed object.
 *
 * It keeps the Ketcher mount and lifecycle, the tab set and dirty tracking, the
 * debounced per-tab autosave, the window/tab close guards, the recent-document
 * list and the backstage data. The command controllers are instantiated by
 * `useAppCommands`; this hook composes that result with the state hooks and the
 * binding effects in `useShellEffects`. `App.tsx` is only a composition root: it
 * calls this hook and hands the result to the presentational `AppView`. I/O
 * stays in the imported modules; the shell hooks wire them to the editor and
 * the window.
 */

import { useCallback, useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { windowTitleTarget } from "../controllers/tabController";
import { useAppCommands } from "./useAppCommands";
import { useDialogs } from "./hooks/useDialogs";
import { useEditorSession } from "./hooks/useEditorSession";
import { useLibrary } from "./hooks/useLibrary";
import { useModelIntegration } from "./useModelIntegration";
import { useRecents } from "./hooks/useRecents";
import { useSupport } from "./hooks/useSupport";
import { useShellEffects } from "./useShellEffects";
import { useTabs } from "./hooks/useTabs";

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
    startup,
    apiBase,
    ketcherRef,
    schedulerRef,
    busyRef,
    closingRef,
    loadingRef,
    lastError,
    handleInit,
  } = useEditorSession();

  const { templates, renderTemplatePreview } = useLibrary({ ready, backstageOpen, ketcherRef });
  const support = useSupport({ apiBase, port: indigoInfo.port });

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
    dialogsOpen,
  } = useDialogs({ backstageOpen });

  // A missing engine is reported once through the existing notice dialog; the
  // window and the rest of the shell stay usable. The user acknowledges it.
  const [startupNoticeDismissed, setStartupNoticeDismissed] = useState(false);
  const startupNotice =
    startup.state === "unavailable" && startup.message !== null && !startupNoticeDismissed
      ? { title: "Chemistry engine unavailable", message: startup.message }
      : null;
  const dismissStartupNotice = useCallback(() => setStartupNoticeDismissed(true), []);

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
  // only the desktop shell writes it (see `controllers/tabController.ts`).
  useEffect(() => {
    const title = windowTitleTarget(tabSet, isTauri());
    if (title === null) return;
    getCurrentWindow()
      .setTitle(title)
      .catch((error) => console.warn("[zuro] could not set the window title:", error));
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

  const {
    handleError,
    modelsOpen,
    modelStatus,
    modelVerify,
    modelAttention,
    modelError,
    modelBusy,
    openModels,
    closeModels,
    refreshModelStatus,
    handleModelPrimary,
    cancelModels,
    verifyModelFiles,
  } = useModelIntegration({
    ready,
    apiBase,
    ketcherRef,
    errorText,
    dialogsOpen,
    dialogOpenRef,
    busyRef,
    lastErrorRef: lastError,
    showError,
    saveActiveTab,
    startNewDocument,
    setExportOpen,
  });

  useShellEffects({
    ready,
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
  });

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
    support,
    startup,
    startupNotice,
    dismissStartupNotice,
    modelsOpen,
    modelStatus,
    modelVerify,
    modelAttention,
    modelError,
    modelBusy,
    openModels,
    closeModels,
    refreshModelStatus,
    handleModelPrimary,
    cancelModels,
    verifyModelFiles,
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
