/**
 * Playwright integration specs for US-005 tab naming (ADR 0020,
 * `docs/planning/contracts.md` §5.2, `docs/testing.md` §6.8).
 *
 * The suite drives the real app shell and Ketcher editor on the Vite dev server
 * with only the documented boundaries mocked: Tauri IPC/fs (including
 * `<appDataDir>/naming-cache.json`) and loopback `/v2/*` sidecar routes. It
 * covers layer precedence, tooltip/accessible layer text, background naming of
 * all open tabs, content-change debounce, curated/cached/online/descriptor
 * names, multi-component labels, failed/offline lookups and the Save As
 * filename suggestion. No fixture contacts PubChem or any real host.
 */
import type { Page } from "@playwright/test";

import { editorAtomCount, expect, gotoApp, openEditor, test } from "./support/fixtures";
import {
  NAMING_ETHANOL,
  NAMING_NO_MATCH,
  NAMING_THREE_STRUCTURES,
  namingCacheDocumentFixture,
  namingCacheEntryFixture,
  namingLayerLabel,
  namingSaveAsSuggestionFixture,
  readNamingCache,
  seedNamingCache,
} from "./support/naming";
import {
  seedSearchNoticeSeen,
  searchDialog,
  searchQueryInput,
  searchResultFixture,
  searchToolbarButton,
} from "./support/search";
import type { SidecarMockController } from "./support/sidecar";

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

/** Places one search result on the canvas through the real Search dialog. */
async function placeSearchResult(
  page: Page,
  query: string,
  resultName: string,
  expectedAtoms: number,
): Promise<void> {
  await searchToolbarButton(page).click();
  await searchQueryInput(page).fill(query);
  const card = searchDialog(page)
    .getByRole("list", { name: "Search results" })
    .getByRole("listitem")
    .filter({ hasText: resultName })
    .first();
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Place", exact: true }).click();
  await expect(searchDialog(page)).toBeHidden();

  const canvas = page.locator('[data-testid="canvas"]:visible');
  const box = await canvas.boundingBox();
  if (!box) throw new Error("the Ketcher canvas has no bounding box");
  await page.mouse.click(box.x + 360, box.y + 280);
  await expect.poll(() => editorAtomCount(page)).toBe(expectedAtoms);
}

/** Asserts a tab's visible name, accessible layer label and tooltip layer text. */
async function expectTabNaming(
  page: Page,
  name: string,
  layer: Parameters<typeof namingLayerLabel>[0],
  dirty: boolean,
): Promise<void> {
  const layerText = `Name source: ${namingLayerLabel(layer)}`;
  await expect(activeTab(page)).toContainText(name);
  await expect(activeTab(page)).toHaveAttribute(
    "aria-label",
    `${name}, ${layerText}${dirty ? ", unsaved changes" : ""}`,
  );
  await expect(activeTab(page)).toHaveAttribute(
    "title",
    `${name} — ${layerText}${dirty ? " — unsaved changes" : ""}`,
  );
}

/** Counts sidecar name-lookup requests answered for this run. */
function namingRequests(sidecar: SidecarMockController) {
  return sidecar.requests().filter((request) => request.path === "/v2/names/pubchem");
}

test.describe("tab naming layers and tooltips", () => {
  test("an empty canvas reads Untitled with the untitled layer tooltip and no extraction or lookup", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.clearRequests();

    await expectTabNaming(page, "Untitled", "untitled", false);
    await expect(documentTabs(page)).toHaveCount(1);
    expect(namingRequests(sidecar)).toHaveLength(0);
    expect(
      sidecar.requests().filter((request) => request.path === "/v2/indigo/calculate"),
    ).toHaveLength(0);
  });

  test("a curated molecule shows its exact local common name and curated tooltip without online lookup", async ({
    page,
    sidecar,
    tauri,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.clearRequests();

    await placeSearchResult(page, "aspirin", "Aspirin", 13);

    await expectTabNaming(page, "Aspirin", "curated", true);
    expect(namingRequests(sidecar)).toHaveLength(0);
    expect(await readNamingCache(tauri)).toBeNull();
  });

  test("a drawn molecule shows the online common name, sends only the identity and caches it", async ({
    page,
    sidecar,
    tauri,
  }) => {
    const externalHosts: string[] = [];
    page.on("request", (request) => {
      if (/pubchem\.ncbi\.nlm\.nih\.gov/i.test(request.url())) externalHosts.push(request.url());
    });
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.setNaming({ outcome: "found", name: "Ethanol" });
    sidecar.clearRequests();

    await drawBond(page);
    await expectTabNaming(page, "Ethanol", "online", true);

    await expect.poll(() => namingRequests(sidecar).length).toBe(1);
    const request = namingRequests(sidecar)[0];
    expect(request?.body).toBe(JSON.stringify({ identity: NAMING_ETHANOL.identity }));
    expect(request?.body).not.toContain("KET");
    expect(request?.body).not.toContain("/docs/");
    expect(externalHosts).toEqual([]);
    await expect
      .poll(async () => (await readNamingCache(tauri))?.entries[0])
      .toMatchObject({
        identity: NAMING_ETHANOL.identity,
        name: "Ethanol",
      });
  });

  test("a multi-component canvas shows the descriptor grammar and keeps it on lookup failure", async ({
    page,
    sidecar,
    tauri,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.setNaming({ outcome: "unavailable" });
    sidecar.setSearchResults([
      searchResultFixture({
        id: "9001",
        name: "Three fragments",
        smiles: NAMING_THREE_STRUCTURES.canonicalSmiles,
        inchikey: null,
        identity: "pubchem:9001",
        molecular_formula: NAMING_THREE_STRUCTURES.formula,
        molecular_weight: 138.21,
        iupac_name: null,
        aliases: [],
      }),
    ]);
    sidecar.clearRequests();

    await placeSearchResult(page, "three-fragments", "Three fragments", 9);

    await expectTabNaming(page, "3 structures · C6H18O3", "descriptor", true);
    await expect.poll(() => namingRequests(sidecar).length).toBe(1);
    expect(namingRequests(sidecar)[0]?.body).toBe(
      JSON.stringify({ identity: NAMING_THREE_STRUCTURES.identity }),
    );
    expect(await readNamingCache(tauri)).toBeNull();
    await expect(page.locator(".Ketcher-root")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("a cached positive name and a cached no-match entry serve offline with no lookup request", async ({
    page,
    sidecar,
    tauri,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await seedNamingCache(
      tauri,
      namingCacheDocumentFixture({
        entries: [
          namingCacheEntryFixture({
            identity: NAMING_ETHANOL.identity,
            name: "Cached Ethanol",
          }),
          namingCacheEntryFixture({
            identity: NAMING_NO_MATCH.identity,
            name: null,
          }),
        ],
      }),
    );
    await openEditor(page, sidecar);
    sidecar.failRoute("names/pubchem", { abort: true });
    sidecar.clearRequests();

    await drawBond(page);
    await expectTabNaming(page, "Cached Ethanol", "cached", true);

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await expect(documentTabs(page)).toHaveCount(2);
    sidecar.setSearchResults([
      searchResultFixture({
        id: "9002",
        name: "Ethylamine",
        smiles: NAMING_NO_MATCH.canonicalSmiles,
        inchikey: null,
        identity: "pubchem:9002",
        molecular_formula: NAMING_NO_MATCH.formula,
        molecular_weight: 45.08,
        iupac_name: null,
        aliases: [],
      }),
    ]);
    await placeSearchResult(page, "zzz-ethylamine", "Ethylamine", 3);
    await expectTabNaming(page, "C2H7N", "descriptor", true);

    expect(namingRequests(sidecar)).toHaveLength(0);
  });

  test("a completed online no-match keeps the descriptor and caches a negative entry", async ({
    page,
    sidecar,
    tauri,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.setNaming({ outcome: "no_match" });
    sidecar.clearRequests();

    await drawBond(page);

    await expectTabNaming(page, "C2H6O", "descriptor", true);
    await expect.poll(() => namingRequests(sidecar).length).toBe(1);
    await expect
      .poll(async () => (await readNamingCache(tauri))?.entries[0])
      .toMatchObject({
        identity: NAMING_ETHANOL.identity,
        name: null,
      });
  });

  const failureOutcomes = [
    "timeout",
    "rate_limited",
    "unavailable",
    "upstream_error",
    "offline",
  ] as const;
  for (const outcome of failureOutcomes) {
    test(`${outcome} lookup keeps the local descriptor and never writes a negative cache entry`, async ({
      page,
      sidecar,
      tauri,
    }) => {
      await gotoApp(page);
      await openEditor(page, sidecar);
      sidecar.setNaming({ outcome });
      sidecar.clearRequests();

      await drawBond(page);

      await expectTabNaming(page, "C2H6O", "descriptor", true);
      await expect.poll(() => namingRequests(sidecar).length).toBe(1);
      expect(await readNamingCache(tauri)).toBeNull();
      expect(await editorAtomCount(page)).toBeGreaterThan(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  }

  test("a later extraction failure keeps the previous automatic name instead of clearing it", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    await drawBond(page);
    await expectTabNaming(page, "Ethanol", "online", true);

    const before = sidecar
      .requests()
      .filter((request) => request.path === "/v2/indigo/convert").length;
    sidecar.failRoute("indigo/convert", { abort: true });
    await drawBond(page);

    await expect
      .poll(
        () => sidecar.requests().filter((request) => request.path === "/v2/indigo/convert").length,
      )
      .toBeGreaterThan(before);
    await page.waitForTimeout(300);
    await expectTabNaming(page, "Ethanol", "online", true);
  });
});

test.describe("tab naming updates, background tabs and Save As", () => {
  test("content changes debounce and rename the active tab, returning to Untitled when cleared", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.setNaming({ outcome: "found", name: "Ethanol" });
    sidecar.clearRequests();

    await drawBond(page);
    await page.waitForTimeout(200);
    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      "Untitled, Name source: Untitled, unsaved changes",
    );
    await expectTabNaming(page, "Ethanol", "online", true);

    const canvas = page.locator('[data-testid="canvas"]:visible');
    const box = await canvas.boundingBox();
    if (!box) throw new Error("the Ketcher canvas has no bounding box");
    await page.mouse.click(box.x + 240, box.y + 260);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Delete");
    await expect.poll(() => editorAtomCount(page)).toBe(0);

    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      "Untitled, Name source: Untitled, unsaved changes",
    );
    await expect.poll(() => namingRequests(sidecar).length).toBeGreaterThanOrEqual(1);
  });

  test("all open tabs are named in the background and switching keeps names, content and dirty state", async ({
    page,
    sidecar,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.setNaming({ outcome: "found", name: "Ethanol" });
    await placeSearchResult(page, "aspirin", "Aspirin", 13);
    await expectTabNaming(page, "Aspirin", "curated", true);

    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await expect(documentTabs(page)).toHaveCount(2);
    await drawBond(page);
    await expectTabNaming(page, "Ethanol", "online", true);

    const aspirinTab = documentTabs(page).filter({ hasText: "Aspirin" });
    await expect(aspirinTab).toHaveAttribute(
      "aria-label",
      "Aspirin, Name source: Curated common name, unsaved changes",
    );
    await aspirinTab.click();
    await expectTabNaming(page, "Aspirin", "curated", true);
    await expect.poll(() => editorAtomCount(page)).toBe(13);
    const ethanolTab = documentTabs(page).filter({ hasText: "Ethanol" });
    await expect(ethanolTab).toHaveAttribute(
      "aria-label",
      "Ethanol, Name source: Online common name, unsaved changes",
    );
  });

  test("Save As suggests a sanitized .ket name from the automatic name and the edited filename wins", async ({
    page,
    sidecar,
    tauri,
  }) => {
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.setNaming({ outcome: "found", name: "Ethanol" });

    await tauri.queueSaveResult(null);
    await chooseFileAction(page, "Save As…");
    await expect.poll(async () => (await tauri.snapshot()).saveCalls.length).toBe(1);
    expect((await tauri.snapshot()).saveCalls[0]).toMatchObject({
      title: "Save structure as",
      defaultPath: namingSaveAsSuggestionFixture("Untitled"),
    });
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await drawBond(page);
    await expectTabNaming(page, "Ethanol", "online", true);

    await tauri.queueSaveResult("/docs/custom-name.ket");
    await chooseFileAction(page, "Save As…");
    await expect.poll(async () => (await tauri.snapshot()).saveCalls.length).toBe(2);
    expect((await tauri.snapshot()).saveCalls[1]).toMatchObject({
      title: "Save structure as",
      defaultPath: namingSaveAsSuggestionFixture("Ethanol"),
    });
    await expect.poll(async () => tauri.getFile("/docs/custom-name.ket")).not.toBeNull();
    await expectTabNaming(page, "custom-name", "file", false);
    await expect.poll(async () => (await tauri.snapshot()).windowTitle).toBe("custom-name");

    const requestsBefore = namingRequests(sidecar).length;
    await drawBond(page);
    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      "custom-name, Name source: Saved file, unsaved changes",
    );
    await page.waitForTimeout(900);
    await expect(activeTab(page)).toHaveAttribute(
      "aria-label",
      "custom-name, Name source: Saved file, unsaved changes",
    );
    expect(namingRequests(sidecar)).toHaveLength(requestsBefore);
  });
});
