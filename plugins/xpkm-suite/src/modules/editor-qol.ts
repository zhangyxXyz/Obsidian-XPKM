import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { MarkdownView, Menu, TFile, TFolder, WorkspaceLeaf, setIcon } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { VIEW_TYPE_HOME, VIEW_TYPE_RECENT, VIEW_TYPE_TODO, type XpkmModule } from "../types.ts";
import { DeclaredViewModeSync } from "../utils/declared-view-mode.ts";
import { DIRECTORY_INDEX, DirectoryIndexes, isDirectoryIndex } from "../services/directory-index.ts";
import {
  computeEncodedRelativeLink,
  formatDateISO,
  normalizeVaultPath,
  slugifyHeading,
  stripHeadingMarkdown,
} from "../utils/markdown.ts";
import {
  cycleNthMarkdownTaskCheckbox,
  cycleTaskLineText,
  findKinsokuGlueRanges,
  isMocNoteFrontmatter,
  isTimelineFrontmatter,
  resolveFolderNote,
  nextTriStateMarker,
  shouldHandleEditorQolFileOpen,
  type DeclaredNoteViewMode,
} from "../utils/module-logic.ts";
import { div, el, getConfiguredTracks, halt, mkSvg, off, on, qsa, setTip, span, toast } from "../utils/ui.ts";

const KINSOKU_MARK = Decoration.mark({ class: "xpkm-kinsoku-glue" });

function createKinsokuGlueExtension(isEnabled: () => boolean): Extension {
  const buildDecos = (view: EditorView): DecorationSet => {
    if (!isEnabled()) return Decoration.none;
    const builder = new RangeSetBuilder<Decoration>();
    const doc = view.state.doc;
    let lastLineTo = -1;
    for (const { from, to } of view.visibleRanges) {
      let pos = from;
      while (pos <= to) {
        const line = doc.lineAt(pos);
        if (line.from > lastLineTo && line.length > 0 && line.length <= 4000) {
          for (const r of findKinsokuGlueRanges(line.text, line.from)) {
            builder.add(r.from, r.to, KINSOKU_MARK);
          }
          lastLineTo = line.to;
        }
        pos = line.to + 1;
      }
    }
    return builder.finish();
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildDecos(view);
      }
      update(u: ViewUpdate): void {
        if (u.docChanged || u.viewportChanged) {
          this.decorations = buildDecos(u.view);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
}

function appendGoldenFolderSvg(parent: HTMLElement): void {
  mkSvg(
    parent,
    "0 0 24 24",
    [
      ["path", { d: "M3 5.5A2.5 2.5 0 0 1 5.5 3h4.1a2.5 2.5 0 0 1 2 .98L12.75 5.5H18.5A2.5 2.5 0 0 1 21 8v1.5H3V5.5z", fill: "#E0A030" }],
      ["path", { d: "M2 9.2A1.2 1.2 0 0 1 3.2 8h17.6A1.2 1.2 0 0 1 22 9.2v9.3a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 18.5V9.2z", fill: "#F8C858" }],
    ],
    "xpkm-sb-folder-svg",
    14,
  );
}

function mountSidebarPanelLauncher(host: XpkmSuiteHost): () => void {
  const SIDEBAR_PANELS: readonly {
    type: string;
    label: string;
    icon: string;
    corePluginId?: string;
    moduleId?: "recent-files" | "todo-timeline";
  }[] = [
    { type: "file-explorer", label: "文件列表", icon: "folder", corePluginId: "file-explorer" },
    { type: "search", label: "全局搜索", icon: "search", corePluginId: "global-search" },
    { type: "bookmarks", label: "书签", icon: "bookmark", corePluginId: "bookmarks" },
    { type: VIEW_TYPE_RECENT, label: "最近文件", icon: "clock", moduleId: "recent-files" },
    { type: VIEW_TYPE_TODO, label: "日历时间轴", icon: "calendar-check", moduleId: "todo-timeline" },
    { type: "outline", label: "当前文档大纲", icon: "list", corePluginId: "outline" },
    { type: "backlink", label: "反向链接", icon: "links-coming-in", corePluginId: "backlink" },
    { type: "outgoing-link", label: "出链", icon: "links-going-out", corePluginId: "outgoing-link" },
    { type: "tag", label: "标签面板", icon: "tags", corePluginId: "tag-pane" },
    { type: "all-properties", label: "全部笔记属性", icon: "archive", corePluginId: "properties" },
    { type: "file-properties", label: "当前笔记属性", icon: "sliders-horizontal", corePluginId: "properties" },
  ];

  const openPanelInSide = async (
    panel: (typeof SIDEBAR_PANELS)[number],
    side: "left" | "right",
  ) => {
    if (panel.moduleId && !host.on(panel.moduleId)) {
      await host.tog(panel.moduleId, true);
    }
    if (panel.corePluginId) {
      const internal = (host.app as unknown as {
        internalPlugins?: {
          getPluginById?: (id: string) => { enabled?: boolean; enable?: () => Promise<void> | void } | undefined;
        };
      }).internalPlugins;
      const cp = internal?.getPluginById?.(panel.corePluginId);
      if (cp && !cp.enabled && typeof cp.enable === "function") {
        await cp.enable();
      }
    }

    const ws = host.app.workspace;
    const splitRoot = side === "left" ? ws.leftSplit : ws.rightSplit;
    const existingInThisSide = ws
      .getLeavesOfType(panel.type)
      .find((l) => l.getRoot() === splitRoot);
    if (existingInThisSide) {
      await ws.revealLeaf(existingInThisSide);
      return;
    }

    const wsAny = ws as unknown as {
      ensureSideLeaf?: (
        type: string,
        s: "left" | "right",
        opts?: { active?: boolean; split?: boolean; reveal?: boolean },
      ) => Promise<WorkspaceLeaf>;
    };
    const otherSideLeaf = ws.getLeavesOfType(panel.type)[0];
    if (!otherSideLeaf && typeof wsAny.ensureSideLeaf === "function") {
      await wsAny.ensureSideLeaf(panel.type, side, {
        active: true,
        split: false,
        reveal: true,
      });
      return;
    }
    const targetLeaf = side === "left" ? ws.getLeftLeaf(false) : ws.getRightLeaf(false);
    if (targetLeaf) {
      await targetLeaf.setViewState({ type: panel.type, active: true });
      await ws.revealLeaf(targetLeaf);
    }
  };

  const showPickerMenu = (ev: MouseEvent, side: "left" | "right") => {
    const ws = host.app.workspace;
    const splitRoot = side === "left" ? ws.leftSplit : ws.rightSplit;
    const menu = new Menu();
    menu.addItem((it) =>
      it
        .setTitle(side === "left" ? "添加 / 显示左侧栏面板" : "添加 / 显示右侧栏面板")
        .setIcon("plus-circle")
        .setDisabled(true),
    );
    menu.addSeparator();

    SIDEBAR_PANELS.forEach((panel, idx) => {
      if (idx === 4) menu.addSeparator();
      const inThisSide = ws.getLeavesOfType(panel.type).some((l) => l.getRoot() === splitRoot);
      const inOtherSide = !inThisSide && ws.getLeavesOfType(panel.type).length > 0;
      const suffix = inThisSide ? "（已在此栏）" : inOtherSide ? "（也在另一侧）" : "";
      menu.addItem((it) =>
        it
          .setTitle(`${inThisSide ? "✓ " : ""}${panel.label}${suffix}`)
          .setIcon(panel.icon)
          .onClick(() => void openPanelInSide(panel, side)),
      );
    });
    menu.showAtMouseEvent(ev);
  };

  const syncAddButtons = () => {
    if (typeof document === "undefined") return;
    for (const side of ["left", "right"] as const) {
      const sel = `.workspace-split.mod-${side}-split .workspace-tab-header-container`;
      document.querySelectorAll<HTMLElement>(sel).forEach((container) => {
        if (container.querySelector(".xpkm-sidedock-add-btn")) return;
        const inner =
          container.querySelector<HTMLElement>(".workspace-tab-header-container-inner") ?? container;
        const btn = el(inner, "button", "xpkm-sidedock-add-btn clickable-icon", undefined, {
          type: "button",
          "aria-label": side === "left" ? "添加左侧栏面板" : "添加右侧栏面板",
        });
        setIcon(btn, "plus");
        setTip(
          btn,
          side === "left"
            ? "添加 / 找回左侧栏面板（最近文件、书签、大纲等）"
            : "添加 / 找回右侧栏面板（日历时间轴、大纲、反向链接等）",
        );
        on(btn, "mousedown", halt);
        on(btn, "click", (ev: MouseEvent) => {
          halt(ev, true);
          showPickerMenu(ev, side);
        });
      });
    }
  };

  const onContextMenu = (ev: MouseEvent) => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    const headerBar = target.closest<HTMLElement>(
      ".workspace-split:is(.mod-left-split, .mod-right-split) .workspace-tab-header-container",
    );
    if (!headerBar) return;
    const tabHeader = target.closest<HTMLElement>(".workspace-tab-header");
    const isLeft = Boolean(headerBar.closest(".workspace-split.mod-left-split"));
    const side: "left" | "right" = isLeft ? "left" : "right";
    if (!tabHeader) {
      halt(ev, true);
      showPickerMenu(ev, side);
    }
  };

  syncAddButtons();
  setTimeout(syncAddButtons, 150);
  host.app.workspace.onLayoutReady(syncAddButtons);
  const refLayout = host.app.workspace.on("layout-change", syncAddButtons);
  on(document, "contextmenu", onContextMenu, true);

  return () => {
    host.app.workspace.offref(refLayout);
    off(document, "contextmenu", onContextMenu, true);
    document.querySelectorAll(".xpkm-sidedock-add-btn").forEach((n) => n.remove());
  };
}

function mountRibbonBrandCrest(): (() => void) | null {
  if (typeof document === "undefined" || !document.body) return null;
  if (document.body.classList.contains("mod-macos") || document.body.classList.contains("is-mobile")) {
    return null;
  }
  const sync = (): void => {
    const body = document.body;
    if (!body) return;
    // Clean up any legacy in-ribbon node from earlier builds
    document.querySelectorAll(".workspace-ribbon .xpkm-ribbon-brand-crest").forEach((n) => n.remove());

    const ribbon = document.querySelector<HTMLElement>(
      ".workspace-ribbon.mod-primary, .workspace-ribbon.mod-left",
    );
    const ribbonVisible =
      Boolean(ribbon) &&
      !ribbon!.classList.contains("is-collapsed") &&
      ribbon!.offsetWidth > 16;

    let crest = document.querySelector<HTMLElement>("body > .xpkm-ribbon-brand-crest");
    if (!crest) {
      crest = document.createElement("div");
      crest.className = "xpkm-ribbon-brand-crest";
      crest.setAttribute("aria-hidden", "true");
      const svg = mkSvg(
        crest,
        "0 0 256 256",
        [
          ["path", { d: "M160 14L76 66L116 108Z", fill: "#4A1FB8" }],
          ["path", { d: "M76 66L52 178L136 242L110 152L116 108Z", fill: "#3B1598" }],
          ["path", { d: "M160 14L210 112L152 154L116 108Z", fill: "#8B5CF6" }],
          ["path", { d: "M160 14L210 112L174 88Z", fill: "#C4B5FD" }],
          ["path", { d: "M116 108L152 154L136 242L110 152Z", fill: "#6D28D9" }],
          ["path", { d: "M210 112L198 198L136 242L152 154Z", fill: "#5B21B6" }],
          [
            "path",
            {
              d: "M160 14L116 108L152 154L210 112M116 108L110 152L136 242",
              fill: "none",
              stroke: "rgba(237,233,254,0.38)",
              "stroke-width": "3.2",
              "stroke-linejoin": "round",
            },
          ],
        ],
        "xpkm-ribbon-brand-svg",
        22,
      );
      svg.style.cssText = "width:22px;height:22px;display:block;overflow:visible;";
      body.appendChild(crest);
    }
    const widthPx = ribbon && ribbon.offsetWidth > 16 ? `${ribbon.offsetWidth}px` : "44px";
    crest.style.width = widthPx;
    crest.toggleClass("is-hidden", !ribbonVisible || body.classList.contains("is-fullscreen"));
  };
  sync();
  setTimeout(sync, 120);
  setTimeout(sync, 400);
  return () => {
    document.querySelectorAll(".xpkm-ribbon-brand-crest").forEach((n) => n.remove());
  };
}

const PROTECTED_FOCUS_SELECTOR = ".xpkm-thino-composer, .xpkm-todo-sidebar, .modal-container";

function isFocusInsideProtectedUi(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement as HTMLElement | null;
  return Boolean(active?.closest?.(PROTECTED_FOCUS_SELECTOR));
}

async function copyRelativeAnchorLink(
  host: XpkmSuiteHost,
  targetFile: TFile,
  prevActivePath: string | null,
  cursorLine?: number,
): Promise<void> {
  if (host.blk(targetFile.path)) {
    toast("🔒 受保护路径不允许导出链接");
    return;
  }

  const activeFile = host.app.workspace.getActiveFile();
  const baseFromPath =
    activeFile && activeFile.path !== targetFile.path && !host.blk(activeFile.path)
      ? activeFile.path
      : prevActivePath && !host.blk(prevActivePath)
        ? prevActivePath
        : targetFile.path;

  const relPath = computeEncodedRelativeLink(baseFromPath, targetFile.path);
  let anchorSuffix = "";
  let displayTitle = targetFile.basename;

  if (cursorLine !== undefined) {
    const headings = host.mc(targetFile)?.headings ?? [];
    let matchedHeading: string | null = null;
    for (const h of headings) {
      if (h.position.start.line <= cursorLine) matchedHeading = h.heading;
      else break;
    }
    if (matchedHeading) {
      const slug = slugifyHeading(matchedHeading);
      if (slug) {
        anchorSuffix = `#${slug}`;
        displayTitle = `${targetFile.basename} › ${stripHeadingMarkdown(matchedHeading)}`;
      }
    }
  }

  const markdownLink = `[${displayTitle}](${relPath}${anchorSuffix})`;
  await navigator.clipboard.writeText(markdownLink);
  toast(`✓ 已复制相对链接：${markdownLink}`);
}

function getVaultDefaultMode(host: XpkmSuiteHost): DeclaredNoteViewMode {
  const vaultAny = host.app.vault as unknown as {
    getConfig?: (k: string) => unknown;
    config?: Record<string, unknown>;
  };
  const getCfg = (k: string): unknown =>
    typeof vaultAny.getConfig === "function" ? vaultAny.getConfig(k) : vaultAny.config?.[k];
  const defMode = getCfg("defaultViewMode");
  if (defMode === "preview") return "preview";
  const livePreview = getCfg("livePreview");
  return livePreview === false ? "source" : "live";
}

function executeObsidianCommand(host: XpkmSuiteHost, cmdId: string): boolean {
  const cmds = (host.app as unknown as {
    commands?: { executeCommandById?: (id: string) => boolean };
  }).commands;
  if (typeof cmds?.executeCommandById === "function") {
    return Boolean(cmds.executeCommandById(cmdId));
  }
  return false;
}

async function navigateToVaultHome(host: XpkmSuiteHost, currentLeaf: WorkspaceLeaf): Promise<void> {
  const ws = host.app.workspace;
  if (host.on("home-dashboard")) {
    const homeLeaves = (ws.getLeavesOfType?.(VIEW_TYPE_HOME) ?? []).filter(
      (l) => l.getRoot() === ws.rootSplit,
    );
    if (homeLeaves.length > 0) {
      ws.setActiveLeaf(homeLeaves[0], { focus: true });
      return;
    }
    if (executeObsidianCommand(host, "xpkm-suite:open-home-dashboard")) {
      return;
    }
  }
  const homeFile =
    host.app.vault.getAbstractFileByPath("Home.md") ??
    host.app.vault.getAbstractFileByPath(DIRECTORY_INDEX) ??
    host.app.vault.getAbstractFileByPath("INDEX.md");
  if (homeFile instanceof TFile && !host.blk(homeFile.path)) {
    await currentLeaf.openFile(homeFile);
  }
}

function createMocNavBarElement(host: XpkmSuiteHost, view: MarkdownView): HTMLElement {
  const bar = createDiv({ cls: "xpkm-suite xpkm-moc-nav-bar" });
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "MOC 索引导航栏");

  const addNavBtn = (
    tip: string,
    shapes: readonly ["path" | "rect" | "circle", Record<string, string>][],
    onClick: () => void,
  ) => {
    const btn = el(bar, "button", "xpkm-moc-nav-btn clickable-icon", undefined, {
      type: "button",
      "aria-label": tip,
    });
    setTip(btn, tip, "bottom");
    mkSvg(btn, "0 0 24 24", shapes, "xpkm-moc-nav-svg", 17);
    on(btn, "mousedown", (ev: MouseEvent) => {
      // Prevent browser from leaving a sticky :focus ring around [🏠] after tab switch
      ev.preventDefault();
    });
    on(btn, "click", (ev: MouseEvent) => {
      halt(ev, true);
      btn.blur();
      onClick();
    });
  };

  // 1. Home
  addNavBtn(
    "打开主页工作台",
    [
      [
        "path",
        {
          d: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6.5h-5V21H4a1 1 0 0 1-1-1v-9.5Z",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.85",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
      ],
    ],
    () => {
      void navigateToVaultHome(host, view.leaf);
    },
  );

  // 2. Back
  addNavBtn(
    "后退",
    [
      [
        "path",
        {
          d: "M19 12H5m0 0 6.5-6.5M5 12l6.5 6.5",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.85",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
      ],
    ],
    () => {
      if (!executeObsidianCommand(host, "app:go-back")) {
        (view.leaf as unknown as { history?: { back?: () => void } }).history?.back?.();
      }
    },
  );

  // 3. Forward
  addNavBtn(
    "前进",
    [
      [
        "path",
        {
          d: "M5 12h14m0 0-6.5-6.5M19 12l-6.5 6.5",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.85",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
      ],
    ],
    () => {
      if (!executeObsidianCommand(host, "app:go-forward")) {
        (view.leaf as unknown as { history?: { forward?: () => void } }).history?.forward?.();
      }
    },
  );

  // 4. Refresh
  addNavBtn(
    "刷新索引面板",
    [
      [
        "path",
        {
          d: "M21 12a9 9 0 1 1-2.64-6.36L21 8.2M21 3.5v4.7h-4.7",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.85",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
      ],
    ],
    () => {
      (view as unknown as { previewMode?: { rerender?: (full?: boolean) => void } }).previewMode?.rerender?.(true);
      syncViewMocNavBar(host, view);
      host.emit("all");
      toast("✓ 已刷新当前索引视图");
    },
  );

  return bar;
}

function clearViewMocNavBars(root: ParentNode): void {
  for (const old of qsa(root, ".xpkm-moc-nav-bar")) old.remove();
  for (const p of qsa(root, ".xpkm-hidden-legacy-moc-btns")) {
    p.removeClass("xpkm-hidden-legacy-moc-btns");
  }
}

function syncViewMocNavBar(host: XpkmSuiteHost, view: MarkdownView): void {
  const container = view.containerEl;
  const file = view.file;
  const cache = file ? host.mc(file) : null;

  // Normalize comma-separated legacy `cssclass: mynote,noyaml` onto Reading & Source containers
  const rawCssCls = cache?.frontmatter?.cssclasses ?? cache?.frontmatter?.cssclass;
  const clsTokens = new Set<string>();
  const collectCls = (v: unknown) => {
    if (typeof v === "string") {
      for (const tok of v.split(/[\s,]+/)) {
        if (tok.trim()) clsTokens.add(tok.trim().toLowerCase());
      }
    } else if (Array.isArray(v)) {
      for (const item of v) collectCls(item);
    }
  };
  collectCls(rawCssCls);
  for (const target of qsa(container, ".markdown-preview-view, .markdown-source-view")) {
    target.toggleClass("noyaml", clsTokens.has("noyaml"));
    target.toggleClass("mynote", clsTokens.has("mynote"));
  }

  const isMoc =
    Boolean(file) &&
    host.on("editor-qol") &&
    host.s.mocNavBarEnabled !== false &&
    !host.fc() &&
    !host.blk(file!.path) &&
    isMocNoteFrontmatter(cache?.frontmatter, file!.path);

  // Disambiguate multiple @INDEX tabs without changing the editable title.
  const header = (view.leaf as WorkspaceLeaf & { tabHeaderEl?: HTMLElement }).tabHeaderEl;
  const tabTitle = header?.querySelector<HTMLElement>(".workspace-tab-header-inner-title");
  if (tabTitle) {
    const folder = isMoc && file && isDirectoryIndex(file.name) && file.parent?.path !== "/" ? file.parent?.name : null;
    if (folder) tabTitle.dataset.xpkmIndexFolder = folder;
    else delete tabTitle.dataset.xpkmIndexFolder;
  }

  if (!isMoc) {
    clearViewMocNavBars(container);
    return;
  }

  // 1. Reading View (.markdown-preview-sizer): mount right after .xpkm-note-banner-wrap / .mod-header / .metadata-container
  const previewSizer = container.querySelector<HTMLElement>(".markdown-preview-sizer");
  if (previewSizer) {
    if (!previewSizer.querySelector(":scope > .xpkm-moc-nav-bar")) {
      const bar = createMocNavBarElement(host, view);
      const anchorAfter =
        previewSizer.querySelector<HTMLElement>(":scope > .mod-header") ??
        previewSizer.querySelector<HTMLElement>(":scope > .metadata-container") ??
        previewSizer.querySelector<HTMLElement>(":scope > .xpkm-note-banner-wrap");
      if (anchorAfter) {
        anchorAfter.insertAdjacentElement("afterend", bar);
      } else {
        previewSizer.insertBefore(bar, previewSizer.firstChild);
      }
    }
    // Hide legacy MindNotes raw `button-homewp` placeholder line if present
    for (const codeEl of qsa(previewSizer, "p > code")) {
      if ((codeEl.textContent ?? "").trim() === "button-homewp") {
        codeEl.parentElement?.addClass("xpkm-hidden-legacy-moc-btns");
      }
    }
  }

  // 2. Editing / Live Preview (.cm-sizer): mount right below .metadata-container and above .cm-contentContainer (54f24a51.png 1:1)
  const cmSizer = container.querySelector<HTMLElement>(".markdown-source-view .cm-sizer");
  if (cmSizer && !cmSizer.querySelector(":scope > .xpkm-moc-nav-bar")) {
    const cmContent = cmSizer.querySelector<HTMLElement>(":scope > .cm-contentContainer");
    const bar = createMocNavBarElement(host, view);
    if (cmContent) {
      cmSizer.insertBefore(bar, cmContent);
    } else {
      cmSizer.appendChild(bar);
    }
  }
}

export function folderNavigationTarget(host: XpkmSuiteHost, path: string) {
  if (host.fc()) return;
  return resolveFolderNote(path, candidate => {
    const file = host.af(candidate);
    if (file instanceof TFile) return host.mc(file) ?? {};
  }, p => host.blk(p), [...host.s.excludedSystemDirs, ...host.cfg.getState().excludeDirs]);
}

function revealInFileExplorer(host: XpkmSuiteHost, file: TFile): void {
  try {
    const prevFocus =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    const explorer = (host.app as unknown as {
      internalPlugins?: {
        getPluginById?: (id: string) => {
          enabled?: boolean;
          instance?: { revealInFolder?: (f: TFile) => void };
        };
      };
    }).internalPlugins?.getPluginById?.("file-explorer");
    if (explorer?.enabled) {
      explorer.instance?.revealInFolder?.(file);
    }
    if (
      prevFocus?.isConnected &&
      prevFocus.closest?.(".cm-editor, .xpkm-thino-composer, textarea, input") &&
      document.activeElement !== prevFocus
    ) {
      prevFocus.focus({ preventScroll: true });
    }
  } catch {
    // Safe no-op
  }
}

function restoreCursorForFile(host: XpkmSuiteHost, file: TFile): void {
  const saved = host.st.getCursor(file.path);
  if (!saved) return;
  setTimeout(() => {
    if (!host.on("editor-qol") || host.blk(file.path) || isFocusInsideProtectedUi()) {
      return;
    }
    const ws = host.app.workspace;
    const activeLeaf = (ws as unknown as { activeLeaf?: WorkspaceLeaf | null }).activeLeaf ?? null;
    if (!activeLeaf || activeLeaf.getRoot() !== ws.rootSplit) return;
    const view = activeLeaf.view instanceof MarkdownView ? activeLeaf.view : null;
    if (!view || view.file?.path !== file.path || view.getMode() !== "source") return;
    const cur = view.editor.getCursor();
    if (cur.line !== 0 || cur.ch !== 0) return;

    const targetLine = Math.min(Math.max(0, view.editor.lineCount() - 1), saved.line);
    view.editor.setCursor({
      line: targetLine,
      ch: Math.min(view.editor.getLine(targetLine).length, saved.ch),
    });
    if (typeof saved.scrollTop === "number") {
      const scroller = view.containerEl.querySelector<HTMLElement>(".cm-scroller");
      if (scroller) scroller.scrollTop = saved.scrollTop;
    }
  }, 60);
}

export class EditorQolModule implements XpkmModule {
  readonly id = "editor-qol" as const;
  readonly name = "M8 · 编辑器体验与导航增强 (Editor QoL)";
  readonly description = "状态栏目录路径、窄屏收侧栏、三态复选框与光标记忆。";

  #h: XpkmSuiteHost;
  #pEl: HTMLElement | null = null;
  #wn = false;
  #lp: string | null = null;
  #pp: string | null = null;
  #cl: (() => void)[] = [];
  #cmExts: Extension[] = [];
  #extReg = false;
  #indexes?: DirectoryIndexes;

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  #syncPath(): void {
    const host = this.#h;
    const pEl = this.#pEl;
    if (!pEl) return;
    const ws = host.app.workspace;
    const activeLeaf = (ws as unknown as { activeLeaf?: WorkspaceLeaf | null }).activeLeaf ?? null;
    const rootMd =
      activeLeaf &&
      activeLeaf.getRoot() === ws.rootSplit &&
      activeLeaf.view instanceof MarkdownView
        ? activeLeaf.view
        : null;
    const file = rootMd?.file ?? null;
    const norm = file ? normalizeVaultPath(file.path) : "";
    const folders = norm ? norm.split("/").slice(0, -1).filter(Boolean) : [];

    pEl.empty();
    if (
      !host.on("editor-qol") ||
      !host.s.showStatusBarPath ||
      !file ||
      folders.length === 0 ||
      host.blk(norm)
    ) {
      pEl.style.display = "none";
      pEl.addClass("is-hidden");
      return;
    }

    pEl.removeClass("is-hidden");
    pEl.style.display = "";
    folders.forEach((seg, idx) => {
      if (idx > 0) span(pEl, "xpkm-sb-path-sep", " » ");
      const segWrap = span(pEl, "xpkm-sb-path-seg");
      appendGoldenFolderSvg(segWrap);
      span(segWrap, "xpkm-sb-path-name", seg);
    });
  }

  refreshIndexes(quiet = false) {
    return this.#indexes?.refresh(true, quiet);
  }

  load(): void {
    const host = this.#h;
    const ws = host.app.workspace;
    this.#indexes = new DirectoryIndexes(host, toast);

    this.#cmExts.splice(0, this.#cmExts.length, createKinsokuGlueExtension(() => host.on("editor-qol")));
    if (!this.#extReg) {
      this.#extReg = true;
      host.pl.registerEditorExtension(this.#cmExts);
    } else {
      ws.updateOptions?.();
    }

    const pEl = host.pl.addStatusBarItem();
    this.#pEl = pEl;
    pEl.addClass("xpkm-suite", "xpkm-statusbar-path", "mod-clickable", "is-hidden");
    pEl.style.display = "none";
    setTip(pEl, "点击复制当前笔记相对路径");
    on(pEl, "click", async () => {
      const file = ws.getActiveFile();
      if (!file || host.blk(file.path)) return;
      const rel = normalizeVaultPath(file.path);
      await navigator.clipboard.writeText(rel);
      toast(`✓ 已复制相对路径：${rel}`);
    });
    const refLeafPath = ws.on("active-leaf-change", () => this.#syncPath());
    const refFilePath = ws.on("file-open", () => this.#syncPath());
    const unsubCfgPath = host.cfg.onChange(() => this.#syncPath());
    const unsubRefPath = host.sub(() => this.#syncPath());
    ws.onLayoutReady(() => this.#syncPath());
    this.#syncPath();

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const checkViewportWidth = () => {
      if (!host.on("editor-qol")) return;
      const isNarrow = window.innerWidth < (host.s.narrowSidebarWidth || 860);
      if (isNarrow && !this.#wn) {
        const splits = ws as unknown as {
          leftSplit?: { collapsed?: boolean; collapse?: () => void };
          rightSplit?: { collapsed?: boolean; collapse?: () => void };
        };
        if (splits.leftSplit && !splits.leftSplit.collapsed) splits.leftSplit.collapse?.();
        if (splits.rightSplit && !splits.rightSplit.collapsed) splits.rightSplit.collapse?.();
      }
      this.#wn = isNarrow;
    };

    const onResize = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(checkViewportWidth, 150);
    };
    on(window, "resize", onResize, { passive: true });
    ws.onLayoutReady(checkViewportWidth);

    const onTitleHover = (ev: MouseEvent) => {
      if (!host.on("editor-qol")) return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;

      // File Explorer hover overflow marquee detector (strictly scrolls inside rounded background pill!)
      const navInner = target.closest<HTMLElement>(".nav-file-title-content, .nav-folder-title-content");
      if (navInner && !navInner.classList.contains("is-being-renamed")) {
        const cw = navInner.clientWidth;
        const sig = `${cw}:${navInner.textContent?.length ?? 0}`;
        if (navInner.dataset.xpkmMqSig !== sig) {
          navInner.dataset.xpkmMqSig = sig;
          const overflowPx = Math.ceil(navInner.scrollWidth - cw);
          if (overflowPx > 2) {
            navInner.style.setProperty("--xpkm-nav-scroll-dist", `${overflowPx + 6}px`);
            navInner.style.setProperty(
              "--xpkm-nav-scroll-dur",
              `${Math.min(6, Math.max(1.8, (overflowPx + 6) / 38)).toFixed(2)}s`,
            );
            navInner.classList.add("is-marquee-overflow");
          } else {
            navInner.classList.remove("is-marquee-overflow");
            navInner.style.removeProperty("--xpkm-nav-scroll-dist");
          }
        }
      }

      const el = target.closest<HTMLElement>("[title]");
      if (!el) return;
      const raw = el.getAttribute("title");
      el.removeAttribute("title");
      const tip = raw?.trim();
      if (tip && !el.getAttribute("aria-label")) {
        setTip(el, tip);
      }
    };
    on(document, "mouseover", onTitleHover, true);

    const modeTimers = new Set<ReturnType<typeof setTimeout>>();
    const modes = new DeclaredViewModeSync((resume, delay) => {
      if (disposed) return;
      const timer = setTimeout(() => {
        modeTimers.delete(timer);
        resume();
        syncAllMarkdownViews(); // recheck active files, metadata and privacy after navigation
      }, delay);
      modeTimers.add(timer);
    });
    const defaultMode = () => getVaultDefaultMode(host);
    let explicitOpenPath: string | null = null;
    let disposed = false;
    const syncAllMarkdownViews = () => {
      if (disposed || ws.layoutReady === false || !host.on("editor-qol")) return;
      const target = explicitOpenPath ? (ws.getMostRecentLeaf?.(ws.rootSplit) ?? ws.activeLeaf) : null;
      const leaves = ws.getLeavesOfType?.("markdown") ?? [];
      for (const leaf of leaves) {
        if (leaf.view instanceof MarkdownView) {
          const file = leaf.view.file;
          if (file && leaf.getRoot() === ws.rootSplit && !host.fc() && !host.blk(file.path)) {
            const explicit = leaf === target && file.path === explicitOpenPath;
            if (explicit) explicitOpenPath = null;
            void modes.sync(leaf, leaf.view, host.mc(file), defaultMode, explicit);
          }
          syncViewMocNavBar(host, leaf.view);
        }
      }
    };
    let mocRafId = 0;
    let mocFollowTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleMocResync = () => {
      if (!mocRafId) {
        mocRafId = requestAnimationFrame(() => {
          mocRafId = 0;
          syncAllMarkdownViews();
        });
      }
      if (mocFollowTimer) clearTimeout(mocFollowTimer);
      mocFollowTimer = setTimeout(() => {
        mocFollowTimer = null;
        syncAllMarkdownViews();
        explicitOpenPath = null;
      }, 90);
    };
    const requestDeclaredMode = (path: string) => {
      explicitOpenPath = path;
      scheduleMocResync();
    };
    const explorerTarget = (ev: MouseEvent) => {
      if (ev.defaultPrevented || ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey ||
          !host.on("editor-qol") || host.fc()) return;
      const target = ev.target;
      if (!(target instanceof Element) || !target.closest('[data-type="file-explorer"]') ||
          target.closest(".collapse-icon, .is-being-renamed, [contenteditable=true], input, button")) return;
      return target;
    };
    // Preserve native folder expansion, selection and arrow behavior on every single click.
    let navigation = 0;
    const onExplorerClick = (ev: MouseEvent) => {
      const target = explorerTarget(ev);
      if (!target) return;
      navigation++; // A later click cancels navigation waiting for a new @INDEX.
      const file = target.closest<HTMLElement>(".nav-file-title[data-path]")?.dataset.path;
      if (file?.endsWith(".md") && !host.blk(file)) requestDeclaredMode(file);
    };
    const onFolderDoubleClick = async (ev: MouseEvent) => {
      const target = explorerTarget(ev);
      if (!host.s.openFolderNoteOnClick || !target?.closest(".nav-folder-title-content")) return;
      const folder = target.closest<HTMLElement>(".nav-folder-title[data-path]")?.dataset.path;
      if (!folder || folder === "/" || host.blk(folder)) return;
      halt(ev, true);
      const seq = ++navigation;
      const path = await this.#indexes?.ensure(folder);
      if (disposed || seq !== navigation || !path || !host.on("editor-qol") ||
          !host.s.openFolderNoteOnClick || host.fc() || host.blk(path)) return;
      requestDeclaredMode(path);
      await host.go(path);
    };
    on(document, "click", onExplorerClick, true);
    on(document, "dblclick", onFolderDoubleClick, true);

    // Re-mount MOC nav bar immediately whenever Reading View asynchronously re-renders a section!
    host.pl.registerMarkdownPostProcessor((_el, ctx) => {
      if (!host.on("editor-qol") || !isDirectoryIndex(ctx.sourcePath)) return;
      requestAnimationFrame(syncAllMarkdownViews);
    });

    const mocPreviewObs =
      typeof MutationObserver !== "undefined" && typeof document !== "undefined"
        ? new MutationObserver((muts) => {
            for (const m of muts) {
              if (
                m.target instanceof HTMLElement &&
                m.target.classList.contains("markdown-preview-sizer") &&
                !m.target.querySelector(":scope > .xpkm-moc-nav-bar")
              ) {
                requestAnimationFrame(syncAllMarkdownViews);
                return;
              }
            }
          })
        : null;

    const attachMocObserver = () => {
      const rootEl = ws.containerEl ?? (typeof document !== "undefined" ? document.body : null);
      if (mocPreviewObs && rootEl) {
        mocPreviewObs.observe(rootEl, { subtree: true, childList: true });
      }
    };

    // File and leaf events can precede Obsidian's own view-state restoration.
    // Read the actual leaf on the next frame, after navigation has committed.
    const refLeafMode = ws.on("active-leaf-change", scheduleMocResync);
    const refLayoutMoc = ws.on("layout-change", () => {
      scheduleMocResync();
    });
    const refMetaChanged = host.app.metadataCache.on("changed", (changedFile) => {
      for (const leaf of ws.getLeavesOfType?.("markdown") ?? []) {
        if (leaf.view instanceof MarkdownView && leaf.view.file?.path === changedFile.path) {
          scheduleMocResync();
          break;
        }
      }
    });
    const refMetaResolved = host.app.metadataCache.on("resolved", scheduleMocResync);
    ws.onLayoutReady(() => {
      attachMocObserver();
      scheduleMocResync();
    });
    attachMocObserver();
    scheduleMocResync();

    const refFileOpen = ws.on("file-open", (file) => {
      const activeLeaf = (ws as unknown as { activeLeaf?: WorkspaceLeaf | null }).activeLeaf ?? null;
      const mdView = activeLeaf?.view instanceof MarkdownView ? activeLeaf.view : null;
      const inMainRoot = Boolean(activeLeaf && activeLeaf.getRoot() === ws.rootSplit);

      scheduleMocResync();

      if (
        !file ||
        !shouldHandleEditorQolFileOpen({
          moduleEnabled: host.on("editor-qol"),
          openedFilePath: file.path,
          isBlocked: host.blk(file.path),
          activeElementInProtectedUi: isFocusInsideProtectedUi(),
          activeLeafInMainRoot: inMainRoot,
          activeMarkdownFilePath: mdView?.file?.path,
        })
      ) {
        return;
      }
      if (this.#lp && this.#lp !== file.path) this.#pp = this.#lp;
      this.#lp = file.path;

      if (host.s.autoRevealActiveFile) revealInFileExplorer(host, file);
      if (host.s.rememberCursorPosition) restoreCursorForFile(host, file);
    });

    let cursorTimer: ReturnType<typeof setTimeout> | null = null;
    const onKeyOrPointer = () => {
      if (!host.on("editor-qol") || !host.s.rememberCursorPosition || isFocusInsideProtectedUi()) {
        return;
      }
      if (cursorTimer) clearTimeout(cursorTimer);
      cursorTimer = setTimeout(() => {
        const view = ws.getActiveViewOfType(MarkdownView);
        if (!view?.file || view.getMode() !== "source" || host.blk(view.file.path)) {
          return;
        }
        const cur = view.editor.getCursor();
        host.st.setCursor(view.file.path, {
          line: cur.line,
          ch: cur.ch,
          scrollTop: view.containerEl.querySelector<HTMLElement>(".cm-scroller")?.scrollTop,
        });
      }, 450);
    };
    on(document, "keyup", onKeyOrPointer, { passive: true });
    on(document, "mouseup", onKeyOrPointer, { passive: true });

    const syncCheckboxDom = (cb: HTMLInputElement, marker: " " | "/" | "x") => {
      cb.checked = marker !== " ";
      cb.setAttribute("data-task", marker);
      const li = cb.closest<HTMLElement>("li.task-list-item");
      if (li) {
        li.setAttribute("data-task", marker);
        li.classList.toggle("is-checked", marker !== " ");
      }
      const cmLine = cb.closest<HTMLElement>(".HyperMD-task-line, .cm-line");
      if (cmLine) {
        cmLine.setAttribute("data-task", marker);
      }
    };

    const isTimelineNote = (file: TFile): boolean => {
      const p = normalizeVaultPath(file.path).toLowerCase();
      if (
        p === "diary/timeline.thino.md" ||
        getConfiguredTracks(host).some(
          (t) => normalizeVaultPath(host.tl.resolveWriteTargetPath(t.path)).toLowerCase() === p,
        )
      ) {
        return true;
      }
      return isTimelineFrontmatter(host.mc(file)?.frontmatter);
    };

    const findOwningMarkdownView = (el: HTMLElement): MarkdownView | null => {
      const leaves = ws.getLeavesOfType?.("markdown") ?? [];
      for (const leaf of leaves) {
        if (leaf.view instanceof MarkdownView && leaf.view.containerEl.contains(el)) {
          return leaf.view;
        }
      }
      const active = ws.getActiveViewOfType(MarkdownView);
      return active && active.containerEl.contains(el) ? active : null;
    };

    const canHijackCheckbox = (target: EventTarget | null): HTMLInputElement | null => {
      if (!host.on("editor-qol") || !host.s.threeStateCheckboxClick) {
        return null;
      }
      if (!(target instanceof HTMLElement)) return null;
      if (!target.matches("input.task-list-item-checkbox")) return null;
      if (target.closest("code, pre, .cm-inline-code, .HyperMD-codeblock, .internal-embed, .markdown-embed")) return null;
      const dt = target.getAttribute("data-task");
      if (dt && ![" ", "/", "x", "X", "!", "?"].includes(dt)) return null;
      return target as HTMLInputElement;
    };

    const onCheckboxMouseDown = (ev: MouseEvent) => {
      if (ev.button !== 0) return;
      if (canHijackCheckbox(ev.target)) {
        ev.preventDefault();
      }
    };

    const onCheckboxClick = (ev: MouseEvent) => {
      const cb = canHijackCheckbox(ev.target);
      if (!cb) return;

      const stopNow = () => {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
      };

      // 1. Embedded Thino Composer Live-Preview CM6
      const compHost = cb.closest<HTMLElement>(".xpkm-thino-editor-host") as
        | (HTMLElement & {
            __xpkmCycleCheckbox?: (el: HTMLInputElement) => " " | "/" | "x" | null;
          })
        | null;
      if (compHost && typeof compHost.__xpkmCycleCheckbox === "function") {
        stopNow();
        const next = compHost.__xpkmCycleCheckbox(cb);
        if (next) syncCheckboxDom(cb, next);
        return;
      }

      const view = findOwningMarkdownView(cb);
      if (view?.file && host.blk(view.file.path)) return;

      // 2. Main/Split Note Live-Preview CM6 Editor
      const cmEditorEl = cb.closest<HTMLElement>(".cm-editor");
      if (cmEditorEl && view && view.getMode() === "source") {
        const isTl = view.file ? isTimelineNote(view.file) : false;
        const today = formatDateISO();
        const edAny = view.editor as unknown as {
          cm?: {
            posAtDOM?: (n: Node) => number;
            state?: {
              doc: { lineAt: (p: number) => { from: number; to: number; text: string } };
            };
            dispatch?: (tr: unknown) => void;
          };
          getValue?: () => string;
          setValue?: (v: string) => void;
        };
        if (edAny.cm?.posAtDOM && edAny.cm.state?.doc && edAny.cm.dispatch) {
          try {
            const pos = edAny.cm.posAtDOM(cb);
            const docLine = edAny.cm.state.doc.lineAt(pos);
            const cycled = cycleTaskLineText(docLine.text, { isTimeline: isTl, todayISO: today });
            if (cycled) {
              stopNow();
              edAny.cm.dispatch({
                changes: { from: docLine.from, to: docLine.to, insert: cycled.lineText },
              });
              syncCheckboxDom(cb, cycled.nextMarker);
              if (isTl) host.emit("timeline");
              return;
            }
          } catch {
            // Fall through to editor value fallback
          }
        }
        if (typeof edAny.getValue === "function" && typeof edAny.setValue === "function") {
          const boxes = qsa<HTMLInputElement>(cmEditorEl, "input.task-list-item-checkbox").filter(
            (el) => !el.closest("pre, code, .internal-embed, .markdown-embed"),
          );
          const idx = boxes.indexOf(cb);
          if (idx >= 0) {
            const res = cycleNthMarkdownTaskCheckbox(edAny.getValue(), idx, {
              isTimeline: isTl,
              todayISO: today,
            });
            if (res) {
              stopNow();
              edAny.setValue(res.markdown);
              syncCheckboxDom(cb, res.nextMarker);
              if (isTl) host.emit("timeline");
              return;
            }
          }
        }
      }

      const previewRoot = cb.closest<HTMLElement>(".markdown-preview-view, .markdown-rendered");
      if (previewRoot && view?.file && !host.blk(view.file.path)) {
        const file = view.file;
        const isTl = isTimelineNote(file);
        const today = formatDateISO();
        const boxes = qsa<HTMLInputElement>(previewRoot, "input.task-list-item-checkbox").filter(
          (el) => !el.closest("pre, code, .internal-embed, .markdown-embed"),
        );
        const idx = boxes.indexOf(cb);
        const rawDataLine = cb.closest("[data-line]")?.getAttribute("data-line");
        const dataLine = rawDataLine != null && /^\d+$/.test(rawDataLine) ? Number(rawDataLine) : -1;

        stopNow();

        const curAttr = cb.getAttribute("data-task") ?? (cb.checked ? "x" : " ");
        syncCheckboxDom(cb, nextTriStateMarker(curAttr).marker);

        void host.app.vault
          .process(file, (raw) => {
            const eol = raw.includes("\r\n") ? "\r\n" : "\n";
            if (dataLine >= 0) {
              const lines = raw.split(/\r?\n/);
              if (dataLine < lines.length) {
                const direct = cycleTaskLineText(lines[dataLine], {
                  isTimeline: isTl,
                  todayISO: today,
                });
                if (direct) {
                  lines[dataLine] = direct.lineText;
                  return lines.join(eol);
                }
              }
            }
            if (idx >= 0) {
              const nth = cycleNthMarkdownTaskCheckbox(raw, idx, {
                isTimeline: isTl,
                todayISO: today,
              });
              if (nth) return nth.markdown;
            }
            return raw;
          })
          .then(() => {
            if (isTl) host.emit("timeline");
          });
        return;
      }

      if (!view && !host.fc()) {
        const activeFile = ws.getActiveFile?.();
        if (!activeFile || !host.blk(activeFile.path)) {
          stopNow();
          const curAttr = cb.getAttribute("data-task") ?? (cb.checked ? "x" : " ");
          syncCheckboxDom(cb, nextTriStateMarker(curAttr).marker);
        }
      }
    };

    on(document, "mousedown", onCheckboxMouseDown, true);
    on(document, "click", onCheckboxClick, true);

    const refEditorMenu = ws.on("editor-menu", (menu: Menu, editor, info) => {
      if (!host.on("editor-qol") || !info.file) return;
      menu.addItem((item) =>
        item
          .setTitle("复制当前章节相对 Markdown 链接 (.md#anchor)")
          .setIcon("link")
          .onClick(() => {
            if (info.file) void copyRelativeAnchorLink(host, info.file, this.#pp, editor.getCursor().line);
          }),
      );
    });

    const refFileMenu = ws.on("file-menu", (menu: Menu, abstractFile) => {
      if (!host.on("editor-qol")) return;
      if (abstractFile instanceof TFolder || abstractFile instanceof TFile) {
        const targetPath = normalizeVaultPath(abstractFile.path).replace(/^\/+|\/+$/g, "");
        if (targetPath) {
          const isFolder = abstractFile instanceof TFolder;
          const kindLbl = isFolder ? "目录" : "文件";
          const list = host.s.hiddenExplorerDirs ?? [];
          const existsIdx = list.findIndex((p) => p.toLowerCase() === targetPath.toLowerCase());
          menu.addItem((item) =>
            item
              .setTitle(
                existsIdx >= 0
                  ? `取消隐藏${kindLbl} (${targetPath})`
                  : `在目录树中隐藏此${kindLbl} (${targetPath})`,
              )
              .setIcon(existsIdx >= 0 ? "eye" : "eye-off")
              .onClick(async () => {
                if (existsIdx >= 0) {
                  host.s.hiddenExplorerDirs.splice(existsIdx, 1);
                  toast(`📂 已恢复显示${kindLbl}：${targetPath}`);
                } else {
                  host.s.hiddenExplorerDirs = [...list, targetPath];
                  host.s.hideSystemDirsInExplorer = true;
                  toast(`👁️ 已隐藏${kindLbl}：${targetPath}（可在设置或命令面板一键恢复）`);
                }
                host.hid();
                await host.save();
              }),
          );
        }
      }
      if (abstractFile instanceof TFile && abstractFile.extension === "md") {
        menu.addItem((item) =>
          item
            .setTitle("复制相对当前笔记的 Markdown 链接")
            .setIcon("link")
            .onClick(() => void copyRelativeAnchorLink(host, abstractFile, this.#pp)),
        );
      }
    });

    const cleanupBrandCrest = mountRibbonBrandCrest();
    const cleanupPanelLauncher = mountSidebarPanelLauncher(host);
    ws.onLayoutReady(() => {
      mountRibbonBrandCrest();
    });
    const refLayoutCrest = ws.on("layout-change", () => {
      mountRibbonBrandCrest();
    });

    this.#cl.push(() => {
      cleanupBrandCrest?.();
      cleanupPanelLauncher();
      ws.offref(refLayoutCrest);
      if (resizeTimer) clearTimeout(resizeTimer);
      if (cursorTimer) clearTimeout(cursorTimer);
      disposed = true;
      if (mocRafId) cancelAnimationFrame(mocRafId);
      for (const timer of modeTimers) clearTimeout(timer);
      if (mocFollowTimer) clearTimeout(mocFollowTimer);
      mocPreviewObs?.disconnect();
      off(window, "resize", onResize);
      off(document, "mouseover", onTitleHover, true);
      off(document, "click", onExplorerClick, true);
      off(document, "dblclick", onFolderDoubleClick, true);
      off(document, "keyup", onKeyOrPointer);
      off(document, "mouseup", onKeyOrPointer);
      off(document, "mousedown", onCheckboxMouseDown, true);
      off(document, "click", onCheckboxClick, true);
      ws.offref(refFileOpen);
      ws.offref(refLeafMode);
      ws.offref(refLayoutMoc);
      host.app.metadataCache.offref(refMetaChanged);
      host.app.metadataCache.offref(refMetaResolved);
      ws.offref(refLeafPath);
      ws.offref(refFilePath);
      unsubCfgPath();
      unsubRefPath();
      ws.offref(refEditorMenu);
      ws.offref(refFileMenu);
      for (const leaf of ws.getLeavesOfType?.("markdown") ?? []) {
        if (leaf.view instanceof MarkdownView) clearViewMocNavBars(leaf.view.containerEl);
      }
      for (const title of qsa(ws.containerEl, "[data-xpkm-index-folder]")) title.removeAttribute("data-xpkm-index-folder");
    });
  }

  unload(): void {
    this.#indexes?.dispose();
    this.#pEl?.remove();
    this.#pEl = null;
    this.#cmExts.length = 0;
    this.#h.app.workspace.updateOptions?.();
    for (const fn of this.#cl.splice(0)) fn();
  }

  async copyActiveNoteRelativeLink(): Promise<void> {
    const view = this.#h.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.file) return toast("请先聚焦一篇 Markdown 笔记");
    await copyRelativeAnchorLink(
      this.#h,
      view.file,
      this.#pp,
      view.getMode() === "source" ? view.editor.getCursor().line : undefined,
    );
  }
}
