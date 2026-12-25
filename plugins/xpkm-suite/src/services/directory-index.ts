import type { CachedMetadata, TAbstractFile, TFile, TFolder } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { computeEncodedRelativeLink, encodeMarkdownUrlPath, stripHeadingMarkdown } from "../utils/markdown.ts";

export const DIRECTORY_INDEX = "@INDEX.md";
const LEGACY_INDEX = "INDEX.md";
const parent = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const join = (dir: string, name: string) => dir ? dir + "/" + name : name;
const indexOf = (dir: string) => join(dir, DIRECTORY_INDEX);
export const isDirectoryIndex = (p: string) => base(p) === DIRECTORY_INDEX || base(p) === LEGACY_INDEX;
const owner = (p: string) => parent(isDirectoryIndex(p) ? parent(p) : p);
const isFolder = (f: TAbstractFile): f is TFolder => "children" in f;
const day = /^\d{4}-\d\d-\d\d\.md$/;

function label(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&").trim();
}

function folderTitle(dir: string): string {
  const name = base(dir);
  if (parent(dir).endsWith("/diary")) {
    const period = /^(\d{4})(?:-(q?)(\d+))?$/i.exec(name);
    if (period) return period[1] + " 年" + (period[3] ? " " + Number(period[3]) + (period[2] ? " 季度" : " 月") : "");
  }
  return name || "知识库目录";
}

function title(path: string, cache?: CachedMetadata | null): string {
  const fm = cache?.frontmatter?.title;
  const h1 = cache?.headings?.find(h => h.level === 1)?.heading;
  const fallback = isDirectoryIndex(path) ? folderTitle(parent(path)) : base(path).slice(0, -3);
  if (path.includes("/diary/") && day.test(base(path))) return fallback;
  return label(stripHeadingMarkdown(typeof fm === "string" && fm.trim() ? fm : h1 ?? "")) || label(fallback);
}

interface Entry {
  title: string;
  previous?: string;
}

interface Style {
  prefix: string;
  name: string;
  suffix: string;
  opener?: string;
  anchor?: string;
}

function decode(raw: string): string {
  try { return decodeURIComponent(raw).replace(/^(\.\/)+/, ""); }
  catch { return ""; }
}

// Preserve the optional Markdown angle brackets, query, anchor and link title.
// Split before decoding so a literal %23 in a file name stays part of the path.
function destination(url: string) {
  const [, opener, address, rest] = /^(\s*<)([^>]+)(>.*)$/.exec(url) ??
    /^(\s*)(.*?)(\s+(?:"[^"]*"|'[^']*')\s*|\s*)$/.exec(url)!;
  const path = address.split(/[?#]/, 1)[0];
  return {path, original: decode(path), opener, anchor: address.slice(path.length) + rest};
}

// Only top-level Markdown list items are owned. Leave prose, examples, banners,
// section breaks and hand-edited labels byte-identical on a no-op refresh.
export function reconcileDirectoryIndex(
  dir: string,
  raw: string,
  entries: Map<string, Entry>,
  moves = new Map<string, string>(),
  incoming = new Map<string, Style>(),
  onRemoved?: (key: string, style: Style) => void,
): string {
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const missing = new Set(entries.keys());
  const slots = new Map<boolean, number>();
  const headings = new Map<boolean, number>();
  const diary = /\/diary(?:\/[^/]+)?$/.test(dir);
  const out: {s: string; key: string}[] = [];
  const append = (s: string, key = "") => {
    out.push({s, key});
    if (key && (dir || !/^(?:meta|setup)\/@?INDEX\.md$/.test(key))) slots.set(key.includes("/"), out.length);
  };
  const currentKey = (original: string) => {
    const key = moves.get(original) ?? original;
    if (base(key) !== LEGACY_INDEX) return key;
    const current = indexOf(parent(key));
    return entries.has(current) ? current : key;
  };
  const item = (key: string, url: string, {prefix, name, suffix, opener = "", anchor = ""}: Style) => {
    const entry = entries.get(key)!;
    const text = name === entry.previous ? entry.title : name;
    return prefix + text + "](" + opener + url + anchor + ")" + suffix;
  };
  let fence = "";
  let yaml = /^\uFEFF?---\s*$/.test(lines[0]);
  for (const [idx, line] of lines.entries()) {
    if (yaml) {
      if (idx && /^(?:---|\.\.\.)\s*$/.test(line)) yaml = false;
      append(line);
      continue;
    }
    const ticks = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (ticks || fence) {
      if (!fence) fence = ticks!;
      else if (ticks?.startsWith(fence) && line.trim() === ticks) fence = "";
      append(line);
      continue;
    }
    if (/^##\s+(?:子目录|专题|下属二级领域|一级知识域|分期)/.test(line)) headings.set(true, out.length + 1);
    if (/^##\s+(?:本级文档|直属文档|本域直属|独立文档|同级文档)/.test(line)) headings.set(false, out.length + 1);
    const row = /^([-*+]\s+(?:\*\*)?\[)((?:\\.|[^\]\\])*)\]\((\s*<[^>]+>[^)]*|[^)]+)\)(.*)$/.exec(line);
    if (!row) { append(line); continue; }
    const [, prefix, name, url, suffix] = row;
    const {path, original, opener, anchor} = destination(url);
    if (/\]\(|\[\[/.test(suffix)) {
      // A multi-link list item is hand-written prose, never take ownership of it.
      missing.delete(currentKey(original));
      for (const m of suffix.matchAll(/\]\(([^)]+)\)/g)) missing.delete(currentKey(destination(m[1]).original));
      append(line);
      continue;
    }
    const key = currentKey(original);
    if (!key && moves.has(original)) {
      onRemoved?.(original, {prefix, name, suffix, opener, anchor});
      continue;
    }
    const entry = entries.get(key);
    if (!entry) { append(line); continue; }
    missing.delete(key);
    append(item(key, original === key ? path : encodeMarkdownUrlPath(key), {prefix, name, suffix, opener, anchor}), key);
  }
  if (yaml || fence) return raw;
  let end = out.length;
  while (end && !out[end - 1].s.trim()) end--;
  const groups = [false, true].map(sub => ({
    sub, at: slots.get(sub) ?? headings.get(sub) ?? end,
    keys: [...missing].filter(k => k.includes("/") === sub).sort(),
  })).sort((a, b) => b.at - a.at);
  for (const {sub, at, keys} of groups) {
    if (!keys.length) continue;
    const additions = keys.map(key => ({
      key, s: item(key, encodeMarkdownUrlPath(key), incoming.get(key) ??
        { prefix: "- [", name: entries.get(key)!.title, suffix: "" }),
    }));
    const blank = {s: "", key: ""};
    if (!slots.has(sub) && !headings.has(sub) && headings.has(!sub)) {
      additions.unshift({s: sub ? "## 子目录" : "## 本级文档", key: ""}, blank);
    }
    if (at && (!/^[-*+]\s/.test(out[at - 1].s) || additions[0].s.startsWith("##"))) additions.unshift(blank);
    if (out[at]?.s && !/^[-*+]\s/.test(out[at].s)) additions.push(blank);
    out.splice(at, 0, ...additions);
  }
  const dates = (row: typeof out[number]) => diary &&
    /^(?:\d{4}(?:-(?:q\d|\d\d))?\/@?INDEX|\d{4}-\d\d-\d\d)\.md$/i.test(row.key);
  const sorted = out.filter(dates).sort((a, b) => b.key.localeCompare(a.key));
  let n = 0;
  const result = out.map(r => dates(r) ? sorted[n++].s : r.s).join(eol);
  return result === lines.join(eol) ? raw : result;
}

function skeleton(dir: string): string {
  return "---\ncssclasses:\n  - moc-index\n  - noyaml\nview-mode: preview\ntags:\n  - moc\n---\n\n# " + folderTitle(dir) + "\n";
}

/** One queue for automatic changes and explicit refreshes. Never run a write
 * pass at startup. Obsidian can fire create for every file during loading. */
export class DirectoryIndexes {
  #host: XpkmSuiteHost;
  #notify: (message: string) => void;
  #off: (() => void)[] = [];
  #closed = false;
  #timer?: ReturnType<typeof setTimeout>;
  #chain: Promise<number | undefined> = Promise.resolve(undefined);
  #pending = new Set<string>();
  #moves = new Map<string, string>();
  #before = new Map<string, string>();
  #titles = new WeakMap<TFile, string>();
  #writing = new Set<string>();

  constructor(host: XpkmSuiteHost, notify: (message: string) => void) {
    this.#host = host;
    this.#notify = notify;
    host.app.workspace.onLayoutReady(() => {
      if (this.#closed) return;
      const { vault, metadataCache } = host.app;
      const refs = [
        vault.on("create", f => this.#event(f)),
        vault.on("rename", (f, old) => this.#event(f, old)),
        vault.on("delete", f => this.#event(f, f.path, true)),
        vault.on("modify", f => {
          if (isFolder(f) || !this.#auto(f.path) || !this.#note(f.path, true)) return;
          const file = f as TFile;
          if (!this.#titles.has(file)) this.#titles.set(file, title(file.path, host.mc(file)));
        }),
      ];
      const changed = metadataCache.on("changed", (file, _data, cache) => {
        if (!this.#auto(file.path) || !this.#note(file.path, true)) return;
        const was = this.#titles.get(file);
        const now = title(file.path, cache);
        this.#titles.set(file, now);
        if (was && was !== now) {
          if (!this.#before.has(file.path)) this.#before.set(file.path, was);
          this.#queue(parent(file.path));
        }
      });
      this.#off.push(() => refs.forEach(r => vault.offref(r)), () => metadataCache.offref(changed),
        host.cfg.onChange(() => this.#clear()));
    });
  }

  #clear() {
    clearTimeout(this.#timer);
    this.#pending.clear();
    this.#before.clear();
    this.#moves.clear();
    this.#titles = new WeakMap();
  }

  dispose() {
    this.#closed = true;
    this.#clear();
    for (const off of this.#off) off();
  }

  #ready() {
    const h = this.#host;
    return !this.#closed && h.cfg.isReady() && !h.fc() && h.on("editor-qol") &&
      (h.af("@config/config.yaml") || h.af("_config/config.yaml"));
  }

  #auto(path: string) {
    return this.#host.s.autoMaintainIndexes && !this.#writing.has(path) && this.#ready();
  }

  #dir(dir: string): boolean {
    if (!dir) return true;
    const h = this.#host;
    const parts = dir.split("/");
    if (parts.length > 3 || parts.some(p => (!/^[a-z0-9-]+$/.test(p) && !/^\d{4}-Q[1-4]$/.test(p)) || p === "assets" || p === "attachments") ||
        (parts.length > 1 && ["setup", "meta"].includes(parts[0]))) return false;
    const cfg = h.cfg.getState();
    return ![...cfg.excludeDirs, ...cfg.homeExcludeBrains,
      ...h.s.excludedSystemDirs.filter(p => p !== "meta" && p !== "setup"), h.s.templatesFolder, h.s.templateUserScriptsFolder]
      .some(p => p && (dir.toLowerCase() === p.toLowerCase() || dir.toLowerCase().startsWith(p.toLowerCase() + "/"))) && !h.blk(dir);
  }

  #note(path: string, index = false): boolean {
    const name = base(path);
    return /\.md$/.test(name) && (isDirectoryIndex(name) ? index : !/^[.@]/.test(name)) &&
      !name.includes(".sync-conflict") && !["Home.md", "SHOWCASE-GUIDE.md", "MIGRATION-REPORT.md"].includes(path) &&
      this.#dir(parent(path)) && !this.#host.blk(path);
  }

  #queue(dir: string) {
    for (;;) {
      this.#pending.add(dir);
      if (!dir) break;
      dir = parent(dir);
    }
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.refresh(false), 750);
  }

  #walk(dir: string, dirs: Set<string>, requested?: string) {
    if (!this.#dir(dir)) return;
    const folder = dir ? this.#host.af(dir) : this.#host.app.vault.getRoot();
    if (!folder || !isFolder(folder)) return;
    // A double-click can fill missing descendants but must not rewrite or
    // migrate an existing, independently maintained child directory.
    if (requested && dir !== requested && folder.children.some(f => isDirectoryIndex(f.name))) return;
    dirs.add(dir);
    for (const child of folder.children) if (isFolder(child)) this.#walk(child.path, dirs, requested);
  }

  #event(file: TAbstractFile, old = "", deleted = false) {
    if (!this.#auto(file.path)) return;
    const folder = isFolder(file);
    const valid = (p: string) => !!p && (folder ? this.#dir(p) : this.#note(p, true));
    const src = valid(old) ? old : "";
    const dst = !deleted && valid(file.path) ? file.path : "";
    if (src) {
      this.#queue(parent(src));
      const from = folder ? indexOf(src) : src;
      const to = dst && folder ? indexOf(dst) : dst;
      for (const [p, v] of this.#moves) if (v === from) this.#moves.set(p, to);
      this.#moves.set(from, to);
      const prior = this.#before.get(src) ?? (!folder && this.#titles.get(file as TFile));
      if (prior && to) this.#before.set(to, prior);
    }
    if (dst) {
      this.#queue(parent(dst));
      if (folder) this.#walk(dst, this.#pending);
      else if (!this.#titles.has(file as TFile)) this.#titles.set(file as TFile, title(dst, this.#host.mc(file as TFile)));
    }
  }

  /** A direct folder request works even when automatic maintenance is off.
   * Leave the independent debounced move queue (including annotations) intact. */
  async ensure(dir: string): Promise<string | undefined> {
    const h = this.#host;
    const path = indexOf(dir);
    const version = h.cfg.getPolicyVersion();
    const allowed = () => !this.#closed && h.on("editor-qol") && !h.fc() &&
      h.cfg.getPolicyVersion() === version && !h.blk(dir) && !h.blk(path);
    if (!dir || dir.split("/").some(p => !p || p === "." || p === "..") || !allowed()) return;
    const folder = h.af(dir);
    if (!folder || !isFolder(folder)) return;
    if (!h.af(path) && this.#ready() && this.#dir(dir)) await this.#refresh(true, dir);
    if (!allowed() || folder.path !== dir) return;
    // An excluded directory (e.g. @example) may own an existing hand-written
    // index, but must never be populated by the automatic writer.
    for (const name of [path, join(dir, LEGACY_INDEX)]) {
      if (h.blk(name)) continue;
      const file = h.af(name);
      if (file && file.path === name && !isFolder(file)) return name;
    }
  }

  /** Zero means up to date. An interrupted or failed pass never returns a count. */
  refresh(manual = true, quiet = false): Promise<number | undefined> {
    return this.#refresh(manual, undefined, quiet);
  }

  #refresh(manual: boolean, requested?: string, quiet = false): Promise<number | undefined> {
    const dirs = requested ? new Set<string>() : this.#pending;
    const moves = requested ? new Map<string, string>() : this.#moves;
    const before = requested ? new Map<string, string>() : this.#before;
    if (!requested) {
      clearTimeout(this.#timer);
      this.#pending = new Set();
      this.#moves = new Map();
      this.#before = new Map();
    }
    const h = this.#host;
    const ver = h.cfg.getPolicyVersion();
    const allowed = () => this.#ready() && ver === h.cfg.getPolicyVersion() && (manual || h.s.autoMaintainIndexes);
    this.#chain = this.#chain.then(async () => {
      if (!allowed()) {
        if (manual && !requested && !quiet) this.#notify("XPKM 配置未就绪，已跳过目录更新");
        return;
      }
      if (manual) this.#walk(requested ?? "", dirs, requested);
      const names = new Map<string, string>();
      const changes = new Map<string, Map<string, string>>();
      const incoming = new Map<string, Map<string, Style>>();
      const outgoing = new Map<string, Map<string, string>>();
      const movedFolders = new Map<string, string>();
      // A move may already have been handled by Obsidian's link updater.
      // Recognize both forms and capture annotations before either side is edited.
      for (const [from, to] of moves) {
        if (h.blk(from) || h.af(from)) continue;
        const dir = owner(from);
        const source = indexOf(dir);
        const fromKey = decode(computeEncodedRelativeLink(source, from));
        const toKey = to && decode(computeEncodedRelativeLink(source, to));
        const movedOut = !to || owner(to) !== dir;
        const edits = changes.get(dir) ?? new Map<string, string>();
        changes.set(dir, edits);
        edits.set(fromKey, movedOut ? "" : toKey);
        if (!to) continue;
        if (!before.has(to)) before.set(to, title(from));
        if (isDirectoryIndex(to) && isDirectoryIndex(from)) movedFolders.set(to, parent(from));
        if (movedOut) {
          edits.set(toKey, "");
          const targets = outgoing.get(dir) ?? new Map<string, string>();
          targets.set(fromKey, to);
          targets.set(toKey, to);
          outgoing.set(dir, targets);
        }
      }
      for (const [dir, targets] of outgoing) {
        const source = indexOf(dir);
        if (!allowed() || !this.#dir(dir) || h.blk(source)) continue;
        const f = h.af(source) as TFile | null;
        if (!f || isFolder(f)) continue;
        const raw = await h.app.vault.cachedRead(f);
        if (!allowed()) return;
        reconcileDirectoryIndex(dir, raw, new Map(), changes.get(dir), undefined, (key, style) => {
          const to = targets.get(key);
          if (!to || h.blk(to) || h.ref(style.name + " " + style.suffix)) return;
          const dest = owner(to);
          const rows = incoming.get(dest) ?? new Map<string, Style>();
          incoming.set(dest, rows);
          rows.set(decode(computeEncodedRelativeLink(indexOf(dest), to)), style);
        });
      }
      const changed = new Set<string>();
      for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
        if (!allowed()) return;
        if (!this.#dir(dir)) continue;
        const path = indexOf(dir);
        const folder = dir ? h.af(dir) : h.app.vault.getRoot();
        if (!folder || !isFolder(folder) || h.blk(path) ||
            folder.children.some(f => !isDirectoryIndex(f.name) && /^@?index\.md$/i.test(f.name))) continue;
        const oldPath = join(dir, LEGACY_INDEX);
        if (!h.af(path) && folder.children.some(f => f.name === LEGACY_INDEX)) {
          // Never rename a user's note on ordinary edits. Use Obsidian's own
          // link updater on explicit requests, never create a duplicate copy.
          if (!manual || h.blk(oldPath)) continue;
          const legacy = h.af(oldPath);
          if (!legacy || isFolder(legacy) || legacy.path !== oldPath) continue;
          this.#writing.add(path);
          try {
            await h.app.fileManager.renameFile(legacy, path);
            changed.add(path);
          } finally {
            this.#writing.delete(path);
          }
          if (!allowed() || h.blk(path)) return;
          if (!h.af(path)) continue;
        }
        const entries = new Map<string, Entry>();
        for (const child of folder.children) {
          const sub = isFolder(child);
          if (sub ? !this.#dir(child.path) : !this.#note(child.path)) continue;
          let target = sub ? indexOf(child.path) : child.path;
          if (h.blk(target)) continue;
          if (sub && !h.af(target)) {
            target = join(child.path, LEGACY_INDEX);
            if (h.blk(target)) continue;
          }
          const f = h.af(target) as TFile | null;
          if (!f || isFolder(f)) continue;
          const text = names.get(target) ?? title(target, h.mc(f));
          if (h.ref(text)) continue;
          this.#titles.set(f, text);
          entries.set(sub ? join(child.name, base(target)) : child.name, {title: text, previous: before.get(target)});
        }
        const file = h.af(path) as TFile | null;
        if (file && (isFolder(file) || file.path !== path)) continue;
        const emptyKnowledgeFolder = parent(dir) && !folder.children.length && !parent(dir).endsWith("/diary") &&
          (h.cfg.getState().homeBrains.includes(dir.split("/")[0]) || h.af(indexOf(parent(dir))));
        if (!file && !entries.size && !emptyKnowledgeFolder && dir !== requested) continue;
        const raw = file ? await h.app.vault.cachedRead(file) : skeleton(dir);
        if (!allowed() || h.blk(path) || (file && file.path !== path)) return;
        let updated = reconcileDirectoryIndex(dir, raw, entries, changes.get(dir), incoming.get(dir));
        const old = movedFolders.get(path);
        if (old && raw.replace(/\r\n/g, "\n").startsWith(skeleton(old))) {
          updated = updated.replace(/^# .+$/m, "# " + folderTitle(dir));
          names.set(path, folderTitle(dir));
        }
        if (file && updated === raw) continue;
        this.#writing.add(path);
        try {
          if (file) {
            await h.app.vault.process(file, live => {
              if (!allowed() || file.path !== path || live !== raw) throw new Error("Concurrent edit");
              return updated;
            });
          } else {
            await h.app.vault.create(path, updated);
            names.set(path, folderTitle(dir));
          }
          changed.add(path);
        } finally {
          this.#writing.delete(path);
        }
      }
      if (!allowed()) return;
      if (requested && h.s.autoMaintainIndexes && h.af(indexOf(requested))) {
        this.#queue(parent(requested));
      } else if (manual && !requested && !quiet) {
        this.#notify("已更新 " + changed.size + " 份 @INDEX.md");
      }
      return changed.size;
    }).catch(() => {
      if (!quiet) this.#notify("目录维护未完成，请检查并重新刷新 @INDEX.md");
      return undefined;
    });
    return this.#chain;
  }
}
