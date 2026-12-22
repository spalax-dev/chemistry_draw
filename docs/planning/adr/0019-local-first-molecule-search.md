# 0019 — Local-first molecule search, PubChem proxy and canvas placement

- Trigger: contract
- Status: accepted
- Date: 2026-12-21
- Activity: ACT-01 (US-004, search-contract)
- Deciders: Repository owner
- Base line: `develop` (1.x)

## Context

Zuro can draw, open, import and recognize structures, and its Structure Library
already supplies templates for the Welcome start surface. A user who knows the
name of a molecule still has to draw it by hand, open a file or recognize an
image. US-004 adds one search box that finds a known molecule without leaving
the editor and places the chosen structure on the current canvas as editable
drawn content.

The approved decisions settle the product boundary:

- one own **Search** dialog opens from an editor toolbar button (not the File
  menu or backstage rail);
- a query searches the local Structure Library first by display name and
  aliases (case-insensitive free text and exact names), then the local
  recent + starred cache, and only when neither has a usable match falls back
  to PubChem with the same query;
- online queries go through **one Rust sidecar proxy endpoint** that centralises
  the fixed headers/user-agent, timeout, rate limit and response
  normalization; only the trimmed query string leaves the machine and only to
  PubChem;
- results are merged/deduplicated by canonical **InChIKey** when derivable
  through Indigo, with a deterministic `source:id` fallback;
- each result shows structure preview, name and source (plus normalized
  metadata from the contract) so it can be chosen;
- choosing a result **arms** it like a Structure Library template with
  pointer-following, click-to-place behaviour on the current canvas — no new
  tab or document — and the placed structure behaves like drawn content
  (select, move, edit, undo/redo);
- recent and starred online results are cached locally as bounded JSON in the
  app-data directory, with a **Clear** action, and the cache is checked before
  PubChem for repeat and offline use;
- slow, failing, rate-limited or offline sources never block the editor;
  timeouts and errors are reported in the search UI while local search keeps
  working;
- a **persistent privacy note** in the search UI states that only the query is
  sent to PubChem, plus a first-use notice; documents, images, logs and secrets
  are never sent.

This is a contract decision: it introduces an additive sidecar HTTP route, an
app-data JSON schema, a frontend result/identity contract and a placement
contract over the existing single Ketcher editor. The concrete shapes live in
`docs/planning/contracts.md` §3.7 and §5.1.

## Decision

### 1. Local-first search flow

- The Search dialog owns a single query input. A query is trimmed; an empty
  query clears results and causes no cache read, no sidecar request and no
  network call.
- **Stage 1 — local Structure Library.** Match the query against each library
  entry's display name and aliases, case-insensitively: an exact
  name/alias match or a free-text substring match. If at least one usable entry
  (matching entry with renderable KET) exists, show those results and do not
  read the cache or call PubChem.
- **Stage 2 — local cache.** Only when Stage 1 has no usable match, match the
  same query against the recent + starred cache entries (name, aliases and
  stored query aliases), with the same case-insensitive rules. If a usable
  cached online result exists, show it marked as cached and do not call
  PubChem. This is the repeat and offline path.
- **Stage 3 — online fallback.** Only when Stages 1 and 2 have no usable match,
  call the sidecar `POST /v2/search/pubchem` with `{ "query": "<trimmed>" }`.
  The frontend never calls PubChem directly.
- Stages are sequential and mutually exclusive on the happy path: the first
  stage with usable results wins. Results from every stage carry
  `source` (`library` or `pubchem`) and a `cached` flag so the UI can label
  local, cached and live online results. A source error never discards local
  results and never blocks the editor.
- Each result must carry a usable structure (`ket` for library entries or
  `smiles` for online results); a candidate without one is not a usable match.
  Results are capped at 10 per displayed stage.

### 2. Sidecar PubChem proxy endpoint

- Additive route: `POST /v2/search/pubchem` on the loopback sidecar.
- Request body is exactly `{ "query": "<string>" }`; `query` is required,
  trimmed and 1–256 characters. Nothing else is accepted or forwarded.
- The sidecar sends the trimmed query to PubChem's public PUG REST API over
  HTTPS with a fixed base host and fixed `User-Agent`/`Accept` headers, no
  cookies or credentials, and no redirects away from the PubChem host. Only the
  query text leaves the machine; documents, images, logs, canvas state and
  secrets are never sent.
- The proxy enforces a bounded **5 s total timeout** and an in-process rate
  limit (at most one upstream search in flight and a minimum 1 s interval
  between upstream starts). It returns at most **10** normalized results.
- Normalized result fields are `source` (`"pubchem"`), `id` (PubChem CID as a
  decimal string), `name`, `aliases`, `smiles`, `inchikey`, `identity`,
  `molecular_formula`, `molecular_weight` and `iupac_name`. Records without a
  non-empty SMILES are dropped; missing optional metadata becomes `null` (or
  `[]` for aliases). Results are deduplicated by identity within the response.
- Errors keep the `{ "error": "..." }` envelope and add `code` and
  `retry_after_seconds`: `400 invalid_query`, `429 rate_limited` (client
  cooldown or upstream 429, with a bounded retry hint) and
  `503 timeout | unavailable | upstream_error`. No matches is a normal
  `200 { "results": [] }`, not an error. Upstream bodies, URLs containing the
  query, and raw structures are never logged or echoed.

### 3. Identity and merge/dedupe

- Canonical identity is `inchikey:<UPPER-CASE InChIKey>` when an InChIKey is
  derivable through Indigo (the sidecar search identity helper derives or
  validates it; the frontend accepts the provided key).
- When no InChIKey is derivable, identity falls back to
  `<source>:<id>` (`library:<slug>`, `pubchem:<cid>`). The fallback is stable
  for cached results too because cache entries retain `source: "pubchem"` and
  their CID.
- Merging is deterministic and non-mutating: candidates are deduplicated by
  identity, keeping the first occurrence with precedence library > dated cache
  (starred before recent) > live PubChem, and filling missing metadata from
  later duplicates. Stable order is preserved.

### 4. Local search cache

- Path: `<appDataDir>/search-cache.json` (`<appDataDir>` is the
  `dev.spalax.zuro` app-data directory; no new capability or scope is needed).
- Schema version 1 contains `schema_version`, `updated_at`, `recent` (at most
  20 entries, newest first) and `starred` (at most 50 entries). Each entry is a
  normalized online result plus `cached_at`; its `aliases` include the trimmed
  query that retrieved it so a repeated offline query matches.
- A placed PubChem result is recorded in `recent` (deduplicated by identity).
  The user can star/unstar a PubChem or cached result in the result list;
  starred entries persist in `starred` and unstarring removes only from
  `starred`. `Clear` empties both lists and persists the empty schema version 1
  document.
- Writes are atomic (temporary file + rename), bounded by entry/string caps and
  non-fatal: a missing, malformed, oversized or unwritable cache degrades to an
  empty session cache without blocking the editor. A missing/corrupt file is
  never guessed. The cache stores only public molecule metadata, never query
  history beyond result aliases, documents, images or secrets. It is not
  migrated from the legacy identity and has no update migration beyond schema
  version 1.

### 5. Search UI and disclosure

- Entry point: one custom editor toolbar button with id `zuro:search` and
  label/title **Search**, beside the existing Save/New/Export/Models custom
  controls. It is not added to the File menu or the backstage rail. Opening the
  dialog cancels any armed template tool; closing it returns to the editor
  without saving, switching tabs or calling `setMolecule`.
- The dialog is the app's own in-app `Dialog` (`role="dialog"`, accessible name
  **Search molecules**) with the search input, results list, cache/star
  controls and disclosure. While it is open it counts as an app dialog, so
  document shortcuts are skipped and `Escape` closes it.
- Result cards show a structure preview (rendered through the existing Indigo
  render path, with a deterministic placeholder on preview failure), the
  result name and a source label (`Local library`, `PubChem`,
  `Cached PubChem`), plus normalized metadata when present (formula, molecular
  weight, IUPAC name). Online/cached cards expose a Star/Unstar action; the
  dialog exposes a **Clear cache** action.
- **Persistent disclosure:** always visible in the search UI, e.g. "Searches
  check the local library first. Only your query text is sent to PubChem when
  needed; documents, images, logs and secrets never leave this app."
- **First-use notice:** shown once per user on the first dialog open as a
  non-blocking inline notice with a Dismiss action; it never prevents typing,
  local search or closing. Seen state is stored in
  `localStorage["zuro.search.notice"]` (`"seen"`); storage failures degrade to
  an in-memory flag for the session.
- Errors, timeouts, rate limits and offline states appear as an in-dialog
  `role="alert"` banner with a retryable search input; they never open a native
  dialog and never block the editor. Timeout, rate-limited (with retry hint if
  any), offline/unavailable and upstream failure are distinguishable.

### 6. Placement contract

- Choosing a result closes the Search dialog and **arms** the result through
  Ketcher's `template` tool with the result's structure, exactly like selecting
  a Structure Library template: the structure follows the pointer and places on
  the next canvas click. Library results use their KET; online results convert
  their SMILES to a structure/KET through the existing Indigo convert path
  before arming.
- Placement targets the **current active tab/canvas only**: no new tab, no new
  document, no path change and no `setMolecule` document reload. The placed
  fragment behaves like drawn content — selection, moving, editing and
  undo/redo work, and the active tab becomes dirty through the normal editor
  change event.
- `Escape` or opening the backstage cancels an armed result tool without
  touching the document. A conversion/arming/placement failure is reported in
  the existing in-app error surface and leaves tabs, path and document state
  unchanged.

## Alternatives considered

| Alternative                                                        | Why not                                                                                                                                                                                   |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Call PubChem directly from the webview                             | Leaks query/headers/user-agent logic into the UI, spreads timeouts/rate limits and mixes cross-origin/CSP concerns; one sidecar proxy centralises privacy and failure normalization.      |
| Query PubChem in parallel with the local library                   | Sends a query even when a local hit exists, contradicts local-first/offline privacy and spins the network unnecessarily.                                                                  |
| Extend Ketcher's Structure Library dialog instead of an own dialog | The library is Ketcher's curated in-memory templates; it does not search PubChem, cache online results, show source/disclosure or merge identities.                                       |
| Open a chosen result in a new tab                                  | The approved action is placing on the current canvas as editable drawn content; opening a document would change the tab set, path and save semantics.                                     |
| Insert the result by replacing the canvas (`setMolecule`)          | Would replace the document and break the drawn-content/undo contract; the existing Structure Library pointer-following template arm is the right seam.                                    |
| Put Search in the File menu or backstage rail                      | The approved entry point is an editor toolbar button; the backstage is the start surface and the File menu owns document commands.                                                        |
| Store the cache in `localStorage`                                  | The cache can grow with structures and is app data rather than UI state; bounded app-data JSON keeps it reviewable, clearable and independent of the recent-documents key.                |
| Require a blocking first-use acknowledgement before any search     | Adds friction to local/offline work; a one-time non-blocking notice plus an always-visible persistent note gives the disclosure without blocking the editor.                              |
| Store raw PubChem payloads or unbounded recent history             | Unbounded and structural data increase size and privacy surface; normalized fields plus explicit recent/starred caps and Clear keep the cache small and predictable.                      |
| Skip identity merging and rely only on source + id                 | The same molecule can appear as a library template and a cached/online result; InChIKey derivation gives one canonical identity with a deterministic source:id fallback when unavailable. |

## Consequences

- **Positive:** users can find a known molecule locally and offline, fall back to
  PubChem only when needed, place it as editable structure without leaving the
  canvas, and understand the privacy boundary from the persistent note. The
  sidecar owns the network policy and normalized errors, keeping the editor
  non-blocking.
- **Negative:** the sidecar gains a PubChem HTTP client and identity helper to
  maintain; the frontend gains search orchestration, identity merging, a
  bounded app-data cache and a new dialog/toolbar control; tests add deterministic
  mocked HTTP/fixtures and Playwright flows. External PubChem availability and
  query semantics remain upstream-controlled.
- **Follow-up:** ACT-02 extends Playwright/Tauri mocks and fixtures for search
  results, errors, cache and placement; ACT-03 implements the sidecar
  `/v2/search/pubchem` proxy, timeout/rate-limit/error normalization and
  InChIKey identity helper; ACT-04 implements pure frontend search/index/merge/
  cache modules, adapters and tests; ACT-05 implements the toolbar Search
  button/dialog, disclosure, cache controls and click-to-arm placement with
  Playwright coverage.

## References

- `docs/planning/contracts.md` §1, §2, §3.7, §5.1, §6.5, §8 — search proxy,
  cache/disclosure/placement contract, fixture boundary and ownership.
- `docs/planning/architecture.md` §1–§6 — context, containers, layers, data,
  search flow and privacy/test boundaries.
- `docs/planning/structure.md` §1–§4 — planned sidecar search/identity modules,
  frontend search modules/services/UI and test homes.
- `docs/planning/sequences/molecule-search.puml` — local-first search, online
  fallback and placement flow.
- `docs/planning/c4/context.puml`, `container.puml`, `component.puml` —
  PubChem, search proxy and cache relationships.
- `docs/testing.md` §6.7 and `docs/harness/testing-notes.md` §4.6, §5.5 —
  deterministic sidecar HTTP tests, Vitest modules and Playwright flows.
- Related ADRs: 0016 (Zuro identity and app-data path), 0017 (Playwright mocked
  boundaries), 0018 (privacy-safe support diagnostics and structured logs).
