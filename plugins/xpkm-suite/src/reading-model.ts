export type Kind = "books" | "screen";
export const shelf = "study/reading/";
export const progress = { books: ["待阅读", "在读", "已读"], screen: ["待阅读", "在看", "已看"] };
type Fields = Record<string, unknown>;

function strings(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).filter((s) => typeof s === "string");
}

function tags(fm: Fields): string[] {
  return typeof fm.tags === "string" ? fm.tags.split(/[,\s]+/).filter(Boolean) : strings(fm.tags);
}

export function cardKind(path: string, fm: Fields): Kind | undefined {
  if (!/^study\/reading\/(?:(?:books|screen)\/)?[^/@][^/]*\.md$/i.test(path)) return;
  if (path.startsWith(shelf + "screen/") || tags(fm).includes("影视")) return "screen";
  if (path.startsWith(shelf + "books/") || fm.type === "reading" ||
      tags(fm).some((t) => ["图书", "book", "reading"].includes(t))) return "books";
}

// Keep status: current (the lifecycle of the note) independent from progress tags.
export function setProgress(fm: Fields, kind: Kind, state: string) {
  if (!progress[kind].includes(state)) throw Error("无效的阅读或观影状态");
  if (fm.tags != null && typeof fm.tags !== "string" &&
      !(Array.isArray(fm.tags) && fm.tags.every((t) => typeof t === "string"))) {
    throw Error("请先检查这张卡片的 tags");
  }
  fm.tags = [state, ...tags(fm).filter((t) => !progress[kind].includes(t.replace(/^#/, "")))];
}

export function isbn13(raw: unknown): string {
  const n = String(raw ?? "").replace(/[\s-]/g, "").toUpperCase();
  const ten = /^\d{9}[\dX]$/.test(n);
  if (!ten && !/^97[89]\d{10}$/.test(n)) return "";
  if (ten && (/^0+$/.test(n) || [...n].reduce((s, d, i) =>
    s + (d === "X" ? 10 : Number(d)) * (10 - i), 0) % 11)) return "";
  const base = ten ? "978" + n.slice(0, 9) : n.slice(0, 12);
  const check = [...base].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  const code = base + (10 - check % 10) % 10;
  return ten || code === n ? code : "";
}

export interface Source {
  kind: Kind;
  url: string;
  isbn: string;
}

// Never use the pasted string as a request URL. Drop share parameters and fragments.
export function identify(input: string): Source | undefined {
  const isbn = isbn13(input);
  if (isbn) return { kind: "books", isbn, url: "https://openlibrary.org/isbn/" + isbn };
  const m = /^https:\/\/(book|movie)\.douban\.com\/subject\/([1-9]\d{0,15})\/?(?:[?#].*)?$/i.exec(input.trim());
  if (!m) return;
  const host = m[1].toLowerCase();
  return { kind: host === "book" ? "books" : "screen", isbn: "",
    url: "https://" + host + ".douban.com/subject/" + m[2] + "/" };
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\x00-\x1f\x7f\s]+/g, " ").trim().slice(0, 240) : "";
}

function names(value: unknown): string {
  return clean((Array.isArray(value) ? value : [value]).map((v) => clean(v?.name ?? v)).filter(Boolean).join("、"));
}

// Parse only text. Avoid mounting remote markup or loading images from it.
function douban(body: string, kind: Kind) {
  const meta = new Map<string, string>();
  for (const [tag] of body.matchAll(/<meta\b[^>]*>/gi)) {
    const key = tag.match(/\s(?:name|property)\s*=\s*["']([^'"]+)["']/i)?.[1];
    const val = tag.match(/\scontent\s*=\s*(["'])(.*?)\1/i)?.[2];
    if (key && val) {
      const value = val.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
      const prefix = key === "book:author" || key === "video:director" ? meta.get(key) : "";
      meta.set(key, prefix ? prefix + "、" + value : value);
    }
  }
  let data: Fields = {};
  for (const [, code] of body.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const ld = JSON.parse(code);
      if (ld?.name) { data = ld; break; }
    } catch { /* Open Graph may still be available. */ }
  }
  const books = kind === "books";
  return {
    title: clean(meta.get("og:title") || data.name),
    creator: names(books ? data.author || meta.get("book:author") : data.director || meta.get("video:director")),
    isbn: books ? isbn13(data.isbn || meta.get("book:isbn")) : "",
  };
}

export async function lookup(input: string, get: (url: string) => Promise<string>) {
  const src = identify(input);
  if (!src) throw Error("请输入 ISBN 或豆瓣图书、影视条目链接");
  const body = await get(src.isbn ?
    "https://openlibrary.org/search.json?isbn=" + src.isbn + "&fields=title,author_name&limit=1" : src.url);
  if (!body || body.length > 2_000_000) throw Error("无可用数据");
  if (!src.isbn) return douban(body, src.kind);
  const info = JSON.parse(body)?.docs?.[0];
  return { title: clean(info?.title), creator: names(info?.author_name), isbn: src.isbn };
}

function slug(value: string) {
  const text = value.normalize("NFKC").toLowerCase().replace(/c\+\+/g, "cpp").replace(/c#/g, "csharp");
  const s = [...text.replace(/[^\p{L}\p{N}]+/gu, "-")].slice(0, 60)
    .join("").replace(/^-|-$/g, "");
  return /^(?:con|prn|aux|nul|(?:com|lpt)\d)$/i.test(s) ? "card-" + s : s;
}

export interface Card {
  kind: Kind;
  title: string;
  creator: string;
  source?: Source;
  isbn: string;
}

export function matches(card: Card, path: string, fm: Fields) {
  if (cardKind(path, fm) !== card.kind) return false;
  const sites = strings(fm.source);
  if (card.source && sites.some((s) => (identify(s)?.url || s) === card.source?.url)) return true;
  const isbn = isbn13(fm.isbn);
  if (isbn && card.isbn) return isbn === card.isbn;
  if (card.source && !card.source.isbn && sites.some((s) => identify(s))) return false;
  const labels = [path.split("/").pop()!.slice(0, -3), ...strings(fm.title), ...strings(fm.aliases)];
  return labels.some((s) => slug(s) === slug(card.title));
}

export function renderCard(card: Card, date: string) {
  const title = clean(card.title);
  const slugged = slug(title);
  if (!slugged || !["books", "screen"].includes(card.kind) ||
      card.source && card.kind !== card.source.kind ||
      card.isbn && (card.kind !== "books" || isbn13(card.isbn) !== card.isbn)) throw Error("请检查标题、类别或 ISBN");
  const book = card.kind === "books";
  const action = book ? "阅读" : "观影";
  const fm: Fields = {
    type: "note", status: "current", created: date, updated: date,
    summary: action + "《" + title + "》的线索与笔记。", tags: ["待阅读", book ? "图书" : "影视"],
    aliases: [title],
  };
  if (card.source) fm.source = card.source.url;
  if (card.isbn) fm.isbn = card.isbn;
  if (card.creator) fm[book ? "author" : "director"] = clean(card.creator);
  const yaml = Object.entries(fm).map(([k, v]) => k + ": " + JSON.stringify(v)).join("\n");
  const heading = title.replace(/[\\[\]<>*`_~]/g, "\\$&");
  return { path: shelf + card.kind + "/" + slugged + ".md",
    body: "---\n" + yaml + "\n---\n\n# 《" + heading + "》\n\n## " + action + "线索\n\n" };
}
