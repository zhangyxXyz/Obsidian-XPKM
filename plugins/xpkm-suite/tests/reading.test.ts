import { test } from "node:test";
import assert from "node:assert/strict";
import type { TFile } from "obsidian";
import { cardKind, identify, isbn13, lookup, matches, progress, renderCard, setProgress, type Card } from "../src/reading-model.ts";
import { saveCard, updateCard, type ReadingHost } from "../src/reading-store.ts";

const book: Card = { kind: "books", title: "Hello Book", creator: "A", isbn: "" };
const path = "study/reading/books/hello-book.md";
const movie = "https://movie.douban.com/subject/123/";
const isbn = "9780140328721";

test("ISBN validates checksums and normalizes ISBN-10 (including X) to 13 digits", () => {
  assert.equal(isbn13("0-14-032872-6"), isbn);
  assert.equal(isbn13("0-8044-2957-x"), "9780804429573");
  assert.equal(isbn13("978 0 14 032872 1"), isbn);
  for (const bad of ["9780140328720", "0-14-032872-7", "0000000000", "0123456789012", "file://x"]) {
    assert.equal(isbn13(bad), "");
  }
});

test("reject unrelated hosts, userinfo, arbitrary paths and non-ISBN strings before network", async () => {
  let calls = 0;
  for (const bad of ["", "my private note", "http://book.douban.com/subject/1", "https://movie.douban.com@a.com/subject/1",
    "https://book.douban.com.evil/subject/1", "https://user@book.douban.com/subject/1", movie + "../../",
    "https://movie.douban.com:8080/subject/1", "https://127.0.0.1/", "file:///test", isbn + "?query=abc"]) {
    await assert.rejects(lookup(bad, async () => { calls++; return ""; }));
  }
  assert.equal(calls, 0);
});

test("ISBN lookup transmits only a validated identifier; imported titles cannot add YAML fields", async () => {
  const result = await lookup("0-14-032872-6", async (url) => {
    assert.equal(url, "https://openlibrary.org/search.json?isbn=9780140328721&fields=title,author_name&limit=1");
    return JSON.stringify({ docs: [{ title: 'Title "\n---\nstatus: changed', author_name: ["A", "B"] }] });
  });
  assert.equal(result.creator, "A、B");
  const note = renderCard({ ...book, ...result, source: identify(isbn) }, "2026-01-01");
  assert.equal(note.body.split("\n---\n").length, 2);
  assert.match(note.body, /isbn: "9780140328721"/);
  assert.match(note.body, /source: "https:\/\/openlibrary.org\/isbn\/9780140328721"/);
});

test("canonical Douban query drops tracking and reads JSON-LD or Open Graph without nested requests", async () => {
  const film = await lookup(movie + "?share=private#foo", async (url) => {
    assert.equal(url, movie);
    return '<img src="https://unrelated.invalid/"><script type="application/ld+json">' +
      '{"name":"Film","director":[{"name":"Director"}]}</script>';
  });
  assert.deepEqual(film, { title: "Film", creator: "Director", isbn: "" });
  const result = await lookup("https://book.douban.com/subject/1", async () =>
    '<script type="application/ld+json">bad</script><meta content="One &amp; Two" property="og:title">' +
    '<meta property="book:author" content="A"><meta property="book:author" content="B">' +
    '<meta property="book:isbn" content="9780140328721">');
  assert.deepEqual(result, { title: "One & Two", creator: "A、B", isbn });
  assert.equal((await lookup(movie, async () => "<title>Login</title>")).title, "");
  await assert.rejects(lookup(movie, async () => { throw Error("offline"); }));
});

test("manual notes stay under their shelf, escape headings, and require no remote data", () => {
  const note = renderCard({ ...book, title: "../../中文 User\\Name ![x](image)" }, "2026-01-01");
  assert.equal(note.path, "study/reading/books/中文-user-name-x-image.md");
  assert.doesNotMatch(note.body, /^source:|^# .+!\[x\]/m);
  assert.match(note.body, /tags: \["待阅读","图书"\]/);
  assert.equal(renderCard({ ...book, title: "con" }, "2026-01-01").path, "study/reading/books/card-con.md");
  assert.throws(() => renderCard({ ...book, title: "../.." }, ""));
  assert.throws(() => renderCard({ ...book, isbn: "../../other" }, ""));
  assert.throws(() => renderCard({ ...book, source: identify(movie) }, ""));
  const film = renderCard({ ...book, kind: "screen", source: identify(movie) }, "2026-01-01");
  assert.match(film.body, /director: "A"/);
  assert.match(film.body, /## 观影线索/);
});

test("match source, ISBN and title aliases, distinguish different editions and film adaptations", () => {
  const target = "study/reading/books/other.md";
  assert(matches({ ...book, isbn }, target, { isbn: "0-14-032872-6" }));
  assert(!matches({ ...book, isbn }, path, { isbn: "9780804429573" }));
  assert(matches(book, target, { aliases: ["《Hello Book》"] }));
  const film: Card = { ...book, kind: "screen", source: identify(movie) };
  assert(matches(film, "study/reading/screen/other.md", { source: [movie + "?tracking=true"] }));
  assert(!matches(film, "study/reading/screen/hello-book.md", { source: movie.replace("123", "124") }));
  assert(!matches(film, path, {}));
  assert(!matches({ ...book, title: "C++" }, "study/reading/books/c.md", {}));
});

test("progress tags round trip without replacing source, lifecycle status, or custom fields", () => {
  for (const kind of ["books", "screen"] as const) {
    const fm = { tags: ["待阅读", "其他"], status: "current", source: ["link"], custom: { n: 1 } };
    const before = structuredClone(fm);
    for (const state of [...progress[kind], "待阅读"]) {
      setProgress(fm, kind, state);
      assert.deepEqual(fm, { ...before, tags: [state, "其他"] });
    }
  }
  assert.equal(cardKind("study/reading/example.md", { type: "reading" }), "books");
  assert.equal(cardKind("study/reading/example.md", { tags: ["book", "reading"] }), "books");
  assert.equal(cardKind("study/reading/books/@INDEX.md", { tags: ["book"] }), undefined);
  assert.equal(cardKind("work/diary/example.md", { tags: ["book"] }), undefined);
  assert.throws(() => setProgress({ tags: [1, "other"] }, "books", "已读"));
  assert.throws(() => setProgress({}, "books", "已看"));
});

function fixture() {
  const files = new Map<string, Record<string, unknown>>();
  const reads: string[] = [];
  const writes: string[] = [];
  const blocked = new Set<string>();
  const host = {
    cfg: { isReady: () => true, whenIdle: async () => {} },
    blk: (p: string) => blocked.has(p), fc: () => false,
    mc: (f: TFile) => { reads.push(f.path); return { frontmatter: files.get(f.path) }; },
    app: {
      vault: {
        getMarkdownFiles: () => [...files.keys()].map((p) => ({ path: p })),
        getAbstractFileByPath: (p: string) => files.get(p),
        createFolder: async (p: string) => { writes.push(p); },
        create: async (p: string) => { writes.push(p); },
      },
      fileManager: { processFrontMatter: (f: TFile, edit: (fm: unknown) => void) => {
        reads.push(f.path); edit(files.get(f.path)); writes.push(f.path);
      } },
    },
  } as unknown as ReadingHost;
  return { host, files, reads, writes, blocked };
}

test("storage skips blocked metadata and opens an existing equivalent card without overwriting", async () => {
  const { host, files, reads, writes, blocked } = fixture();
  const other = "study/reading/books/other.md";
  files.set("work/x.md", {});
  files.set(other, { aliases: ["Hello Book"] });
  files.set(path, {});
  blocked.add(other);
  assert.deepEqual(await saveCard(host, book), { path, existing: true });
  assert.deepEqual(reads, [path]);
  assert.deepEqual(writes, []);
  files.set(path, { isbn: "9780804429573" });
  const alt = "study/reading/books/hello-book-9780140328721.md";
  assert.deepEqual(await saveCard(host, { ...book, isbn }), { path: alt, existing: false });
  assert.deepEqual(writes, ["study/reading/books", alt]);
});

test("blocked destinations, fail-closed config and a moved card cannot be written", async () => {
  const { host, files, reads, writes, blocked } = fixture();
  files.set(path, { tags: ["图书"] });
  blocked.add(path);
  const file = { path } as TFile;
  assert.equal(await saveCard(host, book), undefined);
  await assert.rejects(updateCard(host, file, path, "books", "已读"));
  blocked.clear();
  await assert.rejects(updateCard(host, file, "study/reading/books/old.md", "books", "已读"));
  assert.equal(await saveCard({ ...host, fc: () => true }, book), undefined);
  assert.deepEqual(reads, []);
  assert.deepEqual(writes, []);
  await updateCard(host, file, path, "books", "已读");
  assert.deepEqual(files.get(path), { tags: ["已读", "图书"] });
  assert.deepEqual(writes, [path]);
});
