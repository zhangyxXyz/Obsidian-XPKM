import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  drawSelection,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { TextFileView, TFile, type ViewStateResult, WorkspaceLeaf, setIcon } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { VIEW_TYPE_CODE } from "../types.ts";
import { normalizeVaultPath } from "../utils/markdown.ts";
import {
  computeCodeSubBlocks,
  findInnermostCodeSubBlock,
  formatCodeLanguageLabel,
  type CodeSubBlock,
} from "../utils/module-logic.ts";
import { div, el, halt, off, on, setTip, span, toast } from "../utils/ui.ts";

export const CODE_FILE_EXTS =
  "yaml,yml,toml,json,jsonc,jsonl,ini,conf,cfg,env,properties,editorconfig,gitignore,gitattributes,xml,plist,csv,tsv,txt,log,diff,patch,sh,bash,zsh,ps1,psm1,psd1,bat,cmd,py,lua,rb,pl,js,mjs,cjs,ts,mts,cts,jsx,tsx,css,scss,less,html,htm,vue,sql,graphql,c,h,cpp,hpp,cc,cxx,inl,cs,rs,go,java,kt,swift,hlsl,hlsli,ush,usf,glsl,vert,frag,comp,shader,uplugin,uproject,cmake".split(
    ",",
  );

const CFG_EXEMPT = new Set([
  "@config/config.yaml",
  "@local/config.yaml",
  "_config/config.yaml",
  "_local/config.yaml",
]);
const M_CMT = Decoration.mark({ class: "xpkm-cv-cmt" });
const M_SEC = Decoration.mark({ class: "xpkm-cv-sec" });
const M_KEY = Decoration.mark({ class: "xpkm-cv-key" });
const M_STR = Decoration.mark({ class: "xpkm-cv-str" });
const M_NUM = Decoration.mark({ class: "xpkm-cv-num" });

function createSyntaxExtension(ext: string): Extension {
  const isJson = ext === "json" || ext === "jsonc" || ext === "jsonl" || ext === "uplugin" || ext === "uproject";
  const allowSemiCmt = ext === "ini" || ext === "cfg" || ext === "conf";
  const allowDashCmt = ext === "sql" || ext === "lua";
  const build = (view: EditorView): DecorationSet => {
    const b = new RangeSetBuilder<Decoration>();
    const doc = view.state.doc;
    let lastTo = -1;
    for (const { from, to } of view.visibleRanges) {
      let pos = from;
      while (pos <= to) {
        const line = doc.lineAt(pos);
        if (line.from > lastTo && line.length > 0 && line.length <= 2000) {
          lastTo = line.to;
          const text = line.text;
          const base = line.from;
          const trimmed = text.trimStart();
          const lead = text.length - trimmed.length;
          if (
            (!isJson && trimmed.startsWith("#")) ||
            trimmed.startsWith("//") ||
            (allowSemiCmt && trimmed.startsWith(";")) ||
            (allowDashCmt && trimmed.startsWith("--"))
          ) {
            b.add(base + lead, line.to, M_CMT);
          } else if (!isJson && /^\[[^[\]]+\]\s*(?:[#;].*)?$/.test(trimmed)) {
            const closeIdx = text.indexOf("]", lead);
            b.add(base + lead, base + closeIdx + 1, M_SEC);
            if (closeIdx + 1 < text.length) {
              const cIdx = text.indexOf("#", closeIdx + 1);
              if (cIdx >= 0) b.add(base + cIdx, line.to, M_CMT);
            }
          } else {
            const spans: [number, number, Decoration][] = [];
            const keyMatch = text.match(/^(\s*(?:-\s+)?)([A-Za-z0-9_./"-]+)(\s*[:=])/);
            let scanStart = 0;
            if (keyMatch) {
              const ks = keyMatch[1].length;
              const ke = ks + keyMatch[2].length;
              spans.push([ks, ke, M_KEY]);
              scanStart = ke + keyMatch[3].length;
            }
            const rest = text.slice(scanStart);
            const tokRe = isJson
              ? /"(?:\\.|[^"\\])*"|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b/g
              : /"(?:\\.|[^"\\])*"|'(?:''|[^'])*'|(?:^|\s)(#.*)$|\b(?:true|false|null|yes|no)\b|-?\b\d+(?:\.\d+)?\b/g;
            let m: RegExpExecArray | null;
            while ((m = tokRe.exec(rest)) !== null) {
              if (m[1] !== undefined) {
                const hashOff = m[0].indexOf("#");
                spans.push([scanStart + m.index + hashOff, text.length, M_CMT]);
                break;
              }
              const s0 = scanStart + m.index;
              const s1 = s0 + m[0].length;
              const ch = m[0][0];
              spans.push([s0, s1, ch === '"' || ch === "'" ? M_STR : M_NUM]);
            }
            spans.sort((a, c) => a[0] - c[0]);
            let cur = 0;
            for (const [s0, s1, dec] of spans) {
              if (s0 >= cur && s1 > s0) {
                b.add(base + s0, base + s1, dec);
                cur = s1;
              }
            }
          }
        }
        pos = line.to + 1;
      }
    }
    return b.finish();
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = build(v);
      }
      update(u: ViewUpdate): void {
        if (u.docChanged || u.viewportChanged) this.decorations = build(u.view);
      }
    },
    { decorations: (v) => v.decorations },
  );
}

function loadCmCommands(): Extension[] {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const cmd = require("@codemirror/commands") as {
      history?: () => Extension;
      defaultKeymap?: readonly unknown[];
      historyKeymap?: readonly unknown[];
      indentWithTab?: unknown;
    };
    const out: Extension[] = [];
    if (typeof cmd.history === "function") out.push(cmd.history());
    const keys = [
      ...(cmd.defaultKeymap ?? []),
      ...(cmd.historyKeymap ?? []),
      ...(cmd.indentWithTab ? [cmd.indentWithTab] : []),
    ];
    if (keys.length > 0) out.push(keymap.of(keys as never));
    return out;
  } catch {
    return [];
  }
}

class CvFoldMarker extends GutterMarker {
  #folded: boolean;
  constructor(folded: boolean) {
    super();
    this.#folded = folded;
  }
  eq(o: CvFoldMarker): boolean {
    return this.#folded === o.#folded;
  }
  toDOM(): Node {
    const s = document.createElement("span");
    s.className = `xpkm-cb-subfold ${this.#folded ? "is-collapsed" : ""}`.trim();
    s.innerHTML = this.#folded
      ? `<svg viewBox="0 0 12 12" width="11" height="11" fill="none" aria-hidden="true"><path d="M4.4 2.8 7.6 6 4.4 9.2" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      : `<svg viewBox="0 0 12 12" width="11" height="11" fill="none" aria-hidden="true"><path d="M2.8 4.4 6 7.6l3.2-3.2" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    return s;
  }
}

class CvFoldPillWidget extends WidgetType {
  #line0: number;
  #toggle: (l0: number) => void;
  constructor(line0: number, toggle: (l0: number) => void) {
    super();
    this.#line0 = line0;
    this.#toggle = toggle;
  }
  eq(o: CvFoldPillWidget): boolean {
    return this.#line0 === o.#line0;
  }
  toDOM(): HTMLElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "xpkm-cb-fold-pill";
    b.textContent = "⋯";
    on(b, "mousedown", (ev: Event) => halt(ev, true));
    on(b, "click", (ev: Event) => {
      halt(ev, true);
      this.#toggle(this.#line0);
    });
    return b;
  }
}

const cvFoldEffect = StateEffect.define<number>();

function createCodeViewFoldAndScopeExtensions(
  foldedStarts: Set<number>,
  tabSize: number,
  getView: () => EditorView | null,
): Extension[] {
  let cachedDoc: EditorState["doc"] | null = null;
  let cachedBlocks: CodeSubBlock[] = [];
  let cachedMap = new Map<number, CodeSubBlock>();

  const ensureBlocks = (doc: EditorState["doc"]) => {
    if (doc === cachedDoc) return;
    cachedDoc = doc;
    if (doc.lines > 4000) {
      cachedBlocks = [];
      cachedMap = new Map();
      return;
    }
    const lines: string[] = [];
    for (let i = 1; i <= doc.lines; i++) lines.push(doc.line(i).text);
    cachedBlocks = computeCodeSubBlocks(lines, tabSize);
    cachedMap = new Map();
    for (const b of cachedBlocks) {
      if (!cachedMap.has(b.startLine)) cachedMap.set(b.startLine, b);
    }
  };

  const toggleLine0 = (l0: number) => {
    if (foldedStarts.has(l0)) foldedStarts.delete(l0);
    else foldedStarts.add(l0);
    getView()?.dispatch({ effects: cvFoldEffect.of(Date.now()) });
  };

  const foldDecoField = StateField.define<DecorationSet>({
    create: (s) => buildDeco(s),
    update: (prev, tr) => {
      if (tr.docChanged) foldedStarts.clear();
      if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(cvFoldEffect))) {
        return buildDeco(tr.state);
      }
      return prev;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  function buildDeco(state: EditorState): DecorationSet {
    ensureBlocks(state.doc);
    if (foldedStarts.size === 0) return Decoration.none;
    const activeLines = new Set<number>();
    for (const r of state.selection.ranges) {
      const a0 = state.doc.lineAt(r.from).number - 1;
      const a1 = state.doc.lineAt(r.to).number - 1;
      for (let k = a0; k <= a1; k++) activeLines.add(k);
    }
    const hidden = new Set<number>();
    const activeFolds = new Set<number>();
    for (const s of foldedStarts) {
      const blk = cachedMap.get(s);
      if (!blk) continue;
      let cursorIn = false;
      for (let k = blk.bodyStartLine; k <= blk.bodyEndLine; k++) {
        if (activeLines.has(k)) cursorIn = true;
      }
      if (!cursorIn) {
        activeFolds.add(s);
        for (let k = blk.bodyStartLine; k <= blk.bodyEndLine; k++) hidden.add(k);
      }
    }

    const entries: { from: number; to: number; order: number; deco: Decoration }[] = [];
    for (const s of activeFolds) {
      if (!hidden.has(s) && s + 1 <= state.doc.lines) {
        const ln = state.doc.line(s + 1);
        entries.push({
          from: ln.to,
          to: ln.to,
          order: 2,
          deco: Decoration.widget({ widget: new CvFoldPillWidget(s, toggleLine0), side: 1 }),
        });
      }
    }
    for (const h of hidden) {
      if (h + 1 <= state.doc.lines) {
        const ln = state.doc.line(h + 1);
        entries.push({
          from: ln.from,
          to: ln.from,
          order: 1,
          deco: Decoration.line({ attributes: { class: "xpkm-lp-cb-line-hidden" } }),
        });
      }
    }
    entries.sort((a, b) => a.from - b.from || a.order - b.order);
    const builder = new RangeSetBuilder<Decoration>();
    for (const e of entries) builder.add(e.from, e.to, e.deco);
    return builder.finish();
  }

  const foldGutterExt = gutter({
    class: "cm-foldGutter xpkm-cv-fold-gutter",
    lineMarker: (view, line) => {
      ensureBlocks(view.state.doc);
      const l0 = view.state.doc.lineAt(line.from).number - 1;
      if (!cachedMap.has(l0)) return null;
      return new CvFoldMarker(foldedStarts.has(l0));
    },
    lineMarkerChange: (u) => u.docChanged || u.transactions.some((t) => t.effects.some((e) => e.is(cvFoldEffect))),
    domEventHandlers: {
      mousedown: (view, line, ev) => {
        ensureBlocks(view.state.doc);
        const l0 = view.state.doc.lineAt(line.from).number - 1;
        if (!cachedMap.has(l0)) return false;
        ev.preventDefault();
        toggleLine0(l0);
        return true;
      },
    },
  });

  const scopePlugin = ViewPlugin.fromClass(
    class {
      #guide: HTMLElement | null = null;
      #chPx = 0;
      #onMove: (ev: MouseEvent) => void;
      #onLeave: () => void;

      constructor(view: EditorView) {
        this.#onMove = (ev: MouseEvent) => {
          const t = ev.target instanceof HTMLElement ? ev.target : null;
          if (!t?.closest(".cm-content")) return this.#hide();
          ensureBlocks(view.state.doc);
          if (cachedBlocks.length === 0) return this.#hide();
          const pos = view.posAtCoords({ x: ev.clientX, y: ev.clientY });
          if (pos === null) return this.#hide();
          const l0 = view.state.doc.lineAt(pos).number - 1;
          const sub = findInnermostCodeSubBlock(cachedBlocks, l0, foldedStarts);
          if (!sub) return this.#hide();

          const scroller = view.scrollDOM;
          const startPos = view.state.doc.line(sub.bodyStartLine + 1).from;
          const endPos = view.state.doc.line(Math.min(view.state.doc.lines, sub.bodyEndLine + 1)).from;
          const endBlock = view.lineBlockAt(endPos);
          const startBlock = view.lineBlockAt(startPos);
          if (endBlock.bottom <= startBlock.top) return this.#hide();

          if (!this.#guide) {
            this.#guide = document.createElement("div");
            this.#guide.className = "xpkm-cb-scope-guide xpkm-lp-scope-guide";
            scroller.appendChild(this.#guide);
          }
          if (!this.#chPx) this.#chPx = view.defaultCharacterWidth || 8.1;

          const sRect = scroller.getBoundingClientRect();
          const cRect = view.contentDOM.getBoundingClientRect();
          const padLeft = parseFloat(getComputedStyle(view.contentDOM).paddingLeft || "12") || 12;
          const leftPx = cRect.left - sRect.left + scroller.scrollLeft + padLeft + sub.indentCols * this.#chPx + 1;

          this.#guide.style.top = `${startBlock.top}px`;
          this.#guide.style.height = `${Math.max(4, endBlock.bottom - startBlock.top)}px`;
          this.#guide.style.left = `${leftPx}px`;
          this.#guide.classList.add("is-visible");
        };
        this.#onLeave = () => this.#hide();
        on(view.scrollDOM, "mousemove", this.#onMove, { passive: true });
        on(view.scrollDOM, "mouseleave", this.#onLeave);
        on(window, "blur", this.#onLeave);
      }

      #hide(): void {
        this.#guide?.classList.remove("is-visible");
      }

      destroy(): void {
        off(getView()?.scrollDOM ?? window, "mousemove", this.#onMove);
        off(getView()?.scrollDOM ?? window, "mouseleave", this.#onLeave);
        off(window, "blur", this.#onLeave);
        this.#guide?.remove();
        this.#guide = null;
      }
    },
  );

  return [lineNumbers(), foldGutterExt, foldDecoField, scopePlugin];
}

export class XpkmCodeView extends TextFileView {
  #h: XpkmSuiteHost;
  #cm: EditorView | null = null;
  #raw = "";
  #sync = false;
  #blk = false;
  #ext = "";
  #editing = false;
  #wrapped = true;
  #editComp = new Compartment();
  #wrapComp = new Compartment();
  #modeActionEl: HTMLElement | null = null;
  #modeBadgeEl: HTMLElement | null = null;
  #saveBtnEl: HTMLButtonElement | null = null;
  #unsub: (() => void) | null = null;
  #lnEl: HTMLElement | null = null;
  #hostEl: HTMLElement | null = null;
  #foldedStarts = new Set<number>();

  constructor(leaf: WorkspaceLeaf, host: XpkmSuiteHost) {
    super(leaf);
    this.#h = host;
  }

  getViewType(): string {
    return VIEW_TYPE_CODE;
  }

  getDisplayText(): string {
    return this.file?.name ?? "Code";
  }

  getIcon(): string {
    return "file-code";
  }

  getMode(): "preview" | "source" {
    return this.#editing ? "source" : "preview";
  }

  override getState(): Record<string, unknown> {
    return {
      ...super.getState(),
      mode: this.#editing ? "source" : "preview",
    };
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const st = state && typeof state === "object" ? (state as Record<string, unknown>) : {};
    if (st.mode === "source" || st.mode === "preview") {
      this.#editing = st.mode === "source";
    }
    await super.setState(state, result);
    this.#syncReadEditUi();
  }

  toggleReadEditMode(): void {
    this.#editing = !this.#editing;
    this.#syncReadEditUi();
    if (this.#editing) {
      this.#cm?.focus();
      toast("✏️ 已切换为可编辑源码模式");
    } else {
      void this.save();
      toast("📖 已切换为只读阅读模式");
    }
  }

  #buildEditExtension(): Extension {
    return this.#editing
      ? [EditorState.readOnly.of(false), EditorView.editable.of(true), highlightActiveLineGutter(), highlightActiveLine()]
      : [EditorState.readOnly.of(true), EditorView.editable.of(false)];
  }

  #syncReadEditUi(): void {
    if (this.#modeActionEl) {
      this.#modeActionEl.empty();
      setIcon(this.#modeActionEl, this.#editing ? "book-open" : "edit-3");
      const tip = this.#editing ? "当前视图：正在编辑（点击切换为只读阅读）" : "当前视图：只读阅读（点击切换为编辑源码）";
      this.#modeActionEl.setAttribute("aria-label", tip);
      setTip(this.#modeActionEl, tip, "bottom");
    }
    if (this.#modeBadgeEl) {
      this.#modeBadgeEl.setText(this.#editing ? "编辑中" : "只读");
      this.#modeBadgeEl.toggleClass("is-editing", this.#editing);
    }
    if (this.#saveBtnEl) {
      this.#saveBtnEl.style.display = this.#editing ? "" : "none";
    }
    this.contentEl.toggleClass("is-readonly", !this.#editing);
    if (this.#cm) {
      this.#cm.dispatch({
        effects: this.#editComp.reconfigure(this.#buildEditExtension()),
      });
    }
  }

  #isBlocked(file: TFile | null): boolean {
    if (!file) return false;
    const norm = normalizeVaultPath(file.path);
    if (CFG_EXEMPT.has(norm.toLowerCase())) return false;
    return this.#h.blk(norm);
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("xpkm-suite", "xpkm-code-view");
    if (!this.#modeActionEl) {
      this.#modeActionEl = this.addAction("edit-3", "当前视图：只读阅读（点击切换为编辑源码）", () => {
        this.toggleReadEditMode();
      });
    }
    this.#syncReadEditUi();
    this.#unsub = this.#h.cfg.onChange(() => {
      void this.#h.cfg.whenIdle().then(() => {
        const nextBlk = this.#isBlocked(this.file);
        if (nextBlk !== this.#blk) this.#render(this.#raw);
      });
    });
  }

  async onClose(): Promise<void> {
    this.#unsub?.();
    this.#unsub = null;
    this.#cm?.destroy();
    this.#cm = null;
  }

  getViewData(): string {
    if (this.#blk || !this.#cm) return this.#raw;
    return this.#cm.state.doc.toString();
  }

  setViewData(data: string, clear: boolean): void {
    this.#raw = data;
    const ext = (this.file?.extension ?? "txt").toLowerCase();
    const nextBlk = this.#isBlocked(this.file);
    if (!clear && this.#cm && !nextBlk && !this.#blk && ext === this.#ext) {
      const cur = this.#cm.state.doc.toString();
      if (cur !== data) {
        this.#sync = true;
        this.#cm.dispatch({ changes: { from: 0, to: cur.length, insert: data } });
        this.#sync = false;
      }
      this.#updLines();
      return;
    }
    this.#render(data);
  }

  clear(): void {
    this.#raw = "";
    this.#cm?.destroy();
    this.#cm = null;
  }

  scrollToLine(line0: number): void {
    if (!this.#cm) return;
    const doc = this.#cm.state.doc;
    const ln = Math.max(1, Math.min(doc.lines, Math.floor(line0) + 1));
    const info = doc.line(ln);
    this.#cm.dispatch({
      selection: { anchor: info.from },
      effects: EditorView.scrollIntoView(info.from, { y: "center" }),
    });
    this.#cm.focus();
  }

  #updLines(): void {
    if (this.#lnEl && this.#cm) {
      this.#lnEl.setText(`${this.#cm.state.doc.lines} 行`);
    }
  }

  #render(data: string): void {
    this.#cm?.destroy();
    this.#cm = null;
    this.#foldedStarts.clear();
    const root = this.contentEl;
    root.empty();
    root.addClass("xpkm-suite", "xpkm-code-view");

    const file = this.file;
    const norm = file ? normalizeVaultPath(file.path) : "";
    const ext = (file?.extension ?? "txt").toLowerCase();
    this.#ext = ext;
    this.#blk = this.#isBlocked(file);

    if (this.#blk) {
      div(root, "xpkm-empty-card", "🔒 该文件受本机 blocked_paths 隐私保护，已隔离展示");
      return;
    }

    const tabUnit = ext === "py" || ext === "ps1" ? "    " : "  ";
    if (CFG_EXEMPT.has(norm.toLowerCase()) && !this.#cm) {
      this.#editing = true;
    }

    const bar = div(root, "xpkm-cv-bar xpkm-cb-header");
    const headerRow = div(bar, "xpkm-cb-header-row");
    const left = div(headerRow, "xpkm-cv-left xpkm-cb-header-left");
    const dots = div(left, "xpkm-cb-dots");
    span(dots, "xpkm-cb-dot is-red").setAttr("aria-hidden", "true");
    span(dots, "xpkm-cb-dot is-yellow").setAttr("aria-hidden", "true");
    span(dots, "xpkm-cb-dot is-green").setAttr("aria-hidden", "true");
    span(left, "xpkm-cv-lang", formatCodeLanguageLabel(ext, false) || ext.toUpperCase());
    span(left, "xpkm-cv-path", norm || this.getDisplayText());
    if (CFG_EXEMPT.has(norm.toLowerCase())) {
      span(left, "xpkm-cv-live", "● 实时配置 · 自动保存生效");
    }

    const right = div(headerRow, "xpkm-cv-right xpkm-cb-actions");
    this.#lnEl = span(right, "xpkm-cv-lines");
    this.#modeBadgeEl = span(right, `xpkm-cv-mode-pill ${this.#editing ? "is-editing" : ""}`.trim(), this.#editing ? "编辑中" : "只读");
    setTip(this.#modeBadgeEl, "点击切换只读阅读 / 编辑源码模式");
    on(this.#modeBadgeEl, "click", () => this.toggleReadEditMode());

    const mkIconAction = (
      cls: string,
      iconName: string,
      tip: string,
      fn: (btn: HTMLButtonElement) => void | Promise<void>,
    ): HTMLButtonElement => {
      const b = el(right, "button", `xpkm-cb-icon-btn ${cls}`.trim(), undefined, { type: "button" });
      setIcon(b, iconName);
      setTip(b, tip, "bottom");
      on(b, "click", (ev: Event) => {
        halt(ev, true);
        void fn(b);
      });
      return b;
    };

    const wrapBtn = mkIconAction(
      `xpkm-cb-wrap-btn ${this.#wrapped ? "is-active" : ""}`.trim(),
      "wrap-text",
      "切换自动换行",
      (btn) => {
        this.#wrapped = !this.#wrapped;
        btn.toggleClass("is-active", this.#wrapped);
        this.#cm?.dispatch({
          effects: this.#wrapComp.reconfigure(this.#wrapped ? EditorView.lineWrapping : []),
        });
      },
    );
    void wrapBtn;

    mkIconAction("xpkm-cb-fold-btn", "chevrons-down-up", "折叠 / 展开全部顶层子块", (btn) => {
      if (!this.#cm) return;
      if (this.#foldedStarts.size > 0) {
        this.#foldedStarts.clear();
        setIcon(btn, "chevrons-down-up");
      } else {
        const lines: string[] = [];
        for (let i = 1; i <= this.#cm.state.doc.lines; i++) lines.push(this.#cm.state.doc.line(i).text);
        for (const b of computeCodeSubBlocks(lines, tabUnit.length)) {
          if (b.indentCols === 0) this.#foldedStarts.add(b.startLine);
        }
        if (this.#foldedStarts.size > 0) setIcon(btn, "chevrons-up-down");
      }
      this.#cm.dispatch({ effects: cvFoldEffect.of(Date.now()) });
    });

    mkIconAction("xpkm-cb-copy-btn", "copy", "复制全部代码", async (btn) => {
      await navigator.clipboard.writeText(this.getViewData());
      btn.addClass("is-copied");
      setIcon(btn, "check");
      setTimeout(() => {
        btn.removeClass("is-copied");
        setIcon(btn, "copy");
      }, 1400);
    });

    this.#saveBtnEl = mkIconAction("xpkm-cv-save-btn", "save", "保存文件 (Ctrl+S)", async (btn) => {
      await this.save();
      btn.addClass("is-copied");
      setIcon(btn, "check");
      toast("✅ 已保存");
      setTimeout(() => {
        btn.removeClass("is-copied");
        setIcon(btn, "save");
      }, 1200);
    });

    this.#hostEl = div(root, "xpkm-cv-editor");
    const state = EditorState.create({
      doc: data,
      extensions: [
        ...createCodeViewFoldAndScopeExtensions(this.#foldedStarts, tabUnit.length, () => this.#cm),
        this.#editComp.of(this.#buildEditExtension()),
        this.#wrapComp.of(this.#wrapped ? EditorView.lineWrapping : []),
        drawSelection(),
        EditorState.tabSize.of(tabUnit.length),
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              void this.save().then(() => toast("✅ 已保存"));
              return true;
            },
          },
          {
            key: "Tab",
            run: (v) => {
              if (!this.#editing) return false;
              v.dispatch(v.state.replaceSelection(tabUnit));
              return true;
            },
          },
        ]),
        ...loadCmCommands(),
        createSyntaxExtension(ext),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !this.#sync) {
            this.data = u.state.doc.toString();
            this.#raw = this.data;
            this.#updLines();
            this.requestSave();
          }
        }),
      ],
    });
    this.#cm = new EditorView({ state, parent: this.#hostEl });
    this.#syncReadEditUi();
    this.#updLines();
  }
}
