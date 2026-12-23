/**
 * Dialog state for the application shell.
 *
 * It owns only the overlay flags the shell renders and the keydown handler
 * consults: the export dialog, the close prompt, the error dialog, the notice,
 * the Search dialog, the File popup and the dialog-open mirror. It contains no
 * domain decisions: it never decides what to export, whether a tab is dirty or
 * which file to write; the command modules own those rules and only read or set
 * this state.
 *
 * `backstageOpen` is an input because the backstage is the start surface and
 * the shell owns it; the derived `dialogsOpen` folds it into the other flags.
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";

import type { ClosePrompt } from "../../controllers/closeController";
import { logFrontendError } from "../../services/logging";

/** The state, refs and setters the dialog surfaces need. */
export interface UseDialogsResult {
  /** The export dialog is open. */
  exportOpen: boolean;
  /** Opens or closes the export dialog from a command. */
  setExportOpen: (open: boolean) => void;
  /** Closes the export dialog. */
  closeExport: () => void;
  /** The active close prompt, or `null` when no close is pending. */
  closePrompt: ClosePrompt | null;
  /** Sets the prompt a close command shows. */
  setClosePrompt: (prompt: ClosePrompt | null) => void;
  /** The inline error dialog content, or `null` when there is none. */
  error: { title: string; message: string } | null;
  /**
   * Shows the inline error dialog. The optional `title` defaults to `Error`;
   * recognition failures pass `Structure problem` with the friendly message.
   */
  showError: (message: string, title?: string) => void;
  /** Clears the inline error dialog. */
  clearError: () => void;
  /** The already-open notice, or `null` when there is none. */
  notice: { title: string; message: string } | null;
  /** Shows the already-open notice. */
  setNotice: (notice: { title: string; message: string } | null) => void;
  /** Clears the notice. */
  clearNotice: () => void;
  /** The File popup is open. */
  fileMenuOpen: boolean;
  /** Sets the File popup flag directly. */
  setFileMenuOpen: (open: boolean) => void;
  /** Mirrors `fileMenuOpen` so the shortcut handler reads it without a dependency. */
  fileMenuOpenRef: MutableRefObject<boolean>;
  /** Keeps the rendered File menu and the shortcut handler in sync. */
  handleFileMenuOpenChange: (open: boolean) => void;
  /** The own Search dialog is open. */
  searchOpen: boolean;
  /** Opens or closes the Search dialog. */
  setSearchOpen: (open: boolean) => void;
  /** Mirrors `dialogsOpen` for the keydown handler. */
  dialogOpenRef: MutableRefObject<boolean>;
  /** Any overlay that should swallow document shortcuts is open. */
  dialogsOpen: boolean;
}

/**
 * Binds the shell's dialog state.
 *
 * @param backstageOpen whether the backstage overlay is open.
 * @returns the dialog flags, their setters and the refs the shell mirrors.
 */
export function useDialogs({ backstageOpen }: { backstageOpen: boolean }): UseDialogsResult {
  const [exportOpen, setExportOpen] = useState(false);
  const [closePrompt, setClosePrompt] = useState<ClosePrompt | null>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  /** Already-open notice (§5.10); the caller supplies title and message. */
  const [notice, setNotice] = useState<{ title: string; message: string } | null>(null);
  /** The own Search dialog; counts as an app dialog while open. */
  const [searchOpen, setSearchOpen] = useState(false);

  const dialogOpenRef = useRef(false);
  /** The File popup is open; keyboard shortcuts close it like a dialog. */
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuOpenRef = useRef(false);

  /** Shows the inline error dialog and records it as a recent structured frontend error. */
  const showError = useCallback((message: string, title = "Error") => {
    setError({ title, message });
    logFrontendError(message, "error");
  }, []);

  /** Keeps the rendered File menu and the shortcut handler in sync. */
  const handleFileMenuOpenChange = useCallback((open: boolean) => {
    fileMenuOpenRef.current = open;
    setFileMenuOpen(open);
  }, []);

  const closeExport = useCallback(() => setExportOpen(false), []);
  const clearError = useCallback(() => setError(null), []);
  const clearNotice = useCallback(() => setNotice(null), []);

  // Keep the keydown handler aware of the dialogs without re-subscribing.
  const dialogsOpen =
    backstageOpen ||
    exportOpen ||
    closePrompt !== null ||
    error !== null ||
    notice !== null ||
    searchOpen;
  useEffect(() => {
    dialogOpenRef.current = dialogsOpen;
  }, [dialogsOpen]);

  return {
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
    searchOpen,
    setSearchOpen,
    dialogOpenRef,
    dialogsOpen,
  };
}
