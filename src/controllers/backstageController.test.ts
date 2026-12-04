import { describe, expect, it, vi } from "vitest";
import type { Ketcher } from "ketcher-core";

import { createBackstageController, type BackstageControllerDeps } from "./backstageController";
import { createTab, type TabSet } from "../core/tabs";
import type { LibraryTemplate } from "../core/templateLibrary";

const TEMPLATE: LibraryTemplate = {
  id: "benzene",
  name: "Benzene",
  group: "functional-group",
  ket: "KET-benzene",
};

interface Harness {
  deps: BackstageControllerDeps;
  tabSet: TabSet;
  ketcher: { getKet: ReturnType<typeof vi.fn>; setMolecule: ReturnType<typeof vi.fn> };
  frames: Array<() => void>;
  busyRef: { current: boolean };
  loadingRef: { current: boolean };
}

/**
 * Builds the controller over controllable fakes. `tabSet` and `ketcher` are
 * mutable so the insert path behaves like the app: the editor serialises, the
 * tab set is republished and the overlay flag is recorded.
 */
function harness(overrides: Partial<BackstageControllerDeps> = {}): Harness {
  let tabSet: TabSet = { tabs: [createTab("tab-1", { ket: "OLD" })], activeId: "tab-1" };
  const ketcher = {
    getKet: vi.fn(async () => "COMMITTED"),
    setMolecule: vi.fn(async () => undefined),
  };
  const frames: Array<() => void> = [];
  const busyRef = { current: false };
  const loadingRef = { current: false };

  const deps: BackstageControllerDeps = {
    getKetcher: () => ketcher as unknown as Ketcher,
    getTabSet: () => tabSet,
    setTabSet: (next) => {
      tabSet = next;
    },
    loadingRef,
    busyRef,
    allocateTabId: () => "tab-2",
    loadTabIntoEditor: vi.fn(async () => undefined),
    restartScheduler: vi.fn(),
    writeTabSnapshot: vi.fn(async () => undefined),
    writeTabIndex: vi.fn(async () => undefined),
    now: () => 1_000,
    cancelActiveTool: vi.fn(),
    setBackstageOpen: vi.fn(),
    startNewDocument: vi.fn(),
    openKetFile: vi.fn(),
    importStructureFile: vi.fn(),
    openRecentDocument: vi.fn(),
    updateRecent: vi.fn(),
    activateTabById: vi.fn(),
    openStructureLibrary: vi.fn(() => true),
    showError: vi.fn(),
    requestFrame: (callback) => {
      frames.push(callback);
    },
    ...overrides,
  };

  return {
    deps,
    get tabSet() {
      return tabSet;
    },
    ketcher,
    frames,
    busyRef,
    loadingRef,
  };
}

describe("openBackstage", () => {
  it("cancels the armed tool before opening the overlay", () => {
    const { deps } = harness();
    const controller = createBackstageController(deps);

    controller.openBackstage();

    expect(deps.cancelActiveTool).toHaveBeenCalledTimes(1);
    expect(deps.setBackstageOpen).toHaveBeenCalledWith(true);
    expect(vi.mocked(deps.cancelActiveTool).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deps.setBackstageOpen).mock.invocationCallOrder[0] ?? 0,
    );
  });
});

describe("backstage delegates", () => {
  it.each([
    ["handleBackstageNew", "startNewDocument"],
    ["handleBackstageOpen", "openKetFile"],
    ["handleBackstageImport", "importStructureFile"],
  ] as const)("%s closes the overlay then delegates", (handler, delegate) => {
    const { deps } = harness();
    const controller = createBackstageController(deps);

    controller[handler]();

    expect(deps.setBackstageOpen).toHaveBeenCalledWith(false);
    expect(deps[delegate]).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.setBackstageOpen).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(deps[delegate]).mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("opens a recent entry after closing the overlay", () => {
    const { deps } = harness();
    const controller = createBackstageController(deps);

    controller.handleBackstageOpenRecent("/docs/one.ket");

    expect(deps.setBackstageOpen).toHaveBeenCalledWith(false);
    expect(deps.openRecentDocument).toHaveBeenCalledWith("/docs/one.ket");
  });

  it("switches tab after closing the overlay", () => {
    const { deps } = harness();
    const controller = createBackstageController(deps);

    controller.handleBackstageSwitchTab("tab-9");

    expect(deps.setBackstageOpen).toHaveBeenCalledWith(false);
    expect(deps.activateTabById).toHaveBeenCalledWith("tab-9");
  });

  it("removes a recent entry without touching the overlay", () => {
    const { deps } = harness();
    const controller = createBackstageController(deps);

    controller.handleBackstageRemoveRecent("a");

    expect(deps.setBackstageOpen).not.toHaveBeenCalled();
    const transform = vi.mocked(deps.updateRecent).mock.calls[0]?.[0];
    expect(transform?.(["a", "b"])).toEqual(["b"]);
  });
});

describe("handleMoreTemplates", () => {
  it("closes the overlay and defers the library lookup one frame", () => {
    const { deps, frames } = harness();
    const controller = createBackstageController(deps);

    controller.handleMoreTemplates();

    expect(deps.setBackstageOpen).toHaveBeenCalledWith(false);
    expect(frames).toHaveLength(1);
    expect(deps.openStructureLibrary).not.toHaveBeenCalled();

    frames[0]?.();

    expect(deps.openStructureLibrary).toHaveBeenCalledTimes(1);
    expect(deps.showError).not.toHaveBeenCalled();
  });

  it("reports an error when the library store is unavailable", () => {
    const openStructureLibrary = vi.fn(() => false);
    const { deps, frames } = harness({ openStructureLibrary });
    const controller = createBackstageController(deps);

    controller.handleMoreTemplates();
    frames[0]?.();

    expect(deps.showError).toHaveBeenCalledWith("Could not open the structure library.");
  });
});

describe("insertTemplate", () => {
  it("adds a dirty tab, snapshots it and closes the overlay on success", async () => {
    const test = harness();
    const { deps } = test;
    const controller = createBackstageController(deps);

    await controller.insertTemplate(TEMPLATE);

    expect(deps.writeTabSnapshot).toHaveBeenCalledTimes(2);
    expect(deps.writeTabIndex).toHaveBeenCalledTimes(1);
    expect(deps.restartScheduler).toHaveBeenCalledTimes(1);
    expect(deps.setBackstageOpen).toHaveBeenCalledWith(false);
    expect(test.tabSet.tabs).toHaveLength(2);
    expect(test.tabSet.tabs[1]).toMatchObject({ name: "Benzene", ket: "COMMITTED", dirty: true });
    expect(deps.loadingRef.current).toBe(false);
    expect(deps.busyRef.current).toBe(false);
    expect(deps.showError).not.toHaveBeenCalled();
  });

  it("restores the editor and reports the failure without closing the overlay", async () => {
    const { deps, ketcher } = harness();
    ketcher.setMolecule.mockRejectedValueOnce(new Error("boom"));
    const controller = createBackstageController(deps);

    await controller.insertTemplate(TEMPLATE);

    expect(deps.loadTabIntoEditor).toHaveBeenCalledTimes(1);
    expect(deps.loadTabIntoEditor).toHaveBeenCalledWith(expect.objectContaining({ id: "tab-1" }));
    expect(deps.showError).toHaveBeenCalledWith(expect.stringContaining("Benzene"));
    expect(deps.setBackstageOpen).not.toHaveBeenCalled();
    expect(deps.loadingRef.current).toBe(false);
    expect(deps.busyRef.current).toBe(false);
  });

  it("does nothing while another command owns the editor", async () => {
    const { deps, busyRef } = harness();
    busyRef.current = true;
    const controller = createBackstageController(deps);

    await controller.insertTemplate(TEMPLATE);

    expect(deps.writeTabSnapshot).not.toHaveBeenCalled();
    expect(deps.setBackstageOpen).not.toHaveBeenCalled();
  });
});
