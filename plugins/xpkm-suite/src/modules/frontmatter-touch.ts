import { TFile } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import type { XpkmModule } from "../types.ts";
import { formatDateISO, formatDateTimeISO, normalizeVaultPath } from "../utils/markdown.ts";

function isSystemNonNotePath(relPath: string): boolean {
  const norm = normalizeVaultPath(relPath);
  if (!norm || norm.startsWith(".")) return true;
  const firstSeg = norm.split("/")[0]?.toLowerCase() ?? "";
  return (
    firstSeg === "@raw" ||
    firstSeg === "@local" ||
    firstSeg === "@config" ||
    firstSeg === "@logs" ||
    firstSeg === "@attachments" ||
    firstSeg === "_raw" ||
    firstSeg === "_local" ||
    firstSeg === "_config" ||
    firstSeg === "_logs" ||
    firstSeg === "_attachments"
  );
}

/**
 * M10: `frontmatter-touch` module
 * - Keyed by `TFile` object identity so mid-flight file renames never break the re-entrancy guard
 * - Supports second-level precision (`YYYY-MM-DD HH:mm:ss`) for `created` / `updated`
 * - Auto-initializes `created` & `updated` on newly created `.md` notes after workspace layout ready
 */
export class FrontmatterTouchModule implements XpkmModule {
  readonly id = "frontmatter-touch" as const;
  readonly name = "M10 · Frontmatter 秒级时间戳自动维护";
  readonly description = "新建笔记自动补齐 created/updated，编辑保存防抖刷新精确到秒的 updated（防重入锁）。";

  #h: XpkmSuiteHost;
  #tf = new Set<TFile>();
  #tm = new Map<TFile, ReturnType<typeof setTimeout>>();
  #ct = new Map<TFile, ReturnType<typeof setTimeout>>();
  #cl: (() => void)[] = [];

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  load(): void {
    const host = this.#h;
    const vault = host.app.vault;

    const refModify = vault.on("modify", (abstractFile) => {
      if (!host.on("frontmatter-touch")) return;
      if (!(abstractFile instanceof TFile) || abstractFile.extension !== "md") return;
      if (this.#tf.has(abstractFile)) return;
      if (abstractFile.path.includes(".sync-conflict") || isSystemNonNotePath(abstractFile.path)) return;
      if (host.blk(abstractFile.path)) return;

      const prevTimer = this.#tm.get(abstractFile);
      if (prevTimer) clearTimeout(prevTimer);

      const delay = Math.max(500, host.s.frontmatterTouchDebounceMs || 2500);
      const timer = setTimeout(() => {
        this.#tm.delete(abstractFile);
        void this.#touchUpdated(abstractFile);
      }, delay);
      this.#tm.set(abstractFile, timer);
    });
    this.#cl.push(() => vault.offref(refModify));

    let createBound = false;
    let unloaded = false;
    this.#cl.push(() => {
      unloaded = true;
    });

    host.app.workspace.onLayoutReady(() => {
      if (unloaded || createBound) return;
      createBound = true;
      const refCreate = vault.on("create", (abstractFile) => {
        if (!host.on("frontmatter-touch") || !host.s.frontmatterAutoInitOnCreate) return;
        if (!(abstractFile instanceof TFile) || abstractFile.extension !== "md") return;
        if (this.#tf.has(abstractFile)) return;
        if (abstractFile.path.includes(".sync-conflict") || isSystemNonNotePath(abstractFile.path)) return;
        if (host.blk(abstractFile.path)) return;

        const prev = this.#ct.get(abstractFile);
        if (prev) clearTimeout(prev);
        const timer = setTimeout(() => {
          this.#ct.delete(abstractFile);
          void this.#initCreatedUpdated(abstractFile);
        }, 850);
        this.#ct.set(abstractFile, timer);
      });
      this.#cl.push(() => vault.offref(refCreate));
    });
  }

  unload(): void {
    for (const fn of this.#cl.splice(0)) fn();
    for (const timer of this.#tm.values()) clearTimeout(timer);
    for (const timer of this.#ct.values()) clearTimeout(timer);
    this.#tm.clear();
    this.#ct.clear();
    this.#tf.clear();
  }

  #formatStamp(date: Date = new Date()): string {
    return this.#h.s.frontmatterTimestampWithSeconds !== false
      ? formatDateTimeISO(date)
      : formatDateISO(date);
  }

  async #initCreatedUpdated(file: TFile): Promise<void> {
    const host = this.#h;
    if (!host.on("frontmatter-touch") || !host.s.frontmatterAutoInitOnCreate) return;
    if (this.#tf.has(file)) return;
    if (!host.app.vault.getAbstractFileByPath(file.path)) return;
    if (isSystemNonNotePath(file.path) || host.blk(file.path)) return;

    const cache = host.app.metadataCache.getFileCache(file);
    if (
      cache?.frontmatter &&
      String(cache.frontmatter.created ?? "").trim() !== "" &&
      String(cache.frontmatter.updated ?? "").trim() !== ""
    ) {
      return;
    }

    const now = new Date();
    const ctimeDate =
      typeof file.stat?.ctime === "number" && file.stat.ctime > 0 ? new Date(file.stat.ctime) : now;
    const createdStr = this.#formatStamp(ctimeDate);
    const updatedStr = this.#formatStamp(now);

    this.#tf.add(file);
    try {
      await host.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        if (!fm) return;
        if (!String(fm.created ?? "").trim()) {
          fm.created = createdStr;
        }
        if (!String(fm.updated ?? "").trim()) {
          fm.updated = updatedStr;
        }
      });
    } catch {
      // Ignore transient write conflict
    } finally {
      setTimeout(() => {
        this.#tf.delete(file);
      }, 650);
    }
  }

  async #touchUpdated(file: TFile): Promise<void> {
    const host = this.#h;
    if (!host.on("frontmatter-touch")) return;
    if (this.#tf.has(file)) return;
    if (!host.app.vault.getAbstractFileByPath(file.path)) return;
    if (isSystemNonNotePath(file.path) || host.blk(file.path)) return;

    const stampStr = this.#formatStamp(new Date());
    const cache = host.app.metadataCache.getFileCache(file);
    if (!cache?.frontmatter || !("updated" in cache.frontmatter)) return;
    if (String(cache.frontmatter.updated ?? "").trim() === stampStr) return;

    const ctimeDate =
      typeof file.stat?.ctime === "number" && file.stat.ctime > 0 ? new Date(file.stat.ctime) : new Date();
    const createdFallback = this.#formatStamp(ctimeDate);
    const shouldBackfillCreated = Boolean(host.s.frontmatterAutoInitOnCreate);

    this.#tf.add(file);
    try {
      await host.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
        if (!fm) return;
        if (shouldBackfillCreated && !String(fm.created ?? "").trim() && Object.prototype.hasOwnProperty.call(fm, "created")) {
          fm.created = createdFallback;
        }
        if (Object.prototype.hasOwnProperty.call(fm, "updated")) {
          if (String(fm.updated ?? "").trim() !== stampStr) {
            fm.updated = stampStr;
          }
        }
      });
    } catch {
      // Ignore transient write conflict
    } finally {
      setTimeout(() => {
        this.#tf.delete(file);
      }, 650);
    }
  }
}
