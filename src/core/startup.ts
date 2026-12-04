/**
 * Startup state for the shell when the Indigo sidecar is involved.
 *
 * The window must open even when the engine cannot start, so the shell models
 * startup as one of three states:
 *
 * - `connecting`: the sidecar base has not resolved yet; the window is already
 *   interactive and no message is shown.
 * - `ready`: `/v2/info` answered and the editor can use the engine.
 * - `unavailable`: discovery timed out or failed. A missing sidecar is
 *   **reported, never fatal**: the app keeps running with a clear message
 *   instead of panicking or blocking the window.
 *
 * `describeStartup` is the pure decision; the shell hooks apply it and the view
 * renders the message through the existing notice/dialog path.
 */

/** The three startup states the shell can be in while the sidecar resolves. */
export type StartupState = "connecting" | "ready" | "unavailable";

/** The derived startup state and the optional message to show the user. */
export interface StartupStatus {
  /** The current startup state. */
  state: StartupState;
  /** The user-facing message for `unavailable`, otherwise `null`. */
  message: string | null;
}

/**
 * The copy shown when the engine did not answer before the startup deadline.
 *
 * It names the engine, says the app is still open, and gives the retry step so
 * a user is not left with a silently broken editor.
 */
export const STARTUP_UNAVAILABLE_MESSAGE =
  "The chemistry engine (Indigo) did not start. The app is open, but drawing and structure loading are unavailable until the sidecar starts. Reopen the app to retry.";

/**
 * Decide the startup state and message from the discovery result.
 *
 * @param available - `null` while discovery is pending, `true` when `/v2/info`
 *   answered, `false` when the deadline passed without an answer.
 * @returns the state plus the message to show; only `unavailable` has one.
 */
export function describeStartup(available: boolean | null): StartupStatus {
  if (available === null) {
    return { state: "connecting", message: null };
  }
  if (available) {
    return { state: "ready", message: null };
  }
  return { state: "unavailable", message: STARTUP_UNAVAILABLE_MESSAGE };
}
