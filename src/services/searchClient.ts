/**
 * Sidecar molecule-search HTTP client (ADR 0019, `docs/planning/contracts.md`
 * §3.7, §5.1.3).
 *
 * Posts only `{ query }` to the loopback sidecar proxy at
 * `POST /v2/search/pubchem`, aborts at the 6 s client safety net and maps the
 * documented `400`/`429`/`503` error envelopes (and transport failures) to
 * normalized, user-safe non-blocking errors. It never imports Tauri, calls
 * PubChem directly or logs the query or result structures.
 */

import type { FetchLike } from "./modelSetup";
import {
  normalizePubChemResults,
  normalizeSearchQuery,
  SEARCH_QUERY_MAX_CHARS,
  searchErrorFor,
  type SearchClientResult,
  type SearchErrorCode,
  type SearchResult,
} from "../core/search";

/** Loopback sidecar route for the online molecule-search fallback proxy. */
export const SEARCH_PUBCHEM_ROUTE = "/v2/search/pubchem";

/** Client abort safety net, beyond the sidecar's 5 s upstream bound. */
export const SEARCH_CLIENT_TIMEOUT_MS = 6000;

/** Options for {@link searchPubChem}. */
export interface SearchPubChemOptions {
  /** Resolved sidecar base (`http://127.0.0.1:<port>/v2/`), or `null`. */
  apiBase: string | null;
  /** User query; trimmed before validation and sending. */
  query: string;
  /** Injectable fetch implementation for tests; defaults to bound `fetch`. */
  fetch?: FetchLike;
  /** Client abort timeout in milliseconds; defaults to 6000. */
  timeoutMs?: number;
}

const ERROR_CODES: readonly SearchErrorCode[] = [
  "invalid_query",
  "rate_limited",
  "timeout",
  "unavailable",
  "upstream_error",
];

function isSearchErrorCode(value: unknown): value is SearchErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function searchUrl(apiBase: string): string {
  const base = apiBase.replace(/\/+$/, "");
  return base.endsWith("/v2") ? `${base}/search/pubchem` : `${base}${SEARCH_PUBCHEM_ROUTE}`;
}

function failure(
  code: SearchErrorCode,
  retryAfterSeconds: number | null = null,
): SearchClientResult {
  return { ok: false, error: searchErrorFor(code, retryAfterSeconds) };
}

function fallbackCodeForStatus(status: number): SearchErrorCode {
  if (status === 400) return "invalid_query";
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
): Promise<SearchClientResult> {
  let code: SearchErrorCode = fallbackCodeForStatus(response.status);
  let retry: number | null = null;
  try {
    const body: unknown = await response.json();
    if (isRecord(body)) {
      if (isSearchErrorCode(body.code)) code = body.code;
      retry = sanitizeRetry(body.retry_after_seconds);
    }
  } catch {
    if (isTimedOut()) return failure("timeout");
    // Malformed/absent error body: keep the status-derived code and safe text.
  }
  return failure(code, retry);
}

/**
 * Searches PubChem through the sidecar proxy. Empty or over-long queries and a
 * missing sidecar base return a normalized error without fetching; every
 * failure resolves with `{ ok: false, error }` instead of throwing.
 *
 * @param options - sidecar base, query and optional fetch/timeout seams.
 * @returns normalized live results or a user-safe error.
 */
export async function searchPubChem(options: SearchPubChemOptions): Promise<SearchClientResult> {
  const query = normalizeSearchQuery(options.query);
  if (query.length === 0 || query.length > SEARCH_QUERY_MAX_CHARS) {
    return failure("invalid_query");
  }
  if (options.apiBase === null || options.apiBase.trim().length === 0) {
    return failure("unavailable");
  }

  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? SEARCH_CLIENT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    let response: Response;
    try {
      response = await fetchImpl(searchUrl(options.apiBase), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ query }),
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
    if (!isRecord(body) || !Array.isArray(body.results)) {
      return failure("upstream_error");
    }

    const results: SearchResult[] = normalizePubChemResults(body.results);
    return { ok: true, results };
  } finally {
    clearTimeout(timer);
  }
}
