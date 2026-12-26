import { canonicalizeRelativeVaultPath, type LocalConfigService } from "../services/local-config.ts";

// Keep policy paths out of synced settings and CSS. The same predicate used by
// the rest of XPKM covers raw copies, attachments, and non-ASCII case folding.
export function explorerFilter(cfg: Pick<LocalConfigService, "isPathBlocked">, manual: readonly string[]) {
  const paths = manual.map(p => canonicalizeRelativeVaultPath(p)?.toLowerCase()).filter(Boolean);
  return (path: string) => {
    if (cfg.isPathBlocked(path)) return true;
    const key = canonicalizeRelativeVaultPath(path)?.toLowerCase() || "";
    return paths.some(p => key === p || key.startsWith(p + "/"));
  };
}

// Watch just the file explorer. Obsidian can reuse a row after a rename,
// lazy expansion, or scrolling, so re-evaluate both inserts and path changes.
export function watchExplorer(root: HTMLElement, hide: (path: string) => boolean): () => void {
  const mark = "data-xpkm-tree-hidden";
  const titles = ".nav-folder-title,.nav-file-title";
  const style = root.ownerDocument.createElement("style");
  style.textContent = `[${mark}], [${mark}] + .nav-folder-children {display:none!important}
    :is(.nav-folder,.nav-file):has(> [${mark}]) {display:none!important}`;
  root.ownerDocument.head.appendChild(style);
  const update = (el: Element) => {
    const path = el.getAttribute("data-path");
    el.toggleAttribute(mark, !!path && path !== "/" && hide(path));
  };
  const observer = new MutationObserver(records => {
    for (const change of records) {
      if (change.type === "attributes") {
        const el = change.target as Element;
        if (el.matches(titles)) update(el);
      } else for (const node of change.addedNodes) {
        if (node.nodeType !== 1) continue;
        const el = node as Element;
        if (el.matches(titles)) update(el);
        el.querySelectorAll(titles).forEach(update);
      }
    }
  });
  observer.observe(root, { childList: true, subtree: true, attributeFilter: ["data-path"] });
  root.querySelectorAll(titles).forEach(update);
  return () => {
    observer.disconnect();
    style.remove();
    root.querySelectorAll("[" + mark + "]").forEach(el => el.removeAttribute(mark));
  };
}
