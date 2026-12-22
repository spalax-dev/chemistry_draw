/**
 * The backstage overlay: the app's start surface (`docs/architecture.md` §5.11,
 * `docs/conventions.md` §6.8).
 *
 * It is one full-window `role="dialog"` above the tab strip and Ketcher, not a
 * route or a second editor. The top bar carries the product title `Zuro` next
 * to the logo. The rail is a `nav` of real buttons with roving focus; focus
 * moves in on open, stays inside while open and returns to the trigger on
 * close. Escape closes it; the rail's Back to editor is the only top-level
 * exit control (the Welcome pane offers Back to editor for an open document).
 * Sections are presentational; `App` owns every command and data source.
 *
 * Responsive backstage (ADR 0021): below the desktop breakpoint the same
 * rail + pane collapses to a single pane with the section nav shown as a
 * horizontally scrollable compact selector above the active pane. All four
 * sections stay reachable, Welcome remains the default, Models still opens the
 * real `ModelSetupDialog` above the overlay, and the focus trap/Escape/Back to
 * editor semantics are unchanged. Safe-area padding and the visual viewport
 * height keep the overlay inside notches and above the on-screen keyboard.
 */

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import {
  BACKSTAGE_SECTIONS,
  DEFAULT_BACKSTAGE_SECTION,
  normalizeSection,
  type BackstageSectionId,
} from "../../core/backstage";
import type { LibraryTemplate } from "../../core/templateLibrary";
import type { RecentRow } from "../../services/recentLoader";
import type { TabSet, TabState } from "../../core/tabs";
import { Button } from "../Button";
import { AboutSection } from "./AboutSection";
import { ModelsSection } from "./ModelsSection";
import { OpenSection } from "./OpenSection";
import type { SupportSectionProps } from "./SupportSection";
import { WelcomeSection } from "./WelcomeSection";
import { tokens } from "../tokens";

/**
 * Props for {@link Backstage}. Every command is a callback owned by `App`; the
 * data props (`templates`, `recentStructures`, versions, tabs) are read-only
 * inputs the overlay renders, with `templatesLoading` /
 * `recentStructuresLoading` controlling the skeleton and loading rows.
 */
export interface BackstageProps {
  onClose: () => void;
  onNew: () => void;
  onImport: () => void;
  onOpen: () => void;
  /** Loads a library entry into a new tab; wired by `App`. */
  onTemplate: (template: LibraryTemplate) => void;
  /** Closes the backstage and opens Ketcher's Structure Library. */
  onMoreTemplates: () => void;
  /** Opens the model setup dialog from the Models rail; absent on 0.x. */
  onOpenModels?: () => void;
  /** The real Structure Library entries; empty until `App` reads the providers. */
  templates?: LibraryTemplate[];
  /** True while `App` builds that library after paint; Welcome paints skeletons. */
  templatesLoading?: boolean;
  /** Ketcher's preview renderer; absent until `App` wires `generateImage`. */
  renderPreview?: (ket: string) => Promise<string>;
  /** Whether the editor can load a structure; template cards stay inert until it can. */
  editorReady: boolean;
  /** Welcome's and Open's Recent structures rows; empty until `App` loads them. */
  recentStructures?: RecentRow[];
  /** True while `App` builds those rows. */
  recentStructuresLoading?: boolean;
  onOpenRecent: (path: string) => void;
  onRemoveRecent: (path: string) => void;
  tabs: TabSet;
  /** Resolves the visible name of one tab from the tab-naming state. */
  resolveTabName?: (tab: TabState) => string;
  onSwitchTab: (id: string) => void;
  /** From `GET /v2/info`; `null` until the sidecar answers. */
  indigoVersion: string | null;
  /** The actually bound sidecar port from `api_path`. */
  indigoPort: number | null;
  appVersion: string;
  /** Local diagnostics, log location, recent errors and feedback actions. */
  support?: SupportSectionProps;
  /** Reports that the user opened the About pane so support data can refresh. */
  onAboutOpen?: () => void;
}

const FOCUSABLE = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

const OVERLAY: CSSProperties = {
  position: "fixed",
  top: "var(--zuro-viewport-offset-top, 0px)",
  left: 0,
  right: 0,
  height: "var(--zuro-viewport-height, 100vh)",
  // Above the editor and its dialogs; document dialogs raise themselves above
  // the backstage so Save As / Export still work from this view.
  zIndex: tokens.zIndex.backstage,
  display: "flex",
  flexDirection: "column",
  background: tokens.color.surface,
  color: tokens.color.text,
  fontFamily: tokens.fontFamily,
  fontSize: tokens.fontSize.body,
};

const TOP_BAR: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  flex: "0 0 auto",
  height: "var(--zuro-backstage-topbar-height, 56px)",
  padding: "0 16px",
  boxSizing: "border-box",
  background: tokens.color.surface,
  borderBottom: `${tokens.borderWidth} solid ${tokens.color.border}`,
};

const LOGO: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flex: "0 0 auto",
  width: 28,
  height: 28,
  borderRadius: tokens.dialog.radius,
  background: tokens.color.accent,
  color: tokens.color.surface,
};

const BRAND: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: 6,
  minWidth: 0,
};

const TITLE: CSSProperties = {
  margin: 0,
  fontSize: tokens.fontSize.title,
  fontWeight: 500,
  color: tokens.color.text,
};

const BODY: CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  flex: "1 1 auto",
  minHeight: 0,
};

const RAIL: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  flex: "0 0 260px",
  width: 260,
  boxSizing: "border-box",
  padding: "12px 0",
  background: tokens.color.surfaceSubtle,
  borderRight: `${tokens.borderWidth} solid ${tokens.color.border}`,
};

const RAIL_LABEL: CSSProperties = {
  padding: "0 16px 8px",
  fontSize: 10,
  fontWeight: 600,
  letterSpacing: "0.08em",
  lineHeight: 1.4,
  textTransform: "uppercase",
  color: tokens.color.muted,
};

const RAIL_LIST: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  flex: "1 1 auto",
  minHeight: 0,
  overflowY: "auto",
};

const RAIL_FOOTER: CSSProperties = {
  padding: "12px 16px 0",
  marginTop: 12,
};

const CONTENT: CSSProperties = {
  flex: "1 1 auto",
  minWidth: 0,
  minHeight: 0,
  overflowY: "auto",
  boxSizing: "border-box",
  padding: "var(--zuro-backstage-content-padding, 24px)",
  background: tokens.color.surface,
};

/** A rail button's colour changes with its active state; the bar is the marker. */
function railButtonStyle(active: boolean): CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    width: "100%",
    padding: "10px 16px 10px 13px",
    boxSizing: "border-box",
    border: "none",
    borderLeft: `3px solid ${active ? tokens.color.accent : "transparent"}`,
    background: active ? tokens.color.surface : "transparent",
    fontFamily: tokens.fontFamily,
    fontSize: tokens.fontSize.body,
    fontWeight: active ? 500 : 400,
    lineHeight: 1.4,
    color: active ? tokens.color.link : tokens.color.textSecondary,
    textAlign: "left",
    cursor: "pointer",
    outlineColor: tokens.color.accent,
    outlineOffset: "-2px",
  };
}

const ICON: CSSProperties = { flex: "0 0 auto" };

const ICON_PROPS = {
  width: 16,
  height: 16,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
  focusable: "false",
} as const;

/** The 16 px `currentColor` line icon that precedes each rail label (§5.11). */
function SectionIcon({ id }: { id: BackstageSectionId }) {
  switch (id) {
    case "welcome":
      return (
        <svg {...ICON_PROPS} style={ICON}>
          <path d="M2.5 7.5 8 2.5l5.5 5" />
          <path d="M4 6.8v6.7h8V6.8" />
        </svg>
      );
    case "open":
      return (
        <svg {...ICON_PROPS} style={ICON}>
          <path d="M2 12.5V4h4.2l1.3 2h5v2" />
          <path d="M2 12.5 4 7h10l-2 5.5z" />
        </svg>
      );
    case "models":
      return (
        <svg {...ICON_PROPS} style={ICON}>
          <path d="M8 1.8 14 5v6L8 14.2 2 11V5z" />
          <path d="M2 5l6 3 6-3" />
          <path d="M8 8v6.2" />
        </svg>
      );
    case "about":
      return (
        <svg {...ICON_PROPS} style={ICON}>
          <circle cx={8} cy={8} r={6} />
          <path d="M8 7.3v3.9" />
          <path d="M8 4.7v.01" />
        </svg>
      );
  }
}

/** A safe default until `App` passes Ketcher's `generateImage` renderer. */
function unavailablePreview(): Promise<string> {
  return Promise.reject(new Error("Template preview renderer is not wired"));
}

/**
 * Renders the full-window backstage: the branded top bar, the roving-focus
 * section rail and the selected pane (Welcome, Open, Models or About).
 */
export function Backstage({
  onClose,
  onNew,
  onImport,
  onOpen,
  onTemplate,
  onMoreTemplates,
  onOpenModels,
  templates = [],
  templatesLoading = false,
  renderPreview = unavailablePreview,
  editorReady,
  recentStructures = [],
  recentStructuresLoading = false,
  onOpenRecent,
  onRemoveRecent,
  tabs,
  resolveTabName,
  onSwitchTab,
  indigoVersion,
  indigoPort,
  appVersion,
  support,
  onAboutOpen,
}: BackstageProps) {
  const titleId = useId();
  const overlayRef = useRef<HTMLDivElement>(null);
  const railRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [section, setSection] = useState<BackstageSectionId>(DEFAULT_BACKSTAGE_SECTION);
  // One normalized value drives both the pane and the rail highlight, so a stale
  // or unknown id falls back to Welcome in both places at once.
  const current = normalizeSection(section);

  // Focus the active rail item on open and return to the trigger on close.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    railRefs.current[0]?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  function focusableElements(): HTMLElement[] {
    const root = overlayRef.current;
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (element) => !element.hasAttribute("disabled") && element.tabIndex >= 0,
    );
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }

    if (event.key !== "Tab") return;

    const root = overlayRef.current;
    const items = focusableElements();
    if (items.length === 0) {
      event.preventDefault();
      root?.focus();
      return;
    }

    const first = items[0];
    const last = items[items.length - 1];
    const current = document.activeElement;
    const inside = root !== null && current !== null && root.contains(current);

    if (event.shiftKey && (!inside || current === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || current === last)) {
      event.preventDefault();
      first.focus();
    }
  }

  /** Moves the roving focus and selects the section the rail button stands for. */
  function moveRailFocus(index: number): void {
    const count = BACKSTAGE_SECTIONS.length;
    const target = BACKSTAGE_SECTIONS[(index + count) % count];
    setSection(target.id);
    if (target.id === "about") onAboutOpen?.();
    railRefs.current[(index + count) % count]?.focus();
  }

  function handleRailKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        moveRailFocus(index + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        moveRailFocus(index - 1);
        break;
      case "Home":
        event.preventDefault();
        moveRailFocus(0);
        break;
      case "End":
        event.preventDefault();
        moveRailFocus(BACKSTAGE_SECTIONS.length - 1);
        break;
      default:
        break;
    }
  }

  function renderSection() {
    switch (current) {
      case "open":
        return (
          <OpenSection
            recentStructures={recentStructures}
            recentStructuresLoading={recentStructuresLoading}
            onOpenRecent={onOpenRecent}
            onRemoveRecent={onRemoveRecent}
            tabs={tabs}
            resolveTabName={resolveTabName}
            onSwitchTab={onSwitchTab}
          />
        );
      case "models":
        return <ModelsSection onOpenModels={onOpenModels} />;
      case "about":
        return (
          <AboutSection
            appVersion={appVersion}
            indigoVersion={indigoVersion}
            indigoPort={indigoPort}
            support={support}
          />
        );
      case "welcome":
      // An unknown or stale id normalizes to Welcome, so both share this pane.
      // falls through
      default:
        return (
          <WelcomeSection
            onNew={onNew}
            onImport={onImport}
            onOpen={onOpen}
            onTemplate={onTemplate}
            onMoreTemplates={onMoreTemplates}
            tabs={tabs}
            onBackToEditor={onClose}
            templates={templates}
            templatesLoading={templatesLoading}
            renderPreview={renderPreview}
            disabled={!editorReady}
            resolveTabName={resolveTabName}
            recentStructures={recentStructures}
            recentStructuresLoading={recentStructuresLoading}
            onOpenRecent={onOpenRecent}
          />
        );
    }
  }

  return (
    <div
      ref={overlayRef}
      className="zuro-backstage"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      style={OVERLAY}
    >
      <header style={TOP_BAR}>
        <span aria-hidden="true" style={LOGO}>
          <svg focusable="false" width={18} height={18} viewBox="0 0 256 256" fill="currentColor">
            <g transform="translate(128 128) scale(1.12) translate(-128 -128)">
              <path d="m 68,65 a 21,21 0 0 0 -21,21 21,21 0 0 0 21,21 c 9.431034,0 14.878012,2.63278 21.607422,8.24805 6.72941,5.61527 13.746098,14.72265 21.496098,25.22265 7.75,10.5 16.23331,22.39262 28.3789,32.52735 C 151.62801,183.13278 168.43103,191 188,191 a 21,21 0 0 0 21,-21 21,21 0 0 0 -21,-21 c -9.43103,0 -14.87801,-2.63278 -21.60742,-8.24805 -6.72941,-5.61527 -13.7461,-14.72265 -21.4961,-25.22265 -7.75,-10.5 -16.23331,-22.392616 -28.3789,-32.527347 C 104.37199,72.867222 87.568966,65 68,65 Z" />
              <circle cx={190} cy={86} r={18} />
            </g>
          </svg>
        </span>
        <div style={BRAND}>
          <h1 id={titleId} style={TITLE}>
            Zuro
          </h1>
        </div>
      </header>

      <div className="zuro-backstage-body" style={BODY}>
        <nav className="zuro-backstage-rail" aria-label="Backstage sections" style={RAIL}>
          <div style={RAIL_LABEL}>File operations</div>
          <div className="zuro-backstage-rail-list" style={RAIL_LIST}>
            {BACKSTAGE_SECTIONS.map((entry, index) => {
              const active = entry.id === current;
              return (
                <button
                  key={entry.id}
                  ref={(node) => {
                    railRefs.current[index] = node;
                  }}
                  className="zuro-rail-button"
                  type="button"
                  aria-current={active ? "page" : undefined}
                  tabIndex={active ? 0 : -1}
                  onClick={() => {
                    setSection(entry.id);
                    if (entry.id === "about") onAboutOpen?.();
                  }}
                  onKeyDown={(event) => handleRailKeyDown(event, index)}
                  style={railButtonStyle(active)}
                >
                  <SectionIcon id={entry.id} />
                  {entry.label}
                </button>
              );
            })}
          </div>
          <div style={RAIL_FOOTER}>
            <Button style={{ width: "100%" }} onClick={onClose}>
              Back to editor
            </Button>
          </div>
        </nav>

        <main className="zuro-backstage-content" style={CONTENT}>
          {renderSection()}
        </main>
      </div>
    </div>
  );
}
