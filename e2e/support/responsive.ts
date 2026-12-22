/**
 * Deterministic responsive-layout fixtures, emulation helpers and browser
 * assertions for the Playwright viewport matrix (US-006, ADR 0021,
 * `docs/planning/contracts.md` §5.3 and `docs/testing.md` §6.9).
 *
 * This module is the single source of truth for the responsive contract that
 * `playwright.config.ts` and `e2e/responsive.spec.ts` share:
 *
 * - the four layout tiers (`compact < 600px`, `medium 600–1023px`,
 *   `desktop >= 1024px`, `wide >= 1440px`) and the width classifier;
 * - the six reference viewports (`360×640`, `640×360`, `768×1024`, `900×600`,
 *   `1280×800`, `1920×1080`) with their orientation, pointer kind and
 *   deterministic Playwright context options (touch/coarse-pointer emulation
 *   for phone and tablet viewports, fine mouse for desktop windows);
 * - the reflow expectations per viewport (backstage single pane, horizontal
 *   tab strip, template grid columns, stacked recent table, near-full-screen
 *   dialogs and the `44px` coarse-pointer touch-target minimum);
 * - the safe-area, viewport-meta and on-screen-keyboard constants; and
 * - browser helpers that measure page horizontal overflow, interactive target
 *   sizes, the mobile viewport meta and `env(safe-area-inset-*)` values.
 *
 * Everything here is deterministic and local: no device, OS keyboard, notch,
 * network or developer filesystem is involved. Production code never imports
 * this module.
 */
import type { Page } from "@playwright/test";

/** Layout tier selected from the layout viewport width in CSS pixels. */
export type ResponsiveTier = "compact" | "medium" | "desktop" | "wide";

/** Orientation derived from the reference viewport dimensions. */
export type ViewportOrientation = "portrait" | "landscape";

/** Pointer kind used to emulate mouse or touch density independently of width. */
export type PointerKind = "coarse" | "fine";

/** Backstage reflow mode below or at the desktop breakpoint. */
export type BackstageLayout = "single-pane" | "rail-pane";

/** Tab strip layout mode below or at the desktop breakpoint. */
export type TabStripLayout = "horizontal-scroll" | "full-labels";

/** Template grid column mode: compact one column, medium reduced, desktop existing. */
export type TemplateGridLayout = "single-column" | "reduced-columns" | "existing-columns";

/** Recent structures presentation mode below or at the desktop breakpoint. */
export type RecentTableLayout = "stacked" | "table";

/** Dialog presentation mode below or at the desktop breakpoint. */
export type DialogLayout = "near-full-screen" | "centered";

/** One width tier from `docs/planning/contracts.md` §5.3.1. */
export interface ResponsiveBreakpoint {
  /** Tier name. */
  tier: ResponsiveTier;
  /** Inclusive lower bound in CSS pixels. */
  minWidth: number;
  /** Inclusive upper bound in CSS pixels, or `null` for the open `wide` tier. */
  maxWidth: number | null;
}

/** One reference viewport defined by the responsive contract. */
export interface ReferenceViewport {
  /** Stable matrix id such as `"360x640"` and Playwright project suffix. */
  id: string;
  /** Human-readable use case from the contract table. */
  useCase: string;
  /** Viewport width in CSS pixels. */
  width: number;
  /** Viewport height in CSS pixels. */
  height: number;
  /** Tier selected by the viewport width. */
  tier: ResponsiveTier;
  /** Orientation derived from width versus height. */
  orientation: ViewportOrientation;
  /** Pointer kind emulated for this reference viewport. */
  pointer: PointerKind;
  /** Whether the Playwright context enables touch events (`hasTouch`). */
  hasTouch: boolean;
  /** Whether the Playwright context enables mobile viewport behavior (`isMobile`). */
  isMobile: boolean;
}

/** Expected reflow behavior for one viewport fixture. */
export interface ResponsiveLayoutExpectation {
  /** Backstage single-pane reflow versus desktop rail plus pane. */
  backstage: BackstageLayout;
  /** Horizontally scrolling compact tab strip versus the full desktop strip. */
  tabStrip: TabStripLayout;
  /** Template grid column collapse mode. */
  templateGrid: TemplateGridLayout;
  /** Stacked recent-structure rows versus the desktop table. */
  recentTable: RecentTableLayout;
  /** Near-full-screen scrollable dialogs versus centered desktop panels. */
  dialogs: DialogLayout;
  /** Minimum interactive target size in CSS pixels, or `null` when pointer is fine. */
  minTouchTargetPx: number | null;
}

/** A reference viewport joined with its expected reflow behavior. */
export interface ResponsiveViewportFixture extends ReferenceViewport {
  /** Expected layout behavior for this viewport. */
  layout: ResponsiveLayoutExpectation;
}

/** Deterministic Playwright `use` options for one reference viewport. */
export interface ResponsiveProjectUse {
  /** Fixed CSS-pixel viewport. */
  viewport: { width: number; height: number };
  /** Screen dimensions matching the viewport so orientation is deterministic. */
  screen: { width: number; height: number };
  /** Fixed device scale factor (1) so measurements stay in CSS pixels. */
  deviceScaleFactor: number;
  /** Touch-event emulation flag. */
  hasTouch: boolean;
  /** Mobile viewport-meta behavior flag. */
  isMobile: boolean;
}

/** Playwright project entry generated for one reference viewport. */
export interface ResponsiveMatrixProject {
  /** Stable project name (`viewport-<id>`). */
  name: string;
  /** Glob restricting the matrix project to `e2e/responsive.spec.ts`. */
  testMatch: string;
  /** Deterministic viewport/device emulation options. */
  use: ResponsiveProjectUse;
}

/** A page-overflow measurement in CSS pixels. */
export interface PageOverflowMetrics {
  /** Window inner width (`window.innerWidth`). */
  viewportWidth: number;
  /** Root element client width (`document.documentElement.clientWidth`). */
  documentClientWidth: number;
  /** Root element scroll width (`document.documentElement.scrollWidth`). */
  documentScrollWidth: number;
  /** Body scroll width (`document.body.scrollWidth`). */
  bodyScrollWidth: number;
  /** Whether any horizontal overflow exceeds the documented tolerance. */
  horizontalOverflow: boolean;
}

/** One measured interactive element for coarse-pointer target checks. */
export interface TouchTargetRect {
  /** Stable label used in assertion diagnostics. */
  label: string;
  /** Rendered width in CSS pixels. */
  width: number;
  /** Rendered height in CSS pixels. */
  height: number;
  /** Whether the element has a non-empty, visible box. */
  visible: boolean;
}

/** Browser inspection of the mobile viewport, safe-area and keyboard contract. */
export interface ResponsiveViewportReport {
  /** Raw `meta[name="viewport"]` content, or `null` when absent. */
  viewportMeta: string | null;
  /** Resolved `env(safe-area-inset-*)` values in CSS pixels. */
  safeAreaInsets: { top: number; right: number; bottom: number; left: number };
  /** Whether `window.visualViewport` exists for on-screen keyboard tracking. */
  visualViewportSupported: boolean;
  /** Whether CSS `(pointer: coarse)` currently matches. */
  coarsePointer: boolean;
  /** Reported `navigator.maxTouchPoints`. */
  touchPoints: number;
  /** Current layout viewport width. */
  viewportWidth: number;
  /** Current layout viewport height. */
  viewportHeight: number;
  /** Current visual viewport height, or `null` without `visualViewport`. */
  visualViewportHeight: number | null;
}

/** The four approved width tiers from `docs/planning/contracts.md` §5.3.1. */
export const RESPONSIVE_BREAKPOINTS: readonly ResponsiveBreakpoint[] = [
  { tier: "compact", minWidth: 0, maxWidth: 599 },
  { tier: "medium", minWidth: 600, maxWidth: 1023 },
  { tier: "desktop", minWidth: 1024, maxWidth: 1439 },
  { tier: "wide", minWidth: 1440, maxWidth: null },
];

/** The six contract reference viewports with deterministic emulation metadata. */
export const RESPONSIVE_REFERENCE_VIEWPORTS: readonly ReferenceViewport[] = [
  {
    id: "360x640",
    useCase: "phone portrait",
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
    useCase: "phone landscape",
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
    useCase: "tablet",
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
    useCase: "narrow desktop window",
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
    useCase: "default desktop window",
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
    useCase: "wide desktop",
    width: 1920,
    height: 1080,
    tier: "wide",
    orientation: "landscape",
    pointer: "fine",
    hasTouch: false,
    isMobile: false,
  },
];

/** CSS media query for touch/coarse-pointer density (`docs/planning/contracts.md` §5.3.5). */
export const RESPONSIVE_COARSE_POINTER_QUERY = "(pointer: coarse)";

/** Minimum interactive target size in CSS pixels under `(pointer: coarse)`. */
export const RESPONSIVE_TOUCH_TARGET_MIN_PX = 44;

/** Minimum input text size in CSS pixels for touch-enabled mobile input behavior. */
export const RESPONSIVE_MOBILE_INPUT_MIN_FONT_PX = 16;

/** Exact mobile viewport meta content required by `docs/planning/contracts.md` §5.3.6. */
export const RESPONSIVE_VIEWPORT_META = "width=device-width, initial-scale=1.0, viewport-fit=cover";

/** Safe-area inset sides every shell surface must respect. */
export const RESPONSIVE_SAFE_AREA_INSETS = ["top", "right", "bottom", "left"] as const;

/** CSS `env(safe-area-inset-*)` expression per safe-area side. */
export const RESPONSIVE_SAFE_AREA_ENV: Readonly<
  Record<(typeof RESPONSIVE_SAFE_AREA_INSETS)[number], string>
> = {
  top: "env(safe-area-inset-top)",
  right: "env(safe-area-inset-right)",
  bottom: "env(safe-area-inset-bottom)",
  left: "env(safe-area-inset-left)",
};

/** Playwright spec file that owns the responsive viewport matrix (ACT-04). */
export const RESPONSIVE_SPEC_FILE = "responsive.spec.ts";

/** Glob used by the matrix projects to include and the default project to skip the matrix spec. */
export const RESPONSIVE_SPEC_GLOB = `**/${RESPONSIVE_SPEC_FILE}`;

/** Tolerance in CSS pixels for sub-pixel horizontal overflow rounding. */
export const RESPONSIVE_OVERFLOW_TOLERANCE_PX = 1;

/**
 * Classifies a layout viewport width into the approved responsive tier.
 *
 * @param width - layout viewport width in CSS pixels.
 * @returns `compact`, `medium`, `desktop` or `wide`.
 * @throws RangeError when the width is not a finite non-negative number.
 */
export function classifyViewportWidth(width: number): ResponsiveTier {
  if (!Number.isFinite(width) || width < 0) {
    throw new RangeError(`viewport width must be a finite non-negative number, got ${width}`);
  }
  const [compact, medium, desktop, wide] = RESPONSIVE_BREAKPOINTS;
  if (width < medium.minWidth) return compact.tier;
  if (width < desktop.minWidth) return medium.tier;
  if (width < wide.minWidth) return desktop.tier;
  return wide.tier;
}

/**
 * Derives portrait or landscape orientation from viewport dimensions.
 *
 * @param width - viewport width in CSS pixels.
 * @param height - viewport height in CSS pixels.
 * @returns `portrait` when height exceeds width, otherwise `landscape`.
 */
export function viewportOrientation(width: number, height: number): ViewportOrientation {
  return height > width ? "portrait" : "landscape";
}

/**
 * Finds one reference viewport by its stable matrix id.
 *
 * @param id - reference viewport id such as `"1280x800"`.
 * @returns a fresh copy of the matching reference viewport.
 * @throws Error when the id is not one of the six contract viewports.
 */
export function referenceViewport(id: string): ReferenceViewport {
  const viewport = RESPONSIVE_REFERENCE_VIEWPORTS.find((candidate) => candidate.id === id);
  if (!viewport) {
    throw new Error(`unknown responsive reference viewport: ${id}`);
  }
  return { ...viewport };
}

/**
 * Finds a reference viewport fixture by exact width and height.
 *
 * @param width - viewport width in CSS pixels.
 * @param height - viewport height in CSS pixels.
 * @returns the matching fixture, or `null` when the size is not a reference viewport.
 */
export function responsiveViewportFixtureForSize(
  width: number,
  height: number,
): ResponsiveViewportFixture | null {
  const viewport = RESPONSIVE_REFERENCE_VIEWPORTS.find(
    (candidate) => candidate.width === width && candidate.height === height,
  );
  if (!viewport) return null;
  return { ...viewport, layout: responsiveLayoutExpectation(viewport) };
}

/**
 * Builds the expected reflow behavior for a viewport tier and pointer kind.
 *
 * Below the desktop breakpoint (`compact` and `medium`), the dense affordances
 * reflow: single-pane backstage, horizontally scrolling tab strip, collapsed
 * template grid, stacked recent table and near-full-screen dialogs. Desktop and
 * wide keep the existing layout. Coarse-pointer contexts require `44px` targets.
 *
 * @param viewport - viewport tier and pointer kind (reference viewport or fixture).
 * @returns a fresh layout expectation object.
 */
export function responsiveLayoutExpectation(
  viewport: Pick<ReferenceViewport, "tier" | "pointer">,
): ResponsiveLayoutExpectation {
  const belowDesktop = viewport.tier === "compact" || viewport.tier === "medium";
  return {
    backstage: belowDesktop ? "single-pane" : "rail-pane",
    tabStrip: belowDesktop ? "horizontal-scroll" : "full-labels",
    templateGrid:
      viewport.tier === "compact"
        ? "single-column"
        : viewport.tier === "medium"
          ? "reduced-columns"
          : "existing-columns",
    recentTable: belowDesktop ? "stacked" : "table",
    dialogs: belowDesktop ? "near-full-screen" : "centered",
    minTouchTargetPx: viewport.pointer === "coarse" ? RESPONSIVE_TOUCH_TARGET_MIN_PX : null,
  };
}

/**
 * Builds fresh responsive fixtures for every reference viewport.
 *
 * Each call constructs new viewport and layout objects so tests cannot share
 * mutable fixture state across cases.
 *
 * @returns one fixture per contract reference viewport, in contract order.
 */
export function responsiveViewportFixtures(): ResponsiveViewportFixture[] {
  return RESPONSIVE_REFERENCE_VIEWPORTS.map((viewport) => ({
    ...viewport,
    layout: responsiveLayoutExpectation(viewport),
  }));
}

/**
 * Returns the deterministic Playwright project name for a reference viewport.
 *
 * @param viewport - reference viewport.
 * @returns `viewport-<id>` (for example `viewport-360x640`).
 */
export function responsiveProjectName(viewport: Pick<ReferenceViewport, "id">): string {
  return `viewport-${viewport.id}`;
}

/**
 * Builds deterministic Playwright context options for one reference viewport.
 *
 * Touch/coarse-pointer emulation is enabled only for phone and tablet
 * viewports (`360×640`, `640×360`, `768×1024`); narrow and desktop windows
 * emulate a fine mouse pointer. The device scale factor is fixed at `1` so
 * overflow and touch-target measurements stay in CSS pixels.
 *
 * @param viewport - reference viewport.
 * @returns fixed viewport, screen, scale, touch and mobile options.
 */
export function responsiveProjectUse(viewport: ReferenceViewport): ResponsiveProjectUse {
  return {
    viewport: { width: viewport.width, height: viewport.height },
    screen: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    hasTouch: viewport.hasTouch,
    isMobile: viewport.isMobile,
  };
}

/**
 * Builds one Playwright project per reference viewport, each scoped to the
 * responsive matrix spec so the existing suite is not multiplied sixfold.
 *
 * Existing specs stay on the default `chromium` 1280×800 project; these matrix
 * projects run `e2e/responsive.spec.ts` once per reference viewport including
 * `1280×800`.
 *
 * @returns six deterministic Playwright project definitions in contract order.
 */
export function responsiveMatrixProjects(): ResponsiveMatrixProject[] {
  return RESPONSIVE_REFERENCE_VIEWPORTS.map((viewport) => ({
    name: responsiveProjectName(viewport),
    testMatch: RESPONSIVE_SPEC_GLOB,
    use: responsiveProjectUse({ ...viewport }),
  }));
}

/**
 * Pure horizontal-overflow predicate with a small rounding tolerance.
 *
 * @param scrollWidth - measured document or body scroll width in CSS pixels.
 * @param availableWidth - available layout viewport width in CSS pixels.
 * @param tolerance - allowed rounding tolerance; defaults to `1px`.
 * @returns `true` when the content exceeds the available width beyond tolerance.
 */
export function hasHorizontalOverflow(
  scrollWidth: number,
  availableWidth: number,
  tolerance = RESPONSIVE_OVERFLOW_TOLERANCE_PX,
): boolean {
  return scrollWidth > availableWidth + tolerance;
}

/**
 * Checks whether a `meta[name="viewport"]` content string satisfies the mobile
 * contract from `docs/planning/contracts.md` §5.3.6.
 *
 * @param content - the meta content attribute value, or `null` when missing.
 * @returns `true` when `width=device-width`, `initial-scale=1.0` and
 *   `viewport-fit=cover` are all present.
 */
export function viewportMetaSatisfiesMobileContract(content: string | null): boolean {
  if (typeof content !== "string" || content.trim() === "") return false;
  const directives = new Map<string, string>();
  for (const part of content.split(",")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (!rawKey) continue;
    directives.set(rawKey.trim().toLowerCase(), rest.join("=").trim());
  }
  return (
    directives.get("width") === "device-width" &&
    directives.get("initial-scale") === "1.0" &&
    directives.get("viewport-fit") === "cover"
  );
}

/**
 * Returns the visible touch targets that fall below the minimum square size.
 *
 * Hidden or zero-size elements are ignored because they are not reachable
 * targets. A target passes only when both width and height meet the minimum.
 *
 * @param rects - measured interactive elements.
 * @param minPx - minimum width and height in CSS pixels; defaults to `44px`.
 * @returns the violating visible targets in input order.
 */
export function belowMinTouchTargets(
  rects: readonly TouchTargetRect[],
  minPx = RESPONSIVE_TOUCH_TARGET_MIN_PX,
): TouchTargetRect[] {
  return rects.filter((rect) => rect.visible && (rect.width < minPx || rect.height < minPx));
}

/**
 * Measures page-level horizontal overflow in the browser.
 *
 * Compares the largest root/body scroll width against the effective layout
 * viewport width with the documented `1px` rounding tolerance.
 *
 * @param page - Playwright page after navigation or a layout change.
 * @returns measured overflow metrics in CSS pixels.
 */
export async function measurePageOverflow(page: Page): Promise<PageOverflowMetrics> {
  return page.evaluate((tolerance) => {
    const root = document.documentElement;
    const body = document.body;
    const viewportWidth = window.innerWidth;
    const documentClientWidth = root.clientWidth;
    const documentScrollWidth = root.scrollWidth;
    const bodyScrollWidth = body ? body.scrollWidth : 0;
    const effectiveScrollWidth = Math.max(documentScrollWidth, bodyScrollWidth);
    const availableWidth = Math.min(viewportWidth, documentClientWidth);
    return {
      viewportWidth,
      documentClientWidth,
      documentScrollWidth,
      bodyScrollWidth,
      horizontalOverflow: effectiveScrollWidth > availableWidth + tolerance,
    };
  }, RESPONSIVE_OVERFLOW_TOLERANCE_PX);
}

/**
 * Asserts that the page has no horizontal overflow beyond the rounding tolerance.
 *
 * @param page - Playwright page after navigation or a layout change.
 * @param contextLabel - label included in the failure message.
 * @returns the measured overflow metrics when the assertion passes.
 * @throws Error when page-level horizontal overflow is detected.
 */
export async function assertNoHorizontalOverflow(
  page: Page,
  contextLabel = "page",
): Promise<PageOverflowMetrics> {
  const metrics = await measurePageOverflow(page);
  if (metrics.horizontalOverflow) {
    throw new Error(`horizontal overflow at ${contextLabel}: ${JSON.stringify(metrics)}`);
  }
  return metrics;
}

/**
 * Measures interactive targets matching a selector in the browser.
 *
 * Only visible non-zero boxes are reported as visible; hidden elements are
 * still returned with `visible: false` so callers can distinguish them.
 *
 * @param page - Playwright page with rendered controls.
 * @param selector - CSS selector for the interactive controls to measure.
 * @param limit - maximum number of matched elements to measure; defaults to `200`.
 * @returns measured targets in DOM order, rounded to two decimal CSS pixels.
 */
export async function measureTouchTargets(
  page: Page,
  selector: string,
  limit = 200,
): Promise<TouchTargetRect[]> {
  return page.evaluate(
    ({ selector: targetSelector, maxTargets }) => {
      const round = (value: number) => Math.round(value * 100) / 100;
      return Array.from(document.querySelectorAll(targetSelector))
        .slice(0, maxTargets)
        .map((element, index) => {
          const rect = element.getBoundingClientRect();
          const style = window.getComputedStyle(element);
          const visible =
            rect.width > 0 &&
            rect.height > 0 &&
            style.display !== "none" &&
            style.visibility !== "hidden";
          const text =
            element.getAttribute("aria-label") ??
            element.getAttribute("title") ??
            element.id ??
            element.textContent ??
            "";
          return {
            label: `${targetSelector}[${index}] ${text.trim().slice(0, 60)}`.trim(),
            width: round(rect.width),
            height: round(rect.height),
            visible,
          };
        });
    },
    { selector, maxTargets: limit },
  );
}

/**
 * Asserts that every visible control matching a selector is at least `44×44`
 * CSS pixels, the coarse-pointer touch-target contract.
 *
 * @param page - Playwright page with rendered controls.
 * @param selector - CSS selector for the interactive controls to measure.
 * @param minPx - minimum width and height in CSS pixels; defaults to `44px`.
 * @returns all measured targets when the assertion passes.
 * @throws Error listing every visible target below the minimum.
 */
export async function assertTouchTargetsAtLeast44(
  page: Page,
  selector: string,
  minPx = RESPONSIVE_TOUCH_TARGET_MIN_PX,
): Promise<TouchTargetRect[]> {
  const targets = await measureTouchTargets(page, selector);
  const violations = belowMinTouchTargets(targets, minPx);
  if (violations.length > 0) {
    throw new Error(
      `touch targets below ${minPx}px for ${selector}: ${JSON.stringify(violations)}`,
    );
  }
  return targets;
}

/**
 * Inspects the mobile viewport meta, safe-area insets, pointer media query and
 * visualViewport support in the browser.
 *
 * A temporary zero-size probe applies `env(safe-area-inset-*)` padding so the
 * resolved values can be read as CSS pixels; desktop environments resolve them
 * to `0`. The probe is removed before returning.
 *
 * @param page - Playwright page after navigation.
 * @returns the viewport, safe-area and pointer report.
 */
export async function inspectResponsiveViewport(page: Page): Promise<ResponsiveViewportReport> {
  return page.evaluate(() => {
    const meta = document.querySelector('meta[name="viewport"]');
    const viewportMeta = meta ? meta.getAttribute("content") : null;

    const probe = document.createElement("div");
    probe.setAttribute("data-zuro-safe-area-probe", "");
    probe.style.cssText = [
      "position: fixed",
      "top: 0",
      "left: 0",
      "width: 0",
      "height: 0",
      "visibility: hidden",
      "pointer-events: none",
      "padding-top: env(safe-area-inset-top)",
      "padding-right: env(safe-area-inset-right)",
      "padding-bottom: env(safe-area-inset-bottom)",
      "padding-left: env(safe-area-inset-left)",
    ].join(";");
    document.body.appendChild(probe);
    const computed = window.getComputedStyle(probe);
    const parsePixels = (value: string) => {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const report: ResponsiveViewportReport = {
      viewportMeta,
      safeAreaInsets: {
        top: parsePixels(computed.paddingTop),
        right: parsePixels(computed.paddingRight),
        bottom: parsePixels(computed.paddingBottom),
        left: parsePixels(computed.paddingLeft),
      },
      visualViewportSupported: typeof window.visualViewport !== "undefined",
      coarsePointer: window.matchMedia("(pointer: coarse)").matches,
      touchPoints: navigator.maxTouchPoints ?? 0,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      visualViewportHeight: window.visualViewport?.height ?? null,
    };
    probe.remove();
    return report;
  });
}

/**
 * Asserts the mobile viewport meta and safe-area readiness of the loaded page.
 *
 * Checks that `meta[name="viewport"]` carries `width=device-width`,
 * `initial-scale=1.0` and `viewport-fit=cover` and that every resolved
 * `env(safe-area-inset-*)` value is a finite non-negative pixel number.
 *
 * @param page - Playwright page after navigation.
 * @returns the inspected viewport report when the assertion passes.
 * @throws Error when the viewport meta or a safe-area inset is invalid.
 */
export async function assertMobileViewportContract(page: Page): Promise<ResponsiveViewportReport> {
  const report = await inspectResponsiveViewport(page);
  if (!viewportMetaSatisfiesMobileContract(report.viewportMeta)) {
    throw new Error(
      `mobile viewport meta must be "${RESPONSIVE_VIEWPORT_META}", got ${JSON.stringify(report.viewportMeta)}`,
    );
  }
  for (const side of RESPONSIVE_SAFE_AREA_INSETS) {
    const value = report.safeAreaInsets[side];
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(
        `safe-area-inset-${side} must resolve to a non-negative pixel value, got ${value}`,
      );
    }
  }
  return report;
}
