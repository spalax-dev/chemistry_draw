/**
 * Ketcher design tokens for the in-app dialogs and editor chrome. This is the
 * only palette the document UI may use; see `docs/conventions.md` §6.2 and
 * ADR 0016. Atom, bond, canvas and export colours stay Ketcher defaults.
 */
const color = {
  /** Zuro primary accent: focus rings, active controls and brand marks. */
  accent: "#3B82F6",
  /** Primary accent hover: primary button hover and tab hover text. */
  accentHover: "#2563EB",
  /** Primary accent pressed state. */
  accentActive: "#1D4ED8",
  /** Dark link blue for readable text links and active navigation labels. */
  link: "#1E40AF",
  /** Link hover: darker blue for hover/underline states. */
  linkHover: "#1E3A8A",
  /** Light Zuro accent: secondary accent and hover borders. */
  accentLight: "#60A5FA",
  /** Light accent hover: hover fill on accent controls. */
  accentLightHover: "#93C5FD",
  /** Low-emphasis accent wash (selected tiles, subtle highlights). */
  accentWash: "rgba(59,130,246,0.10)",
  error: "#ff4a4a",
  /** Wash under a hovered danger button. */
  errorWash: "rgba(255,74,74,0.08)",
  /** Valid validation badge: Ultramar success green. */
  success: "#15803D",
  /** Low-emphasis wash under a Valid badge. */
  successWash: "rgba(21,128,61,0.08)",
  /** Warning validation badge (amber); badges only. */
  warning: "#b26b00",
  /** Low-emphasis wash under a Warnings badge. */
  warningWash: "rgba(178,107,0,0.08)",
  text: "#333",
  textSecondary: "#585858",
  muted: "#7c7c7f",
  border: "#cad3dd",
  surface: "#ffffff",
  surfaceSubtle: "#eff2f5",
  /** Template-card preview wash; one step lighter than `surfaceSubtle`. */
  surfacePreview: "#fafbfc",
  page: "#f5f5f5",
  /** Ketcher's `.Modal-module_modalOverlay`; translucent so the editor stays visible. */
  overlay: "rgba(94,94,94,0.2)",
  /** Ketcher's `.Modal-module_hide`; the pre-fade state the overlay mounts at. */
  overlayHidden: "rgba(94,94,94,0.01)",
} as const;

/**
 * The typed palette and metrics every in-app surface reads, derived from the
 * constant above so it can never drift. The tab hover and dirty markers follow
 * the accent tokens.
 */
export const tokens = {
  color,
  /** Generic surfaces (buttons); dialogs use the `dialog` tokens below. */
  radius: "3px",
  borderWidth: "1px",
  shadow: "0 1px 1px rgba(202, 211, 221, 0.7)",
  /** Ketcher's `.Dialog-module_dialog` surface and `.Modal-module_animate` fade. */
  dialog: {
    radius: "8px",
    border: "none",
    shadow: "none",
    transition: "background-color 0.3s",
    /**
     * Ketcher's `.Modal-module_modalOverlay` in ketcher-react: a 10×10 SVG tile of
     * diagonal hairlines at 2% opacity, URI-escaped exactly as Ketcher ships it.
     */
    backdropPattern:
      "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10'%3E%3Cpath d='M0 10 10 0zm12-2-4 4zM-2 2l4-4z' stroke='%23555' stroke-width='2' stroke-opacity='.02'/%3E%3C/svg%3E",
    backdropRepeat: "repeat",
    backdropSize: "10px 10px",
  },
  /** Ketcher's document tab tokens (`docs/conventions.md` §6.6). */
  tab: {
    active: "#ffffff",
    regular: "#fff",
    hover: color.accentHover,
    content: "#eff2f5",
    border: "#cad3dd",
    text: "#333",
    dirty: color.accent,
    fontSize: "12px",
    radius: "3px",
  },
  fontFamily: "Roboto, Helvetica, Arial, sans-serif",
  fontSize: {
    title: "14px",
    body: "12px",
  },
  zIndex: {
    /** Popups anchored to the editor chrome, such as the File menu. */
    overlay: 1000,
    /**
     * The full-window backstage covers the editor; the document dialogs (Save
     * As, Export, errors) raise themselves above it with `dialog`.
     */
    backstage: 1100,
    dialog: 1200,
    loading: 9999,
  },
} as const;

/**
 * The read-only type of {@link tokens}: the closed palette and metrics every
 * in-app surface reads, derived from the constant so it can never drift.
 */
export type Tokens = typeof tokens;
