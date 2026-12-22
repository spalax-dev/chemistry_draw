import type { Ketcher } from "ketcher-core";
import { describe, expect, it, vi } from "vitest";

import { ALREADY_OPEN_MESSAGE, createTab, type TabSet } from "../core/tabs";
import { createSaveCommands, type SaveCommandsDeps } from "./saveController";

interface Harness {
  deps: SaveCommandsDeps;
  ketcher: { getKet: ReturnType<typeof vi.fn> };
  calls: string[];
  getTabSet: () => TabSet;
}

/** Builds the controller over controllable fakes that expose their call order. */
function harness(initial: TabSet, overrides: Partial<SaveCommandsDeps> = {}): Harness {
  let tabSet = initial;
  const calls: string[] = [];
  const ketcher = { getKet: vi.fn(async () => "KET") };

  const deps: SaveCommandsDeps = {
    getKetcher: () => ketcher as unknown as Ketcher,
    busyRef: { current: false },
    getTabSet: () => tabSet,
    setTabSet: vi.fn((next: TabSet) => {
      calls.push("set");
      tabSet = next;
    }),
    isDesktop: () => true,
    hasHandler: () => true,
    saveDialog: vi.fn(async () => null),
    saveBlobAs: vi.fn(async () => {
      calls.push("blob");
    }),
    writeTextFileAt: vi.fn(async () => {
      calls.push("write");
    }),
    setNotice: vi.fn(),
    updateRecent: vi.fn(),
    writeTabSnapshot: vi.fn(async () => {
      calls.push("snapshot");
    }),
    showError: vi.fn(),
    now: () => 1_000,
    ...overrides,
  };

  return { deps, ketcher, calls, getTabSet: () => tabSet };
}

function twoDirtyTabs(): TabSet {
  return {
    tabs: [
      createTab("tab-1", { path: "/docs/a.ket", ket: "OLD", dirty: true }),
      createTab("tab-2", { path: "/docs/b.ket", ket: "OTHER", dirty: true }),
    ],
    activeId: "tab-1",
  };
}

describe("saveActiveTab: Save reuses the path", () => {
  it("writes the active tab's .ket and cleans only that tab", async () => {
    const { deps, getTabSet } = harness(twoDirtyTabs());
    const controller = createSaveCommands(deps);

    const outcome = await controller.saveActiveTab("save");

    expect(outcome).toBe("saved");
    expect(deps.saveDialog).not.toHaveBeenCalled();
    expect(deps.writeTextFileAt).toHaveBeenCalledWith("/docs/a.ket", "KET");

    const tabs = getTabSet().tabs;
    expect(tabs[0]).toMatchObject({ path: "/docs/a.ket", ket: "KET", dirty: false });
    expect(tabs[1]).toMatchObject({ path: "/docs/b.ket", ket: "OTHER", dirty: true });
  });

  it("writes a fresh snapshot for the saved tab", async () => {
    const { deps, getTabSet } = harness(twoDirtyTabs());
    const controller = createSaveCommands(deps);

    await controller.saveActiveTab("save");

    expect(deps.writeTabSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tab-1", dirty: false }),
      1_000,
    );
    expect(deps.updateRecent).toHaveBeenCalledTimes(1);
    expect(getTabSet().tabs[1].dirty).toBe(true);
  });
});

describe("saveActiveTab: Save As asks for a destination", () => {
  it("aborts without writing when the destination dialog is cancelled", async () => {
    const { deps, getTabSet } = harness(twoDirtyTabs(), {
      saveDialog: vi.fn(async () => null),
    });
    const controller = createSaveCommands(deps);

    const outcome = await controller.saveActiveTab("save-as");

    expect(outcome).toBe("cancelled");
    expect(deps.saveDialog).toHaveBeenCalledWith(
      expect.objectContaining({ defaultPath: "/docs/a.ket" }),
    );
    expect(deps.writeTextFileAt).not.toHaveBeenCalled();
    expect(getTabSet().tabs[0].dirty).toBe(true);
  });

  it("appends the .ket extension to a chosen path without one", async () => {
    const { deps } = harness(twoDirtyTabs(), {
      saveDialog: vi.fn(async () => "/docs/benzene"),
    });
    const controller = createSaveCommands(deps);

    const outcome = await controller.saveActiveTab("save-as");

    expect(outcome).toBe("saved");
    expect(deps.writeTextFileAt).toHaveBeenCalledWith("/docs/benzene.ket", "KET");
    expect(deps.saveDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Save structure as",
        filters: [{ name: "Ketcher files", extensions: ["ket"] }],
      }),
    );
  });

  it("refuses a destination owned by another tab before writing", async () => {
    const set: TabSet = {
      tabs: [
        createTab("tab-1", { ket: "OLD", dirty: true }),
        createTab("tab-2", { path: "/docs/b.ket" }),
      ],
      activeId: "tab-1",
    };
    const { deps } = harness(set, { saveDialog: vi.fn(async () => "/docs/b.ket") });
    const controller = createSaveCommands(deps);

    const outcome = await controller.saveActiveTab("save-as");

    expect(outcome).toBe("cancelled");
    expect(deps.setNotice).toHaveBeenCalledWith({
      title: "Already open",
      message: ALREADY_OPEN_MESSAGE,
    });
    expect(deps.writeTextFileAt).not.toHaveBeenCalled();
  });
});

describe("saveActiveTab: failures and fallbacks", () => {
  it("leaves the tab dirty and reports a failed write", async () => {
    const writeTextFileAt = vi.fn(async () => {
      throw new Error("EACCES");
    });
    const { deps, getTabSet } = harness(twoDirtyTabs(), { writeTextFileAt });
    const controller = createSaveCommands(deps);

    const outcome = await controller.saveActiveTab("save");

    expect(outcome).toBe("failed");
    expect(getTabSet().tabs[0].dirty).toBe(true);
    expect(deps.showError).toHaveBeenCalledWith(expect.stringContaining("Could not save"));
  });

  it("downloads through the file saver outside Tauri and still cleans the tab", async () => {
    const { deps, getTabSet } = harness(twoDirtyTabs(), { isDesktop: () => false });
    const controller = createSaveCommands(deps);

    const outcome = await controller.saveActiveTab("save");

    expect(outcome).toBe("saved");
    expect(deps.saveBlobAs).toHaveBeenCalledTimes(1);
    expect(deps.writeTextFileAt).not.toHaveBeenCalled();
    expect(getTabSet().tabs[0].dirty).toBe(false);
  });
});

describe("saveRoutedBlob", () => {
  it("writes a .ket document before updating the tab", async () => {
    const { deps, calls, getTabSet } = harness({
      tabs: [createTab("tab-1", { path: "/docs/a.ket", ket: "OLD" })],
      activeId: "tab-1",
    });
    const controller = createSaveCommands(deps);

    await controller.saveRoutedBlob(new Blob(["KET"]), "ketcher.ket");

    expect(calls.slice(0, 2)).toEqual(["write", "set"]);
    expect(calls).toContain("snapshot");
    expect(deps.writeTextFileAt).toHaveBeenCalledWith("/docs/a.ket", "KET");
    expect(getTabSet().tabs[0]).toMatchObject({ ket: "KET", dirty: false });
  });

  it("sends a non-.ket blob to the file saver without touching the tab", async () => {
    const { deps, getTabSet } = harness({
      tabs: [createTab("tab-1", { path: "/docs/a.ket", ket: "OLD", dirty: true })],
      activeId: "tab-1",
    });
    const controller = createSaveCommands(deps);

    await controller.saveRoutedBlob(new Blob(["MOL"]), "benzene.mol");

    expect(deps.saveBlobAs).toHaveBeenCalledTimes(1);
    expect(deps.writeTextFileAt).not.toHaveBeenCalled();
    expect(getTabSet().tabs[0]).toMatchObject({ path: "/docs/a.ket", ket: "OLD", dirty: true });
  });
});

describe("saveActiveTab: Save As filename suggestion", () => {
  it("pre-fills an unsaved tab with the sanitized automatic .ket suggestion", async () => {
    const set: TabSet = {
      tabs: [createTab("tab-1", { ket: "KET", dirty: true })],
      activeId: "tab-1",
    };
    const saveDialog = vi.fn(async () => null);
    const suggestSaveAsName = vi.fn(() => "Aspirin.ket");
    const { deps } = harness(set, { saveDialog, suggestSaveAsName });

    const outcome = await createSaveCommands(deps).saveActiveTab("save-as");

    expect(outcome).toBe("cancelled");
    expect(suggestSaveAsName).toHaveBeenCalledWith(
      expect.objectContaining({ id: "tab-1", path: null }),
    );
    expect(saveDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Save structure as",
        defaultPath: "Aspirin.ket",
        filters: [{ name: "Ketcher files", extensions: ["ket"] }],
      }),
    );
  });

  it("keeps the saved path as defaultPath and never suggests an automatic name for a saved tab", async () => {
    const saveDialog = vi.fn(async () => null);
    const suggestSaveAsName = vi.fn(() => "ShouldNotUse.ket");
    const { deps } = harness(twoDirtyTabs(), { saveDialog, suggestSaveAsName });

    await createSaveCommands(deps).saveActiveTab("save-as");

    expect(suggestSaveAsName).not.toHaveBeenCalled();
    expect(saveDialog).toHaveBeenCalledWith(
      expect.objectContaining({ defaultPath: "/docs/a.ket" }),
    );
  });

  it("uses the edited destination path and establishes the file-context name on save", async () => {
    const set: TabSet = {
      tabs: [createTab("tab-1", { ket: "KET", dirty: true })],
      activeId: "tab-1",
    };
    const { deps, getTabSet } = harness(set, {
      saveDialog: vi.fn(async () => "/docs/custom-name.ket"),
      suggestSaveAsName: () => "Aspirin.ket",
    });

    const outcome = await createSaveCommands(deps).saveActiveTab("save");

    expect(outcome).toBe("saved");
    expect(deps.saveDialog).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Save structure", defaultPath: "Aspirin.ket" }),
    );
    expect(getTabSet().tabs[0]).toMatchObject({
      path: "/docs/custom-name.ket",
      dirty: false,
    });
  });
});
