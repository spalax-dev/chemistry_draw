import { describe, expect, it, vi } from "vitest";

import type { AutosaveScheduler } from "../core/autosave";
import { createCloseCommands, type CloseCommandsDeps } from "./closeController";
import type { SaveOutcome } from "../core/document";
import { createTab, type TabSet } from "../core/tabs";

/** Builds a Save fake that accepts the command's `mode` with a concrete outcome. */
function saveMock(outcome: SaveOutcome) {
  return vi.fn(async (_mode: "save" | "save-as"): Promise<SaveOutcome> => outcome);
}

interface Harness {
  deps: CloseCommandsDeps;
  scheduler: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };
  calls: string[];
  getTabSet: () => TabSet;
}

/** Builds the controller over controllable fakes that expose their call order. */
function harness(initial: TabSet, overrides: Partial<CloseCommandsDeps> = {}): Harness {
  let tabSet = initial;
  const calls: string[] = [];
  const scheduler = {
    start: vi.fn(() => calls.push("start")),
    stop: vi.fn(() => calls.push("stop")),
    notifyChange: vi.fn(),
  };

  const deps: CloseCommandsDeps = {
    getTabSet: () => tabSet,
    setTabSet: vi.fn((next: TabSet) => {
      calls.push("set");
      tabSet = next;
    }),
    busyRef: { current: false },
    closingRef: { current: false },
    loadingRef: { current: false },
    getScheduler: () => scheduler as unknown as AutosaveScheduler,
    setClosePrompt: vi.fn(),
    closeChoiceRef: { current: null },
    clearDirtyTabSnapshots: vi.fn(async () => {
      calls.push("clearDirty");
    }),
    clearTabSnapshot: vi.fn(async () => {
      calls.push("clear");
    }),
    writeTabIndex: vi.fn(async () => {
      calls.push("index");
    }),
    saveActiveTab: saveMock("saved"),
    activateTabById: vi.fn(async () => undefined),
    allocateTabId: () => "tab-9",
    loadTabIntoEditor: vi.fn(async () => {
      calls.push("load");
    }),
    restartScheduler: vi.fn(),
    window: {
      destroy: vi.fn(async () => {
        calls.push("destroy");
      }),
    },
    showError: vi.fn(),
    ...overrides,
  };

  return { deps, scheduler, calls, getTabSet: () => tabSet };
}

/** Lets every pending microtask in the close chain settle. */
async function drain(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
}

function cleanSet(): TabSet {
  return { tabs: [createTab("tab-1", { path: "/docs/a.ket" })], activeId: "tab-1" };
}

function singleDirty(): TabSet {
  return {
    tabs: [createTab("tab-1", { path: "/docs/a.ket", ket: "OLD", dirty: true })],
    activeId: "tab-1",
  };
}

function mixedSet(): TabSet {
  return {
    tabs: [
      createTab("tab-1", { path: "/docs/a.ket", dirty: true }),
      createTab("tab-2", { path: "/docs/b.ket", dirty: true }),
      createTab("tab-3", { path: "/docs/c.ket" }),
    ],
    activeId: "tab-1",
  };
}

function closeEvent() {
  return { preventDefault: vi.fn() };
}

describe("handleCloseRequest: no unsaved work", () => {
  it("lets the window close without prompting", async () => {
    const { deps } = harness(cleanSet());
    const controller = createCloseCommands(deps);
    const event = closeEvent();

    await controller.handleCloseRequest(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(deps.setClosePrompt).not.toHaveBeenCalled();
    expect(deps.window.destroy).not.toHaveBeenCalled();
  });
});

describe("handleCloseRequest: prompt", () => {
  it("asks only to save a single dirty active tab", async () => {
    const { deps } = harness(singleDirty());
    const controller = createCloseCommands(deps);
    const event = closeEvent();

    const run = controller.handleCloseRequest(event);
    await drain();

    expect(event.preventDefault).toHaveBeenCalled();
    expect(deps.setClosePrompt).toHaveBeenCalledWith({
      kind: "window",
      documentName: "a",
      dirtyCount: 1,
      allowSave: true,
    });

    controller.answerCloseChoice("cancel");
    await run;
    expect(deps.closingRef.current).toBe(false);
  });

  it("ignores a second close request while the prompt is open", async () => {
    const { deps } = harness(singleDirty());
    const controller = createCloseCommands(deps);

    const first = controller.handleCloseRequest(closeEvent());
    await drain();
    const second = controller.handleCloseRequest(closeEvent());
    await drain();

    expect(deps.setClosePrompt).toHaveBeenCalledTimes(1);

    controller.answerCloseChoice("cancel");
    await Promise.all([first, second]);
  });
});

describe("handleCloseRequest: decisions", () => {
  it("stays open on cancel without touching autosave", async () => {
    const { deps, scheduler } = harness(singleDirty());
    const controller = createCloseCommands(deps);

    const run = controller.handleCloseRequest(closeEvent());
    await drain();
    controller.answerCloseChoice("cancel");
    await run;

    expect(scheduler.stop).not.toHaveBeenCalled();
    expect(deps.window.destroy).not.toHaveBeenCalled();
  });

  it("freezes autosave before Discard, drops only dirty snapshots and keeps the survivors", async () => {
    const { deps, calls } = harness(mixedSet());
    const controller = createCloseCommands(deps);

    const run = controller.handleCloseRequest(closeEvent());
    await drain();
    controller.answerCloseChoice("discard");
    await run;

    expect(calls.indexOf("stop")).toBeLessThan(calls.indexOf("clearDirty"));
    expect(calls.indexOf("clearDirty")).toBeLessThan(calls.indexOf("destroy"));
    expect(deps.clearDirtyTabSnapshots).toHaveBeenCalledWith(
      ["tab-1", "tab-2"],
      ["tab-3"],
      "tab-1",
    );
    expect(deps.window.destroy).toHaveBeenCalledTimes(1);
    expect(deps.busyRef.current).toBe(false);
  });

  it("resumes autosave after a destroy that did not kill the window", async () => {
    const { deps, scheduler } = harness(mixedSet());
    const controller = createCloseCommands(deps);

    const run = controller.handleCloseRequest(closeEvent());
    await drain();
    controller.answerCloseChoice("discard");
    await run;

    expect(scheduler.start).toHaveBeenCalledTimes(1);
  });

  it("closes after a successful Save", async () => {
    const { deps } = harness(singleDirty());
    const controller = createCloseCommands(deps);

    const run = controller.handleCloseRequest(closeEvent());
    await drain();
    controller.answerCloseChoice("save");
    await run;

    expect(deps.saveActiveTab).toHaveBeenCalledWith("save");
    expect(deps.window.destroy).toHaveBeenCalledTimes(1);
  });

  it("stays open when Save fails", async () => {
    const { deps } = harness(singleDirty(), {
      saveActiveTab: saveMock("failed"),
    });
    const controller = createCloseCommands(deps);

    const run = controller.handleCloseRequest(closeEvent());
    await drain();
    controller.answerCloseChoice("save");
    await run;

    expect(deps.window.destroy).not.toHaveBeenCalled();
    expect(deps.closingRef.current).toBe(false);
  });
});

describe("closeTabById", () => {
  it("closes a clean tab without prompting", async () => {
    const { deps, getTabSet } = harness(cleanSet());
    const controller = createCloseCommands(deps);

    await controller.closeTabById("tab-1");

    expect(deps.setClosePrompt).not.toHaveBeenCalled();
    expect(deps.clearTabSnapshot).toHaveBeenCalledWith("tab-1");
    expect(deps.writeTabIndex).toHaveBeenCalledWith(["tab-9"], "tab-9");
    expect(getTabSet().tabs[0].id).toBe("tab-9");
  });

  it("asks the same three-answer prompt for a dirty tab and keeps it on cancel", async () => {
    const { deps, getTabSet } = harness(singleDirty());
    const controller = createCloseCommands(deps);

    const run = controller.closeTabById("tab-1");
    await drain();

    expect(deps.setClosePrompt).toHaveBeenCalledWith({
      kind: "tab",
      documentName: "a",
    });

    controller.answerCloseChoice("cancel");
    await run;

    expect(deps.clearTabSnapshot).not.toHaveBeenCalled();
    expect(getTabSet().tabs[0].id).toBe("tab-1");
  });

  it("saves and closes the dirty tab when the answer is Save", async () => {
    const { deps, getTabSet } = harness(singleDirty());
    const controller = createCloseCommands(deps);

    const run = controller.closeTabById("tab-1");
    await drain();
    controller.answerCloseChoice("save");
    await run;

    expect(deps.saveActiveTab).toHaveBeenCalledWith("save");
    expect(deps.clearTabSnapshot).toHaveBeenCalledWith("tab-1");
    expect(getTabSet().tabs[0].id).toBe("tab-9");
  });

  it("keeps the tab open when the save does not complete", async () => {
    const { deps, getTabSet } = harness(singleDirty(), {
      saveActiveTab: saveMock("cancelled"),
    });
    const controller = createCloseCommands(deps);

    const run = controller.closeTabById("tab-1");
    await drain();
    controller.answerCloseChoice("save");
    await run;

    expect(deps.clearTabSnapshot).not.toHaveBeenCalled();
    expect(getTabSet().tabs[0].id).toBe("tab-1");
  });
});

describe("destroyWindow", () => {
  it("reports a window destroy failure", async () => {
    const { deps } = harness(cleanSet(), {
      window: { destroy: vi.fn(async () => Promise.reject(new Error("gone"))) },
    });
    const controller = createCloseCommands(deps);

    await controller.destroyWindow();

    expect(deps.showError).toHaveBeenCalledWith(expect.stringContaining("Could not close"));
  });
});

describe("close prompts with resolved tab naming", () => {
  it("names the dirty tab with the resolved automatic name when wired", async () => {
    const { deps } = harness(
      {
        tabs: [createTab("tab-1", { ket: "OLD", dirty: true })],
        activeId: "tab-1",
      },
      { displayNameForTab: () => "Aspirin" },
    );
    const controller = createCloseCommands(deps);

    const run = controller.handleCloseRequest(closeEvent());
    await drain();

    expect(deps.setClosePrompt).toHaveBeenCalledWith({
      kind: "window",
      documentName: "Aspirin",
      dirtyCount: 1,
      allowSave: true,
    });

    controller.answerCloseChoice("cancel");
    await run;
  });

  it("uses the resolved automatic name for a per-tab close prompt", async () => {
    const { deps } = harness(
      {
        tabs: [createTab("tab-1", { ket: "OLD", dirty: true })],
        activeId: "tab-1",
      },
      { displayNameForTab: () => "C2H6O" },
    );
    const controller = createCloseCommands(deps);

    const run = controller.closeTabById("tab-1");
    await drain();

    expect(deps.setClosePrompt).toHaveBeenCalledWith({
      kind: "tab",
      documentName: "C2H6O",
    });

    controller.answerCloseChoice("cancel");
    await run;
  });
});
