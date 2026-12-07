#!/usr/bin/env node
/**
 * US-02 model capture: download the pinned model catalog into a model root.
 *
 * The authoritative performance capture runs on the `ubuntu-24.04` CI runner
 * (ADR 0013, `docs/harness/perf.md` section 7). Model weights are not vendored
 * and must not be committed, so the capture job has to install them first.
 * This script does the only supported thing: it spawns the release sidecar and
 * drives the sidecar's verified downloader over loopback. It never downloads a
 * file itself and never fetches a URL.
 *
 * Flow:
 *
 * 1. spawn `target/release/indigo-server` with `LD_LIBRARY_PATH`,
 *    `ORT_DYLIB_PATH`, `CHEMISTRY_MODELS_DIR` and a free loopback
 *    `INDIGO_PORT`, and read the port from the sidecar's `INDIGO_PORT=<port>`
 *    line;
 * 2. wait for `GET /v2/health` to answer 200;
 * 3. `POST /v2/models/download` (200 = already current, 202 = started);
 * 4. poll `GET /v2/models` until `ready` is true or the download reports
 *    `failed`/`cancelled`, printing progress; a skipped or timed-out download
 *    exits non-zero with the sidecar's own error text;
 * 5. stop the sidecar (SIGTERM, then SIGKILL after a grace period).
 *
 * Boundaries:
 *
 * - It writes nothing itself. The sidecar's downloader creates the model root
 *   and every artifact inside it; catalog paths are relative to the root and
 *   `..` is rejected by the sidecar, so nothing outside `--models` is written.
 * - It only talks to the loopback sidecar it spawned. The sidecar's download
 *   URLs come from the compiled catalog (`model-catalog.json`), not from this
 *   script.
 * - The model root must already have an existing parent directory; the script
 *   does not create directories.
 *
 * Usage:
 *   node scripts/perf/fetch-models.mjs --models <dir> [options]
 *   node scripts/perf/fetch-models.mjs --help
 *
 * The pure helpers (`parsePortLine`, `parseJsonBody`, `downloadPhase`,
 * `downloadProgress`, `progressText`, `formatBytes`) are exported and unit
 * tested in `scripts/lib/fetch-models.test.mjs` without a real sidecar.
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, statSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_SIDECAR = path.join("target", "release", "indigo-server");
const DEFAULT_LIB_DIR = path.join("src-tauri", "lib", "linux-x86_64");
const DEFAULT_ORT = path.join(".ort", "linux-x86_64", "libonnxruntime.so");

/** How long the sidecar may take to print its port and pass health. */
const STARTUP_TIMEOUT_MS = 30_000;

/** How often progress is printed while the poll interval is short. */
const PROGRESS_INTERVAL_MS = 15_000;

/** Maximum sidecar stdout kept for port parsing; logs after it are mirrored only. */
const PORT_BUFFER_LIMIT = 64 * 1024;

// --- Pure helpers (unit tested) --------------------------------------------

/**
 * Download states serialized by the sidecar's `download.state`.
 *
 * `idle` is the restart state and is also reported after a no-op download
 * request; `ready` is reported when the installed set is complete even if this
 * process never downloaded it, so readiness must be read from `ready`, not
 * from `state`.
 */
export const DOWNLOAD_STATES = new Set([
  "idle",
  "downloading",
  "verifying",
  "ready",
  "cancelled",
  "failed",
]);

function describeType(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function truncate(text, length = 400) {
  const value = typeof text === "string" ? text : String(text);
  return value.length <= length ? value : `${value.slice(0, length)}...`;
}

/**
 * Parse one JSON object, with an error that names the body and quotes a prefix
 * of it. Used for `/v2/health` and `/v2/models`; arrays and primitives are
 * rejected because every route in question answers an object.
 */
export function parseJsonBody(text, label = "response body") {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(
      `${label} is not valid JSON: ${JSON.stringify(truncate(text)) || "<empty body>"}`,
    );
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be a JSON object, got ${describeType(value)}`);
  }
  return value;
}

/**
 * Read the port from the sidecar's stdout.
 *
 * The release sidecar prints `INDIGO_PORT=<port>` once, then logs. A partial
 * chunk has no match yet and returns `null`; a reported port of 0 is not
 * reachable and also returns `null`. The last matching line wins.
 */
export function parsePortLine(text) {
  if (typeof text !== "string") return null;
  const matches = [...text.matchAll(/^INDIGO_PORT=(\d+)\s*$/gm)];
  if (matches.length === 0) return null;
  const port = Number(matches[matches.length - 1][1]);
  return Number.isInteger(port) && port > 0 && port <= 65_535 ? port : null;
}

function downloadObject(status) {
  return status !== null && typeof status === "object" ? status.download : null;
}

/**
 * Why a failed download failed, in the sidecar's words.
 *
 * The downloader always writes an actionable `download.error` on `failed`;
 * this helper guarantees a non-empty message even when it did not.
 */
export function failedReason(download) {
  const detail =
    download !== null && typeof download === "object" && typeof download.error === "string"
      ? download.error.trim()
      : "";
  return detail === "" ? "the model download failed without an error message" : detail;
}

/**
 * Classify a `GET /v2/models` body as `ready`, `pending` or `failed`.
 *
 * - `ready` wins over `download.state`: a no-op request leaves the state at
 *   `idle` while `ready` is true.
 * - A body that says ready while a listed model is not installed is a
 *   contradiction and fails instead of letting an incomplete root look ready.
 * - `failed` carries the sidecar's error; `cancelled` is a failure for this
 *   capture (a manual job should rerun, not resume).
 * - Everything else (`idle`, `downloading`, `verifying`, unknown) is pending,
 *   so the caller keeps polling until the deadline.
 */
export function downloadPhase(status) {
  if (status === null || typeof status !== "object" || Array.isArray(status)) {
    return {
      phase: "failed",
      state: null,
      reason: "the model status is not a JSON object",
    };
  }

  const download = downloadObject(status);
  const state =
    download !== null && typeof download === "object" && typeof download.state === "string"
      ? download.state
      : null;

  if (status.ready === true) {
    const missing = Array.isArray(status.models)
      ? status.models
          .filter(
            (model) => model === null || typeof model !== "object" || model.installed !== true,
          )
          .map((model) => String(model?.key ?? "unknown"))
      : [];
    if (missing.length > 0) {
      return {
        phase: "failed",
        state,
        reason: `status says ready but these models are not installed: ${missing.join(", ")}`,
      };
    }
    return { phase: "ready", state, reason: null };
  }

  if (state === "failed") {
    return { phase: "failed", state, reason: failedReason(download) };
  }
  if (state === "cancelled") {
    return {
      phase: "failed",
      state,
      reason: "the model download was cancelled; rerun the capture",
    };
  }

  return { phase: "pending", state, reason: null };
}

/** Progress of a `GET /v2/models` body, with `percent: null` when there is no total. */
export function downloadProgress(status) {
  const download = downloadObject(status);
  const source = download !== null && typeof download === "object" ? download : {};
  const downloadedBytes = Number.isFinite(source.downloaded_bytes) ? source.downloaded_bytes : 0;
  const totalBytes = Number.isFinite(source.total_bytes) ? source.total_bytes : 0;
  const percent = totalBytes > 0 ? Math.min(100, (downloadedBytes / totalBytes) * 100) : null;
  const currentFile = typeof source.current_file === "string" ? source.current_file : null;
  return { downloadedBytes, totalBytes, percent, currentFile };
}

/** True when the state is one the sidecar defines; `false` still polls. */
export function isKnownState(state) {
  return typeof state === "string" && DOWNLOAD_STATES.has(state);
}

/** Human-readable byte count (binary units) for progress and the final summary. */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "n/a";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

/** One-line progress text for the capture log. */
export function progressText(status) {
  const state =
    status !== null && typeof status === "object" && typeof status.download?.state === "string"
      ? status.download.state
      : "unknown";
  const progress = downloadProgress(status);
  const parts = [state];
  if (progress.percent !== null) parts.push(`${progress.percent.toFixed(1)}%`);
  if (progress.totalBytes > 0) {
    parts.push(`${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes)}`);
  }
  if (progress.currentFile !== null) parts.push(progress.currentFile);
  return parts.join(" ");
}

// --- CLI -------------------------------------------------------------------

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

const FLAG_OPTIONS = new Set(["help"]);
const VALUE_OPTIONS = new Set([
  "models",
  "sidecar",
  "lib-dir",
  "ort",
  "timeout",
  "download-timeout",
  "poll-interval",
]);

function parseOptions(argv) {
  const options = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "-h") {
      options.help = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      throw new UsageError(`unexpected argument ${JSON.stringify(arg)}`);
    }

    const equals = arg.indexOf("=");
    const key = equals === -1 ? arg.slice(2) : arg.slice(2, equals);

    if (FLAG_OPTIONS.has(key)) {
      if (equals !== -1) throw new UsageError(`--${key} does not take a value`);
      options[key] = true;
      continue;
    }
    if (!VALUE_OPTIONS.has(key)) {
      throw new UsageError(`unknown option --${key}`);
    }

    let value;
    if (equals === -1) {
      value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new UsageError(`--${key} needs a value`);
      }
      index += 1;
    } else {
      value = arg.slice(equals + 1);
    }
    options[key] = value;
  }

  return options;
}

function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new UsageError(`${label} must be a positive integer, got ${value}`);
  }
  return number;
}

function resolveConfig(options) {
  const modelsValue = options.models ?? process.env.CHEMISTRY_MODELS_DIR ?? "";
  if (modelsValue.trim() === "") {
    throw new UsageError("--models is required (or set CHEMISTRY_MODELS_DIR)");
  }

  const config = {
    models: path.resolve(REPO_ROOT, modelsValue),
    sidecar: path.resolve(REPO_ROOT, options.sidecar ?? DEFAULT_SIDECAR),
    libDir: path.resolve(REPO_ROOT, options["lib-dir"] ?? DEFAULT_LIB_DIR),
    ort: path.resolve(REPO_ROOT, options.ort ?? process.env.ORT_DYLIB_PATH ?? DEFAULT_ORT),
    timeout: positiveInteger(options.timeout ?? 300_000, "--timeout"),
    downloadTimeout: positiveInteger(
      options["download-timeout"] ?? 1_800_000,
      "--download-timeout",
    ),
    pollInterval: positiveInteger(options["poll-interval"] ?? 2_000, "--poll-interval"),
  };

  if (existsSync(config.models) && !statSync(config.models).isDirectory()) {
    throw new UsageError(`--models must be a directory, got a file: ${config.models}`);
  }
  if (!existsSync(path.dirname(config.models))) {
    throw new UsageError(
      `the parent directory of --models must exist: ${path.dirname(config.models)}`,
    );
  }
  if (!existsSync(config.sidecar)) {
    throw new UsageError(
      `sidecar is missing: ${config.sidecar} (build it with cargo build --release -p indigo-server)`,
    );
  }
  if (!existsSync(config.libDir)) {
    throw new UsageError(
      `native library directory is missing: ${config.libDir} (run the builder image / task libs)`,
    );
  }
  if (!existsSync(config.ort)) {
    throw new UsageError(
      `ONNX Runtime is missing: ${config.ort} (run scripts/fetch-onnxruntime.sh)`,
    );
  }

  return config;
}

function printHelp() {
  console.log(`Usage: node scripts/perf/fetch-models.mjs --models <dir> [options]

Spawns the release sidecar, waits for /v2/health, starts POST /v2/models/download
and polls GET /v2/models until the installed model set is ready or the download
fails. The sidecar's verified downloader writes only inside the model root; this
script writes nothing and never fetches a URL itself.

Options:
  --models <dir>            model root (required; falls back to $CHEMISTRY_MODELS_DIR)
  --sidecar <path>          release sidecar (default: target/release/indigo-server)
  --lib-dir <path>          native Indigo dir prepended to LD_LIBRARY_PATH
                            (default: src-tauri/lib/linux-x86_64)
  --ort <path>              ONNX Runtime dylib (default: $ORT_DYLIB_PATH or
                            .ort/linux-x86_64/libonnxruntime.so)
  --timeout <ms>            per-request timeout (default: 300000)
  --download-timeout <ms>   overall download deadline (default: 1800000)
  --poll-interval <ms>      GET /v2/models interval (default: 2000)
  --help                    Show this help

Exit codes: 0 ready, 1 download or sidecar failure, 2 usage or missing input.`);
}

// --- Sidecar lifecycle -----------------------------------------------------

function sidecarEnv(config, port) {
  const env = {
    ...process.env,
    INDIGO_PORT: String(port),
    CHEMISTRY_MODELS_DIR: config.models,
    ORT_DYLIB_PATH: config.ort,
  };
  env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH
    ? `${config.libDir}:${env.LD_LIBRARY_PATH}`
    : config.libDir;
  return env;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Reserve a free loopback port and release it.
 *
 * The sidecar prints the port it was asked to bind, and `INDIGO_PORT=0` is
 * reported as `0` rather than the OS-assigned port, so the caller must pick a
 * concrete port. This mirrors `scripts/perf/measure.mjs`; a small race with
 * another process is handled by the sidecar walking forward and reporting the
 * port it actually bound.
 */
async function freeLoopbackPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  return address.port;
}

async function launchSidecar(config) {
  const requestedPort = await freeLoopbackPort();
  const child = spawn(config.sidecar, [], {
    cwd: REPO_ROOT,
    env: sidecarEnv(config, requestedPort),
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  child.stderr.on("data", (chunk) => process.stderr.write(`[sidecar] ${chunk}`));

  try {
    const port = await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error("sidecar did not report INDIGO_PORT within 30 s"));
      }, STARTUP_TIMEOUT_MS);

      child.stdout.on("data", (chunk) => {
        process.stdout.write(`[sidecar] ${chunk}`);
        if (stdout.length < PORT_BUFFER_LIMIT) stdout += chunk.toString();
        const parsed = parsePortLine(stdout);
        if (parsed !== null && !settled) {
          settled = true;
          clearTimeout(timer);
          resolve(parsed);
        }
      });
      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`sidecar failed to start: ${error.message}`));
      });
      child.once("exit", (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          new Error(`sidecar exited before reporting a port (code ${code}, signal ${signal})`),
        );
      });
    });

    return { child, port };
  } catch (error) {
    // A failed startup must not leak the process or keep the event loop alive.
    await stopSidecar(child);
    throw error;
  }
}

async function stopSidecar(child) {
  if (child === null || child === undefined || child.pid === undefined) return;
  if (child.exitCode !== null || child.signalCode !== null) return;

  child.kill("SIGTERM");
  const closed = await Promise.race([
    once(child, "close")
      .then(() => true)
      .catch(() => true),
    delay(5_000).then(() => false),
  ]);
  if (!closed) child.kill("SIGKILL");
}

function requestTimeout(ms) {
  return AbortSignal.timeout(ms);
}

async function waitForHealth(baseUrl, timeout) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  let last = "no response";

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/v2/health`, {
        signal: requestTimeout(Math.min(timeout, 5_000)),
      });
      const text = await response.text();
      if (response.ok) return parseJsonBody(text, "GET /v2/health body");
      last = `HTTP ${response.status}: ${truncate(text)}`;
    } catch (error) {
      last = error.message;
    }
    await delay(200);
  }

  throw new Error(`sidecar health never became ready (${last})`);
}

async function startDownload(baseUrl, timeout) {
  const response = await fetch(`${baseUrl}/v2/models/download`, {
    method: "POST",
    signal: requestTimeout(timeout),
  });
  const text = await response.text();
  if (response.status !== 200 && response.status !== 202) {
    throw new Error(`POST /v2/models/download returned HTTP ${response.status}: ${truncate(text)}`);
  }
  return {
    status: parseJsonBody(text, "POST /v2/models/download body"),
    httpStatus: response.status,
  };
}

async function pollUntilReady(baseUrl, config, child, startedAt) {
  const deadline = Date.now() + config.downloadTimeout;
  let lastError = null;
  let lastProgress = 0;

  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `sidecar exited during the download (code ${child.exitCode}, signal ${child.signalCode})`,
      );
    }

    let status;
    try {
      const response = await fetch(`${baseUrl}/v2/models`, {
        signal: requestTimeout(Math.min(config.timeout, 30_000)),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`GET /v2/models returned HTTP ${response.status}: ${truncate(text)}`);
      }
      status = parseJsonBody(text, "GET /v2/models body");
    } catch (error) {
      lastError = error;
      await delay(config.pollInterval);
      continue;
    }

    const phase = downloadPhase(status);
    if (phase.phase === "ready") {
      return { status, elapsedMs: Date.now() - startedAt };
    }
    if (phase.phase === "failed") {
      throw new Error(`model download failed: ${phase.reason}`);
    }

    const now = Date.now();
    if (now - lastProgress >= PROGRESS_INTERVAL_MS) {
      console.log(`models: ${progressText(status)}`);
      lastProgress = now;
    }
    await delay(config.pollInterval);
  }

  const suffix = lastError === null ? "" : `; last poll error: ${lastError.message}`;
  throw new Error(`model download did not finish within ${config.downloadTimeout} ms${suffix}`);
}

// --- Main ------------------------------------------------------------------

function installedSummary(status) {
  const models = Array.isArray(status.models) ? status.models : [];
  return models
    .map((model) => {
      const key = String(model?.key ?? "unknown");
      const id = typeof model?.id === "string" ? model.id : "unknown";
      const bytes = Number.isFinite(model?.total_bytes) ? model.total_bytes : 0;
      return `  ${key}: ${id} (${formatBytes(bytes)})`;
    })
    .join("\n");
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help === true) {
    printHelp();
    return;
  }

  const config = resolveConfig(options);
  console.log(`models: ${config.models}`);
  console.log(`sidecar: ${path.relative(REPO_ROOT, config.sidecar)}`);
  console.log(`onnxruntime: ${path.relative(REPO_ROOT, config.ort)}`);

  let child = null;
  const killOnSignal = () => {
    if (child !== null) child.kill("SIGTERM");
    process.exit(130);
  };
  process.once("SIGINT", killOnSignal);
  process.once("SIGTERM", killOnSignal);

  try {
    const sidecar = await launchSidecar(config);
    child = sidecar.child;
    const baseUrl = `http://127.0.0.1:${sidecar.port}`;
    console.log(`sidecar port: ${sidecar.port}`);

    const health = await waitForHealth(baseUrl, config.timeout);
    const models = Array.isArray(health.models) ? health.models.length : 0;
    console.log(`health: ok${models === 0 ? "" : ` (${models} model(s) visible)`}`);

    const startedAt = Date.now();
    const download = await startDownload(baseUrl, config.timeout);
    console.log(
      download.httpStatus === 200
        ? "download: install already current; verifying"
        : "download: started",
    );

    // A no-op response is already ready; checking it here avoids one poll.
    if (downloadPhase(download.status).phase === "ready") {
      console.log(`models: ready in ${Date.now() - startedAt} ms`);
      console.log(installedSummary(download.status));
      return;
    }

    const ready = await pollUntilReady(baseUrl, config, child, startedAt);
    const phase = downloadPhase(ready.status);
    if (phase.phase !== "ready") {
      throw new Error(`unexpected final model state: ${phase.phase}`);
    }
    console.log(`models: ready in ${ready.elapsedMs} ms (${progressText(ready.status)})`);
    console.log(installedSummary(ready.status));
    const manifest = ready.status.manifest_present === true ? "manifest.json present" : "";
    console.log(`model root: ${config.models}${manifest === "" ? "" : ` (${manifest})`}`);
  } finally {
    process.removeListener("SIGINT", killOnSignal);
    process.removeListener("SIGTERM", killOnSignal);
    await stopSidecar(child);
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main().catch((error) => {
    console.error(`fetch-models: ${error.message}`);
    process.exitCode = error instanceof UsageError ? 2 : 1;
  });
}
