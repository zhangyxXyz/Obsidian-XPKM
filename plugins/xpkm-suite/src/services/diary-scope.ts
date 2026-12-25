import type { MemoEntry, ParsedStandaloneTimestamp } from "./timeline-store.ts";

type Kind = "memo" | "todo";
interface Section {
  level: number;
  declaration?: boolean;
  kind?: Kind;
  tags: string[];
}

export function diaryKind(tags: readonly string[]): Kind | undefined {
  if (tags.some(tag => /^#todo(?:\/|$)/i.test(tag))) return "todo";
  if (tags.some(tag => /^#memo(?:\/|$)/i.test(tag))) return "memo";
  return undefined;
}

// A heading or a standalone type declaration is inherited. A timestamp always
// starts a fresh local scope, even when the previous timestamp had no content.
export class DiaryScope {
  private sections: Section[] = [];
  private local: string[] = [];
  private stamp?: ParsedStandaloneTimestamp;
  private start?: number;
  private active?: MemoEntry;
  private filePath: string;
  private date: string;
  private lines: string[];
  private fmTodo: boolean;
  private publish: (memo: MemoEntry) => void;

  constructor(filePath: string, date: string, lines: string[], fmTodo: boolean, publish: (memo: MemoEntry) => void) {
    this.filePath = filePath;
    this.date = date;
    this.lines = lines;
    this.fmTodo = fmTodo;
    this.publish = publish;
  }

  get kind(): Kind | undefined {
    const local = diaryKind(this.local);
    if (local) return local;
    for (let i = this.sections.length - 1; i >= 0; i--) {
      if (this.sections[i].kind) return this.sections[i].kind;
    }
    return this.fmTodo ? "todo" : undefined;
  }

  get tags(): string[] {
    const kind = this.kind;
    const inherited = this.sections.flatMap(s => s.tags).filter(t => !diaryKind([t]) || diaryKind([t]) === kind);
    if (kind && !diaryKind(inherited) && !diaryKind(this.local)) inherited.unshift("#" + kind);
    return [...new Set([...inherited, ...this.local])];
  }

  heading(level: number, title: string, tags: string[]) {
    this.reset();
    // A standalone declaration ends at the next heading (legacy diary
    // convention). A type written on the heading also covers child headings.
    if (this.sections.at(-1)?.declaration) this.sections.pop();
    while (this.sections.length && this.sections.at(-1)!.level >= level) this.sections.pop();
    const legacyMemo = /^(?:💡\s*)?MEMO(?:\s|$)/i.test(title.trim());
    this.sections.push({ level, tags, kind: diaryKind(tags) ?? (legacyMemo ? "memo" : undefined) });
  }

  reset() {
    this.local = [];
    this.start = undefined;
    this.stamp = undefined;
    this.active = undefined;
  }

  marker(line: number, stamp: ParsedStandaloneTimestamp | null, tags: string[]) {
    this.reset();
    const kind = diaryKind(tags);
    if (!stamp && kind) {
      const level = this.sections.at(-1)?.level ?? 6;
      // Keep the heading and replace only the preceding declaration at this level.
      if (this.sections.at(-1)?.declaration) this.sections.pop();
      this.sections.push({ level, kind, tags, declaration: true });
    } else {
      this.local = tags;
      this.stamp = stamp ?? undefined;
      // A tag-only line can label many untimed notes. Editing one note must
      // never toggle a status on the shared classification line.
      this.start = stamp ? line : undefined;
    }
  }

  interrupt() {
    // A task embedded in a memo has its own source range and must not be edited
    // by an action on the surrounding memo.
    this.active = undefined;
    this.start = undefined;
  }

  collect(line: number, tags: string[]) {
    const value = this.lines[line];
    const text = value.trim();
    if (!text || /^(?:[-*+]|\d+\.)\s*(?:\[[ xX/!?\-]\])?$/.test(text) || /^%%.*%%$/.test(text)) return;
    if (!this.stamp && this.active && /^(?:[-*+]|\d+\.)\s+/.test(value)) this.interrupt();
    if (!this.active) {
      const lineNumber = this.start ?? line;
      this.active = {
        date: this.date,
        sourceFilePath: this.filePath,
        lineNumber,
        endLine: line,
        timestamp: this.stamp?.normalizedStamp,
        timePart: this.stamp?.timePart,
        tags: [...new Set(["#memo", ...this.tags.filter(t => diaryKind([t]) !== "todo")])],
        bodyLines: [],
        rawLines: [],
        pending: false,
      };
      this.publish(this.active);
    }
    const memo = this.active;
    if (memo.bodyLines.length && memo.endLine < line - 1) memo.bodyLines.push("");
    memo.bodyLines.push(value);
    memo.endLine = line;
    for (const tag of tags) if (!memo.tags.includes(tag)) memo.tags.push(tag);
    memo.pending = memo.tags.includes("#待整理");
  }
}
