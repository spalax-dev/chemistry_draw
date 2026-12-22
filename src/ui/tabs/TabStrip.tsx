/**
 * The document tab strip: the only app-rendered chrome above Ketcher
 * (`docs/conventions.md` §6.6). It manages tabs only — it never mounts a second
 * editor and never runs a document command.
 *
 * Labels come from the resolved tab naming supplied by the shell (ADR 0020,
 * `docs/planning/contracts.md` §5.2): saved file context wins over the
 * automatic curated/cached/online/descriptor layers, and an empty canvas reads
 * `Untitled`. The strip shows a dirty dot instead of `tabTitle`'s asterisk.
 * The `title` tooltip and the tab's accessible label both name the layer that
 * supplied the visible name; there is no inline rename field or candidate
 * picker — the user renames by saving through Save As.
 *
 * Responsive strip (ADR 0021): the tab list itself scrolls horizontally and
 * never wraps; Home and the File button stay fixed before it. Below the
 * desktop breakpoint `responsive.css` narrows the compact labels, the active
 * tab is scrolled into view on activation, and `(pointer: coarse)` keeps the
 * strip tall enough for 44px targets and the close control tappable without
 * hover.
 */

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { namingTooltip, type ResolvedTabNaming } from "../../core/tabNaming";
import type { TabSet, TabState } from "../../core/tabs";
import { HomeButton } from "./HomeButton";
import { tokens } from "../tokens";

/**
 * Props for {@link TabStrip}: the backstage hook, optional `leading` chrome
 * (the File button), the tab set and the activate / close / new callbacks.
 */
export interface TabStripProps {
  /** Opens the backstage; the home button is the first control of the strip. */
  onOpenBackstage: () => void;
  /** Rendered after the home button, before the tabs (the File button). */
  leading?: ReactNode;
  tabSet: TabSet;
  /**
   * Resolves the visible tab name and the layer that supplied it (saved file,
   * curated/cached/online common name, local descriptor or `Untitled`).
   */
  namingForTab: (tab: TabState) => ResolvedTabNaming;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
}

const STRIP: CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  gap: 0,
  flex: "0 0 auto",
  height: "var(--zuro-tabstrip-height, 36px)",
  boxSizing: "border-box",
  padding: "4px 6px 0",
  background: tokens.tab.content,
  boxShadow: `inset 0 -1px 0 ${tokens.tab.border}`,
  overflowX: "hidden",
  overflowY: "hidden",
  flexWrap: "nowrap",
  whiteSpace: "nowrap",
  fontFamily: tokens.fontFamily,
  fontSize: `var(--zuro-tab-font-size, ${tokens.tab.fontSize})`,
};

const LEADING: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  flex: "0 0 auto",
  height: "100%",
  marginRight: 4,
};

/** The home button sits before the File menu and is not part of a tablist. */
const HOME: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  flex: "0 0 auto",
  height: "100%",
  marginRight: 2,
};

/**
 * The `role="tablist"` scope excludes the File button: a tablist may only own
 * tabs, so the File menu sits in the strip container next to it
 * (`docs/conventions.md` §6.5, §6.6).
 */
const TABLIST: CSSProperties = {
  display: "flex",
  alignItems: "stretch",
  flex: "1 1 auto",
  minWidth: 0,
  height: "100%",
  overflowX: "auto",
  overflowY: "hidden",
  flexWrap: "nowrap",
  whiteSpace: "nowrap",
};

const LABEL: CSSProperties = {
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const DOT: CSSProperties = {
  display: "inline-block",
  flex: "0 0 auto",
  width: 6,
  height: 6,
  borderRadius: tokens.tab.radius,
  background: tokens.tab.dirty,
};

interface TabItemProps {
  tab: TabState;
  /** Resolved visible name and supplying naming layer. */
  naming: ResolvedTabNaming;
  active: boolean;
  onActivate: () => void;
  onClose: () => void;
  /** ArrowLeft/ArrowRight move the roving focus to the neighbouring tab. */
  onNavigate: (direction: 1 | -1) => void;
  register: (node: HTMLDivElement | null) => void;
}

function TabItem({ tab, naming, active, onActivate, onClose, onNavigate, register }: TabItemProps) {
  const [hovered, setHovered] = useState(false);
  const [closeHovered, setCloseHovered] = useState(false);
  const label = naming.name;
  const layerText = namingTooltip(naming);
  const ariaLabel = tab.dirty
    ? `${label}, ${layerText}, unsaved changes`
    : `${label}, ${layerText}`;
  const title = tab.dirty ? `${label} — ${layerText} — unsaved changes` : `${label} — ${layerText}`;
  const closeVisible = active || hovered || closeHovered;

  const style: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    position: "relative",
    flex: "0 0 auto",
    maxWidth: "var(--zuro-tab-max-width, 220px)",
    minWidth: "var(--zuro-tab-min-width, 0px)",
    height: "100%",
    padding: "var(--zuro-tab-padding, 0 6px 0 10px)",
    boxSizing: "border-box",
    borderTop: `${tokens.borderWidth} solid ${tokens.tab.border}`,
    borderLeft: `${tokens.borderWidth} solid ${tokens.tab.border}`,
    borderRight: `${tokens.borderWidth} solid ${tokens.tab.border}`,
    // Inactive tabs draw the separator under their own width; the active tab is
    // the white workspace and must leave the line open (`docs/conventions.md` §6.6).
    borderBottom: active ? "none" : `${tokens.borderWidth} solid ${tokens.tab.border}`,
    borderTopLeftRadius: tokens.tab.radius,
    borderTopRightRadius: tokens.tab.radius,
    background: active ? tokens.tab.active : tokens.tab.regular,
    color: hovered && !active ? tokens.tab.hover : tokens.tab.text,
    fontWeight: active ? 500 : 400,
    cursor: "pointer",
    userSelect: "none",
  };

  return (
    <div
      ref={register}
      className="zuro-tab"
      role="tab"
      aria-selected={active}
      aria-label={ariaLabel}
      tabIndex={active ? 0 : -1}
      title={title}
      style={style}
      onClick={onActivate}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onAuxClick={(event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault();
          onNavigate(event.key === "ArrowRight" ? 1 : -1);
          return;
        }
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onActivate();
      }}
    >
      <span style={LABEL}>{label}</span>
      {tab.dirty ? <span aria-hidden="true" style={DOT} /> : null}
      <button
        type="button"
        className="zuro-tab-close"
        aria-label={`Close ${label}`}
        title={`Close ${label}`}
        tabIndex={-1}
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
        onMouseEnter={() => setCloseHovered(true)}
        onMouseLeave={() => setCloseHovered(false)}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          flex: "0 0 auto",
          width: 16,
          height: 16,
          padding: 0,
          border: "none",
          background: "transparent",
          borderRadius: tokens.tab.radius,
          color: closeHovered ? tokens.tab.hover : tokens.tab.text,
          fontSize: 14,
          lineHeight: 1,
          cursor: "pointer",
          opacity: closeVisible ? 1 : 0,
          pointerEvents: closeVisible ? "auto" : "none",
        }}
      >
        ×
      </button>
    </div>
  );
}

function NewTabButton({ onNew }: { onNew: () => void }) {
  const [hovered, setHovered] = useState(false);

  return (
    <button
      type="button"
      className="zuro-tab-new"
      aria-label="New tab"
      title="New tab"
      onClick={onNew}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        flex: "0 0 auto",
        alignSelf: "center",
        width: 28,
        height: 26,
        marginLeft: 4,
        padding: 0,
        border: "none",
        background: "transparent",
        borderRadius: tokens.tab.radius,
        color: hovered ? tokens.tab.hover : tokens.tab.text,
        fontSize: 18,
        lineHeight: 1,
        cursor: "pointer",
      }}
    >
      +
    </button>
  );
}

/** Top-of-window tab strip; the editor keeps the remaining height. */
export function TabStrip({
  onOpenBackstage,
  leading,
  tabSet,
  namingForTab,
  onActivate,
  onClose,
  onNew,
}: TabStripProps) {
  const nodes = useRef(new Map<string, HTMLDivElement>());

  // Keep the active tab visible inside the horizontally scrolling strip.
  useEffect(() => {
    const active = nodes.current.get(tabSet.activeId);
    if (active && typeof active.scrollIntoView === "function") {
      active.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [tabSet.activeId, tabSet.tabs.length]);

  /** Roving tabindex: focus and activate the neighbour, wrapping at the ends. */
  const navigate = (id: string, direction: 1 | -1) => {
    const index = tabSet.tabs.findIndex((tab) => tab.id === id);
    if (index === -1) return;

    const next = tabSet.tabs[(index + direction + tabSet.tabs.length) % tabSet.tabs.length];
    nodes.current.get(next.id)?.focus();
    onActivate(next.id);
  };

  return (
    <div className="zuro-tab-strip" style={STRIP}>
      <div style={HOME}>
        <HomeButton onClick={onOpenBackstage} />
      </div>
      {leading !== undefined ? <div style={LEADING}>{leading}</div> : null}
      <div className="zuro-tablist" role="tablist" aria-label="Documents" style={TABLIST}>
        {tabSet.tabs.map((tab) => (
          <TabItem
            key={tab.id}
            tab={tab}
            naming={namingForTab(tab)}
            active={tab.id === tabSet.activeId}
            onActivate={() => onActivate(tab.id)}
            onClose={() => onClose(tab.id)}
            onNavigate={(direction) => navigate(tab.id, direction)}
            register={(node) => {
              if (node === null) nodes.current.delete(tab.id);
              else nodes.current.set(tab.id, node);
            }}
          />
        ))}
        <NewTabButton onNew={onNew} />
      </div>
    </div>
  );
}
