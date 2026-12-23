# Contracts

> The promises between the parts of Zuro. If two components are built or changed
> independently, their contract lives here.
> [`docs/architecture.md`](../architecture.md) is the detailed reference; this
> document is the human-readable contract map.
>
> **Reconstructed from the code and the existing docs on 2026-11-21.** Updated
> for the US-01 port of the `main` 0.1.8 backstage/file workflow (ADR 0009) and
> for the US-002 Zuro identity contract (ADR 0016), for the US-001 Playwright
> test boundary (ADR 0017), for the US-003 privacy-safe support diagnostics,
> feedback and structured logging contract (ADR 0018), for the US-004
> local-first molecule search, PubChem proxy, cache and placement contract
> (ADR 0019), for the US-005 tab naming, curated common-name index, naming
> cache, tooltip and Save As suggestion contract (ADR 0020) and for the US-006
> responsive layout, touch, safe-area and viewport contract (ADR 0021); the
> sidecar and model contracts are unchanged apart from the identity migration,
> storage keys, the support command/log privacy rules and the additive
> `/v2/search/pubchem` and `/v2/names/pubchem` routes.
>
> Sources: `docs/architecture.md` §5 (backstage, tabs, documents), §6 (API
> surface), §7 (ONNX and models), §8–§9 (native libraries and packaging) and §10
> (observability); `main`'s `docs/architecture.md` §5 for the workflow contract
> it contributed; `docs/conventions.md` §8–§12; `docs/testing.md`;
> `src-tauri/sidecar/src/lib.rs` and `error.rs` for the routes and the error
> mapping. Where a document and the code disagree, the code wins for facts and
> the user wins for intent.

## 1. Contract inventory

| Contract                        | Producer                         | Consumer                                 | Transport                                                                       | Version             |
| ------------------------------- | -------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------- | ------------------- |
| Sidecar HTTP API                | `indigo-server`                  | Ketcher webview; support tooling         | HTTP/1.1 on `127.0.0.1:<port>`                                                  | `/v2`               |
| Model catalog and manifest      | Sidecar (compiled + generated)   | Sidecar registry; setup UI               | Embedded JSON + `<model root>/manifest.json`                                    | schema 1            |
| Ketcher job protocol            | Sidecar (shim)                   | Ketcher `RemoteStructService`            | HTTP POST + poll (`/v2/imago/uploads`)                                          | Ketcher 3.21        |
| Tauri IPC commands              | Tauri host                       | Ketcher webview                          | `invoke` over Tauri IPC                                                         | Tauri v2            |
| Host ↔ sidecar process          | Tauri host                       | `indigo-server`                          | Spawn, environment, stdout, stdin                                               | —                   |
| Sidecar ↔ Indigo                | `libindigo` / renderer           | `ffi/`                                   | C ABI                                                                           | Indigo platform pin |
| Sidecar ↔ ONNX Runtime          | ONNX Runtime 1.31.0              | `service/ml/` through `ort`              | Dynamic library load (`ORT_DYLIB_PATH`)                                         | `api-31`            |
| Model download                  | Hugging Face                     | Sidecar downloader                       | HTTPS GET with `Range`                                                          | pinned by catalog   |
| Document format                 | Ketcher                          | User, fs plugin, tabs                    | `.ket` (UTF-8 JSON), one per tab                                                | Ketcher-owned       |
| Tab workspace                   | Ketcher webview                  | User; File menu; backstage               | Tab strip + one mounted editor                                                  | 1.x                 |
| Recovery snapshots              | Ketcher webview                  | Next launch                              | `<appDataDir>/recovery/tabs/` files under `dev.spalax.zuro`                     | 1.x                 |
| Recent documents list           | Ketcher webview                  | File menu; backstage Open                | `localStorage["zuro.recent"]` JSON array                                        | —                   |
| App-data identity               | Tauri host + webview             | Next launch; model store                 | `<app_data>` for `dev.spalax.zuro`; legacy `dev.spalax.ChemistryDraw` migration | ADR 0016            |
| Playwright test boundary        | `e2e/support/` mocks             | Zuro webview under Vite dev              | Mocked Tauri IPC + intercepted `/v2/*` HTTP                                     | ADR 0017            |
| Support diagnostics summary     | Webview support snapshot builder | Backstage About support view; saved JSON | In-memory JSON (`schema_version: 1`), saved/copied manually                     | ADR 0018            |
| Feedback issue link             | Webview feedback URL builder     | System browser (GitHub)                  | HTTPS URL opened by the user; no app network or backend                         | ADR 0018            |
| Structured log events           | Host, sidecar and frontend       | Rotating log file; support flow          | Tagged `key=value` text lines in `<appDataDir>/logs/zuro.log`                   | ADR 0018            |
| Molecule search proxy           | `indigo-server`                  | Search dialog (webview)                  | `POST /v2/search/pubchem` on `127.0.0.1:<port>`                                 | ADR 0019            |
| Search result cache             | Webview cache adapter            | Search dialog; offline/repeat lookup     | `<appDataDir>/search-cache.json` (schema 1)                                     | ADR 0019            |
| Search dialog and placement     | Search UI + placement adapter    | User; active Ketcher editor              | Toolbar `zuro:search` dialog + Ketcher `template` tool                          | ADR 0019            |
| Common-name lookup proxy        | `indigo-server`                  | Tab naming client (webview)              | `POST /v2/names/pubchem` on `127.0.0.1:<port>`                                  | ADR 0020            |
| Shipped common-name index       | Frontend bundle (`src/core/`)    | Tab naming resolver                      | Read-only `src/core/commonNames.json` (schema 1)                                | ADR 0020            |
| Tab naming cache                | Webview cache adapter            | Tab naming resolver; offline/repeat use  | `<appDataDir>/naming-cache.json` (schema 1)                                     | ADR 0020            |
| Tab naming, tooltip and Save As | Naming resolver + tab UI         | User; tab strip; Save As dialog          | Layer labels/tooltip + sanitized `.ket` filename suggestion                     | ADR 0020            |
| Responsive layout and touch     | Webview shell + responsive CSS   | User; all chrome, dialogs and canvas     | CSS breakpoints, `(pointer: coarse)`, `env(safe-area-inset-*)`, viewport meta   | ADR 0021            |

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
  (`Failed to buffer the request body`), not JSON. The additive
  `POST /v2/search/pubchem` and `POST /v2/names/pubchem` routes keep the
  envelope and add `code` and `retry_after_seconds` fields; they may also
  answer `429` for their own rate limits (§3.7, §3.8). Existing routes and
  statuses are unchanged.
- **Idempotency:** `GET` routes are read-only. `POST /v2/models/download` is
  idempotent in the artifact sense; model operations and download runs are not
  otherwise retryable without a new request. `POST /v2/search/pubchem` and
  `POST /v2/names/pubchem` are read-only proxy lookups: they mutate no document
  or cache state and repeated requests may be rate-limited (§3.7, §3.8).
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
artifacts exist; otherwise `[]` and Ketcher disables its image-recognition
entry (Open dialog → **Open from image**). The capability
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
rendered entry point is Ketcher's native **Open** dialog → **Open from image**
(which opens **Import Structure from Image**), not a separate visible
**Recognize Molecule** toolbar control. The route name is Ketcher's; the
pipeline behind it is local.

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
- Failure messages and the `ErrorDialog` copy are a contract: the failure table
  in `docs/architecture.md` §7 (the recognition compatibility flow) lists every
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

### 3.7 Molecule search proxy (ADR 0019)

`POST /v2/search/pubchem` is the single sidecar route for online molecule name
search. It is additive: existing Indigo, filter, OCSR, model and compatibility
routes keep their shapes and failure modes. The sidecar owns the network
client, headers, timeout, rate limit and response normalization; the webview
never calls PubChem directly.

Request body (the only accepted field is `query`):

```json
{ "query": "aspirin" }
```

- `query` is a required string. It is trimmed before validation and use; it
  must be 1–256 Unicode characters. Empty, whitespace-only, non-string,
  missing or over-long input is `400` with the envelope below
  (`code: "invalid_query"`). Other fields in the request body are ignored and
  never forwarded.
- **Upstream:** the sidecar sends only the trimmed query text to PubChem's
  public PUG REST API over HTTPS at `https://pubchem.ncbi.nlm.nih.gov/rest/pug/`
  (name lookup then property lookup for the returned CIDs; at most one search
  logical operation per request), with a fixed `User-Agent: Zuro/<version>`
  and `Accept: application/json`, no cookies, no credentials and no redirects
  away from the PubChem host. Documents, images, logs, canvas state, tab
  names/paths and secrets are never sent.
- **Bounds:** **5 s total** timeout across the upstream exchange; **10**
  normalized results maximum; records without a non-empty SMILES are dropped.
  No PubChem match (or an upstream "no result" response) is
  `200 { "results": [] }`, not an error.
- **Rate limit:** at most one upstream search is in flight per sidecar process
  and at least **1 s** separates upstream starts. A request arriving while one
  is in flight or inside the cooldown answers `429` without making an upstream
  request, with `retry_after_seconds` rounded up to the remaining wait.
  An upstream `429` maps to `429` with `Retry-After` parsed in seconds
  (clamped to `0..60`, default `5` when missing/invalid). The window is
  in-memory; a sidecar restart clears it.
- **Normalization:** each result has exactly these fields (unknown future
  fields are additive; consumers ignore them):

```json
{
  "results": [
    {
      "source": "pubchem",
      "id": "2244",
      "name": "Aspirin",
      "aliases": ["acetylsalicylic acid"],
      "smiles": "CC(=O)Oc1ccccc1C(=O)O",
      "inchikey": "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      "identity": "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      "molecular_formula": "C9H8O4",
      "molecular_weight": 180.16,
      "iupac_name": "2-acetyloxybenzoic acid"
    }
  ]
}
```

- `source` is `"pubchem"`; `id` is the PubChem CID as a decimal string;
  `name` is the PubChem title, falling back to IUPAC name and then
  `PubChem CID <id>`; `smiles` is the isomeric SMILES when present, else
  canonical SMILES (required non-empty); `aliases` is a string array (may be
  `[]`) carrying source synonyms/IUPAC variations.
- `molecular_formula`, `molecular_weight` (number) and `iupac_name` are
  `null` when absent; `inchikey` is a 27-character InChIKey (or `null` when
  not derivable through Indigo). `identity` is
  `inchikey:<UPPER-CASE InChIKey>` when an InChIKey is derivable through
  Indigo, otherwise `pubchem:<id>`. The sidecar deduplicates response results
  by `identity`, keeping the first occurrence, and never invents chemistry.
- **Errors:** the standard `{ "error": "..." }` envelope gains two additive
  fields on this route: `code` and `retry_after_seconds` (non-negative integer
  or `null`). `error` is actionable, never contains the query, raw upstream
  body, complete upstream URL or structure text.

| Condition                                                 | HTTP | `code`           | `retry_after_seconds`        |
| --------------------------------------------------------- | ---- | ---------------- | ---------------------------- |
| Missing/empty/too-long/non-string `query`, malformed JSON | 400  | `invalid_query`  | `null`                       |
| Sidecar in-flight/cooldown limit or upstream HTTP 429     | 429  | `rate_limited`   | remaining wait / parsed hint |
| 5 s total upstream timeout                                | 503  | `timeout`        | `null`                       |
| Offline, DNS, connection refused, TLS or unreachable host | 503  | `unavailable`    | `null`                       |
| Upstream 5xx, malformed or unusable upstream body         | 503  | `upstream_error` | `null`                       |

- **Logging/privacy:** search failures log a structured event without the
  query, upstream URL or raw structure, with stable fields
  `event=search_failed`, `code=<code>` and `upstream_status=<status>`.
  Successful searches never log queries or result structures. No secrets,
  image bytes or document content enter the search path or logs.
- **Fixture contract:** e2e mocks and sidecar tests supply deterministic
  results and each normalized error code; automated tests never contact
  PubChem or any real host. A contract change to this route updates the mock
  fixture and tests in the same activity (§6.5).

### 3.8 Common-name lookup proxy (ADR 0020)

`POST /v2/names/pubchem` is the single sidecar route for the online PubChem
common-name lookup used by tab naming. It is additive: existing Indigo, filter,
OCSR, model, compatibility and search routes keep their shapes and failure
modes. The sidecar owns the network client, headers, timeout, rate limit and
response normalization; the webview never calls PubChem directly.

Request body (the only accepted field is `identity`):

```json
{ "identity": "smiles:CC(=O)Oc1ccccc1C(=O)O" }
```

- `identity` is a required string, trimmed before validation and use. It must
  start with the `smiles:` namespace prefix followed by a non-empty canonical
  SMILES string; it must be 1–4096 Unicode characters overall and must not
  contain whitespace/control characters outside the canonical SMILES alphabet.
  Missing, non-string, empty, malformed-prefix or over-long input is `400` with
  `code: "invalid_identity"`. Other fields in the request body are ignored and
  never forwarded.
- **Identity scope:** the canonical SMILES is the structure identity of the
  whole current canvas. Only this identity leaves the machine, and only through
  this sidecar route. Documents (`.ket` text), images, file paths, tab names,
  labels, logs and secrets are never sent; identities are never derived from
  file names.
- **Upstream:** the sidecar sends only the canonical SMILES part of the identity
  to PubChem's public PUG REST API over HTTPS at
  `https://pubchem.ncbi.nlm.nih.gov/rest/pug/` (structure identity/SMILES
  lookup; at most one logical lookup per request), with a fixed
  `User-Agent: Zuro/<version>` and `Accept: application/json`, no cookies, no
  credentials and no redirects away from the PubChem host.
- **Bounds and rate limit:** **5 s total** timeout across the upstream exchange;
  at most one upstream name lookup in flight per sidecar process and at least
  **1 s** between upstream starts. A request arriving while one is in flight or
  inside the cooldown answers `429` without making an upstream request, with
  `retry_after_seconds` rounded up to the remaining wait. An upstream `429`
  maps to `429` with `Retry-After` parsed in seconds (clamped to `0..60`,
  default `5` when missing/invalid). The window is in-memory; a sidecar restart
  clears it.
- **Normalization:** `200` returns exactly these fields (unknown future fields
  are additive; consumers ignore them):

```json
{
  "identity": "smiles:CC(=O)Oc1ccccc1C(=O)O",
  "source": "pubchem",
  "name": "Aspirin"
}
```

`identity` echoes the normalized request identity; `source` is `"pubchem"`;
`name` is the single normalized common/INN name chosen from the PubChem
record (a non-empty string bounded to 256 characters) or `null` when no
match exists. No match (including an upstream "no result" response) is a
normal `200` with `name: null`, not an error. The sidecar never invents
chemistry, returns no systematic-name fallback and does not return raw
upstream payloads.

- **Errors:** the standard `{ "error": "..." }` envelope gains the additive
  `code` and `retry_after_seconds` fields on this route (`retry_after_seconds`
  is a non-negative integer or `null`). `error` is actionable and never
  contains the identity/SMILES, raw upstream body, complete upstream URL or
  structure text.

| Condition                                                        | HTTP | `code`             | `retry_after_seconds`        |
| ---------------------------------------------------------------- | ---- | ------------------ | ---------------------------- |
| Missing/empty/malformed/too-long/non-string `identity`, bad JSON | 400  | `invalid_identity` | `null`                       |
| Sidecar in-flight/cooldown limit or upstream HTTP 429            | 429  | `rate_limited`     | remaining wait / parsed hint |
| 5 s total upstream timeout                                       | 503  | `timeout`          | `null`                       |
| Offline, DNS, connection refused, TLS or unreachable host        | 503  | `unavailable`      | `null`                       |
| Upstream 5xx, malformed or unusable upstream body                | 503  | `upstream_error`   | `null`                       |

- **Logging/privacy:** name-lookup failures log a structured event without the
  identity/SMILES, upstream URL or raw body, with stable fields
  `event=name_lookup_failed`, `code=<code>` and `upstream_status=<status>`.
  Successful lookups never log identities, canonical SMILES, names or
  structures. No secrets, image bytes, document content, file paths or tab
  names enter the naming path or logs.
- **Fixture contract:** e2e mocks and sidecar tests supply deterministic found
  and no-match results and each normalized error code; automated tests never
  contact PubChem or any real host. A contract change to this route updates the
  mock fixture and tests in the same activity (§6.5).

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
  without `.ket` (`benzene`), then imported/file-context `name`, then the
  resolved automatic name from §5.2 for a non-empty canvas, then `Untitled`,
  plus `*` while dirty (`benzene*`). The strip paints a dot instead of the
  asterisk and shows the naming layer on hover/tooltip (§5.2.5).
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

### 5.1 Molecule search, cache and canvas placement (ADR 0019)

The Search dialog is the one entry point for local-first molecule lookup and
placement. It is additive to the editor: it never creates or switches tabs,
never saves and never replaces the canvas content.

#### 5.1.1 Local-first stages and matching

- The query is trimmed; an empty query yields an empty result list and no
  cache read, no sidecar request and no network call.
- **Stage 1, local Structure Library:** match case-insensitively against each
  entry's display `name` and `aliases` (local library aliases come from the
  entry's display name/abbreviation and any declared alias). A match is an
  exact normalized name/alias or a free-text substring of one. Usable results
  carry a non-empty `ket`.
- **Stage 2, local cache:** only if Stage 1 has no usable match, match the same
  query case-insensitively against cached `name`, `aliases`, `iupac_name` and
  the stored query aliases. Usable results carry a non-empty `smiles`.
- **Stage 3, PubChem fallback:** only if Stage 2 has no usable match, call
  `POST /v2/search/pubchem` with `{ "query": "<trimmed>" }` (§3.7). The first
  stage with usable results is shown; the later stages are skipped. Local
  stages work with no network and with the sidecar unavailable.
- Normalized frontend result (fields match the wire/cache JSON to keep one
  schema; UI labels derive from `source` and `cached`):

```ts
type SearchSource = "library" | "pubchem";
type SearchCacheBucket = "recent" | "starred";

interface SearchResult {
  source: SearchSource;
  id: string;
  name: string;
  aliases: string[];
  smiles: string | null;
  ket: string | null;
  inchikey: string | null;
  identity: string;
  molecular_formula: string | null;
  molecular_weight: number | null;
  iupac_name: string | null;
  cached: boolean;
  cache_bucket: SearchCacheBucket | null;
  starred: boolean;
}
```

- **Identity and merge:** identity is `inchikey:<UPPER-CASE InChIKey>` when an
  InChIKey is derivable through Indigo, otherwise `<source>:<id>`
  (`library:<slug>`, `pubchem:<cid>`). Merging is deterministic and
  non-mutating: dedupe candidates by `identity`, keep the first occurrence
  with precedence `library` > cache `starred` > cache `recent` > live
  `pubchem`, fill missing metadata from later duplicates and preserve first
  occurrence order. Results are capped at **10** per displayed stage.

#### 5.1.2 Search cache file

- **Path:** `<appDataDir>/search-cache.json` under the `dev.spalax.zuro`
  app-data directory. No new Tauri command, capability or fs scope is needed
  (`$APPDATA/**` already covers it).
- **Schema version 1** (UTF-8, app-owned JSON):

```json
{
  "schema_version": 1,
  "updated_at": "2026-12-21T12:34:56.000Z",
  "recent": [
    {
      "source": "pubchem",
      "id": "2244",
      "name": "Aspirin",
      "aliases": ["acetylsalicylic acid", "aspirin"],
      "smiles": "CC(=O)Oc1ccccc1C(=O)O",
      "inchikey": "BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      "identity": "inchikey:BSYNRYMUTXBXSQ-UHFFFAOYSA-N",
      "molecular_formula": "C9H8O4",
      "molecular_weight": 180.16,
      "iupac_name": "2-acetyloxybenzoic acid",
      "cached_at": "2026-12-21T12:34:56.000Z"
    }
  ],
  "starred": []
}
```

- `recent` holds at most **20** entries and `starred` at most **50** entries;
  each entry is a normalized online result plus ISO-8601 UTC `cached_at`
  (no `ket`, `cached`, `cache_bucket` or `starred` fields are stored inside
  entries). Lists are newest/starred first, deduplicated by `identity`.
- `aliases` of a cached entry include the trimmed query that retrieved it so
  repeated offline queries match. Entries are capped (at most 8 aliases of
  256 chars each, 256-char name/alias, 4096-char SMILES, 512-char IUPAC
  name, 27-char InChIKey, 64-char formula); the whole serialized file stays
  at or below **524,288 bytes** and lists are trimmed oldest-first if
  needed.
- A placed PubChem result updates `recent` (moves/inserts to front, sets
  `cached_at`, trims to 20). Starring adds/updates `starred` (trims to 50);
  unstarring removes only from `starred`; recent placement records remain.
  **Clear** empties both lists and persists the empty schema version 1 file.
  Cache search merges recent + starred with starred precedence.
- Reads validate `schema_version: 1` and each field; a missing, malformed,
  oversized or unreadable file yields an empty cache (never guessed, never
  blocks). Writes are atomic (temporary file then rename) and failure is
  logged (scrubbed) and non-fatal, leaving an in-memory session cache. The
  cache is not migrated from legacy `dev.spalax.ChemistryDraw` data and
  contains no documents, images, logs or secrets.
- Bounds/constants are contract values:
  `SEARCH_QUERY_MAX_CHARS = 256`, `SEARCH_MAX_RESULTS = 10`,
  `SEARCH_CACHE_MAX_RECENT = 20`, `SEARCH_CACHE_MAX_STARRED = 50`,
  `SEARCH_CACHE_MAX_BYTES = 524288`.

#### 5.1.3 Dialog, toolbar entry and disclosure

- **Toolbar button:** one custom editor toolbar entry with id `zuro:search`,
  title/aria-label **Search**, beside the existing Save/New/Export/Models
  controls. It is not added to the File menu or the backstage rail. Opening
  the search dialog cancels any armed template tool first; closing it does
  not save, switch tabs or call `setMolecule`.
- **Dialog:** app-owned in-app `Dialog`, `role="dialog"` accessible name
  **Search molecules**, with a query input (accessible name **Search query**),
  a result list, **Clear cache**, close control and `Escape` handling. While
  open it counts as an app dialog: document shortcuts are skipped and the
  editor keeps its content. Empty query shows an empty state and no requests.
- **Result card:** structure preview (existing Indigo render path; deterministic
  placeholder on preview failure), result `name`, source label (**Local
  library** / **PubChem** / **Cached PubChem**), normalized metadata when
  present (molecular formula, molecular weight, IUPAC name), a choose/Place
  action, and for online/cached results a **Star**/**Unstar** control. Preview
  failure never removes a usable result.
- **Persistent disclosure:** always visible in the dialog: only the trimmed
  query text is sent to PubChem when no local match exists; documents, images,
  logs and secrets never leave the app. **First-use notice:** shown once in a
  non-blocking inline notice with a dismiss control on the first dialog open;
  seen state is stored in `localStorage["zuro.search.notice"] = "seen"` with
  an in-memory fallback when storage fails. It never blocks typing, local
  search or closing.
- **Errors:** timeout, rate-limited (show retry hint when present),
  unavailable/offline and upstream failure render as an in-dialog
  `role="alert"` banner; the input stays usable, local library search still
  works and no native dialog or modal block appears. The client aborts at
  **6000 ms** (`SEARCH_CLIENT_TIMEOUT_MS = 6000`) as a safety net beyond the
  sidecar's 5 s bound and maps the sidecar `code` to the banner. Search logs
  never include the query or resulting structures.

#### 5.1.4 Click-to-arm canvas placement

- Choosing a result closes the Search dialog and arms the result via
  Ketcher's `template` tool exactly like a Structure Library template
  selection: the structure follows the pointer and places on the next canvas
  click. Library results use their `ket`; online results convert `smiles` to a
  structure/KET through the existing Indigo convert route before arming.
- Placement targets the **current active tab/canvas only**: no new tab, no new
  document, no path change and no `setMolecule` document reload. The placed
  structure is editable drawn content: selection, move, edit and undo/redo
  work, and the active tab becomes dirty through the normal editor change
  event.
- `Escape` or opening the backstage cancels an armed result tool without
  changing the document. Conversion, arming or placement failure is reported
  through the existing in-app error surface and leaves tabs, paths, document
  content and undo history unchanged.

### 5.2 Tab naming layers, cache, tooltip and Save As (ADR 0020)

Tab naming is additive to the tab/document contract in §5 and to the search
contract in §5.1: it never changes a document's path/content/format, never
creates or removes tabs, never blocks drawing or saving and never sends
document content or file context off the machine.

#### 5.2.1 Naming layers and precedence

- A tab's visible name is resolved by fixed precedence, first usable layer
  wins; there is no candidate list or cycling UI:
  1. **File context / manual layer:** the base name of a saved/opened `.ket`
     `path` (without `.ket`), or the source file base name of an imported
     path-less tab (`name`). This layer wins over all automatic names.
  2. **Curated local common name:** exact structure-identity match in the
     shipped common-name index (§5.2.2).
  3. **Cached/online common name:** cached positive PubChem lookup result for
     the identity, or a live online result once found. A cached positive or
     no-match entry is checked before any new request; a live result replaces
     a displayed descriptor.
  4. **Local descriptor:** deterministic formula + disconnected-component
     count (§5.2.2), for example `C9H8O4` or `3 structures · C8H10N4O2`.
  5. **`Untitled`:** an empty canvas, or the fallback when no local structure
     layer is available and no previous automatic name exists.
- There is **no inline rename UI** in this story. A manual name is established
  by saving the file: Save As (or first Save) sets the tab's path and base-name
  file context, which then wins for that tab. A file-context tab needs no
  automatic extraction or lookup.
- The resolved name feeds the tab label, accessible name/tooltip, window title
  and document dialogs. The existing dirty marker behavior is unchanged (`*`
  in the window title, a dot in the strip). Automatic naming never changes
  `path`, `ket`, `dirty` or the saved file.
- Automatic naming is honest: it never invents chemistry, systematic IUPAC
  names, aliases or a common name that is not in the curated index/cache/
  upstream response.

#### 5.2.2 Structure identity, local descriptor and curated index

- **Canonical structure identity:** `smiles:<canonical SMILES>`, where
  `<canonical SMILES>` is the trimmed Indigo canonical SMILES
  (`chemical/x-daylight-smiles`) of the whole current canvas content, produced
  through the local sidecar's existing Indigo capability. The identity is the
  key for the curated index, the naming cache and the sidecar/PubChem lookup
  (§3.8). Bundled Indigo 1.49 exposes no InChIKey C ABI, so the app never
  synthesizes an InChIKey; `inchikey:<KEY>` remains an additive upgrade path
  if Indigo later exposes derivation.
- **Empty canvas:** the existing empty-KET check (whitespace, or a KET root
  with no nodes) yields `Untitled`, layer `untitled`, with no extraction, cache
  read or lookup.
- **Local descriptor grammar:** the molecular formula is Indigo's gross formula
  for the canvas structure. The disconnected-component count is the number of
  dot-separated components in the canonical SMILES. One component renders
  `<formula>` (for example `C9H8O4`); more than one renders
  `<n> structures · <formula>` with base-10 `n`, a middle dot and the formula
  (for example `3 structures · C8H10N4O2`). If extraction cannot produce a
  usable formula/identity (for example the sidecar is unavailable) and there is
  no previous automatic name, the tab falls back to `Untitled`.
- **Shipped curated index:** `src/core/commonNames.json` is read-only data
  bundled with the frontend (`schema_version: 1`) mapping exact
  `smiles:<canonical SMILES>` identities to one common/INN name each:

```json
{
  "schema_version": 1,
  "entries": [{ "identity": "smiles:CC(=O)Oc1ccccc1C(=O)O", "name": "Aspirin" }]
}
```

Each entry has a unique valid `smiles:` identity (at most 4096 characters)
and a non-empty common/INN name (at most 256 characters; trimmed). The index
is small (common drugs and laboratory molecules), shipped in the app, never
written at runtime, expanded incrementally by adding entries, and looked up
by exact identity match. Malformed shipped entries are ignored; the app never
guesses an entry.

- **Privacy:** only the canonical SMILES structure identity is sent to the
  sidecar/PubChem. KET/document content, images, file paths, tab names, labels,
  logs and secrets never leave the machine for naming.

#### 5.2.3 Naming cache file

- **Path:** `<appDataDir>/naming-cache.json` under the `dev.spalax.zuro`
  app-data directory. No new Tauri command, capability or fs scope is needed
  (`$APPDATA/**` already covers it; §6.2).
- **Schema version 1** (UTF-8, app-owned JSON):

```json
{
  "schema_version": 1,
  "updated_at": "2026-12-22T12:00:00.000Z",
  "entries": [
    {
      "identity": "smiles:CC(=O)Oc1ccccc1C(=O)O",
      "name": "Aspirin",
      "cached_at": "2026-12-22T12:00:00.000Z"
    }
  ]
}
```

- `entries` is newest-first, unique by `identity`, capped at **200** entries;
  each entry stores `identity` (valid `smiles:` identity, ≤4096 characters),
  `name` (a non-empty common name ≤256 characters, or `null` for a completed
  no-match lookup) and ISO-8601 UTC `cached_at`. The whole serialized file
  stays at or below **262,144 bytes**; oldest entries are evicted if needed.
- A live `200` lookup with a non-null `name` stores/updates the positive entry;
  a live `200` with `name: null` stores/updates the negative entry so repeat
  drawing/offline use does not re-query. Timeout, offline, rate-limit and
  upstream errors are never cached as negative entries, leaving retry possible.
- Reads validate `schema_version: 1` and each field; a missing, malformed,
  wrong-schema, oversized or unreadable file degrades to an empty cache
  (never guessed, never blocks). Writes are atomic (temporary file then rename)
  and failure is logged (scrubbed) and non-fatal, leaving an in-memory session
  cache. The cache stores no documents, images, logs, paths, tab names or
  secrets and is not migrated from legacy `dev.spalax.ChemistryDraw` data.
- Bounds/constants are contract values:
  `TAB_NAMING_DEBOUNCE_MS = 500`,
  `TAB_NAMING_CACHE_FILE_NAME = "naming-cache.json"`,
  `TAB_NAMING_CACHE_SCHEMA_VERSION = 1`,
  `TAB_NAMING_CACHE_MAX_ENTRIES = 200`,
  `TAB_NAMING_CACHE_MAX_BYTES = 262144`,
  `TAB_NAMING_IDENTITY_MAX_CHARS = 4096`,
  `TAB_NAMING_NAME_MAX_CHARS = 256`.

#### 5.2.4 Background naming, debounce and failure behavior

- All open tabs are named in the background from their committed `ket` state,
  not only the active tab. A content change or tab creation/restore schedules
  that tab's naming after **500 ms** (`TAB_NAMING_DEBOUNCE_MS`); switching
  tabs, drawing, saving, switching and closing never wait for extraction,
  lookup or cache I/O and are never blocked by naming errors.
- Local phase after the debounce: derive identity and descriptor through the
  local Indigo capability, check the curated index and then the naming cache.
  Curated hit wins; else cached positive name wins; else the local descriptor
  is displayed immediately. Only when there is no curated hit and no cached
  entry (positive or negative) does the app enqueue the sidecar lookup for that
  identity.
- The online lookup is deduplicated in memory per structure identity: tabs with
  the same current identity share one pending request, and a result updates
  every tab whose current identity matches it. A live common name replaces the
  displayed descriptor and updates the cache (§5.2.3).
- On failure, timeout, offline or rate-limit, the tab's current automatic
  name/local descriptor stays; the failure never clears the name back to
  `Untitled`, never blocks the editor and never caches a negative entry.
  Failed lookups are not retried in a tight loop; a later content change,
  debounce cycle or explicit retry path can attempt again.
- Automatic naming never modifies a tab's `path`, `ket`, `dirty`, saved file,
  tab order or active id.

#### 5.2.5 Tooltip layer and Save As filename interaction

- **Tooltip/layer:** every tab exposes which layer supplied its visible name,
  at least on hover, with distinct labels for saved file context, curated local
  common name, cached common name, live online common name, local descriptor
  and `Untitled`. The same layer text is available to assistive technology on
  the tab; it is not a rename affordance and adds no candidate picker.
- **Save As suggestion:** for a tab with `path: null`, Save As (and the first
  Save that falls through to Save As) suggests a `.ket` filename derived from
  the current automatic name (or `Untitled`): sanitize filesystem-invalid
  characters (`< > : " / \ | ? *`, control characters) and trailing dots/spaces,
  collapse whitespace, fall back to `untitled` when empty, and append `.ket`.
  The native save dialog's filename remains editable; the document format
  stays `.ket` and the suggestion is not a committed name.
- **Saving establishes manual context:** choosing a path commits the tab's
  path and base-name file context, so the saved filename wins over automatic
  naming for that tab and no further automatic extraction/lookup is needed for
  its visible label. Editing the suggested filename to another name is the
  rename mechanism; there is no inline rename UI.
- **Offline/private:** curated and descriptor layers name tabs with no network;
  failures leave the previous automatic name/descriptor and never introduce a
  blocking dialog or status bar for naming.

### 5.3 Responsive layout, touch and viewport contract (ADR 0021)

Responsive layout is additive to the shell and document contracts in §5–§5.2:
it changes only how the single mounted editor, backstage, tab strip, dialogs
and app chrome are laid out for the available viewport. It never creates a
second editor or window, never changes document content, paths, tabs, dirty
flags or undo history, and never adds a sidecar route or host command.

#### 5.3.1 Breakpoints and reference viewports

Layout is classified by the layout viewport width in CSS pixels, not by device
name or user-agent:

| Tier      | Width range      | Layout behavior                                       |
| --------- | ---------------- | ----------------------------------------------------- |
| `compact` | `< 600px`        | single-column, single-pane dense reflow and touch UI  |
| `medium`  | `600px – 1023px` | narrow reflow without the compact single-column stack |
| `desktop` | `>= 1024px`      | the existing desktop shell (`wide` refines above it)  |
| `wide`    | `>= 1440px`      | desktop shell with additional width                   |

The six reference viewports are contract values: `360×640` (phone portrait,
compact), `640×360` (phone landscape, medium), `768×1024` (tablet, medium),
`900×600` (narrow desktop, medium), `1280×800` (default desktop, desktop) and
`1920×1080` (wide desktop, wide). A resize or orientation change re-evaluates
the layout from the current width/height; it never remounts the Ketcher editor,
calls `setMolecule`, or drops tab, dirty, undo or dialog/input state.

#### 5.3.2 Window minimum and desktop baseline

- `src-tauri/tauri.conf.json` keeps the default window `width: 1280`,
  `height: 800` and sets `minWidth: 360`, `minHeight: 480` (lowered from
  `900×600`).
- Desktop `1280×800` layout, drawing behavior, pointer density and performance
  stay unchanged; the desktop window still opens at `1280×800`. The browser
  fallback follows the same responsive CSS.
- Layout state is derived from the viewport and pointer media queries; no
  layout preference, capability, scope, Tauri command or persisted data is
  added.

#### 5.3.3 Dense affordance reflow

Below the desktop breakpoint (`< 1024px`, compact and medium), and in short
viewports where a surface would otherwise clip:

- **Backstage:** collapses to a single pane with a compact selectable section
  nav. All four sections (Welcome, Open, Models, About) stay reachable, Welcome
  remains the default, Models still opens the real `ModelSetupDialog` above the
  overlay, About/support is unchanged, and **Back to editor**, `Escape` and the
  dialog focus trap are preserved. Desktop/wide keep the rail + pane.
- **Tab strip:** scrolls horizontally with compact labels, never wraps into
  rows that eat canvas area and never clips the active tab. File and home
  controls stay reachable, every open tab remains reachable, the active tab is
  brought into view, and dirty-dot and naming-layer tooltip/accessible label
  behavior is unchanged. Desktop keeps the current strip.
- **Template grid:** loses columns as width narrows (desktop/wide keep the
  current count, medium reduces it, compact collapses to one column) with no
  nested horizontal scrolling and every card reachable.
- **Recent structures table:** becomes stacked rows/cards below the desktop
  breakpoint, keeping every value (thumbnail, name, format, size, date,
  validation status) and action (Open/Remove) reachable without horizontal
  table scrolling. Desktop keeps the table.
- **Dialogs, including Models (and Search, errors/notices):** at compact/medium
  widths and whenever the panel would clip in a short viewport, they go
  near-full-screen inside the safe area with a scrollable body and sticky
  header/actions. All actions stay reachable and focusable; `role="dialog"`,
  accessible name, focus trap and `Escape` semantics are unchanged. The desktop
  `1280×800` panel and existing `900×600` fit stay usable.
- **App controls:** the custom toolbar and command controls wrap or scroll
  without hiding commands; Save, New, Export, Models and Search stay reachable
  at every reference viewport. No reference viewport requires page-level
  horizontal scrolling.

#### 5.3.4 Ketcher toolbar and canvas boundary

- Ketcher 3.21's own responsive toolbar/wrapping is the first mechanism. No
  own/forked compact toolbar is built and no Ketcher patch is added for
  responsiveness.
- App-level CSS overrides live only in app-owned CSS (`src/ui/`), are minimal
  and documented, and are allowed only where Ketcher's toolbar clips, overflows
  or eats the canvas. Every tool stays reachable (wrapping/scrolling, never
  hidden or removed), the canvas keeps a usable drawing area at all reference
  viewports, and app chrome never covers toolbar or canvas.
- Overrides stay subject to the version-bound Ketcher upgrade check in §7.

#### 5.3.5 Touch, pointer and input behavior

- Layout adapts by viewport size; density adapts independently by pointer type.
- Under `(pointer: coarse)`, interactive targets are at least **`44×44` CSS
  pixels** (custom toolbar controls, tabs, backstage nav/cards/table actions,
  dialog and Models buttons/fields, search controls, menu items), touch
  scrolling is enabled for tab strip and dialog bodies, and mobile input
  behavior applies (for example `>=16px` input text to avoid zoom). Hover-only
  affordances such as the naming tooltip remain available through
  focus/tap/accessible label; no action is hover-only.
- Under `pointer: fine` the current desktop density and mouse behavior are
  preserved. No interaction-mode setting or switch is added; hybrid devices
  follow the size and pointer media queries independently.

#### 5.3.6 Safe areas, viewport meta and on-screen keyboard

- `index.html` uses the mobile viewport meta
  `width=device-width, initial-scale=1.0, viewport-fit=cover` (ACT-03).
- The app shell, backstage, tab strip, toolbar, near-full-screen dialogs and
  sticky actions respect `env(safe-area-inset-top)`, `env(safe-area-inset-right)`,
  `env(safe-area-inset-bottom)` and `env(safe-area-inset-left)` in portrait and
  landscape so notches/cutouts/home indicators never cover controls; desktop
  insets are zero and change nothing.
- An on-screen keyboard must not cover the focused field: shell/dialog height
  follows the visual viewport (`visualViewport` resize/scroll tracking and
  dynamic viewport units rather than a fixed `100vh`), focusing an
  input/textarea/select/contenteditable scrolls it into the visible area above
  the keyboard, dialog bodies remain scrollable and sticky actions stay
  reachable. No fixed pixel height clips the focused field.

#### 5.3.7 Orientation

Portrait and landscape phone orientations are both supported. Rotation is a
normal viewport resize: width selects the tier (`360×640` compact, `640×360`
medium), safe-area insets are re-applied, and document, tabs, dirty state, undo
history and open dialog/input state are preserved. No orientation lock is
added.

#### 5.3.8 Verification contract

- **Playwright viewport matrix (§6.5):** the six reference viewports with
  deterministic viewport, orientation and coarse-pointer/touch emulation;
  asserts no page horizontal overflow or clipped controls, visible/reachable
  controls, backstage/tab strip/template grid/recent table/dialog and Models
  reflow, usable canvas with reachable tools, coarse-pointer targets of at
  least `44px`, and viewport/safe-area contracts. Existing `1280×800` coverage
  stays green.
- **Targeted unit/CSS contract tests:** real-file source/CSS contracts pin the
  breakpoint values, Tauri `minWidth: 360`/`minHeight: 480` with the
  `1280×800` default, `viewport-fit=cover`, the reflow rules, `44px`
  coarse-pointer targets, `env(safe-area-inset-*)`, visualViewport/focus
  keyboard handling and the Ketcher override boundary (no own compact
  toolbar/patch, all tools reachable).
- **Manual checklist entries:** real-device/WebView checks for phone
  portrait/landscape, tablet, the `360×480` narrow desktop minimum, wide
  desktop, touch targets, notches/safe areas, the real on-screen keyboard not
  covering the focused field, and unchanged desktop `1280×800` drawing and
  performance. Verification is not only by eye; screenshots are never the sole
  evidence.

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

| Scope         | Grants                                   | Why                                                                                                                                                                      |
| ------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `$APPDATA/**` | the `dev.spalax.zuro` app-data directory | Per-tab snapshots (`recovery/tabs/`), previews, the search cache and the naming cache are written without a dialog; legacy migration runs in the host before the webview |
| `$HOME/**`    | the user's home directory recursively    | A document reopened in a later session, or restored from a snapshot, is saved without a dialog                                                                           |
| runtime       | one picked file/directory                | Dialog `open`/`save` grants that path for the session                                                                                                                    |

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
  documents or raw document content. Search fixtures cover
  `POST /v2/search/pubchem` normalized results, empty results, timeout,
  rate-limit (`429` with `retry_after_seconds`), upstream error and
  offline/abort, plus the mocked app-data cache file; search responses carry
  only normalized public molecule fields and error codes, and the mocked Tauri
  fs boundary records cache reads/writes. Tab-naming fixtures cover curated
  common-name identities, canonical SMILES/formula/component data,
  `POST /v2/names/pubchem` found/no-match/timeout/rate-limit/upstream-error/
  offline responses, the mocked `<appDataDir>/naming-cache.json` file and the
  tab tooltip/Save As suggestion flow; naming fixtures carry only structure
  identity/name/error-code fields and never documents, images, paths, logs or
  secrets. Responsive-layout coverage runs the same mocked boundary at the six
  reference viewports of §5.3.1 with deterministic viewport size, orientation
  and coarse-pointer/touch emulation; its fixtures/projects add no real device,
  OS keyboard or host dependency, and existing `1280×800` projects stay in the
  matrix. Automated tests never download models, contact Hugging Face, PubChem
  or GitHub, upload diagnostics or run ONNX inference.
- **Drift rule:** when a contract in §3 or §6 changes, the affected e2e mock and
  fixture change in the same activity. The real boundary remains covered by the
  sidecar suite, packaging contract tests and the manual/packaged checks.
- **Scope split:** the file workflow, backstage, Models dialog, the support
  About view (diagnostics copy/save, log location/files, recent errors and the
  feedback prefilled URL), the search toolbar/dialog (local-first, cached
  offline, online fallback, disclosure, cache controls, errors and
  click-to-arm placement), tab naming (layers, tooltip, background naming,
  cache and Save As suggestion), the responsive layout viewport matrix
  (breakpoints, reflow, coarse-pointer targets and canvas at the reference
  viewports) and the recognition states above are automated. Packaged-app
  checks (installer, first-run, real sidecar, real model
  download/verify/repair/recognition, uninstall, real soft keyboard, notch/safe
  areas and the OS minimum window on a device) and one real-model smoke stay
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
- Tab naming, tooltip and Save As suggestion (ADR 0020) are additive UI
  contracts: automatic names never change a tab's path, document content,
  saved file or dirty flag; saved-file/manual context always wins; no inline
  rename UI or candidate cycling is added. Changing the layer precedence,
  identity scheme, cache schema/bounds/negative-caching rule, tooltip layer
  meaning or Save As sanitizer rule needs a new ADR or schema version.
- Responsive layout, touch and viewport behavior (ADR 0021) is an additive
  shell contract: width breakpoints (`<600` compact, `600–1023` medium,
  `>=1024` desktop, `>=1440` wide), the six reference viewports, the
  `360×480` Tauri minimum with the `1280×800` default, the reflow rules,
  `44px` coarse-pointer targets, `env(safe-area-inset-*)`/`viewport-fit=cover`,
  visualViewport/focus keyboard handling and the Ketcher override boundary are
  contract values. Changing a breakpoint, the window minimum, touch target
  size, safe-area/keyboard rule, reflow contract or the no-fork Ketcher toolbar
  boundary needs an ADR and docs update; responsive work must keep desktop
  `1280×800` behavior/performance unchanged and never hide a tool on narrow
  viewports.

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
- **Molecule search, cache and placement (ADR 0019):** owned by the search
  contract; a change is reviewed against the sidecar
  `transport/search.rs`/`service/search*.rs` and `tests/search.rs`, the pure
  `src/core/search*.ts` modules and their Vitest suites,
  `src/services/search*.ts`/`src/services/ketcherOptions.ts`, the search UI/
  controller (`src/ui/SearchDialog.tsx`, `src/controllers/searchController.ts`,
  `src/app` wiring), the cache schema in `<appDataDir>/search-cache.json`, the
  `e2e/support/` search fixtures and `e2e/search.spec.ts`. Changing a field,
  error code, cache schema/limits, disclosure text rule, identity precedence
  or the no-new-tab placement contract needs a new ADR or schema version.
- **Tab naming, tooltip and Save As suggestion (ADR 0020):** owned by the tab
  naming contract; a change is reviewed against the sidecar
  `transport/names.rs`/`service/names.rs` and `tests/names.rs`, the shipped
  curated index `src/core/commonNames.json`, the pure
  `src/core/tabNaming.ts`/`namingCache.ts`/`namingScheduler.ts` modules and
  their Vitest suites, `src/services/namingClient.ts`,
  `src/services/namingCacheStore.ts` and `src/services/namingDescribe.ts`, the
  tab strip/window title/Save As UI and app wiring, the cache schema in
  `<appDataDir>/naming-cache.json`, the `e2e/support/` naming fixtures and
  `e2e/tab-naming.spec.ts`. Changing layer precedence, identity scheme,
  descriptor grammar, curated index/cache schema or bounds, negative-caching
  rule, tooltip layer meaning or Save As sanitizer rule needs a new ADR or
  schema version.
- **Responsive layout, touch and viewport matrix (ADR 0021):** owned by the
  responsive shell contract; a change is reviewed against the responsive
  breakpoint tokens/CSS and shell/backstage/tab strip/dialog/Models/template
  grid/recent table reflow in `src/ui/` and `src/app/`, the `index.html`
  viewport meta, `src-tauri/tauri.conf.json` default/minimum window, the
  coarse-pointer/safe-area/keyboard-focus handling, the app-CSS Ketcher
  overrides, the Vitest/CSS contract tests, the `playwright.config.ts`/
  `e2e/support/` viewport matrix projects and policy tests, the
  `e2e/responsive.spec.ts` matrix and the manual checklist entries. Changing a
  breakpoint, minimum window, touch target minimum, safe-area/keyboard rule,
  reflow rule or Ketcher override boundary needs a new ADR.

## 9. Open questions

- The `413` plain-text body forces the UI to parse a JSON error and fall back to
  size copy. Whether to replace it with a JSON `413` (and how) is undecided; it
  would change a documented exception.
- The backstage **Models** rail entry and the 1.x Models toolbar dialog are the
  same capability. Which surface opens the real dialog (or whether the rail entry
  is kept at all) is settled by the ACT-05 App/toolbar integration; the rail must
  not ship the placeholder list or a mock counter in the meantime.
