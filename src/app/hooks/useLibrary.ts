/**
 * Structure Library state for the application shell.
 *
 * It owns the real library entries and the ref the retry effect reads without a
 * dependency, the deferred first read once the editor is ready, the retry when
 * a later backstage open finds an empty build, and the preview renderer that
 * turns one entry's KET into an object URL through the mounted editor. It
 * contains no domain decisions: the backstage controller decides when to insert
 * an entry and the mapper in `templateLibrary.ts` owns the entry rules; this
 * hook only loads, caches and previews the values.
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Ketcher } from "ketcher-core";

import { libraryBuild, loadLibraryTemplates } from "../../services/structureLibrary";
import { previewKetWithoutSgroups, type LibraryTemplate } from "../../core/templateLibrary";

/** The state the library reads and previews are keyed on. */
export interface UseLibraryOptions {
  /** The editor reported ready, so the deferred read may start. */
  ready: boolean;
  /** The backstage is open, so an empty build may be retried. */
  backstageOpen: boolean;
  /** The mounted editor, read through its ref so the effects keep their deps. */
  ketcherRef: MutableRefObject<Ketcher | null>;
}

/** The library entries and the preview renderer the shell renders. */
export interface UseLibraryResult {
  /**
   * The real Structure Library entries, `null` until the deferred build lands
   * (§5.11). Welcome paints skeletons meanwhile and later opens reuse the cache.
   */
  templates: LibraryTemplate[] | null;
  /** Renders one entry's KET to a preview object URL through Ketcher. */
  renderTemplatePreview: (ket: string) => Promise<string>;
}

/**
 * Binds the shell's Structure Library state.
 *
 * @param options the readiness and backstage flags and the mounted editor ref.
 * @returns the library entries and the preview renderer.
 */
export function useLibrary({
  ready,
  backstageOpen,
  ketcherRef,
}: UseLibraryOptions): UseLibraryResult {
  /**
   * The real Structure Library entries, `null` until the deferred build lands
   * (§5.11). Welcome paints skeletons meanwhile and later opens reuse the cache.
   */
  const [templates, setTemplates] = useState<LibraryTemplate[] | null>(null);
  /** Mirrors `templates` so the retry effect reads it without a dependency. */
  const templatesRef = useRef<LibraryTemplate[] | null>(null);

  // The library is read once the editor reports ready, after paint.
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

  // A later backstage open retries an empty library build. The effect is keyed
  // on the open flag and readiness, never on `templates`, so an again-empty
  // read cannot loop; `libraryBuild` makes a concurrent retry a no-op and
  // `templates` returns to `null` so the skeletons stay while the retry runs.
  useEffect(() => {
    if (!backstageOpen || !ready) return;
    if (libraryBuild !== null) return;
    const current = templatesRef.current;
    if (current === null || current.length > 0) return;

    templatesRef.current = null;
    setTemplates(null);
    void loadLibraryTemplates().then((entries) => {
      templatesRef.current = entries;
      setTemplates(entries);
    });
  }, [backstageOpen, ready]);

  /**
   * Renders one library entry's KET to a preview object URL through Ketcher.
   * Only the copy drops its SGroups: the card still inserts the original KET.
   */
  const renderTemplatePreview = useCallback(
    async (ket: string): Promise<string> => {
      const ketcher = ketcherRef.current;
      if (!ketcher) throw new Error("The editor is not ready to render a template preview.");
      const previewKet = previewKetWithoutSgroups(ket);
      const image = await ketcher.generateImage(previewKet, { outputFormat: "svg" });
      return URL.createObjectURL(image);
    },
    [ketcherRef],
  );

  return { templates, renderTemplatePreview };
}
