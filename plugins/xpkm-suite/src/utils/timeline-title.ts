import type { ItemView } from "obsidian";

export function refreshTimelineTitle(view: Pick<ItemView, "leaf" | "containerEl" | "getDisplayText">): void {
  const leaf = view.leaf;
  if (leaf.view !== view) return;
  // On desktop updateHeader refreshes the tab but can leave the in-pane title stale.
  (leaf as typeof leaf & { updateHeader?: () => void }).updateHeader?.();
  const title = view.containerEl.querySelector(".view-header .view-header-title");
  const text = view.getDisplayText();
  if (title && title.textContent !== text) title.textContent = text;
}
