import {
  type App,
  type ItemView,
  Menu,
  Modal,
  Notice,
  Platform,
  type WorkspaceLeaf,
  setIcon,
  setTooltip,
  type TooltipPlacement,
} from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { normalizeTodoTracks, type TimelineTrack, type TodoTrackConfig } from "../types.ts";
import {
  computeDiaryRootDir,
  isDiaryDailyFilePath,
  resolveTrackScanPaths,
  type TodoTask,
} from "../services/timeline-store.ts";
import { buildPaginationTokens, nextTriStateMarker } from "./module-logic.ts";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Mobile emulation can retain the desktop shell while disabling its Node modules. */
export function desktopRuntime(app: App): boolean {
  return Platform.isDesktopApp && !Platform.isMobile && !(app as App & { isMobile?: boolean }).isMobile;
}

export function div(parent: HTMLElement, cls: string, text?: string): HTMLDivElement {
  return parent.createDiv({ cls, ...(text !== undefined ? { text } : {}) });
}

export function span(parent: HTMLElement, cls: string, text?: string): HTMLSpanElement {
  return parent.createSpan({ cls, ...(text !== undefined ? { text } : {}) });
}

export function el<K extends keyof HTMLElementTagNameMap>(
  parent: HTMLElement,
  tag: K,
  cls?: string,
  text?: string,
  attr?: Record<string, string>,
): HTMLElementTagNameMap[K] {
  return parent.createEl(tag, {
    ...(cls ? { cls } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(attr ? { attr } : {}),
  });
}

export function mkSvg(
  parent: HTMLElement,
  viewBox: string,
  shapes: readonly ["path" | "rect" | "circle", Record<string, string>][],
  cls?: string,
  size?: number,
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  if (cls) svg.setAttribute("class", cls);
  svg.setAttribute("viewBox", viewBox);
  if (size) {
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
  }
  svg.setAttribute("aria-hidden", "true");
  for (const [t, attrs] of shapes) {
    const node = document.createElementNS(SVG_NS, t);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.appendChild(node);
  }
  parent.appendChild(svg);
  return svg;
}

export function qs<T extends Element = HTMLElement>(root: ParentNode, sel: string): T | null {
  return root.querySelector<T>(sel);
}

export function qsa<T extends Element = HTMLElement>(root: ParentNode, sel: string): T[] {
  return Array.from(root.querySelectorAll<T>(sel));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function on(
  el: EventTarget,
  ev: string,
  fn: (e: any) => unknown,
  opt?: boolean | AddEventListenerOptions,
): void {
  el.addEventListener(ev, fn as EventListener, opt);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function off(
  el: EventTarget,
  ev: string,
  fn: (e: any) => unknown,
  opt?: boolean | EventListenerOptions,
): void {
  el.removeEventListener(ev, fn as EventListener, opt);
}

export function toast(msg: string, ms?: number): void {
  new Notice(msg, ms);
}

export function halt(e: Event, stop = false): void {
  e.preventDefault();
  if (stop) e.stopPropagation();
}

export function setTip(
  el: HTMLElement,
  tip?: string,
  placement: TooltipPlacement = "top",
): void {
  el.removeAttribute("title");
  if (!tip) return;
  if (typeof setTooltip === "function") {
    setTooltip(el, tip, { placement });
  }
  if (!el.hasAttribute("aria-label")) {
    el.setAttribute("aria-label", tip);
    el.setAttribute("data-tooltip-position", placement);
  }
}

export function mountOuterCornerModalClose(modal: Modal): void {
  const { modalEl } = modal;
  modalEl.removeClass("xpkm-outer-close-shell");
  modalEl.addClass("xpkm-clean-modal-shell");
  if (modalEl.style.position !== "fixed") {
    modalEl.style.position = "relative";
  }
  for (const old of qsa(modalEl, ".xpkm-modal-edge-close")) old.remove();
}

export function stripNativeModalClose(modal: Modal): void {
  const { modalEl, containerEl } = modal;
  const purge = () => {
    for (const n of qsa(modalEl, ".modal-close-button")) n.remove();
    if (containerEl) {
      for (const n of qsa(containerEl, ".modal-close-button")) n.remove();
    }
  };
  purge();
  queueMicrotask(purge);
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(purge);
  setTimeout(purge, 20);
  if (typeof MutationObserver !== "undefined") {
    const obs = new MutationObserver(() => {
      if (!modalEl.isConnected) {
        obs.disconnect();
        return;
      }
      if (modalEl.querySelector(".modal-close-button")) purge();
    });
    obs.observe(modalEl, { childList: true });
    setTimeout(() => obs.disconnect(), 600);
  }
}

export function openGuardedModal(modal: Modal, title: string, desc?: string): HTMLElement {
  const { contentEl } = modal;
  contentEl.empty();
  contentEl.addClass("xpkm-suite", "xpkm-modal");
  mountOuterCornerModalClose(modal);
  el(contentEl, "h3", undefined, title);
  if (desc) el(contentEl, "p", "xpkm-muted-hint", desc);
  return contentEl;
}

export function renderInlineCodeText(parent: HTMLElement, text: string, cls = ""): HTMLSpanElement {
  const wrap = span(parent, cls);
  let lastIdx = 0;
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > lastIdx) wrap.appendChild(document.createTextNode(text.slice(lastIdx, m.index)));
    if (m[1] !== undefined) el(wrap, "code", "xpkm-inline-code", m[1]);
    else if (m[2] !== undefined) el(wrap, "strong", undefined, m[2]);
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < text.length || text.length === 0) {
    wrap.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
  return wrap;
}

export function mkIconBtn(
  parent: HTMLElement,
  cls: string,
  icon: string,
  title: string,
  onClick: (ev: MouseEvent) => unknown,
): HTMLButtonElement {
  const b = el(parent, "button", cls, undefined, { type: "button" });
  setTip(b, title);
  setIcon(b, icon);
  on(b, "mousedown", halt);
  on(b, "click", (ev: MouseEvent) => void onClick(ev));
  return b;
}

export function getConfiguredTracks(host: XpkmSuiteHost): TodoTrackConfig[] {
  return normalizeTodoTracks(host.s);
}

export function getTrackConfig(host: XpkmSuiteHost, trackId: TimelineTrack): TodoTrackConfig {
  const tracks = getConfiguredTracks(host);
  return tracks.find((t) => t.id === trackId) ?? tracks[0];
}

export function getTrackPathsList(tr: TodoTrackConfig): string[] {
  const arr = Array.isArray(tr.paths) && tr.paths.length > 0 ? tr.paths : [tr.path];
  return arr.filter(Boolean);
}

export function isTrackCompletelyBlocked(host: XpkmSuiteHost, tr: TodoTrackConfig): boolean {
  const paths = getTrackPathsList(tr);
  return paths.length === 0 || paths.every((p) => host.blk(p));
}

export function resolveEffectiveTrackConfig(host: XpkmSuiteHost): TodoTrackConfig {
  const tracks = getConfiguredTracks(host);
  const requested = host.st.getState().activeTrack;
  const matched = tracks.find((t) => t.id === requested);
  if (matched && !isTrackCompletelyBlocked(host, matched)) return matched;
  return tracks.find((t) => !isTrackCompletelyBlocked(host, t)) ?? matched ?? tracks[0];
}

export function resolveEffectiveTrack(host: XpkmSuiteHost): TimelineTrack {
  return resolveEffectiveTrackConfig(host).id;
}

export { resolveTrackScanPaths };

export function getTrackPaths(host: XpkmSuiteHost, track: TimelineTrack): string[] {
  const tr = getTrackConfig(host, track);
  return resolveTrackScanPaths(getTrackPathsList(tr), tr.onlyDiary).filter((p) => !host.blk(p));
}

export function getTrackFilePath(host: XpkmSuiteHost, track: TimelineTrack): string {
  const tr = getTrackConfig(host, track);
  const allowed = getTrackPathsList(tr).filter((p) => !host.blk(p));
  const primaryMd = allowed.find((p) => /\.md$/i.test(p));
  return primaryMd ?? allowed[0] ?? tr.path;
}

export function isLegacyWorkWritePath(host: XpkmSuiteHost, rawOrNormPath: string): boolean {
  const norm = host.tl.resolveWriteTargetPath(rawOrNormPath).toLowerCase();
  const tracks = getConfiguredTracks(host);
  const workTr = tracks.find((t) => t.id === "work");
  const lifeTr = tracks.find((t) => t.id === "life");
  const workNorm = (workTr ? host.tl.resolveWriteTargetPath(workTr.path) : host.s.workTimelinePath)
    .replace(/\\/g, "/")
    .toLowerCase();
  const lifeNorm = (lifeTr ? host.tl.resolveWriteTargetPath(lifeTr.path) : host.s.lifeTimelinePath)
    .replace(/\\/g, "/")
    .toLowerCase();
  if (norm === lifeNorm && lifeNorm !== workNorm) return false;
  if (/^life(?:\/|$)/i.test(norm)) return false;
  return norm === workNorm || norm === "diary/timeline.thino.md";
}

export function openSuiteSettingsTab(host: XpkmSuiteHost): void {
  const st = (host.app as unknown as {
    setting?: { open?: () => void; openTabById?: (id: string) => void };
  }).setting;
  st?.open?.();
  st?.openTabById?.(host.pl.manifest.id);
}

export function renderTrackSegmented(
  parent: HTMLElement,
  host: XpkmSuiteHost,
  activeTrack: TimelineTrack,
  opts?: { compact?: boolean; onSelect?: (track: TodoTrackConfig) => void },
): HTMLElement {
  const tracks = getConfiguredTracks(host);
  const seg = parent.createDiv({
    cls: `xpkm-segmented xpkm-track-capsule ${opts?.compact ? "is-compact" : ""}`.trim(),
    attr: { role: "tablist", "aria-label": "待办轨道切换" },
  });

  const choose = (tr: TodoTrackConfig) => {
    if (isTrackCompletelyBlocked(host, tr)) return;
    if (opts?.onSelect) return opts.onSelect(tr);
    host.st.update({ activeTrack: tr.id });
    host.emit("timeline");
  };

  let inlineTracks = tracks;
  if (tracks.length >= 4) {
    const actIdx = tracks.findIndex((t) => t.id === activeTrack);
    inlineTracks = actIdx <= 1 ? [tracks[0], tracks[1]] : [tracks[0], tracks[actIdx]];
  }

  const fmtPaths = (tr: TodoTrackConfig) => getTrackPathsList(tr).join(" + ");

  for (const tr of inlineTracks) {
    const blocked = isTrackCompletelyBlocked(host, tr);
    const active = activeTrack === tr.id;
    const b = el(seg, "button", `xpkm-seg-btn ${active ? "is-active" : ""} ${blocked ? "is-blocked" : ""}`.trim(), undefined, {
      type: "button",
      role: "tab",
      "aria-selected": String(active),
      "data-track-id": tr.id,
    });
    if (blocked) span(b, "xpkm-seg-lock", "🔒");
    else if (active) span(b, "xpkm-seg-dot");
    span(b, "xpkm-seg-lbl", tr.label);
    const pathsDesc = fmtPaths(tr);
    setTip(b, blocked ? `${tr.label} (${pathsDesc}) 已受本机隐私隔离` : `切换至「${tr.label}」(${pathsDesc})`);
    b.disabled = blocked;
    on(b, "mousedown", halt);
    on(b, "click", () => choose(tr));
  }

  if (tracks.length >= 4) {
    const moreBtn = el(seg, "button", "xpkm-seg-btn xpkm-seg-more", `▾ +${tracks.length - inlineTracks.length}`, {
      type: "button",
      "aria-haspopup": "menu",
    });
    setTip(moreBtn, `全部 ${tracks.length} 条待办轨道`);
    on(moreBtn, "click", (ev: MouseEvent) => {
      halt(ev, true);
      const menu = new Menu();
      for (const tr of tracks) {
        const blocked = isTrackCompletelyBlocked(host, tr);
        const active = tr.id === activeTrack;
        const pathsDesc = fmtPaths(tr);
        menu.addItem((item) =>
          item
            .setTitle(`${active ? "✓ " : ""}${blocked ? "🔒 " : ""}${tr.label} · ${pathsDesc}`)
            .setIcon(blocked ? "lock" : /\.md$/i.test(tr.path) ? "list-todo" : "folder")
            .setDisabled(blocked)
            .onClick(() => choose(tr)),
        );
      }
      menu.addSeparator();
      menu.addItem((item) =>
        item.setTitle("⚙ 管理待办轨道...").setIcon("settings").onClick(() => openSuiteSettingsTab(host)),
      );
      menu.showAtMouseEvent(ev);
    });
  }
  return seg;
}

export function triStateTip(status: string, markerChar?: string): string {
  if (status === "todo") {
    if (markerChar === "!") return "重要待办 [!]: 点击流转为进行中 [/]";
    if (markerChar === "?") return "待确认 [?]: 点击流转为进行中 [/]";
    if (markerChar === "*") return "星标待办 [*]: 点击流转为进行中 [/]";
    return "转为进行中 [/]";
  }
  return status === "doing" ? "标记已完成 [x]" : "重置为待办 [ ]";
}

export function mkTaskCheck(
  parent: HTMLElement,
  task: Pick<TodoTask, "status" | "markerChar" | "locator">,
  host: XpkmSuiteHost,
  isSub = false,
): HTMLButtonElement {
  const mc = task.markerChar;
  const specCls =
    task.status === "todo"
      ? mc === "!"
        ? "is-important"
        : mc === "?"
          ? "is-question"
          : mc === "*"
            ? "is-star"
            : ""
      : "";
  const cls = [
    "xpkm-task-check",
    isSub ? "xpkm-subtask-check" : "",
    `is-${task.status}`,
    specCls,
  ]
    .filter(Boolean)
    .join(" ");
  const { marker: next, carryChildren } = nextTriStateMarker(task.status);
  const tip = triStateTip(task.status, mc);
  const b = el(parent, "button", cls, "", {
    type: "button",
    "data-marker": mc,
    "data-task": mc,
  });
  setTip(b, tip);
  on(b, "mousedown", halt);
  on(b, "click", async () => {
    await host.tl.transitionTaskStatus(task.locator, next, carryChildren);
    host.emit("timeline");
  });
  return b;
}

export function formatTaskSourceNoteLabel(filePath: string): string | null {
  const norm = filePath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim();
  if (!norm || isDiaryDailyFilePath(norm)) return null;
  const base = norm.split("/").pop() ?? "";
  const low = base.toLowerCase();
  if (
    !base ||
    low === "todo-timeline.md" ||
    low.endsWith(".thino.md") ||
    /^todo-\d{4}(?:-[a-z0-9]+)?\.md$/i.test(low)
  ) {
    return null;
  }
  return base.replace(/\.md$/i, "");
}

export function renderTaskSourceChip(
  parent: HTMLElement,
  filePath: string,
  lineNumber: number,
  host: XpkmSuiteHost,
): HTMLElement | null {
  const label = formatTaskSourceNoteLabel(filePath);
  if (!label) return null;
  const chip = el(parent, "button", "xpkm-task-source-chip", undefined, { type: "button" });
  setIcon(span(chip, "xpkm-task-source-icon"), "file-text");
  span(chip, "xpkm-task-source-lbl", label);
  setTip(chip, `打开来源笔记 ${filePath} (第 ${lineNumber + 1} 行)`);
  on(chip, "mousedown", halt);
  on(chip, "click", (ev: MouseEvent) => {
    halt(ev, true);
    void host.go(filePath, lineNumber);
  });
  return chip;
}

export function renderSubtaskHierarchy(
  ul: HTMLElement,
  children: TodoTask[],
  host: XpkmSuiteHost,
): void {
  for (const child of children) {
    const li = el(ul, "li", `xpkm-subtask-item is-${child.status}`);
    const row = div(li, "xpkm-subtask-row");
    mkTaskCheck(row, child, host, true);
    const txtEl = renderInlineCodeText(row, child.cleanText, "xpkm-subtask-text is-clickable");
    setTip(txtEl, `跳转到源文件 ${child.filePath} (第 ${child.lineNumber + 1} 行)`);
    on(txtEl, "click", () => {
      void host.go(child.filePath, child.lineNumber);
    });

    if (child.children.length > 0) {
      renderSubtaskHierarchy(el(li, "ul", "xpkm-subtask-tree"), child.children, host);
    }
  }
}

export function bindKeyboardActivate(node: HTMLElement, fn: () => void): void {
  node.setAttr("tabindex", "0");
  node.setAttr("role", "button");
  on(node, "click", fn);
  on(node, "keydown", (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      halt(e);
      fn();
    }
  });
}

export function mkBtn(
  parent: HTMLElement,
  cls: string,
  text: string,
  onClick: (ev: MouseEvent) => unknown,
  title?: string,
): HTMLButtonElement {
  const b = el(parent, "button", cls, text);
  if (title) setTip(b, title);
  on(b, "click", (ev: MouseEvent) => void onClick(ev));
  return b;
}

export function renderPagerBar(
  parent: HTMLElement,
  opts: {
    page: number;
    totalPages: number;
    totalItems: number;
    unitLabel?: string;
    compact?: boolean;
    onPageChange: (nextPage: number) => void;
  },
): HTMLElement | null {
  if (opts.totalPages <= 1) return null;
  const unit = opts.unitLabel ?? "项";
  const isCompact = Boolean(opts.compact);
  const bar = div(
    parent,
    `xpkm-pager-bar${isCompact ? " is-compact" : ""}`,
  );
  bar.setAttribute("role", "navigation");
  bar.setAttribute("aria-label", "列表分页导航");

  const pagesGroup = div(bar, "xpkm-pager-pages");

  const mkArrowBtn = (
    iconName: string,
    tip: string,
    disabled: boolean,
    targetPage: number,
  ) => {
    const btn = el(
      pagesGroup,
      "button",
      `xpkm-pager-btn xpkm-pager-arrow${disabled ? " is-disabled" : ""}`,
      undefined,
      {
        type: "button",
        "aria-label": tip,
        ...(disabled ? { disabled: "true" } : {}),
      },
    );
    setIcon(span(btn, "xpkm-pager-icon"), iconName);
    setTip(btn, tip);
    on(btn, "mousedown", halt);
    on(btn, "click", (ev: MouseEvent) => {
      halt(ev, true);
      if (!disabled) opts.onPageChange(targetPage);
    });
  };

  let jumpInput!: HTMLInputElement;

  mkArrowBtn("chevron-left", "上一页", opts.page <= 1, opts.page - 1);

  const tokens = buildPaginationTokens(opts.page, opts.totalPages, isCompact);
  for (const tok of tokens) {
    if (tok === "ellipsis") {
      const ellBtn = el(pagesGroup, "button", "xpkm-pager-btn xpkm-pager-ellipsis", "…", {
        type: "button",
        "aria-label": "输入页码跳转",
      });
      setTip(ellBtn, `点击输入页码 (1–${opts.totalPages}) 直达`);
      on(ellBtn, "mousedown", halt);
      on(ellBtn, "click", (ev: MouseEvent) => {
        halt(ev, true);
        jumpInput?.focus();
        jumpInput?.select();
      });
      continue;
    }

    const isCurrent = tok === opts.page;
    const numBtn = el(
      pagesGroup,
      "button",
      `xpkm-pager-btn xpkm-pager-num${isCurrent ? " is-active" : ""}`,
      String(tok),
      {
        type: "button",
        "aria-label": `第 ${tok} 页`,
        ...(isCurrent ? { "aria-current": "page" } : {}),
      },
    );
    setTip(numBtn, isCurrent ? `当前第 ${tok} 页` : `跳转至第 ${tok} 页`);
    on(numBtn, "mousedown", halt);
    on(numBtn, "click", (ev: MouseEvent) => {
      halt(ev, true);
      if (!isCurrent) opts.onPageChange(tok);
    });
  }

  mkArrowBtn("chevron-right", "下一页", opts.page >= opts.totalPages, opts.page + 1);

  const rightGroup = div(bar, "xpkm-pager-right");
  const shortUnit = unit.split("·")[0]?.trim() || unit;
  const totalBadge = span(
    rightGroup,
    "xpkm-pager-total",
    `共 ${opts.totalItems} ${isCompact ? shortUnit : unit}`,
  );
  setTip(totalBadge, `第 ${opts.page} / ${opts.totalPages} 页 · 共 ${opts.totalItems} ${unit}`);

  const jumpWrap = div(rightGroup, "xpkm-pager-jump");
  if (!isCompact) {
    span(jumpWrap, "xpkm-pager-jump-lbl", "跳至");
  }
  jumpInput = el(jumpWrap, "input", "xpkm-pager-jump-input", undefined, {
    type: "text",
    inputmode: "numeric",
    placeholder: `${opts.page}/${opts.totalPages}`,
    "aria-label": `输入页码跳转 (1-${opts.totalPages})`,
    autocomplete: "off",
    spellcheck: "false",
  });
  setTip(jumpInput, `输入页码 (1–${opts.totalPages}) 按 Enter 直达`);

  const commitJump = () => {
    const raw = jumpInput.value.trim();
    if (!raw) return;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      jumpInput.value = "";
      return;
    }
    const target = Math.max(1, Math.min(opts.totalPages, parsed));
    jumpInput.value = "";
    if (target !== opts.page) {
      opts.onPageChange(target);
    }
  };

  on(jumpInput, "mousedown", (ev: MouseEvent) => ev.stopPropagation());
  on(jumpInput, "click", (ev: MouseEvent) => ev.stopPropagation());
  on(jumpInput, "keydown", (ev: KeyboardEvent) => {
    if (ev.key === "Enter" && !ev.isComposing) {
      halt(ev, true);
      commitJump();
    } else if (ev.key === "Escape") {
      halt(ev, true);
      jumpInput.value = "";
      jumpInput.blur();
    }
  });
  on(jumpInput, "change", () => commitJump());

  if (!isCompact) {
    span(jumpWrap, "xpkm-pager-jump-lbl", "页");
  }

  return bar;
}

export function bindDeferredViewRefresh(
  view: ItemView,
  runRefresh: () => unknown,
  checkCollapsedRight = false,
): (force?: boolean) => void {
  let rafId = 0;
  let dirty = false;
  let dead = false;
  const ws = view.app.workspace;
  const isVisible = (): boolean => {
    if (checkCollapsedRight) {
      const rs = (ws as unknown as { rightSplit?: { collapsed?: boolean } }).rightSplit;
      if (rs?.collapsed && view.leaf.getRoot() !== ws.rootSplit) return false;
    }
    const p = (view.leaf as unknown as {
      parent?: { children?: WorkspaceLeaf[]; currentTab?: number };
    }).parent;
    if (
      p &&
      Array.isArray(p.children) &&
      typeof p.currentTab === "number" &&
      p.children[p.currentTab] &&
      p.children[p.currentTab] !== view.leaf
    ) {
      return false;
    }
    const c = view.containerEl;
    return !(
      c?.isConnected &&
      (ws as unknown as { layoutReady?: boolean }).layoutReady &&
      c.clientWidth === 0 &&
      c.clientHeight === 0
    );
  };
  const schedule = (force = false) => {
    if (dead) return;
    if (!force && !isVisible()) {
      dirty = true;
      return;
    }
    dirty = false;
    if (rafId) return;
    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (!dead) void runRefresh();
      });
    } else {
      void runRefresh();
    }
  };
  const flush = () => {
    if (!dead && dirty && isVisible()) schedule(true);
  };
  view.registerEvent(ws.on("active-leaf-change", flush));
  view.registerEvent(ws.on("layout-change", flush));
  view.register(() => {
    dead = true;
    if (rafId && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  });
  return schedule;
}
