import type { App, TFile } from "obsidian";
import type { TimelineSplitPeriod } from "../types.ts";
import { DiaryScope, diaryKind } from "./diary-scope.ts";
import { writeDiaryEntry } from "./diary-writer.ts";
import {
  formatDateISO,
  formatDateTimeISO,
  formatThinoTimestamp,
  formatTimelinePeriodFolder,
  getISOWeekInfo,
  getYesterdayISO,
  normalizeVaultPath,
  parseFlexibleTimestamp,
  stripObsidianNoise,
} from "../utils/markdown.ts";

export interface DiaryShardConfig {
  enabled: boolean;
  splitPeriod: TimelineSplitPeriod;
}

export function isDiaryDailyFilePath(filePath: string): string | null {
  const norm = normalizeVaultPath(filePath);
  const m = norm.match(/(?:^|\/)diary\/(?:[^/]+\/)*(\d{4}-\d{2}-\d{2})\.md$/i);
  return m ? m[1] : null;
}

export function computeDiaryRootDir(trackPath: string): string {
  const norm = normalizeVaultPath(trackPath);
  if (!norm || /^todo-timeline\.md$/i.test(norm)) return "diary";
  const diarySegMatch = norm.match(/^(.*?)(?:^|\/)diary(?:\/.*)?$/i);
  if (diarySegMatch) {
    const prefix = diarySegMatch[1].replace(/\/+$/, "");
    return prefix ? `${prefix}/diary` : "diary";
  }
  if (/\.md$/i.test(norm)) {
    const slashIdx = norm.lastIndexOf("/");
    const dir = slashIdx >= 0 ? norm.slice(0, slashIdx) : "";
    return dir ? `${dir}/diary` : "diary";
  }
  return `${norm}/diary`;
}

export function computeDiaryDailyPath(
  trackPath: string,
  dateISO: string,
  splitPeriod: TimelineSplitPeriod = "month",
): string {
  const root = computeDiaryRootDir(trackPath);
  const folder = formatTimelinePeriodFolder(dateISO, splitPeriod);
  return folder ? `${root}/${folder}/${dateISO}.md` : `${root}/${dateISO}.md`;
}

export function resolveTrackScanPaths(rawPaths: readonly string[], onlyDiary?: boolean): string[] {
  const clean = rawPaths.filter(Boolean);
  if (!onlyDiary) return [...new Set(clean)];
  const mapped = clean.map((p, idx) =>
    idx === 0 && !/\.md$/i.test(p) ? computeDiaryRootDir(p) : p,
  );
  return [...new Set(mapped)];
}

export function createDiaryDailySkeleton(
  dateISO: string = formatDateISO(),
  eol: "\r\n" | "\n" = "\n",
  now: Date = new Date(),
): string {
  const stamp = formatDateTimeISO(now);
  return [
    "---",
    "type: diary",
    "status: current",
    `created: ${stamp}`,
    `updated: ${stamp}`,
    `summary: ${dateISO} 每日日记与待办记录。`,
    "tags:",
    "  - diary",
    "---",
    "",
    `# ${dateISO}`,
    "",
    "## 📋 待办清单",
    "",
    "#todo",
    "",
    "## 💡 MEMO",
    "",
    "#memo",
    "",
    "## 每日总结",
    "",
  ].join(eol);
}

const ZH_WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
const ZH_MONTHS_LONG = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];

export function renderDiaryTemplateVariables(
  templateRaw: string,
  dateISO: string,
  now: Date = new Date(),
  trackLabel = "",
): string {
  const [yStr, mStr, dStr] = dateISO.split("-");
  const y = Number(yStr) || now.getFullYear();
  const m = Number(mStr) || now.getMonth() + 1;
  const d = Number(dStr) || now.getDate();
  const targetDt = new Date(y, m - 1, d);
  const jan1 = new Date(y, 0, 1);
  const dayOfYear = Math.max(1, Math.round((targetDt.getTime() - jan1.getTime()) / 86_400_000) + 1);
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const mmPad = String(m).padStart(2, "0");
  const ddPad = String(d).padStart(2, "0");
  const weekday = ZH_WEEKDAYS[targetDt.getDay()] ?? "";
  const monthLong = ZH_MONTHS_LONG[(m - 1 + 12) % 12] ?? `${m}月`;

  return templateRaw
    .replace(/\{\{\s*title\s*\}\}/gi, dateISO)
    .replace(/\{\{\s*track\s*\}\}/gi, trackLabel)
    .replace(/\{\{\s*weekday\s*\}\}/gi, weekday)
    .replace(/\{\{\s*time(?::([^}]+))?\s*\}\}/gi, (_f, fmt?: string) =>
      (fmt ?? "HH:mm:ss").trim() === "HH:mm" ? `${hh}:${mm}` : `${hh}:${mm}:${ss}`,
    )
    .replace(/\{\{\s*date(?::([^}]+))?\s*\}\}/gi, (_f, fmt?: string) => {
      const f = (fmt ?? "YYYY-MM-DD").trim();
      if (f === "MMMM") return monthLong;
      if (f === "MMM") return `${m}月`;
      if (f === "DD") return ddPad;
      if (f === "D") return String(d);
      if (f.toUpperCase() === "DDD") return String(dayOfYear);
      if (f === "dddd") return weekday;
      if (f === "YYYY") return String(y);
      if (f === "MM") return mmPad;
      if (f === "YYYY/MM/DD") return `${y}/${mmPad}/${ddPad}`;
      return `${y}-${mmPad}-${ddPad}`;
    });
}

export type TaskStatusCategory = "todo" | "doing" | "done" | "cancelled";
export type TaskMarkerChar = " " | "/" | "x" | "!" | "?" | "*" | "-";

export interface TaskLocator {
  filePath: string;
  date: string;
  blockId?: string;
  timestamp?: string;
  lineNumber: number;
  rawLine: string;
  markerChar: TaskMarkerChar;
  textFingerprint: string;
  parentFingerprints: string[];
  isPlainBullet?: boolean;
}

export interface ParseTimelineOptions {
  allowPlainTodoLists?: boolean;
  requireTodoAnchor?: boolean;
  strictTodoAnchor?: boolean;
  defaultDate?: string;
  defaultSortTimestampMs?: number;
  frontmatterHasTodo?: boolean;
}

export function hasTodoTag(tags: readonly string[]): boolean {
  return tags.some((t) => /^#todo(?:\/|$)/i.test(t));
}

export interface TodoTask {
  id: string;
  filePath: string;
  date: string;
  blockId?: string;
  timestamp?: string;
  sortTimestampMs?: number;
  lineNumber: number;
  subtreeEndLine: number;
  depth: number;
  indentColumns: number;
  inQuote: boolean;
  markerChar: TaskMarkerChar;
  status: TaskStatusCategory;
  rawText: string;
  cleanText: string;
  completedDate?: string;
  tags: string[];
  children: TodoTask[];
  locator: TaskLocator;
}

export interface SummaryBlock {
  date: string;
  title: string;
  bodyLines: string[];
  startLine: number;
  endLine: number;
  blockId?: string;
}

export interface MemoEntry {
  date: string;
  sourceFilePath: string;
  lineNumber: number;
  endLine: number;
  timestamp?: string;
  timePart?: string;
  tags: string[];
  bodyLines: string[];
  pending: boolean;
  rawLines: string[];
}

export interface ParsedStandaloneTimestamp {
  normalizedStamp: string;
  dateISO: string;
  timePart: string;
  timeMs: number;
}

export function parseStandaloneTimestampLine(
  rawLine: string,
  fallbackDateISO?: string,
): ParsedStandaloneTimestamp | null {
  const tr = rawLine.trim();
  if (!tr || tr.startsWith("#") || tr.startsWith(">") || tr.startsWith("-")) return null;
  const fullMatch = tr.match(
    /^(?:🕒\s*)?`?((\d{4})[-/](\d{2})[-/](\d{2})\s+(\d{2}:\d{2}(?::\d{2})?))`?$/u,
  );
  if (fullMatch) {
    const dateISO = `${fullMatch[2]}-${fullMatch[3]}-${fullMatch[4]}`;
    const timePart = fullMatch[5].length === 5 ? `${fullMatch[5]}:00` : fullMatch[5];
    const normalizedStamp = `${dateISO} ${timePart}`;
    const parsed = parseFlexibleTimestamp(normalizedStamp);
    if (!parsed) return null;
    return {
      normalizedStamp,
      dateISO,
      timePart,
      timeMs: parsed.timeMs,
    };
  }
  if (fallbackDateISO && /^\d{4}-\d{2}-\d{2}$/.test(fallbackDateISO)) {
    const timeOnly = tr.match(/^(?:🕒\s*)?`?(\d{2}:\d{2}:\d{2})`?$/u);
    if (timeOnly) {
      const timePart = timeOnly[1];
      const normalizedStamp = `${fallbackDateISO} ${timePart}`;
      const parsed = parseFlexibleTimestamp(normalizedStamp);
      if (parsed) {
        return {
          normalizedStamp,
          dateISO: fallbackDateISO,
          timePart,
          timeMs: parsed.timeMs,
        };
      }
    }
  }
  return null;
}

export interface ThinoBlock {
  date: string;
  calloutType: "thino" | "timeline";
  timestamp?: string;
  blockId?: string;
  thinoType?: string;
  tags: string[];
  startLine: number;
  endLine: number;
  rootTasks: TodoTask[];
}

export interface TimelineEntryGroup {
  id: string;
  date: string;
  sourceFilePath: string;
  lineNumber: number;
  timestamp?: string;
  timePart?: string;
  sortTimestampMs: number;
  orderIndex: number;
  tags: string[];
  rootTasks: TodoTask[];
}

export interface TimelineDaySection {
  date: string;
  sourceFilePath?: string;
  entryTime?: string;
  hasDiaryProse?: boolean;
  headingLine: number;
  endLine: number;
  thinoBlocks: ThinoBlock[];
  entries: TimelineEntryGroup[];
  memos: MemoEntry[];
  summaries: SummaryBlock[];
  rootTasks: TodoTask[];
  allTasks: TodoTask[];
  tags: string[];
}

export interface TimelineDocument {
  filePath: string;
  eol: "\r\n" | "\n";
  hasFrontmatter: boolean;
  frontmatterEndLine: number;
  hasTimelineType: boolean;
  days: TimelineDaySection[];
  allRootTasks: TodoTask[];
  allMemos: MemoEntry[];
  allTasks: TodoTask[];
  allTags: string[];
  lineCount: number;
}

export interface ArchivedSectionEntry {
  date: string;
  rawLines: string[];
  exactText: string;
}

export interface ArchiveFilePlan {
  year: number;
  archivePath: string;
  sectionDates: string[];
  sections: ArchivedSectionEntry[];
  sectionsText: string;
}

export interface YearlyArchivePlan {
  remainingActiveContent: string;
  archives: ArchiveFilePlan[];
  movedSectionCount: number;
}

export function markerToStatus(marker: string): TaskStatusCategory {
  switch (marker.toLowerCase()) {
    case "x":
      return "done";
    case "/":
      return "doing";
    case "-":
      return "cancelled";
    default:
      return "todo";
  }
}

export function normalizeMarkerChar(marker: string): TaskMarkerChar {
  const lower = marker.toLowerCase();
  if (lower === "x") return "x";
  if (marker === "/" || marker === "!" || marker === "?" || marker === "*" || marker === "-") {
    return marker;
  }
  return " ";
}

export function computeTaskFingerprint(rawTaskBody: string): string {
  return stripObsidianNoise(rawTaskBody.replace(/\s*✅\s*\d{4}-\d{2}-\d{2}\s*$/u, ""))
    .replace(/\s+/g, " ")
    .trim();
}

export function extractInlineTags(text: string): string[] {
  const cleaned = text.replace(/`[^`]*`/g, " ").replace(/%%[\s\S]*?%%/g, " ");
  const tags: string[] = [];
  const regex = /(?:^|\s)(#[\p{L}\p{N}_\-/]+)/gu;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(cleaned)) !== null) {
    const tag = m[1];
    if (/^#[0-9a-fA-F]{3,8}$/.test(tag)) continue;
    if (!tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

function generateBlockHexId(): string {
  const bytes = new Uint8Array(8);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 8; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function measureIndentColumns(indentStr: string): number {
  let cols = 0;
  for (const ch of indentStr) {
    if (ch === "\t") cols += 4;
    else if (ch === " ") cols += 1;
  }
  return cols;
}

interface ParsedTaskLine {
  inQuote: boolean;
  quotePrefix: string;
  indentStr: string;
  indentCols: number;
  bullet: string;
  markerChar: TaskMarkerChar;
  body: string;
  isPlain?: boolean;
}

function splitQuotePrefix(line: string): { inQuote: boolean; quotePrefix: string; rest: string } {
  const m = line.match(/^([ \t]*>)(.*)$/);
  if (!m) return { inQuote: false, quotePrefix: "", rest: line };
  let quotePrefix = m[1];
  let rest = m[2];
  if (rest.startsWith(" ")) {
    quotePrefix += " ";
    rest = rest.slice(1);
  }
  return { inQuote: true, quotePrefix, rest };
}

export function parseTaskLine(line: string): ParsedTaskLine | null {
  const { inQuote, quotePrefix, rest } = splitQuotePrefix(line);
  const taskMatch = rest.match(/^([ \t]*)([-*+]|\d+\.)\s+\[([ xX/!?\-])\](?:\s+(.*))?$/);
  if (!taskMatch) return null;

  return {
    inQuote,
    quotePrefix,
    indentStr: taskMatch[1],
    indentCols: measureIndentColumns(taskMatch[1]),
    bullet: taskMatch[2],
    markerChar: normalizeMarkerChar(taskMatch[3]),
    body: taskMatch[4] ?? "",
  };
}

function parsePlainListLine(line: string): ParsedTaskLine | null {
  const { inQuote, quotePrefix, rest } = splitQuotePrefix(line);
  const m = rest.match(/^([ \t]*)([-*+]|\d+\.)\s+(?!\[[ xX/!?\-]\]\s)(.+)$/);
  if (!m) return null;
  return {
    inQuote,
    quotePrefix,
    indentStr: m[1],
    indentCols: measureIndentColumns(m[1]),
    bullet: m[2],
    markerChar: " ",
    body: m[3],
    isPlain: true,
  };
}

// Legacy MEMO entries put metadata on its own list row. Keep this separate
// from the editor's timestamp widget, which replaces an entire source line.
export function parseEntryMarker(line: string, date: string) {
  const body = line.trim().replace(/^(?:[-*+]|\d+\.)\s+(?:\[[ xX/!?-]\]\s+)?/, "");
  const tags = body.includes("#") ? extractInlineTags(body) : [];
  const rest = tags.length
    ? body.replace(/(?:^|\s)#[\p{L}\p{N}_\-/]+(?=\s|$)/gu, "").trim()
    : body;
  if (!rest) return tags.length ? { tags, stamp: null } : null;
  const clock = rest.replace(/^(?:🕒\s*)?`?([01]\d|2[0-3]):([0-5]\d)`?$/u, "$1:$2:00");
  const stamp = parseStandaloneTimestampLine(clock, date);
  return stamp ? { tags, stamp } : null;
}

export function parseTimelineDocument(
  rawContent: string,
  filePath = "work/todo-timeline.md",
  options?: ParseTimelineOptions,
): TimelineDocument {
  const eol: "\r\n" | "\n" = rawContent.includes("\r\n") ? "\r\n" : "\n";
  const cleanContent = rawContent.replace(/^\uFEFF/, "");
  const lines = cleanContent === "" ? [] : cleanContent.split(/\r?\n/);

  let hasFrontmatter = false;
  let frontmatterEndLine = -1;
  let hasTimelineType = false;
  let fmHasTodo = Boolean(options?.frontmatterHasTodo);
  let fmInTags = false;
  let fmDateFallback = "";
  let fmSortTimestampMs = 0;
  let fmHasUpdatedStamp = false;
  let fmCreatedTimePart = "";

  if (lines.length > 0 && lines[0].trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      const fl = lines[i];
      if (fl.trim() === "---" || fl.trim() === "...") {
        hasFrontmatter = true;
        frontmatterEndLine = i;
        break;
      }
      if (/^\s*type\s*:\s*["']?timeline["']?\s*(?:#.*)?$/i.test(fl)) {
        hasTimelineType = true;
      }
      if (/^\s*(?:cssclasses|cssclass)\s*:.*\btimeline\b/i.test(fl)) {
        hasTimelineType = true;
      }
      const tsFieldMatch = fl.match(/^\s*(updated|created|date)\s*:\s*(.+)$/i);
      if (tsFieldMatch) {
        const keyLow = tsFieldMatch[1].toLowerCase();
        const rawVal = tsFieldMatch[2].trim();
        const parsedTs = parseFlexibleTimestamp(rawVal);
        if (keyLow === "created") {
          const tmMatch = rawVal.match(/(\d{2}:\d{2}(?::\d{2})?)/);
          if (tmMatch) fmCreatedTimePart = tmMatch[1].length === 5 ? `${tmMatch[1]}:00` : tmMatch[1];
        }
        if (parsedTs && (keyLow === "updated" || (!fmHasUpdatedStamp && !fmDateFallback))) {
          fmDateFallback = parsedTs.dateISO;
          fmSortTimestampMs = parsedTs.timeMs;
          if (keyLow === "updated") fmHasUpdatedStamp = true;
        }
      }
      if (/^\s*tags\s*:/i.test(fl)) {
        fmInTags = true;
        if (/(?:^|[\s,\[#"'])todo(?:\/|[\s,\]"']|$)/i.test(fl.replace(/^\s*tags\s*:/i, ""))) {
          fmHasTodo = true;
        }
      } else if (fmInTags) {
        if (/^\s*-\s*["']?#?todo(?:\/|\b)/i.test(fl)) fmHasTodo = true;
        else if (!/^\s+-/.test(fl) && fl.trim() !== "") fmInTags = false;
      }
    }
  }
  const diaryDate = isDiaryDailyFilePath(filePath);
  const fallbackDate = options?.defaultDate || diaryDate || fmDateFallback || formatDateISO();
  const docSortTimestampMs = fmSortTimestampMs || options?.defaultSortTimestampMs || 0;
  const allowPlain = options?.allowPlainTodoLists ?? true;
  const requireTodo =
    Boolean(diaryDate || options?.strictTodoAnchor) || (Boolean(options?.requireTodoAnchor) && !hasTimelineType);

  const days: TimelineDaySection[] = [];
  const allRootTasks: TodoTask[] = [];
  const allTasks: TodoTask[] = [];
  const tagSet = new Set<string>();

  let currentDay = null as TimelineDaySection | null;
  let currentThino = null as ThinoBlock | null;
  let currentThinoEntry = null as TimelineEntryGroup | null;
  let currentPlainEntry = null as TimelineEntryGroup | null;
  let currentSummary = null as SummaryBlock | null;
  let entryOrderSeq = 0;
  let taskStack: TodoTask[] = [];

  const ensureDay = (dateStr: string, lineIdx: number): TimelineDaySection => {
    if (currentDay && currentDay.date === dateStr) return currentDay;
    if (currentDay) {
      currentDay.endLine = Math.max(currentDay.headingLine, lineIdx - 1);
    }
    currentPlainEntry = null;
    currentDay = {
      date: dateStr,
      sourceFilePath: filePath,
      headingLine: lineIdx,
      endLine: lines.length - 1,
      thinoBlocks: [],
      entries: [],
      memos: [],
      summaries: [],
      rootTasks: [],
      allTasks: [],
      tags: [],
    };
    days.push(currentDay);
    return currentDay;
  };

  const closeActiveBlocks = (endLineIdx: number) => {
    if (currentThino) {
      currentThino.endLine = Math.max(currentThino.startLine, endLineIdx);
      currentThino = null;
      currentThinoEntry = null;
    }
    if (currentSummary) {
      currentSummary.endLine = Math.max(currentSummary.startLine, endLineIdx);
      currentSummary = null;
    }
    taskStack = [];
  };

  const extendActiveTaskSubtree = (lineIdx: number) => {
    for (const ancestor of taskStack) {
      ancestor.subtreeEndLine = lineIdx;
    }
  };

  const startScanLine = hasFrontmatter ? frontmatterEndLine + 1 : 0;
  let inCodeFence = false;
  let todoHeadingLvl = 0;
  let todoHeadingTags: string[] = [];
  let todoParaActive = false;
  let todoParaTags: string[] = [];
  let todoParaExplicitTags = false;
  let todoParaAllowance = 0;
  let sectionTodoTags: string[] = [];
  let inTodoSection = false;
  let pendingPlainTs: (ParsedStandaloneTimestamp & { line: number; allowance: number }) | null = null;
  let sawDiaryProse = false;
  let diaryTopHeadingLine = startScanLine;
  const diary = diaryDate ? new DiaryScope(filePath, diaryDate, lines, fmHasTodo, (memo) => {
    ensureDay(memo.date, memo.lineNumber).memos.push(memo);
  }) : undefined;

  for (let i = startScanLine; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const unquoted = line.replace(/^[ \t]*> ?/, "");
    const unquotedTrimmed = unquoted.trim();

    if (/^(`{3,}|~{3,})/.test(unquotedTrimmed)) {
      inCodeFence = !inCodeFence;
      if (currentSummary && /^\s*>/.test(line)) {
        currentSummary.endLine = i;
        currentSummary.bodyLines.push(unquoted);
      } else if (currentThino && /^\s*>/.test(line)) {
        currentThino.endLine = i;
        if (taskStack.length > 0) extendActiveTaskSubtree(i);
      }
      continue;
    }
    if (inCodeFence) {
      if (currentSummary && /^\s*>/.test(line)) {
        currentSummary.endLine = i;
        currentSummary.bodyLines.push(unquoted);
      } else if (currentThino && /^\s*>/.test(line)) {
        currentThino.endLine = i;
        if (taskStack.length > 0) extendActiveTaskSubtree(i);
      }
      continue;
    }

    const dateHeadingMatch = trimmed.match(/^(#{1,6})\s+(\d{4}-\d{2}-\d{2})(?:\s+(.*))?$/);
    if (dateHeadingMatch && (dateHeadingMatch[1] === "#" || !dateHeadingMatch[3] || hasTodoTag(extractInlineTags(trimmed)))) {
      const hLvl = dateHeadingMatch[1].length;
      const dhTags = extractInlineTags(trimmed);
      diary?.heading(hLvl, trimmed, dhTags);
      if (hasTodoTag(dhTags)) {
        todoHeadingLvl = hLvl;
        todoHeadingTags = dhTags;
      } else if (todoHeadingLvl > 0 && hLvl <= todoHeadingLvl) {
        todoHeadingLvl = 0;
        todoHeadingTags = [];
      }
      todoParaActive = false;
      todoParaTags = [];
      todoParaExplicitTags = false;
      sectionTodoTags = todoHeadingLvl > 0 ? [...todoHeadingTags] : [];
      inTodoSection = todoHeadingLvl > 0;
      pendingPlainTs = null;
      currentPlainEntry = null;
      closeActiveBlocks(i - 1);
      ensureDay(dateHeadingMatch[2], i);
      continue;
    }

    const genericHeading = unquotedTrimmed.match(/^(#{1,6})\s+(.+)$/);
    if (genericHeading) {
      closeActiveBlocks(i - 1);
      currentPlainEntry = null;
      pendingPlainTs = null;
      const hLvl = genericHeading[1].length;
      const hTags = extractInlineTags(genericHeading[2]);
      diary?.heading(hLvl, genericHeading[2], hTags);
      if (hasTodoTag(hTags)) {
        todoHeadingLvl = hLvl;
        todoHeadingTags = hTags;
        sectionTodoTags = [...hTags];
        inTodoSection = true;
        for (const t of hTags) tagSet.add(t);
      } else {
        if (todoHeadingLvl > 0 && hLvl <= todoHeadingLvl) {
          todoHeadingLvl = 0;
          todoHeadingTags = [];
        }
        sectionTodoTags = todoHeadingLvl > 0 ? [...todoHeadingTags] : [];
        inTodoSection = todoHeadingLvl > 0;
        if (
          diaryDate &&
          genericHeading[2].trim() !== diaryDate &&
          !/^(?:📋\s*|💡\s*|📊\s*)?(?:今日待办|待办清单|每日总结|MEMO|随记与思考)(?:\s+#.*)?$/i.test(genericHeading[2].trim())
        ) {
          sawDiaryProse = true;
        }
      }
      todoParaActive = false;
      todoParaTags = [];
      todoParaExplicitTags = false;
      continue;
    }

    const calloutMatch = line.match(
      /^\s*>\s*\[!(thino|timeline|summary)(?:\|[^\]]*)?\][-+]?\s*(.*)$/i,
    );
    if (calloutMatch) {
      diary?.reset();
      closeActiveBlocks(i - 1);
      currentPlainEntry = null;
      pendingPlainTs = null;
      todoParaActive = false;
      inTodoSection = false;
      const kind = calloutMatch[1].toLowerCase();
      const restHeader = calloutMatch[2] ?? "";
      const idMatch = restHeader.match(/\[id::([^\]]+)\]/i);
      const blockId = idMatch ? idMatch[1].trim() : undefined;

      const tsDateMatch = restHeader.match(/(\d{4})[/-](\d{2})[/-](\d{2})/);
      const inferredDate =
        currentDay?.date ??
        (tsDateMatch ? `${tsDateMatch[1]}-${tsDateMatch[2]}-${tsDateMatch[3]}` : fallbackDate);
      const day = ensureDay(inferredDate, currentDay ? currentDay.headingLine : i);

      if (kind === "summary") {
        currentSummary = {
          date: day.date,
          title: stripObsidianNoise(restHeader) || `每日总结 · ${day.date}`,
          bodyLines: [],
          startLine: i,
          endLine: i,
          blockId,
        };
        day.summaries.push(currentSummary);
      } else {
        const tsMatch = restHeader.match(/(\d{4}[/-]\d{2}[/-]\d{2}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)/);
        const typeMatch = restHeader.match(/\[(?:type|thinoType)::([^\]]+)\]/i);
        const headerTags = extractInlineTags(restHeader);
        for (const t of headerTags) {
          tagSet.add(t);
          if (!day.tags.includes(t)) day.tags.push(t);
        }
        const rawTs = tsMatch ? tsMatch[1] : undefined;
        const parsedThinoTs = rawTs ? parseFlexibleTimestamp(rawTs) : null;
        const tmPartMatch = rawTs?.match(/(\d{2}:\d{2}(?::\d{2})?)/);
        currentThino = {
          date: day.date,
          calloutType: kind as "thino" | "timeline",
          timestamp: rawTs,
          blockId,
          thinoType: typeMatch ? typeMatch[1].trim() : undefined,
          tags: [...headerTags],
          startLine: i,
          endLine: i,
          rootTasks: [],
        };
        day.thinoBlocks.push(currentThino);
        currentThinoEntry = {
          id: `${filePath}:${day.date}:thino:${blockId ?? i}`,
          date: day.date,
          sourceFilePath: filePath,
          lineNumber: i,
          timestamp: rawTs,
          timePart: tmPartMatch ? (tmPartMatch[1].length === 5 ? `${tmPartMatch[1]}:00` : tmPartMatch[1]) : undefined,
          sortTimestampMs: parsedThinoTs?.timeMs ?? docSortTimestampMs,
          orderIndex: entryOrderSeq++,
          tags: [...headerTags],
          rootTasks: [],
        };
        day.entries.push(currentThinoEntry);
      }
      continue;
    }

    if (trimmed === "") {
      closeActiveBlocks(i - 1);
      if (diary) {
        // A quoted legacy timeline declaration cannot escape its callout.
        todoParaActive = false;
        todoParaTags = [];
        continue;
      }
      if (todoParaActive) {
        if (todoParaAllowance > 0) todoParaAllowance--;
        else {
          todoParaActive = false;
          todoParaTags = [];
          todoParaExplicitTags = false;
        }
      }
      if (pendingPlainTs) {
        if (pendingPlainTs.allowance > 0) pendingPlainTs.allowance--;
        else pendingPlainTs = null;
      }
      continue;
    }

    const isBlockquoteLine = /^\s*>/.test(line);
    if (!isBlockquoteLine && (currentThino || currentSummary)) {
      closeActiveBlocks(i - 1);
      if (diary) {
        todoParaActive = false;
        todoParaTags = [];
      }
    }

    if (currentSummary && isBlockquoteLine) {
      currentSummary.endLine = i;
      currentSummary.bodyLines.push(unquoted);
      continue;
    }

    if (currentThino && isBlockquoteLine) {
      currentThino.endLine = i;
    }

    // Consume metadata before plain-list matching. A newer time replaces an
    // unused one; only an actual task creates an entry or a parent task.
    const marker = !isBlockquoteLine && parseEntryMarker(trimmed, currentDay?.date ?? fallbackDate);
    if (marker) {
      const { stamp, tags } = marker;
      taskStack = [];
      currentPlainEntry = null;
      if (diary) {
        diary.marker(i, stamp, tags);
        pendingPlainTs = stamp ? { ...stamp, line: i, allowance: 0 } : null;
        continue;
      }
      if (stamp) {
        if (!diaryDate && stamp.dateISO !== (currentDay?.date ?? fallbackDate)) ensureDay(stamp.dateISO, i);
        pendingPlainTs = { ...stamp, line: i, allowance: 3 };
      }
      if (hasTodoTag(tags) || inTodoSection || fmHasTodo || todoHeadingLvl > 0 || todoParaActive) {
        if (tags.length) {
          sectionTodoTags = hasTodoTag(tags) ? tags : ["#todo", ...tags];
          for (const tag of sectionTodoTags) tagSet.add(tag);
        }
        todoParaActive = true;
        todoParaTags = sectionTodoTags.length ? [...sectionTodoTags] : ["#todo"];
        todoParaExplicitTags = sectionTodoTags.length > 0;
        todoParaAllowance = 3;
        inTodoSection = true;
      }
      continue;
    }

    if (diary && !isBlockquoteLine && /^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      diary.reset();
      taskStack = [];
      currentPlainEntry = null;
      pendingPlainTs = null;
      continue;
    }
    const parsedCandidate = parseTaskLine(line) ?? (allowPlain ? parsePlainListLine(line) : null);
    if (diary && !currentThino && !currentSummary && !isBlockquoteLine) {
      const localTags = extractInlineTags(parsedCandidate?.body ?? trimmed);
      const isChildTask = taskStack.some(t => t.indentColumns < (parsedCandidate?.indentCols ?? 0));
      const kind = diaryKind(localTags) ?? diary.kind;
      if (!isChildTask && kind === "memo") {
        taskStack = [];
        diary.collect(i, localTags);
        continue;
      }
      diary.interrupt();
    }
    if (parsedCandidate) {
      const candidateFingerprint = computeTaskFingerprint(parsedCandidate.body);
      if (!parsedCandidate.isPlain && candidateFingerprint === "") {
        // Skip empty template cursor placeholder `- [ ] ` without breaking `#todo` scope or emitting a blank ghost task
        if (todoParaActive || inTodoSection || todoHeadingLvl > 0 || fmHasTodo) {
          inTodoSection = true;
          if (todoParaActive) todoParaAllowance = Math.max(todoParaAllowance, 1);
        }
        pendingPlainTs = null;
        continue;
      }
      const candidateStack = [...taskStack];
      while (
        candidateStack.length > 0 &&
        (candidateStack[candidateStack.length - 1].inQuote !== parsedCandidate.inQuote ||
          candidateStack[candidateStack.length - 1].indentColumns >= parsedCandidate.indentCols)
      ) {
        candidateStack.pop();
      }

      const inlineTags = extractInlineTags(parsedCandidate.body);
      const thinoTodo = Boolean(currentThino && hasTodoTag(currentThino.tags));
      const inTodoScope = diary && !currentThino
        ? diary.kind === "todo" || todoParaActive
        : fmHasTodo || todoHeadingLvl > 0 || todoParaActive || thinoTodo;
      const ancestorTodo = candidateStack.length > 0;
      const selfTodo = hasTodoTag(inlineTags);
      const shouldAccept = parsedCandidate.isPlain
        ? inTodoScope || ancestorTodo || selfTodo
        : !requireTodo || inTodoScope || ancestorTodo || selfTodo;

      if (shouldAccept) {
        if (todoParaActive) todoParaAllowance = 0;
        inTodoSection = true;
        taskStack = candidateStack;
        const day = ensureDay(
          currentDay?.date ?? pendingPlainTs?.dateISO ?? fallbackDate,
          currentDay ? currentDay.headingLine : pendingPlainTs?.line ?? i,
        );

        if (!currentThino && !currentPlainEntry) {
          const explicitEntryTags = diary ? diary.tags.filter(t => diaryKind([t]) !== "memo") : [
            ...(todoHeadingLvl > 0 ? todoHeadingTags : []),
            ...(todoParaActive && todoParaExplicitTags ? todoParaTags : []),
          ].filter((v, idx, arr) => arr.indexOf(v) === idx);
          currentPlainEntry = {
            id: `${filePath}:${day.date}:plain:${pendingPlainTs?.line ?? i}`,
            date: day.date,
            sourceFilePath: filePath,
            lineNumber: pendingPlainTs?.line ?? i,
            timestamp: pendingPlainTs?.normalizedStamp,
            timePart: pendingPlainTs?.timePart,
            sortTimestampMs: pendingPlainTs?.timeMs ?? docSortTimestampMs,
            orderIndex: entryOrderSeq++,
            tags: explicitEntryTags,
            rootTasks: [],
          };
          day.entries.push(currentPlainEntry);
          pendingPlainTs = null;
        }

        const doneMatch = parsedCandidate.body.match(/\s*✅\s*(\d{4}-\d{2}-\d{2})\s*$/u);
        const completedDate = doneMatch ? doneMatch[1] : undefined;
        const cleanBody = stripObsidianNoise(
          parsedCandidate.body.replace(/\s*✅\s*\d{4}-\d{2}-\d{2}\s*$/u, ""),
        );
        const scopeTags = diary && !currentThino ? [
          ...diary.tags.filter(t => diaryKind([t]) !== "memo"),
          ...(todoParaActive ? todoParaTags : []),
          ...(taskStack.at(-1)?.tags ?? []),
        ] : [
          ...(todoHeadingLvl > 0 ? todoHeadingTags : []),
          ...(todoParaActive ? todoParaTags : []),
        ];
        const inheritedAnchorTag =
          (inTodoScope || ancestorTodo) &&
          !selfTodo &&
          !scopeTags.some((t) => /^#todo(?:\/|$)/i.test(t)) &&
          !currentThino?.tags.some((t) => /^#todo(?:\/|$)/i.test(t))
            ? ["#todo"]
            : [];
        const combinedTags = [
          ...(currentThino ? currentThino.tags : []),
          ...scopeTags,
          ...inheritedAnchorTag,
          ...inlineTags,
        ].filter((v, idx, arr) => arr.indexOf(v) === idx);

        for (const t of combinedTags) {
          tagSet.add(t);
          if (!day.tags.includes(t)) day.tags.push(t);
        }

        const depth = taskStack.length;
        const fingerprint = computeTaskFingerprint(parsedCandidate.body);
        const parentFingerprints = taskStack.map((anc) => anc.locator.textFingerprint);
        const activeEntry = currentThino ? currentThinoEntry : currentPlainEntry;
        const entryTimestamp = currentThino?.timestamp ?? activeEntry?.timestamp;
        const effectiveSortTs = activeEntry?.sortTimestampMs || docSortTimestampMs;
        const task: TodoTask = {
          id: `${filePath}:${day.date}:${currentThino?.blockId ?? activeEntry?.id ?? "plain"}:${i}:${fingerprint.slice(0, 24)}`,
          filePath,
          date: day.date,
          blockId: currentThino?.blockId,
          timestamp: entryTimestamp,
          ...(effectiveSortTs > 0 ? { sortTimestampMs: effectiveSortTs } : {}),
          lineNumber: i,
          subtreeEndLine: i,
          depth,
          indentColumns: parsedCandidate.indentCols,
          inQuote: parsedCandidate.inQuote,
          markerChar: parsedCandidate.markerChar,
          status: markerToStatus(parsedCandidate.markerChar),
          rawText: parsedCandidate.body,
          cleanText: cleanBody,
          completedDate,
          tags: combinedTags,
          children: [],
          locator: {
            filePath,
            date: day.date,
            blockId: currentThino?.blockId,
            timestamp: entryTimestamp,
            lineNumber: i,
            rawLine: line,
            markerChar: parsedCandidate.markerChar,
            textFingerprint: fingerprint,
            parentFingerprints,
            ...(parsedCandidate.isPlain ? { isPlainBullet: true } : {}),
          },
        };

        if (taskStack.length > 0) {
          taskStack[taskStack.length - 1].children.push(task);
          extendActiveTaskSubtree(i);
        } else {
          day.rootTasks.push(task);
          allRootTasks.push(task);
          if (currentThino) currentThino.rootTasks.push(task);
          if (activeEntry) activeEntry.rootTasks.push(task);
        }

        taskStack.push(task);
        day.allTasks.push(task);
        allTasks.push(task);
        continue;
      }
      taskStack = [];
      currentPlainEntry = null;
      inTodoSection = false;
      if (diaryDate && !currentThino && !currentSummary) {
        sawDiaryProse = true;
      }
    }

    // Indented continuation line belonging to the active task item!
    if (taskStack.length > 0 && unquotedTrimmed !== "") {
      const topTask = taskStack[taskStack.length - 1];
      const leadIndent = measureIndentColumns((unquoted.match(/^([ \t]*)/) ?? ["", ""])[1]);
      if (leadIndent > topTask.indentColumns) {
        extendActiveTaskSubtree(i);
        continue;
      } else {
        taskStack = [];
      }
    }

    const lineTags = extractInlineTags(unquotedTrimmed);
    if (hasTodoTag(lineTags) && (!diary || isBlockquoteLine)) {
      todoParaActive = true;
      todoParaTags = lineTags;
      todoParaExplicitTags = true;
      todoParaAllowance = 3;
      sectionTodoTags = [...lineTags];
      inTodoSection = true;
      currentPlainEntry = null;
      if (pendingPlainTs) pendingPlainTs.allowance = Math.max(pendingPlainTs.allowance, 2);
      for (const t of lineTags) tagSet.add(t);
    } else if (!parsedCandidate) {
      todoParaActive = false;
      todoParaTags = [];
      todoParaExplicitTags = false;
      if (!isBlockquoteLine) {
        sectionTodoTags = [];
        inTodoSection = false;
        currentPlainEntry = null;
        pendingPlainTs = null;
      }
      if (diaryDate && !currentThino && !currentSummary && unquotedTrimmed !== "") {
        sawDiaryProse = true;
      }
    }

    if (currentThino && isBlockquoteLine) {
      for (const t of lineTags) {
        tagSet.add(t);
        if (!currentThino.tags.includes(t)) currentThino.tags.push(t);
        if (currentThinoEntry && !currentThinoEntry.tags.includes(t)) currentThinoEntry.tags.push(t);
        if (currentDay && !currentDay.tags.includes(t)) currentDay.tags.push(t);
      }
    }
  }

  closeActiveBlocks(lines.length - 1);
  if (diaryDate) {
    for (const d of days) {
      for (const memo of d.memos) {
        memo.rawLines = lines.slice(memo.lineNumber, memo.endLine + 1);
        for (const tag of memo.tags) {
          tagSet.add(tag);
          if (!d.tags.includes(tag)) d.tags.push(tag);
        }
      }
    }
    for (let k = startScanLine; k < lines.length; k++) {
      if (lines[k].trim().startsWith("#")) {
        diaryTopHeadingLine = k;
        break;
      }
    }
    if (days.length === 0 && sawDiaryProse) {
      ensureDay(diaryDate, diaryTopHeadingLine);
    }
    if (sawDiaryProse) {
      for (const d of days) {
        if (d.date === diaryDate) d.hasDiaryProse = true;
      }
    }
    if (fmCreatedTimePart) {
      for (const d of days) {
        if (d.date === diaryDate && !d.entryTime) d.entryTime = fmCreatedTimePart;
      }
    }
  }
  for (const d of days) {
    d.entries = d.entries.filter((e) => e.rootTasks.length > 0);
    for (const entry of d.entries) {
      if (!entry.timePart && d.entryTime) {
        entry.timePart = d.entryTime;
        entry.timestamp = `${d.date} ${d.entryTime}`;
        const parsedFallback = parseFlexibleTimestamp(entry.timestamp);
        if (parsedFallback) entry.sortTimestampMs = parsedFallback.timeMs;
      }
    }
    d.entries.sort((a, b) => {
      if (a.sortTimestampMs > 0 && b.sortTimestampMs > 0 && a.sortTimestampMs !== b.sortTimestampMs) {
        return a.sortTimestampMs - b.sortTimestampMs;
      }
      return a.orderIndex - b.orderIndex;
    });
  }
  if (currentDay) {
    currentDay.endLine = Math.max(currentDay.headingLine, lines.length - 1);
  }

  return {
    filePath,
    eol,
    hasFrontmatter,
    frontmatterEndLine,
    hasTimelineType,
    days,
    allMemos: days.flatMap(d => d.memos),
    allRootTasks,
    allTasks,
    allTags: [...tagSet],
    lineCount: lines.length,
  };
}

function sameParentChain(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Safely relocate target task inside a freshly parsed `TimelineDocument` verifying:
 * date, blockId and explicit timestamp (when present), text, checkbox and ancestor chain.
 * Aborts (`null`) whenever duplicate identical siblings make relocation ambiguous.
 */
export function relocateTaskInDocument(
  doc: TimelineDocument,
  locator: TaskLocator,
): TodoTask | null {
  if (!locator.textFingerprint) return null;
  const wantParents = locator.parentFingerprints ?? [];

  const matchesIdentity = (t: TodoTask, requireMarker: boolean): boolean => {
    if (t.locator.textFingerprint !== locator.textFingerprint) return false;
    if (locator.timestamp && t.locator.timestamp !== locator.timestamp) return false;
    if (!sameParentChain(t.locator.parentFingerprints, wantParents)) return false;
    if (locator.blockId ? t.blockId !== locator.blockId : t.date !== locator.date) {
      return false;
    }
    if (requireMarker && locator.markerChar && t.markerChar !== locator.markerChar) {
      return false;
    }
    return true;
  };

  // Count all matching candidates in the same block/date scope; abort safely on ANY duplicate ambiguity
  // so shifted duplicate leaf tasks can never mutate the wrong sibling!
  const strictPool = doc.allTasks.filter((t) => matchesIdentity(t, true));
  return strictPool.length === 1 ? strictPool[0] : null;
}

function collectParsedSubtreeTaskLines(task: TodoTask, out: number[] = []): number[] {
  out.push(task.lineNumber);
  for (const child of task.children) {
    collectParsedSubtreeTaskLines(child, out);
  }
  return out;
}

function rewriteSingleTaskLine(
  line: string,
  nextMarker: TaskMarkerChar,
  todayISO: string,
): string {
  const parsed = parseTaskLine(line) ?? parsePlainListLine(line);
  if (!parsed) return line;

  let bodyWithoutDoneDate = parsed.body.replace(/\s*✅\s*\d{4}-\d{2}-\d{2}\s*$/u, "").trimEnd();
  if (nextMarker === "x") {
    const existingDone = parsed.body.match(/\s*(✅\s*\d{4}-\d{2}-\d{2})\s*$/u);
    bodyWithoutDoneDate = existingDone
      ? `${bodyWithoutDoneDate} ${existingDone[1]}`
      : `${bodyWithoutDoneDate} ✅ ${todayISO}`;
  }

  return `${parsed.quotePrefix}${parsed.indentStr}${parsed.bullet} [${nextMarker}] ${bodyWithoutDoneDate}`;
}

export function taskPriorityRank(t: TodoTask): number {
  if (t.markerChar === "!") return 0;
  if (t.status === "doing") return 1;
  if (t.status === "todo") return 2;
  if (t.status === "done") return 3;
  return 4;
}

function sortTasksRecursively(tasks: TodoTask[]): void {
  tasks.sort(
    (a, b) =>
      taskPriorityRank(a) - taskPriorityRank(b) ||
      ((a.sortTimestampMs ?? 0) !== (b.sortTimestampMs ?? 0)
        ? (a.sortTimestampMs ?? 0) - (b.sortTimestampMs ?? 0)
        : a.lineNumber - b.lineNumber),
  );
  for (const t of tasks) {
    if (t.children.length > 0) sortTasksRecursively(t.children);
  }
}

export function mergeAndSortTimelineDocuments(
  docs: TimelineDocument[],
  primaryFilePath: string,
): TimelineDocument {
  if (docs.length === 0) {
    return {
      filePath: primaryFilePath,
      eol: "\n",
      hasFrontmatter: false,
      frontmatterEndLine: -1,
      hasTimelineType: false,
      days: [],
      allMemos: [],
      allRootTasks: [],
      allTasks: [],
      allTags: [],
      lineCount: 0,
    };
  }
  const dayMap = new Map<string, TimelineDaySection>();
  const tagSet = new Set<string>();
  let totalLines = 0;

  for (const doc of docs) {
    totalLines += doc.lineCount;
    for (const t of doc.allTags) tagSet.add(t);
    for (const d of doc.days) {
      for (const t of d.tags) tagSet.add(t);
      const existing = dayMap.get(d.date);
      if (!existing) {
        dayMap.set(d.date, {
          ...d,
          sourceFilePath: d.sourceFilePath ?? doc.filePath,
          thinoBlocks: [...d.thinoBlocks],
          entries: [...d.entries],
          memos: [...d.memos],
          summaries: [...d.summaries],
          rootTasks: [...d.rootTasks],
          allTasks: [...d.allTasks],
          tags: [...d.tags],
        });
      } else {
        if (d.hasDiaryProse) existing.hasDiaryProse = true;
        if (d.entryTime && !existing.entryTime) existing.entryTime = d.entryTime;
        if (d.sourceFilePath && isDiaryDailyFilePath(d.sourceFilePath)) {
          existing.sourceFilePath = d.sourceFilePath;
          existing.headingLine = d.headingLine;
        }
        existing.thinoBlocks.push(...d.thinoBlocks);
        existing.entries.push(...d.entries);
        existing.memos.push(...d.memos);
        existing.summaries.push(...d.summaries);
        existing.rootTasks.push(...d.rootTasks);
        existing.allTasks.push(...d.allTasks);
        for (const tg of d.tags) if (!existing.tags.includes(tg)) existing.tags.push(tg);
      }
    }
  }

  const days = [...dayMap.values()].sort((a, b) => b.date.localeCompare(a.date));
  const allRootTasks: TodoTask[] = [];
  const allTasks: TodoTask[] = [];
  for (const d of days) {
    d.entries.sort((a, b) => {
      if (a.sortTimestampMs > 0 && b.sortTimestampMs > 0 && a.sortTimestampMs !== b.sortTimestampMs) {
        return a.sortTimestampMs - b.sortTimestampMs;
      }
      return a.orderIndex - b.orderIndex;
    });
    sortTasksRecursively(d.rootTasks);
    allRootTasks.push(...d.rootTasks);
    allTasks.push(...d.allTasks);
  }
  allRootTasks.sort(
    (a, b) =>
      taskPriorityRank(a) - taskPriorityRank(b) ||
      b.date.localeCompare(a.date) ||
      (b.sortTimestampMs ?? 0) - (a.sortTimestampMs ?? 0),
  );

  const first = docs[0];
  return {
    filePath: primaryFilePath,
    eol: first.eol,
    hasFrontmatter: first.hasFrontmatter,
    frontmatterEndLine: first.frontmatterEndLine,
    hasTimelineType: docs.some((d) => d.hasTimelineType),
    days,
    allMemos: days.flatMap(d => d.memos),
    allRootTasks,
    allTasks,
    allTags: [...tagSet],
    lineCount: docs.length === 1 ? first.lineCount : totalLines,
  };
}

export interface MutationResult {
  mutated: boolean;
  content: string;
  reason?: string;
  movedCount?: number;
}

export type MemoAction = "flag" | "unflag" | "todo";

/** Re-read inside Vault.process. Never use a stale line number to edit another record. */
export function applyMemoAction(raw: string, memo: MemoEntry, action: MemoAction): MutationResult {
  const reject = { mutated: false, content: raw, reason: "fingerprint-mismatch" };
  if (isDiaryDailyFilePath(memo.sourceFilePath) !== memo.date) return reject;
  const doc = parseTimelineDocument(raw, memo.sourceFilePath);
  const same = doc.allMemos.filter(m => m.rawLines.length === memo.rawLines.length &&
    m.rawLines.every((s, i) => s === memo.rawLines[i]) && m.tags.join(" ") === memo.tags.join(" ") &&
    m.timestamp === memo.timestamp);
  if (same.length !== 1 || same[0].lineNumber !== memo.lineNumber) return reject;
  const current = same[0];
  if ((action === "todo" && current.tags.includes("#已转待办")) ||
      (action === "flag" && current.pending) || (action === "unflag" && !current.pending)) {
    return { mutated: false, content: raw };
  }
  const lines = raw.split("\n");
  const first = current.lineNumber;
  // Only change an actual tag. Leave inline code, comments, indentation and line endings intact.
  if (action !== "flag") {
    for (let k = first; k <= current.endLine; k++) {
      if (!extractInlineTags(lines[k]).includes("#待整理")) continue;
      lines[k] = lines[k].replace(/`[^`]*`|%%.*?%%|(^|[ \t])#待整理(?![\p{L}\p{N}_\-/])/gu,
        (match, space) => space === undefined ? match : "");
    }
  }
  if (action !== "unflag") {
    const status = action === "todo" ? "#已转待办" : "#待整理";
    lines[first] = lines[first].replace(/([ \t]*\r?)$/, " " + status + "$1");
  }
  const content = lines.join("\n");
  const parsed = parseTimelineDocument(content, memo.sourceFilePath);
  const updated = parsed.allMemos.find(m => m.lineNumber === first);
  if (!updated || updated.pending !== (action === "flag") || parsed.allTasks.length !== doc.allTasks.length) return reject;
  if (action !== "todo") return { mutated: true, content };
  const title = current.bodyLines.map(s => s.trim().replace(/^(?:[-*+]|\d+\.)\s+(?:\[[ xX/!?\-]\]\s*)?/, ""))
    .find(s => s && !parseEntryMarker(s, current.date));
  if (!title || !updated.tags.includes("#已转待办")) return reject;
  const categories = current.tags.filter(t => !diaryKind([t]) && t !== "#待整理" && t !== "#已转待办");
  const text = title.replace(/(^|\s)#(?:memo|待整理)(?=\s|$)/gi, "").trim();
  if (!text) return reject;
  const stamp = current.timestamp ?? current.date + " " + formatDateTimeISO(new Date()).slice(-8);
  const input = [stamp, "#todo", ...categories].join(" ") + "\n- [ ] " + text;
  const result = writeDiaryEntry(content, current.date, input, { kind: "todo", filePath: current.sourceFilePath });
  if (!result.mutated || parseTimelineDocument(result.content, current.sourceFilePath).allTasks.length !== doc.allTasks.length + 1) {
    return reject;
  }
  return result;
}

export function applyTaskStatusTransition(
  rawContent: string,
  filePath: string,
  locator: TaskLocator,
  nextMarker: TaskMarkerChar,
  todayISO: string = formatDateISO(),
  carrySubtasks = true,
): MutationResult {
  const doc = parseTimelineDocument(rawContent, filePath, { defaultDate: locator.date });
  const target = relocateTaskInDocument(doc, locator);
  if (!target) {
    return { mutated: false, content: rawContent, reason: "fingerprint-mismatch" };
  }

  const lines = rawContent.split(/\r?\n/);
  // Rewrite ONLY parsed TodoTask line indices (never touching fenced code block examples!)
  const taskLineIndices = carrySubtasks
    ? collectParsedSubtreeTaskLines(target)
    : [target.lineNumber];

  for (const lineIdx of taskLineIndices) {
    if (lineIdx >= 0 && lineIdx < lines.length) {
      lines[lineIdx] = rewriteSingleTaskLine(lines[lineIdx], nextMarker, todayISO);
    }
  }

  const updated = lines.join(doc.eol);
  return { mutated: updated !== rawContent, content: updated };
}

export function applyTaskTextEdit(
  rawContent: string,
  filePath: string,
  locator: TaskLocator,
  newCleanText: string,
): MutationResult {
  const trimmedNew = newCleanText.replace(/\r?\n/g, " ").trim();
  if (!trimmedNew) {
    return { mutated: false, content: rawContent, reason: "empty-text" };
  }

  const doc = parseTimelineDocument(rawContent, filePath, { defaultDate: locator.date });
  const target = relocateTaskInDocument(doc, locator);
  if (!target) {
    return { mutated: false, content: rawContent, reason: "fingerprint-mismatch" };
  }

  const lines = rawContent.split(/\r?\n/);
  const parsed = parseTaskLine(lines[target.lineNumber]) ?? parsePlainListLine(lines[target.lineNumber]);
  if (!parsed) {
    return { mutated: false, content: rawContent, reason: "not-a-task-line" };
  }

  const existingDone = parsed.body.match(/(\s*✅\s*\d{4}-\d{2}-\d{2})\s*$/u);
  const doneSuffix = existingDone ? existingDone[1] : "";
  lines[target.lineNumber] = parsed.isPlain
    ? `${parsed.quotePrefix}${parsed.indentStr}${parsed.bullet} ${trimmedNew}`
    : `${parsed.quotePrefix}${parsed.indentStr}${parsed.bullet} [${parsed.markerChar}] ${trimmedNew}${doneSuffix}`;

  const updated = lines.join(doc.eol);
  return { mutated: updated !== rawContent, content: updated };
}

export function createInitialTimelineSkeleton(
  todayISO: string = formatDateISO(),
  eol: "\r\n" | "\n" = "\n",
): string {
  return [
    "---",
    "type: timeline",
    "cssclasses: [timeline]",
    `created: ${todayISO}`,
    `updated: ${todayISO}`,
    "---",
    "",
  ].join(eol);
}

export function applyQuickAddTask(
  rawContent: string,
  targetDateISO: string,
  taskInput: string,
  options?: {
    tags?: string[];
    kind?: "todo" | "memo";
    marker?: TaskMarkerChar;
    now?: Date;
    filePath?: string;
  },
): MutationResult {
  const rawLinesInput = taskInput
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim().length > 0);
  if (rawLinesInput.length === 0) {
    return { mutated: false, content: rawContent, reason: "empty-input" };
  }

  const targetFilePath = options?.filePath ?? "work/todo-timeline.md";
  const diaryDate = isDiaryDailyFilePath(targetFilePath);
  const baseContent =
    rawContent.trim() === ""
      ? diaryDate
        ? createDiaryDailySkeleton(targetDateISO, "\n", options?.now ?? new Date())
        : createInitialTimelineSkeleton(targetDateISO)
      : rawContent;

  if (diaryDate) {
    const result = writeDiaryEntry(baseContent, targetDateISO, taskInput, { ...options, filePath: targetFilePath });
    return result.mutated ? result : { ...result, content: rawContent };
  }
  if (options?.kind === "memo" || rawLinesInput.some(line =>
    diaryKind(parseEntryMarker(line, targetDateISO)?.tags ?? []) === "memo")) {
    return { mutated: false, content: rawContent, reason: "diary-required" };
  }
  const doc = parseTimelineDocument(baseContent, targetFilePath);
  const lines = baseContent.split(/\r?\n/);
  const marker = options?.marker ?? " ";
  const now = options?.now ?? new Date();

  interface QuickAddSegment {
    timestamp?: string;
    explicitTags: string[];
    taskLines: string[];
  }

  const formatOneTask = (rawItem: string, taskIdxInSeg: number, quotePrefix: string): string => {
    const indentMatch = rawItem.match(/^([ \t]*)(.*)$/);
    let indent = indentMatch ? indentMatch[1] : "";
    let text = indentMatch ? indentMatch[2].trim() : rawItem.trim();
    const existingBox = text.match(/^[-*+]\s+\[([ xX/!?\-])\]\s+(.*)$/);
    let itemMarker: TaskMarkerChar = taskIdxInSeg === 0 ? marker : " ";
    if (existingBox) {
      itemMarker = normalizeMarkerChar(existingBox[1]);
      text = existingBox[2];
    } else if (/^[-*+]\s+/.test(text)) {
      text = text.replace(/^[-*+]\s+/, "");
    }
    if (taskIdxInSeg > 0 && indent === "" && !existingBox) indent = "\t";
    return `${quotePrefix}${indent}- [${itemMarker}] ${text}`;
  };

  const segments: QuickAddSegment[] = [];
  let curSeg: QuickAddSegment = { explicitTags: [], taskLines: [] };
  const quotePfx = "> ";

  for (const rawItem of rawLinesInput) {
    const header = parseEntryMarker(rawItem, targetDateISO);
    if (header) {
      if (curSeg.taskLines.length) {
        segments.push(curSeg);
        curSeg = { explicitTags: [], taskLines: [] };
      }
      if (header.stamp) curSeg.timestamp = header.stamp.normalizedStamp;
      for (const tg of header.tags) {
        if (!curSeg.explicitTags.includes(tg)) curSeg.explicitTags.push(tg);
      }
      continue;
    }
    curSeg.taskLines.push(formatOneTask(rawItem, curSeg.taskLines.length, quotePfx));
  }
  if (curSeg.taskLines.length > 0) {
    segments.push(curSeg);
  }
  if (segments.length === 0) {
    return { mutated: false, content: rawContent, reason: "empty-input" };
  }

  // Legacy single-file `todo-timeline.md` (`> [!timeline]`) mode
  const existingDay = doc.days.find((d) => d.date === targetDateISO);
  if (existingDay && existingDay.thinoBlocks.length > 0 && segments.length === 1 && !segments[0].timestamp) {
    const lastBlock = existingDay.thinoBlocks[existingDay.thinoBlocks.length - 1];
    lines.splice(lastBlock.endLine + 1, 0, ...segments[0].taskLines);
  } else {
    const defaultTags = options?.tags ?? ["#todo"];
    const allBlocks: string[] = [];
    for (const seg of segments) {
      const ts = seg.timestamp ? seg.timestamp.replace(/-/g, "/") : formatThinoTimestamp(now);
      const hexId = generateBlockHexId();
      const blkTags = seg.explicitTags.length > 0
        ? (hasTodoTag(seg.explicitTags) ? seg.explicitTags : ["#todo", ...seg.explicitTags])
        : defaultTags;
      if (allBlocks.length > 0) allBlocks.push("");
      allBlocks.push(
        `> [!timeline] ${ts} %% [id::${hexId}] [type::TODO] %%`,
        ...(blkTags.length > 0 ? [`> ${blkTags.join(" ")}`] : []),
        ...seg.taskLines,
      );
    }

    if (existingDay) {
      const anchorLine =
        existingDay.thinoBlocks.length > 0
          ? existingDay.thinoBlocks[existingDay.thinoBlocks.length - 1].endLine + 1
          : existingDay.headingLine + 1;
      lines.splice(anchorLine, 0, ...(existingDay.thinoBlocks.length > 0 ? [""] : []), ...allBlocks, "");
    } else {
      const insertAt = doc.hasFrontmatter ? doc.frontmatterEndLine + 1 : 0;
      const prefixBlank = insertAt < lines.length && lines[insertAt]?.trim() === "" ? [] : [""];
      lines.splice(insertAt, 0, ...prefixBlank, `# ${targetDateISO}`, ...allBlocks, "");
    }
  }

  return { mutated: true, content: lines.join(doc.eol) };
}

function subtreeHasUnfinished(task: TodoTask): boolean {
  if (task.status === "todo" || task.status === "doing") return true;
  return task.children.some((c) => subtreeHasUnfinished(c));
}

export function applyRolloverUnfinished(
  rawContent: string,
  filePath: string,
  todayISO: string = formatDateISO(),
  options?: {
    sourceDateISO?: string;
    allPriorDates?: boolean;
    now?: Date;
    defaultTags?: string[];
  },
): MutationResult {
  if (!rawContent.trim()) {
    return { mutated: false, content: rawContent, movedCount: 0 };
  }

  const doc = parseTimelineDocument(rawContent, filePath);
  const targetSourceDate = options?.sourceDateISO ?? getYesterdayISO(todayISO);
  const candidateDays = doc.days.filter((d) =>
    options?.allPriorDates && !options?.sourceDateISO
      ? d.date < todayISO
      : d.date === targetSourceDate,
  );

  const lineRangesToRemove: { start: number; end: number }[] = [];
  const carriedLines: string[] = [];
  let movedRootCount = 0;

  for (const day of candidateDays) {
    for (const rootTask of day.rootTasks) {
      if (!subtreeHasUnfinished(rootTask)) continue;
      movedRootCount++;
      lineRangesToRemove.push({
        start: rootTask.lineNumber,
        end: rootTask.subtreeEndLine,
      });
    }
  }

  if (movedRootCount === 0) {
    return { mutated: false, content: rawContent, movedCount: 0 };
  }

  const lines = rawContent.split(/\r?\n/);

  for (const range of lineRangesToRemove) {
    for (let idx = range.start; idx <= range.end; idx++) {
      const rawLine = lines[idx];
      carriedLines.push(/^\s*>/.test(rawLine) ? rawLine : `> ${rawLine}`);
    }
  }

  const removedSet = new Set<number>();
  for (const r of lineRangesToRemove) {
    for (let idx = r.start; idx <= r.end; idx++) removedSet.add(idx);
  }

  for (const day of candidateDays) {
    for (const block of day.thinoBlocks) {
      let hasRemainingContent = false;
      for (let idx = block.startLine + 1; idx <= block.endLine; idx++) {
        if (removedSet.has(idx)) continue;
        const body = lines[idx].replace(/^\s*>\s*/, "").trim();
        const withoutTags = body.replace(/#[\p{L}\p{N}_\-/]+/gu, "").trim();
        if (withoutTags.length > 0) {
          hasRemainingContent = true;
          break;
        }
      }
      if (!hasRemainingContent) {
        for (let idx = block.startLine; idx <= block.endLine; idx++) removedSet.add(idx);
      }
    }
  }

  for (const day of candidateDays) {
    let hasRemainingInDay = false;
    for (let idx = day.headingLine + 1; idx <= day.endLine; idx++) {
      if (!removedSet.has(idx) && lines[idx].trim() !== "") {
        hasRemainingInDay = true;
        break;
      }
    }
    if (!hasRemainingInDay && lines[day.headingLine]?.trim().startsWith("# ")) {
      removedSet.add(day.headingLine);
    }
  }

  const survivingLines = lines.filter((_l, idx) => !removedSet.has(idx));
  const intermediateContent = survivingLines.join(doc.eol);
  const intermediateDoc = parseTimelineDocument(intermediateContent, filePath);
  const nextLines = intermediateContent.split(/\r?\n/);

  const todaySection = intermediateDoc.days.find((d) => d.date === todayISO);
  if (todaySection && todaySection.thinoBlocks.length > 0) {
    nextLines.splice(todaySection.thinoBlocks[0].endLine + 1, 0, ...carriedLines);
  } else {
    const ts = formatThinoTimestamp(options?.now ?? new Date());
    const hexId = generateBlockHexId();
    const tags = options?.defaultTags ?? ["#todo"];
    const newBlock = [
      `> [!timeline] ${ts} %% [id::${hexId}] [type::TODO] %%`,
      ...(tags.length > 0 ? [`> ${tags.join(" ")}`] : []),
      ...carriedLines,
    ];
    if (todaySection) {
      nextLines.splice(todaySection.headingLine + 1, 0, ...newBlock, "");
    } else {
      const insertAt = intermediateDoc.hasFrontmatter
        ? intermediateDoc.frontmatterEndLine + 1
        : 0;
      nextLines.splice(insertAt, 0, "", `# ${todayISO}`, ...newBlock, "");
    }
  }

  const cleaned = nextLines
    .join(doc.eol)
    .replace(new RegExp(`(${doc.eol}){4,}`, "g"), `${doc.eol}${doc.eol}${doc.eol}`);

  return { mutated: true, content: cleaned, movedCount: movedRootCount };
}

export function buildDailySummaryDraftLines(
  doc: TimelineDocument,
  dateISO: string = formatDateISO(),
): string[] {
  const day = doc.days.find((d) => d.date === dateISO);
  const doneTasks = (day?.allTasks ?? []).filter((t) => t.status === "done" && t.depth === 0);
  const doingTasks = (day?.allTasks ?? []).filter((t) => t.status === "doing" && t.depth === 0);
  const todoTasks = (day?.allTasks ?? []).filter((t) => t.status === "todo" && t.depth === 0);
  const memos = day?.memos ?? [];

  return [
    `**今日完成 (${doneTasks.length})**：${
      doneTasks.length > 0 ? doneTasks.map((t) => t.cleanText).join("；") : "暂无记录"
    }`,
    `**进行中 (${doingTasks.length})**：${
      doingTasks.length > 0 ? doingTasks.map((t) => t.cleanText).join("；") : "无"
    }`,
    `**今日速记 (${memos.length})**：待整理 ${memos.filter(m => m.pending).length} 条`,
    "**核心推进 / 卡点**：",
    `**明日计划 (${todoTasks.length})**：${
      todoTasks.length > 0 ? todoTasks.map((t) => t.cleanText).join("；") : "待补充"
    }`,
  ];
}

export function buildWeeklyReportDraft(
  doc: TimelineDocument,
  isoYear: number,
  isoWeek: number,
): string {
  const matchingDays = doc.days.filter((d) => {
    const [y, m, day] = d.date.split("-").map(Number);
    if (!y || !m || !day) return false;
    const info = getISOWeekInfo(new Date(y, m - 1, day));
    return info.year === isoYear && info.week === isoWeek;
  });

  const done: TodoTask[] = [];
  const doing: TodoTask[] = [];
  const todo: TodoTask[] = [];
  const summaries: SummaryBlock[] = [];
  const memos = matchingDays.flatMap(d => d.memos);

  for (const d of matchingDays) {
    for (const t of d.rootTasks) {
      if (t.status === "done") done.push(t);
      else if (t.status === "doing") doing.push(t);
      else if (t.status === "todo") todo.push(t);
    }
    summaries.push(...d.summaries);
  }

  const weekLabel = `${isoYear}-W${String(isoWeek).padStart(2, "0")}`;
  const out: string[] = [
    `## 周报汇总 · ${weekLabel}`,
    "",
    `- **覆盖日期**：${matchingDays.map((d) => d.date).join(", ") || "本周暂无记录"}`,
    `- **完成统计**：已完成 **${done.length}** 项 ｜ 进行中 **${doing.length}** 项 ｜ 待办 **${todo.length}** 项`,
    "",
    "### 1. 本周已完成",
    ...(done.length > 0 ? done.map((t) => `- [x] (${t.date}) ${t.cleanText}`) : ["- 暂无已完成项"]),
    "",
    "### 2. 进行中与下周计划",
    ...[...doing, ...todo].map((t) => `- [${t.markerChar}] (${t.date}) ${t.cleanText}`),
  ];

  if (memos.length) {
    out.push("", `### 本周速记 (${memos.length}) · 待整理 ${memos.filter(m => m.pending).length} 条`, "");
    for (const memo of memos.filter(m => m.pending)) {
      out.push(`- ${memo.date} ${memo.timePart ?? ''} ${memo.bodyLines[0].trim().replace(/^[-*+]\s+/, '')}`);
    }
  }
  if (summaries.length > 0) {
    out.push("", "### 3. 每日总结摘录");
    for (const s of summaries) {
      out.push(`- **${s.date}**：${s.bodyLines.filter(Boolean).join(" / ")}`);
    }
  }
  return out.join("\n");
}

export function applyUpsertDailySummary(
  rawContent: string,
  dateISO: string,
  bodyLines: string[],
  filePath = "work/todo-timeline.md",
  expectedExistingBody?: string,
): MutationResult {
  const diaryDate = isDiaryDailyFilePath(filePath);
  const baseContent =
    rawContent.trim() === ""
      ? diaryDate
        ? createDiaryDailySkeleton(dateISO)
        : createInitialTimelineSkeleton(dateISO)
      : rawContent;
  const doc = parseTimelineDocument(
    baseContent,
    filePath,
    diaryDate ? { strictTodoAnchor: true, allowPlainTodoLists: true, defaultDate: diaryDate } : undefined,
  );
  const lines = baseContent.split(/\r?\n/);

  const summaryCalloutLines = [
    `> [!summary] 每日总结 · ${dateISO}`,
    ...bodyLines.map((l) => (l.trim() === "" ? ">" : `> ${l}`)),
  ];

  const day = doc.days.find((d) => d.date === dateISO);
  if (day && day.summaries.length > 0) {
    const existing = day.summaries[0];
    if (
      expectedExistingBody !== undefined &&
      existing.bodyLines.join("\n") !== expectedExistingBody
    ) {
      return { mutated: false, content: rawContent, reason: "fingerprint-mismatch" };
    }
    lines.splice(
      existing.startLine,
      existing.endLine - existing.startLine + 1,
      ...summaryCalloutLines,
    );
    if (diaryDate) {
      let k = existing.startLine - 1;
      while (k >= 0 && lines[k]?.trim() === "") k--;
      if (k < 0 || !/^#{1,6}\s+每日总结\s*$/i.test(lines[k]?.trim() ?? "")) {
        lines.splice(existing.startLine, 0, "## 每日总结", "");
      }
    }
  } else if (diaryDate) {
    while (lines.length > 0 && lines[lines.length - 1]?.trim() === "") lines.pop();
    const lastNonEmpty = lines[lines.length - 1]?.trim() ?? "";
    if (/^#{1,6}\s+每日总结\s*$/i.test(lastNonEmpty)) {
      lines.push("", ...summaryCalloutLines, "");
    } else {
      lines.push("", "## 每日总结", "", ...summaryCalloutLines, "");
    }
  } else if (day) {
    lines.splice(day.endLine + 1, 0, "", ...summaryCalloutLines);
  } else {
    const insertAt = doc.hasFrontmatter ? doc.frontmatterEndLine + 1 : 0;
    lines.splice(insertAt, 0, "", `# ${dateISO}`, ...summaryCalloutLines, "");
  }

  return { mutated: true, content: lines.join(doc.eol) };
}

export function computeArchivePath(activeFilePath: string, year: number): string {
  const norm = normalizeVaultPath(activeFilePath);
  const slashIdx = norm.lastIndexOf("/");
  const dir = slashIdx >= 0 ? norm.slice(0, slashIdx) : "";
  return dir ? `${dir}/archive/todo-${year}.md` : `archive/todo-${year}.md`;
}

export function planYearlyArchive(
  rawContent: string,
  activeFilePath: string,
  currentYear: number,
): YearlyArchivePlan {
  const doc = parseTimelineDocument(rawContent, activeFilePath);
  if (doc.days.length === 0) {
    return { remainingActiveContent: rawContent, archives: [], movedSectionCount: 0 };
  }

  const lines = rawContent.split(/\r?\n/);
  const archiveDaysByYear = new Map<number, ArchivedSectionEntry[]>();
  const removedLineIndices = new Set<number>();
  let movedSectionCount = 0;

  for (let dIdx = 0; dIdx < doc.days.length; dIdx++) {
    const day = doc.days[dIdx];
    if (!lines[day.headingLine]?.trim().startsWith("# ")) continue;
    const yearNum = Number(day.date.slice(0, 4));
    if (!Number.isFinite(yearNum) || yearNum >= currentYear) continue;

    const nextSectionStart =
      dIdx + 1 < doc.days.length ? doc.days[dIdx + 1].headingLine : lines.length;
    const trimmedSlice = trimTailEmpty(lines.slice(day.headingLine, nextSectionStart));

    const bucket = archiveDaysByYear.get(yearNum) ?? [];
    bucket.push({
      date: day.date,
      rawLines: trimmedSlice,
      exactText: trimmedSlice.join("\n"),
    });
    archiveDaysByYear.set(yearNum, bucket);
    movedSectionCount++;

    for (let l = day.headingLine; l < nextSectionStart; l++) {
      removedLineIndices.add(l);
    }
  }

  if (movedSectionCount === 0) {
    return { remainingActiveContent: rawContent, archives: [], movedSectionCount: 0 };
  }

  const remainingLines = lines.filter((_l, idx) => !removedLineIndices.has(idx));
  const archives: ArchiveFilePlan[] = [];

  for (const year of [...archiveDaysByYear.keys()].sort((a, b) => b - a)) {
    const sections = archiveDaysByYear.get(year) ?? [];
    sections.sort((a, b) => b.date.localeCompare(a.date));
    archives.push({
      year,
      archivePath: computeArchivePath(activeFilePath, year),
      sectionDates: sections.map((s) => s.date),
      sections,
      sectionsText: sections.map((s) => s.rawLines.join(doc.eol)).join(`${doc.eol}${doc.eol}`),
    });
  }

  return {
    remainingActiveContent: remainingLines.join(doc.eol).trimEnd() + doc.eol,
    archives,
    movedSectionCount,
  };
}

/**
 * Prune ONLY sections from `liveRawContent` whose live normalized text still matches byte-for-byte
 * one of the `persistedSections` already written to `archive/todo-YYYY.md`.
 * Any section modified concurrently after the archive snapshot stays untouched in the active file!
 */
export function pruneVerifiedArchivedSections(
  liveRawContent: string,
  activeFilePath: string,
  persistedExactTextsByDate: Map<string, Set<string>>,
): { content: string; prunedCount: number } {
  const doc = parseTimelineDocument(liveRawContent, activeFilePath);
  if (doc.days.length === 0) return { content: liveRawContent, prunedCount: 0 };

  const lines = liveRawContent.split(/\r?\n/);
  const removed = new Set<number>();
  let prunedCount = 0;

  for (let dIdx = 0; dIdx < doc.days.length; dIdx++) {
    const day = doc.days[dIdx];
    if (!lines[day.headingLine]?.trim().startsWith("# ")) continue;
    const verifiedSet = persistedExactTextsByDate.get(day.date);
    if (!verifiedSet) continue;

    const nextStart = dIdx + 1 < doc.days.length ? doc.days[dIdx + 1].headingLine : lines.length;
    const liveExact = trimTailEmpty(lines.slice(day.headingLine, nextStart)).join("\n");
    if (verifiedSet.has(liveExact)) {
      prunedCount++;
      for (let l = day.headingLine; l < nextStart; l++) removed.add(l);
    }
  }

  if (prunedCount === 0) return { content: liveRawContent, prunedCount: 0 };
  const surviving = lines.filter((_l, idx) => !removed.has(idx));
  return {
    content: surviving.join(doc.eol).trimEnd() + doc.eol,
    prunedCount,
  };
}

function trimTailEmpty(arr: string[]): string[] {
  const copy = [...arr];
  while (copy.length > 0 && copy[copy.length - 1].trim() === "") copy.pop();
  return copy;
}

/**
 * Merge archived sections into `archive/todo-YYYY.md`, preserving existing custom frontmatter,
 * preamble text, leading indentation (such as 4-space code blocks), and empty date headings.
 */
export function buildMergedArchiveContent(
  existingArchiveContent: string | null,
  plan: ArchiveFilePlan,
  todayISO: string = formatDateISO(),
  eol: "\r\n" | "\n" = "\n",
): string {
  const sectionsByDate = new Map<string, string[]>();
  let frontmatterBlock = [
    "---",
    "type: timeline",
    "cssclasses: [timeline]",
    `archive_year: ${plan.year}`,
    `updated: ${todayISO}`,
    "---",
  ].join(eol);
  let preamble = "";

  const pushDateSection = (date: string, rawSectionLines: string[]) => {
    const list = sectionsByDate.get(date) ?? [];
    const bodyLines = trimTailEmpty(rawSectionLines.slice(1));
    if (bodyLines.length > 0) {
      const bodyOnly = bodyLines.join(eol);
      if (!list.includes(bodyOnly)) list.push(bodyOnly);
    }
    sectionsByDate.set(date, list);
  };

  if (existingArchiveContent && existingArchiveContent.trim() !== "") {
    const existingDoc = parseTimelineDocument(existingArchiveContent, plan.archivePath);
    const existingLines = existingArchiveContent.replace(/^\uFEFF/, "").split(/\r?\n/);

    if (existingDoc.hasFrontmatter) {
      const fmLines = existingLines.slice(0, existingDoc.frontmatterEndLine + 1);
      if (!existingDoc.hasTimelineType) {
        fmLines.splice(1, 0, "type: timeline");
      }
      frontmatterBlock = fmLines.join(eol);
    }

    const firstHeadingLine =
      existingDoc.days.length > 0 ? existingDoc.days[0].headingLine : existingLines.length;
    const preambleStart = existingDoc.hasFrontmatter ? existingDoc.frontmatterEndLine + 1 : 0;
    if (firstHeadingLine > preambleStart) {
      preamble = trimTailEmpty(existingLines.slice(preambleStart, firstHeadingLine))
        .join(eol)
        .replace(/^(?:[ \t]*\r?\n)+/, "");
    }

    for (let i = 0; i < existingDoc.days.length; i++) {
      const d = existingDoc.days[i];
      if (!existingLines[d.headingLine]?.trim().startsWith("# ")) continue;
      const nextStart =
        i + 1 < existingDoc.days.length ? existingDoc.days[i + 1].headingLine : existingLines.length;
      pushDateSection(d.date, existingLines.slice(d.headingLine, nextStart));
    }
  }

  for (const sec of plan.sections) {
    pushDateSection(sec.date, sec.rawLines);
  }

  const sortedDates = [...sectionsByDate.keys()].sort((a, b) => b.localeCompare(a));
  const renderedSections = sortedDates
    .map((dt) => {
      const bodies = sectionsByDate.get(dt) ?? [];
      return bodies.length > 0 ? `# ${dt}${eol}${bodies.join(`${eol}${eol}`)}` : `# ${dt}`;
    })
    .join(`${eol}${eol}`);

  const parts = [frontmatterBlock];
  if (preamble) parts.push(preamble);
  if (renderedSections) parts.push(renderedSections);
  return parts.join(`${eol}${eol}`) + eol;
}

/**
 * Verify against the ACTUAL persisted archive text which planned sections were losslessly stored
 * (matching exact date heading AND exact contiguous non-heading lines including leading spaces).
 */
export function verifyPersistedArchiveSections(
  persistedArchiveRaw: string,
  archivePath: string,
  plannedSections: ArchiveFilePlan["sections"],
): Set<string> {
  const verifiedExactTexts = new Set<string>();
  const doc = parseTimelineDocument(persistedArchiveRaw, archivePath);
  const lines = persistedArchiveRaw.replace(/^\uFEFF/, "").split(/\r?\n/);

  const persistedLinesByDate = new Map<string, string[]>();
  for (let i = 0; i < doc.days.length; i++) {
    const d = doc.days[i];
    if (!lines[d.headingLine]?.trim().startsWith("# ")) continue;
    const nextStart = i + 1 < doc.days.length ? doc.days[i + 1].headingLine : lines.length;
    persistedLinesByDate.set(d.date, trimTailEmpty(lines.slice(d.headingLine + 1, nextStart)));
  }

  for (const sec of plannedSections) {
    const persistedBody = persistedLinesByDate.get(sec.date);
    if (!persistedBody) continue;
    const wantBody = trimTailEmpty(sec.rawLines.slice(1));

    if (wantBody.length === 0) {
      verifiedExactTexts.add(sec.exactText);
      continue;
    }

    // Verify exact contiguous line-by-line match (preserving 4-space code indentation verbatim!)
    let found = false;
    for (let start = 0; start + wantBody.length <= persistedBody.length; start++) {
      let allMatch = true;
      for (let k = 0; k < wantBody.length; k++) {
        if (persistedBody[start + k] !== wantBody[k]) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        found = true;
        break;
      }
    }
    if (found) verifiedExactTexts.add(sec.exactText);
  }

  return verifiedExactTexts;
}

function enqueueOne<T>(
  queues: Map<string, Promise<unknown>>,
  rawPath: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = normalizeVaultPath(rawPath).toLowerCase();
  const prev = queues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  const tracked = next
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      if (queues.get(key) === tracked) queues.delete(key);
    });
  queues.set(key, tracked);
  return next;
}

function enqueueAll<T>(
  queues: Map<string, Promise<unknown>>,
  paths: string[],
  fn: () => Promise<T>,
): Promise<T> {
  const unique = [...new Set(paths.map((p) => normalizeVaultPath(p).toLowerCase()))].sort();
  const wrap = (idx: number): Promise<T> =>
    idx >= unique.length ? fn() : enqueueOne(queues, unique[idx], () => wrap(idx + 1));
  return wrap(0);
}

const NO_MUT: MutationResult = { mutated: false, content: "", movedCount: 0 };

function unwrapLegacyTimelineSectionToCleanDiary(sectionLines: string[]): string[] {
  const out: string[] = [];
  let inTimelineCallout = false;
  let pendingTags: string[] = [];

  const flushHeadingIfNeeded = () => {
    if (pendingTags.length > 0) {
      if (out.length > 0 && out[out.length - 1]?.trim() !== "") out.push("");
      out.push("## 今日待办", "", pendingTags.join(" "), "");
      pendingTags = [];
    }
  };

  for (const line of sectionLines) {
    const calloutM = line.match(/^\s*>\s*\[!(thino|timeline|summary)(?:\|[^\]]*)?\][-+]?\s*(.*)$/i);
    if (calloutM) {
      const kind = calloutM[1].toLowerCase();
      if (kind === "summary") {
        inTimelineCallout = false;
        pendingTags = [];
        if (out.length > 0 && out[out.length - 1]?.trim() !== "") out.push("");
        const prevLine = [...out].reverse().find((x) => x.trim() !== "") ?? "";
        if (!/^#{1,6}\s+每日总结\s*$/i.test(prevLine.trim())) {
          out.push("## 每日总结", "");
        }
        out.push(line);
      } else {
        inTimelineCallout = true;
        const hTags = extractInlineTags(calloutM[2] ?? "");
        pendingTags = hasTodoTag(hTags) ? hTags : ["#todo", ...hTags];
      }
      continue;
    }

    if (inTimelineCallout) {
      if (/^\s*>/.test(line)) {
        const unq = line.replace(/^[ \t]*> ?/, "");
        const trimmed = unq.trim();
        if (!trimmed) continue;
        // Pure tag line like `> #todo #工作日志 #xpkm`
        const lineTags = extractInlineTags(trimmed);
        const strippedTags = trimmed.replace(/#[\p{L}\p{N}_\-/]+/gu, "").trim();
        if (lineTags.length > 0 && strippedTags === "") {
          for (const tg of lineTags) {
            if (!pendingTags.includes(tg)) pendingTags.push(tg);
          }
          continue;
        }
        flushHeadingIfNeeded();
        out.push(unq);
        continue;
      }
      inTimelineCallout = false;
      pendingTags = [];
    }

    out.push(line);
  }
  return out;
}

interface CachedParsedDoc {
  mtime: number;
  size: number;
  optKey: string;
  doc: TimelineDocument;
}

function extractUnfinishedFromDiaryRaw(
  rawContent: string,
  filePath: string,
): { mutated: boolean; remainingContent: string; carriedTaskLines: string[]; movedCount: number } {
  const diaryDate = isDiaryDailyFilePath(filePath) ?? formatDateISO();
  const doc = parseTimelineDocument(rawContent, filePath, {
    strictTodoAnchor: true,
    allowPlainTodoLists: true,
    defaultDate: diaryDate,
  });
  const lineRanges: { start: number; end: number }[] = [];
  let movedCount = 0;
  for (const day of doc.days) {
    for (const rootTask of day.rootTasks) {
      if (!subtreeHasUnfinished(rootTask)) continue;
      movedCount++;
      lineRanges.push({ start: rootTask.lineNumber, end: rootTask.subtreeEndLine });
    }
  }
  if (movedCount === 0) {
    return { mutated: false, remainingContent: rawContent, carriedTaskLines: [], movedCount: 0 };
  }
  const lines = rawContent.split(/\r?\n/);
  const carriedTaskLines: string[] = [];
  const removed = new Set<number>();
  for (const r of lineRanges) {
    // A root checkbox can be indented under a metadata bullet in old diaries.
    // Carry only its real subtree indentation into the destination list.
    const prefix = splitQuotePrefix(lines[r.start]).rest.match(/^[ \t]*/)?.[0] ?? "";
    for (let idx = r.start; idx <= r.end; idx++) {
      removed.add(idx);
      const body = splitQuotePrefix(lines[idx]).rest;
      carriedTaskLines.push(body.startsWith(prefix) ? body.slice(prefix.length) : body);
    }
  }
  for (const day of doc.days) {
    for (const block of day.thinoBlocks) {
      let hasRem = false;
      for (let idx = block.startLine + 1; idx <= block.endLine; idx++) {
        if (removed.has(idx)) continue;
        const body = lines[idx].replace(/^\s*>\s*/, "").replace(/#[\p{L}\p{N}_\-/]+/gu, "").trim();
        if (body.length > 0) {
          hasRem = true;
          break;
        }
      }
      if (!hasRem) {
        for (let idx = block.startLine; idx <= block.endLine; idx++) removed.add(idx);
      }
    }
  }
  const nextRaw = lines
    .filter((_l, idx) => !removed.has(idx))
    .join(doc.eol)
    .replace(new RegExp(`(${doc.eol}){4,}`, "g"), `${doc.eol}${doc.eol}${doc.eol}`);
  return {
    mutated: nextRaw !== rawContent,
    remainingContent: nextRaw,
    carriedTaskLines,
    movedCount,
  };
}

export class TimelineStoreService {
  #app: App;
  #blk: (relPath: string) => boolean;
  #ntf?: (msg: string) => void;
  #canLeg: (normPath: string) => boolean;
  #diaryCfg: () => DiaryShardConfig;
  #qs = new Map<string, Promise<unknown>>();
  #parseCache = new Map<string, CachedParsedDoc>();

  constructor(
    app: App,
    isPathBlocked: (relPath: string) => boolean,
    notify?: (msg: string) => void,
    canFallbackToLegacy?: (normTargetPath: string) => boolean,
    getDiaryConfig?: () => DiaryShardConfig,
  ) {
    this.#app = app;
    this.#blk = isPathBlocked;
    this.#ntf = notify;
    this.#canLeg =
      canFallbackToLegacy ?? ((norm) => !/^life(?:\/|$)/i.test(norm));
    this.#diaryCfg = getDiaryConfig ?? (() => ({ enabled: false, splitPeriod: "month" }));
  }

  invalidateCache(relPath?: string): void {
    if (!relPath) {
      this.#parseCache.clear();
      return;
    }
    this.#parseCache.delete(normalizeVaultPath(relPath).toLowerCase());
  }

  async #readParsed(file: TFile, opts?: ParseTimelineOptions): Promise<TimelineDocument> {
    const fp = normalizeVaultPath(file.path);
    const key = fp.toLowerCase();
    const mtime = typeof file.stat?.mtime === "number" ? file.stat.mtime : 0;
    const size = typeof file.stat?.size === "number" ? file.stat.size : -1;
    const optKey = opts
      ? `${opts.allowPlainTodoLists ?? true}|${opts.requireTodoAnchor ?? false}|${opts.strictTodoAnchor ?? false}|${opts.defaultDate ?? ""}`
      : "default";

    if (mtime > 0 && size >= 0) {
      const hit = this.#parseCache.get(key);
      if (hit && hit.mtime === mtime && hit.size === size && hit.optKey === optKey) {
        return hit.doc;
      }
    }

    const raw = await this.#app.vault.cachedRead(file);
    const doc = parseTimelineDocument(raw, fp, opts);
    if (mtime > 0 && size >= 0) {
      if (this.#parseCache.size > 2000) this.#parseCache.clear();
      this.#parseCache.set(key, { mtime, size, optKey, doc });
    }
    return doc;
  }

  #leg(targetPath: string, requested = false): boolean {
    if (!requested) return false;
    return this.#canLeg(normalizeVaultPath(targetPath));
  }

  #isDirPath(norm: string): boolean {
    if (!norm) return false;
    const af = this.#app.vault.getAbstractFileByPath(norm);
    return af ? !("extension" in af) : !/\.md$/i.test(norm);
  }

  isDiaryTarget(preferredPath: string): boolean {
    if (!this.#diaryCfg().enabled) return false;
    const norm = normalizeVaultPath(preferredPath);
    if (!norm) return true;
    if (isDiaryDailyFilePath(norm)) return true;
    if (this.#isDirPath(norm)) return true;
    return /(?:^|\/)todo-timeline\.md$/i.test(norm);
  }

  findDiaryFileForDate(trackPath: string, dateISO: string): TFile | null {
    const cfg = this.#diaryCfg();
    const expected = computeDiaryDailyPath(trackPath, dateISO, cfg.splitPeriod);
    if (!this.#blk(expected)) {
      const direct = this.#app.vault.getAbstractFileByPath(expected);
      if (direct && "extension" in direct) return direct as TFile;
    }
    if (typeof this.#app.vault.getMarkdownFiles !== "function") return null;
    const diaryRoot = `${computeDiaryRootDir(trackPath).toLowerCase()}/`;
    const wantName = `${dateISO}.md`.toLowerCase();
    for (const f of this.#app.vault.getMarkdownFiles()) {
      const fp = normalizeVaultPath(f.path);
      const low = fp.toLowerCase();
      if (low.startsWith(diaryRoot) && low.endsWith(`/${wantName}`) && !this.#blk(fp)) {
        return f;
      }
      if (low === `${diaryRoot}${wantName}` && !this.#blk(fp)) {
        return f;
      }
    }
    return null;
  }

  resolveDiaryWritePath(trackPath: string, dateISO: string = formatDateISO()): string {
    const existing = this.findDiaryFileForDate(trackPath, dateISO);
    if (existing) return normalizeVaultPath(existing.path);
    return computeDiaryDailyPath(trackPath, dateISO, this.#diaryCfg().splitPeriod);
  }

  resolveWriteTargetPath(preferredPath: string): string {
    const norm = normalizeVaultPath(preferredPath);
    if (!norm) return "todo-timeline.md";
    return this.#isDirPath(norm) ? `${norm}/todo-timeline.md` : norm;
  }

  resolveTimelineFile(preferredPath: string, allowLegacyFallback = false): TFile | null {
    const norm = this.resolveWriteTargetPath(preferredPath);
    if (this.#blk(norm)) return null;

    const direct = this.#app.vault.getAbstractFileByPath(norm);
    if (direct && "extension" in direct) return direct as TFile;

    if (this.#leg(norm, allowLegacyFallback) && !this.#blk("Diary/timeline.thino.md")) {
      const legacy = this.#app.vault.getAbstractFileByPath("Diary/timeline.thino.md");
      if (legacy && "extension" in legacy) return legacy as TFile;
    }
    return null;
  }

  async #ensureFolderChain(filePath: string): Promise<void> {
    const parts = normalizeVaultPath(filePath).split("/");
    parts.pop();
    let accum = "";
    for (const seg of parts) {
      accum = accum ? `${accum}/${seg}` : seg;
      if (!this.#app.vault.getAbstractFileByPath(accum)) {
        try {
          await this.#app.vault.createFolder(accum);
        } catch {
          // Ignore existing folder
        }
      }
    }
  }

  async ensureTimelineFile(targetPath: string, dateISO?: string): Promise<TFile | null> {
    const norm = this.resolveWriteTargetPath(targetPath);
    if (this.#blk(norm)) {
      this.#ntf?.("🔒 目标时间轴受隐私规则保护");
      return null;
    }

    const existing = this.#app.vault.getAbstractFileByPath(norm);
    if (existing && "extension" in existing) return existing as TFile;

    await this.#ensureFolderChain(norm);
    const diaryDate = isDiaryDailyFilePath(norm);
    return await this.#app.vault.create(
      norm,
      diaryDate ? createDiaryDailySkeleton(dateISO ?? diaryDate) : createInitialTimelineSkeleton(dateISO),
    );
  }

  async #collectDiaryDocsForRoot(
    diaryRootPath: string,
    seenFilePaths: Set<string>,
    allDocs: TimelineDocument[],
  ): Promise<void> {
    if (typeof this.#app.vault.getMarkdownFiles !== "function") return;
    const prefix = `${normalizeVaultPath(diaryRootPath).toLowerCase()}/`;
    for (const f of this.#app.vault.getMarkdownFiles()) {
      const fp = normalizeVaultPath(f.path);
      const low = fp.toLowerCase();
      if (/\/@?INDEX\.md$/.test(fp) || !low.startsWith(prefix) || this.#blk(fp) || low.includes(".sync-conflict")) continue;
      if (seenFilePaths.has(low)) continue;
      const rel = low.slice(prefix.length);
      if (rel.startsWith(".") || rel.includes("/.")) continue;
      seenFilePaths.add(low);
      const diaryDate = isDiaryDailyFilePath(fp);
      const mtimeMs = typeof f.stat?.mtime === "number" && f.stat.mtime > 0 ? f.stat.mtime : 0;
      const mtimeISO = mtimeMs > 0 ? formatDateISO(new Date(mtimeMs)) : formatDateISO();
      const doc = await this.#readParsed(
        f,
        diaryDate
          ? {
              allowPlainTodoLists: true,
              strictTodoAnchor: true,
              defaultDate: diaryDate,
              defaultSortTimestampMs: mtimeMs,
            }
          : {
              allowPlainTodoLists: true,
              requireTodoAnchor: true,
              defaultDate: mtimeISO,
              defaultSortTimestampMs: mtimeMs,
            },
      );
      if (doc.days.length > 0 || doc.allRootTasks.length > 0) {
        allDocs.push(doc);
      }
    }
  }

  async readDocument(
    preferredPath: string | readonly string[],
    options?: { allowLegacyFallback?: boolean; includeCurrentYearArchive?: boolean },
  ): Promise<TimelineDocument | null> {
    const rawList = Array.isArray(preferredPath) ? preferredPath : [preferredPath];
    const normList = [
      ...new Set(
        rawList
          .map((p) => normalizeVaultPath(String(p ?? "")))
          .filter((p) => Boolean(p) && !this.#blk(p)),
      ),
    ];
    if (normList.length === 0) return null;

    const seenFilePaths = new Set<string>();
    const allDocs: TimelineDocument[] = [];
    const curYear = new Date().getFullYear();

    for (let idx = 0; idx < normList.length; idx++) {
      const norm = normList[idx];
      if (this.#isDirPath(norm)) {
        const prefix = `${norm.toLowerCase()}/`;
        const allMd =
          typeof this.#app.vault.getMarkdownFiles === "function"
            ? this.#app.vault.getMarkdownFiles()
            : [];
        const candidates = allMd.filter((f) => {
          const fp = normalizeVaultPath(f.path);
          const low = fp.toLowerCase();
          if (/\/@?INDEX\.md$/.test(fp) || !low.startsWith(prefix) || this.#blk(fp) || low.includes(".sync-conflict")) {
            return false;
          }
          if (seenFilePaths.has(low)) return false;
          const rel = low.slice(prefix.length);
          if (rel.startsWith(".") || rel.includes("/.")) return false;
          if (/^(?:.*\/)?archive\/todo-\d{4}\.md$/i.test(rel)) {
            return Boolean(
              options?.includeCurrentYearArchive && rel.endsWith(`archive/todo-${curYear}.md`),
            );
          }
          return true;
        });

        for (const f of candidates) {
          const fp = normalizeVaultPath(f.path);
          seenFilePaths.add(fp.toLowerCase());
          const diaryDate = isDiaryDailyFilePath(fp);
          const baseLow = fp.split("/").pop()?.toLowerCase() ?? "";
          const isDedicatedTl =
            !diaryDate &&
            (baseLow === "todo-timeline.md" ||
              baseLow.endsWith(".thino.md") ||
              /^todo-\d{4}\.md$/.test(baseLow));
          const mtimeMs = typeof f.stat?.mtime === "number" && f.stat.mtime > 0 ? f.stat.mtime : 0;
          const mtimeISO = mtimeMs > 0 ? formatDateISO(new Date(mtimeMs)) : formatDateISO();
          const finalDoc = await this.#readParsed(
            f,
            diaryDate
              ? {
                  allowPlainTodoLists: true,
                  strictTodoAnchor: true,
                  defaultDate: diaryDate,
                  defaultSortTimestampMs: mtimeMs,
                }
              : isDedicatedTl
                ? undefined
                : {
                    allowPlainTodoLists: true,
                    requireTodoAnchor: true,
                    defaultDate: mtimeISO,
                    defaultSortTimestampMs: mtimeMs,
                  },
          );
          if (
            diaryDate
              ? finalDoc.days.length > 0 || finalDoc.allRootTasks.length > 0
              : isDedicatedTl ||
                finalDoc.hasTimelineType ||
                finalDoc.allRootTasks.length > 0 ||
                finalDoc.days.some((d) => d.summaries.length > 0)
          ) {
            allDocs.push(finalDoc);
          }
        }
        continue;
      }

      // If bound to `.../todo-timeline.md`, also aggregate sibling `.../diary/**` daily shards!
      if (/(?:^|\/)todo-timeline\.md$/i.test(norm)) {
        await this.#collectDiaryDocsForRoot(computeDiaryRootDir(norm), seenFilePaths, allDocs);
      }

      const file = this.resolveTimelineFile(norm, idx === 0 && (options?.allowLegacyFallback ?? false));
      if (!file) continue;
      const fileLow = normalizeVaultPath(file.path).toLowerCase();
      if (!seenFilePaths.has(fileLow)) {
        seenFilePaths.add(fileLow);
        const fp = normalizeVaultPath(file.path);
        const diaryDate = isDiaryDailyFilePath(fp);
        const baseLow = fileLow.split("/").pop() ?? "";
        const isDedicatedTl =
          !diaryDate &&
          (baseLow === "todo-timeline.md" ||
            baseLow.endsWith(".thino.md") ||
            /^todo-\d{4}\.md$/.test(baseLow));
        const mtimeMs = typeof file.stat?.mtime === "number" && file.stat.mtime > 0 ? file.stat.mtime : 0;
        const mtimeISO = mtimeMs > 0 ? formatDateISO(new Date(mtimeMs)) : formatDateISO();
        allDocs.push(
          await this.#readParsed(
            file,
            diaryDate
              ? {
                  allowPlainTodoLists: true,
                  strictTodoAnchor: true,
                  defaultDate: diaryDate,
                  defaultSortTimestampMs: mtimeMs,
                }
              : isDedicatedTl
                ? undefined
                : {
                    allowPlainTodoLists: true,
                    requireTodoAnchor: false,
                    defaultDate: mtimeISO,
                    defaultSortTimestampMs: mtimeMs,
                  },
          ),
        );
      }

      if (options?.includeCurrentYearArchive) {
        const archivePath = computeArchivePath(file.path, curYear);
        const archLow = normalizeVaultPath(archivePath).toLowerCase();
        if (!this.#blk(archivePath) && !seenFilePaths.has(archLow)) {
          const archFile = this.#app.vault.getAbstractFileByPath(archivePath);
          if (archFile && "extension" in archFile) {
            seenFilePaths.add(archLow);
            allDocs.push(await this.#readParsed(archFile as TFile));
          }
        }
      }
    }

    if (
      allDocs.length === 0 &&
      normList.length === 1 &&
      !this.#isDirPath(normList[0]) &&
      !/(?:^|\/)todo-timeline\.md$/i.test(normList[0])
    ) {
      return null;
    }
    if (allDocs.length === 0 && normList.length === 1 && /(?:^|\/)todo-timeline\.md$/i.test(normList[0]) && !this.#diaryCfg().enabled) {
      return null;
    }
    const primaryTarget =
      this.#diaryCfg().enabled
        ? computeDiaryRootDir(normList[0])
        : normList.find((p) => !this.#isDirPath(p)) ?? normList[0];
    return mergeAndSortTimelineDocuments(allDocs, primaryTarget);
  }

  async #mut(
    targetPath: string,
    opts: { createIfMissing: boolean; allowLegacy: boolean; mismatchMsg?: string; dateISO?: string },
    transform: (raw: string, filePath: string) => MutationResult,
  ): Promise<MutationResult> {
    const normTarget = this.resolveWriteTargetPath(targetPath);
    const useLegacy = this.#leg(normTarget, opts.allowLegacy);
    const resolved = this.resolveTimelineFile(normTarget, useLegacy);
    const queueKey = resolved?.path ?? normTarget;

    return enqueueOne(this.#qs, queueKey, async () => {
      if (this.#blk(normTarget) || this.#blk(queueKey)) {
        this.#ntf?.("🔒 当前时间轴受隐私保护，无法修改");
        return NO_MUT;
      }
      const file =
        this.resolveTimelineFile(normTarget, useLegacy) ??
        (opts.createIfMissing ? await this.ensureTimelineFile(normTarget, opts.dateISO) : null);
      if (!file || !("extension" in file)) return NO_MUT;
      if (this.#blk(file.path)) {
        this.#ntf?.("🔒 当前时间轴受隐私保护，无法修改");
        return NO_MUT;
      }

      let outcome: MutationResult = NO_MUT;
      await this.#app.vault.process(file, (raw) => {
        outcome = transform(raw, file.path);
        return outcome.content;
      });
      this.invalidateCache(file.path);
      if (!outcome.mutated && outcome.reason === "fingerprint-mismatch" && opts.mismatchMsg) {
        this.#ntf?.(opts.mismatchMsg);
      }
      return outcome;
    });
  }

  async transitionTaskStatus(
    locator: TaskLocator,
    nextMarker: TaskMarkerChar,
    carrySubtasks = true,
  ): Promise<boolean> {
    return (
      await this.#mut(
        locator.filePath,
        {
          createIfMissing: false,
          allowLegacy: false,
          mismatchMsg: "↻ 时间轴内容刚发生外部变动，已安全中止防错位改写并自动刷新",
        },
        (raw, fp) =>
          applyTaskStatusTransition(raw, fp, locator, nextMarker, formatDateISO(), carrySubtasks),
      )
    ).mutated;
  }

  async editTaskText(locator: TaskLocator, newCleanText: string): Promise<boolean> {
    return (
      await this.#mut(
        locator.filePath,
        {
          createIfMissing: false,
          allowLegacy: false,
          mismatchMsg: "↻ 目标任务行已变动，安全中止修改并刷新视图",
        },
        (raw, fp) => applyTaskTextEdit(raw, fp, locator, newCleanText),
      )
    ).mutated;
  }

  async updateMemo(memo: MemoEntry, action: MemoAction): Promise<boolean> {
    return (await this.#mut(memo.sourceFilePath, {
      createIfMissing: false, allowLegacy: false,
      mismatchMsg: "速记已变化或无法唯一定位，请打开原文确认后重试",
    }, raw => applyMemoAction(raw, memo, action))).mutated;
  }

  async quickAddTask(
    targetPath: string,
    taskInput: string,
    options?: {
      dateISO?: string;
      tags?: string[];
      marker?: TaskMarkerChar;
      kind?: "todo" | "memo";
      allowLegacyFallback?: boolean;
    },
  ): Promise<boolean> {
    const targetDate = options?.dateISO ?? formatDateISO();
    if (!taskInput.split(/\r?\n/).some(line => line.trim() && !parseEntryMarker(line, targetDate))) return false;
    const useDiary = this.isDiaryTarget(targetPath);
    if (!useDiary && options?.kind === "memo") return false;
    const effectivePath = useDiary
      ? this.resolveDiaryWritePath(targetPath, targetDate)
      : targetPath;
    return (
      await this.#mut(
        effectivePath,
        {
          createIfMissing: true,
          allowLegacy: useDiary ? false : options?.allowLegacyFallback ?? true,
          dateISO: targetDate,
        },
        (raw, fp) =>
          applyQuickAddTask(raw, targetDate, taskInput, {
            tags: options?.tags,
            kind: options?.kind,
            marker: options?.marker,
            filePath: fp,
          }),
      )
    ).mutated;
  }

  async rolloverUnfinished(
    targetPath: string,
    todayISO: string = formatDateISO(),
    sourceDateISO?: string,
  ): Promise<number> {
    if (this.isDiaryTarget(targetPath) && typeof this.#app.vault.getMarkdownFiles === "function") {
      const diaryRoot = `${computeDiaryRootDir(targetPath).toLowerCase()}/`;
      const wantSourceDate = sourceDateISO ?? getYesterdayISO(todayISO);
      const diaryFiles = this.#app.vault
        .getMarkdownFiles()
        .map((f) => ({ f, date: isDiaryDailyFilePath(f.path) }))
        .filter(
          (x): x is { f: TFile; date: string } =>
            typeof x.date === "string" &&
            normalizeVaultPath(x.f.path).toLowerCase().startsWith(diaryRoot) &&
            !this.#blk(x.f.path) &&
            (sourceDateISO ? x.date === wantSourceDate : x.date === wantSourceDate || x.date < todayISO),
        )
        .sort((a, b) => b.date.localeCompare(a.date));

      let picked: { f: TFile; date: string } | undefined =
        diaryFiles.find((x) => x.date === wantSourceDate) ?? diaryFiles[0];
      if (picked && !sourceDateISO && picked.date !== wantSourceDate) {
        // Pick latest prior diary day that actually has unfinished tasks
        picked = undefined;
        for (const cand of diaryFiles) {
          const d = await this.#readParsed(cand.f, {
            strictTodoAnchor: true,
            allowPlainTodoLists: true,
            defaultDate: cand.date,
          });
          if (d.allRootTasks.some((t) => subtreeHasUnfinished(t))) {
            picked = cand;
            break;
          }
        }
      }

      if (picked) {
        const dstPath = this.resolveDiaryWritePath(targetPath, todayISO);
        if (this.#blk(dstPath) || dstPath === picked.f.path || this.#blk(picked.f.path)) return 0;
        const source = await this.#app.vault.read(picked.f);
        const res = extractUnfinishedFromDiaryRaw(source, picked.f.path);
        if (res.movedCount && res.carriedTaskLines.length) {
          // Persist the destination first. A rejected write must not lose the source.
          const written = await this.quickAddTask(targetPath, res.carriedTaskLines.join("\n"), { dateISO: todayISO });
          if (!written) return 0;
          const pruned = await this.#mut(picked.f.path, { createIfMissing: false, allowLegacy: false },
            raw => raw === source ? { mutated: true, content: res.remainingContent } : { mutated: false, content: raw });
          if (!pruned.mutated) this.#ntf?.("已写入目标日记，原日记有变化，保留原任务供核对。");
          return res.movedCount;
        }
        return 0;
      }
    }

    return (
      (
        await this.#mut(
          targetPath,
          { createIfMissing: false, allowLegacy: true },
          (raw, fp) => applyRolloverUnfinished(raw, fp, todayISO, { sourceDateISO }),
        )
      ).movedCount ?? 0
    );
  }

  async upsertDailySummary(
    targetPath: string,
    dateISO: string,
    bodyLines?: string[],
    expectedExistingBody?: string,
  ): Promise<boolean> {
    const useDiary = this.isDiaryTarget(targetPath);
    const effectivePath = useDiary ? this.resolveDiaryWritePath(targetPath, dateISO) : targetPath;
    return (
      await this.#mut(
        effectivePath,
        {
          createIfMissing: true,
          allowLegacy: useDiary ? false : true,
          dateISO,
          mismatchMsg: "↻ 今日总结刚发生外部修改，已安全中止覆盖并自动刷新",
        },
        (raw, fp) =>
          applyUpsertDailySummary(
            raw,
            dateISO,
            bodyLines ?? buildDailySummaryDraftLines(parseTimelineDocument(raw, fp), dateISO),
            fp,
            expectedExistingBody,
          ),
      )
    ).mutated;
  }

  async reorganizeTimelineToDiary(
    targetPath: string,
    splitPeriod: TimelineSplitPeriod = this.#diaryCfg().splitPeriod,
  ): Promise<{ splitDays: number; movedFiles: number; diaryRoot: string }> {
    const diaryRoot = computeDiaryRootDir(targetPath);
    if (this.#blk(diaryRoot)) throw new Error("目标 diary 目录受 blocked_paths 隐私规则保护");

    let splitDays = 0;
    let movedFiles = 0;

    // 1. Split any legacy single-file `todo-timeline.md` sections into `diary/<period>/YYYY-MM-DD.md`
    const baseDir = diaryRoot === "diary" ? "" : diaryRoot.replace(/\/diary$/i, "");
    const legacyTlPath = baseDir ? `${baseDir}/todo-timeline.md` : "todo-timeline.md";
    const legacyAf = !this.#blk(legacyTlPath)
      ? this.#app.vault.getAbstractFileByPath(legacyTlPath)
      : null;
    if (legacyAf && "extension" in legacyAf) {
      const legacyFile = legacyAf as TFile;
      const raw = await this.#app.vault.read(legacyFile);
      const doc = parseTimelineDocument(raw, legacyFile.path);
      const lines = raw.replace(/^\uFEFF/, "").split(/\r?\n/);
      const eol: "\r\n" | "\n" = raw.includes("\r\n") ? "\r\n" : "\n";

      for (let i = 0; i < doc.days.length; i++) {
        const d = doc.days[i];
        if (!lines[d.headingLine]?.trim().startsWith("# ")) continue;
        const nextStart = i + 1 < doc.days.length ? doc.days[i + 1].headingLine : lines.length;
        const rawSlice = trimTailEmpty(lines.slice(d.headingLine + 1, nextStart));
        const bodyLines = unwrapLegacyTimelineSectionToCleanDiary(rawSlice);
        const dailyPath = computeDiaryDailyPath(targetPath, d.date, splitPeriod);
        if (this.#blk(dailyPath)) continue;

        await this.#ensureFolderChain(dailyPath);
        const existingAf = this.#app.vault.getAbstractFileByPath(dailyPath);
        if (existingAf && "extension" in existingAf) {
          await this.#app.vault.process(existingAf as TFile, (cur) => {
            const addText = bodyLines.join(eol).trim();
            if (!addText || cur.includes(addText)) return cur;
            return `${cur.trimEnd()}${eol}${eol}${addText}${eol}`;
          });
          this.invalidateCache(dailyPath);
        } else {
          const skel = createDiaryDailySkeleton(d.date, eol).trimEnd();
          const bodyText = bodyLines.join(eol).trim();
          await this.#app.vault.create(
            dailyPath,
            bodyText ? `${skel}${eol}${eol}${bodyText}${eol}` : `${skel}${eol}`,
          );
        }
        splitDays++;
      }

      if (splitDays > 0 && typeof this.#app.vault.delete === "function") {
        await this.#app.vault.delete(legacyFile);
        this.invalidateCache(legacyFile.path);
      }
    }

    // 2. Relocate any existing `diary/**/YYYY-MM-DD.md` files whose period folder differs from `splitPeriod`
    if (
      typeof this.#app.vault.getMarkdownFiles === "function" &&
      typeof this.#app.fileManager?.renameFile === "function"
    ) {
      const prefix = `${diaryRoot.toLowerCase()}/`;
      const candidates = this.#app.vault.getMarkdownFiles().filter((f) => {
        const fp = normalizeVaultPath(f.path);
        return fp.toLowerCase().startsWith(prefix) && !this.#blk(fp) && Boolean(isDiaryDailyFilePath(fp));
      });
      const oldDirs = new Set<string>();
      for (const f of candidates) {
        const curNorm = normalizeVaultPath(f.path);
        const dDate = isDiaryDailyFilePath(curNorm);
        if (!dDate) continue;
        const desired = computeDiaryDailyPath(targetPath, dDate, splitPeriod);
        if (curNorm !== desired && !this.#blk(desired) && !this.#app.vault.getAbstractFileByPath(desired)) {
          const oldParent = curNorm.slice(0, curNorm.lastIndexOf("/"));
          if (oldParent && oldParent.toLowerCase() !== diaryRoot.toLowerCase()) oldDirs.add(oldParent);
          await this.#ensureFolderChain(desired);
          await this.#app.fileManager.renameFile(f, desired);
          this.invalidateCache(curNorm);
          movedFiles++;
        }
      }
      for (const dirPath of oldDirs) {
        const folderAf = this.#app.vault.getAbstractFileByPath(dirPath) as { children?: unknown[] } | null;
        if (folderAf && Array.isArray(folderAf.children) && folderAf.children.length === 0) {
          try {
            await this.#app.vault.delete(folderAf as never);
          } catch {
            // Ignore non-empty or already deleted folder
          }
        }
      }
    }

    return { splitDays, movedFiles, diaryRoot };
  }

  async archivePastYears(
    targetPath: string,
    currentYear: number = new Date().getFullYear(),
  ): Promise<{ movedSections: number; archivePaths: string[] }> {
    const file = this.resolveTimelineFile(targetPath, false);
    if (!file) return { movedSections: 0, archivePaths: [] };

    const prePlan = planYearlyArchive(await this.#app.vault.cachedRead(file), file.path, currentYear);
    const lockTargets = [file.path, ...prePlan.archives.map((a) => a.archivePath)];

    return enqueueAll(this.#qs, lockTargets, async () => {
      if (this.#blk(file.path)) throw new Error("Active timeline is protected by blocked_paths");

      const snapshot = await this.#app.vault.read(file);
      const initialPlan = planYearlyArchive(snapshot, file.path, currentYear);
      if (initialPlan.movedSectionCount === 0) return { movedSections: 0, archivePaths: [] };

      for (const arch of initialPlan.archives) {
        if (this.#blk(arch.archivePath)) throw new Error("Archive target protected by blocked_paths");
      }

      const writtenPaths: string[] = [];
      const persistedByDate = new Map<string, Set<string>>();
      const archiveGuards: { file: TFile; mtime: number; size: number }[] = [];
      const sourceEol: "\r\n" | "\n" = snapshot.includes("\r\n") ? "\r\n" : "\n";

      for (const arch of initialPlan.archives) {
        if (this.#blk(file.path) || this.#blk(arch.archivePath)) {
          throw new Error("Privacy policy changed during archive");
        }
        const folderPath = arch.archivePath.slice(0, arch.archivePath.lastIndexOf("/"));
        if (folderPath && !this.#app.vault.getAbstractFileByPath(folderPath)) {
          try {
            await this.#app.vault.createFolder(folderPath);
          } catch {
            // Ignore existing folder
          }
        }
        if (this.#blk(file.path) || this.#blk(arch.archivePath)) {
          throw new Error("Privacy policy changed during archive");
        }

        let archFile: TFile;
        const existingFile = this.#app.vault.getAbstractFileByPath(arch.archivePath);
        if (existingFile && "extension" in existingFile) {
          archFile = existingFile as TFile;
          await this.#app.vault.process(archFile, (existingRaw) =>
            buildMergedArchiveContent(
              existingRaw,
              arch,
              formatDateISO(),
              existingRaw.includes("\r\n") ? "\r\n" : sourceEol,
            ),
          );
        } else {
          archFile = await this.#app.vault.create(
            arch.archivePath,
            buildMergedArchiveContent(null, arch, formatDateISO(), sourceEol),
          );
        }

        const persistedRaw = await this.#app.vault.read(archFile);
        archiveGuards.push({ file: archFile, mtime: archFile.stat.mtime, size: archFile.stat.size });
        const verified = verifyPersistedArchiveSections(persistedRaw, arch.archivePath, arch.sections);
        for (const sec of arch.sections) {
          if (!verified.has(sec.exactText)) continue;
          const set = persistedByDate.get(sec.date) ?? new Set<string>();
          set.add(sec.exactText);
          persistedByDate.set(sec.date, set);
        }
        writtenPaths.push(arch.archivePath);
      }

      let finalMoved = 0;
      await this.#app.vault.process(file, (liveRaw) => {
        if (
          this.#blk(file.path) ||
          writtenPaths.some((p) => this.#blk(p)) ||
          archiveGuards.some((g) => g.file.stat.mtime !== g.mtime || g.file.stat.size !== g.size)
        ) {
          finalMoved = 0;
          return liveRaw;
        }
        const pruned = pruneVerifiedArchivedSections(liveRaw, file.path, persistedByDate);
        finalMoved = pruned.prunedCount;
        return pruned.content;
      });

      return { movedSections: finalMoved, archivePaths: writtenPaths };
    });
  }

  async openOrCreateDiaryForDate(
    targetPath: string,
    dateISO: string,
    opts?: {
      templatePath?: string;
      trackLabel?: string;
      now?: Date;
      evaluateTemplate?: (
        rawTemplate: string,
        ctx: { targetPath: string; dateISO: string; now: Date; trackLabel: string },
      ) => Promise<{ content: string; cursorOffset: number | null }>;
    },
  ): Promise<{ filePath: string; created: boolean; cursorOffset?: number | null } | null> {
    const existing = this.findDiaryFileForDate(targetPath, dateISO);
    if (existing) {
      return { filePath: normalizeVaultPath(existing.path), created: false };
    }

    const dailyPath = computeDiaryDailyPath(targetPath, dateISO, this.#diaryCfg().splitPeriod);
    if (this.#blk(dailyPath)) {
      this.#ntf?.("🔒 目标日记目录受本机隐私策略保护，已拒绝创建");
      return null;
    }

    const candidates: string[] = [];
    const pushCand = (raw?: string) => {
      const c = normalizeVaultPath(raw ?? "").replace(/^\/+|\/+$/g, "").trim();
      if (!c) return;
      candidates.push(/\.md$/i.test(c) ? c : `${c}.md`);
    };

    pushCand(opts?.templatePath);
    pushCand("@templates/diary.md");
    pushCand("@template/diary.md");
    try {
      const cfgDir = this.#app.vault.configDir || ".obsidian";
      const dnJsonPath = `${cfgDir}/daily-notes.json`;
      if (await this.#app.vault.adapter?.exists?.(dnJsonPath)) {
        const parsed = JSON.parse(await this.#app.vault.adapter.read(dnJsonPath)) as { template?: string };
        pushCand(parsed?.template);
      }
    } catch {
      // Ignore missing or unreadable daily-notes.json
    }
    pushCand("setup/obsidian/templates/diary.md");
    pushCand("templates/diary.md");

    let tplRaw = "";
    for (const cand of candidates) {
      if (this.#blk(cand)) continue;
      const af = this.#app.vault.getAbstractFileByPath(cand);
      if (af && "extension" in af) {
        tplRaw = await this.#app.vault.cachedRead(af as TFile);
        if (tplRaw.trim()) break;
      }
    }

    const now = opts?.now ?? new Date();
    let content = "";
    let cursorOffset: number | null = null;

    if (tplRaw.trim() && opts?.evaluateTemplate) {
      const evaluated = await opts.evaluateTemplate(tplRaw, {
        targetPath: dailyPath,
        dateISO,
        now,
        trackLabel: opts?.trackLabel ?? "",
      });
      content = evaluated.content;
      cursorOffset = evaluated.cursorOffset;
    } else if (tplRaw.trim()) {
      content = renderDiaryTemplateVariables(tplRaw, dateISO, now, opts?.trackLabel ?? "");
    } else {
      content = createDiaryDailySkeleton(dateISO, "\n", now);
    }

    await this.#ensureFolderChain(dailyPath);
    const raceAf = this.#app.vault.getAbstractFileByPath(dailyPath);
    if (raceAf && "extension" in raceAf) {
      return { filePath: normalizeVaultPath(raceAf.path), created: false };
    }
    await this.#app.vault.create(dailyPath, content);
    this.invalidateCache(dailyPath);
    return { filePath: dailyPath, created: true, cursorOffset };
  }
}
