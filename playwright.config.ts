/**
 * Playwright configuration for the committed browser UI integration suite
 * (ADR 0017, ADR 0021, `docs/testing.md` §3, §6.3 and §6.9).
 *
 * The suite drives the React app under the Vite dev server in Chromium and
 * mocks only the app boundary (`e2e/support/`): Tauri IPC and sidecar `/v2/*`
 * HTTP. It never launches the packaged Tauri app, starts a real sidecar,
 * downloads a model or contacts the network. The dev server binds deterministically
 * on `127.0.0.1:1420` (matching `vite.config.ts`), and CI installs Chromium and
 * runs `pnpm test:e2e`.
 *
 * Responsive coverage (US-006, `docs/planning/contracts.md` §5.3) keeps the
 * default `chromium` project at `1280×800` for every existing spec and adds one
 * viewport-matrix project per contract reference viewport (`360×640`,
 * `640×360`, `768×1024`, `900×600`, `1280×800`, `1920×1080`) scoped to
 * `e2e/responsive.spec.ts`. The matrix projects use deterministic viewport,
 * orientation and coarse-pointer/touch options from `e2e/support/responsive.ts`,
 * so the existing suite is not multiplied sixfold.
 */
import { defineConfig, devices } from "@playwright/test";

import {
  RESPONSIVE_SPEC_GLOB,
  referenceViewport,
  responsiveMatrixProjects,
  responsiveProjectUse,
} from "./e2e/support/responsive";

/** Fixed loopback origin for the deterministic Vite dev server. */
const BASE_URL = "http://127.0.0.1:1420";

/**
 * Runs the Vite dev server with an explicit host, port and strict port so the
 * suite can never attach to a different server or pick a random port. An
 * existing server is reused locally, never in CI.
 */
const VITE_COMMAND = "pnpm dev --host 127.0.0.1 --port 1420 --strictPort";

/** Default contract viewport preserved for the existing desktop suite and matrix. */
const DEFAULT_VIEWPORT = referenceViewport("1280x800");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  // A flaky test is a bug (`docs/testing.md` §8); never mask it with retries.
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // Keep failure artifacts in the gitignored build/ directory.
  outputDir: "build/playwright-results",
  reporter: process.env.CI
    ? [
        ["list"],
        ["html", { open: "never", outputFolder: "build/playwright-report" }],
        ["junit", { outputFile: "build/playwright-junit.xml" }],
      ]
    : [["list"]],
  use: {
    baseURL: BASE_URL,
    locale: "en-US",
    timezoneId: "UTC",
    colorScheme: "light",
    actionTimeout: 10_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      // Chromium-only default project with the preserved 1280x800 desktop
      // viewport; the responsive matrix spec runs in the viewport projects.
      testIgnore: RESPONSIVE_SPEC_GLOB,
      use: {
        ...devices["Desktop Chrome"],
        ...responsiveProjectUse(DEFAULT_VIEWPORT),
      },
    },
    // One project per contract reference viewport, scoped to
    // e2e/responsive.spec.ts (including 1280x800).
    ...responsiveMatrixProjects(),
  ],
  webServer: {
    command: VITE_COMMAND,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
