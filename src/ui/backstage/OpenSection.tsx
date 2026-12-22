/**
 * Backstage → Open: the shared **Recent structures** table with an added
 * **Remove** action, then the tabs that are open right now. Presentational
 * only; `App` owns open/remove/switch (`docs/architecture.md` §5.11). Open tab
 * rows use the resolved tab naming when supplied (ADR 0020, §5.2.1) so a
 * path-less tab shows its automatic name and falls back to `tabDisplayName`.
 * The table is the single loader-backed source shared with Welcome, so this
 * pane never builds a second list and never renders artwork of its own.
 */

import type { RecentRow } from "../../services/recentLoader";
import { tabDisplayName, type TabSet, type TabState } from "../../core/tabs";
import { Button } from "../Button";
import { RecentStructuresTable } from "./RecentStructuresTable";
import {
  CARD,
  ROW,
  ROW_DIVIDER,
  ROW_META,
  ROW_NAME,
  ROW_TEXT,
  SECTION_LEAD,
  SECTION_TITLE,
  SUBHEADING,
} from "./sectionStyles";

/**
 * Props for {@link OpenSection}: the shared recent rows and loading flag, the
 * open / remove callbacks and the current tabs for the Switch list.
 */
export interface OpenSectionProps {
  /** The same rows `App` loaded for Welcome (`loadRecentStructures`). */
  recentStructures: RecentRow[];
  /** True while `App` loads those rows; the table shows its loading row. */
  recentStructuresLoading: boolean;
  onOpenRecent: (path: string) => void;
  onRemoveRecent: (path: string) => void;
  tabs: TabSet;
  /** Resolves the visible tab name; falls back to `tabDisplayName`. */
  resolveTabName?: (tab: TabState) => string;
  onSwitchTab: (id: string) => void;
}

/**
 * Renders the Open pane: the shared Recent structures table with a Remove
 * action, then every open tab with a Switch button (disabled for the active
 * tab).
 */
export function OpenSection({
  recentStructures,
  recentStructuresLoading,
  onOpenRecent,
  onRemoveRecent,
  tabs,
  resolveTabName,
  onSwitchTab,
}: OpenSectionProps) {
  return (
    <section aria-labelledby="backstage-open-title">
      <h2 id="backstage-open-title" style={SECTION_TITLE}>
        Open
      </h2>
      <p style={SECTION_LEAD}>The last documents opened on this machine.</p>

      <RecentStructuresTable
        rows={recentStructures}
        loading={recentStructuresLoading}
        onOpen={onOpenRecent}
        onRemove={onRemoveRecent}
      />

      <h3 style={SUBHEADING}>Open documents</h3>
      <ul style={CARD}>
        {tabs.tabs.map((tab, index) => {
          const active = tab.id === tabs.activeId;
          const name = resolveTabName !== undefined ? resolveTabName(tab) : tabDisplayName(tab);
          return (
            <li key={tab.id} style={{ ...ROW, ...(index === 0 ? {} : { borderTop: ROW_DIVIDER }) }}>
              <span style={ROW_TEXT}>
                <span style={ROW_NAME}>
                  {name}
                  {tab.dirty ? " •" : ""}
                </span>
                <span style={ROW_META}>
                  {tab.path ?? "Not saved yet"}
                  {tab.dirty ? " — unsaved changes" : ""}
                </span>
              </span>
              <Button
                disabled={active}
                title={active ? "Current document" : undefined}
                onClick={() => onSwitchTab(tab.id)}
              >
                Switch
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
