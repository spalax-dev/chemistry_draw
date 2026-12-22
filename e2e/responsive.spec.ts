/**
 * Playwright viewport-matrix specs for the responsive layout contract (US-006,
 * ADR 0021, `docs/planning/contracts.md` §5.3 and `docs/testing.md` §6.9).
 *
 * This spec runs once per reference viewport through the
 * `viewport-<width>x<height>` projects in `playwright.config.ts` (`360×640`,
 * `640×360`, `768×1024`, `900×600`, `1280×800`, `1920×1080`) and is ignored by
 * the default `chromium` project so existing `1280×800` specs are not
 * multiplied. Each project controls viewport size, orientation and
 * touch/coarse-pointer emulation deterministically through
 * `e2e/support/responsive.ts`; no test depends on device hardware, a real OS
 * keyboard, a notch or the network.
 *
 * Coverage per reference viewport:
 * - no page-level horizontal overflow, mobile viewport meta and safe-area
 *   readiness, and the expected coarse/fine pointer report;
 * - backstage single pane + compact section nav below desktop versus the
 *   desktop rail + pane, all four sections reachable, template grid column
 *   counts (1 / 2 / 4), and the recent structures stacked cards versus table
 *   with every value and action;
 * - the editor canvas keeps a usable area, the tab strip scrolls horizontally
 *   with compact labels and the active tab visible with many tabs open, and
 *   Ketcher toolbar + File menu controls stay reachable inside the viewport;
 * - Models and Search dialogs go near-full-screen with a scrollable body and
 *   sticky actions below desktop/short viewports (centered panels on desktop),
 *   keeping focus, Escape and actions working;
 * - `(pointer: coarse)` controls measure at least `44×44` CSS pixels with
 *   16px form text, while fine-pointer viewports keep the desktop density;
 * - orientation/resize preserves the mounted editor, open tab, canvas atoms,
 *   dialog and input value while the layout tier reflows.
 *
 * The real OS soft keyboard, physical notches and Tauri WebView behavior stay
 * manual checks in `docs/harness/manual-checklist.md`.
 */
import type { Locator, Page, TestInfo } from "@playwright/test";

import {
  ETHANOL_KET,
  ETHANOL_KET_PATH,
  ETHANOL_MOLFILE,
  ETHANOL_MOLFILE_PATH,
} from "./support/documents";
import {
  editorAtomCount,
  expect,
  gotoApp,
  openEditor,
  test,
  waitForEditorReady,
} from "./support/fixtures";
import {
  assertMobileViewportContract,
  assertNoHorizontalOverflow,
  assertTouchTargetsAtLeast44,
  classifyViewportWidth,
  referenceViewport,
  RESPONSIVE_MOBILE_INPUT_MIN_FONT_PX,
  RESPONSIVE_TOUCH_TARGET_MIN_PX,
  responsiveLayoutExpectation,
  type ResponsiveLayoutExpectation,
  type ResponsiveViewportFixture,
} from "./support/responsive";
import {
  seedSearchNoticeSeen,
  searchDialog,
  searchQueryInput,
  searchResultFixture,
} from "./support/search";

/** Resolves the active matrix fixture from the Playwright project name. */
function currentFixture(testInfo: TestInfo): ResponsiveViewportFixture {
  const id = testInfo.project.name.replace(/^viewport-/, "");
  const viewport = referenceViewport(id);
  return { ...viewport, layout: responsiveLayoutExpectation(viewport) };
}

/** The backstage dialog root. */
function backstage(page: Page): Locator {
  return page.getByRole("dialog", { name: /Zuro/ });
}

/** The ordered backstage section navigation. */
function backstageRail(page: Page): Locator {
  return backstage(page).getByRole("navigation", { name: "Backstage sections" });
}

/** The four sampled template cards in the Welcome pane. */
function templateCards(page: Page): Locator {
  return backstage(page)
    .locator("main button")
    .filter({ hasText: /Functional group|Salt or solvent/i });
}

/** The template grid element. */
function templateGrid(page: Page): Locator {
  return backstage(page).locator(".zuro-template-grid");
}

/** The Recent structures table. */
function recentTable(page: Page): Locator {
  return backstage(page).getByRole("table", { name: "Recent structures" });
}

/** The document tabs inside the app tab strip (excludes Ketcher's library tabs). */
function documentTabs(page: Page): Locator {
  return page.getByRole("tablist", { name: "Documents" }).getByRole("tab");
}

/** The active document tab. */
function activeTab(page: Page): Locator {
  return page
    .getByRole("tablist", { name: "Documents" })
    .locator('[role="tab"][aria-selected="true"]');
}

/** The app-owned Models dialog. */
function modelsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Models" });
}

/**
 * Opens the Search dialog from Ketcher's top toolbar.
 *
 * Below the container width where Ketcher 3.21 collapses the custom buttons,
 * only Save stays in the toolbar and New/Export/Models/Search live behind the
 * toolbar's own dropdown triangle. The helper opens that dropdown when needed
 * and fails if the Search control is neither direct nor reachable in it.
 */
async function openSearch(page: Page): Promise<void> {
  const direct = page.locator('.Ketcher-root button:has(img[alt="Search"])');
  if ((await direct.count()) === 0) {
    const save = page.locator('.Ketcher-root button:has(img[alt="Save"])');
    await save.scrollIntoViewIfNeeded();
    await save.locator("xpath=following-sibling::button[1]").click();
    const entry = page.locator('[data-testid="selection-toolbar"] button:has(img[alt="Search"])');
    await expect(entry).toBeVisible();
    await entry.click();
    return;
  }
  await direct.scrollIntoViewIfNeeded();
  await direct.click();
}

/** Seeds the recent list before the app bundle runs. */
async function seedRecent(page: Page, paths: string[]): Promise<void> {
  await page.addInitScript((entries) => {
    localStorage.setItem("zuro.recent", JSON.stringify(entries));
  }, paths);
}

/** Waits for the app shell to render and the mocked editor to finish startup. */
async function ready(page: Page, sidecar: Parameters<typeof waitForEditorReady>[1]): Promise<void> {
  await gotoApp(page);
  await waitForEditorReady(page, sidecar);
}

/**
 * Clicks the label side of a tab rather than its center.
 *
 * Under `(pointer: coarse)` the close control is a 44px target that can cover
 * the center of a short tab; clicking the left part activates the tab without
 * hitting its close button.
 */
async function clickTabLabel(tab: Locator): Promise<void> {
  await tab.scrollIntoViewIfNeeded();
  const box = await tab.boundingBox();
  const x = Math.min(10, Math.max(4, (box?.width ?? 40) / 4));
  const y = Math.min(12, Math.max(6, (box?.height ?? 40) / 2));
  await tab.click({ position: { x, y } });
}

/** Asserts the backstage reflow matches single-pane or rail+pane expectation. */
async function assertBackstageLayout(
  page: Page,
  layout: ResponsiveLayoutExpectation,
): Promise<void> {
  const state = await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(".zuro-backstage-body");
    const rail = document.querySelector<HTMLElement>(".zuro-backstage-rail");
    const railList = document.querySelector<HTMLElement>(".zuro-backstage-rail-list");
    const content = document.querySelector<HTMLElement>(".zuro-backstage-content");
    const nav = document.querySelector<HTMLElement>(
      '.zuro-backstage nav[aria-label="Backstage sections"]',
    );
    if (!body || !rail || !railList || !content || !nav) return null;
    const bodyStyle = window.getComputedStyle(body);
    const railStyle = window.getComputedStyle(rail);
    const railListStyle = window.getComputedStyle(railList);
    const railBox = rail.getBoundingClientRect();
    const contentBox = content.getBoundingClientRect();
    const buttons = Array.from(nav.querySelectorAll<HTMLElement>("button"));
    const visibleButtons = buttons.filter((button) => {
      const box = button.getBoundingClientRect();
      const style = window.getComputedStyle(button);
      return (
        box.width > 0 && box.height > 0 && style.display !== "none" && style.visibility !== "hidden"
      );
    });
    return {
      bodyDirection: bodyStyle.flexDirection,
      railDirection: railStyle.flexDirection,
      railListDirection: railListStyle.flexDirection,
      railListOverflowX: railListStyle.overflowX,
      railWidth: railBox.width,
      railBottom: railBox.bottom,
      contentLeft: contentBox.left,
      contentTop: contentBox.top,
      contentWidth: contentBox.width,
      viewportWidth: window.innerWidth,
      navButtonCount: buttons.length,
      visibleNavButtonCount: visibleButtons.length,
    };
  });
  expect(state, "backstage layout elements").not.toBeNull();
  if (!state) return;

  expect(state.navButtonCount).toBe(5);
  expect(state.visibleNavButtonCount).toBe(5);

  if (layout.backstage === "single-pane") {
    expect(state.bodyDirection).toBe("column");
    expect(state.railDirection).toBe("row");
    expect(state.railListDirection).toBe("row");
    expect(state.railListOverflowX).toBe("auto");
    // The rail becomes a full-width compact selector above the single pane.
    expect(state.railWidth).toBeGreaterThanOrEqual(state.viewportWidth - 2);
    expect(state.contentTop).toBeGreaterThanOrEqual(state.railBottom - 1);
    expect(state.contentWidth).toBeGreaterThanOrEqual(state.viewportWidth - 2);
  } else {
    expect(state.bodyDirection).toBe("row");
    expect(state.railDirection).toBe("column");
    expect(Math.round(state.railWidth)).toBe(260);
    expect(state.contentLeft).toBeGreaterThanOrEqual(259);
    expect(state.contentTop).toBeLessThan(state.railBottom);
  }
}

/** Asserts the dialog panel reflow, scrollable body and sticky actions. */
async function assertDialogLayout(
  page: Page,
  dialog: Locator,
  layout: ResponsiveLayoutExpectation,
  centeredWidth: number,
): Promise<void> {
  const panel = dialog;
  await expect(panel).toBeVisible();
  const state = await page.evaluate(
    ([panelSelector, bodySelector, actionsSelector]) => {
      const panelElement = document.querySelector<HTMLElement>(panelSelector);
      const bodyElement = document.querySelector<HTMLElement>(bodySelector);
      const actionsElement = document.querySelector<HTMLElement>(actionsSelector);
      const overlayElement = document.querySelector<HTMLElement>(".zuro-dialog-overlay");
      if (!panelElement || !bodyElement || !actionsElement || !overlayElement) return null;
      const panelBox = panelElement.getBoundingClientRect();
      const bodyStyle = window.getComputedStyle(bodyElement);
      const actionsStyle = window.getComputedStyle(actionsElement);
      const overlayStyle = window.getComputedStyle(overlayElement);
      return {
        panel: {
          left: panelBox.left,
          right: panelBox.right,
          top: panelBox.top,
          bottom: panelBox.bottom,
          width: panelBox.width,
          height: panelBox.height,
        },
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        overlayAlign: overlayStyle.alignItems,
        bodyOverflowY: bodyStyle.overflowY,
        bodyScrollHeight: bodyElement.scrollHeight,
        bodyClientHeight: bodyElement.clientHeight,
        actionsPosition: actionsStyle.position,
      };
    },
    [".zuro-dialog-panel", ".zuro-dialog-body", ".zuro-dialog-actions"],
  );
  expect(state, "dialog layout elements").not.toBeNull();
  if (!state) return;

  expect(state.bodyOverflowY).toBe("auto");
  expect(state.panel.top).toBeGreaterThanOrEqual(-1);
  expect(state.panel.bottom).toBeLessThanOrEqual(state.viewportHeight + 1);

  if (layout.dialogs === "near-full-screen") {
    expect(state.overlayAlign).toBe("stretch");
    expect(state.panel.width).toBeGreaterThanOrEqual(state.viewportWidth - 20);
    expect(state.panel.right).toBeLessThanOrEqual(state.viewportWidth + 1);
    expect(state.panel.left).toBeGreaterThanOrEqual(-1);
    expect(state.panel.bottom).toBeGreaterThanOrEqual(state.viewportHeight - 16);
    expect(state.actionsPosition).toBe("sticky");
  } else {
    expect(Math.round(state.panel.width)).toBe(centeredWidth);
    const expectedLeft = (state.viewportWidth - centeredWidth) / 2;
    expect(Math.abs(state.panel.left - expectedLeft)).toBeLessThanOrEqual(2);
    expect(state.panel.top).toBeGreaterThan(0);
    expect(state.panel.bottom).toBeLessThan(state.viewportHeight);
    expect(state.actionsPosition).toBe("static");
  }
}

test.describe("responsive viewport matrix", () => {
  test.use({
    tauriOptions: {
      files: {
        [ETHANOL_KET_PATH]: ETHANOL_KET,
        [ETHANOL_MOLFILE_PATH]: ETHANOL_MOLFILE,
      },
      mtimeMs: Date.UTC(2020, 0, 2, 3, 4, 5),
    },
  });

  test("shell, backstage, template grid and recent table reflow without page overflow", async ({
    page,
    sidecar,
  }, testInfo) => {
    const fixture = currentFixture(testInfo);
    await seedRecent(page, [ETHANOL_KET_PATH]);
    await ready(page, sidecar);

    // Mobile viewport meta, safe-area insets, pointer report and viewport size.
    const report = await assertMobileViewportContract(page);
    expect(report.viewportWidth).toBe(fixture.width);
    expect(report.viewportHeight).toBe(fixture.height);
    expect(report.viewportMeta).toBe("width=device-width, initial-scale=1.0, viewport-fit=cover");
    expect(report.visualViewportSupported).toBe(true);
    expect(report.coarsePointer).toBe(fixture.pointer === "coarse");
    if (fixture.pointer === "coarse") {
      expect(report.touchPoints).toBeGreaterThanOrEqual(1);
    } else {
      expect(report.touchPoints).toBe(0);
    }
    await assertNoHorizontalOverflow(page, `backstage at ${fixture.id}`);

    const root = backstage(page);
    await assertBackstageLayout(page, fixture.layout);

    // All four sections are reachable through the compact nav or rail.
    const rail = backstageRail(page);
    await expect(rail.getByRole("button")).toHaveCount(5);
    for (const [section, heading] of [
      ["Open", "Open"],
      ["Models", "Models"],
      ["About", "About"],
      ["Welcome", "Welcome"],
    ] as const) {
      await rail.getByRole("button", { name: section, exact: true }).click();
      await expect(root.getByRole("heading", { name: heading, level: 2 })).toBeVisible();
      await assertNoHorizontalOverflow(page, `${section} pane at ${fixture.id}`);
    }

    // Welcome template grid column count and no nested horizontal scroll.
    await expect(templateCards(page)).toHaveCount(4);
    const grid = templateGrid(page);
    const gridState = await grid.evaluate((element) => {
      const style = window.getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return {
        columns: style.gridTemplateColumns.split(/\s+/).filter(Boolean).length,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        width: box.width,
      };
    });
    const expectedColumns =
      fixture.layout.templateGrid === "single-column"
        ? 1
        : fixture.layout.templateGrid === "reduced-columns"
          ? 2
          : 4;
    expect(gridState.columns).toBe(expectedColumns);
    expect(gridState.scrollWidth).toBeLessThanOrEqual(gridState.clientWidth + 1);
    await expect(templateCards(page).first()).toBeVisible();

    // Recent structures: stacked cards below desktop, table on desktop/wide.
    const table = recentTable(page);
    await expect(table).toContainText("ethanol");
    await expect(table).toContainText("KET");
    await expect(table).toContainText(`${ETHANOL_KET.length} B`);
    await expect(table).toContainText("Valid");
    await expect(table).toContainText("Jan 2, 2020");
    await expect(root.getByRole("button", { name: "Open ethanol" })).toBeVisible();
    const tableState = await page.evaluate(() => {
      const tableElement = document.querySelector<HTMLElement>(".zuro-recent-table");
      const head = document.querySelector<HTMLElement>(".zuro-recent-table thead");
      const row = document.querySelector<HTMLElement>(".zuro-recent-row");
      const cell = document.querySelector<HTMLElement>(".zuro-recent-cell");
      if (!tableElement || !head || !row || !cell) return null;
      return {
        tableDisplay: window.getComputedStyle(tableElement).display,
        headDisplay: window.getComputedStyle(head).display,
        rowDisplay: window.getComputedStyle(row).display,
        cellDisplay: window.getComputedStyle(cell).display,
        tableScrollWidth: tableElement.scrollWidth,
        tableClientWidth: tableElement.clientWidth,
      };
    });
    expect(tableState, "recent table styles").not.toBeNull();
    if (!tableState) return;
    expect(tableState.tableScrollWidth).toBeLessThanOrEqual(tableState.tableClientWidth + 1);
    if (fixture.layout.recentTable === "stacked") {
      expect(tableState.tableDisplay).toBe("block");
      expect(tableState.headDisplay).toBe("none");
      expect(tableState.rowDisplay).toBe("block");
      expect(tableState.cellDisplay).toBe("flex");
    } else {
      expect(tableState.tableDisplay).toBe("table");
      expect(tableState.headDisplay).not.toBe("none");
      expect(tableState.rowDisplay).toBe("table-row");
    }
    await assertNoHorizontalOverflow(page, `welcome with recent at ${fixture.id}`);

    // The Open pane keeps every value and adds the Remove action in cards too.
    await rail.getByRole("button", { name: "Open", exact: true }).click();
    await expect(root.getByRole("heading", { name: "Open", level: 2 })).toBeVisible();
    await expect(root.getByRole("button", { name: "Open ethanol" })).toBeVisible();
    await expect(root.getByRole("button", { name: "Remove ethanol" })).toBeVisible();
    await assertNoHorizontalOverflow(page, `open pane at ${fixture.id}`);
  });

  test("editor, Ketcher toolbar, File menu and scrolling tab strip stay reachable", async ({
    page,
    sidecar,
  }, testInfo) => {
    const fixture = currentFixture(testInfo);
    await seedSearchNoticeSeen(page);
    await ready(page, sidecar);
    // Insert a template to create a real dirty document tab and close the
    // backstage; the untouched tab stays next to it.
    const cards = templateCards(page);
    await expect(cards).toHaveCount(4);
    await cards.first().click();
    await expect(backstage(page)).toBeHidden();
    await expect.poll(() => editorAtomCount(page)).toBeGreaterThan(0);
    await expect(documentTabs(page)).toHaveCount(2);
    await assertNoHorizontalOverflow(page, `editor at ${fixture.id}`);

    // The canvas keeps a usable drawing area inside the editor region.
    const geometry = await page.evaluate(() => {
      const strip = document.querySelector<HTMLElement>(".zuro-tab-strip");
      const region = document.querySelector<HTMLElement>(".zuro-editor-region");
      const root = document.querySelector<HTMLElement>(".Ketcher-root");
      const canvas = document.querySelector<HTMLElement>('[data-testid="canvas"]');
      if (!strip || !region || !root || !canvas) return null;
      const stripBox = strip.getBoundingClientRect();
      const regionBox = region.getBoundingClientRect();
      const rootBox = root.getBoundingClientRect();
      const canvasBox = canvas.getBoundingClientRect();
      return {
        stripHeight: stripBox.height,
        stripBottom: stripBox.bottom,
        regionTop: regionBox.top,
        regionLeft: regionBox.left,
        regionRight: regionBox.right,
        regionBottom: regionBox.bottom,
        regionOverflow: window.getComputedStyle(region).overflow,
        rootLeft: rootBox.left,
        rootRight: rootBox.right,
        rootTop: rootBox.top,
        rootBottom: rootBox.bottom,
        canvasWidth: canvasBox.width,
        canvasHeight: canvasBox.height,
      };
    });
    expect(geometry, "editor geometry").not.toBeNull();
    if (!geometry) return;
    expect(geometry.regionTop).toBeGreaterThanOrEqual(geometry.stripBottom - 1);
    expect(geometry.regionOverflow).toBe("hidden");
    expect(geometry.rootLeft).toBeGreaterThanOrEqual(geometry.regionLeft - 1);
    expect(geometry.rootRight).toBeLessThanOrEqual(geometry.regionRight + 1);
    expect(geometry.rootTop).toBeGreaterThanOrEqual(geometry.regionTop - 1);
    expect(geometry.rootBottom).toBeLessThanOrEqual(geometry.regionBottom + 1);
    expect(geometry.canvasWidth).toBeGreaterThanOrEqual(140);
    expect(geometry.canvasHeight).toBeGreaterThanOrEqual(80);
    expect(geometry.canvasWidth * geometry.canvasHeight).toBeGreaterThanOrEqual(24_000);
    // The strip never wraps into rows that eat canvas height.
    expect(geometry.stripHeight).toBeLessThanOrEqual(fixture.pointer === "coarse" ? 49 : 37);

    // Required app toolbar controls stay reachable: directly in the top
    // toolbar or through Ketcher's own collapsed custom-buttons dropdown.
    const directControl = page.locator('.Ketcher-root button:has(img[alt="Save"])');
    await expect(directControl).toHaveCount(1);
    await directControl.scrollIntoViewIfNeeded();
    await expect(directControl).toBeInViewport();
    const newControl = page.locator('.Ketcher-root button:has(img[alt="New"])');
    if ((await newControl.count()) > 0) {
      for (const title of ["New", "Export", "Search"]) {
        const control = page.locator(`.Ketcher-root button:has(img[alt="${title}"])`);
        await expect(control).toHaveCount(1);
        await control.scrollIntoViewIfNeeded();
        await expect(control).toBeInViewport();
      }
    } else {
      const triangle = directControl.locator("xpath=following-sibling::button[1]");
      await triangle.click();
      const selection = page.locator('[data-testid="selection-toolbar"]');
      await expect(selection).toBeVisible();
      for (const title of ["New", "Export", "Search"]) {
        const entry = selection.locator(`button:has(img[alt="${title}"])`);
        await expect(entry).toBeVisible();
        await expect(entry).toBeInViewport();
      }
      await triangle.click();
      await expect(selection).toBeHidden();
    }
    // Ketcher's native visible top toolbar is still present with its tools.
    const topToolbar = page.locator('[data-testid="top-toolbar"]:visible');
    await expect(topToolbar).toBeVisible();
    expect(await topToolbar.locator("button").count()).toBeGreaterThanOrEqual(10);
    const toolbarState = await topToolbar.evaluate((element) => {
      const style = window.getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return {
        overflowX: style.overflowX,
        flexWrap: style.flexWrap,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        viewportWidth: window.innerWidth,
        right: box.right,
        bottom: box.bottom,
      };
    });
    expect(toolbarState.right).toBeLessThanOrEqual(toolbarState.viewportWidth + 1);
    expect(toolbarState.scrollWidth).toBeLessThanOrEqual(toolbarState.clientWidth + 1);
    expect(toolbarState.bottom).toBeLessThanOrEqual(geometry.regionBottom);
    if (fixture.layout.backstage === "single-pane") {
      // Narrow toolbars wrap; a scroll container would clip Ketcher's own
      // collapsed custom-buttons dropdown.
      expect(toolbarState.flexWrap).toBe("wrap");
      expect(toolbarState.overflowX).toBe("visible");
    }

    // File menu stays inside the viewport and every command remains reachable.
    await page.getByRole("button", { name: "File", exact: true }).click();
    const menu = page.getByRole("menu", { name: "File" });
    await expect(menu).toBeVisible();
    const menuState = await menu.evaluate((element) => {
      const style = window.getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return {
        overflowY: style.overflowY,
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      };
    });
    expect(menuState.left).toBeGreaterThanOrEqual(0);
    expect(menuState.right).toBeLessThanOrEqual(menuState.viewportWidth + 1);
    expect(menuState.top).toBeGreaterThanOrEqual(0);
    expect(menuState.bottom).toBeLessThanOrEqual(menuState.viewportHeight + 1);
    expect(menuState.overflowY).toBe("auto");
    for (const item of ["New", "Open…", "Import…", "Save", "Save As…", "Export…"]) {
      const entry = menu.getByRole("menuitem", { name: item, exact: true });
      await expect(entry).toHaveCount(1);
      await entry.scrollIntoViewIfNeeded();
      await expect(entry).toBeInViewport();
    }
    await assertNoHorizontalOverflow(page, `file menu at ${fixture.id}`);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();

    // Many tabs: New reuses an untouched empty active tab, so activate the
    // dirty document tab before each New tab until the strip must scroll.
    const newTab = page.getByRole("button", { name: "New tab", exact: true });
    const tablist = page.getByRole("tablist", { name: "Documents" });
    const initialTabs = await documentTabs(page).count();
    let createdTabs = 0;
    while (createdTabs < 40) {
      const overflows = await tablist.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      );
      if (overflows && createdTabs >= 4) break;
      await clickTabLabel(documentTabs(page).nth(1));
      await newTab.click();
      createdTabs += 1;
    }
    const tabCount = await documentTabs(page).count();
    expect(tabCount).toBeGreaterThan(initialTabs + 2);
    await expect(activeTab(page)).toBeInViewport();
    const tabState = await tablist.evaluate((element) => {
      const style = window.getComputedStyle(element);
      const box = element.getBoundingClientRect();
      const tabs = Array.from(element.querySelectorAll<HTMLElement>('[role="tab"]'));
      return {
        overflowX: style.overflowX,
        flexWrap: style.flexWrap,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        left: box.left,
        right: box.right,
        tops: tabs.map((tab) => Math.round(tab.getBoundingClientRect().top)),
        viewportWidth: window.innerWidth,
      };
    });
    expect(tabState.overflowX).toBe("auto");
    expect(tabState.flexWrap).toBe("nowrap");
    expect(tabState.scrollWidth).toBeGreaterThan(tabState.clientWidth);
    expect(new Set(tabState.tops).size).toBe(1);
    expect(tabState.left).toBeGreaterThanOrEqual(0);
    expect(tabState.right).toBeLessThanOrEqual(tabState.viewportWidth + 1);
    await expect(page.getByRole("button", { name: "Backstage" })).toBeInViewport();
    await expect(page.getByRole("button", { name: "File", exact: true })).toBeInViewport();

    // Pick a middle tab; activation brings it into the visible strip range.
    const tabs = documentTabs(page);
    const middle = Math.floor(tabCount / 2);
    await clickTabLabel(tabs.nth(middle));
    await expect(tabs.nth(middle)).toHaveAttribute("aria-selected", "true");
    await expect(activeTab(page)).toBeInViewport();
    const activeBox = await activeTab(page).boundingBox();
    const listBox = await tablist.boundingBox();
    expect(activeBox).not.toBeNull();
    expect(listBox).not.toBeNull();
    if (activeBox && listBox) {
      expect(activeBox.x).toBeGreaterThanOrEqual(listBox.x - 1);
      expect(activeBox.x + activeBox.width).toBeLessThanOrEqual(listBox.x + listBox.width + 1);
    }
    await assertNoHorizontalOverflow(page, `tab strip at ${fixture.id}`);

    // Reaching the last tab keeps it active and visible too.
    await clickTabLabel(tabs.last());
    await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
    await expect(activeTab(page)).toBeInViewport();
  });

  test("Models dialog reflows with scrollable body and reachable sticky actions", async ({
    page,
    sidecar,
  }, testInfo) => {
    const fixture = currentFixture(testInfo);
    await ready(page, sidecar);

    const root = backstage(page);
    await backstageRail(page).getByRole("button", { name: "Models", exact: true }).click();
    await expect(root.getByRole("heading", { name: "Models", level: 2 })).toBeVisible();
    await root.getByRole("button", { name: "Open model setup" }).click();

    const dialog = modelsDialog(page);
    await expect(dialog).toBeVisible();
    await assertDialogLayout(page, dialog, fixture.layout, 520);
    await assertNoHorizontalOverflow(page, `Models dialog at ${fixture.id}`);

    // Header, body text and actions all stay reachable and focusable.
    await expect(dialog.getByRole("heading", { name: "Models", level: 2 })).toBeVisible();
    await expect(dialog).toContainText("Image classifier");
    await expect(dialog).toContainText("Structure recognition");
    const later = dialog.getByRole("button", { name: "Later", exact: true });
    const verify = dialog.getByRole("button", { name: "Verify", exact: true });
    await expect(later).toBeVisible();
    await expect(verify).toBeVisible();
    await expect(later).toBeInViewport();
    await expect(verify).toBeInViewport();
    await later.focus();
    await expect(later).toBeFocused();

    await later.click();
    await expect(dialog).toBeHidden();
    await expect(backstage(page)).toBeVisible();
    await assertNoHorizontalOverflow(page, `backstage after Models close at ${fixture.id}`);
  });

  test("Search dialog reflows, keeps the focused field and can scroll long result lists", async ({
    page,
    sidecar,
  }, testInfo) => {
    const fixture = currentFixture(testInfo);
    await seedSearchNoticeSeen(page);
    const results = Array.from({ length: 10 }, (_, index) =>
      searchResultFixture({
        id: String(2500 + index),
        name: `Search fixture ${index + 1}`,
        inchikey: null,
      }),
    );
    sidecar.setSearchResults(results);

    await ready(page, sidecar);
    await openEditor(page, sidecar);
    await openSearch(page);

    const dialog = searchDialog(page);
    await expect(dialog).toBeVisible();
    await assertDialogLayout(page, dialog, fixture.layout, 600);
    await assertNoHorizontalOverflow(page, `Search dialog at ${fixture.id}`);

    const input = searchQueryInput(page);
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();
    await input.fill("zzresponsivequery");
    const resultList = dialog.getByRole("list", { name: "Search results" });
    await expect(resultList).toBeVisible();
    await expect(resultList.getByRole("listitem")).toHaveCount(10);

    // The dialog body is scrollable and the sticky actions remain visible while
    // the result list is scrolled to its end.
    const body = dialog.locator(".zuro-dialog-body");
    const bodyState = await body.evaluate((element) => ({
      overflowY: window.getComputedStyle(element).overflowY,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
    }));
    expect(bodyState.overflowY).toBe("auto");
    if (fixture.layout.dialogs === "near-full-screen") {
      expect(bodyState.scrollHeight).toBeGreaterThan(bodyState.clientHeight);
    }
    const lastResult = resultList.getByRole("listitem").last();
    await lastResult.scrollIntoViewIfNeeded();
    await expect(lastResult).toBeInViewport();
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeInViewport();
    await expect(dialog.getByRole("button", { name: "Clear cache", exact: true })).toBeInViewport();

    // The on-screen keyboard hook tracks the visual viewport variable and
    // mobile input text is 16px under coarse pointer.
    const inputInfo = await input.evaluate((element) => ({
      fontSize: Number.parseFloat(window.getComputedStyle(element).fontSize),
      viewportHeightVar: getComputedStyle(document.documentElement)
        .getPropertyValue("--zuro-viewport-height")
        .trim(),
    }));
    expect(inputInfo.viewportHeightVar).not.toBe("");
    if (fixture.pointer === "coarse") {
      expect(inputInfo.fontSize).toBeGreaterThanOrEqual(RESPONSIVE_MOBILE_INPUT_MIN_FONT_PX);
    }
    await expect(input).toHaveValue("zzresponsivequery");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await assertNoHorizontalOverflow(page, `editor after Search close at ${fixture.id}`);
  });

  test("coarse-pointer controls meet the 44px touch-target minimum", async ({
    page,
    sidecar,
  }, testInfo) => {
    const fixture = currentFixture(testInfo);
    test.skip(
      fixture.pointer !== "coarse",
      "touch-target minimum applies to coarse-pointer viewports",
    );

    await seedSearchNoticeSeen(page);
    await ready(page, sidecar);

    // Backstage: section nav, action buttons, template cards, recent actions.
    const backstageTargets = await assertTouchTargetsAtLeast44(
      page,
      ".zuro-backstage button",
      RESPONSIVE_TOUCH_TARGET_MIN_PX,
    );
    expect(backstageTargets.some((target) => target.visible)).toBe(true);

    // Models dialog actions and fields.
    await backstageRail(page).getByRole("button", { name: "Models", exact: true }).click();
    await backstage(page).getByRole("button", { name: "Open model setup" }).click();
    const models = modelsDialog(page);
    await expect(models).toBeVisible();
    await assertTouchTargetsAtLeast44(page, ".zuro-dialog-panel button");
    await models.getByRole("button", { name: "Later", exact: true }).click();
    await expect(models).toBeHidden();

    // Tab strip controls: home, File, tabs and the new-tab control.
    await openEditor(page, sidecar);
    await assertTouchTargetsAtLeast44(page, ".zuro-tab-strip button");
    await assertTouchTargetsAtLeast44(page, ".zuro-tab");
    await assertTouchTargetsAtLeast44(page, ".zuro-tab-close");

    // File menu items.
    await page.getByRole("button", { name: "File", exact: true }).click();
    const menu = page.getByRole("menu", { name: "File" });
    await expect(menu).toBeVisible();
    await assertTouchTargetsAtLeast44(page, '.zuro-file-menu [role="menuitem"]');
    await page.keyboard.press("Escape");

    // Search dialog controls and query input.
    await openSearch(page);
    const search = searchDialog(page);
    await expect(search).toBeVisible();
    await assertTouchTargetsAtLeast44(page, ".zuro-dialog-panel button");
    const input = searchQueryInput(page);
    const inputBox = await input.boundingBox();
    expect(inputBox).not.toBeNull();
    expect(inputBox?.height ?? 0).toBeGreaterThanOrEqual(RESPONSIVE_TOUCH_TARGET_MIN_PX);
    const fontSize = await input.evaluate((element) =>
      Number.parseFloat(window.getComputedStyle(element).fontSize),
    );
    expect(fontSize).toBeGreaterThanOrEqual(RESPONSIVE_MOBILE_INPUT_MIN_FONT_PX);
    await page.keyboard.press("Escape");

    // Ketcher top toolbar controls are touch sized as well.
    await assertTouchTargetsAtLeast44(page, '[data-testid="top-toolbar"] button');
  });

  test("fine-pointer viewports keep the desktop density", async ({ page, sidecar }, testInfo) => {
    const fixture = currentFixture(testInfo);
    test.skip(fixture.pointer !== "fine", "desktop density applies to fine-pointer viewports");

    await ready(page, sidecar);
    const report = await assertMobileViewportContract(page);
    expect(report.coarsePointer).toBe(false);

    const density = await page.evaluate(() => {
      const strip = document.querySelector<HTMLElement>(".zuro-tab-strip");
      const button = document.querySelector<HTMLElement>(".zuro-backstage .zuro-button");
      if (!strip || !button) return null;
      return {
        stripHeight: strip.getBoundingClientRect().height,
        buttonHeight: button.getBoundingClientRect().height,
      };
    });
    expect(density).not.toBeNull();
    expect(density?.stripHeight).toBeLessThanOrEqual(37);
    expect(density?.buttonHeight).toBeLessThan(44);
  });

  test("orientation change and resize preserve state and update reflow", async ({
    page,
    sidecar,
  }, testInfo) => {
    const fixture = currentFixture(testInfo);
    await seedSearchNoticeSeen(page);
    await ready(page, sidecar);

    // Insert a template so there is a second dirty tab with real atoms.
    const cards = templateCards(page);
    await expect(cards).toHaveCount(4);
    await cards.first().click();
    await expect(backstage(page)).toBeHidden();
    await expect.poll(() => editorAtomCount(page)).toBeGreaterThan(0);
    const atoms = await editorAtomCount(page);
    await expect(documentTabs(page)).toHaveCount(2);

    // Remember the mounted editor node; a resize must never remount it.
    await page.evaluate(() => {
      (window as unknown as { __zuroRootBeforeResize?: Element | null }).__zuroRootBeforeResize =
        document.querySelector(".Ketcher-root");
    });

    // Open the Search dialog with an input value to preserve across rotation.
    await openSearch(page);
    const search = searchDialog(page);
    await expect(search).toBeVisible();
    const query = searchQueryInput(page);
    await query.fill("aspirin");
    await expect(search.getByRole("list", { name: "Search results" })).toBeVisible();

    // Rotate/resize to the transposed viewport.
    const toWidth = fixture.height;
    const toHeight = fixture.width;
    await page.setViewportSize({ width: toWidth, height: toHeight });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(toWidth);
    const resizedTier = classifyViewportWidth(toWidth);
    const resizedLayout = responsiveLayoutExpectation({
      tier: resizedTier,
      pointer: fixture.pointer,
    });

    await assertNoHorizontalOverflow(page, `resized ${toWidth}x${toHeight}`);
    await expect(search).toBeVisible();
    await expect(query).toHaveValue("aspirin");
    await assertDialogLayout(page, search, resizedLayout, 600);
    await expect(documentTabs(page)).toHaveCount(2);
    expect(await editorAtomCount(page)).toBe(atoms);
    const rootPreserved = await page.evaluate(() => {
      const before = (window as unknown as { __zuroRootBeforeResize?: Element | null })
        .__zuroRootBeforeResize;
      const current = document.querySelector(".Ketcher-root");
      return before !== null && before === current && current !== null && current.isConnected;
    });
    expect(rootPreserved).toBe(true);

    // Close the dialog and confirm the backstage reflow followed the new width.
    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();
    await page.getByRole("button", { name: "Backstage" }).click();
    await expect(backstage(page)).toBeVisible();
    await assertBackstageLayout(page, resizedLayout);
    await assertNoHorizontalOverflow(page, `backstage at resized ${toWidth}x${toHeight}`);

    // Resize back to the reference viewport: reflow and state survive again.
    await page.setViewportSize({ width: fixture.width, height: fixture.height });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(fixture.width);
    await assertBackstageLayout(page, fixture.layout);
    await expect(documentTabs(page)).toHaveCount(2);
    expect(await editorAtomCount(page)).toBe(atoms);
  });
});
