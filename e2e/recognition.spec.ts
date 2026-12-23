/**
 * Playwright integration specs for the US-001 recognition states (ADR 0017,
 * `docs/testing.md` §6.3, `docs/planning/contracts.md` §3.4–§3.5).
 *
 * Coverage: successful `/v2/imago/uploads` upload + PENDING polling + SUCCESS
 * (Add to Canvas populates the editor); the incomplete/low-confidence
 * (below-threshold) FAILURE; no-structure, timeout and unsupported-image job
 * failures; a 503 model-unavailable failure (which arms the Models attention
 * override); an offline upload abort; and a 400 upload validation error.
 *
 * Fixture assumptions: Ketcher 3.21 opens image recognition from its native
 * Open dialog (`open-file-button` → "Open from image" file input), so the
 * helper drives that rendered path. The sidecar mock answers only
 * `/v2/imago/uploads` with deterministic `RecognitionFixture` outcomes and
 * `pendingPolls` counts; image bytes come from the committed
 * `src-tauri/sidecar/fixtures/` files via `recognitionFixtureImagePath`, and
 * the test compares the uploaded base64 with those exact bytes. The rendered UI
 * never calls `/v2/ocsr/recognize` or `/v2/filter/classify`; the
 * low-confidence/incomplete FAILURE fixture is the below-threshold state the
 * user sees. No model, ONNX Runtime, real sidecar or network is touched, and
 * every spec asserts that no native browser alert fires.
 */
import { readFileSync } from "node:fs";

import type { Page } from "@playwright/test";

import { editorAtomCount, expect, gotoApp, openEditor, test } from "./support/fixtures";
import {
  recognitionFixtureImagePath,
  type RecognitionOutcome,
  type SidecarMockController,
} from "./support/sidecar";

/** The Ketcher image-recognition modal wrapper rendered by the Open dialog. */
function recognitionDialog(page: Page) {
  return page.locator('[data-testid="open-dialog"]');
}

/** The app's in-app error dialog (identified by its Close action). */
function errorDialog(page: Page) {
  return page
    .getByRole("dialog")
    .filter({ has: page.getByRole("button", { name: "Close", exact: true }) });
}

/** Records native browser dialogs/alert() messages while dismissing them. */
function trackNativeDialogs(page: Page): string[] {
  const messages: string[] = [];
  page.on("dialog", (dialog) => {
    messages.push(dialog.message());
    void dialog.dismiss();
  });
  return messages;
}

/** Opens the editor, then Ketcher's native Open dialog's image-recognition path. */
async function openRecognition(
  page: Page,
  sidecar: SidecarMockController,
  fixture:
    | "caffeine.png"
    | "caffeine.webp"
    | "chinese_character.jpg"
    | "random_scatter_plot_64933.png" = "caffeine.png",
): Promise<void> {
  await gotoApp(page);
  await openEditor(page, sidecar);
  await page.locator('[data-testid="open-file-button"]:visible').click();
  const openDialog = page.locator('[data-testid="open-dialog"]');
  await expect(openDialog).toBeVisible();
  await expect(openDialog).toContainText("Open structure");
  await page
    .locator('[data-testid="open-from-image-button"] input[type=file]')
    .setInputFiles(recognitionFixtureImagePath(fixture));
  await expect(openDialog).toContainText("Import Structure from Image");
}

/** Asserts a recognition error dialog shows the friendly copy, not raw JSON. */
async function expectInAppError(page: Page, copy: string): Promise<void> {
  const dialog = errorDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName("Structure problem");
  await expect(dialog).toContainText(copy);
  const text = await dialog.innerText();
  expect(text).not.toMatch(/"(state|error)":/);
  expect(text).not.toContain("FAILURE");
  expect(text).not.toContain("Structure problem:");
}

test("successful recognition uploads the fixture, polls PENDING to SUCCESS and adds the molecule", async ({
  page,
  sidecar,
}) => {
  const nativeDialogs = trackNativeDialogs(page);
  sidecar.setRecognition({ outcome: "success", pendingPolls: 1 });
  await openRecognition(page, sidecar, "caffeine.png");

  await expect(recognitionDialog(page)).toContainText("Original image");
  await expect(recognitionDialog(page)).toContainText("Recognized structure preview");
  await expect(recognitionDialog(page)).toContainText("caffeine.png");
  await expect(recognitionDialog(page)).toContainText("Change image");
  expect(await editorAtomCount(page)).toBe(0);

  const uploads = sidecar.uploads();
  expect(uploads).toHaveLength(1);
  expect(uploads[0]?.contentType).toBe("image/png");
  expect(uploads[0]?.base64).toBe(
    readFileSync(recognitionFixtureImagePath("caffeine.png")).toString("base64"),
  );
  const addToCanvas = page.locator('input[value="Add to Canvas"]');
  const uploadId = uploads[0]?.id;
  expect(uploadId).toBeTruthy();
  await expect
    .poll(
      () =>
        sidecar
          .requests()
          .filter(
            (request) =>
              request.method === "GET" && request.path === `/v2/imago/uploads/${uploadId}`,
          ).length,
    )
    .toBeGreaterThanOrEqual(2);
  const requests = sidecar.requests();
  expect(
    requests.some((request) => request.method === "POST" && request.path === "/v2/imago/uploads"),
  ).toBe(true);
  await expect(
    recognitionDialog(page).locator('[class*="Recognize-module_struct"]').first(),
  ).toBeVisible();

  await expect(addToCanvas).toBeEnabled({ timeout: 10_000 });
  await expect(page.locator('input[value="Open as new Project"]')).toBeEnabled();
  await addToCanvas.click();

  await expect(recognitionDialog(page)).toHaveCount(0);
  await expect.poll(() => editorAtomCount(page)).toBe(14);
  expect(nativeDialogs).toEqual([]);
});

interface RecognitionFailureCase {
  name: string;
  outcome: RecognitionOutcome;
  fixture: "caffeine.png" | "caffeine.webp" | "chinese_character.jpg";
  contentType: string;
  copy: string;
}

const recognitionFailureCases: RecognitionFailureCase[] = [
  {
    name: "below-threshold low-confidence",
    outcome: "low_confidence",
    fixture: "caffeine.png",
    contentType: "image/png",
    copy: "The structure could not be read confidently. Try a sharper or larger image of one molecule.",
  },
  {
    name: "no-structure",
    outcome: "no_structure",
    fixture: "chinese_character.jpg",
    contentType: "image/jpeg",
    copy: "No chemical structure was detected in this image. Try a clear image of one drawn molecule, or draw the structure in the editor.",
  },
  {
    name: "timeout",
    outcome: "timeout",
    fixture: "caffeine.png",
    contentType: "image/png",
    copy: "Recognition took too long. Please try again.",
  },
  {
    name: "unsupported-image",
    outcome: "unsupported_image",
    fixture: "caffeine.webp",
    contentType: "image/webp",
    copy: "This image cannot be used. Choose a PNG, JPEG or WebP file.",
  },
];

for (const failureCase of recognitionFailureCases) {
  test(`${failureCase.name} recognition failure shows the friendly in-app Structure problem copy`, async ({
    page,
    sidecar,
  }) => {
    const nativeDialogs = trackNativeDialogs(page);
    sidecar.setRecognition({ outcome: failureCase.outcome, pendingPolls: 1 });
    await openRecognition(page, sidecar, failureCase.fixture);

    const uploads = sidecar.uploads();
    expect(uploads).toHaveLength(1);
    expect(uploads[0]?.contentType).toBe(failureCase.contentType);
    expect(uploads[0]?.base64).toBe(
      readFileSync(recognitionFixtureImagePath(failureCase.fixture)).toString("base64"),
    );

    await expectInAppError(page, failureCase.copy);
    const uploadId = uploads[0]?.id;
    expect(uploadId).toBeTruthy();
    expect(
      sidecar
        .requests()
        .filter(
          (request) => request.method === "GET" && request.path === `/v2/imago/uploads/${uploadId}`,
        ).length,
    ).toBeGreaterThanOrEqual(2);
    expect(nativeDialogs).toEqual([]);

    const dialog = errorDialog(page);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    await expect(recognitionDialog(page)).toBeVisible();
    await expect(page.locator('input[value="Add to Canvas"]')).toBeDisabled();
    await expect(page.locator('input[value="Open as new Project"]')).toBeDisabled();
  });
}

test("a 503 model-unavailable failure shows the setup copy and reveals the Models control until Verify succeeds", async ({
  page,
  sidecar,
}) => {
  const nativeDialogs = trackNativeDialogs(page);
  sidecar.failRoute("imago/uploads", {
    status: 503,
    times: 1,
    body: { error: "Recognition models are not available. Check the model setup." },
  });
  await openRecognition(page, sidecar, "caffeine.png");

  await expectInAppError(
    page,
    "Molecule recognition is not set up. Open the Models entry in the toolbar to set up or repair the recognition models.",
  );
  expect(nativeDialogs).toEqual([]);

  const modelsButton = page.locator('.Ketcher-root button:has(img[alt="Models"])');
  await expect(modelsButton).toBeVisible();

  const dialog = errorDialog(page);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(modelsButton).toBeVisible();

  await page.locator('[data-testid="open-dialog"] [data-testid="close-window-button"]').click();
  await expect(recognitionDialog(page)).toHaveCount(0);
  await modelsButton.click();

  const models = page.getByRole("dialog", { name: "Models" });
  await expect(models).toBeVisible();
  await expect(models).toContainText("Models ready");
  await expect(models).toContainText(
    "A recognition attempt reported the models unavailable. Run Verify to check the installed files.",
  );
  await models.getByRole("button", { name: "Verify", exact: true }).click();
  await expect(modelsButton).toBeHidden();
  await models.getByRole("button", { name: "Later" }).click();
  await expect(models).toBeHidden();
});

test("an offline upload failure renders the in-app error dialog without a native alert", async ({
  page,
  sidecar,
}) => {
  const nativeDialogs = trackNativeDialogs(page);
  sidecar.failRoute("imago/uploads", { abort: true, times: 1 });
  await openRecognition(page, sidecar, "caffeine.png");

  const dialog = errorDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName("Structure problem");
  await expect(dialog).toContainText(
    "The chemistry server is not responding. Restart the app or check the connection.",
  );
  const text = await dialog.innerText();
  expect(text).not.toMatch(/"(state|error)":/);
  expect(text).not.toContain("FAILURE");
  expect(text).not.toMatch(/Failed to fetch|Load failed/);
  expect(nativeDialogs).toEqual([]);

  await expect(recognitionDialog(page)).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('input[value="Add to Canvas"]')).toBeDisabled();
});

test("a 400 upload validation error shows the unsupported image format copy", async ({
  page,
  sidecar,
}) => {
  const nativeDialogs = trackNativeDialogs(page);
  sidecar.failRoute("imago/uploads", {
    status: 400,
    times: 1,
    body: { error: "unsupported image content type: image/png" },
  });
  await openRecognition(page, sidecar, "caffeine.png");

  await expectInAppError(
    page,
    "This image format is not supported. Choose a PNG, JPEG or WebP file.",
  );
  expect(nativeDialogs).toEqual([]);

  const dialog = errorDialog(page);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(recognitionDialog(page)).toBeVisible();
  await expect(page.locator('input[value="Add to Canvas"]')).toBeDisabled();
});
