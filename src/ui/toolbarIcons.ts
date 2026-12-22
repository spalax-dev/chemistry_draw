/**
 * Inline styling for the document commands in Ketcher's top toolbar.
 *
 * Ketcher renders `customButtons[].imageLink` as `<img src alt={title}>`, and an
 * `<img>` cannot inherit `currentColor`. So `imageLink` carries a fully
 * transparent SVG (it only reserves the box) and the visible glyph is painted
 * by a CSS mask on top of `background-color: currentColor`. That way the button
 * colour drives the glyph through default, hover and active states
 * (`docs/conventions.md` §6.5.1, `docs/architecture.md` §5.7).
 *
 * The mask uses the alpha channel, so only the ink matters. The glyphs are
 * outline drawings on Ketcher's 24 px grid: 1.5-unit strokes, round caps and
 * joins, ink confined to a 15x15 live area inset 4.5 units. That matches the
 * optical size and weight of the neighbouring native icons; solid fills are not
 * used, and a literal colour here is a bug.
 */

/** An empty SVG: a valid `<img>` source that draws nothing. */
export const TRANSPARENT_ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'/%3E";

/**
 * Ketcher's outline geometry: a 24 unit box with 1.5 unit strokes, so the ink
 * of a centreline at 5.25 lands on 4.5 and fills the 15x15 live area.
 */
const GLYPH_SVG_OPEN =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' " +
  "fill='none' stroke='currentColor' stroke-width='1.5' stroke-linecap='round' " +
  "stroke-linejoin='round'%3E";

/** One outline glyph: absolute path commands only, all inside 5.25-18.75. */
const outline = (...paths: string[]): string =>
  GLYPH_SVG_OPEN + paths.map((d) => `%3Cpath d='${d}'/%3E`).join("") + "%3C/svg%3E";

/**
 * A tray with an arrow going down into it: write the document. The arrow, not a
 * floppy, keeps it distinct from Ketcher's native Save As.
 */
const SAVE_GLYPH = outline(
  "M5.25 12.75V18.75H18.75V12.75",
  "M12 5.25V13",
  "M8.5 9.5L12 13L15.5 9.5",
);

/** A page with a folded corner and a plus: start an empty document. */
const NEW_GLYPH = outline(
  "M5.25 18.75V5.25H15L18.75 9V18.75H5.25",
  "M15 5.25V9H18.75",
  "M9.5 12H14.5",
  "M12 9.5V14.5",
);

/** An open tray with an arrow leaving it: write a separate file. */
const EXPORT_GLYPH = outline(
  "M5.25 14.5V18.75H18.75V14.5",
  "M12 15.5V5.25",
  "M8.25 9.25L12 5.25L15.75 9.25",
);

/**
 * A stacked-disk database: the recognition models stored on disk. Distinct
 * from Save's tray and Export's open tray.
 */
const MODELS_GLYPH = outline(
  "M5.25 7.5V16.5C5.25 17.75 8.25 18.75 12 18.75C15.75 18.75 18.75 17.75 18.75 16.5V7.5",
  "M5.25 7.5C5.25 6.25 8.25 5.25 12 5.25C15.75 5.25 18.75 6.25 18.75 7.5C18.75 8.75 15.75 9.75 12 9.75C8.25 9.75 5.25 8.75 5.25 7.5Z",
  "M5.25 12C5.25 13.25 8.25 14.25 12 14.25C15.75 14.25 18.75 13.25 18.75 12",
);

/**
 * A magnifying glass: open the molecule Search dialog. The lens and handle sit
 * inside the shared 15x15 live area so the stroke weight matches the other
 * toolbar glyphs.
 */
const SEARCH_GLYPH = outline(
  "M15.75 10.75C15.75 13.511 13.511 15.75 10.75 15.75C7.989 15.75 5.75 13.511 5.75 10.75C5.75 7.989 7.989 5.75 10.75 5.75C13.511 5.75 15.75 7.989 15.75 10.75",
  "M14.25 14.25L18.75 18.75",
);

/** One `.Ketcher-root` rule that masks the transparent `<img>` into a glyph. */
const iconRule = (alt: string, glyph: string): string => {
  const mask = `url("${glyph}")`;

  return [
    `.Ketcher-root img[alt="${alt}"] {`,
    "  background-color: currentColor;",
    `  -webkit-mask-image: ${mask};`,
    "  -webkit-mask-position: center;",
    "  -webkit-mask-repeat: no-repeat;",
    "  -webkit-mask-size: contain;",
    `  mask-image: ${mask};`,
    "  mask-position: center;",
    "  mask-repeat: no-repeat;",
    "  mask-size: contain;",
    "}",
  ].join("\n");
};

/** Runtime stylesheet: rendered once by the app, scoped to Ketcher's root. */
export const TOOLBAR_ICON_STYLES = [
  iconRule("Save", SAVE_GLYPH),
  iconRule("New", NEW_GLYPH),
  iconRule("Export", EXPORT_GLYPH),
  iconRule("Models", MODELS_GLYPH),
  iconRule("Search", SEARCH_GLYPH),
].join("\n");

/**
 * Document and model commands, rendered by Ketcher's own top toolbar (`§5.7`).
 *
 * Each id uses the Zuro internal command namespace (`zuro:<command>`, ADR
 * 0016) and is dispatched by `useModelIntegration`; Ketcher's native buttons
 * keep their own ids. Only this internal id changes — titles, icons and
 * Ketcher/Indigo/model attribution stay unchanged.
 */
export const CUSTOM_BUTTONS = [
  { id: "zuro:save", imageLink: TRANSPARENT_ICON, title: "Save" },
  { id: "zuro:new", imageLink: TRANSPARENT_ICON, title: "New" },
  { id: "zuro:export", imageLink: TRANSPARENT_ICON, title: "Export" },
  { id: "zuro:models", imageLink: TRANSPARENT_ICON, title: "Models" },
  { id: "zuro:search", imageLink: TRANSPARENT_ICON, title: "Search" },
];
