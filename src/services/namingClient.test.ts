import { afterEach, describe, expect, it, vi } from "vitest";

import { NAMING_ERROR_MESSAGES, namingErrorFor, type NamingErrorCode } from "../core/tabNaming";
import type { FetchLike } from "./modelSetup";
import { NAMING_CLIENT_TIMEOUT_MS, NAMING_PUBCHEM_ROUTE, lookupCommonName } from "./namingClient";

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function abortingResponse(status: number): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      throw new SyntaxError("Unexpected end of JSON input");
    },
  } as unknown as Response;
}

const BASE = "http://127.0.0.1:9321/v2/";
const IDENTITY = "smiles:CC(=O)Oc1ccccc1C(=O)O";

describe("naming client contract constants", () => {
  it("pins the sidecar route, 6 s timeout and documented error messages", () => {
    expect(NAMING_PUBCHEM_ROUTE).toBe("/v2/names/pubchem");
    expect(NAMING_CLIENT_TIMEOUT_MS).toBe(6000);
    expect(NAMING_ERROR_MESSAGES).toEqual({
      invalid_identity: "Send a valid structure identity between 1 and 4096 characters.",
      rate_limited: "Too many name lookups at once. Wait a moment and try again.",
      timeout: "The PubChem name lookup timed out. Try again.",
      unavailable: "PubChem is unreachable. Check your network connection and try again.",
      upstream_error: "PubChem returned an unexpected response. Try again.",
    });
    expect(namingErrorFor("rate_limited", 3.2)).toEqual({
      code: "rate_limited",
      message: NAMING_ERROR_MESSAGES.rate_limited,
      retry_after_seconds: 4,
    });
    expect(namingErrorFor("timeout", -1).retry_after_seconds).toBeNull();
  });
});

describe("lookupCommonName request shape", () => {
  it("posts only the trimmed smiles identity to the sidecar route", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      jsonResponse(200, { identity: IDENTITY, source: "pubchem", name: "Aspirin" }),
    );

    const result = await lookupCommonName({
      apiBase: BASE,
      identity: `  ${IDENTITY}  `,
      fetch,
    });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("http://127.0.0.1:9321/v2/names/pubchem");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    expect(init?.body).toBe(JSON.stringify({ identity: IDENTITY }));
    expect(JSON.parse(String(init?.body ?? ""))).toEqual({ identity: IDENTITY });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(result).toEqual({
      ok: true,
      identity: IDENTITY,
      source: "pubchem",
      name: "Aspirin",
    });
  });

  it("joins the route under an api base without a trailing slash", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      jsonResponse(200, { identity: IDENTITY, source: "pubchem", name: null }),
    );

    const result = await lookupCommonName({
      apiBase: "http://127.0.0.1:9333/v2",
      identity: IDENTITY,
      fetch,
    });

    expect(fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:9333/v2/names/pubchem");
    expect(result).toEqual({
      ok: true,
      identity: IDENTITY,
      source: "pubchem",
      name: null,
    });
  });

  it("returns invalid_identity without fetching for malformed or missing identities", async () => {
    const fetch = vi.fn<FetchLike>(async () => jsonResponse(200, {}));

    for (const identity of [
      "",
      "   ",
      "CCO",
      "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      "smiles:",
      "smiles:CC O",
      "smiles:CC\nO",
      `smiles:${"C".repeat(4096)}`,
    ]) {
      const result = await lookupCommonName({ apiBase: BASE, identity, fetch });
      expect(result).toEqual({
        ok: false,
        error: { ...namingErrorFor("invalid_identity") },
      });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns unavailable without fetching when the sidecar base is missing", async () => {
    const fetch = vi.fn<FetchLike>(async () => jsonResponse(200, {}));

    const result = await lookupCommonName({ apiBase: null, identity: IDENTITY, fetch });

    expect(result).toEqual({ ok: false, error: namingErrorFor("unavailable") });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("lookupCommonName response normalization", () => {
  it("accepts a completed no-match response with name null", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      jsonResponse(200, { identity: IDENTITY, source: "pubchem", name: null }),
    );

    expect(await lookupCommonName({ apiBase: BASE, identity: IDENTITY, fetch })).toEqual({
      ok: true,
      identity: IDENTITY,
      source: "pubchem",
      name: null,
    });
  });

  it("maps malformed 200 bodies and mismatched identities/sources/names to upstream_error", async () => {
    const bodies: unknown[] = [
      null,
      "string",
      { identity: IDENTITY, source: "other", name: "Aspirin" },
      { identity: "smiles:CCO", source: "pubchem", name: "Aspirin" },
      { identity: IDENTITY, source: "pubchem", name: "" },
      { identity: IDENTITY, source: "pubchem", name: "   " },
      { identity: IDENTITY, source: "pubchem", name: 42 },
      { identity: IDENTITY, source: "pubchem", name: "n".repeat(257) },
      { identity: IDENTITY, source: "pubchem" },
    ];

    for (const body of bodies) {
      const fetch = vi.fn<FetchLike>(async () => jsonResponse(200, body));
      expect(await lookupCommonName({ apiBase: BASE, identity: IDENTITY, fetch })).toEqual({
        ok: false,
        error: namingErrorFor("upstream_error"),
      });
    }

    const malformed = vi.fn<FetchLike>(async () => abortingResponse(200));
    expect(await lookupCommonName({ apiBase: BASE, identity: IDENTITY, fetch: malformed })).toEqual(
      { ok: false, error: namingErrorFor("upstream_error") },
    );
  });

  it("maps documented 400/429/503 error envelopes without leaking identities or raw bodies", async () => {
    const cases: Array<{ status: number; code: NamingErrorCode; retry: number | null }> = [
      { status: 400, code: "invalid_identity", retry: null },
      { status: 429, code: "rate_limited", retry: 5 },
      { status: 503, code: "timeout", retry: null },
      { status: 503, code: "unavailable", retry: null },
      { status: 503, code: "upstream_error", retry: null },
    ];

    for (const item of cases) {
      const fetch = vi.fn<FetchLike>(async () =>
        jsonResponse(item.status, {
          error: "raw upstream detail with secret",
          code: item.code,
          retry_after_seconds: item.retry,
        }),
      );

      const result = await lookupCommonName({ apiBase: BASE, identity: IDENTITY, fetch });

      expect(result).toEqual({
        ok: false,
        error: {
          code: item.code,
          message: NAMING_ERROR_MESSAGES[item.code],
          retry_after_seconds: item.retry,
        },
      });
      if (!result.ok) {
        expect(result.error.message).not.toContain(IDENTITY);
        expect(result.error.message).not.toContain("raw upstream detail");
      }
    }
  });

  it("falls back to status-based codes for missing, malformed or unknown error envelopes", async () => {
    const cases: Array<{ status: number; body: unknown; code: NamingErrorCode }> = [
      { status: 400, body: { error: "bad" }, code: "invalid_identity" },
      { status: 429, body: { error: "slow" }, code: "rate_limited" },
      { status: 503, body: { error: "down" }, code: "unavailable" },
      { status: 500, body: { error: "boom" }, code: "upstream_error" },
      { status: 429, body: { error: "slow", code: "not-a-code" }, code: "rate_limited" },
    ];

    for (const item of cases) {
      const fetch = vi.fn<FetchLike>(async () => jsonResponse(item.status, item.body));
      expect(await lookupCommonName({ apiBase: BASE, identity: IDENTITY, fetch })).toMatchObject({
        ok: false,
        error: { code: item.code },
      });
    }
  });

  it("normalizes negative, non-finite and non-numeric retry hints to null", async () => {
    for (const retry of [-2, "5", Number.NaN, Number.POSITIVE_INFINITY, null]) {
      const fetch = vi.fn<FetchLike>(async () =>
        jsonResponse(429, {
          error: "slow",
          code: "rate_limited",
          retry_after_seconds: retry,
        }),
      );

      const result = await lookupCommonName({ apiBase: BASE, identity: IDENTITY, fetch });
      expect(result).toMatchObject({ ok: false, error: { retry_after_seconds: null } });
    }
  });

  it("maps an aborted or offline fetch to unavailable", async () => {
    const fetch = vi.fn<FetchLike>(async () => {
      throw new TypeError("Failed to fetch");
    });

    const result = await lookupCommonName({ apiBase: BASE, identity: IDENTITY, fetch });
    expect(result).toEqual({ ok: false, error: namingErrorFor("unavailable") });
  });
});

describe("lookupCommonName timeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("aborts at the 6 s client timeout and maps to timeout", async () => {
    vi.useFakeTimers();
    let aborted = false;
    const fetch = vi.fn<FetchLike>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        }),
    );

    const pending = lookupCommonName({ apiBase: BASE, identity: IDENTITY, fetch });
    await vi.advanceTimersByTimeAsync(NAMING_CLIENT_TIMEOUT_MS - 1);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const result = await pending;

    expect(aborted).toBe(true);
    expect(result).toEqual({ ok: false, error: namingErrorFor("timeout") });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the timeout timer after a successful response", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<FetchLike>(async () =>
      jsonResponse(200, { identity: IDENTITY, source: "pubchem", name: "Aspirin" }),
    );

    await lookupCommonName({ apiBase: BASE, identity: IDENTITY, fetch });

    expect(vi.getTimerCount()).toBe(0);
  });
});
