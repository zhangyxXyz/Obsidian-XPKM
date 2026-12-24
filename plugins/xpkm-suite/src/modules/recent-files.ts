import {
  ItemView,
  Keymap,
  Menu,
  TAbstractFile,
  TFile,
  WorkspaceLeaf,
  getAllTags,
  setIcon,
} from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { VIEW_TYPE_RECENT, type RecentFileEntry, type XpkmModule } from "../types.ts";
import { normalizeVaultPath } from "../utils/markdown.ts";
import {
  paginateItems,
  removeRecentFileEntry,
  renameRecentFileEntry,
  shouldOmitRecentFile,
  upsertRecentFileEntry,
} from "../utils/module-logic.ts";
import { div, el, halt, on, renderPagerBar, setTip, span, toast } from "../utils/ui.ts";

function getBookmarkedPathSet(host: XpkmSuiteHost): Set<string> {
  const out = new Set<string>();
  try {
    const internal = (host.app as unknown as {
      internalPlugins?: {
        getPluginById?: (id: string) => { enabled?: boolean; instance?: { items?: unknown[] } } | undefined;
      };
    }).internalPlugins;
    const bm = internal?.getPluginById?.("bookmarks");
    if (!bm?.enabled || !Array.isArray(bm.instance?.items)) return out;
    const walk = (items: unknown[]) => {
      for (const it of items) {
        if (!it || typeof it !== "object") continue;
        const rec = it as { type?: string; path?: string; items?: unknown[] };
        if (rec.type === "file" && typeof rec.path === "string") {
          out.add(normalizeVaultPath(rec.path));
        }
        if (Array.isArray(rec.items)) walk(rec.items);
      }
    };
    walk(bm.instance.items);
  } catch {
    // Ignore internal bookmarks inspection errors
  }
  return out;
}

function collectFileTags(host: XpkmSuiteHost, file: TFile): string[] {
  const cache = host.mc(file);
  if (!cache) return [];
  try {
    return getAllTags(cache) ?? [];
  } catch {
    return [];
  }
}

export function isEligibleRecentFile(
  host: XpkmSuiteHost,
  file: TFile,
  bookmarkedSet?: Set<string>,
): boolean {
  if (host.fc()) return false;
  const s = host.s;
  const bmSet = bookmarkedSet ?? (s.recentOmitBookmarks ? getBookmarkedPathSet(host) : undefined);
  const norm = normalizeVaultPath(file.path);
  return !shouldOmitRecentFile({
    path: norm,
    omittedPaths: s.recentOmittedPaths,
    fileTags: s.recentOmittedTags.length > 0 ? collectFileTags(host, file) : undefined,
    omittedTags: s.recentOmittedTags,
    isBookmarked: bmSet?.has(norm) ?? false,
    omitBookmarks: s.recentOmitBookmarks,
    isBlocked: (p) => host.blk(p),
  });
}

export class XpkmRecentFilesView extends ItemView {
  #h: XpkmSuiteHost;
  #filter = "";
  #page = 1;
  #listEl: HTMLElement | null = null;
  #countEl: HTMLElement | null = null;
  #unsub: (() => void) | null = null;

  constructor(leaf: WorkspaceLeaf, host: XpkmSuiteHost) {
    super(leaf);
    this.#h = host;
    this.navigation = false;
  }

  getViewType(): string {
    return VIEW_TYPE_RECENT;
  }

  getDisplayText(): string {
    return "最近文件";
  }

  getIcon(): string {
    return "clock";
  }

  async onOpen(): Promise<void> {
    await this.#h.rdy();
    const root = this.contentEl;
    root.empty();
    root.addClass("xpkm-suite", "xpkm-recent-files-view");

    const navHead = div(root, "nav-header xpkm-recent-nav-header");
    const bar = div(navHead, "xpkm-recent-toolbar");
    const filterWrap = div(bar, "xpkm-recent-filter-wrap");
    const searchIc = span(filterWrap, "xpkm-recent-filter-icon");
    setIcon(searchIc, "search");
    const filterInput = el(filterWrap, "input", "xpkm-recent-filter-input", undefined, {
      type: "text",
      placeholder: "筛选最近打开...",
      spellcheck: "false",
    });
    on(filterInput, "input", () => {
      this.#filter = filterInput.value.trim().toLowerCase();
      this.#page = 1;
      this.renderList();
    });

    this.#countEl = span(bar, "xpkm-recent-count", "0");
    const clearBtn = el(bar, "button", "clickable-icon nav-action-button xpkm-recent-clear-btn", undefined, {
      type: "button",
      "aria-label": "清空最近打开列表",
    });
    setIcon(clearBtn, "trash-2");
    setTip(clearBtn, "清空最近打开列表");
    on(clearBtn, "click", (ev: Event) => {
      halt(ev, true);
      this.#h.st.setRecentFiles([]);
      this.#h.emit("workspace");
      toast("🧹 已清空最近打开文件记录");
    });

    this.#listEl = div(root, "nav-files-container node-insert-event xpkm-recent-files-container");
    this.renderList();

    this.#unsub = this.#h.sub((topic) => {
      if (topic === "workspace" || topic === "config" || topic === "all") {
        this.renderList();
      }
    });
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.syncActiveHighlight();
      }),
    );
  }

  async onClose(): Promise<void> {
    this.#unsub?.();
    this.#unsub = null;
    this.#listEl = null;
    this.#countEl = null;
  }

  syncActiveHighlight(): void {
    if (!this.#listEl) return;
    const activePath = normalizeVaultPath(this.app.workspace.getActiveFile()?.path ?? "");
    this.#listEl.querySelectorAll<HTMLElement>(".xpkm-recent-file-title").forEach((row) => {
      row.toggleClass("is-active", Boolean(activePath && row.dataset.path === activePath));
    });
  }

  renderList(): void {
    const listEl = this.#listEl;
    if (!listEl) return;
    listEl.empty();

    const host = this.#h;
    if (!host.on("recent-files")) {
      div(listEl, "pane-empty xpkm-recent-empty", "「最近文件」模块已在设置中停用。");
      if (this.#countEl) this.#countEl.setText("0");
      return;
    }
    if (host.fc()) {
      div(listEl, "pane-empty xpkm-recent-empty", "🔒 隐私配置处于保护锁定状态。");
      if (this.#countEl) this.#countEl.setText("0");
      return;
    }

    const bmSet = host.s.recentOmitBookmarks ? getBookmarkedPathSet(host) : undefined;
    const activePath = normalizeVaultPath(this.app.workspace.getActiveFile()?.path ?? "");
    const maxCap = Math.max(1, Math.min(500, host.s.recentMaxFiles || 50));

    const visible: { entry: RecentFileEntry; file: TFile }[] = [];
    for (const entry of host.st.getRecentFiles()) {
      if (visible.length >= maxCap) break;
      const af = host.af(entry.path);
      if (!(af instanceof TFile)) continue;
      if (!isEligibleRecentFile(host, af, bmSet)) continue;
      if (this.#filter) {
        const hay = `${af.basename} ${af.path} ${af.extension}`.toLowerCase();
        if (!hay.includes(this.#filter)) continue;
      }
      visible.push({ entry, file: af });
    }

    if (this.#countEl) this.#countEl.setText(String(visible.length));

    if (visible.length === 0) {
      div(
        listEl,
        "pane-empty xpkm-recent-empty",
        this.#filter ? "没有匹配的最近文件" : "暂无最近打开的文件记录",
      );
      return;
    }

    const pageSize = Math.max(5, Math.min(100, host.s.recentPageSize || 20));
    const paged = paginateItems(visible, this.#page, pageSize);
    this.#page = paged.page;

    for (const { entry, file } of paged.items) {
      const normPath = normalizeVaultPath(file.path);
      const itemWrap = div(listEl, "tree-item nav-file recent-files-file xpkm-recent-file");
      const titleRow = div(
        itemWrap,
        `tree-item-self is-clickable nav-file-title recent-files-title xpkm-recent-file-title${normPath === activePath ? " is-active" : ""}`,
      );
      titleRow.dataset.path = normPath;
      setTip(titleRow, normPath, "right");

      const docIc = span(titleRow, "xpkm-recent-doc-icon");
      setIcon(
        docIc,
        file.extension === "canvas"
          ? "layout-dashboard"
          : /^(?:png|jpg|jpeg|gif|webp|svg|bmp|avif)$/i.test(file.extension)
            ? "image"
            : "file-text",
      );

      span(titleRow, "tree-item-inner nav-file-title-content xpkm-recent-title-text", file.basename);

      if (file.extension && file.extension.toLowerCase() !== "md") {
        span(titleRow, "nav-file-tag xpkm-recent-ext-tag", file.extension.toUpperCase());
      }

      const delBtn = div(titleRow, "tree-item-flair recent-files-file-delete xpkm-recent-file-del");
      setIcon(delBtn, "x");
      setTip(delBtn, "从最近列表中移除");
      on(delBtn, "mousedown", halt);
      on(delBtn, "click", (ev: MouseEvent) => {
        halt(ev, true);
        const next = removeRecentFileEntry(host.st.getRecentFiles(), normPath);
        host.st.setRecentFiles(next);
        this.renderList();
      });

      const openTarget = async (inNewLeaf: boolean, splitRight = false) => {
        if (host.blk(normPath)) {
          toast("🔒 该文件受本机 blocked_paths 隐私保护");
          return;
        }
        const leaf = splitRight
          ? this.app.workspace.getLeaf("split")
          : this.app.workspace.getLeaf(inNewLeaf ? "tab" : false);
        await leaf.openFile(file);
        await this.app.workspace.revealLeaf(leaf);
      };

      on(titleRow, "click", (ev: MouseEvent) => {
        halt(ev);
        void openTarget(Keymap.isModEvent(ev) === "tab" || Keymap.isModEvent(ev) === true);
      });

      on(titleRow, "auxclick", (ev: MouseEvent) => {
        if (ev.button === 1) {
          halt(ev, true);
          void openTarget(true);
        }
      });

      on(titleRow, "mouseover", (ev: MouseEvent) => {
        this.app.workspace.trigger("hover-link", {
          event: ev,
          source: VIEW_TYPE_RECENT,
          hoverParent: this,
          targetEl: titleRow,
          linktext: normPath,
        });
      });

      on(titleRow, "contextmenu", (ev: MouseEvent) => {
        halt(ev, true);
        const menu = new Menu();
        menu.addItem((it) =>
          it
            .setTitle("打开")
            .setIcon("file")
            .onClick(() => void openTarget(false)),
        );
        menu.addItem((it) =>
          it
            .setTitle("在新标签页中打开")
            .setIcon("file-plus")
            .onClick(() => void openTarget(true)),
        );
        menu.addItem((it) =>
          it
            .setTitle("在右侧分屏打开")
            .setIcon("separator-vertical")
            .onClick(() => void openTarget(false, true)),
        );
        menu.addItem((it) =>
          it
            .setTitle("在目录树中定位")
            .setIcon("folder-search")
            .onClick(() => {
              const fe = this.app.workspace.getLeavesOfType("file-explorer")[0];
              const viewAny = fe?.view as unknown as { revealInFolder?: (f: TFile) => void } | undefined;
              if (fe && typeof viewAny?.revealInFolder === "function") {
                void this.app.workspace.revealLeaf(fe);
                viewAny.revealInFolder(file);
              }
            }),
        );
        menu.addSeparator();
        menu.addItem((it) =>
          it
            .setTitle("从最近列表中移除")
            .setIcon("x")
            .onClick(() => {
              host.st.setRecentFiles(removeRecentFileEntry(host.st.getRecentFiles(), normPath));
              this.renderList();
            }),
        );
        menu.addItem((it) =>
          it
            .setTitle("清空全部最近记录")
            .setIcon("trash-2")
            .onClick(() => {
              host.st.setRecentFiles([]);
              this.renderList();
            }),
        );
        this.app.workspace.trigger("file-menu", menu, file, "recent-files", this.leaf);
        menu.showAtMouseEvent(ev);
      });

      void entry;
    }

    renderPagerBar(listEl, {
      page: paged.page,
      totalPages: paged.totalPages,
      totalItems: paged.totalItems,
      unitLabel: "个",
      compact: true,
      onPageChange: (nextPage) => {
        this.#page = nextPage;
        listEl.scrollTop = 0;
        this.renderList();
      },
    });
  }
}

export class RecentFilesModule implements XpkmModule {
  readonly id = "recent-files" as const;
  readonly name = "M12 · 最近打开文件侧栏视图";
  readonly description = "左侧边栏时钟页签记录最近打开文件，存储于 @local/obsidian-state.json 并遵循隐私阻断。";

  #h: XpkmSuiteHost;
  #cl: (() => void)[] = [];

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  async load(): Promise<void> {
    const host = this.#h;
    const ws = host.app.workspace;
    const vault = host.app.vault;

    await this.#seedIfEmpty();

    const recordOpened = (file: TFile | null | undefined) => {
      if (!file || !host.on("recent-files") || host.fc()) return;
      if (!isEligibleRecentFile(host, file)) return;
      const next = upsertRecentFileEntry(
        host.st.getRecentFiles(),
        {
          path: normalizeVaultPath(file.path),
          basename: file.basename,
          ext: file.extension,
          openedAt: Date.now(),
        },
        host.s.recentMaxFiles || 50,
      );
      host.st.setRecentFiles(next);
      this.refreshViews();
    };

    const refOpen = ws.on("file-open", (file) => {
      if (host.s.recentUpdateOn === "file-open") recordOpened(file);
    });
    const refLeaf = ws.on("active-leaf-change", () => {
      if (host.s.recentUpdateOn === "active-leaf-change") {
        recordOpened(ws.getActiveFile());
      }
    });
    const refRename = vault.on("rename", (af: TAbstractFile, oldPath: string) => {
      if (!(af instanceof TFile)) return;
      const cur = host.st.getRecentFiles();
      if (!cur.some((e) => normalizeVaultPath(e.path) === normalizeVaultPath(oldPath))) return;
      if (!isEligibleRecentFile(host, af)) {
        host.st.setRecentFiles(removeRecentFileEntry(cur, oldPath));
      } else {
        host.st.setRecentFiles(
          renameRecentFileEntry(cur, oldPath, {
            path: normalizeVaultPath(af.path),
            basename: af.basename,
            ext: af.extension,
          }),
        );
      }
      this.refreshViews();
    });
    const refDelete = vault.on("delete", (af: TAbstractFile) => {
      const cur = host.st.getRecentFiles();
      const next = removeRecentFileEntry(cur, af.path);
      if (next.length !== cur.length) {
        host.st.setRecentFiles(next);
        this.refreshViews();
      }
    });

    const unsubHost = host.sub((topic) => {
      if (topic === "workspace") {
        void this.ensureSidebarLeaf(false);
      }
    });

    ws.onLayoutReady(() => {
      if (!host.on("recent-files")) return;
      const active = ws.getActiveFile();
      if (active) recordOpened(active);
      void this.ensureSidebarLeaf(false);
      setTimeout(() => {
        if (host.on("recent-files") && ws.getLeavesOfType(VIEW_TYPE_RECENT).length === 0) {
          void this.ensureSidebarLeaf(false);
        }
      }, 220);
    });
    if ((ws as unknown as { layoutReady?: boolean }).layoutReady) {
      void this.ensureSidebarLeaf(false);
    }

    this.#cl.push(() => {
      ws.offref(refOpen);
      ws.offref(refLeaf);
      vault.offref(refRename);
      vault.offref(refDelete);
      unsubHost();
    });
  }

  unload(): void {
    for (const fn of this.#cl.splice(0)) fn();
  }

  refreshViews(): void {
    for (const leaf of this.#h.app.workspace.getLeavesOfType(VIEW_TYPE_RECENT)) {
      if (leaf.view instanceof XpkmRecentFilesView) {
        leaf.view.renderList();
      }
    }
  }

  async ensureSidebarLeaf(reveal = false): Promise<void> {
    const host = this.#h;
    if (!host.on("recent-files")) return;
    const ws = host.app.workspace;
    let leaf: WorkspaceLeaf | null = ws.getLeavesOfType(VIEW_TYPE_RECENT)[0] ?? null;
    if (!leaf) {
      await host.noSave(async () => {
        const wsAny = ws as unknown as {
          ensureSideLeaf?: (
            type: string,
            side: "left" | "right",
            opts?: { active?: boolean; split?: boolean; reveal?: boolean },
          ) => Promise<WorkspaceLeaf>;
        };
        if (typeof wsAny.ensureSideLeaf === "function") {
          leaf = await wsAny.ensureSideLeaf(VIEW_TYPE_RECENT, "left", {
            active: reveal,
            split: false,
            reveal,
          });
        } else {
          leaf = ws.getLeftLeaf(false);
          if (leaf) {
            await leaf.setViewState({ type: VIEW_TYPE_RECENT, active: reveal });
          }
        }
      });
    } else if (reveal) {
      await ws.revealLeaf(leaf);
    }
  }

  async open(options?: { focus?: boolean }): Promise<void> {
    await this.ensureSidebarLeaf(options?.focus ?? true);
    this.refreshViews();
  }

  clearHistory(): void {
    this.#h.st.setRecentFiles([]);
    this.refreshViews();
    toast("🧹 已清空最近打开文件记录");
  }

  async #seedIfEmpty(): Promise<void> {
    const host = this.#h;
    if (host.st.getRecentFiles().length > 0 || host.fc()) return;

    const seeded: RecentFileEntry[] = [];
    const pushFile = (f: TFile, ts: number) => {
      const norm = normalizeVaultPath(f.path);
      if (seeded.some((s) => s.path === norm)) return;
      if (!isEligibleRecentFile(host, f)) return;
      seeded.push({
        path: norm,
        basename: f.basename,
        ext: f.extension.toLowerCase(),
        openedAt: ts,
      });
    };

    // 1. Migrate legacy recent-files-obsidian/data.json if present in the vault
    try {
      const legacyPath = `${host.app.vault.configDir}/plugins/recent-files-obsidian/data.json`;
      if (await host.app.vault.adapter.exists(legacyPath)) {
        const parsed = JSON.parse(await host.app.vault.adapter.read(legacyPath)) as {
          recentFiles?: { path?: string }[];
        };
        if (Array.isArray(parsed?.recentFiles)) {
          let now = Date.now();
          for (const item of parsed.recentFiles) {
            if (typeof item?.path !== "string") continue;
            const af = host.af(normalizeVaultPath(item.path));
            if (af instanceof TFile) pushFile(af, now--);
            if (seeded.length >= (host.s.recentMaxFiles || 50)) break;
          }
        }
      }
    } catch {
      // Ignore missing or unreadable legacy plugin file
    }

    // 2. Otherwise seed from vault's most recently updated eligible files so the panel is immediately useful
    if (seeded.length === 0) {
      const candidates = host.app.vault
        .getFiles()
        .filter((f) => /^(?:md|canvas|json|yaml|yml|ps1|sh|py|ts|svg|pdf)$/i.test(f.extension))
        .sort((a, b) => b.stat.mtime - a.stat.mtime);
      for (const f of candidates) {
        pushFile(f, f.stat.mtime || Date.now());
        if (seeded.length >= Math.min(20, host.s.recentMaxFiles || 50)) break;
      }
    }

    if (seeded.length > 0) {
      host.st.setRecentFiles(seeded);
    }
  }
}
