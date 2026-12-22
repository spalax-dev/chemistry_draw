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

/**
 * Closes the backstage to the mounted Ketcher editor and waits until its
 * startup wiring is ready.
 *
 * The helper waits for Ketcher server mode in the option store, then for the
 * initial `GET /v2/models` read that `useModelSetup` issues once `ready` and
 * `apiBase` resolve. That read marks the `useAppShell` effects (and the
 * dialog-open mirror) as settled, so File menu actions run instead of being
 * swallowed by a startup race. It is intended for scenarios whose model
 * fixture is healthy (the backstage starts open and no Models dialog
 * auto-opens); do not clear the sidecar request log before calling it.
 *
 * @param page - the Playwright page showing the backstage.
 * @param sidecar - the installed sidecar mock controller.
 */
export async function openEditor(page: Page, sidecar: SidecarMockController): Promise<void> {
  const backstage = page.getByRole("dialog", { name: /Zuro/ });
  if (await backstage.isVisible()) {
    await backstage.getByRole("button", { name: "Back to editor", exact: true }).click();
  }
  await expect(backstage).toBeHidden();
  await waitForEditorReady(page, sidecar);
}

/**
 * Waits for the mounted Ketcher editor and the shell startup effects without
 * closing the backstage.
 *
 * Use this when a backstage test needs the editor ready before clicking a
 * template card or a recent row; the backstage stays open. Like `openEditor`,
 * do not clear the sidecar request log before calling it.
 *
 * @param page - the Playwright page with the editor mounted.
 * @param sidecar - the installed sidecar mock controller.
 */
export async function waitForEditorReady(
  page: Page,
  sidecar: SidecarMockController,
): Promise<void> {
  await expect(page.locator(".Ketcher-root")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state = (
          globalThis as unknown as {
            currentState?: { options?: { app?: { server?: boolean } } };
          }
        ).currentState;
        return state?.options?.app?.server === true;
      }),
    )
    .toBe(true);
  await expect
    .poll(() =>
      sidecar
        .requests()
        .some((request) => request.method === "GET" && request.path === "/v2/models"),
    )
    .toBe(true);
}

/**
 * Reads the number of atoms in the mounted Ketcher editor.
 *
 * Ketcher exposes its Redux state and the editor instance on
 * `globalThis.currentState`; this helper only reads the rendered structure's
 * atom count so specs can assert that open/import/template/recognition actually
 * put a structure on the canvas.
 *
 * @param page - the Playwright page with the mounted editor.
 * @returns the current atom count, or `0` while no structure is available.
 */
export async function editorAtomCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const state = (
      globalThis as unknown as {
        currentState?: { editor?: { struct?: () => { atoms?: { size?: number } } } };
      }
    ).currentState;
    return state?.editor?.struct?.()?.atoms?.size ?? 0;
  });
}
