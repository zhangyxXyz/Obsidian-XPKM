import { Editor, MarkdownView, setIcon } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import type { XpkmModule } from "../types.ts";
import {
  closeTokenFor,
  stripInlineFormatting,
  toggleSymmetricWrap,
} from "../utils/module-logic.ts";
import { div, el, halt, mkSvg, off, on, setTip, span, toast } from "../utils/ui.ts";

const ENHANCED_TEXT_COLORS: readonly [string, string][] = [
  ["橙红", "#F36208"],
  ["草绿", "#81B300"],
  ["晴蓝", "#2485E3"],
  ["品红", "#C32E94"],
  ["青绿", "#13C6C3"],
];

const ENHANCED_BG_COLORS: readonly [string, string][] = [
  ["蜜桃橙", "#FFB78B"],
  ["柠檬绿", "#CDF469"],
  ["天际蓝", "#A0CCF6"],
  ["樱花粉", "#F0A7D8"],
  ["薄荷青", "#ADEFEF"],
];

const mkMarkOpen = (c: string) =>
  `<mark style="background: ${c}; color: #1a1d24; padding: 0 3px; border-radius: 3px;">`;

const RAINBOW_HIGHLIGHTS: [string, string, string, string][] = [
  ["黄", "==", "is-hl-yellow", "黄色高亮 ==text=="],
  ["红", "*==", "is-hl-red", "红色高亮 *==text==*"],
  ["绿", "**==", "is-hl-green", "绿色高亮 **==text==**"],
  ["蓝", "***==", "is-hl-blue", "蓝色高亮 ***==text==***"],
];

type SvgShapeTuple = ["path" | "rect" | "circle", Record<string, string>];

function createSvgIcon(parent: HTMLElement, cls: string, viewBox: string, shapes: readonly SvgShapeTuple[]) {
  return mkSvg(parent, viewBox, shapes, cls);
}

function appendBrushSvg(parent: HTMLElement, bristleHex: string, cls = "xpkm-brush-svg"): void {
  mkSvg(
    parent,
    "0 0 1024 1024",
    [
      ["path", { d: "M410 332l103-103 308 308-103 103z", fill: "#777677" }],
      [
        "path",
        {
          d: "M384 358s-154 128-256 100c23 38 54 77 51 79 79 18 205-51 205-51l26 26s-133 102-205 77c67 100 212 225 256 256 97 0 230-179 230-179L384 358z",
          fill: bristleHex,
        },
      ],
      ["path", { d: "M641 307l154-154 103 103-154 154z", fill: "#777677" }],
    ],
    cls,
  );
}

function appendTextColorASvg(parent: HTMLElement, barHex: string): void {
  mkSvg(
    parent,
    "0 0 1024 1024",
    [
      ["path", { d: "M127 832c0-35 29-64 64-64h641c35 0 64 29 64 64s-29 64-64 64H191c-35 0-64-29-64-64z", fill: barHex }],
      [
        "path",
        {
          d: "M587 152c-5-13-20-24-34-24h-83a39 39 0 0 0-34 24L235 680c-5 13 2 24 17 24h86c14 0 30-11 34-24l30-80a40 40 0 0 1 35-24h151c14 0 30 11 34 24l30 80a40 40 0 0 0 34 24h86c14 0 22-11 17-24L587 152zm-84 186c5-13 13-13 18 0l33 86c5 13-2 24-17 24h-51c-14 0-22-11-17-24l34-86z",
          fill: "#A5A6A7",
        },
      ],
    ],
    "xpkm-text-a-svg",
  );
}

function wrapSelection(editor: Editor, openToken: string, closeToken: string): void {
  const sel = editor.getSelection();
  const from = editor.getCursor("from");
  const res = toggleSymmetricWrap(sel, openToken, closeToken);
  editor.replaceSelection(res.replacement);
  if (res.cursorOffsetInside !== undefined) {
    editor.setCursor({ line: from.line, ch: from.ch + res.cursorOffsetInside });
  }
}

function toggleLineHeading(editor: Editor, level: 1 | 2 | 3): void {
  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  const prefix = `${"#".repeat(level)} `;
  for (let lineNo = from.line; lineNo <= to.line; lineNo++) {
    const line = editor.getLine(lineNo);
    const next = line.startsWith(prefix)
      ? line.slice(prefix.length)
      : `${prefix}${line.replace(/^#{1,6}\s+/, "")}`;
    editor.replaceRange(next, { line: lineNo, ch: 0 }, { line: lineNo, ch: line.length });
  }
}

function toggleBlockquote(editor: Editor): void {
  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  for (let lineNo = from.line; lineNo <= to.line; lineNo++) {
    const line = editor.getLine(lineNo);
    const next = /^>\s?/.test(line) ? line.replace(/^>\s?/, "") : `> ${line}`;
    editor.replaceRange(next, { line: lineNo, ch: 0 }, { line: lineNo, ch: line.length });
  }
}

function insertFencedCodeBlock(editor: Editor): void {
  const sel = editor.getSelection();
  const from = editor.getCursor("from");
  if (sel) {
    editor.replaceSelection(`\`\`\`\n${sel}\n\`\`\``);
  } else {
    editor.replaceSelection("```\n\n```");
    editor.setCursor({ line: from.line + 1, ch: 0 });
  }
}

function insertRelativeLink(editor: Editor): void {
  const sel = editor.getSelection();
  const from = editor.getCursor("from");
  if (sel) {
    editor.replaceSelection(`[${sel}](./)`);
    editor.setCursor({ line: from.line, ch: from.ch + sel.length + 5 });
  } else {
    editor.replaceSelection("[链接标题](./note.md)");
    editor.setSelection({ line: from.line, ch: from.ch + 1 }, { line: from.line, ch: from.ch + 5 });
  }
}

function clearSelectionFormatting(editor: Editor): void {
  const sel = editor.getSelection();
  if (sel) {
    editor.replaceSelection(stripInlineFormatting(sel));
    return;
  }
  const cursor = editor.getCursor();
  const line = editor.getLine(cursor.line);
  editor.replaceRange(
    stripInlineFormatting(line),
    { line: cursor.line, ch: 0 },
    { line: cursor.line, ch: line.length },
  );
}

/**
 * Builds the 5-section vertical frosted popover matching `PAL3` (`Enhanced-editing` 1:1):
 * 1. 设置插件 / 设置快捷键
 * 2. 4×2 Heading & Blue-Topaz Highlight/Cloze Grid (`H1`, `H2`, `*==`, `**==`, `***==`, `==~~`, `*==~~`, `*~~`)
 * 3. 4×2 Inline Grid (`B`, `==`, `S̶`, `I`, `x²`, `x₂`, `T`)
 * 4. 5 Colored `A` Text-Color Buttons
 * 5. 5 Colored Tilted Brush Background Highlighters
 */
function buildEnhancedBrushPopover(
  host: XpkmSuiteHost,
  getEd: () => Editor | null,
  onClose: () => void,
): HTMLElement {
  const pop = document.createElement("div");
  pop.className = "xpkm-suite xpkm-brush-popover";
  pop.setAttribute("role", "menu");
  on(pop, "mousedown", (e: Event) => halt(e, true));

  const runEditorAction = (fn: (ed: Editor) => void) => {
    const ed = getEd();
    if (!ed) {
      toast("请先聚焦一篇处于编辑模式的 Markdown 笔记");
      return;
    }
    fn(ed);
  };

  // Section 1: Plugin Settings & Hotkeys
  const sec1 = div(pop, "xpkm-bp-sec xpkm-bp-settings");
  const addMenuLink = (label: string, onClick: () => void) => {
    const btn = el(sec1, "button", "xpkm-bp-menu-item", undefined, { type: "button" });
    const ic = span(btn, "xpkm-bp-menu-icon");
    setIcon(ic, "settings");
    span(btn, "xpkm-bp-menu-label", label);
    on(btn, "mousedown", (e: Event) => halt(e));
    on(btn, "click", () => {
      onClose();
      onClick();
    });
  };

  const appSetting = (host.app as unknown as {
    setting?: {
      open?: () => void;
      openTabById?: (id: string) => { setQuery?: (q: string) => void } | undefined;
    };
  }).setting;

  addMenuLink("设置插件", () => {
    appSetting?.open?.();
    appSetting?.openTabById?.(host.pl.manifest.id);
  });
  addMenuLink("设置快捷键", () => {
    appSetting?.open?.();
    const tab = appSetting?.openTabById?.("hotkeys") as
      | {
          setQuery?: (q: string) => void;
          searchComponent?: { setValue?: (q: string) => void; inputEl?: HTMLInputElement };
          containerEl?: HTMLElement;
        }
      | undefined;
    const applyFilter = () => {
      tab?.setQuery?.("XPKM");
      tab?.searchComponent?.setValue?.("XPKM");
      const inp =
        tab?.searchComponent?.inputEl ??
        (tab?.containerEl ?? document).querySelector<HTMLInputElement>(".hotkey-search-container input");
      if (inp && inp.value !== "XPKM") {
        inp.value = "XPKM";
        inp.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    applyFilter();
    setTimeout(applyFilter, 30);
  });

  const sec2 = div(pop, "xpkm-bp-sec xpkm-bp-grid4");
  const mkGridBtn = (parent: HTMLElement, cls: string, title: string, onClick: (ed: Editor) => void) => {
    const b = el(parent, "button", `xpkm-bp-btn ${cls}`.trim(), undefined, { type: "button" });
    setTip(b, title);
    on(b, "mousedown", (e: Event) => halt(e));
    on(b, "click", () => runEditorAction(onClick));
    return b;
  };

  const h1Btn = mkGridBtn(sec2, "is-heading", "一级标题 (# )", (ed) => toggleLineHeading(ed, 1));
  createSvgIcon(h1Btn, "xpkm-bp-fmt-svg is-h", "0 0 44 28", [
    ["path", { d: "M10 8v12M10 14h10M20 8v12" }],
    ["path", { d: "M27 8h6v12" }],
    ["path", { d: "M27 20h12" }],
  ]);

  const h2Btn = mkGridBtn(sec2, "is-heading", "二级标题 (## )", (ed) => toggleLineHeading(ed, 2));
  createSvgIcon(h2Btn, "xpkm-bp-fmt-svg is-h", "0 0 44 28", [
    ["path", { d: "M8 9v10M8 14h8M16 9v10" }],
    ["path", { d: "M23 10h10c3 0 4 2 2 4l-11 6h14" }],
  ]);

  for (const [lvl, token, tip] of [
    [1, "*==", "多彩高亮-斜体：*==文本==*"],
    [2, "**==", "多彩高亮-粗体：**==文本==**"],
    [3, "***==", "多彩高亮-粗斜体：***==文本==***"],
  ] as const) {
    const hb = mkGridBtn(sec2, "is-bt-hl", tip, (ed) => wrapSelection(ed, token, closeTokenFor(token)));
    const shapes: SvgShapeTuple[] = [
      ["path", { d: "M9 19h26" }],
      ["path", { d: "M12 15h20" }],
    ];
    if (lvl > 1) shapes.push(["path", { d: "M15 11h14" }]);
    if (lvl > 2) shapes.push(["path", { d: "M18 7h8" }]);
    createSvgIcon(hb, "xpkm-bp-fmt-svg is-pyramid", "0 0 44 28", shapes);
  }

  const blkBtn = mkGridBtn(sec2, "is-blackout", "涂黑遮挡：==~~文本~~==", (ed) =>
    wrapSelection(ed, "==~~", "~~=="),
  );
  createSvgIcon(blkBtn, "xpkm-bp-fmt-svg is-blackout-svg", "0 0 44 28", [
    ["rect", { x: "9", y: "5", width: "26", height: "18", rx: "3" }],
    ["path", { d: "M9 23H35" }],
  ]);

  const paintBtn = mkGridBtn(sec2, "is-paint", "涂彩高亮：*==~~文本~~==*", (ed) =>
    wrapSelection(ed, "*==~~", "~~==*"),
  );
  createSvgIcon(paintBtn, "xpkm-bp-fmt-svg is-paint-svg", "0 0 44 28", [
    ["path", { d: "M13 20c0-7 6-12 11-12 4 0 7 3 7 6 0 2-1 3-3 3h-2c-1 0-2 1-2 2 0 2-2 4-5 4-3 0-6-1-6-3z" }],
    ["circle", { cx: "18", cy: "13", r: "1.7" }],
    ["circle", { cx: "23", cy: "11", r: "1.7" }],
    ["circle", { cx: "27", cy: "14", r: "1.7" }],
  ]);

  const hollowBtn = mkGridBtn(sec2, "is-hollow", "挖空边框：*~~文本~~*", (ed) =>
    wrapSelection(ed, "*~~", "~~*"),
  );
  createSvgIcon(hollowBtn, "xpkm-bp-fmt-svg is-hollow-svg", "0 0 44 28", [
    ["rect", { x: "10", y: "7", width: "24", height: "14", rx: "4" }],
    ["path", { d: "M14 21H30" }],
  ]);

  // Section 3: 4×2 Inline Formatting Grid (`B`, `==`, `S`, `I`, `x²`, `x₂`, `T`)
  const sec3 = div(pop, "xpkm-bp-sec xpkm-bp-grid4");
  for (const [text, cls, tip, fn] of [
    ["B", "is-bold", "粗体：**文本**", (ed: Editor) => wrapSelection(ed, "**", "**")],
    ["==", "is-mark", "高亮：==文本==", (ed: Editor) => wrapSelection(ed, "==", "==")],
    ["S", "is-strike", "删除线：~~文本~~", (ed: Editor) => wrapSelection(ed, "~~", "~~")],
    ["I", "is-italic", "斜体：*文本*", (ed: Editor) => wrapSelection(ed, "*", "*")],
    ["x²", "is-sup", "上标：<sup>文本</sup>", (ed: Editor) => wrapSelection(ed, "<sup>", "</sup>")],
    ["x₂", "is-sub", "下标：<sub>文本</sub>", (ed: Editor) => wrapSelection(ed, "<sub>", "</sub>")],
    ["T", "is-plain", "清除选中文本格式 / 纯文本", (ed: Editor) => clearSelectionFormatting(ed)],
  ] as const) {
    const b = mkGridBtn(sec3, cls, tip, fn);
    b.setText(text);
  }

  // Section 4: 5 Colored `A` Text-Color Buttons
  const sec4 = div(pop, "xpkm-bp-sec xpkm-bp-grid5");
  for (const [name, hex] of ENHANCED_TEXT_COLORS) {
    const b = mkGridBtn(sec4, "xpkm-bp-swatch-btn", `文字颜色：${name} (${hex})`, (ed) =>
      wrapSelection(ed, `<span style="color: ${hex};">`, "</span>"),
    );
    appendTextColorASvg(b, hex);
  }

  // Section 5: 5 Colored Tilted Brush Background Highlighters
  const sec5 = div(pop, "xpkm-bp-sec xpkm-bp-grid5");
  for (const [name, hex] of ENHANCED_BG_COLORS) {
    const b = mkGridBtn(sec5, "xpkm-bp-swatch-btn", `荧光背景：${name} (${hex})`, (ed) =>
      wrapSelection(ed, mkMarkOpen(hex), "</mark>"),
    );
    appendBrushSvg(b, hex, "xpkm-bp-brush-svg");
  }

  return pop;
}

function buildRichPanel(getEd: () => Editor | null, isPopover: boolean): HTMLElement {
  const panel = createDiv({
    cls: `xpkm-toolbar-panel xpkm-glass ${isPopover ? "is-popover" : "is-docked-bar"}`,
  });

  const mkTb = (
    parent: HTMLElement,
    title: string,
    fn: (editor: Editor) => void,
    icon?: string,
    label?: string,
    cls?: string,
  ) => {
    const btn = el(parent, "button", `xpkm-tb-btn ${cls ?? ""}`.trim(), label, { type: "button" });
    setTip(btn, title);
    if (icon) setIcon(btn, icon);
    on(btn, "mousedown", (e: Event) => halt(e));
    on(btn, "click", () => {
      const ed = getEd();
      if (ed) fn(ed);
    });
    return btn;
  };

  const row1 = div(panel, "xpkm-tb-group");
  const addSep = (p: HTMLElement) => span(p, "xpkm-tb-sep");

  for (const lvl of [1, 2, 3] as const) {
    mkTb(row1, `${lvl} 级标题`, (ed) => toggleLineHeading(ed, lvl), undefined, `H${lvl}`, "is-mono");
  }
  addSep(row1);

  for (const [icon, label, title, openT, closeT] of [
    ["bold", undefined, "加粗 **text**", "**", "**"],
    ["italic", undefined, "斜体 *text*", "*", "*"],
    ["strikethrough", undefined, "删除线 ~~text~~", "~~", "~~"],
    ["underline", undefined, "下划线 <u>text</u>", "<u>", "</u>"],
    [undefined, "X²", "上标 <sup>text</sup>", "<sup>", "</sup>"],
    [undefined, "X₂", "下标 <sub>text</sub>", "<sub>", "</sub>"],
  ] as [string | undefined, string | undefined, string, string, string][]) {
    mkTb(row1, title, (ed) => wrapSelection(ed, openT, closeT), icon, label, label ? "is-mono" : undefined);
  }
  addSep(row1);

  mkTb(row1, "行内代码 `code`", (ed) => wrapSelection(ed, "`", "`"), "code");
  mkTb(row1, "围栏代码块 ```", (ed) => insertFencedCodeBlock(ed), "square-code");
  mkTb(row1, "引用块 >", (ed) => toggleBlockquote(ed), "quote");
  mkTb(row1, "标准相对 Markdown 链接 [text](./path.md)", (ed) => insertRelativeLink(ed), "link");
  mkTb(row1, "清除选中文本格式", (ed) => clearSelectionFormatting(ed), "eraser");

  const row2 = div(panel, "xpkm-tb-group xpkm-tb-swatches");
  for (const [label, token, cls, title] of RAINBOW_HIGHLIGHTS) {
    mkTb(row2, title, (ed) => wrapSelection(ed, token, closeTokenFor(token)), undefined, `==${label}`, `xpkm-hl-btn ${cls}`);
  }
  addSep(row2);

  for (const [name, cssColor] of ENHANCED_TEXT_COLORS) {
    mkTb(
      row2,
      `文字颜色：${name}`,
      (ed) => wrapSelection(ed, `<span style="color: ${cssColor};">`, "</span>"),
      undefined,
      "A",
      "xpkm-color-text-btn",
    ).style.setProperty("--swatch", cssColor);
  }
  addSep(row2);

  for (const [name, cssColor] of ENHANCED_BG_COLORS) {
    mkTb(
      row2,
      `荧光背景：${name}`,
      (ed) => wrapSelection(ed, mkMarkOpen(cssColor), "</mark>"),
      undefined,
      "Aa",
      "xpkm-color-bg-btn",
    ).style.setProperty("--swatch-bg", cssColor);
  }
  return panel;
}

export class EditingToolbarModule implements XpkmModule {
  readonly id = "editing-toolbar" as const;
  readonly name = "M3 · 增强排版格式刷与工具栏";
  readonly description = "状态栏橙色格式刷 🧹 弹窗与悬浮/停靠排版工具栏。";

  #h: XpkmSuiteHost;
  #sbEl: HTMLElement | null = null;
  #popEl: HTMLElement | null = null;
  #r: HTMLElement | null = null;
  #v: MarkdownView | null = null;
  #o = false;
  #cl: (() => void)[] = [];

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  load(): void {
    const host = this.#h;
    this.#o = host.st.getState().toolbarExpanded;
    const ws = host.app.workspace;

    const sb = host.pl.addStatusBarItem();
    this.#sbEl = sb;
    sb.addClass("xpkm-suite", "xpkm-statusbar-brush", "ewt-statusbar-button", "mod-clickable");
    setTip(sb, "打开 XPKM 增强排版格式面板");
    appendBrushSvg(sb, "#FCAF6D", "xpkm-sb-brush-svg");
    on(sb, "mousedown", (e: Event) => halt(e, true));
    on(sb, "click", (e: Event) => {
      halt(e, true);
      this.#togglePop();
    });

    const onDocDown = (ev: MouseEvent) => {
      if (!this.#popEl) return;
      const target = ev.target as Node | null;
      if (target && (this.#popEl.contains(target) || this.#sbEl?.contains(target))) return;
      this.#closePop();
    };
    const onDocKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && this.#popEl) {
        this.#closePop();
      }
    };
    on(document, "mousedown", onDocDown, true);
    on(document, "keydown", onDocKey, true);

    const sync = () => {
      if (!ws.getActiveViewOfType(MarkdownView) && this.#popEl) {
        this.#closePop();
      }
      this.#mt();
    };

    const r1 = ws.on("active-leaf-change", sync);
    const r2 = ws.on("layout-change", sync);
    const r3 = host.sub(sync);
    this.#cl.push(() => {
      ws.offref(r1);
      ws.offref(r2);
      r3();
      off(document, "mousedown", onDocDown, true);
      off(document, "keydown", onDocKey, true);
    });
    ws.onLayoutReady(sync);
    sync();
  }

  unload(): void {
    for (const fn of this.#cl.splice(0)) fn();
    this.#closePop();
    this.#sbEl?.remove();
    this.#sbEl = null;
    this.#um();
  }

  toggleFloatingPanel(): void {
    if (this.#h.s.toolbarPosition === "statusbar-brush") {
      this.#togglePop();
      return;
    }
    if (this.#h.s.toolbarPosition !== "floating-aa") {
      toast("当前排版工具条处于常驻停靠栏模式");
      return;
    }
    this.#o = !this.#o;
    this.#h.st.update({ toolbarExpanded: this.#o });
    this.#mt();
  }

  #ed(): Editor | null {
    const candidate = this.#h.app.workspace.getActiveViewOfType(MarkdownView);
    if (!candidate) return null;
    if (candidate.getMode() === "preview") {
      const cmds = (this.#h.app as unknown as {
        commands?: { executeCommandById?: (id: string) => void };
      }).commands;
      cmds?.executeCommandById?.("markdown:toggle-preview");
    }
    return candidate.getMode() === "source" ? candidate.editor : null;
  }

  #closePop(): void {
    this.#popEl?.remove();
    this.#popEl = null;
    this.#sbEl?.removeClass("is-active");
  }

  #togglePop(): void {
    if (this.#popEl) {
      this.#closePop();
      return;
    }
    if (!this.#sbEl) return;

    const pop = buildEnhancedBrushPopover(
      this.#h,
      () => this.#ed(),
      () => this.#closePop(),
    );
    document.body.appendChild(pop);

    const rect = this.#sbEl.getBoundingClientRect();
    const popWidth = 216;
    const left = Math.max(10, Math.min(window.innerWidth - popWidth - 10, rect.right - popWidth + 14));
    const bottom = Math.max(32, window.innerHeight - rect.top + 8);
    pop.style.left = `${left}px`;
    pop.style.bottom = `${bottom}px`;

    this.#popEl = pop;
    this.#sbEl.addClass("is-active");
  }

  #um(): void {
    this.#r?.remove();
    this.#r = null;
    this.#v = null;
  }

  #mt(): void {
    const host = this.#h;
    if (!host.on("editing-toolbar")) return this.#um();
    const mode = host.s.toolbarPosition;
    if (mode === "statusbar-brush") return this.#um();

    const view = host.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || view.getMode() !== "source") return this.#um();
    const contentEl = view.containerEl.querySelector<HTMLElement>(".view-content");
    if (!contentEl) return;

    this.#um();
    this.#v = view;

    const root = createDiv({
      cls: `xpkm-suite xpkm-toolbar-host mode-${mode} ${this.#o ? "is-expanded" : ""}`,
    });
    on(root, "mousedown", (ev: Event) => halt(ev));

    const getEd = () => {
      const active = host.app.workspace.getActiveViewOfType(MarkdownView);
      return active && active === this.#v && active.getMode() === "source" ? active.editor : null;
    };

    if (mode === "floating-aa") {
      if (this.#o) root.appendChild(buildRichPanel(getEd, true));
      const trigger = el(root, "button", `xpkm-aa-trigger ${this.#o ? "is-active" : ""}`, "Aa", {
        type: "button",
        "aria-expanded": String(this.#o),
      });
      setTip(trigger, "展开/收起 XPKM 排版工具条 (Aa)");
      on(trigger, "mousedown", (e: Event) => halt(e));
      on(trigger, "click", () => {
        this.#o = !this.#o;
        host.st.update({ toolbarExpanded: this.#o });
        this.#mt();
      });
      contentEl.appendChild(root);
    } else {
      root.appendChild(buildRichPanel(getEd, false));
      if (mode === "top-docked") contentEl.prepend(root);
      else contentEl.appendChild(root);
    }
    this.#r = root;
  }
}
