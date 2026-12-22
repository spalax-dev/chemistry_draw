# Contracts

> The promises between the parts of Zuro. If two components are built or changed
> independently, their contract lives here.
> [`docs/architecture.md`](../architecture.md) is the detailed reference; this
> document is the human-readable contract map.
>
> **Reconstructed from the code and the existing docs on 2026-11-21.** Updated
> for the US-01 port of the `main` 0.1.8 backstage/file workflow (ADR 0009) and
> for the US-002 Zuro identity contract (ADR 0016), for the US-001 Playwright
> test boundary (ADR 0017) and for the US-003 privacy-safe support diagnostics,
> feedback and structured logging contract (ADR 0018); the sidecar and model
> contracts are unchanged apart from the identity migration, storage keys and
> the support command/log privacy rules.
>
> Sources: `docs/architecture.md` §5 (backstage, tabs, documents), §6 (API
> surface), §7 (ONNX and models), §8–§9 (native libraries and packaging) and §10
> (observability); `main`'s `docs/architecture.md` §5 for the workflow contract
> it contributed; `docs/conventions.md` §8–§12; `docs/testing.md`;
> `src-tauri/sidecar/src/lib.rs` and `error.rs` for the routes and the error
> mapping. Where a document and the code disagree, the code wins for facts and
> the user wins for intent.

## 1. Contract inventory

| Contract                    | Producer                         | Consumer                                 | Transport                                                                       | Version             |
| --------------------------- | -------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------- | ------------------- |
| Sidecar HTTP API            | `indigo-server`                  | Ketcher webview; support tooling         | HTTP/1.1 on `127.0.0.1:<port>`                                                  | `/v2`               |
| Model catalog and manifest  | Sidecar (compiled + generated)   | Sidecar registry; setup UI               | Embedded JSON + `<model root>/manifest.json`                                    | schema 1            |
| Ketcher job protocol        | Sidecar (shim)                   | Ketcher `RemoteStructService`            | HTTP POST + poll (`/v2/imago/uploads`)                                          | Ketcher 3.21        |
| Tauri IPC commands          | Tauri host                       | Ketcher webview                          | `invoke` over Tauri IPC                                                         | Tauri v2            |
| Host ↔ sidecar process      | Tauri host                       | `indigo-server`                          | Spawn, environment, stdout, stdin                                               | —                   |
| Sidecar ↔ Indigo            | `libindigo` / renderer           | `ffi/`                                   | C ABI                                                                           | Indigo platform pin |
| Sidecar ↔ ONNX Runtime      | ONNX Runtime 1.31.0              | `service/ml/` through `ort`              | Dynamic library load (`ORT_DYLIB_PATH`)                                         | `api-31`            |
| Model download              | Hugging Face                     | Sidecar downloader                       | HTTPS GET with `Range`                                                          | pinned by catalog   |
| Document format             | Ketcher                          | User, fs plugin, tabs                    | `.ket` (UTF-8 JSON), one per tab                                                | Ketcher-owned       |
| Tab workspace               | Ketcher webview                  | User; File menu; backstage               | Tab strip + one mounted editor                                                  | 1.x                 |
| Recovery snapshots          | Ketcher webview                  | Next launch                              | `<appDataDir>/recovery/tabs/` files under `dev.spalax.zuro`                     | 1.x                 |
| Recent documents list       | Ketcher webview                  | File menu; backstage Open                | `localStorage["zuro.recent"]` JSON array                                        | —                   |
| App-data identity           | Tauri host + webview             | Next launch; model store                 | `<app_data>` for `dev.spalax.zuro`; legacy `dev.spalax.ChemistryDraw` migration | ADR 0016            |
| Playwright test boundary    | `e2e/support/` mocks             | Zuro webview under Vite dev              | Mocked Tauri IPC + intercepted `/v2/*` HTTP                                     | ADR 0017            |
| Support diagnostics summary | Webview support snapshot builder | Backstage About support view; saved JSON | In-memory JSON (`schema_version: 1`), saved/copied manually                     | ADR 0018            |
| Feedback issue link         | Webview feedback URL builder     | System browser (GitHub)                  | HTTPS URL opened by the user; no app network or backend                         | ADR 0018            |
| Structured log events       | Host, sidecar and frontend       | Rotating log file; support flow          | Tagged `key=value` text lines in `<appDataDir>/logs/zuro.log`                   | ADR 0018            |

A contract without a consumer is not a contract; delete it.

## 2. Conventions

- **Base URL:** `http://127.0.0.1:<port>/v2`. `/v2/info.api_path` reports the
  **actually bound** port, which can differ from 9321 when it is busy. The
  frontend must use the reported port, never a hardcoded one.
- **Transport:** plain HTTP on loopback, JSON bodies except for raw image uploads,
  the render response (base64 text) and the check response (Indigo's JSON text).
- **CORS:** `tower-http` allows any origin, because the webview origin is not the
  loopback origin. The server is not reachable from another machine.
- **Authentication:** none. The loopback bind is the boundary; do not add a token
  without an ADR.
- **Error envelope:** every `AppError` is `{ "error": "<actionable message>" }`
  with one of `400`, `404`, `409`, `422`, `500`, `503`. The `413` from axum's
  `DefaultBodyLimit` is the documented exception: its body is plain text
  (`Failed to buffer the request body`), not JSON.
- **Idempotency:** `GET` routes are read-only. `POST /v2/models/download` is
  idempotent in the artifact sense; model operations and download runs are not
  otherwise retryable without a new request.
- **Versioning:** the `/v2` prefix is the contract generation. Additive fields and
  new routes are allowed; removing or renaming a field is breaking and needs a new
  version plus an ADR.

## 3. Sidecar HTTP API

### 3.1 Informational routes

| Method | Path              | Response                                                                                                                                                                                                                                                |
| ------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/v2/info`        | `{ "Indigo": { "version": "<linked Indigo version>" }, "indigo_version": "<linked Indigo version>", "api_path": "http://127.0.0.1:9321/v2", "imago_versions": [] }`                                                                                     |
| GET    | `/v2/indigo/info` | Alias of `/v2/info`                                                                                                                                                                                                                                     |
| GET    | `/v2/health`      | `{ "status": "ok", "version": "0.1.7", "pid": 1234, "port": 9321, "uptime_seconds": 42, "indigo_version": "<linked Indigo version>", "onnxruntime_version": "onnxruntime api 1.31.x (ort 2.0.0-rc.15)", "models": ["image-classifier@Iagea/d21f4cb"] }` |

`imago_versions` is a **synthetic capability list**, not an Imago build. It is
`["local-ocsr"]` only when the manifest is usable and both models' required
artifacts exist; otherwise `[]` and Ketcher disables Recognize. The capability
check is metadata plus existence only — no hashing, no session. The examples
above show the shape; a clean install answers `[]` and may report no model ids.

`/v2/health` never fails because of the model store. `models` lists ids whose
required artifact files exist; a parsed manifest is authoritative, otherwise the
active catalog supplies the ids. `onnxruntime_version` names the API generation
`ort` targets, not the binary's patch version.

The support diagnostics summary (§6.6) reads `/v2/info`, `/v2/health` and
`/v2/models` as documented; US-003 adds no sidecar route or health field. The
health body contains no secrets, images or document content.

### 3.2 Indigo routes

| Method | Path                                                                |
| ------ | ------------------------------------------------------------------- |
| POST   | `/v2/indigo/convert`, `aromatize`, `dearomatize`, `layout`, `clean` |
| POST   | `/v2/indigo/render`                                                 |
| POST   | `/v2/indigo/calculate`, `check`, `calculate_cip`, `automap`         |

Generic request (`IndigoRequest`):

```json
{
  "struct": "<SMILES, molfile or other Indigo input>",
  "output_format": "chemical/x-mdl-molfile",
  "options": {}
}
```

`struct` is required. `output_format` defaults to `chemical/x-mdl-molfile`;
`options` is a free-form map passed to the backend. The response is:

```json
{ "struct": "<result in the requested format>", "format": "chemical/x-mdl-molfile" }
```

Route-specific shapes:

- **render:** request `{ struct, output_format, query?, options }` with
  `output_format` defaulting to `image/svg+xml`. `options["render-output-format"]`
  may be `"png"` or `"svg"`. The response body is base64 text with
  `Content-Type: text/plain`; the caller decodes it to the image.
- **calculate:** request `{ struct, properties, options }`, `properties`
  defaulting to `["molecular-weight"]`. The response is an object with any of
  `molecular-weight`, `gross`, `most-abundant-mass`, `monoisotopic-mass`,
  `mass-composition`, each a string, omitted when not requested/available.
- **check:** request `{ struct, types, options }` with a default type list
  (valence, ambiguous_h, query, pseudoatoms, radicals, stereo, overlapping atoms
  and bonds, 3d, sgroups, v3000, rgroups). The response is Indigo's own JSON text
  with `Content-Type: application/json`.

Errors: `400` invalid input, `500` backend failure. These routes never return
`503`; they do not use models.

### 3.3 Filter

`POST /v2/filter/classify`

- Body: raw image bytes, `Content-Type: image/png`, `image/jpeg` or
  `image/webp`. No multipart, no base64, no job id.
- Limit: 10,485,760 bytes **inclusive**. A body of exactly that size is decoded;
  larger is `413` (plain text from `DefaultBodyLimit`).
- `200`:

```json
{
  "contains_molecule": true,
  "category": "structure",
  "score": 0.0000042,
  "threshold": 0.9999986834981792,
  "logit": -12.38,
  "model": "image-classifier@Iagea/d21f4cb"
}
```

`score` is `sigmoid(logit)`, `category` is `structure` when
`contains_molecule` is true and `no-structure` otherwise, and `threshold` is
echoed so clients do not hardcode it. **Low score means structure**;
`score <= threshold` is `structure`. The threshold is the calibrated operating
point recorded in the catalog (`0.9999986834981792`), selected by maximising F1
with a `0.95` recall floor on the curated toolchain sets (ADR 0014). The measured
classifier performance (recall `0.9632`, precision `0.7491`, F1 `0.8428`) and the
before/after table are in
[`docs/benchmarks/threshold-calibration.md`](../benchmarks/threshold-calibration.md).

- Errors: `400` undecodable/unsupported image (including over-limit dimensions or
  decoder allocations), `413` over the cap, `503` model or runtime unavailable.
- The handler validates the media type **before** resolving the model, so
  malformed input is `400` even without a model.

### 3.4 OCSR

`POST /v2/ocsr/recognize`

- Body, media types and cap: identical to the filter.
- `200`:

```json
{
  "smiles": "CCO",
  "confidence": 0.93,
  "confidence_threshold": 0.901,
  "below_threshold": false,
  "incomplete": false,
  "model": "ocsr-handdrawn@zenodo:10781330"
}
```

`confidence` is the arithmetic mean of the chosen-token probabilities, including
the final end-token step. It is **informational**: it never rejects a decode
(ADR 0014). The manifest value is `0.901`, retained as the warning cut after the
US-08 measurement (10–13% of complete decodes fall below it and are still
returned); see
[`docs/benchmarks/threshold-calibration.md`](../benchmarks/threshold-calibration.md).
`confidence_threshold` echoes the manifest value so clients do not
hardcode it, and `below_threshold` is `confidence < confidence_threshold`.
`below_threshold: true` is still a `200` with a usable SMILES; the caller decides
how to present the uncertainty. A complete low-confidence decode is never an
error. Only an incomplete decode is `422`.

- `422` when the decoder stops without `end_id` (at `max_len = 302` or at the
  repetition guard). Body:
  `{ "error": "could not finish the structure; try a sharper image" }`.
  A truncated SMILES is never returned.
- Errors: `400` malformed image, `413` over the cap, `422` incomplete decode,
  `500` unexpected inference failure, `503` model/runtime unavailable.

### 3.5 Ketcher compatibility shim

Ketcher 3.21's `RemoteStructService.recognize()` hardcodes this protocol. The
route name is Ketcher's; the pipeline behind it is local.

| Method | Path                              | Contract                                                                                                                                                                                                                |
| ------ | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/v2/imago/uploads[?version=<v>]` | Raw image body, accepted media types as above, 10 MiB cap; `200 { "upload_id": "<id>" }`                                                                                                                                |
| GET    | `/v2/imago/uploads/{id}`          | `200 { "state": "PENDING" }`, `200 { "state": "SUCCESS", "metadata": { "mol_str": "<V2000>" } }`, or `200 { "state": "FAILURE", "error": "<message>" }`; unknown/expired/restarted id is `404 { "error": "<message>" }` |

- `version` is accepted and ignored: one local OCSR model serves every request.
- POST does **not** decode the image. It validates media type and the cap, stores
  the bytes and runs the pipeline on a blocking worker. Decode failures are
  therefore `FAILURE` states, not `400`.
- Ketcher waits 300 ms, then polls every 500 ms with no fixed client-side limit.
- The pipeline order is contract: filter gate (`contains_molecule` false → fail),
  OCSR (incomplete → fail; a complete decode passes whatever its confidence),
  SMILES → V2000 molfile through Indigo convert (failure → fail), then SUCCESS.
  Confidence is reported with the result, never used as a rejection gate
  (ADR 0014).
- Job bounds: a worker still running after 120 s resolves as `FAILURE` with the
  timeout message; a job still `PENDING` after 600 s resolves the same way on its
  next poll; a resolved job is discarded 600 s after it resolves. The store is
  in-memory and per-process; a restart drops every job. Uploaded bytes are
  dropped as soon as the job resolves.
- Failure messages and the `ErrorDialog` copy are a contract: the table in
  `docs/architecture.md` §7, "Recognize Molecule compatibility flow", lists every
  condition. `src/recognizeErrors.ts` maps the documented substrings; changing a
  backend message requires changing that mapping and its tests.

### 3.6 Model routes

All routes share `/v2`. There is **no SSE or WebSocket**: the client polls
`GET /v2/models`.

| Method | Path                         | Behavior                                                                                                                                                                                                    |
| ------ | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/v2/models`                 | `200` with the status body, even with no root, manifest or models. The bundled catalog is always valid; a broken test override is `500`                                                                     |
| POST   | `/v2/models/download`        | `202` starts/resumes; `200` only when every installed artifact re-hashes to the catalog size and SHA-256 and the manifest is current (no-op); `409` while a run is active or the installed catalog is newer |
| POST   | `/v2/models/download/cancel` | `202` while downloading; `409` otherwise                                                                                                                                                                    |
| POST   | `/v2/models/verify`          | `200` with the SHA-256 report and repair hint; `409` while a run is active                                                                                                                                  |

Download and cancel answer with the same status body as `GET`; verify answers with
its report. A `409` uses the standard error envelope, and the status stays
available from `GET /v2/models`.

Status body:

```json
{
  "catalog_version": 1,
  "installed_catalog_version": null,
  "update_available": false,
  "ready": false,
  "manifest_present": false,
  "total_bytes": 323987190,
  "installed_bytes": 0,
  "models": [
    {
      "key": "image-classifier",
      "id": "image-classifier@Iagea/d21f4cb",
      "version": "Iagea/d21f4cb",
      "license": "MIT",
      "total_bytes": 8162917,
      "installed_bytes": 0,
      "installed": false,
      "missing": ["image-classifier-fp16/classifier.fp16.onnx"]
    }
  ],
  "download": {
    "state": "idle",
    "downloaded_bytes": 0,
    "total_bytes": 323987190,
    "current_file": null,
    "error": null
  }
}
```

- `download.state` is one of `idle`, `downloading`, `verifying`, `ready`,
  `cancelled`, `failed`.
- `installed` and `missing` are a cheap existence check; `GET` never hashes
  324 MB. `ready` additionally requires a usable schema-1 manifest and every
  required artifact present.
- `update_available` is true when a manifest exists and its catalog version is
  missing or lower than the bundled one. A newer installed catalog is never
  downgraded: `POST /download` answers `409`.
- `download.downloaded_bytes` is cumulative for the run (verified/skipped bytes
  plus the current `.part` length). `download.error` is `null` unless the state is
  `failed`.

Verify report:

```json
{
  "ok": false,
  "catalog_version": 1,
  "checked_bytes": 216964594,
  "artifacts": [
    { "path": "image-classifier-fp16/classifier.fp16.onnx", "status": "ok" },
    {
      "path": "ocsr-handdrawn-fp32/encoder.onnx",
      "status": "corrupt",
      "expected_sha256": "996727a2c9a432a0491d6d81c0c5d5b35afb7b2f58f7405950352c0c78193f52",
      "actual_sha256": "0000000000000000000000000000000000000000000000000000000000000000"
    },
    { "path": "ocsr-handdrawn-fp32/decoder_step.onnx", "status": "missing" }
  ],
  "repair": "POST /v2/models/download"
}
```

`artifacts[].status` is `ok`, `missing` or `corrupt`; a size or checksum
mismatch is `corrupt`, with `expected_sha256` and `actual_sha256` when a hash was
computed. `ok` is true only when every artifact is present and matches; `repair`
is `null` then. Verification is read-only; the download route is the repair path.

## 4. Model catalog and manifest

### 4.1 Catalog

The catalog is compiled into the sidecar (`service/ml/model-catalog.json` +
`catalog.rs`), never read from the model root at runtime. It is the source of
truth for **what to download**:

- `catalog_version` (currently `1`).
- Per model: `id`, `version`, `license`, `source`, preprocessing/threshold/decode
  settings and the tensor contracts.
- Per artifact: `role` (`classifier`, `encoder`, `decoder`, `vocab`), `path`
  relative to the model root, `url`, `size`, `sha256`, and for graphs
  `inputs`/`output` (plus `zero_inputs` where the export exposes them).
- An absolute artifact path or one containing `..` is a catalog error.

Pinned models and artifacts:

| Key                | Provenance id                    | License   | Settings                                                                                  |
| ------------------ | -------------------------------- | --------- | ----------------------------------------------------------------------------------------- |
| `image-classifier` | `image-classifier@Iagea/d21f4cb` | MIT       | `runtime_default`, calibrated threshold `0.9999986834981792`                              |
| `ocsr-handdrawn`   | `ocsr-handdrawn@zenodo:10781330` | CC-BY-4.0 | `decimer_ocsr`, start 13, end 14, max_len 302, confidence threshold 0.901 (informational) |

| Key                | Role         | Path                                         | Bytes       | SHA-256                                                            |
| ------------------ | ------------ | -------------------------------------------- | ----------- | ------------------------------------------------------------------ |
| `image-classifier` | `classifier` | `image-classifier-fp16/classifier.fp16.onnx` | 8,162,917   | `d5f5506beba189cf2489761d96db4ce978023d769688a08065458a3c0af505a9` |
| `ocsr-handdrawn`   | `encoder`    | `ocsr-handdrawn-fp32/encoder.onnx`           | 208,801,677 | `996727a2c9a432a0491d6d81c0c5d5b35afb7b2f58f7405950352c0c78193f52` |
| `ocsr-handdrawn`   | `decoder`    | `ocsr-handdrawn-fp32/decoder_step.onnx`      | 107,017,280 | `cfff97883de80de4e55463d44d8778c351188f47f1f1c955ed7c3c6bb6d68197` |
| `ocsr-handdrawn`   | `vocab`      | `ocsr-handdrawn-fp32/vocab.json`             | 5,316       | `62c84d901199667c171413acfbd9071c0297a9273081063df318877a1fa3c7dd` |

Every artifact URL is
`https://huggingface.co/spalax-dev/chemistry-draw-ocsr/resolve/main/<path>`; the
total is 323,987,190 B (309.0 MiB). The repository name is intentionally
preserved by the Zuro rebrand (ADR 0016): pinned URLs, sizes and hashes do not
change. `CHEMISTRY_MODEL_CATALOG` is a support override and is never set by a
release build; an unreadable/invalid override is an actionable `500` on the
model routes while Indigo keeps serving.

### 4.2 Manifest

`<model root>/manifest.json` is the source of truth for **loading** models. It
keeps `schema: 1` and the `models` map, and adds `catalog_version` at the top
level. Each catalog artifact becomes a `file` + `artifact_sha256` entry; the
provenance, license, thresholds and tensor contracts are copied from the catalog.
The classifier keeps its single-artifact entry; OCSR keeps the
`encoder`/`decoder`/`vocab` slots.

Loading validates, in order:

1. the file exists and its SHA-256 matches;
2. input/output names, shapes and dtypes match the graph;
3. `-1` is accepted as a dynamic axis; every other dimension must match exactly;
4. the vocabulary's `start_id` and `end_id` match the manifest, and
   `vocab_size` equals the decoder output's class axis (156);
5. every `zero_inputs` name is an actual graph input.

A missing file, checksum mismatch or contract mismatch is `503`, never a silent
fallback. The manifest is written last, through a temporary file and an atomic
rename, after every artifact verifies; a failed run never publishes a partial
manifest.

### 4.3 Download state machine

```text
idle ──POST /download──▶ downloading ──last artifact──▶ verifying ──manifest──▶ ready
  ▲                          │                              │
  │                          ├── cancel ──▶ cancelled       └── manifest failure ──▶ failed
  │                          └── network/disk/checksum ──▶ failed
  └──────── POST /download (retry/resume) ◀── cancelled/failed
```

- Preflight requires free space for `total_bytes - installed_bytes`; a shortfall
  is `failed` with required/available bytes and writes nothing.
- Per artifact: skip a matching final file; otherwise write `<path>.part` and
  resume with `Range: bytes=<length>-` and `Accept-Encoding: identity`. A `206`
  appends only when `Content-Range` starts at the requested offset; `200`/`416`
  truncate and restart.
- Verify the `.part` size and SHA-256, then install with an atomic rename. A
  mismatch deletes the `.part`, leaves the previous final file untouched and fails
  with path, expected and actual hash.
- Cancel is cooperative, accepted only while `downloading`; the `.part` is kept
  and the next run resumes from it. `verifying` is short and not cancellable
  (`409`).
- There is no automatic retry loop. `failed`/`cancelled` are terminal for that
  run; a new POST starts again.
- v1 has **no rollback**: a failed update can leave a mix of old and new
  artifacts until the next repair run.

## 5. Document, tab and format rules

The workflow contract lives in `docs/architecture.md` §5 and
`docs/planning/sequences/`; this is the part adopted from `main` 0.1.8 under
ADR 0009. The rules that must not be broken are:

| Command | Shortcut       | Target        | Writes                                         | Changes path                | Changes format |
| ------- | -------------- | ------------- | ---------------------------------------------- | --------------------------- | -------------- |
| Save    | `Ctrl+S`       | active tab    | `.ket` to `path` (or Save As) + clean snapshot | on first save               | no             |
| Save As | `Ctrl+Shift+S` | active tab    | `.ket` to the chosen path + clean snapshot     | yes                         | no             |
| Export  | —              | active tab    | one other format to a file                     | **no**                      | **no**         |
| New     | `Ctrl+N`       | reused or new | the target tab's clean snapshot                | `null` on a new/reused tab  | stays `ket`    |
| Open…   | `Ctrl+O`       | reused or new | the tab's clean snapshot                       | the `.ket` path             | stays `ket`    |
| Import… | —              | reused or new | the tab's clean snapshot                       | `null` (imported structure) | stays `ket`    |

- `.ket` is the only document format and it is unchanged by the 1.x update.
  Export is the sole route to Molfile V2000/V3000, SMILES, InChI, SVG and PNG.
- Opening a `.mol`, `.smi`, `.sdf`, `.rxn` or other structure format imports it
  through `ketcher.setMolecule`; the tab keeps the source base name, has no
  backing path (`path: null`) and starts **clean**. Its first Save is a Save As
  prefilled `<name>.ket`. Open… accepts `.ket` only and adopts the path. The
  imported structure is serialized back to KET for its snapshot, so it restores
  on the next launch.
- Export images use `ketcher.generateImage(ket, { outputFormat })`;
  `exportImage` is not used because it supports only SVG, while `generateImage`
  covers both formats.
- The window title and dialog copy use the active tab's title: the base name
  without `.ket` (`benzene`), then `name`, then `Untitled`, plus `*` while dirty
  (`benzene*`). The strip paints a dot instead of the asterisk.
- **One editor, many tabs.** A tab is file state (`id`, `name`, `path`, committed
  `ket`, `dirty`) over the single mounted editor. Switching serializes the
  outgoing tab (`getKet`), flushes its snapshot, sets a loading flag, loads the
  incoming tab (`setMolecule`) and clears the flag. Change events during the
  load are ignored. A load never mounts a second editor, a per-tab toolbar or a
  second canvas.
- **A path belongs to at most one tab.** `pathKey` normalizes separators and a
  trailing separator; Windows drive-letter paths compare case-insensitively,
  POSIX paths case-sensitively. Open… and a recent entry that hit an open path
  activate that tab and show the **Already open** notice; Save As refuses a path
  owned by another tab. No file is read or written on a refusal.
- **Recovery snapshots are per tab:** `<appDataDir>/recovery/tabs/<id>.ket`
  (structure), `<id>.json` (`{ name, path, savedAt, dirty }`, written last) and
  `index.json` (`{ order, activeId }`, written last after structural changes).
  A `.ket` without matching metadata is never restored. `<appDataDir>` is the
  `dev.spalax.zuro` app-data directory.
- **Legacy app-data migration (ADR 0016):** before model-root resolution on
  first run, the Tauri host copies the legacy `dev.spalax.ChemistryDraw`
  `recovery/tabs/` snapshots and model store (artifacts and `manifest.json`)
  into the `dev.spalax.zuro` directory. The copy is non-destructive (legacy
  stays intact) and idempotent; existing new files win, missing/partial legacy
  data is skipped, cleared snapshots are not resurrected, and failure is logged
  and non-fatal with a retry on the next launch. Previews are not migrated.
- Autosave schedules only the active tab (about 2 s debounce plus a 30 s
  interval), never while clean, never clears `dirty` and never touches `path`.
  A tab switch flushes the outgoing tab immediately. Save/Open/New rewrite the
  target tab's snapshot with `dirty: false` so the set restores; only a tab
  close or Discard clears snapshot files, metadata first.
- Launch restores the tab set silently: content, names, paths, order, dirty
  flags and the active id come back as they were. A missing, unreadable or
  invalid snapshot drops that tab; with no surviving tab launch yields one
  empty tab. A missing original file is not an error and the first Save recreates
  it. There is no recovery prompt and no index migration.
- **Close guard:** no dirty tab → close. Exactly one dirty active tab → Save /
  Discard / Cancel. Exactly one dirty inactive tab, or more than one dirty tab →
  Discard / Cancel only. Discard stops autosave, deletes the dirty snapshots,
  rewrites `index.json` with the survivors and destroys the window; clean tabs
  keep restoring. Save As cancellation aborts the close. `window.destroy()`
  bypasses the guard. A single tab's X/middle click closes a clean tab directly
  or prompts for that tab; closing the last tab leaves one fresh empty tab.
- **Backstage:** a full-window in-app overlay above the strip and Ketcher, not a
  route or a second window. Every launch opens on **Welcome**; a home button
  reopens it and the rail's **Back to editor** or `Escape` closes it. Opening or
  closing it never saves, activates a tab or calls `setMolecule`. Rail sections:
  - **Welcome** — Blank canvas, Import structure…, Open project…, four random
    cards from Ketcher's real Structure Library with Indigo-rendered previews,
    More templates, and the Recent structures table.
  - **Open** — the same Recent structures table with Remove, then the open tabs.
  - **Models** — 1.x keeps the real Models dialog and toolbar entry as the model
    setup surface; the rail button calls the App's `onOpenModels` and raises the
    real dialog above the overlay, and it never renders a fake model list or a
    mock counter.
  - **About** — app/Ketcher/React versions, Indigo version and sidecar port,
    platform, runtime and license links, plus the support block (ADR 0018):
    local-only diagnostics JSON with copy/save, log location/files, recent
    errors and the feedback form that opens a prefilled GitHub issue. The app
    never uploads the diagnostics or attaches logs/images/document content
    automatically; see §6.6.
- **File menu:** New, Open…, Import…, Save, Save As…, Export… and up to 10
  recent documents. Ketcher's native Save As is hidden (it defaults to Molfile);
  native Open stays visible as "load into the current canvas". The app's
  document shortcuts are capture-phase and stop Ketcher from seeing them:
  `Ctrl+S`, `Ctrl+Shift+S`, `Ctrl+O`, `Ctrl+N`, `Ctrl+W`, `Ctrl+T` and
  `Ctrl+Tab`. `Ctrl+W` closes the active tab and `Ctrl+Tab` cycles the strip.
  A matched combination is always swallowed; its command is skipped while a
  dialog, the backstage, the Models setup or a running save owns the app.
- **Command surface:** the File menu is complete. The 1.x toolbar keeps Save,
  New, Export and Models as a second entry point to the same tab-aware commands;
  Models opens the real setup dialog. Errors use the in-app `ErrorDialog` and
  `NoticeDialog`, never a native message box.
- **Recent documents:** `localStorage["zuro.recent"]`, absolute `.ket` paths,
  newest first, deduplicated and capped at 10. If the new key is absent, the
  legacy `chemistry-draw.recent` list is read as a fallback and promoted to
  `zuro.recent`; writes always use the new key and the legacy key is left
  untouched. Recorded on a successful Open…, Save and Save As; a missing entry
  is pruned with an in-app error and never creates a tab. Unavailable or full
  storage degrades to an in-memory list for the session (or no list when
  unavailable).
- **Identity and About:** the product name is **Zuro** (`package.json`,
  window title, packaging); About reads `package.json` and `/v2/info` and keeps
  Ketcher (EPAM, Apache 2.0), Indigo and model provenance attribution.
  External model URLs and GitHub repository URLs stay unchanged (ADR 0016).
- The aliased `file-saver` routes a `.ket` blob to document save and every other
  extension to the export dialog, leaving the tab's `path` and `format`
  untouched.
- **Browser fallback** (`pnpm dev` without Tauri): tabs live in memory, with no
  autosave, restore or close guard; Open/Import cannot pick a file; Save/Export
  download; the recent list still uses `localStorage`.

## 6. Host contracts

### 6.1 Tauri commands

| Command        | Request | Response         | Contract                                                                                                       |
| -------------- | ------- | ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `indigo_port`  | none    | number (`u16`)   | The port the sidecar reported; the webview builds `api_path` from it                                           |
| `log_dir`      | none    | string or `null` | The app log directory, for support workflows                                                                   |
| `support_info` | none    | JSON object      | App/OS/runtime versions, log directory and existing log file names (base names only); no log contents (§6.6.1) |

These are the only custom commands. Everything else goes through plugins. The
support commands are additive and read-only; they grant no new capability and
never read log contents.

### 6.2 Capabilities

`src-tauri/capabilities/default.json` is the single source of truth for what the
webview may do. It grants `core:default`, window title/destroy, opener, fs, log,
the sidecar shell execute/spawn/kill/stdin and these fs scopes. The dialog
surface is exactly the file pickers: `dialog:allow-open` and
`dialog:allow-save`. It does **not** grant `dialog:allow-message` or the
`dialog:default` set, because the app owns its dialogs (ADR 0010,
`docs/conventions.md` §6).

| Scope         | Grants                                   | Why                                                                                                                                  |
| ------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `$APPDATA/**` | the `dev.spalax.zuro` app-data directory | Per-tab snapshots (`recovery/tabs/`) and previews are written without a dialog; legacy migration runs in the host before the webview |
| `$HOME/**`    | the user's home directory recursively    | A document reopened in a later session, or restored from a snapshot, is saved without a dialog                                       |
| runtime       | one picked file/directory                | Dialog `open`/`save` grants that path for the session                                                                                |

The fs commands are listed explicitly (`readTextFile`, `writeTextFile`,
`readFile`, `writeFile`, `mkdir`, `rename`, `remove`, `stat`, `exists`). Scope
entries grant no command on their own. A new scope or command needs a
justification in `docs/architecture.md` §5.6.1 and the capability contract test.

### 6.3 Host ↔ sidecar process

| Channel     | Contract                                                                                                                                                                                                                                                                                                                                                               |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spawn       | Tauri shell sidecar `indigo-server`; the host picks a free preferred port (default 9321) before spawning                                                                                                                                                                                                                                                               |
| Environment | `INDIGO_PORT`; `CHEMISTRY_MODELS_DIR` (an explicit host value wins, otherwise debug `<repo>/models` and release `<app_data>/models` under `dev.spalax.zuro`, after the legacy first-run migration); `ORT_DYLIB_PATH` (debug `.ort/<platform>/` when present, otherwise the bundled copy; release bundled only); `LD_LIBRARY_PATH` (Linux) / prepended `PATH` (Windows) |
| Stdout      | The line `INDIGO_PORT=<actual>` is parsed and stored; the rest is forwarded to the log with ANSI stripped                                                                                                                                                                                                                                                              |
| Stderr      | Forwarded to the log at warn level                                                                                                                                                                                                                                                                                                                                     |
| Exit        | `Terminated` drops the child handle; the host kills the child on app exit                                                                                                                                                                                                                                                                                              |
| Watchdog    | The sidecar exits on stdin EOF (host died) and, on Unix, on a parent-PID change. `INDIGO_NO_PARENT_WATCHDOG=1` disables it                                                                                                                                                                                                                                             |

The host must never link or call Indigo/ONNX. The sidecar must keep serving
Indigo when no model or runtime is installed.

### 6.4 Sidecar ↔ native

- **Indigo:** `ffi/indigo.rs` binds the C API and owns session/handle lifetime.
  `unsafe` is confined to `ffi/`. A native error becomes `AppError::Internal` (or
  `BadRequest` when Indigo rejects the input).
- **ONNX Runtime:** loaded dynamically through `ort`'s `load-dynamic`; no
  link-time dependency and no `OrtGetApiBase` symbol in the binary. CPU only, one
  intra-op thread, sessions created lazily and cached for the process lifetime.

### 6.5 Playwright test boundary

The committed Playwright suite (ADR 0017) is a test seam, not a production
contract. It runs the React webview under the Vite dev server (`pnpm dev`) in
Chromium and asserts UI integration flows; it never launches the packaged Tauri
app, a real sidecar, the user's filesystem or the network.

- **Mocked boundaries:** `e2e/support/` replaces only the webview boundary:
  Tauri IPC (dialog `open`/`save`, fs `readTextFile`/`writeTextFile`/`readFile`/
  `writeFile`/`mkdir`/`rename`/`remove`/`stat`/`exists`, window destroy/title,
  log, opener, the `support_info`/`log_dir` support commands and the
  `indigo_port` host command) and `/v2/*` HTTP route interception. Production
  code contains no test-only branches.
- **Fixture contract:** mocked `/v2/info`, `/v2/health`, `/v2/models`,
  `/v2/imago/uploads` and recognition responses use the documented shapes in §3
  and §4. Model and recognition states are deterministic fixtures: model
  missing, downloading, verifying, ready, verify-corrupt, recognition success,
  `below_threshold`, failure/503 and offline/timeout. Support fixtures provide a
  deterministic `support_info`/`log_dir` (log directory and base file names, no
  log contents), `/v2/info`/`/v2/health`/`/v2/models` snapshots and opener
  recording for the feedback URL; no fixture contains secrets, images,
  documents or raw document content. Automated tests never download models,
  contact Hugging Face or GitHub, upload diagnostics or run ONNX inference.
- **Drift rule:** when a contract in §3 or §6 changes, the affected e2e mock and
  fixture change in the same activity. The real boundary remains covered by the
  sidecar suite, packaging contract tests and the manual/packaged checks.
- **Scope split:** the file workflow, backstage, Models dialog, the support
  About view (diagnostics copy/save, log location/files, recent errors and the
  feedback prefilled URL) and the recognition states above are automated.
  Packaged-app checks (installer, first-run, real sidecar, real model
  download/verify/repair/recognition, uninstall) and one real-model smoke stay
  manual or gated; Windows and Linux VM validation is user-run with evidence in
  `docs/harness/manual-checklist.md`.

### 6.6 Support diagnostics, feedback and log privacy

The support surface (ADR 0018) is local-only and lives in the backstage
**About** pane. It never uploads automatically and never includes secrets,
images or document content.

#### 6.6.1 Host `support_info` command

`support_info` is an additive, read-only Tauri IPC command; `log_dir` remains
available. It resolves paths and lists metadata only, grants no new capability
or filesystem scope, and never reads or returns log contents.

```json
{
  "app_version": "0.1.8",
  "os": "Linux",
  "os_version": "6.x",
  "arch": "x86_64",
  "runtime": "Tauri v2",
  "log_dir": "/home/user/.local/share/dev.spalax.zuro/logs",
  "log_files": ["zuro.log"]
}
```

- `app_version`, `os`, `os_version`, `arch` and `runtime` are strings (`os`,
  `os_version`, `arch` and `runtime` are `null` when the host cannot resolve
  them); `log_dir` is a string or `null` when the app log directory cannot be
  resolved.
- `log_files` contains base names only, ordered newest first (mtime, then name);
  `[]` when the log directory is missing or empty. It never reads log contents.
- Unknown fields are additive; a consumer ignores them. OS/version/runtime
  fields are descriptive strings, not a new platform contract.

#### 6.6.2 Diagnostics summary JSON

The webview builds this summary in memory from `support_info`, `/v2/info`,
`/v2/health`, `/v2/models` and the recent-error buffer. Schema version 1 is
stable; additive fields are allowed, while removing/renaming a field or
changing the excluded-data rule is breaking and needs a new schema version and
ADR.

```json
{
  "schema_version": 1,
  "generated_at": "2026-12-21T12:34:56.000Z",
  "app": { "name": "Zuro", "version": "0.1.8" },
  "os": { "platform": "Linux", "version": "6.x", "arch": "x86_64" },
  "runtime": {
    "kind": "desktop",
    "label": "Desktop (Tauri)",
    "user_agent": "Mozilla/5.0 ...",
    "ketcher": "3.21.0",
    "react": "18.3.1"
  },
  "sidecar": {
    "port": 9321,
    "info": {
      "indigo_version": "1.49.0",
      "api_path": "http://127.0.0.1:9321/v2",
      "imago_versions": ["local-ocsr"]
    },
    "health": {
      "status": "ok",
      "version": "0.1.8",
      "pid": 1234,
      "port": 9321,
      "uptime_seconds": 42,
      "indigo_version": "1.49.0",
      "onnxruntime_version": "onnxruntime api 1.31.x (ort 2.0.0-rc.15)",
      "models": ["image-classifier@Iagea/d21f4cb"]
    }
  },
  "models": {
    "ready": true,
    "manifest_present": true,
    "catalog_version": 1,
    "installed_catalog_version": 1,
    "update_available": false,
    "installed_bytes": 323987190,
    "total_bytes": 323987190,
    "download": {
      "state": "idle",
      "downloaded_bytes": 0,
      "total_bytes": 323987190,
      "current_file": null,
      "error": null
    },
    "models": [
      {
        "key": "image-classifier",
        "id": "image-classifier@Iagea/d21f4cb",
        "version": "Iagea/d21f4cb",
        "installed": true,
        "missing": []
      }
    ]
  },
  "log": {
    "dir": "/home/user/.local/share/dev.spalax.zuro/logs",
    "files": ["zuro.log"]
  },
  "recent_errors": [
    {
      "timestamp": "2026-12-21T12:34:00.000Z",
      "source": "frontend",
      "level": "error",
      "message": "The chemistry server stopped unexpectedly. Restart the app."
    }
  ]
}
```

- Fields that cannot be read are `null` (or `[]` for list fields): top-level
  `os`, `sidecar.info`, `sidecar.health` and `models` are `null` when
  unavailable, string fields inside them are `null` when unknown, `log.dir` is
  `null` and `log.files` is `[]` when the host cannot resolve the directory.
  `runtime.kind` is `"desktop"` in Tauri and `"browser"` in the browser
  fallback.
- `sidecar.info` and `sidecar.health` carry only the documented fields shown
  above (the `/v2/info` and `/v2/health` bodies; unknown future fields are
  dropped). `models` carries the documented `/v2/models` status fields above
  (`download.current_file` stays catalog-relative).
- `recent_errors` is the in-app bounded buffer, newest first, capped at **20**
  entries. Each entry is `{ timestamp, source, level, message }`: ISO-8601 UTC
  timestamp, `source` in `frontend | host | sidecar` (`frontend` today, since
  host/sidecar errors are in the log files), `level` in `warn | error`, and a
  scrubbed message truncated to at most 500 characters. The buffer clears on
  reload.
- **Redaction and exclusions:** the summary must not contain secrets,
  credentials/tokens/passwords/cookies/authorization headers, API keys,
  environment-variable dumps, image bytes/base64/data URLs, uploaded files,
  `.ket`/Molfile/SMILES/InChI/SDF document content, tab titles/paths or
  recent-document lists. It contains log location and file names only, never
  raw log contents. Any object key matching
  `(?i)(secret|token|password|passwd|credential|authorization|cookie|api[-_]?key|session)`
  is replaced with `"[redacted]"` before serialization; string values that look
  like image data URLs or raw structures are likewise excluded/scrubbed. The
  summary builder reads only the whitelisted fields above plus the scrubbed
  error buffer.
- **Manual export only:** **Copy JSON** copies the pretty-printed JSON;
  **Save JSON** opens the existing save dialog with a `zuro-diagnostics.json`
  suggestion (browser fallback downloads it) and writes UTF-8 JSON. There is no
  automatic save, upload, telemetry or network request; the user attaches the
  file and logs manually.

#### 6.6.3 Feedback GitHub URL and flow

- The feedback form opens the system browser through the existing opener
  (`plugin-opener` `open_url`; outside Tauri a normal browser tab) at
  `https://github.com/spalax-dev/chemistry_draw/issues/new`.
- The URL carries exactly `title` and `body` as query parameters, in that
  order, built with `URLSearchParams` from the user-entered form text only:
  `<base>?title=<encoded>&body=<encoded>` (empty values become empty
  parameters). No other query parameters, fragment, logs, diagnostics JSON,
  attachments, images, document content or secrets are appended.
- The app sends no network request and has no feedback backend; the user
  reviews the prefilled GitHub page and submits it manually. The fixed
  `spalax-dev/chemistry_draw` repository URL is the existing external URL
  preserved by ADR 0016.

#### 6.6.4 Structured log events, location and rotation

- **Location and rotation unchanged:** the app log directory from Tauri/`support_info`,
  file `zuro.log`; Linux
  `~/.local/share/dev.spalax.zuro/logs/zuro.log`, Windows
  `%LOCALAPPDATA%\dev.spalax.zuro\logs\zuro.log`, other platforms per the OS
  app-log convention. `tauri-plugin-log` keeps the last **5** files at
  **2,000,000 bytes** each, plus stdout; the host forwards sidecar
  stdout/stderr line by line with ANSI stripped and the `indigo-server` target.
- **Line format:** existing source tags (`[zuro]`, `[frontend]`,
  `indigo-server`) and readable messages stay (for example
  `[frontend] session start`), and lifecycle, model-state and error lines append
  stable `event=<name>` plus `key=value` fields. Fields requiring whitespace are
  quoted/encoded; a line stays single-line.
- **Required event coverage:** at minimum
  - host/frontend/sidecar startup and shutdown (`app_start`, `session_start`,
    sidecar startup with `port` and `version`);
  - sidecar spawn/ready/exit and host panics (`sidecar_spawn`, `sidecar_ready`,
    `sidecar_exit` with code/signal, `panic` with file:line:column);
  - model state and model-store transitions (`model_state` with `state`,
    `ready`, `installed_bytes`, `total_bytes`; download start/complete/fail/
    cancel with the same counters and a scrubbed error);
  - recent warn/error events with `event=error`, a `component` (host, frontend,
    transport, recognition, ml or ffi) and a scrubbed `message`.
- **No sensitive content:** logs never include secrets/credentials/tokens/
  authorization headers/cookies/environment dumps, image bytes/base64/data
  URLs, or raw document content (`.ket`, Molfile, SMILES, InChI, SDF). The
  shared scrub helper in the host/sidecar/frontend logging paths redacts
  sensitive keys and truncates long messages to 500 characters; document
  paths/titles are avoided except where a path is required for an actionable
  file-system error.

## 7. Compatibility rules

- Additive changes are allowed: new optional fields, new endpoints, a new model
  key in the manifest.
- Removing or renaming a field, changing an error status, or changing a
  preprocessing pipeline is breaking: it needs an ADR, a docs update and the
  affected tests in the same activity.
- Consumers ignore unknown fields. The manifest loader ignores unknown top-level
  fields such as `catalog_version`; status parsers accept extra fields.
- A contract change updates this document **and** the detailed section in
  `docs/architecture.md`, plus the contract tests and manual checks.
- Ketcher compatibility is version-bound: a Ketcher upgrade must re-check the
  `imago/uploads` protocol, the option-store adapter, the toolbar hooks, the tab
  switching API (`getKet`/`setMolecule`/`changeEvent`), the template providers,
  the patch contract and the app-owned palette override (the Ultramar variables
  and the Ketcher teal-accent mappings in `src/ui/overrides.css`) before the
  dependency moves.
- The backstage/tab workflow is a 1.x UI contract. New UI must keep the real
  Models dialog reachable and must not expose two command surfaces for the same
  file action: the File menu owns New/Open/Import/Save/Save As/Export.
- Identity changes (name, bundle identifier, app-data path, storage keys, logo
  or palette) are breaking: they need an ADR, a migration path for existing
  user data and a `BREAKING CHANGE` marker in the release notes (ADR 0016).
  The Ketcher accent override lives in app CSS/variables only; never edit
  `node_modules/` or a vendored Ketcher bundle for the palette.

## 8. Ownership and review

- **Sidecar API and model contracts:** owned by the 1.x integration line; a
  change is reviewed against the webview consumer (`src/modelSetup.ts`,
  `src/App.tsx`) and the tests in `src-tauri/sidecar/src/tests/`.
- **Document and tab contract:** owned by the frontend; a change is reviewed
  against `src/document.ts`, `src/tabs.ts`, `src/tabStore.ts`,
  `src/saveRoute.ts`, `src/autosave.ts` and their Vitest suites.
- **Backstage and File menu contract:** owned by the frontend; a change is
  reviewed against `src/backstage.ts`, `src/fileMenu.ts`, `src/recent.ts`,
  `src/recentStructures.ts`, `src/ui/Backstage.tsx`, `src/ui/TabStrip.tsx`,
  `src/ui/FileMenu.tsx` and their Vitest suites, with the ML toolbar/Models
  entry still reachable.
- **Host process contract:** owned by the Tauri host; a change is reviewed
  against `src-tauri/src/lib.rs` and the packaged clean-install check.
- **Ketcher patch:** owned by whoever bumps Ketcher; each hunk cites its upstream
  origin and removal plan (`docs/planning/adr/0005-ketcher-parametrizeurl-patch.md`).
- **Product identity and design tokens:** owned by the Zuro identity contract
  (`docs/planning/adr/0016-zuro-identity-contract.md`); a change is reviewed
  against `src/ui/tokens.ts`, `src/ui/paletteCss.ts`, `src/ui/overrides.css`,
  the About sources, the legacy app-data migration and the recent-list
  fallback.
- **Support diagnostics, feedback and log privacy:** owned by the support
  contract (`docs/planning/adr/0018-privacy-safe-support-diagnostics.md`); a
  change is reviewed against `src/core/diagnostics.ts`, `src/core/feedback.ts`,
  `src/services/support.ts`, `src/services/logging.ts`,
  `src/ui/backstage/AboutSection.tsx`, `src/ui/backstage/SupportSection.tsx`,
  `src-tauri/src/support.rs`, the sidecar observability helper, their suites
  and the Playwright support fixtures. A change to the excluded-data or
  manual-attachment rule needs a new ADR/schema version.

## 9. Open questions

- The `413` plain-text body forces the UI to parse a JSON error and fall back to
  size copy. Whether to replace it with a JSON `413` (and how) is undecided; it
  would change a documented exception.
- The backstage **Models** rail entry and the 1.x Models toolbar dialog are the
  same capability. Which surface opens the real dialog (or whether the rail entry
  is kept at all) is settled by the ACT-05 App/toolbar integration; the rail must
  not ship the placeholder list or a mock counter in the meantime.
