import type { Ketcher } from "ketcher-core";
import { describe, expect, it, vi } from "vitest";

import type { SearchResult } from "../../core/search";
import type { FetchLike } from "../../services/modelSetup";
import {
  armSearchResult,
  armTemplateTool,
  convertSmilesToKet,
} from "../../services/ketcherOptions";

type Action = { type?: unknown; data?: unknown; action?: unknown };

interface FakeStore {
  dispatch: (action: unknown) => unknown;
  getState: () => unknown;
}

interface FakeFiber {
  child: FakeFiber | null;
  sibling: FakeFiber | null;
  memoizedProps: unknown;
}

function node(memoizedProps: unknown, child: FakeFiber | null = null): FakeFiber {
  return { child, sibling: null, memoizedProps };
}

function rootWith(child: FakeFiber | null): Element {
  const root = node(null, child);
  return { __reactContainer$test: root } as unknown as Element;
}

function storeWith(calls: Action[], state: unknown = { options: { app: {} } }): FakeStore {
  return {
    dispatch(action) {
      calls.push(action as Action);
      return action;
    },
    getState: () => state,
  };
}

function ketcherWithStore(store: unknown): Ketcher {
  return {
    editor: { render: { clientArea: { closest: () => rootWith(node({ store })) } } },
  } as unknown as Ketcher;
}

function ketcherWithStoreAndMolecule(
  store: unknown,
  setMolecule: ReturnType<typeof vi.fn>,
): Ketcher {
  return {
    editor: { render: { clientArea: { closest: () => rootWith(node({ store })) } } },
    setMolecule,
  } as unknown as Ketcher;
}

function ketcherWithoutStore(): Ketcher {
  return {
    editor: { render: { clientArea: { closest: () => null } } },
  } as unknown as Ketcher;
}

const KET_TWO_ATOMS = JSON.stringify({
  ket_version: "2.0.0",
  root: { nodes: [{ $ref: "mol0" }], connections: [], templates: [] },
  mol0: {
    type: "molecule",
    atoms: [
      { label: "C", location: [0, 0, 0] },
      { label: "O", location: [1.5, 0, 0] },
    ],
    bonds: [{ type: 1, atoms: [0, 1] }],
  },
});

function searchResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    source: "pubchem",
    id: "2244",
    name: "Aspirin",
    aliases: ["acetylsalicylic acid"],
    smiles: "CCO",
    ket: null,
    inchikey: null,
    identity: "pubchem:2244",
    molecular_formula: "C9H8O4",
    molecular_weight: 180.16,
    iupac_name: "2-acetyloxybenzoic acid",
    cached: false,
    cache_bucket: null,
    starred: false,
    ...overrides,
  };
}

function responseWith(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe("convertSmilesToKet", () => {
  const BASE = "http://127.0.0.1:9321/v2/";

  it("posts the SMILES with the KET output format and returns the converted structure", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      responseWith(200, { struct: KET_TWO_ATOMS, format: "chemical/x-indigo-ket" }),
    );

    const ket = await convertSmilesToKet(BASE, "  CCO  ", { fetch });

    expect(ket).toBe(KET_TWO_ATOMS);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("http://127.0.0.1:9321/v2/indigo/convert");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    expect(JSON.parse(String(init?.body ?? ""))).toEqual({
      struct: "CCO",
      output_format: "chemical/x-indigo-ket",
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("joins a base without a trailing slash under /v2", async () => {
    const fetch = vi.fn<FetchLike>(async () =>
      responseWith(200, { struct: KET_TWO_ATOMS, format: "chemical/x-indigo-ket" }),
    );

    await convertSmilesToKet("http://127.0.0.1:9333/v2", "CCO", { fetch });

    expect(fetch.mock.calls[0]?.[0]).toBe("http://127.0.0.1:9333/v2/indigo/convert");
  });

  it.each([
    ["missing api base", null, "CCO"],
    ["empty smiles", BASE, "   "],
  ] as const)("rejects on %s without fetching", async (_name, apiBase, smiles) => {
    const fetch = vi.fn<FetchLike>(async () =>
      responseWith(200, { struct: KET_TWO_ATOMS, format: "chemical/x-indigo-ket" }),
    );

    await expect(convertSmilesToKet(apiBase, smiles, { fetch })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a non-ok response or a body without a struct", async () => {
    const failing = vi.fn<FetchLike>(async () => responseWith(400, { error: "bad input" }));
    await expect(convertSmilesToKet(BASE, "CCO", { fetch: failing })).rejects.toThrow();

    const malformed = vi.fn<FetchLike>(async () => responseWith(200, { struct: "" }));
    await expect(convertSmilesToKet(BASE, "CCO", { fetch: malformed })).rejects.toThrow();
  });
});

describe("armTemplateTool", () => {
  it("dispatches a Ketcher ACTION with the template tool and payload", () => {
    const calls: Action[] = [];
    const template = { props: { group: "Template Library", name: "Benzene" } };
    const ketcher = ketcherWithStore(storeWith(calls));

    expect(armTemplateTool(ketcher, template)).toBe(true);
    expect(calls.some((call) => call.type === "TMPL_SELECT")).toBe(true);
    const action = calls.find((call) => call.type === "ACTION");
    expect(action?.action).toEqual({ tool: "template", opts: template });
  });

  it("returns false when the editor store cannot be resolved", () => {
    expect(armTemplateTool(null, {})).toBe(false);
    expect(armTemplateTool(ketcherWithoutStore(), {})).toBe(false);
  });
});

describe("armSearchResult", () => {
  const BASE = "http://127.0.0.1:9321/v2/";

  it("parses a library KET and arms the template tool without conversion or setMolecule", async () => {
    const calls: Action[] = [];
    const setMolecule = vi.fn(async () => undefined);
    const fetch = vi.fn<FetchLike>(async () => responseWith(200, { struct: KET_TWO_ATOMS }));
    const ketcher = ketcherWithStoreAndMolecule(storeWith(calls), setMolecule);
    const library = searchResult({
      source: "library",
      id: "acetic-acid",
      name: "Acetic acid",
      ket: KET_TWO_ATOMS,
      smiles: null,
      identity: "library:acetic-acid",
    });

    await armSearchResult(ketcher, BASE, library, { fetch });

    expect(fetch).not.toHaveBeenCalled();
    const action = calls.find((call) => call.type === "ACTION");
    const opts = action?.action as {
      tool?: string;
      opts?: { struct?: { atoms: { size: number } }; props?: { name?: string } };
    };
    expect(opts.tool).toBe("template");
    expect(opts.opts?.struct?.atoms.size).toBe(2);
    expect(opts.opts?.props?.name).toBe("Acetic acid");
    expect(setMolecule).not.toHaveBeenCalled();
  });

  it("converts an online SMILES through Indigo before arming the template tool", async () => {
    const calls: Action[] = [];
    const setMolecule = vi.fn(async () => undefined);
    const fetch = vi.fn<FetchLike>(async () =>
      responseWith(200, { struct: KET_TWO_ATOMS, format: "chemical/x-indigo-ket" }),
    );
    const ketcher = ketcherWithStoreAndMolecule(storeWith(calls), setMolecule);
    const online = searchResult();

    await armSearchResult(ketcher, BASE, online, { fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body ?? ""))).toEqual({
      struct: "CCO",
      output_format: "chemical/x-indigo-ket",
    });
    const action = calls.find((call) => call.type === "ACTION");
    expect((action?.action as { tool?: string }).tool).toBe("template");
    expect(setMolecule).not.toHaveBeenCalled();
  });

  it("rejects when the editor, store or structure is unusable", async () => {
    const calls: Action[] = [];
    const ketcher = ketcherWithStoreAndMolecule(
      storeWith(calls),
      vi.fn(async () => undefined),
    );
    const library = searchResult({
      source: "library",
      id: "acetic-acid",
      name: "Acetic acid",
      ket: KET_TWO_ATOMS,
      smiles: null,
      identity: "library:acetic-acid",
    });

    await expect(armSearchResult(null, BASE, library)).rejects.toThrow();
    await expect(
      armSearchResult(ketcher, BASE, searchResult({ smiles: "   " }), {
        fetch: vi.fn<FetchLike>(async () => responseWith(200, { struct: KET_TWO_ATOMS })),
      }),
    ).rejects.toThrow();
    await expect(armSearchResult(ketcherWithoutStore(), BASE, library)).rejects.toThrow();
  });
});
