export const VIEW_TYPE_HOME = "xpkm-home-view";
export const VIEW_TYPE_TODO = "xpkm-todo-board";
export const VIEW_TYPE_TIMELINE_PAGE = "xpkm-timeline-page";
export const VIEW_TYPE_CODE = "xpkm-code-view";
export const VIEW_TYPE_RECENT = "xpkm-recent-files";

export type ModuleId =
  | "home-dashboard"
  | "todo-timeline"
  | "editing-toolbar"
  | "workspace-plus"
  | "floating-toc"
  | "codeblock-lite"
  | "link-embeds"
  | "xpkm-bridge"
  | "editor-qol"
  | "image-tools"
  | "frontmatter-touch"
  | "recent-files";

export type WorkspacePersistMode = "locked" | "live";

export interface RecentFileEntry {
  path: string;
  basename: string;
  ext: string;
  openedAt: number;
}

export interface XpkmModule {
  readonly id: ModuleId;
  readonly name: string;
  readonly description: string;
  readonly desktopOnly?: boolean;
  load(): void | Promise<void>;
  unload(): void;
}

export type TimelineTrack = string;

export interface TodoTrackConfig {
  id: string;
  label: string;
  path: string;
  paths?: string[];
  onlyDiary?: boolean;
  templatePath?: string;
}

export const DEFAULT_TODO_TRACKS: TodoTrackConfig[] = [
  { id: "work", label: "工作", path: "work/todo-timeline.md", paths: ["work/todo-timeline.md"] },
  { id: "life", label: "私人", path: "life/todo-timeline.md", paths: ["life/todo-timeline.md"] },
];
export type ToolbarPosition = "statusbar-brush" | "floating-aa" | "top-docked" | "bottom-docked";
export type TocDockSide = "left" | "right";
export const TIMELINE_TABS = [
  ["all", "全部"],
  ["todo", "待办"],
  ["doing", "进行中"],
  ["done", "已完成"],
  ["memo", "速记"],
  ["summary", "总结"],
] as const;
export type TodoFilterTab = (typeof TIMELINE_TABS)[number][0];

export function isTodoFilterTab(value: unknown): value is TodoFilterTab {
  return TIMELINE_TABS.some(([id]) => value === id);
}

export type TimelineSplitPeriod = "month" | "quarter" | "year" | "flat";
export type BannerDisplayStyle = "gradient" | "solid";
export type WorkspaceBgPreset =
  | "default"
  | "xpkm-bg-waves"
  | "xpkm-bg-waves-anim"
  | "xpkm-bg-mountain"
  | "xpkm-bg-custom"
  | "xpkm-bg-none";

export interface XpkmSuiteSettings {
  enableVaultFonts: boolean;
  workspaceBgPreset: WorkspaceBgPreset;
  workspaceBgCustomPath: string;
  modules: Record<ModuleId, boolean>;
  // M1 Home Dashboard
  homeClearOtherTabsOnStartup: boolean;
  homeTakeoverEmptyTab: boolean;
  homeKeepPinnedOnWorkspaceSwitch: boolean;
  homeRecentDoneDays: number;
  homeKanbanPageSize: number;
  excludedSystemDirs: string[];
  // M2 Todo Timeline
  todoTracks: TodoTrackConfig[];
  workTimelinePath: string;
  lifeTimelinePath: string;
  timelineUseDiaryShards: boolean;
  timelineSplitPeriod: TimelineSplitPeriod;
  diaryTemplatePath: string;
  confirmBeforeDiaryCreate: boolean;
  timelinePageSize: number;
  todoFeedPageSize: number;
  archiveThresholdLines: number;
  includeCurrentYearArchiveInStats: boolean;
  // M3 Editing Toolbar
  toolbarPosition: ToolbarPosition;
  // M4 Workspace Plus
  workspaceDefaultMode: WorkspacePersistMode;
  workspaceModes: Record<string, WorkspacePersistMode>;
  workspaceSaveOnSwitch: boolean;
  workspaceSaveOnChange: boolean;
  // M5 Floating TOC
  tocDockSide: TocDockSide;
  tocCopyAsLinks: boolean;
  showTocOnTimeline: boolean;
  // M6 Codeblock Lite & M11 Link Embeds
  codeblockCollapseThreshold: number;
  compactCodeblockMaxLines: number;
  embedInLivePreview: boolean;
  autoEmbedExternalLinks: boolean;
  // M8 Editor QoL
  narrowSidebarWidth: number;
  fileTreeIndentCh: number;
  hideSystemDirsInExplorer: boolean;
  hiddenExplorerDirs: string[];
  autoRevealActiveFile: boolean;
  rememberCursorPosition: boolean;
  threeStateCheckboxClick: boolean;
  showStatusBarPath: boolean;
  mocNavBarEnabled: boolean;
  openFolderNoteOnClick: boolean;
  autoMaintainIndexes: boolean;
  // Native Dynamic Template & User-Script Engine (Templater migration)
  templateEngineEnabled: boolean;
  templatesFolder: string;
  templateUserScriptsFolder: string;
  templateTriggerOnFileCreate: boolean;
  // M9 Image Tools & Native Page Banners
  imagePasteArchiveEnabled: boolean;
  imagePasteTarget: "attachments" | "local-assets";
  imagePasteSubfolder: string;
  confirmBeforeImagePaste: boolean;
  imageLightboxEnabled: boolean;
  drawioFolder: string;
  drawioWidth: number;
  drawioTheme: "auto" | "light" | "dark";
  drawioDoubleClick: boolean;
  drawioEditNew: boolean;
  bannerEnabled: boolean;
  bannerFolders: string[];
  bannerStyle: BannerDisplayStyle;
  bannerHeight: number;
  bannerShowInPopover: boolean;
  bannerPopoverHeight: number;
  bannerAllowShiftDrag: boolean;
  // M10 Frontmatter Touch
  frontmatterTouchDebounceMs: number;
  frontmatterTimestampWithSeconds: boolean;
  frontmatterAutoInitOnCreate: boolean;
  // M12 Recent Files
  recentMaxFiles: number;
  recentPageSize: number;
  recentOmittedPaths: string[];
  recentOmittedTags: string[];
  recentOmitBookmarks: boolean;
  recentUpdateOn: "file-open" | "active-leaf-change";
}

const LEGACY_SYS_DIR_MAP: Record<string, string> = {
  _raw: "@raw",
  _attachments: "@attachments",
  _logs: "@logs",
  _config: "@config",
  _local: "@local",
  _templates: "@templates",
  _template: "@templates",
};

export function migrateSystemDirName(raw: string): string {
  const clean = raw.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim();
  return LEGACY_SYS_DIR_MAP[clean.toLowerCase()] ?? clean;
}

export const DEFAULT_EXCLUDED_SYSTEM_DIRS: string[] = [
  ".obsidian",
  "@raw",
  "@example",
  "@attachments",
  "@templates",
  "@template",
  "@logs",
  "@config",
  "@local",
  "setup",
  "meta",
];

export const DEFAULT_HIDDEN_EXPLORER_DIRS: string[] = ["@local", "@config"];
export const DEFAULT_BANNER_FOLDERS: string[] = ["@attachments/banners"];
export const DEFAULT_RECENT_OMITTED_PATHS: string[] = ["@local", "@config", "@logs"];

export const DEFAULT_SETTINGS: XpkmSuiteSettings = {
  enableVaultFonts: true,
  workspaceBgPreset: "default",
  workspaceBgCustomPath: "",
  modules: {
    "home-dashboard": true,
    "todo-timeline": true,
    "editing-toolbar": true,
    "workspace-plus": true,
    "floating-toc": true,
    "codeblock-lite": true,
    "link-embeds": true,
    "xpkm-bridge": true,
    "editor-qol": true,
    "image-tools": true,
    "frontmatter-touch": true,
    "recent-files": true,
  },
  homeClearOtherTabsOnStartup: false,
  homeTakeoverEmptyTab: false,
  homeKeepPinnedOnWorkspaceSwitch: false,
  homeRecentDoneDays: 7,
  homeKanbanPageSize: 8,
  excludedSystemDirs: [...DEFAULT_EXCLUDED_SYSTEM_DIRS],
  todoTracks: DEFAULT_TODO_TRACKS.map((t) => ({ ...t })),
  workTimelinePath: "work/todo-timeline.md",
  lifeTimelinePath: "life/todo-timeline.md",
  timelineUseDiaryShards: true,
  timelineSplitPeriod: "month",
  diaryTemplatePath: "@templates/diary.md",
  confirmBeforeDiaryCreate: true,
  timelinePageSize: 10,
  todoFeedPageSize: 7,
  archiveThresholdLines: 2000,
  includeCurrentYearArchiveInStats: false,
  toolbarPosition: "statusbar-brush",
  workspaceDefaultMode: "locked",
  workspaceModes: {},
  workspaceSaveOnSwitch: false,
  workspaceSaveOnChange: false,
  tocDockSide: "left",
  tocCopyAsLinks: true,
  showTocOnTimeline: false,
  codeblockCollapseThreshold: 10,
  compactCodeblockMaxLines: 3,
  embedInLivePreview: true,
  autoEmbedExternalLinks: false,
  narrowSidebarWidth: 860,
  fileTreeIndentCh: 2.2,
  hideSystemDirsInExplorer: true,
  hiddenExplorerDirs: [...DEFAULT_HIDDEN_EXPLORER_DIRS],
  autoRevealActiveFile: true,
  rememberCursorPosition: true,
  threeStateCheckboxClick: true,
  showStatusBarPath: true,
  mocNavBarEnabled: true,
  openFolderNoteOnClick: true,
  autoMaintainIndexes: true,
  templateEngineEnabled: true,
  templatesFolder: "@templates",
  templateUserScriptsFolder: "@templates/scripts",
  templateTriggerOnFileCreate: true,
  imagePasteArchiveEnabled: true,
  imagePasteTarget: "attachments",
  imagePasteSubfolder: "",
  confirmBeforeImagePaste: true,
  imageLightboxEnabled: true,
  drawioFolder: "@attachments/drawio",
  drawioWidth: 0,
  drawioTheme: "auto",
  drawioDoubleClick: true,
  drawioEditNew: true,
  bannerEnabled: true,
  bannerFolders: [...DEFAULT_BANNER_FOLDERS],
  bannerStyle: "gradient",
  bannerHeight: 210,
  bannerShowInPopover: true,
  bannerPopoverHeight: 130,
  bannerAllowShiftDrag: true,
  frontmatterTouchDebounceMs: 2500,
  frontmatterTimestampWithSeconds: true,
  frontmatterAutoInitOnCreate: true,
  recentMaxFiles: 50,
  recentPageSize: 20,
  recentOmittedPaths: [...DEFAULT_RECENT_OMITTED_PATHS],
  recentOmittedTags: [],
  recentOmitBookmarks: false,
  recentUpdateOn: "file-open",
};

export function normalizeTodoTracks(s?: Partial<XpkmSuiteSettings> | null): TodoTrackConfig[] {
  const cleanOne = (p: string): string => p.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").trim();
  const buildPaths = (rawPaths: unknown, rawPrimary: unknown, fallback: string): { path: string; paths: string[] } => {
    const out: string[] = [];
    const seen = new Set<string>();
    const push = (v: unknown) => {
      if (typeof v !== "string") return;
      for (const seg of v.split(/[\r\n,;]+/)) {
        const c = cleanOne(seg);
        if (c && !seen.has(c.toLowerCase())) {
          seen.add(c.toLowerCase());
          out.push(c);
        }
      }
    };
    if (Array.isArray(rawPaths)) {
      for (const item of rawPaths) push(item);
    }
    push(rawPrimary);
    if (out.length === 0) out.push(cleanOne(fallback) || "todo-timeline.md");
    const primaryMd = out.find((p) => /\.md$/i.test(p));
    return { path: primaryMd ?? out[0], paths: out };
  };

  if (Array.isArray(s?.todoTracks) && s.todoTracks.length > 0) {
    const seen = new Set<string>();
    const out: TodoTrackConfig[] = [];
    s.todoTracks.forEach((raw, idx) => {
      if (!raw || typeof raw !== "object") return;
      let id = String(raw.id ?? "").trim() || `track-${idx + 1}`;
      if (seen.has(id)) id = `${id}-${idx + 1}`;
      seen.add(id);
      const label = String(raw.label ?? "").trim() || id;
      const defPath =
        id === "work"
          ? s.workTimelinePath || "work/todo-timeline.md"
          : id === "life"
            ? s.lifeTimelinePath || "life/todo-timeline.md"
            : `${id}/todo-timeline.md`;
      const resolved = buildPaths((raw as { paths?: unknown }).paths, raw.path, defPath);
      const onlyDiary = Boolean((raw as { onlyDiary?: unknown }).onlyDiary);
      const rawTpl = String((raw as { templatePath?: unknown }).templatePath ?? "").trim();
      const templatePath = rawTpl ? cleanOne(rawTpl) : "";
      out.push({
        id,
        label,
        path: resolved.path,
        paths: resolved.paths,
        ...(onlyDiary ? { onlyDiary: true } : {}),
        ...(templatePath ? { templatePath } : {}),
      });
    });
    if (out.length > 0) return out;
  }
  const w = buildPaths(undefined, s?.workTimelinePath, "work/todo-timeline.md");
  const l = buildPaths(undefined, s?.lifeTimelinePath, "life/todo-timeline.md");
  return [
    { id: "work", label: "工作", path: w.path, paths: w.paths },
    { id: "life", label: "私人", path: l.path, paths: l.paths },
  ];
}
