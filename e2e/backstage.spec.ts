/**
 * Playwright integration specs for the US-001 backstage (ADR 0017,
 * `docs/testing.md` §6.3).
 *
 * Coverage: Welcome/Open/Models/About rail navigation and pane contents;
 * Welcome start actions (Blank canvas, Open project, Import structure) closing
 * the overlay before their dialogs; template cards and More templates; the
 * Recent structures table and Open pane Remove/Switch actions; About versions
 * and license links through the Tauri opener; and Back to editor/Escape close
 * behavior.
 *
 * Fixture assumptions: the Tauri IPC mock serves `ETHANOL_KET` / `ETHANOL_MOLFILE`
 * from `/docs` with a fixed mtime; tests seed `localStorage["zuro.recent"]`
 * through an init script. The template grid samples four entries from
 * Ketcher's real Structure Library (no network), so specs assert the card count
 * and derive the inserted tab name from the clicked card instead of pinning
 * random template names. Models stays on the mocked ready install unless a
 * pane test opens the dialog; no model is downloaded and no real sidecar runs.
 */
import type { Page } from "@playwright/test";

import {
  ETHANOL_KET,
  ETHANOL_KET_PATH,
  ETHANOL_MOLFILE,
  ETHANOL_MOLFILE_PATH,
} from "./support/documents";
import { editorAtomCount, expect, gotoApp, test, waitForEditorReady } from "./support/fixtures";
import { INDIGO_VERSION, SIDECAR_PORT } from "./support/sidecar";

/** The document tabs inside the app tab strip (excludes Ketcher's library tabs). */
function documentTabs(page: Page) {
  return page.getByRole("tablist", { name: "Documents" }).getByRole("tab");
}

/** The active document tab. */
function activeTab(page: Page) {
  return page
    .getByRole("tablist", { name: "Documents" })
    .locator('[role="tab"][aria-selected="true"]');
}

/** The backstage dialog root. */
function backstage(page: Page) {
  return page.getByRole("dialog", { name: /Zuro/ });
}

/** The ordered rail navigation of the backstage. */
function backstageRail(page: Page) {
  return backstage(page).getByRole("navigation", { name: "Backstage sections" });
}

/** The sampled template cards in the Welcome pane. */
function templateCards(page: Page) {
  return backstage(page)
    .locator("main button")
    .filter({ hasText: /Functional group|Salt or solvent/i });
}

/** Seeds the localStorage recent list before the app bundle runs. */
async function seedRecent(page: Page, paths: string[]): Promise<void> {
  await page.addInitScript((entries) => {
    localStorage.setItem("zuro.recent", JSON.stringify(entries));
  }, paths);
}

test.describe("backstage", () => {
  test.use({
    tauriOptions: {
      files: {
        [ETHANOL_KET_PATH]: ETHANOL_KET,
        [ETHANOL_MOLFILE_PATH]: ETHANOL_MOLFILE,
      },
      mtimeMs: Date.UTC(2020, 0, 2, 3, 4, 5),
    },
  });

  test("Welcome shows the start actions, four template cards and the recent structures row", async ({
    page,
    sidecar,
  }) => {
    await seedRecent(page, [ETHANOL_KET_PATH]);
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);

    const root = backstage(page);
    await expect(root.getByRole("heading", { name: "Welcome", level: 2 })).toBeVisible();
    await expect(root.getByRole("button", { name: "Blank canvas" })).toBeVisible();
    await expect(root.getByRole("button", { name: "Import structure…" })).toBeVisible();
    await expect(root.getByRole("button", { name: "Open project…" })).toBeVisible();
    await expect(root.getByRole("button", { name: "More templates" })).toBeEnabled();

    const cards = templateCards(page);
    await expect(cards).toHaveCount(4);
    await expect(cards.first()).toBeEnabled();

    const table = root.getByRole("table", { name: "Recent structures" });
    await expect(table).toContainText("ethanol");
    await expect(table).toContainText("KET");
    await expect(table).toContainText(`${ETHANOL_KET.length} B`);
    await expect(table).toContainText("Valid");
    await expect(table).toContainText("Jan 2, 2020");
    await expect(table.getByRole("button", { name: "Open ethanol" })).toBeVisible();
    await expect(root).not.toContainText("No recent structures");

    await expect
      .poll(() => sidecar.requests().some((request) => request.path === "/v2/indigo/check"))
      .toBe(true);
  });

  test("the rail navigates Welcome, Open, Models and About and Models opens the real dialog", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);
    const root = backstage(page);
    const rail = backstageRail(page);

    await expect(root.getByRole("heading", { name: "Welcome", level: 2 })).toBeVisible();

    await rail.getByRole("button", { name: "Open" }).click();
    await expect(root.getByRole("heading", { name: "Open", level: 2 })).toBeVisible();
    await expect(root).toContainText("The last documents opened on this machine.");
    await expect(root.getByRole("table", { name: "Recent structures" })).toContainText(
      "No recent structures",
    );
    await expect(root.getByRole("heading", { name: "Open documents" })).toBeVisible();
    await expect(
      root
        .locator("li")
        .filter({ hasText: "Not saved yet" })
        .getByRole("button", { name: "Switch" }),
    ).toBeDisabled();

    await rail.getByRole("button", { name: "Models" }).click();
    await expect(root.getByRole("heading", { name: "Models", level: 2 })).toBeVisible();
    await root.getByRole("button", { name: "Open model setup" }).click();
    const modelsDialog = page.getByRole("dialog", { name: "Models" });
    await expect(modelsDialog).toBeVisible();
    await expect(modelsDialog).toContainText("Models ready");
    await expect(root.getByRole("heading", { name: "Models", level: 2 })).toBeVisible();
    await modelsDialog.getByRole("button", { name: "Later" }).click();
    await expect(modelsDialog).toBeHidden();

    await rail.getByRole("button", { name: "About" }).click();
    await expect(root.getByRole("heading", { name: "About", level: 2 })).toBeVisible();
  });

  test("About lists real versions, shows the sidecar port and opens license links through Tauri", async ({
    page,
    sidecar,
    tauri,
  }) => {
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);
    const root = backstage(page);
    await backstageRail(page).getByRole("button", { name: "About" }).click();
    await expect(root.getByRole("heading", { name: "About", level: 2 })).toBeVisible();

    await expect(root.locator("li").filter({ hasText: /^Zuro/ })).toContainText("0.1.8");
    await expect(root.locator("li").filter({ hasText: /^Ketcher/ })).toContainText("3.21.0");
    await expect(root.locator("li").filter({ hasText: /^React/ })).toContainText("18.3.1");
    await expect(root.locator("li").filter({ hasText: /^Indigo/ })).toContainText(INDIGO_VERSION);
    await expect(root.locator("li").filter({ hasText: /^Sidecar port/ })).toContainText(
      `:${SIDECAR_PORT}`,
    );
    await expect(root.locator("li").filter({ hasText: /^Runtime/ })).toContainText(
      "Desktop (Tauri)",
    );
    await expect(root.locator("li").filter({ hasText: /^Platform/ })).not.toContainText(
      "Unavailable",
    );

    const license = root.getByRole("link", { name: "Ketcher (Apache-2.0)" });
    await expect(root.getByRole("link", { name: "Indigo (Apache-2.0)" })).toBeVisible();
    await expect(root.getByRole("link", { name: "ONNX Runtime (MIT)" })).toBeVisible();
    await license.click();
    await expect
      .poll(async () => (await tauri.snapshot()).openedUrls)
      .toContain("https://github.com/epam/ketcher/blob/master/LICENSE");
    expect(page.url()).toContain("127.0.0.1:1420");
  });

  test("Welcome recent row loads the file and the Open pane removes it from the recent list", async ({
    page,
    sidecar,
  }) => {
    await seedRecent(page, [ETHANOL_KET_PATH]);
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);

    await backstage(page).getByRole("button", { name: "Open ethanol" }).click();
    await expect(backstage(page)).toBeHidden();
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "ethanol, Name source: Saved file",
    );
    await expect.poll(() => editorAtomCount(page)).toBe(3);

    await page.getByRole("button", { name: "Backstage" }).click();
    await backstageRail(page).getByRole("button", { name: "Open" }).click();
    await backstage(page).getByRole("button", { name: "Remove ethanol" }).click();

    await expect(backstage(page).getByRole("table", { name: "Recent structures" })).toContainText(
      "No recent structures",
    );
    await expect.poll(() => page.evaluate(() => localStorage.getItem("zuro.recent"))).toBe("[]");
    await expect(documentTabs(page)).toHaveCount(1);
  });

  test("Open pane switches to another open document and closes the backstage", async ({
    page,
    sidecar,
  }) => {
    await seedRecent(page, [ETHANOL_KET_PATH]);
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);

    await backstage(page).getByRole("button", { name: "Open ethanol" }).click();
    await expect(backstage(page)).toBeHidden();
    await expect.poll(() => editorAtomCount(page)).toBe(3);

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await expect(documentTabs(page)).toHaveCount(2);
    await expect(activeTab(page)).toHaveAttribute("aria-label", "Untitled, Name source: Untitled");

    await page.getByRole("button", { name: "Backstage" }).click();
    await backstageRail(page).getByRole("button", { name: "Open" }).click();
    const otherDocument = backstage(page).locator("li").filter({ hasText: ETHANOL_KET_PATH });
    await expect(otherDocument.getByRole("button", { name: "Switch" })).toBeEnabled();
    await otherDocument.getByRole("button", { name: "Switch" }).click();

    await expect(backstage(page)).toBeHidden();
    await expect(activeTab(page)).toHaveAttribute("aria-label", "ethanol, Name source: Saved file");
    await expect.poll(() => editorAtomCount(page)).toBe(3);
  });

  test("a template card inserts a structure into a new dirty tab and closes the backstage", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);
    const cards = templateCards(page);
    await expect(cards).toHaveCount(4);
    const selectedName = await cards.first().getAttribute("aria-label");
    expect(selectedName).toBeTruthy();

    await cards.first().click();
    await expect(backstage(page)).toBeHidden();
    await expect(documentTabs(page)).toHaveCount(2);
    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      `${selectedName}, Name source: Saved file, unsaved changes`,
    );
    expect(await editorAtomCount(page)).toBeGreaterThan(0);
  });

  test("More templates closes the backstage and opens Ketcher's Structure Library dialog", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);

    await backstage(page).getByRole("button", { name: "More templates" }).click();
    await expect(backstage(page)).toBeHidden();

    const library = page.getByTestId("templates-dialog");
    await expect(library).toBeVisible();
    await expect(library).toContainText("Structure Library");
    await expect(library).toContainText("Functional Groups");
    await expect(library).toContainText("Salts and Solvents");
    await page.getByTestId("close-window-button").click();
    await expect(library).toBeHidden();
  });

  test("Welcome Blank canvas closes the backstage and keeps one clean empty tab", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);

    await backstage(page).getByRole("button", { name: "Blank canvas" }).click();
    await expect(backstage(page)).toBeHidden();
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "Untitled, Name source: Untitled",
    );
    expect(await editorAtomCount(page)).toBe(0);
  });

  test("Welcome Open project closes the backstage before the .ket dialog opens the file", async ({
    page,
    sidecar,
    tauri,
  }) => {
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);
    await tauri.queueOpenResult(ETHANOL_KET_PATH);

    await backstage(page).getByRole("button", { name: "Open project…" }).click();
    await expect(backstage(page)).toBeHidden();

    await expect.poll(async () => (await tauri.snapshot()).openCalls.length).toBe(1);
    expect((await tauri.snapshot()).openCalls[0]).toMatchObject({ title: "Open" });
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "ethanol, Name source: Saved file",
    );
    await expect.poll(() => editorAtomCount(page)).toBe(3);
  });

  test("Welcome Import structure closes the backstage and imports a pathless clean document", async ({
    page,
    sidecar,
    tauri,
  }) => {
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);
    await tauri.queueOpenResult(ETHANOL_MOLFILE_PATH);

    await backstage(page).getByRole("button", { name: "Import structure…" }).click();
    await expect(backstage(page)).toBeHidden();

    await expect.poll(async () => (await tauri.snapshot()).openCalls.length).toBe(1);
    expect((await tauri.snapshot()).openCalls[0]).toMatchObject({ title: "Import" });
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(documentTabs(page).first()).toHaveAttribute(
      "aria-label",
      "ethanol, Name source: Saved file",
    );
    await expect.poll(() => editorAtomCount(page)).toBe(3);

    await page.getByRole("button", { name: "Backstage" }).click();
    await backstageRail(page).getByRole("button", { name: "Open" }).click();
    await expect(backstage(page).locator("li").filter({ hasText: "Not saved yet" })).toContainText(
      "ethanol",
    );
  });

  test("Back to editor and Escape close the overlay, and Welcome names the active document", async ({
    page,
    sidecar,
  }) => {
    await seedRecent(page, [ETHANOL_KET_PATH]);
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);

    await backstageRail(page).getByRole("button", { name: "Back to editor" }).click();
    await expect(backstage(page)).toBeHidden();

    await page.getByRole("button", { name: "Backstage" }).click();
    await expect(backstage(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(backstage(page)).toBeHidden();

    await page.getByRole("button", { name: "Backstage" }).click();
    await backstage(page).getByRole("button", { name: "Open ethanol" }).click();
    await expect(backstage(page)).toBeHidden();

    await page.getByRole("button", { name: "Backstage" }).click();
    const named = backstage(page).getByRole("button", { name: /Back to editor — ethanol/ });
    await expect(named).toBeVisible();
    await named.click();
    await expect(backstage(page)).toBeHidden();
    await expect(activeTab(page)).toHaveAttribute("aria-label", "ethanol, Name source: Saved file");
  });
});
