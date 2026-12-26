import { computeDiaryRootDir } from "./utils/markdown.ts";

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
  { id: "work", label: "工作", path: "work/diary", paths: ["work/diary"], onlyDiary: true },
  { id: "life", label: "私人", path: "life/diary", paths: ["life/diary"], onlyDiary: true },
  { id: "study", label: "研学", path: "study/diary", paths: ["study/diary"], onlyDiary: true },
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
  timelineSplitPeriod: TimelineSplitPeriod;
  diaryTemplatePath: string;
  confirmBeforeDiaryCreate: boolean;
  timelinePageSize: number;
  todoFeedPageSize: number;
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
  timelineSplitPeriod: "month",
  diaryTemplatePath: "@templates/diary.md",
  confirmBeforeDiaryCreate: true,
  timelinePageSize: 10,
  todoFeedPageSize: 7,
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

/** Normalize saved preferences once. Discard retired switches without dropping other settings. */
export function currentDiarySettings(raw: Partial<XpkmSuiteSettings>): Partial<XpkmSuiteSettings> {
  const tracks = normalizeTodoTracks(raw);
  if ("timelineUseDiaryShards" in raw || "workTimelinePath" in raw || "lifeTimelinePath" in raw) {
    // Normalize former built-in scan roots without altering custom tracks or extra sources.
    for (const tr of tracks) {
      const preset = DEFAULT_TODO_TRACKS.find(t => t.id === tr.id && t.label === tr.label);
      if (!preset || (tr.path !== tr.id && tr.path !== preset.path) || !tr.paths?.length) continue;
      tr.path = tr.paths[0] = preset.path;
      tr.onlyDiary = true;
    }
  }
  const saved = { ...raw, todoTracks: normalizeTodoTracks({ todoTracks: tracks }) };
  for (const key of ["workTimelinePath", "lifeTimelinePath", "timelineUseDiaryShards",
    "archiveThresholdLines", "includeCurrentYearArchiveInStats"]) {
    Reflect.deleteProperty(saved, key);
  }
  return saved;
}

export function normalizeTodoTracks(s?: Partial<XpkmSuiteSettings> | null): TodoTrackConfig[] {
  const clean = (p: string) => p.trim().replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
  const tracks = Array.isArray(s?.todoTracks) ? s.todoTracks : [];
  const seen = new Set<string>();
  const out: TodoTrackConfig[] = [];
  for (const raw of tracks) {
    if (!raw || typeof raw !== "object") continue;
    const key = String(raw.id ?? "").trim() || "track-" + (out.length + 1);
    let id = key, n = 2;
    while (seen.has(id)) id = key + "-" + n++;
    seen.add(id);
    const fallback = (/^[^/:\\]+$/.test(id) && !/^[.@]/.test(id) && !/\.md$/i.test(id)
      ? id : "track-" + (out.length + 1)) + "/diary";
    const paths: string[] = [];
    const add = (p: string) => {
      if (p && !paths.some(q => q.toLowerCase() === p.toLowerCase())) paths.push(p);
    };
    // First binding owns writes. Ordinary files stay explicit extra scan sources.
    // Never widen the scan to the containing folder of an old file binding.
    const inputs = Array.isArray(raw.paths) && raw.paths.length ? raw.paths : [raw.path];
    for (const input of inputs) {
      if (typeof input !== "string") continue;
      for (const seg of input.split(/[\r\n,;]+/)) {
        const p = clean(seg);
        if (!p || /(?:^|\/)\.{1,2}(?:\/|$)|:|\.md\//i.test(p)) continue;
        add(!paths.length && /\.md$/i.test(p) ? (p.includes("/") ? computeDiaryRootDir(p) : fallback) : p);
      }
    }
    if (!paths.length) add(fallback);
    const templatePath = clean(String(raw.templatePath ?? ""));
    out.push({
      id, label: String(raw.label ?? "").trim() || id,
      path: paths[0], paths,
      ...(raw.onlyDiary ? { onlyDiary: true } : {}),
      ...(templatePath ? { templatePath } : {}),
    });
  }
  return out.length ? out : DEFAULT_TODO_TRACKS.map(t => ({ ...t, paths: [t.path] }));
}
