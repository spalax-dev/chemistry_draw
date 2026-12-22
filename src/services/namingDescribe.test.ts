import { describe, expect, it, vi } from "vitest";

import type { FetchLike } from "./modelSetup";
import { describeKet } from "./namingDescribe";

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

const BASE = "http://127.0.0.1:9321/v2/";
const KET = '{"root":{"nodes":[{"$ref":"mol0"}]},"mol0":{"type":"molecule"}}';

describe("describeKet local Indigo adapter", () => {
  it("converts the committed ket to canonical SMILES then calculates the gross formula", async () => {
    const fetch = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          struct: "  CC(=O)Oc1ccccc1C(=O)O  ",
          format: "chemical/x-daylight-smiles",
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { gross: "C 9 H 8 O 4" }));

    const result = await describeKet({ apiBase: BASE, ket: ` ${KET} `, fetch });

    expect(result).toEqual({ canonicalSmiles: "CC(=O)Oc1ccccc1C(=O)O", formula: "C9H8O4" });
    expect(fetch).toHaveBeenCalledTimes(2);

    const [convertUrl, convertInit] = fetch.mock.calls[0] ?? [];
    expect(convertUrl).toBe("http://127.0.0.1:9321/v2/indigo/convert");
    expect(convertInit?.method).toBe("POST");
    expect(convertInit?.headers).toEqual({
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    expect(JSON.parse(String(convertInit?.body ?? ""))).toEqual({
      struct: KET,
      output_format: "chemical/x-daylight-smiles",
    });

    const [calculateUrl, calculateInit] = fetch.mock.calls[1] ?? [];
    expect(calculateUrl).toBe("http://127.0.0.1:9321/v2/indigo/calculate");
    expect(calculateInit?.method).toBe("POST");
    expect(JSON.parse(String(calculateInit?.body ?? ""))).toEqual({
      struct: "CC(=O)Oc1ccccc1C(=O)O",
      properties: ["gross"],
    });
  });

  it("joins the local routes under an api base without a trailing slash", async () => {
    const fetch = vi
      .fn<FetchLike>()
      .mockResolvedValueOnce(jsonResponse(200, { struct: "CCO" }))
      .mockResolvedValueOnce(jsonResponse(200, { gross: "C2H6O" }));

    await describeKet({ apiBase: "http://127.0.0.1:9333/v2", ket: KET, fetch });

    expect(fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:9333/v2/indigo/convert");
    expect(fetch.mock.calls[1]?.[0]).toBe("http://127.0.0.1:9333/v2/indigo/calculate");
  });

  it("returns null without fetching for a missing base or blank canvas text", async () => {
    const fetch = vi.fn<FetchLike>(async () => jsonResponse(200, {}));

    expect(await describeKet({ apiBase: null, ket: KET, fetch })).toBeNull();
    expect(await describeKet({ apiBase: BASE, ket: "   ", fetch })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns null when conversion or formula calculation fails or is unusable", async () => {
    const cases: Array<Array<Response | Error>> = [
      [jsonResponse(400, { error: "bad" })],
      [new TypeError("Failed to fetch")],
      [jsonResponse(200, { struct: "" })],
      [jsonResponse(200, { struct: "CC O" })],
      [jsonResponse(200, {})],
      [jsonResponse(200, { struct: "CCO" }), jsonResponse(503, { error: "down" })],
      [jsonResponse(200, { struct: "CCO" }), new TypeError("Failed to fetch")],
      [jsonResponse(200, { struct: "CCO" }), jsonResponse(200, {})],
      [jsonResponse(200, { struct: "CCO" }), jsonResponse(200, { gross: "   " })],
      [jsonResponse(200, { struct: "CCO" }), jsonResponse(200, { gross: 42 })],
      [jsonResponse(200, { struct: "CCO" }), jsonResponse(200, { gross: "x".repeat(65) })],
    ];

    for (const responses of cases) {
      const fetch = vi.fn<FetchLike>();
      for (const response of responses) {
        if (response instanceof Error) fetch.mockRejectedValueOnce(response);
        else fetch.mockResolvedValueOnce(response);
      }

      expect(await describeKet({ apiBase: BASE, ket: KET, fetch })).toBeNull();
    }
  });
});
