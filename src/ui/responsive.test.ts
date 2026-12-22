/**
 * Responsive layout, touch, safe-area, keyboard and Ketcher-boundary contract
 * tests for US-006 ACT-03 (ADR 0021, `docs/planning/contracts.md` §5.3,
 * `docs/testing.md` §6.9 and `docs/harness/testing-notes.md` §5.7).
 *
 * Vitest runs in Node without mounting React or a browser, so these are
 * real-file source/CSS and configuration contracts over the files the app
 * actually ships. They pin the breakpoint values, the Tauri window bounds, the
 * viewport meta, the reflow CSS/component markup, coarse-pointer sizing,
 * safe-area/keyboard handling and the app-CSS-only Ketcher override boundary.
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  RESPONSIVE_BREAKPOINTS,
  RESPONSIVE_COARSE_POINTER_QUERY,
  RESPONSIVE_MOBILE_INPUT_FONT_PX,
  RESPONSIVE_REFERENCE_VIEWPORTS,
  RESPONSIVE_SAFE_AREA_ENV,
  RESPONSIVE_SAFE_AREA_INSETS,
  RESPONSIVE_TOUCH_TARGET_MIN_PX,
  RESPONSIVE_VIEWPORT_META,
} from "./responsive";

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

function readRepoFile(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../${relativePath}`, import.meta.url)), "utf8");
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Returns the braces body starting at the first `{` after `marker`. */
function blockAfter(css: string, marker: string): string {
  const markerIndex = css.indexOf(marker);
  if (markerIndex === -1) return "";
  const openIndex = css.indexOf("{", markerIndex + marker.length);
  if (openIndex === -1) return "";
  let depth = 0;
  for (let index = openIndex; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(openIndex + 1, index);
    }
  }
  return "";
}

const TAURI_CONFIG = JSON.parse(readRepoFile("src-tauri/tauri.conf.json")) as {
  app: { windows: Array<Record<string, unknown>> };
};
const INDEX_HTML = readRepoFile("index.html");
const RESPONSIVE_CSS_RAW = readSource("./responsive.css");
const RESPONSIVE_CSS = stripCssComments(RESPONSIVE_CSS_RAW);
const OVERRIDES_CSS_RAW = readSource("./overrides.css");
const OVERRIDES_CSS = stripCssComments(OVERRIDES_CSS_RAW);
const APP_VIEW = readSource("./AppView.tsx");
const APP_ROOT = readRepoFile("src/app/App.tsx");
const TAB_STRIP = readSource("./tabs/TabStrip.tsx");
const BACKSTAGE = readSource("./backstage/Backstage.tsx");
const WELCOME = readSource("./backstage/WelcomeSection.tsx");
const RECENT_TABLE = readSource("./backstage/RecentStructuresTable.tsx");
const DIALOG = readSource("./Dialog.tsx");
const MODELS_DIALOG = readSource("./dialogs/ModelSetupDialog.tsx");
const FILE_MENU = readSource("./menu/FileMenu.tsx");
const SEARCH_DIALOG = readSource("./SearchDialog.tsx");
const HOOK_PATH = "src/app/hooks/useResponsiveViewport.ts";
const HOOK_SOURCE = existsSync(fileURLToPath(new URL(`../../${HOOK_PATH}`, import.meta.url)))
  ? readRepoFile(HOOK_PATH)
  : "";

describe("responsive contract tokens and configuration", () => {
  it("pins the four breakpoints and six reference viewports from ADR 0021", () => {
    expect(
      RESPONSIVE_BREAKPOINTS.map(({ tier, minWidth, maxWidth }) => ({ tier, minWidth, maxWidth })),
    ).toEqual([
      { tier: "compact", minWidth: 0, maxWidth: 599 },
      { tier: "medium", minWidth: 600, maxWidth: 1023 },
      { tier: "desktop", minWidth: 1024, maxWidth: 1439 },
      { tier: "wide", minWidth: 1440, maxWidth: null },
    ]);
    expect(
      RESPONSIVE_REFERENCE_VIEWPORTS.map(({ id, width, height, tier }) => ({
        id,
        width,
        height,
        tier,
      })),
    ).toEqual([
      { id: "360x640", width: 360, height: 640, tier: "compact" },
      { id: "640x360", width: 640, height: 360, tier: "medium" },
      { id: "768x1024", width: 768, height: 1024, tier: "medium" },
      { id: "900x600", width: 900, height: 600, tier: "medium" },
      { id: "1280x800", width: 1280, height: 800, tier: "desktop" },
      { id: "1920x1080", width: 1920, height: 1080, tier: "wide" },
    ]);
  });

  it("pins the touch target, mobile input, safe-area and viewport constants", () => {
    expect(RESPONSIVE_TOUCH_TARGET_MIN_PX).toBe(44);
    expect(RESPONSIVE_MOBILE_INPUT_FONT_PX).toBe(16);
    expect(RESPONSIVE_COARSE_POINTER_QUERY).toBe("(pointer: coarse)");
    expect(RESPONSIVE_VIEWPORT_META).toBe(
      "width=device-width, initial-scale=1.0, viewport-fit=cover",
    );
    expect([...RESPONSIVE_SAFE_AREA_INSETS]).toEqual(["top", "right", "bottom", "left"]);
    expect({ ...RESPONSIVE_SAFE_AREA_ENV }).toEqual({
      top: "env(safe-area-inset-top)",
      right: "env(safe-area-inset-right)",
      bottom: "env(safe-area-inset-bottom)",
      left: "env(safe-area-inset-left)",
    });
  });

  it("keeps the Tauri default window 1280x800 and lowers the minimum to 360x480", () => {
    const windowConfig = TAURI_CONFIG.app.windows[0];
    expect(windowConfig).toMatchObject({
      width: 1280,
      height: 800,
      minWidth: 360,
      minHeight: 480,
    });
  });

  it("adds the mobile viewport meta with viewport-fit=cover to index.html", () => {
    const match = INDEX_HTML.match(
      /<meta\s+name=["']viewport["']\s+content=["']([^"']+)["']\s*\/?>/,
    );
    expect(match?.[1]).toBe(RESPONSIVE_VIEWPORT_META);
    expect(INDEX_HTML).toContain("viewport-fit=cover");
  });
});

describe("responsive CSS reflow, safe-area and coarse-pointer contract", () => {
  it("documents the breakpoints and viewport/safe-area defaults in CSS", () => {
    expect(RESPONSIVE_CSS).toContain("--zuro-breakpoint-compact-max: 599px;");
    expect(RESPONSIVE_CSS).toContain("--zuro-breakpoint-medium-min: 600px;");
    expect(RESPONSIVE_CSS).toContain("--zuro-breakpoint-medium-max: 1023px;");
    expect(RESPONSIVE_CSS).toContain("--zuro-breakpoint-desktop-min: 1024px;");
    expect(RESPONSIVE_CSS).toContain("--zuro-breakpoint-wide-min: 1440px;");
    expect(RESPONSIVE_CSS).toContain("--zuro-touch-target-min: 44px;");
    expect(RESPONSIVE_CSS).toContain("--zuro-mobile-input-font: 16px;");
    expect(RESPONSIVE_CSS).toContain("--zuro-viewport-height: 100vh;");
    expect(RESPONSIVE_CSS).toContain("100dvh");
    for (const expression of Object.values(RESPONSIVE_SAFE_AREA_ENV)) {
      expect(RESPONSIVE_CSS).toContain(expression);
    }
  });

  it("applies compact and medium reflow below the desktop breakpoint", () => {
    const medium = blockAfter(RESPONSIVE_CSS, "@media (max-width: 1023px)");
    const compact = blockAfter(RESPONSIVE_CSS, "@media (max-width: 599px)");
    expect(medium).not.toBe("");
    expect(compact).not.toBe("");

    expect(RESPONSIVE_CSS).toMatch(/\.zuro-app-shell\s*\{[^}]*env\(safe-area-inset-top\)/);
    expect(RESPONSIVE_CSS).toMatch(/\.zuro-app-shell\s*\{[^}]*env\(safe-area-inset-bottom\)/);
    expect(RESPONSIVE_CSS).toMatch(/\.zuro-backstage\s*\{[^}]*env\(safe-area-inset-top\)/);
    expect(RESPONSIVE_CSS).toMatch(/\.zuro-backstage\s*\{[^}]*env\(safe-area-inset-bottom\)/);
    expect(medium).toMatch(/\.zuro-backstage-body\s*\{[^}]*flex-direction:\s*column/);
    expect(medium).toMatch(/\.zuro-backstage-rail\s*\{[^}]*flex-direction:\s*row/);
    expect(medium).toMatch(/\.zuro-backstage-rail-list\s*\{[^}]*overflow-x:\s*auto/);
    expect(medium).toContain("--zuro-tab-max-width");
    expect(medium).toMatch(/--zuro-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(compact).toMatch(/--zuro-template-columns:\s*1fr/);
  });

  it("stacks the recent structures table into labelled cards below desktop", () => {
    const medium = blockAfter(RESPONSIVE_CSS, "@media (max-width: 1023px)");
    expect(medium).toMatch(/\.zuro-recent-table\s*\{[^}]*display:\s*block/);
    expect(medium).toMatch(/\.zuro-recent-table\s+thead\s*\{[^}]*display:\s*none/);
    expect(medium).toMatch(/\.zuro-recent-row\s*\{[^}]*display:\s*block/);
    expect(medium).toMatch(/\.zuro-recent-cell::before\s*\{[^}]*content:\s*attr\(data-label\)/);
    expect(medium).toMatch(/\.zuro-recent-cell\s*\{[^}]*white-space:\s*normal/);
  });

  it("makes dialogs near-full-screen with scrollable body and sticky actions when narrow or short", () => {
    const dialogMedia = blockAfter(
      RESPONSIVE_CSS,
      "@media (max-width: 1023px), (max-height: 600px)",
    );
    expect(dialogMedia).not.toBe("");
    expect(dialogMedia).toMatch(/\.zuro-dialog-overlay\s*\{[^}]*align-items:\s*stretch/);
    expect(dialogMedia).toMatch(/\.zuro-dialog-panel\s*\{[^}]*width:\s*100%\s*!important/);
    expect(dialogMedia).toMatch(/\.zuro-dialog-panel\s*\{[^}]*max-height:\s*100%\s*!important/);
    expect(dialogMedia).toMatch(/\.zuro-dialog-body\s*\{[^}]*overflow-y:\s*auto/);
    expect(dialogMedia).toMatch(/\.zuro-dialog-actions\s*\{[^}]*position:\s*sticky/);
    expect(dialogMedia).toMatch(/\.zuro-dialog-actions\s*\{[^}]*env\(safe-area-inset-bottom\)/);
  });

  it("keeps the File menu inside the viewport with safe-area bounds and scrolling", () => {
    expect(RESPONSIVE_CSS).toMatch(
      /\.zuro-file-menu\s*\{[^}]*env\(safe-area-inset-left\)[^}]*env\(safe-area-inset-right\)/,
    );
    expect(RESPONSIVE_CSS).toMatch(
      /\.zuro-file-menu\s*\{[^}]*max-height:[^;]*--zuro-viewport-height/,
    );
    expect(RESPONSIVE_CSS).toMatch(/\.zuro-file-menu\s*\{[^}]*overflow-y:\s*auto/);
  });

  it("applies 44px coarse-pointer targets and 16px mobile input text independently of width", () => {
    const coarse = blockAfter(RESPONSIVE_CSS, "@media (pointer: coarse)");
    expect(coarse).not.toBe("");
    expect(coarse).toMatch(/min-height:\s*44px/);
    expect(coarse).toMatch(/min-width:\s*44px/);
    expect(coarse).toMatch(/font-size:\s*16px\s*!important/);
    expect(coarse).toContain("--zuro-tabstrip-height: 48px");
    expect(coarse).toContain("--zuro-tab-min-width: 44px");
    expect(coarse).toMatch(/\.zuro-tab-close\s*\{[^}]*opacity:\s*1\s*!important/);
    expect(coarse).toMatch(/\.zuro-tab-close\s*\{[^}]*pointer-events:\s*auto\s*!important/);
    expect(coarse).toMatch(/-webkit-overflow-scrolling:\s*touch/);
    expect(coarse).toMatch(/\.zuro-button\s*\{[^}]*min-height:\s*44px\s*!important/);
    expect(coarse).toMatch(/\.zuro-button\s*\{[^}]*min-width:\s*44px\s*!important/);
  });
});

describe("responsive component reflow contracts", () => {
  it("wires the shell to the visual viewport and safe-area responsive stylesheet", () => {
    expect(APP_VIEW).toMatch(/import\s+["']\.\/responsive\.css["']/);
    expect(APP_VIEW).toContain("zuro-app-shell");
    expect(APP_VIEW).toContain("zuro-editor-region");
    expect(APP_VIEW).toContain("var(--zuro-viewport-height");
    expect(APP_VIEW).toContain("<style>{PALETTE_CSS}</style>");
    expect(APP_VIEW).toContain("<style>{TOOLBAR_ICON_STYLES}</style>");
    expect((APP_VIEW.match(/<Editor\b/g) ?? []).length).toBe(1);
  });

  it("makes the tab list horizontally scrollable with compact labels and active-tab visibility", () => {
    expect(TAB_STRIP).toContain("zuro-tab-strip");
    expect(TAB_STRIP).toContain("zuro-tablist");
    expect(TAB_STRIP).toContain('zuro-tab"');
    expect(TAB_STRIP).toContain("zuro-tab-close");
    expect(TAB_STRIP).toContain("zuro-tab-new");
    expect(TAB_STRIP).toMatch(/overflowX:\s*["']auto["']/);
    expect(TAB_STRIP).toMatch(/flexWrap:\s*["']nowrap["']/);
    expect(TAB_STRIP).toContain("var(--zuro-tab-max-width");
    expect(TAB_STRIP).toContain("scrollIntoView");
    expect(TAB_STRIP).toMatch(/tabSet\.activeId/);
    expect(TAB_STRIP).not.toMatch(/flexWrap:\s*["']wrap["']/);
  });

  it("collapses the backstage to a single pane with a selectable section nav below desktop", () => {
    expect(BACKSTAGE).toContain("zuro-backstage");
    expect(BACKSTAGE).toContain("zuro-backstage-body");
    expect(BACKSTAGE).toContain("zuro-backstage-rail");
    expect(BACKSTAGE).toContain("zuro-backstage-rail-list");
    expect(BACKSTAGE).toContain("zuro-rail-button");
    expect(BACKSTAGE).toContain("zuro-backstage-content");
    expect(BACKSTAGE).toContain("var(--zuro-viewport-height");
    expect(BACKSTAGE).toContain('aria-label="Backstage sections"');
    expect(BACKSTAGE).toContain("BACKSTAGE_SECTIONS.map");
    expect(BACKSTAGE).toContain('role="dialog"');
    expect(BACKSTAGE).toContain('aria-modal="true"');
    expect(BACKSTAGE).toMatch(
      /event\.key\s*!==\s*["']Escape["']|event\.key\s*===\s*["']Escape["']/,
    );
    expect(BACKSTAGE).toContain("Back to editor");
    expect(WELCOME).toContain("<RecentStructuresTable");
  });

  it("drives template grid column collapse from the responsive CSS variable", () => {
    expect(WELCOME).toContain("zuro-template-grid");
    expect(WELCOME).toContain("var(--zuro-template-columns");
    expect(WELCOME).toContain("sampleTemplates(templates, TEMPLATE_CARD_COUNT, random)");
  });

  it("keeps every recent-table value and action in labelled cells for stacked cards", () => {
    expect(RECENT_TABLE).toContain("zuro-recent-table");
    expect(RECENT_TABLE).toContain("zuro-recent-row");
    expect(RECENT_TABLE).toContain("zuro-recent-cell");
    for (const label of [
      "Structure Name",
      "Format",
      "Size",
      "Indigo Validation",
      "Last Modified",
      "Actions",
    ]) {
      expect(RECENT_TABLE).toContain(`data-label="${label}"`);
    }
    expect(RECENT_TABLE).toMatch(/>\s*Open\s*</);
    expect(RECENT_TABLE).toMatch(/>\s*Remove\s*</);
  });

  it("gives the shared Dialog (including Models and Search) responsive regions and accessible semantics", () => {
    expect(DIALOG).toContain("zuro-dialog-overlay");
    expect(DIALOG).toContain("zuro-dialog-panel");
    expect(DIALOG).toContain("zuro-dialog-header");
    expect(DIALOG).toContain("zuro-dialog-body");
    expect(DIALOG).toContain("zuro-dialog-actions");
    expect(DIALOG).toContain("var(--zuro-viewport-height");
    expect(DIALOG).toContain('role="dialog"');
    expect(DIALOG).toContain('aria-modal="true"');
    expect(DIALOG).toContain("aria-labelledby={titleId}");
    expect(MODELS_DIALOG).toContain("<Dialog");
    expect(MODELS_DIALOG).toContain('title="Models"');
    expect(MODELS_DIALOG).toContain("zuro-models-family-row");
    expect(MODELS_DIALOG).toContain("zuro-models-totals-row");
    expect(SEARCH_DIALOG).toContain("<Dialog");
    expect(SEARCH_DIALOG).toContain('aria-label="Search query"');
  });

  it("keeps the File menu popup bounded by the viewport and safe areas", () => {
    expect(FILE_MENU).toContain("zuro-file-menu");
    expect(FILE_MENU).toContain("--zuro-file-menu-left");
    expect(FILE_MENU).toContain("--zuro-file-menu-top");
    expect(FILE_MENU).toContain("var(--zuro-viewport-height");
    expect(FILE_MENU).toMatch(/overflowY:\s*["']auto["']/);
  });
});

describe("on-screen keyboard and focused-field handling", () => {
  it("tracks visualViewport height/offset and scrolls focused fields into view", () => {
    expect(HOOK_SOURCE).not.toBe("");
    expect(HOOK_SOURCE).toContain("visualViewport");
    expect(HOOK_SOURCE).toMatch(/addEventListener\(\s*["']resize["']/);
    expect(HOOK_SOURCE).toMatch(/addEventListener\(\s*["']scroll["']/);
    expect(HOOK_SOURCE).toMatch(/addEventListener\(\s*["']focusin["']/);
    expect(HOOK_SOURCE).toContain("input, textarea, select");
    expect(HOOK_SOURCE).toContain("contenteditable");
    expect(HOOK_SOURCE).toContain("scrollIntoView");
    expect(HOOK_SOURCE).toContain("--zuro-viewport-height");
    expect(HOOK_SOURCE).toContain("--zuro-viewport-offset-top");
    expect(HOOK_SOURCE).toContain("requestAnimationFrame");
    expect(APP_ROOT).toMatch(
      /import\s*\{\s*useResponsiveViewport\s*\}\s*from\s*["']\.\/hooks\/useResponsiveViewport["']/,
    );
    expect(APP_ROOT).toMatch(/useResponsiveViewport\(\)/);
  });
});

describe("Ketcher responsive override boundary", () => {
  it("limits responsive Ketcher CSS to overflow/touch fixes without hiding tools", () => {
    const marker = "Responsive Ketcher boundary (ADR 0021";
    const start = OVERRIDES_CSS_RAW.lastIndexOf(marker);
    expect(start).toBeGreaterThan(-1);
    const responsiveSection = stripCssComments(OVERRIDES_CSS_RAW.slice(start));
    expect(responsiveSection).not.toBe("");
    expect(responsiveSection).toMatch(/@media \(max-width: 1023px\)/);
    expect(responsiveSection).toContain('[data-testid="top-toolbar"]');
    expect(responsiveSection).toMatch(/flex-wrap:\s*wrap/);
    expect(responsiveSection).toMatch(/overflow:\s*visible/);
    expect(responsiveSection).not.toMatch(/overflow-x:\s*auto/);
    expect(responsiveSection).toContain('[class*="App-module_app"]');
    expect(responsiveSection).toContain("minmax(0, 1fr)");
    expect(responsiveSection).toMatch(/@media \(pointer: coarse\)/);
    expect(responsiveSection).toMatch(/min-width:\s*44px/);
    expect(responsiveSection).toMatch(/min-height:\s*44px/);
    expect(responsiveSection).not.toMatch(/display:\s*none/);
    expect(responsiveSection).not.toMatch(/visibility:\s*hidden/);
    expect(responsiveSection).not.toMatch(/CompactToolbar|compact-toolbar/);
    expect(responsiveSection).not.toMatch(/hiddenButtons/);
  });

  it("adds no Ketcher responsiveness patch and no forked compact toolbar", () => {
    const patch = readRepoFile("patches/ketcher-core@3.21.0.patch");
    expect(patch).not.toMatch(/toolbar|responsive/i);
    expect(OVERRIDES_CSS.length).toBeGreaterThan(0);
  });
});
