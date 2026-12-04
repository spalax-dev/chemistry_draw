import type { Ketcher } from "ketcher-core";
import { describe, expect, it, vi } from "vitest";

import { createEditorLifecycle, type EditorLifecycleDeps } from "./editorLifecycle";
import { createTab, updateTab, EMPTY_KET, type TabSet } from "../core/tabs";

interface Harness {
  deps: EditorLifecycleDeps;
  ketcher: {
    setMolecule: ReturnType<typeof vi.fn>;
    getKet: ReturnType<typeof vi.fn>;
  };
  /** Replaces the tab set the controller reads, simulating React state. */
  update: (next: TabSet) => void;
  getTabSet: () => TabSet;
}

function harness(initial: TabSet, overrides: Partial<EditorLifecycleDeps> = {}): Harness {
  let tabSet = initial;
  const ketcher = {
    setMolecule: vi.fn(async () => undefined),
    getKet: vi.fn(async () => "KET"),
  };

  const setTabSet = vi.fn((next: TabSet) => {
    tabSet = next;
  });

  const deps: EditorLifecycleDeps = {
    getKetcher: () => ketcher as unknown as Ketcher,
    getTabSet: () => tabSet,
    setTabSet,
    loadingRef: { current: false },
    busyRef: { current: false },
    closingRef: { current: false },
    getScheduler: () => null,
    writeTabSnapshot: vi.fn(async () => undefined),
    writeTabIndex: vi.fn(async () => undefined),
    cancelActiveTool: vi.fn(),
    showError: vi.fn(),
    now: () => 1_000,
    ...overrides,
  };

  return {
    deps,
    ketcher,
    update: (next) => {
      tabSet = next;
    },
    getTabSet: () => tabSet,
  };
}

function dirtySet(): TabSet {
  return {
    tabs: [createTab("tab-1", { ket: "OLD", dirty: true })],
    activeId: "tab-1",
  };
}

/** A promise the test resolves by hand, to control the `getKet` await. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("loadTabIntoEditor", () => {
  it("loads through the loading flag and never marks the tab dirty", async () => {
    const h = harness(dirtySet());
    const lifecycle = createEditorLifecycle(h.deps);
    const target = createTab("tab-1", { ket: "  " });

    h.ketcher.setMolecule.mockImplementation(async () => {
      expect(h.deps.loadingRef.current).toBe(true);
    });

    await lifecycle.loadTabIntoEditor(target);

    expect(h.ketcher.setMolecule).toHaveBeenCalledWith(EMPTY_KET);
    expect(h.deps.loadingRef.current).toBe(false);
    expect(h.getTabSet().tabs[0].dirty).toBe(true);
  });
});

describe("restartScheduler", () => {
  it("stops then starts the active scheduler", () => {
    const stop = vi.fn();
    const start = vi.fn();
    const h = harness(dirtySet(), { getScheduler: () => ({ stop, start, notifyChange: vi.fn() }) });
    const lifecycle = createEditorLifecycle(h.deps);

    lifecycle.restartScheduler();

    expect(stop).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop.mock.invocationCallOrder[0]).toBeLessThan(start.mock.invocationCallOrder[0]);
  });

  it("does nothing when no scheduler exists", () => {
    const h = harness(dirtySet());
    const lifecycle = createEditorLifecycle(h.deps);

    expect(() => lifecycle.restartScheduler()).not.toThrow();
  });
});

describe("flushActiveTab guards", () => {
  it("skips a flush while the window is closing", async () => {
    const h = harness(dirtySet());
    h.deps.closingRef.current = true;
    const lifecycle = createEditorLifecycle(h.deps);

    await lifecycle.flushActiveTab();

    expect(h.ketcher.getKet).not.toHaveBeenCalled();
    expect(h.deps.writeTabSnapshot).not.toHaveBeenCalled();
  });

  it("skips a flush while another command owns the editor", async () => {
    const h = harness(dirtySet());
    h.deps.busyRef.current = true;
    const lifecycle = createEditorLifecycle(h.deps);

    await lifecycle.flushActiveTab();

    expect(h.ketcher.getKet).not.toHaveBeenCalled();
    expect(h.deps.writeTabSnapshot).not.toHaveBeenCalled();
  });

  it("skips a flush while a programmatic load runs", async () => {
    const h = harness(dirtySet());
    h.deps.loadingRef.current = true;
    const lifecycle = createEditorLifecycle(h.deps);

    await lifecycle.flushActiveTab();

    expect(h.ketcher.getKet).not.toHaveBeenCalled();
    expect(h.deps.writeTabSnapshot).not.toHaveBeenCalled();
  });

  it("does not serialize a clean active tab", async () => {
    const h = harness({
      tabs: [createTab("tab-1", { ket: "KET", dirty: false })],
      activeId: "tab-1",
    });
    const lifecycle = createEditorLifecycle(h.deps);

    await lifecycle.flushActiveTab();

    expect(h.ketcher.getKet).not.toHaveBeenCalled();
  });
});

describe("flushActiveTab races", () => {
  it("discards the snapshot when the active tab changed during getKet", async () => {
    const h = harness(dirtySet());
    const pending = deferred<string>();
    h.ketcher.getKet.mockReturnValue(pending.promise);
    const lifecycle = createEditorLifecycle(h.deps);

    const run = lifecycle.flushActiveTab();
    h.update({
      tabs: [createTab("tab-1", { ket: "OLD", dirty: true }), createTab("tab-2")],
      activeId: "tab-2",
    });
    pending.resolve("NEW");
    await run;

    expect(h.deps.writeTabSnapshot).not.toHaveBeenCalled();
    expect(h.deps.setTabSet).not.toHaveBeenCalled();
  });

  it("does not re-dirty a tab that a Save cleaned during getKet", async () => {
    const h = harness(dirtySet());
    const pending = deferred<string>();
    h.ketcher.getKet.mockReturnValue(pending.promise);
    const lifecycle = createEditorLifecycle(h.deps);

    const run = lifecycle.flushActiveTab();
    h.update(updateTab(h.getTabSet(), "tab-1", { ket: "SAVED", dirty: false }));
    pending.resolve("SERIALIZED");
    await run;

    expect(h.deps.writeTabSnapshot).not.toHaveBeenCalled();
    expect(h.deps.setTabSet).not.toHaveBeenCalled();
    expect(h.getTabSet().tabs[0].dirty).toBe(false);
  });

  it("writes the snapshot and index for the still-dirty active tab", async () => {
    const h = harness(dirtySet());
    const lifecycle = createEditorLifecycle(h.deps);

    await lifecycle.flushActiveTab();

    expect(h.deps.writeTabSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tab-1", ket: "KET", dirty: true }),
      1_000,
    );
    expect(h.deps.writeTabIndex).toHaveBeenCalledWith(["tab-1"], "tab-1");
  });
});

describe("activateTabById", () => {
  function twoTabs(outgoingDirty = true): TabSet {
    return {
      tabs: [
        createTab("tab-1", { ket: "OLD", dirty: outgoingDirty }),
        createTab("tab-2", { ket: "TARGET", dirty: false }),
      ],
      activeId: "tab-1",
    };
  }

  it("flushes the outgoing tab before loading and switching to the target", async () => {
    const h = harness(twoTabs());
    const lifecycle = createEditorLifecycle(h.deps);

    await lifecycle.activateTabById("tab-2");

    expect(h.deps.cancelActiveTool).toHaveBeenCalledTimes(1);
    expect(vi.mocked(h.deps.cancelActiveTool).mock.invocationCallOrder[0]).toBeLessThan(
      h.ketcher.getKet.mock.invocationCallOrder[0]!,
    );
    expect(h.ketcher.getKet.mock.invocationCallOrder[0]).toBeLessThan(
      h.ketcher.setMolecule.mock.invocationCallOrder[0]!,
    );
    expect(h.deps.writeTabSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tab-1", ket: "KET", dirty: true }),
      1_000,
    );
    expect(vi.mocked(h.deps.writeTabSnapshot).mock.invocationCallOrder[0]).toBeLessThan(
      h.ketcher.setMolecule.mock.invocationCallOrder[0]!,
    );

    const next = h.getTabSet();
    expect(next.activeId).toBe("tab-2");
    expect(h.ketcher.setMolecule).toHaveBeenCalledWith("TARGET");
  });

  it("keeps the outgoing tab dirty and the incoming tab clean", async () => {
    const h = harness(twoTabs());
    const lifecycle = createEditorLifecycle(h.deps);

    await lifecycle.activateTabById("tab-2");

    const outgoing = h.getTabSet().tabs.find((tab) => tab.id === "tab-1");
    const incoming = h.getTabSet().tabs.find((tab) => tab.id === "tab-2");
    expect(outgoing?.dirty).toBe(true);
    expect(incoming?.dirty).toBe(false);
  });

  it("ignores a switch to the already active tab", async () => {
    const h = harness(twoTabs());
    const lifecycle = createEditorLifecycle(h.deps);

    await lifecycle.activateTabById("tab-1");

    expect(h.ketcher.getKet).not.toHaveBeenCalled();
    expect(h.ketcher.setMolecule).not.toHaveBeenCalled();
  });

  it("reports a load failure and releases the busy flag", async () => {
    const h = harness(twoTabs());
    h.ketcher.setMolecule.mockRejectedValue(new Error("bad ket"));
    const lifecycle = createEditorLifecycle(h.deps);

    await lifecycle.activateTabById("tab-2");

    expect(h.deps.showError).toHaveBeenCalledWith("Could not switch document: bad ket");
    expect(h.deps.busyRef.current).toBe(false);
    expect(h.deps.loadingRef.current).toBe(false);
  });
});
