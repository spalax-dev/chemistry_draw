// Contract tests for the US-02 model capture helpers (`scripts/perf/fetch-models.mjs`).
//
// The capture script spawns the release sidecar and drives its verified model
// downloader. The sidecar lifecycle needs a built binary and ~324 MB of models,
// so these tests pin only the pure logic that decides whether a download is
// ready, still running or failed:
//
// 1. `parsePortLine` reads the sidecar's `INDIGO_PORT=` line and ignores
//    unreachable ports.
// 2. `parseJsonBody` rejects non-object bodies with the route name in the error.
// 3. `downloadPhase` treats `ready: true` as done even when the download state
//    is `idle` (the no-op path), and turns `failed`/`cancelled` into an
//    actionable reason.
// 4. Progress and byte formatting do not invent values for a missing total.
//
// References are synthetic: no sidecar, no model, no network.

import assert from "node:assert/strict";
import test from "node:test";

import {
  DOWNLOAD_STATES,
  downloadPhase,
  downloadProgress,
  failedReason,
  formatBytes,
  isKnownState,
  parseJsonBody,
  parsePortLine,
  progressText,
} from "../perf/fetch-models.mjs";

function status(overrides = {}) {
  return {
    ready: false,
    manifest_present: false,
    models: [],
    download: {
      state: "downloading",
      downloaded_bytes: 50,
      total_bytes: 200,
      current_file: "ocsr-handdrawn-fp32/encoder.onnx",
      error: null,
    },
    ...overrides,
  };
}

// --- Port line -------------------------------------------------------------

test("parsePortLine reads the sidecar's reported port", () => {
  assert.equal(parsePortLine("INDIGO_PORT=9321\n"), 9321);
  assert.equal(parsePortLine("INFO boot\nINDIGO_PORT=41234\nINFO listening\n"), 41234);
});

test("parsePortLine returns null until the line is complete", () => {
  assert.equal(parsePortLine(""), null);
  assert.equal(parsePortLine("INFO boot\nINDIGO_PORT="), null);
  assert.equal(parsePortLine("INDIGO_PORT=not-a-number"), null);
  assert.equal(parsePortLine(null), null);
});

test("parsePortLine ignores an unreachable port 0", () => {
  assert.equal(parsePortLine("INDIGO_PORT=0\n"), null);
  assert.equal(parsePortLine("INDIGO_PORT=70000\n"), null);
});

// --- Body parsing ----------------------------------------------------------

test("parseJsonBody returns an object body", () => {
  assert.deepEqual(parseJsonBody('{"ok":true}'), { ok: true });
});

test("parseJsonBody names the route and rejects non-object bodies", () => {
  assert.throws(
    () => parseJsonBody("not json", "GET /v2/models body"),
    /GET \/v2\/models body is not valid JSON: "not json"/,
  );
  assert.throws(
    () => parseJsonBody("", "GET /v2/health body"),
    /GET \/v2\/health body is not valid JSON/,
  );
  assert.throws(
    () => parseJsonBody("[]", "GET /v2/models body"),
    /must be a JSON object, got array/,
  );
  assert.throws(() => parseJsonBody("null", "GET /v2/models body"), /got null/);
  assert.throws(() => parseJsonBody("42", "GET /v2/models body"), /got number/);
});

// --- Download phase --------------------------------------------------------

test("downloadPhase is ready when ready is true, even on the idle no-op path", () => {
  const phase = downloadPhase(
    status({
      ready: true,
      manifest_present: true,
      models: [{ key: "image-classifier", installed: true }],
      download: {
        state: "idle",
        downloaded_bytes: 0,
        total_bytes: 200,
        current_file: null,
        error: null,
      },
    }),
  );
  assert.deepEqual(phase, { phase: "ready", state: "idle", reason: null });
});

test("downloadPhase keeps polling while artifacts are downloading or verifying", () => {
  for (const state of ["idle", "downloading", "verifying"]) {
    const phase = downloadPhase(
      status({ download: { state, downloaded_bytes: 1, total_bytes: 2 } }),
    );
    assert.equal(phase.phase, "pending", `${state} must be pending`);
    assert.equal(phase.state, state);
    assert.equal(phase.reason, null);
  }
});

test("downloadPhase fails with the sidecar's own error text", () => {
  const phase = downloadPhase(
    status({
      download: {
        state: "failed",
        downloaded_bytes: 10,
        total_bytes: 200,
        current_file: null,
        error: "checksum mismatch for encoder.onnx; retry POST /v2/models/download",
      },
    }),
  );
  assert.equal(phase.phase, "failed");
  assert.equal(phase.state, "failed");
  assert.match(phase.reason, /checksum mismatch for encoder\.onnx/);
});

test("downloadPhase supplies an error text when the sidecar sent none", () => {
  const phase = downloadPhase(
    status({ download: { state: "failed", downloaded_bytes: 0, total_bytes: 200, error: null } }),
  );
  assert.equal(phase.phase, "failed");
  assert.equal(phase.reason, "the model download failed without an error message");
});

test("downloadPhase treats a cancelled download as a failed capture", () => {
  const phase = downloadPhase(
    status({ download: { state: "cancelled", downloaded_bytes: 10, total_bytes: 200 } }),
  );
  assert.equal(phase.phase, "failed");
  assert.match(phase.reason, /cancelled/);
});

test("downloadPhase refuses a ready body that lists an uninstalled model", () => {
  const phase = downloadPhase(
    status({
      ready: true,
      models: [
        { key: "image-classifier", installed: true },
        { key: "ocsr-handdrawn", installed: false },
      ],
    }),
  );
  assert.equal(phase.phase, "failed");
  assert.match(
    phase.reason,
    /status says ready but these models are not installed: ocsr-handdrawn/,
  );
});

test("downloadPhase rejects a non-object body instead of looping forever", () => {
  for (const value of [null, [], "ready"]) {
    const phase = downloadPhase(value);
    assert.equal(phase.phase, "failed");
    assert.match(phase.reason, /not a JSON object/);
  }
});

test("downloadPhase keeps polling for an unknown state", () => {
  const phase = downloadPhase(status({ download: { state: "warming-up" } }));
  assert.equal(phase.phase, "pending");
  assert.equal(phase.state, "warming-up");
});

test("isKnownState only accepts the sidecar's six states", () => {
  for (const state of DOWNLOAD_STATES) assert.equal(isKnownState(state), true);
  assert.equal(isKnownState("warming-up"), false);
  assert.equal(isKnownState(null), false);
});

// --- Progress and messages -------------------------------------------------

test("downloadProgress computes a capped percentage from the sidecar's counters", () => {
  assert.deepEqual(downloadProgress(status()), {
    downloadedBytes: 50,
    totalBytes: 200,
    percent: 25,
    currentFile: "ocsr-handdrawn-fp32/encoder.onnx",
  });
  assert.deepEqual(
    downloadProgress(status({ download: { downloaded_bytes: 400, total_bytes: 200 } })),
    {
      downloadedBytes: 400,
      totalBytes: 200,
      percent: 100,
      currentFile: null,
    },
  );
});

test("downloadProgress does not invent a percentage without a total", () => {
  const progress = downloadProgress({ download: { state: "idle" } });
  assert.deepEqual(progress, {
    downloadedBytes: 0,
    totalBytes: 0,
    percent: null,
    currentFile: null,
  });
  assert.equal(downloadProgress(null).percent, null);
});

test("progressText names the state, percentage and current file", () => {
  assert.equal(
    progressText(status()),
    "downloading 25.0% 50 B / 200 B ocsr-handdrawn-fp32/encoder.onnx",
  );
  assert.equal(progressText({ download: { state: "idle" } }), "idle");
  assert.equal(progressText(null), "unknown");
});

test("formatBytes uses binary units and refuses invalid values", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(1023), "1023 B");
  assert.equal(formatBytes(1024), "1.0 KiB");
  assert.equal(formatBytes(323_990_208), "309.0 MiB");
  assert.equal(formatBytes(-1), "n/a");
  assert.equal(formatBytes(Number.NaN), "n/a");
});

test("failedReason trims an error and falls back to a default", () => {
  assert.equal(failedReason({ error: "  disk full  " }), "disk full");
  assert.equal(
    failedReason({ error: "   " }),
    "the model download failed without an error message",
  );
  assert.equal(failedReason(null), "the model download failed without an error message");
});
