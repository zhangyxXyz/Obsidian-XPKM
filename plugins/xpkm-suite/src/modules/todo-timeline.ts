import { RangeSetBuilder, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import {
  ItemView,
  MarkdownRenderChild,
  Modal,
  TFile,
  WorkspaceLeaf,
  editorInfoField,
  editorLivePreviewField,
  setIcon,
  type ViewStateResult,
} from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import {
  TIMELINE_TABS,
  VIEW_TYPE_TIMELINE_PAGE,
  VIEW_TYPE_TODO,
  isTodoFilterTab,
  type TimelineSplitPeriod,
  type TimelineTrack,
  type TodoFilterTab,
  type XpkmModule,
} from "../types.ts";
import {
  buildDailySummaryDraftLines,
  buildWeeklyReportDraft,
  computeDiaryDailyPath,
  computeDiaryRootDir,
  isDiaryDailyFilePath,
  type MemoEntry,
  type ParsedStandaloneTimestamp,
  type SummaryBlock,
  type TimelineDaySection,
  type TimelineDocument,
  type TimelineEntryGroup,
  type TodoTask,
} from "../services/timeline-store.ts";
import {
  formatDateISO,
  formatThinoTimestamp,
  formatTimelinePeriodFolder,
  formatTimelinePeriodLabel,
  getISOWeekInfo,
  normalizeVaultPath,
  stripObsidianNoise,
} from "../utils/markdown.ts";
import {
  CODE_CONTEXT_SELECTOR,
  computeNextSelectedTags,
  isInsideCodeContext,
  literalTimelineField,
  matchesSelectedTags,
  offsetToEditorPos,
  paginateItems,
  resolveAnnualTimelineMetrics,
  resolveTagPaletteClass,
} from "../utils/module-logic.ts";
import {
  ThinoComposerModal,
  renderThinoComposer,
  runTimelineArchiveAction,
  type ThinoComposerHandle,
} from "../utils/thino-composer.ts";
import { clockPrefix } from "../utils/composer-entry.ts";
import {
  bindDeferredViewRefresh,
  div,
  el,
  getConfiguredTracks,
  getTrackFilePath,
  getTrackPaths,
  halt,
  isTrackCompletelyBlocked,
  mkBtn,
  mkIconBtn,
  mkSvg,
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

function formatGroupTwoLineTimestamp(
  day: TimelineDaySection,
  entry: TimelineEntryGroup,
  tasks: TodoTask[],
): [string, string] {
  const daySlash = day.date.replace(/-/g, "/");
  if (entry.timePart) {
    return [daySlash, entry.timePart];
  }
  const rawTs = entry.timestamp ?? tasks.find((t) => Boolean(t.timestamp))?.timestamp;
  if (rawTs) {
    const parts = rawTs.trim().split(/\s+/);
    return [daySlash, parts[1] ?? ""];
  }
  if (day.entryTime) {
    return [daySlash, day.entryTime];
  }
  const sortMs = entry.sortTimestampMs || (tasks.find((t) => (t.sortTimestampMs ?? 0) > 0)?.sortTimestampMs ?? 0);
  if (sortMs > 0) {
    const fmt = formatThinoTimestamp(new Date(sortMs));
    const parts = fmt.split(/\s+/);
    return [daySlash, parts[1] ?? ""];
  }
  return [daySlash, ""];
}

function renderMultiSelectTagBar(
  parent: HTMLElement,
  cls: string,
  allTags: readonly string[],
  selectedTags: readonly string[],
  matchAll: boolean,
  onUpdate: (nextTags: string[], nextMatchAll: boolean) => void,
): void {
  if (allTags.length === 0) return;
  const tagRow = div(parent, cls);
  const touch = tagRow.ownerDocument.body.classList.contains("is-mobile");
  const allBtn = mkBtn(
    tagRow,
    `xpkm-tag-chip ${selectedTags.length === 0 ? "is-active" : ""}`.trim(),
    "全部标签",
    () => onUpdate([], matchAll),
    "清除所有标签筛选",
  );
  allBtn.setAttr("type", "button");

  for (const tag of allTags) {
    const isSelected = selectedTags.includes(tag);
    const palCls = resolveTagPaletteClass(tag);
    const chip = el(
      tagRow,
      "button",
      `xpkm-tag-chip ${palCls} ${isSelected ? "is-active" : ""}`.trim(),
      undefined,
      { type: "button" },
    );
    span(chip, "xpkm-tag-chip-lbl", formatTagDisplayLabel(tag));
    if (isSelected) {
      const xSpan = span(chip, "xpkm-tag-chip-x", "×");
      setTip(xSpan, `取消选中 ${tag}`);
      on(xSpan, "mousedown", halt);
      on(xSpan, "click", (ev: MouseEvent) => {
        halt(ev, true);
        onUpdate(
          selectedTags.filter((t) => t !== tag),
          matchAll,
        );
      });
    }
    setTip(
      chip,
      touch ? "点按标签可多选，再次点按取消" : isSelected
        ? "单击仅保留此标签（若仅选中此项则取消），Ctrl+单击取消此项"
        : "单击切换至此标签，Ctrl+单击追加多选",
    );
    on(chip, "mousedown", halt);
    on(chip, "click", (ev: MouseEvent) => {
      halt(ev);
      const isMulti = touch || (ev as PointerEvent).pointerType === "touch" || ev.ctrlKey || ev.metaKey;
      onUpdate(computeNextSelectedTags(selectedTags, tag, isMulti), matchAll);
    });
  }

  if (selectedTags.length >= 2) {
    const modeBtn = mkBtn(
      tagRow,
      "xpkm-tag-chip xpkm-tag-match-mode",
      matchAll ? "匹配：同时包含" : "匹配：满足任一",
      () => onUpdate([...selectedTags], !matchAll),
      matchAll ? "当前要求同时包含全部已选标签，点击切换为满足任一标签" : "当前匹配包含任一已选标签的记录，点击切换为同时包含",
    );
    modeBtn.setAttr("type", "button");
  }
}

function formatTagDisplayLabel(tag: string): string {
  const low = tag.toLowerCase();
  if (low === "#todo") return "#todo 📥";
  if (low === "#memo") return "#memo 💡";
  if (tag === "#工作日志") return "#工作日志 📓";
  return tag;
}

function describeSplitPeriodMode(period: TimelineSplitPeriod): string {
  switch (period) {
    case "quarter":
      return "按季度分子目录";
    case "year":
      return "按年分子目录";
    case "flat":
      return "平铺单日文件";
    default:
      return "按月分子目录";
  }
}

class DiaryCreateConfirmModal extends Modal {
  static #active: DiaryCreateConfirmModal | null = null;
  #h: XpkmSuiteHost;
  #dateISO: string;
  #trackId: string;
  #u: (() => void) | null = null;

  constructor(host: XpkmSuiteHost, dateISO: string, initialTrackId: string) {
    super(host.app);
    this.#h = host;
    this.#dateISO = dateISO;
    this.#trackId = initialTrackId;
  }

  #collectTemplateChoices(preferred: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const push = (raw?: string) => {
      const clean = normalizeVaultPath(raw ?? "").replace(/^\/+|\/+$/g, "").trim();
      if (!clean) return;
      const md = /\.md$/i.test(clean) ? clean : `${clean}.md`;
      if (this.#h.blk(md) || seen.has(md.toLowerCase())) return;
      seen.add(md.toLowerCase());
      out.push(md);
    };
    push(preferred);
    push("@templates/diary.md");
    for (const f of this.#h.app.vault.getMarkdownFiles?.() ?? []) {
      const p = normalizeVaultPath(f.path);
      if (/^(?:@templates|@template|setup\/obsidian\/templates|templates)\//i.test(p)) {
        push(p);
      }
    }
    return out;
  }

  onOpen(): void {
    if (DiaryCreateConfirmModal.#active && DiaryCreateConfirmModal.#active !== this) {
      DiaryCreateConfirmModal.#active.close();
    }
    DiaryCreateConfirmModal.#active = this;
    const host = this.#h;
    const tracks = getConfiguredTracks(host).filter((t) => !isTrackCompletelyBlocked(host, t));
    if (tracks.length === 0) {
      this.close();
      return;
    }
    let curTrack = tracks.find((t) => t.id === this.#trackId) ?? tracks[0];
    const resolveDefaultTpl = (tr: typeof curTrack): string => {
      const raw = normalizeVaultPath(tr.templatePath || host.s.diaryTemplatePath || "@templates/diary.md")
        .replace(/^\/+|\/+$/g, "")
        .trim();
      return raw ? (/\.md$/i.test(raw) ? raw : `${raw}.md`) : "@templates/diary.md";
    };
    let selectedTpl = resolveDefaultTpl(curTrack);

    this.#u = host.cfg.onChange(() => {
      if (isTrackCompletelyBlocked(host, curTrack)) this.close();
    });

    const contentEl = openGuardedModal(
      this,
      `📝 确认创建日记 · ${this.#dateISO}`,
      "确认后将按选定轨道与模板生成单日日记文件，按 Esc 取消不产生任何文件。",
    );
    contentEl.addClass("xpkm-diary-confirm-modal");

    const form = div(contentEl, "xpkm-diary-confirm-form");

    // 1. Track selector pills
    const trRow = div(form, "xpkm-diary-confirm-row");
    span(trRow, "xpkm-diary-confirm-lbl", "所属轨道");
    const trChips = div(trRow, "xpkm-paste-subchips");

    // 2. Template dropdown
    const tplRow = div(form, "xpkm-diary-confirm-row");
    span(tplRow, "xpkm-diary-confirm-lbl", "日记模板");
    const tplSel = el(tplRow, "select", "dropdown xpkm-diary-confirm-select");

    // 3. Target path preview box
    const previewBox = div(form, "xpkm-paste-preview xpkm-diary-confirm-preview");
    const pathLine = div(previewBox, "xpkm-paste-preview-line is-code");
    const tplLine = div(previewBox, "xpkm-paste-preview-line");

    const actions = div(contentEl, "xpkm-modal-actions");
    const cancelBtn = mkBtn(actions, "", "取消", () => this.close());
    cancelBtn.setAttr("type", "button");

    let busy = false;
    const doConfirm = async () => {
      if (busy) return;
      busy = true;
      okBtn.disabled = true;
      const chosenTrack = curTrack;
      const chosenTpl = selectedTpl;
      const targetDate = this.#dateISO;
      const tPath = getTrackFilePath(host, chosenTrack.id);
      // Close the modal IMMEDIATELY so it never lingers on screen during async weather/template execution!
      this.close();

      const existing = host.tl.findDiaryFileForDate(tPath, targetDate);
      if (existing) {
        await host.go(normalizeVaultPath(existing.path));
        return;
      }
      const res = await host.tl.openOrCreateDiaryForDate(tPath, targetDate, {
        templatePath: chosenTpl,
        trackLabel: chosenTrack.label,
        evaluateTemplate:
          host.s.templateEngineEnabled !== false
            ? (raw, c) =>
                host.tpl.evaluateTemplate(raw, {
                  ...c,
                  templatesFolder: host.s.templatesFolder,
                  userScriptsFolder: host.s.templateUserScriptsFolder,
                  bannerFolders: host.s.bannerFolders,
                  ui: host.tplUi(),
                })
            : undefined,
      });
      if (!res) return;
      if (res.created) {
        toast(`📝 已按日记模板创建：${res.filePath}`);
        host.emit("timeline");
      }
      await host.go(res.filePath);
      if (res.created && typeof res.cursorOffset === "number") {
        const activeLeaf = (host.app.workspace as unknown as { activeLeaf?: WorkspaceLeaf | null }).activeLeaf;
        const editor = (activeLeaf?.view as unknown as {
          file?: { path?: string };
          getMode?: () => string;
          editor?: { getValue: () => string; setCursor: (pos: { line: number; ch: number }) => void; focus?: () => void };
        })?.editor;
        const viewAny = activeLeaf?.view as unknown as { file?: { path?: string }; getMode?: () => string };
        if (editor && viewAny?.file?.path === res.filePath && viewAny?.getMode?.() === "source") {
          editor.setCursor(offsetToEditorPos(editor.getValue(), res.cursorOffset));
          editor.focus?.();
        }
      }
    };
    const okBtn = mkBtn(actions, "mod-cta", "创建并打开", () => void doConfirm());
    okBtn.setAttr("type", "button");

    const syncUi = () => {
      trChips.empty();
      for (const t of tracks) {
        const chip = mkBtn(
          trChips,
          `xpkm-paste-chip ${t.id === curTrack.id ? "is-active" : ""}`.trim(),
          t.label,
          () => {
            curTrack = t;
            selectedTpl = resolveDefaultTpl(curTrack);
            syncUi();
          },
        );
        chip.setAttr("type", "button");
      }

      const choices = this.#collectTemplateChoices(selectedTpl);
      tplSel.empty();
      for (const c of choices) {
        const opt = el(tplSel, "option", undefined, c, { value: c });
        if (c === selectedTpl) opt.selected = true;
      }

      const tPath = getTrackFilePath(host, curTrack.id);
      const existing = host.tl.findDiaryFileForDate(tPath, this.#dateISO);
      if (existing) {
        const ep = normalizeVaultPath(existing.path);
        pathLine.setText(`已存在文件：${ep}`);
        tplLine.setText("该轨道当日日记已存在，确认后将直接打开原文件。");
        tplSel.disabled = true;
        okBtn.setText("直接打开已有日记");
      } else {
        const period = host.s.timelineSplitPeriod || "month";
        const dstPath = computeDiaryDailyPath(tPath, this.#dateISO, period);
        const tplExists = Boolean(host.app.vault.getAbstractFileByPath(selectedTpl));
        pathLine.setText(`即将创建：${dstPath}`);
        tplLine.setText(
          tplExists ? `使用模板：${selectedTpl}` : `模板 ${selectedTpl} 未找到，将使用内置标准日记骨架`,
        );
        tplSel.disabled = false;
        okBtn.setText("创建并打开");
      }
    };

    on(tplSel, "change", () => {
      selectedTpl = tplSel.value;
      syncUi();
    });
    on(contentEl, "keydown", (ev: KeyboardEvent) => {
      if (ev.key === "Enter" && !ev.isComposing && document.activeElement !== cancelBtn && document.activeElement !== tplSel) {
        halt(ev, true);
        void doConfirm();
      }
    });

    syncUi();
    setTimeout(() => okBtn.focus(), 20);
  }

  onClose(): void {
    if (DiaryCreateConfirmModal.#active === this) {
      DiaryCreateConfirmModal.#active = null;
    }
    this.#u?.();
    this.#u = null;
    this.contentEl.empty();
  }
}

class TimelineTaskEditModal extends Modal {
  #h: XpkmSuiteHost;
  #task: TodoTask;
  #u: (() => void) | null = null;

  constructor(host: XpkmSuiteHost, task: TodoTask) {
    super(host.app);
    this.#h = host;
    this.#task = task;
  }

  onOpen(): void {
    this.#u = this.#h.cfg.onChange(() => {
      if (this.#h.blk(this.#task.filePath)) this.close();
    });
    const contentEl = openGuardedModal(this, "✎ 编辑任务内容");
    const input = el(contentEl, "input", "xpkm-input-full", undefined, { type: "text" });
    input.value = this.#task.cleanText;
    const actions = div(contentEl, "xpkm-modal-actions");
    mkBtn(actions, "", "取消", () => this.close());
    const doSave = async () => {
      const next = input.value.trim();
      if (!next || this.#h.blk(this.#task.filePath)) return;
      saveBtn.disabled = true;
      const ok = await this.#h.tl.editTaskText(this.#task.locator, next);
      this.#h.emit("timeline");
      if (ok) toast("✅ 任务已更新");
      this.close();
    };
    const saveBtn = mkBtn(actions, "mod-cta", "保存", doSave);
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
    this.#u?.();
    this.#u = null;
  }
}

const summaryTemplate = [
  "**今日完成 (0)**：暂无记录",
  "**进行中 (0)**：无",
  "**今日速记 (0)**：待整理 0 条",
  "**核心推进 / 卡点**：",
  "**明日计划 (0)**：待补充",
];

// Old summaries may contain hand-edited plans, prose and code samples.
// Refresh generated memo counts only, plus untouched placeholders on request.
function refreshSummaryLines(lines: string[], generated: string[], fillPlaceholders = false): string[] {
  const memoStats = /^\*\*今日速记 \(\d+\)\*\*：待整理 \d+ 条$/;
  const newStats = generated.find(line => memoStats.test(line));
  let fence = "";
  return lines.map(line => {
    const marker = line.trim().match(/^(`{3,}|~{3,})/)?.[0];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = "";
      return line;
    }
    if (fence) return line;
    if (newStats && memoStats.test(line)) return newStats;
    if (fillPlaceholders && summaryTemplate.includes(line)) {
      const prefix = line.split(" (")[0];
      return generated.find(candidate => candidate.startsWith(prefix)) ?? line;
    }
    return line;
  });
}

class DailySummaryEditModal extends Modal {
  #h: XpkmSuiteHost;
  #tp: string;
  #dt: string;
  #doc: TimelineDocument | null;
  #u: (() => void) | null = null;

  constructor(host: XpkmSuiteHost, trackPath: string, dateISO: string, doc: TimelineDocument | null) {
    super(host.app);
    this.#h = host;
    this.#tp = trackPath;
    this.#dt = dateISO;
    this.#doc = doc;
  }

  onOpen(): void {
    this.#u = this.#h.cfg.onChange(() => {
      if (this.#h.blk(this.#tp)) this.close();
    });
    const contentEl = openGuardedModal(this, `✨ 每日总结 · ${this.#dt}`);
    const existing = this.#doc?.days.find((d) => d.date === this.#dt)?.summaries[0];
    const generated = this.#doc ? buildDailySummaryDraftLines(this.#doc, this.#dt) : summaryTemplate;
    const draftLines = existing ? refreshSummaryLines(existing.bodyLines, generated) : generated;
    const area = el(contentEl, "textarea", "xpkm-textarea", undefined, { rows: "8" });
    area.value = draftLines.join("\n");

    const hint = div(
      contentEl,
      "xpkm-modal-hint",
      `保存后将自动写入当日日记文件末尾（> [!summary] 每日总结 · ${this.#dt}），不影响文件中其他自由日记内容。`,
    );
    hint.style.fontSize = "12px";
    hint.style.opacity = "0.75";
    hint.style.marginTop = "6px";

    const actions = div(contentEl, "xpkm-modal-actions");
    mkBtn(actions, "", "↻ 补全任务与速记统计", () => {
      const lines = area.value.trim() ? refreshSummaryLines(area.value.split(/\r?\n/), generated, true) : generated;
      area.value = lines.join("\n");
    }, "只填充模板空项和标准速记统计，保留手写内容。清空编辑框后可重新生成完整草稿。");
    mkBtn(actions, "", "取消", () => this.close());
    const expectedExisting = existing?.bodyLines.join("\n");
    mkBtn(actions, "mod-cta", "保存至当日日记末尾", async () => {
      if (this.#h.blk(this.#tp)) return this.close();
      const ok = await this.#h.tl.upsertDailySummary(
        this.#tp,
        this.#dt,
        area.value.split(/\r?\n/),
        expectedExisting,
      );
      if (ok) {
        toast(`✅ 已写入 ${this.#dt} 每日总结`);
        this.#h.emit("timeline");
      }
      this.close();
    });
  }

  onClose(): void {
    this.#u?.();
    this.#u = null;
  }
}

let lastCalendarDblTriggerTs = 0;
let lastCalendarCellClick: {
  date: string;
  track: string;
  ts: number;
  prevDate: string | null;
  prevWeek: string | null;
} = { date: "", track: "", ts: 0, prevDate: null, prevWeek: null };

function renderCalendarGrid(
  host: XpkmSuiteHost,
  container: HTMLElement,
  doc: TimelineDocument | null,
  viewYear: number,
  viewMonth: number,
  todayISO: string,
  selectedDate: string | null,
  selectedWeek: string | null,
  trackPath: string,
  rerender: () => void,
): void {
  const dayMap = new Map<
    string,
    {
      hasTodo: boolean;
      hasDoing: boolean;
      allDone: boolean;
      memoCount: number;
      pendingCount: number;
      hasSummary: boolean;
      headingLine?: number;
      sourcePath?: string;
    }
  >();
  if (doc) {
    for (const d of doc.days) {
      const activeTasks = d.allTasks.filter((t) => t.status !== "cancelled");
      dayMap.set(d.date, {
        hasTodo: activeTasks.some((t) => t.status === "todo"),
        hasDoing: activeTasks.some((t) => t.status === "doing"),
        allDone: activeTasks.length > 0 && activeTasks.every((t) => t.status === "done"),
        memoCount: d.memos.length,
        pendingCount: d.memos.filter((m) => m.pending).length,
        hasSummary: d.summaries.length > 0,
        headingLine: d.headingLine,
        sourcePath: d.sourceFilePath ?? doc.filePath,
      });
    }
  }

  const grid = div(container, "xpkm-cal-grid");
  ["周", "一", "二", "三", "四", "五", "六", "日"].forEach((w, idx) =>
    div(
      grid,
      `xpkm-cal-head-cell ${idx === 0 ? "is-week-head" : idx >= 6 ? "is-weekend" : ""}`.trim(),
      w,
    ),
  );

  const [ty, tm, td] = todayISO.split("-").map(Number);
  const currentWeekCode =
    ty && tm && td ? getISOWeekInfo(new Date(ty, tm - 1, td)).code : "";
  const firstOfMonth = new Date(viewYear, viewMonth, 1);
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const startDate = new Date(viewYear, viewMonth, 1 - startOffset);

  for (let weekRow = 0; weekRow < 6; weekRow++) {
    const rowMonday = new Date(startDate);
    rowMonday.setDate(startDate.getDate() + weekRow * 7);
    if (weekRow === 5 && rowMonday.getMonth() !== viewMonth) break;

    const { year: isoYear, week: isoWeek, code: weekCode } = getISOWeekInfo(rowMonday);

    mkBtn(
      grid,
      `xpkm-cal-week-cell ${weekCode === currentWeekCode ? "is-current-week" : ""} ${
        selectedWeek === weekCode ? "is-selected" : ""
      }`.trim(),
      `W${isoWeek}`,
      () => {
        host.st.update({
          todoSelectedWeek: selectedWeek === weekCode ? null : weekCode,
          todoSelectedDate: null,
        });
        if (doc) {
          new WeeklyReportModal(host, trackPath, weekCode, buildWeeklyReportDraft(doc, isoYear, isoWeek), (md) => {
            void host.tl.upsertDailySummary(trackPath, todayISO, md.split(/\r?\n/)).then(() => {
              toast("✅ 周报草稿已写入今日总结");
              host.emit("timeline");
            });
          }).open();
        }
        rerender();
      },
      `查看 ${weekCode} 周汇总并生成周报`,
    );

    for (let col = 0; col < 7; col++) {
      const cellDate = new Date(rowMonday);
      cellDate.setDate(rowMonday.getDate() + col);
      const dateISO = formatDateISO(cellDate);
      const isToday = dateISO === todayISO;
      const info = dayMap.get(dateISO);

      const cell = el(
        grid,
        "button",
        [
          "xpkm-cal-day",
          cellDate.getMonth() === viewMonth ? "" : "is-outside",
          col >= 5 ? "is-weekend" : "",
          isToday ? "is-today" : "",
          dateISO === selectedDate ? "is-selected" : "",
        ]
          .filter(Boolean)
          .join(" "),
        undefined,
        { "aria-label": dateISO, ...(isToday ? { "aria-current": "date" } : {}) },
      );
      span(cell, "xpkm-cal-day-num", String(cellDate.getDate()));
      const dots = div(cell, "xpkm-cal-dots");
      if (info?.hasTodo) setTip(span(dots, "xpkm-dot is-todo"), "有待办任务");
      if (info?.hasDoing) setTip(span(dots, "xpkm-dot is-doing"), "有进行中任务");
      if (info?.allDone) setTip(span(dots, "xpkm-dot is-done"), "当日任务已全部完成");
      const memoText = info?.memoCount ? `速记 ${info.memoCount} 条，待整理 ${info.pendingCount} 条` : "";
      if (memoText) setTip(span(dots, "xpkm-dot is-memo"), memoText);
      if (info?.hasSummary) setTip(span(dots, "xpkm-dot is-summary"), "有每日总结 ✨");

      const label = memoText ? `${dateISO} · ${memoText}` : dateISO;
      cell.setAttr("aria-label", label);
      setTip(cell, `${label}（单击筛选当日记录，双击打开或按模板创建当日日记）`);

      const openOrCreateDiary = async () => {
        const existing = host.tl.findDiaryFileForDate(trackPath, dateISO);
        if (existing) {
          await host.go(normalizeVaultPath(existing.path));
          return;
        }
        const trCfg = getConfiguredTracks(host).find((t) => getTrackFilePath(host, t.id) === trackPath);
        if (host.s.confirmBeforeDiaryCreate !== false) {
          new DiaryCreateConfirmModal(host, dateISO, trCfg?.id ?? "").open();
          return;
        }
        const res = await host.tl.openOrCreateDiaryForDate(trackPath, dateISO, {
          templatePath: trCfg?.templatePath || host.s.diaryTemplatePath,
          trackLabel: trCfg?.label,
          evaluateTemplate:
            host.s.templateEngineEnabled !== false
              ? (raw, c) =>
                  host.tpl.evaluateTemplate(raw, {
                    ...c,
                    templatesFolder: host.s.templatesFolder,
                    userScriptsFolder: host.s.templateUserScriptsFolder,
                    bannerFolders: host.s.bannerFolders,
                    ui: host.tplUi(),
                  })
              : undefined,
        });
        if (!res) return;
        if (res.created) {
          toast(`📝 已按日记模板创建：${res.filePath}`);
          host.emit("timeline");
        }
        await host.go(res.filePath);
      };

      const triggerDblOnce = () => {
        const nowMs = Date.now();
        if (nowMs - lastCalendarDblTriggerTs < 500) return;
        lastCalendarDblTriggerTs = nowMs;
        const restoreDate = lastCalendarCellClick.prevDate;
        const restoreWeek = lastCalendarCellClick.prevWeek;
        lastCalendarCellClick = { date: "", track: "", ts: 0, prevDate: null, prevWeek: null };
        host.st.update({ todoSelectedDate: restoreDate, todoSelectedWeek: restoreWeek });
        rerender();
        void openOrCreateDiary();
      };

      on(cell, "click", () => {
        const nowMs = Date.now();
        const isDbl =
          lastCalendarCellClick.date === dateISO &&
          lastCalendarCellClick.track === trackPath &&
          nowMs - lastCalendarCellClick.ts < 380;
        if (isDbl) {
          triggerDblOnce();
          return;
        }
        lastCalendarCellClick = {
          date: dateISO,
          track: trackPath,
          ts: nowMs,
          prevDate: selectedDate,
          prevWeek: selectedWeek,
        };
        const nextSel = selectedDate === dateISO ? null : dateISO;
        host.st.update({ todoSelectedDate: nextSel, todoSelectedWeek: null });
        rerender();
      });

      on(cell, "dblclick", (ev: MouseEvent) => {
        halt(ev, true);
        triggerDblOnce();
      });
    }
  }
}

function render14DayTrendChart(container: HTMLElement, doc: TimelineDocument | null): void {
  const doneByDate = new Map<string, number>();
  if (doc) {
    for (const t of doc.allRootTasks) {
      if (t.status === "done") {
        const dt = t.completedDate ?? t.date;
        doneByDate.set(dt, (doneByDate.get(dt) ?? 0) + 1);
      }
    }
  }
  const days: { dateISO: string; shortLabel: string; count: number }[] = [];
  const now = new Date();
  for (let offset = 13; offset >= 0; offset--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const iso = formatDateISO(d);
    days.push({ dateISO: iso, shortLabel: `${d.getDate()}`, count: doneByDate.get(iso) ?? 0 });
  }
  const maxCount = Math.max(1, ...days.map((d) => d.count));

  const chartCard = div(container, "xpkm-trend-card");
  const head = div(chartCard, "xpkm-trend-head");
  span(head, "", "近 14 天完成趋势");
  span(head, "xpkm-tabular", `合计 ${days.reduce((s, d) => s + d.count, 0)} 项`);

  const barsWrap = div(chartCard, "xpkm-trend-bars");
  for (const d of days) {
    const col = div(barsWrap, `xpkm-trend-col ${d.count > 0 ? "has-value" : ""}`.trim());
    setTip(col, `${d.dateISO}：完成 ${d.count} 项`);
    const bar = div(div(col, "xpkm-trend-bar-slot"), "xpkm-trend-bar");
    const pct = d.count === 0 ? 4 : Math.max(12, Math.round((d.count / maxCount) * 100));
    bar.style.setProperty("--bar", `${pct}%`);
    span(col, "xpkm-trend-lbl", d.shortLabel);
  }
}

function formatMemoCount(entries: readonly MemoEntry[]): string {
  return `速记 ${entries.length} 条 · 待整理 ${entries.filter((m) => m.pending).length} 条`;
}

function filterMemos(
  day: TimelineDaySection,
  tab: TodoFilterTab,
  tags: readonly string[],
  matchAll: boolean,
  query = "",
): MemoEntry[] {
  if (tab !== "all" && tab !== "memo") return [];
  return day.memos.filter((memo) =>
    matchesSelectedTags(memo.tags, tags, matchAll) &&
    (!query || [memo.sourceFilePath, memo.timestamp ?? "", ...memo.tags, ...memo.bodyLines]
      .some((value) => value.toLowerCase().includes(query))),
  );
}

export function renderMemoCard(
  parent: HTMLElement,
  memo: MemoEntry,
  host: XpkmSuiteHost,
  compact: boolean,
  showDate = false,
): void {
  const openMemo = () => void host.go(memo.sourceFilePath, memo.lineNumber);
  const card = div(parent, `xpkm-memo-card${compact ? " is-compact" : ""}`);
  const header = div(card, "xpkm-memo-head");
  setIcon(span(header, "xpkm-memo-icon"), "lightbulb");
  const label = showDate ? memo.date : "速记";
  span(header, "xpkm-memo-label", compact && memo.timePart ? `${label} · ${memo.timePart}` : label);
  for (const tag of memo.tags) {
    if (tag.toLowerCase() === "#memo" || tag === "#已转待办" || tag === "#待整理") continue;
    span(header, `xpkm-dtl-cpill ${resolveTagPaletteClass(tag)}`, tag);
  }
  const body = div(card, "xpkm-memo-body");
  for (const line of memo.bodyLines) {
    const text = stripObsidianNoise(line);
    if (!text) continue;
    const bullet = /^[-*+]\s+/.test(text);
    const row = div(body, bullet ? "xpkm-memo-line is-bullet" : "xpkm-memo-line");
    renderInlineCodeText(row, text.replace(/^[-*+]\s+/, ""));
  }
  setTip(body, `打开 ${memo.sourceFilePath}（第 ${memo.lineNumber + 1} 行）`);
  on(body, "click", openMemo);
  const actions = div(card, "xpkm-memo-actions");
  let busy = false;
  const update = async (action: "flag" | "unflag" | "todo") => {
    if (busy) return;
    busy = true;
    const controls = qsa<HTMLButtonElement>(actions, "button");
    controls.forEach((button) => button.disabled = true);
    try {
      await host.cfg.whenIdle();
      if (host.fc() || host.blk(memo.sourceFilePath)) {
        toast("当前速记受隐私策略保护");
        return;
      }
      const changed = await host.tl.updateMemo(memo, action);
      if (!changed) {
        toast("未修改速记，请查看最新原文");
      } else if (action === "todo") {
        toast("已添加待办并保留原速记");
      }
      host.emit("timeline");
    } catch {
      toast("速记更新失败，请查看原文");
    } finally {
      busy = false;
      controls.forEach((button) => button.disabled = false);
    }
  };
  const flag = mkBtn(
    actions,
    `xpkm-micro-btn xpkm-memo-flag${memo.pending ? " is-pending" : ""}`,
    memo.pending ? "待整理" : "标记待整理",
    () => update(memo.pending ? "unflag" : "flag"),
    memo.pending ? "取消待整理" : "给这条速记添加 #待整理",
  );
  flag.setAttr("aria-pressed", String(memo.pending));
  if (memo.tags.includes("#已转待办")) {
    span(actions, "xpkm-memo-converted", "已转待办");
  } else {
    mkBtn(actions, "xpkm-micro-btn", "转为待办", () => update("todo"), "创建待办并保留原速记");
  }
  mkIconBtn(actions, "xpkm-micro-btn xpkm-memo-source", "arrow-up-right", "查看速记原文", openMemo);
}

function renderSummaryFeedItem(
  container: HTMLElement,
  summary: SummaryBlock,
  targetFile: string,
  host: XpkmSuiteHost,
): void {
  const box = div(container, "xpkm-summary-card is-compact is-clickable");
  setTip(box, `点击打开源文件 ${targetFile} (第 ${summary.startLine + 1} 行)`);
  on(box, "click", () => {
    void host.go(targetFile, summary.startLine);
  });
  div(box, "xpkm-summary-title", `✨ ${summary.title}`);
  for (const l of summary.bodyLines.filter((x) => x.trim().length > 0)) {
    renderInlineCodeText(
      div(box, "xpkm-summary-line"),
      stripObsidianNoise(l).replace(/^\s*[-*+]\s+/, ""),
    );
  }
}

function resolveDayConcreteSource(
  host: XpkmSuiteHost,
  trackPath: string,
  day: TimelineDaySection,
  fallbackFile: string,
): { filePath: string; line?: number } {
  const diaryFile = host.tl.findDiaryFileForDate(trackPath, day.date);
  if (diaryFile) {
    return { filePath: normalizeVaultPath(diaryFile.path) };
  }
  if (day.rootTasks.length > 0) {
    return { filePath: day.rootTasks[0].filePath, line: day.rootTasks[0].lineNumber };
  }
  return { filePath: day.sourceFilePath ?? fallbackFile, line: day.headingLine };
}

function renderFilteredFeed(
  host: XpkmSuiteHost,
  container: HTMLElement,
  doc: TimelineDocument | null,
  activeTrack: TimelineTrack,
  trackPath: string,
  tab: TodoFilterTab,
  selectedDate: string | null,
  selectedWeek: string | null,
  selectedTags: readonly string[],
  matchAllTags: boolean,
  pageState: { page: number; onPageChange: (nextPage: number) => void },
): void {
  if (!doc || doc.days.length === 0) {
    div(container, "xpkm-empty-card", "暂无时间轴记录，在上方输入框添加第一条待办或速记");
    return;
  }

  const filteredDays = doc.days.filter((d) => {
    if (selectedDate) return d.date === selectedDate;
    if (selectedWeek) {
      const [y, m, dayNum] = d.date.split("-").map(Number);
      return Boolean(y && m && dayNum && getISOWeekInfo(new Date(y, m - 1, dayNum)).code === selectedWeek);
    }
    return true;
  });

  interface EligibleDayEntry {
    day: TimelineDocument["days"][number];
    dayFile: string;
    dayLine?: number;
    matchingTasks: TodoTask[];
    memos: MemoEntry[];
    showSummariesToo: boolean;
  }

  const eligible: EligibleDayEntry[] = [];
  for (const day of filteredDays) {
    const src = resolveDayConcreteSource(host, trackPath, day, doc.filePath);
    const memos = filterMemos(day, tab, selectedTags, matchAllTags);
    const matchingTasks = tab === "memo" || tab === "summary" ? [] : day.rootTasks.filter((t) => {
      if (!matchesSelectedTags(t.tags, selectedTags, matchAllTags)) return false;
      if (tab === "todo" || tab === "doing" || tab === "done") return t.status === tab;
      return t.status !== "cancelled";
    });
    const showSummariesToo = (tab === "summary" || (tab === "all" && selectedTags.length === 0)) && day.summaries.length > 0;
    if (matchingTasks.length > 0 || memos.length > 0 || showSummariesToo) {
      eligible.push({
        day,
        dayFile: src.filePath,
        dayLine: src.line,
        matchingTasks,
        memos,
        showSummariesToo,
      });
    }
  }

  if (eligible.length === 0) {
    const hasFilter = Boolean(selectedDate || selectedWeek || selectedTags.length > 0 || tab !== "all");
    const emptyBox = div(
      container,
      "xpkm-empty-card",
      selectedDate
        ? `日期 ${selectedDate} 暂无匹配的记录`
        : selectedWeek
          ? `${selectedWeek} 暂无匹配的记录`
          : "当前筛选条件下没有匹配的记录",
    );
    if (hasFilter) {
      const resetWrap = div(emptyBox, "");
      resetWrap.style.marginTop = "8px";
      const resetBtn = mkBtn(resetWrap, "xpkm-micro-btn", "清除筛选条件", () => {
        host.st.update({
          todoSelectedDate: null,
          todoSelectedWeek: null,
          todoActiveTags: [],
          todoActiveTag: null,
          todoActiveTab: "all",
        });
        host.emit("timeline");
      });
      resetBtn.setAttr("type", "button");
    }
    return;
  }

  const pageSize = Math.max(3, Math.min(60, host.s.todoFeedPageSize || 7));
  const paged = paginateItems(eligible, pageState.page, pageSize);

  const addDayHead = (
    box: HTMLElement,
    targetFile: string,
    dateISO: string,
    line?: number,
  ) => {
    const headRow = div(box, "xpkm-feed-date-head");
    const btn = mkBtn(
      headRow,
      "xpkm-feed-date-btn",
      "",
      () => void host.go(targetFile, line),
      `打开当日源文件 ${targetFile}`,
    );
    setIcon(span(btn, "xpkm-feed-date-icon"), "calendar-days");
    span(btn, "xpkm-feed-date-label", dateISO);

    const locateBtn = el(headRow, "button", "xpkm-feed-locate-btn", undefined, {
      type: "button",
      "aria-label": `在动态时间轴页定位 ${dateISO}`,
    });
    setIcon(span(locateBtn, "xpkm-feed-locate-icon"), "locate-fixed");
    span(locateBtn, "xpkm-feed-locate-lbl", "时间轴");
    setTip(locateBtn, `在左侧动态时间轴聚合页打开并定位到 ${dateISO}`);
    on(locateBtn, "mousedown", halt);
    on(locateBtn, "click", (ev: MouseEvent) => {
      halt(ev, true);
      void host.tlPage({ track: activeTrack, dateISO, focus: true });
    });
  };

  for (const { day, dayFile, dayLine, matchingTasks, memos, showSummariesToo } of paged.items) {
    const dayBox = div(container, "xpkm-feed-day");
    addDayHead(dayBox, dayFile, day.date, dayLine);

    for (const task of matchingTasks) {
      const item = div(dayBox, `xpkm-feed-task is-${task.status}`);
      const row = div(item, "xpkm-feed-task-row");
      mkTaskCheck(row, task, host);
      const txtEl = renderInlineCodeText(row, task.cleanText, "xpkm-feed-task-text");
      setTip(txtEl, `跳转到源文件 ${task.filePath} (第 ${task.lineNumber + 1} 行)`);
      on(txtEl, "click", () => {
        void host.go(task.filePath, task.lineNumber);
      });
      renderTaskSourceChip(row, task.filePath, task.lineNumber, host);
      if (task.children.length > 0) {
        renderSubtaskHierarchy(el(item, "ul", "xpkm-subtask-tree"), task.children, host);
      }
    }
    for (const memo of memos) renderMemoCard(dayBox, memo, host, true);
    if (showSummariesToo) {
      for (const s of day.summaries) renderSummaryFeedItem(dayBox, s, dayFile, host);
    }
  }

  renderPagerBar(container, {
    page: paged.page,
    totalPages: paged.totalPages,
    totalItems: paged.totalItems,
    unitLabel: "天",
    compact: true,
    onPageChange: pageState.onPageChange,
  });
}

class WeeklyReportModal extends Modal {
  #h: XpkmSuiteHost;
  #tp: string;
  #wt: string;
  #dm: string;
  #cb: (draft: string) => void;
  #u: (() => void) | null = null;

  constructor(
    host: XpkmSuiteHost,
    trackPath: string,
    weekTitle: string,
    draftMarkdown: string,
    onInsertToday: (draft: string) => void,
  ) {
    super(host.app);
    this.#h = host;
    this.#tp = trackPath;
    this.#wt = weekTitle;
    this.#dm = draftMarkdown;
    this.#cb = onInsertToday;
  }

  onOpen(): void {
    let open = true;
    const rawUnsub = this.#h.cfg.onChange(() => {
      void this.#h.cfg.whenIdle().then(() => {
        if (open && this.#h.blk(this.#tp)) this.close();
      });
    });
    this.#u = () => {
      open = false;
      rawUnsub();
    };
    const contentEl = openGuardedModal(this, `📊 ${this.#wt} 周度汇总与周报草稿`);
    const area = el(contentEl, "textarea", "xpkm-textarea", undefined, { rows: "12" });
    area.value = this.#dm;
    const actions = div(contentEl, "xpkm-modal-actions");
    mkBtn(actions, "", "关闭", () => this.close());
    mkBtn(actions, "", "❐ 复制周报 Markdown", async () => {
      if (this.#h.blk(this.#tp)) {
        toast("🔒 当前受保护轨道已禁止复制");
        this.close();
        return;
      }
      await navigator.clipboard.writeText(area.value);
      toast("✅ 已复制周报草稿到剪贴板");
    });
    mkBtn(actions, "mod-cta", "写入今日总结", () => {
      if (this.#h.blk(this.#tp)) return this.close();
      this.#cb(area.value);
      this.close();
    });
  }

  onClose(): void {
    this.#u?.();
    this.#u = null;
  }
}

/**
 * Center-pane high-performance Dynamic Aggregated `todo-timeline` Page (`VIEW_TYPE_TIMELINE_PAGE`).
 */
export class XpkmTimelinePageView extends ItemView {
  #h: XpkmSuiteHost;
  #ur: (() => void) | null = null;
  #closed = false;
  #rs = 0;
  #doc: TimelineDocument | null = null;
  #track: TimelineTrack = "";
  #period = "all";
  #tab: TodoFilterTab = "all";
  #activeTags: string[] = [];
  #tagMatchAll = false;
  #query = "";
  #page = 1;
  #showComposer = false;
  #pendingLocateDate: string | null = null;

  #headerSlot: HTMLElement | null = null;
  #composerSlot: HTMLElement | null = null;
  #filterSlot: HTMLElement | null = null;
  #streamSlot: HTMLElement | null = null;
  #composer: ThinoComposerHandle | null = null;
  #composerTrack: TimelineTrack | null = null;

  constructor(leaf: WorkspaceLeaf, host: XpkmSuiteHost) {
    super(leaf);
    this.#h = host;
    this.navigation = true;
  }

  getViewType(): string {
    return VIEW_TYPE_TIMELINE_PAGE;
  }

  getDisplayText(): string {
    const tracks = getConfiguredTracks(this.#h);
    const activeId = this.#track || resolveEffectiveTrack(this.#h);
    const tr = tracks.find((t) => t.id === activeId);
    return tr ? `动态时间轴 · ${tr.label}` : "动态时间轴";
  }

  getIcon(): string {
    return "calendar-range";
  }

  getState(): Record<string, unknown> {
    return {
      track: this.#track || resolveEffectiveTrack(this.#h),
      period: this.#period,
      tab: this.#tab,
      page: this.#page,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    if (state && typeof state === "object") {
      const s = state as Record<string, unknown>;
      if (typeof s.track === "string" && s.track.trim()) this.#track = s.track.trim();
      if (typeof s.period === "string" && s.period.trim()) this.#period = s.period.trim();
      if (isTodoFilterTab(s.tab)) this.#tab = s.tab;
      if (typeof s.page === "number" && Number.isFinite(s.page) && s.page >= 1) {
        this.#page = Math.floor(s.page);
      }
    }
    await super.setState(state, result);
    if (!this.#closed) void this.#reloadData();
  }

  async focusTrackAndDate(track?: TimelineTrack, dateISO?: string): Promise<void> {
    if (track) {
      this.#track = track;
    } else if (!this.#track) {
      this.#track = resolveEffectiveTrack(this.#h);
    }
    if (dateISO) {
      this.#pendingLocateDate = dateISO;
      this.#period = "all";
      this.#tab = "all";
      this.#activeTags = [];
      this.#query = "";
    }
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    await this.#reloadData();
  }

  #ensureLayout(): {
    header: HTMLElement;
    composer: HTMLElement;
    filter: HTMLElement;
    stream: HTMLElement;
  } {
    const root = this.contentEl;
    root.addClass("xpkm-suite", "xpkm-dtl-page");
    if (
      !this.#headerSlot ||
      !this.#composerSlot ||
      !this.#filterSlot ||
      !this.#streamSlot ||
      this.#headerSlot.parentElement === null
    ) {
      this.#killComposer();
      root.empty();
      const shell = div(root, "xpkm-dtl-shell");
      this.#headerSlot = div(shell, "xpkm-dtl-header-slot");
      this.#composerSlot = div(shell, "xpkm-dtl-composer-slot");
      this.#filterSlot = div(shell, "xpkm-dtl-filter-slot");
      this.#streamSlot = div(shell, "xpkm-dtl-stream-slot");
    }
    return {
      header: this.#headerSlot,
      composer: this.#composerSlot,
      filter: this.#filterSlot,
      stream: this.#streamSlot,
    };
  }

  #killComposer(): void {
    this.#composer?.k();
    this.#composer = null;
    this.#composerTrack = null;
    this.#composerSlot?.empty();
  }

  async onOpen(): Promise<void> {
    this.#closed = false;
    if (!this.#track) this.#track = resolveEffectiveTrack(this.#h);
    this.#ensureLayout();
    const scheduleReload = bindDeferredViewRefresh(this, () => this.#reloadData());
    this.#ur = this.#h.sub((topic) => {
      if (!this.#closed && (topic === "timeline" || topic === "config" || topic === "all")) {
        scheduleReload();
      }
    });
    await this.#h.rdy();
    if (!this.#closed) await this.#reloadData();
  }

  async onClose(): Promise<void> {
    this.#closed = true;
    this.#rs++;
    this.#ur?.();
    this.#ur = null;
    this.#killComposer();
    this.#headerSlot = null;
    this.#composerSlot = null;
    this.#filterSlot = null;
    this.#streamSlot = null;
  }

  #effectiveTrack(): TimelineTrack {
    const tracks = getConfiguredTracks(this.#h);
    if (this.#track && tracks.some((t) => t.id === this.#track)) return this.#track;
    const eff = resolveEffectiveTrack(this.#h);
    this.#track = eff;
    return eff;
  }

  async #reloadData(): Promise<void> {
    if (this.#closed) return;
    const host = this.#h;
    const seq = ++this.#rs;
    await host.rdy();
    await host.cfg.whenIdle();
    if (this.#closed || seq !== this.#rs) return;

    const slots = this.#ensureLayout();
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();

    if (!host.on("todo-timeline")) {
      this.#killComposer();
      slots.header.empty();
      slots.filter.empty();
      slots.stream.empty();
      div(slots.stream, "xpkm-empty-card", "日历时间轴模块当前已在设置中关闭");
      return;
    }

    const track = this.#effectiveTrack();
    const trackPaths = getTrackPaths(host, track);
    if (trackPaths.length === 0 || host.fc()) {
      this.#doc = null;
      this.#killComposer();
      slots.header.empty();
      slots.filter.empty();
      slots.stream.empty();
      div(slots.stream, "xpkm-empty-card", "🔒 当前轨道受本机 blocked_paths 隐私策略保护，内容已隔离");
      return;
    }

    const doc = await host.tl.readDocument(trackPaths, {
      allowLegacyFallback: track === "work",
      includeCurrentYearArchive: true,
    });
    if (this.#closed || seq !== this.#rs) return;
    this.#doc = doc;
    this.#renderHeaderAndFilters();
    this.#renderStream();
  }

  #groupPeriodKind(): "month" | "quarter" | "year" {
    const p = this.#h.s.timelineSplitPeriod;
    return p === "quarter" || p === "year" ? p : "month";
  }

  #renderHeaderAndFilters(): void {
    const host = this.#h;
    const slots = this.#ensureLayout();
    const doc = this.#doc;
    const track = this.#effectiveTrack();
    const tracks = getConfiguredTracks(host);
    const trCfg = tracks.find((t) => t.id === track);
    const trackPath = getTrackFilePath(host, track);
    const trackPaths = getTrackPaths(host, track);
    const diaryRoot = computeDiaryRootDir(trackPath);
    const todayISO = formatDateISO();

    // 1. Header Card
    slots.header.empty();
    const hero = div(slots.header, "xpkm-dtl-hero xpkm-glass");
    const heroTop = div(hero, "xpkm-dtl-hero-top");
    const titleBox = div(heroTop, "xpkm-dtl-title-box");
    div(titleBox, "xpkm-eyebrow", `DYNAMIC TIMELINE · ${describeSplitPeriodMode(host.s.timelineSplitPeriod)}`);
    el(titleBox, "h2", "xpkm-dtl-title", `${trCfg?.label ?? track} · 动态聚合时间轴`);

    const metaRow = div(hero, "xpkm-dtl-meta-row");
    const rootBadge = span(metaRow, "xpkm-dtl-meta-pill", `📂 落盘 ${diaryRoot}/`);
    setTip(rootBadge, `聚合扫描路径：${trackPaths.join(" + ")}`);
    const allRoot = doc?.allRootTasks ?? [];
    const todoCnt = allRoot.filter((t) => t.status === "todo").length;
    const doingCnt = allRoot.filter((t) => t.status === "doing").length;
    const doneCnt = allRoot.filter((t) => t.status === "done").length;
    span(metaRow, "xpkm-dtl-meta-pill", `📅 共 ${doc?.days.length ?? 0} 个日期`);
    span(metaRow, "xpkm-dtl-meta-pill is-todo", `待办 ${todoCnt}`);
    span(metaRow, "xpkm-dtl-meta-pill is-doing", `进行中 ${doingCnt}`);
    span(metaRow, "xpkm-dtl-meta-pill is-done", `已完成 ${doneCnt}`);
    span(metaRow, "xpkm-dtl-meta-pill is-memo", formatMemoCount(doc?.allMemos ?? []));

    renderTrackSegmented(heroTop, host, track, {
      onSelect: (picked) => {
        this.#track = picked.id;
        this.#period = "all";
        this.#activeTags = [];
        this.#page = 1;
        host.st.update({ activeTrack: picked.id });
        host.emit("timeline");
        (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
      },
    });

    const actRow = div(heroTop, "xpkm-dtl-actions");
    const composeBtn = mkBtn(
      actRow,
      `xpkm-micro-btn ${this.#showComposer ? "is-active" : "mod-cta"}`.trim(),
      this.#showComposer ? "收起输入" : "+ 记一笔",
      () => {
        this.#showComposer = !this.#showComposer;
        this.#syncComposerSlot(track, trackPath, todayISO, doc?.allTags ?? []);
        this.#renderHeaderAndFilters();
      },
      `在 ${diaryRoot}/ 记录今日待办或速记（${todayISO}）`,
    );
    composeBtn.setAttr("type", "button");

    mkBtn(
      actRow,
      "xpkm-micro-btn",
      "✨ 今日总结",
      () => {
        new DailySummaryEditModal(host, trackPath, todayISO, doc).open();
      },
      "按当前轨道待办和速记编辑今日总结（保存至当日日记末尾）",
    );

    mkBtn(
      actRow,
      "xpkm-micro-btn",
      "↻ 顺延未完成",
      async () => {
        const moved = await host.tl.rolloverUnfinished(trackPath, todayISO);
        toast(moved > 0 ? `✅ 已顺延 ${moved} 组未完成任务至今日` : "✨ 无未完成遗留任务");
        if (moved > 0) host.emit("timeline");
      },
      "将昨日或最近未完成任务顺延到今日日记",
    );

    this.#syncComposerSlot(track, trackPath, todayISO, doc?.allTags ?? []);

    // 2. Period + Status + Tag + Search Filter Bar
    slots.filter.empty();
    const filterCard = div(slots.filter, "xpkm-dtl-filters xpkm-glass");

    const groupKind = this.#groupPeriodKind();
    const periodCounts = new Map<string, number>();
    for (const d of doc?.days ?? []) {
      const pk = formatTimelinePeriodFolder(d.date, groupKind);
      periodCounts.set(pk, (periodCounts.get(pk) ?? 0) + 1);
    }
    const sortedPeriods = [...periodCounts.keys()].sort((a, b) => b.localeCompare(a));
    if (this.#period !== "all" && !periodCounts.has(this.#period)) {
      this.#period = "all";
    }

    if (sortedPeriods.length > 0) {
      const periodBar = div(filterCard, "xpkm-dtl-period-bar");
      span(periodBar, "xpkm-dtl-period-lbl", "周期：");
      mkBtn(
        periodBar,
        `xpkm-tag-chip ${this.#period === "all" ? "is-active" : ""}`.trim(),
        `全部 (${doc?.days.length ?? 0})`,
        () => {
          this.#period = "all";
          this.#page = 1;
          this.#renderHeaderAndFilters();
          this.#renderStream();
        },
      );
      for (const pk of sortedPeriods.slice(0, 12)) {
        const cnt = periodCounts.get(pk) ?? 0;
        mkBtn(
          periodBar,
          `xpkm-tag-chip ${this.#period === pk ? "is-active" : ""}`.trim(),
          `${formatTimelinePeriodLabel(pk)} (${cnt})`,
          () => {
            this.#period = this.#period === pk ? "all" : pk;
            this.#page = 1;
            this.#renderHeaderAndFilters();
            this.#renderStream();
          },
        );
      }
    }

    const secondRow = div(filterCard, "xpkm-dtl-filter-row");
    const tabsBar = secondRow.createDiv({ cls: "xpkm-tabs-bar xpkm-dtl-tabs", attr: { role: "tablist" } });
    for (const [id, label] of TIMELINE_TABS) {
      const b = mkBtn(tabsBar, `xpkm-tab-btn ${this.#tab === id ? "is-active" : ""}`, label, () => {
        this.#tab = id;
        this.#page = 1;
        this.#renderHeaderAndFilters();
        this.#renderStream();
      });
      b.setAttr("role", "tab");
      b.setAttr("aria-selected", String(this.#tab === id));
    }

    const searchBox = div(secondRow, "xpkm-dtl-search-box");
    setIcon(span(searchBox, "xpkm-dtl-search-icon"), "search");
    const searchInp = el(searchBox, "input", "xpkm-dtl-search-input", undefined, {
      type: "text",
      placeholder: "搜索待办、速记、来源或 #标签…",
      value: this.#query,
      spellcheck: "false",
    });
    on(searchInp, "input", () => {
      this.#query = searchInp.value;
      this.#page = 1;
      this.#renderStream();
    });

    if (doc && doc.allTags.length > 0) {
      renderMultiSelectTagBar(
        filterCard,
        "xpkm-tag-chips xpkm-dtl-tag-row",
        doc.allTags,
        this.#activeTags,
        this.#tagMatchAll,
        (nextTags, nextMatchAll) => {
          this.#activeTags = nextTags;
          this.#tagMatchAll = nextMatchAll;
          this.#page = 1;
          this.#renderHeaderAndFilters();
          this.#renderStream();
        },
      );
    }
  }

  #syncComposerSlot(
    track: TimelineTrack,
    trackPath: string,
    todayISO: string,
    knownTags: readonly string[],
  ): void {
    const slots = this.#ensureLayout();
    if (!this.#showComposer) {
      this.#killComposer();
      slots.composer.toggleClass("is-hidden", true);
      return;
    }
    slots.composer.toggleClass("is-hidden", false);
    if (!this.#composer || !this.#composer.el.isConnected || this.#composerTrack !== track) {
      this.#killComposer();
      this.#composerTrack = track;
      this.#composer = renderThinoComposer(slots.composer, {
        host: this.#h,
        gkt: () => this.#doc?.allTags ?? knownTags,
        tp: () => getTrackFilePath(this.#h, this.#effectiveTrack()),
        dt: () => formatDateISO(),
        ok: () => {
          void this.#reloadData();
        },
        pop: (draft, s0, s1) => {
          this.#composer?.w("");
          new ThinoComposerModal({
            host: this.#h,
            tr: track,
            dt: todayISO,
            kt: this.#doc?.allTags ?? knownTags,
            val: draft,
            s0,
            s1,
            ok: () => void this.#reloadData(),
            cd: (backDraft, start, end, finalTrack) => {
              if (this.#closed || this.#h.fc() || this.#h.blk(getTrackFilePath(this.#h, finalTrack))) return;
              if (this.#composerTrack === finalTrack) this.#composer?.w(backDraft, start, end);
            },
          }).open();
        },
      });
    }
  }

  #renderStream(): void {
    const host = this.#h;
    const slots = this.#ensureLayout();
    const stream = slots.stream;
    stream.empty();

    const doc = this.#doc;
    if (!doc || doc.days.length === 0) {
      div(
        stream,
        "xpkm-empty-card",
        "当前轨道暂无记录，点击右上「+ 记一笔」即可在今日日记中添加待办或速记。",
      );
      return;
    }

    const track = this.#effectiveTrack();
    const trackPath = getTrackFilePath(host, track);
    const groupKind = this.#groupPeriodKind();
    const qLow = this.#query.trim().toLowerCase();

    const taskMatchesQuery = (t: TodoTask): boolean => {
      if (!qLow) return true;
      if (t.cleanText.toLowerCase().includes(qLow)) return true;
      if (t.filePath.toLowerCase().includes(qLow)) return true;
      if (t.tags.some((tg) => tg.toLowerCase().includes(qLow))) return true;
      return t.children.some((c) => taskMatchesQuery(c));
    };

    interface FilteredEntryItem {
      entry: TimelineEntryGroup;
      tasks: TodoTask[];
    }

    interface DayRenderItem {
      day: TimelineDaySection;
      dayFile: string;
      dayLine?: number;
      entryItems: FilteredEntryItem[];
      memos: MemoEntry[];
      summaries: SummaryBlock[];
    }

    const filterTaskPred = (t: TodoTask): boolean => {
      if (!matchesSelectedTags(t.tags, this.#activeTags, this.#tagMatchAll)) return false;
      if (this.#tab === "todo" || this.#tab === "doing" || this.#tab === "done") {
        if (t.status !== this.#tab) return false;
      } else if (t.status === "cancelled") {
        return false;
      }
      return taskMatchesQuery(t);
    };

    const eligible: DayRenderItem[] = [];
    for (const day of doc.days) {
      if (this.#period !== "all" && formatTimelinePeriodFolder(day.date, groupKind) !== this.#period) {
        continue;
      }
      const src = resolveDayConcreteSource(host, trackPath, day, doc.filePath);
      if (this.#tab === "summary") {
        const sums = day.summaries.filter(
          (s) => !qLow || s.title.toLowerCase().includes(qLow) || s.bodyLines.some((l) => l.toLowerCase().includes(qLow)),
        );
        if (sums.length > 0) {
          eligible.push({ day, dayFile: src.filePath, dayLine: src.line, entryItems: [], memos: [], summaries: sums });
        }
        continue;
      }

      const memos = filterMemos(day, this.#tab, this.#activeTags, this.#tagMatchAll, qLow);
      if (this.#tab === "memo") {
        if (memos.length > 0) {
          eligible.push({ day, dayFile: src.filePath, dayLine: src.line, entryItems: [], memos, summaries: [] });
        }
        continue;
      }
      const sourceEntries: TimelineEntryGroup[] =
        day.entries && day.entries.length > 0
          ? day.entries
          : day.rootTasks.length > 0
            ? [
                {
                  id: `${dayFileFallback(day, src.filePath)}:${day.date}:all`,
                  date: day.date,
                  sourceFilePath: src.filePath,
                  lineNumber: src.line ?? day.headingLine,
                  timePart: day.entryTime,
                  sortTimestampMs: 0,
                  orderIndex: 0,
                  tags: day.tags,
                  rootTasks: day.rootTasks,
                },
              ]
            : [];

      const entryItems: FilteredEntryItem[] = [];
      for (const entry of sourceEntries) {
        const matched = entry.rootTasks.filter(filterTaskPred);
        if (matched.length > 0) {
          entryItems.push({ entry, tasks: matched });
        }
      }

      const showSum =
        this.#tab === "all" &&
        this.#activeTags.length === 0 &&
        day.summaries.filter(
          (s) => !qLow || day.date.includes(qLow) || s.bodyLines.some((l) => l.toLowerCase().includes(qLow)),
        );
      const sums = Array.isArray(showSum) ? showSum : [];
      const pureProseMatch =
        this.#tab === "all" &&
        this.#activeTags.length === 0 &&
        Boolean(day.hasDiaryProse) &&
        (!qLow || day.date.includes(qLow) || src.filePath.toLowerCase().includes(qLow));

      if (entryItems.length > 0 || memos.length > 0 || sums.length > 0 || pureProseMatch) {
        eligible.push({
          day,
          dayFile: src.filePath,
          dayLine: src.line,
          entryItems,
          memos,
          summaries: sums,
        });
      }
    }

    function dayFileFallback(d: TimelineDaySection, fb: string): string {
      return d.sourceFilePath ?? fb;
    }

    if (eligible.length === 0) {
      div(stream, "xpkm-empty-card", "当前筛选条件下没有匹配的日期条目");
      return;
    }

    const pageSize = Math.max(3, Math.min(60, host.s.timelinePageSize || 10));
    const locateTarget = this.#pendingLocateDate;
    if (locateTarget) {
      const idx = eligible.findIndex((e) => e.day.date === locateTarget);
      if (idx >= 0) {
        this.#page = Math.floor(idx / pageSize) + 1;
      }
    }

    const paged = paginateItems(eligible, this.#page, pageSize);
    this.#page = paged.page;

    const timelineList = div(stream, "xpkm-dtl-cornell-stream");
    paged.items.forEach(({ day, dayFile, dayLine, entryItems, memos, summaries }, dayIdx) => {
      const isLastDay = dayIdx === paged.items.length - 1;
      const daySection = timelineList.createDiv({
        cls: `xpkm-dtl-cday ${isLastDay ? "is-last-day" : ""}`.trim(),
        attr: { "data-xpkm-date": day.date },
      });

      const head = div(daySection, "xpkm-dtl-cday-head");
      const dateBtn = el(head, "button", "xpkm-dtl-cdate-h1", undefined, { type: "button" });
      span(dateBtn, "xpkm-dtl-cdate-iso", day.date);
      setTip(dateBtn, `点击打开源文件 ${dayFile}`);
      on(dateBtn, "click", () => void host.go(dayFile, dayLine));

      const headMeta = div(head, "xpkm-dtl-cday-meta");
      if (memos.length) span(headMeta, "xpkm-dtl-meta-pill is-memo", formatMemoCount(memos));
      if (day.hasDiaryProse) {
        const proseChip = mkBtn(
          headMeta,
          "xpkm-dtl-prose-badge",
          "📝 含日记正文",
          () => void host.go(dayFile),
          `该日包含自由书写的日记正文，点击打开 ${dayFile} 阅读全文`,
        );
        proseChip.setAttr("type", "button");
      }
      const fileChip = el(headMeta, "button", "xpkm-dtl-file-chip", undefined, { type: "button" });
      setIcon(span(fileChip, "xpkm-dtl-file-icon"), "file-symlink");
      span(fileChip, "xpkm-dtl-file-lbl", dayFile);
      setTip(fileChip, `打开源文件 ${dayFile}`);
      on(fileChip, "click", () => void host.go(dayFile, dayLine));

      if (entryItems.length > 0) {
        for (const { entry, tasks } of entryItems) {
          const entryFile = entry.sourceFilePath || dayFile;
          const entryLine = entry.lineNumber ?? dayLine;
          const entryRow = div(daySection, "xpkm-dtl-centry is-tasks-entry");
          const leftCol = div(entryRow, "xpkm-dtl-cleft");
          const [tsDate, tsTime] = formatGroupTwoLineTimestamp(day, entry, tasks);
          const tsBtn = el(leftCol, "button", "xpkm-dtl-cts-btn", undefined, { type: "button" });
          span(tsBtn, "xpkm-dtl-cts-date", tsDate);
          if (tsTime) span(tsBtn, "xpkm-dtl-cts-time", tsTime);
          setTip(tsBtn, `打开源文件 ${entryFile} (第 ${(entryLine ?? 0) + 1} 行)`);
          on(tsBtn, "click", () => void host.go(entryFile, entryLine));

          const nodeEl = div(entryRow, "xpkm-dtl-cnode is-clock");
          setIcon(nodeEl, "clock-3");

          const rightCol = div(entryRow, "xpkm-dtl-cright");
          if (entry.tags.length > 0) {
            const tagBar = div(rightCol, "xpkm-dtl-ctags");
            for (const tg of entry.tags) {
              span(
                tagBar,
                `xpkm-dtl-cpill ${resolveTagPaletteClass(tg)}`,
                formatTagDisplayLabel(tg),
              );
            }
          }

          const tasksBox = div(rightCol, "xpkm-dtl-tasks");
          for (const task of tasks) {
            const tWrap = div(tasksBox, `xpkm-dtl-task is-${task.status}`);
            const tRow = div(tWrap, "xpkm-dtl-task-row");
            mkTaskCheck(tRow, task, host);

            const txtEl = renderInlineCodeText(tRow, task.cleanText, "xpkm-dtl-task-text");
            setTip(txtEl, `跳转到源文件 ${task.filePath} (第 ${task.lineNumber + 1} 行)`);
            on(txtEl, "click", () => void host.go(task.filePath, task.lineNumber));

            if (task.completedDate && task.status === "done") {
              span(tRow, "xpkm-dtl-done-date", `✅ ${task.completedDate}`);
            }
            renderTaskSourceChip(tRow, task.filePath, task.lineNumber, host);

            const editBtn = mkIconBtn(
              tRow,
              "xpkm-dtl-task-edit",
              "pencil",
              "快速编辑此任务内容",
              () => new TimelineTaskEditModal(host, task).open(),
            );
            editBtn.setAttr("type", "button");

            if (task.children.length > 0) {
              renderSubtaskHierarchy(el(tWrap, "ul", "xpkm-subtask-tree"), task.children, host);
            }
          }
        }
      } else if (summaries.length === 0 && memos.length === 0 && day.hasDiaryProse) {
        const entryRow = div(daySection, "xpkm-dtl-centry is-tasks-entry");
        const leftCol = div(entryRow, "xpkm-dtl-cleft");
        const tsBtn = el(leftCol, "button", "xpkm-dtl-cts-btn", undefined, { type: "button" });
        span(tsBtn, "xpkm-dtl-cts-date", day.date.replace(/-/g, "/"));
        if (day.entryTime) span(tsBtn, "xpkm-dtl-cts-time", day.entryTime);
        setTip(tsBtn, `打开源文件 ${dayFile}`);
        on(tsBtn, "click", () => void host.go(dayFile, dayLine));
        setIcon(div(entryRow, "xpkm-dtl-cnode is-clock"), "clock-3");
        const rightCol = div(entryRow, "xpkm-dtl-cright");
        const noteHint = div(
          rightCol,
          "xpkm-dtl-pure-prose",
          "当日包含自由日记随笔记录（未标记 #todo 待办），点击跳转阅读或编辑全文。",
        );
        on(noteHint, "click", () => void host.go(dayFile));
      }

      for (const memo of memos) {
        const entryRow = div(daySection, "xpkm-dtl-centry is-memo-entry");
        const leftCol = div(entryRow, "xpkm-dtl-cleft");
        const tsBtn = el(leftCol, "button", "xpkm-dtl-cts-btn", undefined, { type: "button" });
        span(tsBtn, "xpkm-dtl-cts-date", day.date.replace(/-/g, "/"));
        if (memo.timePart) span(tsBtn, "xpkm-dtl-cts-time", memo.timePart);
        setTip(tsBtn, "查看速记原文");
        on(tsBtn, "click", () => void host.go(memo.sourceFilePath, memo.lineNumber));
        setIcon(div(entryRow, "xpkm-dtl-cnode is-memo"), "lightbulb");
        renderMemoCard(div(entryRow, "xpkm-dtl-cright"), memo, host, false);
      }

      for (const s of summaries) {
        const sumRow = div(daySection, "xpkm-dtl-centry is-summary-entry");
        const leftCol = div(sumRow, "xpkm-dtl-cleft is-summary-lbl", "每日总结");
        setTip(leftCol, `点击打开源文件 ${dayFile} (第 ${s.startLine + 1} 行)`);
        on(leftCol, "click", () => void host.go(dayFile, s.startLine));

        const nodeEl = div(sumRow, "xpkm-dtl-cnode is-summary");
        setIcon(nodeEl, "sparkles");

        const rightWrap = div(sumRow, "xpkm-dtl-csummary-wrap");
        const sumCard = div(rightWrap, "xpkm-dtl-csummary-card is-clickable");
        setTip(sumCard, `点击打开源文件 ${dayFile} (第 ${s.startLine + 1} 行)`);
        on(sumCard, "click", () => void host.go(dayFile, s.startLine));
        div(sumCard, "xpkm-dtl-csummary-title", s.title);
        const sumList = div(sumCard, "xpkm-dtl-csummary-body");
        for (const l of s.bodyLines.filter((x) => x.trim().length > 0)) {
          renderInlineCodeText(
            div(sumList, "xpkm-dtl-csummary-line"),
            stripObsidianNoise(l).replace(/^\s*[-*+]\s+/, ""),
          );
        }
      }
    });

    renderPagerBar(stream, {
      page: paged.page,
      totalPages: paged.totalPages,
      totalItems: paged.totalItems,
      unitLabel: `个日期条目 · 每页 ${pageSize} 条`,
      compact: false,
      onPageChange: (nextPage) => {
        this.#page = nextPage;
        this.#renderStream();
        this.contentEl.scrollTo({ top: 0, behavior: "smooth" });
      },
    });

    if (locateTarget) {
      this.#pendingLocateDate = null;
      requestAnimationFrame(() => {
        const targetEl = stream.querySelector(
          `[data-xpkm-date="${CSS.escape(locateTarget)}"]`,
        ) as HTMLElement | null;
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
          targetEl.addClass("is-locate-flash");
          setTimeout(() => targetEl.removeClass("is-locate-flash"), 2200);
        }
      });
    }
  }
}

export class XpkmTodoTimelineView extends ItemView {
  #h: XpkmSuiteHost;
  #ur: (() => void) | null = null;
  #vy: number;
  #vm: number;
  #rs = 0;
  #closed = false;
  #topEl: HTMLElement | null = null;
  #compSlotEl: HTMLElement | null = null;
  #botEl: HTMLElement | null = null;
  #composer: ThinoComposerHandle | null = null;
  #composerTrack: TimelineTrack | null = null;
  #curTrackPath = "";
  #curTargetDate = "";
  #curKnownTags: string[] = [];
  #feedPage = 1;
  #feedFilterSig = "";
  #draftSnap: {
    track: TimelineTrack;
    value: string;
    selStart: number;
    selEnd: number;
  } | null = null;

  constructor(leaf: WorkspaceLeaf, host: XpkmSuiteHost) {
    super(leaf);
    this.#h = host;
    const now = new Date();
    this.#vy = now.getFullYear();
    this.#vm = now.getMonth();
  }

  getViewType(): string {
    return VIEW_TYPE_TODO;
  }

  getDisplayText(): string {
    return "日历时间轴";
  }

  getIcon(): string {
    return "calendar-check";
  }

  #slots(): { top: HTMLElement; comp: HTMLElement; bot: HTMLElement } {
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    const root = this.contentEl;
    root.addClass("xpkm-suite", "xpkm-todo-sidebar");
    if (
      !this.#topEl ||
      !this.#compSlotEl ||
      !this.#botEl ||
      !this.#topEl.parentElement ||
      !this.#compSlotEl.parentElement ||
      !this.#botEl.parentElement ||
      this.#topEl.parentElement !== root
    ) {
      this.#killComp();
      root.empty();
      this.#topEl = div(root, "xpkm-todo-slot-top");
      this.#compSlotEl = div(root, "xpkm-todo-slot-composer");
      this.#botEl = div(root, "xpkm-todo-slot-bottom");
    }
    return { top: this.#topEl, comp: this.#compSlotEl, bot: this.#botEl };
  }

  #compFocused(): boolean {
    if (!this.#composer?.el?.isConnected || typeof document === "undefined") return false;
    const active = document.activeElement;
    return Boolean(active && this.#composer.el.contains(active));
  }

  #killComp(): void {
    this.#composer?.k();
    this.#composer = null;
    this.#composerTrack = null;
    this.#compSlotEl?.empty();
  }

  async onOpen(): Promise<void> {
    this.#closed = false;
    this.#slots();
    const scheduleRb = bindDeferredViewRefresh(this, () => this.#rb(), true);
    this.#ur = this.#h.sub((topic) => {
      if (!this.#closed && (topic === "timeline" || topic === "config" || topic === "all")) {
        scheduleRb();
      }
    });

    await this.#h.rdy();
    if (!this.#closed) await this.#rb();
  }

  async onClose(): Promise<void> {
    this.#closed = true;
    this.#rs++;
    this.#ur?.();
    this.#ur = null;
    this.#killComp();
    this.#topEl = null;
    this.#compSlotEl = null;
    this.#botEl = null;
    this.#draftSnap = null;
  }

  focusDate(dateISO: string): void {
    const [y, m] = dateISO.split("-").map(Number);
    if (y && m) {
      this.#vy = y;
      this.#vm = m - 1;
    }
    this.#h.st.update({
      todoSelectedDate: dateISO,
      todoSelectedWeek: null,
    });
    void this.#rb();
  }

  async #rb(): Promise<void> {
    if (this.#closed) return;
    const host = this.#h;
    const slots = this.#slots();
    const seq = ++this.#rs;

    if (host.cfg.isReloading()) {
      slots.top.empty();
      slots.bot.empty();
      if (!this.#compFocused()) {
        if (this.#composer && this.#composerTrack) {
          const curVal = this.#composer.v();
          if (curVal.length > 0) {
            const sel = this.#composer.s();
            this.#draftSnap = {
              track: this.#composerTrack,
              value: curVal,
              selStart: sel.start,
              selEnd: sel.end,
            };
          }
        }
        this.#killComp();
      }
    }
    await host.rdy();
    await host.cfg.whenIdle();
    if (this.#closed || seq !== this.#rs) return;

    if (!host.on("todo-timeline")) {
      this.#killComp();
      this.#draftSnap = null;
      slots.top.empty();
      slots.bot.empty();
      slots.top.createDiv({ cls: "xpkm-empty-card", text: "日历与时间轴模块已在设置中关闭" });
      return;
    }

    const state = host.st.getState();
    const todayISO = formatDateISO();
    const track = resolveEffectiveTrack(host);
    const trackPath = getTrackFilePath(host, track);
    const trackPaths = getTrackPaths(host, track);
    const trackBlocked = trackPaths.length === 0;

    if (
      this.#draftSnap &&
      (host.fc() ||
        this.#draftSnap.track !== track ||
        getTrackPaths(host, this.#draftSnap.track).length === 0)
    ) {
      this.#draftSnap = null;
    }

    if (trackBlocked || host.fc()) {
      this.#killComp();
      this.#draftSnap = null;
    }

    const doc = trackBlocked
      ? null
      : await host.tl.readDocument(trackPaths, {
          allowLegacyFallback: track === "work",
          includeCurrentYearArchive: host.s.includeCurrentYearArchiveInStats,
        });
    if (this.#closed || seq !== this.#rs) return;

    const topBuf = createDiv();
    const botBuf = createDiv();
    const swapSlots = () => {
      const prevScroll = this.contentEl.scrollTop;
      slots.top.replaceChildren(...topBuf.childNodes);
      slots.bot.replaceChildren(...botBuf.childNodes);
      this.contentEl.scrollTop = prevScroll;
    };

    const topBar = div(topBuf, "xpkm-sidebar-topbar");
    renderTrackSegmented(topBar, host, track, { compact: true });

    const topRight = div(topBar, "xpkm-sidebar-top-actions");
    if (!trackBlocked) {
      mkIconBtn(
        topRight,
        "xpkm-icon-btn",
        "calendar-range",
        "在左侧主区域打开动态时间轴聚合页",
        () => void host.tlPage({ track, focus: true }),
      );
    }
    mkIconBtn(topRight, "xpkm-icon-btn", "home", "返回主页", () => host.home({ focus: true }));

    if (trackBlocked) {
      this.#killComp();
      div(topBuf, "xpkm-empty-card", "🔒 当前轨道受本机 blocked_paths 隐私保护，内容已隔离");
      swapSlots();
      return;
    }

    if (!host.s.timelineUseDiaryShards && doc && doc.lineCount > host.s.archiveThresholdLines) {
      const archBanner = div(topBuf, "xpkm-alert-banner is-amber");
      span(archBanner, "", `📦 当前时间轴已达 ${doc.lineCount} 行，建议按年归档往年记录`);
      mkBtn(archBanner, "xpkm-micro-btn", "一键归档", () => runTimelineArchiveAction(host, trackPath));
    }

    const calWrap = div(topBuf, "xpkm-cal-card");
    const calHeader = div(calWrap, "xpkm-cal-header");
    const collapseBtn = mkBtn(
      calHeader,
      "xpkm-cal-collapse-btn",
      `${state.todoCalendarCollapsed ? "▸" : "▾"} ${this.#vy} 年 ${String(this.#vm + 1).padStart(2, "0")} 月`,
      () => {
        host.st.update({ todoCalendarCollapsed: !state.todoCalendarCollapsed });
        void this.#rb();
      },
    );
    collapseBtn.setAttr("aria-expanded", String(!state.todoCalendarCollapsed));

    const monthNav = div(calHeader, "xpkm-cal-nav");
    mkBtn(monthNav, "xpkm-micro-btn", "‹", () => {
      if (--this.#vm < 0) {
        this.#vm = 11;
        this.#vy--;
      }
      void this.#rb();
    }, "上个月");
    mkBtn(monthNav, "xpkm-micro-btn", "今", () => {
      const now = new Date();
      this.#vy = now.getFullYear();
      this.#vm = now.getMonth();
      host.st.update({ todoSelectedDate: todayISO, todoSelectedWeek: null });
      void this.#rb();
    }, "回到今日");
    mkBtn(monthNav, "xpkm-micro-btn", "›", () => {
      if (++this.#vm > 11) {
        this.#vm = 0;
        this.#vy++;
      }
      void this.#rb();
    }, "下个月");

    if (!state.todoCalendarCollapsed) {
      renderCalendarGrid(
        host,
        calWrap,
        doc,
        this.#vy,
        this.#vm,
        todayISO,
        state.todoSelectedDate,
        state.todoSelectedWeek,
        trackPath,
        () => void this.#rb(),
      );
    }

    if (state.todoSelectedDate || state.todoSelectedWeek) {
      const filterBar = div(topBuf, "xpkm-active-filter-bar");
      const lblEl = span(
        filterBar,
        "xpkm-active-filter-lbl",
        state.todoSelectedDate ? `📅 ${state.todoSelectedDate}` : `📊 ${state.todoSelectedWeek}`,
      );
      setTip(
        lblEl,
        state.todoSelectedDate ? `当前已锁定筛选日期：${state.todoSelectedDate}` : `当前已锁定筛选周次：${state.todoSelectedWeek}`,
      );
      const actGroup = div(filterBar, "xpkm-active-filter-actions");
      if (state.todoSelectedDate) {
        const selDt = state.todoSelectedDate;
        mkBtn(
          actGroup,
          "xpkm-micro-btn",
          "时间轴",
          () => void host.tlPage({ track, dateISO: selDt, focus: true }),
          `在左侧动态时间轴聚合页打开并定位 ${selDt}`,
        );
      }
      mkBtn(
        actGroup,
        "xpkm-micro-btn",
        "全部 ✕",
        () => {
          host.st.update({ todoSelectedDate: null, todoSelectedWeek: null });
          void this.#rb();
        },
        "取消日期/周次筛选，显示全部记录",
      );
    }

    const allRoot = doc?.allRootTasks ?? [];
    const allMemos = doc?.allMemos ?? [];
    const kpiRow = div(topBuf, "xpkm-sidebar-kpis");
    for (const [label, val, cls] of [
      ["待办", allRoot.filter((t) => t.status === "todo").length, "is-todo"],
      ["进行中", allRoot.filter((t) => t.status === "doing").length, "is-doing"],
      ["已完成", allRoot.filter((t) => t.status === "done").length, "is-done"],
      ["速记", allMemos.length, "is-memo"],
      ["总结日", (doc?.days ?? []).filter((d) => d.summaries.length > 0).length, "is-summary"],
    ] as const) {
      const cell = div(kpiRow, `xpkm-mini-kpi ${cls}`);
      if (cls === "is-memo") setTip(cell, `当前轨道 · ${formatMemoCount(allMemos)}`);
      span(cell, "xpkm-mini-kpi-val", String(val));
      span(cell, "xpkm-mini-kpi-lbl", label);
    }

    const monthPrefix = `${this.#vy}-${String(this.#vm + 1).padStart(2, "0")}`;
    const monthTasks = allRoot.filter((t) => t.status !== "cancelled" && t.date.startsWith(monthPrefix));
    const monthDone = monthTasks.filter((t) => t.status === "done").length;
    const monthPct = monthTasks.length > 0 ? Math.round((monthDone / monthTasks.length) * 100) : 0;

    const progBox = div(topBuf, "xpkm-month-progress");
    const progHead = div(progBox, "xpkm-month-progress-head");
    span(progHead, "", `${monthPrefix} 当月完成率`);
    span(
      progHead,
      "xpkm-tabular",
      monthTasks.length > 0 ? `${monthPct}% (${monthDone}/${monthTasks.length})` : "— (本月暂无任务)",
    );
    div(div(progBox, "xpkm-progress-track"), "xpkm-progress-fill").style.width = `${monthPct}%`;
    const monthMemos = allMemos.filter((memo) => memo.date.startsWith(monthPrefix));
    div(progBox, "xpkm-month-memos", `本月${formatMemoCount(monthMemos)}`);

    render14DayTrendChart(topBuf, doc);

    // Update live composer context and reuse mounted CM6 instance across unblocked track switches!
    this.#curTrackPath = trackPath;
    this.#curTargetDate = state.todoSelectedDate ?? todayISO;
    this.#curKnownTags = doc?.allTags ?? [];

    if (!this.#composer || !this.#composer.el.isConnected) {
      this.#killComp();
      const snap = this.#draftSnap && this.#draftSnap.track === track ? this.#draftSnap : null;
      if (snap) this.#draftSnap = null;
      this.#composerTrack = track;
      this.#composer = renderThinoComposer(slots.comp, {
        host,
        gkt: () => this.#curKnownTags,
        val: snap?.value,
        s0: snap?.selStart,
        s1: snap?.selEnd,
        tp: () => this.#curTrackPath,
        dt: () => this.#curTargetDate,
        ok: () => {
          this.#draftSnap = null;
        },
        pop: (draft, selStart, selEnd) => {
          const popTrack = this.#composerTrack ?? track;
          const popDate = this.#curTargetDate;
          this.#draftSnap = null;
          this.#composer?.w("");
          new ThinoComposerModal({
            host,
            tr: popTrack,
            dt: popDate,
            kt: this.#curKnownTags,
            val: draft,
            s0: selStart,
            s1: selEnd,
            ok: () => {
              this.#draftSnap = null;
              this.#composer?.w("");
            },
            cd: (backDraft, s, e, finalTrack) => {
              if (
                this.#closed ||
                host.fc() ||
                host.blk(getTrackFilePath(host, finalTrack))
              ) {
                this.#draftSnap = null;
                return;
              }
              if (this.#composer && this.#composerTrack === finalTrack) {
                this.#composer.w(backDraft, s, e);
              } else if (resolveEffectiveTrack(host) === finalTrack) {
                this.#draftSnap = { track: finalTrack, value: backDraft, selStart: s, selEnd: e };
              }
            },
          }).open();
        },
      });
      if (snap) {
        this.#composer.w(snap.value, snap.selStart, snap.selEnd);
      }
    } else if (this.#composerTrack !== track) {
      const snap = this.#draftSnap && this.#draftSnap.track === track ? this.#draftSnap : null;
      this.#draftSnap = null;
      this.#composerTrack = track;
      this.#composer.w(snap?.value ?? "", snap?.selStart ?? 0, snap?.selEnd ?? 0);
    }

    const activeTags =
      Array.isArray(state.todoActiveTags) && state.todoActiveTags.length > 0
        ? state.todoActiveTags
        : state.todoActiveTag
          ? [state.todoActiveTag]
          : [];
    const tagMatchAll = Boolean(state.todoTagMatchAll);

    if (doc && doc.allTags.length > 0) {
      renderMultiSelectTagBar(
        botBuf,
        "xpkm-tag-chips",
        doc.allTags,
        activeTags,
        tagMatchAll,
        (nextTags, nextMatchAll) => {
          host.st.update({
            todoActiveTags: nextTags,
            todoActiveTag: nextTags[0] ?? null,
            todoTagMatchAll: nextMatchAll,
          });
          void this.#rb();
        },
      );
    }

    const tabsBar = botBuf.createDiv({ cls: "xpkm-tabs-bar", attr: { role: "tablist" } });
    for (const [id, label] of TIMELINE_TABS) {
      const b = mkBtn(tabsBar, `xpkm-tab-btn ${state.todoActiveTab === id ? "is-active" : ""}`, label, () => {
        host.st.update({ todoActiveTab: id });
        void this.#rb();
      });
      b.setAttr("role", "tab");
      b.setAttr("aria-selected", String(state.todoActiveTab === id));
    }

    const filterSig = `${track}|${state.todoActiveTab}|${state.todoSelectedDate ?? ""}|${state.todoSelectedWeek ?? ""}|${activeTags.join(",")}|${tagMatchAll}`;
    if (filterSig !== this.#feedFilterSig) {
      this.#feedFilterSig = filterSig;
      this.#feedPage = 1;
    }

    const feedBox = div(botBuf, "xpkm-todo-feed");
    const drawFeed = () => {
      feedBox.empty();
      renderFilteredFeed(
        host,
        feedBox,
        doc,
        track,
        trackPath,
        state.todoActiveTab,
        state.todoSelectedDate,
        state.todoSelectedWeek,
        activeTags,
        tagMatchAll,
        {
          page: this.#feedPage,
          onPageChange: (nextPage) => {
            this.#feedPage = nextPage;
            drawFeed();
          },
        },
      );
    };
    drawFeed();
    swapSlots();
  }
}

/**
 * Builds an interactive analog-clock timestamp pill (`🕒 2026-12-24 00:21:01`) whose hour & minute hands
 * reflect the exact recorded time. Clicking the clock dial locates that date in Dynamic Timeline;
 * in Live Preview, clicking the time digits focuses the line for effortless editing.
 */
function buildClockTimestampBadge(
  hit: ParsedStandaloneTimestamp,
  opts: {
    onLocate: () => void;
    onEdit?: () => void;
  },
): HTMLElement {
  const [hhRaw, mmRaw] = hit.timePart.split(":").map((n) => Number(n) || 0);
  const hourDeg = Math.round(((hhRaw % 12) * 30 + mmRaw * 0.5) * 10) / 10;
  const minDeg = Math.round(mmRaw * 6 * 10) / 10;
  const rad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const hx = (12 + 4.4 * Math.cos(rad(hourDeg))).toFixed(2);
  const hy = (12 + 4.4 * Math.sin(rad(hourDeg))).toFixed(2);
  const mx = (12 + 6.4 * Math.cos(rad(minDeg))).toFixed(2);
  const my = (12 + 6.4 * Math.sin(rad(minDeg))).toFixed(2);

  const pill = createSpan({ cls: "xpkm-suite xpkm-clock-badge" });
  const dialBtn = el(pill, "button", "xpkm-clock-dial", undefined, {
    type: "button",
    "aria-label": `定位 ${hit.dateISO} 动态时间轴`,
  });
  mkSvg(
    dialBtn,
    "0 0 24 24",
    [
      ["circle", { cx: "12", cy: "12", r: "9.2", fill: "none", stroke: "currentColor", "stroke-width": "1.9" }],
      ["path", { d: "M12 4.3v1.5M19.7 12h-1.5M12 19.7v-1.5M4.3 12h1.5", stroke: "currentColor", "stroke-width": "1.3", "stroke-linecap": "round", opacity: "0.55" }],
      ["path", { d: `M12 12L${hx} ${hy}`, stroke: "currentColor", "stroke-width": "2.1", "stroke-linecap": "round" }],
      ["path", { d: `M12 12L${mx} ${my}`, stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round" }],
      ["circle", { cx: "12", cy: "12", r: "1.3", fill: "currentColor" }],
    ],
    "xpkm-clock-svg",
  );
  setTip(dialBtn, `🕒 点击钟表在动态时间轴定位 ${hit.dateISO}`);
  on(dialBtn, "mousedown", (ev: MouseEvent) => halt(ev, true));
  on(dialBtn, "click", (ev: MouseEvent) => {
    halt(ev, true);
    opts.onLocate();
  });

  const lbl = span(pill, "xpkm-clock-label", hit.normalizedStamp);
  if (opts.onEdit) {
    setTip(lbl, "点击编辑时间 · Ctrl+点击定位动态时间轴");
    on(lbl, "mousedown", (ev: MouseEvent) => halt(ev, true));
    on(lbl, "click", (ev: MouseEvent) => {
      halt(ev, true);
      if (ev.ctrlKey || ev.metaKey) opts.onLocate();
      else opts.onEdit?.();
    });
  } else {
    pill.addClass("is-reading");
    setTip(pill, `🕒 点击在动态时间轴定位 ${hit.dateISO}`);
    on(lbl, "click", (ev: MouseEvent) => {
      halt(ev, true);
      opts.onLocate();
    });
  }
  return pill;
}

class LiveTimestampClockWidget extends WidgetType {
  #hit: ParsedStandaloneTimestamp;
  #lineFrom: number;
  #lineTo: number;
  #host: XpkmSuiteHost;

  constructor(hit: ParsedStandaloneTimestamp, lineFrom: number, lineTo: number, host: XpkmSuiteHost) {
    super();
    this.#hit = hit;
    this.#lineFrom = lineFrom;
    this.#lineTo = lineTo;
    this.#host = host;
  }

  eq(other: LiveTimestampClockWidget): boolean {
    return (
      this.#hit.normalizedStamp === other.#hit.normalizedStamp &&
      this.#lineFrom === other.#lineFrom &&
      this.#lineTo === other.#lineTo
    );
  }

  toDOM(view: EditorView): HTMLElement {
    return buildClockTimestampBadge(this.#hit, {
      onLocate: () => {
        void this.#host.tlPage({ dateISO: this.#hit.dateISO, focus: true });
      },
      onEdit: () => {
        const targetPos = Math.min(view.state.doc.length, this.#lineTo);
        view.dispatch({ selection: { anchor: targetPos } });
        view.focus();
      },
    });
  }

  ignoreEvent(): boolean {
    return true;
  }
}

function createLiveTimestampClockExtension(
  host: XpkmSuiteHost,
  isActive: () => boolean,
): Extension {
  const computeDecorations = (view: EditorView): DecorationSet => {
    const state = view.state;
    if (!isActive() || !host.on("todo-timeline") || host.fc()) return Decoration.none;
    if (!state.field(editorLivePreviewField, false)) return Decoration.none;

    const info = state.field(editorInfoField, false);
    const filePath = info?.file?.path ?? "";
    if (filePath && host.blk(filePath)) return Decoration.none;
    const diaryFallbackDate = filePath ? (isDiaryDailyFilePath(filePath) ?? undefined) : undefined;

    const doc = state.doc;
    if (doc.lines === 0) return Decoration.none;

    // Determine highest visible line so we never scan beyond what is rendered on screen
    let maxVisLine = 0;
    for (const vr of view.visibleRanges) {
      const endLn = doc.lineAt(vr.to).number;
      if (endLn > maxVisLine) maxVisLine = endLn;
    }
    if (maxVisLine === 0) return Decoration.none;

    const activeLines = new Set<number>();
    for (const r of state.selection.ranges) {
      const l0 = doc.lineAt(r.from).number;
      const l1 = doc.lineAt(r.to).number;
      for (let ln = l0; ln <= l1; ln++) activeLines.add(ln);
    }

    let fmEndLine = 0;
    if (doc.line(1).text.trim() === "---") {
      const scanCap = Math.min(doc.lines, 80);
      for (let ln = 2; ln <= scanCap; ln++) {
        const t = doc.line(ln).text.trim();
        if (t === "---" || t === "...") {
          fmEndLine = ln;
          break;
        }
      }
    }

    // Track code fence state up to maxVisLine
    const fencedLines = new Set<number>();
    let inFence = false;
    for (let ln = Math.max(1, fmEndLine + 1); ln <= maxVisLine; ln++) {
      const tr = doc.line(ln).text.trim();
      if (/^(`{3,}|~{3,})/.test(tr)) {
        fencedLines.add(ln);
        inFence = !inFence;
      } else if (inFence) {
        fencedLines.add(ln);
      }
    }

    const builder = new RangeSetBuilder<Decoration>();
    let lastAddedLine = 0;
    for (const vr of view.visibleRanges) {
      const startLn = Math.max(fmEndLine + 1, doc.lineAt(vr.from).number);
      const endLn = doc.lineAt(vr.to).number;
      for (let ln = startLn; ln <= endLn; ln++) {
        if (ln <= lastAddedLine || activeLines.has(ln) || fencedLines.has(ln)) continue;
        const lineObj = doc.line(ln);
        if (lineObj.from === lineObj.to) continue;
        const clock = clockPrefix(lineObj.text, diaryFallbackDate);
        if (!clock) continue;
        const end = lineObj.from + clock.length;
        builder.add(
          lineObj.from,
          end,
          Decoration.replace({
            widget: new LiveTimestampClockWidget(clock.hit, lineObj.from, end, host),
          }),
        );
        lastAddedLine = ln;
      }
    }
    return builder.finish();
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = computeDecorations(view);
      }
      update(update: ViewUpdate): void {
        if (
          update.docChanged ||
          update.selectionSet ||
          update.viewportChanged ||
          update.state.field(editorLivePreviewField, false) !==
            update.startState.field(editorLivePreviewField, false)
        ) {
          this.decorations = computeDecorations(update.view);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
}

/**
 * M2: `todo-timeline` module lifecycle controller.
 */
function bindAnnualProgressPostProcessor(host: XpkmSuiteHost, isActive: () => boolean): void {
  host.pl.registerEditorExtension(createLiveTimestampClockExtension(host, isActive));

  const unwrapInlineCodeTimelineFields = (root: HTMLElement) => {
    for (const field of qsa(root, ".dataview.inline-field")) {
      if (!isInsideCodeContext(field)) continue;
      const keyText = field.querySelector(".inline-field-key")?.textContent?.trim() ?? "";
      const valText = field.querySelector(".inline-field-value")?.textContent?.trim() ?? "";
      const literal = literalTimelineField(keyText, valText);
      if (literal) field.replaceWith(document.createTextNode(literal));
    }
  };

  host.pl.registerMarkdownPostProcessor((elNode, ctx) => {
    if (!isActive() || !host.on("todo-timeline") || host.blk(ctx.sourcePath)) {
      return;
    }
    if (isInsideCodeContext(elNode)) return;
    unwrapInlineCodeTimelineFields(elNode);

    const diaryFallback = isDiaryDailyFilePath(ctx.sourcePath) ?? undefined;
    for (const pEl of qsa<HTMLParagraphElement>(elNode, "p")) {
      const lead = pEl.firstChild;
      if (!lead || lead.nodeType !== Node.TEXT_NODE) continue;
      const clock = clockPrefix(pEl.textContent ?? "", diaryFallback);
      if (!clock || clock.length > (lead.nodeValue?.length ?? 0)) continue;
      // Replace just the leading date/time text. Keep Obsidian's original clickable #tag nodes.
      (lead as Text).splitText(clock.length);
      pEl.addClass("xpkm-std-timestamp-p");
      lead.replaceWith(
        buildClockTimestampBadge(clock.hit, {
          onLocate: () => {
            void host.tlPage({ dateISO: clock.hit.dateISO, focus: true });
          },
        }),
      );
    }

    const file = host.af(ctx.sourcePath);
    const cache = file instanceof TFile ? host.mc(file) : null;
    const fmDate =
      typeof cache?.frontmatter?.created === "string"
        ? cache.frontmatter.created
        : typeof cache?.frontmatter?.date === "string"
          ? cache.frontmatter.date
          : null;

    const ANNUAL_BAR_MONTHS: readonly [number, number, string, string][] = [
      [0, 310, "#cfe2f3", "January"],
      [320, 280, "#a2b1c9", "February"],
      [610, 310, "#76a5af", "March"],
      [930, 300, "#93c47d", "April"],
      [1240, 310, "#6aa84f", "May"],
      [1560, 300, "#8fce00", "June"],
      [1870, 310, "#ffd966", "July"],
      [2190, 310, "#f1c232", "August"],
      [2510, 300, "#ce7e00", "September"],
      [2820, 310, "#e06666", "October"],
      [3140, 300, "#f4cccc", "November"],
      [3450, 310, "#eeeeee", "December"],
    ];

    const buildProgressWidget = (dayNum: number | null): HTMLElement => {
      const metrics = resolveAnnualTimelineMetrics(dayNum, ctx.sourcePath, fmDate);
      const card = createDiv({
        cls: "xpkm-suite xpkm-annual-progress is-rainbow-bar",
        attr: { "data-xpkm-year-progress": metrics.percentage },
      });
      card.style.setProperty("--xpkm-year-progress", `${metrics.percentage}%`);
      setTip(
        card,
        `${metrics.year} 年度时间轴 · 第 ${metrics.dayOfYear} / ${metrics.totalDays} 天 (${metrics.percentage}%)`,
      );

      const ratio = Math.max(0, Math.min(1, (metrics.dayOfYear - 0.5) / Math.max(1, metrics.totalDays)));
      const tickX = Math.max(2, Math.min(3744, Math.round(ratio * 3760) - 7));

      const shapes: ["path" | "circle" | "rect", Record<string, string>][] = [];
      for (const [x, w, fill] of ANNUAL_BAR_MONTHS) {
        shapes.push(["rect", { x: String(x), y: "0", width: String(w), height: "26", rx: "2", fill }]);
      }
      shapes.push(["rect", { x: String(tickX), y: "-3", width: "15", height: "32", rx: "3", fill: "#ff2424" }]);

      const svg = mkSvg(card, "0 -20 3760 128", shapes, "xpkm-annual-rainbow-svg");
      const NS = "http://www.w3.org/2000/svg";
      for (const [x, , , label] of ANNUAL_BAR_MONTHS) {
        const txt = document.createElementNS(NS, "text");
        txt.setAttribute("x", String(x));
        txt.setAttribute("y", "82");
        txt.setAttribute("class", "xpkm-annual-month-lbl");
        txt.textContent = label;
        svg.appendChild(txt);
      }
      return card;
    };

    for (const field of qsa(elNode, ".dataview.inline-field")) {
      if (isInsideCodeContext(field)) continue;
      const keyText = field.querySelector(".inline-field-key")?.textContent?.trim() ?? "";
      const valText = field.querySelector(".inline-field-value")?.textContent?.trim() ?? "";
      const m = keyText.match(/^timeline(\d*)$/i);
      if (m && valText.toLowerCase() === "timeline") {
        const widget = buildProgressWidget(m[1] ? Number(m[1]) : null);
        field.replaceWith(widget);
        ctx.addChild(new MarkdownRenderChild(widget));
      }
    }

    const walker = document.createTreeWalker(elNode, NodeFilter.SHOW_TEXT);
    const textMatches: [Text, string, number | null][] = [];
    let current: Node | null;
    while ((current = walker.nextNode())) {
      if (
        !current.parentElement ||
        current.parentElement.closest(`${CODE_CONTEXT_SELECTOR}, .xpkm-annual-progress`)
      ) {
        continue;
      }
      const match = (current.nodeValue ?? "").match(/\[timeline(\d*)::timeline\]|\[timeline\]/i);
      if (match) textMatches.push([current as Text, match[0], match[1] ? Number(match[1]) : null]);
    }

    for (const [node, raw, dayNum] of textMatches) {
      const full = node.nodeValue ?? "";
      const idx = full.indexOf(raw);
      if (idx < 0) continue;
      const before = full.slice(0, idx);
      const after = full.slice(idx + raw.length);
      const widget = buildProgressWidget(dayNum);
      const frag = document.createDocumentFragment();
      if (before.trim()) frag.appendChild(document.createTextNode(before));
      frag.appendChild(widget);
      if (after.trim()) frag.appendChild(document.createTextNode(after));
      node.replaceWith(frag);
      ctx.addChild(new MarkdownRenderChild(widget));
    }
  }, -50);

  host.pl.registerMarkdownPostProcessor((elNode, ctx) => {
    if (!isActive() || !host.on("todo-timeline") || host.blk(ctx.sourcePath)) return;
    unwrapInlineCodeTimelineFields(elNode);
  }, 200);
}

export class TodoTimelineModule implements XpkmModule {
  readonly id = "todo-timeline" as const;
  readonly name = "M2 · 日历时间轴";
  readonly description = "右侧日历热力图、多轨 #todo 与 diary/ 单日分期聚合、动态分页时间轴主视图。";

  #h: XpkmSuiteHost;
  #rb: HTMLElement | null = null;
  #on = false;
  #bd = false;

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  load(): void {
    this.#on = true;
    this.#rb = this.#h.pl.addRibbonIcon("calendar-check", "日历时间轴", () => {
      void this.#h.todo({ focus: true });
    });
    if (!this.#bd) {
      this.#bd = true;
      bindAnnualProgressPostProcessor(this.#h, () => this.#on);
    }
  }

  unload(): void {
    this.#on = false;
    this.#rb?.remove();
    this.#rb = null;
  }

  async open(options?: { dateISO?: string; focus?: boolean }): Promise<void> {
    if (!this.#h.on("todo-timeline")) {
      toast("日历与时间轴模块已在设置中关闭");
      return;
    }
    const workspace = this.#h.app.workspace;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_TODO)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf("split");
      await leaf.setViewState({
        type: VIEW_TYPE_TODO,
        active: Boolean(options?.focus),
      });
    }
    if (options?.focus !== false) {
      await workspace.revealLeaf(leaf);
    }
    if (options?.dateISO && leaf.view instanceof XpkmTodoTimelineView) {
      leaf.view.focusDate(options.dateISO);
    }
  }

  async openPage(options?: {
    track?: TimelineTrack;
    dateISO?: string;
    focus?: boolean;
  }): Promise<void> {
    if (!this.#h.on("todo-timeline")) {
      toast("日历与时间轴模块已在设置中关闭");
      return;
    }
    const targetTrack = options?.track ?? resolveEffectiveTrack(this.#h);
    const workspace = this.#h.app.workspace;
    let leaf =
      workspace
        .getLeavesOfType(VIEW_TYPE_TIMELINE_PAGE)
        .find((l) => l.getRoot() === workspace.rootSplit) ??
      workspace.getLeavesOfType(VIEW_TYPE_TIMELINE_PAGE)[0] ??
      null;

    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({
        type: VIEW_TYPE_TIMELINE_PAGE,
        active: options?.focus !== false,
        state: { track: targetTrack },
      });
    }
    if (options?.focus !== false) {
      await workspace.revealLeaf(leaf);
    }
    if (leaf.view instanceof XpkmTimelinePageView) {
      await leaf.view.focusTrackAndDate(targetTrack, options?.dateISO);
    }
  }
}
