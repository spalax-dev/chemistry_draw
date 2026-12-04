/**
 * The presentational application shell: the tab strip with the File menu, the
 * Ketcher editor, the start backstage and the document dialogs.
 *
 * It owns no state and runs no commands. `App.tsx` builds the shell with
 * `useAppShell()` and passes it as the only prop; every value here is read-only
 * render data or a handler owned by that hook.
 */

import "ketcher-react/dist/index.css";

import { Editor } from "ketcher-react";

import packageJson from "../../package.json";
import { Backstage } from "./backstage/Backstage";
import {
  CloseGuardDialog,
  ErrorDialog,
  ExportDialog,
  NoticeDialog,
} from "./dialogs/DocumentDialogs";
import { EDITOR_BUTTONS } from "./editorButtons";
import { FileMenu } from "./menu/FileMenu";
import { TabStrip } from "./tabs/TabStrip";
import type { AppShell } from "../app/useAppShell";

/** Props for {@link AppView}: the whole shell object from `useAppShell`. */
export interface AppViewProps {
  /** State, render data and command handlers owned by `useAppShell`. */
  shell: AppShell;
}

/**
 * Composes the app chrome from the shell. The child components and their props
 * mirror the former `App.tsx` render so the extraction changes no behavior.
 */
export function AppView({ shell }: AppViewProps) {
  const {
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
    startupNotice,
    dismissStartupNotice,
    exportOpen,
    closeExport,
    exportDocument,
    closePrompt,
    answerCloseChoice,
    errorText,
    clearError,
    notice,
    clearNotice,
  } = shell;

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
        <ExportDialog onExport={(format) => void exportDocument(format)} onCancel={closeExport} />
      )}
      {closePrompt !== null && (
        <CloseGuardDialog
          documentName={closePrompt.documentName}
          dirtyCount={closePrompt.kind === "window" ? closePrompt.dirtyCount : 1}
          allowSave={closePrompt.kind === "window" ? closePrompt.allowSave : true}
          onChoice={answerCloseChoice}
        />
      )}
      {errorText !== null && <ErrorDialog message={errorText} onClose={clearError} />}
      {notice !== null && (
        <NoticeDialog title={notice.title} message={notice.message} onClose={clearNotice} />
      )}
      {startupNotice !== null && (
        <NoticeDialog
          title={startupNotice.title}
          message={startupNotice.message}
          onClose={dismissStartupNotice}
        />
      )}
    </>
  );
}
