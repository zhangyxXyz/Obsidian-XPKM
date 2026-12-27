import type { ItemView } from "obsidian";

export function refreshTimelineTitle(view: Pick<ItemView, "app" | "leaf" | "containerEl" | "getDisplayText">): void {
  const leaf = view.leaf;
  if (leaf.view !== view) return;
  const previous = view.containerEl.querySelector(".view-header .view-header-title")?.textContent;
  // On desktop updateHeader refreshes the tab but can leave the in-pane title stale.
  (leaf as typeof leaf & { updateHeader?: () => void }).updateHeader?.();
  const title = view.containerEl.querySelector(".view-header .view-header-title");
  const text = view.getDisplayText();
  if (title && title.textContent !== text) title.textContent = text;
  // Electron can retain the old track in the taskbar until the next tab change.
  // Only replace our own active title, preserving Obsidian's vault/version suffix.
  const doc = view.containerEl.ownerDocument;
  if (previous && previous !== text && view.app.workspace.activeLeaf === leaf &&
      (doc.title === previous || doc.title.startsWith(previous + " - "))) {
    doc.title = text + doc.title.slice(previous.length);
  }
}
