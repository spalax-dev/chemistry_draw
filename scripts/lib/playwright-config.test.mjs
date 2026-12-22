// Contract tests for the committed Playwright harness (US-001, ACT-02, ADR 0017;
// responsive matrix extensions from US-006, ACT-02, ADR 0021).
//
// The browser integration suite is configuration plus boundary mocks, so these
// tests read the real files and pin the approved shape: a pinned dependency in
// package.json and the lockfile, a default Chromium project against the Vite
// dev server, responsive viewport-matrix projects scoped to the matrix spec,
// deterministic failure artifacts, and Tauri/sidecar mocks that cover the
// documented boundary commands and routes. They never launch Playwright,
// install browsers, contact the network or touch the real filesystem.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(relativePath) {
  return readFileSync(path.join(ROOT, relativePath), "utf8");
}

function walk(directory) {
  const files = [];
  for (const entry of readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
    const relativePath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(relativePath));
    else files.push(relativePath);
  }
  return files;
}

const EXACT_SEMVER = /^\d+\.\d+\.\d+$/;

function playwrightVersion() {
  const pkg = JSON.parse(read("package.json"));
  return pkg.devDependencies?.["@playwright/test"];
}

test("package.json pins @playwright/test as a devDependency and adds e2e scripts", () => {
  const pkg = JSON.parse(read("package.json"));
  const version = pkg.devDependencies?.["@playwright/test"];

  assert.equal(typeof version, "string", "@playwright/test must be a devDependency");
  assert.match(version, EXACT_SEMVER, "@playwright/test must be pinned to an exact version");
  assert.equal(pkg.dependencies?.["@playwright/test"], undefined, "Playwright is not shipped");
  assert.equal(pkg.scripts?.["test:e2e"], "playwright test");
  assert.match(
    pkg.scripts?.["test:e2e:headed"] ?? "",
    /playwright test .*--headed|playwright test --headed/,
    "test:e2e:headed must run Playwright headed",
  );
});

test("pnpm-lock.yaml records the pinned Playwright version", () => {
  const version = playwrightVersion();
  assert.match(version ?? "", EXACT_SEMVER, "package.json must pin @playwright/test first");

  const lock = read("pnpm-lock.yaml");
  const escaped = version.replaceAll(".", "\\.");
  const importerEntry = new RegExp(
    `'@playwright/test':\\s*\\n\\s+specifier: ${escaped}\\s*\\n\\s+version: ${escaped}`,
  );

  assert.match(
    lock,
    importerEntry,
    "pnpm-lock.yaml must resolve @playwright/test to the pinned version",
  );
  assert.match(lock, new RegExp(`'@playwright/test@${escaped}`), "the Playwright package entry");
});

test("playwright.config.ts runs deterministic Chromium default and responsive matrix projects against the Vite dev server", () => {
  const config = read("playwright.config.ts");

  assert.match(config, /testDir:\s*"\.?\/?e2e"/);
  assert.match(config, /BASE_URL\s*=\s*"http:\/\/127\.0\.0\.1:1420"/);
  assert.match(config, /baseURL:\s*(?:BASE_URL|"http:\/\/127\.0\.0\.1:1420")/);
  assert.match(config, /url:\s*(?:BASE_URL|"http:\/\/127\.0\.0\.1:1420")/);
  assert.match(config, /reuseExistingServer:\s*!process\.env\.CI/);
  assert.match(config, /command:\s*(?:VITE_COMMAND|"[^"]*pnpm dev[^"]*")/);
  assert.match(config, /pnpm dev --host 127\.0\.0\.1 --port 1420 --strictPort/);
  assert.match(config, /devices\["Desktop Chrome"\]/);
  assert.doesNotMatch(config, /Desktop Firefox|Desktop Safari|webkit/);
  assert.match(config, /trace:\s*"retain-on-failure"/);
  assert.match(config, /screenshot:\s*"only-on-failure"/);
  assert.match(config, /video:\s*"retain-on-failure"/);
  assert.match(config, /retries:\s*0/);
  assert.match(config, /outputDir:\s*"build\/playwright-results"/);
  // The default 1280x800 project stays and the responsive matrix projects are
  // derived from the shared reference viewport fixtures.
  assert.match(config, /referenceViewport\("1280x800"\)/);
  assert.match(config, /responsiveProjectUse\(DEFAULT_VIEWPORT\)/);
  assert.match(config, /responsiveMatrixProjects\(\)/);
  assert.match(config, /testIgnore:\s*RESPONSIVE_SPEC_GLOB/);
  assert.match(config, /from "\.\/e2e\/support\/responsive"/);
});

test("e2e/support mocks every approved Tauri IPC command and sidecar /v2 route", () => {
  const tauri = read("e2e/support/tauri.ts");
  for (const command of [
    "indigo_port",
    "log_dir",
    "support_info",
    "plugin:dialog|open",
    "plugin:dialog|save",
    "plugin:fs|read_text_file",
    "plugin:fs|write_text_file",
    "plugin:fs|read_file",
    "plugin:fs|write_file",
    "plugin:fs|mkdir",
    "plugin:fs|rename",
    "plugin:fs|remove",
    "plugin:fs|stat",
    "plugin:fs|exists",
    "plugin:window|set_title",
    "plugin:window|destroy",
    "plugin:log|log",
    "plugin:opener|open_url",
    "plugin:path|resolve_directory",
    "plugin:path|join",
    "plugin:event|listen",
  ]) {
    assert.ok(tauri.includes(`"${command}"`), `tauri mock must handle ${command}`);
  }
  assert.match(tauri, /__TAURI_INTERNALS__/);
  assert.match(tauri, /isTauri/);

  const sidecar = read("e2e/support/sidecar.ts");
  for (const route of [
    '"/v2/info"',
    '"/v2/health"',
    '"/v2/models"',
    '"/v2/models/download"',
    '"/v2/models/download/cancel"',
    '"/v2/models/verify"',
    '"/v2/imago/uploads"',
    '"/v2/ocsr/recognize"',
  ]) {
    assert.ok(sidecar.includes(route), `sidecar mock must handle ${route}`);
  }
  assert.match(sidecar, /access-control-allow-origin/i);
  assert.match(sidecar, /below_threshold/);
  assert.match(sidecar, /SUCCESS/);
  assert.match(sidecar, /FAILURE/);
  assert.match(sidecar, /PENDING/);
  assert.match(sidecar, /caffeine\.png/);
});

test("e2e/smoke.spec.ts uses the support fixtures without touching production source", () => {
  const smoke = read("e2e/smoke.spec.ts");
  assert.match(smoke, /from "\.\/support\/fixtures"/);
  assert.match(smoke, /gotoApp/);

  const markers = ["__zuroTauriMock", "__zuroSidecarMock"];
  for (const file of walk("src")) {
    if (!/\.(?:ts|tsx)$/.test(file)) continue;
    const source = read(file);
    for (const marker of markers) {
      assert.ok(!source.includes(marker), `${file} must not contain the e2e mock marker ${marker}`);
    }
    assert.doesNotMatch(
      source,
      /from ["'][^"']*e2e\//,
      `${file} must not import the Playwright test support`,
    );
  }
});
