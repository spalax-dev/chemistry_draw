/**
 * Zuro application identity contract (US-002, ADR 0016) plus the custom
 * toolbar command dispatcher.
 *
 * Vitest runs in Node without mounting React or Tauri, so these are source and
 * packaging contracts: they read the files Tauri, the build and the About pane
 * consume and pin the approved identity while protecting Ketcher/Indigo/model
 * attribution and the unchanged external URLs.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { CUSTOM_BUTTONS } from "../ui/toolbarIcons";

const repoFile = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const PACKAGE_JSON = JSON.parse(repoFile("package.json")) as {
  name: string;
  dependencies: Record<string, string>;
};

const TAURI_CONFIG = JSON.parse(repoFile("src-tauri/tauri.conf.json")) as {
  productName: string;
  identifier: string;
  app: { windows: Array<{ title: string }> };
  bundle: { longDescription: string };
};

const CAPABILITY = JSON.parse(repoFile("src-tauri/capabilities/default.json")) as {
  description: string;
};

const MODEL_CATALOG = JSON.parse(
  repoFile("src-tauri/sidecar/src/service/ml/model-catalog.json"),
) as {
  models: Record<string, { source: string; artifacts: Array<{ url: string }> }>;
};

const INDEX_HTML = repoFile("index.html");
const CARGO_TOML = repoFile("src-tauri/Cargo.toml");
const MAIN_RS = repoFile("src-tauri/src/main.rs");
const LIB_RS = repoFile("src-tauri/src/lib.rs");
const DOWNLOAD_RS = repoFile("src-tauri/sidecar/src/service/ml/download.rs");
const ABOUT_SECTION = repoFile("src/ui/backstage/AboutSection.tsx");
const USE_MODEL_INTEGRATION = repoFile("src/app/useModelIntegration.ts");

/** Returns the lines of one `[section]` of `Cargo.toml`. */
function cargoSection(section: string): string {
  const start = CARGO_TOML.indexOf(`[${section}]`);
  expect(start).toBeGreaterThan(-1);
  const rest = CARGO_TOML.slice(start + section.length + 3);
  const next = rest.search(/^\[/m);
  return next === -1 ? rest : rest.slice(0, next);
}

describe("application identity contract", () => {
  it("names the product Zuro in package metadata, page title and Tauri config", () => {
    expect(PACKAGE_JSON.name).toBe("zuro");
    expect(INDEX_HTML).toContain("<title>Zuro</title>");
    expect(TAURI_CONFIG.productName).toBe("Zuro");
    expect(TAURI_CONFIG.app.windows[0]?.title).toBe("Zuro");
  });

  it("uses the dev.spalax.zuro bundle identifier", () => {
    expect(TAURI_CONFIG.identifier).toBe("dev.spalax.zuro");
  });

  it("describes Zuro as an unofficial Ketcher wrapper and keeps EPAM attribution", () => {
    expect(TAURI_CONFIG.bundle.longDescription).toContain(
      "Zuro is an unofficial desktop wrapper of Ketcher (Apache 2.0, EPAM Systems)",
    );
    expect(TAURI_CONFIG.bundle.longDescription).not.toContain("Chemistry Draw");
  });

  it("names the Cargo package zuro and the library zuro_lib", () => {
    expect(cargoSection("package")).toMatch(/^name = "zuro"$/m);
    expect(cargoSection("package")).not.toContain("Chemistry Draw");
    expect(cargoSection("lib")).toMatch(/^name = "zuro_lib"$/m);
    expect(CARGO_TOML).not.toContain("chemistry-draw");
    expect(CARGO_TOML).not.toContain("chemistry_draw");
    expect(MAIN_RS).toContain("zuro_lib::run()");
    expect(MAIN_RS).not.toContain("chemistry_draw_lib");
  });

  it("describes the default capability as Zuro", () => {
    expect(CAPABILITY.description).toBe("Default capabilities for Zuro");
  });

  it("uses Zuro log prefixes and log file name in the Tauri host", () => {
    expect(LIB_RS).toContain("[zuro]");
    expect(LIB_RS).toContain('file_name: Some("zuro".into())');
    expect(LIB_RS).not.toContain("[chemistry-draw]");
    expect(LIB_RS).not.toContain('"chemistry-draw"');
    expect(LIB_RS).not.toContain("Chemistry Draw");
  });

  it("identifies the sidecar model downloader as Zuro", () => {
    expect(DOWNLOAD_RS).toContain('concat!("zuro/", env!("CARGO_PKG_VERSION"))');
    expect(DOWNLOAD_RS).not.toContain("chemistry-draw/");
  });

  it("shows Zuro in About and keeps Ketcher and Indigo attribution", () => {
    expect(ABOUT_SECTION).toContain('label: "Zuro"');
    expect(ABOUT_SECTION).toContain("Zuro and the open-source components it builds on.");
    expect(ABOUT_SECTION).not.toContain("Chemistry Draw");
    expect(ABOUT_SECTION).toContain("Ketcher");
    expect(ABOUT_SECTION).toContain("https://github.com/epam/ketcher/blob/master/LICENSE");
    expect(ABOUT_SECTION).toContain("Indigo");
    expect(ABOUT_SECTION).toContain("https://github.com/epam/Indigo/blob/master/LICENSE");
    expect(ABOUT_SECTION).toContain("ONNX Runtime");
    expect(ABOUT_SECTION).toContain("Apache-2.0");
    expect(ABOUT_SECTION).toContain("MIT");
  });

  it("keeps external model source URLs unchanged", () => {
    const models = Object.values(MODEL_CATALOG.models);
    expect(models.length).toBeGreaterThan(0);
    for (const model of models) {
      expect(model.source).toBe("https://huggingface.co/spalax-dev/chemistry-draw-ocsr");
      for (const artifact of model.artifacts) {
        expect(artifact.url).toMatch(
          /^https:\/\/huggingface\.co\/spalax-dev\/chemistry-draw-ocsr\/resolve\/main\//,
        );
      }
    }
  });
});

describe("useModelIntegration command dispatch", () => {
  const dispatchedIds = Array.from(
    USE_MODEL_INTEGRATION.matchAll(/case "([^"]+)":/g),
    (match) => match[1],
  );

  it("dispatches the zuro: command ids declared by the toolbar", () => {
    expect(dispatchedIds).toEqual(CUSTOM_BUTTONS.map((button) => button.id));
    expect(dispatchedIds).toEqual([
      "zuro:save",
      "zuro:new",
      "zuro:export",
      "zuro:models",
      "zuro:search",
    ]);
  });

  it("uses no legacy chemistry-draw command id or log prefix", () => {
    expect(USE_MODEL_INTEGRATION).not.toContain("chemistry-draw:");
    expect(USE_MODEL_INTEGRATION).not.toContain("[chemistry-draw]");
    expect(USE_MODEL_INTEGRATION).toContain("[zuro]");
  });
});
