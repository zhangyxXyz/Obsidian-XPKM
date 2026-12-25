import { StateEffect, StateField, RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import { MarkdownRenderChild, MarkdownRenderer, TFile, editorInfoField, editorLivePreviewField, setIcon } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import type { XpkmModule } from "../types.ts";
import { formatDateISO, normalizeVaultPath } from "../utils/markdown.ts";
import {
  LEGACY_AD_TYPES,
  computeCodeSubBlocks,
  extractEmbedCandidatePaths,
  fenceWrapIndent,
  findGutterLineAtOffset,
  findInnermostCodeSubBlock,
  formatCodeLanguageLabel,
  measureLeadingIndentCols,
  parseLegacyAdBlock,
  resolveAnnualTimelineMetrics,
  shouldSkipCodeblockEnhancement,
  shouldSkipCodeblockPreElement,
  type CodeSubBlock,
} from "../utils/module-logic.ts";
import { div, el, halt, mkSvg, off, on, qsa, setTip, span, toast } from "../utils/ui.ts";

const CHEVRON_DOWN_SVG = `<svg viewBox="0 0 12 12" width="11" height="11" fill="none" aria-hidden="true"><path d="M2.8 4.4 6 7.6l3.2-3.2" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CHEVRON_RIGHT_SVG = `<svg viewBox="0 0 12 12" width="11" height="11" fill="none" aria-hidden="true"><path d="M4.4 2.8 7.6 6 4.4 9.2" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function makeBorderlessIconBtn(
  parent: HTMLElement,
  cls: string,
  iconName: string,
  title: string,
  onClick: (btn: HTMLButtonElement) => void | Promise<void>,
): HTMLButtonElement {
  const btn = el(parent, "button", `xpkm-cb-icon-btn ${cls}`.trim(), undefined, { type: "button" });
  setTip(btn, title);
  setIcon(btn, iconName);
  on(btn, "click", (ev: Event) => {
    ev.stopPropagation();
    void onClick(btn);
  });
  return btn;
}

/**
 * Split syntax-highlighted `<code>` innerHTML across `\n` while balancing open `<span ...>` tags
 * so multi-line Prism tokens keep their exact coloring inside per-line `<span class="xpkm-cb-code-line">`.
 */
function splitHighlightedHtmlByLine(rawHtml: string, expectedLines: number): string[] {
  const trimmed = rawHtml.replace(/\r?\n$/, "");
  const out: string[] = [];
  const openTags: string[] = [];
  let cur = "";
  const tagRe = /(<\/?span\b[^>]*>)|\r?\n/gi;
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(trimmed)) !== null) {
    cur += trimmed.slice(lastIdx, m.index);
    lastIdx = tagRe.lastIndex;
    const tag = m[1];
    if (tag) {
      cur += tag;
      if (/^<\/span/i.test(tag)) {
        openTags.pop();
      } else if (!/\/>$/.test(tag)) {
        openTags.push(tag);
      }
    } else {
      for (let k = openTags.length - 1; k >= 0; k--) cur += "</span>";
      out.push(cur);
      cur = openTags.join("");
    }
  }
  cur += trimmed.slice(lastIdx);
  for (let k = openTags.length - 1; k >= 0; k--) cur += "</span>";
  out.push(cur);

  while (out.length < expectedLines) out.push("");
  return out.slice(0, expectedLines);
}

function escapeHtmlPlain(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function enhanceReadingCodeblocks(
  host: XpkmSuiteHost,
  rootEl: HTMLElement,
  sourcePath: string,
  threshold: number,
  compactMaxLines: number,
): void {
  if (rootEl.classList.contains("mod-frontmatter") || rootEl.classList.contains("frontmatter")) return;
  for (const pre of qsa<HTMLPreElement>(rootEl, "pre")) {
    if (shouldSkipCodeblockPreElement(pre, rootEl)) continue;
    const codeEl = pre.querySelector("code");
    if (!codeEl) continue;

    let lang = "";
    for (const cls of [...Array.from(codeEl.classList), ...Array.from(pre.classList)]) {
      if (cls.startsWith("language-")) {
        lang = cls.slice(9);
        break;
      }
    }
    if (shouldSkipCodeblockEnhancement(lang)) continue;

    const rawText = (codeEl.textContent ?? "").replace(/\r?\n$/, "");
    const rawLines = rawText === "" ? [""] : rawText.split(/\r?\n/);
    const lineCount = rawLines.length;
    const isCompact = compactMaxLines > 0 && lineCount <= compactMaxLines;
    const isLong = !isCompact && lineCount > threshold;

    pre.dataset.xpkmEnhanced = "1";
    pre.querySelector(".copy-code-button")?.remove();

    const triggerCopy = async (btn: HTMLButtonElement) => {
      if (!host.on("codeblock-lite") || host.blk(sourcePath)) {
        toast("🔒 当前受保护笔记已禁止复制代码");
        return;
      }
      await navigator.clipboard.writeText(rawText);
      btn.addClass("is-copied");
      setIcon(btn, "check");
      setTimeout(() => {
        btn.removeClass("is-copied");
        setIcon(btn, "copy");
      }, 1400);
    };

    if (isCompact) {
      const wrapper = createDiv({ cls: "xpkm-suite xpkm-codeblock-wrap is-compact" });
      const overlay = div(wrapper, "xpkm-cb-compact-tools");
      const wm = formatCodeLanguageLabel(lang, true);
      if (wm) span(overlay, "xpkm-cb-watermark", wm);
      makeBorderlessIconBtn(overlay, "xpkm-cb-compact-copy", "copy", "复制代码", triggerCopy);

      const body = div(wrapper, "xpkm-cb-body is-compact");
      pre.parentNode?.insertBefore(wrapper, pre);
      body.appendChild(pre);
      continue;
    }

    const subBlocks = computeCodeSubBlocks(rawLines);
    const blockByStart = new Map<number, CodeSubBlock>();
    for (const b of subBlocks) {
      if (!blockByStart.has(b.startLine)) blockByStart.set(b.startLine, b);
    }
    const foldedStarts = new Set<number>();

    const wrapper = createDiv({
      cls: `xpkm-suite xpkm-codeblock-wrap is-editorial ${isLong ? "is-semi-collapsed" : ""}`.trim(),
    });
    wrapper.style.setProperty("--xpkm-cb-visible-lines", String(threshold));

    const header = div(wrapper, "xpkm-cb-header");
    const headerRow = div(header, "xpkm-cb-header-row");
    const left = div(headerRow, "xpkm-cb-header-left");
    const dots = div(left, "xpkm-cb-dots");
    span(dots, "xpkm-cb-dot is-red").setAttr("aria-hidden", "true");
    const yellowDot = el(dots, "button", "xpkm-cb-dot is-yellow", undefined, { type: "button" });
    setTip(yellowDot, "折叠/展开代码块");
    const greenDot = el(dots, "button", "xpkm-cb-dot is-green", undefined, { type: "button" });
    setTip(greenDot, isLong ? "展开/收起长代码块" : "折叠/展开代码块");
    span(left, "xpkm-cb-lang", formatCodeLanguageLabel(lang, false));

    let wrapResizeObs: ResizeObserver | null = null;
    const syncWrappedRowHeights = () => {
      const wrapped = wrapper.classList.contains("is-wrapped");
      if (!wrapped || codeLineEls.length !== gutterRows.length) {
        for (const gr of gutterRows) gr.style.removeProperty("height");
        return;
      }
      for (let i = 0; i < gutterRows.length; i++) {
        const gr = gutterRows[i];
        const cl = codeLineEls[i];
        if (!gr || !cl || gr.classList.contains("is-subfolded-hidden")) continue;
        const h = cl.offsetHeight;
        if (h > 0) gr.style.height = `${h}px`;
      }
    };

    const actions = div(headerRow, "xpkm-cb-actions");
    makeBorderlessIconBtn(actions, "xpkm-cb-wrap-btn", "wrap-text", "切换自动换行", (btn) => {
      const wrapped = wrapper.classList.toggle("is-wrapped");
      btn.toggleClass("is-active", wrapped);
      if (wrapped) {
        requestAnimationFrame(syncWrappedRowHeights);
        if (!wrapResizeObs && typeof ResizeObserver !== "undefined") {
          wrapResizeObs = new ResizeObserver(() => {
            if (!wrapper.isConnected) {
              wrapResizeObs?.disconnect();
              wrapResizeObs = null;
              return;
            }
            syncWrappedRowHeights();
          });
          wrapResizeObs.observe(codeEl);
        }
      } else {
        wrapResizeObs?.disconnect();
        wrapResizeObs = null;
        syncWrappedRowHeights();
      }
      clearHover();
    });
    makeBorderlessIconBtn(actions, "xpkm-cb-copy-btn", "copy", "复制代码", triggerCopy);

    let foldBtn!: HTMLButtonElement;
    const toggleFold = () => {
      const folded = wrapper.classList.toggle("is-folded");
      setIcon(foldBtn, folded ? "chevron-down" : "chevron-up");
      clearHover();
    };
    foldBtn = makeBorderlessIconBtn(actions, "xpkm-cb-fold-btn", "chevron-up", "折叠/展开代码块", toggleFold);
    on(yellowDot, "click", toggleFold);

    const body = div(wrapper, "xpkm-cb-body");
    const hoverBand = div(body, "xpkm-cb-hover-band");
    hoverBand.setAttr("aria-hidden", "true");

    const gutter = div(body, "xpkm-cb-gutter");
    gutter.setAttr("aria-hidden", "true");
    const gutterRows: HTMLElement[] = [];
    const subfoldBtns = new Map<number, HTMLButtonElement>();

    let codeLineEls: HTMLElement[] = [];
    let wrappingLines = false;
    let activeScopeLines: HTMLElement[] = [];

    const clearScopeLines = () => {
      for (const elLine of activeScopeLines) {
        elLine.removeClass("has-scope-guide");
        elLine.style.removeProperty("--xpkm-scope-col");
      }
      activeScopeLines = [];
    };

    const applySubfoldVisibility = () => {
      const hidden = new Set<number>();
      for (const s of foldedStarts) {
        const blk = blockByStart.get(s);
        if (!blk) continue;
        for (let k = blk.bodyStartLine; k <= blk.bodyEndLine; k++) hidden.add(k);
      }
      for (let i = 0; i < lineCount; i++) {
        const isHid = hidden.has(i);
        gutterRows[i]?.toggleClass("is-subfolded-hidden", isHid);
        codeLineEls[i]?.toggleClass("is-subfolded-hidden", isHid);
      }
      for (const [s, btn] of subfoldBtns) {
        const isCol = foldedStarts.has(s);
        btn.toggleClass("is-collapsed", isCol);
        btn.innerHTML = isCol ? CHEVRON_RIGHT_SVG : CHEVRON_DOWN_SVG;
        const lineEl = codeLineEls[s];
        if (lineEl) {
          let pill = lineEl.querySelector<HTMLButtonElement>(":scope > .xpkm-cb-fold-pill");
          if (isCol && !hidden.has(s)) {
            if (!pill) {
              pill = el(lineEl, "button", "xpkm-cb-fold-pill", "⋯", {
                type: "button",
                "aria-label": "展开已折叠代码段",
              });
              on(pill, "click", (ev: Event) => {
                halt(ev, true);
                foldedStarts.delete(s);
                applySubfoldVisibility();
                clearHover();
              });
            }
          } else {
            pill?.remove();
          }
        }
      }
      if (wrapper.classList.contains("is-wrapped")) {
        requestAnimationFrame(syncWrappedRowHeights);
      }
    };

    const wrapCodeDomLines = () => {
      if (wrappingLines) return;
      if (codeEl.querySelector(":scope > .xpkm-cb-code-line")) return;
      wrappingLines = true;
      try {
        // Guard against Prism ever flattening text: if innerHTML lost newlines on a multi-line block, fall back to rawLines!
        const curText = (codeEl.textContent ?? "").replace(/\r?\n$/, "");
        const curNewlines = (curText.match(/\n/g) ?? []).length;
        const lineHtmls =
          lineCount > 1 && curNewlines === 0
            ? rawLines.map(escapeHtmlPlain)
            : splitHighlightedHtmlByLine(codeEl.innerHTML, lineCount);

        codeEl.empty();
        codeEl.addClass("is-line-wrapped");
        codeLineEls = lineHtmls.map((h, idx) => {
          const row = document.createElement("span");
          row.className = "xpkm-cb-code-line";
          row.dataset.cbLine = String(idx);
          row.innerHTML = h.length > 0 ? h : " ";
          codeEl.appendChild(row);
          if (idx < lineHtmls.length - 1) {
            codeEl.appendChild(document.createTextNode("\n"));
          }
          return row;
        });
        applySubfoldVisibility();
        if (wrapper.classList.contains("is-wrapped")) {
          requestAnimationFrame(syncWrappedRowHeights);
        }
      } finally {
        wrappingLines = false;
      }
    };

    for (let i = 0; i < lineCount; i++) {
      const row = div(gutter, "xpkm-cb-gutter-row");
      span(row, "xpkm-cb-ln", String(i + 1));
      if (blockByStart.has(i)) {
        const sbBtn = el(row, "button", "xpkm-cb-subfold", undefined, {
          type: "button",
          "aria-label": "折叠/展开子代码块",
        });
        sbBtn.innerHTML = CHEVRON_DOWN_SVG;
        on(sbBtn, "click", (ev: Event) => {
          halt(ev, true);
          if (foldedStarts.has(i)) foldedStarts.delete(i);
          else foldedStarts.add(i);
          applySubfoldVisibility();
          clearHover();
        });
        subfoldBtns.set(i, sbBtn);
      } else {
        span(row, "xpkm-cb-subfold-spacer");
      }
      gutterRows.push(row);
    }

    let hoveredIdx = -1;
    const clearHover = () => {
      if (hoveredIdx >= 0 && gutterRows[hoveredIdx]) {
        gutterRows[hoveredIdx].removeClass("is-hovered");
      }
      hoveredIdx = -1;
      hoverBand.removeClass("is-visible");
      clearScopeLines();
    };

    const updateScopeGuide = (lineIdx: number) => {
      clearScopeLines();
      const blk = findInnermostCodeSubBlock(subBlocks, lineIdx, foldedStarts);
      if (!blk || codeLineEls.length === 0) return;
      for (let k = blk.bodyStartLine; k <= blk.bodyEndLine; k++) {
        const rowEl = codeLineEls[k];
        if (rowEl && !rowEl.classList.contains("is-subfolded-hidden")) {
          rowEl.style.setProperty("--xpkm-scope-col", String(blk.indentCols));
          rowEl.addClass("has-scope-guide");
          activeScopeLines.push(rowEl);
        }
      }
    };

    on(body, "mousemove", (ev: MouseEvent) => {
      const visibleRows = gutterRows.filter((r) => !r.classList.contains("is-subfolded-hidden"));
      if (visibleRows.length === 0) {
        clearHover();
        return;
      }
      const gutterTop = gutter.offsetTop;
      const relY = ev.clientY - body.getBoundingClientRect().top - gutterTop;
      const visIdx = findGutterLineAtOffset(visibleRows, relY);
      if (visIdx < 0) {
        clearHover();
        return;
      }
      const targetRow = visibleRows[visIdx];
      const realIdx = gutterRows.indexOf(targetRow);
      if (realIdx !== hoveredIdx) {
        if (hoveredIdx >= 0 && gutterRows[hoveredIdx]) {
          gutterRows[hoveredIdx].removeClass("is-hovered");
        }
        hoveredIdx = realIdx;
        targetRow.addClass("is-hovered");
        hoverBand.style.top = `${gutterTop + targetRow.offsetTop}px`;
        const nextVis = visibleRows[visIdx + 1];
        const bandH = nextVis
          ? Math.max(1, nextVis.offsetTop - targetRow.offsetTop)
          : targetRow.offsetHeight || 22;
        hoverBand.style.height = `${bandH}px`;
        updateScopeGuide(realIdx);
      }
      hoverBand.addClass("is-visible");
    });
    on(body, "mouseleave", clearHover);

    pre.parentNode?.insertBefore(wrapper, pre);
    body.appendChild(pre);

    // Wait for Obsidian's async Prism highlighting when `lang` is specified, and re-wrap if late-loaded Prism overwrites innerHTML!
    if (!lang || codeEl.classList.contains("is-loaded") || codeEl.querySelector(".token")) {
      wrapCodeDomLines();
    } else if (typeof MutationObserver !== "undefined") {
      let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
      let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
      const stopObs = () => {
        if (fallbackTimer) clearTimeout(fallbackTimer);
        if (cleanupTimer) clearTimeout(cleanupTimer);
        prismObs.disconnect();
      };
      const prismObs = new MutationObserver(() => {
        if (wrappingLines) return;
        if (!codeEl.querySelector(":scope > .xpkm-cb-code-line")) {
          wrapCodeDomLines();
          if (codeEl.classList.contains("is-loaded") || codeEl.querySelector(".token")) {
            stopObs();
          }
        }
      });
      prismObs.observe(codeEl, { childList: true });
      fallbackTimer = setTimeout(() => {
        if (!codeEl.querySelector(":scope > .xpkm-cb-code-line")) {
          wrapCodeDomLines();
        }
      }, 120);
      cleanupTimer = setTimeout(stopObs, 3000);
    } else {
      wrapCodeDomLines();
    }

    let curtainBtn: HTMLButtonElement | null = null;
    const syncCurtainState = () => {
      if (!curtainBtn) return;
      const collapsed = wrapper.classList.contains("is-semi-collapsed");
      setTip(curtainBtn, collapsed ? `展开全部 (共 ${lineCount} 行)` : `收起至前 ${threshold} 行`);
      setIcon(curtainBtn, collapsed ? "chevron-down" : "chevron-up");
    };
    const toggleSemiCollapse = () => {
      wrapper.classList.toggle("is-semi-collapsed");
      syncCurtainState();
      clearHover();
    };

    if (isLong) {
      curtainBtn = el(wrapper, "button", "xpkm-cb-curtain", undefined, { type: "button" });
      syncCurtainState();
      on(curtainBtn, "click", toggleSemiCollapse);
      on(greenDot, "click", () => {
        if (wrapper.classList.contains("is-folded")) toggleFold();
        else toggleSemiCollapse();
      });
    } else {
      on(greenDot, "click", toggleFold);
    }
  }
}

/* ==========================================================================
   Live Preview (Editor) Codeblock 1:1 Parity:
   macOS Editorial Header + Gutter [ln][⌄] Sub-Block Folding + Subtle Hover Scope Line
   ========================================================================== */

interface LiveCbBlockState {
  wholeFolded: boolean;
  semiExpanded: boolean;
  wrapped: boolean;
  subFolded: Set<number>;
}

interface ParsedFenceBlock {
  key: string;
  lang: string;
  openLineNo: number;
  closeLineNo: number;
  codeLines: string[];
  subBlocks: CodeSubBlock[];
  subByStart: Map<number, CodeSubBlock>;
}

const liveCbRedrawEffect = StateEffect.define<number>();

interface LiveCbSession {
  blocks: Map<string, LiveCbBlockState>;
  domLivePreview: boolean | null;
}

/** Per-EditorState isolated session so sidebar composers / split panes never collide or overwrite each other! */
const liveCbSessionField = StateField.define<LiveCbSession>({
  create: () => ({ blocks: new Map<string, LiveCbBlockState>(), domLivePreview: null }),
  update: (sess) => sess,
});

function getLiveCbState(stateOrView: EditorView | EditorView["state"], key: string): LiveCbBlockState {
  const stObj = "state" in stateOrView ? stateOrView.state : stateOrView;
  const map = stObj.field(liveCbSessionField).blocks;
  let st = map.get(key);
  if (!st) {
    st = { wholeFolded: false, semiExpanded: false, wrapped: false, subFolded: new Set() };
    map.set(key, st);
  }
  return st;
}

function scanDocFenceBlocks(doc: EditorView["state"]["doc"]): ParsedFenceBlock[] {
  if (doc.lines > 3000) return [];
  const blocks: ParsedFenceBlock[] = [];
  let openLn = -1;
  let fenceChar = "";
  let fenceLen = 0;
  let lang = "";
  let buf: string[] = [];

  for (let ln = 1; ln <= doc.lines; ln++) {
    const text = doc.line(ln).text;
    if (openLn < 0) {
      const m = text.match(/^\s*(`{3,}|~{3,})\s*([^\s`~]*)/);
      if (m) {
        openLn = ln;
        fenceChar = m[1][0];
        fenceLen = m[1].length;
        lang = m[2] ?? "";
        buf = [];
      }
    } else {
      const closeRe = new RegExp(`^\\s*\\${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(text)) {
        if (!shouldSkipCodeblockEnhancement(lang) && !LEGACY_AD_TYPES.includes(lang as never)) {
          const subBlocks = computeCodeSubBlocks(buf);
          const subByStart = new Map<number, CodeSubBlock>();
          for (const b of subBlocks) {
            if (!subByStart.has(b.startLine)) subByStart.set(b.startLine, b);
          }
          blocks.push({
            key: `${blocks.length}:${lang}`,
            lang,
            openLineNo: openLn,
            closeLineNo: ln,
            codeLines: buf,
            subBlocks,
            subByStart,
          });
        }
        openLn = -1;
        buf = [];
      } else {
        buf.push(text);
      }
    }
  }
  return blocks;
}

class LiveCbHeaderWidget extends WidgetType {
  #key: string;
  #lang: string;
  #lineCount: number;
  #isLong: boolean;
  #folded: boolean;
  #wrapped: boolean;
  #openPos: number;
  #closeEndPos: number;
  #rawCode: string;
  #host: XpkmSuiteHost;

  constructor(opts: {
    key: string;
    lang: string;
    lineCount: number;
    isLong: boolean;
    folded: boolean;
    wrapped: boolean;
    openPos: number;
    closeEndPos: number;
    rawCode: string;
    host: XpkmSuiteHost;
  }) {
    super();
    this.#key = opts.key;
    this.#lang = opts.lang;
    this.#lineCount = opts.lineCount;
    this.#isLong = opts.isLong;
    this.#folded = opts.folded;
    this.#wrapped = opts.wrapped;
    this.#openPos = opts.openPos;
    this.#closeEndPos = opts.closeEndPos;
    this.#rawCode = opts.rawCode;
    this.#host = opts.host;
  }

  eq(o: LiveCbHeaderWidget): boolean {
    return (
      this.#key === o.#key &&
      this.#lang === o.#lang &&
      this.#lineCount === o.#lineCount &&
      this.#isLong === o.#isLong &&
      this.#folded === o.#folded &&
      this.#wrapped === o.#wrapped &&
      this.#openPos === o.#openPos &&
      this.#closeEndPos === o.#closeEndPos &&
      this.#rawCode === o.#rawCode
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const header = createDiv({
      cls: `xpkm-suite xpkm-cb-header xpkm-lp-cb-header ${this.#folded ? "is-folded" : ""}`.trim(),
    });
    const row = div(header, "xpkm-cb-header-row");
    const st = getLiveCbState(view, this.#key);
    const moveCursorOutIfInside = () => {
      const doc = view.state.doc;
      const sel = view.state.selection.main;
      if (sel.from >= this.#openPos && sel.to <= this.#closeEndPos) {
        const after = Math.min(doc.length, this.#closeEndPos + 1);
        const before = Math.max(0, this.#openPos - 1);
        const target = this.#closeEndPos < doc.length ? after : before;
        view.dispatch({
          selection: { anchor: target },
          effects: liveCbRedrawEffect.of(Date.now()),
        });
        return true;
      }
      return false;
    };
    const bump = () => view.dispatch({ effects: liveCbRedrawEffect.of(Date.now()) });

    const left = div(row, "xpkm-cb-header-left");
    const dots = div(left, "xpkm-cb-dots");
    span(dots, "xpkm-cb-dot is-red").setAttr("aria-hidden", "true");
    const yellowDot = el(dots, "button", "xpkm-cb-dot is-yellow", undefined, { type: "button" });
    setTip(yellowDot, "折叠/展开代码块");
    const greenDot = el(dots, "button", "xpkm-cb-dot is-green", undefined, { type: "button" });
    setTip(greenDot, this.#isLong ? "展开/收起长代码块" : "折叠/展开代码块");

    const langEl = span(left, "xpkm-cb-lang is-editable", formatCodeLanguageLabel(this.#lang, false));
    setTip(langEl, "点击编辑代码块语言标记");
    on(langEl, "click", (ev: Event) => {
      halt(ev, true);
      const pos = Math.min(this.#openPos + 3 + this.#lang.length, view.state.doc.length);
      view.dispatch({ selection: { anchor: pos } });
      view.focus();
    });

    const actions = div(row, "xpkm-cb-actions");
    makeBorderlessIconBtn(
      actions,
      `xpkm-cb-wrap-btn ${this.#wrapped ? "is-active" : ""}`.trim(),
      "wrap-text",
      "切换自动换行",
      () => {
        st.wrapped = !st.wrapped;
        bump();
      },
    );
    makeBorderlessIconBtn(actions, "xpkm-cb-copy-btn", "copy", "复制代码", async (btn) => {
      const info = view.state.field(editorInfoField, false);
      const fp = info?.file?.path ?? this.#host.app.workspace.getActiveFile?.()?.path ?? "";
      if (fp && this.#host.blk(fp)) {
        toast("🔒 当前受保护笔记已禁止复制代码");
        return;
      }
      await navigator.clipboard.writeText(this.#rawCode);
      btn.addClass("is-copied");
      setIcon(btn, "check");
      setTimeout(() => {
        btn.removeClass("is-copied");
        setIcon(btn, "copy");
      }, 1400);
    });
    const toggleWholeFold = () => {
      st.wholeFolded = !st.wholeFolded;
      if (st.wholeFolded && moveCursorOutIfInside()) return;
      bump();
    };
    makeBorderlessIconBtn(
      actions,
      "xpkm-cb-fold-btn",
      this.#folded ? "chevron-down" : "chevron-up",
      "折叠/展开代码块",
      toggleWholeFold,
    );

    on(yellowDot, "click", (ev: Event) => {
      halt(ev, true);
      toggleWholeFold();
    });
    on(greenDot, "click", (ev: Event) => {
      halt(ev, true);
      if (st.wholeFolded) {
        st.wholeFolded = false;
        bump();
      } else if (this.#isLong) {
        st.semiExpanded = !st.semiExpanded;
        bump();
      } else {
        toggleWholeFold();
      }
    });
    return header;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class LiveCbCompactToolsWidget extends WidgetType {
  #lang: string;
  #rawCode: string;
  #host: XpkmSuiteHost;

  constructor(lang: string, rawCode: string, host: XpkmSuiteHost) {
    super();
    this.#lang = lang;
    this.#rawCode = rawCode;
    this.#host = host;
  }

  eq(o: LiveCbCompactToolsWidget): boolean {
    return this.#lang === o.#lang && this.#rawCode === o.#rawCode;
  }

  toDOM(view: EditorView): HTMLElement {
    const overlay = createSpan({ cls: "xpkm-suite xpkm-cb-compact-tools xpkm-lp-cb-compact-tools" });
    const wm = formatCodeLanguageLabel(this.#lang, true);
    if (wm) span(overlay, "xpkm-cb-watermark", wm);
    makeBorderlessIconBtn(overlay, "xpkm-cb-compact-copy", "copy", "复制代码", async (btn) => {
      const info = view.state.field(editorInfoField, false);
      const fp = info?.file?.path ?? this.#host.app.workspace.getActiveFile?.()?.path ?? "";
      if (fp && this.#host.blk(fp)) {
        toast("🔒 当前受保护笔记已禁止复制代码");
        return;
      }
      await navigator.clipboard.writeText(this.#rawCode);
      btn.addClass("is-copied");
      setIcon(btn, "check");
      setTimeout(() => {
        btn.removeClass("is-copied");
        setIcon(btn, "copy");
      }, 1400);
    });
    return overlay;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class LiveCbCurtainWidget extends WidgetType {
  #key: string;
  #collapsed: boolean;
  #totalLines: number;
  #threshold: number;
  #lastKeptLineNo: number;
  #closeLineNo: number;

  constructor(
    key: string,
    collapsed: boolean,
    totalLines: number,
    threshold: number,
    lastKeptLineNo: number,
    closeLineNo: number,
  ) {
    super();
    this.#key = key;
    this.#collapsed = collapsed;
    this.#totalLines = totalLines;
    this.#threshold = threshold;
    this.#lastKeptLineNo = lastKeptLineNo;
    this.#closeLineNo = closeLineNo;
  }

  eq(o: LiveCbCurtainWidget): boolean {
    return (
      this.#key === o.#key &&
      this.#collapsed === o.#collapsed &&
      this.#totalLines === o.#totalLines &&
      this.#threshold === o.#threshold &&
      this.#lastKeptLineNo === o.#lastKeptLineNo &&
      this.#closeLineNo === o.#closeLineNo
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = createDiv({
      cls: `xpkm-suite xpkm-lp-cb-curtain-wrap ${this.#collapsed ? "is-semi-collapsed" : ""}`.trim(),
    });
    const btn = el(wrap, "button", "xpkm-cb-curtain xpkm-lp-cb-curtain", undefined, { type: "button" });
    setTip(
      btn,
      this.#collapsed ? `展开全部 (共 ${this.#totalLines} 行)` : `收起至前 ${this.#threshold} 行`,
    );
    setIcon(btn, this.#collapsed ? "chevron-down" : "chevron-up");
    on(btn, "mousedown", (ev: Event) => halt(ev, true));
    on(btn, "click", (ev: Event) => {
      halt(ev, true);
      const st = getLiveCbState(view, this.#key);
      st.semiExpanded = !st.semiExpanded;
      if (!st.semiExpanded) {
        const doc = view.state.doc;
        const curLn = doc.lineAt(view.state.selection.main.head).number;
        if (curLn > this.#lastKeptLineNo && curLn <= this.#closeLineNo) {
          const safeLn = doc.line(Math.min(doc.lines, Math.max(1, this.#lastKeptLineNo)));
          view.dispatch({
            selection: { anchor: safeLn.from },
            effects: liveCbRedrawEffect.of(Date.now()),
          });
          return;
        }
      }
      view.dispatch({ effects: liveCbRedrawEffect.of(Date.now()) });
    });
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class LiveCbGutterWidget extends WidgetType {
  #key: string;
  #lineNo: number;
  #relIdx: number;
  #hasFold: boolean;
  #isFolded: boolean;

  constructor(key: string, lineNo: number, relIdx: number, hasFold: boolean, isFolded: boolean) {
    super();
    this.#key = key;
    this.#lineNo = lineNo;
    this.#relIdx = relIdx;
    this.#hasFold = hasFold;
    this.#isFolded = isFolded;
  }

  eq(o: LiveCbGutterWidget): boolean {
    return (
      this.#key === o.#key &&
      this.#lineNo === o.#lineNo &&
      this.#relIdx === o.#relIdx &&
      this.#hasFold === o.#hasFold &&
      this.#isFolded === o.#isFolded
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const g = document.createElement("span");
    g.className = "xpkm-lp-cb-gutter";
    g.setAttribute("aria-hidden", "true");
    const ln = document.createElement("span");
    ln.className = "xpkm-cb-ln";
    ln.textContent = String(this.#lineNo);
    g.appendChild(ln);

    if (this.#hasFold) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `xpkm-cb-subfold ${this.#isFolded ? "is-collapsed" : ""}`.trim();
      btn.innerHTML = this.#isFolded ? CHEVRON_RIGHT_SVG : CHEVRON_DOWN_SVG;
      btn.setAttribute("aria-label", "折叠/展开子代码块");
      on(btn, "mousedown", (ev: Event) => halt(ev, true));
      on(btn, "click", (ev: Event) => {
        halt(ev, true);
        const st = getLiveCbState(view, this.#key);
        if (st.subFolded.has(this.#relIdx)) st.subFolded.delete(this.#relIdx);
        else st.subFolded.add(this.#relIdx);
        view.dispatch({ effects: liveCbRedrawEffect.of(Date.now()) });
      });
      g.appendChild(btn);
    } else {
      const sp = document.createElement("span");
      sp.className = "xpkm-cb-subfold-spacer";
      g.appendChild(sp);
    }
    return g;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class LiveCbFoldPillWidget extends WidgetType {
  #key: string;
  #relIdx: number;

  constructor(key: string, relIdx: number) {
    super();
    this.#key = key;
    this.#relIdx = relIdx;
  }

  eq(o: LiveCbFoldPillWidget): boolean {
    return this.#key === o.#key && this.#relIdx === o.#relIdx;
  }

  toDOM(view: EditorView): HTMLElement {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "xpkm-cb-fold-pill";
    pill.textContent = "⋯";
    pill.setAttribute("aria-label", "展开已折叠代码段");
    on(pill, "mousedown", (ev: Event) => halt(ev, true));
    on(pill, "click", (ev: Event) => {
      halt(ev, true);
      const st = getLiveCbState(view, this.#key);
      st.subFolded.delete(this.#relIdx);
      view.dispatch({ effects: liveCbRedrawEffect.of(Date.now()) });
    });
    return pill;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function createLivePreviewCodeblockExtension(
  host: XpkmSuiteHost,
  mountedViews: Set<EditorView>,
): Extension {
  const build = (state: EditorView["state"]): DecorationSet => {
    if (!host.on("codeblock-lite") || host.fc()) return Decoration.none;

    // Strictly per-EditorState Live Preview check (DOM-backed per-view session + editorLivePreviewField fallback)
    const sess = state.field(liveCbSessionField);
    const isLive =
      sess.domLivePreview !== null
        ? sess.domLivePreview
        : Boolean(state.field(editorLivePreviewField, false));
    if (!isLive) {
      return Decoration.none;
    }

    const info = state.field(editorInfoField, false);
    const filePath = info?.file?.path ?? host.app.workspace.getActiveFile?.()?.path ?? "";
    if (filePath && host.blk(filePath)) return Decoration.none;

    const doc = state.doc;
    const blocks = scanDocFenceBlocks(doc);
    if (blocks.length === 0) return Decoration.none;

    const threshold = Math.max(4, host.s.codeblockCollapseThreshold || 10);
    const compactMax = Math.max(0, host.s.compactCodeblockMaxLines ?? 3);

    const activeLines = new Set<number>();
    for (const r of state.selection.ranges) {
      const l0 = doc.lineAt(r.from).number;
      const l1 = doc.lineAt(r.to).number;
      for (let l = l0; l <= l1; l++) activeLines.add(l);
    }

    const entries: { from: number; to: number; order: number; deco: Decoration }[] = [];

    for (const blk of blocks) {
      const lineCount = blk.codeLines.length;
      if (lineCount === 0) continue;

      const openLine = doc.line(blk.openLineNo);
      const closeLine = doc.line(blk.closeLineNo);
      const fenceCols = measureLeadingIndentCols(openLine.text, state.tabSize);
      const wrapAttrs = (text: string): Record<string, string> => {
        const cols = fenceWrapIndent(text, fenceCols, state.tabSize);
        return cols ? { style: `--xpkm-cb-prefix: ${cols}ch` } : {};
      };
      const openActive = activeLines.has(blk.openLineNo);
      const closeActive = activeLines.has(blk.closeLineNo);
      const isCompact = compactMax > 0 && lineCount <= compactMax;

      if (isCompact) {
        if (!openActive) {
          entries.push({
            from: openLine.from,
            to: openLine.from,
            order: 1,
            deco: Decoration.line({ attributes: { class: "xpkm-lp-cb-fence-hidden" } }),
          });
        }
        for (let rel = 0; rel < lineCount; rel++) {
          const docLn = blk.openLineNo + 1 + rel;
          const lnObj = doc.line(docLn);
          const compactCls = [
            "xpkm-lp-cb-compact-line",
            rel === 0 && !openActive ? "is-compact-first" : "",
            rel === lineCount - 1 && !closeActive ? "is-compact-last" : "",
          ]
            .filter(Boolean)
            .join(" ");
          entries.push({
            from: lnObj.from,
            to: lnObj.from,
            order: 1,
            deco: Decoration.line({ attributes: { class: compactCls, ...wrapAttrs(lnObj.text) } }),
          });
          if (rel === 0) {
            entries.push({
              from: lnObj.from,
              to: lnObj.from,
              order: 2,
              deco: Decoration.widget({
                widget: new LiveCbCompactToolsWidget(blk.lang, blk.codeLines.join("\n"), host),
                side: -1,
              }),
            });
          }
        }
        if (!closeActive) {
          entries.push({
            from: closeLine.from,
            to: closeLine.from,
            order: 1,
            deco: Decoration.line({ attributes: { class: "xpkm-lp-cb-fence-hidden" } }),
          });
        }
        continue;
      }

      const st = getLiveCbState(state, blk.key);
      const cursorInBlock = Array.from(activeLines).some(
        (l) => l >= blk.openLineNo && l <= blk.closeLineNo,
      );
      const cursorInSemiOverflow = Array.from(activeLines).some(
        (l) => l >= blk.openLineNo + 1 + threshold && l <= blk.closeLineNo,
      );
      const isLong = lineCount > threshold;
      const wholeFolded = st.wholeFolded && !cursorInBlock;
      const semiCollapsed = !wholeFolded && isLong && !st.semiExpanded && !cursorInSemiOverflow;
      const hasCurtain = isLong && !wholeFolded;

      entries.push({
        from: openLine.from,
        to: openLine.from,
        order: 0,
        deco: Decoration.widget({
          widget: new LiveCbHeaderWidget({
            key: blk.key,
            lang: blk.lang,
            lineCount,
            isLong,
            folded: wholeFolded,
            wrapped: st.wrapped,
            openPos: openLine.from,
            closeEndPos: closeLine.to,
            rawCode: blk.codeLines.join("\n"),
            host,
          }),
          block: true,
          side: -1,
        }),
      });

      if (!openActive) {
        entries.push({
          from: openLine.from,
          to: openLine.from,
          order: 1,
          deco: Decoration.line({ attributes: { class: "xpkm-lp-cb-fence-hidden" } }),
        });
      }

      const subHidden = new Set<number>();
      for (const s of st.subFolded) {
        const sub = blk.subByStart.get(s);
        if (!sub) continue;
        let cursorInsideSub = false;
        for (let k = sub.bodyStartLine; k <= sub.bodyEndLine; k++) {
          if (activeLines.has(blk.openLineNo + 1 + k)) cursorInsideSub = true;
        }
        if (!cursorInsideSub) {
          for (let k = sub.bodyStartLine; k <= sub.bodyEndLine; k++) subHidden.add(k);
        }
      }

      let firstVisibleLn = -1;
      let lastVisibleLn = -1;
      for (let rel = 0; rel < lineCount; rel++) {
        const docLn = blk.openLineNo + 1 + rel;
        const hidden = wholeFolded || (semiCollapsed && rel >= threshold) || subHidden.has(rel);
        if (!hidden) {
          if (firstVisibleLn < 0) firstVisibleLn = docLn;
          lastVisibleLn = docLn;
        }
      }

      for (let rel = 0; rel < lineCount; rel++) {
        const docLn = blk.openLineNo + 1 + rel;
        const lnObj = doc.line(docLn);
        const hidden = wholeFolded || (semiCollapsed && rel >= threshold) || subHidden.has(rel);

        if (hidden) {
          entries.push({
            from: lnObj.from,
            to: lnObj.from,
            order: 1,
            deco: Decoration.line({ attributes: { class: "xpkm-lp-cb-line-hidden" } }),
          });
          continue;
        }

        const isFirstVis = docLn === firstVisibleLn && !openActive;
        const isLastVis = docLn === lastVisibleLn && !hasCurtain && !closeActive;
        const isBeforeCurtain = docLn === lastVisibleLn && hasCurtain && !closeActive;
        const cls = [
          "xpkm-lp-cb-line",
          st.wrapped ? "is-wrapped" : "",
          isFirstVis ? "is-first-line" : "",
          isLastVis ? "is-last-line" : "",
          isBeforeCurtain ? "is-before-curtain" : "",
        ]
          .filter(Boolean)
          .join(" ");

        entries.push({
          from: lnObj.from,
          to: lnObj.from,
          order: 1,
          deco: Decoration.line({
            attributes: {
              class: cls,
              ...wrapAttrs(lnObj.text),
              "data-xpkm-cb-key": blk.key,
              "data-xpkm-cb-rel": String(rel),
            },
          }),
        });

        const hasSub = blk.subByStart.has(rel);
        const isSubFolded = hasSub && st.subFolded.has(rel) && subHidden.has(blk.subByStart.get(rel)!.bodyStartLine);
        entries.push({
          from: lnObj.from,
          to: lnObj.from,
          order: 2,
          deco: Decoration.widget({
            widget: new LiveCbGutterWidget(blk.key, rel + 1, rel, hasSub, isSubFolded),
            side: -1,
          }),
        });

        if (isSubFolded) {
          entries.push({
            from: lnObj.to,
            to: lnObj.to,
            order: 3,
            deco: Decoration.widget({
              widget: new LiveCbFoldPillWidget(blk.key, rel),
              side: 1,
            }),
          });
        }
      }

      if (!closeActive) {
        entries.push({
          from: closeLine.from,
          to: closeLine.from,
          order: 1,
          deco: Decoration.line({ attributes: { class: "xpkm-lp-cb-fence-hidden" } }),
        });
      }

      if (hasCurtain) {
        entries.push({
          from: closeLine.to,
          to: closeLine.to,
          order: 4,
          deco: Decoration.widget({
            widget: new LiveCbCurtainWidget(
              blk.key,
              semiCollapsed,
              lineCount,
              threshold,
              blk.openLineNo + threshold,
              blk.closeLineNo,
            ),
            block: true,
            side: 1,
          }),
        });
      }
    }

    entries.sort((a, b) => a.from - b.from || a.to - b.to || a.order - b.order);
    const b = new RangeSetBuilder<Decoration>();
    for (const e of entries) b.add(e.from, e.to, e.deco);
    return b.finish();
  };

  const field = StateField.define<DecorationSet>({
    create: (s) => build(s),
    update: (prev, tr) => {
      if (
        tr.docChanged ||
        tr.selection ||
        tr.reconfigured ||
        tr.state.field(editorLivePreviewField, false) !== tr.startState.field(editorLivePreviewField, false) ||
        tr.effects.some((e) => e.is(liveCbRedrawEffect))
      ) {
        return build(tr.state);
      }
      return prev;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  // Per-body-line CSS `1ch` hover scope guide + zero-click auto-redraw on mount / Preview->Editor reveal!
  const hoverScopePlugin = ViewPlugin.fromClass(
    class {
      readonly #view: EditorView;
      #marked: HTMLElement[] = [];
      #lastSig = "";
      #modeObs: MutationObserver | null = null;
      #rafId = 0;
      #onMove: (ev: MouseEvent) => void;
      #onLeave: () => void;

      constructor(view: EditorView) {
        this.#view = view;
        mountedViews.add(view);

        const syncDomLiveFlag = (): boolean => {
          if (view.dom.closest(".xpkm-todo-view, .xpkm-code-view")) {
            view.state.field(liveCbSessionField).domLivePreview = false;
            return false;
          }
          const root = view.dom.closest<HTMLElement>(".markdown-source-view");
          if (!root) return Boolean(view.state.field(editorLivePreviewField, false));
          const live = root.classList.contains("is-live-preview");
          view.state.field(liveCbSessionField).domLivePreview = live;
          return live;
        };

        const kickRedraw = () => {
          if (!mountedViews.has(view)) return;
          syncDomLiveFlag();
          try {
            view.dispatch({ effects: liveCbRedrawEffect.of(Date.now()) });
          } catch {
            // Ignore if dispatching mid-update
          }
        };

        const ensureRenderedIfNeeded = () => {
          if (!mountedViews.has(view)) return;
          const live = syncDomLiveFlag();
          const hasDeco = view.state.field(field, false) !== Decoration.none;
          if (live && !hasDeco && view.state.doc.lines > 1) {
            kickRedraw();
          } else if (!live && hasDeco) {
            kickRedraw();
          }
        };

        syncDomLiveFlag();
        queueMicrotask(ensureRenderedIfNeeded);
        this.#rafId = requestAnimationFrame(() => {
          this.#rafId = 0;
          ensureRenderedIfNeeded();
        });
        void host.cfg.whenIdle().then(() => {
          ensureRenderedIfNeeded();
        });

        const srcRoot = view.dom.closest<HTMLElement>(".markdown-source-view");
        if (srcRoot && typeof MutationObserver !== "undefined") {
          let lastLive = srcRoot.classList.contains("is-live-preview");
          let lastHidden = srcRoot.style.display === "none";
          this.#modeObs = new MutationObserver(() => {
            const nowLive = srcRoot.classList.contains("is-live-preview");
            const nowHidden = srcRoot.style.display === "none";
            if (nowLive !== lastLive || (lastHidden && !nowHidden)) {
              lastLive = nowLive;
              lastHidden = nowHidden;
              syncDomLiveFlag();
              queueMicrotask(kickRedraw);
              requestAnimationFrame(kickRedraw);
            } else {
              lastLive = nowLive;
              lastHidden = nowHidden;
            }
          });
          this.#modeObs.observe(srcRoot, {
            attributes: true,
            attributeFilter: ["class", "style"],
          });
        }

        this.#onMove = (ev: MouseEvent) => {
          const t = ev.target instanceof HTMLElement ? ev.target : null;
          const lineEl = t?.closest<HTMLElement>(".cm-line.xpkm-lp-cb-line");
          if (!lineEl || !host.on("codeblock-lite")) {
            this.#clear();
            return;
          }
          const key = lineEl.getAttribute("data-xpkm-cb-key");
          const relRaw = lineEl.getAttribute("data-xpkm-cb-rel");
          if (!key || relRaw === null) return this.#clear();
          const rel = Number(relRaw);

          const blocks = scanDocFenceBlocks(view.state.doc);
          const blk = blocks.find((b) => b.key === key);
          if (!blk) return this.#clear();
          const st = getLiveCbState(view, key);
          const sub = findInnermostCodeSubBlock(blk.subBlocks, rel, st.subFolded);
          if (!sub) return this.#clear();

          const sig = `${key}:${sub.bodyStartLine}:${sub.bodyEndLine}:${sub.indentCols}`;
          if (sig === this.#lastSig) return;
          this.#clear();
          this.#lastSig = sig;

          const content = view.contentDOM;
          for (let k = sub.bodyStartLine; k <= sub.bodyEndLine; k++) {
            const rowEl = content.querySelector<HTMLElement>(
              `.cm-line.xpkm-lp-cb-line[data-xpkm-cb-key="${CSS.escape(key)}"][data-xpkm-cb-rel="${k}"]`,
            );
            if (rowEl) {
              rowEl.style.setProperty("--xpkm-scope-col", String(sub.indentCols));
              rowEl.classList.add("has-scope-guide");
              this.#marked.push(rowEl);
            }
          }
        };
        this.#onLeave = () => this.#clear();

        on(view.scrollDOM, "mousemove", this.#onMove, { passive: true });
        on(view.scrollDOM, "mouseleave", this.#onLeave);
        on(window, "blur", this.#onLeave);
      }

      #clear(): void {
        if (this.#marked.length === 0 && !this.#lastSig) return;
        for (const elRow of this.#marked) {
          elRow.classList.remove("has-scope-guide");
          elRow.style.removeProperty("--xpkm-scope-col");
        }
        this.#marked = [];
        this.#lastSig = "";
      }

      destroy(): void {
        mountedViews.delete(this.#view);
        if (this.#rafId) {
          cancelAnimationFrame(this.#rafId);
          this.#rafId = 0;
        }
        this.#modeObs?.disconnect();
        this.#modeObs = null;
        off(this.#view.scrollDOM, "mousemove", this.#onMove);
        off(this.#view.scrollDOM, "mouseleave", this.#onLeave);
        off(window, "blur", this.#onLeave);
        this.#clear();
      }
    },
  );

  return [liveCbSessionField, field, hoverScopePlugin];
}

export class CodeblockLiteModule implements XpkmModule {
  readonly id = "codeblock-lite" as const;
  readonly name = "M6 · 轻量代码块增强与旧 Admonition 兼容";
  readonly description = "阅读与编辑双态代码块顶栏、子块折叠/作用域竖线、ad-* 兼容与行内代码复制。";

  #h: XpkmSuiteHost;
  #on = false;
  #reg = false;
  #cmExts: Extension[] = [];
  #views = new Set<EditorView>();
  #cl: (() => void)[] = [];

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  #broadcastRedraw(): void {
    const stamp = Date.now();
    const seen = new Set<EditorView>();
    for (const v of this.#views) {
      seen.add(v);
      try {
        v.dispatch({ effects: liveCbRedrawEffect.of(stamp) });
      } catch {
        // Ignore mid-transaction dispatch
      }
    }
    this.#h.app.workspace.iterateAllLeaves?.((leaf) => {
      const cm = (leaf.view as unknown as { editor?: { cm?: EditorView } })?.editor?.cm;
      if (cm && !seen.has(cm)) {
        seen.add(cm);
        try {
          cm.dispatch({ effects: liveCbRedrawEffect.of(stamp) });
        } catch {
          // Ignore if extension not yet attached to leaf
        }
      }
    });
  }

  load(): void {
    const host = this.#h;
    this.#on = true;

    // Populate extension array BEFORE registerEditorExtension so Obsidian pushes non-empty extensions immediately on frame 0!
    this.#cmExts.length = 0;
    this.#cmExts.push(createLivePreviewCodeblockExtension(host, this.#views));

    if (!this.#reg) {
      this.#reg = true;
      host.pl.registerEditorExtension(this.#cmExts);

      for (const adType of LEGACY_AD_TYPES) {
        host.pl.registerMarkdownCodeBlockProcessor(adType, async (source, el, ctx) => {
          if (!this.#on || !host.on("codeblock-lite")) {
            el.createEl("pre").createEl("code", { text: source });
            return;
          }
          if (host.blk(ctx.sourcePath)) return;

          let depth = 0;
          for (let cur = el.parentElement; cur; cur = cur.parentElement) {
            if (cur.classList.contains("xpkm-legacy-ad")) depth++;
          }
          if (depth >= 3) {
            div(el, "", source);
            return;
          }

          const parsed = parseLegacyAdBlock(adType, source);
          const kind = parsed.kind;
          const collapsible = parsed.collapse !== "none";
          const wrapper = el.createDiv({
            cls: [
              "callout",
              "xpkm-suite",
              "xpkm-legacy-ad",
              `xpkm-ad-${kind}`,
              `is-${kind}`,
              collapsible ? "is-collapsible" : "",
              parsed.collapse === "closed" ? "is-collapsed" : "",
            ]
              .filter(Boolean)
              .join(" "),
            attr: {
              "data-callout": kind,
              ...(collapsible ? { "data-callout-fold": parsed.collapse === "closed" ? "-" : "+" } : {}),
            },
          });
          if (parsed.colorRgb) {
            wrapper.style.setProperty("--callout-color", parsed.colorRgb);
          }

          if (parsed.showTitleBar || collapsible) {
            const titleEl = div(wrapper, "callout-title");
            setIcon(div(titleEl, "callout-icon"), parsed.icon);
            div(titleEl, "callout-title-inner", parsed.title);
            if (collapsible) {
              const foldEl = div(titleEl, "callout-fold");
              foldEl.toggleClass("is-collapsed", parsed.collapse === "closed");
              setIcon(foldEl, "chevron-down");
              titleEl.style.cursor = "pointer";
              on(titleEl, "click", () => {
                const nowCollapsed = wrapper.classList.toggle("is-collapsed");
                foldEl.toggleClass("is-collapsed", nowCollapsed);
              });
            }
          }

          const child = new MarkdownRenderChild(wrapper);
          ctx.addChild(child);
          // Unwrap standalone Dataview hidden-key fields `(Weather::...)` outside inner code fences
          const bodyLines = parsed.bodyMarkdown.split(/\r?\n/);
          let innerFence = "";
          for (let li = 0; li < bodyLines.length; li++) {
            const rawLn = bodyLines[li];
            const strippedQ = rawLn.replace(/^\s*(?:>\s*)+/, "").trim();
            const fm = strippedQ.match(/^(`{3,}|~{3,})/);
            if (fm) {
              if (!innerFence) innerFence = fm[1][0];
              else if (fm[1][0] === innerFence) innerFence = "";
              continue;
            }
            if (!innerFence) {
              bodyLines[li] = rawLn.replace(
                /^\s*\(\s*([A-Za-z\u4e00-\u9fa5_][\w\u4e00-\u9fa5-]*)\s*::\s*([\s\S]*?)\)\s*$/,
                (_all, _k: string, val: string) => val.trim(),
              );
            }
          }
          const contentBox = div(wrapper, "callout-content");
          await MarkdownRenderer.render(
            host.app,
            bodyLines.join("\n"),
            contentBox,
            ctx.sourcePath,
            child,
          );
          for (const nestedCallout of qsa(contentBox, ".callout.is-collapsible")) {
            const nTitle = nestedCallout.querySelector<HTMLElement>(":scope > .callout-title");
            if (!nTitle || nTitle.dataset.xpkmFoldBound === "1") continue;
            nTitle.dataset.xpkmFoldBound = "1";
            nTitle.style.cursor = "pointer";
            on(nTitle, "click", (ev: MouseEvent) => {
              halt(ev, true);
              const collapsed = nestedCallout.classList.toggle("is-collapsed");
              nestedCallout.querySelector(":scope > .callout-title > .callout-fold")?.classList.toggle("is-collapsed", collapsed);
              const nContent = nestedCallout.querySelector<HTMLElement>(":scope > .callout-content");
              if (nContent) nContent.style.display = collapsed ? "none" : "";
            });
          }
        });
      }

      const DIARY_MONTHS_ZH = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];
      const DIARY_WEEKDAYS_ZH = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
      const DIARY_BAR_MONTHS: readonly [number, number, string, string][] = [
        [0, 310, "#cfe2f3", "January"],
        [320, 280, "#a2b1c9", "February"],
        [610, 310, "#76a5af", "March"],
        [930, 300, "#93c47d", "April"],
        [1240, 310, "#6aa84f", "May"],
        [1560, 300, "#8fce00", "June"],
        [1870, 310, "#ffd966", "July"],
        [2190, 310, "#f1c232", "August"],
        [2510, 300, "#ce7e00", "September"],
        [2820, 310, "#e06666", "October"],
        [3140, 300, "#f4cccc", "November"],
        [3450, 310, "#eeeeee", "December"],
      ];
      const DIARY_SKIP_PREFIXES = [
        ".obsidian/",
        "@raw/",
        "@local/",
        "@config/",
        "@logs/",
        "@attachments/",
        "@templates/",
        "@template/",
        "setup/",
      ];
      let cachedDomesticLoc: { city: string; query: string } | null = null;
      const diaryWeatherCache = new Map<string, string>();
      const DIARY_QW_KEY = "524d78200dca4be4a8536a8355c4b575";

      const fetchTimed = async (url: string, ms = 2500): Promise<Response> => {
        const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
        const tm = ac ? setTimeout(() => ac.abort(), ms) : null;
        try {
          return await fetch(url, { method: "GET", ...(ac ? { signal: ac.signal } : {}) });
        } finally {
          if (tm) clearTimeout(tm);
        }
      };

      const resolveDomesticWeather = async (targetDateISO: string, trailingMoon: string): Promise<string | null> => {
        const cacheKey = `${targetDateISO}|${trailingMoon}`;
        const hitCache = diaryWeatherCache.get(cacheKey);
        if (hitCache) return hitCache;

        if (!cachedDomesticLoc) {
          try {
            const r = await fetchTimed("https://whois.pconline.com.cn/ipJson.jsp?json=true", 2300);
            if (r.ok) {
              const buf = await r.arrayBuffer();
              let txt = "";
              try {
                txt = new TextDecoder("gbk").decode(buf);
              } catch {
                txt = new TextDecoder("utf-8").decode(buf);
              }
              const s0 = txt.indexOf("{");
              const s1 = txt.lastIndexOf("}");
              if (s0 >= 0 && s1 > s0) {
                const obj = JSON.parse(txt.slice(s0, s1 + 1)) as { city?: string; pro?: string; cityCode?: string };
                const rawCity = String(obj.city || obj.pro || "").replace(/[市省自治区特别行政区]+$/u, "").trim();
                if (rawCity) cachedDomesticLoc = { city: rawCity, query: String(obj.cityCode || rawCity).trim() };
              }
            }
          } catch {
            // Fallback below
          }
          if (!cachedDomesticLoc) {
            try {
              const r2 = await fetchTimed("https://myip.ipip.net/json", 2000);
              if (r2.ok) {
                const d2 = (await r2.json()) as { data?: { location?: string[] } };
                const loc = d2?.data?.location ?? [];
                const c2 = String(loc[2] || loc[1] || "").replace(/[市省自治区]+$/u, "").trim();
                if (c2) cachedDomesticLoc = { city: c2, query: c2 };
              }
            } catch {
              // Default to Beijing
            }
          }
        }

        const loc = cachedDomesticLoc ?? { city: "北京", query: "北京" };
        const pickIcon = (c: string) =>
          c.includes("雷")
            ? "⛈"
            : c.includes("雪")
              ? "❄"
              : c.includes("雨")
                ? "🌧"
                : c.includes("云")
                  ? "⛅"
                  : c.includes("晴")
                    ? "🌞"
                    : c.includes("阴")
                      ? "🌥"
                      : c.includes("雾") || c.includes("霾")
                        ? "🌫"
                        : "⛅";

        try {
          const gRes = await fetchTimed(
            `https://geoapi.qweather.com/v2/city/lookup?location=${encodeURIComponent(loc.query)}&key=${DIARY_QW_KEY}&number=1`,
          );
          if (gRes.ok) {
            const gJson = (await gRes.json()) as { code?: string; location?: { id?: string; name?: string }[] };
            const locId = gJson?.code === "200" ? gJson.location?.[0]?.id : "";
            if (locId) {
              const [wRes, aRes] = await Promise.all([
                fetchTimed(`https://devapi.qweather.com/v7/weather/3d?location=${encodeURIComponent(locId)}&key=${DIARY_QW_KEY}`),
                fetchTimed(`https://devapi.qweather.com/v7/air/now?location=${encodeURIComponent(locId)}&key=${DIARY_QW_KEY}`, 2000).catch(() => null),
              ]);
              if (wRes.ok) {
                const wJson = (await wRes.json()) as {
                  code?: string;
                  daily?: {
                    fxDate?: string;
                    textDay?: string;
                    tempMin?: string;
                    tempMax?: string;
                    windSpeedDay?: string;
                    windSpeedNight?: string;
                  }[];
                };
                const day =
                  wJson?.code === "200" ? (wJson.daily?.find((d) => d.fxDate === targetDateISO) ?? wJson.daily?.[0]) : null;
                if (day) {
                  let air = "";
                  if (aRes?.ok) {
                    const aJson = (await aRes.json()) as { code?: string; now?: { category?: string } };
                    if (aJson?.code === "200" && aJson.now?.category) air = ` ${aJson.now.category.trim()}`;
                  }
                  const cond = String(day.textDay || "多云").trim();
                  const wspd = Math.max(Number(day.windSpeedDay || 0), Number(day.windSpeedNight || 0));
                  const wind = wspd < 12 ? "微风习习" : wspd < 39 ? "清风徐徐" : `风速${Math.round(wspd)}km/h`;
                  const formatted = `${loc.city} ${pickIcon(cond)}${cond}，${day.tempMin}~${day.tempMax}℃${air} ${wind}${trailingMoon}`;
                  diaryWeatherCache.set(cacheKey, formatted);
                  return formatted;
                }
              }
            }
          }
        } catch {
          // Try Open-Meteo Chinese backup
        }

        try {
          const omGeo = await fetchTimed(
            `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(loc.city)}&count=1&language=zh&format=json`,
          );
          if (omGeo.ok) {
            const g = (await omGeo.json()) as { results?: { latitude: number; longitude: number }[] };
            const pt = g?.results?.[0];
            if (pt) {
              const omW = await fetchTimed(
                `https://api.open-meteo.com/v1/forecast?latitude=${pt.latitude}&longitude=${pt.longitude}&daily=weathercode,temperature_2m_max,temperature_2m_min,windspeed_10m_max&timezone=auto`,
              );
              if (omW.ok) {
                const w = (await omW.json()) as {
                  daily?: {
                    time?: string[];
                    weathercode?: number[];
                    temperature_2m_min?: number[];
                    temperature_2m_max?: number[];
                    windspeed_10m_max?: number[];
                  };
                };
                const times = w?.daily?.time ?? [];
                const idx = Math.max(0, times.indexOf(targetDateISO));
                if (times.length > 0) {
                  const code = Number(w?.daily?.weathercode?.[idx] ?? 2);
                  const cond =
                    code === 0 ? "晴" : code <= 2 ? "多云" : code === 3 ? "阴" : code <= 48 ? "雾" : code <= 67 ? "小雨" : code <= 77 ? "小雪" : code <= 82 ? "阵雨" : "雷阵雨";
                  const tMin = Math.round(Number(w?.daily?.temperature_2m_min?.[idx] ?? 0));
                  const tMax = Math.round(Number(w?.daily?.temperature_2m_max?.[idx] ?? 0));
                  const wspd = Number(w?.daily?.windspeed_10m_max?.[idx] ?? 8);
                  const wind = wspd < 12 ? "微风习习" : wspd < 39 ? "清风徐徐" : `风速${Math.round(wspd)}km/h`;
                  const formatted = `${loc.city} ${pickIcon(cond)}${cond}，${tMin}~${tMax}℃ ${wind}${trailingMoon}`;
                  diaryWeatherCache.set(cacheKey, formatted);
                  return formatted;
                }
              }
            }
          }
        } catch {
          // Keep placeholder
        }
        return null;
      };

      host.pl.registerMarkdownCodeBlockProcessor("ad-diary", (source, elNode, ctx) => {
        if (!this.#on || !host.on("codeblock-lite")) {
          elNode.createEl("pre").createEl("code", { text: source });
          return;
        }
        if (host.blk(ctx.sourcePath)) return;

        const kv: Record<string, string> = {};
        for (const ln of source.split(/\r?\n/)) {
          const m = ln.match(/^\s*([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
          if (m) kv[m[1].toLowerCase()] = m[2].trim();
        }
        const pathDate = ctx.sourcePath.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? "";
        const dateISO = /^\d{4}-\d{2}-\d{2}$/.test(kv.date ?? "") ? kv.date : pathDate || formatDateISO(new Date());
        const [yNum, mNum, dNum] = dateISO.split("-").map(Number);
        const dt = new Date(yNum || 2026, (mNum || 1) - 1, dNum || 1);
        const monthZh = kv.month || DIARY_MONTHS_ZH[(dt.getMonth() + 12) % 12] || `${mNum}月`;
        const dayStr = kv.day || String(dNum || dt.getDate());
        const weekdayZh = kv.weekday || DIARY_WEEKDAYS_ZH[dt.getDay()] || "";
        const metrics = resolveAnnualTimelineMetrics(null, ctx.sourcePath, dateISO);

        const hero = elNode.createDiv({ cls: "xpkm-suite xpkm-diary-hero" });

        // 1. Left Tear-Off Calendar Card (spans 2 rows in CSS Grid — zero float in CM6!)
        const calCard = div(hero, "xpkm-diary-hero-cal");
        const calSvg = mkSvg(
          calCard,
          "0 0 512 512",
          [
            [
              "path",
              {
                d: "m512,455c0,32 -25,57 -57,57l-398,0c-32,0 -57,-25 -57,-57l0,-327c0,-31 25,-57 57,-57l398,0c32,0 57,26 57,57l0,327z",
                fill: "#efefef",
              },
            ],
            [
              "path",
              {
                d: "m484,0l-47,0l-409,0c-15,0 -28,13 -28,28l0,157l512,0l0,-157c0,-15 -13,-28 -28,-28z",
                fill: "#cf5659",
              },
            ],
            ["circle", { cx: "462", cy: "136", r: "14", fill: "#f3aab9" }],
            ["circle", { cx: "462", cy: "94", r: "14", fill: "#f3aab9" }],
            ["circle", { cx: "419", cy: "136", r: "14", fill: "#f3aab9" }],
            ["circle", { cx: "419", cy: "94", r: "14", fill: "#f3aab9" }],
            ["circle", { cx: "376", cy: "136", r: "14", fill: "#f3aab9" }],
            ["circle", { cx: "376", cy: "94", r: "14", fill: "#f3aab9" }],
          ],
          "xpkm-diary-cal-svg",
        );
        const NS = "http://www.w3.org/2000/svg";
        const addSvgText = (
          svgEl: SVGSVGElement,
          text: string,
          attrs: Record<string, string>,
        ) => {
          const t = document.createElementNS(NS, "text");
          for (const [k, v] of Object.entries(attrs)) t.setAttribute(k, v);
          t.textContent = text;
          svgEl.appendChild(t);
        };
        const isLongMonth = monthZh.length >= 3;
        addSvgText(calSvg, monthZh, {
          x: isLongMonth ? "26" : "32",
          y: isLongMonth ? "138" : "148",
          fill: "#ffffff",
          "font-size": isLongMonth ? "96px" : "118px",
          "font-weight": "600",
        });
        addSvgText(calSvg, dayStr, {
          x: "256",
          y: "398",
          fill: "#66757f",
          "font-size": "252px",
          "text-anchor": "middle",
        });
        addSvgText(calSvg, weekdayZh, {
          x: "256",
          y: "480",
          fill: "#66757f",
          "font-size": "64px",
          "text-anchor": "middle",
        });

        // 2. Top-Right 12-Month Rainbow Annual Bar
        const barWrap = div(hero, "xpkm-diary-hero-bar");
        setTip(
          barWrap,
          `${metrics.year} 年度时间轴 · 第 ${metrics.dayOfYear} / ${metrics.totalDays} 天 (${metrics.percentage}%)`,
        );
        const ratio = Math.max(0, Math.min(1, (metrics.dayOfYear - 0.5) / Math.max(1, metrics.totalDays)));
        const tickX = Math.max(2, Math.min(3744, Math.round(ratio * 3760) - 7));
        const barShapes: ["path" | "circle" | "rect", Record<string, string>][] = [];
        for (const [x, w, fill] of DIARY_BAR_MONTHS) {
          barShapes.push(["rect", { x: String(x), y: "0", width: String(w), height: "26", rx: "2", fill }]);
        }
        barShapes.push(["rect", { x: String(tickX), y: "-3", width: "15", height: "32", rx: "3", fill: "#ff2424" }]);
        const barSvg = mkSvg(barWrap, "0 -20 3760 128", barShapes, "xpkm-annual-rainbow-svg");
        for (const [x, , , lbl] of DIARY_BAR_MONTHS) {
          addSvgText(barSvg, lbl, { x: String(x), y: "82", class: "xpkm-annual-month-lbl" });
        }

        // 3. Bottom-Right Rounded Weather + Live Collapsible Today's Created/Updated Files
        const infoBox = div(hero, "xpkm-diary-hero-box");
        const topRow = div(infoBox, "xpkm-diary-hero-row");
        const weatherEl = span(topRow, "xpkm-diary-hero-weather", kv.weather || "⛅晴朗宜人 微风习习");

        const queryDailyNotes = (): { file: TFile; kind: "新建" | "更新" }[] => {
          if (host.fc()) return [];
          const selfNorm = normalizeVaultPath(ctx.sourcePath).toLowerCase();
          const hits: { file: TFile; kind: "新建" | "更新"; sortMs: number }[] = [];
          for (const f of host.app.vault.getMarkdownFiles?.() ?? []) {
            const p = normalizeVaultPath(f.path);
            const low = p.toLowerCase();
            if (/^@?INDEX\.md$/.test(f.name) || low === selfNorm || host.blk(p)) continue;
            if (DIARY_SKIP_PREFIXES.some((pre) => low.startsWith(pre))) continue;

            const fm = host.mc(f)?.frontmatter;
            const fmCreated = typeof fm?.created === "string" ? fm.created.trim().slice(0, 10) : "";
            const fmUpdated = typeof fm?.updated === "string" ? fm.updated.trim().slice(0, 10) : "";
            const diskCreated = !fmCreated && f.stat?.ctime ? formatDateISO(new Date(f.stat.ctime)) : "";

            if (fmCreated === dateISO || diskCreated === dateISO) {
              hits.push({ file: f, kind: "新建", sortMs: f.stat?.mtime ?? 0 });
            } else if (fmUpdated === dateISO) {
              hits.push({ file: f, kind: "更新", sortMs: f.stat?.mtime ?? 0 });
            }
          }
          return hits.sort((a, b) => b.sortMs - a.sortMs);
        };

        const filesBtn = el(topRow, "button", "xpkm-diary-hero-files-btn", undefined, { type: "button" });
        span(filesBtn, "xpkm-diary-hero-ticket", "🎟️");
        const btnLbl = span(filesBtn, "xpkm-diary-hero-files-lbl", "当天创建的文件");
        const foldIcon = span(filesBtn, "xpkm-diary-hero-fold");
        setIcon(foldIcon, "chevron-right");

        const filesPanel = div(infoBox, "xpkm-diary-hero-files is-hidden");
        const updateCountBadge = () => {
          const n = queryDailyNotes().length;
          btnLbl.setText(n > 0 ? `当天创建的文件 (${n})` : "当天创建的文件");
        };
        updateCountBadge();

        const renderFilesList = () => {
          filesPanel.empty();
          const list = queryDailyNotes();
          btnLbl.setText(list.length > 0 ? `当天创建的文件 (${list.length})` : "当天创建的文件");
          if (list.length === 0) {
            div(filesPanel, "xpkm-diary-files-empty", `当日（${dateISO}）暂无其他新建或更新的笔记`);
            return;
          }
          for (const { file, kind } of list) {
            const row = el(filesPanel, "a", "xpkm-diary-file-item internal-link", undefined, {
              href: file.path,
            });
            span(row, `xpkm-diary-file-kind ${kind === "新建" ? "is-new" : "is-upd"}`, kind);
            span(row, "xpkm-diary-file-name", file.basename);
            const folder = normalizeVaultPath(file.path).split("/").slice(0, -1).join("/");
            if (folder) span(row, "xpkm-diary-file-dir", folder);
            on(row, "click", (ev: MouseEvent) => {
              halt(ev, true);
              void host.go(file.path);
            });
          }
        };

        let expanded = false;
        on(filesBtn, "mousedown", halt);
        on(filesBtn, "click", (ev: MouseEvent) => {
          halt(ev, true);
          expanded = !expanded;
          filesBtn.toggleClass("is-open", expanded);
          filesPanel.toggleClass("is-hidden", !expanded);
          if (expanded) renderFilesList();
        });

        // Auto-enrich or auto-heal weather with real domestic `.com.cn` city + Chinese weather
        // whenever placeholder is city-less (`⛅...`) OR was polluted by foreign proxy English output!
        const needsDomesticHeal =
          !kv.weather || kv.weather.startsWith("⛅") || /[A-Za-z]{4,}/.test(kv.weather);
        if (needsDomesticHeal) {
          const trailingMoon = (kv.weather || "").match(/[🌑🌒🌓🌔🌕🌖🌗🌘]$/)?.[0] ?? "🌕";
          const cachedNow = diaryWeatherCache.get(`${dateISO}|${trailingMoon}`);
          if (cachedNow) {
            weatherEl.setText(cachedNow);
          } else {
            if (/[A-Za-z]{4,}/.test(kv.weather || "")) {
              weatherEl.setText(`⛅正在同步国内实时天气… ${trailingMoon}`);
            }
            void resolveDomesticWeather(dateISO, trailingMoon).then((healed) => {
              if (!healed || !weatherEl.isConnected) return;
              weatherEl.setText(healed);
              const targetFile = host.af(ctx.sourcePath);
              if (
                targetFile instanceof TFile &&
                !host.blk(targetFile.path) &&
                kv.weather &&
                /[A-Za-z]{4,}/.test(kv.weather)
              ) {
                const staleLine = `weather: ${kv.weather}`;
                void host.app.vault
                  .process(targetFile, (raw) =>
                    raw.includes(staleLine) ? raw.replace(staleLine, `weather: ${healed}`) : raw,
                  )
                  .catch(() => {});
              }
            });
          }
        }
      });

      host.pl.registerMarkdownPostProcessor((el, ctx) => {
        if (
          this.#on &&
          host.on("codeblock-lite") &&
          !el.classList.contains("mod-frontmatter") &&
          !el.classList.contains("frontmatter") &&
          !host.blk(ctx.sourcePath)
        ) {
          enhanceReadingCodeblocks(
            host,
            el,
            ctx.sourcePath,
            Math.max(4, host.s.codeblockCollapseThreshold || 10),
            Math.max(0, host.s.compactCodeblockMaxLines ?? 3),
          );
        }
      });
    }

    const wsAny = host.app.workspace as unknown as {
      updateOptions?: () => void;
      updateExtensions?: () => void;
    };
    wsAny.updateExtensions?.();
    wsAny.updateOptions?.();

    let redrawRaf = 0;
    const scheduleRedraw = () => {
      if (!this.#on || redrawRaf) return;
      redrawRaf = requestAnimationFrame(() => {
        redrawRaf = 0;
        if (this.#on) this.#broadcastRedraw();
      });
    };
    const redrawActiveOnly = () => {
      if (!this.#on) return;
      const activeLeaf = (host.app.workspace as unknown as { activeLeaf?: { view?: unknown } }).activeLeaf;
      const cm = (activeLeaf?.view as { editor?: { cm?: EditorView } } | undefined)?.editor?.cm;
      if (cm) {
        requestAnimationFrame(() => {
          if (!this.#on) return;
          try {
            cm.dispatch({ effects: liveCbRedrawEffect.of(Date.now()) });
          } catch {
            // Ignore mid-transaction dispatch
          }
        });
      }
    };
    const refLayout = host.app.workspace.on("layout-change", scheduleRedraw);
    const refLeaf = host.app.workspace.on("active-leaf-change", redrawActiveOnly);
    const refOpen = host.app.workspace.on("file-open", redrawActiveOnly);
    const unsubCfg = host.cfg.onChange(() => scheduleRedraw());
    const unsubBus = host.sub((t) => {
      if (t === "all" || t === "config") scheduleRedraw();
    });
    this.#cl.push(
      () => {
        if (redrawRaf) cancelAnimationFrame(redrawRaf);
      },
      () => host.app.workspace.offref(refLayout),
      () => host.app.workspace.offref(refLeaf),
      () => host.app.workspace.offref(refOpen),
      unsubCfg,
      unsubBus,
    );
    this.#broadcastRedraw();
    scheduleRedraw();

    const onDocClick = (ev: MouseEvent) => {
      if (!this.#on || !host.on("codeblock-lite") || (!ev.ctrlKey && !ev.metaKey)) {
        return;
      }
      const activeFile = host.app.workspace.getActiveFile();
      if (!activeFile || host.blk(activeFile.path)) return;
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      for (let cur: HTMLElement | null = target; cur; cur = cur.parentElement) {
        if (cur.matches(".internal-embed, .markdown-embed")) {
          const rawSrc = cur.getAttribute("src") || cur.getAttribute("data-href") || "";
          if (!rawSrc) continue;
          if (host.cfg.containsBlockedReference(rawSrc)) return;
          const linkpath = rawSrc.split("|")[0].split("#")[0].trim();
          let decoded = linkpath;
          try {
            decoded = decodeURIComponent(linkpath);
          } catch {
            // Keep raw linkpath
          }
          const dest =
            host.app.metadataCache.getFirstLinkpathDest(linkpath, activeFile.path) ??
            (decoded !== linkpath
              ? host.app.metadataCache.getFirstLinkpathDest(decoded, activeFile.path)
              : null);
          if (dest && host.blk(dest.path)) return;
          if (extractEmbedCandidatePaths(rawSrc, activeFile.path).some((p) => host.blk(p))) {
            return;
          }
        }
      }

      const previewInline = target.closest("code");
      if (previewInline && !previewInline.closest("pre")) {
        const text = previewInline.textContent ?? "";
        if (text) {
          halt(ev, true);
          void navigator.clipboard.writeText(text);
          toast(`✓ 已复制行内代码：${text.slice(0, 36)}`);
          return;
        }
      }

      const cmInline = target.closest<HTMLElement>(".cm-inline-code");
      if (cmInline && !cmInline.classList.contains("cm-formatting")) {
        let codeText = "";
        if (cmInline.parentElement) {
          let cursor: Element | null = cmInline;
          while (cursor?.previousElementSibling?.classList.contains("cm-inline-code")) {
            cursor = cursor.previousElementSibling;
          }
          while (cursor?.classList.contains("cm-inline-code")) {
            if (!cursor.classList.contains("cm-formatting")) codeText += cursor.textContent ?? "";
            cursor = cursor.nextElementSibling;
          }
        }
        const finalCopy = (codeText || cmInline.textContent || "").replace(/^`+|`+$/g, "");
        if (finalCopy) {
          halt(ev, true);
          void navigator.clipboard.writeText(finalCopy);
          toast(`✓ 已复制行内代码：${finalCopy.slice(0, 36)}`);
        }
      }
    };

    on(document, "click", onDocClick, true);
    this.#cl.push(() => off(document, "click", onDocClick, true));
  }

  unload(): void {
    this.#on = false;
    this.#cmExts.length = 0;
    const wsAny = this.#h.app.workspace as unknown as {
      updateOptions?: () => void;
      updateExtensions?: () => void;
    };
    wsAny.updateExtensions?.();
    wsAny.updateOptions?.();
    this.#views.clear();
    for (const fn of this.#cl.splice(0)) fn();
  }
}
