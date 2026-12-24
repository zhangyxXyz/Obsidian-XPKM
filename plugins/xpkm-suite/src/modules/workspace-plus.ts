import { App, Menu, Modal, setIcon } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import type { WorkspacePersistMode, XpkmModule } from "../types.ts";
import { resolveWorkspacePersistMode } from "../utils/module-logic.ts";
import {
  div,
  el,
  halt,
  mkBtn,
  mountOuterCornerModalClose,
  on,
  openGuardedModal,
  qsa,
  setTip,
  span,
  stripNativeModalClose,
  toast,
} from "../utils/ui.ts";

interface CoreWorkspacesInstance {
  workspaces: Record<string, unknown>;
  activeWorkspace?: string;
  saveWorkspace(name: string): void;
  loadWorkspace(name: string): Promise<void> | void;
  deleteWorkspace?(name: string): void;
  saveData?(): Promise<void> | void;
}

interface CoreWorkspacesPluginWrap {
  enabled: boolean;
  enable?: () => Promise<void> | void;
  instance?: CoreWorkspacesInstance;
}

function getCoreWorkspacesWrap(app: App): CoreWorkspacesPluginWrap | null {
  const internal = (app as unknown as {
    internalPlugins?: {
      getPluginById?: (id: string) => CoreWorkspacesPluginWrap | undefined;
      plugins?: Record<string, CoreWorkspacesPluginWrap>;
    };
  }).internalPlugins;
  if (!internal) return null;
  return typeof internal.getPluginById === "function"
    ? internal.getPluginById("workspaces") ?? null
    : internal.plugins?.workspaces ?? null;
}

function getCoreInstance(app: App): CoreWorkspacesInstance | null {
  const wrap = getCoreWorkspacesWrap(app);
  return wrap?.enabled && wrap.instance ? wrap.instance : null;
}

class EnableCoreWorkspacesModal extends Modal {
  #w: CoreWorkspacesPluginWrap | null;
  #cb: () => void;
  constructor(app: App, wrap: CoreWorkspacesPluginWrap | null, onEnabled: () => void) {
    super(app);
    this.#w = wrap;
    this.#cb = onEnabled;
  }
  onOpen(): void {
    const el = openGuardedModal(
      this,
      "📁 需要开启核心 Workspaces 插件",
      "Workspace Plus 依赖 Obsidian 核心「工作区 (Workspaces)」管理布局快照。",
    );
    const actions = div(el, "xpkm-modal-actions");
    mkBtn(actions, "", "稍后", () => this.close());
    if (typeof this.#w?.enable === "function") {
      mkBtn(actions, "mod-cta", "一键开启核心 Workspaces 插件", async () => {
        await this.#w?.enable?.();
        toast("✅ 已开启核心 Workspaces 插件");
        this.close();
        this.#cb();
      });
    }
  }
}

class ConfirmWorkspaceDeleteModal extends Modal {
  #n: string;
  #cb: () => void;
  constructor(app: App, wsName: string, onConfirm: () => void) {
    super(app);
    this.#n = wsName;
    this.#cb = onConfirm;
  }
  onOpen(): void {
    const el = openGuardedModal(
      this,
      "确认删除工作区",
      `确定要删除工作区「${this.#n}」的归档快照吗？`,
    );
    const actions = div(el, "xpkm-modal-actions");
    mkBtn(actions, "", "取消", () => this.close());
    mkBtn(actions, "mod-warning", "确认删除", () => {
      this.#cb();
      this.close();
    });
  }
}

class WorkspaceSwitcherModal extends Modal {
  #ctl: WorkspacePlusModule;
  #anchorEl: HTMLElement | null;
  #q = "";
  #idx = 0;
  #renaming: string | null = null;
  #archiveBarEl!: HTMLElement;
  #resultsEl!: HTMLElement;
  #inputEl!: HTMLInputElement;

  constructor(host: XpkmSuiteHost, ctl: WorkspacePlusModule, anchorEl: HTMLElement | null = null) {
    super(host.app);
    this.#ctl = ctl;
    this.#anchorEl = anchorEl;
  }

  onOpen(): void {
    const { contentEl, modalEl } = this;
    const bgEl = (this as unknown as { bgEl?: HTMLElement }).bgEl;
    modalEl.addClass("xpkm-ws-modal-shell", "workspaces-plus-modal");
    contentEl.empty();
    contentEl.addClass("xpkm-suite", "xpkm-ws-modal");

    if (this.#anchorEl) {
      modalEl.addClass("is-quick-switch");
      if (bgEl) bgEl.style.backgroundColor = "transparent";
      const rect = this.#anchorEl.getBoundingClientRect();
      const left = Math.max(12, Math.min(window.innerWidth - 456, rect.left - 150));
      const bottom = Math.max(34, window.innerHeight - rect.top + 8);
      modalEl.style.position = "fixed";
      modalEl.style.left = `${left}px`;
      modalEl.style.bottom = `${bottom}px`;
      modalEl.style.top = "auto";
      modalEl.style.margin = "0";
    }
    mountOuterCornerModalClose(this);
    stripNativeModalClose(this);

    const inputWrap = div(contentEl, "xpkm-ws-input-wrap");
    const pill = div(inputWrap, "xpkm-ws-search-pill");
    setIcon(span(pill, "xpkm-ws-search-icon"), "search");
    this.#inputEl = el(pill, "input", "xpkm-ws-input", undefined, {
      type: "text",
      placeholder: "筛选或输入新工作区名称（Shift+↵ 新建归档）...",
    });
    const wsCloseBtn = el(inputWrap, "button", "xpkm-qspot-close", undefined, {
      type: "button",
      "aria-label": "关闭 (Esc)",
    });
    setIcon(wsCloseBtn, "x");
    setTip(wsCloseBtn, "关闭 (Esc)");
    on(wsCloseBtn, "mousedown", halt);
    on(wsCloseBtn, "click", (ev: MouseEvent) => {
      halt(ev, true);
      this.close();
    });

    this.#archiveBarEl = div(contentEl, "xpkm-ws-archive-bar");
    this.#resultsEl = div(contentEl, "xpkm-ws-list");

    const footer = div(contentEl, "prompt-instructions xpkm-ws-instructions");
    for (const [kbd, desc] of [
      ["↵", "切换/重置"],
      ["shift ↵", "归档保存"],
      ["ctrl ↵", "重命名"],
      ["shift ⌫", "删除"],
      ["esc", "关闭"],
    ] as const) {
      const inst = div(footer, "prompt-instruction");
      el(inst, "kbd", "prompt-instruction-command", kbd);
      span(inst, "", desc);
    }

    this.scope.register([], "Escape", (evt) => {
      if (this.#renaming !== null) {
        halt(evt);
        this.#cancelRename();
        return false;
      }
      this.close();
      return false;
    });

    const active = this.#ctl.cur();
    const initialList = this.#names();
    const activePos = initialList.indexOf(active);
    if (activePos >= 0) this.#idx = activePos;

    on(this.#inputEl, "input", () => {
      this.#q = this.#inputEl.value;
      this.#idx = 0;
      this.#render();
    });

    on(this.#inputEl, "keydown", (ev: KeyboardEvent) => {
      if (ev.isComposing || this.#renaming !== null) return;
      const filtered = this.#names();
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        halt(ev);
        if (filtered.length > 0) {
          this.#idx = (this.#idx + (ev.key === "ArrowDown" ? 1 : filtered.length - 1)) % filtered.length;
          this.#render();
        }
      } else if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
        halt(ev);
        const target = filtered[this.#idx];
        if (target) this.#startRename(target);
      } else if (ev.key === "Enter" && ev.shiftKey) {
        halt(ev);
        const name = this.#q.trim() || filtered[this.#idx] || `Workspace-${this.#ctl.names().length + 1}`;
        const exists = this.#ctl.names().includes(name);
        this.#ctl.save(name, !exists);
        this.#q = "";
        this.#inputEl.value = "";
        this.#render();
      } else if (ev.key === "Enter" && ev.altKey) {
        halt(ev);
        const target = filtered[this.#idx] ?? this.#q.trim();
        if (target) {
          const curActive = this.#ctl.cur();
          if (curActive && this.#ctl.names().includes(curActive)) {
            this.#ctl.save(curActive, false);
          }
          if (this.#ctl.names().includes(target)) {
            void this.#ctl.go(target);
          } else {
            this.#ctl.save(target, true);
          }
          this.close();
        }
      } else if (ev.key === "Enter") {
        halt(ev);
        const target = filtered[this.#idx];
        if (target) {
          void this.#ctl.go(target);
          this.close();
        } else if (this.#q.trim()) {
          this.#ctl.save(this.#q.trim(), true);
          this.close();
        }
      } else if ((ev.key === "Backspace" || ev.key === "Delete") && ev.shiftKey && filtered[this.#idx]) {
        halt(ev);
        this.#del(filtered[this.#idx]);
      }
    });

    this.#render();
    setTimeout(() => this.#inputEl.focus(), 15);
  }

  #del(name: string): void {
    new ConfirmWorkspaceDeleteModal(this.app, name, () => {
      this.#ctl.del(name);
      const rem = this.#names();
      this.#idx = rem.length > 0 ? Math.max(0, Math.min(this.#idx, rem.length - 1)) : 0;
      this.#render();
    }).open();
  }

  #names(): string[] {
    const saved = this.#ctl.names();
    const active = this.#ctl.cur() || "Default";
    const all = saved.length > 0 ? saved : [active];
    const low = this.#q.trim().toLowerCase();
    return low ? all.filter((n) => n.toLowerCase().includes(low)) : all;
  }

  #cancelRename(): void {
    this.#renaming = null;
    this.#resultsEl.removeClass("renaming");
    this.#render();
    this.#inputEl.focus();
  }

  #startRename(name: string): void {
    this.#renaming = name;
    this.#resultsEl.addClass("renaming");
    const rowItem = qsa(this.#resultsEl, ".workspace-item").find(
      (n) => n.dataset.workspaceName === name,
    );
    if (!rowItem) {
      this.#renaming = null;
      this.#resultsEl.removeClass("renaming");
      return;
    }

    rowItem.contentEditable = "true";
    rowItem.setAttr("spellcheck", "false");
    rowItem.focus();

    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(rowItem);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }

    let settled = false;
    const finish = (commit: boolean) => {
      if (settled) return;
      settled = true;
      const next = (rowItem.textContent ?? "").replace(/\r?\n/g, "").trim();
      rowItem.contentEditable = "false";
      this.#renaming = null;
      this.#resultsEl.removeClass("renaming");

      if (commit && next && next !== name) {
        this.#ctl.ren(name, next);
        const filtered = this.#names();
        const newPos = filtered.indexOf(next);
        this.#idx =
          newPos >= 0
            ? newPos
            : filtered.length > 0
              ? Math.max(0, Math.min(this.#idx, filtered.length - 1))
              : 0;
      }
      this.#render();
      this.#inputEl.focus();
    };

    on(rowItem, "keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Enter" && !ev.isComposing) {
        halt(ev, true);
        finish(true);
      } else if (ev.key === "Escape") {
        halt(ev, true);
        finish(false);
      }
    });
    on(rowItem, "blur", () => finish(false), { once: true });
  }

  #renderArchiveBar(): void {
    this.#archiveBarEl.empty();
    const active = this.#ctl.cur() || "Default";
    const activeMode = this.#ctl.getMode(active);
    const savedNames = this.#ctl.names();
    const isSaved = savedNames.includes(active);

    const statusCol = div(this.#archiveBarEl, "xpkm-ws-cur-status");
    const statusTop = div(statusCol, "xpkm-ws-cur-top");
    span(statusTop, "xpkm-ws-cur-lbl", `当前：${active}`);
    span(
      statusTop,
      `xpkm-ws-mode-tag ${activeMode === "live" ? "is-live" : "is-locked"}`,
      activeMode === "live" ? "🔄 实时记忆" : "🔒 锁定快照",
    );
    span(
      statusCol,
      "xpkm-ws-cur-hint",
      activeMode === "live"
        ? "自动记录中间打开的卡片与分屏"
        : "临时开合标签不污染快照，点击即重置",
    );

    const btnCol = div(this.#archiveBarEl, "xpkm-ws-cur-actions");
    if (isSaved) {
      const resetBtn = el(btnCol, "button", "xpkm-ws-bar-btn", "↺ 重置", { type: "button" });
      setTip(resetBtn, `丢弃临时打开的标签页，恢复至「${active}」归档快照`);
      on(resetBtn, "mousedown", halt);
      on(resetBtn, "click", (ev: Event) => {
        halt(ev, true);
        void this.#ctl.resetCurrent();
        this.close();
      });
    }

    const archBtn = el(btnCol, "button", "xpkm-ws-bar-btn is-primary", "📥 归档当前布局", {
      type: "button",
    });
    setTip(archBtn, `将当前全部打开的中间文档卡片、分屏与侧栏归档保存至「${active}」`);
    on(archBtn, "mousedown", halt);
    on(archBtn, "click", (ev: Event) => {
      halt(ev, true);
      this.#ctl.archiveCurrent();
      this.#render();
    });
  }

  #render(): void {
    this.#renderArchiveBar();
    this.#resultsEl.empty();
    const savedNames = this.#ctl.names();
    const filtered = this.#names();
    this.#idx = filtered.length > 0 ? Math.max(0, Math.min(this.#idx, filtered.length - 1)) : 0;
    const active = this.#ctl.cur() || "Default";

    if (filtered.length === 0) {
      const createRow = div(this.#resultsEl, "xpkm-ws-create-empty");
      span(createRow, "", `未找到「${this.#q.trim()}」`);
      const createBtn = el(
        createRow,
        "button",
        "xpkm-ws-bar-btn is-primary",
        `+ 以当前布局新建「${this.#q.trim()}」`,
        { type: "button" },
      );
      on(createBtn, "click", () => {
        const n = this.#q.trim();
        if (n) {
          this.#ctl.save(n, true);
          this.close();
        }
      });
      return;
    }

    filtered.forEach((name, i) => {
      const isCurrent = name === active;
      const isSaved = savedNames.includes(name);
      const mode = this.#ctl.getMode(name);
      const wrapper = div(this.#resultsEl, "workspace-results");
      if (isCurrent) {
        setIcon(div(wrapper, "active-workspace"), "check");
      } else {
        const spacer = div(wrapper, "active-workspace is-idle");
        setIcon(spacer, "layout");
      }

      const itemEl = div(
        wrapper,
        `workspace-item ${i === this.#idx ? "is-selected" : ""} ${isCurrent ? "is-current" : ""}`.trim(),
        name,
      );
      itemEl.dataset.workspaceName = name;
      setTip(
        itemEl,
        isCurrent
          ? `点击重置恢复「${name}」的归档快照`
          : `切换并加载「${name}」的全部打开文档与卡片布局`,
      );

      // Per-workspace persistence mode toggle pill: 🔒 锁定 vs 🔄 记忆
      const modeBtn = el(
        wrapper,
        "button",
        `xpkm-ws-row-mode ${mode === "live" ? "is-live" : "is-locked"}`,
        mode === "live" ? "🔄 记忆" : "🔒 锁定",
        { type: "button" },
      );
      setTip(
        modeBtn,
        mode === "live"
          ? "当前为「实时记忆」：自动刷新保存中间打开的卡片（点击切换为锁定快照）"
          : "当前为「锁定快照」：按归档还原，切换即重置（点击切换为实时记忆）",
      );
      on(modeBtn, "mousedown", halt);
      on(modeBtn, "click", (ev: Event) => {
        halt(ev, true);
        void this.#ctl.toggleMode(name).then(() => this.#render());
      });

      const archRowBtn = div(wrapper, "archive-workspace");
      setTip(archRowBtn, `将当前窗口布局归档覆盖至「${name}」`);
      setIcon(archRowBtn, "download");
      on(archRowBtn, "mousedown", halt);
      on(archRowBtn, "click", (ev: Event) => {
        halt(ev, true);
        this.#ctl.save(name, !isSaved);
        this.#render();
      });

      if (isSaved) {
        const renameBtn = div(wrapper, "rename-workspace");
        setTip(renameBtn, "重命名工作区 (Ctrl+Enter)");
        setIcon(renameBtn, "pencil");
        on(renameBtn, "mousedown", halt);
        on(renameBtn, "click", (ev: Event) => {
          ev.stopPropagation();
          this.#idx = i;
          this.#startRename(name);
        });

        const delBtn = div(wrapper, "delete-workspace");
        setTip(delBtn, "删除工作区 (Shift+Backspace)");
        setIcon(delBtn, "trash-2");
        on(delBtn, "mousedown", halt);
        on(delBtn, "click", (ev: Event) => {
          ev.stopPropagation();
          this.#del(name);
        });
      }

      on(wrapper, "mousemove", () => {
        if (this.#renaming !== null || this.#idx === i) return;
        this.#idx = i;
        for (const node of qsa(this.#resultsEl, ".workspace-item")) {
          node.toggleClass("is-selected", node === itemEl);
        }
      });

      on(itemEl, "click", () => {
        if (this.#renaming !== null || itemEl.contentEditable === "true") return;
        if (isSaved) void this.#ctl.go(name);
        this.close();
      });
    });
  }
}

export class WorkspacePlusModule implements XpkmModule {
  readonly id = "workspace-plus" as const;
  readonly name = "M4 · Workspace Plus 工作区增强";
  readonly description = "支持单工作区独立「🔒 锁定快照（切换即重置）/ 🔄 实时记忆」模式与一键归档当前布局。";

  #h: XpkmSuiteHost;
  #sb: HTMLElement | null = null;
  #ids = new Set<string>();
  #st: ReturnType<typeof setTimeout> | null = null;
  #gen = 0;
  #q: Promise<void> = Promise.resolve();
  #cl: (() => void)[] = [];

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  load(): void {
    const host = this.#h;
    const sb = host.pl.addStatusBarItem();
    this.#sb = sb;
    sb.addClass("xpkm-suite", "xpkm-statusbar-ws", "plugin-workspaces-plus", "mod-clickable");
    on(sb, "click", () => this.open(true));
    on(sb, "contextmenu", (ev: MouseEvent) => {
      halt(ev, true);
      const active = this.cur();
      const mode = this.getMode(active);
      const menu = new Menu();
      menu.addItem((it) =>
        it
          .setTitle(`📥 将当前打开布局归档至「${active}」`)
          .setIcon("download")
          .onClick(() => this.archiveCurrent()),
      );
      if (this.names().includes(active)) {
        menu.addItem((it) =>
          it
            .setTitle(`↺ 重置恢复「${active}」归档快照`)
            .setIcon("rotate-ccw")
            .onClick(() => void this.resetCurrent()),
        );
      }
      menu.addItem((it) =>
        it
          .setTitle(
            mode === "live"
              ? `🔒 将「${active}」设为锁定快照（切换即重置）`
              : `🔄 将「${active}」设为实时记忆（自动刷新存档）`,
          )
          .setIcon(mode === "live" ? "lock" : "refresh-cw")
          .onClick(() => void this.toggleMode(active)),
      );
      menu.addSeparator();
      menu.addItem((it) =>
        it
          .setTitle("📂 打开工作区管理面板...")
          .setIcon("layout")
          .onClick(() => this.open(true)),
      );
      menu.showAtMouseEvent(ev);
    });

    this.#usb();
    this.#sdc();

    const ws = host.app.workspace;
    const refLayout = ws.on("layout-change", () => {
      this.#usb();
      this.#qs();
    });
    const refLeaf = ws.on("active-leaf-change", () => {
      this.#qs();
    });
    const refFile = ws.on("file-open", () => {
      this.#qs();
    });
    this.#cl.push(() => {
      ws.offref(refLayout);
      ws.offref(refLeaf);
      ws.offref(refFile);
    });
  }

  unload(): void {
    if (this.#st) {
      clearTimeout(this.#st);
      this.#st = null;
    }
    this.#cc();
    this.#sb?.remove();
    this.#sb = null;
    for (const fn of this.#cl.splice(0)) fn();
  }

  names(): string[] {
    const inst = getCoreInstance(this.#h.app);
    return inst?.workspaces ? Object.keys(inst.workspaces).sort((a, b) => a.localeCompare(b)) : [];
  }

  cur(): string {
    const inst = getCoreInstance(this.#h.app);
    return inst?.activeWorkspace || this.names()[0] || "Default";
  }

  getMode(name: string): WorkspacePersistMode {
    const s = this.#h.s;
    const fallback: WorkspacePersistMode = s.workspaceDefaultMode === "live" ? "live" : "locked";
    return resolveWorkspacePersistMode(name, s.workspaceModes, fallback);
  }

  async setMode(name: string, mode: WorkspacePersistMode): Promise<void> {
    if (!name) return;
    this.#h.s.workspaceModes = { ...(this.#h.s.workspaceModes ?? {}), [name]: mode };
    await this.#h.save();
    if (mode === "live" && this.cur() === name) {
      const inst = getCoreInstance(this.#h.app);
      if (inst && inst.workspaces[name]) {
        inst.saveWorkspace(name);
        void inst.saveData?.();
      }
    }
    this.#usb();
  }

  async toggleMode(name: string): Promise<WorkspacePersistMode> {
    const next: WorkspacePersistMode = this.getMode(name) === "live" ? "locked" : "live";
    await this.setMode(name, next);
    toast(
      next === "live"
        ? `🔄 工作区「${name}」已开启实时记忆：自动记录并刷新打开的中间文档与卡片`
        : `🔒 工作区「${name}」已锁定快照：按归档还原，切换即重置`,
    );
    return next;
  }

  #usb(): void {
    if (!this.#sb) return;
    this.#sb.empty();
    setIcon(span(this.#sb, "xpkm-ws-sb-icon"), "layout");
    const wrap = getCoreWorkspacesWrap(this.#h.app);
    if (!wrap || !wrap.enabled) {
      span(this.#sb, "xpkm-ws-sb-name", "Workspaces (未启用)");
      setTip(this.#sb, "点击启用并管理工作区");
      return;
    }
    const active = this.cur();
    const mode = this.getMode(active);
    span(this.#sb, "xpkm-ws-sb-name", active);
    span(this.#sb, `xpkm-ws-sb-mode ${mode === "live" ? "is-live" : "is-locked"}`, mode === "live" ? "↻" : "🔒");
    setTip(
      this.#sb,
      `工作区：${active}（${mode === "live" ? "🔄 实时记忆" : "🔒 锁定快照"}）· 左键切换/归档，右键快捷操作`,
    );
  }

  open(viaStatusBar = false): void {
    const host = this.#h;
    const anchor = viaStatusBar ? this.#sb : null;
    const wrap = getCoreWorkspacesWrap(host.app);
    if (!wrap || !wrap.enabled) {
      new EnableCoreWorkspacesModal(host.app, wrap, () => {
        this.#usb();
        this.#sdc();
        new WorkspaceSwitcherModal(host, this, anchor).open();
      }).open();
      return;
    }
    new WorkspaceSwitcherModal(host, this, anchor).open();
  }

  #am(msg: string): void {
    this.#sdc();
    this.#usb();
    this.#h.emit("workspace");
    toast(msg);
  }

  archiveCurrent(): void {
    const active = this.cur() || "Default";
    const exists = this.names().includes(active);
    this.save(active, !exists);
  }

  async resetCurrent(): Promise<void> {
    const active = this.cur();
    if (!active || !this.names().includes(active)) {
      toast("⚠️ 当前工作区尚无归档快照，请先点击「归档当前布局」");
      return;
    }
    await this.go(active, true);
  }

  save(name: string, isNew: boolean): void {
    const inst = getCoreInstance(this.#h.app);
    if (!inst) return;
    inst.saveWorkspace(name);
    inst.activeWorkspace = name;
    void inst.saveData?.();
    this.#am(
      isNew
        ? `✅ 已新建并归档工作区「${name}」`
        : `📥 已将当前全部打开卡片与布局归档至「${name}」`,
    );
  }

  ren(oldName: string, newName: string): void {
    const inst = getCoreInstance(this.#h.app);
    if (!inst || !inst.workspaces[oldName]) return;
    if (inst.workspaces[newName]) return toast(`⚠️ 工作区「${newName}」已存在`);
    inst.workspaces[newName] = inst.workspaces[oldName];
    delete inst.workspaces[oldName];
    if (this.#h.s.workspaceModes?.[oldName]) {
      this.#h.s.workspaceModes[newName] = this.#h.s.workspaceModes[oldName];
      delete this.#h.s.workspaceModes[oldName];
      void this.#h.save();
    }
    if (inst.activeWorkspace === oldName) inst.activeWorkspace = newName;
    void inst.saveData?.();
    this.#am(`✅ 工作区已重命名为「${newName}」`);
  }

  del(name: string): void {
    const inst = getCoreInstance(this.#h.app);
    if (!inst || !inst.workspaces[name]) return;
    if (typeof inst.deleteWorkspace === "function") inst.deleteWorkspace(name);
    else {
      delete inst.workspaces[name];
      void inst.saveData?.();
    }
    if (this.#h.s.workspaceModes?.[name]) {
      delete this.#h.s.workspaceModes[name];
      void this.#h.save();
    }
    this.#am(`🗑 已删除工作区「${name}」`);
  }

  async go(targetName: string, forceReset = false): Promise<void> {
    const host = this.#h;
    this.#q = this.#q.catch(() => undefined).then(async () => {
      const inst = getCoreInstance(host.app);
      if (!inst || !inst.workspaces[targetName]) {
        toast(`⚠️ 未找到工作区「${targetName}」`);
        return;
      }

      const g = ++this.#gen;
      if (this.#st) {
        clearTimeout(this.#st);
        this.#st = null;
      }
      const prev = inst.activeWorkspace;
      const isResetSame = prev === targetName || forceReset;

      await host.noSave(async () => {
        // Only auto-save previous workspace when switching AWAY from a "live" workspace!
        // Locked workspaces are NEVER silently overwritten so switching back always resets cleanly!
        if (
          !isResetSame &&
          prev &&
          prev !== targetName &&
          inst.workspaces[prev] &&
          (this.getMode(prev) === "live" || host.s.workspaceSaveOnSwitch)
        ) {
          inst.saveWorkspace(prev);
          void inst.saveData?.();
        }
        await inst.loadWorkspace(targetName);
        inst.activeWorkspace = targetName;
        if (host.s.homeKeepPinnedOnWorkspaceSwitch && host.on("home-dashboard")) {
          await host.pinHome({ focus: false, clearOtherTabs: false });
        }
      });

      if (this.#st) {
        clearTimeout(this.#st);
        this.#st = null;
      }
      if (g === this.#gen) {
        this.#gen++;
        this.#usb();
        host.emit("workspace");
        toast(
          isResetSame
            ? `↺ 已重置恢复工作区「${targetName}」的归档快照`
            : `📁 已切换至工作区「${targetName}」（${this.getMode(targetName) === "live" ? "🔄 实时记忆" : "🔒 锁定快照"}）`,
        );
      }
    });
    return this.#q;
  }

  #qs(): void {
    const host = this.#h;
    if (host.saveOff()) return;
    const inst = getCoreInstance(host.app);
    const activeName = inst?.activeWorkspace;
    if (!inst || !activeName || !inst.workspaces[activeName]) return;

    const isLive = this.getMode(activeName) === "live";
    if (!isLive) return;

    const expectedGen = this.#gen;
    if (this.#st) clearTimeout(this.#st);
    this.#st = setTimeout(() => {
      this.#st = null;
      if (this.#gen !== expectedGen) return;
      if (host.saveOff()) {
        this.#qs();
        return;
      }
      const live = getCoreInstance(host.app);
      if (
        live &&
        live.activeWorkspace === activeName &&
        live.workspaces[activeName] &&
        this.getMode(activeName) === "live"
      ) {
        live.saveWorkspace(activeName);
        void live.saveData?.();
      }
    }, 1200);
  }

  #cc(): void {
    const cmdRegistry = (this.#h.app as unknown as {
      commands?: { removeCommand?: (id: string) => void };
    }).commands;
    for (const fullId of this.#ids) cmdRegistry?.removeCommand?.(fullId);
    this.#ids.clear();
  }

  #sdc(): void {
    const host = this.#h;
    this.#cc();
    if (!host.on("workspace-plus")) return;
    const pluginId = host.pl.manifest.id;
    for (const name of this.names()) {
      let h = 5381;
      for (let i = 0; i < name.length; i++) h = ((h << 5) + h) ^ name.charCodeAt(i);
      const slug = name.replace(/[^A-Za-z0-9_\-\u4e00-\u9fff]/g, "-");
      const localId = `load-workspace-${slug}-${(h >>> 0).toString(36)}`;
      host.pl.addCommand({
        id: localId,
        name: `Workspace: Load / Reset ${name}`,
        callback: () => void this.go(name),
      });
      this.#ids.add(`${pluginId}:${localId}`);
    }
  }
}
