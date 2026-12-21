# 0016 — Adopt the Zuro identity contract

- Trigger: deviation
- Status: accepted
- Date: 2026-12-21
- Activity: ACT-01 (US-002, identity-contract)
- Deciders: Repository owner
- Base line: `develop` (1.x)

## Context

The 1.x line still ships the provisional Chemistry Draw packaging: the name
Chemistry Draw, the bundle identifier `dev.spalax.ChemistryDraw`, a generic app
icon and Ketcher's default teal accent. The US-002 rebrand is the final
pre-launch step that replaces that provisional identity. The approved decisions
settle the product name, bundle identifier, logo, palette and the consequence of
moving the app-data path.

The app already stores per-tab recovery snapshots, the model store and the
recent-documents key under the provisional identity. Renaming the identifier
without a migration would make existing tabs and the downloaded model cache look
lost and would drop recent documents. The change therefore deviates from two
earlier foundation assumptions:

- the provisional identity recorded as an open question in `overview.md` and
  `stack.md` is replaced now, while the functional product stays as delivered;
- `stack.md`'s "no migration tool" stance gains one narrow, non-destructive
  first-run copy of the legacy app-data.

The rebrand is a breaking change for users: the bundle identifier, app-data
path, recent-documents key, logo and accent palette all change.

## Decision

The final product identity is **Zuro**, shipped under the bundle identifier
`dev.spalax.zuro` with the Trazo logo and the Ultramar design tokens.

### 1. Name and identity sources

- The product name is **Zuro** in every visible and packaging surface: the
  window title, `package.json` name, `index.html` title, Tauri
  `productName`/long description, installer and desktop-entry metadata, logs
  and the About section.
- The bundle identifier is **`dev.spalax.zuro`**; it replaces
  `dev.spalax.ChemistryDraw` everywhere Tauri and the packaging scripts read
  it. Internal app command/button ids move from `chemistry-draw:<command>` to
  `zuro:<command>`.
- The About section reads its existing sources (`package.json`, `/v2/info`) and
  shows Zuro, Ketcher, Indigo and the model provenance; it keeps the license
  and attribution links.
- The legacy strings `Chemistry Draw`, `chemistry-draw` and
  `dev.spalax.ChemistryDraw` remain only as migration inputs, historical ADR
  text and external URLs named in §6.

### 2. App-data path and first-run migration

- App data lives under the per-user OS app-data directory for the new
  identifier: Linux `$XDG_DATA_HOME/dev.spalax.zuro` (default
  `~/.local/share/dev.spalax.zuro`), Windows `%APPDATA%\dev.spalax.zuro` and
  macOS `~/Library/Application Support/dev.spalax.zuro`. The release host
  passes `<app_data>/models` as `CHEMISTRY_MODELS_DIR`.
- Before model-root resolution on first run, the Tauri host performs a
  **non-destructive, idempotent migration** from the legacy
  `dev.spalax.ChemistryDraw` directory into the new one:
  - copy the per-tab recovery snapshots under `recovery/tabs/` (`index.json`,
    each tab's metadata `.json` and `.ket`);
  - copy the model store (cached artifacts and `manifest.json`), so a ready
    install does not re-download ~324 MB.
- The legacy directory is left intact (never moved, renamed or deleted). A
  source that is missing, partial or corrupt is copied only where valid and is
  otherwise skipped; existing files in the new directory take precedence, so a
  re-run after a partial failure completes missing items without overwriting
  newer ones. A snapshot cleared in the legacy state is not resurrected.
- Migration failure (I/O error, insufficient space) is logged and **non-fatal**:
  the app still starts with the new directory and retries the copy on the next
  launch. Previews under `previews/` are a regenerable cache and are not
  migrated.

### 3. Recent-documents key

The canonical `localStorage` key is **`zuro.recent`**. Writes always use the
new key. When `zuro.recent` is absent, the adapter reads the legacy
`chemistry-draw.recent` list as a fallback and promotes it to `zuro.recent`;
the legacy key is left untouched. A missing, malformed or non-array value on
either key still yields an empty list.

### 4. Trazo logo

The approved logo is **Trazo**: a rounded continuous stroke ending in a
detached dot, symbol in Ultramar `#3B82F6`. The masters and exported variants
live in the logo kit under `build/design/zuro-logo/` (ignored by git); the
Tauri icon set generated from the kit is installed into `src-tauri/icons/`
with all required filenames and dimensions. The brand rules apply where the
logo is placed: clear space of one dotted diameter, the documented minimum
sizes, approved colour pairs only (Ultramar/Ink on white, white on Ultramar,
black on white, white on Ink), no deformation, recolouring, shadows or
gradients, and the wordmark stays as outlines rather than a system font.

### 5. Ultramar design tokens and Ketcher accent override

- **Accent:** primary `#3B82F6`, hover `#2563EB`, active `#1D4ED8`, link
  `#1E40AF`, link hover `#1E3A8A`, light `#60A5FA`, light hover `#93C5FD`,
  wash `rgba(59,130,246,0.10)`.
- **Success:** `#15803D`, wash `rgba(21,128,61,0.08)`.
- **Unchanged:** error `#ff4a4a` (wash `rgba(255,74,74,0.08)`), warning
  `#b26b00` (wash `rgba(178,107,0,0.08)`) and every neutral (text `#333`,
  secondary `#585858`, muted `#7c7c7f`, border `#cad3dd`, subtle surface
  `#eff2f5`, page `#f5f5f5`, surface `#ffffff`, overlay wash).
- **Unchanged Ketcher defaults:** atom, bond, canvas and export colours stay
  Ketcher's; the palette change applies to app chrome, dialogs, tabs, badges
  and the editor accent only.
- `src/ui/tokens.ts` is the single typed source of the palette;
  `src/ui/paletteCss.ts` derives the CSS variables and `src/ui/AppView.tsx`
  injects them. `src/ui/overrides.css` maps Ketcher's teal accent family
  (`#167782`, `#188794`, `#00838F`, `#005662`, `#4FB3BF`, `#43B5C0` and
  `rgba(22,119,130,...)`) onto the Ultramar variables. The override lives in
  app CSS/variables only: **never edit `node_modules/` or a vendored Ketcher
  bundle** to recolour it.
- A future Ketcher bump must re-check the palette override (mapped selectors
  and teal values) alongside the existing bump checklist in ADR 0011.

### 6. Attribution and preserved external URLs

- Zuro remains an **unofficial community packaging of Ketcher** (EPAM, Apache
  2.0), not an EPAM product. Ketcher, Indigo and the model provenance
  (`image-classifier@Iagea/d21f4cb`, MIT; `ocsr-handdrawn@zenodo:10781330`,
  CC-BY-4.0) stay credited with their licenses.
- External model URLs stay unchanged:
  `https://huggingface.co/spalax-dev/chemistry-draw-ocsr/resolve/main/<path>`.
  Renaming the repository is not part of this rebrand, and pinned artifact
  paths, sizes and SHA-256 values stay as recorded in
  `docs/planning/contracts.md` §4.
- GitHub repository and release URLs stay unchanged.

### 7. Breaking-change policy

The Zuro rebrand is a **breaking change** under the project's SemVer policy
and release-please conventions. The final commit uses `feat!` and a
`BREAKING CHANGE:` footer; release notes call out the new name, identifier,
app-data path, non-destructive legacy migration, recent-key move, logo and
palette. The old identifier and paths get no compatibility alias; the
first-run migration is the only bridge.

## Alternatives considered

| Alternative                                             | Why not                                                                                                                        |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Keep the Chemistry Draw name and provisional identifier | Leaves the launch with the placeholder identity; the rebrand is the agreed pre-launch step                                     |
| Rename visible strings only, keep the old identifier    | Packaging and app-data would still carry the provisional identity; the approved final identifier is `dev.spalax.zuro`          |
| Move or delete the legacy app-data after copying        | Destructive and unrecoverable if the copy is partial; legacy data must stay intact for rollback and inspection                 |
| Skip the migration                                      | Existing tabs disappear and a ready install re-downloads ~324 MB; a migration is cheap insurance with a documented boundary    |
| Patch Ketcher in `node_modules/` for the accent         | Violates the patch policy (ADR 0005); the override belongs in app CSS/variables and is re-checked on every Ketcher bump        |
| Keep Ketcher's teal accent and defaults                 | The approved Ultramar palette and Trazo identity would be inconsistent; only the accent changes, atom/bond/export stay Ketcher |
| Rename the Hugging Face repository or release URLs      | Breaks pinned artifact URLs, hashes, provenance and external links; attribution is preserved by keeping the existing URLs      |
| Keep the old localStorage key indefinitely              | Leaves two undocumented keys; a one-time fallback read with a single new canonical key is simpler and still non-destructive    |

## Consequences

- **Positive:** the product ships with its final launch identity; existing
  user tabs, model cache and recents survive the identifier move; the palette
  has one typed source and a documented override seam; external model and
  repository links plus Ketcher/Indigo/model attribution remain correct.
- **Negative:** the app-data path and recent key move, so this is a breaking
  release and the migration adds host/filesystem code and tests; legacy
  `dev.spalax.ChemistryDraw` data remains on disk until the user removes it;
  the Ketcher bump checklist grows by one seam (the accent override).
- **Follow-up:** ACT-02 implements the tokens, palette CSS and Ketcher accent
  override; ACT-03 switches the visible/packaging identity and About sources;
  ACT-04 implements the first-run app-data migration and recent-key fallback;
  ACT-05 installs the Trazo icon set; ACT-06 updates README/docs/attribution;
  ACT-07 updates packaging, smoke-tests every target and records the breaking
  marker for release notes. `docs/architecture.md` is reconciled in ACT-06.

## References

- `docs/planning/overview.md` — product identity, lines and open questions.
- `docs/planning/architecture.md` §4–§6 — data, startup flow, identity and
  cross-cutting rules.
- `docs/planning/contracts.md` §1, §4–§7 — storage, app-data, recent list and
  Ketcher compatibility contracts.
- `docs/planning/stack.md` §3, §5, §8 — primary store, environments and
  pending decisions.
- `docs/planning/structure.md` — identity assets, token and About sources.
- `docs/conventions.md` §6.2 — Ketcher/Zuro design tokens.
- `docs/planning/c4/context.puml`, `docs/planning/c4/container.puml`,
  `docs/planning/sequences/backstage-file-workflow.puml`,
  `docs/planning/sequences/model-setup.puml`.
- Logo and brand kit: `build/design/zuro-logo/` (brand guidelines, masters and
  Tauri icon set).
- Related ADRs: 0004 (Hugging Face model delivery), 0005 (Ketcher patches),
  0011 (Ketcher 3.21 bump checklist).
