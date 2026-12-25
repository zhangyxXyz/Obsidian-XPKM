import { formatDateTimeISO } from "../utils/markdown.ts";
import { diaryKind as kindOf } from "./diary-scope.ts";
import { extractInlineTags, parseEntryMarker, parseTaskLine, type TaskMarkerChar } from "./timeline-store.ts";

type Kind = "todo" | "memo";
type WriteOptions = {
  filePath: string;
  kind?: Kind;
  tags?: string[];
  marker?: TaskMarkerChar;
  now?: Date;
};

interface Segment {
  kind: Kind;
  stamp?: string;
  tags: string[];
  body: string[];
}

const titles = { todo: "## 📋 待办清单", memo: "## 💡 MEMO" };
const placeholder = /^[-*+]\s*(?:\[ \])?\s*$/;

function localTags(tags: string[], inherited: string[]): string[] {
  const seen = new Set(["#todo", "#memo", ...inherited.map(t => t.toLowerCase())]);
  return tags.filter(tag => {
    const key = tag.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Use the same fence boundaries for incoming drafts and existing diary text.
// An unfinished fence in the diary must not swallow a new entry.
function fencedLines(lines: string[], from = 0) {
  const fenced = new Set<number>();
  let start = lines.length;
  let fence = "";
  for (let i = from; i < lines.length; i++) {
    const line = lines[i].trim();
    if (fence) {
      fenced.add(i);
      if (line.startsWith(fence) && /^[`~]+$/.test(line)) {
        fence = "";
        start = lines.length;
      }
    } else {
      fence = line.match(/^(?:`{3,}|~{3,})/)?.[0] ?? "";
      if (fence) {
        start = i;
        fenced.add(i);
      }
    }
  }
  return { fenced, end: start };
}

function parseDraft(input: string, date: string, options: WriteOptions): Segment[] {
  const lines = input.split(/\r?\n/);
  const { fenced } = fencedLines(lines);
  const segments: Segment[] = [];
  const defaults = options.tags ?? [];
  let stamp: string | undefined;
  let tags: string[] = [];
  let body: string[] = [];
  let firstIndent = "";
  const kind = () => kindOf(tags) ?? options.kind ?? kindOf(defaults) ?? "todo";
  const flush = () => {
    if (body.length) segments.push({ kind: kind(), stamp, tags: tags.length ? tags : defaults, body });
    stamp = undefined;
    tags = [];
    body = [];
    firstIndent = "";
  };
  for (const [i, line] of lines.entries()) {
    if (fenced.has(i)) {
      body.push(line);
      continue;
    }
    const text = line.trim();
    if (!text || placeholder.test(text)) continue;
    const header = parseEntryMarker(text, date);
    if (header) {
      // Old drafts may put tags on a separate line above or below the clock.
      // A second clock, even after an empty entry, starts a fresh tag scope.
      if (body.length || (stamp && header.stamp)) flush();
      if (header.stamp) stamp = header.stamp.normalizedStamp;
      tags.push(...header.tags);
      continue;
    }
    const whitespace = line.match(/^[ \t]*/)![0];
    if (!body.length) firstIndent = whitespace;
    const indent = whitespace.startsWith(firstIndent) ? whitespace.slice(firstIndent.length) : whitespace;
    if (kind() === "memo") {
      body.push(indent + (/^(?:[-*+]|\d+\.|>)\s+/.test(text) ? text : "- " + text));
    } else {
      const box = parseTaskLine(text);
      const marker = box?.markerChar ?? (body.length ? " " : options.marker ?? " ");
      const task = box?.body ?? text.replace(/^(?:[-*+]|\d+\.)\s+/, "");
      body.push(`${indent}- [${marker}] ${task}`);
    }
  }
  flush();
  return segments;
}

interface Section {
  start: number;
  end: number;
  named?: Kind;
  anchor?: number;
  tags: string[];
}

function namedSection(title: string): Kind | undefined {
  const label = title.replace(/^[^\p{L}\p{N}]+/u, "").replace(/\s+#.*$/, "").trim();
  if (/^(?:今日待办|待办清单|待办|todo)$/i.test(label)) return "todo";
  if (/^(?:(?:速记|随记)(?:与思考)?|memo)$/i.test(label)) return "memo";
}

/** Only a heading or a standalone type declaration can designate a destination.
 * A legacy MEMO containing "- 10:00 #todo" must never become the task inbox. */
function findDestination(lines: string[], date: string, kind: Kind) {
  const fmEnd = lines[0].trim() === "---"
    ? lines.findIndex((s, i) => i > 0 && /^(---|\.\.\.)$/.test(s.trim()))
    : -1;
  const { fenced, end } = fencedLines(lines, fmEnd + 1);
  let current: Section = { start: fmEnd + 1, end, tags: [] };
  const sections = [current];
  let summary = end;
  for (let i = fmEnd + 1; i < end; i++) {
    if (fenced.has(i)) continue;
    const text = lines[i].trim();
    const title = text.match(/^#{1,6}\s+(.+)$/)?.[1];
    if ((title && /^[^\p{L}\p{N}]*每日总结(?:\s|$)/u.test(title)) || /^>\s*\[!summary(?:\||\])/i.test(text)) {
      summary = current.end = i;
      break;
    }
    if (title) {
      current.end = i;
      current = { start: i, end, named: namedSection(title), tags: [] };
      sections.push(current);
    }
    const declaration = !title && text.startsWith("#") ? parseEntryMarker(text, date) : null;
    const tags = title ? extractInlineTags(title) : declaration && !declaration.stamp ? declaration.tags : undefined;
    if (tags && kindOf(tags)) {
      current.tags = tags;
      current.anchor = i;
    }
  }
  const matching = sections.filter(s => s.named ? s.named === kind : kindOf(s.tags) === kind);
  const target = matching.find(s => s.named && kindOf(s.tags) === kind)
    ?? matching.find(s => s.named) ?? matching.at(-1);
  const memo = sections.find(s => (s.named ?? kindOf(s.tags)) === "memo");
  const insertAt = kind === "todo" && memo ? memo.start : summary;
  return { target, insertAt, fenced };
}

function append(lines: string[], segment: Segment, date: string, now: Date, suffix: string) {
  const { kind, body } = segment;
  const { target, insertAt, fenced } = findDestination(lines, date, kind);
  const stop = target?.end ?? insertAt;
  let at = stop;
  while (at > 0 && !lines[at - 1].trim()) at--;
  const output: string[] = [];
  const declared = target && kindOf(target.tags) === kind;
  const inherited = declared ? target.tags : [];
  const tags = localTags(segment.tags, inherited);
  // Without a timestamp, each top-level memo is independently editable.
  // Keep its pending flag on the item, never on a shared category line.
  const untimedTags = kind === "memo" ? tags.filter(t => t !== "#待整理") : tags;
  let remove = 0;
  let stamp = segment.stamp;
  let join = false;
  let previousTimed = false;
  if (!declared) {
    // Do not relabel older freeform notes by inserting #memo above them.
    if (!target) output.push(titles[kind], "");
    output.push("#" + kind, "");
  } else {
    const anchor = target.anchor!;
    // Remove only a trailing empty template slot. Preserve empty historical
    // timestamps, completed checkboxes and any text outside this section.
    if (at > anchor + 1 && !fenced.has(at - 1) && placeholder.test(lines[at - 1].trim())) {
      const oldEnd = at;
      at--;
      while (at > anchor + 1 && !lines[at - 1].trim()) at--;
      const previous = parseEntryMarker(lines[at - 1], date);
      if (previous?.stamp && !previous.tags.length && !fenced.has(at - 1)) {
        at--;
        while (at > anchor + 1 && !lines[at - 1].trim()) at--;
      }
      remove = oldEnd - at;
    }
    if (!stamp && at > anchor + 1) {
      let previousTags: string[] = [];
      let previousKind: Kind | undefined;
      const inlineTags: string[] = [];
      for (let i = at - 1; i > anchor; i--) {
        if (fenced.has(i)) continue;
        if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim())) break;
        const header = parseEntryMarker(lines[i], date);
        if (!header) {
          if (kind === "memo") inlineTags.push(...extractInlineTags(lines[i]));
          continue;
        }
        previousTimed = Boolean(header.stamp);
        previousTags = localTags(previousTimed ? [...header.tags, ...inlineTags] : header.tags, inherited);
        previousKind = kindOf(header.tags);
        break;
      }
      // Never search an older, matching group. Mismatches begin a new
      // timestamp on the selected diary date, not necessarily today's date.
      const comparing = previousTimed && kind === "memo"
        ? localTags([...tags, ...body.flatMap(extractInlineTags)], inherited) : untimedTags;
      join = (!previousKind || previousKind === kind) && comparing.length === previousTags.length
        && comparing.every(t => previousTags.some(p => p.toLowerCase() === t.toLowerCase()));
      if (!join) stamp = date + " " + formatDateTimeISO(now).slice(-8);
    }
  }
  if (!join && at > 0 && lines[at - 1].trim()) output.unshift("");
  if (stamp) output.push([stamp, ...tags].join(" "), "");
  else if (!join && untimedTags.length) output.push(untimedTags.join(" "), "");
  if (join && parseEntryMarker(lines[at - 1], date)) output.push("");
  if (!stamp && !previousTimed && kind === "memo" && tags.includes("#待整理")) {
    const literal = fencedLines(body).fenced;
    for (const [i, line] of body.entries()) {
      const flag = !literal.has(i) && /^(?:[-*+]|\d+\.)\s+/.test(line) && !extractInlineTags(line).includes("#待整理");
      output.push(flag ? line + " #待整理" : line);
    }
  } else {
    output.push(...body);
  }
  if (at + remove < lines.length && lines[at + remove].trim()) output.push("");
  const atEOF = at + remove === lines.length;
  lines.splice(at, remove, ...output.map((s, i) => atEOF && i === output.length - 1 ? s : s + suffix));
}

/** Write only to the selected section's physical tail. Keep all untouched
 * lines byte-for-byte, including mixed line endings in imported diaries. */
export function writeDiaryEntry(baseContent: string, targetDateISO: string, taskInput: string, options: WriteOptions): {
  mutated: boolean;
  content: string;
  reason?: "empty-input";
} {
  const segments = parseDraft(taskInput, targetDateISO, options);
  if (!segments.length) return { mutated: false, content: baseContent, reason: "empty-input" };
  const suffix = baseContent.includes("\r\n") ? "\r" : "";
  const lines = baseContent.split("\n");
  const now = options.now ?? new Date();
  for (const segment of segments) append(lines, segment, targetDateISO, now, suffix);
  return { mutated: true, content: lines.join("\n") };
}
