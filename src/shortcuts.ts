/**
 * Pure keyboard-shortcut matcher for the application shell.
 *
 * `App.tsx` owns the single `keydown` listener; this module owns the decision of
 * which command a key combination means and whether the key must be consumed.
 * It is pure: no React, no DOM, no Tauri, so `shortcuts.test.ts` covers every
 * combination directly.
 *
 * ## Shortcut table
 *
 * | Keys                          | Command             |
 * | ----------------------------- | ------------------- |
 * | Cmd/Ctrl+N                    | `new`               |
 * | Cmd/Ctrl+O                    | `open`              |
 * | Cmd/Ctrl+S                    | `save`              |
 * | Cmd/Ctrl+Shift+S              | `save-as`           |
 * | Cmd/Ctrl+W                    | `close-tab`         |
 * | Cmd/Ctrl+T                    | `new-tab`           |
 * | Cmd/Ctrl+Tab                  | `next-tab`          |
 * | Cmd/Ctrl+Shift+Tab            | `prev-tab`          |
 *
 * A combination with Alt, or without Cmd/Ctrl, is not a shortcut and the
 * matcher returns `null`. Shift is ignored for W, T and Tab (Shift+Tab selects
 * the previous tab); it is significant only for S, where it means Save As, and
 * it makes O and N unmatched.
 *
 * ## Capture phase and consumption
 *
 * Ketcher binds its hotkeys on the editor container in the bubble phase, so the
 * app listener runs in the capture phase and stops a matched event before
 * Ketcher sees it; `preventDefault()` alone would leave its native Save As
 * dialog opening. Every matched combination is consumed even while a dialog is
 * open, the File menu is open or a save is running, so a repeated shortcut never
 * falls through to Ketcher. The matcher then answers `none` (or
 * `dismiss-file-menu`) and the shell skips the command.
 */

/**
 * The command a matched shortcut asks the shell to run. `none` is a matched but
 * blocked combination; `dismiss-file-menu` closes the File popup instead.
 */
export type ShortcutCommandId =
  | "save"
  | "save-as"
  | "open"
  | "new"
  | "close-tab"
  | "new-tab"
  | "next-tab"
  | "prev-tab"
  | "dismiss-file-menu"
  | "none";

/** A matched shortcut: the command and whether the key must be consumed. */
export interface ShortcutCommand {
  /** What the shell should run; `none` means a consumed but blocked match. */
  command: ShortcutCommandId;
  /** Always `true` for a match: the event never reaches Ketcher. */
  consume: boolean;
}

/** The keyboard and UI state the matcher reads for one keydown event. */
export interface ShortcutInput {
  /** The platform modifier: Ctrl on Windows/Linux, Cmd on macOS. */
  ctrlOrMeta: boolean;
  /** Alt disqualifies every shortcut. */
  alt: boolean;
  /** Shift distinguishes Save As and Previous Tab. */
  shift: boolean;
  /** `KeyboardEvent.key`, case-insensitive. */
  key: string;
  /** True while any app dialog (backstage, export, close, error, notice) is open. */
  dialogOpen: boolean;
  /** True while another command owns the editor. */
  busy: boolean;
  /** True while the File popup is open; it behaves like a dialog. */
  fileMenuOpen: boolean;
}

/**
 * Maps one keydown state to a command.
 *
 * Returns `null` when the event is not a documented shortcut, so the shell
 * leaves it untouched. Returns a `ShortcutCommand` when it is, and that result
 * always asks to consume the event. A File popup receiving any matched shortcut
 * yields `dismiss-file-menu`; a dialog or a running command yields `none`; the
 * File menu is checked before the dialog/busy flags, as in the original handler.
 *
 * @param input - modifiers, key and dialog/busy/File-menu state for the event.
 * @returns the command to run, or `null` when the event is not a shortcut.
 */
export function matchShortcut(input: ShortcutInput): ShortcutCommand | null {
  if (!input.ctrlOrMeta || input.alt) return null;

  const command = matchKey(input);
  if (command === null) return null;

  // The File popup behaves like a dialog for the shortcut guard: a matched
  // combination closes it and is consumed without running its command.
  if (input.fileMenuOpen) return { command: "dismiss-file-menu", consume: true };

  // Tab and save shortcuts never run while a dialog is open or a save is
  // running, but a matched combination is consumed first so Ketcher cannot see
  // it.
  if (input.dialogOpen || input.busy) return { command: "none", consume: true };

  return { command, consume: true };
}

/** Resolves the key itself, without the UI state; `null` when unbound. */
function matchKey(input: ShortcutInput): ShortcutCommandId | null {
  const key = input.key.toLowerCase();

  if (key === "w") return "close-tab";
  if (key === "t") return "new-tab";
  if (key === "tab") return input.shift ? "prev-tab" : "next-tab";
  if (key === "s") return input.shift ? "save-as" : "save";

  // Only Save / Save As accept Shift; O and N are unbound with it.
  if (input.shift) return null;
  if (key === "o") return "open";
  if (key === "n") return "new";
  return null;
}
