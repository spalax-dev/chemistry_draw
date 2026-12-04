/**
 * Pure document model: state, titles and the decisions behind Save, Export and
 * the close guard. No React, no Tauri, no DOM access, so Vitest can exercise
 * it directly.
 */

import type { TabState } from "./tabs";

/** The only document format Save writes. */
export type DocumentFormat = "ket";

/**
 * Current document identity and edit state, independent of React and the
 * editor. `path` is the user's `.ket` file or `null` when never saved, `format`
 * is always KET, and `dirty` tracks edits since the last save/open. Consumed by
 * the save, export and close-guard logic and by the window title.
 */
export interface DocumentState {
  /** User-chosen `.ket` file, or `null` when the document was never saved. */
  path: string | null;
  /** The only format Save ever writes. */
  format: DocumentFormat;
  /** Unsaved edits since the last save, open or new. */
  dirty: boolean;
}

/**
 * The targets Export can produce. Save never uses them: export writes a
 * separate file and leaves the document path and format untouched. Each member
 * maps to a Ketcher source and extension through `exportRequest`.
 */
export type ExportFormat = "v2000" | "v3000" | "smiles" | "inchi" | "svg" | "png";

/**
 * Ketcher bridge methods that supply export content. `getMolfile` serves
 * `v2000`/`v3000`, `generateImage` serves `svg`/`png`, and the remaining
 * methods take no argument.
 */
export type ExportSource = "getMolfile" | "getSmiles" | "getInchi" | "generateImage";

/**
 * Fully resolved `.ket` write for Save and Save As: destination path, the only
 * document format, its extension and the Ketcher source. Produced by
 * `saveRequest` and consumed by the file-save layer.
 */
export interface SaveRequest {
  path: string;
  format: DocumentFormat;
  extension: ".ket";
  source: "getKet";
}

/**
 * Fully resolved export: target format, Ketcher source, the argument passed to
 * that source (`null` when it takes none) and the appended file extension.
 * Produced by `exportRequest`/`applyExport` and consumed by the export dialog.
 */
export interface ExportRequest {
  format: ExportFormat;
  source: ExportSource;
  /** Argument passed to the Ketcher source, or `null` when it takes none. */
  argument: string | null;
  extension: string;
}

/**
 * The three answers to the Save / Discard / Cancel close prompt. `null` at a
 * call site means the user has not answered yet.
 */
export type CloseChoice = "save" | "discard" | "cancel";

/**
 * What `decideCloseGuard` decides a close request does: `prompt` awaits a
 * choice, `stay` keeps the window, `close`/`discard` close without writing, and
 * `save`/`save-as` enter the save flow (Save As only when the document has no
 * path yet).
 */
export type CloseGuardAction = "close" | "prompt" | "stay" | "discard" | "save" | "save-as";

/**
 * Wrapper around the chosen close action so callers switch on `.action` instead
 * of a bare string; returned by `decideCloseGuard`.
 */
export interface CloseGuardDecision {
  action: CloseGuardAction;
}

/**
 * Result of a save attempt; only `saved` lets the window close, as enforced by
 * `closeAfterSave`.
 */
export type SaveOutcome = "saved" | "cancelled" | "failed";

const KET_EXTENSION = ".ket";
const DEFAULT_NAME = "untitled";

const EXPORT_REQUESTS: Record<ExportFormat, ExportRequest> = {
  v2000: { format: "v2000", source: "getMolfile", argument: "v2000", extension: ".mol" },
  v3000: { format: "v3000", source: "getMolfile", argument: "v3000", extension: ".mol" },
  smiles: { format: "smiles", source: "getSmiles", argument: null, extension: ".smi" },
  inchi: { format: "inchi", source: "getInchi", argument: null, extension: ".inchi" },
  svg: { format: "svg", source: "generateImage", argument: "svg", extension: ".svg" },
  png: { format: "png", source: "generateImage", argument: "png", extension: ".png" },
};

/** A fresh, clean document with no path. */
export function newDocument(): DocumentState {
  return { path: null, format: "ket", dirty: false };
}

/** A clean document backed by an existing `.ket` file. */
export function openDocument(path: string): DocumentState {
  return { path, format: "ket", dirty: false };
}

/** Marks the document as having unsaved edits. */
export function markDirty(state: DocumentState): DocumentState {
  return { ...state, dirty: true };
}

/** Records a successful save to `path`: the document becomes clean there. */
export function applySaved(state: DocumentState, path: string): DocumentState {
  return { ...state, path, dirty: false };
}

/** File name without directory or extension, plus `*` while dirty. */
export function documentTitle(state: DocumentState): string {
  const base = state.path === null ? "Untitled" : baseName(state.path);
  return state.dirty ? `${base}*` : base;
}

/** The document name used in dialog copy: base name, or `Untitled`. */
export function documentName(path: string | null): string {
  return path === null ? "Untitled" : baseName(path);
}

/**
 * Export file name: the document base name plus the format extension. A
 * path-less document prefills its fallback name, else `untitled`.
 */
export function exportFileName(
  path: string | null,
  extension: string,
  fallbackName?: string | null,
): string {
  if (path !== null) return `${baseName(path)}${extension}`;
  return `${fallbackName ?? DEFAULT_NAME}${extension}`;
}

/**
 * Where Save writes: the current path, or `<fallbackName>.ket` for an imported
 * path-less document, else the default for a new one.
 */
export function saveTarget(state: DocumentState, fallbackName?: string | null): string {
  if (state.path !== null) return state.path;
  return `${fallbackName ?? DEFAULT_NAME}${KET_EXTENSION}`;
}

/** Save As target: keeps `.ket`, appending it when the extension is missing. */
export function saveAsTarget(path: string): string {
  return /\.ket$/i.test(path) ? path : `${path}${KET_EXTENSION}`;
}

/** The `.ket` write behind Save. */
export function saveRequest(state: DocumentState, fallbackName?: string | null): SaveRequest {
  return {
    path: saveTarget(state, fallbackName),
    format: "ket",
    extension: KET_EXTENSION,
    source: "getKet",
  };
}

/** Maps an export format to its Ketcher source, argument and file extension. */
export function exportRequest(format: ExportFormat): ExportRequest {
  return { ...EXPORT_REQUESTS[format] };
}

/**
 * Runs an export: it writes a separate file and never changes the document
 * path, format or dirty flag.
 */
export function applyExport(
  state: DocumentState,
  format: ExportFormat,
): { state: DocumentState; request: ExportRequest } {
  return { state, request: exportRequest(format) };
}

/**
 * Decides what a close request does. `choice` is `null` while the user has not
 * answered the Save / Discard / Cancel prompt.
 */
export function decideCloseGuard(
  state: DocumentState,
  choice: CloseChoice | null,
): CloseGuardDecision {
  if (!state.dirty) return { action: "close" };
  if (choice === null) return { action: "prompt" };
  if (choice === "cancel") return { action: "stay" };
  if (choice === "discard") return { action: "discard" };
  return { action: state.path === null ? "save-as" : "save" };
}

/** A close may proceed only after the save actually succeeded. */
export function closeAfterSave(result: SaveOutcome): "close" | "stay" {
  return result === "saved" ? "close" : "stay";
}

/** Last path segment, on both POSIX (`/`) and Windows (`\`) separators. */
function baseName(path: string): string {
  const segments = path.split(/[\\/]/);
  const name = segments[segments.length - 1] || path;
  return name.toLowerCase().endsWith(KET_EXTENSION) ? name.slice(0, -KET_EXTENSION.length) : name;
}

/**
 * Projects a tab onto the document state Save and Export consume, adding the
 * tab's display name. The format is always `.ket`; only the user's chosen path,
 * the name and the dirty flag vary.
 */
export function documentView(tab: TabState): DocumentState & { name: string | null } {
  return { path: tab.path, name: tab.name, format: "ket", dirty: tab.dirty };
}
