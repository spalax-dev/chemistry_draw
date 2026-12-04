import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const TEMPLATE_LIBRARY_SOURCE = readFileSync(
  new URL("./core/templateLibrary.ts", import.meta.url),
  "utf8",
);

/**
 * The Welcome pane always shows exactly four cards, independent of the viewport
 * width (`docs/architecture.md` §5.11): the count is the exported
 * `TEMPLATE_CARD_COUNT` and there is no width breakpoint table.
 */
describe("TEMPLATE_CARD_COUNT", () => {
  it("exports the constant from the template library", async () => {
    const library = await import("./core/templateLibrary");

    expect("TEMPLATE_CARD_COUNT" in library).toBe(true);
    expect(library.TEMPLATE_CARD_COUNT).toBe(4);
  });

  it("removes the width breakpoint helper from the template library", () => {
    expect(TEMPLATE_LIBRARY_SOURCE).not.toMatch(/templateCountForWidth/);
  });

  it("samples at most four cards whatever the library size", async () => {
    const { sampleTemplates, TEMPLATE_CARD_COUNT } = await import("./core/templateLibrary");

    for (const size of [1, 4, 7, 40]) {
      const entries = Array.from({ length: size }, (_, index) => ({ id: `template-${index}` }));
      const picked = sampleTemplates(entries, TEMPLATE_CARD_COUNT, seededRandom(size));

      expect(picked.length).toBe(Math.min(size, 4));
      expect(picked.length).toBeLessThanOrEqual(4);
      expect(new Set(picked.map((entry) => entry.id)).size).toBe(picked.length);
    }
  });
});

/** A small deterministic PRNG so the sampling tests never depend on `Math.random`. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * No DOM test runner exists, so the card contract is checked against the
 * source: previews are rendered by Ketcher (`<img>` from `generateImage`, never
 * an inline drawing or a raster asset) and the cards stay inert until the
 * editor can load a structure (`docs/testing.md`, `docs/conventions.md` §6.8).
 */
const TEMPLATE_CARD_SOURCE = readFileSync(
  new URL("./ui/backstage/TemplateCard.tsx", import.meta.url),
  "utf8",
);

const WELCOME_SECTION_SOURCE = readFileSync(
  new URL("./ui/backstage/WelcomeSection.tsx", import.meta.url),
  "utf8",
);

const APP_SOURCE = readFileSync(new URL("./ui/AppView.tsx", import.meta.url), "utf8");

const COMMANDS_SOURCE = readFileSync(new URL("./app/useAppCommands.ts", import.meta.url), "utf8");

const BACKSTAGE_CONTROLLER_SOURCE = readFileSync(
  new URL("./controllers/backstageController.ts", import.meta.url),
  "utf8",
);

const BACKSTAGE_UI_SOURCE = readFileSync(
  new URL("./ui/backstage/Backstage.tsx", import.meta.url),
  "utf8",
);

/**
 * The Welcome grid is a pure function of the viewport width and an injected
 * RNG, re-drawn on mount and whenever the breakpoint changes
 * (`docs/architecture.md` §5.11, `docs/testing.md` §5.1). No DOM test runner
 * exists, so the pane wiring is checked against the source: a map over a fixed
 * four-card list, a missing resize listener or an unkeyed `useMemo` must each
 * fail these assertions.
 */
describe("welcome responsive template wiring", () => {
  it("imports the sampling helper and the fixed card count; entries arrive as props", () => {
    expect(WELCOME_SECTION_SOURCE).not.toMatch(
      /import\s*\{[^}]*\}\s*from\s*["']\.\.\/\.\.\/templates["']/,
    );
    expect(WELCOME_SECTION_SOURCE).not.toMatch(/\bTEMPLATES\b/);
    expect(WELCOME_SECTION_SOURCE).not.toMatch(/\bpickTemplates\b/);
    expect(WELCOME_SECTION_SOURCE).toMatch(
      /import\s*\{[^}]*\bsampleTemplates\b[^}]*\}\s*from\s*["']\.\.\/\.\.\/core\/templateLibrary["']/,
    );
    expect(WELCOME_SECTION_SOURCE).toMatch(
      /import\s*\{[^}]*\bTEMPLATE_CARD_COUNT\b[^}]*\}\s*from\s*["']\.\.\/\.\.\/core\/templateLibrary["']/,
    );
    expect(WELCOME_SECTION_SOURCE).toMatch(/templates\??:/);
    expect(WELCOME_SECTION_SOURCE).toMatch(/renderPreview\??:/);
  });

  it("has no viewport width state or resize listener", () => {
    expect(WELCOME_SECTION_SOURCE).not.toMatch(/templateCountForWidth/);
    expect(WELCOME_SECTION_SOURCE).not.toMatch(/innerWidth/);
    expect(WELCOME_SECTION_SOURCE).not.toMatch(/addEventListener\(\s*["']resize["']/);
    expect(WELCOME_SECTION_SOURCE).not.toMatch(/removeEventListener\(\s*["']resize["']/);
  });

  it("samples the fixed four-card count with the mount RNG", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(/const \[random\] = useState\(\(\) => Math\.random\)/);
    expect(WELCOME_SECTION_SOURCE).toMatch(
      /const visibleTemplates = useMemo\(\s*\(\)\s*=>\s*sampleTemplates\(templates,\s*TEMPLATE_CARD_COUNT,\s*random\),\s*\[templates,\s*random\],?\s*\)/,
    );
  });

  it("renders the sampled subset, never a hardcoded four-card list", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(/visibleTemplates\.map\(/);
    expect(WELCOME_SECTION_SOURCE).not.toMatch(/const visibleTemplates = \[/);
    expect(WELCOME_SECTION_SOURCE).not.toMatch(
      /\[[^\]]*["']benzene["'][^\]]*["']cyclopentadiene["']/,
    );
    expect(WELCOME_SECTION_SOURCE).not.toMatch(/TEMPLATES\.slice\(\s*0\s*,\s*4\s*\)/);
  });

  it("renders the More templates button and the Back to editor action", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(/More templates/);
    expect(WELCOME_SECTION_SOURCE).toMatch(/onClick=\{[^}]*onMoreTemplates/);
    expect(WELCOME_SECTION_SOURCE).toMatch(/Back to editor/);
    expect(WELCOME_SECTION_SOURCE).toMatch(/onClick=\{onBackToEditor\}/);
  });
});

describe("template card previews", () => {
  it("renders Ketcher's preview as an image, never an inline structure drawing", () => {
    expect(TEMPLATE_CARD_SOURCE).toMatch(/<img\b/);
    expect(TEMPLATE_CARD_SOURCE).toContain("preview.url");
    expect(TEMPLATE_CARD_SOURCE).not.toMatch(/<text\b/);
    expect(TEMPLATE_CARD_SOURCE).not.toMatch(/strokeWidth=\{1\.5\}|stroke-width="1\.5"/);

    // Exactly one inline SVG exists, and it is the loading spinner: the source
    // may not hand-author a structure anywhere on the card.
    expect(TEMPLATE_CARD_SOURCE.match(/<svg\b/g) ?? []).toHaveLength(1);

    const previewAreaStart = TEMPLATE_CARD_SOURCE.indexOf("function TemplatePreviewArea");
    expect(previewAreaStart).toBeGreaterThan(-1);
    const previewAreaEnd = TEMPLATE_CARD_SOURCE.indexOf("\nexport interface TemplateCardProps");
    expect(previewAreaEnd).toBeGreaterThan(previewAreaStart);

    const svgIndex = TEMPLATE_CARD_SOURCE.indexOf("<svg");
    expect(svgIndex).toBeGreaterThan(previewAreaStart);
    expect(svgIndex).toBeLessThan(previewAreaEnd);

    const previewArea = TEMPLATE_CARD_SOURCE.slice(previewAreaStart, previewAreaEnd);
    const spinnerStart = previewArea.indexOf("<svg");
    const spinnerEnd = previewArea.indexOf("</svg>", spinnerStart);
    expect(spinnerStart).toBeGreaterThan(-1);
    expect(spinnerEnd).toBeGreaterThan(spinnerStart);

    const spinner = previewArea.slice(spinnerStart, spinnerEnd + "</svg>".length);
    expect(spinner).toContain("animateTransform");
    expect(spinner).toContain("<circle");

    // Outside the spinner block the card draws no vector primitives at all.
    const outsideSpinner = TEMPLATE_CARD_SOURCE.replace(spinner, "");
    for (const primitive of [/<path\b/, /<polygon\b/, /<circle\b/, /<text\b/]) {
      expect(outsideSpinner).not.toMatch(primitive);
    }
  });

  it("shows only Ketcher-produced previews, never a bundled raster asset", () => {
    expect(TEMPLATE_CARD_SOURCE).not.toMatch(/<image\b/i);
    expect(TEMPLATE_CARD_SOURCE).not.toMatch(/data:image/i);
    expect(TEMPLATE_CARD_SOURCE).not.toMatch(/\.(png|jpe?g|gif|webp)\b/i);
  });

  it("draws no hand-positioned heteroatom labels", () => {
    expect(TEMPLATE_CARD_SOURCE).not.toMatch(/<text\b/);
    expect(TEMPLATE_CARD_SOURCE).not.toMatch(/fontSize=\{10\}/);
    expect(TEMPLATE_CARD_SOURCE).not.toMatch(/fill=\{tokens\.color\.textSecondary\}/);
  });
});

/**
 * While the deferred library build lands the grid paints placeholder cards, not
 * a curated or partial set (`docs/architecture.md` §5.11, `docs/conventions.md`
 * §6.8). No DOM runner exists, so the count and the inert wiring are pinned
 * against the source: a hardcoded skeleton count, a missing `aria-hidden` or a
 * clickable skeleton must each fail.
 */
describe("welcome template skeletons", () => {
  it("renders exactly four skeletons from TEMPLATE_CARD_COUNT", async () => {
    const { TEMPLATE_CARD_COUNT } = await import("./core/templateLibrary");

    expect(TEMPLATE_CARD_COUNT).toBe(4);
    expect(WELCOME_SECTION_SOURCE).toMatch(
      /Array\.from\(\s*\{\s*length:\s*TEMPLATE_CARD_COUNT\s*\}/,
    );

    const loadingStart = WELCOME_SECTION_SOURCE.indexOf("{templatesLoading && (");
    expect(loadingStart).toBeGreaterThan(-1);
    const loadingEnd = WELCOME_SECTION_SOURCE.indexOf("{!templatesLoading &&", loadingStart);
    expect(loadingEnd).toBeGreaterThan(loadingStart);
    const skeletonBlock = WELCOME_SECTION_SOURCE.slice(loadingStart, loadingEnd);

    expect(skeletonBlock).toMatch(/<TemplateSkeletonCard\b/);
    expect(skeletonBlock).not.toMatch(/onClick/);
  });

  it("keeps the skeleton cards aria-hidden and non-interactive", () => {
    const cardStart = WELCOME_SECTION_SOURCE.indexOf("function TemplateSkeletonCard");
    expect(cardStart).toBeGreaterThan(-1);
    const cardEnd = WELCOME_SECTION_SOURCE.indexOf("const RECENT_HEADER", cardStart);
    expect(cardEnd).toBeGreaterThan(cardStart);
    const skeletonCard = WELCOME_SECTION_SOURCE.slice(cardStart, cardEnd);

    expect(skeletonCard).toMatch(/aria-hidden="true"/);
    expect(skeletonCard).toMatch(/<div\b/);
    expect(skeletonCard).not.toMatch(/<button\b/);
    expect(skeletonCard).not.toMatch(/onClick/);
  });
});

describe("template cards before the editor is ready", () => {
  it("takes a disabled prop, reports it and ignores the click", () => {
    expect(TEMPLATE_CARD_SOURCE).toMatch(/disabled\??:/);
    expect(TEMPLATE_CARD_SOURCE).toContain("aria-disabled");
    expect(TEMPLATE_CARD_SOURCE).toMatch(/if\s*\(\s*disabled\s*\)\s*return/);
  });

  it("is wired from Backstage through the editor readiness", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(/disabled\??:/);
    expect(WELCOME_SECTION_SOURCE).toMatch(/<TemplateCard[\s\S]{0,200}?disabled=\{/);
    expect(BACKSTAGE_UI_SOURCE).toMatch(/editorReady\??:/);
    expect(BACKSTAGE_UI_SOURCE).toMatch(
      /<WelcomeSection[\s\S]{0,400}?disabled=\{!\s*editorReady\s*\}/,
    );
    expect(APP_SOURCE).toMatch(/<Backstage[\s\S]{0,3000}?editorReady=\{ready\}/);
  });
});

describe("template insert failure", () => {
  it("restores the active tab into the editor after a mid-insert failure", () => {
    const insertStart = BACKSTAGE_CONTROLLER_SOURCE.indexOf(
      "async insertTemplate(template: LibraryTemplate): Promise<void> {",
    );

    expect(insertStart).toBeGreaterThan(-1);
    const insertSource = BACKSTAGE_CONTROLLER_SOURCE.slice(insertStart);
    const catchStart = insertSource.indexOf("} catch (error) {");
    const catchSource = insertSource.slice(catchStart);

    expect(catchStart).toBeGreaterThan(-1);
    expect(catchSource).toContain("loadTabIntoEditor(activeTab(");
    expect(catchSource).not.toContain("setBackstageOpen(false)");
  });
});

/**
 * **More templates** closes the overlay and opens Ketcher's real Structure
 * Library through `src/services/ketcherOptions.ts` (`docs/architecture.md` §5.11). There
 * is no DOM test runner, so the pane/wiring and the dispatched action are
 * checked against the source.
 */
const KETCHER_OPTIONS_URL = new URL("./services/ketcherOptions.ts", import.meta.url);

function ketcherOptionsSource(): string {
  return existsSync(KETCHER_OPTIONS_URL) ? readFileSync(KETCHER_OPTIONS_URL, "utf8") : "";
}

describe("welcome More templates", () => {
  it("renders a More templates button beside the TEMPLATES heading", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(/More templates/);
    expect(WELCOME_SECTION_SOURCE).toMatch(/onMoreTemplates\??:/);
    expect(WELCOME_SECTION_SOURCE).toMatch(/onClick=\{[^}]*onMoreTemplates/);
  });

  it("keeps the More templates button disabled until the editor is ready", () => {
    const labelIndex = WELCOME_SECTION_SOURCE.indexOf("More templates");
    const button = WELCOME_SECTION_SOURCE.slice(
      Math.max(0, labelIndex - 300),
      labelIndex + "More templates".length,
    );

    expect(labelIndex).toBeGreaterThan(-1);
    expect(button).toMatch(/disabled=\{/);
    expect(button).toMatch(/onMoreTemplates/);
  });

  it("passes onMoreTemplates from the backstage", () => {
    expect(BACKSTAGE_UI_SOURCE).toMatch(/onMoreTemplates\??:/);
    expect(BACKSTAGE_UI_SOURCE).toMatch(/<WelcomeSection[\s\S]{0,600}?onMoreTemplates=\{/);
  });

  it("closes the backstage before opening the structure library", () => {
    expect(COMMANDS_SOURCE).toMatch(
      /import\s*\{[^}]*openStructureLibrary[^}]*\}\s*from\s*["']\.\.\/services\/ketcherOptions["']/,
    );
    expect(BACKSTAGE_CONTROLLER_SOURCE).toMatch(
      /handleMoreTemplates[\s\S]{0,120}?setBackstageOpen\(false\);[\s\S]{0,400}?openStructureLibrary\(/,
    );
    expect(APP_SOURCE).toMatch(/<Backstage[\s\S]{0,3000}?onMoreTemplates=\{/);
  });

  it("ships the ketcherOptions helper module", () => {
    expect(existsSync(KETCHER_OPTIONS_URL)).toBe(true);
    expect(ketcherOptionsSource()).toMatch(/export\s+function\s+openStructureLibrary\b/);
  });

  it("dispatches MODAL_OPEN for the templates dialog with a null tab", () => {
    const source = ketcherOptionsSource();

    expect(source).not.toBe("");
    expect(source).toMatch(/type:\s*["']MODAL_OPEN["']/);
    expect(source).toMatch(/name:\s*["']templates["']/);
    expect(source).toMatch(/prop:\s*\{/);
    expect(source).toMatch(/tab:\s*null/);
    expect(source).toMatch(/dispatch\(/);
    expect(source).toMatch(/store/i);
  });
});

/**
 * **Back to editor** is the first primary Welcome action when tabs exist, and it
 * only closes the overlay (`docs/architecture.md` §5.11).
 */
describe("welcome Back to editor", () => {
  it("derives hasDocument from the tab set with isUntouchedTab", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(/tabs\??:/);
    expect(WELCOME_SECTION_SOURCE).toMatch(
      /import\s*\{[^}]*\bisUntouchedTab\b[^}]*\}\s*from\s*["']\.\.\/\.\.\/core\/tabs["']/,
    );
    expect(WELCOME_SECTION_SOURCE).toMatch(
      /const hasDocument = tabs\.tabs\.some\(\s*\(tab\) => !isUntouchedTab\(tab\)\s*\)/,
    );
    expect(WELCOME_SECTION_SOURCE).not.toMatch(/tabs\.tabs\.length\s*>\s*0/);
  });

  it("shows the primary Back to editor only when a document exists", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(/\{hasDocument \? \(/);
    expect(WELCOME_SECTION_SOURCE).toMatch(
      /<Button variant="primary"[\s\S]{0,160}?onClick=\{onBackToEditor\}/,
    );
  });

  it("makes Blank canvas primary only when no document exists", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(/variant=\{hasDocument \? "secondary" : "primary"\}/);
  });

  it("labels the action with tabTitle so the dirty marker shows", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(
      /import\s*\{[^}]*tabTitle[^}]*\}\s*from\s*["']\.\.\/\.\.\/core\/tabs["']/,
    );
    expect(WELCOME_SECTION_SOURCE).toMatch(
      /Back to editor — \{[^}]*tabTitle\(|`Back to editor — \$\{[^}]*tabTitle\(/,
    );
    expect(WELCOME_SECTION_SOURCE).toMatch(/activeTab\(/);
  });

  it("calls the provided return handler", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(/onBackToEditor/);
    expect(WELCOME_SECTION_SOURCE).toMatch(/onClick=\{onBackToEditor\}/);
  });

  it("is wired from Backstage with the tab set and the close handler", () => {
    expect(BACKSTAGE_UI_SOURCE).toMatch(/<WelcomeSection[\s\S]{0,600}?tabs=\{tabs\}/);
    expect(BACKSTAGE_UI_SOURCE).toMatch(/<WelcomeSection[\s\S]{0,600}?onBackToEditor=\{onClose\}/s);
  });
});

describe("backstage default Welcome reset", () => {
  it("initializes the section from DEFAULT_BACKSTAGE_SECTION", () => {
    expect(BACKSTAGE_UI_SOURCE).toMatch(
      /useState<BackstageSectionId>\(DEFAULT_BACKSTAGE_SECTION\)/,
    );
  });

  it("is unmounted on close so the next open starts on Welcome", () => {
    expect(APP_SOURCE).toMatch(/\{backstageOpen && \(\s*<Backstage\b/);
  });
});

/**
 * The top bar carries only the logo and the `Chemistry Draw` title; the rail's
 * **Back to editor** is the only way out (`docs/architecture.md` §5.11). There
 * is no DOM test runner, so the absence is checked against the source slice of
 * the `<header>`.
 */
describe("backstage top bar", () => {
  function between(source: string, startMarker: string, endMarker: string): string {
    const start = source.indexOf(startMarker);
    expect(start).toBeGreaterThan(-1);

    const end = source.indexOf(endMarker, start + startMarker.length);
    expect(end).toBeGreaterThan(start);
    return source.slice(start, end);
  }

  it("contains no Back to Editor control", () => {
    const topBar = between(BACKSTAGE_UI_SOURCE, "<header style={TOP_BAR}>", "</header>");

    expect(topBar).not.toMatch(/Back to [Ee]ditor/);
    expect(topBar).not.toMatch(/onClose/);
    expect(topBar).not.toMatch(/←|u2190|&larr;/);
  });

  it("keeps the rail's Back to editor as the close control", () => {
    const footer = between(BACKSTAGE_UI_SOURCE, "<div style={RAIL_FOOTER}>", "</div>");

    expect(footer).toMatch(/Back to editor/);
    expect(footer).not.toMatch(/Exit Backstage/);
    expect(footer).toMatch(/onClick=\{onClose\}/);
  });
});

/**
 * The Open pane is the renamed Recent pane: no DOM test runner exists, so the
 * no-preview rule and the rename are checked against the source
 * (`docs/architecture.md` §5.11).
 */
const OPEN_SECTION_URL = new URL("./ui/backstage/OpenSection.tsx", import.meta.url);

const RECENT_SECTION_URL = new URL("./ui/backstage/RecentSection.tsx", import.meta.url);

function openSectionSource(): string {
  return existsSync(OPEN_SECTION_URL) ? readFileSync(OPEN_SECTION_URL, "utf8") : "";
}

describe("backstage Open pane", () => {
  it("ships a dedicated OpenSection module", () => {
    expect(existsSync(OPEN_SECTION_URL)).toBe(true);
  });

  it("no longer ships the RecentSection module", () => {
    expect(existsSync(RECENT_SECTION_URL)).toBe(false);
  });

  it("delegates previews to the shared recent table instead of drawing its own", () => {
    const source = openSectionSource();

    expect(source).not.toBe("");
    // Previews now live in RecentStructuresTable; the section only wires it.
    expect(source).toContain("RecentStructuresTable");
    for (const forbidden of [/<img\b/i, /<svg\b/i]) {
      expect(source).not.toMatch(forbidden);
    }
  });

  it("is wired for the open section and no longer imports RecentSection", () => {
    expect(BACKSTAGE_UI_SOURCE).not.toContain("RecentSection");
    expect(BACKSTAGE_UI_SOURCE).toMatch(
      /import\s+\{\s*OpenSection\s*\}\s+from\s+["']\.\/OpenSection["']/,
    );
    expect(BACKSTAGE_UI_SOURCE).toMatch(/case\s+"open":[\s\S]{0,300}?<OpenSection\b/);
  });
});

/**
 * The Welcome actions are a horizontal wrapping row, not a vertical column
 * (`docs/architecture.md` §5.11, `docs/conventions.md` §6.8). No DOM runner
 * exists, so the layout contract is pinned against the shared style module and
 * the pane source: switching back to a column, stretching the buttons or adding
 * a fifth action must each fail these assertions.
 */
const SECTION_STYLES_SOURCE = readFileSync(
  new URL("./ui/backstage/sectionStyles.ts", import.meta.url),
  "utf8",
);

function styleBlock(source: string, name: string): string {
  const match = source.match(
    new RegExp(`export const ${name}: CSSProperties = \\{([\\s\\S]*?)\\n\\};`),
  );
  expect(match).not.toBeNull();
  return match?.[1] ?? "";
}

describe("welcome action row layout", () => {
  it("lays the actions out as a horizontal wrapping row", () => {
    const list = styleBlock(SECTION_STYLES_SOURCE, "ACTION_LIST");

    expect(list).toMatch(/display:\s*["']flex["']/);
    expect(list).toMatch(/flexDirection:\s*["']row["']/);
    expect(list).toMatch(/flexWrap:\s*["']wrap["']/);
    expect(list).toMatch(/gap:\s*8\b/);
    expect(list).toMatch(/alignItems:\s*["']center["']/);
    expect(list).toMatch(/maxWidth:\s*720\b/);
    expect(list).not.toMatch(/flexDirection:\s*["']column["']/);
  });

  it("sizes each action button to its content", () => {
    const button = styleBlock(SECTION_STYLES_SOURCE, "ACTION_BUTTON");

    expect(button).toMatch(/minHeight:\s*36\b/);
    expect(button).toMatch(/justifyContent:\s*["']center["']/);
    expect(button).not.toMatch(/width:\s*["']100%["']/);
    expect(button).not.toMatch(/alignSelf:\s*["']stretch["']/);
  });

  it("keeps the four-action maximum in the Welcome pane", () => {
    const start = WELCOME_SECTION_SOURCE.indexOf("<div style={ACTION_LIST}>");
    const end = WELCOME_SECTION_SOURCE.indexOf("</div>", start);

    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const actions = WELCOME_SECTION_SOURCE.slice(start, end);

    expect((actions.match(/<Button\b/g) ?? []).length).toBe(4);
    expect(actions).toMatch(/Back to editor/);
    expect(actions).toMatch(/Blank canvas/);
    expect(actions).toMatch(/Import structure/);
    expect(actions).toMatch(/Open project/);
  });

  it("still samples exactly TEMPLATE_CARD_COUNT (four) template cards", () => {
    expect(WELCOME_SECTION_SOURCE).toMatch(
      /sampleTemplates\(templates,\s*TEMPLATE_CARD_COUNT,\s*random\)/,
    );
    expect(WELCOME_SECTION_SOURCE).toMatch(/visibleTemplates\.map\(/);
  });
});

/**
 * The Open pane renders the same **Recent structures** table as Welcome
 * (`docs/architecture.md` §5.11), with an added **Remove** action. No DOM test
 * runner exists, so the delegation, the optional action and the App wiring are
 * checked against the source: a second hand-built list, an unconditional
 * Remove button or an unwired pane must each fail these assertions.
 */
const RECENT_STRUCTURES_TABLE_URL = new URL(
  "./ui/backstage/RecentStructuresTable.tsx",
  import.meta.url,
);

function recentStructuresTableSource(): string {
  return existsSync(RECENT_STRUCTURES_TABLE_URL)
    ? readFileSync(RECENT_STRUCTURES_TABLE_URL, "utf8")
    : "";
}

/** The `<Tag ... />` element in `source`, from its opening to its self-close. */
function selfClosingElement(source: string, tag: string): string {
  const start = source.indexOf(`<${tag}`);
  expect(start).toBeGreaterThan(-1);

  const end = source.indexOf("/>", start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end + 2);
}

describe("backstage Open shared recent table", () => {
  it("imports and renders RecentStructuresTable with rows, loading, onOpen and onRemove", () => {
    const source = openSectionSource();

    expect(source).toMatch(
      /import\s*\{\s*RecentStructuresTable\s*\}\s*from\s*["']\.\/RecentStructuresTable["']/,
    );

    const table = selfClosingElement(source, "RecentStructuresTable");

    expect(table).toMatch(/\brows=\{/);
    expect(table).toMatch(/\bloading=\{/);
    expect(table).toMatch(/\bonOpen=\{/);
    expect(table).toMatch(/\bonRemove=\{/);
  });

  it("keeps the open-tabs list with its Switch action below the table", () => {
    const source = openSectionSource();
    const tableIndex = source.indexOf("<RecentStructuresTable");
    const tabsIndex = source.indexOf("tabs.tabs.map(");

    expect(tableIndex).toBeGreaterThan(-1);
    expect(tabsIndex).toBeGreaterThan(tableIndex);
    expect(source).toMatch(/onClick=\{\(\) => onSwitchTab\(tab\.id\)\}/);
    expect(source).toMatch(/>\s*Switch\s*</);
  });

  it("accepts an optional onRemove on the shared table", () => {
    const source = recentStructuresTableSource();

    expect(source).not.toBe("");
    expect(source).toMatch(/onRemove\?:\s*\(path:\s*string\)\s*=>\s*void/);
  });

  it("renders the Remove action only when onRemove is provided", () => {
    const source = recentStructuresTableSource();
    const guard = source.search(/\bonRemove\s*(?:&&|\?\s*\()/);
    const removeIndex = source.search(/>\s*Remove\s*</);

    expect(guard).toBeGreaterThan(-1);
    expect(removeIndex).toBeGreaterThan(guard);
  });

  it("passes the loaded rows and loading flag from Backstage to OpenSection", () => {
    const openSection = selfClosingElement(BACKSTAGE_UI_SOURCE, "OpenSection");

    expect(openSection).toMatch(/\brecentStructures\b/);
    expect(openSection).toMatch(/\brecentStructuresLoading\b/);
  });
});
