/**
 * Playwright integration specs for the US-004 Search dialog, local-first
 * lookup, cache controls, failure banners and click-to-arm canvas placement
 * (ADR 0019, `docs/testing.md` §6.7, `docs/planning/contracts.md` §5.1).
 *
 * The suite drives the real app shell and Ketcher editor on the Vite dev server
 * with only the documented boundary mocked: Tauri IPC/fs (including the
 * in-memory `<appDataDir>/search-cache.json`) and loopback `/v2/*` sidecar
 * routes. No fixture contacts PubChem, a real sidecar, a model or the network.
 */
import type { Page } from "@playwright/test";

import { editorAtomCount, expect, gotoApp, openEditor, test } from "./support/fixtures";
import {
  SEARCH_ASPIRIN,
  SEARCH_CACHE_RECENT_ENTRY,
  readSearchCache,
  readSearchNotice,
  resetSearchNoticeStorage,
  seedSearchCache,
  seedSearchNoticeSeen,
  searchCacheDocumentFixture,
  searchDialog,
  searchQueryInput,
  searchToolbarButton,
  type SearchCacheDocument,
} from "./support/search";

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

/** Result cards inside the Search dialog's list. */
function resultCards(page: Page) {
  return searchDialog(page).getByRole("list", { name: "Search results" }).getByRole("listitem");
}

/** The result card whose text contains the molecule name. */
function resultCard(page: Page, name: string) {
  return resultCards(page).filter({ hasText: name });
}

/** The app's in-app error dialog (identified by its Close action). */
function errorDialog(page: Page) {
  return page
    .getByRole("dialog")
    .filter({ has: page.getByRole("button", { name: "Close", exact: true }) });
}

/** Records native browser dialogs/alerts while dismissing them. */
function trackNativeDialogs(page: Page): string[] {
  const messages: string[] = [];
  page.on("dialog", (dialog) => {
    messages.push(dialog.message());
    void dialog.dismiss();
  });
  return messages;
}

/** Reads the current rendered atom coordinates of the first atom. */
async function firstAtomPosition(page: Page): Promise<{ x: number; y: number } | null> {
  return page.evaluate(() => {
    const state = (
      globalThis as unknown as {
        currentState?: {
          editor?: {
            struct?: () => {
              atoms?: { values?: () => Iterable<{ pp?: { x: number; y: number } }> };
            };
          };
        };
      }
    ).currentState;
    const atoms = state?.editor?.struct?.()?.atoms?.values?.();
    if (!atoms) return null;
    const first = atoms[Symbol.iterator]().next().value;
    return first?.pp ? { x: first.pp.x, y: first.pp.y } : null;
  });
}

/** Reads the current editor selection atom/bond counts. */
async function editorSelectionCounts(page: Page): Promise<{ atoms: number; bonds: number }> {
  return page.evaluate(() => {
    const state = (
      globalThis as unknown as {
        currentState?: {
          editor?: {
            selection?: () => { atoms?: number[]; bonds?: number[] } | null;
          };
        };
      }
    ).currentState;
    const selection = state?.editor?.selection?.();
    return {
      atoms: selection?.atoms?.length ?? 0,
      bonds: selection?.bonds?.length ?? 0,
    };
  });
}

/** Draws one bond on the canvas so the editor is proven interactive. */
async function drawBond(page: Page): Promise<void> {
  await page.locator('[data-testid="bonds"]:visible').click();
  const canvas = page.locator('[data-testid="canvas"]:visible');
  const box = await canvas.boundingBox();
  if (!box) throw new Error("the Ketcher canvas has no bounding box");
  await page.mouse.click(box.x + 240, box.y + 260);
  await page.mouse.click(box.x + 310, box.y + 260);
}

test.describe("search dialog entry, disclosure and first-use notice", () => {
  test("the toolbar Search button opens the dialog with disclosure, a non-blocking first-use notice and Escape/Close", async ({
    page,
    sidecar,
  }) => {
    const nativeDialogs = trackNativeDialogs(page);
    await resetSearchNoticeStorage(page);
    await gotoApp(page);
    await openEditor(page, sidecar);

    const button = searchToolbarButton(page);
    await expect(button).toBeVisible();
    await button.click();

    const dialog = searchDialog(page);
    await expect(dialog).toBeVisible();
    const input = searchQueryInput(page);
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();

    const disclosure = dialog.getByText(/Searches check the local library first/);
    await expect(disclosure).toBeVisible();
    await expect(disclosure).toContainText(
      "Only your trimmed query text is sent to PubChem when no local match exists",
    );
    await expect(disclosure).toContainText(
      "documents, images, logs and secrets never leave this app",
    );

    const noticeTitle = dialog.getByText("Online search sends only your query", { exact: true });
    await expect(noticeTitle).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Dismiss" })).toBeVisible();

    // While the dialog is open, document shortcuts are skipped.
    await page.keyboard.press("Control+n");
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(dialog).toBeVisible();

    // The notice never blocks typing or local lookup.
    await input.fill("boc");
    const localCard = resultCard(page, "Boc");
    await expect(localCard).toBeVisible();
    await expect(localCard).toContainText("Local library");
    await expect(noticeTitle).toBeVisible();

    await dialog.getByRole("button", { name: "Dismiss" }).click();
    await expect(noticeTitle).toBeHidden();
    await expect(disclosure).toBeVisible();
    await expect.poll(() => readSearchNotice(page)).toBe("seen");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator(".Ketcher-root")).toBeVisible();

    await searchToolbarButton(page).click();
    await expect(dialog).toBeVisible();
    await expect(noticeTitle).toBeHidden();
    await expect(disclosure).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();

    expect(nativeDialogs).toEqual([]);
  });

  test("the Search entry point is in the editor toolbar, not the File menu or backstage rail", async ({
    page,
    sidecar,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);

    await expect(searchToolbarButton(page)).toHaveCount(1);
    await page.getByRole("button", { name: "File", exact: true }).click();
    await expect(page.getByRole("menuitem").filter({ hasText: /^Search/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Backstage" }).click();
    const backstage = page.getByRole("dialog", { name: /Zuro/ });
    await expect(
      backstage.getByRole("navigation", { name: "Backstage sections" }).getByRole("button", {
        name: "Search",
      }),
    ).toHaveCount(0);
  });
});

test.describe("local-first search and result cards", () => {
  test("a local library match wins before cache or PubChem and shows preview, name and source", async ({
    page,
    sidecar,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.failRoute("search/pubchem", { abort: true });
    sidecar.clearRequests();

    await searchToolbarButton(page).click();
    await searchQueryInput(page).fill("acetic acid");

    const card = resultCard(page, "acetic acid").first();
    await expect(card).toBeVisible();
    await expect(card).toContainText("Local library");
    await expect(card.locator("img")).toBeVisible();
    await expect(card.getByRole("button", { name: "Place", exact: true })).toBeVisible();
    await expect(card.getByRole("button", { name: "Star", exact: true })).toHaveCount(0);
    expect(
      sidecar.requests().filter((request) => request.path === "/v2/search/pubchem"),
    ).toHaveLength(0);

    await searchQueryInput(page).fill("ethanol");
    const aliasCard = resultCard(page, "ethyl alcohol").first();
    await expect(aliasCard).toBeVisible();
    await expect(aliasCard).toContainText("Local library");
    expect(
      sidecar.requests().filter((request) => request.path === "/v2/search/pubchem"),
    ).toHaveLength(0);
  });

  test("a cached match is checked before PubChem and serves as Cached PubChem offline", async ({
    page,
    sidecar,
    tauri,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await seedSearchCache(tauri, searchCacheDocumentFixture());
    await openEditor(page, sidecar);
    sidecar.failRoute("search/pubchem", { abort: true });
    sidecar.clearRequests();

    await searchToolbarButton(page).click();
    await searchQueryInput(page).fill("caffeine");

    const card = resultCard(page, "Caffeine");
    await expect(card).toBeVisible();
    await expect(card).toContainText("Cached PubChem");
    await expect(card).toContainText("C8H10N4O2");
    await expect(card).toContainText("194.19");
    await expect(card.getByRole("button", { name: "Unstar", exact: true })).toBeVisible();
    await expect(card.locator("img")).toBeVisible();
    expect(
      sidecar.requests().filter((request) => request.path === "/v2/search/pubchem"),
    ).toHaveLength(0);
  });

  test("online fallback sends only the trimmed query and shows preview, name, source and metadata", async ({
    page,
    sidecar,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.clearRequests();

    await searchToolbarButton(page).click();
    await searchQueryInput(page).fill("  aspirin  ");

    const card = resultCard(page, "Aspirin");
    await expect(card).toBeVisible();
    await expect(card).toContainText("PubChem");
    await expect(card).toContainText("C9H8O4");
    await expect(card).toContainText("180.16");
    await expect(card).toContainText("2-acetyloxybenzoic acid");
    await expect(card.locator("img")).toBeVisible();
    await expect(card.getByRole("button", { name: "Star", exact: true })).toBeVisible();

    const searchRequests = sidecar
      .requests()
      .filter((request) => request.method === "POST" && request.path === "/v2/search/pubchem");
    expect(searchRequests).toHaveLength(1);
    expect(searchRequests[0]?.body).toBe(JSON.stringify({ query: "aspirin" }));
  });

  test("a preview failure keeps the result usable with a deterministic placeholder", async ({
    page,
    sidecar,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.failRoute("indigo/render", { abort: true });

    await searchToolbarButton(page).click();
    await searchQueryInput(page).fill("aspirin");

    const card = resultCard(page, "Aspirin");
    await expect(card).toBeVisible();
    await expect(card).toContainText("PubChem");
    await expect(card.getByText("No preview", { exact: true })).toBeVisible();
    await expect(card.getByRole("button", { name: "Place", exact: true })).toBeEnabled();
  });
});

test.describe("search cache controls and errors", () => {
  test("Star, Unstar and Clear cache update the app-data search-cache.json without remote calls", async ({
    page,
    sidecar,
    tauri,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await seedSearchCache(tauri, searchCacheDocumentFixture());
    await openEditor(page, sidecar);
    sidecar.failRoute("search/pubchem", { abort: true });
    sidecar.clearRequests();

    await searchToolbarButton(page).click();
    const input = searchQueryInput(page);

    await input.fill("caffeine");
    const caffeine = resultCard(page, "Caffeine");
    await expect(caffeine).toBeVisible();
    await expect(caffeine).toContainText("Cached PubChem");
    await caffeine.getByRole("button", { name: "Unstar", exact: true }).click();
    await expect(caffeine.getByRole("button", { name: "Star", exact: true })).toBeVisible();
    await expect.poll(async () => (await readSearchCache(tauri))?.starred.length ?? -1).toBe(0);

    await input.fill("aspirin");
    const aspirin = resultCard(page, "Aspirin");
    await expect(aspirin).toBeVisible();
    await expect(aspirin).toContainText("Cached PubChem");
    await aspirin.getByRole("button", { name: "Star", exact: true }).click();
    await expect(aspirin.getByRole("button", { name: "Unstar", exact: true })).toBeVisible();
    await expect
      .poll(async () => (await readSearchCache(tauri))?.starred[0]?.id ?? null)
      .toBe(SEARCH_CACHE_RECENT_ENTRY.id);
    const starredCache = await readSearchCache(tauri);
    expect(starredCache?.recent[0]?.id).toBe(SEARCH_CACHE_RECENT_ENTRY.id);
    expect(starredCache?.starred[0]?.id).toBe(SEARCH_CACHE_RECENT_ENTRY.id);

    await searchDialog(page).getByRole("button", { name: "Clear cache", exact: true }).click();
    await expect(resultCards(page)).toHaveCount(0);
    await expect
      .poll(async () => {
        const cache = await readSearchCache(tauri);
        return cache === null
          ? null
          : { recent: cache.recent.length, starred: cache.starred.length };
      })
      .toEqual({ recent: 0, starred: 0 });
    const cleared = (await readSearchCache(tauri)) as SearchCacheDocument;
    expect(cleared.schema_version).toBe(1);
    expect(cleared.recent).toEqual([]);
    expect(cleared.starred).toEqual([]);
    expect(cleared.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(
      sidecar.requests().filter((request) => request.path === "/v2/search/pubchem"),
    ).toHaveLength(0);
  });

  const failureCases = [
    {
      name: "timeout",
      setup: (sidecar: Parameters<typeof openEditor>[1]) =>
        sidecar.setSearch({ outcome: "timeout" }),
      copy: "The PubChem search timed out. Try again.",
    },
    {
      name: "rate limit",
      setup: (sidecar: Parameters<typeof openEditor>[1]) =>
        sidecar.setSearch({ outcome: "rate_limited", retryAfterSeconds: 7 }),
      copy: "Too many searches at once. Wait a moment and try again. Try again in 7 s.",
    },
    {
      name: "offline/unavailable",
      setup: (sidecar: Parameters<typeof openEditor>[1]) =>
        sidecar.setSearch({ outcome: "unavailable" }),
      copy: "PubChem is unreachable. Check your network connection and try again.",
    },
    {
      name: "upstream error",
      setup: (sidecar: Parameters<typeof openEditor>[1]) =>
        sidecar.setSearch({ outcome: "upstream_error" }),
      copy: "PubChem returned an unexpected response. Try again.",
    },
  ] as const;

  for (const scenario of failureCases) {
    test(`${scenario.name} shows a non-blocking in-dialog alert while local search stays usable`, async ({
      page,
      sidecar,
    }) => {
      const nativeDialogs = trackNativeDialogs(page);
      await seedSearchNoticeSeen(page);
      await gotoApp(page);
      await openEditor(page, sidecar);
      scenario.setup(sidecar);

      await searchToolbarButton(page).click();
      const dialog = searchDialog(page);
      const input = searchQueryInput(page);
      await input.fill("unmatched molecule");

      const alert = dialog.getByRole("alert");
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(scenario.copy);
      const text = await dialog.innerText();
      expect(text).not.toContain('"error"');
      expect(text).not.toContain('"code"');
      expect(text).not.toContain('"retry_after_seconds"');
      await expect(input).toBeEnabled();
      await expect(dialog.getByText(/Searches check the local library first/)).toBeVisible();

      await input.fill("acetic acid");
      const local = resultCard(page, "acetic acid").first();
      await expect(local).toBeVisible();
      await expect(local).toContainText("Local library");
      await expect(alert).toBeHidden();

      await input.fill("unmatched again");
      await expect(dialog.getByRole("alert")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(page.locator(".Ketcher-root")).toBeVisible();
      expect(nativeDialogs).toEqual([]);
    });
  }

  test("a slow source keeps the dialog non-blocking and the editor usable after closing", async ({
    page,
    sidecar,
  }) => {
    const nativeDialogs = trackNativeDialogs(page);
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.failRoute("search/pubchem", { delayMs: 500, abort: true });
    sidecar.clearRequests();
    const failedRequest = page.waitForEvent("requestfailed", (request) =>
      request.url().includes("/v2/search/pubchem"),
    );

    await searchToolbarButton(page).click();
    const dialog = searchDialog(page);
    const input = searchQueryInput(page);
    await input.fill("slow query");

    await expect(dialog.getByRole("status")).toContainText("Searching");
    await expect(input).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await drawBond(page);
    await expect.poll(() => editorAtomCount(page)).toBeGreaterThan(0);
    await failedRequest;
    await expect(activeTab(page)).toHaveAttribute("aria-label", /, unsaved changes$/);
    expect(nativeDialogs).toEqual([]);
  });
});

test.describe("search result placement on the current canvas", () => {
  test("choosing a PubChem result closes the dialog, arms click-to-place and the placed molecule is editable, movable, undoable and redoable", async ({
    page,
    sidecar,
    tauri,
  }) => {
    const nativeDialogs = trackNativeDialogs(page);
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.clearRequests();

    await expect(documentTabs(page)).toHaveCount(1);
    await expect(activeTab(page)).toHaveAttribute("aria-label", "Untitled, Name source: Untitled");

    await searchToolbarButton(page).click();
    await searchQueryInput(page).fill("aspirin");
    const card = resultCard(page, "Aspirin");
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Place", exact: true }).click();

    await expect(searchDialog(page)).toBeHidden();
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(activeTab(page)).toHaveAttribute("aria-label", "Untitled, Name source: Untitled");
    expect(await editorAtomCount(page)).toBe(0);

    const convertRequests = sidecar
      .requests()
      .filter((request) => request.method === "POST" && request.path === "/v2/indigo/convert");
    expect(convertRequests.length).toBeGreaterThanOrEqual(1);
    expect(JSON.parse(String(convertRequests[0]?.body ?? ""))).toEqual({
      struct: SEARCH_ASPIRIN.smiles,
      output_format: "chemical/x-indigo-ket",
    });

    const canvas = page.locator('[data-testid="canvas"]:visible');
    const box = await canvas.boundingBox();
    if (!box) throw new Error("the Ketcher canvas has no bounding box");
    await page.mouse.click(box.x + 360, box.y + 280);

    await expect.poll(() => editorAtomCount(page)).toBe(13);
    await expect(activeTab(page)).toHaveAttribute("aria-label", /, unsaved changes$/);
    await expect(documentTabs(page)).toHaveCount(1);
    await expect
      .poll(async () => (await readSearchCache(tauri))?.recent[0]?.id ?? null)
      .toBe(SEARCH_ASPIRIN.id);
    const cached = await readSearchCache(tauri);
    expect(cached?.recent[0]?.aliases).toContain("aspirin");

    // Cancel the remaining armed tool, then prove the placed structure selects,
    // moves, edits and undoes/redoes as normal drawn content.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+a");
    await expect.poll(() => editorSelectionCounts(page)).toEqual({ atoms: 13, bonds: 13 });

    const beforeMove = await firstAtomPosition(page);
    expect(beforeMove).not.toBeNull();
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(async () => (await firstAtomPosition(page))?.x ?? beforeMove?.x ?? 0)
      .toBeGreaterThan(beforeMove?.x ?? 0);

    await page.keyboard.press("Delete");
    await expect.poll(() => editorAtomCount(page)).toBe(0);
    await page.keyboard.press("Control+z");
    await expect.poll(() => editorAtomCount(page)).toBe(13);
    await page.locator('[data-testid="redo"]:visible').click();
    await expect.poll(() => editorAtomCount(page)).toBe(0);
    await page.keyboard.press("Control+z");
    await expect.poll(() => editorAtomCount(page)).toBe(13);

    expect(nativeDialogs).toEqual([]);
  });

  test("choosing a local library result arms its KET without Indigo conversion", async ({
    page,
    sidecar,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);
    sidecar.clearRequests();

    await searchToolbarButton(page).click();
    await searchQueryInput(page).fill("acetic acid");
    const card = resultCard(page, "acetic acid").first();
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Place", exact: true }).click();
    await expect(searchDialog(page)).toBeHidden();
    expect(
      sidecar.requests().filter((request) => request.path === "/v2/indigo/convert"),
    ).toHaveLength(0);

    const canvas = page.locator('[data-testid="canvas"]:visible');
    const box = await canvas.boundingBox();
    if (!box) throw new Error("the Ketcher canvas has no bounding box");
    await page.mouse.click(box.x + 360, box.y + 280);
    await expect.poll(() => editorAtomCount(page)).toBe(4);
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(activeTab(page)).toHaveAttribute("aria-label", /, unsaved changes$/);
  });

  test("Escape and opening the backstage cancel an armed result tool without changing the document", async ({
    page,
    sidecar,
  }) => {
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);

    await searchToolbarButton(page).click();
    await searchQueryInput(page).fill("acetic acid");
    await resultCard(page, "acetic acid")
      .first()
      .getByRole("button", { name: "Place", exact: true })
      .click();
    await expect(searchDialog(page)).toBeHidden();
    await page.keyboard.press("Escape");

    const canvas = page.locator('[data-testid="canvas"]:visible');
    const box = await canvas.boundingBox();
    if (!box) throw new Error("the Ketcher canvas has no bounding box");
    await page.mouse.click(box.x + 360, box.y + 280);
    expect(await editorAtomCount(page)).toBe(0);
    await expect(activeTab(page)).toHaveAttribute("aria-label", "Untitled, Name source: Untitled");

    await searchToolbarButton(page).click();
    await searchQueryInput(page).fill("acetic acid");
    await resultCard(page, "acetic acid")
      .first()
      .getByRole("button", { name: "Place", exact: true })
      .click();
    await expect(searchDialog(page)).toBeHidden();
    await page.getByRole("button", { name: "Backstage" }).click();
    const backstage = page.getByRole("dialog", { name: /Zuro/ });
    await expect(backstage).toBeVisible();
    await backstage.getByRole("button", { name: "Back to editor", exact: true }).click();
    await expect(backstage).toBeHidden();
    await page.mouse.click(box.x + 360, box.y + 280);
    expect(await editorAtomCount(page)).toBe(0);
    await expect(activeTab(page)).toHaveAttribute("aria-label", "Untitled, Name source: Untitled");

    await searchToolbarButton(page).click();
    await searchQueryInput(page).fill("acetic acid");
    await resultCard(page, "acetic acid")
      .first()
      .getByRole("button", { name: "Place", exact: true })
      .click();
    await expect(searchDialog(page)).toBeHidden();
    await searchToolbarButton(page).click();
    await expect(searchDialog(page)).toBeVisible();
    await searchDialog(page).getByRole("button", { name: "Close", exact: true }).click();
    await expect(searchDialog(page)).toBeHidden();
    await page.mouse.click(box.x + 360, box.y + 280);
    expect(await editorAtomCount(page)).toBe(0);
    await expect(activeTab(page)).toHaveAttribute("aria-label", "Untitled, Name source: Untitled");
  });

  test("a placement conversion failure shows the in-app error and leaves the document unchanged", async ({
    page,
    sidecar,
    tauri,
  }) => {
    const nativeDialogs = trackNativeDialogs(page);
    await seedSearchNoticeSeen(page);
    await gotoApp(page);
    await openEditor(page, sidecar);

    await searchToolbarButton(page).click();
    await searchQueryInput(page).fill("aspirin");
    const card = resultCard(page, "Aspirin");
    await expect(card).toBeVisible();
    sidecar.failRoute("indigo/convert", { abort: true });
    await card.getByRole("button", { name: "Place", exact: true }).click();

    await expect(searchDialog(page)).toBeHidden();
    const error = errorDialog(page);
    await expect(error).toBeVisible();
    await expect(error).toHaveAccessibleName("Error");
    await expect(error).toContainText("Could not place Aspirin");
    const errorText = await error.innerText();
    expect(errorText).not.toContain('"error"');
    expect(errorText).not.toContain(SEARCH_ASPIRIN.smiles);
    await error.getByRole("button", { name: "Close", exact: true }).click();
    await expect(error).toBeHidden();

    expect(await editorAtomCount(page)).toBe(0);
    await expect(documentTabs(page)).toHaveCount(1);
    await expect(activeTab(page)).toHaveAttribute("aria-label", "Untitled, Name source: Untitled");
    expect(await readSearchCache(tauri)).toBeNull();
    expect(nativeDialogs).toEqual([]);
  });
});
