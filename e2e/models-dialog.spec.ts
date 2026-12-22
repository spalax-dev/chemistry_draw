/**
 * Playwright integration specs for the US-001 Models dialog (ADR 0017,
 * `docs/testing.md` §6.2–§6.3, `docs/planning/contracts.md` §3.6).
 *
 * Coverage: a clean/missing install auto-opens the in-app dialog with both
 * families, missing paths and Download; a download moves through downloading
 * (progress + Cancel), verifying (no action) and ready (Verify, Models control
 * hidden); a ready install verifies clean files; a verify-corrupt report offers
 * Repair, keeps the report across Later/reopen and returns to ready after
 * Repair; and a status read failure renders an in-dialog alert with Retry.
 *
 * Fixture assumptions: `e2e/support/sidecar.ts` answers `/v2/models`,
 * `/v2/models/download` and `/v2/models/verify` with deterministic
 * `modelsStatus(...)` / `verifyReport*()` fixtures; `setModelsSequence` stages
 * the polling transitions without any sleep in the mock. No model artifact is
 * downloaded, no file is written under a real model root and no Hugging Face or
 * sidecar process is contacted. The toolbar Models control is the
 * `.Ketcher-root` button wrapping `img[alt="Models"]`.
 */
import type { Page } from "@playwright/test";

import { expect, gotoApp, test, waitForEditorReady } from "./support/fixtures";
import { CLASSIFIER_ARTIFACT, OCSR_ARTIFACTS } from "./support/sidecar";

/** The dialog panel titled Models. */
function modelsDialog(page: Page) {
  return page.getByRole("dialog", { name: "Models" });
}

/** The Ketcher toolbar button that opens the Models dialog. */
function modelsControl(page: Page) {
  return page.locator('.Ketcher-root button:has(img[alt="Models"])');
}

test.describe("models dialog — missing and download states", () => {
  test.use({ sidecarOptions: { models: "missing" } });

  test("a missing install auto-opens the dialog with both families and makes no download", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    const dialog = modelsDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Image classifier");
    await expect(dialog).toContainText("Structure recognition");
    await expect(dialog).toContainText("Not installed");
    await expect(dialog).toContainText(`Missing: ${CLASSIFIER_ARTIFACT}`);
    await expect(dialog).toContainText(OCSR_ARTIFACTS.join(", "));
    await expect(dialog).toContainText("Installed 0 B of 323,987,190 B (309.0 MiB), 0%");
    await expect(dialog).toContainText("Catalog version 1");
    await expect(dialog.getByRole("button")).toHaveText(["Later", "Download"]);

    await expect(modelsControl(page)).toBeVisible();
    expect(await page.locator("body").innerText()).not.toMatch(/huggingface\.co/i);
    expect(
      sidecar
        .requests()
        .some((request) => request.method === "POST" && request.path === "/v2/models/download"),
    ).toBe(false);
  });

  test("Download moves through downloading, verifying and ready and hides the Models control", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    const dialog = modelsDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Not installed");

    sidecar.setModelsSequence(["downloading", "downloading", "verifying", "verifying", "ready"]);
    await dialog.getByRole("button", { name: "Download", exact: true }).click();

    const progress = dialog.getByRole("progressbar", { name: "Model download progress" });
    await expect(progress).toBeVisible();
    await expect(progress).toHaveAttribute("aria-valuenow", "25");
    await expect(dialog).toContainText("Downloading");
    await expect(dialog).toContainText("77.2 MiB of 309.0 MiB (25%)");
    await expect(dialog).toContainText(`Current file: ${OCSR_ARTIFACTS[0]}`);
    await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    expect(
      sidecar
        .requests()
        .some((request) => request.method === "POST" && request.path === "/v2/models/download"),
    ).toBe(true);

    await expect(dialog).toContainText("Verifying the downloaded files");
    await expect(dialog).toContainText("Verifying");
    await expect(progress).toHaveAttribute("aria-valuenow", "100");
    await expect(dialog.getByRole("button")).toHaveText(["Later"]);

    await expect(dialog.getByRole("button", { name: "Verify", exact: true })).toBeVisible();
    await expect(dialog).toContainText("Models ready");
    await expect(dialog).toContainText("Download complete");
    await expect(modelsControl(page)).toBeHidden();

    await dialog.getByRole("button", { name: "Later" }).click();
    await expect(dialog).toBeHidden();
    await expect(modelsControl(page)).toBeHidden();
  });
});

test.describe("models dialog — ready, corrupt, repair and error states", () => {
  test("a ready install verifies clean files and stays ready with the Models control hidden", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);
    await expect(modelsControl(page)).toBeHidden();

    const backstage = page.getByRole("dialog", { name: /Zuro/ });
    await backstage
      .getByRole("navigation", { name: "Backstage sections" })
      .getByRole("button", { name: "Models" })
      .click();
    await backstage.getByRole("button", { name: "Open model setup" }).click();
    const dialog = modelsDialog(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Verify", exact: true })).toBeVisible();
    await expect(dialog).toContainText("Models ready");
    await expect(dialog).toContainText("Catalog version 1 · installed 1");

    await dialog.getByRole("button", { name: "Verify", exact: true }).click();
    await expect
      .poll(() =>
        sidecar
          .requests()
          .some((request) => request.method === "POST" && request.path === "/v2/models/verify"),
      )
      .toBe(true);
    await expect(dialog).toContainText("Models ready");
    await expect(dialog.getByRole("button", { name: "Verify", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Repair", exact: true })).toHaveCount(0);
    await expect(modelsControl(page)).toBeHidden();

    await dialog.getByRole("button", { name: "Later" }).click();
    await expect(dialog).toBeHidden();
  });

  test("verify-corrupt offers Repair across close/reopen and Repair clears the report back to ready", async ({
    page,
    sidecar,
  }) => {
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);
    await expect(modelsControl(page)).toBeHidden();
    const backstage = page.getByRole("dialog", { name: /Zuro/ });

    await backstage
      .getByRole("navigation", { name: "Backstage sections" })
      .getByRole("button", { name: "Models" })
      .click();
    await backstage.getByRole("button", { name: "Open model setup" }).click();
    const dialog = modelsDialog(page);
    await expect(dialog.getByRole("button", { name: "Verify", exact: true })).toBeVisible();

    sidecar.setModels("corrupt");
    await dialog.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Repair", exact: true })).toBeVisible();
    await expect(dialog).toContainText("Repair needed");
    await expect(dialog).toContainText("Image classifier");
    await expect(dialog).toContainText("Installed 309.0 MiB of 323,987,190 B (309.0 MiB), 100%");
    await expect(dialog.getByRole("button", { name: "Verify", exact: true })).toBeVisible();
    await expect(modelsControl(page)).toBeVisible();

    await dialog.getByRole("button", { name: "Later" }).click();
    await expect(dialog).toBeHidden();
    await expect(modelsControl(page)).toBeVisible();

    await backstage.getByRole("button", { name: "Open model setup" }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Repair", exact: true })).toBeVisible();
    await expect(dialog).toContainText("Repair needed");

    sidecar.setVerify("corrupt");
    sidecar.setModelsSequence(["downloading", "downloading", "ready"]);
    await dialog.getByRole("button", { name: "Repair", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
    await expect(
      dialog.getByRole("progressbar", { name: "Model download progress" }),
    ).toBeVisible();
    await expect(dialog).toContainText("Downloading");

    await expect(dialog.getByRole("button", { name: "Verify", exact: true })).toBeVisible();
    await expect(dialog).toContainText("Models ready");
    await expect(dialog.getByRole("button", { name: "Repair", exact: true })).toHaveCount(0);
    await expect(modelsControl(page)).toBeHidden();
    await expect
      .poll(() =>
        sidecar
          .requests()
          .some((request) => request.method === "POST" && request.path === "/v2/models/download"),
      )
      .toBe(true);

    await dialog.getByRole("button", { name: "Later" }).click();
    await expect(dialog).toBeHidden();
    await expect(modelsControl(page)).toBeHidden();
  });

  test("a model status read failure shows an in-dialog alert and Retry loads the ready status", async ({
    page,
    sidecar,
  }) => {
    sidecar.failRoute("models", {
      status: 503,
      body: { error: "The model catalog could not be read." },
    });
    await gotoApp(page);
    await waitForEditorReady(page, sidecar);
    await expect(modelsControl(page)).toBeVisible();

    const backstage = page.getByRole("dialog", { name: /Zuro/ });
    await backstage
      .getByRole("navigation", { name: "Backstage sections" })
      .getByRole("button", { name: "Models" })
      .click();
    await backstage.getByRole("button", { name: "Open model setup" }).click();
    const dialog = modelsDialog(page);
    await expect(dialog).toBeVisible();
    const alert = dialog.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Model setup problem.");
    await expect(alert).toContainText("The model catalog could not be read.");
    await expect(dialog.getByRole("button", { name: "Retry", exact: true })).toBeVisible();

    sidecar.clearFailures();
    await dialog.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Verify", exact: true })).toBeVisible();
    await expect(dialog).toContainText("Models ready");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
  });
});
