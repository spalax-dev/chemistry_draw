/**
 * Playwright integration specs for the US-001 file workflow (ADR 0017,
 * `docs/testing.md` §6.3).
 *
 * Coverage: New reusing an untouched tab and opening a fresh tab from dirty
 * work; Open and Open recent (including cancel and the already-open notice);
 * Save / Save As destination prompts and `.ket` writes; dirty tracking and the
 * window/tab close guard (cancel, discard and save); and Export routing for
 * Molfile V2000, Molfile V3000, SMILES, InChI, SVG and PNG.
 *
 * Fixture assumptions: the Tauri IPC mock provides an in-memory filesystem
 * seeded with `ETHANOL_KET` / `ETHANOL_MOLFILE` under `/docs`; save dialogs
 * return queued `/docs` or `/exports` paths. The mocked sidecar answers
 * `/v2/indigo/convert` and `/v2/indigo/render` with deterministic
 * `EXPORT_*` / `RENDER_*` fixtures (see `e2e/support/sidecar.ts`), so export
 * assertions pin routing, file naming and format shape, never chemistry. No
 * real file is read or written, no model is downloaded and no sidecar runs.
 */
import type { Page } from "@playwright/test";

import {
  ETHANOL_KET,
  ETHANOL_KET_PATH,
  ETHANOL_MOLFILE,
  ETHANOL_MOLFILE_PATH,
} from "./support/documents";
import { editorAtomCount, expect, gotoApp, openEditor, test } from "./support/fixtures";
import {
  EXPORT_INCHI,
  EXPORT_SMILES,
  EXPORT_V3000_MOLFILE,
  RENDER_PNG_BASE64,
  RENDER_SVG,
} from "./support/sidecar";
import type { TauriMockController } from "./support/tauri";

/** The document tabs inside the app tab strip (excludes Ketcher's library tabs). */
function documentTabs(page: Page) {
  return page.getByRole("tablist", { name: "Documents" }).getByRole("tab");
}

/** The currently selected document tab. */
function activeTab(page: Page) {
  return page
    .getByRole("tablist", { name: "Documents" })
    .locator('[role="tab"][aria-selected="true"]');
}

/** Opens one File menu action by its exact menu item label. */
async function chooseFileAction(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: label, exact: true }).click();
}

/** Draws one bond on the canvas so the active tab becomes dirty through real editor input. */
async function drawBond(page: Page): Promise<void> {
  await page.locator('[data-testid="bonds"]:visible').click();
  const canvas = page.locator('[data-testid="canvas"]:visible');
  const box = await canvas.boundingBox();
  if (!box) throw new Error("the Ketcher canvas has no bounding box");
  await page.mouse.click(box.x + 240, box.y + 260);
  await page.mouse.click(box.x + 310, box.y + 260);
}

/** Opens the committed `.ket` fixture through File → Open and asserts it loaded. */
async function openEthanolKet(page: Page, tauri: TauriMockController): Promise<void> {
  await tauri.queueOpenResult(ETHANOL_KET_PATH);
  await chooseFileAction(page, "Open…");
  await expect(documentTabs(page)).toHaveCount(1);
  await expect(documentTabs(page).first()).toHaveAttribute(
    "aria-label",
    "ethanol, Name source: Saved file",
  );
  await expect.poll(() => editorAtomCount(page)).toBe(3);
}

test.describe("file workflow", () => {
  test.use({
    tauriOptions: {
      files: {
        [ETHANOL_KET_PATH]: ETHANOL_KET,
        [ETHANOL_MOLFILE_PATH]: ETHANOL_MOLFILE,
      },
      mtimeMs: Date.UTC(2020, 0, 2, 3, 4, 5),
    },
  });

  test("new document reuses an untouched tab and opens a fresh clean tab from dirty work", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);

    await expect(documentTabs(page)).toHaveCount(1);
    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "Untitled, Name source: Untitled",
    );
    expect(await editorAtomCount(page)).toBe(0);

    await chooseFileAction(page, "New");
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "Untitled, Name source: Untitled",
    );

    await drawBond(page);
    await expect(activeTab(page)).toHaveAttribute("aria-label", /, unsaved changes$/);

    await chooseFileAction(page, "New");
    await expect(documentTabs(page)).toHaveCount(2);
    await expect(documentTabs(page).nth(0)).toHaveAttribute("aria-label", /, unsaved changes$/);
    await expect(documentTabs(page).nth(1)).toHaveAttribute(
      "aria-label",
      "Untitled, Name source: Untitled",
    );
    await expect(activeTab(page)).toHaveAttribute("aria-label", "Untitled, Name source: Untitled");
    await expect.poll(() => editorAtomCount(page)).toBe(0);
  });

  test("a cancelled Open dialog leaves the current tab untouched", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);

    await tauri.queueOpenResult(null);
    await chooseFileAction(page, "Open…");
    await expect.poll(async () => (await tauri.snapshot()).openCalls.length).toBe(1);
    const openCall = (await tauri.snapshot()).openCalls[0];
    expect(openCall).toMatchObject({ title: "Open", multiple: false });
    expect(openCall?.filters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Ketcher files", extensions: ["ket"] }),
      ]),
    );

    await expect(documentTabs(page)).toHaveCount(1);
    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "Untitled, Name source: Untitled",
    );
    expect(await editorAtomCount(page)).toBe(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("Open loads a .ket file and records it in the recent list", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);

    await tauri.queueOpenResult(ETHANOL_KET_PATH);
    await chooseFileAction(page, "Open…");

    await expect.poll(async () => (await tauri.snapshot()).openCalls.length).toBe(1);
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "ethanol, Name source: Saved file",
    );
    await expect.poll(() => editorAtomCount(page)).toBe(3);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("zuro.recent")))
      .toBe(JSON.stringify([ETHANOL_KET_PATH]));
    await expect.poll(async () => (await tauri.snapshot()).windowTitle).toBe("ethanol");
  });

  test("Open recent from the File menu opens a remembered .ket", async ({ page, sidecar }) => {
    await page.addInitScript((path) => {
      localStorage.setItem("zuro.recent", JSON.stringify([path]));
    }, ETHANOL_KET_PATH);
    await gotoApp(page);
    await openEditor(page, sidecar);

    await page.getByRole("button", { name: "File", exact: true }).click();
    const recent = page.getByRole("menuitem", { name: "Recent documents: ethanol" });
    await expect(recent).toBeVisible();
    await recent.click();

    await expect(documentTabs(page)).toHaveCount(1);
    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "ethanol, Name source: Saved file",
    );
    await expect.poll(() => editorAtomCount(page)).toBe(3);
  });

  test("opening an already-open path shows the already-open notice without adding a tab", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    await openEthanolKet(page, tauri);

    await tauri.queueOpenResult(ETHANOL_KET_PATH);
    await chooseFileAction(page, "Open…");
    const notice = page.getByRole("dialog", { name: "Already open" });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("This document is already open.");
    await expect(documentTabs(page)).toHaveCount(1);

    await notice.getByRole("button", { name: "OK" }).click();
    await expect(notice).toBeHidden();
  });

  test("Save with no path prompts once, writes the .ket file and clears the dirty state", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    await drawBond(page);
    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      "Ethanol, Name source: Online common name, unsaved changes",
    );

    await tauri.queueSaveResult("/docs/saved.ket");
    await chooseFileAction(page, "Save");

    await expect.poll(async () => (await tauri.snapshot()).saveCalls.length).toBe(1);
    expect((await tauri.snapshot()).saveCalls[0]).toMatchObject({
      title: "Save structure",
      defaultPath: "Ethanol.ket",
    });
    await expect.poll(() => tauri.getFile("/docs/saved.ket")).not.toBeNull();
    const saved = JSON.parse((await tauri.getFile("/docs/saved.ket")) ?? "{}") as {
      root?: { nodes?: unknown[] };
    };
    expect(saved.root?.nodes?.length ?? 0).toBeGreaterThan(0);

    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "saved, Name source: Saved file",
    );
    await expect.poll(async () => (await tauri.snapshot()).windowTitle).toBe("saved");
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("zuro.recent")))
      .toBe(JSON.stringify(["/docs/saved.ket"]));
  });

  test("a cancelled Save dialog keeps the dirty tab without writing", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    await drawBond(page);

    await tauri.queueSaveResult(null);
    await chooseFileAction(page, "Save");
    await expect.poll(async () => (await tauri.snapshot()).saveCalls.length).toBe(1);

    await expect(activeTab(page)).toHaveAttribute("aria-label", /, unsaved changes$/);
    expect(await tauri.getFile("/docs/saved.ket")).toBeNull();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("Save reuses an existing path without opening a destination dialog", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    await openEthanolKet(page, tauri);
    await drawBond(page);
    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      "ethanol, Name source: Saved file, unsaved changes",
    );

    await chooseFileAction(page, "Save");
    await expect
      .poll(async () => (await tauri.getFile(ETHANOL_KET_PATH)) !== ETHANOL_KET)
      .toBe(true);

    const saved = JSON.parse((await tauri.getFile(ETHANOL_KET_PATH)) ?? "{}") as {
      root?: { nodes?: unknown[] };
    };
    expect(saved.root?.nodes?.length ?? 0).toBeGreaterThan(0);
    expect((await tauri.snapshot()).saveCalls).toEqual([]);
    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "ethanol, Name source: Saved file",
    );
    await expect.poll(async () => (await tauri.snapshot()).windowTitle).toBe("ethanol");
  });

  test("Save As always prompts, appends .ket and leaves the source file untouched", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    await openEthanolKet(page, tauri);
    await drawBond(page);

    await tauri.queueSaveResult("/docs/ethanol-copy");
    await chooseFileAction(page, "Save As…");

    await expect.poll(async () => (await tauri.snapshot()).saveCalls.length).toBe(1);
    expect((await tauri.snapshot()).saveCalls[0]).toMatchObject({
      title: "Save structure as",
      defaultPath: ETHANOL_KET_PATH,
    });
    await expect.poll(() => tauri.getFile("/docs/ethanol-copy.ket")).not.toBeNull();
    const saved = JSON.parse((await tauri.getFile("/docs/ethanol-copy.ket")) ?? "{}") as {
      root?: { nodes?: unknown[] };
    };
    expect(saved.root?.nodes?.length ?? 0).toBeGreaterThan(0);
    expect(await tauri.getFile(ETHANOL_KET_PATH)).toBe(ETHANOL_KET);

    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "ethanol-copy, Name source: Saved file",
    );
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("zuro.recent")))
      .toBe(JSON.stringify(["/docs/ethanol-copy.ket", ETHANOL_KET_PATH]));
  });

  interface ExportCase {
    label: "Molfile V2000" | "Molfile V3000" | "SMILES" | "InChI" | "SVG image" | "PNG image";
    path: string;
    defaultName: string;
    verify: (page: Page, tauri: TauriMockController) => Promise<void>;
  }

  const exportCases: ExportCase[] = [
    {
      label: "Molfile V2000",
      path: "/exports/out.mol",
      defaultName: "ethanol.mol",
      verify: async (_page, tauri) => {
        const text = await tauri.getFile("/exports/out.mol");
        expect(text).toContain("V2000");
        expect(text).toContain("M  END");
      },
    },
    {
      label: "Molfile V3000",
      path: "/exports/out-v3000.mol",
      defaultName: "ethanol.mol",
      verify: async (_page, tauri) => {
        expect(await tauri.getFile("/exports/out-v3000.mol")).toBe(EXPORT_V3000_MOLFILE);
      },
    },
    {
      label: "SMILES",
      path: "/exports/out.smi",
      defaultName: "ethanol.smi",
      verify: async (_page, tauri) => {
        expect(await tauri.getFile("/exports/out.smi")).toBe(EXPORT_SMILES);
      },
    },
    {
      label: "InChI",
      path: "/exports/out.inchi",
      defaultName: "ethanol.inchi",
      verify: async (_page, tauri) => {
        expect(await tauri.getFile("/exports/out.inchi")).toBe(EXPORT_INCHI);
      },
    },
    {
      label: "SVG image",
      path: "/exports/out.svg",
      defaultName: "ethanol.svg",
      verify: async (_page, tauri) => {
        expect(await tauri.getFile("/exports/out.svg")).toBe(RENDER_SVG);
      },
    },
    {
      label: "PNG image",
      path: "/exports/out.png",
      defaultName: "ethanol.png",
      verify: async (_page, tauri) => {
        expect(await tauri.getFile("/exports/out.png")).toBeNull();
        expect(await tauri.getBinaryFileBase64("/exports/out.png")).toBe(RENDER_PNG_BASE64);
      },
    },
  ];

  for (const exportCase of exportCases) {
    test(`Export ${exportCase.label} writes a separate file and leaves the dirty document state alone`, async ({
      page,
      tauri,
      sidecar,
    }) => {
      await gotoApp(page);
      await openEditor(page, sidecar);
      await openEthanolKet(page, tauri);
      await drawBond(page);
      const atomsBefore = await editorAtomCount(page);

      await tauri.queueSaveResult(exportCase.path);
      await chooseFileAction(page, "Export…");
      const dialog = page.getByRole("dialog", { name: "Export" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: exportCase.label, exact: true }).click();
      await expect(dialog).toBeHidden();

      await expect.poll(async () => (await tauri.snapshot()).saveCalls.length).toBe(1);
      expect((await tauri.snapshot()).saveCalls[0]).toMatchObject({
        defaultPath: exportCase.defaultName,
      });
      await exportCase.verify(page, tauri);

      await expect(activeTab(page)).toHaveAttribute(
        "aria-label",
        "ethanol, Name source: Saved file, unsaved changes",
      );
      await expect(documentTabs(page)).toHaveCount(1);
      expect(await editorAtomCount(page)).toBe(atomsBefore);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  }

  test("Export of an untitled document uses the untitled name and keeps it dirty", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    await drawBond(page);

    await tauri.queueSaveResult("/exports/untitled.smi");
    await chooseFileAction(page, "Export…");
    const dialog = page.getByRole("dialog", { name: "Export" });
    await dialog.getByRole("button", { name: "SMILES", exact: true }).click();
    await expect(dialog).toBeHidden();

    await expect.poll(async () => (await tauri.snapshot()).saveCalls.length).toBe(1);
    expect((await tauri.snapshot()).saveCalls[0]).toMatchObject({
      defaultPath: "untitled.smi",
    });
    await expect.poll(() => tauri.getFile("/exports/untitled.smi")).toBe(EXPORT_SMILES);
    await expect(activeTab(page)).toHaveAttribute("aria-label", /, unsaved changes$/);
  });

  test("window close on a clean document destroys the window without prompting", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);

    await tauri.emitWindowCloseRequested();
    await expect.poll(async () => (await tauri.snapshot()).windowDestroyed).toBe(true);
    await expect(page.getByRole("dialog", { name: "Save changes?" })).toHaveCount(0);
  });

  test("window close cancel keeps the dirty window open, then Save writes and destroys it", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    await drawBond(page);
    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      "Ethanol, Name source: Online common name, unsaved changes",
    );

    await tauri.emitWindowCloseRequested();
    const prompt = page.getByRole("dialog", { name: "Save changes?" });
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText("Ethanol has unsaved changes.");
    await expect(prompt).toContainText("Do you want to save them before closing?");
    await expect(prompt.getByRole("button")).toHaveText(["Save", "Discard", "Cancel"]);

    await prompt.getByRole("button", { name: "Cancel" }).click();
    await expect(prompt).toBeHidden();
    expect((await tauri.snapshot()).windowDestroyed).toBe(false);
    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      "Ethanol, Name source: Online common name, unsaved changes",
    );

    await tauri.queueSaveResult("/docs/closed.ket");
    await tauri.emitWindowCloseRequested();
    const promptAgain = page.getByRole("dialog", { name: "Save changes?" });
    await expect(promptAgain).toBeVisible();
    await promptAgain.getByRole("button", { name: "Save" }).click();

    await expect.poll(async () => (await tauri.snapshot()).windowDestroyed).toBe(true);
    const saved = JSON.parse((await tauri.getFile("/docs/closed.ket")) ?? "{}") as {
      root?: { nodes?: unknown[] };
    };
    expect(saved.root?.nodes?.length ?? 0).toBeGreaterThan(0);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("zuro.recent")))
      .toBe(JSON.stringify(["/docs/closed.ket"]));
  });

  test("window close Discard destroys the window without saving", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    await drawBond(page);

    await tauri.emitWindowCloseRequested();
    const prompt = page.getByRole("dialog", { name: "Save changes?" });
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Discard" }).click();

    await expect.poll(async () => (await tauri.snapshot()).windowDestroyed).toBe(true);
    expect((await tauri.snapshot()).saveCalls).toEqual([]);
    expect(await tauri.getFile("/docs/closed.ket")).toBeNull();
  });

  test("closing a dirty tab can be cancelled and then discarded into a fresh empty tab", async ({
    page,
    tauri,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    await drawBond(page);
    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      "Ethanol, Name source: Online common name, unsaved changes",
    );

    const tabList = page.getByRole("tablist", { name: "Documents" });
    await tabList.getByRole("button", { name: "Close Ethanol", exact: true }).click();
    const prompt = page.getByRole("dialog", { name: "Save changes?" });
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText("Ethanol has unsaved changes.");
    await prompt.getByRole("button", { name: "Cancel" }).click();
    await expect(prompt).toBeHidden();
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      "Ethanol, Name source: Online common name, unsaved changes",
    );

    await tabList.getByRole("button", { name: "Close Ethanol", exact: true }).click();
    await expect(prompt).toBeVisible();
    await prompt.getByRole("button", { name: "Discard" }).click();
    await expect(prompt).toBeHidden();

    await expect(documentTabs(page)).toHaveCount(1);
    await expect(activeTab(page)).toHaveAttribute("aria-label", "Untitled, Name source: Untitled");
    await expect.poll(() => editorAtomCount(page)).toBe(0);
    expect((await tauri.snapshot()).windowDestroyed).toBe(false);
  });
});
