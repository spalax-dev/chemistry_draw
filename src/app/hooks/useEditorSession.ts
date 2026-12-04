/**
 * Editor-session state for the application shell.
 *
 * It owns the lifecycle values around the single mounted Ketcher instance: the
 * readiness flag, the resolved sidecar base and its `RemoteStructServiceProvider`,
 * the Indigo version/port info, the editor ref, the autosave scheduler ref and
 * the closing/busy/loading guards, the last-reported error mirror, and the two
 * callbacks that open and report through the editor (`handleInit`,
 * `handleError`). It contains no domain decisions: the command modules decide
 * what to load, save, close or export and only read the refs this hook owns.
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { RemoteStructServiceProvider, type Ketcher } from "ketcher-core";
import { message } from "@tauri-apps/plugin-dialog";

import { friendly } from "../../core/errorText";
import { describeStartup, type StartupStatus } from "../../core/startup";
import { resolveApiBase, type IndigoInfo } from "../../services/indigoApi";
import { applyKetcherAppOptions } from "../../services/ketcherOptions";
import type { AutosaveScheduler } from "../../core/autosave";

/** The editor state, refs and callbacks the shell and the command factories share. */
export interface UseEditorSessionResult {
  /** The mounted editor reported ready (Ketcher `onInit` fired). */
  ready: boolean;
  /** The server-backed struct provider, `null` until the sidecar base resolves. */
  provider: RemoteStructServiceProvider | null;
  /** The Indigo version and port the sidecar reported. */
  indigoInfo: IndigoInfo;
  /** Startup state (`connecting`/`ready`/`unavailable`) and its message. */
  startup: StartupStatus;
  /** The resolved sidecar base (`http://127.0.0.1:<port>/v2/`), null until ready. */
  apiBase: string | null;
  /** The mounted editor, read synchronously by the command factories. */
  ketcherRef: MutableRefObject<Ketcher | null>;
  /** The per-tab autosave scheduler while the editor is wired, else `null`. */
  schedulerRef: MutableRefObject<AutosaveScheduler | null>;
  /** A save/file command is running. */
  busyRef: MutableRefObject<boolean>;
  /** A close is in progress, so change events must not dirty a tab. */
  closingRef: MutableRefObject<boolean>;
  /** True while a programmatic `setMolecule` runs; change events are ignored. */
  loadingRef: MutableRefObject<boolean>;
  /** The last reported error and when it was shown, used to dedupe messages. */
  lastError: MutableRefObject<{ msg: string; at: number }>;
  /** Stores the mounted editor, enables server mode and marks the session ready. */
  handleInit: (ketcher: Ketcher) => void;
  /** Reports an editor error once, with the friendly hint when one exists. */
  handleError: (raw: unknown) => void;
}

/**
 * Binds the shell's editor-session state and the resolve effect.
 *
 * The resolve effect runs once: it asks `resolveApiBase` for the sidecar base,
 * stores it with the Indigo info and builds the `RemoteStructServiceProvider`
 * the editor and the recent previews share.
 *
 * @returns the readiness/provider state, the refs and the two editor callbacks.
 */
export function useEditorSession(): UseEditorSessionResult {
  const [ready, setReady] = useState(false);
  const [provider, setProvider] = useState<RemoteStructServiceProvider | null>(null);
  const [indigoInfo, setIndigoInfo] = useState<IndigoInfo>({ version: null, port: null });
  /** Discovery state; starts `connecting` and settles on the resolve result. */
  const [startup, setStartup] = useState<StartupStatus>(() => describeStartup(null));
  /** The resolved sidecar base (`http://127.0.0.1:<port>/v2/`), null until ready. */
  const [apiBase, setApiBase] = useState<string | null>(null);

  const ketcherRef = useRef<Ketcher | null>(null);
  const busyRef = useRef(false);
  const closingRef = useRef(false);
  /** True while a programmatic `setMolecule` runs; change events are ignored. */
  const loadingRef = useRef(false);
  const schedulerRef = useRef<AutosaveScheduler | null>(null);
  const lastError = useRef<{ msg: string; at: number }>({ msg: "", at: 0 });

  /** Resolves the sidecar base once and builds the shared struct provider. */
  useEffect(() => {
    let cancelled = false;
    resolveApiBase().then(({ apiBase, info, available }) => {
      if (cancelled) return;
      console.info("[chemistry-draw] Indigo API:", apiBase);
      setApiBase(apiBase);
      setProvider(new RemoteStructServiceProvider(apiBase));
      setIndigoInfo(info);
      setStartup(describeStartup(available));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Stores the editor, enables server mode through the option adapter, marks ready. */
  const handleInit = useCallback((ketcher: Ketcher) => {
    ketcherRef.current = ketcher;
    // Ketcher 3.21 narrowed `editor.options()` to render options: `app` is
    // Redux store state, read by the server-backed toolbar controls. Enable
    // server mode through the option-store adapter instead of rebuilding the
    // render; the canvas, selection and undo history are left untouched.
    if (!applyKetcherAppOptions(ketcher, { server: true })) {
      console.warn(
        "[chemistry-draw] could not enable Ketcher server mode; server-backed controls stay disabled.",
      );
    }
    setReady(true);
  }, []);

  /** Reports an editor error, deduped within five seconds; falls back to `alert`. */
  const handleError = useCallback((raw: unknown) => {
    const msg = typeof raw === "string" ? raw : String(raw);
    console.error("Ketcher error:", msg);
    const now = Date.now();
    if (msg === lastError.current.msg && now - lastError.current.at < 5000) return;
    lastError.current = { msg, at: now };
    const hint = friendly(msg);
    const text = hint || msg;
    const title = hint ? "Structure problem" : "Error";
    message(text, { title, kind: "error" }).catch(() => {
      alert(`${title}: ${text}`);
    });
  }, []);

  return {
    ready,
    provider,
    indigoInfo,
    startup,
    apiBase,
    ketcherRef,
    schedulerRef,
    busyRef,
    closingRef,
    loadingRef,
    lastError,
    handleInit,
    handleError,
  };
}
