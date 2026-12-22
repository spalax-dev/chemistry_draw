/**
 * Playwright integration specs for the US-003 support diagnostics and feedback
 * view (ADR 0018, `docs/testing.md` §6.6, `docs/planning/contracts.md` §6.6).
 *
 * Coverage: the backstage About support view renders the deterministic
 * app/OS/runtime/sidecar/model/diagnostics data, log location and files,
 * structured recent errors, copies/saves redacted schema-version-1 JSON and
 * opens the prefilled fixed-repository GitHub issue through the mocked opener
 * with only the user-entered title and body. No real GitHub request, upload,
 * sidecar, filesystem or network is touched.
 */
import type { Page } from "@playwright/test";

import { expect, gotoApp, test, waitForEditorReady } from "./support/fixtures";
import {
  FEEDBACK_ISSUE_BASE_URL,
  SUPPORT_APP_VERSION,
  SUPPORT_ARCH,
  SUPPORT_LOG_DIR,
  SUPPORT_LOG_FILES,
  SUPPORT_OS,
  SUPPORT_OS_VERSION,
  feedbackIssueUrlFixture,
} from "./support/support";
import { INDIGO_VERSION, SIDECAR_PORT, SIDECAR_VERSION } from "./support/sidecar";

interface DiagnosticsJson {
  schema_version: number;
  generated_at: string;
  app: { name: string; version: string };
  os: { platform: string | null; version: string | null; arch: string | null } | null;
  runtime: {
    kind: string;
    label: string;
    user_agent: string;
    ketcher: string;
    react: string;
  };
  sidecar: {
    port: number | null;
    info: { indigo_version: string | null; api_path?: string | null } | null;
    health: { status: string | null; version: string | null } | null;
  };
  models: { ready: boolean | null } | null;
  log: { dir: string | null; files: string[] };
  recent_errors: Array<{
    timestamp: string;
    source: string;
    level: string;
    message: string;
  }>;
}

function backstage(page: Page) {
  return page.getByRole("dialog", { name: /Zuro/ });
}

function supportPane(page: Page) {
  return backstage(page).getByRole("region", { name: "Support" });
}

async function openAbout(page: Page): Promise<void> {
  const root = backstage(page);
  await root
    .getByRole("navigation", { name: "Backstage sections" })
    .getByRole("button", {
      name: "About",
    })
    .click();
  await expect(root.getByRole("heading", { name: "About", level: 2 })).toBeVisible();
}

test("About support view shows diagnostics, log location, recent errors and redacted JSON", async ({
  page,
  sidecar,
  tauri,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: "http://127.0.0.1:1420" });
  await gotoApp(page);
  await waitForEditorReady(page, sidecar);

  const recentMessage = "The chemistry server stopped unexpectedly. Restart the app.";
  await page.evaluate((message) => {
    console.error(message);
  }, recentMessage);
  await page.evaluate(() => {
    console.error(
      "password=hunter2 data:image/png;base64,AAAA SMILES CCO authorization=Bearer topsecret",
    );
  });

  await openAbout(page);
  const support = supportPane(page);
  await expect(support.getByRole("heading", { name: "Support", level: 3 })).toBeVisible();
  await expect(support).toContainText(`Zuro ${SUPPORT_APP_VERSION}`);
  await expect(support).toContainText(`${SUPPORT_OS} · ${SUPPORT_OS_VERSION} · ${SUPPORT_ARCH}`);
  await expect(support).toContainText("Desktop (Tauri)");
  await expect(support).toContainText(`:${SIDECAR_PORT}`);
  await expect(support).toContainText("health ok");
  await expect(support).toContainText(`v${SIDECAR_VERSION}`);
  await expect(support.locator("li").filter({ hasText: /^Models/ })).toContainText("Ready");
  await expect(support.locator("li").filter({ hasText: /^Log location/ })).toContainText(
    SUPPORT_LOG_DIR,
  );
  await expect(support.locator("li").filter({ hasText: /^Log files/ })).toContainText(
    SUPPORT_LOG_FILES[0],
  );
  await expect(support).toContainText(recentMessage);
  await expect(support).toContainText("[redacted]");

  const supportText = await support.innerText();
  expect(supportText).not.toContain("hunter2");
  expect(supportText).not.toContain("topsecret");
  expect(supportText).not.toContain("AAAA");
  expect(supportText).not.toMatch(/\bCCO\b/);

  await support.getByRole("button", { name: "Copy JSON" }).click();
  await expect(support.getByRole("status")).toContainText("Copied");
  const copiedText = await page.evaluate(() => navigator.clipboard.readText());
  const copied = JSON.parse(copiedText) as DiagnosticsJson;
  expect(copied.schema_version).toBe(1);
  expect(copied.generated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  expect(copied.app).toEqual({ name: "Zuro", version: SUPPORT_APP_VERSION });
  expect(copied.os).toEqual({
    platform: SUPPORT_OS,
    version: SUPPORT_OS_VERSION,
    arch: SUPPORT_ARCH,
  });
  expect(copied.runtime.kind).toBe("desktop");
  expect(copied.runtime.label).toBe("Desktop (Tauri)");
  expect(copied.runtime.ketcher).toBe("3.21.0");
  expect(copied.runtime.react).toBe("18.3.1");
  expect(copied.sidecar.port).toBe(SIDECAR_PORT);
  expect(copied.sidecar.info?.indigo_version).toBe(INDIGO_VERSION);
  expect(copied.sidecar.health?.status).toBe("ok");
  expect(copied.models?.ready).toBe(true);
  expect(copied.log).toEqual({ dir: SUPPORT_LOG_DIR, files: [...SUPPORT_LOG_FILES] });
  expect(copied.recent_errors.some((entry) => entry.message === recentMessage)).toBe(true);
  const copiedSerialized = JSON.stringify(copied);
  expect(copiedSerialized).not.toContain("hunter2");
  expect(copiedSerialized).not.toContain("topsecret");
  expect(copiedSerialized).not.toContain("AAAA");
  expect(copiedSerialized).not.toMatch(/\bCCO\b/);

  const savedPath = "/home/zuro/zuro-diagnostics.json";
  await tauri.queueSaveResult(savedPath);
  await support.getByRole("button", { name: "Save JSON" }).click();
  await expect.poll(() => tauri.getFile(savedPath)).not.toBeNull();
  const savedText = await tauri.getFile(savedPath);
  expect(savedText).not.toBeNull();
  const saved = JSON.parse(savedText ?? "{}") as DiagnosticsJson;
  expect(saved.schema_version).toBe(1);
  expect(saved.log).toEqual({ dir: SUPPORT_LOG_DIR, files: [...SUPPORT_LOG_FILES] });
  expect(savedText).not.toContain("hunter2");
  expect(savedText).not.toContain("topsecret");
  const snapshot = await tauri.snapshot();
  expect(snapshot.saveCalls).toHaveLength(1);
  expect(String(snapshot.saveCalls[0]?.defaultPath)).toContain("zuro-diagnostics.json");

  const logText = JSON.stringify(snapshot.logs);
  expect(
    snapshot.logs.some(
      (entry) =>
        entry.message.includes("[frontend] session start") &&
        entry.message.includes("event=session_start"),
    ),
  ).toBe(true);
  expect(
    snapshot.logs.some(
      (entry) =>
        entry.message.includes("event=error") && entry.message.includes("component=frontend"),
    ),
  ).toBe(true);
  expect(logText).not.toContain("hunter2");
  expect(logText).not.toContain("topsecret");
  expect(logText).not.toContain("AAAA");
  expect(logText).not.toMatch(/\bCCO\b/);
  expect(requests.filter((url) => url.startsWith("https://github.com"))).toEqual([]);
  expect(requests.some((url) => url.includes("/v2/"))).toBe(true);
});

test("support_info unavailable falls back to log_dir and safe diagnostics defaults", async ({
  page,
  sidecar,
  tauri,
}) => {
  await gotoApp(page);
  await waitForEditorReady(page, sidecar);
  await tauri.setSupportInfo(null);

  await openAbout(page);
  const support = supportPane(page);
  await support.getByRole("button", { name: "Refresh" }).click();
  await expect(support).toContainText(`Zuro ${SUPPORT_APP_VERSION}`);
  await expect(support.locator("li").filter({ hasText: /^OS/ })).toContainText("Unavailable");
  await expect(support.locator("li").filter({ hasText: /^Log location/ })).toContainText(
    SUPPORT_LOG_DIR,
  );
  await expect(support.locator("li").filter({ hasText: /^Log files/ })).toContainText(
    "No log files",
  );
  await expect(support.locator("li").filter({ hasText: /^Models/ })).toContainText("Ready");
  await expect(support).toContainText("Desktop (Tauri)");
});

test("feedback form opens the fixed GitHub issue with only the entered title and body", async ({
  page,
  sidecar,
  tauri,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await gotoApp(page);
  await waitForEditorReady(page, sidecar);

  await openAbout(page);
  const support = supportPane(page);
  await expect(support.getByRole("heading", { name: "Feedback", level: 3 })).toBeVisible();
  await expect(support).toContainText("never attached automatically");
  await expect(support).toContainText("review");

  await support.getByLabel("Title").fill("Crash on open");
  await support.getByLabel("Body").fill("Line 1\nLine 2 café");
  await support.getByRole("button", { name: "Open GitHub issue" }).click();

  const expectedUrl = feedbackIssueUrlFixture({
    title: "Crash on open",
    body: "Line 1\nLine 2 café",
  });
  await expect.poll(async () => (await tauri.snapshot()).openedUrls).toEqual([expectedUrl]);
  const opened = (await tauri.snapshot()).openedUrls;
  expect(opened).toHaveLength(1);
  expect(opened[0]).toBe(expectedUrl);

  const url = new URL(opened[0] ?? "");
  expect(`${url.origin}${url.pathname}`).toBe(FEEDBACK_ISSUE_BASE_URL);
  expect([...url.searchParams.keys()]).toEqual(["title", "body"]);
  expect(url.searchParams.get("title")).toBe("Crash on open");
  expect(url.searchParams.get("body")).toBe("Line 1\nLine 2 café");
  expect(url.hash).toBe("");
  expect(opened[0]).not.toContain("schema_version");
  expect(opened[0]).not.toContain("recent_errors");
  expect(opened[0]).not.toContain(SUPPORT_LOG_DIR);
  expect(requests.filter((requestUrl) => requestUrl.startsWith("https://github.com"))).toEqual([]);
});

test("About support view uses safe text when the sidecar endpoints are unavailable", async ({
  page,
  sidecar,
}) => {
  await gotoApp(page);
  await waitForEditorReady(page, sidecar);
  sidecar.failRoute("health", { abort: true });
  sidecar.failRoute("models", { abort: true });
  sidecar.failRoute("info", { abort: true });

  // Reopening the backstage refreshes the support snapshot against the failed endpoints.
  await backstage(page).getByRole("button", { name: "Back to editor", exact: true }).click();
  await expect(backstage(page)).toBeHidden();
  await page.getByRole("button", { name: "Backstage", exact: true }).click();
  await openAbout(page);
  const support = supportPane(page);

  await expect(support.locator("li").filter({ hasText: /^Models/ })).toContainText("Unavailable");
  await expect(support.locator("li").filter({ hasText: /^Sidecar/ })).toContainText("Unavailable");
  await expect(support).toContainText(SUPPORT_LOG_DIR);
});
