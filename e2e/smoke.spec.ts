/**
 * Smoke spec for the committed Playwright harness (US-001, ACT-02, ADR 0017).
 *
 * It drives the Vite dev server in Chromium with the mocked Tauri IPC and
 * sidecar `/v2/*` fixtures installed by `e2e/support/fixtures.ts`. It proves
 * the harness itself: the Zuro brand shell and backstage render, the rail
 * sections switch, the About pane reads the mocked `/v2/info` and desktop IPC,
 * and the backstage closes to the editor and reopens from the home button. It
 * never launches Tauri, starts a sidecar, downloads a model or contacts the
 * network.
 */
import { expect, gotoApp, test } from "./support/fixtures";

test.describe("Zuro backstage smoke", () => {
  test("renders the Zuro brand shell and navigates the backstage rail", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);

    await expect(page).toHaveTitle("Zuro");
    const backstage = page.getByRole("dialog", { name: /Zuro/ });
    await expect(backstage).toBeVisible();
    await expect(backstage.getByRole("heading", { name: "Welcome", level: 2 })).toBeVisible();
    await expect(backstage.getByRole("button", { name: "Blank canvas" })).toBeVisible();
    await expect(backstage.getByRole("heading", { name: "Recent structures" })).toBeVisible();

    const rail = backstage.getByRole("navigation", { name: "Backstage sections" });
    await rail.getByRole("button", { name: "About" }).click();
    await expect(backstage.getByRole("heading", { name: "About", level: 2 })).toBeVisible();
    await expect(backstage.getByText("1.49.0", { exact: true })).toBeVisible();
    await expect(backstage.getByText("Desktop (Tauri)", { exact: true })).toBeVisible();

    await rail.getByRole("button", { name: "Models" }).click();
    await expect(backstage.getByRole("heading", { name: "Models", level: 2 })).toBeVisible();
    await expect(backstage.getByRole("button", { name: "Open model setup" })).toBeVisible();

    await rail.getByRole("button", { name: "Open" }).click();
    await expect(backstage.getByRole("heading", { name: "Open", level: 2 })).toBeVisible();
    await expect(backstage.getByText("No recent structures")).toBeVisible();

    expect(sidecar.requests().some((request) => request.path === "/v2/info")).toBe(true);
  });

  test("closes the backstage to the editor and reopens it from the home button", async ({
    page,
  }) => {
    await gotoApp(page);

    const backstage = page.getByRole("dialog", { name: /Zuro/ });
    await backstage.getByRole("button", { name: "Back to editor" }).click();
    await expect(backstage).toBeHidden();
    await expect(page.locator(".Ketcher-root")).toBeVisible();

    await page.getByRole("button", { name: "Backstage" }).click();
    await expect(backstage).toBeVisible();
    await expect(backstage.getByRole("heading", { name: "Welcome", level: 2 })).toBeVisible();
  });
});
