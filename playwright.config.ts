/**
 * Playwright configuration for the committed browser UI integration suite
 * (ADR 0017, `docs/testing.md` §3 and §6.3).
 *
 * The suite drives the React app under the Vite dev server in Chromium and
 * mocks only the app boundary (`e2e/support/`): Tauri IPC and sidecar `/v2/*`
 * HTTP. It never launches the packaged Tauri app, starts a real sidecar,
 * downloads a model or contacts the network. The dev server binds deterministically
 * on `127.0.0.1:1420` (matching `vite.config.ts`), and CI installs Chromium and
 * runs `pnpm test:e2e`.
 */
import { defineConfig, devices } from "@playwright/test";

/** Fixed loopback origin for the deterministic Vite dev server. */
const BASE_URL = "http://127.0.0.1:1420";

/**
 * Runs the Vite dev server with an explicit host, port and strict port so the
 * suite can never attach to a different server or pick a random port. An
 * existing server is reused locally, never in CI.
 */
const VITE_COMMAND = "pnpm dev --host 127.0.0.1 --port 1420 --strictPort";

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
      // Chromium-only project with a deterministic 1280x800 viewport (the
      // manual checklist's dialog minimum is 900x600).
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } },
    },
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
