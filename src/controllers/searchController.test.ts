import { describe, expect, it, vi } from "vitest";

import { createSearchController, type SearchControllerDeps } from "./searchController";
import type { SearchResult } from "../core/search";

function result(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    source: "library",
    id: "acetic-acid",
    name: "Acetic acid",
    aliases: ["AcOH"],
    smiles: "CC(=O)O",
    ket: '{"root":{"nodes":[]}}',
    inchikey: null,
    identity: "library:acetic-acid",
    molecular_formula: null,
    molecular_weight: null,
    iupac_name: null,
    cached: false,
    cache_bucket: null,
    starred: false,
    ...overrides,
  };
}

function harness(overrides: Partial<SearchControllerDeps> = {}) {
  const ketcher = {} as never;
  const deps: SearchControllerDeps = {
    getKetcher: () => ketcher,
    cancelActiveTool: vi.fn(),
    armResult: vi.fn(async () => undefined),
    setSearchOpen: vi.fn(),
    recordPlacement: vi.fn(async () => undefined),
    clearSearch: vi.fn(),
    showError: vi.fn(),
    ...overrides,
  };
  return { deps, ketcher, controller: createSearchController(deps) };
}

describe("search controller open and close", () => {
  it("cancels an armed tool before opening the dialog and clears stale search state", () => {
    const { deps, ketcher, controller } = harness();

    controller.openSearch();

    expect(deps.cancelActiveTool).toHaveBeenCalledWith(ketcher);
    expect(deps.cancelActiveTool).toHaveBeenCalledTimes(1);
    expect(deps.clearSearch).toHaveBeenCalledTimes(1);
    expect(deps.setSearchOpen).toHaveBeenCalledWith(true);
    expect(vi.mocked(deps.cancelActiveTool).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deps.setSearchOpen).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("closes the dialog and clears search state without resetting the editor", () => {
    const { deps, controller } = harness();

    controller.closeSearch();

    expect(deps.setSearchOpen).toHaveBeenCalledWith(false);
    expect(deps.clearSearch).toHaveBeenCalledTimes(1);
    expect(deps.cancelActiveTool).not.toHaveBeenCalled();
    expect(deps.armResult).not.toHaveBeenCalled();
    expect(deps.showError).not.toHaveBeenCalled();
  });
});

describe("search controller chooseResult", () => {
  it("closes the dialog, arms a library result and does not record a cache placement", async () => {
    const { deps, controller } = harness();
    const libraryResult = result();

    await controller.chooseResult(libraryResult, "  acetic acid  ");

    expect(deps.setSearchOpen).toHaveBeenCalledWith(false);
    expect(deps.armResult).toHaveBeenCalledWith(libraryResult);
    expect(deps.recordPlacement).not.toHaveBeenCalled();
    expect(deps.clearSearch).toHaveBeenCalledTimes(1);
    expect(deps.showError).not.toHaveBeenCalled();
    expect(vi.mocked(deps.setSearchOpen).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deps.armResult).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("arms an online result and records its placement in the cache with the trimmed query", async () => {
    const { deps, controller } = harness();
    const onlineResult = result({
      source: "pubchem",
      id: "2244",
      name: "Aspirin",
      ket: null,
      identity: "pubchem:2244",
      cached: true,
      cache_bucket: "recent",
    });

    await controller.chooseResult(onlineResult, "  aspirin  ");

    expect(deps.armResult).toHaveBeenCalledWith(onlineResult);
    expect(deps.recordPlacement).toHaveBeenCalledWith(onlineResult, "aspirin");
    expect(vi.mocked(deps.armResult).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deps.recordPlacement).mock.invocationCallOrder[0] ?? 0,
    );
    expect(deps.showError).not.toHaveBeenCalled();
  });

  it("reports an arming failure in the in-app error surface without recording a placement", async () => {
    const { deps, controller } = harness({
      armResult: vi.fn(async () => {
        throw new Error("conversion failed");
      }),
    });
    const onlineResult = result({
      source: "pubchem",
      id: "2244",
      name: "Aspirin",
      ket: null,
      identity: "pubchem:2244",
    });

    await controller.chooseResult(onlineResult, "aspirin");

    expect(deps.setSearchOpen).toHaveBeenCalledWith(false);
    expect(deps.recordPlacement).not.toHaveBeenCalled();
    expect(deps.showError).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.showError).mock.calls[0]?.[0]).toContain("Could not place Aspirin");
    expect(vi.mocked(deps.showError).mock.calls[0]?.[0]).toContain("conversion failed");
    expect(deps.clearSearch).toHaveBeenCalledTimes(1);
  });
});
