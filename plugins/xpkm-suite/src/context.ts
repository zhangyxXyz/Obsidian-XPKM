import type { App, Plugin } from "obsidian";
import type { ModuleId, TimelineTrack, XpkmSuiteSettings } from "./types.ts";
import type { ConfigResolutionState, LocalConfigService } from "./services/local-config.ts";
import type { LocalStateService } from "./services/local-state.ts";
import type { TemplatePromptUI, TemplateScriptEngine } from "./services/template-engine.ts";
import type { TimelineStoreService } from "./services/timeline-store.ts";

export type RefreshTopic = "timeline" | "workspace" | "config" | "indexes" | "all";

export interface XpkmSuiteHost {
  readonly app: App;
  readonly pl: Plugin;
  readonly s: XpkmSuiteSettings;
  readonly cfg: LocalConfigService;
  readonly st: LocalStateService;
  readonly tl: TimelineStoreService;
  readonly tpl: TemplateScriptEngine;
  tplUi(): TemplatePromptUI;

  rdy(): Promise<void>;
  save(): Promise<void>;
  fonts(enabled: boolean): Promise<void>;
  bg(): Promise<void>;
  ind(): void;
  hid(): void;
  impBg(fileName: string, data: ArrayBuffer): Promise<string>;
  tog(id: ModuleId, enabled: boolean): Promise<void>;
  on(id: ModuleId): boolean;

  home(options?: { focus?: boolean }): Promise<void>;
  pinHome(options?: { focus?: boolean; clearOtherTabs?: boolean }): Promise<void>;
  todo(options?: { dateISO?: string; focus?: boolean }): Promise<void>;
  tlPage(options?: { track?: TimelineTrack; dateISO?: string; focus?: boolean }): Promise<void>;
  recent(options?: { focus?: boolean }): Promise<void>;

  ws(): void;
  wsName(): string;
  wsArchive(): void;
  wsReset(): Promise<void>;
  noSave<T>(fn: () => Promise<T> | T): Promise<T>;
  saveOff(): boolean;

  canCli(): boolean;
  indexLocal(signal: AbortSignal): Promise<void>;
  readonly indexRefreshPhase: "directory" | "search" | null;
  refreshIndexes(): Promise<void>;
  search(initialQuery?: string, initialMode?: "quick" | "advanced"): void;
  cli(cmd: "lint" | "doctor" | "index"): Promise<void>;

  emit(topic: RefreshTopic): void;
  sub(cb: (topic: RefreshTopic) => void): () => void;

  blk(relPath: string): boolean;
  fc(): boolean;
  ref(freeText: string): boolean;
  af(relPath: string): ReturnType<App["vault"]["getAbstractFileByPath"]>;
  mc(file: Parameters<App["metadataCache"]["getFileCache"]>[0]): ReturnType<App["metadataCache"]["getFileCache"]>;
  reCfg(forceAlert?: boolean): Promise<ConfigResolutionState>;
  go(relPath: string, line?: number, newLeaf?: boolean): Promise<boolean>;
}
