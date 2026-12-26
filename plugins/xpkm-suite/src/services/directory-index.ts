import type { TAbstractFile, TFile, TFolder } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import { encodeMarkdownUrlPath } from "../utils/markdown.ts";
import { restrictedHeadingLink, homeKind, needsHomeBackup, renderLocalHome, safeNavigationTarget, saveNavigationBackup } from "./local-navigation.ts";

export const DIRECTORY_INDEX = "@INDEX.md";
const LEGACY_INDEX = "INDEX.md";
const parent = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf("/")));
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const join = (dir: string, name: string) => dir ? dir + "/" + name : name;
const indexOf = (dir: string) => join(dir, DIRECTORY_INDEX);
export const isDirectoryIndex = (p: string) => base(p) === DIRECTORY_INDEX || base(p) === LEGACY_INDEX;

const isFolder = (f: TAbstractFile): f is TFolder => "children" in f;
const indexConflict = (name: string) => name !== "index.md" && !isDirectoryIndex(name) &&
  /^@?index(?:\.md$|(?:\.md)?\.sync-conflict|.*conflicted copy|(?:\s*\(\d+\)| \d+)\.md$)/i.test(name);
const unsafeEntries = (folder: TFolder) => folder.children.some(f => indexConflict(f.name));

function label(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/[\\[\]]/g, "\\$&").trim();
}

function folderTitle(dir: string): string {
  return base(dir) || "知识库目录";
}

function noteLabel(h: XpkmSuiteHost, file: TFile): string {
  const fallback = label(file.name.slice(0, -3));
  for (const {level, heading} of h.mc(file)?.headings ?? []) {
    if (level !== 1 || !heading) continue;
    // Check the original H1 before removing links or rendering the caption.
    if (restrictedHeadingLink(h, file.path, heading)) continue;
    if (h.ref(heading)) {
      if (/\]\(|\[\[/.test(heading)) continue;
      return fallback;
    }
    // Match core/parser.py clean_heading_display_text exactly. TOC captions
    // additionally peel wiki links and highlights, which would cause churn.
    const raw = heading.trim().replace(/[ \t]+#+$/, "").trimEnd();
    const clean = (raw.replace(/%%.*?%%/g, "").replace(/\[timeline\d*::timeline\]/gi, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]+>|`/g, "")
      .replace(/(\*\*|__)(.*?)\1/g, "$2").replace(/(\*|_)(.*?)\1/g, "$2")
      .replace(/~~(.*?)~~/g, "$1").trim() || raw).replace(/\s+/g, " ");
    if (clean) return h.ref(clean) ? fallback : label(clean);
  }
  return fallback;
}

// Sort by Unicode code point, also for names outside the BMP. Array.sort()
// defaults to UTF-16 code units, which can disagree with Python.
function compareKeys(a: string, b: string): number {
  for (let i = 0; i < Math.min(a.length, b.length);) {
    const x = a.codePointAt(i)!, y = b.codePointAt(i)!;
    if (x !== y) return x - y;
    i += x > 0xffff ? 2 : 1;
  }
  return a.length - b.length;
}

const marker = "xpkm-local: true\n";
function skeleton(dir: string): string {
  return "---\ncssclasses:\n  - moc-index\n  - noyaml\nview-mode: preview\n" + marker +
    "tags:\n  - moc\n---\n\n# " + folderTitle(dir) + "\n";
}

function generated(dir: string, raw: string): boolean {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  return text.startsWith(skeleton(dir)) && text.slice(skeleton(dir).length)
    .split("\n").every(s => !s.trim() || /^- \[(?:\\.|[^\]\\])*\]\([^\s()]+\.md\)$/.test(s));
}

function render(dir: string, entries: Map<string, string>): string {
  const rows = [...entries.keys()].sort(compareKeys);
  if (dir.split("/").includes("diary")) rows.reverse();
  const ordered = [...rows.filter(k => k.includes("/")), ...rows.filter(k => !k.includes("/"))];
  return skeleton(dir) + (ordered.length
    ? "\n" + ordered.map(k => "- [" + entries.get(k)! + "](" + encodeMarkdownUrlPath(k).replace(/\s/g, encodeURIComponent) + ")").join("\n") + "\n"
    : "");
}

/** Startup, changes and explicit refreshes share a single serialized queue. */
export class DirectoryIndexes {
  #host: XpkmSuiteHost;
  #notify: (message: string) => void;
  #off: (() => void)[] = [];
  #closed = false;
  #timer?: ReturnType<typeof setTimeout>;
  #chain: Promise<number | undefined> = Promise.resolve(undefined);
  #pending = new Set<string>();
  #writing = new Set<string>();
  #full = false;
  #dbTimer?: ReturnType<typeof setTimeout>;
  #dbAbort?: AbortController;
  #searchFailed = false;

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
          if (!isFolder(f)) this.#modified(f.path);
        }),
      ];
      // The cache can be populated after the vault event. Reconcile again
      // when headings are ready without reading any excluded file.
      const changed = metadataCache.on("changed", file => this.#modified(file.path));
      this.#off.push(() => refs.forEach(r => vault.offref(r)), () => metadataCache.offref(changed),
        host.cfg.onChange(() => this.#rebuild()));
      this.#rebuild();
    });
  }

  #clear() {
    clearTimeout(this.#timer);
    clearTimeout(this.#dbTimer);
    this.#dbAbort?.abort();
    this.#full = false;
    this.#pending.clear();
  }

  #rebuild() {
    this.#clear();
    if (this.#auto("")) {
      this.#full = true;
      this.#queue("");
    }
  }

  // Coalesce opening scans and sync bursts. Generated pages and DB writes
  // are not source events and cannot start a new indexing loop.
  #scheduleSearch() {
    const h = this.#host;
    if (!h.indexLocal || !h.on("xpkm-bridge")) return;
    clearTimeout(this.#dbTimer);
    this.#dbTimer = setTimeout(async () => {
      if (!this.#auto("") || !h.on("xpkm-bridge")) return;
      if (this.#dbAbort || h.indexRefreshPhase || this.#pending.size) return this.#scheduleSearch();
      const controller = this.#dbAbort = new AbortController();
      try {
        await h.indexLocal(controller.signal);
        if (!controller.signal.aborted) this.#searchFailed = false;
      } catch {
        if (!controller.signal.aborted && !this.#searchFailed) {
          this.#searchFailed = true;
          this.#notify("本机全文索引更新失败，请用 Setup 检查 XPKM 引擎");
        }
      } finally {
        this.#dbAbort = undefined;
      }
    }, 12_000);
  }

  dispose() {
    this.#closed = true;
    this.#clear();
    for (const off of this.#off) off();
  }

  #ready() {
    const h = this.#host;
    return !this.#closed && h.cfg.isReady() && !h.fc() && h.on("editor-qol") &&
      (h.cfg.getState().sharedConfigPresent ?? !!(h.af("@config/config.yaml") || h.af("_config/config.yaml")));
  }

  #auto(path: string) {
    return this.#host.s.autoMaintainIndexes && !this.#writing.has(path) && this.#ready();
  }

  #dir(dir: string): boolean {
    if (!dir) return true;
    const h = this.#host;
    const parts = dir.split("/");
    if (parts.length > 3 || parts.some(p => !p || p !== p.trim() || /^[.@]|:|\.$/.test(p) ||
        /^(?:assets|attachments|_(?:local|config|logs|raw|attachments|templates?|example))$/i.test(p) ||
        /[\\\x00-\x1f]/.test(p)) ||
        (parts.length > 1 && ["setup", "meta"].includes(parts[0]))) return false;
    const cfg = h.cfg.getState();
    return ![...cfg.excludeDirs, ...cfg.homeExcludeBrains,
      ...h.s.excludedSystemDirs.filter(p => p !== "meta" && p !== "setup"), h.s.templatesFolder, h.s.templateUserScriptsFolder]
      .some(p => p && (dir.toLowerCase() === p.toLowerCase() || dir.toLowerCase().startsWith(p.toLowerCase() + "/"))) && !h.blk(dir);
  }

  #note(path: string, index = false): boolean {
    const name = base(path);
    return /\.md$/.test(name) && (isDirectoryIndex(name) ? index : !/^[.@]/.test(name)) &&
      !/(?:\.sync-conflict|conflicted copy)/i.test(name) && !indexConflict(name) &&
      !["Home.md", "SHOWCASE-GUIDE.md", "MIGRATION-REPORT.md"].includes(path) &&
      this.#dir(parent(path)) && !this.#host.blk(path);
  }

  #modified(path: string) {
    if (!this.#auto(path)) return;
    if (/^@example\/(?:\d\d-.+|@INDEX)\.md$/.test(path) && !this.#host.blk(path)) this.#queue("");
    else if (this.#note(path, true)) this.#queue(parent(path));
  }

  #queue(dir: string) {
    for (;;) {
      this.#pending.add(dir);
      if (!dir) break;
      dir = parent(dir);
    }
    clearTimeout(this.#timer);
    clearTimeout(this.#dbTimer);
    this.#timer = setTimeout(() => void this.refresh(false), 750);
  }

  #walk(dir: string, dirs: Set<string>, requested?: string) {
    if (!this.#dir(dir)) return;
    const folder = dir ? this.#host.af(dir) : this.#host.app.vault.getRoot();
    if (!folder || !isFolder(folder)) return;
    // A direct request only fills missing descendants, not existing siblings.
    if (requested && dir !== requested && folder.children.some(f => isDirectoryIndex(f.name))) return;
    dirs.add(dir);
    for (const child of folder.children) if (isFolder(child)) this.#walk(child.path, dirs, requested);
  }

  #event(file: TAbstractFile, old = "", deleted = false) {
    if (!this.#auto(file.path)) return;
    if (deleted && file.path === "@local/wiki.db" && !this.#dbAbort) return this.#scheduleSearch();
    if (file.path.startsWith("@example/") || old.startsWith("@example/") ||
        file.path === "@example" || old === "@example" || old === "Home.md") this.#queue("");
    if (indexConflict(file.name) && this.#dir(parent(file.path))) this.#queue(parent(file.path));
    if (old && indexConflict(base(old)) && this.#dir(parent(old))) this.#queue(parent(old));
    if (deleted && isDirectoryIndex(file.path) && this.#dir(parent(file.path))) {
      this.#queue(parent(file.path));
      return;
    }
    const folder = isFolder(file);
    const valid = (p: string) => !!p && (folder ? this.#dir(p) : this.#note(p, true));
    const src = valid(old) ? old : "";
    const dst = !deleted && valid(file.path) ? file.path : "";
    if (src) this.#queue(parent(src));
    if (dst) {
      this.#queue(parent(dst));
      if (folder) this.#walk(dst, this.#pending);
    }
  }

  /** A direct request is independent of the pending automatic refresh. */
  async ensure(dir: string): Promise<string | undefined> {
    const h = this.#host;
    const path = indexOf(dir);
    const version = h.cfg.getPolicyVersion();
    const allowed = () => !this.#closed && h.on("editor-qol") && !h.fc() &&
      h.cfg.getPolicyVersion() === version && !h.blk(dir) && !h.blk(path);
    if (!dir || dir.split("/").some(p => !p || p === "." || p === "..") || !allowed()) return;
    const folder = h.af(dir);
    if (!folder || !isFolder(folder)) return;
    if (this.#ready() && (this.#dir(dir) || dir === "@example") &&
        await this.#refresh(true, dir) === undefined) return;
    if (!allowed() || folder.path !== dir) return;
    // Excluded folders may still own an existing, unmanaged folder note.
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

  async #write(path: string, file: TFile | null, raw: string, data: string, backup: boolean, allowed: () => boolean) {
    const h = this.#host;
    const valid = () => allowed() && safeNavigationTarget(h, path) &&
      (file ? h.af(path) === file && file.path === path : !h.af(path));
    if (raw.startsWith("\uFEFF") && !data.startsWith("\uFEFF")) data = "\uFEFF" + data;
    if (raw.includes("\r\n") && !data.includes("\r\n")) data = data.replace(/\n/g, "\r\n");
    if (file && data === raw) return false;
    if (!valid()) throw new Error("Concurrent navigation change");
    if (file && backup) await saveNavigationBackup(h, path, raw, valid);
    if (!valid()) throw new Error("Concurrent navigation change");
    this.#writing.add(path);
    try {
      if (file) {
        await h.app.vault.process(file, live => {
          if (!valid() || live !== raw) throw new Error("Concurrent edit");
          return data;
        });
      } else {
        await h.app.vault.create(path, data);
      }
      return true;
    } finally {
      this.#writing.delete(path);
    }
  }

  async #home(allowed: () => boolean) {
    const h = this.#host;
    const path = "Home.md";
    if (!allowed() || !safeNavigationTarget(h, path)) return;
    const file = h.af(path) as TFile | null;
    if (file && (file.path !== path || isFolder(file))) return;
    const raw = file ? await h.app.vault.cachedRead(file) : "";
    if (!allowed() || (raw.trim() && homeKind(raw) === "custom")) return;
    const files: TFile[] = [];
    const walk = (folder: TFolder) => {
      for (const child of folder.children) {
        if (isFolder(child)) {
          if (this.#dir(child.path)) walk(child);
        } else if (this.#note(child.path)) files.push(child as TFile);
      }
    };
    walk(h.app.vault.getRoot());
    const data = renderLocalHome(h, files);
    await this.#write(path, file, raw, data, needsHomeBackup(raw), allowed);
  }

  async #example(allowed: () => boolean): Promise<boolean> {
    const h = this.#host;
    const path = indexOf("@example");
    if (!allowed() || !safeNavigationTarget(h, path)) return false;
    const dir = h.af("@example");
    if (!dir || !isFolder(dir) || unsafeEntries(dir) || dir.children.some(f => f.name === LEGACY_INDEX)) return false;
    const file = h.af(path) as TFile | null;
    if (file && (file.path !== path || isFolder(file))) return false;
    const raw = file ? await h.app.vault.cachedRead(file) : "";
    if (!allowed()) return false;
    const entries = new Map<string, string>();
    for (const f of dir.children) {
      if (isFolder(f) || !/^\d\d-.+\.md$/.test(f.name) || /(?:\.sync-conflict|conflicted copy)/i.test(f.name) ||
          h.blk(f.path) || h.ref(f.path)) continue;
      entries.set(f.name, noteLabel(h, f as TFile));
    }
    if (!file && !entries.size) return false;
    return this.#write(path, file, raw, render("@example", entries), !!file && !generated("@example", raw), allowed);
  }

  #refresh(manual: boolean, requested?: string, quiet = false): Promise<number | undefined> {
    const full = manual || (!requested && this.#full);
    const dirs = requested ? new Set<string>() : this.#pending;
    if (!requested) {
      this.#full = false;
      clearTimeout(this.#timer);
      this.#pending = new Set();
    }
    const h = this.#host;
    const ver = h.cfg.getPolicyVersion();
    const allowed = () => this.#ready() && ver === h.cfg.getPolicyVersion() && (manual || h.s.autoMaintainIndexes);
    this.#chain = this.#chain.then(async () => {
      if (!allowed()) {
        if (manual && !requested && !quiet) this.#notify("XPKM 配置未就绪，已跳过目录更新");
        return;
      }
      if (requested === "@example") return await this.#example(allowed) ? 1 : 0;
      if (full) this.#walk(requested ?? "", dirs, requested);
      if (!dirs.size) return 0;
      const changed = new Set<string>();
      if (dirs.has("") && await this.#example(allowed)) changed.add(indexOf("@example"));
      for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
        if (!allowed()) return;
        if (!this.#dir(dir)) continue;
        const path = indexOf(dir);
        const folder = dir ? h.af(dir) : h.app.vault.getRoot();
        if (!folder || !isFolder(folder) || !safeNavigationTarget(h, path) || unsafeEntries(folder)) continue;
        const oldPath = join(dir, LEGACY_INDEX);
        if (h.af(path) && h.af(oldPath)) continue;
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
        const entries = new Map<string, string>();
        if (!dir) {
          if (safeNavigationTarget(h, "Home.md")) entries.set("Home.md", "全库汇总");
          const example = indexOf("@example");
          const examples = !h.blk(example) && h.af("@example");
          if (examples && isFolder(examples) && !unsafeEntries(examples) &&
              h.af(example)?.path === example) entries.set(example, "@example");
        }
        for (const child of folder.children) {
          if (isFolder(child)) {
            if (!this.#dir(child.path) || unsafeEntries(child) || child.children.some(f => f.name === LEGACY_INDEX)) continue;
            const target = indexOf(child.path);
            if (h.blk(target) || h.ref(target)) continue;
            const file = h.af(target);
            if (file && file.path === target && !isFolder(file)) {
              entries.set(indexOf(child.name), label(child.name));
            }
          } else if (this.#note(child.path) && !h.ref(child.path)) {
            entries.set(child.name, noteLabel(h, child as TFile));
          }
        }
        const file = h.af(path) as TFile | null;
        if (file && (isFolder(file) || file.path !== path)) continue;
        const raw = file ? await h.app.vault.cachedRead(file) : skeleton(dir);
        if (!allowed() || h.blk(path) || (file && file.path !== path)) return;
        const backup = !!file && !generated(dir, raw);
        if (await this.#write(path, file, raw, render(dir, entries), backup, allowed)) changed.add(path);
      }
      if (!requested) await this.#home(allowed);
      if (!allowed()) return;
      if (!manual && !requested) this.#scheduleSearch();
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
