// Contract tests for the US-006 responsive viewport-matrix harness
// (ADR 0021, docs/planning/contracts.md §5.3, docs/testing.md §6.9 and
// docs/harness/testing-notes.md §5.7).
//
// The committed Playwright viewport matrix is configuration, fixture metadata
// and browser helpers, so these tests read the real `playwright.config.ts` and
// the `e2e/support/responsive.ts` module and pin the approved policy: the six
// reference viewports and their orientations, the compact/medium/desktop/wide
// breakpoint boundaries, deterministic viewport/orientation/coarse-pointer
// emulation, the reflow/touch/safe-area expectations and the no-overflow,
// touch-target and mobile-viewport assertion helpers. They never launch
// Playwright, emulate a real device, read the developer's filesystem or touch
// the network.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(relativePath) {
  return readFileSync(path.join(ROOT, relativePath), "utf8");
}

test("responsive fixtures pin the six reference viewports, tiers and emulation metadata", async () => {
  const responsive = await import("../../e2e/support/responsive.ts");

  assert.deepEqual(
    responsive.RESPONSIVE_REFERENCE_VIEWPORTS.map((viewport) => ({
      id: viewport.id,
      width: viewport.width,
      height: viewport.height,
      tier: viewport.tier,
      orientation: viewport.orientation,
      pointer: viewport.pointer,
      hasTouch: viewport.hasTouch,
      isMobile: viewport.isMobile,
    })),
    [
      {
        id: "360x640",
        width: 360,
        height: 640,
        tier: "compact",
        orientation: "portrait",
        pointer: "coarse",
        hasTouch: true,
        isMobile: true,
      },
      {
        id: "640x360",
        width: 640,
        height: 360,
        tier: "medium",
        orientation: "landscape",
        pointer: "coarse",
        hasTouch: true,
        isMobile: true,
      },
      {
        id: "768x1024",
        width: 768,
        height: 1024,
        tier: "medium",
        orientation: "portrait",
        pointer: "coarse",
        hasTouch: true,
        isMobile: true,
      },
      {
        id: "900x600",
        width: 900,
        height: 600,
        tier: "medium",
        orientation: "landscape",
        pointer: "fine",
        hasTouch: false,
        isMobile: false,
      },
      {
        id: "1280x800",
        width: 1280,
        height: 800,
        tier: "desktop",
        orientation: "landscape",
        pointer: "fine",
        hasTouch: false,
        isMobile: false,
      },
      {
        id: "1920x1080",
        width: 1920,
        height: 1080,
        tier: "wide",
        orientation: "landscape",
        pointer: "fine",
        hasTouch: false,
        isMobile: false,
      },
    ],
  );

  assert.equal(new Set(responsive.RESPONSIVE_REFERENCE_VIEWPORTS.map((v) => v.id)).size, 6);
  for (const viewport of responsive.RESPONSIVE_REFERENCE_VIEWPORTS) {
    assert.equal(viewport.id, `${viewport.width}x${viewport.height}`);
    assert.equal(viewport.tier, responsive.classifyViewportWidth(viewport.width));
    assert.equal(
      viewport.orientation,
      responsive.viewportOrientation(viewport.width, viewport.height),
    );
    assert.ok(Number.isInteger(viewport.width) && viewport.width > 0);
    assert.ok(Number.isInteger(viewport.height) && viewport.height > 0);
    assert.equal(viewport.pointer === "coarse", viewport.hasTouch);
    assert.equal(viewport.pointer === "coarse", viewport.isMobile);
    assert.ok(viewport.useCase.length > 0);
  }

  assert.equal(responsive.referenceViewport("360x640").width, 360);
  assert.equal(responsive.referenceViewport("1920x1080").tier, "wide");
  assert.equal(responsive.referenceViewport("1280x800").useCase, "default desktop window");
  assert.throws(
    () => responsive.referenceViewport("800x600"),
    /unknown responsive reference viewport/,
  );

  assert.equal(responsive.responsiveViewportFixtureForSize(640, 360).orientation, "landscape");
  assert.equal(responsive.responsiveViewportFixtureForSize(768, 1024).tier, "medium");
  assert.equal(responsive.responsiveViewportFixtureForSize(800, 600), null);
});

test("breakpoint policy pins compact, medium, desktop and wide boundaries", async () => {
  const responsive = await import("../../e2e/support/responsive.ts");

  assert.deepEqual(
    responsive.RESPONSIVE_BREAKPOINTS.map(({ tier, minWidth, maxWidth }) => ({
      tier,
      minWidth,
      maxWidth,
    })),
    [
      { tier: "compact", minWidth: 0, maxWidth: 599 },
      { tier: "medium", minWidth: 600, maxWidth: 1023 },
      { tier: "desktop", minWidth: 1024, maxWidth: 1439 },
      { tier: "wide", minWidth: 1440, maxWidth: null },
    ],
  );

  const cases = [
    [0, "compact"],
    [359, "compact"],
    [360, "compact"],
    [599, "compact"],
    [600, "medium"],
    [640, "medium"],
    [768, "medium"],
    [900, "medium"],
    [1023, "medium"],
    [1024, "desktop"],
    [1280, "desktop"],
    [1439, "desktop"],
    [1440, "wide"],
    [1920, "wide"],
  ];
  for (const [width, expected] of cases) {
    assert.equal(
      responsive.classifyViewportWidth(width),
      expected,
      `width ${width} must classify as ${expected}`,
    );
  }

  for (const invalid of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => responsive.classifyViewportWidth(invalid), RangeError);
  }

  const viewports = responsive.RESPONSIVE_REFERENCE_VIEWPORTS;
  assert.deepEqual(
    viewports.filter((v) => v.tier === "compact").map((v) => v.id),
    ["360x640"],
  );
  assert.deepEqual(
    viewports.filter((v) => v.tier === "medium").map((v) => v.id),
    ["640x360", "768x1024", "900x600"],
  );
  assert.deepEqual(
    viewports.filter((v) => v.tier === "desktop").map((v) => v.id),
    ["1280x800"],
  );
  assert.deepEqual(
    viewports.filter((v) => v.tier === "wide").map((v) => v.id),
    ["1920x1080"],
  );
});

test("responsive layout fixtures encode reflow, touch-target and safe-area policy", async () => {
  const responsive = await import("../../e2e/support/responsive.ts");

  const fixtures = responsive.responsiveViewportFixtures();
  assert.equal(fixtures.length, 6);
  for (const fixture of fixtures) {
    const belowDesktop = fixture.tier === "compact" || fixture.tier === "medium";
    assert.equal(fixture.layout.backstage, belowDesktop ? "single-pane" : "rail-pane");
    assert.equal(fixture.layout.tabStrip, belowDesktop ? "horizontal-scroll" : "full-labels");
    assert.equal(
      fixture.layout.templateGrid,
      fixture.tier === "compact"
        ? "single-column"
        : fixture.tier === "medium"
          ? "reduced-columns"
          : "existing-columns",
    );
    assert.equal(fixture.layout.recentTable, belowDesktop ? "stacked" : "table");
    assert.equal(fixture.layout.dialogs, belowDesktop ? "near-full-screen" : "centered");
    assert.equal(
      fixture.layout.minTouchTargetPx,
      fixture.pointer === "coarse" ? 44 : null,
      `${fixture.id} touch-target minimum follows its pointer kind`,
    );
  }

  const compact = fixtures.find((fixture) => fixture.id === "360x640");
  assert.equal(compact.layout.templateGrid, "single-column");
  assert.equal(compact.layout.backstage, "single-pane");
  assert.equal(compact.layout.dialogs, "near-full-screen");
  const tablet = fixtures.find((fixture) => fixture.id === "768x1024");
  assert.equal(tablet.layout.templateGrid, "reduced-columns");
  const desktop = fixtures.find((fixture) => fixture.id === "1280x800");
  assert.equal(desktop.layout.backstage, "rail-pane");
  assert.equal(desktop.layout.recentTable, "table");
  assert.equal(desktop.layout.dialogs, "centered");

  // Callers receive fresh fixture objects, so mutation cannot leak between cases.
  fixtures[0].layout.backstage = "rail-pane";
  fixtures[0].width = 1;
  const again = responsive.responsiveViewportFixtures();
  assert.equal(again[0].layout.backstage, "single-pane");
  assert.equal(again[0].width, 360);

  assert.equal(responsive.RESPONSIVE_COARSE_POINTER_QUERY, "(pointer: coarse)");
  assert.equal(responsive.RESPONSIVE_TOUCH_TARGET_MIN_PX, 44);
  assert.equal(responsive.RESPONSIVE_MOBILE_INPUT_MIN_FONT_PX, 16);
  assert.equal(
    responsive.RESPONSIVE_VIEWPORT_META,
    "width=device-width, initial-scale=1.0, viewport-fit=cover",
  );
  assert.deepEqual([...responsive.RESPONSIVE_SAFE_AREA_INSETS], ["top", "right", "bottom", "left"]);
  assert.deepEqual(
    { ...responsive.RESPONSIVE_SAFE_AREA_ENV },
    {
      top: "env(safe-area-inset-top)",
      right: "env(safe-area-inset-right)",
      bottom: "env(safe-area-inset-bottom)",
      left: "env(safe-area-inset-left)",
    },
  );
});

test("responsive matrix projects emulate every reference viewport deterministically", async () => {
  const responsive = await import("../../e2e/support/responsive.ts");

  assert.equal(responsive.RESPONSIVE_SPEC_FILE, "responsive.spec.ts");
  assert.equal(responsive.RESPONSIVE_SPEC_GLOB, "**/responsive.spec.ts");

  const projects = responsive.responsiveMatrixProjects();
  assert.deepEqual(
    projects.map((project) => project.name),
    [
      "viewport-360x640",
      "viewport-640x360",
      "viewport-768x1024",
      "viewport-900x600",
      "viewport-1280x800",
      "viewport-1920x1080",
    ],
  );
  for (const project of projects) {
    assert.equal(project.testMatch, "**/responsive.spec.ts");
    assert.deepEqual(Object.keys(project.use).sort(), [
      "deviceScaleFactor",
      "hasTouch",
      "isMobile",
      "screen",
      "viewport",
    ]);
    const [width, height] = project.name.replace("viewport-", "").split("x").map(Number);
    assert.deepEqual(project.use.viewport, { width, height });
    assert.deepEqual(project.use.screen, { width, height });
    assert.equal(project.use.deviceScaleFactor, 1);
    const fixture = responsive
      .responsiveViewportFixtures()
      .find((v) => v.id === `${width}x${height}`);
    assert.ok(fixture, `project ${project.name} maps to a reference viewport`);
    assert.equal(project.use.hasTouch, fixture.hasTouch);
    assert.equal(project.use.isMobile, fixture.isMobile);
  }

  const phonePortrait = responsive.referenceViewport("360x640");
  assert.deepEqual(responsive.responsiveProjectUse(phonePortrait), {
    viewport: { width: 360, height: 640 },
    screen: { width: 360, height: 640 },
    deviceScaleFactor: 1,
    hasTouch: true,
    isMobile: true,
  });
  const desktop = responsive.referenceViewport("1280x800");
  assert.deepEqual(responsive.responsiveProjectUse(desktop), {
    viewport: { width: 1280, height: 800 },
    screen: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    hasTouch: false,
    isMobile: false,
  });
  assert.equal(responsive.responsiveProjectName(desktop), "viewport-1280x800");

  const secondCall = responsive.responsiveMatrixProjects();
  secondCall[0].use.viewport.width = 1;
  assert.equal(
    responsive.responsiveMatrixProjects()[0].use.viewport.width,
    360,
    "matrix projects are fresh objects",
  );

  const config = read("playwright.config.ts");
  assert.match(
    config,
    /import\s*\{[\s\S]*RESPONSIVE_SPEC_GLOB[\s\S]*\}\s*from\s*"\.\/e2e\/support\/responsive"/,
  );
  assert.match(config, /referenceViewport\("1280x800"\)/);
  assert.match(config, /\.\.\.responsiveMatrixProjects\(\)/);
  assert.match(config, /name:\s*"chromium"/);
  assert.match(config, /testIgnore:\s*RESPONSIVE_SPEC_GLOB/);
  assert.match(config, /devices\["Desktop Chrome"\]/);
  assert.doesNotMatch(config, /Desktop Firefox|Desktop Safari|webkit/);
});

test("responsive browser helpers cover overflow, touch targets, safe areas and mobile viewport", async () => {
  const responsive = await import("../../e2e/support/responsive.ts");

  assert.equal(responsive.RESPONSIVE_OVERFLOW_TOLERANCE_PX, 1);
  assert.equal(responsive.hasHorizontalOverflow(360, 360), false);
  assert.equal(responsive.hasHorizontalOverflow(361, 360), false, "1px rounding is tolerated");
  assert.equal(responsive.hasHorizontalOverflow(362, 360), true);
  assert.equal(responsive.hasHorizontalOverflow(363, 360), true);
  assert.equal(responsive.hasHorizontalOverflow(364, 360, 4), false);
  assert.equal(responsive.hasHorizontalOverflow(365, 360, 4), true);

  const rects = [
    { label: "toolbar-save", width: 44, height: 44, visible: true },
    { label: "tab-close", width: 43.9, height: 44, visible: true },
    { label: "dialog-action", width: 44, height: 43, visible: true },
    { label: "hidden-control", width: 12, height: 12, visible: false },
  ];
  assert.deepEqual(
    responsive.belowMinTouchTargets(rects).map((rect) => rect.label),
    ["tab-close", "dialog-action"],
  );
  assert.deepEqual(responsive.belowMinTouchTargets(rects, 40), []);
  assert.deepEqual(
    responsive.belowMinTouchTargets(rects, 45).map((rect) => rect.label),
    ["toolbar-save", "tab-close", "dialog-action"],
  );

  assert.equal(
    responsive.viewportMetaSatisfiesMobileContract(responsive.RESPONSIVE_VIEWPORT_META),
    true,
  );
  assert.equal(
    responsive.viewportMetaSatisfiesMobileContract(
      "viewport-fit=cover, width=device-width, initial-scale=1.0",
    ),
    true,
    "directive order is not significant",
  );
  for (const bad of [
    null,
    "",
    "width=device-width",
    "width=device-width, initial-scale=1.0",
    "width=device-width, viewport-fit=cover",
    "width=1280, initial-scale=1.0, viewport-fit=cover",
    "width=device-width, initial-scale=1, viewport-fit=cover",
  ]) {
    assert.equal(
      responsive.viewportMetaSatisfiesMobileContract(bad),
      false,
      `invalid viewport meta must be rejected: ${String(bad)}`,
    );
  }

  for (const helper of [
    "measurePageOverflow",
    "assertNoHorizontalOverflow",
    "measureTouchTargets",
    "assertTouchTargetsAtLeast44",
    "inspectResponsiveViewport",
    "assertMobileViewportContract",
  ]) {
    assert.equal(typeof responsive[helper], "function", `${helper} must be exported`);
  }

  const source = read("e2e/support/responsive.ts");
  assert.match(source, /env\(safe-area-inset-top\)/);
  assert.match(source, /env\(safe-area-inset-right\)/);
  assert.match(source, /env\(safe-area-inset-bottom\)/);
  assert.match(source, /env\(safe-area-inset-left\)/);
  assert.match(source, /\(pointer: coarse\)/);
  assert.match(source, /visualViewport/);
  assert.match(source, /meta\[name="viewport"\]/);
  assert.match(source, /viewport-fit=cover/);
  assert.match(source, /documentElement\.scrollWidth/);
  assert.match(source, /getBoundingClientRect/);
  assert.match(source, /assertNoHorizontalOverflow/);
  assert.match(source, /belowMinTouchTargets/);
});
