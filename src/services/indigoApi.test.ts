import { describe, expect, it, vi } from "vitest";

import { parseIndigoInfo, resolveApiBase, type ResolveApiBaseDeps } from "./indigoApi";

/** Minimal `Response` fake: only `ok` and `json` are read by the resolver. */
function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body,
  } as unknown as Response;
}

/** Deterministic seams so no test touches the Tauri host, the network or a timer. */
function resolveDeps(overrides: Partial<ResolveApiBaseDeps> = {}): ResolveApiBaseDeps {
  return {
    invokePort: async () => 9321,
    probe: async () => jsonResponse({}),
    sleep: async () => undefined,
    now: () => 0,
    ...overrides,
  };
}

describe("parseIndigoInfo", () => {
  it("reads the version and the port from a well-formed body", () => {
    const info = parseIndigoInfo(
      { indigo_version: "1.49.0", api_path: "http://127.0.0.1:9334/v2/" },
      9321,
    );

    expect(info).toEqual({ version: "1.49.0", port: 9334 });
  });

  it("keeps the fallback port when api_path carries no explicit port", () => {
    const info = parseIndigoInfo({ api_path: "http://127.0.0.1/v2/" }, 9321);

    expect(info).toEqual({ version: null, port: 9321 });
  });

  it("keeps the fallback port when api_path is malformed", () => {
    const info = parseIndigoInfo({ api_path: "not a url" }, 9321);

    expect(info).toEqual({ version: null, port: 9321 });
  });

  it("returns a null version when it is missing or blank", () => {
    expect(parseIndigoInfo({ api_path: "http://127.0.0.1:9334/v2/" }, 9321).version).toBeNull();
    expect(
      parseIndigoInfo({ indigo_version: "", api_path: "http://127.0.0.1:9334/v2/" }, 9321).version,
    ).toBeNull();
  });

  it("returns the fallback port for a non-object body", () => {
    for (const body of [null, undefined, "oops", 42]) {
      expect(parseIndigoInfo(body, 9321)).toEqual({ version: null, port: 9321 });
    }
  });
});

describe("resolveApiBase", () => {
  it("returns the base and the parsed info once /v2/info answers", async () => {
    const deps = resolveDeps({
      invokePort: async () => 9333,
      probe: async () =>
        jsonResponse({
          indigo_version: "1.49.0",
          api_path: "http://127.0.0.1:9334/v2/",
        }),
    });

    const result = await resolveApiBase(deps);

    expect(result).toEqual({
      apiBase: "http://127.0.0.1:9333/v2/",
      info: { version: "1.49.0", port: 9334 },
      available: true,
    });
  });

  it("keeps the default port when the host invoke fails outside Tauri", async () => {
    const deps = resolveDeps({
      invokePort: async () => {
        throw new Error("not running under Tauri");
      },
      probe: async () => jsonResponse({ indigo_version: "1.49.0" }),
    });

    const result = await resolveApiBase(deps);

    expect(result.apiBase).toBe("http://127.0.0.1:9321/v2/");
    expect(result.info).toEqual({ version: "1.49.0", port: 9321 });
  });

  it("retries after the 300ms poll when the sidecar is not ready yet", async () => {
    let attempt = 0;
    const probe = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw new Error("sidecar not ready");
      return jsonResponse({ indigo_version: "1.49.0" });
    });
    const sleep = vi.fn(async () => undefined);

    const result = await resolveApiBase(resolveDeps({ probe, sleep }));

    expect(probe).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(300);
    expect(result.info.version).toBe("1.49.0");
  });

  it("keeps the fallback info when the endpoint answers without JSON", async () => {
    const deps = resolveDeps({
      invokePort: async () => 9333,
      probe: async () =>
        ({
          ok: true,
          json: async () => {
            throw new Error("not json");
          },
        }) as unknown as Response,
    });

    const result = await resolveApiBase(deps);

    expect(result).toEqual({
      apiBase: "http://127.0.0.1:9333/v2/",
      info: { version: null, port: 9333 },
      available: true,
    });
  });

  it("returns the fallback base and an unavailable marker instead of throwing after the deadline", async () => {
    const times = [0, 100, 20_000];
    let index = 0;
    const probe = vi.fn(async () => {
      throw new Error("sidecar never answered");
    });

    const result = await resolveApiBase(
      resolveDeps({
        probe,
        now: () => times[Math.min(index++, times.length - 1)],
      }),
    );

    expect(probe).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      apiBase: "http://127.0.0.1:9321/v2/",
      info: { version: null, port: 9321 },
      available: false,
    });
  });
});
