// Contract tests for the US-003 support fixtures and privacy boundary (ADR 0018,
// docs/planning/contracts.md §6.5–§6.6).
//
// The committed Playwright boundary mocks `support_info`/`log_dir`, the sidecar
// `/v2/info`, `/v2/health` and `/v2/models` snapshots and the feedback opener.
// These tests pin the documented shapes, the fixed GitHub target, the absence
// of secrets/images/documents and the no-network fixture rule. They read the
// fixture modules and planning docs; they never launch Playwright, contact
// GitHub or touch the real filesystem.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(relativePath) {
  return readFileSync(path.join(ROOT, relativePath), "utf8");
}

test("support_info fixture matches the documented host command contract", async () => {
  const {
    SUPPORT_APP_VERSION,
    SUPPORT_ARCH,
    SUPPORT_LOG_DIR,
    SUPPORT_LOG_FILES,
    SUPPORT_OS,
    SUPPORT_OS_VERSION,
    SUPPORT_RUNTIME,
    supportInfoFixture,
  } = await import("../../e2e/support/support.ts");

  const info = supportInfoFixture();

  assert.deepEqual(Object.keys(info).sort(), [
    "app_version",
    "arch",
    "log_dir",
    "log_files",
    "os",
    "os_version",
    "runtime",
  ]);
  assert.equal(info.app_version, SUPPORT_APP_VERSION);
  assert.equal(info.os, SUPPORT_OS);
  assert.equal(info.os_version, SUPPORT_OS_VERSION);
  assert.equal(info.arch, SUPPORT_ARCH);
  assert.equal(info.runtime, SUPPORT_RUNTIME);
  assert.equal(info.log_dir, SUPPORT_LOG_DIR);
  assert.deepEqual(info.log_files, [...SUPPORT_LOG_FILES]);
  assert.ok(
    info.log_files.every((name) => !name.includes("/") && !name.includes("\\")),
    "log_files must contain base names only",
  );

  const missing = supportInfoFixture({ log_dir: null });
  assert.equal(missing.log_dir, null);
  assert.deepEqual(missing.log_files, [], "a missing log directory reports no files");

  const unresolved = supportInfoFixture({
    os: null,
    os_version: null,
    arch: null,
    runtime: null,
  });
  assert.equal(unresolved.os, null);
  assert.equal(unresolved.os_version, null);
  assert.equal(unresolved.arch, null);
  assert.equal(unresolved.runtime, null);

  const mutated = supportInfoFixture();
  mutated.log_files.push("other.log");
  assert.deepEqual(
    supportInfoFixture().log_files,
    [...SUPPORT_LOG_FILES],
    "callers must not share the fixture array",
  );
});

test("feedback fixtures pin the fixed GitHub repository and only title/body parameters", async () => {
  const { FEEDBACK_ISSUE_BASE_URL, FEEDBACK_REPOSITORY, feedbackIssueUrlFixture } =
    await import("../../e2e/support/support.ts");

  assert.equal(FEEDBACK_REPOSITORY, "spalax-dev/chemistry_draw");
  assert.equal(FEEDBACK_ISSUE_BASE_URL, "https://github.com/spalax-dev/chemistry_draw/issues/new");

  const url = new URL(
    feedbackIssueUrlFixture({ title: "Crash on open", body: "Line 1\nLine 2 café" }),
  );
  assert.equal(`${url.origin}${url.pathname}`, FEEDBACK_ISSUE_BASE_URL);
  assert.equal(url.hash, "");
  assert.deepEqual([...url.searchParams.keys()], ["title", "body"]);
  assert.equal(url.searchParams.get("title"), "Crash on open");
  assert.equal(url.searchParams.get("body"), "Line 1\nLine 2 café");
  assert.match(url.search, /^\?title=Crash\+on\+open&body=/);

  const empty = new URL(feedbackIssueUrlFixture({ title: "", body: "" }));
  assert.equal(empty.search, "?title=&body=", "empty form values remain empty parameters");

  const contracts = read("docs/planning/contracts.md");
  const adr = read("docs/planning/adr/0018-privacy-safe-support-diagnostics.md");
  assert.ok(contracts.includes(FEEDBACK_ISSUE_BASE_URL), "contracts §6.6.3 pins the URL");
  assert.ok(adr.includes(FEEDBACK_ISSUE_BASE_URL), "ADR 0018 pins the URL");
});

test("support fixtures carry no secrets, images, documents or raw log content", async () => {
  const { supportInfoFixture, supportRecentErrorsFixture, SUPPORT_RECENT_ERRORS } =
    await import("../../e2e/support/support.ts");

  const serialized = JSON.stringify({
    info: supportInfoFixture(),
    errors: supportRecentErrorsFixture(),
  });

  assert.doesNotMatch(
    serialized,
    /data:image|base64|\.ket\b|molfile|SMILES|InChI=|SDF|password|secret|authorization|cookie|api[-_]?key|session/i,
  );
  assert.deepEqual(supportRecentErrorsFixture(), [...SUPPORT_RECENT_ERRORS]);

  for (const entry of supportRecentErrorsFixture()) {
    assert.deepEqual(Object.keys(entry).sort(), ["level", "message", "source", "timestamp"]);
    assert.match(entry.timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(["frontend", "host", "sidecar"].includes(entry.source));
    assert.ok(["warn", "error"].includes(entry.level));
    assert.ok(entry.message.length <= 500, "recent-error messages stay capped at 500 chars");
  }
});

test("sidecar support fixtures mirror /v2/info, /v2/health and /v2/models shapes", async () => {
  const {
    INDIGO_VERSION,
    SIDECAR_VERSION,
    modelsStatus,
    sidecarHealthFixture,
    sidecarInfoFixture,
  } = await import("../../e2e/support/sidecar.ts");

  const info = sidecarInfoFixture({
    port: 9444,
    imagoVersions: ["local-ocsr"],
  });
  assert.deepEqual(Object.keys(info).sort(), [
    "Indigo",
    "api_path",
    "imago_versions",
    "indigo_version",
  ]);
  assert.equal(info.indigo_version, INDIGO_VERSION);
  assert.equal(info.Indigo.version, INDIGO_VERSION);
  assert.equal(info.api_path, "http://127.0.0.1:9444/v2");
  assert.deepEqual(info.imago_versions, ["local-ocsr"]);

  const health = sidecarHealthFixture({
    port: 9444,
    models: ["image-classifier@Iagea/d21f4cb"],
  });
  assert.deepEqual(Object.keys(health).sort(), [
    "indigo_version",
    "models",
    "onnxruntime_version",
    "pid",
    "port",
    "status",
    "uptime_seconds",
    "version",
  ]);
  assert.equal(health.status, "ok");
  assert.equal(health.version, SIDECAR_VERSION);
  assert.equal(health.port, 9444);
  assert.equal(health.indigo_version, INDIGO_VERSION);
  assert.deepEqual(health.models, ["image-classifier@Iagea/d21f4cb"]);

  const models = modelsStatus("ready");
  for (const key of [
    "ready",
    "manifest_present",
    "catalog_version",
    "installed_catalog_version",
    "update_available",
    "installed_bytes",
    "total_bytes",
    "download",
    "models",
  ]) {
    assert.ok(key in models, `the /v2/models fixture must expose ${key}`);
  }
});

test("e2e support mocks handle the support commands and never issue network requests", () => {
  const tauri = read("e2e/support/tauri.ts");
  assert.match(tauri, /case "support_info":/);
  assert.match(tauri, /case "log_dir":/);
  assert.match(tauri, /case "plugin:opener\|open_url":/);
  assert.match(tauri, /openedUrls/);
  assert.match(tauri, /setSupportInfo/);
  assert.match(tauri, /setLogDir/);
  assert.match(tauri, /supportInfoFixture/);

  for (const file of ["e2e/support/tauri.ts", "e2e/support/sidecar.ts", "e2e/support/support.ts"]) {
    const source = read(file);
    assert.doesNotMatch(
      source,
      /\bfetch\(|XMLHttpRequest|sendBeacon/,
      `${file} must not issue a real network request`,
    );
  }
});
