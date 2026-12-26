import type { TFile } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { encodeMarkdownUrlPath, stripHeadingMarkdown } from "../utils/markdown.ts";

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

function clean(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%/g, "").replace(/[\r\n]+/g, " ").trim()
    : "";
}

const cell = (s: string) => s.replace(/\|/g, "\\|");
const count = (n: number) => "`" + n + "`";

// Do not let an alias of a derived file redirect an automatic write through
// a symlinked directory or modify an unrelated hard-linked document.
export function safeNavigationTarget(h: XpkmSuiteHost, path: string): boolean {
  if (h.blk(path)) return false;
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
    const heading = cache?.headings?.find(x => x.level === 1) ?? cache?.headings?.[0];
    const name = clean(fm?.title) || stripHeadingMarkdown(heading?.heading ?? "") || f.name.slice(0, -3);
    const plain = h.ref(name) ? f.name.slice(0, -3) : name;
    const title = cell(plain.replace(/([\\\[\]])/g, "\\$1"));
    const summary = clean(fm?.summary);
    const updated = clean(fm?.updated).slice(0, 10);
    data.rows.push("| [" + title + "](" + encodeMarkdownUrlPath(f.path) + ") | " +
      cell(summary && !h.ref(summary) ? summary : plain) + " | " +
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
  h: XpkmSuiteHost, path: string, raw: string, allowed: () => boolean, data: string,
): Promise<void> {
  const adapter = h.app.vault.adapter;
  const original = raw.split(/\r?\n/).filter(Boolean);
  let i = 0;
  for (const line of data.split(/\r?\n/)) if (line === original[i]) i++;
  const additive = i === original.length && path !== "Home.md";
  const input = new TextEncoder().encode(additive ? path : path + "\n" + raw);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  const id = [...bytes].map(x => x.toString(16).padStart(2, "0")).join("");
  const check = (p: string) => {
    if (!allowed() || !safeNavigationTarget(h, p)) throw new Error("Navigation backup unavailable");
  };
  for (const dir of ["@local", "@local/backups", "@local/backups/navigation"]) {
    check(dir);
    if (!(await adapter.exists(dir))) {
      check(dir);
      await adapter.mkdir(dir);
    }
  }
  const dest = "@local/backups/navigation/" + id + (additive ? "-first.bak" : ".bak");
  check(dest);
  if (!(await adapter.exists(dest))) {
    check(dest);
    await adapter.write(dest, raw);
  } else if (additive && await adapter.read(dest)) return;
  check(dest);
  if (await adapter.read(dest) !== raw) throw new Error("Navigation backup verification failed");
}
