/**
 * Mocked sidecar `/v2/*` HTTP boundary for the committed Playwright suite
 * (ADR 0017, ADR 0019, `docs/planning/contracts.md` §3 and §6.5).
 *
 * `installSidecarMock(page, options)` intercepts only loopback `/v2/*`
 * requests with `page.route` and answers them from deterministic fixtures shaped
 * like the sidecar contract: `/v2/info` (and its `/v2/indigo/info` alias),
 * `/v2/health`, `/v2/models` plus the download/cancel/verify actions, the
 * Ketcher-compatible `/v2/imago/uploads` job protocol, the direct
 * `/v2/ocsr/recognize` and `/v2/filter/classify` routes and the additive
 * `/v2/search/pubchem` molecule-search proxy plus `/v2/names/pubchem`
 * common-name lookup proxy. `/v2/indigo/convert` and `/v2/indigo/render`
 * return deterministic export payloads (V3000 molfile, SMILES, InChI, SVG text
 * and a 1x1 PNG), `/v2/indigo/calculate` returns gross formulas for the naming
 * describe fixtures, while `/v2/indigo/check` keeps the backstage previews and
 * validation rows deterministic. The convert fixture is intentionally
 * structure-independent for document export; for known search result SMILES it
 * returns the deterministic KET/molfile placement inputs from
 * `e2e/support/search.ts` and for known naming fixtures it returns the
 * canonical SMILES/formula data from `e2e/support/naming.ts`.
 *
 * Responses always carry permissive CORS headers because the webview origin
 * (`http://127.0.0.1:1420`) differs from the sidecar origin. Each test gets a
 * fresh route closure from the fixture, so state is reset per test. No request
 * ever reaches Hugging Face, PubChem, a real sidecar, a model file or the
 * network.
 */
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { Page, Route } from "@playwright/test";

import {
  CAFFEINE_MOLFILE,
  CAFFEINE_SMILES,
  SEARCH_FALLBACK_KET,
  searchErrorFixture,
  searchKetForSmiles,
  searchMolfileForSmiles,
  searchMockResponse,
  type PubChemSearchResult,
  type SearchFixture,
} from "./search.ts";
import {
  namingDescribeForStructure,
  namingErrorFixture,
  namingMockResponse,
  type NamingFixture,
} from "./naming.ts";

export { CAFFEINE_MOLFILE, CAFFEINE_SMILES };

/** Default loopback port the mocked sidecar reports and serves. */
export const SIDECAR_PORT = 9321;

/** Indigo version echoed by the mocked `/v2/info` and `/v2/health`. */
export const INDIGO_VERSION = "1.49.0";

/** Sidecar version echoed by the mocked `/v2/health`. */
export const SIDECAR_VERSION = "0.1.8";

/** Process id echoed by the mocked `/v2/health`. */
export const SIDECAR_PID = 4242;

/** ONNX Runtime label echoed by the mocked `/v2/health`. */
export const ONNXRUNTIME_VERSION = "onnxruntime api 1.31.0 (ort 2.0.0-rc.15)";

/** Model ids echoed by `/v2/health` when the mocked install is ready. */
export const READY_MODEL_IDS = [
  "image-classifier@Iagea/d21f4cb",
  "ocsr-handdrawn@zenodo:10781330",
] as const;

/** Deterministic V3000 molfile text returned by `POST /v2/indigo/convert`. */
export const EXPORT_V3000_MOLFILE = `\n  zuro-e2e\n\n  0  0  0  0  0  0  0  0  0  0999 V3000\nM  V30 BEGIN CTAB\nM  V30 COUNTS 0 0 0 0 0\nM  V30 END CTAB\nM  END\n`;

/** Deterministic SMILES returned by `POST /v2/indigo/convert`. */
export const EXPORT_SMILES = "CCO";

/** Deterministic InChI returned by `POST /v2/indigo/convert`. */
export const EXPORT_INCHI = "InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3";

/** Deterministic SVG text returned by `POST /v2/indigo/render` for SVG. */
export const RENDER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80">' +
  '<rect width="120" height="80" fill="#fff"/>' +
  '<path d="M20 40h80" stroke="#333" stroke-width="2"/></svg>';

/** Base64 of a deterministic 1x1 transparent PNG for the mocked render route. */
export const RENDER_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

/** Active catalog version in the model fixtures. */
export const MODEL_CATALOG_VERSION = 1;

/** Published model catalog total bytes. */
export const MODEL_TOTAL_BYTES = 323_987_190;

/** Image-classifier model bytes. */
export const CLASSIFIER_BYTES = 8_162_917;

/** OCSR model bytes. */
export const OCSR_BYTES = 315_824_273;

/** Classifier artifact path, relative to the model root. */
export const CLASSIFIER_ARTIFACT = "image-classifier-fp16/classifier.fp16.onnx";

/** OCSR artifact paths, relative to the model root. */
export const OCSR_ARTIFACTS = [
  "ocsr-handdrawn-fp32/encoder.onnx",
  "ocsr-handdrawn-fp32/decoder_step.onnx",
  "ocsr-handdrawn-fp32/vocab.json",
] as const;

/** One model family in the `/v2/models` fixture. */
export interface ModelsStatusModel {
  /** Manifest key (`image-classifier` or `ocsr-handdrawn`). */
  key: string;
  /** Provenance id. */
  id: string;
  /** Upstream version string. */
  version: string;
  /** SPDX license identifier. */
  license: string;
  /** Declared artifact bytes. */
  total_bytes: number;
  /** Bytes present on disk. */
  installed_bytes: number;
  /** Whether every artifact exists. */
  installed: boolean;
  /** Missing artifact paths. */
  missing: string[];
}

/** The `GET /v2/models` status payload. */
export interface ModelsStatus {
  /** Active catalog version. */
  catalog_version: number;
  /** Installed manifest catalog version, or none. */
  installed_catalog_version: number | null;
  /** Whether the installed manifest is older than the active catalog. */
  update_available: boolean;
  /** Whether the manifest parses and every artifact exists. */
  ready: boolean;
  /** Whether a manifest exists and parses. */
  manifest_present: boolean;
  /** Declared catalog bytes. */
  total_bytes: number;
  /** Bytes present on disk. */
  installed_bytes: number;
  /** Per-family install state. */
  models: ModelsStatusModel[];
  /** Download progress. */
  download: {
    state: "idle" | "downloading" | "verifying" | "ready" | "cancelled" | "failed";
    downloaded_bytes: number;
    total_bytes: number;
    current_file: string | null;
    error: string | null;
  };
}

/** Named deterministic model states covered by the fixture builder. */
export type ModelStateName =
  "missing" | "downloading" | "verifying" | "ready" | "cancelled" | "failed" | "corrupt" | "update";

/** One artifact entry of a `POST /v2/models/verify` report. */
export interface VerifyArtifact {
  /** Catalog-relative artifact path. */
  path: string;
  /** Verification outcome. */
  status: "ok" | "missing" | "corrupt";
  /** Expected SHA-256 for a corrupt artifact. */
  expected_sha256?: string;
  /** Observed SHA-256 for a corrupt artifact. */
  actual_sha256?: string;
}

/** The `POST /v2/models/verify` report. */
export interface VerifyReport {
  /** True only when every artifact matches. */
  ok: boolean;
  /** Catalog version checked. */
  catalog_version: number;
  /** Bytes hashed. */
  checked_bytes: number;
  /** One entry per artifact. */
  artifacts: VerifyArtifact[];
  /** Repair hint, or `null` when everything matches. */
  repair: string | null;
}

/** Verify fixture selector or an explicit report. */
export type VerifyFixture = "auto" | "ok" | "corrupt" | "missing" | VerifyReport;

/** Failure shape for the `{ "error": ... }` sidecar envelope. */
export interface ErrorEnvelope {
  error: string;
}

/** One queued HTTP response for an action route. */
export interface MockResponse {
  /** HTTP status code. */
  status: number;
  /** JSON body, either a model status, a verify report or the error envelope. */
  body: ModelsStatus | VerifyReport | ErrorEnvelope;
}

/** Recognition outcome returned by the `/v2/imago/uploads` fixture. */
export type RecognitionOutcome =
  | "success"
  | "no_structure"
  | "low_confidence"
  | "model_unavailable"
  | "unsupported_image"
  | "timeout"
  | "failure";

/** Deterministic recognition job fixture for `/v2/imago/uploads`. */
export interface RecognitionFixture {
  /** Terminal job outcome. */
  outcome: RecognitionOutcome;
  /** Number of `PENDING` polls before the terminal response; defaults to 0. */
  pendingPolls?: number;
  /** Molfile returned on success; defaults to the pinned caffeine V2000. */
  molfile?: string;
  /** Failure copy; defaults to the documented sidecar message for the outcome. */
  error?: string;
}

/** Outcome of the direct `/v2/ocsr/recognize` fixture. */
export type OcsrOutcome = "success" | "below_threshold" | "incomplete" | "model_unavailable";

/** Deterministic direct-OCSR response fixture. */
export interface OcsrFixture {
  /** Recognized outcome. */
  outcome: OcsrOutcome;
  /** SMILES returned on success; defaults to caffeine. */
  smiles?: string;
  /** Confidence returned on success; defaults to the pinned caffeine value. */
  confidence?: number;
  /** Confidence threshold echoed in the response; defaults to 0.901. */
  confidence_threshold?: number;
}

/** Outcome of the direct `/v2/filter/classify` fixture. */
export type ClassifyOutcome = "structure" | "no_structure" | "model_unavailable";

/** Deterministic classifier response fixture. */
export interface ClassifyFixture {
  /** Classification outcome. */
  outcome: ClassifyOutcome;
}

/** Route identifiers accepted by `failRoute`. */
export type SidecarRouteKey =
  | "info"
  | "health"
  | "models"
  | "models/download"
  | "models/download/cancel"
  | "models/verify"
  | "imago/uploads"
  | "ocsr/recognize"
  | "filter/classify"
  | "indigo/convert"
  | "indigo/render"
  | "indigo/check"
  | "indigo/calculate"
  | "search/pubchem"
  | "names/pubchem";

/** Failure injection for one mocked sidecar route. */
export interface RouteFailure {
  /** Number of requests to fail; omitted means until cleared. */
  times?: number;
  /** HTTP status when not aborting; defaults to 503. */
  status?: number;
  /** JSON body when not aborting; defaults to `{ error: "..." }`. */
  body?: unknown;
  /** Abort the request (simulates an unreachable/offline service). */
  abort?: boolean;
  /** Delay before responding or aborting, in milliseconds. */
  delayMs?: number;
}

/** One recorded request to the mocked sidecar. */
export interface SidecarRequestRecord {
  /** HTTP method. */
  method: string;
  /** Pathname (for example `/v2/models`). */
  path: string;
  /** Query string without the leading `?`. */
  query: string;
  /**
   * Raw JSON request body for JSON POST requests (for example the trimmed
   * `/v2/search/pubchem` query); omitted for binary uploads.
   */
  body?: string;
}

/** One uploaded image recorded by the mocked `/v2/imago/uploads` route. */
export interface UploadRecord {
  /** The `upload_id` returned to Ketcher. */
  id: string;
  /** Raw `Content-Type` header. */
  contentType: string;
  /** Request body bytes, base64 encoded. */
  base64: string;
}

/** The `GET /v2/info` response body (`docs/planning/contracts.md` §3.1). */
export interface SidecarInfo {
  /** Linked Indigo version nested under the Indigo key. */
  Indigo: { version: string };
  /** Linked Indigo version. */
  indigo_version: string;
  /** Loopback API base built from the bound port. */
  api_path: string;
  /** Synthetic capability list; `["local-ocsr"]` only when models are ready. */
  imago_versions: string[];
}

/** The `GET /v2/health` response body (`docs/planning/contracts.md` §3.1). */
export interface SidecarHealth {
  /** Health status; always `ok` in the fixture. */
  status: "ok";
  /** Sidecar version. */
  version: string;
  /** Process id. */
  pid: number;
  /** Bound loopback port. */
  port: number;
  /** Sidecar uptime in seconds. */
  uptime_seconds: number;
  /** Linked Indigo version. */
  indigo_version: string;
  /** ONNX Runtime API generation label. */
  onnxruntime_version: string;
  /** Model ids whose required artifacts exist. */
  models: string[];
}

/**
 * Builds a deterministic `GET /v2/info` body shaped like contracts §3.1.
 *
 * @param options - loopback port, Indigo version and capability list.
 * @returns a fresh `/v2/info` response body.
 */
export function sidecarInfoFixture(
  options: { port?: number; indigoVersion?: string; imagoVersions?: readonly string[] } = {},
): SidecarInfo {
  const port = options.port ?? SIDECAR_PORT;
  const indigoVersion = options.indigoVersion ?? INDIGO_VERSION;
  return {
    Indigo: { version: indigoVersion },
    indigo_version: indigoVersion,
    api_path: `http://127.0.0.1:${port}/v2`,
    imago_versions: [...(options.imagoVersions ?? [])],
  };
}

/**
 * Builds a deterministic `GET /v2/health` body shaped like contracts §3.1.
 *
 * @param options - loopback port, Indigo version and present model ids.
 * @returns a fresh `/v2/health` response body.
 */
export function sidecarHealthFixture(
  options: { port?: number; indigoVersion?: string; models?: readonly string[] } = {},
): SidecarHealth {
  const port = options.port ?? SIDECAR_PORT;
  const indigoVersion = options.indigoVersion ?? INDIGO_VERSION;
  return {
    status: "ok",
    version: SIDECAR_VERSION,
    pid: SIDECAR_PID,
    port,
    uptime_seconds: 0,
    indigo_version: indigoVersion,
    onnxruntime_version: ONNXRUNTIME_VERSION,
    models: [...(options.models ?? [])],
  };
}

/** Options seeded into the sidecar mock before the first request. */
export interface SidecarMockOptions {
  /** Loopback port used in `/v2/info.api_path`; defaults to `9321`. */
  port?: number;
  /** Indigo version in `/v2/info`; defaults to `1.49.0`. */
  indigoVersion?: string;
  /** Starting model status; defaults to `"ready"` so the Models dialog stays closed. */
  models?: ModelStateName | ModelsStatus;
  /** Verify response selector or report; defaults to `"auto"`. */
  verify?: VerifyFixture;
  /** Imago capability override; by default derived from the ready status. */
  imagoVersions?: string[];
  /** Recognition job fixture; defaults to an immediate SUCCESS. */
  recognition?: Partial<RecognitionFixture>;
  /** Direct `/v2/ocsr/recognize` fixture; defaults to a normal caffeine success. */
  ocsr?: Partial<OcsrFixture>;
  /** Direct `/v2/filter/classify` fixture; defaults to a structure verdict. */
  classify?: Partial<ClassifyFixture>;
  /** `POST /v2/search/pubchem` fixture; defaults to the Aspirin success result. */
  search?: Partial<SearchFixture>;
  /** `POST /v2/names/pubchem` fixture; defaults to a found Ethanol result. */
  naming?: Partial<NamingFixture>;
}

/** Controls and reads the mocked sidecar boundary during a test. */
export interface SidecarMockController {
  /** Replaces the current `/v2/models` status. */
  setModels(status: ModelStateName | ModelsStatus): void;
  /** Reads the current `/v2/models` status (a copy). */
  getModels(): ModelsStatus;
  /**
   * Queues statuses returned by successive `GET /v2/models` requests; the last
   * entry repeats once the queue drains. Passing `[]` clears the queue.
   */
  setModelsSequence(statuses: Array<ModelStateName | ModelsStatus>): void;
  /** Sets the `POST /v2/models/verify` report selector or body. */
  setVerify(fixture: VerifyFixture): void;
  /** Queues explicit responses for `POST /v2/models/download`. */
  setDownloadResponses(responses: MockResponse[]): void;
  /** Queues explicit responses for `POST /v2/models/download/cancel`. */
  setCancelResponses(responses: MockResponse[]): void;
  /** Replaces the `/v2/imago/uploads` job fixture. */
  setRecognition(fixture: Partial<RecognitionFixture>): void;
  /** Replaces the direct `/v2/ocsr/recognize` fixture. */
  setOcsr(fixture: Partial<OcsrFixture>): void;
  /** Replaces the `/v2/filter/classify` fixture. */
  setClassify(fixture: Partial<ClassifyFixture>): void;
  /** Replaces the `/v2/search/pubchem` fixture, merging with the current state. */
  setSearch(fixture: Partial<SearchFixture>): void;
  /** Replaces the normalized `/v2/search/pubchem` results with a success outcome. */
  setSearchResults(results: PubChemSearchResult[]): void;
  /** Replaces the `/v2/names/pubchem` fixture, merging with the current state. */
  setNaming(fixture: Partial<NamingFixture>): void;
  /** Sets the `/v2/names/pubchem` result to found (`name`) or no-match (`null`). */
  setNamingName(name: string | null): void;
  /** Sets the `/v2/info.imago_versions` capability list. */
  setImagoVersions(versions: string[]): void;
  /** Sets the port reported by `/v2/info.api_path`. */
  setPort(port: number): void;
  /** Queues a failure (503, error envelope, abort or delay) for one route. */
  failRoute(route: SidecarRouteKey, failure?: RouteFailure): void;
  /** Clears all queued route failures. */
  clearFailures(): void;
  /** Reads every request the mock has answered or intercepted, in order. */
  requests(): SidecarRequestRecord[];
  /** Clears the request log. */
  clearRequests(): void;
  /** Reads every uploaded image body. */
  uploads(): UploadRecord[];
}

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, accept",
  "access-control-allow-private-network": "true",
  "cache-control": "no-store",
};

const CLASSIFIER_MODEL: ModelsStatusModel = {
  key: "image-classifier",
  id: "image-classifier@Iagea/d21f4cb",
  version: "Iagea/d21f4cb",
  license: "MIT",
  total_bytes: CLASSIFIER_BYTES,
  installed_bytes: 0,
  installed: false,
  missing: [CLASSIFIER_ARTIFACT],
};

const OCSR_MODEL: ModelsStatusModel = {
  key: "ocsr-handdrawn",
  id: "ocsr-handdrawn@zenodo:10781330",
  version: "zenodo:10781330",
  license: "CC-BY-4.0",
  total_bytes: OCSR_BYTES,
  installed_bytes: 0,
  installed: false,
  missing: [...OCSR_ARTIFACTS],
};

function clone<T>(value: T): T {
  return structuredClone(value);
}

function modelWith(
  template: ModelsStatusModel,
  installed: boolean,
  installedBytes: number,
  missing: string[],
): ModelsStatusModel {
  return {
    ...template,
    installed_bytes: installedBytes,
    installed,
    missing: [...missing],
  };
}

/**
 * Builds a deterministic `/v2/models` body for a named state.
 *
 * States: `missing` (clean root), `downloading`, `verifying`, `ready`,
 * `cancelled`, `failed`, `corrupt` (ready presence with a corrupt artifact,
 * reported by verify) and `update` (ready with a newer catalog available).
 */
export function modelsStatus(
  state: ModelStateName,
  overrides: Partial<ModelsStatus> = {},
): ModelsStatus {
  const base: ModelsStatus = {
    catalog_version: MODEL_CATALOG_VERSION,
    installed_catalog_version: null,
    update_available: false,
    ready: false,
    manifest_present: false,
    total_bytes: MODEL_TOTAL_BYTES,
    installed_bytes: 0,
    models: [clone(CLASSIFIER_MODEL), clone(OCSR_MODEL)],
    download: {
      state: "idle",
      downloaded_bytes: 0,
      total_bytes: MODEL_TOTAL_BYTES,
      current_file: null,
      error: null,
    },
  };

  let status = base;
  switch (state) {
    case "missing":
      break;
    case "downloading":
      status = {
        ...base,
        installed_bytes: CLASSIFIER_BYTES,
        models: [
          modelWith(CLASSIFIER_MODEL, true, CLASSIFIER_BYTES, []),
          modelWith(OCSR_MODEL, false, 0, [...OCSR_ARTIFACTS]),
        ],
        download: {
          state: "downloading",
          downloaded_bytes: 81_000_000,
          total_bytes: MODEL_TOTAL_BYTES,
          current_file: OCSR_ARTIFACTS[0],
          error: null,
        },
      };
      break;
    case "verifying":
      status = {
        ...base,
        installed_bytes: MODEL_TOTAL_BYTES,
        models: [
          modelWith(CLASSIFIER_MODEL, true, CLASSIFIER_BYTES, []),
          modelWith(OCSR_MODEL, true, OCSR_BYTES, []),
        ],
        download: {
          state: "verifying",
          downloaded_bytes: MODEL_TOTAL_BYTES,
          total_bytes: MODEL_TOTAL_BYTES,
          current_file: OCSR_ARTIFACTS[2],
          error: null,
        },
      };
      break;
    case "ready":
    case "corrupt":
      status = {
        ...base,
        installed_catalog_version: MODEL_CATALOG_VERSION,
        ready: true,
        manifest_present: true,
        installed_bytes: MODEL_TOTAL_BYTES,
        models: [
          modelWith(CLASSIFIER_MODEL, true, CLASSIFIER_BYTES, []),
          modelWith(OCSR_MODEL, true, OCSR_BYTES, []),
        ],
        download: {
          state: "ready",
          downloaded_bytes: MODEL_TOTAL_BYTES,
          total_bytes: MODEL_TOTAL_BYTES,
          current_file: null,
          error: null,
        },
      };
      break;
    case "cancelled":
      status = {
        ...base,
        installed_bytes: CLASSIFIER_BYTES,
        models: [
          modelWith(CLASSIFIER_MODEL, true, CLASSIFIER_BYTES, []),
          modelWith(OCSR_MODEL, false, 0, [...OCSR_ARTIFACTS]),
        ],
        download: {
          state: "cancelled",
          downloaded_bytes: 90_000_000,
          total_bytes: MODEL_TOTAL_BYTES,
          current_file: null,
          error: null,
        },
      };
      break;
    case "failed":
      status = {
        ...base,
        installed_bytes: CLASSIFIER_BYTES,
        models: [
          modelWith(CLASSIFIER_MODEL, true, CLASSIFIER_BYTES, []),
          modelWith(OCSR_MODEL, false, 0, [...OCSR_ARTIFACTS]),
        ],
        download: {
          state: "failed",
          downloaded_bytes: 81_000_000,
          total_bytes: MODEL_TOTAL_BYTES,
          current_file: null,
          error:
            "Could not reach the model URL: connection refused. Check the network and try again.",
        },
      };
      break;
    case "update":
      status = {
        ...base,
        installed_catalog_version: 0,
        update_available: true,
        ready: true,
        manifest_present: true,
        installed_bytes: MODEL_TOTAL_BYTES,
        models: [
          modelWith(CLASSIFIER_MODEL, true, CLASSIFIER_BYTES, []),
          modelWith(OCSR_MODEL, true, OCSR_BYTES, []),
        ],
        download: {
          state: "ready",
          downloaded_bytes: MODEL_TOTAL_BYTES,
          total_bytes: MODEL_TOTAL_BYTES,
          current_file: null,
          error: null,
        },
      };
      break;
  }

  return {
    ...status,
    ...overrides,
    models: overrides.models ?? status.models,
    download: { ...status.download, ...(overrides.download ?? {}) },
  };
}

/** Builds the ok verify report for a complete model set. */
export function verifyReportOk(): VerifyReport {
  return {
    ok: true,
    catalog_version: MODEL_CATALOG_VERSION,
    checked_bytes: MODEL_TOTAL_BYTES,
    artifacts: [
      { path: CLASSIFIER_ARTIFACT, status: "ok" },
      { path: OCSR_ARTIFACTS[0], status: "ok" },
      { path: OCSR_ARTIFACTS[1], status: "ok" },
      { path: OCSR_ARTIFACTS[2], status: "ok" },
    ],
    repair: null,
  };
}

/** Builds the corrupt verify report matching the sidecar fixture contract. */
export function verifyReportCorrupt(): VerifyReport {
  return {
    ok: false,
    catalog_version: MODEL_CATALOG_VERSION,
    checked_bytes: 216_964_594,
    artifacts: [
      { path: CLASSIFIER_ARTIFACT, status: "ok" },
      {
        path: OCSR_ARTIFACTS[0],
        status: "corrupt",
        expected_sha256: "996727a2c9a432a0491d6d81c0c5d5b35afb7b2f58f7405950352c0c78193f52",
        actual_sha256: "0000000000000000000000000000000000000000000000000000000000000000",
      },
      { path: OCSR_ARTIFACTS[1], status: "missing" },
      { path: OCSR_ARTIFACTS[2], status: "missing" },
    ],
    repair: "POST /v2/models/download",
  };
}

/** Builds the verify report for a clean/missing install. */
export function verifyReportMissing(): VerifyReport {
  return {
    ok: false,
    catalog_version: MODEL_CATALOG_VERSION,
    checked_bytes: 0,
    artifacts: [
      { path: CLASSIFIER_ARTIFACT, status: "missing" },
      { path: OCSR_ARTIFACTS[0], status: "missing" },
      { path: OCSR_ARTIFACTS[1], status: "missing" },
      { path: OCSR_ARTIFACTS[2], status: "missing" },
    ],
    repair: "POST /v2/models/download",
  };
}

const RECOGNITION_MESSAGES: Record<Exclude<RecognitionOutcome, "success" | "failure">, string> = {
  no_structure: "No molecule was detected in this image.",
  low_confidence: "The structure could not be read confidently. Try a sharper or larger image.",
  model_unavailable:
    "Recognition models are not available. Check the model setup. " +
    "Set CHEMISTRY_MODELS_DIR to a model root that declares the image-classifier and OCSR " +
    "models (current model root: /models).",
  unsupported_image: "Unsupported image. Use a PNG, JPEG or WebP file.",
  timeout: "Recognition timed out. Try again.",
};

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

function normalizeModels(value: ModelStateName | ModelsStatus): ModelsStatus {
  return typeof value === "string" ? modelsStatus(value) : clone(value);
}

function normalizeRecognition(input: Partial<RecognitionFixture> = {}): RecognitionFixture {
  return {
    outcome: input.outcome ?? "success",
    pendingPolls: input.pendingPolls ?? 0,
    ...(input.molfile === undefined ? {} : { molfile: input.molfile }),
    ...(input.error === undefined ? {} : { error: input.error }),
  };
}

function normalizeOcsr(input: Partial<OcsrFixture> = {}): OcsrFixture {
  return {
    outcome: input.outcome ?? "success",
    ...(input.smiles === undefined ? {} : { smiles: input.smiles }),
    ...(input.confidence === undefined ? {} : { confidence: input.confidence }),
    ...(input.confidence_threshold === undefined
      ? {}
      : { confidence_threshold: input.confidence_threshold }),
  };
}

function normalizeClassify(input: Partial<ClassifyFixture> = {}): ClassifyFixture {
  return { outcome: input.outcome ?? "structure" };
}

function normalizeSearch(input: Partial<SearchFixture> = {}): SearchFixture {
  return {
    outcome: input.outcome ?? "success",
    ...(input.results === undefined
      ? {}
      : { results: input.results.map((result) => structuredClone(result)) }),
    ...(input.retryAfterSeconds === undefined
      ? {}
      : { retryAfterSeconds: input.retryAfterSeconds }),
  };
}

function normalizeNaming(input: Partial<NamingFixture> = {}): NamingFixture {
  return {
    outcome: input.outcome ?? "found",
    ...(input.identity === undefined ? {} : { identity: input.identity }),
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.retryAfterSeconds === undefined
      ? {}
      : { retryAfterSeconds: input.retryAfterSeconds }),
  };
}

function recognitionTerminal(fixture: RecognitionFixture): Record<string, unknown> {
  if (fixture.outcome === "success") {
    return {
      state: "SUCCESS",
      metadata: { mol_str: fixture.molfile ?? CAFFEINE_MOLFILE },
    };
  }
  const message =
    fixture.error ??
    (fixture.outcome === "failure"
      ? "Recognition failed. Try again."
      : RECOGNITION_MESSAGES[fixture.outcome]);
  return { state: "FAILURE", error: message };
}

function routeKeyFor(method: string, pathname: string): SidecarRouteKey | null {
  if (method === "GET" && (pathname === "/v2/info" || pathname === "/v2/indigo/info")) {
    return "info";
  }
  if (method === "GET" && pathname === "/v2/health") return "health";
  if (pathname === "/v2/models") return "models";
  if (method === "POST" && pathname === "/v2/models/download") return "models/download";
  if (method === "POST" && pathname === "/v2/models/download/cancel") {
    return "models/download/cancel";
  }
  if (method === "POST" && pathname === "/v2/models/verify") return "models/verify";
  if (pathname === "/v2/imago/uploads" || pathname.startsWith("/v2/imago/uploads/")) {
    return "imago/uploads";
  }
  if (method === "POST" && pathname === "/v2/ocsr/recognize") return "ocsr/recognize";
  if (method === "POST" && pathname === "/v2/filter/classify") return "filter/classify";
  if (method === "POST" && pathname === "/v2/indigo/convert") return "indigo/convert";
  if (method === "POST" && pathname === "/v2/indigo/render") return "indigo/render";
  if (method === "POST" && pathname === "/v2/indigo/check") return "indigo/check";
  if (method === "POST" && pathname === "/v2/indigo/calculate") return "indigo/calculate";
  if (method === "POST" && pathname === "/v2/search/pubchem") return "search/pubchem";
  if (method === "POST" && pathname === "/v2/names/pubchem") return "names/pubchem";
  return null;
}

async function fulfillJson(route: Route, status: number, body: unknown): Promise<void> {
  await route.fulfill({
    status,
    headers: { ...CORS_HEADERS, "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  });
}

async function fulfillText(
  route: Route,
  status: number,
  body: string,
  contentType: string,
): Promise<void> {
  await route.fulfill({
    status,
    headers: { ...CORS_HEADERS, "content-type": contentType },
    body,
  });
}

/**
 * Installs the mocked sidecar HTTP boundary on `page` and returns its
 * controller.
 *
 * The route handler answers only loopback `/v2/*` URLs and owns a fresh state
 * closure per call, so every Playwright test starts from deterministic fixtures.
 * Configure the state before driving the UI (the fixture installs the mock
 * before navigation).
 *
 * @param page - the Playwright page whose sidecar requests are intercepted.
 * @param options - initial model, recognition and capability fixtures.
 * @returns a controller to change fixtures, inject failures and read requests.
 */
export async function installSidecarMock(
  page: Page,
  options: SidecarMockOptions = {},
): Promise<SidecarMockController> {
  let port = options.port ?? SIDECAR_PORT;
  const indigoVersion = options.indigoVersion ?? INDIGO_VERSION;
  let models = normalizeModels(options.models ?? "ready");
  let modelsAutoCorrupt = options.models === "corrupt";
  let modelsSequence: ModelsStatus[] = [];
  let verifyFixture: VerifyFixture = options.verify ?? "auto";
  let imagoVersionsOverride: string[] | undefined = options.imagoVersions
    ? [...options.imagoVersions]
    : undefined;
  let recognition = normalizeRecognition(options.recognition);
  let ocsr = normalizeOcsr(options.ocsr);
  let classify = normalizeClassify(options.classify);
  let search = normalizeSearch(options.search);
  let naming = normalizeNaming(options.naming);
  let downloadResponses: MockResponse[] = [];
  let cancelResponses: MockResponse[] = [];
  const failures = new Map<SidecarRouteKey, RouteFailure>();
  const requestLog: SidecarRequestRecord[] = [];
  const uploads: UploadRecord[] = [];
  const jobs = new Map<string, { fixture: RecognitionFixture; pendingPolls: number }>();
  let nextUploadId = 1;

  function imagoVersions(status: ModelsStatus): string[] {
    if (imagoVersionsOverride !== undefined) return [...imagoVersionsOverride];
    return status.ready ? ["local-ocsr"] : [];
  }

  function currentVerifyReport(status: ModelsStatus): VerifyReport {
    if (verifyFixture === "auto") {
      if (modelsAutoCorrupt) return verifyReportCorrupt();
      return status.ready ? verifyReportOk() : verifyReportMissing();
    }
    if (verifyFixture === "ok") return verifyReportOk();
    if (verifyFixture === "corrupt") return verifyReportCorrupt();
    if (verifyFixture === "missing") return verifyReportMissing();
    return verifyFixture;
  }

  function recordRequest(request: ReturnType<Route["request"]>): {
    method: string;
    pathname: string;
    query: string;
  } {
    const url = new URL(request.url());
    const method = request.method();
    const query = url.search.replace(/^\?/, "");
    const contentType = (request.headers()["content-type"] ?? "").toLowerCase();
    const body =
      method === "POST" && contentType.includes("application/json")
        ? (request.postData() ?? "")
        : undefined;
    requestLog.push({
      method,
      path: url.pathname,
      query,
      ...(body === undefined ? {} : { body }),
    });
    return { method, pathname: url.pathname, query };
  }

  async function applyFailure(route: Route, key: SidecarRouteKey | null): Promise<boolean> {
    if (key === null) return false;
    const failure = failures.get(key);
    if (!failure) return false;

    if (failure.times !== undefined) {
      if (failure.times <= 1) failures.delete(key);
      else failure.times -= 1;
    }
    if (failure.delayMs !== undefined && failure.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, failure.delayMs));
    }
    if (failure.abort) {
      await route.abort("failed");
      return true;
    }
    const status = failure.status ?? 503;
    const defaultBody =
      key === "search/pubchem"
        ? searchErrorFixture(
            status === 429 ? "rate_limited" : status === 400 ? "invalid_query" : "unavailable",
          )
        : key === "names/pubchem"
          ? namingErrorFixture(
              status === 429 ? "rate_limited" : status === 400 ? "invalid_identity" : "unavailable",
            )
          : { error: `e2e sidecar failure for ${key}` };
    await fulfillJson(route, status, failure.body ?? defaultBody);
    return true;
  }

  async function handleRoute(route: Route): Promise<void> {
    const request = route.request();
    const { method, pathname } = recordRequest(request);
    if (method === "OPTIONS") {
      await route.fulfill({
        status: 204,
        headers: { ...CORS_HEADERS, "access-control-max-age": "600" },
      });
      return;
    }

    const key = routeKeyFor(method, pathname);
    if (await applyFailure(route, key)) return;

    if (key === "info") {
      await fulfillJson(
        route,
        200,
        sidecarInfoFixture({ port, indigoVersion, imagoVersions: imagoVersions(models) }),
      );
      return;
    }

    if (key === "health") {
      await fulfillJson(
        route,
        200,
        sidecarHealthFixture({
          port,
          indigoVersion,
          models: models.ready ? READY_MODEL_IDS : [],
        }),
      );
      return;
    }

    if (key === "models" && method === "GET") {
      const next = modelsSequence.length > 1 ? modelsSequence.shift() : modelsSequence[0];
      if (next !== undefined) models = clone(next);
      await fulfillJson(route, 200, models);
      return;
    }

    if (key === "models/download" && method === "POST") {
      const queued = downloadResponses.shift();
      if (queued) {
        if (
          queued.status >= 200 &&
          queued.status < 300 &&
          typeof queued.body === "object" &&
          queued.body !== null &&
          "ready" in queued.body
        ) {
          models = clone(queued.body as ModelsStatus);
        }
        await fulfillJson(route, queued.status, queued.body);
        return;
      }
      if (models.download.state === "downloading" || models.download.state === "verifying") {
        await fulfillJson(route, 409, {
          error:
            "a model download is already running; wait for it to finish or POST " +
            "/v2/models/download/cancel",
        });
        return;
      }
      const needsRepair = modelsAutoCorrupt || verifyFixture === "corrupt";
      if (models.ready && !models.update_available && !needsRepair) {
        await fulfillJson(route, 200, models);
        return;
      }
      models = modelsStatus("downloading", {
        catalog_version: models.catalog_version,
        installed_catalog_version: models.installed_catalog_version,
      });
      await fulfillJson(route, 202, models);
      return;
    }

    if (key === "models/download/cancel" && method === "POST") {
      const queued = cancelResponses.shift();
      if (queued) {
        if (
          queued.status >= 200 &&
          queued.status < 300 &&
          typeof queued.body === "object" &&
          queued.body !== null &&
          "ready" in queued.body
        ) {
          models = clone(queued.body as ModelsStatus);
        }
        await fulfillJson(route, queued.status, queued.body);
        return;
      }
      if (models.download.state !== "downloading") {
        await fulfillJson(route, 409, {
          error: "no model download is running; only a downloading run can be cancelled",
        });
        return;
      }
      models = {
        ...models,
        download: {
          ...models.download,
          state: "cancelled",
          current_file: null,
          error: null,
        },
      };
      await fulfillJson(route, 202, models);
      return;
    }

    if (key === "models/verify" && method === "POST") {
      if (models.download.state === "downloading" || models.download.state === "verifying") {
        await fulfillJson(route, 409, {
          error:
            "a model download is running; wait for it to finish or POST " +
            "/v2/models/download/cancel",
        });
        return;
      }
      await fulfillJson(route, 200, currentVerifyReport(models));
      return;
    }

    if (key === "imago/uploads") {
      if (method === "POST" && pathname === "/v2/imago/uploads") {
        const rawContentType = request.headers()["content-type"] ?? "";
        const contentType = rawContentType.split(";")[0].trim().toLowerCase();
        if (!IMAGE_TYPES.has(contentType)) {
          await fulfillJson(route, 400, {
            error: `unsupported image content type: ${contentType || "none"}`,
          });
          return;
        }
        const bytes = request.postDataBuffer() ?? Buffer.alloc(0);
        const id = `upload-${nextUploadId}`;
        nextUploadId += 1;
        uploads.push({ id, contentType, base64: bytes.toString("base64") });
        jobs.set(id, {
          fixture: normalizeRecognition(recognition),
          pendingPolls: recognition.pendingPolls ?? 0,
        });
        await fulfillJson(route, 200, { upload_id: id });
        return;
      }
      const match = pathname.match(/^\/v2\/imago\/uploads\/([^/]+)$/);
      if (method === "GET" && match) {
        const id = decodeURIComponent(match[1]);
        const job = jobs.get(id);
        if (!job) {
          await fulfillJson(route, 404, { error: `unknown recognition job \`${id}\`` });
          return;
        }
        if (job.pendingPolls > 0) {
          job.pendingPolls -= 1;
          await fulfillJson(route, 200, { state: "PENDING" });
          return;
        }
        await fulfillJson(route, 200, recognitionTerminal(job.fixture));
        return;
      }
    }

    if (key === "ocsr/recognize" && method === "POST") {
      if (ocsr.outcome === "model_unavailable") {
        await fulfillJson(route, 503, {
          error:
            "the model manifest /models/manifest.json does not declare the OCSR model " +
            "(model root /models; set CHEMISTRY_MODELS_DIR to a model root whose manifest declares it)",
        });
        return;
      }
      if (ocsr.outcome === "incomplete") {
        await fulfillJson(route, 422, {
          error: "could not finish the structure; try a sharper image",
        });
        return;
      }
      const below = ocsr.outcome === "below_threshold";
      await fulfillJson(route, 200, {
        smiles: ocsr.smiles ?? CAFFEINE_SMILES,
        confidence: ocsr.confidence ?? (below ? 0.425 : 0.9957286571634227),
        confidence_threshold: ocsr.confidence_threshold ?? 0.901,
        below_threshold: below,
        incomplete: false,
        model: "ocsr-handdrawn@zenodo:10781330",
      });
      return;
    }

    if (key === "filter/classify" && method === "POST") {
      if (classify.outcome === "model_unavailable") {
        await fulfillJson(route, 503, {
          error:
            "the model manifest /models/manifest.json does not declare the `image-classifier` " +
            "model (model root /models; set CHEMISTRY_MODELS_DIR to a model root whose " +
            "manifest declares it)",
        });
        return;
      }
      const contains = classify.outcome === "structure";
      await fulfillJson(route, 200, {
        contains_molecule: contains,
        category: contains ? "structure" : "no-structure",
        score: contains ? 0.9999987 : 0.0001,
        threshold: 0.9999986834981792,
        logit: contains ? 13.7 : -9.2,
        model: "image-classifier@Iagea/d21f4cb",
      });
      return;
    }

    if (key === "search/pubchem" && method === "POST") {
      const response = searchMockResponse(search);
      if (response.kind === "abort") {
        await route.abort("failed");
        return;
      }
      if (response.kind === "raw") {
        await fulfillText(route, response.status, response.body, response.contentType);
        return;
      }
      await fulfillJson(route, response.status, response.body);
      return;
    }

    if (key === "names/pubchem" && method === "POST") {
      let requestIdentity = "";
      try {
        const raw = request.postData();
        if (raw) {
          const body = JSON.parse(raw) as { identity?: unknown };
          if (typeof body.identity === "string") requestIdentity = body.identity;
        }
      } catch {
        requestIdentity = "";
      }
      const response = namingMockResponse(naming, requestIdentity);
      if (response.kind === "abort") {
        await route.abort("failed");
        return;
      }
      if (response.kind === "raw") {
        await fulfillText(route, response.status, response.body, response.contentType);
        return;
      }
      await fulfillJson(route, response.status, response.body);
      return;
    }

    if (key === "indigo/convert" && method === "POST") {
      let body: { struct?: unknown; output_format?: unknown; options?: Record<string, unknown> } =
        {};
      try {
        const raw = request.postData();
        if (raw) body = JSON.parse(raw) as typeof body;
      } catch {
        body = {};
      }
      const outputFormat =
        typeof body.output_format === "string" ? body.output_format : "chemical/x-mdl-molfile";
      const molfileMode = body.options?.["molfile-saving-mode"];
      const input = typeof body.struct === "string" ? body.struct : "";

      let struct: string;
      if (outputFormat === "chemical/x-mdl-molfile") {
        const searchMolfile = searchMolfileForSmiles(input);
        if (searchMolfile !== null) struct = searchMolfile;
        else struct = molfileMode === "3000" ? EXPORT_V3000_MOLFILE : input;
      } else if (outputFormat === "chemical/x-daylight-smiles") {
        struct = namingDescribeForStructure(input)?.canonicalSmiles ?? EXPORT_SMILES;
      } else if (outputFormat === "chemical/x-inchi") {
        struct = EXPORT_INCHI;
      } else if (outputFormat === "chemical/x-indigo-ket") {
        const searchKet = searchKetForSmiles(input);
        struct = searchKet ?? (input.trimStart().startsWith("{") ? input : SEARCH_FALLBACK_KET);
      } else {
        struct = input;
      }

      await fulfillJson(route, 200, { struct, format: outputFormat });
      return;
    }

    if (key === "indigo/calculate" && method === "POST") {
      let properties: string[] = ["molecular-weight"];
      let input = "";
      try {
        const raw = request.postData();
        if (raw) {
          const body = JSON.parse(raw) as { struct?: unknown; properties?: unknown };
          if (typeof body.struct === "string") input = body.struct;
          if (
            Array.isArray(body.properties) &&
            body.properties.every((entry) => typeof entry === "string")
          ) {
            properties = [...body.properties];
          }
        }
      } catch {
        input = "";
      }
      const describe = namingDescribeForStructure(input);
      const result: Record<string, string> = {};
      if (properties.includes("gross")) {
        result.gross = describe?.formula ?? "C2H6O";
      }
      await fulfillJson(route, 200, result);
      return;
    }

    if (key === "indigo/render" && method === "POST") {
      let renderFormat: "svg" | "png";
      try {
        const raw = request.postData();
        const body = raw
          ? (JSON.parse(raw) as { options?: Record<string, unknown> })
          : ({} as { options?: Record<string, unknown> });
        renderFormat = body.options?.["render-output-format"] === "png" ? "png" : "svg";
      } catch {
        renderFormat = "svg";
      }
      const payload =
        renderFormat === "png"
          ? RENDER_PNG_BASE64
          : Buffer.from(RENDER_SVG, "utf8").toString("base64");
      await fulfillText(route, 200, payload, "text/plain");
      return;
    }

    if (key === "indigo/check" && method === "POST") {
      await fulfillJson(route, 200, {});
      return;
    }

    await fulfillJson(route, 404, {
      error: `unknown e2e sidecar route: ${method} ${pathname}`,
    });
  }

  await page.route(/^https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/v2\//, handleRoute);

  return {
    setModels(status) {
      modelsAutoCorrupt = status === "corrupt";
      models = normalizeModels(status);
      modelsSequence = [];
    },
    getModels() {
      return clone(models);
    },
    setModelsSequence(statuses) {
      modelsSequence = statuses.map((status) => normalizeModels(status));
      const last = statuses[statuses.length - 1];
      if (last !== undefined) modelsAutoCorrupt = last === "corrupt";
    },
    setVerify(fixture) {
      verifyFixture = typeof fixture === "object" ? clone(fixture) : fixture;
    },
    setDownloadResponses(responses) {
      downloadResponses = clone(responses);
    },
    setCancelResponses(responses) {
      cancelResponses = clone(responses);
    },
    setRecognition(fixture) {
      recognition = normalizeRecognition({ ...recognition, ...fixture });
    },
    setOcsr(fixture) {
      ocsr = normalizeOcsr({ ...ocsr, ...fixture });
    },
    setClassify(fixture) {
      classify = normalizeClassify({ ...classify, ...fixture });
    },
    setSearch(fixture) {
      search = normalizeSearch({ ...search, ...fixture });
    },
    setSearchResults(results) {
      search = normalizeSearch({ ...search, outcome: "success", results });
    },
    setNaming(fixture) {
      naming = normalizeNaming({ ...naming, ...fixture });
    },
    setNamingName(name) {
      naming = normalizeNaming(
        name === null
          ? { ...naming, outcome: "no_match", name: null }
          : { ...naming, outcome: "found", name },
      );
    },
    setImagoVersions(versions) {
      imagoVersionsOverride = [...versions];
    },
    setPort(nextPort) {
      port = nextPort;
    },
    failRoute(key, failure = {}) {
      failures.set(key, { ...failure });
    },
    clearFailures() {
      failures.clear();
    },
    requests() {
      return requestLog.map((entry) => ({ ...entry }));
    },
    clearRequests() {
      requestLog.length = 0;
    },
    uploads() {
      return uploads.map((entry) => ({ ...entry }));
    },
  };
}

/**
 * Resolves one of the committed recognition fixture images under
 * `src-tauri/sidecar/fixtures/` for `setInputFiles`. The Playwright worker runs
 * from the repository root, so the path is deterministic and no new binary
 * fixture is added to the tree.
 *
 * @param name - fixture file name (defaults to the caffeine PNG).
 * @returns absolute path to the committed fixture image.
 */
export function recognitionFixtureImagePath(
  name:
    | "caffeine.png"
    | "caffeine.webp"
    | "chinese_character.jpg"
    | "random_scatter_plot_64933.png" = "caffeine.png",
): string {
  return path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "src-tauri",
    "sidecar",
    "fixtures",
    name,
  );
}
