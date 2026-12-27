/**
 * Pure Markdown, path, and date helpers shared across services and modules.
 * Zero runtime dependency on Obsidian so `node --test` runs directly.
 */

/**
 * Strip Obsidian inline/block comments `%% ... %%`, `[timelineN::timeline]` markers,
 * and `[timeline]` tokens before local quick search or snippet rendering.
 */
export function stripObsidianNoise(input: string): string {
  if (!input) return "";
  return input
    .replace(/%%[\s\S]*?%%/g, " ")
    .replace(/\[timeline\d*::timeline\]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Hide block IDs only on cards. Memo source ranges and editable text stay intact.
export function memoCardLine(line: string): string {
  return stripObsidianNoise(line).replace(/(?:^| )\^[a-zA-Z0-9-]+$/, "");
}

/**
 * Strip inline Markdown formatting from heading text for clean TOC display.
 */
export function stripHeadingMarkdown(heading: string): string {
  if (!heading) return "";
  return heading
    .replace(/%%[\s\S]*?%%/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*\*==([^=]+)==\*\*\*/g, "$1")
    .replace(/\*\*==([^=]+)==\*\*/g, "$1")
    .replace(/\*==([^=]+)==\*/g, "$1")
    .replace(/==([^=]+)==/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/<[^>]+>/g, "")
    .trim();
}

/**
 * Generate a GFM-compatible heading anchor slug (preserving CJK characters).
 */
export function slugifyHeading(heading: string): string {
  const clean = stripHeadingMarkdown(heading).toLowerCase().trim();
  return clean
    .replace(/[^\p{L}\p{N}\s\-_]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

/**
 * Normalize a vault-relative path to forward slashes without leading/trailing slashes.
 */
export function normalizeVaultPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .trim();
}

/** Avoid turning installed files into locally edited notes on create and modify. */
export function isSystemNonNotePath(relPath: string): boolean {
  const path = normalizeVaultPath(relPath);
  return !path || path === "Home.md" || path.startsWith(".") || /(?:^|\/)@?INDEX\.md$/.test(path)
    || /^[@_](?:raw|local|config|logs|attachments|templates?|example)\//i.test(path)
    || /^setup\/(?:(?:skills|tools|agents|installers|obsidian|guides)\/|(?:getting-started|usage|article-layout|troubleshooting|model-access|obsidian-cli|workspace-tools|nas-retrieval|knowledge-architecture)\.md$)/i.test(path);
}

/** Preserve the original date when a historical snapshot is filed or synced. */
export function isArchivedNote(fm: Record<string, unknown>): boolean {
  return String(fm.status).trim().toLowerCase() === "archived";
}

/**
 * Encode a relative path segment safely for Markdown `[]()` URLs:
 * encodes spaces, parentheses, brackets, `#`, `?`, `%`, while keeping UTF-8 CJK human-readable.
 */
export function encodeMarkdownUrlPath(relPath: string): string {
  return relPath
    .split("/")
    .map((seg) => {
      if (seg === ".." || seg === ".") return seg;
      return seg
        .replace(/%/g, "%25")
        .replace(/ /g, "%20")
        .replace(/\(/g, "%28")
        .replace(/\)/g, "%29")
        .replace(/\[/g, "%5B")
        .replace(/\]/g, "%5D")
        .replace(/</g, "%3C")
        .replace(/>/g, "%3E")
        .replace(/#/g, "%23")
        .replace(/\?/g, "%3F");
    })
    .join("/");
}

export function computeEncodedRelativeLink(
  fromFilePath: string,
  targetPath: string,
): string {
  const normFrom = normalizeVaultPath(fromFilePath);
  const normTarget = normalizeVaultPath(targetPath);

  const fromParts = normFrom ? normFrom.split("/") : [];
  fromParts.pop();
  const targetParts = normTarget.split("/").filter(Boolean);

  let common = 0;
  while (
    common < fromParts.length &&
    common < targetParts.length - 1 &&
    fromParts[common] === targetParts[common]
  ) {
    common++;
  }

  const relSegments: string[] = [];
  for (let i = 0; i < fromParts.length - common; i++) {
    relSegments.push("..");
  }
  for (let i = common; i < targetParts.length; i++) {
    relSegments.push(targetParts[i]);
  }

  return encodeMarkdownUrlPath(relSegments.join("/"));
}

/**
 * Sanitize a note basename into a clean slug for pasted image filenames.
 */
export function sanitizeNoteSlug(basename: string): string {
  const clean = basename
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}.\-_]/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return Array.from(clean || "note").slice(0, 48).join("");
}

export function formatDateISO(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatDateTimeISO(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${formatDateISO(date)} ${hh}:${mm}:${ss}`;
}

export function parseFlexibleTimestamp(
  raw: unknown,
): { dateISO: string; timeMs: number; hasTime: boolean } | null {
  if (raw instanceof Date && Number.isFinite(raw.getTime())) {
    return { dateISO: formatDateISO(raw), timeMs: raw.getTime(), hasTime: true };
  }
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const dt = new Date(raw);
    return Number.isFinite(dt.getTime())
      ? { dateISO: formatDateISO(dt), timeMs: dt.getTime(), hasTime: true }
      : null;
  }
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/^["']+|["']+$/g, "").trim();
  if (!s) return null;
  const m = s.match(
    /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (!m) return null;
  const yr = Number(m[1]);
  const mo = Number(m[2]);
  const dy = Number(m[3]);
  const hasTime = m[4] !== undefined;
  const hh = m[4] !== undefined ? Number(m[4]) : 0;
  const mm = m[5] !== undefined ? Number(m[5]) : 0;
  const ss = m[6] !== undefined ? Number(m[6]) : 0;
  if (!yr || mo < 1 || mo > 12 || dy < 1 || dy > 31) return null;
  const dt = new Date(yr, mo - 1, dy, hh, mm, ss);
  if (!Number.isFinite(dt.getTime())) return null;
  const dateISO = `${String(yr).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(dy).padStart(2, "0")}`;
  return { dateISO, timeMs: dt.getTime(), hasTime };
}

export function formatTimelinePeriodFolder(
  dateISO: string,
  period: "month" | "quarter" | "year" | "flat" = "month",
): string {
  if (period === "flat") return "";
  const m = dateISO.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const yr = m ? m[1] : String(new Date().getFullYear());
  const mo = m ? Number(m[2]) : new Date().getMonth() + 1;
  if (period === "year") return yr;
  if (period === "quarter") {
    const q = Math.min(4, Math.max(1, Math.ceil(mo / 3)));
    return `${yr}-q${q}`;
  }
  return `${yr}-${String(mo).padStart(2, "0")}`;
}

export function formatTimelinePeriodLabel(periodKey: string): string {
  const qm = periodKey.match(/^(\d{4})-q([1-4])$/i);
  if (qm) return `${qm[1]} Q${qm[2]}`;
  return periodKey;
}

export function formatTimestampCompact(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${y}${m}${d}-${hh}${mm}${ss}`;
}

/** Resolve a scan folder or a previously saved file binding to its daily-note root. */
export function computeDiaryRootDir(trackPath: string): string {
  const path = normalizeVaultPath(trackPath).replace(/^\/+|\/+$/g, "");
  const parts = path.split("/").filter(Boolean);
  if (/\.md$/i.test(parts.at(-1) ?? "")) parts.pop();
  const diary = parts.findIndex(p => p.toLowerCase() === "diary");
  return diary === -1 ? [...parts, "diary"].join("/") : parts.slice(0, diary + 1).join("/");
}

export function formatDiaryTimestamp(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  const ss = String(date.getSeconds()).padStart(2, "0");
  return `${y}/${m}/${d} ${hh}:${mm}:${ss}`;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getDaysInYear(year: number): number {
  return isLeapYear(year) ? 366 : 365;
}

export function getDayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff =
    date.getTime() -
    start.getTime() +
    (start.getTimezoneOffset() - date.getTimezoneOffset()) * 60 * 1000;
  return Math.floor(diff / 86400000);
}

export function getYesterdayISO(todayISO: string = formatDateISO()): string {
  const [y, m, d] = todayISO.split("-").map(Number);
  if (!y || !m || !d) return formatDateISO(new Date(Date.now() - 86400000));
  return formatDateISO(new Date(y, m - 1, d - 1));
}

export function getISOWeekInfo(date: Date): { year: number; week: number; code: string } {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const year = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year, week, code: `${year}-W${String(week).padStart(2, "0")}` };
}

/**
 * ISO-8601 week number (`1..53`).
 */
export function getISOWeekNumber(date: Date): number {
  return getISOWeekInfo(date).week;
}
