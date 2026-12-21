/**
 * Shared Playwright fixtures for the committed browser UI integration suite
 * (ADR 0017, `docs/testing.md` §3 and §6.3).
 *
 * Both boundary mocks are auto fixtures installed before the test body runs:
 * `tauri` mocks the desktop IPC boundary and `sidecar` intercepts loopback
 * `/v2/*` HTTP. Use `test.use({ tauriOptions, sidecarOptions })` to seed a
 * scenario before navigation, or call the controller methods inside the test
 * before driving the UI. Each Playwright test gets a fresh page and a fresh
 * mock closure, so state is reset per test.
 */
import { test as base, expect, type Page } from "@playwright/test";

import { installTauriMock, type TauriMockController, type TauriMockOptions } from "./tauri";
import { installSidecarMock, type SidecarMockController, type SidecarMockOptions } from "./sidecar";

/** Extra fixtures and options exposed by the shared Playwright `test`. */
export interface E2EFixtures {
  /** Initial Tauri mock options, seeded before navigation. */
  tauriOptions: TauriMockOptions;
  /** Initial sidecar mock options, seeded before navigation. */
  sidecarOptions: SidecarMockOptions;
  /** Installed Tauri IPC mock controller. */
  tauri: TauriMockController;
  /** Installed sidecar `/v2/*` mock controller. */
  sidecar: SidecarMockController;
}

/**
 * The shared `test` with mocked boundaries installed automatically.
 *
 * The Tauri init script and sidecar route handler are registered before the
 * test body navigates, so `page.goto` never reaches a real boundary. Both
 * fixtures are `auto`, and the test can destructure `tauri` or `sidecar` to
 * configure fixtures or assert recorded requests.
 */
export const test = base.extend<E2EFixtures>({
  tauriOptions: [{}, { option: true }],
  sidecarOptions: [{}, { option: true }],
  tauri: [
    async ({ page, tauriOptions }, use) => {
      const controller = await installTauriMock(page, tauriOptions);
      await use(controller);
    },
    { auto: true },
  ],
  sidecar: [
    async ({ page, sidecarOptions }, use) => {
      const controller = await installSidecarMock(page, sidecarOptions);
      await use(controller);
    },
    { auto: true },
  ],
});

export { expect };

/**
 * Navigates to the app and waits for the Zuro backstage shell to render.
 *
 * @param page - the Playwright page.
 * @param path - relative URL to open; defaults to `/`.
 */
export async function gotoApp(page: Page, path = "/"): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Zuro", level: 1 })).toBeVisible();
}
