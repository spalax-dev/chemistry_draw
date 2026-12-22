import { afterEach, describe, expect, it, vi } from "vitest";

import type { FetchLike } from "./modelSetup";
import { SEARCH_CLIENT_TIMEOUT_MS, SEARCH_PUBCHEM_ROUTE, searchPubChem } from "./searchClient";
import { SEARCH_ERROR_MESSAGES } from "../core/search";

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function bodyResponse(status: number, body: unknown): Response {
  return jsonResponse(status, body);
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

const WIRE_ASPIRIN = {
  source: "pubchem",
  id: "2244",
  name: "Aspirin",
  aliases: ["acetylsalicylic acid"],
  smiles: "CC(=O)Oc1ccccc1C(=O)O",
  inchikey: "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
  identity: "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
  molecular_formula: "C9H8O4",
  molecular_weight: 180.16,
  iupac_name: "2-acetyloxybenzoic acid",
};

describe("search client contract constants", () => {
  it("pins the route, timeout and client error mapping", () => {
    expect(SEARCH_PUBCHEM_ROUTE).toBe("/v2/search/pubchem");
    expect(SEARCH_CLIENT_TIMEOUT_MS).toBe(6000);
  });
});

describe("searchPubChem request shape", () => {
  it("posts only the trimmed query to the sidecar route", async () => {
    const fetch = vi.fn<FetchLike>(async () => jsonResponse(200, { results: [] }));

    await searchPubChem({ apiBase: BASE, query: "  aspirin  ", fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("http://127.0.0.1:9321/v2/search/pubchem");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    expect(init?.body).toBe('{"query":"aspirin"}');
    expect(JSON.parse(String(init?.body ?? ""))).toEqual({ query: "aspirin" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("joins the route under an api base without a trailing slash", async () => {
    const fetch = vi.fn<FetchLike>(async () => jsonResponse(200, { results: [] }));

    await searchPubChem({ apiBase: "http://127.0.0.1:9333/v2", query: "aspirin", fetch });

    expect(fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:9333/v2/search/pubchem");
  });

  it("returns empty results for a no-match 200 response", async () => {
    const fetch = vi.fn<FetchLike>(async () => jsonResponse(200, { results: [] }));

    const result = await searchPubChem({ apiBase: BASE, query: "nothing", fetch });

    expect(result).toEqual({ ok: true, results: [] });
  });

  it("normalizes, filters and caps successful results", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      jsonResponse(200, {
        results: [
          WIRE_ASPIRIN,
          { ...WIRE_ASPIRIN, id: "bad", smiles: "" },
          { ...WIRE_ASPIRIN, name: "Aspirin duplicate" },
          {
            ...WIRE_ASPIRIN,
            id: "2519",
            name: "Caffeine",
            inchikey: null,
            identity: "pubchem:2519",
          },
        ],
      }),
    );

    const result = await searchPubChem({ apiBase: BASE, query: "aspirin", fetch });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.results.map((item) => item.id)).toEqual(["2244", "2519"]);
    expect(result.results[0]).toMatchObject({
      source: "pubchem",
      name: "Aspirin",
      smiles: WIRE_ASPIRIN.smiles,
      ket: null,
      cached: false,
      cache_bucket: null,
      starred: false,
      identity: "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      molecular_formula: "C9H8O4",
      molecular_weight: 180.16,
      iupac_name: "2-acetyloxybenzoic acid",
    });
    expect(result.results[1]?.identity).toBe("pubchem:2519");
  });

  it("returns invalid_query without calling fetch for empty or over-long queries", async () => {
    const fetch = vi.fn<FetchLike>(async () => jsonResponse(200, { results: [] }));

    const empty = await searchPubChem({ apiBase: BASE, query: "   ", fetch });
    const long = await searchPubChem({ apiBase: BASE, query: "x".repeat(257), fetch });

    expect(empty).toEqual({
      ok: false,
      error: {
        code: "invalid_query",
        message: SEARCH_ERROR_MESSAGES.invalid_query,
        retry_after_seconds: null,
      },
    });
    expect(long).toMatchObject({ ok: false, error: { code: "invalid_query" } });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("searchPubChem error mapping", () => {
  it("maps documented error envelopes and the rate-limit retry hint", async () => {
    const cases: Array<{
      status: number;
      code: "invalid_query" | "rate_limited" | "timeout" | "unavailable" | "upstream_error";
      retry: number | null;
    }> = [
      { status: 400, code: "invalid_query", retry: null },
      { status: 429, code: "rate_limited", retry: 7 },
      { status: 503, code: "timeout", retry: null },
      { status: 503, code: "unavailable", retry: null },
      { status: 503, code: "upstream_error", retry: null },
    ];

    for (const item of cases) {
      const fetch = vi.fn<FetchLike>(async () =>
        bodyResponse(item.status, {
          error: "raw upstream detail",
          code: item.code,
          retry_after_seconds: item.retry,
        }),
      );

      const result = await searchPubChem({ apiBase: BASE, query: "secretquery", fetch });

      expect(result).toEqual({
        ok: false,
        error: {
          code: item.code,
          message: SEARCH_ERROR_MESSAGES[item.code],
          retry_after_seconds: item.retry,
        },
      });
      if (!result.ok) {
        expect(result.error.message).not.toContain("secretquery");
        expect(result.error.message).not.toContain("raw upstream detail");
      }
    }
  });

  it("falls back to status-based codes when the error envelope is malformed or missing", async () => {
    const cases: Array<{
      status: number;
      body: unknown;
      code: string;
    }> = [
      { status: 400, body: { error: "bad" }, code: "invalid_query" },
      { status: 429, body: { error: "slow" }, code: "rate_limited" },
      { status: 503, body: { error: "down" }, code: "unavailable" },
      { status: 500, body: { error: "boom" }, code: "upstream_error" },
    ];

    for (const item of cases) {
      const fetch = vi.fn<FetchLike>(async () => bodyResponse(item.status, item.body));

      const result = await searchPubChem({ apiBase: BASE, query: "aspirin", fetch });

      expect(result).toMatchObject({ ok: false, error: { code: item.code } });
    }
  });

  it("normalizes a negative or non-numeric retry hint to null", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      bodyResponse(429, { error: "slow", code: "rate_limited", retry_after_seconds: -2 }),
    );

    const result = await searchPubChem({ apiBase: BASE, query: "aspirin", fetch });

    expect(result).toMatchObject({ ok: false, error: { retry_after_seconds: null } });
  });

  it("maps a malformed 200 body to upstream_error", async () => {
    const fetch = vi.fn<FetchLike>(async () => abortingResponse(200));

    const result = await searchPubChem({ apiBase: BASE, query: "aspirin", fetch });

    expect(result).toMatchObject({ ok: false, error: { code: "upstream_error" } });
  });

  it("maps an aborted/offline fetch to unavailable", async () => {
    const fetch = vi.fn<FetchLike>(async () => {
      throw new TypeError("Failed to fetch");
    });

    const result = await searchPubChem({ apiBase: BASE, query: "aspirin", fetch });

    expect(result).toMatchObject({ ok: false, error: { code: "unavailable" } });
  });

  it("returns unavailable without fetching when the sidecar base is unavailable", async () => {
    const fetch = vi.fn<FetchLike>(async () => jsonResponse(200, { results: [] }));

    const result = await searchPubChem({ apiBase: null, query: "aspirin", fetch });

    expect(result).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("searchPubChem timeout", () => {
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

    const pending = searchPubChem({ apiBase: BASE, query: "aspirin", fetch });
    await vi.advanceTimersByTimeAsync(5999);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    const result = await pending;

    expect(aborted).toBe(true);
    expect(result).toEqual({
      ok: false,
      error: {
        code: "timeout",
        message: SEARCH_ERROR_MESSAGES.timeout,
        retry_after_seconds: null,
      },
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears the timeout timer after a successful response", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<FetchLike>(async () => jsonResponse(200, { results: [] }));

    await searchPubChem({ apiBase: BASE, query: "aspirin", fetch });

    expect(vi.getTimerCount()).toBe(0);
  });
});
