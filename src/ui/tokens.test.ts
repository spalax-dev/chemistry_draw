import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { tokens } from "./tokens";

const DIALOG_SOURCE = readFileSync(fileURLToPath(new URL("./Dialog.tsx", import.meta.url)), "utf8");

/** Serialized tokens catch stale palette values without pinning the object shape. */
const SERIALIZED_TOKENS = JSON.stringify(tokens);

/** Ketcher's `.Modal-module_modalOverlay` hatch, escaped exactly as Ketcher ships it. */
const KETCHER_BACKDROP =
  "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10'%3E%3Cpath d='M0 10 10 0zm12-2-4 4zM-2 2l4-4z' stroke='%23555' stroke-width='2' stroke-opacity='.02'/%3E%3C/svg%3E";

/** The decoded SVG, or `""` when the token is absent/malformed, so assertions report cleanly. */
const BACKDROP_SVG = (() => {
  const pattern = tokens.dialog.backdropPattern;
  if (typeof pattern !== "string") return "";
  const comma = pattern.indexOf(",");
  return comma === -1 ? "" : decodeURIComponent(pattern.slice(comma + 1));
})();

describe("tokens — dialog palette", () => {
  it("uses Ketcher's translucent overlay wash and drops the old opaque one", () => {
    expect(tokens.color.overlay).toBe("rgba(94,94,94,0.2)");
    expect(tokens.color.overlayHidden).toBe("rgba(94,94,94,0.01)");
    expect(SERIALIZED_TOKENS).not.toContain("rgba(94,94,94,0.8)");
  });

  it("exposes the dialog surface tokens", () => {
    expect(tokens.dialog.radius).toBe("8px");
    expect(tokens.dialog.border).toBe("none");
    expect(tokens.dialog.shadow).toBe("none");
    expect(tokens.dialog.transition).toBe("background-color 0.3s");
  });

  it("keeps generic radius and shadow for non-dialog surfaces", () => {
    expect(typeof tokens.radius).toBe("string");
    expect(tokens.radius.length).toBeGreaterThan(0);
    expect(typeof tokens.shadow).toBe("string");
    expect(tokens.shadow.length).toBeGreaterThan(0);
  });
});

describe("tokens — dialog backdrop hatch", () => {
  it("exposes Ketcher's 10×10 diagonal hatch as a decodable SVG data URI", () => {
    const pattern = tokens.dialog.backdropPattern;
    expect(pattern).toBe(KETCHER_BACKDROP);
    expect(pattern).toMatch(/^data:image\/svg\+xml/);
    expect(BACKDROP_SVG).toContain("width='10' height='10'");
    expect(BACKDROP_SVG).toContain("d='M0 10 10 0zm12-2-4 4zM-2 2l4-4z'");
    expect(BACKDROP_SVG).toContain("stroke='#555'");
    expect(BACKDROP_SVG).toContain("stroke-width='2'");
    expect(BACKDROP_SVG).toContain("stroke-opacity='.02'");
  });

  it("tiles the hatch at its native 10px size on repeat", () => {
    expect(tokens.dialog.backdropRepeat).toBe("repeat");
    expect(tokens.dialog.backdropSize).toBe("10px 10px");
  });

  it("keeps the 10×10 tile and the translucent overlay wash unchanged", () => {
    expect(BACKDROP_SVG).toContain("width='10'");
    expect(BACKDROP_SVG).toContain("height='10'");
    expect(tokens.color.overlay).toBe("rgba(94,94,94,0.2)");
  });
});

/** `url("${tokens.dialog.backdropPattern}")` — a bare data URI is dropped by CSS. */
const CSS_URL_WRAPPER = /url\(\s*["'`]\s*\$\{tokens\.dialog\.backdropPattern\}\s*["'`]\s*\)/;

describe("tokens — dialog backdrop is CSS-ready", () => {
  it("keeps the raw data URI token so callers own the CSS url() wrapper", () => {
    const pattern = tokens.dialog.backdropPattern;
    expect(pattern).toMatch(/^data:image\/svg\+xml/);
    expect(pattern.startsWith("url(")).toBe(false);
  });

  it("wraps the token in url() at the Dialog overlay", () => {
    expect(DIALOG_SOURCE).toMatch(CSS_URL_WRAPPER);
    expect(DIALOG_SOURCE).not.toContain("backgroundImage: tokens.dialog.backdropPattern");
  });

  it("keeps repeat and size on the same token-driven overlay", () => {
    expect(DIALOG_SOURCE).toContain("backgroundRepeat: tokens.dialog.backdropRepeat");
    expect(DIALOG_SOURCE).toContain("backgroundSize: tokens.dialog.backdropSize");
  });
});

describe("Dialog — single source of styling", () => {
  it("imports its palette from the tokens module", () => {
    expect(DIALOG_SOURCE).toContain('from "./tokens"');
  });

  it("paints the hatch overlay from the token, not a duplicated literal", () => {
    expect(DIALOG_SOURCE).toContain("tokens.dialog.backdropPattern");
    expect(DIALOG_SOURCE).not.toContain("data:image/svg+xml");
  });

  it("hardcodes no hex or rgba colour literal", () => {
    expect(DIALOG_SOURCE).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(DIALOG_SOURCE).not.toMatch(/\brgba?\s*\(/);
  });
});

describe("tokens — Zuro Ultramar palette (ADR 0016)", () => {
  it("uses the approved Ultramar accent ramp and wash", () => {
    expect(tokens.color.accent).toBe("#3B82F6");
    expect(tokens.color.accentHover).toBe("#2563EB");
    expect(tokens.color.accentActive).toBe("#1D4ED8");
    expect(tokens.color.accentLight).toBe("#60A5FA");
    expect(tokens.color.accentLightHover).toBe("#93C5FD");
    expect(tokens.color.accentWash).toBe("rgba(59,130,246,0.10)");
  });

  it("uses a darker link blue for readable links and active navigation", () => {
    expect(tokens.color.link).toBe("#1E40AF");
    expect(tokens.color.linkHover).toBe("#1E3A8A");
  });

  it("uses the Ultramar success green and its wash", () => {
    expect(tokens.color.success).toBe("#15803D");
    expect(tokens.color.successWash).toBe("rgba(21,128,61,0.08)");
  });

  it("keeps error, warning and every neutral unchanged", () => {
    expect(tokens.color.error).toBe("#ff4a4a");
    expect(tokens.color.errorWash).toBe("rgba(255,74,74,0.08)");
    expect(tokens.color.warning).toBe("#b26b00");
    expect(tokens.color.warningWash).toBe("rgba(178,107,0,0.08)");
    expect(tokens.color.text).toBe("#333");
    expect(tokens.color.textSecondary).toBe("#585858");
    expect(tokens.color.muted).toBe("#7c7c7f");
    expect(tokens.color.border).toBe("#cad3dd");
    expect(tokens.color.surface).toBe("#ffffff");
    expect(tokens.color.surfaceSubtle).toBe("#eff2f5");
    expect(tokens.color.surfacePreview).toBe("#fafbfc");
    expect(tokens.color.page).toBe("#f5f5f5");
    expect(tokens.color.overlay).toBe("rgba(94,94,94,0.2)");
    expect(tokens.color.overlayHidden).toBe("rgba(94,94,94,0.01)");
  });

  it("keeps the tab hover on the accent hover and the dirty marker on the accent", () => {
    expect(tokens.tab.hover).toBe(tokens.color.accentHover);
    expect(tokens.tab.hover).toBe("#2563EB");
    expect(tokens.tab.dirty).toBe(tokens.color.accent);
    expect(tokens.tab.dirty).toBe("#3B82F6");
  });

  it("carries no Ketcher teal accent literal", () => {
    const serialized = JSON.stringify(tokens).toLowerCase();
    for (const teal of [
      "#167782",
      "#188794",
      "#00838f",
      "#005662",
      "#4fb3bf",
      "#43b5c0",
      "rgba(22,119,130",
    ]) {
      expect(serialized, teal).not.toContain(teal);
    }
  });
});
