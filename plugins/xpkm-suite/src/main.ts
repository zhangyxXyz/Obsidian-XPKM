import { MarkdownView, Modal, Plugin, TFile, requestUrl } from "obsidian";
import type { RefreshTopic, XpkmSuiteHost } from "./context.ts";
import { registerReading } from "./reading.ts";
import { registerWorkspaceTools } from "./workspace-tools.ts";
import { registerDrawio } from "./drawio.ts";
import {
  DEFAULT_BANNER_FOLDERS,
  DEFAULT_HIDDEN_EXPLORER_DIRS,
  DEFAULT_RECENT_OMITTED_PATHS,
  DEFAULT_SETTINGS,
  VIEW_TYPE_CODE,
  VIEW_TYPE_HOME,
  VIEW_TYPE_RECENT,
  VIEW_TYPE_TIMELINE_PAGE,
  VIEW_TYPE_TODO,
  migrateSystemDirName,
  normalizeTodoTracks,
  type ModuleId,
  type TimelineTrack,
  type WorkspacePersistMode,
  type XpkmModule,
  type XpkmSuiteSettings,
} from "./types.ts";
import { LocalConfigService, type ConfigResolutionState } from "./services/local-config.ts";
import { LocalStateService, type VaultStateAdapter } from "./services/local-state.ts";
import { TemplateScriptEngine, type TemplatePromptUI } from "./services/template-engine.ts";
import { TimelineStoreService, buildDailySummaryDraftLines } from "./services/timeline-store.ts";
import {
  VaultFontLoader,
  assertVaultRealpathBoundary,
  clearRealpathBoundaryCache,
  type VaultFontAdapter,
} from "./services/font-loader.ts";
import { HomeDashboardModule, XpkmHomeView } from "./modules/home-dashboard.ts";
import {
  TodoTimelineModule,
  XpkmTimelinePageView,
  XpkmTodoTimelineView,
} from "./modules/todo-timeline.ts";
import { CODE_FILE_EXTS, XpkmCodeView } from "./modules/code-view.ts";
import { EditingToolbarModule } from "./modules/editing-toolbar.ts";
import { WorkspacePlusModule } from "./modules/workspace-plus.ts";
import { FloatingTocModule } from "./modules/floating-toc.ts";
import { CodeblockLiteModule } from "./modules/codeblock-lite.ts";
import { LinkEmbedsModule } from "./modules/link-embeds.ts";
import { XpkmBridgeModule } from "./modules/xpkm-bridge.ts";
import { EditorQolModule, folderNavigationTarget } from "./modules/editor-qol.ts";
import { isDirectoryIndex } from "./services/directory-index.ts";
import { IndexRefresh } from "./services/index-refresh.ts";
import { ImageToolsModule } from "./modules/image-tools.ts";
import { FrontmatterTouchModule } from "./modules/frontmatter-touch.ts";
import { RecentFilesModule, XpkmRecentFilesView } from "./modules/recent-files.ts";
import { XpkmSuiteSettingTab } from "./settings-tab.ts";
import { formatDateISO, formatDateTimeISO, normalizeVaultPath } from "./utils/markdown.ts";
import {
  desktopRuntime,
  div,
  el,
  getTrackFilePath,
  getTrackPaths,
  halt,
  isLegacyWorkWritePath,
  mkBtn,
  on,
  openGuardedModal,
  resolveEffectiveTrack,
  toast,
} from "./utils/ui.ts";
import { extractDeclaredViewMode, offsetToEditorPos } from "./utils/module-logic.ts";
import { runTimelineArchiveAction } from "./utils/thino-composer.ts";

const CONFIG_WATCH_PATHS = new Set([
  "@local/config.yaml",
  "@config/config.yaml",
  "_local/config.yaml",
  "_config/config.yaml",
]);
const HIDDEN_DIRS_STYLE_ID = "xpkm-hidden-explorer-dirs";

function isDesktopSymlinkBlocked(
  app: XpkmSuitePlugin["app"],
  localConfig: LocalConfigService,
  relPath: string,
): boolean {
  if (localConfig.isPathBlocked(relPath)) return true;
  if (!desktopRuntime(app)) return false;
  const adapter = app.vault.adapter as unknown as { getBasePath?: () => string };
  const basePath = typeof adapter.getBasePath === "function" ? adapter.getBasePath() : null;
  if (!basePath) return false;
  try {
    assertVaultRealpathBoundary(basePath, relPath, (r) => localConfig.isPathBlocked(r));
    return false;
  } catch {
    return true;
  }
}

export default class XpkmSuitePlugin extends Plugin implements XpkmSuiteHost {
  get pl(): Plugin {
    return this;
  }

  settings: XpkmSuiteSettings = {
    ...DEFAULT_SETTINGS,
    modules: { ...DEFAULT_SETTINGS.modules },
    excludedSystemDirs: [...DEFAULT_SETTINGS.excludedSystemDirs],
    hiddenExplorerDirs: [...DEFAULT_SETTINGS.hiddenExplorerDirs],
    bannerFolders: [...DEFAULT_SETTINGS.bannerFolders],
    workspaceModes: { ...DEFAULT_SETTINGS.workspaceModes },
    recentOmittedPaths: [...DEFAULT_SETTINGS.recentOmittedPaths],
    recentOmittedTags: [...DEFAULT_SETTINGS.recentOmittedTags],
    todoTracks: DEFAULT_SETTINGS.todoTracks.map((t) => ({ ...t, paths: [...(t.paths ?? [t.path])] })),
  };

  get s(): XpkmSuiteSettings {
    return this.settings;
  }

  cfg!: LocalConfigService;
  st!: LocalStateService;
  tl!: TimelineStoreService;
  tpl!: TemplateScriptEngine;
  #fl!: VaultFontLoader;

  #mHome!: HomeDashboardModule;
  #mTodo!: TodoTimelineModule;
  #mToolbar!: EditingToolbarModule;
  #mWs!: WorkspacePlusModule;
  #mToc!: FloatingTocModule;
  #mBridge!: XpkmBridgeModule;
  #mQol!: EditorQolModule;
  #indexes = new IndexRefresh();
  #mImg!: ImageToolsModule;
  #mRecent!: RecentFilesModule;

  #mods: XpkmModule[] = [];
  #loaded = new Set<ModuleId>();
  #ls = new Set<(topic: RefreshTopic) => void>();
  #sd = 0;
  #rdy: Promise<void> = Promise.resolve();
  #blkCache = new Map<string, boolean>();
  #blkPolicyVer = -1;

  clearBlockedPathCache(): void {
    this.#blkCache.clear();
    clearRealpathBoundaryCache();
  }

  blk(relPath: string): boolean {
    if (!this.cfg) return false;
    const ver = this.cfg.getPolicyVersion();
    if (ver !== this.#blkPolicyVer) {
      this.#blkCache.clear();
      this.#blkPolicyVer = ver;
    }
    const normKey = normalizeVaultPath(relPath).replace(/^\/+/, "");
    if (!normKey) return false;
    const cached = this.#blkCache.get(normKey);
    if (cached !== undefined) return cached;
    const res = isDesktopSymlinkBlocked(this.app, this.cfg, normKey);
    this.#blkCache.set(normKey, res);
    return res;
  }

  fc(): boolean {
    return this.cfg.isFailClosed();
  }

  ref(freeText: string): boolean {
    return this.cfg.containsBlockedReference(freeText);
  }

  af(relPath: string) {
    return this.app.vault.getAbstractFileByPath(relPath);
  }

  mc(file: TFile) {
    return this.app.metadataCache.getFileCache(file);
  }

  async reCfg(forceAlert = false): Promise<ConfigResolutionState> {
    this.clearBlockedPathCache();
    const p = this.cfg.reload(forceAlert);
    this.emit("config");
    const st = await p;
    this.clearBlockedPathCache();
    if (this.cfg.isReady() && !this.cfg.isFailClosed()) {
      this.st.pruneBlockedCursors((rel) => this.blk(rel));
    }
    this.emit("all");
    return st;
  }

  async onload(): Promise<void> {
    this.registerView(VIEW_TYPE_HOME, (leaf) => new XpkmHomeView(leaf, this));
    this.registerView(VIEW_TYPE_TODO, (leaf) => new XpkmTodoTimelineView(leaf, this));
    this.registerView(VIEW_TYPE_TIMELINE_PAGE, (leaf) => new XpkmTimelinePageView(leaf, this));
    this.registerView(VIEW_TYPE_CODE, (leaf) => new XpkmCodeView(leaf, this));
    this.registerView(VIEW_TYPE_RECENT, (leaf) => new XpkmRecentFilesView(leaf, this));
    for (const ext of CODE_FILE_EXTS) {
      try {
        this.registerExtensions([ext], VIEW_TYPE_CODE);
      } catch {
        // Extension already registered by another plugin
      }
    }

    const origGetFileCache = this.app.metadataCache?.getFileCache;
    if (typeof origGetFileCache === "function") {
      this.app.metadataCache.getFileCache = function (file: TFile) {
        return file && typeof file.path === "string" ? origGetFileCache.call(this, file) : null;
      };
      this.register(() => {
        this.app.metadataCache.getFileCache = origGetFileCache;
      });
    }

    const notify = (msg: string) => toast(msg, 6000);
    const baseAdapter = this.app.vault.adapter as unknown as VaultStateAdapter &
      VaultFontAdapter & { getBasePath?: () => string };
    const checkBlocked = (p: string) => this.blk(p);

    this.#fl = new VaultFontLoader({
      adapter: baseAdapter,
      getConfigDir: () => this.app.vault.configDir,
      isPathBlocked: (p) => (this.cfg ? checkBlocked(p) : false),
    });
    const firstFrameFonts = this.#fl.sync(true);

    this.cfg = new LocalConfigService(this.app, notify);
    this.st = new LocalStateService({
      adapter: baseAdapter,
      vaultName: this.app.vault.getName(),
      vaultId: typeof baseAdapter.getBasePath === "function" ? baseAdapter.getBasePath() : this.app.vault.getName(),
      debounceMs: 400,
      isDesktop: desktopRuntime(this.app),
      canPersistCursors: () => this.cfg.isReady() && !this.cfg.isFailClosed(),
    });
    this.tl = new TimelineStoreService(
      this.app,
      checkBlocked,
      notify,
      (norm) => isLegacyWorkWritePath(this, norm),
      () => ({
        enabled: this.settings.timelineUseDiaryShards !== false,
        splitPeriod: this.settings.timelineSplitPeriod || "month",
      }),
    );
    this.tpl = new TemplateScriptEngine(this.app, checkBlocked, () => this.fc(), notify);
    registerReading(this);
    registerWorkspaceTools(this);

    this.#mHome = new HomeDashboardModule(this);
    this.#mTodo = new TodoTimelineModule(this);
    this.#mToolbar = new EditingToolbarModule(this);
    this.#mWs = new WorkspacePlusModule(this);
    this.#mToc = new FloatingTocModule(this);
    this.#mBridge = new XpkmBridgeModule(this);
    this.#mQol = new EditorQolModule(this);
    this.#mImg = new ImageToolsModule(this);
    this.#mRecent = new RecentFilesModule(this);

    this.#mods = [
      this.#mHome,
      this.#mTodo,
      this.#mRecent,
      this.#mQol,
      this.#mToolbar,
      this.#mToc,
      new CodeblockLiteModule(this),
      new LinkEmbedsModule(this),
      this.#mBridge,
      this.#mWs,
      this.#mImg,
      new FrontmatterTouchModule(this),
    ];

    const isCfg = (p?: string) => Boolean(p && CONFIG_WATCH_PATHS.has(normalizeVaultPath(p).toLowerCase()));
    let tlWatchTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleTimelineEmit = (p?: string, oldP?: string) => {
      if (p) this.tl.invalidateCache(p);
      if (oldP) this.tl.invalidateCache(oldP);
      if (p && !/\.md$/i.test(p) && (!oldP || !/\.md$/i.test(oldP))) return;
      if (tlWatchTimer) clearTimeout(tlWatchTimer);
      tlWatchTimer = setTimeout(() => {
        tlWatchTimer = null;
        this.emit("timeline");
      }, 220);
    };
    const onModify = (f: { path: string }) => {
      if (isCfg(f.path)) void this.reCfg(true);
      else scheduleTimelineEmit(f.path);
    };
    const onEntryChange = (f: { path: string }) => {
      this.#blkCache.clear();
      if (isCfg(f.path)) void this.reCfg(true);
      else scheduleTimelineEmit(f.path);
    };
    this.register(() => {
      if (tlWatchTimer) clearTimeout(tlWatchTimer);
    });
    this.registerEvent(this.app.vault.on("modify", onModify));
    this.registerEvent(
      this.app.vault.on("create", (f) => {
        onEntryChange(f);
        if (
          this.settings.templateEngineEnabled !== false &&
          this.settings.templateTriggerOnFileCreate !== false &&
          f instanceof TFile &&
          !isDirectoryIndex(f.name) &&
          f.path !== "Home.md" &&
          f.extension === "md"
        ) {
          const norm = normalizeVaultPath(f.path);
          const tplFolder = normalizeVaultPath(this.settings.templatesFolder || "@templates").replace(/^\/+|\/+$/g, "");
          if (
            !this.fc() &&
            !this.blk(norm) &&
            !norm.toLowerCase().startsWith(`${tplFolder.toLowerCase()}/`) &&
            !/^(?:@templates|@template|@raw|@local|@config|@logs)\//i.test(norm)
          ) {
            setTimeout(() => {
              void this.#autoEvaluateCreatedFile(f);
            }, 120);
          }
        }
      }),
    );
    this.registerEvent(this.app.vault.on("delete", onEntryChange));
    this.registerEvent(
      this.app.vault.on("rename", (f, oldPath) => {
        this.#blkCache.clear();
        if (isCfg(f.path) || isCfg(oldPath)) void this.reCfg(true);
        else scheduleTimelineEmit(f.path, oldPath);
      }),
    );
    this.registerDomEvent(window, "focus", () => {
      this.#blkCache.clear();
      void this.cfg.check().then((changed) => {
        if (changed) void this.reCfg(false);
      });
    });

    this.#rdy = (async () => {
      const saved = (await this.loadData()) as Partial<XpkmSuiteSettings> | null;
      if (saved && typeof saved === "object") {
        const migratedTracks = normalizeTodoTracks(saved);
        const migratedExcluded = Array.isArray(saved.excludedSystemDirs)
          ? [...new Set(saved.excludedSystemDirs.map(migrateSystemDirName).filter(Boolean))]
          : [...DEFAULT_SETTINGS.excludedSystemDirs];
        const migratedHidden = Array.isArray(saved.hiddenExplorerDirs)
          ? [...new Set(saved.hiddenExplorerDirs.map(migrateSystemDirName).filter(Boolean))]
          : [...DEFAULT_HIDDEN_EXPLORER_DIRS];
        const migratedBanners = Array.isArray(saved.bannerFolders) && saved.bannerFolders.length > 0
          ? [...new Set(saved.bannerFolders.map((x) => normalizeVaultPath(String(x)).replace(/^\/+|\/+$/g, "").trim()).filter(Boolean))]
          : [...DEFAULT_BANNER_FOLDERS];
        const migratedRecentOmit = Array.isArray(saved.recentOmittedPaths)
          ? [...new Set(saved.recentOmittedPaths.map(migrateSystemDirName).filter(Boolean))]
          : [...DEFAULT_RECENT_OMITTED_PATHS];
        const migratedRecentTags = Array.isArray(saved.recentOmittedTags)
          ? [...new Set(saved.recentOmittedTags.map((t) => String(t).trim()).filter(Boolean))]
          : [];
        const migratedWsModes: Record<string, WorkspacePersistMode> = {};
        if (saved.workspaceModes && typeof saved.workspaceModes === "object") {
          for (const [k, v] of Object.entries(saved.workspaceModes)) {
            if (v === "locked" || v === "live") migratedWsModes[k] = v;
          }
        }
        this.settings = {
          ...DEFAULT_SETTINGS,
          ...saved,
          modules: { ...DEFAULT_SETTINGS.modules, ...(saved.modules ?? {}) },
          excludedSystemDirs: migratedExcluded,
          hiddenExplorerDirs: migratedHidden,
          bannerFolders: migratedBanners.length > 0 ? migratedBanners : [...DEFAULT_BANNER_FOLDERS],
          recentOmittedPaths: migratedRecentOmit,
          recentOmittedTags: migratedRecentTags,
          workspaceModes: migratedWsModes,
          todoTracks: migratedTracks,
        };
      } else {
        this.settings.todoTracks = normalizeTodoTracks(this.settings);
      }
      if (!this.settings.enableVaultFonts) this.#fl.unmount();
      this.ind();
      this.hid();
      await Promise.all([
        this.cfg.reload(true),
        this.st.load(),
        this.settings.enableVaultFonts ? firstFrameFonts : Promise.resolve(0),
        this.#fl.syncBackground(this.settings.workspaceBgPreset, this.settings.workspaceBgCustomPath),
      ]);
      if (this.cfg.isReady() && !this.cfg.isFailClosed()) {
        this.st.pruneBlockedCursors(checkBlocked);
      }
    })();
    await this.#rdy;
    registerDrawio(this);

    for (const mod of this.#mods) {
      if ((!mod.desktopOnly || desktopRuntime(this.app)) && this.settings.modules[mod.id]) {
        await mod.load();
        this.#loaded.add(mod.id);
      }
    }

    this.#rerenderOpenPreviews();
    this.app.workspace.onLayoutReady?.(() => this.#rerenderOpenPreviews());
    this.addSettingTab(new XpkmSuiteSettingTab(this.app, this, () => this.#mods));
    this.#cmds();
  }

  #rerenderOpenPreviews(): void {
    this.app.workspace.iterateAllLeaves?.((leaf) => {
      const view = leaf.view as unknown as {
        getViewType?: () => string;
        getMode?: () => string;
        previewMode?: { rerender?: (full?: boolean) => void };
      };
      if (view?.getViewType?.() === "markdown" && view?.getMode?.() === "preview") {
        try {
          view.previewMode?.rerender?.(true);
        } catch {
          // Ignore transient preview rerender error
        }
      }
    });
  }

  onunload(): void {
    this.#indexes.cancel();
    for (const mod of this.#mods) {
      if (this.#loaded.has(mod.id)) {
        try {
          mod.unload();
        } catch {
          // Ignore unload error
        }
      }
    }
    this.#loaded.clear();
    this.#ls.clear();
    this.clearBlockedPathCache();
    if (typeof document !== "undefined") {
      document.body?.style.removeProperty("--xpkm-tree-indent");
      document.getElementById(HIDDEN_DIRS_STYLE_ID)?.remove();
    }
    this.#fl?.dispose();
    void this.st?.flush();
  }

  rdy(): Promise<void> {
    return this.#rdy;
  }

  async save(): Promise<void> {
    await this.saveData(this.settings);
  }

  async fonts(enabled: boolean): Promise<void> {
    this.settings.enableVaultFonts = enabled;
    await this.save();
    await this.#fl.sync(enabled);
  }

  async bg(): Promise<void> {
    await this.save();
    await this.#fl.syncBackground(this.settings.workspaceBgPreset, this.settings.workspaceBgCustomPath);
  }

  ind(): void {
    if (typeof document === "undefined" || !document.body) return;
    const v = Number(this.settings.fileTreeIndentCh);
    if (Number.isFinite(v) && v >= 0.5 && v <= 8 && Math.abs(v - 2.2) > 0.01) {
      document.body.style.setProperty("--xpkm-tree-indent", `${v}ch`);
    } else {
      document.body.style.removeProperty("--xpkm-tree-indent");
    }
  }

  hid(): void {
    if (typeof document === "undefined" || !document.head) return;
    const existing = document.getElementById(HIDDEN_DIRS_STYLE_ID) as HTMLStyleElement | null;
    const dirs = (this.settings.hiddenExplorerDirs ?? [])
      .map((d) => normalizeVaultPath(d).replace(/^\/+|\/+$/g, "").trim())
      .filter(Boolean);
    if (!this.settings.hideSystemDirsInExplorer || dirs.length === 0) {
      existing?.remove();
      return;
    }
    const rules = dirs
      .map((p) => {
        const esc = p.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
        return [
          `.nav-folder:has(> .nav-folder-title[data-path="${esc}"])`,
          `.nav-file:has(> .nav-file-title[data-path="${esc}"])`,
          `.nav-folder-title[data-path="${esc}"]`,
          `.nav-folder-title[data-path="${esc}"] + .nav-folder-children`,
          `.nav-file-title[data-path="${esc}"]`,
        ].join(",\n") + " { display: none !important; }";
      })
      .join("\n");
    const styleEl = existing ?? document.createElement("style");
    styleEl.id = HIDDEN_DIRS_STYLE_ID;
    styleEl.textContent = rules;
    if (!existing) document.head.appendChild(styleEl);
  }

  async impBg(fileName: string, data: ArrayBuffer): Promise<string> {
    const rel = await this.#fl.importBackgroundImage(fileName, data);
    this.settings.workspaceBgCustomPath = rel;
    this.settings.workspaceBgPreset = "xpkm-bg-custom";
    await this.bg();
    return rel;
  }

  on(id: ModuleId): boolean {
    if (id === "xpkm-bridge" && !desktopRuntime(this.app)) return false;
    return Boolean(this.settings.modules[id]);
  }

  async tog(id: ModuleId, enabled: boolean): Promise<void> {
    this.settings.modules[id] = enabled;
    await this.save();
    const mod = this.#mods.find((m) => m.id === id);
    if (!mod) return;

    if (enabled && (!mod.desktopOnly || desktopRuntime(this.app))) {
      if (!this.#loaded.has(id)) {
        await mod.load();
        this.#loaded.add(id);
      }
    } else if (this.#loaded.has(id)) {
      mod.unload();
      this.#loaded.delete(id);
    }
    this.#rerenderOpenPreviews();
    this.emit("all");
  }

  #cmds(): void {
    const cmd = (id: string, name: string, mod: ModuleId | null, callback: () => unknown) =>
      this.addCommand({
        id,
        name,
        callback: () => {
          if (mod && !this.on(mod)) return toast("该模块已在设置中停用");
          void callback();
        },
      });
    const trackPath = () => getTrackFilePath(this, resolveEffectiveTrack(this));

    cmd("open-home-dashboard", "打开主页", "home-dashboard", () => this.home({ focus: true }));
    cmd("refresh-indexes", "刷新知识库目录 @INDEX.md", "editor-qol", () => this.#mQol.refreshIndexes());
    cmd("refresh-all-indexes", "刷新索引：@INDEX.md、全文与向量", null, () => this.refreshIndexes());
    cmd("open-todo-calendar-sidebar", "打开日历时间轴", "todo-timeline", () => this.todo({ focus: true }));
    cmd("open-dynamic-timeline-page", "打开动态时间轴聚合页", "todo-timeline", () =>
      this.tlPage({ focus: true }),
    );
    cmd("rollover-unfinished-todos", "日历时间轴: 顺延昨日未完成任务", "todo-timeline", async () => {
      const moved = await this.tl.rolloverUnfinished(trackPath(), formatDateISO());
      toast(moved > 0 ? `✅ 已顺延 ${moved} 组未完成任务至今日` : "✨ 无昨日未完成任务");
      if (moved > 0) this.emit("timeline");
    });
    cmd("generate-today-summary", "日历时间轴: 生成/刷新今日总结草稿 (> [!summary])", "todo-timeline", async () => {
      const tr = resolveEffectiveTrack(this);
      const tPaths = getTrackPaths(this, tr);
      const doc = tPaths.length > 0 ? await this.tl.readDocument(tPaths) : null;
      const todayISO = formatDateISO();
      const draft = doc ? buildDailySummaryDraftLines(doc, todayISO) : undefined;
      if (await this.tl.upsertDailySummary(trackPath(), todayISO, draft)) {
        toast("✅ 已生成今日总结草稿（追加于当日日记末尾）");
        this.emit("timeline");
      }
    });
    cmd("archive-past-years-todos", "日历时间轴: 归档往年记录到 archive/todo-YYYY.md", "todo-timeline", () =>
      runTimelineArchiveAction(this, trackPath()),
    );
    cmd("toggle-editing-toolbar", "展开/收起排版工具条 (Aa)", "editing-toolbar", () => this.#mToolbar.toggleFloatingPanel());
    cmd("open-workspace-plus", "Workspace Plus: 打开工作区切换与管理弹窗", "workspace-plus", () => this.ws());
    cmd("archive-current-workspace", "Workspace Plus: 将当前打开布局归档保存至当前工作区", "workspace-plus", () =>
      this.wsArchive(),
    );
    cmd("reset-current-workspace", "Workspace Plus: 重置恢复当前工作区归档快照", "workspace-plus", () =>
      this.wsReset(),
    );
    cmd("open-recent-files", "Recent Files: 打开最近文件左侧栏视图", "recent-files", () =>
      this.recent({ focus: true }),
    );
    cmd("clear-recent-files", "Recent Files: 清空最近打开文件记录", "recent-files", () =>
      this.#mRecent.clearHistory(),
    );
    cmd("search-floating-toc", "Floating TOC: 搜索当前文档目录 (Alt+F)", "floating-toc", () => this.#mToc.openSearchInput());
    cmd("copy-relative-markdown-link", "复制当前笔记相对 Markdown 链接 (.md#anchor)", "editor-qol", () =>
      this.#mQol.copyActiveNoteRelativeLink(),
    );
    this.addCommand({
      id: "insert-standard-timestamp",
      name: "插入当前秒级标准时间戳 (YYYY-MM-DD HH:mm:ss)",
      editorCallback: (editor) => {
        const stamp = formatDateTimeISO(new Date());
        const cur = editor.getCursor();
        const lineText = editor.getLine(cur.line);
        const snippet = lineText.trim() === "" ? `${stamp}\n` : `\n${stamp}\n`;
        editor.replaceSelection(snippet);
      },
    });
    cmd("choose-note-banner", "Banner: 选择或更换当前笔记顶部横幅", "image-tools", () =>
      this.#mImg.openBannerPickerForActiveNote(),
    );
    cmd("remove-note-banner", "Banner: 移除当前笔记顶部横幅", "image-tools", () =>
      this.#mImg.removeBannerFromActiveNote(),
    );
    cmd("toggle-code-view-read-edit", "Code View: 切换代码/配置视图只读阅读与编辑模式", null, () => {
      const activeLeaf = (this.app.workspace as unknown as { activeLeaf?: { view?: unknown } | null }).activeLeaf;
      if (activeLeaf?.view instanceof XpkmCodeView) {
        activeLeaf.view.toggleReadEditMode();
      }
    });
    cmd("toggle-hidden-explorer-dirs", "切换显示 / 隐藏目录树受控目录 (@local, @config)", null, async () => {
      this.settings.hideSystemDirsInExplorer = !this.settings.hideSystemDirsInExplorer;
      this.hid();
      await this.save();
      toast(
        this.settings.hideSystemDirsInExplorer
          ? `👁️ 已在目录树隐藏：${this.settings.hiddenExplorerDirs.join(", ") || "无"}`
          : "📂 已临时显示全部受控目录 (@local, @config)",
      );
    });
    cmd(
      "insert-dynamic-template",
      "模板引擎: 从 @templates 插入动态模板 (支持 <% tp %> 与用户脚本)",
      null,
      () => this.#openTemplateInsertPicker(),
    );
    cmd(
      "execute-active-file-template",
      "模板引擎: 执行当前笔记中的 <% tp %> 动态模板脚本",
      null,
      () => this.#executeActiveFileTemplates(),
    );
    cmd("reload-privacy-config", "重新加载 @local/config.yaml 隐私阻断配置", null, async () => {
      const st = await this.reCfg(true);
      if (!st.failClosed) toast(`✅ 已刷新配置（${st.blockedPaths.length} 项阻断规则生效）`);
    });

    this.addCommand({
      id: "open-search",
      name: "打开 XPKM 搜索面板（快速搜索 / 高级搜索）",
      hotkeys: [{ modifiers: ["Mod", "Shift"], key: "K" }],
      callback: () => this.search("", "quick"),
    });
    if (desktopRuntime(this.app)) {
      this.addCommand({
        id: "query",
        name: "打开 XPKM 高级搜索 (FTS5 + Vector + d3-nano)",
        hotkeys: [{ modifiers: ["Mod", "Alt"], key: "K" }],
        callback: () => this.search("", "advanced"),
      });
      cmd("xpkm-lint", "XPKM: 运行知识库确定性体检 (lint --check)", "xpkm-bridge", () => this.cli("lint"));
      cmd("xpkm-doctor", "XPKM: 运行全链路环境与推理自检 (doctor)", "xpkm-bridge", () => this.cli("doctor"));
      cmd("xpkm-index-incremental", "XPKM: 刷新增量向量与 FTS5 索引 (index --incremental)", "xpkm-bridge", () =>
        this.cli("index"),
      );
    }
  }

  async home(options?: { focus?: boolean }): Promise<void> {
    await this.#mHome.open(options);
  }

  async pinHome(options?: { focus?: boolean; clearOtherTabs?: boolean }): Promise<void> {
    await this.#mHome.pin(options);
  }

  async todo(options?: { dateISO?: string; focus?: boolean }): Promise<void> {
    await this.#mTodo.open(options);
  }

  async tlPage(options?: { track?: TimelineTrack; dateISO?: string; focus?: boolean }): Promise<void> {
    await this.#mTodo.openPage(options);
  }

  async recent(options?: { focus?: boolean }): Promise<void> {
    await this.#mRecent.open(options);
  }

  ws(): void {
    this.#mWs.open();
  }

  wsName(): string {
    return this.#mWs.cur();
  }

  wsArchive(): void {
    this.#mWs.archiveCurrent();
  }

  async wsReset(): Promise<void> {
    await this.#mWs.resetCurrent();
  }

  async noSave<T>(fn: () => Promise<T> | T): Promise<T> {
    this.#sd++;
    try {
      return await fn();
    } finally {
      await new Promise((r) => setTimeout(r, 60));
      this.#sd = Math.max(0, this.#sd - 1);
    }
  }

  saveOff(): boolean {
    return this.#sd > 0;
  }

  canCli(): boolean {
    return this.#mBridge.ok();
  }

  async indexLocal(signal: AbortSignal): Promise<void> {
    if (signal.aborted || this.#indexes.phase || !this.on("xpkm-bridge")) return;
    let failed = false;
    await this.#indexes.run(this, () => { failed = true; }, () => this.#mBridge.indexLocal(signal));
    if (failed && !signal.aborted) throw new Error("Automatic index failed");
  }

  search(initialQuery?: string, initialMode: "quick" | "advanced" = "quick"): void {
    this.#mBridge.open(initialQuery, initialMode);
  }

  async cli(cmd: "lint" | "doctor" | "index"): Promise<void> {
    if (cmd === "index") return this.#indexes.run(this, toast, () => this.#mBridge.run(cmd));
    await this.#mBridge.run(cmd);
  }

  get indexRefreshPhase() {
    return this.#indexes.phase;
  }

  refreshIndexes(): Promise<void> {
    return this.#indexes.run(this, toast, {
      directory: () => this.#mQol.refreshIndexes(true),
      search: signal => this.#mBridge.exec(["index", "--incremental", "--json"], signal),
    });
  }

  emit(topic: RefreshTopic): void {
    for (const cb of this.#ls) {
      try {
        cb(topic);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  sub(cb: (topic: RefreshTopic) => void): () => void {
    this.#ls.add(cb);
    return () => this.#ls.delete(cb);
  }

  tplUi(): TemplatePromptUI {
    return {
      prompt: (promptText, defaultValue = "", multiline = false) =>
        new Promise<string | null>((resolve) => {
          let settled = false;
          const finish = (v: string | null) => {
            if (settled) return;
            settled = true;
            resolve(v);
          };
          const m = new (class extends Modal {
            onOpen(): void {
              const box = openGuardedModal(this, promptText || "输入模板参数");
              const inp = multiline
                ? el(box, "textarea", "xpkm-input-full", undefined, { rows: "4" })
                : el(box, "input", "xpkm-input-full", undefined, { type: "text" });
              inp.value = defaultValue;
              const acts = div(box, "xpkm-modal-actions");
              mkBtn(acts, "", "取消", () => {
                finish(null);
                this.close();
              });
              const ok = () => {
                finish(inp.value);
                this.close();
              };
              mkBtn(acts, "mod-cta", "确定", ok);
              if (!multiline) {
                on(inp, "keydown", (ev: KeyboardEvent) => {
                  if (ev.key === "Enter" && !ev.isComposing) {
                    halt(ev, true);
                    ok();
                  }
                });
              }
              setTimeout(() => {
                inp.focus();
                inp.select();
              }, 20);
            }
            onClose(): void {
              finish(null);
              this.contentEl.empty();
            }
          })(this.app);
          m.open();
        }),
      suggester: <T>(displayItems: readonly string[], values: readonly T[], placeholder = "选择一项…") =>
        new Promise<T | null>((resolve) => {
          let settled = false;
          const finish = (v: T | null) => {
            if (settled) return;
            settled = true;
            resolve(v);
          };
          const m = new (class extends Modal {
            onOpen(): void {
              const box = openGuardedModal(this, placeholder || "请选择模板选项");
              const filterInp = el(box, "input", "xpkm-input-full", undefined, {
                type: "text",
                placeholder: placeholder || "输入关键词过滤…",
              });
              const listBox = div(box, "xpkm-tpl-suggest-list");
              listBox.style.maxHeight = "280px";
              listBox.style.overflowY = "auto";
              listBox.style.marginTop = "8px";
              listBox.style.display = "flex";
              listBox.style.flexDirection = "column";
              listBox.style.gap = "4px";
              let activeMatches: number[] = [];
              const draw = () => {
                listBox.empty();
                const q = filterInp.value.trim().toLowerCase();
                activeMatches = [];
                displayItems.forEach((lbl, idx) => {
                  if (q && !lbl.toLowerCase().includes(q)) return;
                  activeMatches.push(idx);
                  const b = mkBtn(listBox, "xpkm-micro-btn", lbl, () => {
                    finish(values[idx] ?? null);
                    this.close();
                  });
                  b.style.textAlign = "left";
                  b.style.justifyContent = "flex-start";
                  b.style.padding = "6px 10px";
                });
              };
              on(filterInp, "input", draw);
              on(filterInp, "keydown", (ev: KeyboardEvent) => {
                if (ev.key === "Enter" && !ev.isComposing && activeMatches.length > 0) {
                  halt(ev, true);
                  finish(values[activeMatches[0]] ?? null);
                  this.close();
                }
              });
              draw();
              setTimeout(() => filterInp.focus(), 20);
            }
            onClose(): void {
              finish(null);
              this.contentEl.empty();
            }
          })(this.app);
          m.open();
        }),
      requestText: async (url, headers) => {
        const res = await requestUrl({ url, method: "GET", ...(headers ? { headers } : {}) });
        return res.text;
      },
    };
  }

  async #autoEvaluateCreatedFile(file: TFile): Promise<void> {
    if (this.fc() || this.blk(file.path)) return;
    try {
      const raw = await this.app.vault.read(file);
      if (!raw.includes("<%")) return;
      const res = await this.tpl.evaluateTemplate(raw, {
        targetPath: file.path,
        targetTitle: file.basename,
        templatesFolder: this.settings.templatesFolder,
        userScriptsFolder: this.settings.templateUserScriptsFolder,
        bannerFolders: this.settings.bannerFolders,
        frontmatter: this.mc(file)?.frontmatter,
        ui: this.tplUi(),
      });
      if (res.content === raw) return;
      await this.app.vault.modify(file, res.content);
      if (res.cursorOffset !== null) {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (view?.file?.path === file.path && view.getMode() === "source") {
          view.editor.setCursor(offsetToEditorPos(res.content, res.cursorOffset));
        }
      }
    } catch {
      // Ignore concurrent file modification error
    }
  }

  async #executeActiveFileTemplates(): Promise<void> {
    if (this.settings.templateEngineEnabled === false) {
      toast("动态模板引擎已在设置中关闭");
      return;
    }
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const file = view?.file ?? this.app.workspace.getActiveFile();
    if (!file || this.fc() || this.blk(file.path)) {
      toast("当前没有可执行的活动 Markdown 笔记");
      return;
    }
    const raw = view ? view.editor.getValue() : await this.app.vault.read(file);
    if (!raw.includes("<%") && !raw.includes("{{")) {
      toast("当前笔记未包含 <% tp %> 或 {{...}} 模板语法");
      return;
    }
    const res = await this.tpl.evaluateTemplate(raw, {
      targetPath: file.path,
      targetTitle: file.basename,
      selection: view ? view.editor.getSelection() : "",
      templatesFolder: this.settings.templatesFolder,
      userScriptsFolder: this.settings.templateUserScriptsFolder,
      bannerFolders: this.settings.bannerFolders,
      frontmatter: this.mc(file)?.frontmatter,
      ui: this.tplUi(),
    });
    if (view && view.getMode() === "source") {
      view.editor.setValue(res.content);
      if (res.cursorOffset !== null) {
        view.editor.setCursor(offsetToEditorPos(res.content, res.cursorOffset));
      }
    } else {
      await this.app.vault.modify(file, res.content);
    }
    toast("✅ 已执行动态模板与用户脚本");
  }

  async #openTemplateInsertPicker(): Promise<void> {
    if (this.settings.templateEngineEnabled === false) {
      toast("动态模板引擎已在设置中关闭");
      return;
    }
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !view.file || this.fc() || this.blk(view.file.path)) {
      toast("请先打开并聚焦到一篇处于编辑态的笔记");
      return;
    }
    const tplFiles = this.tpl.listTemplateFiles(this.settings.templatesFolder);
    if (tplFiles.length === 0) {
      toast(`未在 ${this.settings.templatesFolder || "@templates"}/ 下找到模板文件`);
      return;
    }
    const picked = await this.tplUi().suggester(
      tplFiles.map((f) => `${f.basename}  (${normalizeVaultPath(f.path)})`),
      tplFiles,
      "选择要插入并执行脚本的 @templates 模板…",
    );
    if (!picked) return;
    const rawTpl = await this.app.vault.cachedRead(picked);
    const res = await this.tpl.evaluateTemplate(rawTpl, {
      targetPath: view.file.path,
      targetTitle: view.file.basename,
      selection: view.editor.getSelection(),
      templatesFolder: this.settings.templatesFolder,
      userScriptsFolder: this.settings.templateUserScriptsFolder,
      bannerFolders: this.settings.bannerFolders,
      frontmatter: this.mc(view.file)?.frontmatter,
      ui: this.tplUi(),
    });
    const editor = view.editor;
    const fromOffset = editor.posToOffset(editor.getCursor("from"));
    editor.replaceSelection(res.content);
    if (res.cursorOffset !== null) {
      editor.setCursor(offsetToEditorPos(editor.getValue(), fromOffset + res.cursorOffset));
    }
    toast(`✅ 已插入动态模板：${picked.basename}`);
  }

  async go(relPath: string, line?: number, newLeaf = false): Promise<boolean> {
    await this.cfg.whenIdle();
    const norm = normalizeVaultPath(relPath);
    const exemptCfg = CONFIG_WATCH_PATHS.has(norm.toLowerCase());
    if (!exemptCfg && this.blk(norm)) {
      toast("🔒 该路径受本机 blocked_paths 隐私保护，已拒绝打开");
      return false;
    }

    let file = this.af(norm);
    if (file && !(file instanceof TFile)) {
      const prefix = `${norm.toLowerCase()}/`;
      const target = folderNavigationTarget(this, relPath);
      const timeline = `${norm}/todo-timeline.md`;
      if (target) {
        file = this.af(target.path);
        line = target.line ?? line;
      } else if (!this.blk(timeline) && this.af(timeline) instanceof TFile) {
        file = this.af(timeline);
      } else {
        file =
          this.app.vault
            .getMarkdownFiles()
            .filter((f) => normalizeVaultPath(f.path).toLowerCase().startsWith(prefix) && !this.blk(f.path))
            .sort((a, b) => b.stat.mtime - a.stat.mtime)[0] ?? null;
      }
    }
    if (!(file instanceof TFile)) {
      toast(`未找到已索引文件：${norm}`);
      return false;
    }

    if (file.path === "Home.md" && this.cfg.getBlockedPaths().length > 0) {
      const rawHome = await this.app.vault.cachedRead(file);
      if (this.cfg.containsBlockedReference(rawHome)) {
        toast("🔒 同步 Home.md 含有受保护知识域摘要，已拦截直接展示");
        return false;
      }
    }

    const leaf = this.app.workspace.getLeaf(newLeaf ? "tab" : false);
    // Applying Reading view after a Topic jump can reset the scroll position.
    // Open the index at its declared mode and target line in one operation.
    const previewIndex = isDirectoryIndex(file.name) && this.on("editor-qol") &&
      (extractDeclaredViewMode(this.mc(file)?.frontmatter) ?? "preview") === "preview";
    await leaf.openFile(file, previewIndex ? {
      state: { mode: "preview" },
      eState: line === undefined ? undefined : { line },
    } : undefined);
    await this.app.workspace.revealLeaf(leaf);

    if (typeof line === "number" && line >= 0) {
      const targetLine = Math.max(0, Math.floor(line));
      if (leaf.view instanceof MarkdownView) {
        leaf.view.setEphemeralState({ line: targetLine });
        if (leaf.view.getMode() === "source" && leaf.view.editor) {
          const pos = { line: targetLine, ch: 0 };
          leaf.view.editor.setCursor(pos);
          leaf.view.editor.scrollIntoView({ from: pos, to: pos }, true);
        }
      } else if (leaf.view instanceof XpkmCodeView) {
        leaf.view.scrollToLine(targetLine);
      }
    }
    return true;
  }
}
