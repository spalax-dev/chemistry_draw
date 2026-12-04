import { describe, expect, it, vi } from "vitest";
import type { Ketcher } from "ketcher-core";

import { createFileCommands, type FileCommandsDeps } from "./fileController";
import { createTab, type TabSet } from "../core/tabs";

interface Harness {
  deps: FileCommandsDeps;
  ketcher: {
    getMolfile: ReturnType<typeof vi.fn>;
    getSmiles: ReturnType<typeof vi.fn>;
    getInchi: ReturnType<typeof vi.fn>;
    getKet: ReturnType<typeof vi.fn>;
    generateImage: ReturnType<typeof vi.fn>;
  };
  getTabSet: () => TabSet;
}

/**
 * Builds the controller over controllable fakes. The tab set is exposed through
 * a getter so the export tests can assert it is never replaced.
 */
function harness(overrides: Partial<FileCommandsDeps> = {}): Harness {
  const tabSet: TabSet = { tabs: [createTab("tab-1", { ket: "KET" })], activeId: "tab-1" };
  const ketcher = {
    getMolfile: vi.fn(async () => "MOL"),
    getSmiles: vi.fn(async () => "SMILES"),
    getInchi: vi.fn(async () => "INCHI"),
    getKet: vi.fn(async () => "KET"),
    generateImage: vi.fn(async () => new Blob(["IMAGE"])),
  };

  const deps: FileCommandsDeps = {
    isDialogOpen: () => false,
    isBusy: () => false,
    getKetcher: () => ketcher as unknown as Ketcher,
    getTabSet: () => tabSet,
    setTabSet: vi.fn(),
    loadingRef: { current: false },
    busyRef: { current: false },
    allocateTabId: () => "tab-2",
    loadTabIntoEditor: vi.fn(async () => undefined),
    restartScheduler: vi.fn(),
    writeTabSnapshot: vi.fn(async () => undefined),
    writeTabIndex: vi.fn(async () => undefined),
    readText: vi.fn(async () => "FILE"),
    activateTabById: vi.fn(),
    setNotice: vi.fn(),
    updateRecent: vi.fn(),
    startNewDocument: vi.fn(),
    saveActiveTab: vi.fn(async () => "saved"),
    setExportOpen: vi.fn(),
    saveBlobAs: vi.fn(async () => undefined),
    showError: vi.fn(),
    openDialog: vi.fn(async () => "/docs/one.ket"),
    ...overrides,
  };

  return { deps, ketcher, getTabSet: () => tabSet };
}

/** Lets every pending microtask in the open/import chain settle. */
async function drain(): Promise<void> {
  for (let turn = 0; turn < 30; turn += 1) await Promise.resolve();
}

describe("handleFileAction dispatch", () => {
  it("starts a new document for the new id", () => {
    const { deps } = harness();
    const controller = createFileCommands(deps);

    controller.handleFileAction("new");

    expect(deps.startNewDocument).toHaveBeenCalledTimes(1);
    expect(deps.saveActiveTab).not.toHaveBeenCalled();
  });

  it("opens a .ket file through the open dialog", async () => {
    const { deps } = harness();
    const controller = createFileCommands(deps);

    controller.handleFileAction("open");
    await drain();

    expect(deps.openDialog).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Open", multiple: false }),
    );
    expect(deps.readText).toHaveBeenCalledWith("/docs/one.ket");
    expect(deps.updateRecent).toHaveBeenCalledTimes(1);
  });

  it("imports a structure through the import dialog", async () => {
    const { deps } = harness({ openDialog: vi.fn(async () => "/docs/one.mol") });
    const controller = createFileCommands(deps);

    controller.handleFileAction("import");
    await drain();

    expect(deps.openDialog).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Import", multiple: false }),
    );
    expect(deps.readText).toHaveBeenCalledWith("/docs/one.mol");
    expect(deps.updateRecent).not.toHaveBeenCalled();
  });

  it.each([
    ["save", "save"],
    ["save-as", "save-as"],
  ] as const)("routes %s to saveActiveTab(%s)", async (id, mode) => {
    const { deps } = harness();
    const controller = createFileCommands(deps);

    controller.handleFileAction(id);
    await drain();

    expect(deps.saveActiveTab).toHaveBeenCalledWith(mode);
    expect(deps.startNewDocument).not.toHaveBeenCalled();
  });

  it("opens the export dialog instead of exporting immediately", () => {
    const { deps } = harness();
    const controller = createFileCommands(deps);

    controller.handleFileAction("export");

    expect(deps.setExportOpen).toHaveBeenCalledWith(true);
    expect(deps.saveActiveTab).not.toHaveBeenCalled();
  });
});

describe("handleFileAction guard", () => {
  it.each(["new", "open", "import", "save", "save-as", "export"] as const)(
    "swallows the %s action while a dialog is open",
    async (id) => {
      const { deps } = harness({ isDialogOpen: () => true });
      const controller = createFileCommands(deps);

      controller.handleFileAction(id);
      await drain();

      expect(deps.startNewDocument).not.toHaveBeenCalled();
      expect(deps.saveActiveTab).not.toHaveBeenCalled();
      expect(deps.setExportOpen).not.toHaveBeenCalled();
      expect(deps.readText).not.toHaveBeenCalled();
    },
  );

  it.each(["new", "open", "import", "save", "save-as", "export"] as const)(
    "swallows the %s action while the editor is busy",
    async (id) => {
      const { deps } = harness({ isBusy: () => true });
      const controller = createFileCommands(deps);

      controller.handleFileAction(id);
      await drain();

      expect(deps.startNewDocument).not.toHaveBeenCalled();
      expect(deps.saveActiveTab).not.toHaveBeenCalled();
      expect(deps.setExportOpen).not.toHaveBeenCalled();
      expect(deps.readText).not.toHaveBeenCalled();
    },
  );

  it("does not open the file dialog while busy", async () => {
    const { deps } = harness({ isBusy: () => true });
    const controller = createFileCommands(deps);

    await controller.openKetFile();

    expect(deps.openDialog).not.toHaveBeenCalled();
    expect(deps.readText).not.toHaveBeenCalled();
  });
});

describe("exportDocument", () => {
  it("closes the export dialog before reading the editor", async () => {
    const { deps, ketcher } = harness();
    const controller = createFileCommands(deps);

    await controller.exportDocument("smiles");

    expect(deps.setExportOpen).toHaveBeenCalledWith(false);
    expect(
      vi.mocked(deps.setExportOpen).mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    ).toBeLessThan(ketcher.getSmiles.mock.invocationCallOrder[0] ?? 0);
  });

  it.each([
    ["v2000", "v2000", "untitled.mol"],
    ["v3000", "v3000", "untitled.mol"],
  ] as const)("writes %s through getMolfile", async (format, argument, filename) => {
    const { deps, ketcher } = harness();
    const controller = createFileCommands(deps);

    await controller.exportDocument(format);

    expect(ketcher.getMolfile).toHaveBeenCalledWith(argument);
    expect(vi.mocked(deps.saveBlobAs).mock.calls[0]?.[1]).toBe(filename);
    expect(deps.showError).not.toHaveBeenCalled();
  });

  it("writes smiles through getSmiles", async () => {
    const { deps, ketcher } = harness();
    const controller = createFileCommands(deps);

    await controller.exportDocument("smiles");

    expect(ketcher.getSmiles).toHaveBeenCalledWith();
    expect(vi.mocked(deps.saveBlobAs).mock.calls[0]?.[1]).toBe("untitled.smi");
    expect(deps.showError).not.toHaveBeenCalled();
  });

  it("writes inchi through getInchi", async () => {
    const { deps, ketcher } = harness();
    const controller = createFileCommands(deps);

    await controller.exportDocument("inchi");

    expect(ketcher.getInchi).toHaveBeenCalledWith();
    expect(vi.mocked(deps.saveBlobAs).mock.calls[0]?.[1]).toBe("untitled.inchi");
    expect(deps.showError).not.toHaveBeenCalled();
  });

  it.each([
    ["svg", "svg", "untitled.svg"],
    ["png", "png", "untitled.png"],
  ] as const)("renders %s through generateImage", async (format, outputFormat, filename) => {
    const { deps, ketcher } = harness();
    const controller = createFileCommands(deps);

    await controller.exportDocument(format);

    expect(ketcher.generateImage).toHaveBeenCalledWith("KET", { outputFormat });
    expect(vi.mocked(deps.saveBlobAs).mock.calls[0]?.[1]).toBe(filename);
    expect(deps.showError).not.toHaveBeenCalled();
  });

  it("never changes the tab path, format or dirty flag", async () => {
    const { deps, getTabSet } = harness();
    const before = getTabSet();
    const controller = createFileCommands(deps);

    await controller.exportDocument("smiles");

    expect(getTabSet()).toBe(before);
    expect(getTabSet().tabs[0]).toMatchObject({ path: null, dirty: false });
  });

  it("reports a failed export without touching the tab", async () => {
    const { deps, ketcher, getTabSet } = harness();
    ketcher.getSmiles.mockRejectedValueOnce(new Error("boom"));
    const before = getTabSet();
    const controller = createFileCommands(deps);

    await controller.exportDocument("smiles");

    expect(deps.showError).toHaveBeenCalledWith(expect.stringContaining("SMILES"));
    expect(deps.saveBlobAs).not.toHaveBeenCalled();
    expect(getTabSet()).toBe(before);
    expect(getTabSet().tabs[0]).toMatchObject({ path: null, dirty: false });
  });
});
