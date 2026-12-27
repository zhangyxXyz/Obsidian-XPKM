import type { TFile } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { encodeMarkdownUrlPath, stripHeadingMarkdown } from "../utils/markdown.ts";
import { canonicalizeRelativeVaultPath } from "./local-config.ts";

const HEADER = "# Home · XPKM 知识库总览";
const GENERATED = "> 本机自动生成的知识库总览。编辑笔记后自动更新，也可运行 `xpkm navigation --apply` 刷新。";

export function homeKind(raw: string): "current" | "legacy" | "custom" {
  const [heading, blank, desc] = raw.replace(/^\uFEFF/, "").split(/\r?\n/, 3);
  if (heading !== HEADER || blank !== "") return "custom";
  if (desc === GENERATED) return "current";
  return desc === "> 派生导航总览（由 `xpkm home` 自动生成；修改正文后运行 `xpkm home --apply` 刷新）。" ||
    desc === "> 由 `xpkm home --apply` 自动生成。"
    ? "legacy" : "custom";
}

// A note appended under a generated header still needs a recovery copy.
export function needsHomeBackup(raw: string): boolean {
  return homeKind(raw) === "legacy" || raw.split(/\r?\n/).slice(3).some(line => !!line.trim() &&
    !/^(?:- \*\*(?:收录正式页|根目录入口)\*\*：|## .+（\d+(?:，另含单日日记 .+)?）$|\|.*\|$)/.test(line));
}

const parent = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));

export function restrictedHeadingLink(h: XpkmSuiteHost, path: string, heading: string): boolean {
  if (!h.cfg.getState().blockedPaths.length) return false;
  for (const hit of heading.matchAll(/\]\(\s*<?([^)>\n]+)|\[\[([^|\]\n]+)/g)) {
    const href = (hit[1] ?? hit[2]).split(/[?#]/, 1)[0].trim();
    if (!href || /^(?:[a-z]+:|\/\/)/i.test(href)) continue;
    let decoded: string;
    try { decoded = decodeURIComponent(href).replace(/\\/g, "/"); }
    catch { return true; }
    for (const start of ["", parent(path)]) {
      const parts = start ? start.split("/") : [];
      for (const seg of decoded.split("/")) {
        if (seg === "..") parts.pop();
        else if (seg && seg !== ".") parts.push(seg);
      }
      const p = parts.join("/");
      if (p && (h.blk(p) || h.blk(p + ".md") || /^[@_]local\//i.test(p))) return true;
    }
  }
  return false;
}

function clean(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%/g, "").replace(/[\r\n]+/g, " ").trim()
    : "";
}

// Match the CLI's Home table whitespace after checking the original links.
const cell = (s: string) => s.replace(/\s+/g, " ").trim().replace(/\|/g, "\\|");
const count = (n: number) => "`" + n + "`";

// Do not let an alias of a derived file redirect an automatic write through
// a symlinked directory or modify an unrelated hard-linked document.
export function safeNavigationTarget(h: XpkmSuiteHost, path: string): boolean {
  return !h.blk(path) && regularTarget(h, path);
}

function regularTarget(h: XpkmSuiteHost, path: string): boolean {
  const adapter = h.app.vault.adapter as {getBasePath?: () => string};
  if (!adapter?.getBasePath) return true;
  try {
    const fs = require("node:fs") as typeof import("node:fs");
    const paths = require("node:path") as typeof import("node:path");
    let current = adapter.getBasePath();
    for (const segment of path.split("/")) {
      if (!segment || segment === "." || segment === ".." || /[\\:]/.test(segment)) return false;
      current = paths.join(current, segment);
      const info = fs.lstatSync(current, {throwIfNoEntry: false});
      if (info?.isSymbolicLink() || (info?.isFile() && info.nlink !== 1)) return false;
    }
    return true;
  } catch { return false; }
}

/** No dependency on Python, the network, or an existing search database. */
export function renderLocalHome(h: XpkmSuiteHost, files: TFile[]): string {
  const groups = new Map<string, {rows: string[]; diaries: number}>();
  let totalNotes = 0;
  let totalDiaries = 0;
  // Use path order independent of the user's locale and Explorer sort preferences.
  for (const f of files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
    if (h.blk(f.path) || h.ref(f.path)) continue;
    const group = f.path.includes("/") ? f.path.split("/")[0] : "(root)";
    const cache = h.mc(f);
    const fm = cache?.frontmatter;
    const data = groups.get(group) ?? {rows: [], diaries: 0};
    groups.set(group, data);
    if (String(fm?.type ?? "").toLowerCase() === "diary" && f.path.includes("/diary/")) {
      totalDiaries++;
      data.diaries++;
      continue;
    }
    const headings = cache?.headings?.filter(x => !restrictedHeadingLink(h, f.path, x.heading ?? ""));
    const heading = headings?.find(x => x.level === 1) ?? headings?.[0];
    const name = clean(fm?.title) || stripHeadingMarkdown(heading?.heading ?? "") || f.name.slice(0, -3);
    const plain = h.ref(name) || restrictedHeadingLink(h, f.path, name) ? f.name.slice(0, -3) : name;
    const title = cell(plain.replace(/([\\\[\]])/g, "\\$1"));
    const summary = clean(fm?.summary);
    const updated = clean(fm?.updated).slice(0, 10);
    data.rows.push("| [" + title + "](" + encodeMarkdownUrlPath(f.path) + ") | " +
      cell(summary && !h.ref(summary) && !restrictedHeadingLink(h, f.path, summary) ? summary : plain) + " | " +
      (/^\d{4}-\d\d-\d\d$/.test(updated) ? updated : "—") + " |");
    totalNotes++;
  }
  const index = (prefix: string) => [prefix + "@INDEX.md", prefix + "INDEX.md"]
    .find(p => !h.blk(p) && h.af(p)?.path === p);
  const lines = [HEADER, "", GENERATED, "", "- **收录正式页**：" + count(totalNotes) + " 篇" +
    (totalDiaries ? "（另含按月单日日记 " + count(totalDiaries) + " 篇）" : "") +
    " · **分类目录**：" + count(groups.size) + " 个"];
  const root = index("");
  if (root) lines.push("- **根目录入口**：[" + root + "](" + root + ")");
  for (const name of [...groups.keys()].sort()) {
    const {rows, diaries} = groups.get(name)!;
    const dir = name + "/diary/";
    const diary = diaries && index(dir);
    const suffix = diaries ? "，另含单日日记 " + count(diaries) + " 篇" +
      (diary ? " → [" + dir + "](" + encodeMarkdownUrlPath(diary) + ")" : "") : "";
    lines.push("", "## " + name + "（" + rows.length + suffix + "）");
    if (rows.length) lines.push("", "| 页面 | 摘要 / 说明 | 更新日期 |", "|---|---|---|", ...rows);
  }
  return lines.join("\n") + "\n";
}

/** Keep originals outside Syncthing. Never proceed after a failed or corrupt backup. */
export async function saveNavigationBackup(
  h: XpkmSuiteHost, path: string, raw: string, allowed: () => boolean,
): Promise<void> {
  const adapter = h.app.vault.adapter;
  const input = new TextEncoder().encode(path + "\n" + raw);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  const id = [...bytes].map(x => x.toString(16).padStart(2, "0")).join("");
  // The content guard hides all previous backups on a restricted device.
  // Only this private writer can verify a copy of the current visible page.
  // Never override an explicit path exclusion, link check or policy change.
  const check = (p: string) => {
    const excluded = h.cfg.getState().blockedPaths.some(prefix => {
      const dir = canonicalizeRelativeVaultPath(prefix)?.toLowerCase();
      return !dir || p === dir || p.startsWith(dir + "/");
    });
    if (!allowed() || excluded || !regularTarget(h, p)) throw new Error("Navigation backup unavailable");
  };
  for (const dir of ["@local", "@local/backups", "@local/backups/navigation"]) {
    check(dir);
    if (!(await adapter.exists(dir))) {
      check(dir);
      await adapter.mkdir(dir);
    }
  }
  const dest = "@local/backups/navigation/" + id + ".bak";
  check(dest);
  if (!(await adapter.exists(dest))) {
    check(dest);
    await adapter.write(dest, raw);
  }
  check(dest);
  if (await adapter.read(dest) !== raw) throw new Error("Navigation backup verification failed");
}
