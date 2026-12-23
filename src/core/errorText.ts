/**
 * User-facing error copy for the chemistry server and the editor.
 *
 * The sidecar and Ketcher return technical strings; this module maps the known
 * failures to actionable hints and normalizes anything else to a printable
 * message. It is pure (no DOM, no Tauri), so the copy is pinned by Vitest and
 * `App` only decides where to show it.
 */

/**
 * Known technical message fragments mapped to the advice the user sees.
 * `friendly` matches by substring, in declaration order.
 */
export const SIMPLE_ERRORS: Record<string, string> = {
  "already have edge between vertices":
    "The structure contains duplicate bonds. Please remove overlapping bonds and try again.",
  "Indigo load error":
    "Cannot read the structure. The data may be corrupted or in an unsupported format.",
  "Load failed": "The chemistry server is not responding. Restart the app or check the connection.",
  "Failed to fetch":
    "The chemistry server is not responding. Restart the app or check the connection.",
  "Connection terminated unexpectedly":
    "The chemistry server stopped unexpectedly. Restart the app.",
};

/**
 * Returns the friendly hint for the first known fragment contained in `msg`,
 * or an empty string when the message is not catalogued. The caller falls back
 * to the raw message in that case.
 */
export function friendly(msg: string): string {
  for (const [key, hint] of Object.entries(SIMPLE_ERRORS)) {
    if (msg.includes(key)) return hint;
  }
  return "";
}

/**
 * Normalizes an unknown thrown value to a printable message: an `Error`'s
 * `message`, the value's string form otherwise, and `"unknown error"` when the
 * result is empty.
 */
export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 0 ? message : "unknown error";
}
