import type { Ketcher } from "ketcher-core";
import { describe, expect, it, vi } from "vitest";

import {
  createTabCommands,
  cycleTabId,
  highestTabNumber,
  restoredTabSet,
  windowTitleTarget,
  type TabCommandsDeps,
} from "./tabController";
import { createTab, EMPTY_KET, type TabSet } from "../core/tabs";

interface Harness {
  deps: TabCommandsDeps;
  ketcher: {
    getKet: ReturnType<typeof vi.fn>;
    setMolecule: ReturnType<typeof vi.fn>;
  };
  calls: string[];
  getTabSet: () => TabSet;
  setTabSet: ReturnType<typeof vi.fn>;
}

/** Builds the controller over controllable fakes that expose their call order. */
function harness(initial: TabSet, overrides: Partial<TabCommandsDeps> = {}): Harness {
  let tabSet = initial;
  const calls: string[] = [];
  const ketcher = {
    getKet: vi.fn(async () => "KET"),
    setMolecule: vi.fn(async () => {
      calls.push("setMolecule");
    }),
  };

  const setTabSet = vi.fn((next: TabSet) => {
    calls.push("set");
    tabSet = next;
  });

  const deps: TabCommandsDeps = {
    getKetcher: () => ketcher as unknown as Ketcher,
    busyRef: { current: false },
    loadingRef: { current: false },
    getTabSet: () => tabSet,
    setTabSet,
    allocateTabId: () => "tab-2",
    loadTabIntoEditor: vi.fn(async () => {
      calls.push("load");
    }),
    restartScheduler: vi.fn(() => calls.push("restart")),
    writeTabSnapshot: vi.fn(async () => {
      calls.push("snapshot");
    }),
    writeTabIndex: vi.fn(async () => {
      calls.push("index");
    }),
    showError: vi.fn(),
    activateTabById: vi.fn(async () => {
      calls.push("activate");
    }),
    now: () => 1_000,
    ...overrides,
  };

  return { deps, ketcher, calls, getTabSet: () => tabSet, setTabSet };
}

function singleEmptyTab(): TabSet {
  return { tabs: [createTab("tab-1")], activeId: "tab-1" };
}

function singleDocumentTab(): TabSet {
  return {
    tabs: [createTab("tab-1", { path: "/docs/a.ket", ket: "OLD", dirty: true })],
    activeId: "tab-1",
  };
}

function threeTabs(): TabSet {
  return {
    tabs: [
      createTab("tab-1", { path: "/docs/a.ket" }),
      createTab("tab-2", { path: "/docs/b.ket" }),
      createTab("tab-3", { path: "/docs/c.ket" }),
    ],
    activeId: "tab-2",
  };
}

describe("startNewDocument: reuse an untouched empty tab", () => {
  it("empties the reused tab without adding one", async () => {
    const { deps, ketcher, getTabSet } = harness(singleEmptyTab());
    ketcher.getKet.mockResolvedValue("");

    await createTabCommands(deps).startNewDocument();

    expect(ketcher.setMolecule).not.toHaveBeenCalled();
    expect(getTabSet().tabs).toHaveLength(1);
    expect(getTabSet().tabs[0]).toMatchObject({
      id: "tab-1",
      path: null,
      name: null,
      ket: EMPTY_KET,
      dirty: false,
    });
    expect(deps.writeTabSnapshot).toHaveBeenCalledWith(getTabSet().tabs[0], 1_000);
    expect(deps.writeTabIndex).toHaveBeenCalledWith(["tab-1"], "tab-1");
    expect(deps.restartScheduler).toHaveBeenCalledTimes(1);
    expect(deps.loadTabIntoEditor).not.toHaveBeenCalled();
  });

  it("reloads the canvas when the reused tab still carries a structure", async () => {
    const { deps, ketcher } = harness(singleEmptyTab());
    ketcher.getKet.mockResolvedValue('{"root":{"nodes":[{"x":1}]}}');

    await createTabCommands(deps).startNewDocument();

    expect(ketcher.setMolecule).toHaveBeenCalledWith(EMPTY_KET);
    expect(deps.loadingRef.current).toBe(false);
    expect(deps.writeTabSnapshot).toHaveBeenCalledTimes(1);
  });
});

describe("startNewDocument: create a new tab", () => {
  it("commits and flushes the outgoing tab before adding the new one", async () => {
    const { deps, ketcher, calls, getTabSet } = harness(singleDocumentTab());
    ketcher.getKet.mockResolvedValue("NEWKET");

    await createTabCommands(deps).startNewDocument();

    expect(getTabSet().tabs.map((tab) => tab.id)).toEqual(["tab-1", "tab-2"]);
    expect(getTabSet().activeId).toBe("tab-2");
    expect(getTabSet().tabs[0].ket).toBe("NEWKET");
    expect(getTabSet().tabs[1]).toMatchObject({ id: "tab-2", path: null, ket: "" });
    expect(deps.loadTabIntoEditor).toHaveBeenCalledTimes(1);
    expect(calls.indexOf("snapshot")).toBeLessThan(calls.indexOf("load"));
    expect(deps.writeTabSnapshot).toHaveBeenCalledTimes(2);
    expect(deps.writeTabIndex).toHaveBeenCalledWith(["tab-1", "tab-2"], "tab-2");
    expect(deps.restartScheduler).toHaveBeenCalledTimes(1);
  });

  it("does nothing while another command is running", async () => {
    const { deps, ketcher } = harness(singleDocumentTab());
    deps.busyRef.current = true;

    await createTabCommands(deps).startNewDocument();

    expect(ketcher.getKet).not.toHaveBeenCalled();
    expect(deps.setTabSet).not.toHaveBeenCalled();
  });

  it("does nothing before the editor is mounted", async () => {
    const { deps } = harness(singleDocumentTab(), { getKetcher: () => null });

    await createTabCommands(deps).startNewDocument();

    expect(deps.setTabSet).not.toHaveBeenCalled();
    expect(deps.showError).not.toHaveBeenCalled();
  });

  it("reports a failure and releases the busy flag", async () => {
    const { deps, ketcher } = harness(singleDocumentTab());
    ketcher.getKet.mockRejectedValue(new Error("boom"));

    await createTabCommands(deps).startNewDocument();

    expect(deps.showError).toHaveBeenCalledWith("Could not start a new document: boom");
    expect(deps.busyRef.current).toBe(false);
    expect(deps.loadingRef.current).toBe(false);
  });
});

describe("cycleTabs", () => {
  it("activates the next tab and wraps forward", () => {
    const set = { ...threeTabs(), activeId: "tab-3" };
    const { deps } = harness(set);

    createTabCommands(deps).cycleTabs(1);

    expect(deps.activateTabById).toHaveBeenCalledWith("tab-1");
  });

  it("activates the previous tab and wraps backward", () => {
    const set = { ...threeTabs(), activeId: "tab-1" };
    const { deps } = harness(set);

    createTabCommands(deps).cycleTabs(-1);

    expect(deps.activateTabById).toHaveBeenCalledWith("tab-3");
  });

  it("does nothing with a single tab", () => {
    const { deps } = harness(singleDocumentTab());

    createTabCommands(deps).cycleTabs(1);

    expect(deps.activateTabById).not.toHaveBeenCalled();
  });
});

describe("pure restore and title decisions", () => {
  it("returns the neighbour id, wrapping at both ends", () => {
    expect(cycleTabId({ ...threeTabs(), activeId: "tab-3" }, 1)).toBe("tab-1");
    expect(cycleTabId({ ...threeTabs(), activeId: "tab-1" }, -1)).toBe("tab-3");
    expect(cycleTabId(singleDocumentTab(), 1)).toBeNull();
  });

  it("keeps the restored set, or falls back to one empty tab", () => {
    const restored = threeTabs();
    expect(restoredTabSet(restored, "tab-9")).toBe(restored);
    expect(restoredTabSet(null, "tab-9")).toEqual({
      tabs: [createTab("tab-9")],
      activeId: "tab-9",
    });
  });

  it("finds the highest tab number and ignores other ids", () => {
    const set: TabSet = {
      tabs: [createTab("tab-2"), createTab("tab-11"), createTab("imported")],
      activeId: "tab-2",
    };
    expect(highestTabNumber(set)).toBe(11);
    expect(highestTabNumber({ tabs: [createTab("imported")], activeId: "imported" })).toBe(0);
  });

  it("writes the active tab title only on the desktop", () => {
    const set: TabSet = {
      tabs: [createTab("tab-1", { path: "/docs/a.ket", dirty: true })],
      activeId: "tab-1",
    };
    expect(windowTitleTarget(set, true)).toBe("a*");
    expect(windowTitleTarget(set, false)).toBeNull();
  });

  it("uses the resolved automatic name with the dirty marker when supplied", () => {
    const set: TabSet = {
      tabs: [createTab("tab-1", { ket: "KET", dirty: true })],
      activeId: "tab-1",
    };
    expect(windowTitleTarget(set, true, () => "Ethanol")).toBe("Ethanol*");
    expect(windowTitleTarget(set, true, () => "Ethanol")).not.toBe("Untitled*");
    expect(
      windowTitleTarget(
        { tabs: [createTab("tab-1", { ket: "KET" })], activeId: "tab-1" },
        true,
        () => "Ethanol",
      ),
    ).toBe("Ethanol");
  });
});
