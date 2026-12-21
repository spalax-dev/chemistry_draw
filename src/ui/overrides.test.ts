import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { PALETTE_CSS } from "./paletteCss";
import { tokens } from "./tokens";

const OVERRIDES_CSS = readFileSync(
  fileURLToPath(new URL("./overrides.css", import.meta.url)),
  "utf8",
);
const OVERRIDES_NO_COMMENTS = OVERRIDES_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
/** Only the `{...}` bodies, so selector attribute literals are not colour declarations. */
const OVERRIDES_DECLARATIONS = Array.from(
  OVERRIDES_NO_COMMENTS.matchAll(/\{([^{}]*)\}/g),
  (match) => match[1],
).join("\n");
const APPVIEW_SOURCE = readFileSync(
  fileURLToPath(new URL("./AppView.tsx", import.meta.url)),
  "utf8",
);

const ESCAPE_REGEX = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The canonical Ultramar variables: variable name -> token value. Every one is
 * interpolated from `tokens`, so the CSS parity check fails if either drifts.
 */
const PALETTE_VARIABLES: Record<string, string> = {
  "--zuro-accent": tokens.color.accent,
  "--zuro-accent-hover": tokens.color.accentHover,
  "--zuro-accent-active": tokens.color.accentActive,
  "--zuro-accent-light": tokens.color.accentLight,
  "--zuro-accent-light-hover": tokens.color.accentLightHover,
  "--zuro-accent-wash": tokens.color.accentWash,
  "--zuro-link": tokens.color.link,
  "--zuro-link-hover": tokens.color.linkHover,
  "--zuro-success": tokens.color.success,
  "--zuro-success-wash": tokens.color.successWash,
  "--zuro-error": tokens.color.error,
  "--zuro-error-wash": tokens.color.errorWash,
  "--zuro-warning": tokens.color.warning,
  "--zuro-warning-wash": tokens.color.warningWash,
  "--zuro-text": tokens.color.text,
  "--zuro-text-secondary": tokens.color.textSecondary,
  "--zuro-muted": tokens.color.muted,
  "--zuro-border": tokens.color.border,
  "--zuro-surface": tokens.color.surface,
  "--zuro-surface-subtle": tokens.color.surfaceSubtle,
  "--zuro-page": tokens.color.page,
  "--zuro-overlay": tokens.color.overlay,
};

/** Ketcher's compiled teal accent family and the Ultramar variable each maps to. */
const KETCHER_ACCENT_MAPPINGS = [
  { literal: "#167782", variable: "--zuro-accent" },
  { literal: "#188794", variable: "--zuro-accent-hover" },
  { literal: "#00838F", variable: "--zuro-accent-hover" },
  { literal: "#005662", variable: "--zuro-accent-active" },
  { literal: "#4FB3BF", variable: "--zuro-accent-light" },
  { literal: "#43B5C0", variable: "--zuro-accent-light-hover" },
  { literal: "rgba(22,119,130,...)", variable: "--zuro-accent-wash" },
] as const;

/** Stable CSS-module class substrings carrying Ketcher's teal accent. */
const COVERED_CLASS_SUBSTRINGS = [
  "ActionButton-module_button",
  "InfoModal-module_ok",
  "Dialog-module_ok",
  "Select-module_dropdownList",
  "Select-module_selectContainer",
  "LoadingCircles-module_container",
  "ToggleButtonGroup-module_button",
  "MonomerCreationWizard-module_attachmentPointInfoIcon",
  "MonomerCreationWizard-module_buttonSubmit",
  "NaturalAnaloguePicker-module_gridItem",
  "AttachmentPointControls-module_highlight",
  "AttachmentPoint-module_removeButton",
  "About-module_about",
  "Input-module_slider",
  "ColorPicker-module_colorPickerInput",
  "ColorPicker-module_customToggleBtn",
  "ColorPicker-module_hexInput",
  "ColorPicker-module_deleteBtn",
  "ColorPicker-module_applyBtn",
  "Settings-module_button",
  "Settings-module_acsStyleButton",
  "Check-module_buttonPrimary",
  "Recognize-module_primaryButton",
  "Miew-module_applyButton",
  "Open-module_copyButton",
  "CDXStructuresViewer-module_menuListWrapper",
  "Tabs-module_tabs",
  "Save-module_formContainer",
  "Save-module_ok",
  "ButtonGenSet-module_button",
  "PeriodTable-module_addAtom",
  "RemoveFG-module_buttonOk",
  "rgroup-module_rgroup",
  "template-lib-module_inputContainer",
  "TemplateTable-module_td",
  "TemplateTable-module_button",
  "SpecialSymbolsList-module_button",
  "SpecialSymbolsButton-module_activeTextButton",
  "SpecialSymbolsButton-module_textButton",
  "TextButton-module_textButton",
  "PasteErrorModalBody-module_shortcut",
  "AbbreviationLookup-module_input",
  "AbbreviationLookup-module_searchIcon",
  "AbbreviationLookup-module_listBox",
  "Editor-module_editor",
] as const;

describe("paletteCss — token-derived variables", () => {
  it("emits every Ultramar variable from its token value", () => {
    for (const [variable, value] of Object.entries(PALETTE_VARIABLES)) {
      expect(PALETTE_CSS).toMatch(
        new RegExp(`${ESCAPE_REGEX(variable)}:\\s*${ESCAPE_REGEX(value)};`),
      );
    }
  });

  it("exposes the approved accent and success values as CSS variables", () => {
    expect(PALETTE_CSS).toContain("--zuro-accent: #3B82F6;");
    expect(PALETTE_CSS).toContain("--zuro-accent-hover: #2563EB;");
    expect(PALETTE_CSS).toContain("--zuro-accent-active: #1D4ED8;");
    expect(PALETTE_CSS).toContain("--zuro-accent-light: #60A5FA;");
    expect(PALETTE_CSS).toContain("--zuro-accent-light-hover: #93C5FD;");
    expect(PALETTE_CSS).toContain("--zuro-accent-wash: rgba(59,130,246,0.10);");
    expect(PALETTE_CSS).toContain("--zuro-link: #1E40AF;");
    expect(PALETTE_CSS).toContain("--zuro-link-hover: #1E3A8A;");
    expect(PALETTE_CSS).toContain("--zuro-success: #15803D;");
    expect(PALETTE_CSS).toContain("--zuro-success-wash: rgba(21,128,61,0.08);");
  });

  it("is injected once by AppView beside the toolbar icon styles", () => {
    expect(APPVIEW_SOURCE).toContain('import { PALETTE_CSS } from "./paletteCss";');
    expect(APPVIEW_SOURCE).toContain("<style>{PALETTE_CSS}</style>");
    expect(APPVIEW_SOURCE).toContain("<style>{TOOLBAR_ICON_STYLES}</style>");
  });
});

describe("overrides.css — Ketcher accent mapping", () => {
  it("documents each Ketcher teal literal next to its Ultramar variable", () => {
    for (const { literal, variable } of KETCHER_ACCENT_MAPPINGS) {
      expect(OVERRIDES_CSS).toMatch(
        new RegExp(`${ESCAPE_REGEX(literal)}[^\\n]*var\\(${ESCAPE_REGEX(variable)}\\)`, "i"),
      );
    }
  });

  it("maps rules to the variables and leaves no raw teal literal in a declaration", () => {
    const declarations = OVERRIDES_DECLARATIONS;
    for (const { literal, variable } of KETCHER_ACCENT_MAPPINGS) {
      expect(OVERRIDES_NO_COMMENTS).toContain(`var(${variable})`);
      if (literal.includes("...")) {
        expect(declarations.toLowerCase()).not.toContain("rgba(22,119,130");
      } else {
        expect(declarations.toLowerCase()).not.toContain(literal.toLowerCase());
      }
    }
    expect(declarations).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(declarations).not.toMatch(/\brgba?\s*\(/i);
  });

  it("keeps the two light mappings in the approved direction", () => {
    expect(OVERRIDES_NO_COMMENTS).toMatch(
      /\[class\*="InfoModal-module_ok"\]:hover[\s\S]*?\{[^}]*background-color:\s*var\(--zuro-accent-light\)/,
    );
    expect(OVERRIDES_NO_COMMENTS).toMatch(
      /\[class\*="AttachmentPointControls-module_highlight"\]\s*\{[^}]*outline-color:\s*var\(--zuro-accent-light-hover\)/,
    );
  });

  it("uses only variables the palette CSS defines", () => {
    const used = new Set(
      Array.from(OVERRIDES_NO_COMMENTS.matchAll(/var\((--zuro-[a-z-]+)\)/g), (m) => m[1]),
    );
    expect(used.size).toBeGreaterThan(0);
    for (const variable of used) {
      expect(PALETTE_CSS).toContain(`${variable}:`);
    }
  });

  it("covers the accent-bearing Ketcher modules by stable class-name substring", () => {
    for (const substring of COVERED_CLASS_SUBSTRINGS) {
      expect(OVERRIDES_NO_COMMENTS, substring).toContain(`class*="${substring}"`);
    }
  });

  it("keeps the Ketcher accent selectors scoped to app chrome", () => {
    expect(OVERRIDES_NO_COMMENTS).not.toMatch(/\.canvas\b/);
    expect(OVERRIDES_NO_COMMENTS).not.toMatch(/\.struct\b/);
    expect(OVERRIDES_NO_COMMENTS).not.toMatch(/\batom\b/);
    expect(OVERRIDES_NO_COMMENTS).not.toMatch(/\bbond\b/);
  });

  it("targets reachable Ketcher inline styled and SVG accents", () => {
    const inlineTargets = [
      { selector: 'input[data-testid="zoom-value"]', variable: "--zuro-accent-light-hover" },
      {
        selector: '[data-testid="copy-button-dropdown-triangle"]',
        variable: "--zuro-accent-active",
      },
      {
        selector: '[data-testid="top-toolbar"] button:hover:not(:disabled)',
        variable: "--zuro-accent",
      },
      { selector: '[data-testid="template-save-button"]', variable: "--zuro-accent" },
      {
        selector: '[data-testid="open-from-image-button"] svg [fill="#167782"]',
        variable: "--zuro-accent",
      },
      {
        selector: '[class*="AnalyzingFile-module_fileBox"] svg [fill="#005662"]',
        variable: "--zuro-accent-active",
      },
      {
        selector: '[data-testid="mark-as-connection-point"] svg [stroke="#43B5C0"]',
        variable: "--zuro-accent-light-hover",
      },
    ];

    for (const { selector, variable } of inlineTargets) {
      expect(OVERRIDES_NO_COMMENTS, selector).toMatch(
        new RegExp(`${ESCAPE_REGEX(selector)}[^{}]*\\{[^}]*var\\(${ESCAPE_REGEX(variable)}\\)`),
      );
    }
  });
});

describe("overrides.css — Imago version selector", () => {
  it("keeps hiding the unused Imago version label", () => {
    expect(OVERRIDES_NO_COMMENTS).toMatch(
      /label\[class\*="imagoVersion"\]\s*\{[^}]*display:\s*none\s*!important/,
    );
  });
});
