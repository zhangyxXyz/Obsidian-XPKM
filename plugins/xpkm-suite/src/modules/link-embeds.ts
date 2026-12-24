import { StateEffect, StateField, RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { editorInfoField, editorLivePreviewField, requestUrl } from "obsidian";
import type { XpkmSuiteHost } from "../context.ts";
import type { XpkmModule } from "../types.ts";
import { parseMediaDimensionToken, type MediaAlignMode } from "../utils/module-logic.ts";
import { div, el, halt, on, qsa, span } from "../utils/ui.ts";

export interface ParsedEmbedDirective {
  cleanLabel: string;
  embed: boolean;
  noEmbed: boolean;
  align: MediaAlignMode | null;
  widthCss: string | null;
  heightCss: string | null;
  hadModifier: boolean;
}

export interface LinkPreviewMeta {
  title: string;
  description: string;
  images: string[];
  domain: string;
  biliAid?: number;
  biliCid?: number;
  biliBvid?: string;
}

const META_CACHE = new Map<string, Promise<LinkPreviewMeta | null>>();
const IMG_DATA_CACHE = new Map<string, Promise<string | null>>();

export type SiteBrandKey =
  | "github"
  | "bilibili"
  | "youtube"
  | "twitter"
  | "baidu"
  | "zhihu"
  | "obsidian"
  | "python"
  | "sqlite"
  | "wikipedia"
  | "google"
  | "mdn"
  | "web"
  | "internal";

const BRAND_SVGS: Record<SiteBrandKey, string> = {
  github: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="11" fill="#161B22" stroke="#30363D"/><path fill="#9EDCF2" d="M12 3.8a8.2 8.2 0 0 0-2.6 15.98c.41.07.56-.18.56-.4v-1.5c-2.28.5-2.76-.97-2.76-.97-.37-.95-.91-1.2-.91-1.2-.75-.5.06-.5.06-.5.82.06 1.26.85 1.26.85.73 1.25 1.92.89 2.39.68.07-.53.29-.89.52-1.1-1.82-.2-3.74-.91-3.74-4.05 0-.9.32-1.63.84-2.2-.08-.21-.37-1.05.08-2.18 0 0 .69-.22 2.26.84a7.8 7.8 0 0 1 4.12 0c1.57-1.06 2.26-.84 2.26-.84.45 1.13.16 1.97.08 2.18.52.57.84 1.3.84 2.2 0 3.15-1.92 3.84-3.75 4.04.3.26.56.76.56 1.54v2.27c0 .22.15.48.57.4A8.2 8.2 0 0 0 12 3.8Z"/></svg>`,
  bilibili: `<svg viewBox="0 0 24 24" fill="none"><path fill="#FB7299" d="M18.22 3.09a1.25 1.25 0 0 1 0 1.77L17.08 6h1.17A3.75 3.75 0 0 1 22 9.75v7.5A3.75 3.75 0 0 1 18.25 21H5.75A3.75 3.75 0 0 1 2 17.25v-7.5A3.75 3.75 0 0 1 5.75 6h1.17L5.78 4.86a1.25 1.25 0 1 1 1.76-1.77l2.65 2.65c.08.08.15.17.2.26h3.22c.05-.09.12-.18.2-.26l2.65-2.65a1.25 1.25 0 0 1 1.76 0Zm.03 5.41H5.75c-.69 0-1.25.56-1.25 1.25v7.5c0 .69.56 1.25 1.25 1.25h12.5c.69 0 1.25-.56 1.25-1.25v-7.5c0-.69-.56-1.25-1.25-1.25Zm-10 2.5c.69 0 1.25.56 1.25 1.25v1.25a1.25 1.25 0 1 1-2.5 0v-1.25c0-.69.56-1.25 1.25-1.25Zm7.5 0c.69 0 1.25.56 1.25 1.25v1.25a1.25 1.25 0 1 1-2.5 0v-1.25c0-.69.56-1.25 1.25-1.25Z"/></svg>`,
  youtube: `<svg viewBox="0 0 24 24" fill="none"><rect x="1.5" y="4.2" width="21" height="15.6" rx="4.2" fill="#E11D48"/><path d="M10 8.65v6.7L15.8 12 10 8.65Z" fill="#FFF"/></svg>`,
  twitter: `<svg viewBox="0 0 24 24" fill="none"><rect x="2" y="2" width="20" height="20" rx="5" fill="#1D9BF0"/><path fill="#FFF" d="M18.3 7.9c-.44.2-.92.33-1.42.39.51-.31.9-.79 1.09-1.37-.48.28-1.01.49-1.57.6a2.48 2.48 0 0 0-4.23 2.26A7.04 7.04 0 0 1 7.06 7.2a2.48 2.48 0 0 0 .77 3.31c-.4-.01-.79-.12-1.12-.31v.03c0 1.2.86 2.2 1.99 2.43-.36.1-.75.11-1.12.04.32.99 1.23 1.7 2.32 1.72A4.98 4.98 0 0 1 6.2 15.5c1.1.7 2.4 1.11 3.8 1.11 4.56 0 7.06-3.78 7.06-7.06l-.01-.32c.48-.35.9-.78 1.24-1.28Z"/></svg>`,
  baidu: `<svg viewBox="0 0 24 24" fill="none"><circle cx="7.2" cy="7.5" r="2.1" fill="#2979FF"/><circle cx="11.6" cy="5.5" r="2.1" fill="#2979FF"/><circle cx="16.2" cy="6.8" r="2.1" fill="#2979FF"/><circle cx="18.2" cy="11.4" r="2" fill="#2979FF"/><path fill="#2979FF" d="M12.2 10.2c-2.6 0-4.3 2.1-5.5 3.9-1.2 1.8-.9 4.5 1.4 5.4 1.8.7 3.5.1 4.7 0 1.2.1 3 .8 4.6-.3 1.8-1.2 1.6-3.8.3-5.3-1.3-1.6-3-3.7-5.5-3.7Z"/></svg>`,
  zhihu: `<svg viewBox="0 0 24 24" fill="none"><rect x="2" y="2" width="20" height="20" rx="4.5" fill="#0084FF"/><path stroke="#FFF" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M6.3 7.5h5.2M8.9 7.5v8.8M6 11.8h5.8M8.9 12.6l2.4 2.7M6.3 17.2c1.4-1.1 2.3-2.5 2.6-4.4M13.8 8.2h4.4v7.4h-4.4z"/></svg>`,
  obsidian: `<svg viewBox="0 0 24 24" fill="none"><path fill="#6C4CE6" d="M6.4 11.3 9.7 19l4.8 1.7 2.7-12.8L14 3.3 8.6 6.4 6.4 11.3Z"/><path fill="#9E86FF" d="M9.1 9.6 14.5 20.7l.9-1.8 1.8-11-3.4-2.1-4.7 3.8Z"/></svg>`,
  python: `<svg viewBox="0 0 24 24" fill="none"><path fill="#3776AB" d="M11.9 2.5c-4.1 0-3.8 1.8-3.8 1.8v1.9h3.9v.6H6.5S3.8 6.5 3.8 10.6s2.3 3.9 2.3 3.9h1.4v-2s-.1-2.3 2.3-2.3h3.9s2.2 0 2.2-2.1V4.5s.3-2-4-2Zm-2.1 1.2a.75.75 0 1 1 0 1.5.75.75 0 0 1 0-1.5Z"/><path fill="#FFD43B" d="M12.1 21.5c4.1 0 3.8-1.8 3.8-1.8v-1.9H12v-.6h5.5s2.7.3 2.7-3.8-2.3-3.9-2.3-3.9h-1.4v2s.1 2.3-2.3 2.3h-3.9s-2.2 0-2.2 2.1v3.6s-.3 2 4 2Zm2.1-1.2a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5Z"/></svg>`,
  sqlite: `<svg viewBox="0 0 24 24" fill="none"><rect x="2.5" y="2.5" width="19" height="19" rx="4.5" fill="#0F4C81"/><ellipse cx="12" cy="7.5" rx="5.5" ry="2.2" stroke="#7CC4FA" stroke-width="1.6"/><path d="M6.5 7.5v4.5c0 1.2 2.5 2.2 5.5 2.2s5.5-1 5.5-2.2V7.5M6.5 12v4.5c0 1.2 2.5 2.2 5.5 2.2s5.5-1 5.5-2.2V12" stroke="#7CC4FA" stroke-width="1.6"/></svg>`,
  wikipedia: `<svg viewBox="0 0 24 24" fill="none"><rect x="2.5" y="2.5" width="19" height="19" rx="4" fill="#CFD8DC"/><path d="M5.6 8h2.6M10.4 8h3.2M15.8 8h2.6M6.8 8l3.1 8.4L12 11.6l2.1 4.8L17.2 8" stroke="#263238" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  google: `<svg viewBox="0 0 24 24" fill="none"><path fill="#EA4335" d="M5.3 9.8A7.1 7.1 0 0 1 12 4.9c1.7 0 3.2.6 4.4 1.6L19.9 3A12 12 0 0 0 1.2 6.7l4.1 3.1Z"/><path fill="#34A853" d="M16 18c-1.1.7-2.5 1.1-4 1.1a7.1 7.1 0 0 1-6.7-4.8l-4 3.1A12 12 0 0 0 19.8 21L16 18Z"/><path fill="#4A90E2" d="M19.8 21c2.2-2 3.6-5.1 3.6-9 0-.7-.1-1.5-.3-2.2H12v4.6h6.4c-.3 1.6-1.2 2.8-2.4 3.6l3.8 3Z"/><path fill="#FBBC05" d="M5.3 14.3a7.1 7.1 0 0 1 0-4.5L1.2 6.7a12 12 0 0 0 0 10.6l4.1-3Z"/></svg>`,
  mdn: `<svg viewBox="0 0 24 24" fill="none"><rect x="2" y="3" width="20" height="18" rx="4" fill="#1B2432" stroke="#5CA8F8"/><path d="M5.5 16V8l3.2 5.2L11.9 8v8M15.2 16l3.3-8" stroke="#7CC4FA" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  web: `<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9.2" stroke="#5CA8F8" stroke-width="1.7" fill="rgba(59,158,255,0.12)"/><ellipse cx="12" cy="12" rx="4.2" ry="9.2" stroke="#5CA8F8" stroke-width="1.5"/><path d="M3.2 12h17.6" stroke="#5CA8F8" stroke-width="1.5"/></svg>`,
  internal: `<svg viewBox="0 0 24 24" fill="none"><path d="M10.05 14C8.54 12.49 8.68 9.9 10.35 8.22l4.85-4.87c1.67-1.68 4.25-1.81 5.75-.3 1.51 1.51 1.37 4.1-.3 5.78l-2.42 2.43" stroke="#ED3B2F" stroke-width="1.9" stroke-linecap="round"/><path opacity=".64" d="M13.95 10c1.51 1.51 1.37 4.1-.3 5.78l-4.85 4.87c-1.67 1.68-4.25 1.81-5.75.3-1.51-1.51-1.37-4.1.3-5.78l2.42-2.43" stroke="#ED3B2F" stroke-width="1.9" stroke-linecap="round"/></svg>`,
};

export function detectSiteBrand(rawUrl: string): SiteBrandKey {
  if (!/^https?:\/\//i.test(rawUrl)) return "internal";
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    if (h.includes("github.")) return "github";
    if (h.includes("bilibili.com") || h.includes("b23.tv")) return "bilibili";
    if (h.includes("youtu.be") || h.includes("youtube.")) return "youtube";
    if (h === "x.com" || h.endsWith(".x.com") || h.includes("twitter.")) return "twitter";
    if (h.includes("baidu.com")) return "baidu";
    if (h.includes("zhihu.com")) return "zhihu";
    if (h.includes("obsidian.md")) return "obsidian";
    if (h.includes("python.org")) return "python";
    if (h.includes("sqlite.org")) return "sqlite";
    if (h.includes("wikipedia.org")) return "wikipedia";
    if (h.includes("google.")) return "google";
    if (h.includes("mozilla.org")) return "mdn";
    return "web";
  } catch {
    return "web";
  }
}

export function getSiteBrandSvg(rawUrl: string): string {
  return BRAND_SVGS[detectSiteBrand(rawUrl)];
}

export function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      !h ||
      h === "localhost" ||
      h.endsWith(".local") ||
      h.endsWith(".internal") ||
      h.endsWith(".lan") ||
      h === "::1" ||
      /^127\./.test(h) ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(?:1[6-9]|2\d|3[01])\./.test(h) ||
      /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
      /^0\./.test(h)
    ) {
      return false;
    }
    return h.includes(".");
  } catch {
    return false;
  }
}

export function parseLinkEmbedDirective(rawLabel: string): ParsedEmbedDirective {
  if (!rawLabel.includes("|")) {
    return {
      cleanLabel: rawLabel,
      embed: false,
      noEmbed: false,
      align: null,
      widthCss: null,
      heightCss: null,
      hadModifier: false,
    };
  }
  const parts = rawLabel.split("|");
  const kept: string[] = [];
  let embed = false;
  let noEmbed = false;
  let align: MediaAlignMode | null = null;
  let widthCss: string | null = null;
  let heightCss: string | null = null;
  let hadModifier = false;

  parts.forEach((seg, idx) => {
    const norm = seg.replace(/[*_~`]+/g, "").trim().toLowerCase();
    if (idx > 0 && norm === "embed") {
      embed = true;
      hadModifier = true;
    } else if (idx > 0 && (norm === "noembed" || norm === "no-embed")) {
      noEmbed = true;
      hadModifier = true;
    } else if (idx > 0 && (norm === "center" || norm === "middle")) {
      align = "center";
      hadModifier = true;
    } else if (idx > 0 && norm === "left") {
      align = "left";
      hadModifier = true;
    } else if (idx > 0 && norm === "right") {
      align = "right";
      hadModifier = true;
    } else if (idx > 0 && (norm === "inll" || norm === "float-left")) {
      align = "float-left";
      hadModifier = true;
    } else if (idx > 0 && (norm === "inlr" || norm === "float-right")) {
      align = "float-right";
      hadModifier = true;
    } else if (idx > 0 && parseMediaDimensionToken(norm)) {
      const dim = parseMediaDimensionToken(norm)!;
      widthCss = dim.widthCss;
      if (dim.heightCss) heightCss = dim.heightCss;
      hadModifier = true;
    } else if (idx === parts.length - 1 && norm === "") {
      hadModifier = true;
    } else {
      kept.push(seg);
    }
  });

  const cleanLabel = kept.join("|").trim();
  return {
    cleanLabel,
    embed: embed && !noEmbed,
    noEmbed,
    align,
    widthCss,
    heightCss,
    hadModifier,
  };
}

export function parseMediaTimestampSeconds(rawUrl: string): number {
  try {
    const u = new URL(rawUrl);
    const raw =
      u.searchParams.get("t") ||
      u.searchParams.get("start") ||
      (u.hash.match(/(?:^|[#?&])t=([^&]+)/i)?.[1] ?? "");
    if (!raw) return 0;
    if (/^\d+$/.test(raw)) return Math.max(0, Number(raw));
    let total = 0;
    const h = raw.match(/(\d+)h/i);
    const m = raw.match(/(\d+)m/i);
    const s = raw.match(/(\d+)s/i);
    if (h) total += Number(h[1]) * 3600;
    if (m) total += Number(m[1]) * 60;
    if (s) total += Number(s[1]);
    return total;
  } catch {
    return 0;
  }
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase().replace(/^www\./, "");
    let id = "";
    if (h === "youtu.be") {
      id = u.pathname.split("/").filter(Boolean)[0] ?? "";
    } else if (h === "youtube.com" || h === "m.youtube.com" || h === "youtube-nocookie.com") {
      if (u.pathname === "/watch") id = u.searchParams.get("v") ?? "";
      else {
        const m = u.pathname.match(/^\/(?:embed|shorts|v|live)\/([A-Za-z0-9_-]{6,15})/);
        if (m) id = m[1];
      }
    }
    return /^[A-Za-z0-9_-]{6,15}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function extractVimeoVideoId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase().replace(/^www\./, "");
    if (h !== "vimeo.com" && h !== "player.vimeo.com") return null;
    const m = u.pathname.match(/\/(?:video\/)?(\d{6,12})(?:\/|$)/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

export function extractDirectMediaStreamKind(rawUrl: string): "video" | "audio" | null {
  try {
    const u = new URL(rawUrl);
    const p = u.pathname.toLowerCase();
    if (/\.(?:mp4|webm|ogv|mov)$/.test(p)) return "video";
    if (/\.(?:mp3|m4a|wav|ogg|flac|aac|opus)$/.test(p)) return "audio";
    return null;
  } catch {
    return null;
  }
}

export function extractBilibiliVideoRef(
  rawUrl: string,
): { bvid?: string; aid?: string; page?: number; startSec?: number } | null {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    if (!h.endsWith("bilibili.com")) return null;
    const pRaw = Number(u.searchParams.get("p") || "1");
    const page = Number.isFinite(pRaw) && pRaw >= 1 ? Math.floor(pRaw) : 1;
    const startSec = parseMediaTimestampSeconds(rawUrl);
    const bv = u.pathname.match(/\/video\/(BV[0-9A-Za-z]{8,14})/i);
    if (bv) return { bvid: bv[1], page, startSec };
    const av = u.pathname.match(/\/video\/av(\d+)/i);
    if (av) return { aid: av[1], page, startSec };
    return null;
  } catch {
    return null;
  }
}

export function isRichMediaEmbedUrl(rawUrl: string): boolean {
  return Boolean(
    extractBilibiliVideoRef(rawUrl) ||
      extractYouTubeVideoId(rawUrl) ||
      extractVimeoVideoId(rawUrl) ||
      extractDirectMediaStreamKind(rawUrl),
  );
}

function extractTwitterStatusUrl(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase().replace(/^www\./, "");
    if ((h === "twitter.com" || h === "x.com") && /\/[^/]+\/status\/\d+/.test(u.pathname)) {
      return `https://twitter.com${u.pathname}`;
    }
    return null;
  } catch {
    return null;
  }
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/\s+/g, " ")
    .trim();
}

function extractFirstParagraphSummary(html: string): string {
  const cleaned = html
    .slice(0, 120000)
    .replace(/<(?:script|style|nav|header|footer|aside|noscript|svg)[\s\S]*?<\/(?:script|style|nav|header|footer|aside|noscript|svg)>/gi, " ");
  const pRe = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let m: RegExpExecArray | null;
  while ((m = pRe.exec(cleaned)) !== null) {
    const plain = decodeHtmlEntities(m[1].replace(/<[^>]+>/g, " "));
    if (plain.length >= 26) {
      return plain.slice(0, 220);
    }
  }
  return "";
}

export function parseHtmlOpenGraphMeta(html: string, pageUrl: string): LinkPreviewMeta {
  let domain = "";
  try {
    domain = new URL(pageUrl).hostname.replace(/^www\./i, "");
  } catch {
    domain = pageUrl;
  }

  const headSlice = html.slice(0, 220000);
  const findMeta = (keys: readonly string[]): string => {
    for (const key of keys) {
      const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const r1 = new RegExp(
        `<meta\\b[^>]*?(?:property|name|itemprop)\\s*=\\s*["']${esc}["'][^>]*?content\\s*=\\s*["']([^"']+)["']`,
        "i",
      );
      const m1 = headSlice.match(r1);
      if (m1?.[1]) return decodeHtmlEntities(m1[1]);
      const r2 = new RegExp(
        `<meta\\b[^>]*?content\\s*=\\s*["']([^"']+)["'][^>]*?(?:property|name|itemprop)\\s*=\\s*["']${esc}["']`,
        "i",
      );
      const m2 = headSlice.match(r2);
      if (m2?.[1]) return decodeHtmlEntities(m2[1]);
    }
    return "";
  };

  let title = findMeta(["og:title", "twitter:title"]);
  if (!title) {
    const tm = headSlice.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (tm?.[1]) title = decodeHtmlEntities(tm[1]);
  }

  let description = findMeta(["og:description", "twitter:description", "description"]);
  if (!description) {
    description = extractFirstParagraphSummary(html);
  }

  const rawCandidates: string[] = [];
  const pushUrl = (u: string) => {
    if (!u) return;
    try {
      const resolved = new URL(u, pageUrl).href;
      if (isSafePublicHttpUrl(resolved) && !rawCandidates.includes(resolved)) {
        rawCandidates.push(resolved);
      }
    } catch {
      // Ignore malformed candidate
    }
  };

  // For GitHub user/repo pages, add the fast owner square avatar (`github.com/<owner>.png?size=160`, matching 711d0dec.jpg!)
  // plus og:image so even when repository-images.githubusercontent.com is slow/unreachable, the GitHub owner avatar loads reliably!
  let ghOwnerAvatar = "";
  try {
    const u = new URL(pageUrl);
    if (u.hostname.toLowerCase().replace(/^www\./, "") === "github.com") {
      const segs = u.pathname.split("/").filter(Boolean);
      if (segs.length >= 1 && !["orgs", "topics", "trending", "explore", "features", "marketplace", "settings", "search"].includes(segs[0].toLowerCase())) {
        ghOwnerAvatar = `https://github.com/${encodeURIComponent(segs[0])}.png?size=160`;
      }
    }
  } catch {
    // Ignore
  }

  const ogImg = findMeta(["og:image", "twitter:image", "twitter:image:src"]);
  if (ghOwnerAvatar) pushUrl(ghOwnerAvatar);
  if (ogImg) pushUrl(ogImg);

  // Extract all <link rel="...icon..." href="..."> tags regardless of attribute order
  const linkRe = /<link\b([^>]+)>/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(headSlice)) !== null) {
    const attrs = lm[1];
    const relM = attrs.match(/\brel\s*=\s*["']([^"']+)["']/i);
    const hrefM = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (relM?.[1] && hrefM?.[1] && /\b(?:apple-touch-icon|icon|fluid-icon|mask-icon)\b/i.test(relM[1])) {
      pushUrl(decodeHtmlEntities(hrefM[1]));
    }
  }

  if (isSafePublicHttpUrl(pageUrl)) {
    try {
      pushUrl(`${new URL(pageUrl).origin}/favicon.ico`);
    } catch {
      // Ignore
    }
  }

  return {
    title: title || domain,
    description,
    images: rawCandidates,
    domain,
  };
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function fetchImageDataUri(imgUrl: string): Promise<string | null> {
  if (!isSafePublicHttpUrl(imgUrl)) return Promise.resolve(null);
  if (IMG_DATA_CACHE.has(imgUrl)) return IMG_DATA_CACHE.get(imgUrl)!;

  const isBiliCdn = /hdslb\.com|bilibili\.com/i.test(imgUrl);
  const job = (async (): Promise<string | null> => {
    try {
      const headers: Record<string, string> = {
        Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
      };
      if (isBiliCdn) {
        headers.Referer = "https://www.bilibili.com/";
      }
      const res = await requestUrl({ url: imgUrl, headers });
      if (
        res.status < 200 ||
        res.status >= 300 ||
        !res.arrayBuffer ||
        res.arrayBuffer.byteLength < 32 ||
        res.arrayBuffer.byteLength > 6_500_000
      ) {
        IMG_DATA_CACHE.delete(imgUrl);
        return null;
      }
      const rawCt = String(res.headers?.["content-type"] ?? res.headers?.["Content-Type"] ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();
      let mime = rawCt;
      if (!mime || !mime.startsWith("image/")) {
        const low = imgUrl.toLowerCase().split("?")[0];
        if (low.endsWith(".svg")) mime = "image/svg+xml";
        else if (low.endsWith(".png")) mime = "image/png";
        else if (low.endsWith(".jpg") || low.endsWith(".jpeg")) mime = "image/jpeg";
        else if (low.endsWith(".webp")) mime = "image/webp";
        else if (low.endsWith(".gif")) mime = "image/gif";
        else if (low.endsWith(".ico")) mime = "image/x-icon";
        else {
          IMG_DATA_CACHE.delete(imgUrl);
          return null;
        }
      }
      return `data:${mime};base64,${arrayBufferToBase64(res.arrayBuffer)}`;
    } catch {
      IMG_DATA_CACHE.delete(imgUrl);
      return null;
    }
  })();

  IMG_DATA_CACHE.set(imgUrl, job);
  return job;
}

async function resolveFirstWorkingImage(
  candidates: readonly string[],
): Promise<{ dataUri: string; isFavicon: boolean } | null> {
  for (const url of candidates) {
    const dataUri = await fetchImageDataUri(url);
    if (dataUri) {
      const isFavicon =
        /favicon|\.(?:ico|svg)(?:$|\?)|\/_static\/py\.svg|fluidicon|pinned-octocat/i.test(url);
      return { dataUri, isFavicon };
    }
  }
  return null;
}

function fetchGenericPreview(url: string, useCache: boolean): Promise<LinkPreviewMeta | null> {
  if (!isSafePublicHttpUrl(url)) return Promise.resolve(null);
  if (useCache && META_CACHE.has(url)) return META_CACHE.get(url)!;

  const job = (async (): Promise<LinkPreviewMeta | null> => {
    try {
      const bili = extractBilibiliVideoRef(url);
      if (bili) {
        const q = bili.bvid ? `bvid=${encodeURIComponent(bili.bvid)}` : `aid=${encodeURIComponent(bili.aid ?? "")}`;
        const apiRes = await requestUrl({
          url: `https://api.bilibili.com/x/web-interface/view?${q}`,
          headers: { Accept: "application/json" },
        });
        const data = (
          apiRes.json as {
            data?: {
              aid?: number;
              bvid?: string;
              cid?: number;
              pages?: { page?: number; cid?: number }[];
              title?: string;
              desc?: string;
              pic?: string;
              owner?: { name?: string };
            };
          }
        )?.data;
        if (data?.title) {
          const pic = typeof data.pic === "string" ? data.pic.replace(/^http:\/\//i, "https://") : "";
          const targetPage = bili.page ?? 1;
          const matchedPageCid = data.pages?.find((p) => p.page === targetPage)?.cid;
          return {
            title: data.title,
            description: [data.owner?.name ? `UP: ${data.owner.name}` : "", data.desc ?? ""].filter(Boolean).join(" · "),
            images: isSafePublicHttpUrl(pic) ? [pic] : [],
            domain: "bilibili.com",
            biliAid: data.aid,
            biliBvid: data.bvid ?? bili.bvid,
            biliCid: matchedPageCid ?? data.cid,
          };
        }
      }

      const tweetUrl = extractTwitterStatusUrl(url);
      if (tweetUrl) {
        const twRes = await requestUrl({
          url: `https://publish.twitter.com/oembed?url=${encodeURIComponent(tweetUrl)}&omit_script=true&dnt=true`,
          headers: { Accept: "application/json" },
        });
        const tj = twRes.json as { author_name?: string; html?: string } | undefined;
        if (tj?.html) {
          const plain = decodeHtmlEntities(tj.html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " "));
          return {
            title: tj.author_name ? `${tj.author_name} (@X / Twitter)` : "X / Twitter",
            description: plain,
            images: [],
            domain: "x.com",
          };
        }
      }

      const res = await requestUrl({
        url,
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        },
      });
      return parseHtmlOpenGraphMeta(res.text ?? "", url);
    } catch {
      if (useCache) META_CACHE.delete(url);
      return null;
    }
  })();

  if (useCache) META_CACHE.set(url, job);
  return job;
}

function buildEmbedCardElement(
  url: string,
  fallbackTitle: string,
  opts: {
    align?: MediaAlignMode | null;
    widthCss?: string | null;
    useCache: boolean;
    onEditSource?: () => void;
  },
): HTMLElement {
  const alignCls =
    opts.align === "center"
      ? "is-align-center"
      : opts.align === "right" || opts.align === "float-right"
        ? "is-align-right"
        : "is-align-left";
  const track = createDiv({
    cls: `xpkm-suite xpkm-embed-track ${alignCls}`,
  });
  const wrap = div(track, "xpkm-embed-container");
  if (opts.widthCss) {
    wrap.style.setProperty("width", opts.widthCss, "important");
    wrap.style.setProperty("max-width", "100%", "important");
  }

  const mountEditBtn = (stage: HTMLElement) => {
    if (!opts.onEditSource) return;
    const editBtn = el(stage, "button", "xpkm-video-edit-btn", "</>", {
      type: "button",
      "aria-label": "编辑此行 Markdown 源码",
    });
    on(editBtn, "click", (ev: Event) => {
      halt(ev, true);
      opts.onEditSource?.();
    });
  };

  const mountPosterImage = (posterImg: HTMLImageElement, stage: HTMLElement, rawImgUrl: string) => {
    posterImg.setAttr("referrerpolicy", "no-referrer");
    on(posterImg, "error", () => {
      posterImg.addClass("is-hidden");
    });
    void fetchImageDataUri(rawImgUrl).then((d) => {
      if (stage.hasClass("is-playing") || posterImg.parentElement !== stage) return;
      if (d) {
        posterImg.src = d;
        posterImg.removeClass("is-hidden");
      } else if (isSafePublicHttpUrl(rawImgUrl)) {
        posterImg.src = rawImgUrl;
        posterImg.removeClass("is-hidden");
      }
    });
  };

  const ytId = extractYouTubeVideoId(url);
  if (ytId) {
    const startSec = parseMediaTimestampSeconds(url);
    wrap.addClass("is-video", "is-youtube");
    const stage = div(wrap, "xpkm-video-stage");
    const posterImg = el(stage, "img", "xpkm-video-poster is-hidden", undefined, { alt: "" });
    mountPosterImage(posterImg, stage, `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`);
    const overlay = div(stage, "xpkm-video-overlay");
    if (fallbackTitle && fallbackTitle !== url) {
      div(overlay, "xpkm-video-caption", fallbackTitle);
    }
    span(overlay, "xpkm-video-badge is-yt", startSec > 0 ? `YouTube · ${startSec}s` : "YouTube");
    mountEditBtn(stage);
    const playBtn = el(stage, "button", "xpkm-video-play", undefined, {
      type: "button",
      "aria-label": "播放 YouTube 视频",
    });
    span(playBtn, "xpkm-video-play-tri");

    const activate = (ev: Event) => {
      halt(ev, true);
      stage.empty();
      stage.addClass("is-playing");
      const startParam = startSec > 0 ? `&start=${startSec}` : "";
      el(stage, "iframe", "xpkm-video-iframe", undefined, {
        src: `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&rel=0${startParam}`,
        allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture",
        allowfullscreen: "true",
        referrerpolicy: "strict-origin-when-cross-origin",
      });
    };
    on(stage, "click", activate);
    return track;
  }

  const vimeoId = extractVimeoVideoId(url);
  if (vimeoId) {
    wrap.addClass("is-video", "is-vimeo");
    const stage = div(wrap, "xpkm-video-stage");
    const overlay = div(stage, "xpkm-video-overlay");
    div(overlay, "xpkm-video-caption", fallbackTitle || `Vimeo #${vimeoId}`);
    span(overlay, "xpkm-video-badge", "Vimeo");
    mountEditBtn(stage);
    const playBtn = el(stage, "button", "xpkm-video-play", undefined, {
      type: "button",
      "aria-label": "播放 Vimeo 视频",
    });
    span(playBtn, "xpkm-video-play-tri");
    on(stage, "click", (ev: Event) => {
      halt(ev, true);
      stage.empty();
      stage.addClass("is-playing");
      el(stage, "iframe", "xpkm-video-iframe", undefined, {
        src: `https://player.vimeo.com/video/${vimeoId}?autoplay=1`,
        allow: "autoplay; fullscreen; picture-in-picture",
        allowfullscreen: "true",
      });
    });
    return track;
  }

  const bili = extractBilibiliVideoRef(url);
  if (bili) {
    wrap.addClass("is-video", "is-bilibili");
    const stage = div(wrap, "xpkm-video-stage");
    const posterImg = el(stage, "img", "xpkm-video-poster is-hidden", undefined, { alt: "" });
    const overlay = div(stage, "xpkm-video-overlay");
    const capEl = div(overlay, "xpkm-video-caption", fallbackTitle || (bili.bvid ?? `av${bili.aid}`));
    const pSuffix = bili.page && bili.page > 1 ? ` · P${bili.page}` : "";
    span(overlay, "xpkm-video-badge", `Bilibili${pSuffix}`);
    mountEditBtn(stage);
    const playBtn = el(stage, "button", "xpkm-video-play is-bili", undefined, {
      type: "button",
      "aria-label": "播放 Bilibili 视频",
    });
    span(playBtn, "xpkm-video-play-tri");

    let resolvedAid: number | undefined = bili.aid ? Number(bili.aid) : undefined;
    let resolvedBvid: string | undefined = bili.bvid;
    let resolvedCid: number | undefined;

    const metaPromise = fetchGenericPreview(url, opts.useCache);
    void metaPromise.then((meta) => {
      if (!meta) return;
      if (meta.biliAid) resolvedAid = meta.biliAid;
      if (meta.biliBvid) resolvedBvid = meta.biliBvid;
      if (meta.biliCid) resolvedCid = meta.biliCid;
      if (!stage.hasClass("is-playing") && meta.title) {
        capEl.setText(meta.title);
      }
      if (meta.images.length > 0 && !stage.hasClass("is-playing")) {
        mountPosterImage(posterImg, stage, meta.images[0]);
      }
    });

    on(stage, "click", async (ev: Event) => {
      halt(ev, true);
      if (!resolvedCid) {
        const m = await metaPromise;
        if (m) {
          resolvedAid = m.biliAid ?? resolvedAid;
          resolvedBvid = m.biliBvid ?? resolvedBvid;
          resolvedCid = m.biliCid ?? resolvedCid;
        }
      }
      if (!stage.isConnected) return;
      stage.empty();
      stage.addClass("is-playing");
      const params: string[] = ["isOutside=true"];
      if (resolvedAid) params.push(`aid=${encodeURIComponent(String(resolvedAid))}`);
      if (resolvedBvid) params.push(`bvid=${encodeURIComponent(resolvedBvid)}`);
      if (resolvedCid) params.push(`cid=${encodeURIComponent(String(resolvedCid))}`);
      params.push(`p=${bili.page && bili.page >= 1 ? bili.page : 1}`);
      if (bili.startSec && bili.startSec > 0) params.push(`t=${bili.startSec}`);
      params.push("high_quality=1", "danmaku=0", "autoplay=1");

      // Preserve player.bilibili.com Referer inside iframe so bilivideo.com CDN streams never return 403!
      el(stage, "iframe", "xpkm-video-iframe", undefined, {
        src: `https://player.bilibili.com/player.html?${params.join("&")}`,
        allow: "autoplay; fullscreen; picture-in-picture",
        allowfullscreen: "true",
        referrerpolicy: "strict-origin-when-cross-origin",
      });
    });
    return track;
  }

  const streamKind = extractDirectMediaStreamKind(url);
  if (streamKind === "video") {
    wrap.addClass("is-video", "is-direct-video");
    const vid = el(wrap, "video", "xpkm-direct-video", undefined, {
      src: url,
      controls: "true",
      preload: "metadata",
      playsinline: "true",
    });
    const tSec = parseMediaTimestampSeconds(url);
    if (tSec > 0) {
      on(vid, "loadedmetadata", () => {
        try {
          vid.currentTime = tSec;
        } catch {
          // Ignore
        }
      });
    }
    return track;
  }
  if (streamKind === "audio") {
    wrap.addClass("is-audio", "is-direct-audio");
    if (fallbackTitle && fallbackTitle !== url) {
      div(wrap, "xpkm-audio-caption", `🎵 ${fallbackTitle}`);
    }
    el(wrap, "audio", "xpkm-direct-audio", undefined, {
      src: url,
      controls: "true",
      preload: "metadata",
    });
    return track;
  }

  // Generic Webpage / GitHub / Docs / Twitter Preview Card — ALWAYS displays a crisp left icon or cover thumbnail!
  wrap.addClass("generic-preview");
  let hostLabel = url;
  try {
    hostLabel = new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    // Keep raw url
  }

  const card = el(wrap, "a", "xpkm-link-card preview", undefined, {
    href: url,
    target: "_blank",
    rel: "noopener noreferrer",
  });
  const thumbWrap = div(card, "xpkm-link-card-thumb image-container is-brand-fallback");
  const brandBox = div(thumbWrap, "xpkm-link-card-brand");
  brandBox.innerHTML = getSiteBrandSvg(url);

  const thumbImg = el(thumbWrap, "img", "xpkm-link-card-img is-hidden", undefined, {
    alt: "",
    loading: "lazy",
  });

  const body = div(card, "xpkm-link-card-body content");
  const titleEl = div(body, "xpkm-link-card-title title", fallbackTitle || hostLabel);
  const descEl = div(body, "xpkm-link-card-desc description", `正在加载 ${hostLabel} 摘要…`);
  div(body, "xpkm-link-card-host", hostLabel);

  void fetchGenericPreview(url, opts.useCache).then(async (meta) => {
    if (!meta) {
      descEl.setText(`${hostLabel} · 点击访问外部网页`);
      return;
    }
    if (meta.title) titleEl.setText(meta.title);
    descEl.setText(meta.description || `${meta.domain} · ${fallbackTitle || meta.title}`);

    if (meta.images.length > 0) {
      const resolved = await resolveFirstWorkingImage(meta.images);
      if (resolved && thumbImg.parentElement === thumbWrap) {
        thumbImg.src = resolved.dataUri;
        thumbImg.removeClass("is-hidden");
        brandBox.addClass("is-hidden");
        thumbWrap.removeClass("is-brand-fallback");
        if (resolved.isFavicon) {
          thumbWrap.addClass("is-favicon");
        }
      }
    }
  });

  return track;
}

export interface LineEmbedSpec {
  url: string;
  label: string;
  align: MediaAlignMode | null;
  widthCss: string | null;
  isBang: boolean;
  lineFrom: number;
}

export interface LineInlineLinkDecoSpec {
  iconPos: number;
  url: string;
  hideFrom: number | null;
  hideTo: number | null;
  align: MediaAlignMode | null;
}

export function scanMarkdownLineForLinksAndEmbeds(
  lineText: string,
  lineFrom: number,
  autoEmbed: boolean,
): {
  embeds: LineEmbedSpec[];
  inlineLinks: LineInlineLinkDecoSpec[];
  lineAlign: "left" | "center" | "right" | null;
  hideBangLine: boolean;
} {
  if ((!lineText.includes("](") && !lineText.includes("http")) || /^\s*(?:```|~~~)/.test(lineText)) {
    return { embeds: [], inlineLinks: [], lineAlign: null, hideBangLine: false };
  }
  const embeds: LineEmbedSpec[] = [];
  const inlineLinks: LineInlineLinkDecoSpec[] = [];
  let lineAlign: "left" | "center" | "right" | null = null;
  let hideBangLine = false;
  const trimmedLine = lineText.trim();
  const isStandaloneLine = !/^(?:[-*+]|\d+[.)]|>|#{1,6})\s/.test(trimmedLine);

  const re = /(!?)\[([^\]]*)\]\(([^)\s]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(lineText)) !== null) {
    const before = lineText.slice(0, m.index);
    if (((before.match(/`/g) ?? []).length & 1) === 1) continue;

    const isBang = m[1] === "!";
    const rawLabel = m[2];
    const url = m[3];

    if (!/^https?:\/\//i.test(url)) {
      // Standard Markdown internal / relative link [title](target.md): show crisp red 🔗 chain icon in Live Preview!
      if (
        !isBang &&
        rawLabel.length > 0 &&
        !url.startsWith("#") &&
        !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)
      ) {
        inlineLinks.push({
          iconPos: lineFrom + m.index + 1,
          url,
          hideFrom: null,
          hideTo: null,
          align: null,
        });
      }
      continue;
    }

    if (!isSafePublicHttpUrl(url)) continue;

    const dir = parseLinkEmbedDirective(rawLabel);

    if (isBang) {
      if (!dir.noEmbed && isRichMediaEmbedUrl(url)) {
        if (trimmedLine === m[0]) hideBangLine = true;
        embeds.push({
          url,
          label: dir.cleanLabel,
          align: dir.align,
          widthCss: dir.widthCss,
          isBang: true,
          lineFrom,
        });
      }
      continue;
    }

    if (isStandaloneLine && dir.align) {
      if (dir.align === "center") lineAlign = "center";
      else if (dir.align === "right" || dir.align === "float-right") lineAlign = "right";
      else if (dir.align === "left" || dir.align === "float-left") lineAlign = "left";
    }

    const labelStart = lineFrom + m.index + 1;
    const labelEnd = labelStart + rawLabel.length;
    let hideFrom: number | null = null;
    let hideTo: number | null = null;
    if (dir.hadModifier && dir.cleanLabel.length < rawLabel.length && rawLabel.startsWith(dir.cleanLabel)) {
      hideFrom = labelStart + dir.cleanLabel.length;
      hideTo = labelEnd;
    }
    inlineLinks.push({
      iconPos: labelStart,
      url,
      hideFrom,
      hideTo,
      align: dir.align,
    });

    if (!dir.noEmbed && (dir.embed || (autoEmbed && !dir.hadModifier))) {
      embeds.push({
        url,
        label: dir.cleanLabel,
        align: dir.align,
        widthCss: dir.widthCss,
        isBang: false,
        lineFrom,
      });
    }
  }
  return { embeds, inlineLinks, lineAlign, hideBangLine };
}

export function scanMarkdownLineForEmbeds(lineText: string, autoEmbed: boolean): LineEmbedSpec[] {
  return scanMarkdownLineForLinksAndEmbeds(lineText, 0, autoEmbed).embeds;
}

class InlineSiteIconWidget extends WidgetType {
  #brand: SiteBrandKey;

  constructor(url: string) {
    super();
    this.#brand = detectSiteBrand(url);
  }

  eq(other: InlineSiteIconWidget): boolean {
    return this.#brand === other.#brand;
  }

  toDOM(): HTMLElement {
    const s = document.createElement("span");
    s.className = `xpkm-ext-site-icon is-${this.#brand}`;
    s.setAttribute("aria-hidden", "true");
    s.innerHTML = BRAND_SVGS[this.#brand];
    return s;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class LiveEmbedBlockWidget extends WidgetType {
  #spec: LineEmbedSpec;
  #cache: boolean;

  constructor(spec: LineEmbedSpec, useCache: boolean) {
    super();
    this.#spec = spec;
    this.#cache = useCache;
  }

  eq(other: LiveEmbedBlockWidget): boolean {
    return (
      this.#spec.url === other.#spec.url &&
      this.#spec.label === other.#spec.label &&
      this.#spec.align === other.#spec.align &&
      this.#spec.widthCss === other.#spec.widthCss &&
      this.#spec.isBang === other.#spec.isBang &&
      this.#spec.lineFrom === other.#spec.lineFrom
    );
  }

  toDOM(view: EditorView): HTMLElement {
    return buildEmbedCardElement(this.#spec.url, this.#spec.label, {
      align: this.#spec.align,
      widthCss: this.#spec.widthCss,
      useCache: this.#cache,
      onEditSource: this.#spec.isBang
        ? () => {
            const pos = Math.min(this.#spec.lineFrom, view.state.doc.length);
            view.dispatch({ selection: { anchor: pos } });
            view.focus();
          }
        : undefined,
    });
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const liveEmbedRedrawEffect = StateEffect.define<number>();

function createLivePreviewEmbedField(host: XpkmSuiteHost): Extension {
  const build = (state: EditorView["state"]): DecorationSet => {
    if (!host.on("link-embeds") || host.fc()) {
      return Decoration.none;
    }
    if (!state.field(editorLivePreviewField, false)) {
      return Decoration.none;
    }
    const info = state.field(editorInfoField, false);
    const fp = info?.file?.path ?? host.app.workspace.getActiveFile?.()?.path ?? "";
    if (fp && host.blk(fp)) return Decoration.none;

    const doc = state.doc;
    if (doc.lines > 2500) return Decoration.none;

    const activeLines = new Set<number>();
    for (const r of state.selection.ranges) {
      const l0 = doc.lineAt(r.from).number;
      const l1 = doc.lineAt(r.to).number;
      for (let ln = l0; ln <= l1; ln++) activeLines.add(ln);
    }

    const entries: { from: number; to: number; order: number; deco: Decoration }[] = [];
    let inFence = false;
    for (let ln = 1; ln <= doc.lines; ln++) {
      const line = doc.line(ln);
      if (/^\s*(?:```|~~~)/.test(line.text)) {
        inFence = !inFence;
        continue;
      }
      if (inFence || (!line.text.includes("](") && !line.text.includes("http"))) continue;
      const isActive = activeLines.has(ln);
      const { embeds, inlineLinks, lineAlign, hideBangLine } = scanMarkdownLineForLinksAndEmbeds(
        line.text,
        line.from,
        host.s.autoEmbedExternalLinks,
      );

      if (lineAlign) {
        entries.push({
          from: line.from,
          to: line.from,
          order: 0,
          deco: Decoration.line({ attributes: { class: `xpkm-url-line-${lineAlign}` } }),
        });
      }
      if (!isActive && hideBangLine && host.s.embedInLivePreview) {
        entries.push({
          from: line.from,
          to: line.from,
          order: 0,
          deco: Decoration.line({ attributes: { class: "xpkm-hidden-media-bang-line" } }),
        });
      }

      if (!isActive) {
        for (const lk of inlineLinks) {
          entries.push({
            from: lk.iconPos,
            to: lk.iconPos,
            order: 1,
            deco: Decoration.widget({
              widget: new InlineSiteIconWidget(lk.url),
              side: -1,
            }),
          });
          if (lk.hideFrom !== null && lk.hideTo !== null && lk.hideTo > lk.hideFrom) {
            entries.push({
              from: lk.hideFrom,
              to: lk.hideTo,
              order: 2,
              deco: Decoration.replace({}),
            });
          }
        }
      }

      // Keep embed card / media player visible EVEN on active lines so editing |left / |center / |right / |75% previews live!
      if (host.s.embedInLivePreview) {
        for (const spec of embeds) {
          entries.push({
            from: line.to,
            to: line.to,
            order: 3,
            deco: Decoration.widget({
              widget: new LiveEmbedBlockWidget(spec, true),
              block: true,
              side: 1,
            }),
          });
        }
      }
    }

    entries.sort((a, b) => a.from - b.from || a.to - b.to || a.order - b.order);
    const builder = new RangeSetBuilder<Decoration>();
    for (const e of entries) {
      builder.add(e.from, e.to, e.deco);
    }
    return builder.finish();
  };

  return StateField.define<DecorationSet>({
    create: (s) => build(s),
    update: (prev, tr) =>
      tr.docChanged ||
      tr.selection ||
      tr.reconfigured ||
      tr.state.field(editorLivePreviewField, false) !== tr.startState.field(editorLivePreviewField, false) ||
      tr.effects.some((e) => e.is(liveEmbedRedrawEffect))
        ? build(tr.state)
        : prev,
    provide: (f) => EditorView.decorations.from(f),
  });
}

export class LinkEmbedsModule implements XpkmModule {
  readonly id = "link-embeds" as const;
  readonly name = "M11 · 网页预览卡片、外链站点图标与视频嵌入";
  readonly description = "支持外链品牌图标、[标题|embed](url) 网页摘要卡片与 Bilibili / YouTube / X 嵌入。";

  #h: XpkmSuiteHost;
  #on = false;
  #reg = false;
  #cmExts: Extension[] = [];
  #cl: (() => void)[] = [];

  constructor(host: XpkmSuiteHost) {
    this.#h = host;
  }

  #broadcastRedraw(): void {
    const stamp = Date.now();
    this.#h.app.workspace.iterateAllLeaves?.((leaf) => {
      const cm = (leaf.view as unknown as { editor?: { cm?: EditorView } })?.editor?.cm;
      if (cm) {
        try {
          cm.dispatch({ effects: liveEmbedRedrawEffect.of(stamp) });
        } catch {
          // Ignore if extension not yet attached
        }
      }
    });
  }

  #processPreviewRoot(elNode: HTMLElement, sourcePath: string): void {
    const host = this.#h;
    if (!this.#on || !host.on("link-embeds") || host.fc() || (sourcePath && host.blk(sourcePath))) {
      return;
    }

    // 1. Upgrade ![title](bilibili / youtube / vimeo / .mp4 / .mp3) broken <img> tags into media players
    for (const img of qsa<HTMLImageElement>(elNode, "img[src^='http']")) {
      if (img.closest("pre, code, .xpkm-embed-container, .xpkm-embed-track")) continue;
      const src = img.getAttribute("src") ?? "";
      if (!isSafePublicHttpUrl(src)) continue;
      if (!isRichMediaEmbedUrl(src)) continue;
      const dir = parseLinkEmbedDirective(img.getAttribute("alt") ?? "");
      if (dir.noEmbed) continue;

      const card = buildEmbedCardElement(src, dir.cleanLabel, {
        align: dir.align,
        widthCss: dir.widthCss,
        useCache: true,
      });
      img.replaceWith(card);
    }

    // 2. Process external links: prepend brand icon + clean |embed / |noembed / |center / |right modifiers + mount card
    for (const anchor of qsa<HTMLAnchorElement>(elNode, "a.external-link[href^='http'], a[href^='http']")) {
      if (
        anchor.classList.contains("xpkm-link-card") ||
        anchor.closest("pre, code, .xpkm-embed-container, .xpkm-embed-track") ||
        anchor.dataset.xpkmEmbedProcessed === "1"
      ) {
        continue;
      }
      anchor.dataset.xpkmEmbedProcessed = "1";
      const href = anchor.getAttribute("href") ?? "";
      if (!isSafePublicHttpUrl(href)) continue;

      const rawText = anchor.textContent ?? "";
      const dir = parseLinkEmbedDirective(rawText);
      if (dir.hadModifier) {
        anchor.textContent = dir.cleanLabel || href;
      }

      if (!anchor.querySelector(".xpkm-ext-site-icon")) {
        const ic = document.createElement("span");
        ic.className = `xpkm-ext-site-icon is-${detectSiteBrand(href)}`;
        ic.setAttribute("aria-hidden", "true");
        ic.innerHTML = getSiteBrandSvg(href);
        anchor.insertBefore(ic, anchor.firstChild);
      }

      if (dir.align) {
        const parentP = anchor.parentElement;
        if (parentP && parentP.tagName === "P") {
          const normA =
            dir.align === "center"
              ? "center"
              : dir.align === "right" || dir.align === "float-right"
                ? "right"
                : "left";
          parentP.addClass(`xpkm-url-line-${normA}`);
        }
      }

      if (dir.noEmbed) continue;

      const shouldEmbed = dir.embed || (host.s.autoEmbedExternalLinks && !dir.hadModifier);
      if (!shouldEmbed) continue;
      if (anchor.nextElementSibling?.classList.contains("xpkm-embed-track")) continue;

      const card = buildEmbedCardElement(href, dir.cleanLabel, {
        align: dir.align,
        widthCss: dir.widthCss,
        useCache: true,
      });
      anchor.insertAdjacentElement("afterend", card);
    }
  }

  #sweepOpenPreviews(): void {
    if (!this.#on || !this.#h.on("link-embeds") || this.#h.fc()) return;
    this.#h.app.workspace.iterateAllLeaves?.((leaf) => {
      const view = leaf.view as unknown as {
        getViewType?: () => string;
        getMode?: () => string;
        file?: { path?: string } | null;
        contentEl?: HTMLElement;
        containerEl?: HTMLElement;
      };
      if (view?.getViewType?.() !== "markdown") return;
      const fp = view.file?.path ?? "";
      if (fp && this.#h.blk(fp)) return;
      const root = view.contentEl ?? view.containerEl;
      const previewEl = root?.querySelector<HTMLElement>(".markdown-preview-view");
      if (previewEl) {
        this.#processPreviewRoot(previewEl, fp);
      }
    });
  }

  load(): void {
    const host = this.#h;
    this.#on = true;

    this.#cmExts.length = 0;
    this.#cmExts.push(createLivePreviewEmbedField(host));

    if (!this.#reg) {
      this.#reg = true;
      host.pl.registerEditorExtension(this.#cmExts);

      host.pl.registerMarkdownPostProcessor((elNode, ctx) => {
        this.#processPreviewRoot(elNode, ctx.sourcePath);
      });
    }

    const wsAny = host.app.workspace as unknown as {
      updateOptions?: () => void;
      updateExtensions?: () => void;
      onLayoutReady?: (cb: () => void) => void;
    };
    wsAny.updateExtensions?.();
    wsAny.updateOptions?.();

    let redrawRaf = 0;
    const followTimers = new Set<ReturnType<typeof setTimeout>>();
    const schedulePreviewFollowups = () => {
      for (const ms of [70, 240]) {
        const tm = setTimeout(() => {
          followTimers.delete(tm);
          if (this.#on) this.#sweepOpenPreviews();
        }, ms);
        followTimers.add(tm);
      }
    };
    const scheduleRedraw = () => {
      if (!this.#on || redrawRaf) return;
      redrawRaf = requestAnimationFrame(() => {
        redrawRaf = 0;
        if (this.#on) {
          this.#broadcastRedraw();
          this.#sweepOpenPreviews();
        }
      });
    };
    const redrawActiveOnly = () => {
      if (!this.#on) return;
      const activeLeaf = (host.app.workspace as unknown as { activeLeaf?: { view?: unknown } }).activeLeaf;
      const cm = (activeLeaf?.view as { editor?: { cm?: EditorView } } | undefined)?.editor?.cm;
      if (cm) {
        requestAnimationFrame(() => {
          if (!this.#on) return;
          try {
            cm.dispatch({ effects: liveEmbedRedrawEffect.of(Date.now()) });
          } catch {
            // Ignore if extension not yet attached
          }
        });
      }
      requestAnimationFrame(() => {
        if (this.#on) this.#sweepOpenPreviews();
      });
      schedulePreviewFollowups();
    };
    const refLayout = host.app.workspace.on("layout-change", () => {
      scheduleRedraw();
      schedulePreviewFollowups();
    });
    const refLeaf = host.app.workspace.on("active-leaf-change", redrawActiveOnly);
    const refOpen = host.app.workspace.on("file-open", redrawActiveOnly);
    const unsubCfg = host.cfg.onChange(() => scheduleRedraw());
    this.#cl.push(
      () => {
        if (redrawRaf) cancelAnimationFrame(redrawRaf);
        for (const tm of followTimers) clearTimeout(tm);
        followTimers.clear();
      },
      () => host.app.workspace.offref(refLayout),
      () => host.app.workspace.offref(refLeaf),
      () => host.app.workspace.offref(refOpen),
      unsubCfg,
    );
    this.#broadcastRedraw();
    this.#sweepOpenPreviews();
    scheduleRedraw();
    schedulePreviewFollowups();
    wsAny.onLayoutReady?.(() => {
      if (this.#on) {
        this.#sweepOpenPreviews();
        schedulePreviewFollowups();
      }
    });
  }

  unload(): void {
    this.#on = false;
    this.#cmExts.length = 0;
    const wsAny = this.#h.app.workspace as unknown as {
      updateOptions?: () => void;
      updateExtensions?: () => void;
    };
    wsAny.updateExtensions?.();
    wsAny.updateOptions?.();
    for (const fn of this.#cl.splice(0)) fn();
  }
}
