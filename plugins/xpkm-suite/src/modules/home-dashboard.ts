import {
  ItemView,
  Modal,
  TFile,
  TFolder,
  WorkspaceLeaf,
  setIcon,
} from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { privacyStatus } from "../services/local-config.ts";
import {
  VIEW_TYPE_HOME,
  type TimelineTrack,
  type XpkmModule,
} from "../types.ts";
import {
  buildDailySummaryDraftLines,
  computeDiaryRootDir,
  type TaskMarkerChar,
  type TimelineDocument,
  type TodoTask,
} from "../services/timeline-store.ts";
import {
  formatDateISO,
  formatDateTimeISO,
  normalizeVaultPath,
  stripObsidianNoise,
} from "../utils/markdown.ts";
import { paginateItems, resolveTagPaletteClass } from "../utils/module-logic.ts";
import { editComposer, type ComposerKind } from "../utils/composer-entry.ts";
import { bindSummaryEditor } from "../utils/summary-editor.ts";
import { ThinoComposerModal } from "../utils/thino-composer.ts";
import { renderMemoCard } from "./todo-timeline.ts";
import {
  bindDeferredViewRefresh,
  bindKeyboardActivate,
  div,
  el,
  getTrackConfig,
  getTrackFilePath,
  getTrackPaths,
  halt,
  mkBtn,
  mkIconBtn,
  mkTaskCheck,
  on,
  openGuardedModal,
  qsa,
  renderInlineCodeText,
  renderPagerBar,
  renderSubtaskHierarchy,
  renderTaskSourceChip,
  renderTrackSegmented,
  resolveEffectiveTrack,
  setTip,
  span,
  toast,
} from "../utils/ui.ts";

interface BrainCardData {
  name: string;
  path: string;
  noteCount: number;
  domains: { name: string; path: string; count: number }[];
  indexFile: TFile | null;
  latestNote: TFile | null;
}

export interface LocalQuickHit {
  file: TFile;
  title: string;
  relPath: string;
  tags: string[];
  snippet: string;
  score: number;
}

const BRAIN_PALETTE = "#E06C75,#B5E853,#61AFEF,#C678DD,#E5C07B,#56B6C2,#F07178,#7EE787,#7AA2F7,#FF9E64,#E9546B,#4EE3BC,#A77BFF,#82AAFF,#D2A4FF,#73DACA".split(",");

function collectBrainAccentMap(brainNames: ReadonlySet<string>): Map<string, string> {
  const map = new Map<string, string>();
  if (typeof document === "undefined" || brainNames.size === 0) return map;
  for (const elNode of qsa(document, ".nav-folder-title[data-path]")) {
    const p = elNode.getAttribute("data-path");
    if (p && brainNames.has(p) && !map.has(p)) {
      const c = getComputedStyle(elNode).getPropertyValue("--xpkm-fold-color").trim();
      if (c) map.set(p, c);
    }
  }
  return map;
}

function resolveBrainAccent(
  brainName: string,
  accentMap: ReadonlyMap<string, string>,
  rootOrder: string[],
  fallbackIdx: number,
): string {
  const direct = accentMap.get(brainName);
  if (direct) return direct;
  const pos = rootOrder.indexOf(brainName.toLowerCase());
  return BRAIN_PALETTE[(pos >= 0 ? pos : fallbackIdx) % BRAIN_PALETTE.length];
}

class EditTaskModal extends Modal {
  #host: XpkmSuiteHost;
  #task: TodoTask;
  #onDone: () => void;
  #unsub: (() => void) | null = null;

  constructor(host: XpkmSuiteHost, task: TodoTask, onDone: () => void) {
    super(host.app);
    this.#host = host;
    this.#task = task;
    this.#onDone = onDone;
  }

  onOpen(): void {
    this.#unsub = this.#host.cfg.onChange(() => {
      if (this.#host.blk(this.#task.filePath)) this.close();
    });
    const contentEl = openGuardedModal(this, "✎ 编辑任务内容");
    const input = el(contentEl, "input", "xpkm-input-full", undefined, { type: "text" });
    input.value = this.#task.cleanText;
    const btnRow = div(contentEl, "xpkm-modal-actions");
    mkBtn(btnRow, "", "取消", () => this.close());
    const doSave = async () => {
      const next = input.value.trim();
      if (!next || this.#host.blk(this.#task.filePath)) return;
      saveBtn.disabled = true;
      const ok = await this.#host.tl.editTaskText(this.#task.locator, next);
      this.#host.emit("timeline");
      this.#onDone();
      if (ok) toast("✅ 任务已更新");
      this.close();
    };
    const saveBtn = mkBtn(btnRow, "mod-cta", "保存", doSave);
    on(input, "keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.isComposing) {
        halt(e);
        void doSave();
      }
    });
    setTimeout(() => {
      input.focus();
      input.select();
    }, 20);
  }

  onClose(): void {
    this.#unsub?.();
    this.#unsub = null;
  }
}

function buildExcludedSets(host: XpkmSuiteHost): {
  excludedRoots: Set<string>;
  excludedPrefixes: string[];
} {
  const excludedRoots = new Set<string>();
  for (const d of host.s.excludedSystemDirs) {
    if (d) excludedRoots.add(d.toLowerCase());
  }
  const excludedPrefixes: string[] = [];
  for (const d of host.cfg.getState().excludeDirs) {
    const low = d.toLowerCase();
    if (!low) continue;
    excludedPrefixes.push(low);
    if (!low.includes("/")) excludedRoots.add(low);
  }
  return { excludedRoots, excludedPrefixes };
}

function isExcludedSystemRootFast(folderName: string, excludedRoots: ReadonlySet<string>): boolean {
  return folderName.startsWith(".") || excludedRoots.has(folderName.toLowerCase());
}

function isNoteVisibleInKbFast(
  host: XpkmSuiteHost,
  file: TFile,
  norm: string,
  normLower: string,
  excludedRoots: ReadonlySet<string>,
  excludedPrefixes: readonly string[],
): boolean {
  if (
    norm === "Home.md" ||
    /(?:^|\/)@?INDEX\.md$/.test(norm) ||
    norm.includes(".sync-conflict") ||
    file.name.endsWith(".thino.md")
  ) {
    return false;
  }
  const slashIdx = norm.indexOf("/");
  if (slashIdx > 0 && isExcludedSystemRootFast(norm.slice(0, slashIdx), excludedRoots)) {
    return false;
  }
  for (const exLower of excludedPrefixes) {
    if (normLower === exLower || normLower.startsWith(`${exLower}/`)) return false;
  }
  const cache = host.mc(file);
  const fmType = String(cache?.frontmatter?.type ?? "").toLowerCase();
  return fmType !== "timeline" && fmType !== "diary";
}

function isNoteVisibleInKb(host: XpkmSuiteHost, file: TFile): boolean {
  const norm = normalizeVaultPath(file.path);
  if (host.blk(norm)) return false;
  const { excludedRoots, excludedPrefixes } = buildExcludedSets(host);
  return isNoteVisibleInKbFast(host, file, norm, norm.toLowerCase(), excludedRoots, excludedPrefixes);
}

function scanDynamicBrains(host: XpkmSuiteHost): {
  brains: BrainCardData[];
  visibleNotes: TFile[];
  inboxCount: number;
} {
  const { vault } = host.app;
  const allMd = vault.getMarkdownFiles();
  const { excludedRoots, excludedPrefixes } = buildExcludedSets(host);

  const cfg = host.cfg.getState();
  const excludedBrains = new Set(
    cfg.homeExcludeBrains.map((b) => b.replace(/\/+$/, "").toLowerCase()),
  );
  const configuredOrder = new Map<string, number>();
  cfg.homeBrains.forEach((b, idx) => {
    const clean = b.replace(/\/+$/, "").toLowerCase();
    if (clean && !configuredOrder.has(clean)) configuredOrder.set(clean, idx);
  });

  interface BrainAccumulator {
    folder: TFolder;
    noteCount: number;
    latestNote: TFile | null;
    domains: Map<string, { name: string; path: string; count: number }>;
    indexFile: TFile | null;
  }

  const brainMap = new Map<string, BrainAccumulator>();
  for (const child of vault.getRoot().children) {
    const childLow = child.name.toLowerCase();
    if (
      !(child instanceof TFolder) ||
      isExcludedSystemRootFast(child.name, excludedRoots) ||
      excludedBrains.has(childLow) ||
      host.blk(child.path) ||
      (configuredOrder.size > 0 && !configuredOrder.has(childLow))
    ) {
      continue;
    }

    const domMap = new Map<string, { name: string; path: string; count: number }>();
    for (const sub of child.children) {
      if (
        !(sub instanceof TFolder) ||
        sub.name.startsWith(".") ||
        sub.name.toLowerCase() === "archive" ||
        host.blk(sub.path)
      ) {
        continue;
      }
      domMap.set(sub.name.toLowerCase(), { name: sub.name, path: sub.path, count: 0 });
    }

    const indexCandidate = vault.getAbstractFileByPath(`${child.path}/@INDEX.md`) ??
      vault.getAbstractFileByPath(`${child.path}/INDEX.md`);
    const indexFile =
      indexCandidate instanceof TFile && !host.blk(indexCandidate.path) ? indexCandidate : null;

    brainMap.set(childLow, {
      folder: child,
      noteCount: 0,
      latestNote: null,
      domains: domMap,
      indexFile,
    });
  }

  const visibleNotes: TFile[] = [];
  let inboxCount = 0;

  for (const file of allMd) {
    const norm = normalizeVaultPath(file.path);
    if (host.blk(norm)) continue;
    const normLower = norm.toLowerCase();

    if (isNoteVisibleInKbFast(host, file, norm, normLower, excludedRoots, excludedPrefixes)) {
      visibleNotes.push(file);
      if (normLower.startsWith("inbox/")) inboxCount++;
    }

    const firstSlash = norm.indexOf("/");
    if (firstSlash > 0 && !/\/@?INDEX\.md$/.test(norm)) {
      const rootLow = normLower.slice(0, firstSlash);
      const bucket = brainMap.get(rootLow);
      if (bucket) {
        bucket.noteCount++;
        if (!bucket.latestNote || file.stat.mtime > bucket.latestNote.stat.mtime) {
          bucket.latestNote = file;
        }
        const secondSlash = norm.indexOf("/", firstSlash + 1);
        if (secondSlash > firstSlash + 1) {
          const domLow = normLower.slice(firstSlash + 1, secondSlash);
          const domEntry = bucket.domains.get(domLow);
          if (domEntry) domEntry.count++;
        }
      }
    }
  }

  const brains: BrainCardData[] = [];
  for (const bucket of brainMap.values()) {
    const domains = [...bucket.domains.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    );
    brains.push({
      name: bucket.folder.name,
      path: bucket.folder.path,
      noteCount: bucket.noteCount,
      domains: domains.slice(0, 5),
      indexFile: bucket.indexFile,
      latestNote: bucket.latestNote,
    });
  }

  if (configuredOrder.size > 0) {
    brains.sort(
      (a, b) =>
        (configuredOrder.get(a.name.toLowerCase()) ?? 999) -
        (configuredOrder.get(b.name.toLowerCase()) ?? 999),
    );
  } else {
    brains.sort((a, b) => b.noteCount - a.noteCount || a.name.localeCompare(b.name));
  }
  return { brains, visibleNotes, inboxCount };
}

function computeStreakDays(doc: TimelineDocument | null, todayISO: string): number {
  if (!doc || doc.days.length === 0) return 0;
  const activeDates = new Set<string>();
  for (const d of doc.days) {
    if (d.summaries.length > 0 || d.allTasks.some((t) => t.status === "done")) {
      activeDates.add(d.date);
    }
  }
  for (const t of doc.allTasks) {
    if (t.completedDate) activeDates.add(t.completedDate);
  }
  const [y, m, day] = todayISO.split("-").map(Number);
  const cursor = new Date(y, m - 1, day);
  if (!activeDates.has(formatDateISO(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (activeDates.has(formatDateISO(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export async function runLocalQuickSearch(
  host: XpkmSuiteHost,
  query: string,
  includeRecentOnEmpty = false,
): Promise<LocalQuickHit[]> {
  if (!host.cfg.isReady() || host.fc()) return [];
  const q = query.trim().toLowerCase();
  const policyVer = host.cfg.getPolicyVersion();
  const files = host.app.vault.getMarkdownFiles().filter((f) => isNoteVisibleInKb(host, f));

  if (!q) {
    if (!includeRecentOnEmpty) return [];
    return [...files]
      .sort((a, b) => b.stat.mtime - a.stat.mtime || a.path.localeCompare(b.path))
      .reduce<LocalQuickHit[]>((acc, file) => {
        if (acc.length >= 8 || host.blk(file.path)) return acc;
        const cache = host.mc(file);
        const fmTitle = typeof cache?.frontmatter?.title === "string" ? cache.frontmatter.title : "";
        const title = fmTitle || file.basename;
        if (host.ref(title)) return acc;
        const summary =
          typeof cache?.frontmatter?.summary === "string"
            ? stripObsidianNoise(cache.frontmatter.summary)
            : "";
        const safeSnippet =
          summary && !host.ref(summary) ? summary : file.path;
        acc.push({ file, title, relPath: file.path, tags: [], snippet: safeSnippet, score: 1 });
        return acc;
      }, []);
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const hits: LocalQuickHit[] = [];

  for (const file of files) {
    if (policyVer !== host.cfg.getPolicyVersion() || host.blk(file.path)) {
      return [];
    }
    const cache = host.mc(file);
    const fmTitle = typeof cache?.frontmatter?.title === "string" ? cache.frontmatter.title : "";
    const title = fmTitle || file.basename;
    const summary =
      typeof cache?.frontmatter?.summary === "string"
        ? stripObsidianNoise(cache.frontmatter.summary)
        : "";
    const fmAliases = cache?.frontmatter?.aliases;
    const aliases = Array.isArray(fmAliases)
      ? fmAliases.map(String).join(" ")
      : typeof fmAliases === "string"
        ? fmAliases
        : "";
    const tags: string[] = [];
    if (cache?.tags) for (const t of cache.tags) tags.push(t.tag);
    const fmTags = cache?.frontmatter?.tags;
    if (Array.isArray(fmTags)) {
      for (const t of fmTags) tags.push(String(t).startsWith("#") ? String(t) : `#${t}`);
    }

    const haystackMeta = `${title} ${aliases} ${file.path} ${tags.join(" ")} ${summary}`.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (title.toLowerCase().includes(tok)) score += 6;
      else if (haystackMeta.includes(tok)) score += 3;
    }

    let snippet = summary;
    if (score === 0 && files.length <= 250) {
      const raw = await host.app.vault.cachedRead(file);
      if (policyVer !== host.cfg.getPolicyVersion() || host.blk(file.path)) {
        return [];
      }
      const cleanBody = stripObsidianNoise(raw.replace(/^---[\s\S]*?---\r?\n?/, ""));
      const lowerBody = cleanBody.toLowerCase();
      if (tokens.every((tok) => lowerBody.includes(tok))) {
        score += 2;
        const start = Math.max(0, lowerBody.indexOf(tokens[0]) - 28);
        snippet = cleanBody.slice(start, start + 110);
      }
    } else if (!snippet) {
      snippet = file.path;
    }

    if (score > 0 && !host.ref(title)) {
      const safeSnippet = host.ref(snippet) ? file.path : snippet;
      hits.push({ file, title, relPath: file.path, tags: tags.slice(0, 4), snippet: safeSnippet, score });
    }
  }

  hits.sort((a, b) => b.score - a.score || b.file.stat.mtime - a.file.stat.mtime);
  return hits.slice(0, 8);
}

function formatRelativeTime(mtimeMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - mtimeMs) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  const days = Math.floor(diffSec / 86400);
  if (days === 1) return "昨天";
  if (days < 14) return `${days} 天前`;
  const dt = new Date(mtimeMs);
  return `${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function renderKanbanTaskCard(
  host: XpkmSuiteHost,
  container: HTMLElement,
  task: TodoTask,
  onEdited: () => void,
): void {
  const card = container.createDiv({
    cls: `xpkm-task-card is-${task.status} marker-${
      task.markerChar === "!" ? "urgent" : task.markerChar === "?" ? "question" : "normal"
    }`,
    attr: { draggable: "true" },
  });
  on(card, "dragstart", (ev: DragEvent) => {
    ev.dataTransfer?.setData("application/x-xpkm-task", JSON.stringify(task.locator));
    card.addClass("is-dragging");
  });
  on(card, "dragend", () => card.removeClass("is-dragging"));

  const topRow = div(card, "xpkm-task-top");
  mkTaskCheck(topRow, task, host);
  const txtWrap = div(topRow, "xpkm-task-text is-clickable");
  renderInlineCodeText(txtWrap, task.cleanText);
  setTip(txtWrap, `跳转到源文件 ${task.filePath} (第 ${task.lineNumber + 1} 行)`);
  on(txtWrap, "click", () => void host.go(task.filePath, task.lineNumber));

  if (task.children.length > 0) {
    renderSubtaskHierarchy(el(card, "ul", "xpkm-subtask-tree"), task.children, host);
  }

  const footer = div(card, "xpkm-task-footer");
  const metaLeft = div(footer, "xpkm-task-meta");
  span(metaLeft, "xpkm-task-date", task.completedDate ? `✅ ${task.completedDate}` : task.date);
  renderTaskSourceChip(metaLeft, task.filePath, task.lineNumber, host);
  for (const tag of task.tags.slice(0, 2)) {
    span(metaLeft, `xpkm-mini-tag ${resolveTagPaletteClass(tag)}`, tag);
  }

  const actions = div(footer, "xpkm-task-actions");
  const setStatus = async (m: TaskMarkerChar, carry: boolean) => {
    await host.tl.transitionTaskStatus(task.locator, m, carry);
    host.emit("timeline");
  };
  if (task.status !== "todo") mkBtn(actions, "xpkm-micro-btn", "待办", () => setStatus(" ", true), "转为待办 [ ]");
  if (task.status !== "doing") mkBtn(actions, "xpkm-micro-btn", "进行中", () => setStatus("/", false), "转为进行中 [/]");
  if (task.status !== "done") mkBtn(actions, "xpkm-micro-btn is-done", "完成", () => setStatus("x", true), "标记完成 [x]");
  mkBtn(actions, "xpkm-micro-btn", "✎", () => new EditTaskModal(host, task, onEdited).open(), "快速编辑");
  mkBtn(actions, "xpkm-micro-btn", "↗", () => void host.go(task.filePath, task.lineNumber), "跳转到源文件");
}

export class XpkmHomeView extends ItemView {
  #h: XpkmSuiteHost;
  #ur: (() => void) | null = null;
  #sched: ((force?: boolean) => void) | null = null;
  #rt = 0;
  #closed = false;
  #es = false;
  #lastWsName = "";
  #wsKpiValEl: HTMLElement | null = null;
  #colPages: Record<"todo" | "doing" | "done", number> = { todo: 1, doing: 1, done: 1 };
  #colSig = "";
  #memoPage = 1;
  #pendingOnly = false;
  #memoTrack?: TimelineTrack;

  constructor(leaf: WorkspaceLeaf, host: XpkmSuiteHost) {
    super(leaf);
    this.#h = host;
    this.navigation = false;
  }

  getViewType(): string {
    return VIEW_TYPE_HOME;
  }

  getDisplayText(): string {
    return "主页";
  }

  getIcon(): string {
    return "home";
  }

  scheduleRefresh(force = false): void {
    this.#sched?.(force);
  }

  async onOpen(): Promise<void> {
    this.#closed = false;
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    this.contentEl.empty();
    this.contentEl.addClass("xpkm-suite", "xpkm-home");
    div(this.contentEl, "xpkm-home-loading", "正在加载主页...");
    this.#sched = bindDeferredViewRefresh(this, () => this.#rd());
    this.#ur = this.#h.sub((topic) => {
      if (this.#closed) return;
      if (topic === "indexes") return this.#syncIndexButton();
      if (topic === "workspace") {
        const curWs = this.#h.wsName();
        if (curWs === this.#lastWsName) return;
        if (this.#wsKpiValEl?.isConnected) {
          this.#lastWsName = curWs;
          this.#wsKpiValEl.setText(curWs);
          setTip(this.#wsKpiValEl, curWs);
          return;
        }
      }
      this.scheduleRefresh();
    });
    await this.#h.rdy();
    if (!this.#closed) await this.#rd();
  }

  async onClose(): Promise<void> {
    this.#closed = true;
    this.#rt++;
    this.#sched = null;
    this.#wsKpiValEl = null;
    this.#ur?.();
    this.#ur = null;
  }

  #syncIndexButton(): void {
    const button = this.contentEl.querySelector<HTMLButtonElement>(".xpkm-index-refresh");
    if (!button) return;
    const phase = this.#h.indexRefreshPhase;
    button.disabled = !!phase;
    button.setAttribute("aria-busy", String(!!phase));
    button.lastElementChild?.setText(phase === "directory" ? "更新目录中" : phase ? "更新检索中" :
      this.#h.canCli() ? "刷新索引" : "刷新目录");
  }

  async #rd(): Promise<void> {
    const host = this.#h;
    const token = ++this.#rt;
    const root = this.contentEl;
    if (host.cfg.isReloading()) {
      root.empty();
      root.addClass("xpkm-suite", "xpkm-home");
    }
    await host.rdy();
    await host.cfg.whenIdle();
    if (token !== this.#rt) return;

    if (!host.on("home-dashboard")) {
      root.empty();
      root.addClass("xpkm-suite", "xpkm-home");
      const disabledBox = div(root, "xpkm-empty-card xpkm-glass");
      el(disabledBox, "h3", undefined, "主页模块当前已关闭");
      mkBtn(disabledBox, "mod-cta", "立即启用主页", () => host.tog("home-dashboard", true));
      return;
    }

    const todayISO = formatDateISO();
    const activeTrack = resolveEffectiveTrack(host);
    const trackPath = getTrackFilePath(host, activeTrack);
    const trackPaths = getTrackPaths(host, activeTrack);
    const trackBlocked = trackPaths.length === 0;

    const timelineDoc = trackBlocked
      ? null
      : await host.tl.readDocument(trackPaths, {
          allowLegacyFallback: activeTrack === "work",
          includeCurrentYearArchive: host.s.includeCurrentYearArchiveInStats,
        });

    if (token !== this.#rt) return;

    const body = createDiv({ cls: "xpkm-home-body" });
    const configState = host.cfg.getState();

    if (configState.failClosed) {
      const alertBanner = div(body, "xpkm-alert-banner is-danger");
      el(alertBanner, "strong", undefined, "⚠️ 隐私保护保守阻断已激活 (Fail-Closed)");
      span(alertBanner, "", `检测到配置语法异常（${configState.errorMessage ?? "解析失败"}），已暂停展示知识域。`);
      const btnRow = div(alertBanner, "xpkm-banner-actions");
      mkBtn(btnRow, "", "打开 @local/config.yaml", () => host.go("@local/config.yaml"));
      mkBtn(btnRow, "mod-cta", "重新校验配置", async () => {
        await host.reCfg(true);
      });
    }

    const { brains, visibleNotes, inboxCount } = scanDynamicBrains(host);

    const rootTasks = timelineDoc?.allRootTasks ?? [];
    const todoTasks = rootTasks.filter((t) => t.status === "todo");
    const doingTasks = rootTasks.filter((t) => t.status === "doing");
    const allDoneTasks = rootTasks.filter((t) => t.status === "done");

    const todaySection = timelineDoc?.days.find((d) => d.date === todayISO);
    const todayRootTasks = todaySection?.rootTasks ?? [];
    const todayDoneCount =
      rootTasks.filter((t) => t.status === "done" && (t.completedDate ?? t.date) === todayISO).length;
    const todayTotalDenom = Math.max(
      todayDoneCount + todayRootTasks.filter((t) => t.status !== "done" && t.status !== "cancelled").length,
      todayRootTasks.length,
    );

    const streakDays = computeStreakDays(timelineDoc, todayISO);
    const currentWorkspace = host.wsName();
    this.#lastWsName = currentWorkspace;
    this.#wsKpiValEl = null;

    const hero = el(body, "section", "xpkm-hero xpkm-glass");
    const heroTop = div(hero, "xpkm-hero-header");
    const titleGroup = div(heroTop, "xpkm-hero-title-group");
    div(titleGroup, "xpkm-eyebrow", `XPKM WORKSPACE · ${todayISO}`);
    el(titleGroup, "h1", "xpkm-hero-title", this.app.vault.getName() || "XPKM 个人知识工作台");

    const heroMeta = div(heroTop, "xpkm-hero-meta");
    if (!configState.failClosed) {
      const ready = host.cfg.isReady();
      const open = ready && !configState.blockedPaths.length;
      const badge = span(heroMeta, open ? "xpkm-badge is-clean" : "xpkm-badge is-shield",
        open ? "🛡️ 全域知识视图" : `🔒 ${privacyStatus(configState, ready)}`);
      setTip(badge, "按当前库生效的 vault.blocked_paths 统计。本机配置在 @local/config.yaml。手动隐藏文件夹只改变显示。");
    }

    mkIconBtn(heroMeta, "xpkm-icon-btn", "calendar-days", "月历与时间轴统计侧栏", () =>
      host.todo({ focus: true }),
    );
    mkIconBtn(heroMeta, "xpkm-icon-btn", "refresh-cw", "重载配置并刷新工作台（不更新索引）", async () => {
      await host.reCfg(false);
    });

    const kpiGrid = div(hero, "xpkm-kpis");
    const kpis: [string, string, string, string?, (() => void)?][] = [
      ["知识笔记", String(visibleNotes.length), `${brains.length} 个活跃知识域`],
      [
        "未完成待办",
        String(todoTasks.length + doingTasks.length),
        `${doingTasks.length} 项进行中`,
        "todo",
        () => void host.todo({ focus: true }),
      ],
      [
        "今日完成",
        `${todayDoneCount}/${todayTotalDenom}`,
        todayTotalDenom > 0
          ? `达成率 ${Math.round((todayDoneCount / todayTotalDenom) * 100)}%`
          : "今日尚无待办",
        "done",
      ],
      ["连续活跃", `${streakDays} 天`, "任务或总结打卡"],
      ["Inbox 草稿", String(inboxCount), inboxCount > 0 ? "待整理晋升" : "暂存区清爽"],
      ["当前工作区", currentWorkspace, "点击快速切换", undefined, () => host.ws()],
    ];

    for (const [label, val, sub, accent, onClick] of kpis) {
      const card = div(
        kpiGrid,
        `xpkm-kpi-card ${accent ? `is-${accent}` : ""} ${onClick ? "is-clickable" : ""}`.trim(),
      );
      if (onClick) bindKeyboardActivate(card, onClick);
      div(card, "xpkm-kpi-label", label);
      const valEl = div(card, "xpkm-kpi-value", val);
      setTip(valEl, val);
      if (label === "当前工作区") this.#wsKpiValEl = valEl;
      div(card, "xpkm-kpi-sub", sub);
    }

    const searchWrap = div(hero, "xpkm-search-wrap");
    const searchBar = div(searchWrap, "xpkm-search-bar");
    setIcon(span(searchBar, "xpkm-search-icon"), "search");
    const canCli = host.canCli();
    const searchInput = el(searchBar, "input", "xpkm-search-input", undefined, {
      type: "search",
      placeholder: canCli
        ? "搜索标题、路径或 #标签，回车开启高级搜索…"
        : "搜索标题、路径或 #标签…",
    });
    mkBtn(searchBar, "xpkm-search-cta", canCli ? "高级搜索 ↵" : "快搜", () =>
      host.search(searchInput.value.trim(), canCli ? "advanced" : "quick"),
    );

    const searchDropdown = div(searchWrap, "xpkm-search-results");
    searchDropdown.setAttr("hidden", "true");

    let searchDebounce: ReturnType<typeof setTimeout> | null = null;
    on(searchInput, "input", () => {
      if (searchDebounce) clearTimeout(searchDebounce);
      const q = searchInput.value.trim();
      if (!q) {
        searchDropdown.empty();
        searchDropdown.setAttr("hidden", "true");
        return;
      }
      searchDebounce = setTimeout(async () => {
        const hits = await runLocalQuickSearch(host, q);
        searchDropdown.empty();
        if (hits.length === 0) {
          div(
            searchDropdown,
            "xpkm-search-empty",
            canCli ? "本地快搜未命中标题/摘要，按 Enter 调用向量语义检索" : "未找到匹配的可见笔记",
          );
          searchDropdown.removeAttribute("hidden");
          return;
        }
        for (const h of hits) {
          const row = div(searchDropdown, "xpkm-search-hit");
          const top = div(row, "xpkm-search-hit-top");
          span(top, "xpkm-search-hit-title", h.title);
          span(top, "xpkm-search-hit-path", h.relPath);
          if (h.snippet) div(row, "xpkm-search-hit-snippet", h.snippet);
          bindKeyboardActivate(row, () => void host.go(h.relPath));
        }
        searchDropdown.removeAttribute("hidden");
      }, 120);
    });

    on(searchInput, "keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Enter" && !ev.isComposing) {
        halt(ev);
        host.search(searchInput.value.trim(), canCli ? "advanced" : "quick");
      } else if (ev.key === "Escape") {
        searchDropdown.empty();
        searchDropdown.setAttr("hidden", "true");
      }
    });

    const actionsGrid = div(hero, "xpkm-actions");
    const compose = (kind: ComposerKind) => {
      if (trackBlocked || host.fc() || host.blk(trackPath)) return toast("🔒 当前轨道受隐私保护");
      const diary = host.tl.isDiaryTarget(trackPath);
      if (!diary && kind === "memo") return toast("请切换到日记轨道后再添加速记");
      const stamp = formatDateTimeISO();
      const init = diary ? editComposer("", 0, stamp, kind, { kind }) : undefined;
      new ThinoComposerModal({
        host, tr: activeTrack, dt: stamp.slice(0, 10), kt: timelineDoc?.allTags ?? [],
        val: init?.value, s0: init?.cursor, s1: init?.cursor,
        ok: () => {
          this.#memoPage = 1;
          this.#pendingOnly = false;
          void this.#rd();
        },
      }).open();
    };
    const actions: [string, string, () => unknown, string?, string?][] = [
      ["今日待办", "plus-circle", () => compose("todo"), "is-primary"],
      ["今日速记", "lightbulb", () => compose("memo")],
      [
        "今日总结",
        "sparkles",
        async () => {
          if (trackBlocked) return toast("🔒 当前轨道受隐私保护");
          const existingToday = timelineDoc?.days.find((d) => d.date === todayISO);
          if (!existingToday || existingToday.summaries.length === 0) {
            const draftLines = timelineDoc
              ? buildDailySummaryDraftLines(timelineDoc, todayISO)
              : undefined;
            await host.tl.upsertDailySummary(trackPath, todayISO, draftLines);
          }
          this.#es = true;
          host.emit("timeline");
        },
      ],
      [
        "顺延昨日未完成",
        "corner-down-right",
        async () => {
          if (trackBlocked) return;
          const moved = await host.tl.rolloverUnfinished(trackPath, todayISO);
          toast(moved > 0 ? `✅ 已顺延 ${moved} 组未完成任务到今日` : "✨ 无未完成遗留任务");
          if (moved > 0) host.emit("timeline");
        },
      ],
      [
        canCli ? "刷新索引" : "刷新目录", "database", () => host.refreshIndexes(), "xpkm-index-refresh",
        canCli ? "更新各级 @INDEX.md，再增量更新正文全文和向量索引" : "更新各级 @INDEX.md（当前无法使用本地检索引擎）",
      ],
      [
        canCli ? "XPKM 体检" : "配置自检",
        "stethoscope",
        () => {
          if (host.canCli()) {
            void host.cli("doctor");
          } else {
            const st = host.cfg.getState();
            toast(
              st.failClosed
                ? `⚠️ ${st.errorMessage}`
                : `✅ 本地配置正常 · ${visibleNotes.length} 篇可见笔记`,
            );
          }
        },
      ],
    ];

    for (const [lbl, icon, fn, cls = "", tip] of actions) {
      const b = mkBtn(actionsGrid, `xpkm-action-btn ${cls}`.trim(), "", fn, tip);
      setIcon(span(b, "xpkm-btn-icon"), icon);
      span(b, "", lbl);
    }

    const kanbanSection = el(body, "section", "xpkm-section");
    const kanbanHeader = div(kanbanSection, "xpkm-section-header");
    const kanbanTitleWrap = div(kanbanHeader, "xpkm-section-title-wrap");
    el(kanbanTitleWrap, "h2", "xpkm-section-title", "任务流转看板");
    if (!trackBlocked) {
      const chipLabel = host.s.timelineUseDiaryShards
        ? `动态时间轴 · ${computeDiaryRootDir(trackPath)}/`
        : timelineDoc?.filePath ?? trackPath;
      mkBtn(
        kanbanTitleWrap,
        "xpkm-link-chip",
        chipLabel,
        () => void host.tlPage({ track: activeTrack, focus: true }),
        "打开动态聚合时间轴主页面",
      );
    }

    const kanbanControls = div(kanbanHeader, "xpkm-kanban-controls");
    renderTrackSegmented(kanbanControls, host, activeTrack);

    const rangeSelect = el(kanbanControls, "select", "xpkm-compact-select", undefined, {
      "aria-label": "近期已完成展示范围",
    });
    for (const [days, label] of [
      [7, "已完成：今日 + 近 7 天"],
      [14, "已完成：近 14 天"],
      [30, "已完成：近 30 天"],
      [0, "已完成：全部历史"],
    ] as const) {
      const o = el(rangeSelect, "option", undefined, label, { value: String(days) });
      if (host.s.homeRecentDoneDays === days) o.selected = true;
    }
    on(rangeSelect, "change", async () => {
      host.s.homeRecentDoneDays = Number(rangeSelect.value);
      await host.save();
      await this.#rd();
    });

    const recentDaysWindow = host.s.homeRecentDoneDays;
    let cutoffISO = "";
    if (recentDaysWindow > 0) {
      const d = new Date();
      d.setDate(d.getDate() - recentDaysWindow);
      cutoffISO = formatDateISO(d);
    }
    const recentDoneTasks = allDoneTasks.filter((t) => !cutoffISO || (t.completedDate ?? t.date) >= cutoffISO);

    const colSig = `${activeTrack}|${recentDaysWindow}`;
    if (colSig !== this.#colSig) {
      this.#colSig = colSig;
      this.#colPages = { todo: 1, doing: 1, done: 1 };
    }
    const kanbanPageSize = Math.max(4, Math.min(50, host.s.homeKanbanPageSize || 8));

    const kanbanGrid = div(kanbanSection, "xpkm-kanban");
    const columns: ["todo" | "doing" | "done", string, TaskMarkerChar, TodoTask[], string][] = [
      ["todo", "待办 Todo", " ", todoTasks, "暂无待办，点击「今日待办」记录"],
      ["doing", "进行中 Doing", "/", doingTasks, "拖入待办或点击「进行中」聚焦当下重点"],
      [
        "done",
        recentDaysWindow > 0 ? `近期已完成 (${recentDaysWindow}d)` : "全部已完成",
        "x",
        recentDoneTasks,
        "近期暂无已完成记录",
      ],
    ];

    for (const [key, title, targetMarker, tasks, emptyHint] of columns) {
      const colEl = div(kanbanGrid, `xpkm-kanban-col is-${key}`);
      const colHead = div(colEl, "xpkm-kanban-col-head");
      const headLeft = div(colHead, "xpkm-kanban-col-title");
      span(headLeft, `xpkm-status-dot is-${key}`);
      span(headLeft, "", title);
      span(colHead, "xpkm-count-pill", String(tasks.length));

      const listEl = div(colEl, "xpkm-kanban-list");
      on(colEl, "dragover", (ev: DragEvent) => {
        halt(ev);
        colEl.addClass("is-dragover");
      });
      on(colEl, "dragleave", () => colEl.removeClass("is-dragover"));
      on(colEl, "drop", async (ev: DragEvent) => {
        halt(ev);
        colEl.removeClass("is-dragover");
        const payload = ev.dataTransfer?.getData("application/x-xpkm-task");
        if (!payload) return;
        try {
          await host.tl.transitionTaskStatus(JSON.parse(payload), targetMarker, true);
          host.emit("timeline");
        } catch {
          // Ignore malformed drag data
        }
      });

      const drawColumnCards = () => {
        listEl.empty();
        if (trackBlocked) {
          div(listEl, "xpkm-kanban-empty", "🔒 当前轨道受本机隐私策略保护，内容已隐藏");
          return;
        }
        if (tasks.length === 0) {
          div(listEl, "xpkm-kanban-empty", emptyHint);
          return;
        }
        const paged = paginateItems(tasks, this.#colPages[key], kanbanPageSize);
        this.#colPages[key] = paged.page;
        for (const task of paged.items) {
          renderKanbanTaskCard(host, listEl, task, () => void this.#rd());
        }
        renderPagerBar(listEl, {
          page: paged.page,
          totalPages: paged.totalPages,
          totalItems: paged.totalItems,
          unitLabel: "项",
          compact: true,
          onPageChange: (nextPage) => {
            this.#colPages[key] = nextPage;
            drawColumnCards();
          },
        });
      };
      drawColumnCards();
    }

    if (!trackBlocked && !host.fc()) {
      if (activeTrack !== this.#memoTrack) {
        this.#memoTrack = activeTrack;
        this.#memoPage = 1;
        this.#pendingOnly = false;
      }
      const memos = (timelineDoc?.allMemos ?? []).filter(m => !host.blk(m.sourceFilePath))
        .sort((a, b) => b.date.localeCompare(a.date) || (b.timePart ?? "").localeCompare(a.timePart ?? "") ||
          b.lineNumber - a.lineNumber);
      const pending = memos.filter(m => m.pending);
      const memoSection = el(kanbanSection, "section", "xpkm-section xpkm-home-memos");
      const head = div(memoSection, "xpkm-section-header");
      const title = div(head, "xpkm-section-title-wrap");
      el(title, "h2", "xpkm-section-title", "速记");
      span(title, "xpkm-count-pill", `${getTrackConfig(host, activeTrack).label} · 今日 ${memos.filter(m => m.date === todayISO).length} 条`);
      const filters = div(head, "xpkm-segmented is-compact");
      const list = div(memoSection, "xpkm-home-memo-list");
      const draw = () => {
        list.empty();
        const page = paginateItems(this.#pendingOnly ? pending : memos, this.#memoPage, 3);
        this.#memoPage = page.page;
        for (const btn of qsa(filters, "button")) {
          const selected = btn === (this.#pendingOnly ? filters.lastElementChild : filters.firstElementChild);
          btn.toggleClass("is-active", selected);
          btn.setAttribute("aria-pressed", String(selected));
        }
        if (!page.totalItems) {
          div(list, "xpkm-kanban-empty", this.#pendingOnly ? "没有待整理的速记" : "暂无速记，点击「今日速记」记录");
          return;
        }
        for (const memo of page.items) renderMemoCard(list, memo, host, true, true);
        renderPagerBar(list, {
          ...page, unitLabel: "条", compact: true,
          onPageChange: p => { this.#memoPage = p; draw(); },
        });
      };
      for (const onlyPending of [false, true]) {
        mkBtn(filters, "xpkm-seg-btn", onlyPending ? "待整理 " + pending.length : "全部 " + memos.length,
          () => { this.#pendingOnly = onlyPending; this.#memoPage = 1; draw(); });
      }
      draw();
      this.#rsb(kanbanSection, timelineDoc, trackPath, todayISO);
    }

    const navSection = el(body, "section", "xpkm-section");
    const navHeader = div(navSection, "xpkm-section-header");
    el(navHeader, "h2", "xpkm-section-title", "动态知识域导航 (Brains)");
    const activeCfgPath =
      configState.localConfigPresent &&
      host.af("@local/config.yaml") instanceof TFile &&
      !host.blk("@local/config.yaml")
        ? "@local/config.yaml"
        : "@config/config.yaml";
    const cfgPill = mkBtn(
      navHeader,
      "xpkm-config-pill",
      "",
      () => void host.go(activeCfgPath),
      `打开 ${activeCfgPath} 配置知识域显示与排序`,
    );
    setIcon(span(cfgPill, "xpkm-config-pill-icon"), "sliders-horizontal");
    span(cfgPill, "xpkm-config-pill-path", activeCfgPath);
    span(cfgPill, "xpkm-config-pill-meta", `${brains.length} 域`);

    if (brains.length === 0) {
      div(
        navSection,
        "xpkm-empty-card",
        configState.failClosed ? "保守阻断模式下已暂停展示知识域目录" : "暂未发现可见的顶级知识域目录",
      );
    } else {
      const rootFolderOrder = this.app.vault
        .getRoot()
        .children.filter((c): c is TFolder => c instanceof TFolder && !c.name.startsWith("."))
        .map((c) => c.name.toLowerCase())
        .sort((a, b) => a.localeCompare(b));
      const accentMap = collectBrainAccentMap(new Set(brains.map((b) => b.name)));
      const brainGrid = div(navSection, "xpkm-brain-grid");
      brains.forEach((brain, bIdx) => {
        const card = div(brainGrid, "xpkm-brain-card xpkm-glass");
        card.style.setProperty("--brain-accent", resolveBrainAccent(brain.name, accentMap, rootFolderOrder, bIdx));
        const cardTop = div(card, "xpkm-brain-top");
        const nameWrap = div(cardTop, "xpkm-brain-name-wrap");
        setIcon(span(nameWrap, "xpkm-brain-icon"), "folder-git-2");
        span(nameWrap, "xpkm-brain-name", brain.name);
        span(cardTop, "xpkm-count-pill", `${brain.noteCount} 篇`);

        if (brain.domains.length > 0) {
          const domainRow = div(card, "xpkm-domain-chips");
          for (const dom of brain.domains) {
            mkBtn(domainRow, "xpkm-domain-chip", `${dom.name} (${dom.count})`, (ev) => {
              ev.stopPropagation();
              const domIdx = host.af(`${dom.path}/@INDEX.md`) ?? host.af(`${dom.path}/INDEX.md`);
              if (domIdx instanceof TFile) return void host.go(domIdx.path);
              const prefix = `${normalizeVaultPath(dom.path).toLowerCase()}/`;
              const firstInDom = visibleNotes.find((f) =>
                normalizeVaultPath(f.path).toLowerCase().startsWith(prefix),
              );
              if (firstInDom) void host.go(firstInDom.path);
            });
          }
        } else {
          div(card, "xpkm-brain-sub", brain.latestNote ? `最近：${brain.latestNote.basename}` : "点击浏览目录入口");
        }

        bindKeyboardActivate(card, () => {
          const target = brain.indexFile ?? brain.latestNote;
          if (target) void host.go(target.path);
          else toast(`知识域 '${brain.name}' 下暂无笔记`);
        });
      });
    }

    const recentSection = el(body, "section", "xpkm-section");
    el(div(recentSection, "xpkm-section-header"), "h2", "xpkm-section-title", "最近更新 (Top 8)");

    const recentNotes = [...visibleNotes]
      .sort((a, b) => b.stat.mtime - a.stat.mtime || a.path.localeCompare(b.path))
      .slice(0, 8);

    if (recentNotes.length === 0) {
      div(recentSection, "xpkm-empty-card", "暂无可展示的近期更新笔记");
    } else {
      const recentGrid = div(recentSection, "xpkm-recent");
      for (const file of recentNotes) {
        const row = div(recentGrid, "xpkm-recent-row");
        const left = div(row, "xpkm-recent-main");
        span(left, "xpkm-recent-title", file.basename);
        const segs = normalizeVaultPath(file.path).split("/");
        span(left, "xpkm-recent-domain", segs.length > 1 ? segs.slice(0, -1).join("/") : "root");
        span(row, "xpkm-recent-time", formatRelativeTime(file.stat.mtime));
        bindKeyboardActivate(row, () => void host.go(file.path));
      }
    }

    const prevScroll = root.scrollTop;
    root.addClass("xpkm-suite", "xpkm-home");
    root.replaceChildren(body);
    this.#syncIndexButton();
    root.scrollTop = prevScroll;
  }

  #rsb(
    container: HTMLElement,
    doc: TimelineDocument | null,
    trackPath: string,
    todayISO: string,
  ): void {
    const host = this.#h;
    const existingSummary = doc?.days.find((d) => d.date === todayISO)?.summaries[0];
    const summaryCard = div(container, "xpkm-summary-card");
    const head = div(summaryCard, "xpkm-summary-head");
    span(head, "xpkm-summary-title", `✨ 今日总结 · ${todayISO}`);

    mkBtn(
      head,
      "xpkm-micro-btn",
      this.#es ? "收起" : existingSummary ? "编辑" : "生成草稿",
      async () => {
        if (!existingSummary && !this.#es) {
          const draftLines = doc ? buildDailySummaryDraftLines(doc, todayISO) : undefined;
          await host.tl.upsertDailySummary(trackPath, todayISO, draftLines);
          this.#es = true;
          host.emit("timeline");
          return;
        }
        this.#es = !this.#es;
        await this.#rd();
      },
    );

    if (this.#es) {
      const initialLines =
        existingSummary?.bodyLines ??
        (doc ? buildDailySummaryDraftLines(doc, todayISO) : ["**今日完成**：", "**明日计划**："]);
      const area = el(summaryCard, "textarea", "xpkm-summary-textarea", undefined, {
        rows: "1", "aria-label": "编辑今日总结",
      });
      const setDraft = bindSummaryEditor(area);
      setDraft(initialLines.join("\n"));
      const btnBar = div(summaryCard, "xpkm-summary-actions");
      mkBtn(btnBar, "xpkm-micro-btn", "↻ 按今日任务刷新草稿", () => {
        if (doc) setDraft(buildDailySummaryDraftLines(doc, todayISO).join("\n"));
      });
      const expectedExisting = existingSummary?.bodyLines.join("\n");
      mkBtn(btnBar, "xpkm-micro-btn is-done", "保存总结", async () => {
        const ok = await host.tl.upsertDailySummary(
          trackPath,
          todayISO,
          area.value.split(/\r?\n/),
          expectedExisting,
        );
        this.#es = false;
        if (ok) toast("✅ 今日总结已写回时间轴");
        host.emit("timeline");
      });
    } else if (existingSummary) {
      const bodyEl = el(summaryCard, "div", "xpkm-summary-preview", undefined, {
        tabindex: "0", role: "region", "aria-label": "今日总结正文",
      });
      for (const line of existingSummary.bodyLines) {
        if (!line.trim()) continue;
        renderInlineCodeText(
          div(bodyEl, "xpkm-summary-line"),
          stripObsidianNoise(line).replace(/^\s*[-*+]\s+/, ""),
        );
      }
    } else {
      div(summaryCard, "xpkm-summary-empty", "尚未记录今日总结（点击右上「生成草稿」自动汇总）");
    }
  }
}

function getMainRootLeaves(host: XpkmSuiteHost): WorkspaceLeaf[] {
  const { workspace } = host.app;
  const leaves: WorkspaceLeaf[] = [];
  workspace.iterateAllLeaves((leaf) => {
    if (leaf.getRoot() === workspace.rootSplit) leaves.push(leaf);
  });
  return leaves;
}

function findFirstMainTabGroup(host: XpkmSuiteHost): { children?: WorkspaceLeaf[] } | null {
  const queue: unknown[] = [host.app.workspace.rootSplit];
  while (queue.length > 0) {
    const node = queue.shift() as { type?: string; children?: unknown[] } | null;
    if (!node) continue;
    if (node.type === "tabs" && Array.isArray(node.children)) return node as { children?: WorkspaceLeaf[] };
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (child && typeof (child as WorkspaceLeaf).getViewState === "function") {
          return node as { children?: WorkspaceLeaf[] };
        }
        queue.push(child);
      }
    }
  }
  return null;
}

export class HomeDashboardModule implements XpkmModule {
  readonly id = "home-dashboard" as const;
  readonly name = "M1 · 主页";
  readonly description = "6 格 KPI + 三列任务看板 + 动态知识域网格，启动首标签锁定。";

  #h: XpkmSuiteHost;
  #rb: HTMLElement | null = null;
  #cl: (() => void)[] = [];
  #gd = false;
  #q: Promise<void> = Promise.resolve();

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  load(): void {
    const host = this.#h;
    this.#rb = host.pl.addRibbonIcon("home", "主页", () => {
      void host.home({ focus: true });
    });

    const { workspace, vault } = host.app;
    workspace.onLayoutReady(() => {
      if (!host.on("home-dashboard")) return;
      void this.pin({
        focus: true,
        clearOtherTabs: host.s.homeClearOtherTabsOnStartup,
      });
    });

    const refLeafChange = workspace.on("active-leaf-change", (leaf) => {
      if (
        !host.on("home-dashboard") ||
        !host.s.homeTakeoverEmptyTab ||
        this.#gd ||
        !leaf ||
        leaf.getRoot() !== workspace.rootSplit
      ) {
        return;
      }
      if ((leaf.view?.getViewType() || leaf.getViewState()?.type) === "empty") {
        this.#gd = true;
        void this.open({ focus: true }).finally(() => {
          this.#gd = false;
        });
      }
    });

    this.#cl.push(() => {
      workspace.offref(refLeafChange);
    });
  }

  unload(): void {
    this.#rb?.remove();
    this.#rb = null;
    for (const fn of this.#cl.splice(0)) fn();
  }

  async pin(options?: { focus?: boolean; clearOtherTabs?: boolean }): Promise<void> {
    const host = this.#h;
    this.#q = this.#q.catch(() => undefined).then(async () => {
      await host.noSave(async () => {
        const { workspace } = host.app;
        const firstGroup = findFirstMainTabGroup(host);
        const homeLeaves = getMainRootLeaves(host).filter(
          (l) => l.view?.getViewType() === VIEW_TYPE_HOME || l.getViewState()?.type === VIEW_TYPE_HOME,
        );

        let homeLeaf: WorkspaceLeaf | null = null;
        for (const candidate of homeLeaves) {
          const sameFirst = !firstGroup || (candidate as unknown as { parent?: unknown }).parent === firstGroup;
          if (!homeLeaf && sameFirst) homeLeaf = candidate;
          else candidate.detach();
        }

        if (options?.clearOtherTabs) {
          for (const l of getMainRootLeaves(host)) {
            if (l !== homeLeaf && !l.getViewState()?.pinned) l.detach();
          }
        }

        const wsAny = workspace as unknown as {
          createLeafInParent?: (parent: unknown, index: number) => WorkspaceLeaf;
        };
        if (
          homeLeaf &&
          firstGroup &&
          Array.isArray(firstGroup.children) &&
          firstGroup.children.indexOf(homeLeaf) > 0 &&
          typeof wsAny.createLeafInParent === "function"
        ) {
          homeLeaf.detach();
          homeLeaf = null;
        }

        if (!homeLeaf) {
          const remaining = getMainRootLeaves(host);
          if (
            remaining.length === 1 &&
            (remaining[0].view?.getViewType() === "empty" || remaining[0].getViewState()?.type === "empty")
          ) {
            homeLeaf = remaining[0];
          } else if (firstGroup && typeof wsAny.createLeafInParent === "function") {
            try {
              homeLeaf = wsAny.createLeafInParent(firstGroup, 0);
            } catch {
              homeLeaf = workspace.getLeaf("tab");
            }
          } else {
            homeLeaf = workspace.getLeaf("tab");
          }
          await homeLeaf.setViewState({
            type: VIEW_TYPE_HOME,
            active: Boolean(options?.focus),
            pinned: true,
          });
        }

        homeLeaf.setPinned(true);
        if (options?.focus) {
          await workspace.revealLeaf(homeLeaf);
          workspace.setActiveLeaf(homeLeaf, { focus: true });
        }
      });
    });
    return this.#q;
  }

  async open(options?: { focus?: boolean }): Promise<void> {
    await this.pin({ focus: options?.focus ?? true, clearOtherTabs: false });
    for (const leaf of getMainRootLeaves(this.#h)) {
      if (leaf.view instanceof XpkmHomeView) {
        leaf.view.scheduleRefresh(true);
      }
    }
  }
}
