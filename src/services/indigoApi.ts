/**
 * Indigo sidecar discovery.
 *
 * The sidecar reports the port it actually bound to, which may not be the
 * preferred one if that port was already in use, and it starts asynchronously.
 * `resolveApiBase` therefore polls `GET /v2/info` until it answers or the
 * startup deadline expires, and `parseIndigoInfo` reads the version and real
 * port from that body without trusting it. It never throws on a missing
 * sidecar: the deadline returns the fallback base with `available: false` so
 * the shell can report the engine as unavailable.
 */

import { invoke } from "@tauri-apps/api/core";

import { fetchWithTimeout } from "./fetchWithTimeout";

/** Versions and the real port read from `GET /v2/info`; never assumed values. */
export interface IndigoInfo {
  /** The Indigo version the sidecar ships, or `null` when unreported. */
  version: string | null;
  /** The port the sidecar actually bound to, or `null` before discovery. */
  port: number | null;
}

/** The resolved Indigo API base plus the sidecar's reported info. */
export interface ResolvedApi {
  /** Ketcher's server base, always `http://127.0.0.1:<port>/v2/`. */
  apiBase: string;
  /** The version and port parsed from `/v2/info`. */
  info: IndigoInfo;
  /**
   * Whether `/v2/info` actually answered before the deadline. `false` means the
   * returned `apiBase` is the fallback: callers show the engine-unavailable
   * message instead of treating the sidecar as present.
   */
  available: boolean;
}

/** The I/O seams `resolveApiBase` uses; tests inject them to avoid Tauri/timers. */
export interface ResolveApiBaseDeps {
  /** Reads the port the Tauri host bound (`indigo_port`). */
  invokePort: () => Promise<number>;
  /** Requests `/v2/info` with the given per-request timeout. */
  probe: (url: string, timeoutMs: number) => Promise<Response>;
  /** Waits one poll interval before retrying. */
  sleep: (ms: number) => Promise<void>;
  /** The clock used for the startup deadline. */
  now: () => number;
}

const DEFAULT_PORT = 9321;
const STARTUP_DEADLINE_MS = 20_000;
const POLL_INTERVAL_MS = 300;
const PROBE_TIMEOUT_MS = 1_000;

/** The production seams: Tauri invoke, the timed fetch, real timers and clock. */
const defaultDeps: ResolveApiBaseDeps = {
  invokePort: () => invoke<number>("indigo_port"),
  probe: (url, timeoutMs) => fetchWithTimeout(url, timeoutMs),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

/** Reads `indigo_version` and the port in `api_path`, tolerating a bad body. */
export function parseIndigoInfo(body: unknown, fallbackPort: number): IndigoInfo {
  if (typeof body !== "object" || body === null) {
    return { version: null, port: fallbackPort };
  }

  const record = body as Record<string, unknown>;
  const version =
    typeof record.indigo_version === "string" && record.indigo_version.length > 0
      ? record.indigo_version
      : null;

  let port = fallbackPort;
  if (typeof record.api_path === "string") {
    try {
      const parsed = new URL(record.api_path);
      if (parsed.port !== "") port = Number(parsed.port);
    } catch {
      // Keep the port the host reported.
    }
  }

  return { version, port };
}

/**
 * Resolve the Indigo API base URL and the real sidecar info.
 *
 * The sidecar reports the port it actually bound to, which may not be the
 * preferred one if that port was already in use. It also starts asynchronously,
 * so we poll until /v2/info answers. When the deadline passes the function
 * still returns a base with `available: false`, so the shell can report the
 * missing engine without throwing or blocking the window.
 */
export async function resolveApiBase(deps: Partial<ResolveApiBaseDeps> = {}): Promise<ResolvedApi> {
  const { invokePort, probe, sleep, now } = { ...defaultDeps, ...deps };
  const deadline = now() + STARTUP_DEADLINE_MS;
  let port = DEFAULT_PORT;

  while (now() < deadline) {
    try {
      port = await invokePort();
    } catch {
      // Not running under Tauri (plain browser): keep the default.
    }

    try {
      const res = await probe(`http://127.0.0.1:${port}/v2/info`, PROBE_TIMEOUT_MS);
      if (res.ok) {
        let info: IndigoInfo = { version: null, port };
        try {
          info = parseIndigoInfo(await res.json(), port);
        } catch {
          // The endpoint answered but not with JSON; keep the fallback.
        }
        return { apiBase: `http://127.0.0.1:${port}/v2/`, info, available: true };
      }
    } catch {
      // Sidecar not ready yet.
    }

    await sleep(POLL_INTERVAL_MS);
  }

  // Give up and report the missing engine while still returning a base.
  return {
    apiBase: `http://127.0.0.1:${port}/v2/`,
    info: { version: null, port },
    available: false,
  };
}
