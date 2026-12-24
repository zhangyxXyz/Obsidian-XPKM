import { MarkdownView, TFile } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import type { XpkmModule } from "../types.ts";
import {
  buildMarkdownOutline,
  buildTocItems,
  isTimelineFrontmatter,
  type TocItem,
} from "../utils/module-logic.ts";
import { div, el, halt, mkBtn, mkIconBtn, off, on, qs, qsa, setTip, span, toast } from "../utils/ui.ts";

function scrollDocumentBoundary(view: MarkdownView | null, items: TocItem[], where: "top" | "bottom"): void {
  if (!view || !(view.file instanceof TFile)) return;
  const totalLines =
    view.getMode() === "source" && view.editor
      ? Math.max(0, view.editor.lineCount() - 1)
      : (items[items.length - 1]?.line ?? 0) + 100;
  view.setEphemeralState({ line: where === "top" ? 0 : totalLines });
  const scroller = qs(view.containerEl, ".cm-scroller") ?? qs(view.containerEl, ".markdown-preview-view");
  scroller?.scrollTo({ top: where === "top" ? 0 : scroller.scrollHeight, behavior: "smooth" });
}

export class FloatingTocModule implements XpkmModule {
  readonly id = "floating-toc" as const;
  readonly name = "M5 · 页内毛玻璃悬浮目录 (Floating TOC)";
  readonly description = "侧边悬停毛玻璃目录卡片、H1–H6 角标与滚动高亮。";

  #h: XpkmSuiteHost;
  #el: HTMLElement | null = null;
  #v: MarkdownView | null = null;
  #it: TocItem[] = [];
  #ai = 0;
  #so = false;
  #q = "";
  #fd = new Set<number>();
  #rf: number | null = null;
  #sf: (() => void) | null = null;
  #cl: (() => void)[] = [];

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  load(): void {
    const host = this.#h;
    const ws = host.app.workspace;
    const cache = host.app.metadataCache;
    const refresh = () => this.#mt();

    const refLeaf = ws.on("active-leaf-change", refresh);
    const refLayout = ws.on("layout-change", refresh);
    const refCache = cache.on("changed", (file) => {
      if (
        ws.getActiveViewOfType(MarkdownView)?.file?.path === file.path ||
        this.#v?.file?.path === file.path
      ) {
        this.#mt();
      }
    });
    const refBus = host.sub(refresh);

    const onKeyDown = (ev: KeyboardEvent) => {
      if (!host.on("floating-toc")) return;
      if (ev.altKey && (ev.key === "f" || ev.key === "F") && !ev.ctrlKey && !ev.metaKey) {
        if (ws.getActiveViewOfType(MarkdownView) && this.#it.length > 0) {
          halt(ev);
          this.openSearchInput();
        }
      }
    };
    on(window, "keydown", onKeyDown);

    this.#cl.push(() => {
      ws.offref(refLeaf);
      ws.offref(refLayout);
      cache.offref(refCache);
      refBus();
      off(window, "keydown", onKeyDown);
    });

    ws.onLayoutReady(refresh);
    refresh();
  }

  unload(): void {
    for (const fn of this.#cl.splice(0)) fn();
    this.#um();
  }

  openSearchInput(): void {
    if (!this.#el) return;
    this.#so = true;
    this.#el.addClass("is-hovered");
    this.#rp();
    setTimeout(() => this.#el?.querySelector<HTMLInputElement>(".xpkm-toc-search-input")?.focus(), 15);
  }

  #um(): void {
    if (this.#rf !== null) {
      cancelAnimationFrame(this.#rf);
      this.#rf = null;
    }
    this.#sf?.();
    this.#sf = null;
    this.#el?.remove();
    this.#el = null;
    this.#v = null;
    this.#it = [];
  }

  #mt(): void {
    const host = this.#h;
    if (!host.on("floating-toc")) return this.#um();

    const view = host.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file || host.blk(view.file.path)) return this.#um();

    const cache = host.mc(view.file);
    if (!host.s.showTocOnTimeline && isTimelineFrontmatter(cache?.frontmatter)) {
      return this.#um();
    }
    const headings = cache?.headings ?? [];
    if (headings.length === 0) return this.#um();

    const viewContent = view.containerEl.querySelector<HTMLElement>(".view-content");
    if (!viewContent) return;

    const prevPath = this.#v?.file?.path;
    this.#um();
    this.#v = view;
    this.#it = buildTocItems(headings);

    if (prevPath !== view.file.path) {
      this.#fd.clear();
      if (host.st.getState().tocAllCollapsed) {
        for (const it of this.#it) if (it.hasChildren) this.#fd.add(it.index);
      }
    }

    const hostEl = document.createElement("aside");
    hostEl.className = `xpkm-suite xpkm-toc-host dock-${host.s.tocDockSide} ${
      host.st.getState().tocPinned ? "is-pinned" : ""
    }`;
    hostEl.setAttribute("aria-label", "文档浮动目录");
    on(hostEl, "mouseenter", () => hostEl.addClass("is-hovered"));
    on(hostEl, "mouseleave", () => {
      if (!host.st.getState().tocPinned && !this.#so) hostEl.removeClass("is-hovered");
    });

    viewContent.appendChild(hostEl);
    this.#el = hostEl;

    this.#rp();
    const cmScroller = view.containerEl.querySelector<HTMLElement>(".cm-scroller");
    const previewScroller = view.containerEl.querySelector<HTMLElement>(".markdown-preview-view");
    const onScroll = () => this.#qs();
    if (cmScroller) on(cmScroller, "scroll", onScroll, { passive: true });
    if (previewScroller) on(previewScroller, "scroll", onScroll, { passive: true });
    this.#sf = () => {
      if (cmScroller) off(cmScroller, "scroll", onScroll);
      if (previewScroller) off(previewScroller, "scroll", onScroll);
    };
    this.#qs();
  }

  #rp(): void {
    const host = this.#h;
    if (!this.#el) return;
    this.#el.empty();
    const pinned = host.st.getState().tocPinned;
    this.#el.toggleClass("is-pinned", pinned);

    const barsEl = div(this.#el, "xpkm-toc-bars");
    on(barsEl, "click", () => this.#el?.addClass("is-hovered"));
    for (const item of this.#it.slice(0, 48)) {
      const bar = barsEl.createDiv({
        cls: `xpkm-toc-bar level-${item.level} ${item.index === this.#ai ? "is-active" : ""}`,
        attr: { "data-idx": String(item.index) },
      });
      setTip(bar, item.cleanText, "left");
      on(bar, "click", (ev: Event) => {
        ev.stopPropagation();
        this.#jp(item);
      });
    }

    const panel = div(this.#el, "xpkm-toc-panel");
    const toolbar = div(panel, "xpkm-toc-toolbar");
    const card = div(panel, "xpkm-toc-card xpkm-glass");
    const tool = (icon: string, title: string, active: boolean, fn: () => void | Promise<void>) =>
      mkIconBtn(toolbar, `xpkm-toc-tool-btn ${active ? "is-active" : ""}`.trim(), icon, title, fn);

    tool(pinned ? "pin-off" : "pin", pinned ? "取消固定目录" : "📌 固定目录常驻展开", pinned, () => {
      const next = !host.st.getState().tocPinned;
      host.st.update({ tocPinned: next });
      this.#el?.toggleClass("is-pinned", next);
      this.#rp();
    });
    tool("search", "🔍 目录内搜索章节 (Alt+F)", this.#so, () => {
      this.#so = !this.#so;
      if (!this.#so) this.#q = "";
      this.#rp();
      if (this.#so) {
        setTimeout(() => this.#el?.querySelector<HTMLInputElement>(".xpkm-toc-search-input")?.focus(), 15);
      }
    });
    tool("chevrons-up", "⇈ 回到文档顶部", false, () => scrollDocumentBoundary(this.#v, this.#it, "top"));
    tool("chevrons-down", "⇊ 跳到文档底部", false, () => scrollDocumentBoundary(this.#v, this.#it, "bottom"));
    tool("copy", "❐ 一键复制缩进 Markdown 目录", false, async () => {
      const fp = this.#v?.file?.path;
      if (!fp || host.blk(fp)) return;
      await navigator.clipboard.writeText(buildMarkdownOutline(this.#it, host.s.tocCopyAsLinks));
      toast("✅ 已复制当前文章 Markdown 目录到剪贴板");
    });

    const allCollapsed =
      this.#it.some((i) => i.hasChildren) &&
      this.#it.filter((i) => i.hasChildren).every((i) => this.#fd.has(i.index));
    tool(
      allCollapsed ? "chevron-right" : "chevron-down",
      allCollapsed ? "› 全部展开子章节" : "⌄ 全部折叠子章节",
      false,
      () => {
        if (allCollapsed) {
          this.#fd.clear();
          host.st.update({ tocAllCollapsed: false });
        } else {
          for (const it of this.#it) if (it.hasChildren) this.#fd.add(it.index);
          host.st.update({ tocAllCollapsed: true });
        }
        this.#rp();
      },
    );

    if (this.#so) {
      const sInput = el(div(card, "xpkm-toc-search-row"), "input", "xpkm-toc-search-input", undefined, {
        type: "search",
        placeholder: "筛选章节标题 (Esc 关闭)...",
      });
      sInput.value = this.#q;
      on(sInput, "input", () => {
        this.#q = sInput.value;
        this.#rl(listEl);
      });
      on(sInput, "keydown", (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          halt(ev, true);
          this.#so = false;
          this.#q = "";
          this.#rp();
        }
      });
    }

    const listEl = div(card, "xpkm-toc-list");
    this.#rl(listEl);
  }

  #rl(listEl: HTMLElement): void {
    listEl.empty();
    const q = this.#q.trim().toLowerCase();
    const minLevel = Math.min(...this.#it.map((i) => i.level));

    for (const item of this.#it) {
      if (q ? !item.cleanText.toLowerCase().includes(q) : item.parentIndices.some((a) => this.#fd.has(a))) {
        continue;
      }
      const isActive = item.index === this.#ai;
      const row = listEl.createDiv({
        cls: `xpkm-toc-item level-${item.level} ${isActive ? "is-active" : ""}`,
        attr: {
          "data-idx": String(item.index),
          tabindex: "0",
          ...(isActive ? { "aria-current": "location" } : {}),
        },
      });
      setTip(row, item.cleanText, "left");
      row.style.setProperty("--toc-depth", String(Math.max(0, item.level - minLevel)));

      if (item.hasChildren && !q) {
        const isFolded = this.#fd.has(item.index);
        const foldToggle = mkBtn(row, "xpkm-toc-chevron", isFolded ? "▸" : "▾", (ev) => {
          ev.stopPropagation();
          if (isFolded) this.#fd.delete(item.index);
          else this.#fd.add(item.index);
          this.#rl(listEl);
        });
        foldToggle.setAttr("aria-label", isFolded ? "展开子标题" : "收起子标题");
      } else {
        span(row, "xpkm-toc-chevron-spacer");
      }

      span(row, "xpkm-toc-text", item.cleanText);
      span(row, `xpkm-toc-badge is-h${item.level}`, `H${item.level}`);
      on(row, "click", () => this.#jp(item));
      on(row, "keydown", (ev: KeyboardEvent) => {
        if (ev.key === "Enter" || ev.key === " ") {
          halt(ev);
          this.#jp(item);
        }
      });
    }
  }

  #jp(item: TocItem): void {
    const view = this.#v;
    if (!view) return;
    this.#sa(item.index);
    view.setEphemeralState({ line: item.line });
    if (view.getMode() === "source" && view.editor) {
      const pos = { line: item.line, ch: 0 };
      view.editor.setCursor(pos);
      view.editor.scrollIntoView({ from: pos, to: pos }, true);
    }
  }

  #qs(): void {
    if (this.#rf !== null) return;
    this.#rf = requestAnimationFrame(() => {
      this.#rf = null;
      const view = this.#v;
      if (!view || this.#it.length === 0) return;

      const modeObj = (view as unknown as { currentMode?: { getScroll?: () => number } }).currentMode;
      if (typeof modeObj?.getScroll === "function") {
        const scrollLine = modeObj.getScroll();
        const topLine = typeof scrollLine === "number" && Number.isFinite(scrollLine) ? scrollLine + 2 : 0;
        let chosen = 0;
        for (const item of this.#it) {
          if (item.line <= topLine) chosen = item.index;
          else break;
        }
        this.#sa(chosen);
      } else if (view.getMode() === "preview") {
        const previewEl = view.containerEl.querySelector<HTMLElement>(".markdown-preview-view");
        if (!previewEl) return;
        const containerTop = previewEl.getBoundingClientRect().top;
        const headingEls = Array.from(previewEl.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")).filter(
          (h) => !h.closest(".markdown-embed, .internal-embed"),
        );
        let best = 0;
        for (let i = 0; i < headingEls.length && i < this.#it.length; i++) {
          if (headingEls[i].getBoundingClientRect().top - containerTop <= 80) best = i;
          else break;
        }
        this.#sa(best);
      }
    });
  }

  #sa(nextIdx: number): void {
    if (nextIdx === this.#ai && this.#el) return;
    this.#ai = nextIdx;
    if (!this.#el) return;

    for (const node of qsa(this.#el, ".xpkm-toc-bar, .xpkm-toc-item")) {
      const active = Number(node.getAttribute("data-idx")) === nextIdx;
      node.toggleClass("is-active", active);
      if (node.classList.contains("xpkm-toc-item")) {
        if (active) node.setAttribute("aria-current", "location");
        else node.removeAttribute("aria-current");
      }
    }

    const listEl = qs(this.#el, ".xpkm-toc-list");
    const activeItemEl = listEl ? qs(listEl, ".xpkm-toc-item.is-active") : null;
    if (listEl && activeItemEl) {
      const lr = listEl.getBoundingClientRect();
      const ir = activeItemEl.getBoundingClientRect();
      if (ir.top < lr.top + 16 || ir.bottom > lr.bottom - 16) {
        activeItemEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }
}
