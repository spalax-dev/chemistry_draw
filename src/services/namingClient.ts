/**
 * Sidecar tab-naming HTTP client (ADR 0020, `docs/planning/contracts.md`
 * §3.8, §5.2.4).
 *
 * Posts only `{ identity }` (the canonical `smiles:<canonical SMILES>`
 * structure identity) to the loopback sidecar route `POST /v2/names/pubchem`,
 * aborts at the 6 s client safety net and maps the documented
 * `400`/`429`/`503` error envelopes and transport failures to normalized,
 * user-safe non-blocking errors. It never imports Tauri, never calls PubChem
 * directly, never logs identities/names/structures and never throws.
 */

import type { FetchLike } from "./modelSetup";
import {
  TAB_NAMING_NAME_MAX_CHARS,
  namingErrorFor,
  normalizeStructureIdentity,
  type NamingClientResult,
  type NamingErrorCode,
} from "../core/tabNaming";

/** Loopback sidecar route for the online common-name lookup. */
export const NAMING_PUBCHEM_ROUTE = "/v2/names/pubchem";

/** Client abort safety net, beyond the sidecar's 5 s upstream bound. */
export const NAMING_CLIENT_TIMEOUT_MS = 6000;

/** Options for {@link lookupCommonName}. */
export interface LookupCommonNameOptions {
  /** Resolved sidecar base (`http://127.0.0.1:<port>/v2/`), or `null`. */
  apiBase: string | null;
  /** Canonical `smiles:<canonical SMILES>` structure identity. */
  identity: string;
  /** Injectable fetch implementation for tests; defaults to bound `fetch`. */
  fetch?: FetchLike;
  /** Client abort timeout in milliseconds; defaults to 6000. */
  timeoutMs?: number;
}

const ERROR_CODES: readonly NamingErrorCode[] = [
  "invalid_identity",
  "rate_limited",
  "timeout",
  "unavailable",
  "upstream_error",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNamingErrorCode(value: unknown): value is NamingErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

function namingUrl(apiBase: string): string {
  const base = apiBase.replace(/\/+$/, "");
  return base.endsWith("/v2") ? `${base}/names/pubchem` : `${base}${NAMING_PUBCHEM_ROUTE}`;
}

function failure(
  code: NamingErrorCode,
  retryAfterSeconds: number | null = null,
): NamingClientResult {
  return { ok: false, error: namingErrorFor(code, retryAfterSeconds) };
}

function fallbackCodeForStatus(status: number): NamingErrorCode {
  if (status === 400) return "invalid_identity";
  if (status === 429) return "rate_limited";
  if (status === 503) return "unavailable";
  return "upstream_error";
}

function sanitizeRetry(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.ceil(value)
    : null;
}

async function readErrorFailure(
  response: Response,
  isTimedOut: () => boolean,
): Promise<NamingClientResult> {
  let code: NamingErrorCode = fallbackCodeForStatus(response.status);
  let retry: number | null = null;
  try {
    const body: unknown = await response.json();
    if (isRecord(body)) {
      if (isNamingErrorCode(body.code)) code = body.code;
      retry = sanitizeRetry(body.retry_after_seconds);
    }
  } catch {
    if (isTimedOut()) return failure("timeout");
    // Malformed/absent error body: keep the status-derived code and safe text.
  }
  return failure(code, retry);
}

function successFor(identity: string, body: unknown): NamingClientResult {
  if (!isRecord(body)) return failure("upstream_error");
  if (body.source !== "pubchem") return failure("upstream_error");
  if (body.identity !== identity) return failure("upstream_error");

  const rawName = body.name;
  if (rawName === null) {
    return { ok: true, identity, source: "pubchem", name: null };
  }
  if (typeof rawName !== "string") return failure("upstream_error");
  const name = rawName.trim();
  if (name.length === 0 || name.length > TAB_NAMING_NAME_MAX_CHARS) {
    return failure("upstream_error");
  }
  return { ok: true, identity, source: "pubchem", name };
}

/**
 * Looks up one common name through the sidecar name-lookup route. Invalid
 * identities and a missing sidecar base return a normalized error without
 * fetching; every failure resolves with `{ ok: false, error }` instead of
 * throwing.
 *
 * @param options - sidecar base, structure identity and optional fetch/timeout seams.
 * @returns the normalized found/no-match result or a user-safe error.
 */
export async function lookupCommonName(
  options: LookupCommonNameOptions,
): Promise<NamingClientResult> {
  const identity = normalizeStructureIdentity(options.identity);
  if (identity === null) return failure("invalid_identity");
  if (options.apiBase === null || options.apiBase.trim().length === 0) {
    return failure("unavailable");
  }

  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? NAMING_CLIENT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    let response: Response;
    try {
      response = await fetchImpl(namingUrl(options.apiBase), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ identity }),
        signal: controller.signal,
      });
    } catch {
      return failure(timedOut ? "timeout" : "unavailable");
    }

    if (!response.ok) {
      return await readErrorFailure(response, () => timedOut);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return failure(timedOut ? "timeout" : "upstream_error");
    }
    return successFor(identity, body);
  } finally {
    clearTimeout(timer);
  }
}
