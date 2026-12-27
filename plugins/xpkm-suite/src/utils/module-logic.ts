import { canonicalizeRelativeVaultPath } from "../services/local-config.ts";
import {
  computeEncodedRelativeLink,
  formatTimelinePeriodFolder,
  getDayOfYear,
  getDaysInYear,
  normalizeVaultPath,
  sanitizeNoteSlug,
  slugifyHeading,
  stripHeadingMarkdown,
  stripObsidianNoise,
} from "./markdown.ts";

// ============================================================================
// M2: Annual Progress Metrics (`[timelineN::timeline]` leap-year aware)
// ============================================================================

export const CODE_CONTEXT_SELECTOR = "code, pre, .cm-inline-code, .HyperMD-codeblock";

export function isInsideCodeContext(node: { closest?: (sel: string) => unknown } | null | undefined): boolean {
  return Boolean(node && typeof node.closest === "function" && node.closest(CODE_CONTEXT_SELECTOR));
}

/** Dataview can replace literal examples in <code>, including the placeholder N. */
export function literalTimelineField(key: string, value: string): string | null {
  if (!/^timeline(?:\d+|N)?$/i.test(key) || value.toLowerCase() !== "timeline") return null;
  return `[${key}::${value}]`;
}

export function resolveAnnualTimelineMetrics(
  explicitDayNumber: number | null,
  sourcePath: string,
  frontmatterDate?: string | null,
  fallbackNow: Date = new Date(),
): { year: number; dayOfYear: number; totalDays: number; percentage: string } {
  let noteDate: Date | null = null;
  let year = fallbackNow.getFullYear();

  const pathDateMatch = sourcePath.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (pathDateMatch) {
    year = Number(pathDateMatch[1]);
    noteDate = new Date(year, Number(pathDateMatch[2]) - 1, Number(pathDateMatch[3]));
  } else if (frontmatterDate) {
    const fmMatch = String(frontmatterDate).match(/(\d{4})[/-](\d{2})[/-](\d{2})/);
    if (fmMatch) {
      year = Number(fmMatch[1]);
      noteDate = new Date(year, Number(fmMatch[2]) - 1, Number(fmMatch[3]));
    }
  } else {
    const yearOnly = sourcePath.match(/(20\d{2})/);
    if (yearOnly) year = Number(yearOnly[1]);
  }

  const totalDays = getDaysInYear(year);
  const rawDay =
    explicitDayNumber !== null && Number.isFinite(explicitDayNumber) && explicitDayNumber > 0
      ? explicitDayNumber
      : getDayOfYear(noteDate ?? fallbackNow);
  const dayOfYear = Math.min(totalDays, Math.max(1, Math.floor(rawDay)));
  const percentage = ((dayOfYear / totalDays) * 100).toFixed(1);

  return { year, dayOfYear, totalDays, percentage };
}

// ============================================================================
// M3: Symmetric Formatting Wrap & Clear Formatting
// ============================================================================

export function closeTokenFor(openToken: string): string {
  if (openToken === "*==") return "==*";
  if (openToken === "**==") return "==**";
  if (openToken === "***==") return "==***";
  if (openToken === "==~~") return "~~==";
  if (openToken === "*==~~") return "~~==*";
  if (openToken === "*~~") return "~~*";
  return openToken;
}

export function toggleSymmetricWrap(
  selected: string,
  openToken: string,
  closeToken = closeTokenFor(openToken),
): { replacement: string; cursorOffsetInside?: number } {
  if (
    selected.length >= openToken.length + closeToken.length &&
    selected.startsWith(openToken) &&
    selected.endsWith(closeToken)
  ) {
    return {
      replacement: selected.slice(openToken.length, selected.length - closeToken.length),
    };
  }
  if (!selected) {
    return {
      replacement: `${openToken}${closeToken}`,
      cursorOffsetInside: openToken.length,
    };
  }
  return { replacement: `${openToken}${selected}${closeToken}` };
}

export function stripInlineFormatting(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/\*==~~([\s\S]*?)~~==\*/g, "$1")
    .replace(/==~~([\s\S]*?)~~==/g, "$1")
    .replace(/\*~~([\s\S]*?)~~\*/g, "$1")
    .replace(/\*\*\*==([\s\S]*?)==\*\*\*/g, "$1")
    .replace(/\*\*==([\s\S]*?)==\*\*/g, "$1")
    .replace(/\*==([\s\S]*?)==\*/g, "$1")
    .replace(/==([\s\S]*?)==/g, "$1")
    .replace(/<span\b[^>]*>([\s\S]*?)<\/span>/gi, "$1")
    .replace(/<mark\b[^>]*>([\s\S]*?)<\/mark>/gi, "$1")
    .replace(/<\/?(?:u|sup|sub)>/gi, "")
    .replace(/\*\*([\s\S]*?)\*\*/g, "$1")
    .replace(/\*([\s\S]*?)\*/g, "$1")
    .replace(/~~([\s\S]*?)~~/g, "$1")
    .replace(/`([^`]*)`/g, "$1");
}

export function toggleComposerChecklistLine(
  value: string,
  selStart: number,
  selEnd: number,
): { value: string; selStart: number; selEnd: number } {
  const lineStart = selStart <= 0 ? 0 : value.lastIndexOf("\n", selStart - 1) + 1;
  const nextNl = value.indexOf("\n", selEnd);
  const lineEnd = nextNl === -1 ? value.length : nextNl;
  const block = value.slice(lineStart, lineEnd);

  const transformed = block
    .split("\n")
    .map((line) => {
      const m = line.match(/^([ \t]*)(.*)$/);
      const indent = m ? m[1] : "";
      const rest = m ? m[2] : line;
      if (/^-\s+\[ \]\s+/.test(rest)) {
        return `${indent}${rest.replace(/^-\s+\[ \]\s+/, "- [!] ")}`;
      }
      if (/^-\s+\[[!/xX\-?]\]\s+/.test(rest)) {
        return `${indent}${rest.replace(/^-\s+\[[!/xX\-?]\]\s+/, "")}`;
      }
      const cleanBody = rest.replace(/^[-*+]\s+/, "");
      return `${indent}- [ ] ${cleanBody}`;
    })
    .join("\n");

  const nextVal = `${value.slice(0, lineStart)}${transformed}${value.slice(lineEnd)}`;
  const delta = transformed.length - block.length;
  return {
    value: nextVal,
    selStart: Math.max(lineStart, selStart + delta),
    selEnd: Math.max(lineStart, selEnd + delta),
  };
}

export function indentComposerSelection(
  value: string,
  selStart: number,
  selEnd: number,
  outdent: boolean,
): { value: string; selStart: number; selEnd: number } {
  const lineStart = selStart <= 0 ? 0 : value.lastIndexOf("\n", selStart - 1) + 1;
  if (!outdent && selStart === selEnd && !value.includes("\n")) {
    const nextVal = `${value.slice(0, lineStart)}\t${value.slice(lineStart)}`;
    return { value: nextVal, selStart: selStart + 1, selEnd: selEnd + 1 };
  }
  const nextNl = value.indexOf("\n", selEnd);
  const lineEnd = nextNl === -1 ? value.length : nextNl;
  const lines = value.slice(lineStart, lineEnd).split("\n");
  let firstDelta = 0;
  let totalDelta = 0;

  const updated = lines.map((line, i) => {
    if (outdent) {
      if (line.startsWith("\t")) {
        if (i === 0) firstDelta = -1;
        totalDelta -= 1;
        return line.slice(1);
      }
      const sp = line.match(/^ {1,4}/);
      if (sp) {
        if (i === 0) firstDelta = -sp[0].length;
        totalDelta -= sp[0].length;
        return line.slice(sp[0].length);
      }
      return line;
    }
    if (i === 0) firstDelta = 1;
    totalDelta += 1;
    return `\t${line}`;
  });

  const joined = updated.join("\n");
  // Leading newline with cursor at index 0: handled above
  return {
    value: `${value.slice(0, lineStart)}${joined}${value.slice(lineEnd)}`,
    selStart: Math.max(lineStart, selStart + firstDelta),
    selEnd: Math.max(lineStart, selEnd + totalDelta),
  };
}

function countLeadingIndentCols(raw: string): { cols: number; chars: number } {
  let cols = 0;
  let chars = 0;
  while (chars < raw.length) {
    const ch = raw[chars];
    if (ch === " ") {
      cols += 1;
      chars++;
    } else if (ch === "\t") {
      cols += 4 - (cols % 4);
      chars++;
    } else {
      break;
    }
  }
  return { cols, chars };
}

function splitBlockquotePrefix(line: string): { bqDepth: number; prefix: string; rest: string } {
  let bqDepth = 0;
  let pos = 0;
  while (pos < line.length) {
    let sp = 0;
    let cur = pos;
    while (cur < line.length && line[cur] === " " && sp < 3) {
      sp++;
      cur++;
    }
    if (cur < line.length && line[cur] === ">") {
      cur++;
      if (cur < line.length && (line[cur] === " " || line[cur] === "\t")) {
        cur++;
      }
      bqDepth++;
      pos = cur;
    } else {
      break;
    }
  }
  return { bqDepth, prefix: line.slice(0, pos), rest: line.slice(pos) };
}

function walkNthMarkdownTask<T>(
  markdown: string,
  taskIndex: number,
  onMatch: (ctx: {
    lines: string[];
    eol: string;
    lineIdx: number;
    line: string;
    bqPrefix: string;
    leadWs: string;
    marker: string;
    postWs: string;
    itemBody: string;
  }) => T | null,
): T | null {
  if (taskIndex < 0) return null;
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.split(/\r?\n/);
  let fenceChar = "";
  let fenceLen = 0;
  let prevBqDepth = -1;
  let listContentCols: number[] = [];
  let seen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const { bqDepth, prefix: bqPrefix, rest } = splitBlockquotePrefix(line);
    if (bqDepth !== prevBqDepth) {
      if (!fenceChar) listContentCols = [];
      prevBqDepth = bqDepth;
    }

    const { cols, chars } = countLeadingIndentCols(rest);
    const afterWs = rest.slice(chars);

    if (fenceChar) {
      const activeCol = listContentCols.length > 0 ? listContentCols[listContentCols.length - 1] : 0;
      const closeMatch = afterWs.match(/^(`{3,}|~{3,})[ \t]*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen && cols <= activeCol + 3) {
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }

    if (!afterWs.trim()) continue;
    while (listContentCols.length > 0 && cols < listContentCols[listContentCols.length - 1]) {
      listContentCols.pop();
    }
    const activeContentCol = listContentCols.length > 0 ? listContentCols[listContentCols.length - 1] : 0;
    if (cols >= activeContentCol + 4) continue;

    const fenceMatch = afterWs.match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceMatch && (fenceMatch[1][0] === "~" || !fenceMatch[2].includes("`"))) {
      fenceChar = fenceMatch[1][0];
      fenceLen = fenceMatch[1].length;
      continue;
    }

    const listMatch = afterWs.match(/^([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/);
    if (!listMatch) continue;

    const marker = listMatch[1];
    const postWs = listMatch[2];
    const itemBody = listMatch[3];
    let postCols = 0;
    let curCol = cols + marker.length;
    for (let k = 0; k < postWs.length; k++) {
      const step = postWs[k] === "\t" ? 4 - (curCol % 4) : 1;
      postCols += step;
      curCol += step;
    }
    listContentCols.push(cols + marker.length + (postCols >= 5 ? 1 : postCols));

    if (!/^\[[^\]][\]](?:[ \t]|$)/.test(itemBody)) continue;
    if (seen === taskIndex) {
      return onMatch({
        lines,
        eol,
        lineIdx: i,
        line,
        bqPrefix,
        leadWs: rest.slice(0, chars),
        marker,
        postWs,
        itemBody,
      });
    }
    seen++;
  }
  return null;
}

export function toggleNthMarkdownTaskCheckbox(
  markdown: string,
  taskIndex: number,
  checked?: boolean,
): string {
  return (
    walkNthMarkdownTask(markdown, taskIndex, ({ lines, eol, lineIdx, bqPrefix, leadWs, marker, postWs, itemBody }) => {
      const taskMatch = itemBody.match(/^(\[)([^\]])(\])([ \t]+[\s\S]*|[ \t]*)$/);
      if (!taskMatch) return null;
      const cur = taskMatch[2];
      const next = checked !== undefined ? (checked ? "x" : " ") : cur === "x" || cur === "X" ? " " : "x";
      lines[lineIdx] = `${bqPrefix}${leadWs}${marker}${postWs}${taskMatch[1]}${next}${taskMatch[3]}${taskMatch[4]}`;
      return lines.join(eol);
    }) ?? markdown
  );
}

export function sanitizeBlockedMarkdownEmbeds(
  markdown: string,
  sourcePath: string,
  isTargetBlocked: (rawTarget: string) => boolean,
): string {
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.split(/\r?\n/);
  let fenceChar = "";
  let fenceLen = 0;
  const REDACTED = "`🔒 受隐私保护的嵌入内容已隐藏`";

  const checkRawEmbedTarget = (rawSrc: string): boolean => {
    const trimmed = rawSrc.trim();
    if (!trimmed) return false;
    if (isTargetBlocked(trimmed)) return true;
    const basePart = trimmed.split("|")[0].split("#")[0].split("?")[0].trim();
    if (basePart && isTargetBlocked(basePart)) return true;
    return extractEmbedCandidatePaths(trimmed, sourcePath).some((cand) => isTargetBlocked(cand));
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const { rest } = splitBlockquotePrefix(line);
    const { cols, chars } = countLeadingIndentCols(rest);
    const afterWs = rest.slice(chars);
    const fenceMatch = afterWs.match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceMatch && cols <= 3) {
      const ch = fenceMatch[1][0];
      const len = fenceMatch[1].length;
      if (!fenceChar && (ch === "~" || !fenceMatch[2].includes("`"))) {
        fenceChar = ch;
        fenceLen = len;
        continue;
      } else if (fenceChar && ch === fenceChar && len >= fenceLen && fenceMatch[2].trim() === "") {
        fenceChar = "";
        fenceLen = 0;
        continue;
      }
    }
    if (fenceChar) continue;

    // Sanitize Wiki-embeds `![[target#sub|alias]]` and Markdown embeds `![alt](dest "title")` / `![alt](<dest>)`
    let nextLine = line.replace(/!\[\[([^\][\r\n]+)\]\]/g, (full, inner: string) =>
      checkRawEmbedTarget(inner) ? REDACTED : full,
    );
    nextLine = nextLine.replace(
      /!\[([^\][\r\n]*)\]\((<[^>\r\n]+>|[^)\r\n]+)\)/g,
      (full, _alt: string, rawDest: string) => {
        let dest = rawDest.trim();
        if (dest.startsWith("<") && dest.endsWith(">")) {
          dest = dest.slice(1, -1).trim();
        } else {
          dest = dest.replace(/\s+(?:"[^"]*"|'[^']*'|\([^)]*\))\s*$/, "").trim();
        }
        if (!dest) return full;
        if (/^(?:https?|data|blob):/i.test(dest)) {
          return isTargetBlocked(dest) ? REDACTED : full;
        }
        return checkRawEmbedTarget(dest) ? REDACTED : full;
      },
    );
    lines[i] = nextLine;
  }

  return lines.join(eol);
}

export function offsetToEditorPos(text: string, offset: number): { line: number; ch: number } {
  const clamped = Math.max(0, Math.min(text.length, offset));
  const slice = text.slice(0, clamped);
  const lines = slice.split("\n");
  return {
    line: Math.max(0, lines.length - 1),
    ch: lines[lines.length - 1]?.length ?? 0,
  };
}

export function editorPosToOffset(text: string, pos: { line: number; ch: number }): number {
  const lines = text.split("\n");
  const targetLine = Math.max(0, Math.min(lines.length - 1, pos.line));
  let acc = 0;
  for (let i = 0; i < targetLine; i++) {
    acc += lines[i].length + 1;
  }
  return acc + Math.max(0, Math.min(lines[targetLine]?.length ?? 0, pos.ch));
}

export type EmbeddedMarkdownEditorCtor = new (
  app: unknown,
  containerEl: HTMLElement,
  owner: Record<string, unknown>,
) => {
  editor?: {
    getValue?(): string;
    setValue?(val: string): void;
    focus?(): void;
    blur?(): void;
    replaceSelection?(text: string): void;
    getCursor?(which?: "from" | "to"): { line: number; ch: number };
    setSelection?(anchor: { line: number; ch: number }, head?: { line: number; ch: number }): void;
    posToOffset?(pos: { line: number; ch: number }): number;
    offsetToPos?(offset: number): { line: number; ch: number };
    exec?(cmd: string): void;
  };
  get?(): string;
  set?(val: string, clearHistory?: boolean): void;
  clear?(): void;
  destroy?(): void;
  unload?(): void;
  toggleSource?(): void;
  sourceMode?: boolean;
  onUpdate?(update: unknown, changed: boolean): void;
  updateBottomPadding?(): void;
};

export function extractEmbeddedEditorConstructor(
  appLike: unknown,
  createContainer?: () => HTMLElement,
  baseComponentProto?: object,
): EmbeddedMarkdownEditorCtor | null {
  const embedFn = (
    appLike as {
      embedRegistry?: {
        embedByExtension?: {
          md?: (
            ctx: { app: unknown; containerEl: HTMLElement },
            file: null,
            subpath: string,
          ) => {
            editable?: boolean;
            set?: (v: string) => void;
            showEditor?: () => void;
            editMode?: unknown;
            unload?: () => void;
          };
        };
      };
    } | null
  )?.embedRegistry?.embedByExtension?.md;
  if (typeof embedFn !== "function") return null;

  const probeEl =
    createContainer?.() ??
    (typeof document !== "undefined"
      ? document.createElement("div")
      : ({ remove() {} } as unknown as HTMLElement));

  let widget: {
    editable?: boolean;
    set?: (v: string) => void;
    showEditor?: () => void;
    editMode?: unknown;
    unload?: () => void;
  } | null = null;

  try {
    widget = embedFn({ app: appLike, containerEl: probeEl }, null, "");
    if (!widget) return null;
    widget.editable = true;
    widget.set?.("");
    widget.showEditor?.();
    const editMode = widget.editMode;
    if (!editMode || typeof editMode !== "object") return null;

    const proto1 = Object.getPrototypeOf(editMode) as Record<string, unknown> | null;
    const proto2 = proto1 ? (Object.getPrototypeOf(proto1) as Record<string, unknown> | null) : null;
    const useProto2 =
      proto2 &&
      proto2 !== Object.prototype &&
      (!baseComponentProto || proto2 !== baseComponentProto) &&
      (typeof proto2.set === "function" ||
        typeof proto2.get === "function" ||
        typeof proto2.onUpdate === "function");
    const chosen = useProto2 ? proto2 : proto1;
    const ctor = chosen?.constructor;
    return typeof ctor === "function" && ctor !== Object
      ? (ctor as EmbeddedMarkdownEditorCtor)
      : null;
  } catch {
    return null;
  } finally {
    try {
      widget?.unload?.();
    } catch {
      // Ignore cleanup errors on temporary probe widget
    }
    try {
      probeEl.remove?.();
    } catch {
      // Ignore container detach errors
    }
  }
}

export interface EmbeddedEditorOwner extends Record<string, unknown> {
  app: unknown;
  showSearch: () => void;
  toggleMode: () => void;
  onMarkdownScroll: () => void;
  getMode: () => "source";
  getViewType: () => string;
  id: string;
  scroll: number;
  editMode: unknown;
  editor: unknown;
  readonly file: null;
  readonly path: "";
}

export function createComposerEditorOwner(app: unknown, id?: string): EmbeddedEditorOwner {
  const noop = () => undefined;
  const owner: Record<string, unknown> = {
    app,
    showSearch: noop,
    toggleMode: noop,
    onMarkdownScroll: noop,
    getMode: () => "source" as const,
    getViewType: () => "xpkm-todo-board",
    id: id ?? `xpkm-diary-${Math.random().toString(36).slice(2, 8)}`,
    scroll: 0,
    editMode: null,
    editor: null,
  };
  Object.defineProperty(owner, "file", {
    get: () => null,
    set: () => undefined,
    enumerable: true,
    configurable: false,
  });
  Object.defineProperty(owner, "path", {
    get: () => "",
    set: () => undefined,
    enumerable: true,
    configurable: false,
  });
  return owner as EmbeddedEditorOwner;
}

export interface CodeSubBlock {
  readonly startLine: number;
  readonly bodyStartLine: number;
  readonly bodyEndLine: number;
  readonly closeLine: number;
  readonly indentCols: number;
}

export function measureLeadingIndentCols(line: string, tabSize: number): number {
  let cols = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === " ") cols += 1;
    else if (c === "\t") cols += tabSize - (cols % tabSize);
    else break;
  }
  return cols;
}

/** Only the Markdown prefix shared with the opening fence is a hanging indent.
 * Code indentation beyond it remains ordinary, editable source text. */
export function fenceWrapIndent(line: string, fenceCols: number, tabSize: number): number {
  return fenceCols ? Math.min(fenceCols, measureLeadingIndentCols(line, tabSize)) : 0;
}

const CLOSER_LINE_RE = /^(?:[)\]}]+|end\b|fi\b|done\b|esac\b|<\/)/i;

export function computeCodeSubBlocks(
  lines: readonly string[],
  tabSize = 4,
): CodeSubBlock[] {
  const out: CodeSubBlock[] = [];
  const n = lines.length;
  for (let i = 0; i < n - 1; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || CLOSER_LINE_RE.test(trimmed)) continue;
    if (trimmed.startsWith("//") || trimmed.startsWith("#") || trimmed.startsWith("--")) {
      // Allow `#region` / `# ...` section folds only if explicitly `#region`, skip normal single-line comments
      if (!/^#\s*region\b/i.test(trimmed)) continue;
    }

    const baseIndent = measureLeadingIndentCols(raw, tabSize);
    let bodyStart = -1;
    let bodyEnd = -1;
    let j = i + 1;
    for (; j < n; j++) {
      const tj = lines[j].trim();
      if (!tj) continue;
      const indJ = measureLeadingIndentCols(lines[j], tabSize);
      if (indJ > baseIndent) {
        if (bodyStart < 0) bodyStart = j;
        bodyEnd = j;
      } else {
        break;
      }
    }
    if (bodyStart >= 0 && bodyEnd >= bodyStart) {
      let closeLine = bodyEnd;
      if (j < n) {
        const nextTrim = lines[j].trim();
        const nextInd = measureLeadingIndentCols(lines[j], tabSize);
        if (nextTrim && nextInd === baseIndent && CLOSER_LINE_RE.test(nextTrim)) {
          closeLine = j;
        }
      }
      out.push({
        startLine: i,
        bodyStartLine: bodyStart,
        bodyEndLine: bodyEnd,
        closeLine,
        indentCols: baseIndent,
      });
    }
  }
  return out;
}

export function findInnermostCodeSubBlock(
  blocks: readonly CodeSubBlock[],
  lineIdx: number,
  foldedStarts?: ReadonlySet<number>,
): CodeSubBlock | null {
  if (lineIdx < 0) return null;
  let best: CodeSubBlock | null = null;
  let bestSpan = Infinity;
  for (const b of blocks) {
    if (foldedStarts?.has(b.startLine)) continue;
    if (lineIdx >= b.startLine && lineIdx <= b.closeLine) {
      const span = b.closeLine - b.startLine;
      if (span < bestSpan) {
        bestSpan = span;
        best = b;
      }
    }
  }
  return best;
}

export type DeclaredNoteViewMode = "preview" | "live" | "source";

export function extractDeclaredViewMode(
  frontmatter: Record<string, unknown> | null | undefined,
): DeclaredNoteViewMode | null {
  if (!frontmatter || typeof frontmatter !== "object") return null;

  const rawPrimary =
    frontmatter["view-mode"] ??
    frontmatter["view_mode"] ??
    frontmatter["view mode"] ??
    frontmatter["viewMode"] ??
    frontmatter["obsidianUIMode"];

  if (typeof rawPrimary === "string" && rawPrimary.trim()) {
    const v = rawPrimary.trim().toLowerCase();
    if (v === "preview" || v === "reading" || v === "read") return "preview";
    if (v === "live" || v === "live-preview" || v === "live_preview") return "live";
    if (v === "source") {
      const rawEdit = frontmatter["obsidianEditingMode"];
      if (typeof rawEdit === "string" && rawEdit.trim().toLowerCase() === "live") {
        return "live";
      }
      return "source";
    }
  }

  const rawEditing = frontmatter["obsidianEditingMode"];
  if (typeof rawEditing === "string" && rawEditing.trim()) {
    const e = rawEditing.trim().toLowerCase();
    if (e === "live" || e === "live-preview") return "live";
    if (e === "source") return "source";
  }
  return null;
}

function collectFrontmatterTokens(val: unknown): string[] {
  if (typeof val === "string") {
    return val
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(val)) {
    const out: string[] = [];
    for (const item of val) {
      if (typeof item === "string") {
        for (const sub of item.split(/[\s,]+/)) {
          const t = sub.trim();
          if (t) out.push(t);
        }
      }
    }
    return out;
  }
  return [];
}

export interface FolderNoteTarget {
  path: string;
  line?: number;
}

interface IndexedPosition {
  position: { start: { line: number } };
}

interface FolderNoteMetadata {
  headings?: readonly (IndexedPosition & { level: number; heading: string })[];
  links?: readonly (IndexedPosition & { link: string })[];
  listItems?: readonly IndexedPosition[];
}

/** A translated heading identifies its Topic through the actual child notes it lists. */
function topicHeadingLine(
  cache: FolderNoteMetadata,
  topic: string,
  diary: boolean,
  isVisibleLeaf: (fileName: string) => boolean,
): number | undefined {
  const line = (item: IndexedPosition) => item.position.start.line;
  const byLine = (a: IndexedPosition, b: IndexedPosition) => line(a) - line(b);
  // An H1 ends the preceding H2, whereas links under H3 still belong to that H2.
  const sections = (cache.headings ?? []).filter(h => h.level <= 2).sort(byLine);
  const listLines = new Set(cache.listItems?.map(line));
  const groups = sections.map(h => ({
    heading: h, leaves: new Set<string>(), listed: new Set<string>(), mixed: false,
  }));
  let current = -1;
  for (const link of [...(cache.links ?? [])].sort(byLine)) {
    while (current + 1 < sections.length && line(sections[current + 1]) <= line(link)) current++;
    const group = groups[current];
    if (!group || group.heading.level !== 2 || line(group.heading) === line(link)) continue;
    let relative: string;
    try {
      relative = decodeURIComponent(link.link.trim().split(/[?#]/, 1)[0]).replace(/^(?:\.\/)+/, "");
    } catch {
      continue; // Malformed percent escapes are not navigation targets.
    }
    const match = /^(?:([a-z0-9-]+)\/)?([^/\\:\0]+\.md)$/i.exec(relative);
    if (!match || /^@?INDEX\.md$/.test(match[2])) continue;
    const listed = listLines.has(line(link));
    if (match[1] !== topic) {
      if (listed || !listLines.size) group.mixed = true;
      continue;
    }
    if (diary) {
      const date = match[2].slice(0, -3);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().slice(0, 10) !== date) continue;
      const period = topic.length === 4 ? "year" : /-q/i.test(topic) ? "quarter" : "month";
      if (formatTimelinePeriodFolder(date, period) !== topic.toLowerCase()) continue;
    }
    if (!isVisibleLeaf(match[2])) continue;
    group.leaves.add(match[2]);
    if (listed) group.listed.add(match[2]);
  }

  // Prefer dedicated lists to passing references. Multiple links to different
  // anchors of a single document count only once. Never guess from display text.
  const rank = (a: typeof groups[number], b: typeof groups[number]) =>
    b.listed.size - a.listed.size || Number(a.mixed) - Number(b.mixed) || b.leaves.size - a.leaves.size;
  const [best, next] = groups.filter(g => g.leaves.size).sort(rank);
  if (best && (!next || rank(best, next) !== 0)) return line(best.heading);
  if (diary) return;
  const legacy = sections.find(h => h.level === 2 && h.heading.trim() === topic);
  return legacy && line(legacy);
}

/** Each folder owns its INDEX. Older vaults may still group Topics in the Domain index. */
export function resolveFolderNote(
  folderPath: string,
  getNote: (path: string) => FolderNoteMetadata | undefined,
  isBlocked: (path: string) => boolean,
  excludedDirs: readonly string[] = [],
): FolderNoteTarget | undefined {
  const folder = normalizeVaultPath(folderPath);
  const read = (path: string) => isBlocked(path) ? undefined : getNote(path);
  if (!folder) {
    if (folderPath === "/") {
      for (const path of ["@INDEX.md", "INDEX.md"]) if (read(path)) return { path };
    }
    return;
  }
  const parts = folder.split("/");
  if (parts.some(part => part === "." || part === "..") || isBlocked(folder)) return;
  for (const path of [`${folder}/@INDEX.md`, `${folder}/INDEX.md`]) {
    if (read(path)) return { path };
  }
  const name = parts[parts.length - 1];
  const diary = parts[1] === "diary";
  const validTopic = diary ? /^\d{4}(?:-(?:0[1-9]|1[0-2]|[qQ][1-4]))?$/.test(name) : /^[a-z0-9-]+$/.test(name);
  if (parts.length === 3 && validTopic && parts.slice(0, 2).every(part => /^[a-z0-9-]+$/.test(part)) &&
      !excludedDirs.some(prefix => {
        const dir = normalizeVaultPath(prefix).toLowerCase();
        return folder.toLowerCase() === dir || folder.toLowerCase().startsWith(dir + "/");
      })) {
    for (const nameOfIndex of ["@INDEX.md", "INDEX.md"]) {
      const path = `${parts[0]}/${parts[1]}/${nameOfIndex}`;
      const cache = read(path);
      if (!cache) continue;
      const line = topicHeadingLine(cache, name, diary, leaf => !!read(`${folder}/${leaf}`));
      if (line !== undefined) return { path, line };
      break;
    }
  }

  // Legacy folder notes remain usable in vaults without the new navigation.
  for (const path of [`${folder}/${name}.md`, `${folder}.md`]) {
    if (read(path)) return { path };
  }
}

export function isMocNoteFrontmatter(
  frontmatter: Record<string, unknown> | null | undefined,
  filePath?: string | null,
): boolean {
  if (typeof filePath === "string" && filePath) {
    const base = filePath.replace(/\\/g, "/").split("/").pop() ?? "";
    if (base === "@INDEX.md" || base === "INDEX.md") return true;
  }
  if (!frontmatter || typeof frontmatter !== "object") return false;

  if (typeof frontmatter.type === "string" && frontmatter.type.trim().toLowerCase() === "moc") {
    return true;
  }

  const tags = [
    ...collectFrontmatterTokens(frontmatter.tags),
    ...collectFrontmatterTokens(frontmatter.tag),
  ].map((t) => t.replace(/^#+/, "").toLowerCase());
  if (tags.some((t) => t === "moc" || t.startsWith("moc/"))) {
    return true;
  }

  const classes = [
    ...collectFrontmatterTokens(frontmatter.cssclasses),
    ...collectFrontmatterTokens(frontmatter.cssclass),
  ].map((c) => c.toLowerCase());
  return classes.includes("moc") || classes.includes("moc-index");
}

export interface EditorQolFileOpenGuardInput {
  readonly moduleEnabled: boolean;
  readonly openedFilePath: string | null | undefined;
  readonly isBlocked: boolean;
  readonly activeElementInProtectedUi: boolean;
  readonly activeLeafInMainRoot: boolean;
  readonly activeMarkdownFilePath: string | null | undefined;
}

export function shouldHandleEditorQolFileOpen(input: EditorQolFileOpenGuardInput): boolean {
  if (!input.moduleEnabled || !input.openedFilePath || input.isBlocked) return false;
  if (input.activeElementInProtectedUi) return false;
  if (!input.activeLeafInMainRoot) return false;
  if (!input.activeMarkdownFilePath || input.activeMarkdownFilePath !== input.openedFilePath) {
    return false;
  }
  return true;
}

export function nextTriStateMarker(
  statusOrChar: string,
): { marker: " " | "/" | "x"; carryChildren: boolean } {
  if (statusOrChar === "/") return { marker: "x", carryChildren: true };
  if (statusOrChar === "x" || statusOrChar === "X") return { marker: " ", carryChildren: true };
  const low = statusOrChar.trim().toLowerCase();
  if (low === "doing") return { marker: "x", carryChildren: true };
  if (low === "done") return { marker: " ", carryChildren: true };
  return { marker: "/", carryChildren: false };
}

export function cycleTaskLineText(
  lineText: string,
  options?: { isTimeline?: boolean; todayISO?: string },
): { lineText: string; prevMarker: string; nextMarker: " " | "/" | "x" } | null {
  const m = lineText.match(
    /^(\s*(?:>\s*)*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([ \/xX!?])(\])([ \t]+[\s\S]*|[ \t]*)$/,
  );
  if (!m) return null;
  const prevMarker = m[2];
  const { marker: nextMarker } = nextTriStateMarker(prevMarker);
  let tail = m[4];

  if (options?.isTimeline) {
    if (nextMarker === "x" && options.todayISO && !/✅\s*\d{4}-\d{2}-\d{2}/.test(tail)) {
      const trimmedRight = tail.replace(/[ \t]+$/, "");
      tail = `${trimmedRight || " "} ✅ ${options.todayISO}`;
    } else if (nextMarker === " ") {
      tail = tail.replace(/[ \t]*✅[ \t]*\d{4}-\d{2}-\d{2}\b/g, "");
    }
  }

  return {
    lineText: `${m[1]}${nextMarker}${m[3]}${tail}`,
    prevMarker,
    nextMarker,
  };
}

export function cycleNthMarkdownTaskCheckbox(
  markdown: string,
  taskIndex: number,
  options?: { isTimeline?: boolean; todayISO?: string },
): { markdown: string; nextMarker: " " | "/" | "x" } | null {
  return walkNthMarkdownTask(markdown, taskIndex, ({ lines, eol, lineIdx, line }) => {
    const cycled = cycleTaskLineText(line, options);
    if (!cycled) return null;
    lines[lineIdx] = cycled.lineText;
    return { markdown: lines.join(eol), nextMarker: cycled.nextMarker };
  });
}

export type TagPaletteClass =
  | "is-tag-todo"
  | "is-tag-worklog"
  | "is-tag-1"
  | "is-tag-2"
  | "is-tag-3"
  | "is-tag-4"
  | "is-tag-5";

export function resolveTagPaletteClass(rawTag: string): TagPaletteClass {
  const clean = rawTag.trim().replace(/^#+/, "").toLowerCase();
  if (clean === "todo" || clean.startsWith("todo/")) return "is-tag-todo";
  if (clean === "工作日志" || clean.startsWith("工作日志/")) return "is-tag-worklog";
  if (clean === "生活记录" || clean.startsWith("生活记录/")) return "is-tag-2";
  if (clean === "健康" || clean.startsWith("健康/")) return "is-tag-3";
  if (clean === "阅读" || clean.startsWith("阅读/")) return "is-tag-1";

  let hash = 0;
  for (let i = 0; i < clean.length; i++) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return `is-tag-${(hash % 5) + 1}` as TagPaletteClass;
}

// ============================================================================
// M5: Floating TOC Tree & Markdown Outline Builder
// ============================================================================

export interface HeadingInput {
  level: number;
  heading: string;
  position: { start: { line: number } };
}

export interface TocItem {
  index: number;
  level: number;
  rawHeading: string;
  cleanText: string;
  slug: string;
  line: number;
  hasChildren: boolean;
  parentIndices: number[];
}

export function buildTocItems(headings: HeadingInput[]): TocItem[] {
  const items: TocItem[] = headings.map((h, idx) => ({
    index: idx,
    level: Math.min(6, Math.max(1, h.level)),
    rawHeading: h.heading,
    cleanText: stripHeadingMarkdown(h.heading) || `Heading ${idx + 1}`,
    slug: slugifyHeading(h.heading),
    line: h.position.start.line,
    hasChildren: false,
    parentIndices: [],
  }));

  const stack: TocItem[] = [];
  for (const item of items) {
    while (stack.length > 0 && stack[stack.length - 1].level >= item.level) {
      stack.pop();
    }
    if (stack.length > 0) {
      stack[stack.length - 1].hasChildren = true;
      item.parentIndices = stack.map((s) => s.index);
    }
    stack.push(item);
  }
  return items;
}

export function buildMarkdownOutline(items: TocItem[], asLinks: boolean): string {
  if (items.length === 0) return "";
  const minLevel = Math.min(...items.map((i) => i.level));
  return items
    .map((item) => {
      const indent = "  ".repeat(Math.max(0, item.level - minLevel));
      return asLinks && item.slug
        ? `${indent}- [${item.cleanText}](#${item.slug})`
        : `${indent}- ${item.cleanText}`;
    })
    .join("\n");
}

export function isTimelineFrontmatter(frontmatter?: Record<string, unknown> | null): boolean {
  if (!frontmatter || typeof frontmatter !== "object") return false;
  if (["diary", "timeline"].includes(String(frontmatter.type ?? "").trim().toLowerCase())) return true;

  const rawCss = frontmatter.cssclasses ?? frontmatter.cssclass;
  const tokens: string[] = [];
  if (Array.isArray(rawCss)) {
    for (const item of rawCss) {
      if (typeof item === "string") tokens.push(...item.split(/[\s,]+/));
    }
  } else if (typeof rawCss === "string") {
    tokens.push(...rawCss.split(/[\s,]+/));
  }
  return tokens.some(t => t.toLowerCase() === "timeline");
}

// ============================================================================
// M6: Legacy `ad-icon` / `ad-flex` SVG Indentation & Codeblock Filter
// ============================================================================

const SKIPPED_LANGUAGES = new Set([
  "dataview",
  "dataviewjs",
  "mermaid",
  "chart",
  "echarts",
  "kanban",
]);

export const LEGACY_AD_TYPES = [
  "ad-icon",
  "ad-flex",
  "ad-kanban",
  "ad-tip",
  "ad-note",
  "ad-info",
  "ad-warning",
  "ad-quote",
  "ad-example",
] as const;

export type LegacyAdType = (typeof LEGACY_AD_TYPES)[number];

const DEFAULT_AD_ICONS: Record<string, string> = {
  kanban: "columns-3",
  tip: "flame",
  note: "pencil",
  info: "info",
  warning: "alert-triangle",
  quote: "quote",
  example: "list",
};

export interface ParsedLegacyAdBlock {
  kind: string;
  title: string;
  showTitleBar: boolean;
  collapse: "none" | "open" | "closed";
  icon: string;
  colorRgb: string | null;
  bodyMarkdown: string;
}

export function normalizeLegacyAdSource(source: string): string {
  return source.replace(/<svg\b[\s\S]*?<\/svg>/gi, (svgBlock) =>
    svgBlock
      .split(/\r?\n/)
      .map((line) => line.trim())
      .join("\n"),
  );
}

export function parseLegacyAdBlock(adTypeOrKind: string, rawSource: string): ParsedLegacyAdBlock {
  const kind = adTypeOrKind.toLowerCase().replace(/^ad-/, "");
  const normalized = normalizeLegacyAdSource(rawSource);
  const lines = normalized.split(/\r?\n/);

  let explicitTitle: string | null = null;
  let collapse: "none" | "open" | "closed" = "none";
  let customIcon: string | null = null;
  let colorRgb: string | null = null;

  let idx = 0;
  while (idx < lines.length) {
    const m = lines[idx].match(/^\s*(title|collapse|icon|color)\s*:(.*)$/i);
    if (!m) break;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "title") {
      explicitTitle = val;
    } else if (key === "collapse") {
      const low = val.toLowerCase();
      collapse = low === "closed" ? "closed" : low === "none" ? "none" : "open";
    } else if (key === "icon" && val) {
      customIcon = val;
    } else if (key === "color" && /^\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}$/.test(val)) {
      colorRgb = val.replace(/\s+/g, " ");
    }
    idx++;
  }

  const isBareLayout = kind === "icon" || kind === "flex" || kind === "kanban";
  const defaultTitle = `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
  const collapsible = collapse !== "none";
  const showTitleBar =
    collapsible || (explicitTitle !== null ? explicitTitle.length > 0 : !isBareLayout);
  const resolvedTitle =
    explicitTitle !== null && (explicitTitle.length > 0 || !collapsible)
      ? explicitTitle
      : defaultTitle;

  return {
    kind,
    title: resolvedTitle,
    showTitleBar,
    collapse,
    icon: customIcon ?? DEFAULT_AD_ICONS[kind] ?? "info",
    colorRgb,
    bodyMarkdown: lines.slice(idx).join("\n").replace(/^\n+/, ""),
  };
}

export interface CodeblockElementLike {
  classList?: { contains(token: string): boolean };
  dataset?: Record<string, string | undefined>;
  closest?: (selector: string) => unknown;
}

export function shouldSkipCodeblockPreElement(
  pre: CodeblockElementLike,
  containerEl?: CodeblockElementLike | null,
): boolean {
  if (pre.dataset?.xpkmEnhanced === "1") return true;
  if (
    pre.classList?.contains("frontmatter") ||
    pre.classList?.contains("mod-frontmatter") ||
    containerEl?.classList?.contains("mod-frontmatter") ||
    containerEl?.classList?.contains("frontmatter")
  ) {
    return true;
  }
  return Boolean(
    pre.closest?.(
      ".xpkm-codeblock-wrap, .mermaid, .block-language-dataview, .block-language-dataviewjs, .mod-frontmatter, .frontmatter, .frontmatter-container, .metadata-container",
    ),
  );
}

export interface GutterSpanBoxLike {
  readonly offsetTop: number;
  readonly offsetHeight: number;
}

export function findGutterLineAtOffset(
  spans: readonly GutterSpanBoxLike[],
  relY: number,
): number {
  const n = spans.length;
  if (n === 0 || relY < spans[0].offsetTop) return -1;
  const last = spans[n - 1];
  const lastBottom = last.offsetTop + (last.offsetHeight || 22);
  if (relY >= lastBottom) return -1;

  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const top = spans[mid].offsetTop;
    const bottom = mid + 1 < n ? spans[mid + 1].offsetTop : lastBottom;
    if (relY < top) hi = mid - 1;
    else if (relY >= bottom) lo = mid + 1;
    else return mid;
  }
  return -1;
}

export function extractEmbedCandidatePaths(rawSrc: string, activeFilePath: string): string[] {
  const cleaned = rawSrc.split("|")[0].split("#")[0].split("?")[0].trim();
  if (!cleaned) return [];
  let decoded = cleaned;
  try {
    decoded = decodeURIComponent(cleaned);
  } catch {
    // Keep raw path when malformed URI sequence
  }
  const out = new Set<string>();
  for (const variant of [cleaned, decoded]) {
    const norm = variant.replace(/\\/g, "/").trim();
    if (!norm) continue;
    const stripped = norm.replace(/^\/+/, "");
    if (stripped) {
      out.add(stripped);
      if (!/\.[A-Za-z0-9]+$/.test(stripped)) out.add(`${stripped}.md`);
    }
    const base = activeFilePath.replace(/\\/g, "/").split("/");
    base.pop();
    for (const seg of norm.split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") base.pop();
      else base.push(seg);
    }
    const rel = base.join("/");
    if (rel) {
      out.add(rel);
      if (!/\.[A-Za-z0-9]+$/.test(rel)) out.add(`${rel}.md`);
    }
  }
  return [...out];
}

const LANG_MAP: Record<string, string> = {};
for (const grp of "js,javascript,mjs,cjs:JavaScript|ts,typescript:TypeScript|jsx:JSX|tsx:TSX|py,python:Python|ps1,powershell,pwsh:PowerShell|sh,bash,shell,zsh:Shell|yml,yaml:YAML|json,jsonc:JSON|jsonl:JSONL|md,markdown:Markdown|html:HTML|css:CSS|scss:SCSS|sql:SQL|xml:XML|toml:TOML|ini:INI|cpp,c++:C++|c:C|cs,csharp:C#|go:Go|rs,rust:Rust|java:Java|hlsl:HLSL|glsl:GLSL".split("|")) {
  const [keys, label] = grp.split(":");
  for (const k of keys.split(",")) LANG_MAP[k] = label;
}

export function formatCodeLanguageLabel(rawLang: string, compact: boolean): string {
  const clean = rawLang.trim().toLowerCase();
  if (compact) {
    if (!clean) return "";
    if (clean === "sh" || clean === "bash" || clean === "zsh") return "SHELL";
    if (clean === "ps1" || clean === "pwsh") return "POWERSHELL";
    if (clean === "py") return "PYTHON";
    if (clean === "yml") return "YAML";
    return clean.toUpperCase();
  }
  if (!clean) return "Code";
  return LANG_MAP[clean] ?? `${clean.charAt(0).toUpperCase()}${clean.slice(1)}`;
}

export function shouldSkipCodeblockEnhancement(langClass: string): boolean {
  const lower = langClass.toLowerCase();
  if (!lower) return false;
  return SKIPPED_LANGUAGES.has(lower) || lower.startsWith("ad-");
}

// ============================================================================
// M7: XPKM CLI `query --json` Response Normalizer + Privacy Filter
// ============================================================================

/** Do not forward stale vault selectors to a bundled or custom CLI, even on Windows. */
export function xpkmCliEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...source };
  for (const name of Object.keys(env)) {
    if (/^XPKM_(?:ROOT|CONFIG_DIR|LOCAL_DIR)$/i.test(name)) delete env[name];
  }
  return env;
}

/** Never look outside the active vault unless the user supplied an absolute script path. */
export function selectXpkmScript(
  vault: string | null,
  override: string | undefined,
  path: Pick<typeof import("node:path"), "resolve" | "relative" | "isAbsolute">,
  isFile: (absolute: string) => boolean,
  checkVaultPath: (relative: string) => void,
): string | null {
  if (!vault) return null;
  for (const candidate of [override?.trim(), "setup/tools/xpkm/xpkm.py", "xpkm.py"]) {
    if (!candidate) continue;
    try {
      const full = path.resolve(vault, candidate);
      const rel = path.relative(vault, full);
      if (path.isAbsolute(rel) || /^\.\.(?:[\\/]|$)/.test(rel)) {
        if (!path.isAbsolute(candidate)) continue;
      } else {
        checkVaultPath(rel);
      }
      if (isFile(full)) return full;
    } catch {
      // Missing, blocked or inaccessible candidate. Try the next local entry.
    }
  }
  return null;
}

export interface NormalizedNeighbor {
  pageId: string;
  label: string;
  direction?: string;
}

export interface NormalizedRelatedPage {
  pageId: string;
  label: string;
  relation: "topic" | "domain";
  via: string;
  similarity: number;
}

export interface NormalizedQueryHit {
  pageId: string;
  title: string;
  section: string;
  startLine: number;
  endLine: number;
  score: number | null;
  noul: number | null;
  why: string;
  snippet: string;
  neighbors1Hop: NormalizedNeighbor[];
}

export interface NormalizedQueryResponse {
  mode: string;
  lowConfidence: boolean;
  staleWarning: boolean;
  warnings: string[];
  hits: NormalizedQueryHit[];
  globalNeighbors1Hop: NormalizedNeighbor[];
  relatedPages: NormalizedRelatedPage[];
  directoryHints: NormalizedNeighbor[];
  directoryBoost: boolean;
}

function parseNeighborList(
  rawList: unknown,
  isBlocked: (p: string) => boolean,
): NormalizedNeighbor[] {
  if (!Array.isArray(rawList)) return [];
  const out: NormalizedNeighbor[] = [];
  for (const entry of rawList) {
    if (typeof entry === "string") {
      const p = normalizeVaultPath(entry);
      if (p && !isBlocked(p)) out.push({ pageId: p, label: p });
    } else if (entry && typeof entry === "object") {
      const o = entry as Record<string, unknown>;
      const p = normalizeVaultPath(String(o.page_id ?? o.path ?? o.dst ?? o.src ?? o.target ?? ""));
      if (p && !isBlocked(p)) {
        out.push({
          pageId: p,
          label: typeof o.title === "string" && o.title ? o.title : p,
          direction: typeof o.direction === "string" ? o.direction : undefined,
        });
      }
    }
  }
  return out;
}

export function normalizeXpkmQueryJson(
  rawJson: unknown,
  isBlocked: (relPath: string) => boolean,
): NormalizedQueryResponse {
  const root =
    rawJson && typeof rawJson === "object" ? (rawJson as Record<string, unknown>) : {};

  const mode = String(root.mode ?? root.retrieval_mode ?? "hybrid");
  const lowConfidence = Boolean(root.low_confidence ?? root.lowConfidence ?? false);
  const staleWarning = Boolean(root.stale_warning ?? root.staleWarning ?? false);

  const warnings: string[] = [];
  if (Array.isArray(root.warnings)) {
    for (const w of root.warnings) if (w) warnings.push(String(w));
  } else if (typeof root.warning === "string" && root.warning) {
    warnings.push(root.warning);
  }

  const rawHits = Array.isArray(root.results)
    ? root.results
    : Array.isArray(root.hits)
      ? root.hits
      : Array.isArray(root.items)
        ? root.items
        : [];

  const hits: NormalizedQueryHit[] = [];
  for (const item of rawHits) {
    if (!item || typeof item !== "object") continue;
    const h = item as Record<string, unknown>;
    const pageId = normalizeVaultPath(
      String(h.page_id ?? h.path ?? h.file ?? h.rel_path ?? ""),
    );
    if (!pageId || isBlocked(pageId)) continue;

    const title = String(h.title ?? pageId.split("/").pop()?.replace(/\.md$/i, "") ?? pageId);
    const section = String(h.heading_path ?? h.section ?? h.heading ?? "");
    const startLine = Math.max(
      1,
      Number(h.start_line ?? h.line ?? (Array.isArray(h.lines) ? h.lines[0] : 1)) || 1,
    );
    const endLine = Math.max(
      startLine,
      Number(h.end_line ?? (Array.isArray(h.lines) ? h.lines[1] : startLine)) || startLine,
    );

    const rawScore = Number(h.score ?? h.final_score ?? h.rrf_score);
    const score = Number.isFinite(rawScore) ? rawScore : null;
    const rawNoul = Number(h.noul);
    const noul = Number.isFinite(rawNoul) ? rawNoul : null;

    let why = "";
    if (typeof h.why === "string" && h.why.trim()) {
      why = h.why.trim();
    } else if (Array.isArray(h.why)) {
      why = h.why.map(String).join(" · ");
    } else if (typeof h.reason === "string" && h.reason.trim()) {
      why = h.reason.trim();
    } else {
      const parts = [`mode=${mode}`];
      if (noul !== null) parts.push(`noul=${noul.toFixed(3)}`);
      if (typeof h.status === "string" && h.status !== "current") {
        parts.push(`status=${h.status}`);
      }
      why = parts.join(" · ");
    }

    const snippet = stripObsidianNoise(
      String(h.snippet ?? h.body_text ?? h.text ?? h.excerpt ?? h.summary ?? ""),
    ).slice(0, 260);

    hits.push({
      pageId,
      title,
      section,
      startLine,
      endLine,
      score,
      noul,
      why,
      snippet,
      neighbors1Hop: parseNeighborList(h.neighbors_1hop ?? h.neighbors ?? h.one_hop, isBlocked),
    });
  }

  const globalNeighbors1Hop = parseNeighborList(root.neighbors_1hop ?? root.neighbors, isBlocked);
  const relatedPages: NormalizedRelatedPage[] = [];
  const directoryHints: NormalizedNeighbor[] = [];
  const nav = root.navigation as Record<string, unknown> | undefined;
  const seeds = new Set(hits.map(h => h.pageId));
  const shown = new Set([...seeds, ...globalNeighbors1Hop.map(n => n.pageId)]);
  for (const h of hits) for (const n of h.neighbors1Hop) shown.add(n.pageId);
  if ((lowConfidence || !hits.length) && Array.isArray(nav?.candidates)) {
    for (const hint of nav.candidates) {
      if (typeof hint?.page_id !== "string" || /^[\\/]/.test(hint.page_id.trim())) continue;
      const pageId = canonicalizeRelativeVaultPath(hint.page_id);
      if (!pageId || !/\.md$/i.test(pageId) || /(?:^|\/)(?:[.@]|INDEX\.md$)/.test(pageId) ||
          shown.has(pageId) || isBlocked(pageId) || !Array.isArray(hint.index_path) ||
          hint.index_path.some((p: unknown) => typeof p !== "string" || isBlocked(p))) continue;
      shown.add(pageId);
      directoryHints.push({ pageId, label: pageId });
      if (directoryHints.length === 3) break;
    }
  }
  if (!lowConfidence && hits.length && Array.isArray(root.related_pages)) {
    for (const raw of root.related_pages) {
      if (!raw || typeof raw !== "object") continue;
      const { page_id, title, relation, via, similarity } = raw;
      if (typeof page_id !== "string" || typeof via !== "string" ||
          (relation !== "topic" && relation !== "domain") || !Number.isFinite(similarity)) continue;
      const pageId = normalizeVaultPath(page_id);
      const seed = normalizeVaultPath(via);
      if (!seeds.has(seed) || !pageId || shown.has(pageId) || isBlocked(pageId)) continue;
      shown.add(pageId);
      relatedPages.push({
        pageId, label: typeof title === "string" && title ? title : pageId,
        via: seed, relation, similarity,
      });
    }
  }

  return {
    mode,
    lowConfidence,
    staleWarning,
    warnings,
    hits,
    globalNeighbors1Hop,
    relatedPages,
    directoryHints,
    directoryBoost: nav?.strategy === "fts5+tree",
  };
}

// ============================================================================
// M9: Pasted Image Target Naming, Alt Pipe Modifiers & Depth-Calculated Embed
// ============================================================================

/** M10 can add timestamps while the paste dialog is open. Only rebase an unchanged body. */
export function pasteLineShift(before: string, current: string, start: number): number | undefined {
  if (before === current) return 0;
  const header = (s: string) => /^---\r?\n(?:[^\n]*\n)*?---\r?\n/.exec(s)?.[0] ?? "";
  const a = header(before), b = header(current);
  if (!b || (before.startsWith("---\n") && !a) || before.slice(a.length) !== current.slice(b.length)) return;
  const fields = (h: string) => h.split(/\r?\n/).slice(1, -2)
    .filter(row => !/^(?:created|updated):[ \t]*["']?\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d:\d\d)?["']?[ \t]*$/.test(row))
    .join("\n");
  const oldLines = a.split("\n").length - 1;
  if (start < oldLines || fields(a) !== fields(b)) return;
  return b.split("\n").length - 1 - oldLines;
}

function safeImageSegment(clean: string): string {
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? "_" + clean : clean;
}

function imageStem(raw: string, ext: string): string {
  const value = raw.trim();
  const stem = value.toLowerCase().endsWith("." + ext) ? value.slice(0, -ext.length - 1) : value;
  const clean = Array.from(stem.replace(/[\x00-\x1f\\/:*?"<>|\s-]+/g, "-"))
    .slice(0, 60).join("").replace(/^[.-]+|[.-]+$/g, "");
  return safeImageSegment(clean);
}

export function sanitizeAttachmentSubfolder(rawSubfolder: string | undefined, notePath?: string): string {
  if (!rawSubfolder) return "";
  let raw = rawSubfolder.trim();
  if (!raw) return "";

  const normNote = notePath ? normalizeVaultPath(notePath) : "";
  const firstSlash = normNote.indexOf("/");
  const brainSeg = firstSlash > 0 ? normNote.slice(0, firstSlash) : "";
  raw = raw.replace(/\{brain\}/gi, () => brainSeg);

  const parts = raw
    .replace(/\\/g, "/")
    .split("/")
    .map(seg => safeImageSegment(seg.replace(/[\x00-\x1f:*?"<>|]+/g, "-").replace(/^[.\s]+|[.\s]+$/g, "")))
    .filter(Boolean);

  if (parts.length > 0 && (parts[0].toLowerCase() === "@attachments" || parts[0].toLowerCase() === "_attachments")) {
    parts.shift();
  }
  return parts.join("/");
}

/** Mirror the note path. A literal slash selects the base folder in the dialog. */
export function imageArchive(notePath: string, targetMode: "attachments" | "local-assets", subfolder?: string) {
  const note = canonicalizeRelativeVaultPath(notePath);
  if (!note) throw Error("Invalid note path");
  const local = targetMode === "local-assets";
  const example = /^@example\/(?:custom\/)?/i;
  const root = local ? note.slice(0, note.lastIndexOf("/") + 1) + "assets"
    : example.test(note) ? "@example/custom/@attachments" : "@attachments";
  const article = sanitizeAttachmentSubfolder(note.replace(example, "").replace(/\.md$/i, ""));
  const sub = sanitizeAttachmentSubfolder(subfolder?.trim() || (local ? "" : article), note);
  return { article, sub, folder: sub ? root + "/" + sub : root };
}

export function buildPastedImageTarget(options: {
  notePath: string;
  noteBasename: string;
  ext: string;
  targetMode: "attachments" | "local-assets";
  subfolder?: string;
  sourceName?: string;
  customStem?: string;
  altText?: string;
  /** Lowercase names in this directory, including earlier items in this batch. */
  taken?: Set<string>;
}) {
  const { notePath, ext, taken } = options;
  if (!/^(?:drawio\.)?[a-z0-9]+$/i.test(ext)) throw Error("Invalid image extension");
  const { folder } = imageArchive(notePath, options.targetMode, options.subfolder);
  const source = imageStem((options.sourceName || "").replace(/\.jpeg$/i, ".jpg"), ext);
  const generic = !/\p{L}/u.test(source) ||
    /^(?:(?:pasted-)?image|screenshot|screen-shot|img|clipboard|截图|屏幕快照|屏幕截图|截屏|微信截图|粘贴的图片)(?:[-_.()\d]|at|上午|下午)*$|^[a-f0-9-]{24,}$/i.test(source);
  const slug = sanitizeNoteSlug(options.noteBasename);
  const fallback = /\p{L}/u.test(slug) ? imageStem(slug, "") : "image";
  const named = imageStem(options.customStem || "", ext) || (!generic && source);
  const base = named || fallback;
  let n = named ? 0 : 1;
  let stem: string, fileName: string;
  do {
    stem = n ? base + "-" + String(n).padStart(2, "0") : base;
    fileName = stem + "." + ext;
    n++;
  } while (taken?.has(fileName.toLowerCase()));
  taken?.add(fileName.toLowerCase());

  const vaultSavePath = folder + "/" + fileName;
  const relLink = computeEncodedRelativeLink(notePath, vaultSavePath);
  const alt = (options.altText ?? "").replace(/[\[\]\r\n]/g, "").trim();
  return {
    vaultSavePath,
    markdownEmbed: `![${alt}](${relLink})`,
    stem, fileName, folder,
  };
}

export interface ParsedBannerFrontmatter {
  rawSource: string;
  cleanTarget: string;
  isExternalUrl: boolean;
  focalXPercent: number;
  focalYPercent: number;
  icon: string;
  style?: "solid" | "gradient";
}

export function normalizeBannerFocalPercent(val: unknown, fallback = 50): number {
  if (val === null || val === undefined || val === "") return fallback;
  if (typeof val === "string") {
    const s = val.trim();
    if (!s) return fallback;
    if (s.endsWith("%")) {
      const p = Number(s.slice(0, -1));
      return Number.isFinite(p) ? Math.max(0, Math.min(100, p)) : fallback;
    }
    const n = Number(s);
    if (!Number.isFinite(n)) return fallback;
    return n >= 0 && n <= 1 ? Math.round(n * 1000) / 10 : Math.max(0, Math.min(100, n));
  }
  if (typeof val === "number" && Number.isFinite(val)) {
    return val >= 0 && val <= 1 ? Math.round(val * 1000) / 10 : Math.max(0, Math.min(100, val));
  }
  return fallback;
}

export function parseBannerFrontmatter(
  frontmatter: Record<string, unknown> | null | undefined,
): ParsedBannerFrontmatter | null {
  if (!frontmatter || typeof frontmatter !== "object") return null;
  const rawVal = frontmatter.banner;
  let rawStr = "";
  if (typeof rawVal === "string") {
    rawStr = rawVal.trim();
  } else if (Array.isArray(rawVal) && rawVal.length > 0) {
    // Handle accidental YAML `banner: [[foo.jpg]]` parsed as nested array `[["foo.jpg"]]`
    const inner = Array.isArray(rawVal[0]) ? rawVal[0][0] : rawVal[0];
    if (typeof inner === "string") rawStr = inner.trim();
  }
  if (!rawStr || rawStr === "undefined" || rawStr === "null" || rawStr.includes("<%")) {
    return null;
  }

  let clean = rawStr;
  const wikiMatch = clean.match(/^!?\[\[([^\]]+)\]\]$/);
  if (wikiMatch) {
    clean = wikiMatch[1].split("|")[0].split("#")[0].trim();
  } else {
    const mdMatch = clean.match(/^!?\[[^\]]*\]\(([^)]+)\)$/);
    if (mdMatch) clean = mdMatch[1].trim();
  }
  clean = clean.replace(/^['"]+|['"]+$/g, "").trim();
  if (!clean) return null;

  const isExternalUrl = /^https?:\/\//i.test(clean);
  if (!isExternalUrl) {
    clean = clean.replace(/\\/g, "/");
  }

  const rawIcon = frontmatter.banner_icon ?? frontmatter["banner-icon"];
  const iconStr =
    typeof rawIcon === "string" && rawIcon.trim() && rawIcon.trim() !== "undefined" && rawIcon.trim() !== "null"
      ? rawIcon.trim().slice(0, 12)
      : "";

  const rawStyle =
    frontmatter.banner_style ??
    frontmatter["banner-style"] ??
    frontmatter["Banner style"] ??
    frontmatter["banner style"];
  const styleNorm = typeof rawStyle === "string" ? rawStyle.trim().toLowerCase() : "";
  const style: "solid" | "gradient" | undefined =
    styleNorm === "solid" ? "solid" : styleNorm === "gradient" ? "gradient" : undefined;

  return {
    rawSource: rawStr,
    cleanTarget: clean,
    isExternalUrl,
    focalXPercent: normalizeBannerFocalPercent(frontmatter.banner_x ?? frontmatter["banner-x"], 50),
    focalYPercent: normalizeBannerFocalPercent(frontmatter.banner_y ?? frontmatter["banner-y"], 50),
    icon: iconStr,
    ...(style ? { style } : {}),
  };
}

export type MediaAlignMode = "left" | "center" | "right" | "float-left" | "float-right";

export interface ParsedImageModifiers {
  cleanAlt: string;
  align: MediaAlignMode | null;
  inline: boolean;
  widthCss: string | null;
  heightCss: string | null;
  diagram: boolean;
  circle: boolean;
  banner: boolean;
  hadModifier: boolean;
}

export function parseMediaDimensionToken(
  normToken: string,
): { widthCss: string; heightCss: string | null } | null {
  const pct = normToken.match(/^(\d{1,3}(?:\.\d+)?)%$/);
  if (pct) {
    const v = Number(pct[1]);
    if (v > 0 && v <= 100) return { widthCss: `${v}%`, heightCss: null };
  }
  const px = normToken.match(/^(\d{2,4})(?:px)?$/);
  if (px) {
    const w = Number(px[1]);
    if (w >= 16 && w <= 4096) return { widthCss: `${w}px`, heightCss: null };
  }
  const wh = normToken.match(/^(\d{2,4})[x×](\d{2,4})$/i);
  if (wh) {
    const w = Number(wh[1]);
    const h = Number(wh[2]);
    if (w >= 16 && w <= 4096 && h >= 16 && h <= 4096) {
      return { widthCss: `${w}px`, heightCss: `${h}px` };
    }
  }
  return null;
}

export function parseImageAltModifiers(
  rawAlt: string,
  isInternalEmbed = false,
): ParsedImageModifiers {
  const empty: ParsedImageModifiers = {
    cleanAlt: rawAlt,
    align: null,
    inline: false,
    widthCss: null,
    heightCss: null,
    diagram: false,
    circle: false,
    banner: false,
    hadModifier: false,
  };
  if (!rawAlt || (!rawAlt.includes("|") && !isInternalEmbed)) {
    // Still allow standalone modifier alt like ![50%](img.png) or ![left](img.png)
    const solo = rawAlt.trim().toLowerCase();
    const soloDim = parseMediaDimensionToken(solo);
    if (
      !soloDim &&
      !["left", "right", "center", "middle", "inll", "inlr", "float-left", "float-right", "inl", "inline", "diagram", "light-blue", "circle", "banner"].includes(solo)
    ) {
      return empty;
    }
  }

  const parts = rawAlt.split("|");
  const kept: string[] = [];
  let align: MediaAlignMode | null = null;
  let inline = false;
  let widthCss: string | null = null;
  let heightCss: string | null = null;
  let diagram = false;
  let circle = false;
  let banner = false;
  let hadModifier = false;

  parts.forEach((seg, idx) => {
    const norm = seg.replace(/[*_~`]+/g, "").trim().toLowerCase();
    if (!norm && idx > 0) {
      hadModifier = true;
      return;
    }
    const dim = parseMediaDimensionToken(norm);
    // Avoid treating pure numeric note title like ![100](...) as 100px when it's a single-segment non-embed alt
    const allowNumericAtZero = isInternalEmbed || parts.length > 1 || norm.endsWith("%") || norm.includes("x");
    if (dim && (idx > 0 || allowNumericAtZero)) {
      widthCss = dim.widthCss;
      if (dim.heightCss) heightCss = dim.heightCss;
      hadModifier = true;
      return;
    }
    if (norm === "left") {
      align = "left";
      hadModifier = true;
    } else if (norm === "right") {
      align = "right";
      hadModifier = true;
    } else if (norm === "center" || norm === "middle") {
      align = "center";
      hadModifier = true;
    } else if (norm === "inll" || norm === "float-left") {
      align = "float-left";
      hadModifier = true;
    } else if (norm === "inlr" || norm === "float-right") {
      align = "float-right";
      hadModifier = true;
    } else if (norm === "inl" || norm === "inline") {
      inline = true;
      hadModifier = true;
    } else if (norm === "diagram" || norm === "light-blue") {
      diagram = true;
      hadModifier = true;
    } else if (norm === "circle") {
      circle = true;
      hadModifier = true;
    } else if (norm === "banner") {
      banner = true;
      widthCss = widthCss ?? "100%";
      hadModifier = true;
    } else {
      kept.push(seg);
    }
  });

  return {
    cleanAlt: kept.join("|").trim(),
    align,
    inline,
    widthCss,
    heightCss,
    diagram,
    circle,
    banner,
    hadModifier,
  };
}

// ============================================================================
// M8 (#230): CM6 Live-Preview CJK Kinsoku Glue Range Finder
// ============================================================================

export interface KinsokuGlueRange {
  from: number;
  to: number;
}

const CJK_NO_START_PUNCT = "[，。、；：？！）》】〉」』”’—…·]+";
const KINSOKU_INLINE_TOKEN_RE = new RegExp(
  "(`+)([^`\\n]+?)\\1(" +
    CJK_NO_START_PUNCT +
    ")?" +
    "|\\[\\[([^\\[\\]\\n]+)\\]\\](" +
    CJK_NO_START_PUNCT +
    ")?" +
    "|(?<!!)\\[([^\\[\\]\\n]+)\\]\\((?:[^()\\n]|\\([^()\\n]*\\))+\\)(" +
    CJK_NO_START_PUNCT +
    ")?" +
    "|(==|\\*\\*\\*|\\*\\*|~~)(?=\\S)((?:(?!\\8)[^\\n])*?\\S)\\8(" +
    CJK_NO_START_PUNCT +
    ")?",
  "g",
);

export function findKinsokuGlueRanges(lineText: string, baseOffset = 0): KinsokuGlueRange[] {
  if (!lineText) return [];
  const out: KinsokuGlueRange[] = [];
  const pushMerged = (from: number, to: number) => {
    if (to <= from) return;
    const prev = out[out.length - 1];
    if (prev && from <= prev.to) {
      prev.to = Math.max(prev.to, to);
    } else {
      out.push({ from, to });
    }
  };

  const re = new RegExp(KINSOKU_INLINE_TOKEN_RE.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(lineText)) !== null) {
    const start = m.index;
    const end = baseOffset + start + m[0].length;
    if (m[1] !== undefined) {
      if (!m[3]) continue;
      const trimmed = m[2].replace(/\s+$/, "");
      if (trimmed) pushMerged(baseOffset + start + m[1].length + trimmed.length - 1, end);
    } else if (m[4] !== undefined) {
      if (!m[5]) continue;
      const trimmed = m[4].replace(/[\s*=~`]+$/, "");
      if (trimmed && !trimmed.endsWith("|")) {
        pushMerged(baseOffset + start + 2 + trimmed.length - 1, end);
      }
    } else if (m[6] !== undefined) {
      if (!m[7]) continue;
      const trimmed = m[6].replace(/[\s*=~`]+$/, "");
      if (trimmed) pushMerged(baseOffset + start + 1 + trimmed.length - 1, end);
    } else if (m[8] !== undefined) {
      const innerBase = baseOffset + start + m[8].length;
      for (const r of findKinsokuGlueRanges(m[9], innerBase)) {
        pushMerged(r.from, r.to);
      }
      if (!m[10]) continue;
      let sub = m[9].replace(/[\s*=~`]+$/, "");
      const mdTail = /\]\((?:[^()\n]|\([^()\n]*\))+\)$/.exec(sub);
      if (mdTail) sub = sub.slice(0, sub.length - mdTail[0].length).replace(/[\s*=~`]+$/, "");
      else if (sub.endsWith("]]")) sub = sub.slice(0, -2).replace(/[\s*=~`]+$/, "");
      if (sub && !sub.endsWith("|")) {
        pushMerged(innerBase + sub.length - 1, end);
      }
    }
  }
  return out;
}

// ============================================================================
// M4 & M12: Per-Workspace Persist Mode & Recent Files Pure Logic
// ============================================================================

export function resolveWorkspacePersistMode(
  workspaceName: string,
  modesMap: Record<string, "locked" | "live"> | null | undefined,
  defaultMode: "locked" | "live" = "locked",
): "locked" | "live" {
  if (!workspaceName) return defaultMode;
  const direct = modesMap?.[workspaceName];
  if (direct === "locked" || direct === "live") return direct;
  return defaultMode;
}

function matchesOmitPattern(target: string, rawPattern: string): boolean {
  const pat = rawPattern.trim();
  if (!pat) return false;
  if (pat.length >= 2 && pat.startsWith("/") && pat.endsWith("/")) {
    try {
      return new RegExp(pat.slice(1, -1), "i").test(target);
    } catch {
      return false;
    }
  }
  const cleanPat = normalizeVaultPath(pat).replace(/^\/+|\/+$/g, "");
  if (!cleanPat) return false;
  const lowTarget = target.toLowerCase();
  const lowPat = cleanPat.toLowerCase();
  if (lowTarget === lowPat || lowTarget.startsWith(`${lowPat}/`)) return true;
  if (/[*^$+?()[\]{}|\\]/.test(pat)) {
    try {
      return new RegExp(pat, "i").test(target);
    } catch {
      return false;
    }
  }
  return false;
}

export function shouldOmitRecentFile(input: {
  path: string;
  omittedPaths?: readonly string[];
  fileTags?: readonly string[];
  omittedTags?: readonly string[];
  isBookmarked?: boolean;
  omitBookmarks?: boolean;
  isBlocked?: (relPath: string) => boolean;
}): boolean {
  const norm = normalizeVaultPath(input.path).replace(/^\/+/, "").trim();
  if (!norm) return true;
  if (norm.startsWith(".obsidian/") || norm === ".obsidian") return true;
  if (input.isBlocked?.(norm)) return true;
  if (input.omitBookmarks && input.isBookmarked) return true;

  for (const pat of input.omittedPaths ?? []) {
    if (matchesOmitPattern(norm, pat)) return true;
  }

  const omTags = (input.omittedTags ?? []).map((t) => t.trim().replace(/^#+/, "")).filter(Boolean);
  if (omTags.length > 0 && input.fileTags && input.fileTags.length > 0) {
    const cleanFileTags = input.fileTags.map((t) => t.trim().replace(/^#+/, ""));
    for (const pat of omTags) {
      const lowPat = pat.toLowerCase();
      for (const ft of cleanFileTags) {
        const lowFt = ft.toLowerCase();
        if (lowFt === lowPat || lowFt.startsWith(`${lowPat}/`) || matchesOmitPattern(ft, pat)) {
          return true;
        }
      }
    }
  }
  return false;
}

export interface RecentEntryLike {
  path: string;
  basename: string;
  ext: string;
  openedAt: number;
}

export function upsertRecentFileEntry(
  entries: readonly RecentEntryLike[],
  next: RecentEntryLike,
  maxFiles = 50,
): RecentEntryLike[] {
  const normPath = normalizeVaultPath(next.path).replace(/^\/+/, "").trim();
  if (!normPath) return [...entries];
  const cap = Math.max(1, Math.min(500, Math.floor(maxFiles) || 50));
  const head: RecentEntryLike = {
    path: normPath,
    basename: next.basename,
    ext: next.ext.toLowerCase(),
    openedAt: next.openedAt,
  };
  const rest = entries.filter((e) => normalizeVaultPath(e.path) !== normPath);
  return [head, ...rest].slice(0, cap);
}

export function renameRecentFileEntry(
  entries: readonly RecentEntryLike[],
  oldPath: string,
  renamed: { path: string; basename: string; ext: string },
): RecentEntryLike[] {
  const oldNorm = normalizeVaultPath(oldPath).replace(/^\/+/, "").trim();
  const newNorm = normalizeVaultPath(renamed.path).replace(/^\/+/, "").trim();
  if (!oldNorm || !newNorm) return [...entries];
  const out: RecentEntryLike[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const p = normalizeVaultPath(e.path) === oldNorm ? newNorm : normalizeVaultPath(e.path);
    if (seen.has(p)) continue;
    seen.add(p);
    if (normalizeVaultPath(e.path) === oldNorm) {
      out.push({
        path: newNorm,
        basename: renamed.basename,
        ext: renamed.ext.toLowerCase(),
        openedAt: e.openedAt,
      });
    } else {
      out.push(e);
    }
  }
  return out;
}

export function removeRecentFileEntry(
  entries: readonly RecentEntryLike[],
  targetPath: string,
): RecentEntryLike[] {
  const targetNorm = normalizeVaultPath(targetPath).replace(/^\/+/, "").trim();
  return entries.filter((e) => normalizeVaultPath(e.path) !== targetNorm);
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  hasPrev: boolean;
  hasNext: boolean;
}

export function paginateItems<T>(
  allItems: readonly T[],
  requestedPage: number,
  rawPageSize: number,
): PaginatedResult<T> {
  const pageSize = Math.max(1, Math.floor(rawPageSize) || 10);
  const totalItems = allItems.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.max(1, Math.min(totalPages, Math.floor(requestedPage) || 1));
  const start = (page - 1) * pageSize;
  return {
    items: allItems.slice(start, start + pageSize),
    page,
    pageSize,
    totalItems,
    totalPages,
    hasPrev: page > 1,
    hasNext: page < totalPages,
  };
}

export type PaginationToken = number | "ellipsis";

/**
 * Generate constant-slot standard numbered pagination tokens (`1 … 6 [7] 8 … 20`),
 * keeping total button slots steady across page flips so Prev/Next buttons never shift under the cursor.
 */
export function buildPaginationTokens(
  currentPage: number,
  rawTotalPages: number,
  compact = false,
): PaginationToken[] {
  const totalPages = Math.max(1, Math.floor(rawTotalPages) || 1);
  const page = Math.max(1, Math.min(totalPages, Math.floor(currentPage) || 1));
  const maxSlots = compact ? 5 : 7;

  if (totalPages <= maxSlots) {
    return Array.from({ length: totalPages }, (_, idx) => idx + 1);
  }

  const edgeCount = maxSlots - 2; // 3 for compact, 5 for full
  const nearStartThreshold = compact ? 3 : 4;
  const nearEndThreshold = totalPages - (compact ? 2 : 3);

  if (page <= nearStartThreshold) {
    const startRange = Array.from({ length: edgeCount }, (_, idx) => idx + 1);
    return [...startRange, "ellipsis", totalPages];
  }

  if (page >= nearEndThreshold) {
    const endStart = totalPages - edgeCount + 1;
    const endRange = Array.from({ length: edgeCount }, (_, idx) => endStart + idx);
    return [1, "ellipsis", ...endRange];
  }

  if (compact) {
    return [1, "ellipsis", page, "ellipsis", totalPages];
  }
  return [1, "ellipsis", page - 1, page, page + 1, "ellipsis", totalPages];
}

const STANDALONE_STAMP_LINE_RE =
  /^(?:🕒\s*)?`?(?:\d{4}[-/]\d{2}[-/]\d{2}\s+)?\d{2}:\d{2}:\d{2}`?$/u;

/**
 * Insert or refresh a standard `YYYY-MM-DD HH:mm:ss` timestamp inside the Composer
 * (at the beginning, on an empty checkbox line, or in the middle between task lists).
 */
export function insertComposerTimestampSnippet(
  text: string,
  rawSelStart: number,
  rawSelEnd: number,
  stamp: string,
): { value: string; cursor: number } {
  const len = text.length;
  const selStart = Math.max(0, Math.min(len, rawSelStart));
  const selEnd = Math.max(selStart, Math.min(len, rawSelEnd));

  if (text.trim().length === 0) {
    const next = `${stamp}\n- [ ] `;
    return { value: next, cursor: next.length };
  }

  const lineStart = selStart <= 0 ? 0 : text.lastIndexOf("\n", selStart - 1) + 1;
  const nlIdx = text.indexOf("\n", selEnd);
  const lineEnd = nlIdx < 0 ? len : nlIdx;
  const curLine = text.slice(lineStart, lineEnd);
  const curTrim = curLine.trim();

  // Clicking timestamp while cursor is on an existing timestamp line refreshes it to the current second
  if (STANDALONE_STAMP_LINE_RE.test(curTrim)) {
    const next = `${text.slice(0, lineStart)}${stamp}${text.slice(lineEnd)}`;
    return { value: next, cursor: lineStart + stamp.length };
  }

  // Clicking timestamp while cursor is on a pure `#tag` line inserts the timestamp directly BELOW the `#tag` line
  if (
    /^#[\p{L}\p{N}_\-/]+(?:\s+#[\p{L}\p{N}_\-/]+)*$/u.test(curTrim) &&
    !/^#[0-9a-fA-F]{3,8}$/.test(curTrim)
  ) {
    const afterLine = nlIdx >= 0 ? text.slice(nlIdx + 1).trimStart() : "";
    const hasFollowTask = /^[-*+]\s+/.test(afterLine);
    const ins = hasFollowTask ? `\n${stamp}` : `\n${stamp}\n- [ ] `;
    const next = `${text.slice(0, lineStart)}${curTrim}${ins}${text.slice(lineEnd)}`;
    return { value: next, cursor: lineStart + curTrim.length + ins.length };
  }

  // If cursor is on an empty checkbox `- [ ] `, prepend timestamp line right above it (or refresh existing above)
  if (/^[-*+]\s+\[[ xX/!?\-]\]\s*$/.test(curTrim)) {
    if (lineStart > 0) {
      const prevEnd = lineStart - 1;
      const prevStart = prevEnd <= 0 ? 0 : text.lastIndexOf("\n", prevEnd - 1) + 1;
      const prevLine = text.slice(prevStart, prevEnd).trim();
      if (STANDALONE_STAMP_LINE_RE.test(prevLine)) {
        const next = `${text.slice(0, prevStart)}${stamp}${text.slice(prevEnd)}`;
        const delta = stamp.length - (prevEnd - prevStart);
        return { value: next, cursor: selEnd + delta };
      }
    }
    const prefix = lineStart > 0 && text[lineStart - 1] === "\n" && (lineStart < 2 || text[lineStart - 2] !== "\n")
      ? `\n${stamp}\n`
      : `${stamp}\n`;
    const next = `${text.slice(0, lineStart)}${prefix}${text.slice(lineStart)}`;
    return { value: next, cursor: selEnd + prefix.length };
  }

  // Empty line: insert timestamp + `- [ ] ` (unless next line is already a task/tag line)
  if (curTrim === "") {
    const afterLine = nlIdx >= 0 ? text.slice(nlIdx + 1).trimStart() : "";
    const hasFollowList = /^(?:[-*+]\s+|#[\p{L}\p{N}_\-/]+)/u.test(afterLine);
    const ins = hasFollowList ? stamp : `${stamp}\n- [ ] `;
    const needLeadBlank = lineStart > 0 && (lineStart < 2 || text[lineStart - 2] !== "\n");
    const fullIns = `${needLeadBlank ? "\n" : ""}${ins}`;
    const next = `${text.slice(0, lineStart)}${fullIns}${text.slice(lineEnd)}`;
    return { value: next, cursor: lineStart + fullIns.length };
  }

  // Cursor at very start of a non-empty task line: insert timestamp line above it
  if (selStart === lineStart) {
    const prefix = lineStart > 0 ? `\n${stamp}\n` : `${stamp}\n`;
    const next = `${text.slice(0, lineStart)}${prefix}${text.slice(lineStart)}`;
    return { value: next, cursor: lineStart + prefix.length };
  }

  // Cursor in the middle or end of an existing task line: split / append a new timestamp + task item below
  const insertBlock = `\n\n${stamp}\n- [ ] `;
  const next = `${text.slice(0, lineEnd)}${insertBlock}${text.slice(lineEnd)}`;
  return { value: next, cursor: lineEnd + insertBlock.length };
}

/**
 * Multi-select tag chip transition:
 * - `isMultiModifier` (Ctrl / Cmd): toggle `clickedTag` in `current` (add or remove single tag).
 * - Plain click: if `current` is strictly `[clickedTag]`, clear back to `[]`; otherwise replace selection with `[clickedTag]`.
 */
export function computeNextSelectedTags(
  current: readonly string[],
  clickedTag: string,
  isMultiModifier: boolean,
): string[] {
  const clean = current.filter(Boolean);
  if (isMultiModifier) {
    return clean.includes(clickedTag)
      ? clean.filter((t) => t !== clickedTag)
      : [...clean, clickedTag];
  }
  if (clean.length === 1 && clean[0] === clickedTag) {
    return [];
  }
  return [clickedTag];
}

export function matchesSelectedTags(
  taskTags: readonly string[],
  selectedTags: readonly string[],
  matchAll = false,
): boolean {
  if (selectedTags.length === 0) return true;
  return matchAll
    ? selectedTags.every((t) => taskTags.includes(t))
    : selectedTags.some((t) => taskTags.includes(t));
}
