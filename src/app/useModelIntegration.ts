/**
 * The 1.x model-setup integration for the application shell.
 *
 * It owns everything the model surface needs beyond the base shell: the
 * `useModelSetup` lifecycle (status reads, download/verify/repair actions, the
 * image-recognition capability sync for Ketcher's Open dialog → Open from image
 * entry), the Models toolbar control and its
 * `CUSTOM_BUTTON_PRESSED` dispatch, the in-app editor-error reporting, and the
 * dialog-open mirror that keeps document shortcuts from firing behind the
 * Models dialog. Extracting it keeps `useAppShell` a composition root.
 *
 * The dispatcher matches the Zuro internal command ids (`zuro:<command>`, ADR
 * 0016) declared by `CUSTOM_BUTTONS` in `src/ui/toolbarIcons.ts`. External
 * model and repository URLs and Ketcher/Indigo/model attribution are unchanged
 * by the rebrand.
 */

import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import type { Ketcher } from "ketcher-core";

import type { SaveOutcome } from "../core/document";
import { describeError, isModelUnavailable } from "../core/recognizeErrors";
import { useModelSetup, type ModelSetupController } from "../ui/dialogs/ModelSetupDialog";

/** The shell values the model integration binds. */
export interface UseModelIntegrationOptions {
  /** The mounted editor reported ready. */
  ready: boolean;
  /** The resolved sidecar base, `null` until discovery finishes. */
  apiBase: string | null;
  /** The mounted editor, read through its ref. */
  ketcherRef: MutableRefObject<Ketcher | null>;
  /** Inline error text, if any; the one-time auto-open waits for it to clear. */
  errorText: string | null;
  /** Any base dialog is open, so the Models dialog folds into the mirror. */
  dialogsOpen: boolean;
  /** Mirrors whether any dialog owns the screen. */
  dialogOpenRef: MutableRefObject<boolean>;
  /** A save/file command is running. */
  busyRef: MutableRefObject<boolean>;
  /** The last reported error and when it was shown, used to dedupe messages. */
  lastErrorRef: MutableRefObject<{ msg: string; at: number }>;
  /** Reports a user-visible error. */
  showError: (text: string) => void;
  /** Saves the active tab; Save As asks for a destination. */
  saveActiveTab: (mode: "save" | "save-as") => Promise<SaveOutcome>;
  /** Starts a new document from the toolbar. */
  startNewDocument: () => Promise<void>;
  /** Opens the Export dialog. */
  setExportOpen: (open: boolean) => void;
  /** Opens the app's own Search dialog from the toolbar. */
  openSearch: () => void;
}

/** The model surface plus the editor-error reporter the shell exposes. */
export interface UseModelIntegrationResult extends ModelSetupController {
  /** Reports an editor error in the app dialog, deduped within five seconds. */
  handleError: (raw: unknown) => void;
}

/**
 * Binds the model surface and the toolbar's custom-button dispatcher.
 *
 * @param options the editor/ref values and the command handlers it dispatches.
 * @returns the model controller state and the editor-error reporter.
 */
export function useModelIntegration({
  ready,
  apiBase,
  ketcherRef,
  errorText,
  dialogsOpen,
  dialogOpenRef,
  busyRef,
  lastErrorRef,
  showError,
  saveActiveTab,
  startNewDocument,
  setExportOpen,
  openSearch,
}: UseModelIntegrationOptions): UseModelIntegrationResult {
  /** Live mirror of `apiBase` for callbacks that must not re-subscribe. */
  const apiBaseRef = useRef<string | null>(null);
  useEffect(() => {
    apiBaseRef.current = apiBase;
  }, [apiBase]);

  const model = useModelSetup({
    ready,
    apiBase,
    apiBaseRef,
    ketcherRef,
    errorOpen: errorText !== null,
  });
  const { modelsOpen, modelsVisible, openModels, reportModelUnavailable } = model;

  // The backstage and the Models dialog also swallow document shortcuts.
  useEffect(() => {
    dialogOpenRef.current = dialogsOpen || modelsOpen;
  }, [dialogsOpen, modelsOpen, dialogOpenRef]);

  /** Reports an editor error in the app dialog, deduped within five seconds. */
  const handleError = useCallback(
    (raw: unknown) => {
      const msg = typeof raw === "string" ? raw : String(raw);
      console.error("Ketcher error:", msg);
      const now = Date.now();
      if (msg === lastErrorRef.current.msg && now - lastErrorRef.current.at < 5000) return;
      lastErrorRef.current = { msg, at: now };
      const described = describeError(raw);
      const text =
        described.title === "Error"
          ? described.message
          : `${described.title}: ${described.message}`;
      showError(text);
      // A corrupt-but-present artifact still reports a healthy status (a status
      // read never hashes), so recognition is the only signal that needs repair.
      if (isModelUnavailable(raw)) reportModelUnavailable();
    },
    [lastErrorRef, reportModelUnavailable, showError],
  );

  // Ketcher's custom toolbar buttons emit `CUSTOM_BUTTON_PRESSED` with the
  // button id; this listener is the single dispatcher for them. The ids use the
  // Zuro namespace (`zuro:<command>`, ADR 0016). The document commands are the
  // same tab-aware commands as the File menu, and Models stays the real
  // model-setup entry.
  useEffect(() => {
    if (!ready) return;
    const ketcher = ketcherRef.current;
    if (!ketcher) return;

    const onCustomButton = (id: unknown) => {
      if (typeof id !== "string") return;
      if (dialogOpenRef.current || busyRef.current) return;

      switch (id) {
        case "zuro:save":
          void saveActiveTab("save");
          return;
        case "zuro:new":
          void startNewDocument();
          return;
        case "zuro:export":
          setExportOpen(true);
          return;
        case "zuro:models":
          openModels();
          return;
        case "zuro:search":
          openSearch();
          return;
        default:
          return;
      }
    };

    ketcher.eventBus.on("CUSTOM_BUTTON_PRESSED", onCustomButton);
    return () => {
      ketcher.eventBus.off("CUSTOM_BUTTON_PRESSED", onCustomButton);
    };
  }, [
    ready,
    ketcherRef,
    dialogOpenRef,
    busyRef,
    saveActiveTab,
    startNewDocument,
    setExportOpen,
    openModels,
    openSearch,
  ]);

  // Hide the Models toolbar wrapper in place (keeping its event intact) on a
  // healthy install; a short bounded retry covers the post-init paint.
  useEffect(() => {
    if (!ready) return;

    const apply = (): boolean => {
      const image = document.querySelector('.Ketcher-root img[alt="Models"]');
      const button = image?.closest("button");
      if (!(button instanceof HTMLElement)) return false;
      button.style.display = modelsVisible ? "" : "none";
      return true;
    };

    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tryApply = () => {
      if (apply()) return;
      attempts += 1;
      if (attempts > 20) {
        console.warn(
          "[zuro] could not find the Models toolbar control; " +
            "leaving it as Ketcher rendered it.",
        );
        return;
      }
      timer = setTimeout(tryApply, 50);
    };

    tryApply();
    return () => {
      if (timer !== null) clearTimeout(timer);
    };
  }, [ready, modelsVisible]);

  return { ...model, handleError };
}
