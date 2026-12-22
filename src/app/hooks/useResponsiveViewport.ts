/**
 * Responsive viewport and on-screen keyboard wiring for the app shell
 * (ADR 0021, `docs/planning/contracts.md` §5.3.6).
 *
 * The hook tracks `window.visualViewport` resize/scroll and mirrors the visible
 * height and top offset into the `--zuro-viewport-height` and
 * `--zuro-viewport-offset-top` CSS custom properties. The shell, backstage and
 * dialogs use those variables instead of a fixed `100vh`, so an on-screen
 * keyboard never covers the focused field or sticky dialog actions.
 *
 * It also listens for `focusin` and scrolls a focused input, textarea, select
 * or contenteditable into the visible area when the virtual keyboard or a
 * scrollable dialog body would hide it. Desktop fine-pointer behavior is
 * unchanged because the variables resolve to the normal viewport and the
 * scroll only runs when the field is actually outside the visible area.
 */

import { useEffect } from "react";

/** Form fields that can open an on-screen keyboard. */
const FIELD_SELECTOR =
  "input, textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox']";

/** Keep a focused field a little clear of the visible viewport edges. */
const VISIBLE_MARGIN_PX = 16;

/** Mirrors the visual viewport into the CSS custom properties. */
function syncViewportVariables(): void {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const height = viewport?.height ?? window.innerHeight;
  const offsetTop = viewport?.offsetTop ?? 0;
  root.style.setProperty("--zuro-viewport-height", `${height}px`);
  root.style.setProperty("--zuro-viewport-offset-top", `${offsetTop}px`);
}

/** Returns the focused field for a focus event target, or `null`. */
function fieldFromTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const field = target.closest<HTMLElement>(FIELD_SELECTOR);
  if (!field) return null;
  if (field instanceof HTMLInputElement) {
    if (field.type === "checkbox" || field.type === "radio" || field.type === "range") return null;
  }
  if (field.getAttribute("contenteditable") === "false") return null;
  return field;
}

/** Scrolls a focused field into the visible area above the keyboard. */
function scrollFieldIntoView(field: HTMLElement): void {
  if (typeof field.scrollIntoView !== "function") return;
  const viewport = window.visualViewport;
  const visibleTop = viewport?.offsetTop ?? 0;
  const visibleBottom = visibleTop + (viewport?.height ?? window.innerHeight);
  const rect = field.getBoundingClientRect();
  if (
    rect.top < visibleTop + VISIBLE_MARGIN_PX ||
    rect.bottom > visibleBottom - VISIBLE_MARGIN_PX
  ) {
    field.scrollIntoView({ block: "center", inline: "nearest" });
  }
}

/**
 * Binds the responsive viewport variables and focused-field visibility to the
 * document for the lifetime of the app shell. It owns no React state and
 * removes its listeners on unmount.
 */
export function useResponsiveViewport(): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    let frame: number | null = null;

    const scheduleFieldVisible = () => {
      const field = fieldFromTarget(document.activeElement);
      if (!field) return;
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = null;
        scrollFieldIntoView(field);
      });
    };

    const handleViewportChange = () => {
      syncViewportVariables();
      scheduleFieldVisible();
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (!fieldFromTarget(event.target)) return;
      scheduleFieldVisible();
    };

    syncViewportVariables();
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("focusin", handleFocusIn);
    viewport?.addEventListener("resize", handleViewportChange);
    viewport?.addEventListener("scroll", syncViewportVariables);

    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("focusin", handleFocusIn);
      viewport?.removeEventListener("resize", handleViewportChange);
      viewport?.removeEventListener("scroll", syncViewportVariables);
      document.documentElement.style.removeProperty("--zuro-viewport-height");
      document.documentElement.style.removeProperty("--zuro-viewport-offset-top");
    };
  }, []);
}
