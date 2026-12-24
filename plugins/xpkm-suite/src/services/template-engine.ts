import type { App, TFile } from "obsidian";
import { formatDateISO, normalizeVaultPath } from "../utils/markdown.ts";
import { renderDiaryTemplateVariables } from "./timeline-store.ts";

export const XPKM_CURSOR_TOKEN = "\u0000XPKM_CURSOR\u0000";

export interface TemplatePromptUI {
  prompt(promptText: string, defaultValue?: string, multiline?: boolean): Promise<string | null>;
  suggester<T>(
    displayItems: readonly string[],
    values: readonly T[],
    placeholder?: string,
    limit?: number,
  ): Promise<T | null>;
  requestText?(url: string, headers?: Record<string, string>): Promise<string>;
}

export interface TemplateRunContext {
  targetPath?: string;
  targetTitle?: string;
  dateISO?: string;
  now?: Date;
  trackLabel?: string;
  selection?: string;
  frontmatter?: Record<string, unknown>;
  templatesFolder?: string;
  userScriptsFolder?: string;
  bannerFolders?: readonly string[];
  ui?: TemplatePromptUI;
  includeDepth?: number;
}

export interface TemplateEvalResult {
  content: string;
  cursorOffset: number | null;
}

const ZH_WEEKDAYS = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
const ZH_WEEKDAYS_SHORT = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const ZH_MONTHS_LONG = ["一月", "二月", "三月", "四月", "五月", "六月", "七月", "八月", "九月", "十月", "十一月", "十二月"];

export function formatMomentStyleDate(dt: Date, formatStr = "YYYY-MM-DD"): string {
  const y = dt.getFullYear();
  const m = dt.getMonth() + 1;
  const d = dt.getDate();
  const jan1 = new Date(y, 0, 1);
  const dayOfYear = Math.max(1, Math.round((new Date(y, m - 1, d).getTime() - jan1.getTime()) / 86_400_000) + 1);
  const mmPad = String(m).padStart(2, "0");
  const ddPad = String(d).padStart(2, "0");
  const dddPad = String(dayOfYear).padStart(3, "0");
  const hh = String(dt.getHours()).padStart(2, "0");
  const mi = String(dt.getMinutes()).padStart(2, "0");
  const ss = String(dt.getSeconds()).padStart(2, "0");
  const weekday = ZH_WEEKDAYS[dt.getDay()] ?? "";
  const weekdayShort = ZH_WEEKDAYS_SHORT[dt.getDay()] ?? "";
  const monthLong = ZH_MONTHS_LONG[(m - 1 + 12) % 12] ?? `${m}月`;
  const monthShort = `${m}月`;

  return (formatStr || "YYYY-MM-DD").replace(
    /YYYY|YY|MMMM|MMM|MM|M|DDDD|DDD|DD|D|dddd|ddd|HH|H|mm|m|ss|s/g,
    (tok) => {
      switch (tok) {
        case "YYYY":
          return String(y);
        case "YY":
          return String(y).slice(-2);
        case "MMMM":
          return monthLong;
        case "MMM":
          return monthShort;
        case "MM":
          return mmPad;
        case "M":
          return String(m);
        case "DDDD":
          return dddPad;
        case "DDD":
          return String(dayOfYear);
        case "DD":
          return ddPad;
        case "D":
          return String(d);
        case "dddd":
          return weekday;
        case "ddd":
          return weekdayShort;
        case "HH":
          return hh;
        case "H":
          return String(dt.getHours());
        case "mm":
          return mi;
        case "m":
          return String(dt.getMinutes());
        case "ss":
          return ss;
        case "s":
          return String(dt.getSeconds());
        default:
          return tok;
      }
    },
  );
}

function applyDateOffset(base: Date, offset?: number | string): Date {
  const next = new Date(base.getTime());
  if (typeof offset === "number" && Number.isFinite(offset)) {
    next.setDate(next.getDate() + offset);
    return next;
  }
  if (typeof offset === "string" && offset.trim()) {
    const s = offset.trim();
    if (/^[+-]?\d+$/.test(s)) {
      next.setDate(next.getDate() + Number(s));
      return next;
    }
    const iso = s.match(/^([+-])?P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?$/i);
    if (iso) {
      const sign = iso[1] === "-" ? -1 : 1;
      if (iso[2]) next.setFullYear(next.getFullYear() + sign * Number(iso[2]));
      if (iso[3]) next.setMonth(next.getMonth() + sign * Number(iso[3]));
      if (iso[4]) next.setDate(next.getDate() + sign * Number(iso[4]) * 7);
      if (iso[5]) next.setDate(next.getDate() + sign * Number(iso[5]));
    }
  }
  return next;
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...callArgs: unknown[]) => Promise<string>;

export function compileTemplaterSourceToJs(templateSource: string): string {
  const tagRe = /<%([_-])?([*+])?([\s\S]*?)([_-])?%>/g;
  const stmts: string[] = [];
  let cursor = 0;
  let prevRightTrim: "" | "-" | "_" = "";
  let m: RegExpExecArray | null;

  const trimLiteral = (lit: string, leftTrimPrev: "" | "-" | "_", rightTrimNext: "" | "-" | "_"): string => {
    let s = lit;
    if (leftTrimPrev === "_") {
      s = s.replace(/^\s+/, "");
    } else if (leftTrimPrev === "-") {
      s = s.replace(/^[ \t]*\r?\n/, "");
    }
    if (rightTrimNext === "_") {
      s = s.replace(/\s+$/, "");
    } else if (rightTrimNext === "-") {
      s = s.replace(/[ \t]*$/, "");
    }
    return s;
  };

  while ((m = tagRe.exec(templateSource)) !== null) {
    const leftTrim = (m[1] ?? "") as "" | "-" | "_";
    const mode = (m[2] ?? "") as "" | "*" | "+";
    const code = m[3] ?? "";
    const rightTrim = (m[4] ?? "") as "" | "-" | "_";

    const beforeLit = trimLiteral(templateSource.slice(cursor, m.index), prevRightTrim, leftTrim);
    if (beforeLit.length > 0) {
      stmts.push(`tR += ${JSON.stringify(beforeLit)};`);
    }

    if (mode === "*") {
      stmts.push(code);
    } else {
      const expr = code.trim().replace(/;+\s*$/, "");
      if (expr) {
        stmts.push(
          `{ const __xpkmVal = await (${expr}); if (__xpkmVal !== undefined && __xpkmVal !== null) tR += String(__xpkmVal); }`,
        );
      }
    }

    prevRightTrim = rightTrim;
    cursor = m.index + m[0].length;
  }

  const tailLit = trimLiteral(templateSource.slice(cursor), prevRightTrim, "");
  if (tailLit.length > 0) {
    stmts.push(`tR += ${JSON.stringify(tailLit)};`);
  }
  stmts.push("return tR;");
  return stmts.join("\n");
}

export function extractCursorTokenPosition(rendered: string): TemplateEvalResult {
  const idx = rendered.indexOf(XPKM_CURSOR_TOKEN);
  if (idx < 0) {
    return { content: rendered, cursorOffset: null };
  }
  const cleaned = rendered.split(XPKM_CURSOR_TOKEN).join("");
  return { content: cleaned, cursorOffset: idx };
}

export class TemplateScriptEngine {
  #app: App;
  #blk: (relPath: string) => boolean;
  #fc: () => boolean;
  #ntf?: (msg: string) => void;

  constructor(
    app: App,
    isPathBlocked: (relPath: string) => boolean,
    isFailClosed: () => boolean = () => false,
    notify?: (msg: string) => void,
  ) {
    this.#app = app;
    this.#blk = isPathBlocked;
    this.#fc = isFailClosed;
    this.#ntf = notify;
  }

  listTemplateFiles(templatesFolder = "@templates"): TFile[] {
    if (this.#fc()) return [];
    const prefixes = [
      normalizeVaultPath(templatesFolder).replace(/^\/+|\/+$/g, ""),
      "@templates",
      "@template",
      "setup/obsidian/templates",
      "templates",
    ].filter(Boolean);
    const seen = new Set<string>();
    const out: TFile[] = [];
    for (const f of this.#app.vault.getMarkdownFiles?.() ?? []) {
      const p = normalizeVaultPath(f.path);
      if (this.#blk(p) || seen.has(p.toLowerCase())) continue;
      if (
        prefixes.some((pre) => p.toLowerCase().startsWith(`${pre.toLowerCase()}/`)) &&
        !/\/scripts?\//i.test(p)
      ) {
        seen.add(p.toLowerCase());
        out.push(f);
      }
    }
    return out.sort((a, b) => a.path.localeCompare(b.path, "zh-Hans-CN"));
  }

  async discoverUserScriptNames(scriptsFolder = "@templates/scripts"): Promise<string[]> {
    const fns = await this.#loadUserScripts(scriptsFolder, {}, undefined);
    return Object.keys(fns).sort();
  }

  async #loadUserScripts(
    scriptsFolder: string,
    tpRef: Record<string, unknown>,
    ui?: TemplatePromptUI,
    baseDateISO?: string,
    now?: Date,
    bannerFolders?: readonly string[],
  ): Promise<Record<string, (...args: unknown[]) => unknown>> {
    const userObj: Record<string, (...args: unknown[]) => unknown> = {};
    const registerFn = (name: string, fn: (...args: unknown[]) => unknown) => {
      userObj[name] = fn;
      userObj[name.toLowerCase()] = fn;
    };

    // Built-in native implementations of MindNotes' core user scripts (always available & blocked_paths-safe!)
    registerFn("getrandomImage", async (folderArg?: unknown, asWikiLink?: unknown) => {
      const rawFolder = typeof folderArg === "string" ? normalizeVaultPath(folderArg).replace(/^\/+|\/+$/g, "") : "";
      const remapped =
        !rawFolder || /^attachment\/banners?$/i.test(rawFolder) ? "@attachments/banners" : rawFolder;
      const searchPrefixes = [remapped, ...(bannerFolders ?? []), "@attachments/banners"].filter(Boolean);
      const allFiles = this.#app.vault.getFiles?.() ?? [];
      for (const prefix of searchPrefixes) {
        const lowPre = `${prefix.toLowerCase().replace(/\/+$/, "")}/`;
        const matches = allFiles.filter((f) => {
          const p = normalizeVaultPath(f.path);
          return !this.#blk(p) && p.toLowerCase().startsWith(lowPre) && /\.(?:jpe?g|png|webp|avif|gif)$/i.test(p);
        });
        if (matches.length > 0) {
          const picked = normalizeVaultPath(matches[Math.floor(Math.random() * matches.length)].path);
          return asWikiLink === true ? `[[${picked}]]` : picked;
        }
      }
      return "@attachments/banners/blue-mountain-layers.jpg";
    });

    registerFn("getweather", async (cityArg?: unknown) => {
      const cleanCity = typeof cityArg === "string" ? cityArg.trim() : "";
      const iso = baseDateISO || formatDateISO(now ?? new Date());
      const [yS, mS, dS] = iso.split("-").map(Number);
      const dtUtc = Date.UTC(yS || 2026, (mS || 1) - 1, dS || 1, 12, 0, 0);
      const synodicMs = 29.530588853 * 86_400_000;
      const phase = ((((dtUtc - Date.UTC(2000, 0, 6, 18, 14, 0)) % synodicMs) + synodicMs) % synodicMs) / synodicMs;
      const moon = ["🌑", "🌒", "🌓", "🌔", "🌕", "🌖", "🌗", "🌘"][Math.floor(phase * 8 + 0.5) % 8] ?? "🌖";
      return `${cleanCity ? `${cleanCity} ` : ""}⛅晴朗宜人 微风习习${moon}`;
    });

    registerFn("getTitleSnippet", (msgArg?: unknown) => {
      const msg = String(msgArg ?? "").trim();
      if (!msg || msg.includes("Untitled") || msg.includes("未命名")) return " ";
      const dashCount = (msg.match(/-/g) ?? []).length;
      if (dashCount === 0) return msg;
      if (dashCount === 2 && /\d{4}-\d{2}-\d{2}/.test(msg)) return msg;
      return msg.split("-").slice(1).join("-").trim() || msg;
    });

    if (this.#fc()) return userObj;

    const candidateDirs = [
      normalizeVaultPath(scriptsFolder || "@templates/scripts").replace(/^\/+|\/+$/g, ""),
      "@templates/scripts",
      "@template/scripts",
      "@template/script/template",
    ].filter(Boolean);

    const requestCompat = async (reqArg: string | { url: string; headers?: Record<string, string> }): Promise<string> => {
      const url = typeof reqArg === "string" ? reqArg : reqArg.url;
      const headers = typeof reqArg === "string" ? undefined : reqArg.headers;
      if (ui?.requestText) {
        return ui.requestText(url, headers);
      }
      const res = await fetch(url, { method: "GET", headers });
      return res.text();
    };

    const seenStems = new Set<string>();
    const allFiles = this.#app.vault.getFiles?.() ?? [];
    for (const dir of candidateDirs) {
      const pre = `${dir.toLowerCase()}/`;
      for (const f of allFiles) {
        const p = normalizeVaultPath(f.path);
        if (this.#blk(p) || !p.toLowerCase().startsWith(pre) || !p.toLowerCase().endsWith(".js")) continue;
        const rest = p.slice(pre.length);
        if (rest.includes("/")) continue;
        const stem = rest.replace(/\.js$/i, "");
        if (!stem || seenStems.has(stem.toLowerCase())) continue;
        seenStems.add(stem.toLowerCase());

        try {
          const jsCode = await this.#app.vault.cachedRead(f);
          const modObj: { exports: unknown } = { exports: {} };
          const factory = new Function(
            "module",
            "exports",
            "app",
            "tp",
            "request",
            "fetch",
            "console",
            `${jsCode}\nreturn module.exports;`,
          );
          const exported = factory(
            modObj,
            modObj.exports,
            this.#app,
            tpRef,
            requestCompat,
            typeof fetch === "function" ? fetch.bind(globalThis) : undefined,
            console,
          );
          if (typeof exported === "function") {
            registerFn(stem, (...callArgs: unknown[]) => (exported as (...a: unknown[]) => unknown)(...callArgs));
          } else if (exported && typeof exported === "object") {
            for (const [k, v] of Object.entries(exported as Record<string, unknown>)) {
              if (typeof v === "function") {
                registerFn(k, (...callArgs: unknown[]) => (v as (...a: unknown[]) => unknown)(...callArgs));
              }
            }
          }
        } catch (err) {
          console.warn(`[XPKM TemplateEngine] Failed to load user script ${p}:`, err);
        }
      }
    }

    return userObj;
  }

  async evaluateTemplate(rawTemplate: string, ctx: TemplateRunContext = {}): Promise<TemplateEvalResult> {
    if (this.#fc()) {
      return { content: rawTemplate, cursorOffset: null };
    }
    const now = ctx.now ?? new Date();
    const dateISO =
      ctx.dateISO ||
      ctx.targetTitle?.match(/^(\d{4}-\d{2}-\d{2})$/)?.[1] ||
      ctx.targetPath?.match(/(\d{4}-\d{2}-\d{2})\.md$/i)?.[1] ||
      formatDateISO(now);
    const [yStr, mStr, dStr] = dateISO.split("-");
    const baseDate = new Date(
      Number(yStr) || now.getFullYear(),
      (Number(mStr) || now.getMonth() + 1) - 1,
      Number(dStr) || now.getDate(),
      now.getHours(),
      now.getMinutes(),
      now.getSeconds(),
    );

    const targetPath = normalizeVaultPath(ctx.targetPath ?? `${dateISO}.md`);
    const fileName = targetPath.split("/").pop() ?? `${dateISO}.md`;
    const fileTitle = ctx.targetTitle ?? fileName.replace(/\.md$/i, "");
    const folderRel = targetPath.includes("/") ? targetPath.slice(0, targetPath.lastIndexOf("/")) : "";
    const folderName = folderRel.split("/").pop() || "/";
    const depth = ctx.includeDepth ?? 0;

    const tp: Record<string, unknown> = {};

    tp.date = {
      now: (fmt = "YYYY-MM-DD", offset?: number | string, ref?: string) => {
        let anchor = baseDate;
        if (typeof ref === "string" && /^\d{4}-\d{2}-\d{2}/.test(ref.trim())) {
          const [ry, rm, rd] = ref.trim().slice(0, 10).split("-").map(Number);
          anchor = new Date(ry, (rm || 1) - 1, rd || 1, now.getHours(), now.getMinutes(), now.getSeconds());
        }
        return formatMomentStyleDate(applyDateOffset(anchor, offset), fmt);
      },
      tomorrow: (fmt = "YYYY-MM-DD") => formatMomentStyleDate(applyDateOffset(baseDate, 1), fmt),
      yesterday: (fmt = "YYYY-MM-DD") => formatMomentStyleDate(applyDateOffset(baseDate, -1), fmt),
      weekday: (fmt = "YYYY-MM-DD", weekday = 0) => {
        const d = new Date(baseDate.getTime());
        const diff = weekday - d.getDay();
        d.setDate(d.getDate() + diff);
        return formatMomentStyleDate(d, fmt);
      },
    };

    tp.file = {
      title: fileTitle,
      path: (relative = true) => (relative ? targetPath : targetPath),
      folder: (relative = false) => (relative ? folderRel || "/" : folderName),
      creation_date: (fmt = "YYYY-MM-DD HH:mm") => formatMomentStyleDate(now, fmt),
      last_modified_date: (fmt = "YYYY-MM-DD HH:mm") => formatMomentStyleDate(now, fmt),
      cursor: () => XPKM_CURSOR_TOKEN,
      selection: () => ctx.selection ?? "",
      exists: async (filepath: string) => {
        const norm = normalizeVaultPath(filepath).replace(/^\/+/, "");
        if (!norm || this.#blk(norm)) return false;
        return Boolean(this.#app.vault.getAbstractFileByPath(norm));
      },
      find_tfile: (filename: string): TFile | null => {
        const clean = normalizeVaultPath(filename)
          .replace(/^\[\[|\]\]$/g, "")
          .split("|")[0]
          .trim();
        if (!clean || this.#blk(clean)) return null;
        const direct = this.#app.vault.getAbstractFileByPath(/\.md$/i.test(clean) ? clean : `${clean}.md`);
        if (direct && "extension" in direct && !this.#blk(direct.path)) return direct as TFile;
        const dest = this.#app.metadataCache?.getFirstLinkpathDest?.(clean, targetPath);
        if (dest && !this.#blk(dest.path)) return dest;
        for (const tpl of this.listTemplateFiles(ctx.templatesFolder)) {
          if (tpl.basename.toLowerCase() === clean.replace(/\.md$/i, "").toLowerCase()) return tpl;
        }
        return null;
      },
      include: async (includeLink: string | TFile): Promise<string> => {
        if (depth >= 5) return "";
        const tf =
          typeof includeLink === "string"
            ? (tp.file as { find_tfile: (s: string) => TFile | null }).find_tfile(includeLink)
            : includeLink;
        if (!tf || this.#blk(tf.path)) return "";
        const subRaw = await this.#app.vault.cachedRead(tf);
        const subRes = await this.evaluateTemplate(subRaw, { ...ctx, includeDepth: depth + 1 });
        return subRes.content;
      },
    };

    tp.frontmatter = { ...(ctx.frontmatter ?? {}) };

    tp.system = {
      prompt: async (promptText: string, defaultValue = "", throwOnCancel = false, multiline = false) => {
        if (!ctx.ui) return defaultValue;
        const ans = await ctx.ui.prompt(promptText, defaultValue, multiline);
        if (ans === null) {
          if (throwOnCancel) throw new Error("Template prompt cancelled");
          return defaultValue;
        }
        return ans;
      },
      suggester: async <T>(
        textItems: readonly string[] | ((item: T) => string),
        items: readonly T[],
        throwOnCancel = false,
        placeholder = "",
        limit?: number,
      ) => {
        if (!Array.isArray(items) || items.length === 0) return null;
        if (!ctx.ui) return items[0];
        const labels =
          typeof textItems === "function" ? items.map((it) => String(textItems(it))) : textItems.map(String);
        const picked = await ctx.ui.suggester(labels, items, placeholder, limit);
        if (picked === null && throwOnCancel) {
          throw new Error("Template suggester cancelled");
        }
        return picked;
      },
      clipboard: async () => {
        try {
          return (await navigator.clipboard?.readText?.()) ?? "";
        } catch {
          return "";
        }
      },
    };

    tp.web = {
      daily_quote: async () => "> 保持专注，持续沉淀个人知识资产。",
      random_picture: async () => (tp.user as Record<string, () => Promise<string>>).getrandomImage(),
      request: async (url: string) => {
        if (ctx.ui?.requestText) return ctx.ui.requestText(url);
        const res = await fetch(url);
        return res.text();
      },
    };

    tp.hooks = {
      on_all_templates_executed: (cb: () => unknown) => {
        try {
          void cb();
        } catch {
          // Ignore hook error
        }
      },
    };

    tp.user = await this.#loadUserScripts(
      ctx.userScriptsFolder || "@templates/scripts",
      tp,
      ctx.ui,
      dateISO,
      now,
      ctx.bannerFolders,
    );

    let evaluated = rawTemplate;
    if (rawTemplate.includes("<%")) {
      try {
        const jsBody = compileTemplaterSourceToJs(rawTemplate);
        const runner = new AsyncFunction("tp", "app", "tR", jsBody);
        evaluated = await runner(tp, this.#app, "");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn("[XPKM TemplateEngine] Script execution error:", err);
        this.#ntf?.(`⚠️ 模板脚本执行提示：${msg}`);
      }
    }

    // Normalize legacy comma-separated `cssclass: a,b` & expand standard Obsidian `{{date:...}}` / `{{time:...}}` tokens
    const normalizedCss = evaluated.replace(
      /^cssclass:\s*([A-Za-z0-9_-]+(?:\s*,\s*[A-Za-z0-9_-]+)+)\s*$/gm,
      (_all, rawCls: string) =>
        `cssclasses: [${rawCls
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean)
          .join(", ")}]`,
    );
    const finalExpanded = renderDiaryTemplateVariables(normalizedCss, dateISO, now, ctx.trackLabel ?? "");
    return extractCursorTokenPosition(finalExpanded);
  }
}
