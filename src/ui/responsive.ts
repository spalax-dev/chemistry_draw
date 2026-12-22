/**
 * Responsive layout contract constants for the Zuro webview shell (ADR 0021,
 * `docs/planning/contracts.md` §5.3).
 *
 * Layout is classified by the layout viewport width in CSS pixels, not by
 * device name or user-agent: `compact` is below 600px, `medium` is 600–1023px,
 * `desktop` is 1024–1439px and `wide` is 1440px and above. The six contract
 * reference viewports are data values for tests and documentation; production
 * layout is driven by the matching media queries in `responsive.css`.
 *
 * Pointer density is independent of width: under `(pointer: coarse)` touch
 * targets are at least 44×44 CSS pixels and form inputs use 16px text to avoid
 * mobile zoom, while `pointer: fine` keeps the desktop density. Safe areas use
 * `env(safe-area-inset-*)` and the static viewport meta includes
 * `viewport-fit=cover` so notches, cutouts and home indicators never cover
 * controls. There is no interaction-mode setting or persisted layout state.
 */

/** Width tier selected from the layout viewport width in CSS pixels. */
export type ResponsiveTier = "compact" | "medium" | "desktop" | "wide";

/** One width tier from the responsive contract table. */
export interface ResponsiveBreakpoint {
  /** Stable tier name. */
  tier: ResponsiveTier;
  /** Inclusive lower bound in CSS pixels. */
  minWidth: number;
  /** Inclusive upper bound in CSS pixels, or `null` for the open `wide` tier. */
  maxWidth: number | null;
}

/** One reference viewport defined by the responsive contract. */
export interface ResponsiveReferenceViewport {
  /** Stable `WIDTHxHEIGHT` identifier. */
  id: string;
  /** Human-readable use case from the contract table. */
  useCase: string;
  /** Viewport width in CSS pixels. */
  width: number;
  /** Viewport height in CSS pixels. */
  height: number;
  /** Tier selected by the viewport width. */
  tier: ResponsiveTier;
}

/** The four approved width tiers; CSS media queries must match these bounds. */
export const RESPONSIVE_BREAKPOINTS: readonly ResponsiveBreakpoint[] = [
  { tier: "compact", minWidth: 0, maxWidth: 599 },
  { tier: "medium", minWidth: 600, maxWidth: 1023 },
  { tier: "desktop", minWidth: 1024, maxWidth: 1439 },
  { tier: "wide", minWidth: 1440, maxWidth: null },
];

/** The six contract reference viewports used by the viewport matrix. */
export const RESPONSIVE_REFERENCE_VIEWPORTS: readonly ResponsiveReferenceViewport[] = [
  { id: "360x640", useCase: "phone portrait", width: 360, height: 640, tier: "compact" },
  { id: "640x360", useCase: "phone landscape", width: 640, height: 360, tier: "medium" },
  { id: "768x1024", useCase: "tablet", width: 768, height: 1024, tier: "medium" },
  { id: "900x600", useCase: "narrow desktop window", width: 900, height: 600, tier: "medium" },
  { id: "1280x800", useCase: "default desktop window", width: 1280, height: 800, tier: "desktop" },
  { id: "1920x1080", useCase: "wide desktop", width: 1920, height: 1080, tier: "wide" },
];

/** Minimum interactive target size in CSS pixels under `(pointer: coarse)`. */
export const RESPONSIVE_TOUCH_TARGET_MIN_PX = 44;

/** Minimum form-control text size in CSS pixels under `(pointer: coarse)`. */
export const RESPONSIVE_MOBILE_INPUT_FONT_PX = 16;

/** Exact mobile viewport meta content required by the viewport contract. */
export const RESPONSIVE_VIEWPORT_META = "width=device-width, initial-scale=1.0, viewport-fit=cover";

/** CSS media query for touch/coarse-pointer density. */
export const RESPONSIVE_COARSE_POINTER_QUERY = "(pointer: coarse)";

/** Safe-area inset sides every shell surface respects. */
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
