/**
 * Ketcher runtime integration seams that are not exposed through the public
 * API. Five private seams meet here:
 *
 * - `app.imagoVersions` (and the derived image-recognition disabled state that
 *   Ketcher exposes through its native Open dialog → Open from image entry)
 *   lives in the Redux store owned by Ketcher's React tree. Ketcher 3.21
 *   narrowed `ketcher.editor.options()` to render options: `app` is Redux
 *   store state, so passing it to `options()` is rejected by the 3.21 types and
 *   never reaches the toolbar. `applyAppOptionsToStore` dispatches the same
 *   `APP_OPTIONS` + `UPDATE` pair Ketcher's own `checkServer` thunk uses,
 *   followed by a no-op `ACTION` so the toolbar action state (which gates the
 *   Open from image entry in Ketcher's Open dialog) is recomputed;
 *   `applyKetcherAppOptions` resolves the mounted store first.
 *   `initKetcherServerMode` is the editor-init entry point that applies it and
 *   logs a failure. The editor is not remounted and the struct, selection and
 *   undo history survive.
 * - Ketcher exposes no public "open a dialog" or "clear the armed tool" API.
 *   `openStructureLibrary` dispatches the same `MODAL_OPEN` action as Ketcher's
 *   `template-lib` toolbar button, and `cancelActiveTool` sends the Escape the
 *   canvas already handles, so the backstage can open the real Structure
 *   Library and a template cannot follow the pointer over app chrome.
 * - Search placement arms a chosen result through the same Redux `ACTION`
 *   (`{ tool: "template", opts: template }`) Ketcher's Structure Library
 *   selection dispatches: library KETs parse directly and online SMILES convert
 *   through the Indigo route first. It never creates a tab or replaces the
 *   canvas (`setMolecule`).
 * - The editor needs a struct-service provider pointed at the sidecar, and its
 *   recognize promise must not replay a stale result; the provider and the
 *   `/v2/info` resolution live here.
 * - Welcome's template cards and the backstage need Ketcher's real Structure
 *   Library, serialized to KET and cached after the first paint.
 *
 * The store access is deliberately narrow. It optional-chains the client-area
 * lookup, caps the fiber walk, accepts only a store whose
 * `getState().options.app` exists, wraps every dispatch in `try`/`catch` and
 * returns `false` on any mismatch. If a future Ketcher version changes the
 * store or the action shapes, the caller keeps working with the capability
 * unapplied (image recognition / Open from image stays disabled) and the
 * backstage reports that it could not open the library.
 *
 * A future Ketcher bump must re-check, before the dependency moves: that `app`
 * is still Redux state (not render options); the `APP_OPTIONS`/`UPDATE`/`ACTION`
 * shapes and the no-op action used to refresh `actionState`; the
 * `render.clientArea` → `canvas` → `.Ketcher-root` lookup; the multi-language
 * build (the tarball supplies the language selector and the
 * `ketcher-language` storage key, so no app code reads it); the
 * `imago_versions` capability copy that the Models dialog relies on; and the
 * app-owned palette override (`src/ui/paletteCss.ts` + `src/ui/overrides.css`)
 * that maps Ketcher's compiled teal accent literals onto the Ultramar variables
 * (ADR 0016, `docs/conventions.md` §6.2).
 */

import {
  FunctionalGroupsProvider,
  KetSerializer,
  RemoteStructServiceProvider,
  SaltsAndSolventsProvider,
  type Ketcher,
  type Struct,
  type StructService,
  type StructServiceOptions,
} from "ketcher-core";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";

import type { SearchResult } from "../core/search";
import {
  buildLibraryTemplates,
  type LibraryTemplate,
  type TemplateSource,
} from "../core/templateLibrary";
import type { FetchLike } from "./modelSetup";

/** The only part of the Redux store this adapter needs. */
export interface KetcherStore {
  /** Dispatches a Ketcher Redux action. */
  dispatch(action: unknown): unknown;
  /** Reads the current Ketcher state. */
  getState(): unknown;
}

/** The `MODAL_OPEN` payload for Ketcher's Structure Library dialog. */
export const STRUCTURE_LIBRARY_ACTION = {
  type: "MODAL_OPEN",
  data: {
    name: "templates",
    prop: {
      tab: null,
    },
  },
} as const;

/** React attaches its root fiber to the container under this prefix. */
const REACT_CONTAINER_PREFIX = "__reactContainer$";

/** React attaches a fiber to an element under this prefix. */
const REACT_FIBER_PREFIX = "__reactFiber$";

/** Ketcher's application root; both the store and the tool reset live there. */
const KETCHER_ROOT_SELECTOR = ".Ketcher-root";

/** Upper bound on the fiber walk; a malformed tree must not hang the app. */
const MAX_FIBER_NODES = 10_000;

interface Fiber {
  child: Fiber | null;
  sibling: Fiber | null;
  memoizedProps: unknown;
  return?: Fiber | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiber(value: unknown): value is Fiber {
  return isRecord(value) && "child" in value && "sibling" in value && "memoizedProps" in value;
}

/** Best-effort `closest` that tolerates a missing or non-element node. */
function closestElement(value: unknown, selector: string): Element | null {
  if (!isRecord(value)) return null;

  const closest = value.closest;
  if (typeof closest !== "function") return null;

  try {
    const found: unknown = closest.call(value, selector);
    return isRecord(found) ? (found as unknown as Element) : null;
  } catch {
    return null;
  }
}

/**
 * Locates the `.Ketcher-root` element from the mounted editor.
 *
 * Ketcher 3.21's `ketcher.editor` is the micromolecules editor, which keeps its
 * client area in `render.clientArea`; the `CoreEditor` alternative carries
 * `canvas`. Both are private surface: the lookup optional-chains them and
 * falls back to the document so a shape change only skips the in-place
 * operation instead of breaking the dialog flow.
 */
export function findKetcherRoot(ketcher: Ketcher | null): Element | null {
  const editor = isRecord(ketcher) && isRecord(ketcher.editor) ? ketcher.editor : null;
  const render = editor === null ? null : editor.render;
  const clientArea = isRecord(render) ? render.clientArea : null;
  const canvas = editor === null ? null : editor.canvas;
  const root =
    closestElement(clientArea, KETCHER_ROOT_SELECTOR) ??
    closestElement(canvas, KETCHER_ROOT_SELECTOR);
  if (root !== null) return root;

  return typeof document === "undefined" ? null : document.querySelector(KETCHER_ROOT_SELECTOR);
}

/** True when the state exposes Ketcher's `options.app` slice. */
function hasAppOptions(state: unknown): boolean {
  if (!isRecord(state)) return false;

  const options = state.options;
  return isRecord(options) && "app" in options;
}

/** Accepts a Redux store shaped like Ketcher's, or returns `null`. */
function storeFromValue(value: unknown): KetcherStore | null {
  if (!isRecord(value)) return null;
  if (typeof value.dispatch !== "function" || typeof value.getState !== "function") return null;

  try {
    const state = (value.getState as () => unknown).call(value);
    if (!hasAppOptions(state)) return null;
  } catch {
    return null;
  }

  return value as unknown as KetcherStore;
}

/**
 * Reads the store from React props. React-Redux's `<Provider store={store}>`
 * and a context provider (`value={store}`) both appear in Ketcher's tree, so
 * both prop shapes are checked.
 */
function storeFromProps(props: unknown): KetcherStore | null {
  if (!isRecord(props)) return null;
  return storeFromValue(props.store) ?? storeFromValue(props.value);
}

/**
 * Finds the Redux store of the React tree rooted at `container`.
 *
 * The React root container key holds the top fiber; a plain element may only
 * carry the `__reactFiber$` key, so its `return` chain is walked as a fallback.
 * The breadth-first walk is capped so a malformed tree cannot hang the app.
 */
function storeInContainer(container: Element | null): KetcherStore | null {
  if (container === null) return null;

  const keys = Object.keys(container);
  const containerKey = keys.find((name) => name.startsWith(REACT_CONTAINER_PREFIX));
  if (containerKey !== undefined) {
    const root = (container as unknown as Record<string, unknown>)[containerKey];
    if (isFiber(root)) {
      const queue: Fiber[] = [root];
      const seen = new Set<Fiber>();
      for (let index = 0; index < queue.length && seen.size < MAX_FIBER_NODES; index += 1) {
        const fiber = queue[index];
        if (seen.has(fiber)) continue;
        seen.add(fiber);

        const store = storeFromProps(fiber.memoizedProps);
        if (store !== null) return store;

        if (isFiber(fiber.child)) queue.push(fiber.child);
        if (isFiber(fiber.sibling)) queue.push(fiber.sibling);
      }
    }
  }

  const fiberKey = keys.find((name) => name.startsWith(REACT_FIBER_PREFIX));
  if (fiberKey !== undefined) {
    let fiber = (container as unknown as Record<string, unknown>)[fiberKey];
    while (isFiber(fiber)) {
      const store = storeFromProps(fiber.memoizedProps);
      if (store !== null) return store;
      fiber = fiber.return ?? null;
    }
  }

  return null;
}

/** The Redux store behind the mounted editor, or `null` when it cannot be found. */
export function findKetcherStore(ketcher: Ketcher | null): KetcherStore | null {
  return storeInContainer(findKetcherRoot(ketcher));
}

/**
 * Merges `app` into Ketcher's option store and refreshes the toolbar state.
 *
 * Returns `false` without dispatching when the store is missing, or when a
 * dispatch throws, so the caller can log the fallback instead of silently
 * believing the capability was advertised.
 */
export function applyAppOptionsToStore(
  store: KetcherStore | null,
  app: Record<string, unknown>,
): boolean {
  if (store === null) return false;

  try {
    store.dispatch({ type: "APP_OPTIONS", data: { ...app } });
    store.dispatch({ type: "UPDATE" });
    // A no-op action recomputes Ketcher's actionState (and therefore the
    // image-recognition `disabled` flag) without changing the active tool or
    // the struct.
    store.dispatch({ type: "ACTION", action: () => undefined });
    return true;
  } catch {
    return false;
  }
}

/**
 * Applies app-level options to the mounted editor's store.
 *
 * Ketcher 3.21 keeps `app` in the Redux store, not in `editor.options()`, so
 * this resolves the store through `findKetcherStore` and delegates the dispatch
 * sequence. Returns `false` when the editor's React root or Redux store cannot
 * be resolved, or a dispatch throws.
 */
export function applyKetcherAppOptions(
  ketcher: Ketcher | null,
  app: Record<string, unknown>,
): boolean {
  return applyAppOptionsToStore(findKetcherStore(ketcher), app);
}

/**
 * Enables Ketcher's server mode through the option-store adapter on editor init.
 *
 * Ketcher 3.21 narrowed `editor.options()` to render options: `app` is Redux
 * store state, read by the server-backed toolbar controls. Applying it through
 * the store keeps the canvas, selection and undo history intact. A failure is
 * logged once and reported so the caller can continue; the server-backed
 * controls simply stay disabled.
 *
 * @returns `true` when the store accepted the update.
 */
export function initKetcherServerMode(ketcher: Ketcher | null): boolean {
  const applied = applyKetcherAppOptions(ketcher, { server: true });
  if (!applied) {
    console.warn(
      "[zuro] could not enable Ketcher server mode; server-backed controls stay disabled.",
    );
  }
  return applied;
}

/**
 * Opens Ketcher's **Structure Library** by dispatching the same `MODAL_OPEN`
 * action as its `template-lib` toolbar button.
 *
 * @returns `false` (without dispatching) when the editor or its store cannot be
 * resolved, so the caller can report the failure instead of showing a
 * fabricated gallery.
 */
export function openStructureLibrary(ketcher: Ketcher | null): boolean {
  const store = findKetcherStore(ketcher);
  if (store === null) return false;
  store.dispatch(STRUCTURE_LIBRARY_ACTION);
  return true;
}

/**
 * Clears an armed tool (a Structure Library template that follows the cursor)
 * by dispatching the Escape a user would press.
 *
 * Ketcher resets the armed tool when its root receives an Escape `keydown`, so
 * one bubbling, cancelable event on `.Ketcher-root` takes the same path as the
 * keyboard. No toolbar DOM click, Redux action or editor reset is used: the
 * canvas keeps its content and only the pending tool is dropped.
 *
 * @returns `true` when the root was found; a missing root is a no-op that
 * reports `false`.
 */
export function cancelActiveTool(ketcher: Ketcher | null): boolean {
  if (typeof document === "undefined") return false;

  const root = findKetcherRoot(ketcher);
  if (root === null) return false;

  root.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  return true;
}

/** Indigo convert output format that produces a Ketcher `.ket` structure. */
export const INDIGO_CONVERT_KET_FORMAT = "chemical/x-indigo-ket";

/** Bounded timeout for the search-placement SMILES -> KET conversion. */
export const SEARCH_PLACEMENT_TIMEOUT_MS = 6000;

/** Optional I/O seams for {@link convertSmilesToKet}. */
export interface ConvertSmilesToKetOptions {
  /** Injectable fetch implementation; defaults to bound `fetch`. */
  fetch?: FetchLike;
  /** Abort timeout in milliseconds; defaults to 6000. */
  timeoutMs?: number;
}

/** A template payload shaped like a Ketcher Structure Library entry. */
export interface KetcherTemplatePayload {
  /** The parsed structure the template tool follows and places. */
  struct: Struct;
  /** Library-like metadata; `group` keeps the tool in classic (non-FG) mode. */
  props: {
    /** Template group label; must not be a Functional Groups/Salts group. */
    group: string;
    /** Display name used by the template tool and previews. */
    name: string;
  };
}

function indigoConvertUrl(apiBase: string): string {
  const base = apiBase.replace(/\/+$/, "");
  return base.endsWith("/v2") ? `${base}/indigo/convert` : `${base}/v2/indigo/convert`;
}

/**
 * Converts an online search result's SMILES to a Ketcher `.ket` structure
 * through the loopback Indigo convert route (`POST /v2/indigo/convert`).
 *
 * Only the SMILES text is sent to the local sidecar; PubChem is never called.
 * Missing input, a missing sidecar base, a non-OK response or a body without a
 * `struct` reject with a user-safe message (never containing the structure).
 *
 * @param apiBase - resolved sidecar base (`http://127.0.0.1:<port>/v2/`), or `null`.
 * @param smiles - SMILES from the chosen search result.
 * @param options - optional fetch/timeout seams for tests.
 * @returns the converted KET text.
 */
export async function convertSmilesToKet(
  apiBase: string | null,
  smiles: string,
  options: ConvertSmilesToKetOptions = {},
): Promise<string> {
  const struct = typeof smiles === "string" ? smiles.trim() : "";
  if (struct.length === 0) {
    throw new Error("The search result has no SMILES structure to convert.");
  }
  if (apiBase === null || apiBase.trim().length === 0) {
    throw new Error("The chemistry engine is not available to convert the structure.");
  }

  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? SEARCH_PLACEMENT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response: Response;
    try {
      response = await fetchImpl(indigoConvertUrl(apiBase), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          struct,
          output_format: INDIGO_CONVERT_KET_FORMAT,
        }),
        signal: controller.signal,
      });
    } catch {
      throw new Error("Could not convert the structure with the chemistry engine.");
    }
    if (!response.ok) {
      throw new Error("Could not convert the structure with the chemistry engine.");
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error("The chemistry engine returned an unreadable structure.");
    }
    if (!isRecord(body) || typeof body.struct !== "string" || body.struct.trim().length === 0) {
      throw new Error("The chemistry engine returned an empty structure.");
    }
    return body.struct;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Builds a Structure Library-shaped template from a search result KET. The
 * structure is parsed with Ketcher's own `KetSerializer` so the template tool
 * follows the pointer with the same molecule geometry as a library entry.
 *
 * @param result - normalized search result whose name labels the template.
 * @param ket - KET text from a library result or an online conversion.
 * @returns the template tool payload.
 * @throws Error when the KET cannot be parsed as a micromolecule structure.
 */
export function buildSearchTemplate(result: SearchResult, ket: string): KetcherTemplatePayload {
  const serializer = new KetSerializer();
  const struct = serializer.deserializeMicromolecules(ket);
  return {
    struct,
    props: {
      group: "Template Library",
      name: result.name,
    },
  };
}

/**
 * Arms Ketcher's `template` tool through the mounted Redux store, dispatching
 * the same `ACTION` payload as selecting a Structure Library template. The tool
 * follows the pointer and places on the next canvas click in the current tab;
 * no tab, document path or `setMolecule` reload is involved.
 *
 * @param ketcher - the mounted editor, or `null`.
 * @param template - Structure Library-shaped template payload.
 * @returns `true` when the action was dispatched; `false` when the editor/store
 * is missing or a dispatch throws.
 */
export function armTemplateTool(ketcher: Ketcher | null, template: unknown): boolean {
  const store = findKetcherStore(ketcher);
  if (store === null) return false;
  try {
    store.dispatch({ type: "TMPL_SELECT", data: { selected: template } });
    store.dispatch({
      type: "ACTION",
      action: { tool: "template", opts: template },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Arms one search result for click-to-place on the current canvas: library
 * results parse their KET directly, online/cached results convert their SMILES
 * through the Indigo convert route first. The structure is armed through
 * Ketcher's template tool exactly like a Structure Library entry; this function
 * never creates a tab, changes the document path or calls `setMolecule`.
 *
 * @param ketcher - the mounted editor, or `null`.
 * @param apiBase - resolved sidecar base for the online conversion.
 * @param result - chosen search result.
 * @param options - optional fetch/timeout seams for the conversion.
 * @throws Error when the editor is missing, the result has no usable structure,
 * conversion fails or the template tool cannot be armed.
 */
export async function armSearchResult(
  ketcher: Ketcher | null,
  apiBase: string | null,
  result: SearchResult,
  options: ConvertSmilesToKetOptions = {},
): Promise<void> {
  if (ketcher === null) {
    throw new Error("The editor is not ready to place the structure.");
  }

  let ket: string | null;
  if (result.source === "library") {
    ket = typeof result.ket === "string" ? result.ket : null;
  } else {
    ket = await convertSmilesToKet(
      apiBase,
      typeof result.smiles === "string" ? result.smiles : "",
      options,
    );
  }
  if (typeof ket !== "string" || ket.trim().length === 0) {
    throw new Error("The search result has no usable structure to place.");
  }

  const template = buildSearchTemplate(result, ket);
  if (!armTemplateTool(ketcher, template)) {
    throw new Error("The editor could not arm the structure for placement.");
  }
}

async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Versions and the real port read from `GET /v2/info`; never assumed values. */
export interface IndigoInfo {
  /** The sidecar's Indigo version, or `null` when it did not report one. */
  version: string | null;
  /** The port named by `api_path`, or the host-reported fallback. */
  port: number | null;
}

/** The resolved sidecar base plus the info the About pane reads. */
export interface ResolvedApi {
  /** Base URL ending in `/v2/`, suitable for the struct-service provider. */
  apiBase: string;
  /** Indigo version and bound port from `/v2/info`. */
  info: IndigoInfo;
}

/** Reads `indigo_version` and the port in `api_path`, tolerating a bad body. */
function parseIndigoInfo(body: unknown, fallbackPort: number): IndigoInfo {
  if (typeof body !== "object" || body === null) {
    return { version: null, port: fallbackPort };
  }

  const record = body as Record<string, unknown>;
  const version =
    typeof record.indigo_version === "string" && record.indigo_version.length > 0
      ? record.indigo_version
      : null;

  let port = fallbackPort;
  if (typeof record.api_path === "string") {
    try {
      const parsed = new URL(record.api_path);
      if (parsed.port !== "") port = Number(parsed.port);
    } catch {
      // Keep the port the host reported.
    }
  }

  return { version, port };
}

/**
 * Resolve the Indigo API base URL and the real sidecar info.
 *
 * The sidecar reports the port it actually bound to, which may not be the
 * preferred one if that port was already in use. It also starts asynchronously,
 * so this polls until `/v2/info` answers. Outside Tauri the host command is
 * unavailable and the default port is tried.
 */
export async function resolveApiBase(): Promise<ResolvedApi> {
  const deadline = Date.now() + 20_000;
  let port = 9321;

  while (Date.now() < deadline) {
    try {
      port = await invoke<number>("indigo_port");
    } catch {
      // Not running under Tauri (plain browser): keep the default.
    }

    try {
      const res = await fetchWithTimeout(`http://127.0.0.1:${port}/v2/info`, 1_000);
      if (res.ok) {
        let info: IndigoInfo = { version: null, port };
        try {
          info = parseIndigoInfo(await res.json(), port);
        } catch {
          // The endpoint answered but not with JSON; keep the fallback.
        }
        return { apiBase: `http://127.0.0.1:${port}/v2/`, info };
      }
    } catch {
      // Sidecar not ready yet.
    }

    await new Promise((r) => setTimeout(r, 300));
  }

  // Give up and let Ketcher surface the connection error.
  return { apiBase: `http://127.0.0.1:${port}/v2/`, info: { version: null, port } };
}

/**
 * Struct service provider that discards stale recognition results.
 *
 * Ketcher's Import Structure from Image flow (opened from the native Open
 * dialog's Open from image entry) dispatches `setStruct` from every
 * `recognize` promise it starts. Changing the image while a recognition is
 * still running lets the older promise resolve after the newer one, overwriting
 * the fresh preview (or clearing it with an outdated error). Each call takes a
 * monotonic token and only the latest token may settle; stale promises stay
 * pending forever so the Ketcher thunk never dispatches an outdated result. The
 * result also gets a unique molfile title so Ketcher's title-keyed preview
 * cache does not replay an earlier structure.
 */
export class StaleSafeStructServiceProvider extends RemoteStructServiceProvider {
  private recognizeToken = 0;

  override createStructService(options: StructServiceOptions): StructService {
    const service = super.createStructService(options);
    const recognize = service.recognize.bind(service);

    service.recognize = (blob: Blob, version: string) => {
      const token = ++this.recognizeToken;
      return recognize(blob, version).then(
        (result) => {
          if (token !== this.recognizeToken) return new Promise<never>(() => {});
          // Ketcher's StructRender caches rendered SVG by the molfile title.
          // The sidecar writes an empty title for every structure, so a second
          // recognition of a different molecule would replay the first cached
          // preview. A unique title keeps the cache key distinct; the title is
          // cosmetic and does not change the atoms or bonds.
          const title = `Recognized structure ${token}`;
          return { ...result, struct: result.struct.replace(/^[^\n]*/, title) };
        },
        (error: unknown) =>
          token === this.recognizeToken ? Promise.reject(error) : new Promise<never>(() => {}),
      );
    };

    return service;
  }
}

/**
 * Reads Ketcher's real Structure Library. Ketcher appends salts and solvents to
 * the functional-groups list, so the salts are classified first and their names
 * are skipped when mapping groups. Every entry keeps its own KET, the only
 * structure a card previews or inserts.
 */
function readLibraryTemplates(): LibraryTemplate[] {
  const salts = SaltsAndSolventsProvider.getInstance().getSaltsAndSolventsList();
  const groups = FunctionalGroupsProvider.getInstance().getFunctionalGroupsList();
  const serializer = new KetSerializer();

  const nameOf = (struct: Struct): string => (struct.abbreviation || struct.name).trim();
  const saltNames = new Set(salts.map((struct) => nameOf(struct).toLowerCase()));
  const entries: TemplateSource[] = [];

  // A struct the serializer cannot handle is skipped: one bad library entry
  // must not empty or crash the whole Welcome grid.
  const serialize = (struct: Struct): string | null => {
    try {
      return serializer.serializeMicromolecules(struct);
    } catch {
      return null;
    }
  };

  for (const struct of groups) {
    const name = nameOf(struct);
    if (saltNames.has(name.toLowerCase())) continue;
    const ket = serialize(struct);
    if (ket === null) continue;
    entries.push({ name, group: "functional-group", ket });
  }
  for (const struct of salts) {
    const ket = serialize(struct);
    if (ket === null) continue;
    entries.push({ name: nameOf(struct), group: "salt-solvent", ket });
  }

  return buildLibraryTemplates(entries);
}

/**
 * The shared Structure Library build. Building it serializes every entry, so it
 * runs after the first paint and its result is reused by every later backstage
 * open; the in-flight promise keeps two openers from reading the providers
 * twice.
 */
let libraryCache: LibraryTemplate[] | null = null;
let libraryBuild: Promise<LibraryTemplate[]> | null = null;

/** Defers `run` to the next idle slot, falling back to a macrotask. */
function afterPaint(run: () => void): void {
  const idle = (
    globalThis as {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (typeof idle === "function") {
    idle(run, { timeout: 1_000 });
    return;
  }
  setTimeout(run, 0);
}

/** Resolves the cached library, scheduling one deferred build when absent. */
function loadLibraryTemplates(): Promise<LibraryTemplate[]> {
  if (libraryCache !== null) return Promise.resolve(libraryCache);
  if (libraryBuild !== null) return libraryBuild;

  libraryBuild = new Promise<LibraryTemplate[]>((resolve) => {
    afterPaint(() => {
      let entries: LibraryTemplate[];
      try {
        entries = readLibraryTemplates();
        // An empty read is not cached: the providers may not be populated yet,
        // so a later backstage open gets to try again.
        if (entries.length > 0) libraryCache = entries;
      } catch (error) {
        // Not cached, so a later open retries once the providers are usable.
        console.warn("[zuro] could not read the structure library:", error);
        entries = [];
      }
      libraryBuild = null;
      resolve(entries);
    });
  });
  return libraryBuild;
}

/**
 * Loads the real Structure Library once the editor is ready, and retries an
 * empty build when the backstage opens again.
 *
 * @param ready - Whether Ketcher has initialized; the providers are empty before.
 * @param backstageOpen - A later open retries an empty read without looping.
 * @returns `templates` is `null` until the first build lands (skeletons), then
 * the cached real entries.
 */
export function useLibraryTemplates(
  ready: boolean,
  backstageOpen: boolean,
): { templates: LibraryTemplate[] | null } {
  const [templates, setTemplates] = useState<LibraryTemplate[] | null>(null);
  const templatesRef = useRef<LibraryTemplate[] | null>(null);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    void loadLibraryTemplates().then((entries) => {
      if (cancelled) return;
      templatesRef.current = entries;
      setTemplates(entries);
    });
    return () => {
      cancelled = true;
    };
  }, [ready]);

  // Keyed on the open flag and readiness, never on `templates`, so an
  // again-empty read cannot loop; `libraryBuild` makes a concurrent retry a
  // no-op and `templates` returns to `null` so the skeletons stay.
  useEffect(() => {
    if (!backstageOpen || !ready) return;
    const current = templatesRef.current;
    if (current === null || current.length > 0) return;

    templatesRef.current = null;
    setTemplates(null);
    void loadLibraryTemplates().then((entries) => {
      templatesRef.current = entries;
      setTemplates(entries);
    });
  }, [backstageOpen, ready]);

  return { templates };
}
