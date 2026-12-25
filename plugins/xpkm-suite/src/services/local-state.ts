import { isTodoFilterTab, type RecentFileEntry, type TimelineTrack, type TodoFilterTab } from "../types.ts";

export interface CursorSnapshot {
  line: number;
  ch: number;
  scrollTop?: number;
  updatedAt: number;
}

export interface CliOverrideConfig {
  pythonPath?: string;
  xpkmScriptPath?: string;
  vaultRootOverride?: string;
}

export interface LocalVolatileState {
  schemaVersion: 1;
  revisionTs: number;
  activeTrack: TimelineTrack;
  todoCalendarCollapsed: boolean;
  todoSelectedDate: string | null;
  todoSelectedWeek: string | null;
  todoActiveTab: TodoFilterTab;
  composerKind: "todo" | "memo";
  todoActiveTag: string | null;
  todoActiveTags: string[];
  todoTagMatchAll: boolean;
  tocPinned: boolean;
  tocAllCollapsed: boolean;
  toolbarExpanded: boolean;
  cursors: Record<string, CursorSnapshot>;
  recentFiles: RecentFileEntry[];
  cliOverrides: CliOverrideConfig;
}

export const DEFAULT_VOLATILE_STATE: LocalVolatileState = {
  schemaVersion: 1,
  revisionTs: 0,
  activeTrack: "work",
  todoCalendarCollapsed: false,
  todoSelectedDate: null,
  todoSelectedWeek: null,
  todoActiveTab: "all",
  composerKind: "todo",
  todoActiveTag: null,
  todoActiveTags: [],
  todoTagMatchAll: false,
  tocPinned: false,
  tocAllCollapsed: false,
  toolbarExpanded: false,
  cursors: {},
  recentFiles: [],
  cliOverrides: {},
};

export interface VaultStateAdapter {
  exists(normalizedPath: string): Promise<boolean>;
  mkdir(normalizedPath: string): Promise<void>;
  read(normalizedPath: string): Promise<string>;
  write(normalizedPath: string, data: string): Promise<void>;
  rename?(normalizedPath: string, normalizedNewPath: string): Promise<void>;
  remove?(normalizedPath: string): Promise<void>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const LOCAL_DIR = "@local";
const STATE_FILE_PATH = "@local/obsidian-state.json";
const LEGACY_STATE_FILE_PATH = "_local/obsidian-state.json";
const STATE_TMP_PATH = "@local/obsidian-state.json.tmp";
const MAX_CURSOR_ENTRIES = 300;
const MAX_RECENT_ENTRIES = 500;

export function sanitizeVolatileState(raw: unknown): LocalVolatileState {
  const base: LocalVolatileState = {
    ...DEFAULT_VOLATILE_STATE,
    todoActiveTags: [],
    cursors: {},
    recentFiles: [],
    cliOverrides: {},
  };
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Record<string, unknown>;

  if (typeof obj.revisionTs === "number" && Number.isFinite(obj.revisionTs)) {
    base.revisionTs = obj.revisionTs;
  }
  if (typeof obj.activeTrack === "string" && obj.activeTrack.trim()) {
    base.activeTrack = obj.activeTrack.trim();
  }
  if (typeof obj.todoCalendarCollapsed === "boolean") {
    base.todoCalendarCollapsed = obj.todoCalendarCollapsed;
  }
  if (typeof obj.todoSelectedDate === "string" || obj.todoSelectedDate === null) {
    base.todoSelectedDate = obj.todoSelectedDate;
  }
  if (typeof obj.todoSelectedWeek === "string" || obj.todoSelectedWeek === null) {
    base.todoSelectedWeek = obj.todoSelectedWeek;
  }
  if (isTodoFilterTab(obj.todoActiveTab)) base.todoActiveTab = obj.todoActiveTab;
  if (obj.composerKind === "memo" || obj.composerKind === "todo") base.composerKind = obj.composerKind;
  if (typeof obj.todoActiveTag === "string" || obj.todoActiveTag === null) {
    base.todoActiveTag = obj.todoActiveTag;
  }
  if (Array.isArray(obj.todoActiveTags)) {
    base.todoActiveTags = [
      ...new Set(
        obj.todoActiveTags
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .map((x) => x.trim()),
      ),
    ];
    base.todoActiveTag = base.todoActiveTags[0] ?? null;
  } else if (typeof base.todoActiveTag === "string" && base.todoActiveTag.trim()) {
    base.todoActiveTags = [base.todoActiveTag.trim()];
  }
  if (typeof obj.todoTagMatchAll === "boolean") {
    base.todoTagMatchAll = obj.todoTagMatchAll;
  }
  if (typeof obj.tocPinned === "boolean") base.tocPinned = obj.tocPinned;
  if (typeof obj.tocAllCollapsed === "boolean") base.tocAllCollapsed = obj.tocAllCollapsed;
  if (typeof obj.toolbarExpanded === "boolean") base.toolbarExpanded = obj.toolbarExpanded;

  if (obj.cursors && typeof obj.cursors === "object") {
    const entries: [string, CursorSnapshot][] = [];
    for (const [k, v] of Object.entries(obj.cursors as Record<string, unknown>)) {
      if (v && typeof v === "object") {
        const c = v as Record<string, unknown>;
        if (typeof c.line === "number" && typeof c.ch === "number") {
          entries.push([
            k,
            {
              line: Math.max(0, Math.floor(c.line)),
              ch: Math.max(0, Math.floor(c.ch)),
              scrollTop: typeof c.scrollTop === "number" ? c.scrollTop : undefined,
              updatedAt: typeof c.updatedAt === "number" ? c.updatedAt : 0,
            },
          ]);
        }
      }
    }
    entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    for (const [k, v] of entries.slice(0, MAX_CURSOR_ENTRIES)) {
      base.cursors[k] = v;
    }
  }

  if (Array.isArray(obj.recentFiles)) {
    const seen = new Set<string>();
    for (const item of obj.recentFiles) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const p = typeof r.path === "string" ? r.path.replace(/\\/g, "/").replace(/^\/+/, "").trim() : "";
      if (!p || seen.has(p)) continue;
      seen.add(p);
      const fileName = p.split("/").pop() ?? p;
      const dot = fileName.lastIndexOf(".");
      const fallbackBase = dot > 0 ? fileName.slice(0, dot) : fileName;
      const fallbackExt = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : "";
      base.recentFiles.push({
        path: p,
        basename: typeof r.basename === "string" && r.basename.trim() ? r.basename.trim() : fallbackBase,
        ext: typeof r.ext === "string" ? r.ext.trim().toLowerCase() : fallbackExt,
        openedAt: typeof r.openedAt === "number" && Number.isFinite(r.openedAt) ? r.openedAt : 0,
      });
      if (base.recentFiles.length >= MAX_RECENT_ENTRIES) break;
    }
  }

  if (obj.cliOverrides && typeof obj.cliOverrides === "object") {
    const cli = obj.cliOverrides as Record<string, unknown>;
    base.cliOverrides = {
      pythonPath: typeof cli.pythonPath === "string" ? cli.pythonPath : undefined,
      xpkmScriptPath: typeof cli.xpkmScriptPath === "string" ? cli.xpkmScriptPath : undefined,
      vaultRootOverride:
        typeof cli.vaultRootOverride === "string" ? cli.vaultRootOverride : undefined,
    };
  }

  return base;
}

export class LocalStateService {
  #adp: VaultStateAdapter | null;
  #ls: StorageLike | null;
  #key: string;
  #st: LocalVolatileState = sanitizeVolatileState(null);
  #tmr: ReturnType<typeof setTimeout> | null = null;
  #ms: number;
  #desktop: boolean;
  #canCursors?: () => boolean;
  #fileOk = false;
  #chain: Promise<void> = Promise.resolve();

  constructor(options: {
    adapter?: VaultStateAdapter | null;
    storage?: StorageLike | null;
    vaultName?: string;
    vaultId?: string;
    debounceMs?: number;
    isDesktop?: boolean;
    canPersistCursors?: () => boolean;
  }) {
    this.#adp = options.adapter ?? null;
    this.#ls =
      options.storage !== undefined
        ? options.storage
        : typeof globalThis !== "undefined" && "localStorage" in globalThis
          ? (globalThis.localStorage as StorageLike)
          : null;
    this.#key = `xpkm-suite:volatile-state:${options.vaultId || options.vaultName || "default"}`;
    this.#ms = options.debounceMs ?? 400;
    this.#desktop = Boolean(options.isDesktop);
    this.#canCursors = options.canPersistCursors;
  }

  async load(): Promise<LocalVolatileState> {
    let fileState: LocalVolatileState | null = null;
    let lsState: LocalVolatileState | null = null;

    if (this.#adp) {
      try {
        if (await this.#adp.exists(STATE_FILE_PATH)) {
          fileState = sanitizeVolatileState(JSON.parse(await this.#adp.read(STATE_FILE_PATH)));
          this.#fileOk = true;
        } else if (await this.#adp.exists(LEGACY_STATE_FILE_PATH)) {
          fileState = sanitizeVolatileState(JSON.parse(await this.#adp.read(LEGACY_STATE_FILE_PATH)));
        }
      } catch {
        // Fallback to localStorage
      }
    }
    if (this.#ls) {
      try {
        const cached = this.#ls.getItem(this.#key);
        if (cached) lsState = sanitizeVolatileState(JSON.parse(cached));
      } catch {
        // Ignore corrupt localStorage entry
      }
    }

    if (fileState && lsState) {
      this.#st = lsState.revisionTs > fileState.revisionTs ? lsState : fileState;
    } else if (fileState || lsState) {
      this.#st = (fileState ?? lsState)!;
    }
    return this.#st;
  }

  getState(): LocalVolatileState {
    return this.#st;
  }

  isUsingFileBackend(): boolean {
    return this.#fileOk;
  }

  #bump(): number {
    this.#st.revisionTs = Math.max(Date.now(), this.#st.revisionTs + 1);
    return this.#st.revisionTs;
  }

  update(patch: Partial<LocalVolatileState>): void {
    this.#st = sanitizeVolatileState({ ...this.#st, ...patch });
    this.#bump();
    this.#sched();
  }

  setCursor(filePath: string, snapshot: Omit<CursorSnapshot, "updatedAt">): void {
    this.#st.cursors[filePath] = { ...snapshot, updatedAt: this.#bump() };
    if (Object.keys(this.#st.cursors).length > MAX_CURSOR_ENTRIES) {
      const next: Record<string, CursorSnapshot> = {};
      for (const [k, v] of Object.entries(this.#st.cursors)
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
        .slice(0, MAX_CURSOR_ENTRIES)) {
        next[k] = v;
      }
      this.#st.cursors = next;
    }
    this.#sched();
  }

  getCursor(filePath: string): CursorSnapshot | undefined {
    return this.#st.cursors[filePath];
  }

  getRecentFiles(): RecentFileEntry[] {
    return this.#st.recentFiles;
  }

  setRecentFiles(entries: RecentFileEntry[]): void {
    this.#st = sanitizeVolatileState({ ...this.#st, recentFiles: entries });
    this.#bump();
    this.#sched();
  }

  pruneBlockedCursors(isBlocked: (relPath: string) => boolean): void {
    let changed = false;
    for (const key of Object.keys(this.#st.cursors)) {
      if (isBlocked(key)) {
        delete this.#st.cursors[key];
        changed = true;
      }
    }
    if (this.#st.recentFiles.length > 0) {
      const filtered = this.#st.recentFiles.filter((e) => !isBlocked(e.path));
      if (filtered.length !== this.#st.recentFiles.length) {
        this.#st.recentFiles = filtered;
        changed = true;
      }
    }
    if (changed) {
      this.#bump();
      this.#sched();
    }
  }

  setCliOverrides(overrides: CliOverrideConfig): void {
    this.#st.cliOverrides = { ...this.#st.cliOverrides, ...overrides };
    this.#bump();
    this.#sched();
  }

  #sched(): void {
    if (this.#tmr) clearTimeout(this.#tmr);
    this.#tmr = setTimeout(() => {
      this.#tmr = null;
      void this.flush();
    }, this.#ms);
  }

  async flush(): Promise<void> {
    if (this.#tmr) {
      clearTimeout(this.#tmr);
      this.#tmr = null;
    }
    const allowCursors = !this.#canCursors || this.#canCursors();
    const diskObj: LocalVolatileState = allowCursors
      ? this.#st
      : { ...this.#st, cursors: {}, recentFiles: [] };
    const payload = JSON.stringify(diskObj, null, 2) + "\n";
    // Never mirror full vault note cursor/recent paths into shared localStorage when @local/ file backend is available!
    const lsPayload = JSON.stringify({ ...diskObj, cursors: {}, recentFiles: [] }, null, 2) + "\n";

    const writeLs = (raw: string) => {
      if (!this.#ls) return;
      try {
        this.#ls.setItem(this.#key, raw);
      } catch {
        // Ignore quota errors
      }
    };

    if (!this.#adp) {
      writeLs(payload);
      return;
    }

    const adapter = this.#adp as VaultStateAdapter & { getBasePath?: () => string };
    this.#chain = this.#chain.then(async () => {
      try {
        if (!(await adapter.exists(LOCAL_DIR))) await adapter.mkdir(LOCAL_DIR);
        const basePath =
          this.#desktop && typeof adapter.getBasePath === "function" ? adapter.getBasePath() : null;
        if (basePath) {
          const fs = require("node:fs") as typeof import("node:fs");
          const path = require("node:path") as typeof import("node:path");
          const tmpFull = path.join(basePath, STATE_TMP_PATH);
          const dstFull = path.join(basePath, STATE_FILE_PATH);
          await fs.promises.mkdir(path.dirname(dstFull), { recursive: true });
          await fs.promises.writeFile(tmpFull, payload, "utf8");
          await fs.promises.rename(tmpFull, dstFull);
        } else if (typeof adapter.rename === "function" && !(await adapter.exists(STATE_FILE_PATH))) {
          await adapter.write(STATE_TMP_PATH, payload);
          await adapter.rename(STATE_TMP_PATH, STATE_FILE_PATH);
        } else {
          await adapter.write(STATE_FILE_PATH, payload);
        }
        this.#fileOk = true;
        writeLs(lsPayload);
      } catch {
        this.#fileOk = false;
        writeLs(payload);
      }
    });
    await this.#chain;
  }
}
