/**
 * The document view of a tab: the Save/Export helpers work on
 * `DocumentState`, while the tab also carries a display name. This adapter
 * keeps that mapping in one place instead of repeating it at every save call
 * site.
 */

import type { DocumentState } from "./document";
import type { TabState } from "./tabs";

/**
 * Projects a tab onto the document state Save and Export consume, adding the
 * tab's display name. The format is always `.ket`; only the user's chosen path,
 * the name and the dirty flag vary.
 */
export function documentView(tab: TabState): DocumentState & { name: string | null } {
  return { path: tab.path, name: tab.name, format: "ket", dirty: tab.dirty };
}
