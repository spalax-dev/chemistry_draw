/**
 * Token-derived CSS custom properties consumed by the Ketcher accent override
 * in `src/ui/overrides.css`. `AppView` injects this stylesheet once, so the
 * typed palette in `tokens.ts` stays the single source of truth (ADR 0016,
 * `docs/conventions.md` §6.2).
 *
 * Ketcher bump check: verify the mapped variable names and the teal literals in
 * `src/ui/overrides.css` against any upgraded Ketcher bundle (ADR 0011).
 */

import { tokens } from "./tokens";

/**
 * `:root` custom properties mirroring the palette in {@link tokens}. Ketcher's
 * compiled stylesheets reference literal teal colours; `overrides.css` maps
 * them to these variables without touching `node_modules/`.
 */
export const PALETTE_CSS = `:root {
  --zuro-accent: ${tokens.color.accent};
  --zuro-accent-hover: ${tokens.color.accentHover};
  --zuro-accent-active: ${tokens.color.accentActive};
  --zuro-accent-light: ${tokens.color.accentLight};
  --zuro-accent-light-hover: ${tokens.color.accentLightHover};
  --zuro-accent-wash: ${tokens.color.accentWash};
  --zuro-link: ${tokens.color.link};
  --zuro-link-hover: ${tokens.color.linkHover};
  --zuro-success: ${tokens.color.success};
  --zuro-success-wash: ${tokens.color.successWash};
  --zuro-error: ${tokens.color.error};
  --zuro-error-wash: ${tokens.color.errorWash};
  --zuro-warning: ${tokens.color.warning};
  --zuro-warning-wash: ${tokens.color.warningWash};
  --zuro-text: ${tokens.color.text};
  --zuro-text-secondary: ${tokens.color.textSecondary};
  --zuro-muted: ${tokens.color.muted};
  --zuro-border: ${tokens.color.border};
  --zuro-surface: ${tokens.color.surface};
  --zuro-surface-subtle: ${tokens.color.surfaceSubtle};
  --zuro-page: ${tokens.color.page};
  --zuro-overlay: ${tokens.color.overlay};
}`;
