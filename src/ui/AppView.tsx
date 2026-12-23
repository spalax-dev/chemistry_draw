/**
 * The presentational application shell: the tab strip with the File menu, the
 * Ketcher editor, the start backstage and the document dialogs.
 *
 * It owns no state and runs no commands. `App.tsx` builds the shell with
 * `useAppShell()` and passes it as the only prop; every value here is read-only
 * render data or a handler owned by that hook. `namingForTab` carries the
 * resolved automatic/file tab names and layer tooltips into the tab strip and
 * the backstage panes, which render them without renaming anything.
 *
 * Responsive shell (ADR 0021): the root `.zuro-app-shell` follows the visual
 * viewport height and respects `env(safe-area-inset-*)`; `responsive.css` owns
 * the breakpoint reflow, touch sizing and safe-area padding, while Ketcher's
 * own responsive toolbar is only minimally adjusted by `overrides.css`. The
 * editor stays mounted once across resizes and orientation changes.
 */

import "ketcher-react/dist/index.css";
import "./overrides.css";
import "./responsive.css";

import { Editor } from "ketcher-react";

import packageJson from "../../package.json";
import { Backstage } from "./backstage/Backstage";
import {
  CloseGuardDialog,
  ErrorDialog,
  ExportDialog,
  NoticeDialog,
} from "./dialogs/DocumentDialogs";
import { ModelSetupDialog } from "./dialogs/ModelSetupDialog";
import { SearchDialog } from "./SearchDialog";
import { EDITOR_BUTTONS } from "./editorButtons";
import { PALETTE_CSS } from "./paletteCss";
import { CUSTOM_BUTTONS, TOOLBAR_ICON_STYLES } from "./toolbarIcons";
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
    searchOpen,
    closeSearch,
    search,
    chooseSearchResult,
    renderSearchPreview,
  } = shell;

  return (
    <>
      <style>{PALETTE_CSS}</style>
      <style>{TOOLBAR_ICON_STYLES}</style>
      <div
        className="zuro-app-shell"
        style={{
          display: "flex",
          flexDirection: "column",
          height: "var(--zuro-viewport-height, 100vh)",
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
          namingForTab={namingForTab}
          onActivate={(id) => void activateTabById(id)}
          onClose={(id) => void closeTabById(id)}
          onNew={() => void startNewDocument()}
        />
        <div
          className="zuro-editor-region"
          style={{ flex: 1, minHeight: 0, minWidth: 0, position: "relative", overflow: "hidden" }}
        >
          {provider && (
            <Editor
              staticResourcesUrl={"."}
              structServiceProvider={provider}
              buttons={EDITOR_BUTTONS}
              errorHandler={handleError}
              onInit={handleInit}
              customButtons={CUSTOM_BUTTONS}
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
          onOpenModels={openModels}
          templates={templates ?? []}
          templatesLoading={templates === null}
          renderPreview={renderTemplatePreview}
          editorReady={ready}
          recentStructures={recentRows}
          recentStructuresLoading={recentRowsLoading}
          onOpenRecent={handleBackstageOpenRecent}
          onRemoveRecent={handleBackstageRemoveRecent}
          tabs={tabSet}
          resolveTabName={(tab) => namingForTab(tab).name}
          onSwitchTab={handleBackstageSwitchTab}
          indigoVersion={indigoInfo.version}
          indigoPort={indigoInfo.port}
          appVersion={packageJson.version}
          support={support}
          onAboutOpen={support.refresh}
        />
      )}
      {modelsOpen && (
        <ModelSetupDialog
          status={modelStatus}
          verify={modelVerify}
          attention={modelAttention}
          error={modelError}
          busy={modelBusy}
          onRefresh={refreshModelStatus}
          onPrimary={handleModelPrimary}
          onCancelDownload={cancelModels}
          onVerify={() => void verifyModelFiles()}
          onLater={closeModels}
        />
      )}
      {exportOpen && (
        <ExportDialog onExport={(format) => void exportDocument(format)} onCancel={closeExport} />
      )}
      {searchOpen && (
        <SearchDialog
          stage={search.stage}
          results={search.results}
          loading={search.loading}
          error={search.error}
          noticeSeen={search.noticeSeen}
          disclosure={search.disclosure}
          firstUseNotice={search.firstUseNotice}
          onSearch={(value) => void search.search(value)}
          onClose={closeSearch}
          onDismissNotice={search.dismissNotice}
          onToggleStar={(result) => void search.toggleStar(result)}
          onClearCache={() => void search.clearCache()}
          onChoose={(result, query) => void chooseSearchResult(result, query)}
          renderPreview={renderSearchPreview}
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
      {error !== null && (
        <ErrorDialog title={error.title} message={error.message} onClose={clearError} />
      )}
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
