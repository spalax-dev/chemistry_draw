/**
 * Mocked Tauri IPC boundary for the committed Playwright suite (ADR 0017,
 * `docs/planning/contracts.md` §6.5).
 *
 * `installTauriMock(page, options)` registers an init script that runs before
 * the app bundle and installs `window.__TAURI_INTERNALS__` plus `window.isTauri`
 * (the flag `@tauri-apps/api/core` `isTauri()` reads). The app therefore takes
 * its desktop paths without a Tauri build: dialogs, the in-memory filesystem,
 * app-data paths, window title/destroy, logging, opener URL recording (used by
 * the feedback flow without a real browser), the `indigo_port`, `log_dir` and
 * `support_info` host commands and the close-request event listener.
 *
 * The mock state lives in the page document and is reset on every navigation;
 * Playwright gives each test a fresh page, so tests are isolated by
 * construction. Production code gains no test-only branches. The controller
 * returned by `installTauriMock` is called after navigation and drives the
 * in-page bridge at `window.__zuroTauriMock`.
 */
import type { Page } from "@playwright/test";

import { SUPPORT_APP_DATA_DIR, supportInfoFixture, type SupportInfo } from "./support";

/**
 * Result the mocked `plugin:dialog|open` returns for one call. A path string is
 * the single-file choice the app expects, an array is a multi-select result and
 * `null` cancels the dialog.
 */
export type OpenDialogResult = string | string[] | null;

/** Options seeded into the in-page Tauri mock before the app loads. */
export interface TauriMockOptions {
  /** Port returned by `invoke("indigo_port")`; defaults to `9321`. */
  port?: number;
  /** App-data root returned for `plugin:path|resolve_directory`; defaults to a POSIX path. */
  appDataDir?: string;
  /** Initial UTF-8 files keyed by absolute POSIX path. */
  files?: Record<string, string>;
  /** Initial binary files as base64 keyed by absolute POSIX path. */
  binaryFiles?: Record<string, string>;
  /** Pre-queued `open` dialog results, shifted once per call. */
  openResults?: OpenDialogResult[];
  /** Pre-queued `save` dialog results, shifted once per call. */
  saveResults?: (string | null)[];
  /** Fixed `mtime` reported by `plugin:fs|stat`, in epoch milliseconds. */
  mtimeMs?: number;
  /**
   * Log directory returned by `invoke("log_dir")` and defaulted into the
   * `support_info` fixture; defaults to `<appDataDir>/logs`. `null` models an
   * unresolved directory and makes the default `log_files` empty.
   */
  logDir?: string | null;
  /**
   * Overrides merged over the deterministic `support_info` fixture
   * (`e2e/support/support.ts`). `null` makes `invoke("support_info")` reject.
   */
  supportInfo?: Partial<SupportInfo> | null;
}

/** One recorded IPC call with binary payloads condensed to their path and size. */
export interface TauriCallRecord {
  /** Tauri command or plugin command name. */
  cmd: string;
  /** Serializable summary of the arguments. */
  args: Record<string, unknown>;
}

/** Snapshot of the in-page Tauri mock state, read by tests for assertions. */
export interface TauriMockSnapshot {
  /** The host port the app read from `indigo_port`. */
  port: number;
  /** Log directory returned by `log_dir`. */
  logDir: string | null;
  /** Current `support_info` response, or `null` when the command rejects. */
  supportInfo: SupportInfo | null;
  /** UTF-8 files currently in the in-memory filesystem. */
  files: Record<string, string>;
  /** Binary files currently in the in-memory filesystem, base64 encoded. */
  binaryFiles: Record<string, string>;
  /** Directories created through `plugin:fs|mkdir` or listed by `join`. */
  directories: string[];
  /** Every `plugin:dialog|open` options object the app passed. */
  openCalls: Record<string, unknown>[];
  /** Every `plugin:dialog|save` options object the app passed. */
  saveCalls: Record<string, unknown>[];
  /** Every IPC call, in order. */
  calls: TauriCallRecord[];
  /** Last title written through `plugin:window|set_title`, if any. */
  windowTitle: string | null;
  /** Whether the app called `plugin:window|destroy`. */
  windowDestroyed: boolean;
  /** URLs passed to `plugin:opener|open_url`, in order. */
  openedUrls: string[];
  /** Log entries forwarded to `plugin:log|log`. */
  logs: Array<{ level: string; message: string }>;
}

/** Controls and reads the mocked Tauri boundary after the page has loaded. */
export interface TauriMockController {
  /** Queues the next `plugin:dialog|open` result. */
  queueOpenResult(result: OpenDialogResult): Promise<void>;
  /** Queues the next `plugin:dialog|save` result. */
  queueSaveResult(path: string | null): Promise<void>;
  /** Writes a UTF-8 file into the in-memory filesystem. */
  setFile(path: string, text: string): Promise<void>;
  /** Writes a binary file (base64) into the in-memory filesystem. */
  setBinaryFile(path: string, base64: string): Promise<void>;
  /** Removes a file or directory from the in-memory filesystem; throws when absent. */
  removeFile(path: string): Promise<void>;
  /** Changes the port the next `indigo_port` invocation reads. */
  setPort(port: number): Promise<void>;
  /** Changes the directory returned by `log_dir`; `null` models an unresolved directory. */
  setLogDir(dir: string | null): Promise<void>;
  /**
   * Merges overrides into `support_info`, or makes it unavailable with `null`.
   * Omitted fields keep the current fixture values.
   */
  setSupportInfo(info: Partial<SupportInfo> | null): Promise<void>;
  /** Reads every URL recorded for `plugin:opener|open_url`, in order. */
  openedUrls(): Promise<string[]>;
  /** Reads a UTF-8 file, or `null` when it is absent. */
  getFile(path: string): Promise<string | null>;
  /** Reads a binary file as base64, or `null` when it is absent. */
  getBinaryFileBase64(path: string): Promise<string | null>;
  /** Reads every recorded IPC call. */
  getCalls(): Promise<TauriCallRecord[]>;
  /** Reads the complete in-page mock snapshot. */
  snapshot(): Promise<TauriMockSnapshot>;
  /**
   * Emits `tauri://close-requested` to the listeners the app registered, so
   * the window close guard can run against the mocked window.
   */
  emitWindowCloseRequested(): Promise<void>;
}

/** Browser-side bridge shape installed by the init script. */
interface TauriMockBridge {
  queueOpen(result: OpenDialogResult): void;
  queueSave(path: string | null): void;
  setFile(path: string, text: string): void;
  setBinaryFile(path: string, base64: string): void;
  removeFile(path: string): void;
  setPort(port: number): void;
  setLogDir(dir: string | null): void;
  setSupportInfo(info: Partial<SupportInfo> | null): void;
  getFile(path: string): string | null;
  getBinaryFileBase64(path: string): string | null;
  getSnapshot(): TauriMockSnapshot;
  emitWindowCloseRequested(): Promise<void>;
}

/** Options resolved from `TauriMockOptions` before seeding the page mock. */
interface TauriMockSeedOptions extends TauriMockOptions {
  /** Resolved app-data root; always a concrete POSIX path. */
  appDataDir: string;
  /** Resolved `log_dir` response. */
  resolvedLogDir: string | null;
  /** Deterministic base `support_info` used when only overrides are supplied. */
  defaultSupportInfo: SupportInfo;
  /** Resolved `support_info` response, or `null` when the command rejects. */
  resolvedSupportInfo: SupportInfo | null;
}

/**
 * Resolves fixture defaults outside the page so the serialized init script
 * receives plain values and the support contract lives in one module.
 */
function resolveTauriMockOptions(options: TauriMockOptions): TauriMockSeedOptions {
  const appDataDir = options.appDataDir ?? SUPPORT_APP_DATA_DIR;
  const resolvedLogDir = options.logDir !== undefined ? options.logDir : `${appDataDir}/logs`;
  const defaultSupportInfo = supportInfoFixture({ log_dir: resolvedLogDir });
  const resolvedSupportInfo =
    options.supportInfo === null
      ? null
      : supportInfoFixture({ ...defaultSupportInfo, ...(options.supportInfo ?? {}) });
  return {
    ...options,
    appDataDir,
    resolvedLogDir,
    defaultSupportInfo,
    resolvedSupportInfo,
  };
}

/**
 * Init script body. It must stay self-contained: Playwright serializes the
 * function source and runs it before the app bundle in the page context.
 */
function initTauriMock(options: TauriMockSeedOptions): void {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const textFiles: Record<string, string> = { ...(options.files ?? {}) };
  const binaryFiles: Record<string, string> = { ...(options.binaryFiles ?? {}) };
  const directories = new Set<string>();
  const openResults: OpenDialogResult[] = [...(options.openResults ?? [])];
  const saveResults: (string | null)[] = [...(options.saveResults ?? [])];
  const openCalls: Record<string, unknown>[] = [];
  const saveCalls: Record<string, unknown>[] = [];
  const calls: TauriCallRecord[] = [];
  const openedUrls: string[] = [];
  const logs: Array<{ level: string; message: string }> = [];
  const callbacks = new Map<number, { callback: (payload: unknown) => unknown; once: boolean }>();
  const listeners = new Map<string, Array<{ id: number; handlerId: number }>>();
  const appDataDir = options.appDataDir;
  const mtimeMs = options.mtimeMs ?? Date.UTC(2026, 0, 2, 3, 4, 5);
  let port = options.port ?? 9321;
  let logDir: string | null = options.resolvedLogDir;
  let supportInfo: SupportInfo | null = options.resolvedSupportInfo
    ? { ...options.resolvedSupportInfo, log_files: [...options.resolvedSupportInfo.log_files] }
    : null;
  let nextCallbackId = 1;
  let nextEventId = 1;
  let windowTitle: string | null = null;
  let windowDestroyed = false;

  directories.add(appDataDir);

  function bytesOf(value: unknown): Uint8Array {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    if (Array.isArray(value)) return Uint8Array.from(value as number[]);
    if (typeof value === "string") return encoder.encode(value);
    return new Uint8Array();
  }

  function toBase64(bytes: Uint8Array): string {
    let binary = "";
    const chunk = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunk) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
    }
    return btoa(binary);
  }

  function fromBase64(encoded: string): Uint8Array {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  function joinPaths(paths: string[]): string {
    let result = "";
    for (const part of paths) {
      if (!part) continue;
      if (part.startsWith("/")) {
        result = part;
      } else if (result === "" || result === "/") {
        result = `${result}${part}`;
      } else {
        result = `${result.replace(/\/+$/, "")}/${part}`;
      }
    }
    return result;
  }

  function pathOptions(options: unknown): { headers?: { path?: string; options?: string } } {
    return options && typeof options === "object"
      ? (options as { headers?: { path?: string; options?: string } })
      : {};
  }

  function decodePath(options: unknown): string {
    const raw = pathOptions(options).headers?.path ?? "";
    return decodeURIComponent(raw);
  }

  function hasFile(path: string): boolean {
    return path in textFiles || path in binaryFiles;
  }

  function fileBytes(path: string): Uint8Array {
    if (path in textFiles) return encoder.encode(textFiles[path]);
    if (path in binaryFiles) return fromBase64(binaryFiles[path]);
    throw new Error(`[e2e tauri mock] file not found: ${path}`);
  }

  function removePath(path: string): void {
    if (hasFile(path)) {
      delete textFiles[path];
      delete binaryFiles[path];
      return;
    }
    let removed = false;
    if (directories.delete(path)) removed = true;
    for (const key of Object.keys(textFiles)) {
      if (key.startsWith(`${path}/`)) {
        delete textFiles[key];
        removed = true;
      }
    }
    for (const key of Object.keys(binaryFiles)) {
      if (key.startsWith(`${path}/`)) {
        delete binaryFiles[key];
        removed = true;
      }
    }
    for (const dir of [...directories]) {
      if (dir.startsWith(`${path}/`)) {
        directories.delete(dir);
        removed = true;
      }
    }
    if (!removed) throw new Error(`[e2e tauri mock] path not found: ${path}`);
  }

  function fileInfo(path: string): Record<string, unknown> {
    if (hasFile(path)) {
      const bytes = fileBytes(path);
      return {
        isFile: true,
        isDirectory: false,
        isSymlink: false,
        size: bytes.length,
        mtime: mtimeMs,
        atime: mtimeMs,
        birthtime: mtimeMs,
        readonly: false,
        fileAttributes: null,
        dev: 0,
        ino: 0,
        mode: 0,
        nlink: 1,
        uid: 0,
        gid: 0,
        rdev: 0,
        blksize: 0,
        blocks: 0,
      };
    }
    if (directories.has(path)) {
      return {
        isFile: false,
        isDirectory: true,
        isSymlink: false,
        size: 0,
        mtime: mtimeMs,
        atime: mtimeMs,
        birthtime: mtimeMs,
        readonly: false,
        fileAttributes: null,
        dev: 0,
        ino: 0,
        mode: 0,
        nlink: 1,
        uid: 0,
        gid: 0,
        rdev: 0,
        blksize: 0,
        blocks: 0,
      };
    }
    throw new Error(`[e2e tauri mock] path not found: ${path}`);
  }

  function summarizeArgs(cmd: string, args: unknown, options: unknown): Record<string, unknown> {
    if (cmd === "plugin:fs|write_text_file" || cmd === "plugin:fs|write_file") {
      const path = decodePath(options);
      return { path, bytes: bytesOf(args).length };
    }
    if (args && typeof args === "object" && !Array.isArray(args)) {
      const summary: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(args as Record<string, unknown>)) {
        if (
          value === null ||
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        ) {
          summary[key] = value;
        } else if (
          Array.isArray(value) &&
          value.every((entry) => typeof entry === "string" || typeof entry === "number")
        ) {
          summary[key] = [...value];
        } else if (key === "options" && typeof value === "object" && value !== null) {
          summary[key] = value;
        } else {
          summary[key] = `[${typeof value}]`;
        }
      }
      return summary;
    }
    return {};
  }

  async function emitEvent(eventName: string, payload: unknown): Promise<void> {
    const current = [...(listeners.get(eventName) ?? [])];
    for (const entry of current) {
      const registered = callbacks.get(entry.handlerId);
      if (!registered) continue;
      if (registered.once) callbacks.delete(entry.handlerId);
      // Tauri invokes event callbacks without awaiting their return value. An
      // async close-requested handler stays pending until the in-app prompt is
      // answered, so awaiting it here would deadlock that prompt.
      void Promise.resolve(registered.callback({ event: eventName, id: entry.id, payload })).catch(
        () => undefined,
      );
    }
  }

  function handleInvoke(cmd: string, args: unknown, options: unknown): unknown {
    calls.push({ cmd, args: summarizeArgs(cmd, args, options) });

    switch (cmd) {
      case "indigo_port":
        return port;
      case "log_dir":
        return logDir;
      case "support_info":
        if (supportInfo === null) {
          throw new Error("[e2e tauri mock] support_info unavailable");
        }
        return { ...supportInfo, log_files: [...supportInfo.log_files] };
      case "plugin:dialog|open": {
        const call = (args as { options?: Record<string, unknown> } | undefined)?.options ?? {};
        openCalls.push(call);
        return openResults.length > 0 ? openResults.shift() : null;
      }
      case "plugin:dialog|save": {
        const call = (args as { options?: Record<string, unknown> } | undefined)?.options ?? {};
        saveCalls.push(call);
        return saveResults.length > 0 ? saveResults.shift() : null;
      }
      case "plugin:fs|read_text_file": {
        const path = String((args as { path: string }).path);
        return Array.from(fileBytes(path));
      }
      case "plugin:fs|read_file": {
        const path = String((args as { path: string }).path);
        return Array.from(fileBytes(path));
      }
      case "plugin:fs|write_text_file": {
        const path = decodePath(options);
        if (!path) throw new Error("[e2e tauri mock] write_text_file is missing its path");
        textFiles[path] = decoder.decode(bytesOf(args));
        delete binaryFiles[path];
        return null;
      }
      case "plugin:fs|write_file": {
        const path = decodePath(options);
        if (!path) throw new Error("[e2e tauri mock] write_file is missing its path");
        binaryFiles[path] = toBase64(bytesOf(args));
        delete textFiles[path];
        return null;
      }
      case "plugin:fs|mkdir": {
        const path = String((args as { path: string }).path);
        directories.add(path);
        return null;
      }
      case "plugin:fs|rename": {
        const { oldPath, newPath } = args as { oldPath: string; newPath: string };
        if (oldPath in textFiles) {
          textFiles[newPath] = textFiles[oldPath];
          delete textFiles[oldPath];
          delete binaryFiles[newPath];
        } else if (oldPath in binaryFiles) {
          binaryFiles[newPath] = binaryFiles[oldPath];
          delete binaryFiles[oldPath];
          delete textFiles[newPath];
        } else {
          throw new Error(`[e2e tauri mock] cannot rename missing path: ${oldPath}`);
        }
        return null;
      }
      case "plugin:fs|remove": {
        removePath(String((args as { path: string }).path));
        return null;
      }
      case "plugin:fs|stat": {
        return fileInfo(String((args as { path: string }).path));
      }
      case "plugin:fs|exists": {
        const path = String((args as { path: string }).path);
        return hasFile(path) || directories.has(path);
      }
      case "plugin:window|set_title": {
        windowTitle = String((args as { value: string }).value);
        return null;
      }
      case "plugin:window|destroy": {
        windowDestroyed = true;
        return null;
      }
      case "plugin:log|log": {
        const record = args as { level?: unknown; message?: unknown };
        logs.push({ level: String(record.level ?? ""), message: String(record.message ?? "") });
        return null;
      }
      case "plugin:opener|open_url": {
        openedUrls.push(String((args as { url: string }).url));
        return null;
      }
      case "plugin:path|resolve_directory": {
        return appDataDir;
      }
      case "plugin:path|join": {
        return joinPaths((args as { paths: string[] }).paths ?? []);
      }
      case "plugin:event|listen": {
        const eventName = String((args as { event: string }).event);
        const handlerId = Number((args as { handler: number }).handler);
        const id = nextEventId;
        nextEventId += 1;
        const entries = listeners.get(eventName) ?? [];
        entries.push({ id, handlerId });
        listeners.set(eventName, entries);
        return id;
      }
      case "plugin:event|unlisten": {
        const eventName = String((args as { event: string }).event);
        const id = Number((args as { eventId: number }).eventId);
        const entries = (listeners.get(eventName) ?? []).filter((entry) => entry.id !== id);
        listeners.set(eventName, entries);
        return null;
      }
      case "plugin:event|emit": {
        void emitEvent(
          String((args as { event: string }).event),
          (args as { payload?: unknown }).payload,
        );
        return null;
      }
      default:
        throw new Error(`[e2e tauri mock] unhandled Tauri command: ${cmd}`);
    }
  }

  const internals = {
    invoke: async (cmd: string, args?: unknown, options?: unknown): Promise<unknown> =>
      handleInvoke(cmd, args ?? {}, options),
    transformCallback: (callback: (payload: unknown) => unknown, once = false): number => {
      const id = nextCallbackId;
      nextCallbackId += 1;
      callbacks.set(id, { callback, once });
      return id;
    },
    unregisterCallback: (id: number): void => {
      callbacks.delete(id);
    },
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main", windowLabel: "main" },
    },
    callbacks,
    convertFileSrc: (filePath: string, protocol = "asset"): string =>
      `${protocol}://localhost/${encodeURIComponent(filePath)}`,
    plugins: {
      path: { sep: "/", delimiter: ":" },
    },
  };

  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    value: internals,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(window, "isTauri", {
    value: true,
    configurable: true,
    writable: true,
  });

  const bridge: TauriMockBridge = {
    queueOpen(result) {
      openResults.push(result);
    },
    queueSave(path) {
      saveResults.push(path);
    },
    setFile(path, text) {
      textFiles[path] = text;
      delete binaryFiles[path];
    },
    setBinaryFile(path, base64) {
      binaryFiles[path] = base64;
      delete textFiles[path];
    },
    removeFile(path) {
      removePath(path);
    },
    setPort(nextPort) {
      port = nextPort;
    },
    setLogDir(nextLogDir) {
      logDir = nextLogDir;
    },
    setSupportInfo(nextSupportInfo) {
      if (nextSupportInfo === null) {
        supportInfo = null;
        return;
      }
      const base = supportInfo ?? options.defaultSupportInfo;
      supportInfo = {
        ...base,
        ...nextSupportInfo,
        log_files:
          nextSupportInfo.log_files === undefined
            ? [...base.log_files]
            : [...nextSupportInfo.log_files],
      };
    },
    getFile(path) {
      return path in textFiles ? textFiles[path] : null;
    },
    getBinaryFileBase64(path) {
      return path in binaryFiles ? binaryFiles[path] : null;
    },
    getSnapshot() {
      return {
        port,
        logDir,
        supportInfo:
          supportInfo === null ? null : { ...supportInfo, log_files: [...supportInfo.log_files] },
        files: { ...textFiles },
        binaryFiles: { ...binaryFiles },
        directories: [...directories],
        openCalls: openCalls.map((call) => ({ ...call })),
        saveCalls: saveCalls.map((call) => ({ ...call })),
        calls: calls.map((call) => ({ cmd: call.cmd, args: { ...call.args } })),
        windowTitle,
        windowDestroyed,
        openedUrls: [...openedUrls],
        logs: [...logs],
      };
    },
    async emitWindowCloseRequested() {
      await emitEvent("tauri://close-requested", null);
    },
  };

  Object.defineProperty(window, "__zuroTauriMock", {
    value: bridge,
    configurable: true,
    writable: true,
  });
}

/**
 * Installs the mocked Tauri IPC boundary on `page` and returns its controller.
 *
 * Call before navigation; the fixture does this automatically. The init script
 * seeds the in-memory filesystem and dialog queues from `options` and resets on
 * each new page document.
 *
 * @param page - the Playwright page whose boundary is mocked.
 * @param options - initial files, port and dialog responses.
 * @returns a controller to drive the mock after the app has loaded.
 */
export async function installTauriMock(
  page: Page,
  options: TauriMockOptions = {},
): Promise<TauriMockController> {
  const seed = resolveTauriMockOptions(options);
  await page.addInitScript(initTauriMock, seed);

  return {
    async queueOpenResult(result) {
      await page.evaluate((value) => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { queueOpen(result: OpenDialogResult): void };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        bridge.queueOpen(value);
      }, result);
    },
    async queueSaveResult(path) {
      await page.evaluate((value) => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { queueSave(path: string | null): void };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        bridge.queueSave(value);
      }, path);
    },
    async setFile(path, text) {
      await page.evaluate(
        ({ target, contents }) => {
          const bridge = (
            window as unknown as {
              __zuroTauriMock?: { setFile(path: string, text: string): void };
            }
          ).__zuroTauriMock;
          if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
          bridge.setFile(target, contents);
        },
        { target: path, contents: text },
      );
    },
    async setBinaryFile(path, base64) {
      await page.evaluate(
        ({ target, contents }) => {
          const bridge = (
            window as unknown as {
              __zuroTauriMock?: { setBinaryFile(path: string, base64: string): void };
            }
          ).__zuroTauriMock;
          if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
          bridge.setBinaryFile(target, contents);
        },
        { target: path, contents: base64 },
      );
    },
    async removeFile(path) {
      await page.evaluate((target) => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { removeFile(path: string): void };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        bridge.removeFile(target);
      }, path);
    },
    async setPort(port) {
      await page.evaluate((nextPort) => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { setPort(port: number): void };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        bridge.setPort(nextPort);
      }, port);
    },
    async setLogDir(dir) {
      await page.evaluate((nextDir) => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { setLogDir(dir: string | null): void };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        bridge.setLogDir(nextDir);
      }, dir);
    },
    async setSupportInfo(info) {
      await page.evaluate((nextInfo) => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { setSupportInfo(info: Partial<SupportInfo> | null): void };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        bridge.setSupportInfo(nextInfo);
      }, info);
    },
    async openedUrls() {
      return page.evaluate(() => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { getSnapshot(): TauriMockSnapshot };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        return bridge.getSnapshot().openedUrls;
      });
    },
    async getFile(path) {
      return page.evaluate((target) => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { getFile(path: string): string | null };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        return bridge.getFile(target);
      }, path);
    },
    async getBinaryFileBase64(path) {
      return page.evaluate((target) => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { getBinaryFileBase64(path: string): string | null };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        return bridge.getBinaryFileBase64(target);
      }, path);
    },
    async getCalls() {
      return page.evaluate(() => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { getSnapshot(): TauriMockSnapshot };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        return bridge.getSnapshot().calls;
      });
    },
    async snapshot() {
      return page.evaluate(() => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { getSnapshot(): TauriMockSnapshot };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        return bridge.getSnapshot();
      });
    },
    async emitWindowCloseRequested() {
      await page.evaluate(async () => {
        const bridge = (
          window as unknown as {
            __zuroTauriMock?: { emitWindowCloseRequested(): Promise<void> };
          }
        ).__zuroTauriMock;
        if (!bridge) throw new Error("[e2e] Tauri mock is not installed.");
        await bridge.emitWindowCloseRequested();
      });
    },
  };
}
