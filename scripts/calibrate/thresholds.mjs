#!/usr/bin/env node
/**
 * US-08 threshold calibration driver.
 *
 * Measures the classifier score distribution and the OCSR confidence
 * distribution on the curated toolchain sets, selects a classifier threshold
 * and reports the effect of the current OCSR gate. It does not change any
 * model, manifest or product behaviour: ACT-04 applies the measured values.
 *
 * ## Inputs
 *
 * Dataset roots are resolved under the decimer-onnx-toolchain checkout (default
 * `$DECIMER_TOOLCHAIN_DIR` or `../decimer-onnx-toolchain`):
 *
 * | Set        | Frozen IDs | Root (relative to the toolchain)                                  |
 * | ---------- | ---------: | ----------------------------------------------------------------- |
 * | classifier |       4000 | `data/benchmark/classifier-curated` (`labels.jsonl`)              |
 * | hand-drawn |       1400 | `data/benchmark/handdrawn-hdm` (`labels.jsonl`)                   |
 * | printed    |       1400 | `data/benchmark/hf-clef` and `data/benchmark/hf-jpo` (`labels.jsonl`) |
 *
 * Frozen IDs come from `data/manifests/frozen/{classifier,handdrawn,printed}.frozen.json`
 * so the calibration set is exactly the frozen set. The printed set is the
 * `clef::` + `jpo::` union declared by `printed.frozen.json`; the two benchmark
 * directories already hold the 1400 frozen images.
 *
 * ## Benchmark separation (pilot300)
 *
 * The frozen `pilot` split stays the benchmark and never enters calibration.
 * The driver excludes the union of two sources:
 *
 * 1. `splits.pilot` from each frozen manifest — the current benchmark IDs;
 * 2. the historical `data/benchmark/pilot/*.pilot300.json` details — the
 *    classifier file stores absolute paths, so its IDs are normalised to
 *    `category/filename` before matching. This catches 118 current calibration
 *    rows that belong to the historical pilot but not to the current frozen
 *    pilot.
 *
 * The per-set exclusion counts are written to `summary.json` and `report.md`;
 * excluded rows appear in `details.jsonl` with `excluded: "pilot"` so ACT-04 can
 * prove the separation.
 *
 * ## Classifier selection
 *
 * The sidecar predicts `structure` exactly when `score <= threshold`. The driver
 * records one `score` per curated image (`POST /v2/filter/classify`), drops
 * `reactions` (no binary label), builds the precision/recall curve over the
 * remaining rows and selects the threshold that maximises F1 subject to a recall
 * floor (`--recall-floor`, default 0.95). On an F1 tie it keeps the lowest
 * threshold. If the data cannot satisfy the constraint the run fails; a
 * threshold is never invented. The current manifest threshold is evaluated with
 * the same counts for the before/after table.
 *
 * ## OCSR confidence (informational)
 *
 * `POST /v2/ocsr/recognize` is called for the hand-drawn and printed sets. The
 * driver records `confidence` and `incomplete` and tolerates both response
 * shapes: before ACT-03 (a low confidence or an incomplete decode is `422`) and
 * after ACT-03 (`confidence_threshold` and `below_threshold` are also returned,
 * incomplete stays `422`). It reports the confidence percentiles and how many
 * decodes the current `0.901` gate would reject. It never applies the gate and
 * never changes the recognition path.
 *
 * ## Output
 *
 * Raw runs stay under `build/calibrate/<timestamp>/` (gitignored):
 *
 * - `summary.json` — run identity, inputs, counts, selection, confidence stats;
 * - `report.md` — the human-readable before/after tables;
 * - `classifier-curve.json` — every precision/recall point (classifier group);
 * - `details.jsonl` — one row per request plus the excluded pilot rows;
 * - `sidecar.log`, `converted/` — diagnostics and TIFF→PNG scaffolding.
 *
 * ## Reuse
 *
 * Sidecar start-up (release binary, `LD_LIBRARY_PATH`, `ORT_DYLIB_PATH`,
 * `CHEMISTRY_MODELS_DIR`, loopback port, health wait), image resolution,
 * labels.jsonl parsing and the `score <= threshold` direction reuse
 * `scripts/model-parity.mjs` and `scripts/lib/model-parity.mjs`. The pure metrics
 * live in `scripts/lib/threshold-calibration.mjs` and are unit-tested by
 * `scripts/lib/threshold-calibration.test.mjs`. TIFF conversion mirrors the
 * model-parity §3.6 rule: the toolchain Pillow converts the first frame to RGB
 * PNG; no resize or normalization.
 *
 * Usage:
 *   node scripts/calibrate/thresholds.mjs [options]
 *
 * Options:
 *   --groups <name>       classifier | ocsr | all (default all)
 *   --recall-floor <n>    Classifier recall floor in (0, 1] (default 0.95)
 *   --limit <n>           Cap requests per dataset after exclusion (smoke runs;
 *                         not a final measurement)
 *   --toolchain <dir>     Toolchain checkout (default $DECIMER_TOOLCHAIN_DIR
 *                         or ../decimer-onnx-toolchain)
 *   --sidecar <file>      indigo-server binary (default target/release/indigo-server)
 *   --models <dir>        Model root (default $CHEMISTRY_MODELS_DIR or models)
 *   --ort <file>          ONNX Runtime library (default $ORT_DYLIB_PATH or
 *                         .ort/linux-x86_64/libonnxruntime.so)
 *   --out <dir>           Run directory under build/calibrate/ (default
 *                         build/calibrate/<timestamp>)
 *   --help                Show this help
 *
 * The runner only talks to the sidecar over 127.0.0.1; it never uses the
 * network. The default sidecar is the shipped release build, because the
 * measured scores must come from the artifacts the app ships.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { once } from "node:events";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  binaryLabel,
  defaultSidecarPath,
  needsConversion,
  parseLabelsJsonl,
  predictedFromScore,
  resolveImage,
} from "../lib/model-parity.mjs";
import {
  DEFAULT_RECALL_FLOOR,
  confidenceGateEffect,
  pointAtThreshold,
  precisionRecallCurve,
  renderBeforeAfterTable,
  selectThresholdAtRecallFloor,
  summarizeConfidence,
} from "../lib/threshold-calibration.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLASSIFIER_FROZEN = 4000;
const HANDDRAWN_FROZEN = 1400;
const PRINTED_FROZEN = 1400;
const PILOT_ROWS = 300;
const CLASSIFIER_MODEL = "image-classifier";
const OCSR_MODEL = "ocsr-handdrawn";

const CONVERT_SCRIPT = `
import json
import sys

from PIL import Image

pairs = json.load(open(sys.argv[1], encoding="utf-8"))
for pair in pairs:
    with Image.open(pair["input"]) as image:
        image.convert("RGB").save(pair["output"], format="PNG")
print(json.dumps({"converted": len(pairs)}))
`;

const OPTION_KEYS = new Set([
  "groups",
  "recall-floor",
  "limit",
  "toolchain",
  "sidecar",
  "models",
  "ort",
  "out",
]);

// --- CLI -------------------------------------------------------------------

function parseOptions(argv) {
  const options = {};

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      throw new Error(`unexpected argument ${JSON.stringify(arg)}`);
    }

    const equals = arg.indexOf("=");
    let key;
    let value;
    if (equals === -1) {
      key = arg.slice(2);
      value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`--${key} needs a value`);
      }
      index += 1;
    } else {
      key = arg.slice(2, equals);
      value = arg.slice(equals + 1);
    }
    if (!OPTION_KEYS.has(key)) {
      throw new Error(`unknown option --${key}`);
    }
    options[key] = value;
  }

  return options;
}

function printHelp() {
  console.log(`Usage: node scripts/calibrate/thresholds.mjs [options]

  --groups <name>       classifier | ocsr | all (default all)
  --recall-floor <n>    Classifier recall floor in (0, 1] (default 0.95)
  --limit <n>           Cap requests per dataset after pilot exclusion
                        (smoke runs only; the output warns it is not final)
  --toolchain <dir>     Toolchain checkout (default $DECIMER_TOOLCHAIN_DIR
                        or ../decimer-onnx-toolchain)
  --sidecar <file>      indigo-server binary (default target/release/indigo-server)
  --models <dir>        Model root (default $CHEMISTRY_MODELS_DIR or models)
  --ort <file>          ONNX Runtime library (default $ORT_DYLIB_PATH or
                        .ort/linux-x86_64/libonnxruntime.so)
  --out <dir>           Run directory under build/calibrate/ (default
                        build/calibrate/<timestamp>)
  --help                Show this help

Datasets (frozen IDs, pilot300 excluded):
  classifier  4000  $TOOLCHAIN/data/benchmark/classifier-curated
  hand-drawn  1400  $TOOLCHAIN/data/benchmark/handdrawn-hdm
  printed     1400  $TOOLCHAIN/data/benchmark/hf-clef + hf-jpo

Output: build/calibrate/<run>/summary.json, report.md, details.jsonl
        (plus classifier-curve.json for the classifier group).
Loopback sidecar only; no network. See the file header for the contract.`);
}

function resolveConfig(options) {
  const cwd = process.cwd();

  const groups = options.groups ?? "all";
  if (!["classifier", "ocsr", "all"].includes(groups)) {
    throw new Error(`unknown groups ${JSON.stringify(groups)}; expected classifier, ocsr or all`);
  }

  const recallFloor =
    options["recall-floor"] === undefined ? DEFAULT_RECALL_FLOOR : Number(options["recall-floor"]);
  if (!Number.isFinite(recallFloor) || recallFloor <= 0 || recallFloor > 1) {
    throw new Error(`--recall-floor must be in (0, 1], got ${options["recall-floor"]}`);
  }

  let limit = null;
  if (options.limit !== undefined) {
    limit = Number(options.limit);
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error(`--limit must be a positive integer, got ${options.limit}`);
    }
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const calibrateRoot = path.resolve(cwd, "build", "calibrate");
  const out = path.resolve(cwd, options.out ?? path.join("build", "calibrate", timestamp));
  if (!out.startsWith(`${calibrateRoot}${path.sep}`)) {
    throw new Error(`--out must be a run directory inside build/calibrate/, got ${out}`);
  }

  const toolchain = path.resolve(
    cwd,
    options.toolchain ?? process.env.DECIMER_TOOLCHAIN_DIR ?? "../decimer-onnx-toolchain",
  );
  const models = path.resolve(cwd, options.models ?? process.env.CHEMISTRY_MODELS_DIR ?? "models");
  const ort = path.resolve(
    cwd,
    options.ort ??
      process.env.ORT_DYLIB_PATH ??
      path.join(".ort", "linux-x86_64", "libonnxruntime.so"),
  );
  const sidecar = path.resolve(cwd, options.sidecar ?? defaultSidecarPath(cwd));
  const data = path.join(toolchain, "data");

  return {
    cwd,
    groups,
    recallFloor,
    limit,
    out,
    runId: path.basename(out),
    toolchain,
    data,
    models,
    ort,
    sidecar,
    python: path.join(toolchain, ".venv", "bin", "python"),
    classifierRoot: path.join(data, "benchmark", "classifier-curated"),
    handdrawnRoot: path.join(data, "benchmark", "handdrawn-hdm"),
    printedRoots: {
      clef: path.join(data, "benchmark", "hf-clef"),
      jpo: path.join(data, "benchmark", "hf-jpo"),
    },
    frozenDir: path.join(data, "manifests", "frozen"),
    pilotDir: path.join(data, "benchmark", "pilot"),
    argv: process.argv.slice(2),
  };
}

// --- Small utilities -------------------------------------------------------

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function ensureFile(file, label) {
  if (!existsSync(file)) {
    throw new Error(`${label} is missing: ${file}`);
  }
}

function mediaType(file) {
  switch (path.extname(file).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    default:
      throw new Error(`file needs conversion before it can be posted: ${file}`);
  }
}

function cpuDescription() {
  try {
    const text = execFileSync("lscpu", { encoding: "utf8" });
    const model = /^Model name:\s+(.+)$/m.exec(text)?.[1]?.trim();
    return { model: model ?? os.cpus()[0]?.model ?? "unknown", logicalCpus: os.cpus().length };
  } catch {
    return { model: os.cpus()[0]?.model ?? "unknown", logicalCpus: os.cpus().length };
  }
}

function commandString(command, args) {
  return [command, ...args]
    .map((part) => (/[^\w./:@=+-]/.test(part) ? JSON.stringify(part) : part))
    .join(" ");
}

function repoIdentity() {
  try {
    const commit = execFileSync("git", ["-C", REPO_ROOT, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    const dirty = execFileSync("git", ["-C", REPO_ROOT, "status", "--porcelain"], {
      encoding: "utf8",
    }).trim();
    return { commit, dirty: dirty !== "" };
  } catch {
    return { commit: null, dirty: null };
  }
}

function toolchainIdentity(config) {
  let commit = null;
  try {
    commit = execFileSync("git", ["-C", config.toolchain, "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
  } catch {
    // The checkout may not be a git repository; the paths and hashes still pin
    // the inputs that were actually read.
  }
  return { dir: config.toolchain, commit };
}

// --- Inputs ----------------------------------------------------------------

function loadModelsManifest(config) {
  const manifestPath = path.join(config.models, "manifest.json");
  ensureFile(manifestPath, "model manifest");
  const manifest = readJson(manifestPath);

  const needsClassifier = config.groups !== "ocsr";
  const needsOcsr = config.groups !== "classifier";
  const classifier = manifest.models?.[CLASSIFIER_MODEL];
  const ocsr = manifest.models?.[OCSR_MODEL];

  if (needsClassifier && !classifier) {
    throw new Error(`${manifestPath} must declare ${CLASSIFIER_MODEL}`);
  }
  if (needsOcsr && !ocsr) {
    throw new Error(`${manifestPath} must declare ${OCSR_MODEL}`);
  }

  const classifierThreshold = classifier?.threshold ?? null;
  if (needsClassifier && !Number.isFinite(classifierThreshold)) {
    throw new Error(`${manifestPath} does not declare a numeric ${CLASSIFIER_MODEL}.threshold`);
  }
  const ocsrConfidenceThreshold = ocsr?.confidence_threshold ?? null;
  if (needsOcsr && !Number.isFinite(ocsrConfidenceThreshold)) {
    throw new Error(
      `${manifestPath} does not declare a numeric ${OCSR_MODEL}.confidence_threshold`,
    );
  }

  return {
    path: manifestPath,
    sha256: sha256File(manifestPath),
    classifierId: classifier?.id ?? null,
    ocsrId: ocsr?.id ?? null,
    classifierThreshold,
    ocsrConfidenceThreshold,
  };
}

function frozenIds(manifest, expected, label) {
  const ids = manifest?.splits?.frozen;
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new Error(`${label} frozen manifest has no non-empty "splits.frozen"`);
  }
  if (manifest.frozen_n !== expected || ids.length !== expected) {
    throw new Error(
      `${label} frozen split has ${ids.length} ids (manifest frozen_n ` +
        `${manifest.frozen_n}); expected ${expected}`,
    );
  }
  return [...ids];
}

function pilotDetails(file, label) {
  ensureFile(file, `${label} pilot reference`);
  const reference = readJson(file);
  if (!Array.isArray(reference.details) || reference.details.length !== PILOT_ROWS) {
    throw new Error(
      `${label} pilot reference must have ${PILOT_ROWS} details; got ` +
        `${Array.isArray(reference.details) ? reference.details.length : "no details"}`,
    );
  }
  for (const detail of reference.details) {
    if (typeof detail?.id !== "string" || detail.id === "") {
      throw new Error(`${label} pilot reference has a detail without a string id`);
    }
  }
  return reference.details;
}

function stripPrefix(id, prefix) {
  return id.startsWith(prefix) ? id.slice(prefix.length) : id;
}

/** Normalise a classifier ID (frozen relative or historical absolute) to `category/file`. */
function classifierKey(id) {
  let rest = stripPrefix(id, "classifier::");
  const match = /\/classified\/(.+)$/.exec(rest);
  if (match) rest = match[1];
  return rest;
}

function buildExclusion(frozenPilot, pilotRows, keyOf) {
  const fromFrozen = new Set(frozenPilot.map(keyOf));
  const fromPilotFile = new Set(pilotRows.map((detail) => keyOf(detail.id)));
  return {
    fromFrozen,
    fromPilotFile,
    union: new Set([...fromFrozen, ...fromPilotFile]),
  };
}

function exclusionStats(keys, exclusion) {
  return {
    frozenPilotIds: exclusion.fromFrozen.size,
    historicalPilotIds: exclusion.fromPilotFile.size,
    unionIds: exclusion.union.size,
    frozenPilotHits: keys.filter((key) => exclusion.fromFrozen.has(key)).length,
    historicalPilotHits: keys.filter((key) => exclusion.fromPilotFile.has(key)).length,
    excluded: keys.filter((key) => exclusion.union.has(key)).length,
  };
}

function loadClassifierDataset(config) {
  const frozenPath = path.join(config.frozenDir, "classifier.frozen.json");
  const labelsPath = path.join(config.classifierRoot, "labels.jsonl");
  const pilotPath = path.join(config.pilotDir, "classifier.fp32.pilot300.json");
  ensureFile(frozenPath, "classifier frozen manifest");
  ensureFile(labelsPath, "classifier labels");
  ensureFile(pilotPath, "classifier pilot reference");

  const manifest = readJson(frozenPath);
  const ids = frozenIds(manifest, CLASSIFIER_FROZEN, "classifier");
  const labels = parseLabelsJsonl(readFileSync(labelsPath, "utf8"));
  const exclusion = buildExclusion(
    Array.isArray(manifest.splits.pilot) ? manifest.splits.pilot : [],
    pilotDetails(pilotPath, "classifier"),
    classifierKey,
  );

  const entries = ids.map((id) => {
    const label = labels.get(id);
    if (!label) throw new Error(`classifier labels are missing frozen id ${id}`);
    const image = resolveImage(config.classifierRoot, label);
    ensureFile(image, `classifier image for ${id}`);
    return {
      id,
      key: classifierKey(id),
      category: label.category,
      expected: binaryLabel(label.category),
      image,
      converted: needsConversion(image),
    };
  });

  const keys = entries.map((entry) => entry.key);
  const stats = exclusionStats(keys, exclusion);
  const calibration = entries.filter((entry) => !exclusion.union.has(entry.key));
  const requested = config.limit === null ? calibration : calibration.slice(0, config.limit);
  const excludedEntries = entries
    .filter((entry) => exclusion.union.has(entry.key))
    .map((entry) => ({ id: entry.id, category: entry.category }));

  return {
    name: "classifier",
    root: config.classifierRoot,
    inputs: {
      frozenManifest: frozenPath,
      frozenSha256: sha256File(frozenPath),
      labels: labelsPath,
      labelsSha256: sha256File(labelsPath),
      pilot: pilotPath,
      pilotSha256: sha256File(pilotPath),
    },
    declared: { frozen: CLASSIFIER_FROZEN, pilot: PILOT_ROWS },
    exclusion: stats,
    counts: {
      frozen: entries.length,
      pilotExcluded: excludedEntries.length,
      calibration: calibration.length,
      requested: requested.length,
      remaining: calibration.length - requested.length,
      reactions: requested.filter((entry) => entry.expected === null).length,
      binary: requested.filter((entry) => entry.expected !== null).length,
    },
    entries: requested,
    excludedEntries,
  };
}

function loadHanddrawnDataset(config) {
  const frozenPath = path.join(config.frozenDir, "handdrawn.frozen.json");
  const labelsPath = path.join(config.handdrawnRoot, "labels.jsonl");
  const pilotPath = path.join(config.pilotDir, "handdrawn.fp32.pilot300.json");
  ensureFile(frozenPath, "hand-drawn frozen manifest");
  ensureFile(labelsPath, "hand-drawn labels");
  ensureFile(pilotPath, "hand-drawn pilot reference");

  const manifest = readJson(frozenPath);
  const ids = frozenIds(manifest, HANDDRAWN_FROZEN, "hand-drawn");
  const labels = parseLabelsJsonl(readFileSync(labelsPath, "utf8"));
  const keyOf = (id) => stripPrefix(id, "hdm::");
  const exclusion = buildExclusion(
    Array.isArray(manifest.splits.pilot) ? manifest.splits.pilot : [],
    pilotDetails(pilotPath, "hand-drawn"),
    keyOf,
  );

  const entries = ids.map((id) => {
    const key = keyOf(id);
    const label = labels.get(key);
    if (!label) throw new Error(`hand-drawn labels are missing frozen id ${id}`);
    if (typeof label.smiles !== "string" || label.smiles === "") {
      throw new Error(`hand-drawn label ${id} has no smiles`);
    }
    const image = resolveImage(config.handdrawnRoot, label);
    ensureFile(image, `hand-drawn image for ${id}`);
    return {
      id,
      key,
      expected: label.smiles,
      image,
      converted: needsConversion(image),
    };
  });

  const keys = entries.map((entry) => entry.key);
  const stats = exclusionStats(keys, exclusion);
  const calibration = entries.filter((entry) => !exclusion.union.has(entry.key));
  const requested = config.limit === null ? calibration : calibration.slice(0, config.limit);

  return {
    name: "handdrawn",
    root: config.handdrawnRoot,
    inputs: {
      frozenManifest: frozenPath,
      frozenSha256: sha256File(frozenPath),
      labels: labelsPath,
      labelsSha256: sha256File(labelsPath),
      pilot: pilotPath,
      pilotSha256: sha256File(pilotPath),
    },
    declared: { frozen: HANDDRAWN_FROZEN, pilot: PILOT_ROWS },
    exclusion: stats,
    counts: {
      frozen: entries.length,
      pilotExcluded: entries.length - calibration.length,
      calibration: calibration.length,
      requested: requested.length,
      remaining: calibration.length - requested.length,
    },
    entries: requested,
    excludedEntries: entries
      .filter((entry) => exclusion.union.has(entry.key))
      .map((entry) => ({ id: entry.id })),
  };
}

function printedLabels(config) {
  const map = new Map();
  for (const subset of ["clef", "jpo"]) {
    const root = config.printedRoots[subset];
    const labelsPath = path.join(root, "labels.jsonl");
    ensureFile(labelsPath, `printed ${subset} labels`);
    for (const [id, label] of parseLabelsJsonl(readFileSync(labelsPath, "utf8"))) {
      map.set(`${subset}::${id}`, { ...label, root });
    }
  }
  return map;
}

function loadPrintedDataset(config) {
  const frozenPath = path.join(config.frozenDir, "printed.frozen.json");
  const pilotPath = path.join(config.pilotDir, "printed.fp32.pilot300.json");
  ensureFile(frozenPath, "printed frozen manifest");
  ensureFile(pilotPath, "printed pilot reference");

  const manifest = readJson(frozenPath);
  const ids = frozenIds(manifest, PRINTED_FROZEN, "printed");
  const labels = printedLabels(config);
  const keyOf = (id) => id;
  const exclusion = buildExclusion(
    Array.isArray(manifest.splits.pilot) ? manifest.splits.pilot : [],
    pilotDetails(pilotPath, "printed"),
    keyOf,
  );

  const entries = ids.map((id) => {
    const label = labels.get(id);
    if (!label) throw new Error(`printed labels are missing frozen id ${id}`);
    if (typeof label.smiles !== "string" || label.smiles === "") {
      throw new Error(`printed label ${id} has no smiles`);
    }
    const image = resolveImage(label.root, label);
    ensureFile(image, `printed image for ${id}`);
    return {
      id,
      key: id,
      expected: label.smiles,
      image,
      converted: needsConversion(image),
    };
  });

  const keys = entries.map((entry) => entry.key);
  const stats = exclusionStats(keys, exclusion);
  const calibration = entries.filter((entry) => !exclusion.union.has(entry.key));
  const requested = config.limit === null ? calibration : calibration.slice(0, config.limit);

  return {
    name: "printed",
    roots: config.printedRoots,
    inputs: {
      frozenManifest: frozenPath,
      frozenSha256: sha256File(frozenPath),
      clefLabels: path.join(config.printedRoots.clef, "labels.jsonl"),
      clefLabelsSha256: sha256File(path.join(config.printedRoots.clef, "labels.jsonl")),
      jpoLabels: path.join(config.printedRoots.jpo, "labels.jsonl"),
      jpoLabelsSha256: sha256File(path.join(config.printedRoots.jpo, "labels.jsonl")),
      pilot: pilotPath,
      pilotSha256: sha256File(pilotPath),
    },
    declared: { frozen: PRINTED_FROZEN, pilot: PILOT_ROWS },
    exclusion: stats,
    counts: {
      frozen: entries.length,
      pilotExcluded: entries.length - calibration.length,
      calibration: calibration.length,
      requested: requested.length,
      remaining: calibration.length - requested.length,
    },
    entries: requested,
    excludedEntries: entries
      .filter((entry) => exclusion.union.has(entry.key))
      .map((entry) => ({ id: entry.id })),
  };
}

// --- Sidecar ---------------------------------------------------------------

function buildSidecarEnv(config, port) {
  const env = {
    ...process.env,
    INDIGO_PORT: String(port),
    CHEMISTRY_MODELS_DIR: config.models,
    ORT_DYLIB_PATH: config.ort,
  };
  const libDir = path.join(REPO_ROOT, "src-tauri", "lib", "linux-x86_64");
  env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH ? `${libDir}:${env.LD_LIBRARY_PATH}` : libDir;
  return env;
}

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

async function terminateChild(child) {
  if (child.pid === undefined) return;
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
  }
  await Promise.race([
    once(child, "close").catch(() => {}),
    delay(5_000).then(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }),
  ]);
}

async function startSidecar(config, runDir) {
  ensureFile(config.sidecar, "sidecar binary");
  ensureFile(config.ort, "ONNX Runtime library");

  const requestedPort = await freeLoopbackPort();
  const logPath = path.join(runDir, "sidecar.log");
  const log = createWriteStream(logPath, { flags: "a" });
  log.on("error", () => {
    // Diagnostic only: a late write after close must not mask a startup error.
  });
  const child = spawn(config.sidecar, [], {
    cwd: config.cwd,
    env: buildSidecarEnv(config, requestedPort),
    stdio: ["pipe", "pipe", "pipe"],
  });

  let settled = false;
  let stdout = "";
  let port;
  try {
    port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`sidecar did not report INDIGO_PORT within 30 s (log: ${logPath})`));
      }, 30_000);

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString();
        log.write(chunk);
        const match = /^INDIGO_PORT=(\d+)$/m.exec(stdout);
        if (match && !settled) {
          settled = true;
          clearTimeout(timer);
          const reported = Number(match[1]);
          if (reported === 0) {
            reject(new Error("sidecar reported port 0 and cannot be reached"));
            return;
          }
          resolve(reported);
        }
      });
      child.stderr.on("data", (chunk) => log.write(chunk));
      child.once("error", (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`sidecar failed to start: ${error.message} (log: ${logPath})`));
      });
      child.once("exit", (code, signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(
          new Error(
            `sidecar exited before reporting a port (code ${code}, signal ${signal}; log: ${logPath})`,
          ),
        );
      });
    });
  } catch (error) {
    await terminateChild(child);
    await new Promise((resolve) => log.end(resolve));
    throw error;
  }

  return { child, log, logPath, port };
}

async function stopSidecar(handle) {
  if (!handle) return;
  await terminateChild(handle.child);
  await new Promise((resolve) => handle.log.end(resolve));
}

async function waitForHealth(baseUrl) {
  const deadline = Date.now() + 30_000;
  let lastError = null;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/v2/health`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (response.ok) return await response.json();
      lastError = new Error(`health returned HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(200);
  }

  throw new Error(`sidecar health never became ready: ${lastError?.message ?? "timeout"}`);
}

function assertHealth(health, config, models) {
  const available = Array.isArray(health.models) ? health.models : [];
  const required =
    config.groups === "classifier"
      ? [models.classifierId]
      : config.groups === "ocsr"
        ? [models.ocsrId]
        : [models.classifierId, models.ocsrId];
  const missing = required.filter((id) => !available.includes(id));
  if (missing.length > 0) {
    throw new Error(
      `/v2/health does not list ${missing.join(", ")}; found ${available.join(", ")}`,
    );
  }
}

async function postImage(baseUrl, route, file, timeoutMs = 120_000) {
  let response;
  try {
    response = await fetch(`${baseUrl}${route}`, {
      method: "POST",
      headers: { "Content-Type": mediaType(file) },
      body: readFileSync(file),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new Error(`POST ${route} failed for ${file}: ${error.message}`, { cause: error });
  }

  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // A non-JSON error body is kept as text for the caller.
  }
  return { status: response.status, json, text: text.slice(0, 2_000) };
}

// --- Conversion (mirrors model-parity §3.6) --------------------------------

function safeConvertedName(index, file) {
  const base = path
    .basename(file, path.extname(file))
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .slice(0, 120);
  return `${String(index).padStart(3, "0")}-${base}.png`;
}

function prepareRequests(config, runDir, dataset) {
  const pending = dataset.entries.filter((entry) => entry.converted);
  if (pending.length === 0) {
    for (const entry of dataset.entries) entry.request = entry.image;
    return { count: 0, command: null, map: null };
  }

  ensureFile(config.python, "toolchain Python (Pillow conversion)");
  const convertDir = path.join(runDir, "converted", dataset.name);
  mkdirSync(convertDir, { recursive: true });

  const pairs = pending.map((entry, index) => ({
    id: entry.id,
    input: entry.image,
    output: path.join(convertDir, safeConvertedName(index, entry.image)),
  }));
  const mapPath = path.join(runDir, `converted-${dataset.name}.json`);
  writeFileSync(mapPath, `${JSON.stringify(pairs, null, 2)}\n`);

  const args = ["-c", CONVERT_SCRIPT, mapPath];
  try {
    execFileSync(config.python, args, { stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    throw new Error(`Pillow conversion failed for ${pending.length} image(s): ${error.message}`, {
      cause: error,
    });
  }
  for (const pair of pairs) ensureFile(pair.output, `converted image ${pair.id}`);

  const convertedById = new Map(pairs.map((pair) => [pair.id, pair.output]));
  for (const entry of dataset.entries) {
    entry.request = convertedById.get(entry.id) ?? entry.image;
  }

  return { count: pairs.length, command: commandString(config.python, args), map: mapPath };
}

// --- Classifier ------------------------------------------------------------

async function runClassifier(config, dataset, baseUrl, runDir, models) {
  const conversion = prepareRequests(config, runDir, dataset);
  const first = dataset.entries[0];
  if (!first) {
    throw new Error("classifier calibration has no rows after pilot exclusion");
  }

  const warmup = await postImage(baseUrl, "/v2/filter/classify", first.request);
  if (warmup.status !== 200) {
    throw new Error(
      `classifier warm-up failed with HTTP ${warmup.status} for ${first.id}: ${warmup.text}`,
    );
  }

  const rows = [];
  let echoedThreshold = null;
  for (const entry of dataset.entries) {
    const response = await postImage(baseUrl, "/v2/filter/classify", entry.request);
    if (response.status !== 200 || !response.json) {
      throw new Error(
        `classifier request failed with HTTP ${response.status} for ${entry.id}: ${response.text}`,
      );
    }

    const payload = response.json;
    if (
      typeof payload.category !== "string" ||
      !Number.isFinite(payload.score) ||
      !Number.isFinite(payload.threshold)
    ) {
      throw new Error(`classifier response for ${entry.id} is malformed: ${response.text}`);
    }
    if (echoedThreshold === null) {
      echoedThreshold = payload.threshold;
      if (echoedThreshold !== models.classifierThreshold) {
        throw new Error(
          `classifier echoed threshold ${echoedThreshold}, but the model manifest declares ` +
            `${models.classifierThreshold}; restart with the matching --models root`,
        );
      }
    } else if (payload.threshold !== echoedThreshold) {
      throw new Error(
        `classifier echoed two thresholds (${echoedThreshold} and ${payload.threshold})`,
      );
    }

    const predicted = predictedFromScore(payload.score, payload.threshold);
    if (predicted !== payload.category) {
      throw new Error(
        `threshold direction mismatch for ${entry.id}: score ${payload.score} implies ` +
          `${predicted}, sidecar says ${payload.category}`,
      );
    }

    rows.push({
      id: entry.id,
      category: entry.category,
      expected: entry.expected,
      includedInBinary: entry.expected !== null,
      score: payload.score,
      threshold: payload.threshold,
      predicted,
      request: entry.request,
    });
  }

  const binaryRows = rows.filter((row) => row.includedInBinary);
  if (binaryRows.length === 0) {
    throw new Error("classifier calibration has no binary rows (only reactions)");
  }

  const curve = precisionRecallCurve(
    binaryRows.map((row) => ({ score: row.score, expected: row.expected })),
  );
  const selected = selectThresholdAtRecallFloor(curve, config.recallFloor);
  const current = pointAtThreshold(binaryRows, models.classifierThreshold);
  const unconstrained = curve.reduce(
    (best, point) => (point.f1 > best.f1 ? point : best),
    curve[0],
  );

  const curvePath = path.join(runDir, "classifier-curve.json");
  writeFileSync(
    curvePath,
    `${JSON.stringify(
      { recallFloor: config.recallFloor, current, selected, unconstrained, points: curve },
      null,
      2,
    )}\n`,
  );

  return {
    summary: {
      rows: rows.length,
      binaryRows: binaryRows.length,
      reactions: rows.length - binaryRows.length,
      currentThreshold: models.classifierThreshold,
      current,
      selected,
      unconstrained,
      curveFile: curvePath,
      curvePoints: curve.length,
      conversion,
    },
    details: rows,
  };
}

// --- OCSR ------------------------------------------------------------------

async function runOcsr(config, dataset, baseUrl, runDir, confidenceThreshold) {
  const conversion = prepareRequests(config, runDir, dataset);
  const first = dataset.entries[0];
  if (!first) {
    throw new Error(`${dataset.name} calibration has no rows after pilot exclusion`);
  }

  const warmup = await postImage(baseUrl, "/v2/ocsr/recognize", first.request);
  if (warmup.status !== 200 && warmup.status !== 422) {
    throw new Error(
      `${dataset.name} OCSR warm-up failed with HTTP ${warmup.status} for ${first.id}: ${warmup.text}`,
    );
  }

  const rows = [];
  const echoedThresholds = new Set();
  let withBelowFlag = 0;
  let belowFlagged = 0;
  let belowMismatches = 0;

  for (const entry of dataset.entries) {
    const response = await postImage(baseUrl, "/v2/ocsr/recognize", entry.request);
    if (response.status !== 200 && response.status !== 422) {
      throw new Error(
        `OCSR request failed with HTTP ${response.status} for ${entry.id}: ${response.text}`,
      );
    }

    if (response.status === 422) {
      rows.push({
        dataset: dataset.name,
        id: entry.id,
        expected: entry.expected,
        status: response.status,
        incomplete: true,
        smiles: null,
        confidence: null,
        confidenceThreshold: null,
        belowThreshold: null,
        error: response.text.slice(0, 300),
        request: entry.request,
      });
      continue;
    }

    if (!response.json) {
      throw new Error(
        `OCSR response for ${entry.id} is not JSON: ${response.text || "<empty body>"}`,
      );
    }
    const payload = response.json;
    const incomplete = payload.incomplete === true;
    if (!incomplete && (typeof payload.smiles !== "string" || payload.smiles === "")) {
      throw new Error(`OCSR response for ${entry.id} has no smiles and is not incomplete`);
    }
    const confidence =
      Number.isFinite(payload.confidence) && typeof payload.confidence === "number"
        ? payload.confidence
        : null;
    const responseThreshold =
      typeof payload.confidence_threshold === "number" &&
      Number.isFinite(payload.confidence_threshold)
        ? payload.confidence_threshold
        : null;
    if (responseThreshold !== null) echoedThresholds.add(responseThreshold);
    const belowThreshold =
      typeof payload.below_threshold === "boolean" ? payload.below_threshold : null;
    if (belowThreshold !== null) {
      withBelowFlag += 1;
      if (belowThreshold) belowFlagged += 1;
      const effective = responseThreshold ?? confidenceThreshold;
      if (confidence !== null && belowThreshold !== confidence < effective) {
        belowMismatches += 1;
      }
    }

    rows.push({
      dataset: dataset.name,
      id: entry.id,
      expected: entry.expected,
      status: response.status,
      incomplete,
      smiles: typeof payload.smiles === "string" ? payload.smiles : null,
      confidence,
      confidenceThreshold: responseThreshold,
      belowThreshold,
      error: null,
      request: entry.request,
    });
  }

  const confidences = rows
    .map((row) => row.confidence)
    .filter((value) => typeof value === "number" && Number.isFinite(value));
  if (confidences.length === 0) {
    throw new Error(
      `OCSR ${dataset.name}: no numeric confidence was returned; cannot summarise the gate`,
    );
  }

  const incomplete = rows.filter((row) => row.incomplete).length;
  return {
    summary: {
      rows: rows.length,
      incomplete,
      complete: rows.length - incomplete,
      confidenceThreshold,
      confidence: summarizeConfidence(confidences),
      gate: confidenceGateEffect(confidences, confidenceThreshold),
      responseShape: {
        responses: rows.length,
        withConfidenceThreshold: rows.filter((row) => row.confidenceThreshold !== null).length,
        withBelowThreshold: withBelowFlag,
        belowFlagged,
        belowFlagMismatches: belowMismatches,
        echoedThresholds: [...echoedThresholds].sort((a, b) => a - b),
      },
      conversion,
    },
    details: rows,
  };
}

// --- Report ----------------------------------------------------------------

function formatRate(value) {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(4) : "—";
}

function formatPercent(value) {
  return typeof value === "number" && Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "—";
}

function formatCountRate(count, n) {
  return `${count}${n === 0 ? "" : ` (${formatPercent(count / n)})`}`;
}

function renderReport({ config, datasets, classifier, ocsr, run }) {
  const lines = [];
  lines.push("# Threshold calibration — measured");
  lines.push("");
  lines.push(
    "> Generated by `scripts/calibrate/thresholds.mjs` (US-08). Raw outputs live under " +
      "`build/calibrate/` and are not committed; ACT-04 records the selected values in " +
      "`model-catalog.json` and `docs/benchmarks/threshold-calibration.md`.",
  );
  lines.push("");
  if (run.limited) {
    lines.push(
      `> **Limited run:** \`--limit ${config.limit}\` caps requests per dataset. ` +
        "These numbers are a smoke test, not the final calibration.",
    );
    lines.push("");
  }
  lines.push("## Run identity");
  lines.push("");
  lines.push("| Field | Value |");
  lines.push("| --- | --- |");
  lines.push(`| Date | ${run.date} |`);
  lines.push(`| Groups | ${config.groups} |`);
  lines.push(`| Toolchain | \`${run.toolchain.dir}\` @ \`${run.toolchain.commit ?? "unknown"}\` |`);
  lines.push(`| Sidecar | \`${run.sidecar.binary}\` (\`${run.sidecar.sha256}\`) |`);
  lines.push(`| Models | \`${run.models.root}\` (manifest \`${run.models.manifestSha256}\`) |`);
  lines.push(`| Recall floor | ${config.recallFloor} |`);
  lines.push(`| Raw run | \`${config.out}\` |`);
  lines.push("");
  lines.push("## Benchmark separation");
  lines.push("");
  lines.push(
    "The frozen `pilot` split stays the benchmark. Calibration excludes the union of the " +
      "current frozen `splits.pilot` and the historical `data/benchmark/pilot/*.pilot300.json` " +
      "IDs (the classifier file stores absolute paths, normalised to `category/filename`).",
  );
  lines.push("");
  lines.push("| Set | Frozen | Excluded (pilot) | Calibration rows | Requested |");
  lines.push("| --- | ---: | ---: | ---: | ---: |");
  for (const name of ["classifier", "handdrawn", "printed"]) {
    const dataset = datasets[name];
    if (!dataset) continue;
    lines.push(
      `| ${name} | ${dataset.counts.frozen} | ${dataset.counts.pilotExcluded} | ` +
        `${dataset.counts.calibration} | ${dataset.counts.requested} |`,
    );
  }
  lines.push("");
  const classifierDataset = datasets.classifier;
  if (classifierDataset) {
    const ex = classifierDataset.exclusion;
    lines.push(
      `- Classifier: ${ex.frozenPilotHits} frozen-pilot hits, ${ex.historicalPilotHits} ` +
        `historical-pilot hits, ${ex.excluded} unique calibration rows excluded ` +
        `(union ${ex.unionIds} IDs).`,
    );
  }
  lines.push(
    '- Excluded rows are written to `details.jsonl` with `excluded: "pilot"`; no pilot row ' +
      "carries a score or confidence.",
  );
  lines.push("");

  if (classifier) {
    lines.push("## Classifier threshold");
    lines.push("");
    lines.push(
      `The sidecar predicts \`structure\` when \`score <= threshold\`. Selection maximises F1 ` +
        `subject to recall >= ${config.recallFloor} over ${classifier.binaryRows} ` +
        `binary calibration rows (${classifier.reactions} reaction rows excluded).`,
    );
    lines.push("");
    lines.push(
      renderBeforeAfterTable([
        {
          metric: "Threshold",
          before: String(classifier.current.threshold),
          after: String(classifier.selected.threshold),
        },
        {
          metric: "Precision",
          before: classifier.current.precision,
          after: classifier.selected.precision,
        },
        {
          metric: "Recall",
          before: classifier.current.recall,
          after: classifier.selected.recall,
        },
        { metric: "F1", before: classifier.current.f1, after: classifier.selected.f1 },
        {
          metric: "TP / FN / FP / TN",
          before: `${classifier.current.tp} / ${classifier.current.fn} / ${classifier.current.fp} / ${classifier.current.tn}`,
          after: `${classifier.selected.tp} / ${classifier.selected.fn} / ${classifier.selected.fp} / ${classifier.selected.tn}`,
        },
      ]),
    );
    lines.push("");
    lines.push(
      `Unconstrained F1 maximum: threshold ${classifier.unconstrained.threshold}, ` +
        `F1 ${formatRate(classifier.unconstrained.f1)}, recall ` +
        `${formatRate(classifier.unconstrained.recall)}.`,
    );
    lines.push("");
    lines.push(
      `The full curve (${classifier.curvePoints} points) is in ` +
        `\`${path.basename(classifier.curveFile)}\`.`,
    );
    lines.push("");
  }

  if (ocsr) {
    lines.push("## OCSR confidence (informational)");
    lines.push("");
    lines.push(
      `The current manifest gate is **${ocsr.threshold}**; the single-image endpoint never ` +
        "applies it. The table records what the gate would reject today; ACT-03 makes it " +
        "informational in the Recognize pipeline, and an incomplete decode still fails.",
    );
    lines.push("");
    lines.push("| Confidence metric | Hand-drawn | Printed |");
    lines.push("| --- | ---: | ---: |");
    const hd = ocsr.datasets.handdrawn;
    const printed = ocsr.datasets.printed;
    const row = (label, pick) => `| ${label} | ${pick(hd)} | ${pick(printed)} |`;
    lines.push(row("Responses", (d) => d.rows));
    lines.push(row("Complete / incomplete", (d) => `${d.complete} / ${d.incomplete}`));
    lines.push(row("min", (d) => formatRate(d.confidence.min)));
    lines.push(row("p10", (d) => formatRate(d.confidence.p10)));
    lines.push(row("p50", (d) => formatRate(d.confidence.p50)));
    lines.push(row("mean", (d) => formatRate(d.confidence.mean)));
    lines.push(row("p90", (d) => formatRate(d.confidence.p90)));
    lines.push(row("p95", (d) => formatRate(d.confidence.p95)));
    lines.push(row("max", (d) => formatRate(d.confidence.max)));
    lines.push(row("Below gate (rejected today)", (d) => formatCountRate(d.gate.below, d.gate.n)));
    lines.push(
      row("Response carries below_threshold", (d) =>
        formatCountRate(d.responseShape.withBelowThreshold, d.responseShape.responses),
      ),
    );
    lines.push("");
    lines.push(
      renderBeforeAfterTable([
        {
          metric: "Hand-drawn: decodes rejected on confidence",
          before: formatCountRate(hd.gate.below, hd.gate.n),
          after: "0 (informational)",
        },
        {
          metric: "Printed: decodes rejected on confidence",
          before: formatCountRate(printed.gate.below, printed.gate.n),
          after: "0 (informational)",
        },
      ]),
    );
    lines.push("");
    lines.push(
      "`confidence_threshold`/`below_threshold` are optional in the response until ACT-03 " +
        "lands; `summary.json` records how many responses carried each field.",
    );
    lines.push("");
  }

  lines.push("## Reproduce");
  lines.push("");
  lines.push("```bash");
  lines.push(run.commands.runner);
  lines.push("```");
  lines.push("");
  lines.push(
    "The release sidecar is the shipped binary. Re-run the same command without `--limit` " +
      "for the final numbers; keep `build/calibrate/` out of git.",
  );
  lines.push("");

  return lines.join("\n");
}

// --- Main ------------------------------------------------------------------

function sidecarCommand(config, port) {
  const env = [
    `INDIGO_PORT=${port}`,
    `CHEMISTRY_MODELS_DIR=${config.models}`,
    `ORT_DYLIB_PATH=${config.ort}`,
    `LD_LIBRARY_PATH=${path.join(REPO_ROOT, "src-tauri", "lib", "linux-x86_64")}:$LD_LIBRARY_PATH`,
  ];
  return `${env.join(" ")} ${commandString(config.sidecar, [])}`;
}

function runnerCommand() {
  return commandString(process.execPath, process.argv.slice(1));
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const config = resolveConfig(options);
  if (existsSync(path.join(config.out, "summary.json"))) {
    throw new Error(`run directory already contains a summary: ${config.out}`);
  }
  mkdirSync(config.out, { recursive: true });

  const startedAt = new Date();
  const models = loadModelsManifest(config);
  const toolchain = toolchainIdentity(config);

  const datasets = {};
  if (config.groups === "classifier" || config.groups === "all") {
    datasets.classifier = loadClassifierDataset(config);
  }
  if (config.groups === "ocsr" || config.groups === "all") {
    datasets.handdrawn = loadHanddrawnDataset(config);
    datasets.printed = loadPrintedDataset(config);
  }

  let sidecar = null;
  try {
    sidecar = await startSidecar(config, config.out);
    const baseUrl = `http://127.0.0.1:${sidecar.port}`;
    const health = await waitForHealth(baseUrl);
    assertHealth(health, config, models);
    console.log(`sidecar ready on ${baseUrl} (pid ${sidecar.child.pid})`);

    let classifier = null;
    let ocsr = null;
    const details = [];

    if (datasets.classifier) {
      console.log(
        `classifier: ${datasets.classifier.counts.requested} requests ` +
          `(${datasets.classifier.counts.frozen} frozen, ` +
          `${datasets.classifier.counts.pilotExcluded} pilot excluded)`,
      );
      const result = await runClassifier(config, datasets.classifier, baseUrl, config.out, models);
      classifier = result.summary;
      for (const row of result.details) details.push({ group: "classifier", ...row });
      for (const entry of datasets.classifier.excludedEntries) {
        details.push({
          group: "classifier",
          id: entry.id,
          category: entry.category,
          excluded: "pilot",
        });
      }
      console.log(
        `classifier: current threshold ${classifier.currentThreshold} -> ` +
          `selected ${classifier.selected.threshold} ` +
          `(F1 ${classifier.selected.f1.toFixed(4)}, recall ${classifier.selected.recall.toFixed(4)})`,
      );
    }

    if (datasets.handdrawn && datasets.printed) {
      const perDataset = {};
      for (const dataset of [datasets.handdrawn, datasets.printed]) {
        console.log(
          `ocsr ${dataset.name}: ${dataset.counts.requested} requests ` +
            `(${dataset.counts.frozen} frozen, ${dataset.counts.pilotExcluded} pilot excluded)`,
        );
        const result = await runOcsr(
          config,
          dataset,
          baseUrl,
          config.out,
          models.ocsrConfidenceThreshold,
        );
        perDataset[dataset.name] = result.summary;
        for (const row of result.details) details.push({ group: "ocsr", ...row });
        for (const entry of dataset.excludedEntries) {
          details.push({ group: "ocsr", dataset: dataset.name, id: entry.id, excluded: "pilot" });
        }
        console.log(
          `ocsr ${dataset.name}: ${result.summary.complete} complete / ` +
            `${result.summary.incomplete} incomplete, ` +
            `below ${models.ocsrConfidenceThreshold}: ${result.summary.gate.below}`,
        );
      }
      ocsr = { threshold: models.ocsrConfidenceThreshold, datasets: perDataset };
    }

    const summaryPath = path.join(config.out, "summary.json");
    const reportPath = path.join(config.out, "report.md");
    const detailsPath = path.join(config.out, "details.jsonl");
    const summaryDatasets = {};
    for (const [name, dataset] of Object.entries(datasets)) {
      const copy = { ...dataset };
      delete copy.entries;
      delete copy.excludedEntries;
      summaryDatasets[name] = copy;
    }

    const summary = {
      schema: 1,
      kind: "threshold-calibration",
      runId: config.runId,
      date: startedAt.toISOString(),
      groups: config.groups,
      recallFloor: config.recallFloor,
      limited: config.limit !== null,
      limit: config.limit,
      machine: {
        platform: `${os.platform()} ${os.release()}`,
        cpu: cpuDescription(),
        node: process.version,
      },
      repo: repoIdentity(),
      toolchain,
      sidecar: {
        binary: config.sidecar,
        sha256: sha256File(config.sidecar),
        mtime: statSync(config.sidecar).mtime.toISOString(),
        port: sidecar.port,
        log: sidecar.logPath,
        health,
      },
      models: {
        root: config.models,
        manifest: models.path,
        manifestSha256: models.sha256,
        classifierThreshold: models.classifierThreshold,
        ocsrConfidenceThreshold: models.ocsrConfidenceThreshold,
      },
      args: config.argv,
      commands: {
        sidecar: sidecarCommand(config, sidecar.port),
        runner: runnerCommand(),
      },
      datasets: summaryDatasets,
      classifier,
      ocsr,
      outputs: {
        summary: summaryPath,
        report: reportPath,
        details: detailsPath,
        detailsRows: details.length,
        classifierCurve: classifier?.curveFile ?? null,
      },
      warnings: config.limit === null ? [] : [`limited run (--limit ${config.limit}): not final`],
    };

    writeFileSync(detailsPath, details.map((row) => JSON.stringify(row)).join("\n") + "\n");
    writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
    writeFileSync(reportPath, renderReport({ config, datasets, classifier, ocsr, run: summary }));

    console.log(`\nrun directory: ${config.out}`);
    console.log(`summary: ${summaryPath}`);
    console.log(`report: ${reportPath}`);
    console.log(`details: ${detailsPath}`);
  } finally {
    await stopSidecar(sidecar);
  }
}

main().catch((error) => {
  console.error(`thresholds: ${error.message}`);
  process.exitCode = 1;
});
