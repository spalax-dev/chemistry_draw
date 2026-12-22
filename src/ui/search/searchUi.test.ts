import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { CUSTOM_BUTTONS } from "../toolbarIcons";

function readSource(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
}

const DIALOG = readSource("../SearchDialog.tsx");
const CARD = readSource("./SearchResultCard.tsx");
const PREVIEW = readSource("./SearchPreview.tsx");
const NOTICE = readSource("./SearchNotice.tsx");
const ALERT = readSource("./SearchAlert.tsx");
const KETCHER_OPTIONS = readSource("../../services/ketcherOptions.ts");
const SEARCH_CONTROLLER = readSource("../../controllers/searchController.ts");
const SEARCH_INTEGRATION = readSource("../../app/useSearchIntegration.ts");
const APP_VIEW = readSource("../AppView.tsx");
const APP_SHELL = readSource("../../app/useAppShell.ts");
const MODEL_INTEGRATION = readSource("../../app/useModelIntegration.ts");
const DIALOGS = readSource("../../app/hooks/useDialogs.ts");

describe("search toolbar entry contract", () => {
  it("declares the zuro:search button with the Search title", () => {
    expect(
      CUSTOM_BUTTONS.some((button) => button.id === "zuro:search" && button.title === "Search"),
    ).toBe(true);
  });

  it("dispatches zuro:search to open the Search dialog", () => {
    expect(MODEL_INTEGRATION).toMatch(/case\s+["']zuro:search["']\s*:[\s\S]{0,120}?openSearch\(\)/);
  });

  it("wires the search integration from the app shell and renders the dialog from AppView", () => {
    expect(APP_SHELL).toMatch(/useSearchIntegration\(/);
    expect(APP_VIEW).toMatch(
      /import\s*\{[\s\S]*?SearchDialog[\s\S]*?\}\s*from\s*["']\.\/SearchDialog["']/,
    );
    expect(APP_VIEW).toMatch(/\{searchOpen\s*&&\s*\(\s*<SearchDialog\b/);
    expect(APP_VIEW).toMatch(/onClose=\{closeSearch\}/);
    expect(APP_VIEW).toMatch(/onChoose=\{[\s\S]{0,120}?chooseSearchResult/);
  });

  it("counts the Search dialog as an app dialog so document shortcuts are skipped", () => {
    expect(DIALOGS).toMatch(/\bsearchOpen\b/);
    expect(DIALOGS).toMatch(/dialogsOpen\s*=[\s\S]{0,400}?searchOpen/);
  });
});

describe("Search dialog presentation contract", () => {
  it("uses the app Dialog with the documented accessible names and a text input", () => {
    expect(DIALOG).toMatch(/title="Search molecules"/);
    expect(DIALOG).toMatch(/aria-label="Search query"/);
    expect(DIALOG).toMatch(/type="text"/);
    expect(DIALOG).toMatch(/onCancel=\{onClose\}/);
  });

  it("renders the persistent disclosure unconditionally and the first-use notice non-blockingly", () => {
    expect(DIALOG).toMatch(/\{disclosure\}/);
    expect(DIALOG).not.toMatch(/noticeSeen\s*&&[\s\S]{0,200}?\{disclosure\}/);
    expect(DIALOG).toMatch(/!noticeSeen\s*\?/);
    expect(DIALOG).toMatch(/<SearchNotice\b/);
    expect(DIALOG).toMatch(/onDismiss=\{onDismissNotice\}/);
    expect(NOTICE).toMatch(/\{notice\.title\}/);
    expect(NOTICE).toMatch(/\{notice\.body\}/);
    expect(NOTICE).toMatch(/notice\.dismissLabel/);
    expect(NOTICE).not.toMatch(/<Dialog\b|role="dialog"|aria-modal/);
  });

  it("offers Clear cache, Close and non-blocking alert/result/empty states", () => {
    expect(DIALOG).toMatch(/Clear cache/);
    expect(DIALOG).toMatch(/>\s*Close\s*</);
    expect(DIALOG).toMatch(/<SearchAlert\b/);
    expect(DIALOG).toMatch(/<SearchResultCard\b/);
    expect(DIALOG).toMatch(/role="status"/);
    expect(ALERT).toMatch(/role="alert"/);
    expect(ALERT).toMatch(/formatSearchError\(/);
  });

  it("keeps the UI free of native alerts, raw JSON, network calls or canvas replacement", () => {
    for (const [name, source] of [
      ["SearchDialog", DIALOG],
      ["SearchResultCard", CARD],
      ["SearchPreview", PREVIEW],
      ["SearchNotice", NOTICE],
      ["SearchAlert", ALERT],
    ] as const) {
      const code = stripComments(source);
      expect(code, name).not.toMatch(/\bwindow\.alert\b|\bwindow\.confirm\b|\balert\(/);
      expect(code, name).not.toMatch(/\bJSON\.stringify\b/);
      expect(code, name).not.toMatch(/\bfetch\s*\(/);
      expect(code, name).not.toMatch(/\bsetMolecule\b/);
      expect(code, name).not.toMatch(/@tauri-apps\//);
    }
  });
});

describe("result card presentation contract", () => {
  it("shows preview, name, source label, metadata, Place and Star/Unstar controls", () => {
    expect(CARD).toMatch(/searchResultSourceLabel\(/);
    expect(CARD).toMatch(/searchResultMetadata\(/);
    expect(CARD).toMatch(/<SearchPreview\b/);
    expect(CARD).toMatch(/>\s*Place\s*</);
    expect(CARD).toMatch(/result\.source === "pubchem"/);
    expect(CARD).toMatch(/result\.starred \? "Unstar" : "Star"/);
    expect(PREVIEW).toMatch(/No preview/);
    expect(PREVIEW).toMatch(/Rendering/);
    expect(PREVIEW).toMatch(/useSearchPreview\(source, renderPreview\)/);
    expect(PREVIEW).toMatch(/render\(source\)/);
  });
});

describe("search placement seam contract", () => {
  it("converts online SMILES through Indigo and arms Ketcher's template tool", () => {
    const code = stripComments(KETCHER_OPTIONS);
    expect(KETCHER_OPTIONS).toMatch(/export\s+async\s+function\s+armSearchResult\b/);
    expect(KETCHER_OPTIONS).toMatch(/export\s+async\s+function\s+convertSmilesToKet\b/);
    expect(KETCHER_OPTIONS).toMatch(/export\s+function\s+armTemplateTool\b/);
    expect(KETCHER_OPTIONS).toContain("chemical/x-indigo-ket");
    expect(KETCHER_OPTIONS).toContain("indigo/convert");
    expect(KETCHER_OPTIONS).toMatch(/deserializeMicromolecules\(/);
    expect(KETCHER_OPTIONS).toMatch(/type:\s*["']ACTION["']/);
    expect(KETCHER_OPTIONS).toMatch(/tool:\s*["']template["']/);
    expect(KETCHER_OPTIONS).toMatch(/opts:\s*template/);
    expect(code).not.toMatch(/\bsetMolecule\b/);
    expect(code).not.toMatch(/\bcreateTab\b|\baddTab\b|\bopenTab\b/);
  });

  it("opens the dialog through the controller, cancelling the armed tool and never touching tabs", () => {
    const controller = stripComments(SEARCH_CONTROLLER);
    const integration = stripComments(SEARCH_INTEGRATION);
    expect(SEARCH_CONTROLLER).toMatch(/export\s+function\s+createSearchController\b/);
    expect(controller).toMatch(/cancelActiveTool\(/);
    expect(controller).toMatch(/setSearchOpen\(true\)/);
    expect(controller).toMatch(/showError\(/);
    expect(controller).not.toMatch(/\bsetMolecule\b/);
    expect(controller).not.toMatch(/\bcreateTab\b|\baddTab\b|\bopenTab\b/);
    expect(integration).toMatch(/useSearch\(/);
    expect(integration).toMatch(/createSearchController\(/);
    expect(integration).toMatch(/armSearchResult\(/);
    expect(integration).toMatch(/convertSmilesToKet\(/);
    expect(integration).toMatch(/generateImage\(/);
    expect(integration).toMatch(/previewKetWithoutSgroups\(/);
    expect(integration).not.toMatch(/\bsetMolecule\b/);
    expect(integration).not.toMatch(/\bcreateTab\b|\baddTab\b|\bopenTab\b/);
    expect(integration).not.toMatch(/\bfetch\s*\(/);
    expect(integration).not.toMatch(/@tauri-apps\//);
  });
});
