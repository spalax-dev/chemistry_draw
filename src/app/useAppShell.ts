/**
 * The application shell: state, refs, effects and command wiring composed for
 * `AppView`. It binds `useTabNaming` to every open tab (background automatic
 * naming, tooltip layers and the Save As suggestion), hands the naming helpers
 * to the commands/effects and returns the view model (`App.tsx` is only a
 * composition root; I/O stays in the imported modules).
 */

import { useCallback, useState } from "react";

import { useAppCommands } from "./useAppCommands";
import { useDialogs } from "./hooks/useDialogs";
import { useEditorSession } from "./hooks/useEditorSession";
import { useLibrary } from "./hooks/useLibrary";
import { useModelIntegration } from "./useModelIntegration";
import { useRecents } from "./hooks/useRecents";
import { useSearchIntegration } from "./useSearchIntegration";
import { useSupport } from "./hooks/useSupport";
import { useShellEffects } from "./useShellEffects";
import { useTabNaming } from "./hooks/useTabNaming";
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
  const { namingForTab, suggestedSaveAsName } = useTabNaming({ tabs: tabSet.tabs, apiBase });

  const {
    exportOpen,
    setExportOpen,
    closeExport,
    closePrompt,
    setClosePrompt,
    error,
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
    searchOpen,
    setSearchOpen,
  } = useDialogs({ backstageOpen });

  const search = useSearchIntegration({
    apiBase,
    templates,
    ketcherRef,
    searchOpen,
    setSearchOpen,
    showError,
  });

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

  // Window title effect moved to `useShellEffects`; see that module.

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
    namingForTab,
    suggestedSaveAsName,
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
    errorOpen: error !== null,
    dialogsOpen,
    dialogOpenRef,
    busyRef,
    lastErrorRef: lastError,
    showError,
    saveActiveTab,
    startNewDocument,
    setExportOpen,
    openSearch: search.openSearch,
  });

  useShellEffects({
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
  });

  return {
    ...search,
    tabSet,
    namingForTab,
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
    error,
    clearError,
    notice,
    clearNotice,
  };
}

/** The single typed object `AppView` receives as its props. */
export type AppShell = ReturnType<typeof useAppShell>;
