# 0020 — Tab naming from canvas content with local and online common names

- Trigger: contract
- Status: accepted
- Date: 2026-12-22
- Activity: ACT-01 (US-005, tab-naming-contract)
- Deciders: Repository owner
- Base line: `develop` (1.x)

## Context

Zuro can keep several `.ket` documents open as tabs over one Ketcher editor, but
a tab's visible name comes only from its saved or imported file context and
falls back to `Untitled`. A user drawing several unsaved canvases loses their
bearings: an unsaved tab with a drawn molecule still reads `Untitled`, and the
user has to save files just to tell tabs apart.

US-005 names every open tab from what is drawn on it, preferring a common name
a chemist recognises over an `Untitled` placeholder or a long systematic name.
The approved decisions settle the product boundary:

- an empty canvas reads `Untitled`;
- a saved `.ket` file's filename (or an imported file context) is a
  manual/file-context layer and wins over every automatic name; there is **no
  separate inline rename UI** in this story — the user renames by saving the
  file with the generated or another name through Save As;
- automatic names resolve from a fixed layer order: a small curated local
  common/INN name index, a cached/online PubChem common-name lookup, then a
  deterministic local descriptor built from Indigo data;
- the curated local index ships with the app as a small JSON index mapping
  canonical structure identity to common/INN names (common drugs and laboratory
  molecules), expanded incrementally;
- because bundled Indigo 1.49 exposes no InChIKey C ABI, canonical **SMILES** is
  the structure identity used for the local index, cache and sidecar/PubChem
  lookup; an InChIKey identity stays an upgrade path if Indigo later exposes
  derivation;
- the local descriptor is honest and deterministic: the molecular formula plus
  the disconnected-component count, for example `C9H8O4` or
  `3 structures · C8H10N4O2`;
- after the local layers, the app performs a debounced, cached PubChem
  common-name lookup through the Rust sidecar; the local descriptor appears
  immediately and is replaced if a common name is found, while failure,
  offline or rate limiting keeps the previous automatic name/local descriptor;
- all open tabs are named in the background, debounced and cached by structure
  identity, so drawing and saving never wait for naming;
- a tooltip shows which layer supplied the name (saved file, curated common
  name, cached or online common name, descriptor, or `Untitled`);
- Save As on an unsaved tab pre-fills a sanitized filename from the automatic
  name (the text stays editable); saving establishes the manual file-context
  name;
- the automatic choice is always the best candidate by fixed precedence; there
  is no candidate-cycling UI;
- only the structure identity (canonical SMILES) leaves the machine, never
  document content, images, file paths or secrets.

This is a contract decision: it adds an additive sidecar HTTP route, an
app-data JSON cache schema, a shipped curated index schema and a frontend
tab-naming/tooltip/Save As contract. The concrete shapes live in
`docs/planning/contracts.md` §3.8 and §5.2.

## Decision

### 1. Fixed naming layers and precedence

A tab's visible name is resolved by fixed precedence, first usable layer wins:

1. **File context / manual layer.** A tab with a saved or opened `.ket` path
   shows the file's base name (without `.ket`); an imported path-less tab keeps
   its source file base name. This layer wins over every automatic name. Saving
   a file (Save As or first Save) sets the path and therefore establishes this
   layer for that tab. There is no inline rename UI: the user renames by saving
   the file with the generated suggestion or another filename.
2. **Curated local common name.** An exact canonical structure identity match
   in the shipped local common-name index.
3. **Cached/online common name.** A cached PubChem common-name lookup result
   for the same identity, or the live online result once it arrives. A cached
   positive or no-match result is used before any new request; a live result
   upgrades a local descriptor when found.
4. **Local descriptor.** A deterministic descriptor from Indigo data:
   `<formula>` for one component, or `<n> structures · <formula>` for `n`
   disconnected components (for example `C9H8O4` or
   `3 structures · C8H10N4O2`).
5. **`Untitled`.** An empty canvas, or the fallback when no local structure
   layer is available and there is no previous automatic name.

The resolver always picks the first usable candidate by this order; it never
offers a candidate list or cycling UI. A file-context tab needs no structure
extraction or online lookup because its visible name is already fixed. The
existing dirty marker (`*` in the window title, a dot in the strip) and the
tab title behavior are otherwise unchanged; the resolved automatic name feeds
the tab label, `tabDisplayName` and the window title in place of the old
`Untitled` fallback.

### 2. Canonical structure identity and local descriptor

- **Structure identity** is `smiles:<canonical SMILES>`: the trimmed canonical
  SMILES of the whole current canvas content, produced through the local
  Indigo pipeline. The identity is the key for the curated index, the naming
  cache and the sidecar lookup request. Bundled Indigo 1.49 has no InChIKey C
  ABI, so the app never synthesizes a key; an `inchikey:<KEY>` identity remains
  an additive upgrade path if Indigo later exposes derivation.
- **Empty canvas** is the existing empty-KET check: no extraction, no cache
  read and no lookup; the name is `Untitled`.
- **Local descriptor:** the molecular formula is Indigo's gross formula for the
  canvas structure, and the disconnected-component count is the number of
  dot-separated components in the canonical SMILES. One component renders just
  the formula (`C9H8O4`); more than one renders
  `<n> structures · <formula>` with the base-10 count and a middle dot.
- **Local Indigo data:** the canonical SMILES, gross formula and component
  count come from the local sidecar's existing Indigo capability (no chemistry
  in the webview). When the local extraction cannot produce a usable result
  (for example the sidecar is unavailable) and no previous automatic name
  exists, the tab falls back to `Untitled`; it never invents chemistry.
- **Shipped curated index:** `src/core/commonNames.json` (schema version 1) is
  app-owned, read-only data bundled with the frontend, mapping exact
  `smiles:<canonical SMILES>` identities to one common/INN name each. Entries
  are unique by identity, non-empty and bounded; the index is expanded
  incrementally by adding entries, never written at runtime. Lookup is an exact
  identity match.
- **Identity privacy:** only the canonical SMILES structure identity is sent
  to the sidecar/PubChem name lookup. Document content (KET text), images,
  file paths, tab names, logs and secrets are never sent.

### 3. Sidecar PubChem common-name lookup route

- Additive route: `POST /v2/names/pubchem` on the loopback sidecar.
- Request body is exactly `{ "identity": "smiles:<canonical SMILES>" }`;
  `identity` is a required trimmed string carrying the `smiles:` prefix and a
  non-empty canonical SMILES within the documented length bound. Nothing else
  is accepted or forwarded. Invalid input is `400 invalid_identity`.
- The sidecar sends only the canonical SMILES identity to PubChem's public PUG
  REST API over HTTPS with a fixed base host, fixed `User-Agent: Zuro/<version>`
  and `Accept: application/json`, no cookies or credentials and no redirects
  away from the PubChem host. No document content, image, path, tab name or
  secret enters this path or its logs.
- The route enforces the same bounded network policy as the search proxy: a
  **5 s total timeout**, at most one upstream name lookup in flight per sidecar
  process and at least **1 s** between upstream starts. Local or upstream rate
  limiting answers `429 rate_limited` with a bounded `retry_after_seconds`
  hint; the window is in-memory and cleared on restart.
- **Normalization:** `200` returns
  `{ "identity": "<echoed identity>", "source": "pubchem", "name": "<common name>" }`.
  `name` is the single normalized common/INN name chosen from the PubChem
  record, or `null` when no match exists. No match is a normal `200` with
  `name: null`, not an error. The sidecar never invents chemistry.
- **Errors** keep the standard `{ "error": "..." }` envelope plus `code` and
  `retry_after_seconds`: `400 invalid_identity`, `429 rate_limited`,
  `503 timeout | unavailable | upstream_error`. Error messages never contain
  the identity/SMILES, upstream URL, raw upstream body or structure text.
- **Logging/privacy:** failures log one structured event without the identity,
  SMILES, upstream URL or raw body; successful lookups never log identities,
  names or structures.
- **Fixture contract:** e2e mocks and sidecar tests supply deterministic
  found/no-match and each error code; automated tests never contact PubChem or
  any real host.

### 4. App-data naming cache

- **Path:** `<appDataDir>/naming-cache.json` under the `dev.spalax.zuro`
  app-data directory; the existing `$APPDATA/**` scope covers it, so no new
  Tauri command, capability or scope is added.
- **Schema version 1** (`schema_version`, `updated_at`, `entries`): each entry
  stores `identity` (`smiles:<canonical SMILES>`), `name` (the common name
  string, or `null` for a completed no-match lookup) and ISO-8601 UTC
  `cached_at`. Entries are unique by identity, newest first, bounded in count
  and serialized size; identities, names and the file have documented caps.
- **Transitions:** a successful live lookup with a name stores/updates the
  positive entry; a completed live lookup with `name: null` stores a negative
  entry so repeat drawing does not query PubChem again. Timeout, offline,
  rate-limit and upstream errors are **never** cached as negative results, so a
  later retry can still succeed.
- Writes are atomic (temporary file then rename), bounded and non-fatal: a
  missing, malformed, wrong-schema, oversized or unwritable file degrades to an
  empty session cache without blocking the editor. It stores only public
  structure identity and common-name results, never documents, images, logs,
  paths or secrets, and is not migrated from the legacy identity.

### 5. Background naming, debounce and failure behavior

- Automatic naming follows the current canvas content after a fixed debounce
  (`TAB_NAMING_DEBOUNCE_MS = 500`), and **all open tabs** are named in the
  background from their committed `ket` state, not only the active tab. A
  change to a tab schedules only that tab; switching tabs, drawing and saving
  never wait for extraction, a lookup or a cache write.
- For a non-empty file-context-less tab the local phase resolves immediately
  after the debounce: extract identity and descriptor through local Indigo,
  check the curated index, then the naming cache. A curated hit wins; otherwise
  a cached positive name wins; otherwise the local descriptor is displayed
  immediately. Only when the identity has no cached entry (positive or
  negative) and no curated hit does the app enqueue the debounced sidecar
  lookup for that identity.
- Lookups are deduplicated in memory per structure identity so several tabs
  with the same structure share one pending lookup; results update every tab
  whose current identity matches.
- A live online name replaces a displayed local descriptor (or a missing
  automatic name) and is persisted to the cache. On failure, offline or rate
  limiting, the tab's current automatic name/local descriptor stays unchanged;
  the failure never clears the name back to `Untitled`, never blocks the
  editor and does not cache a negative entry. A subsequent content change or
  retry can attempt again.
- Automatic naming never changes a tab's `path`, document content, saved file
  or dirty flag, and never creates or removes tabs.

### 6. Tooltip layer, Save As suggestion and manual rename

- **Tooltip/layer:** the tab shows which layer supplied its visible name, at
  least on hover, with distinct labels for saved file context, curated local
  common name, cached common name, live online common name, local descriptor
  and `Untitled`. The same layer is exposed to assistive technology on the tab
  label/tooltip. There is no separate inline rename field or candidate
  switcher.
- **Save As suggestion:** for an unsaved tab (`path: null`), Save As (and the
  first Save that falls through to Save As) suggests a filename derived from
  the current automatic name (or `Untitled`): sanitize filesystem-invalid
  characters and trailing dots/spaces, collapse whitespace, fall back to
  `untitled` when empty, and suggest `<sanitized>.ket`. The native save dialog
  text stays editable; the document format remains `.ket`.
- **Saving establishes manual context:** choosing a path in the save dialog
  sets the tab's `path` (and base-name file context); from then on the file
  name wins over automatic naming for that tab, and no further automatic
  extraction/lookup is needed for its visible label. Editing the suggested text
  to another filename is the only rename mechanism in this story.
- **Offline/private:** local layers (curated index and descriptor) name tabs
  with no network; failure/offline never blocks drawing, saving, switching or
  closing, and no status bar or blocking dialog is introduced for naming.

## Alternatives considered

| Alternative                                                        | Why not                                                                                                                                                                                                            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Put an inline rename field on the tab                              | The approved story deliberately avoids a manual rename UI; saving through Save As with a suggested name is the rename path and keeps the file context authoritative.                                               |
| Derive InChIKey as the local identity                              | Bundled Indigo 1.49 exposes no InChIKey C ABI; canonical SMILES is the identity the existing local chemistry pipeline can supply, with an InChIKey upgrade path later.                                             |
| Generate systematic IUPAC names locally                            | Needs external name generators/runtimes not shipped; the story uses a small curated common/INN index, a cached/online PubChem common name and an honest formula/component descriptor instead.                      |
| Query PubChem for every tab immediately on each canvas change      | Blocks/forgets latency and rate limits, sends unnecessary identities while the user is still drawing and can hammer PubChem; debouncing, background scheduling, deduplication and caching keep drawing responsive. |
| Cache failed/offline lookups as "no name"                          | A transient network/rate-limit failure must stay retryable; only a completed `200 name: null` no-match is negative-cached.                                                                                         |
| Let the frontend call PubChem directly                             | Leaks network/header/timeout/rate-limit policy into the webview; the sidecar owns the single PubChem client and privacy-safe logging (same reason as search, ADR 0019).                                            |
| Send the KET document or file name to the sidecar/PubChem          | Only structure identity (canonical SMILES) may leave the machine; document content, images, paths and secrets stay local.                                                                                          |
| Show a cycle of candidate names or a picker                        | The approved behavior is one automatic best candidate by fixed precedence; cycling/pickers add UI and ambiguity not in this story.                                                                                 |
| Keep the local descriptor only until an online hit without caching | Re-drawing the same structure would repeat PubChem lookups; cache by structure identity also gives offline reuse of found names.                                                                                   |
| Make a saved filename only one candidate among automatic names     | The saved file name is the user's manual/file-context decision and must always win; automatic naming is only for tabs without file context.                                                                        |

## Consequences

- **Positive:** every open tab identifies what it holds, with common/INN names
  first, a deterministic honest descriptor offline and immediate feedback while
  drawing; tabs stay readable with several canvases open, saved filenames keep
  precedence, and Save As suggests a useful sanitized name without new rename
  UI. Only canonical SMILES leaves the machine, and naming never blocks the
  editor.
- **Negative:** the sidecar gains an additive PubChem name-lookup route with its
  own timeout/rate-limit/error/logging rules; the frontend gains pure naming/
  descriptor/cache/scheduler modules, a shipped curated index, a bounded
  app-data cache adapter, tab strip tooltip/accessible labels and Save As
  suggestion wiring; tests add deterministic mocked fixtures for found/no-match/
  errors/cache and Playwright naming flows. External PubChem availability and
  name quality stay upstream-controlled; a small curated index only covers the
  molecules it ships.
- **Follow-up:** ACT-02 extends Playwright/Tauri/sidecar mocks and fixtures for
  curated naming, identity/formula/component data, PubChem lookup success/
  empty/timeout/rate-limit/offline, naming cache persistence and tooltip/Save As
  flows; ACT-03 implements `POST /v2/names/pubchem` with canonical identity
  validation, timeout/rate-limit/error normalization and privacy-safe logs;
  ACT-04 implements the curated index, pure naming/cache/scheduler modules,
  local Indigo describe adapter, sidecar client/cache store and naming app hook
  with Vitest coverage; ACT-05 wires the tab strip tooltip/accessible labels and
  Save As filename suggestion with Playwright coverage.

## References

- `docs/planning/contracts.md` §1, §2, §3.8, §5.2, §6.5, §8 — name lookup
  proxy, naming layers/cache/index/tooltip/Save As contract, fixture boundary
  and ownership.
- `docs/planning/architecture.md` §1–§6 — context, containers, layers, data,
  tab naming flow, privacy and test boundaries.
- `docs/planning/structure.md` §1–§4 — curated index and planned sidecar naming
  modules, frontend naming modules/services/UI/test homes.
- `docs/planning/sequences/tab-naming.puml` — layer resolution, background
  lookup, cache and Save As suggestion flow.
- `docs/planning/c4/context.puml`, `container.puml`, `component.puml` — PubChem,
  naming lookup proxy and naming cache relationships.
- `docs/testing.md` §6.8 and `docs/harness/testing-notes.md` §4.7, §5.6 —
  deterministic sidecar lookup tests, Vitest naming modules and Playwright
  naming flows.
- Related ADRs: 0016 (Zuro identity and app-data path), 0017 (Playwright mocked
  boundaries), 0018 (privacy-safe support diagnostics and structured logs),
  0019 (local-first molecule search, PubChem proxy and identity patterns).
