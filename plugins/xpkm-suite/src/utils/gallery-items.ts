import type { MarkdownPostProcessorContext, MarkdownView } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { CODE_CONTEXT_SELECTOR, parseImageAltModifiers } from "./module-logic.ts";

export interface GalleryItem {
  src: string;
  alt: string;
}

const VIEW = ".markdown-preview-view, .markdown-source-view.is-live-preview, .markdown-embed";
const IGNORE = [
  CODE_CONTEXT_SELECTOR, "a", "button", '[role="button"]', ".emoji", ".vemoji", ".cm-widgetBuffer",
  ".metadata-container", ".xpkm-suite", ".xpkm-note-banner-wrap", ".xpkm-embed-container",
  ".xpkm-embed-track", ".xpkm-suppressed-media-img", ".xpkm-link-card-img", ".xpkm-video-poster",
].join(", ");
type GalleryContext = Pick<MarkdownPostProcessorContext, "sourcePath" | "getSectionInfo">;
const sections = new WeakMap<HTMLElement, GalleryContext>();

// Obsidian recycles sections. Keep their context, not a line number that can go stale.
export function trackGallerySection(el: HTMLElement, ctx: GalleryContext): void {
  sections.set(el, ctx);
}

function sectionOf(image: HTMLImageElement, root: HTMLElement): HTMLElement | undefined {
  for (let el: HTMLElement | null = image; el; el = el.parentElement) {
    if (sections.has(el)) return el;
    if (el === root) break;
  }
}

function sectionLine(image: HTMLImageElement, section?: HTMLElement, view?: MarkdownView): number {
  const info = section && sections.get(section)?.getSectionInfo(section);
  if (info) return info.lineStart;
  // Live Preview widgets may have no Markdown post-processor context.
  const cm = (view?.editor as { cm?: { posAtDOM(node: Node): number } } | undefined)?.cm;
  if (view && cm && image.closest(".cm-content")) {
    try {
      return view.editor.offsetToPos(cm.posAtDOM(image)).line;
    } catch { /* A detached widget can still be matched by DOM order. */ }
  }
  return -1;
}

function imageScope(image: HTMLImageElement): HTMLElement | null {
  return image.closest(VIEW) ?? image.closest(".markdown-rendered");
}

function cachedImages(host: XpkmSuiteHost, view: MarkdownView) {
  const out: { item: GalleryItem; path: string; line: number }[] = [];
  const file = view.file;
  const embeds = file && host.mc(file)?.embeds;
  if (!file || !embeds?.length) return out;
  const text = view.getViewData();
  for (const { link, displayText, position, original } of embeds) {
    // Only fill gaps with vault images. External images must already be in the DOM.
    if (!link || /^(?:[\w+.-]+:|\/\/)/.test(link)) continue;
    const { start, end } = position;
    if (!text.startsWith(original, start.offset)) continue; // Live Preview ahead of the cache
    if (text[start.offset - 1] === "[" && text[end.offset] === "]") continue;
    const attachment = host.app.metadataCache.getFirstLinkpathDest(link, file.path);
    if (!attachment || !/^(?:png|jpe?g|gif|bmp|webp|svg|avif)$/i.test(attachment.extension) ||
        host.blk(attachment.path)) continue;
    const alt = parseImageAltModifiers(displayText ?? "", true).cleanAlt.trim();
    const item = { src: host.app.vault.getResourcePath(attachment), alt: host.ref(alt) ? "" : alt };
    out.push({ item, path: attachment.path, line: start.line });
  }
  return out;
}

/** Scope the snapshot to the clicked pane, including notes with virtualized sections. */
export function collectGallery(
  host: XpkmSuiteHost,
  clicked: HTMLImageElement,
): { items: GalleryItem[]; index: number } | null {
  const root = imageScope(clicked);
  if (!root || clicked.closest(IGNORE) || host.fc()) return null;
  const ws = host.app.workspace;
  const leaf = ws.getLeavesOfType("markdown").find(leaf => leaf.view.containerEl.contains(root));
  const view = leaf?.view as MarkdownView | undefined;
  const owner = view?.file ?? ws.getActiveFile();
  if (owner && host.blk(owner.path)) return null;
  const section = sectionOf(clicked, root);
  const embed = root.closest(".markdown-embed");
  const link = embed?.getAttribute("src")?.split("#")[0];
  const path = (section && sections.get(section)?.sourcePath) ||
    (link && host.app.metadataCache.getFirstLinkpathDest(link, owner?.path ?? "")?.path) || owner?.path || "";
  if ((path && host.blk(path)) || (link && host.ref(link))) return null;

  // A popover or transcluded fragment should only show images in that fragment.
  const cache = view?.file?.path === path && !embed && root.matches(VIEW) ? cachedImages(host, view) : [];
  const items: GalleryItem[] = [];
  let index = -1;
  let cursor = 0;
  for (const img of root.querySelectorAll("img")) {
    const src = img.currentSrc || img.src;
    if (!src || imageScope(img) !== root || img.closest(IGNORE)) continue;
    // A recycled widget may have no wrapper, or still point at the previous file.
    // Check the actual local resource URL too (including mobile localhost URLs).
    if (!/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/i.test(src) && host.ref(src)) continue;
    const part = sectionOf(img, root);
    const source = part && sections.get(part)?.sourcePath;
    if (source && source !== path) continue;
    const wrapper = img.closest(".internal-embed.image-embed");
    const target = wrapper?.getAttribute("src");
    const attachment = target ? host.app.metadataCache.getFirstLinkpathDest(target, path) : null;
    if (attachment ? host.blk(attachment.path) : target && host.ref(target)) continue;
    const alt = parseImageAltModifiers(wrapper?.getAttribute("alt") || img.alt || "", !!wrapper).cleanAlt.trim();

    // Merge rather than deduplicate by URL: one attachment may appear more than once.
    const line = cursor < cache.length ? sectionLine(img, part, view) : -1;
    while (cursor < cache.length && cache[cursor].line < line) items.push(cache[cursor++].item);
    let match = cursor;
    // A reloaded attachment can have a newer timestamp in its resource URL.
    while (match < cache.length && cache[match].item.src !== src && cache[match].path !== attachment?.path) match++;
    if (match < cache.length) {
      while (cursor < match) items.push(cache[cursor++].item);
      cursor++;
    }
    if (img === clicked) index = items.length;
    items.push({ src, alt: host.ref(alt) ? "" : alt });
  }
  while (cursor < cache.length) items.push(cache[cursor++].item);
  return index === -1 ? null : { items, index };
}
