import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { XpkmSuiteHost } from "../src/context.ts";
import { DirectoryIndexes } from "../src/services/directory-index.ts";
import { resolveFolderNote } from "../src/utils/module-logic.ts";

type Item = {path: string; name: string; children?: Item[]; raw?: string; title?: string};

function fixture() {
  const nodes = new Map<string, Item>();
  const events = new EventEmitter();
  const writes: string[] = [], notices: string[] = [];
  const blocked = new Set<string>();
  const backups = new Map<string, string>();
  const policy = {version: 1, failed: false};
  const parent = (p: string) => p.split("/").slice(0, -1).join("/");
  const root: Item = {path: "", name: "", children: []};
  nodes.set("", root);
  const add = (path: string, raw?: string): Item => {
    const f: Item = {path, name: path.split("/").at(-1)!};
    if (raw === undefined) f.children = [];
    else f.raw = raw;
    const dir = nodes.get(parent(path)) ?? add(parent(path));
    dir.children!.push(f);
    nodes.set(path, f);
    events.emit("create", f);
    return f;
  };
  function move(path: string, to?: string) {
    const f = nodes.get(path)!;
    const folder = nodes.get(parent(path))!;
    folder.children = folder.children!.filter(c => c !== f);
    if (to) (nodes.get(parent(to)) ?? add(parent(to))).children!.push(f);
    for (const [key, node] of [...nodes]) {
      if (key !== path && !key.startsWith(path + "/")) continue;
      nodes.delete(key);
      if (!to) continue;
      node.path = to + key.slice(path.length);
      node.name = node.path.split("/").at(-1)!;
      nodes.set(node.path, node);
    }
    events.emit(to ? "rename" : "delete", f, path);
  }
  function contents(p: string) { return nodes.get(p)?.raw ?? ""; }
  const mc = (f: Item) => ({headings: [{level: 1, heading: f.raw?.match(/^# (.+)$/m)?.[1]}],
    frontmatter: { title: f.title }});
  function modify(path: string, raw: string, fmTitle?: string) {
    const f = nodes.get(path)!;
    events.emit("modify", f);
    f.raw = raw;
    f.title = fmTitle;
    events.emit("changed", f, raw, mc(f));
  }
  const listeners = {
    on(name: string, fn: (...args: unknown[]) => void) {
      events.on(name, fn);
      return () => events.off(name, fn);
    },
    offref: (remove: () => void) => remove(),
  };
  const vault = {
    ...listeners,
    adapter: {
      exists: async (path: string) => backups.has(path),
      mkdir: async (_dir: string) => {},
      write: async (p: string, data: string) => { backups.set(p, data); },
      read: async (p: string) => backups.get(p),
    },
    getRoot: () => root,
    cachedRead: async (f: Item) => f.raw!,
    create: async (path: string, data: string) => {
      assert.ok(!nodes.has(path));
      writes.push(path);
      return add(path, data);
    },
    process: async (f: Item, fn: (raw: string) => string) => {
      const result = fn(f.raw!);
      assert.notEqual(result, f.raw);
      writes.push(f.path);
      modify(f.path, result);
    },
  };
  let ready: () => void = () => {};
  const settings = {autoMaintainIndexes: true, excludedSystemDirs: ["setup", "meta"], templatesFolder: "tpl"};
  const host = {
    app: {
      workspace: { onLayoutReady(fn: () => void) {ready = fn;} }, vault, metadataCache: listeners,
      fileManager: {
        async renameFile(f: Item, path: string) {
          assert.ok(!nodes.has(path));
          move(f.path, path);
        },
      },
    },
    cfg: {
      getPolicyVersion: () => policy.version, isReady: () => true,
      getState: () => ({homeBrains: ["study"], homeExcludeBrains: ["omit"], excludeDirs: ["study/excluded"], blockedPaths: [...blocked]}),
      onChange: (fn: () => void) => listeners.on("config", fn),
    },
    s: settings,
    fc: () => policy.failed, on: () => true, af: (p: string) => nodes.get(p), mc,
    blk: (p: string) => [...blocked].some(b => p === b || p.startsWith(b + "/")),
    ref: (text: string) => text.includes("redacted/"),
  };
  add("@config/config.yaml", "vault: {}");
  const service = new DirectoryIndexes(host as unknown as XpkmSuiteHost, msg => notices.push(msg));
  const flush = () => service.refresh(false);
  return { add, nodes, events, move, modify, contents, writes, notices, blocked, policy, settings, vault, service, flush, backups, host,
    start: () => ready() };
}

test("folder double-clicks prefer the local @INDEX over an old Domain section even for diary periods", () => {
  for (const folder of ["study/graphics/book", "work/diary/2025-04"]) {
    const target = resolveFolderNote(folder, path => {
      assert.equal(path, folder + "/@INDEX.md");
      return {};
    }, () => false);
    assert.deepEqual(target, {path: folder + "/@INDEX.md"});
  }
});

test("explicit navigation creates only the requested missing directory tree, independently of auto maintenance", async t => {
  const {add, start, service, contents, writes, settings, nodes} = fixture();
  t.after(() => service.dispose());
  settings.autoMaintainIndexes = false;
  start();
  add("study/book/chapter/a.md", "# 概览");
  add("study/book/@other.md", "# 系统文件");
  add("study/other/b.md", "# 另一项");
  add("work/diary/2026-12");
  const path = "study/book/@INDEX.md";
  assert.deepEqual(await Promise.all([service.ensure("study/book"), service.ensure("study/book")]), [path, path]);
  assert.deepEqual(writes, ["study/book/chapter/@INDEX.md", path]);
  assert.ok(contents(path).includes("view-mode: preview"));
  assert.ok(contents(path).includes("[chapter](chapter/@INDEX.md)"));
  assert.ok(!contents(path).includes("系统文件"));
  assert.equal(await service.ensure("work/diary/2026-12"), "work/diary/2026-12/@INDEX.md");
  assert.ok(!nodes.has("study/@INDEX.md"));
});

test("legacy migration saves the original before rendering canonical rows and avoids duplicate indexes", async t => {
  const {add, start, contents, service, nodes, flush, backups} = fixture();
  t.after(() => service.dispose());
  const raw = "# 自定义简介\r\n\r\n保留说明\r\n\r\n- [标题](a.md) 目录说明\r\n";
  add("study/book/INDEX.md", raw);
  add("study/@INDEX.md", "# 学习\n\n- [导读](book/INDEX.md#intro) 附注\n");
  start();
  add("study/book/a.md", "# 文章");
  await flush();
  assert.equal(contents("study/book/INDEX.md"), raw);
  assert.ok(!nodes.has("study/book/@INDEX.md"));
  assert.equal(await service.ensure("study/book"), "study/book/@INDEX.md");
  await flush();
  const rebuilt = contents("study/book/@INDEX.md");
  assert.match(rebuilt, /\r\n# book\r\n\r\n- \[文章\]\(a\.md\)\r\n$/);
  assert.ok([...backups.values()].includes(raw));
  assert.match(contents("study/@INDEX.md"), /\n# study\n\n- \[book\]\(book\/@INDEX\.md\)\n$/);
  assert.ok(!nodes.has("study/book/INDEX.md"));
  add("study/book/INDEX.md", "# 冲突，请保留");
  await service.refresh();
  assert.equal(contents("study/book/INDEX.md"), "# 冲突，请保留");
  assert.equal(contents("study/book/@INDEX.md"), rebuilt);
});

test("double-click cannot bypass exclusions, policy changes or directory depth", async t => {
  const {add, start, service, blocked, writes, settings, policy} = fixture();
  t.after(() => service.dispose());
  settings.autoMaintainIndexes = false;
  start();
  blocked.add("work");
  blocked.add("study/locked/@INDEX.md");
  for (const dir of ["work", "study/locked", "@example", "setup/tools", "a/b/c/d", "study/excluded"]) {
    add(dir);
    assert.equal(await service.ensure(dir), undefined);
  }
  add("@example/00-guide.md", "# 示例");
  assert.equal(await service.ensure("@example"), "@example/@INDEX.md");
  assert.deepEqual(writes.splice(0), ["@example/@INDEX.md"]);
  add("study/book/record.md", "# 私人记录");
  const nav = service.ensure("study/book");
  policy.version++;
  assert.equal(await nav, undefined);
  assert.deepEqual(writes, []);
});

test("double-clicking a parent leaves curated child indexes untouched until a manual refresh", async t => {
  const {add, start, contents, service, nodes, settings} = fixture();
  t.after(() => service.dispose());
  settings.autoMaintainIndexes = false;
  start();
  add("study/book/topic/INDEX.md", "# 手工目录\n");
  add("study/book/topic/a.md", "# 一");
  add("study/book/other/@INDEX.md", "# 已有目录\n");
  add("study/book/other/b.md", "# 二");
  assert.equal(await service.ensure("study/book"), "study/book/@INDEX.md");
  assert.equal(contents("study/book/topic/INDEX.md"), "# 手工目录\n");
  assert.equal(contents("study/book/other/@INDEX.md"), "# 已有目录\n");
  assert.doesNotMatch(contents("study/book/@INDEX.md"), /topic\/INDEX.md|手工目录/);
  await service.refresh();
  assert.ok(!nodes.has("study/book/topic/INDEX.md"));
  assert.ok(contents("study/book/@INDEX.md").includes("[topic](topic/@INDEX.md)"));
  assert.ok(contents("study/book/topic/@INDEX.md").includes("[一](a.md)"));
});

test("edited @INDEX content is backed up and restored to the directory name without changing its parent", async t => {
  const {add, modify, start, service, flush, contents} = fixture();
  t.after(() => service.dispose());
  start();
  add("study/d/topic/a.md", "# 说明");
  await flush();
  const path = "study/d/topic/@INDEX.md";
  modify(path, contents(path).replace("# topic", "# 专题"));
  await flush();
  assert.ok(contents("study/d/@INDEX.md").includes("[topic](topic/@INDEX.md)"));
  assert.match(contents(path), /^# topic$/m);
  assert.ok(!contents(path).includes("@INDEX.md"));
});

test("each page is reconstructible from direct children, with no carried-over descriptions or banners", async t => {
  const {add, start, contents, writes, service, flush, backups} = fixture();
  t.after(() => service.dispose());
  const path = "infra/@INDEX.md";
  const intro = "---\r\nbanner: old.png\r\n---\r\n# 自定义\r\n\r\n导读\r\n- [旧名称](old.md#overview) 说明\r\n";
  add(path, intro);
  add("infra/设备/@INDEX.md", "# 更名\n\n导读");
  add("infra/设备/x.md", "# 非直属");
  add("infra/old.md", "# **正文**  [A]\n").title = "元数据";
  add("infra/a (1)[b]%.md", "## 二级").title = "不可代替 H1";
  add("infra/csharp.md", "# C#");
  add("infra/index.md", "# [[wiki|原名]] ==重点== `code` ###");
  add("infra/setup.md", "# 机器");
  add("infra/💡.md", "# 想法");
  add("infra/草稿.md", "# 草稿");
  start();
  await flush();
  const result = contents(path);
  assert.ok([...backups.values()].includes(intro));
  assert.ok(result.includes("xpkm-local: true\r\n"));
  assert.doesNotMatch(result, /导读|banner|old.png|旧名称|更名|说明|非直属|元数据|二级/);
  assert.equal(result.split("\r\n# ")[1], [
    "infra", "", "- [设备](设备/@INDEX.md)",
    "- [a (1)\\[b\\]%](a%20%281%29%5Bb%5D%25.md)",
    "- [C#](csharp.md)",
    "- [\\[\\[wiki|原名\\]\\] ==重点== code](index.md)",
    "- [正文 \\[A\\]](old.md)", "- [机器](setup.md)", "- [草稿](草稿.md)", "- [想法](💡.md)", "",
  ].join("\r\n"));
  writes.length = 0;
  await service.refresh();
  assert.deepEqual(writes, []);
});

test("policy-only restrictions allow internal backups without exposing their contents", async t => {
  const {host, add, start, contents, service, flush, backups, blocked, modify} = fixture();
  t.after(() => service.dispose());
  blocked.add("study/secret");
  const blk = host.blk;
  host.blk = p => p.startsWith("@local/backups") || blk(p);
  add("study/secret/hidden.md", "# 内部");
  const old = "# 早期索引\n\n- [不应显示](secret/@INDEX.md)\n";
  add("study/@INDEX.md", old);
  add("study/visible.md", "# 公开");
  add("study/relative.md", "# [隐藏记录](secret/hidden.md)");
  add("study/item/wiki.md", "# [[../secret/hidden|敏感名称]]");
  start();
  await flush();
  assert.ok([...backups.values()].includes(old));
  assert.match(contents("study/@INDEX.md"), /\[公开\]\(visible.md\)/);
  assert.match(contents("study/@INDEX.md"), /\[relative\]\(relative.md\)/);
  assert.match(contents("study/item/@INDEX.md"), /\[wiki\]\(wiki.md\)/);
  assert.doesNotMatch(contents("study/@INDEX.md"), /secret|内部|早期索引|隐藏记录/);
  assert.doesNotMatch(contents("Home.md"), /隐藏记录|敏感名称/);
  blocked.add("@local/backups");
  modify("study/@INDEX.md", "# 不可备份的手写页");
  assert.equal(await service.refresh(), undefined);
  assert.equal(contents("study/@INDEX.md"), "# 不可备份的手写页");
});

test("official example indexes regenerate on double-click and never consume custom examples", async t => {
  const {add, start, contents, settings, service, backups} = fixture();
  t.after(() => service.dispose());
  const old = "# 旧页面\n\n原文\n";
  add("@example/@INDEX.md", old);
  add("@example/00-guide.md", "# 说明");
  add("@example/02-cards.md", "# 卡片");
  add("@example/custom/99-own.md", "# 个人");
  add("@example/nonstandard.md", "# 其他");
  settings.autoMaintainIndexes = false;
  start();
  assert.equal(await service.ensure("@example"), "@example/@INDEX.md");
  assert.ok([...backups.values()].includes(old));
  assert.match(contents("@example/@INDEX.md"), /\n# @example\n\n- \[说明\]\(00-guide.md\)\n- \[卡片\]\(02-cards.md\)\n$/);
  assert.equal(contents("@example/custom/@INDEX.md"), "");
});

test("a conflict copy never becomes a second navigation entry or a write target", async t => {
  const {add, start, contents, service, flush} = fixture();
  t.after(() => service.dispose());
  add("work/@INDEX.md", "# 原本");
  add("work/@INDEX(1).md", "# 冲突");
  add("work/private.md", "# 项目");
  add("study/@INDEX 2.md", "# 冲突");
  start();
  await flush();
  assert.equal(contents("work/@INDEX.md"), "# 原本");
  assert.equal(contents("study/@INDEX.md"), "");
  assert.doesNotMatch(contents("@INDEX.md"), /work|study/);
});

test("startup restores missing local pages bottom-up and body-only edits do not rewrite navigation", async t => {
  const {add, modify, service, start, flush, writes, contents} = fixture();
  t.after(() => service.dispose());
  add("life/hobby/book.md", "# 未整理");
  start();
  await flush();
  assert.deepEqual(writes, ["life/hobby/@INDEX.md", "life/@INDEX.md", "@INDEX.md", "Home.md"]);
  assert.ok(contents("Home.md").includes("[未整理](life/hobby/book.md)"));
  writes.length = 0;
  const note = "study/rendering/light/specular.md";
  add(note, "# 高光");
  await flush();
  assert.deepEqual(writes, ["study/rendering/light/@INDEX.md", "study/rendering/@INDEX.md","study/@INDEX.md","@INDEX.md","Home.md"]);
  assert.match(contents("study/rendering/light/@INDEX.md"), /view-mode: preview[\s\S]*- \[高光\]\(specular.md\)/);
  assert.ok(contents("study/rendering/@INDEX.md").includes("[light](light/@INDEX.md)"));
  assert.ok(!contents("study/rendering/@INDEX.md").includes("specular"));
  writes.length = 0;
  modify(note, "# 高光\n\n只改正文");
  await flush();
  assert.deepEqual(writes, []);
  modify(note, "# 新标题");
  await flush();
  assert.ok(contents("study/rendering/light/@INDEX.md").includes("[新标题]"));
  modify(note, "# 新标题", "YAML 名称");
  await flush();
  assert.ok(contents("study/rendering/light/@INDEX.md").includes("[新标题]"));
  assert.deepEqual(writes, ["study/rendering/light/@INDEX.md","Home.md","Home.md"]);
  await service.refresh();
  assert.ok(contents("life/hobby/@INDEX.md").includes("未整理"));
  writes.length = 0;
  await service.refresh();
  assert.deepEqual(writes, []);
});

test("moves rebuild both parent directories even when Obsidian rewrites links first", async t => {
  const {add, start, contents, move, modify, service, flush} = fixture();
  t.after(() => service.dispose());
  const file = "study/d/a.md", index = "study/d/@INDEX.md";
  add(file, "# 旧标题");
  add(index, "# 知识\n\n- **[自定义标题](a.md#intro)** — 说明\n");
  start();
  modify(file, "# 新标题");
  await flush();
  assert.ok(contents(index).includes("[新标题](a.md)"));
  move(file, "study/d/renamed.md");
  await flush();
  assert.ok(contents(index).includes("[新标题](renamed.md)"));
  move("study/d/renamed.md", "study/other/c.md");
  modify(index, contents(index).replace("renamed.md", "../other/c.md"));
  await flush();
  assert.ok(!contents(index).includes("自定义标题"));
  assert.ok(contents("study/other/@INDEX.md").includes("[新标题](c.md)"));
  move("study/other", "study/new");
  await flush();
  assert.ok(contents("study/@INDEX.md").includes("[new](new/@INDEX.md)"));
  assert.ok(!contents("study/@INDEX.md").includes("other/@INDEX.md"));
  move("study/new/c.md");
  await flush();
  assert.ok(!contents("study/new/@INDEX.md").includes("c.md"));
});

test("period names are literal and diary H1 labels sort newest first by file name", async t => {
  const {add, start, service, flush, contents} = fixture();
  t.after(() => service.dispose());
  start();
  add("work/diary/2025-02/2025-02-03.md", "# 日志");
  add("work/diary/2025-03/2025-03-05.md", "# 日志");
  add("work/diary/2025-03/2025-03-11.md", "# 日志");
  await flush();
  assert.match(contents("work/diary/@INDEX.md"), /\[2025-03\].+\n.+\[2025-02\]/);
  assert.match(contents("work/diary/2025-03/@INDEX.md"), /\[日志\]\(2025-03-11.md\)\n- \[日志\]\(2025-03-05.md\)/);
});

test("scope includes direct root and setup notes, excludes tools, private paths, attachments, and too-deep folders", async t => {
  const {add, start, service, contents, blocked, writes, policy, settings, flush} = fixture();
  t.after(() => service.dispose());
  start();
  blocked.add("work");
  settings.autoMaintainIndexes = false;
  for (const path of ["@example", ".private", "study/ignore/assets", "study/excluded", "setup/tools",
    "work", "tpl", "omit", "a/b/c/d", "meta/child"]) add(path + "/bad.md", "# 禁止");
  add("study/empty");
  add("new-brain/file.md", "# 新域");
  add("setup/start.md", "# 说明");
  add("meta/introduction.md", "# 概述");
  add("Home.md", "# 首页");
  add("note.md", "# 直属");
  await flush();
  assert.deepEqual(writes, []);
  policy.failed = true;
  await service.refresh();
  assert.deepEqual(writes, []);
  policy.failed = false;
  await service.refresh();
  assert.deepEqual([...writes].sort(), ["@INDEX.md","a/@INDEX.md","a/b/@INDEX.md","a/b/c/@INDEX.md","meta/@INDEX.md",
    "new-brain/@INDEX.md","setup/@INDEX.md","study/@INDEX.md","study/empty/@INDEX.md","study/ignore/@INDEX.md"]);
  assert.equal(contents("Home.md"), "# 首页");
  assert.ok(contents("@INDEX.md").includes("[直属](note.md)"));
  assert.ok(!contents("@INDEX.md").includes("首页"));
  assert.ok(contents("setup/@INDEX.md").includes("[说明](start.md)"));
  assert.ok(writes.every(f => !contents(f).includes("禁止")));
});

test("per-machine policy changes and concurrent edits abort writes; unload unregisters events", async () => {
  const {add, start, events, vault, service, policy, writes, notices, contents} = fixture();
  add("@INDEX.md", "# 原文");
  add("note.md", "# 说明");
  start();
  const read = vault.cachedRead;
  vault.cachedRead = async f => { policy.version++; return read(f); };
  assert.equal(await service.refresh(), undefined);
  assert.deepEqual(writes, []);
  vault.cachedRead = read;
  vault.process = async (file, apply) => {
    file.raw = "# 保留并发编辑";
    apply(file.raw);
  };
  assert.equal(await service.refresh(), undefined);
  assert.equal(contents("@INDEX.md"), "# 保留并发编辑");
  assert.match(notices.at(-1)!, /未完成/);
  service.dispose();
  assert.deepEqual(events.eventNames(), []);
});

test("joint refresh counts distinct directory pages, keeps quiet and distinguishes no changes from failure", async t => {
  const {add, start, service, policy, notices, vault} = fixture();
  t.after(() => service.dispose());
  add("study/INDEX.md", "# 学习\n");
  add("study/start.md", "# 入门\n");
  start();
  assert.equal(await service.refresh(true, true), 2);
  assert.equal(await service.refresh(true, true), 0);
  policy.failed = true;
  assert.equal(await service.refresh(true, true), undefined);
  policy.failed = false;
  vault.process = async () => { throw new Error("test"); };
  add("study/new.md", "# 更多");
  assert.equal(await service.refresh(true, true), undefined);
  assert.deepEqual(notices, []);
});

test("partial sync discards inaccessible navigation, migrates curated text once and protects unrelated vaults", async t => {
  const {add, nodes, events, start, flush, contents, backups, service, writes, blocked, policy} = fixture();
  t.after(() => service.dispose());
  const entry = "- **[失去的标签](lost/@INDEX.md)** — 不应显示\n    属于上面的注释\n";
  const raw = "# 个人目录\n\n保留导读\n" + entry +
    "- [自定生活顺序](life/@INDEX.md) — 一\n- [中文二](study/@INDEX.md) — 二\n\n[全库汇总](Home.md)\n";
  const old = "# Home · XPKM 知识库总览\n\n> 由 `xpkm home --apply` 自动生成。\n\n## 旧有资料";
  add("@INDEX.md", raw);
  add("Home.md", old);
  add("life/@INDEX.md", "# 生活\n\n导读\n");
  add("life/a.md", "# 隐藏主题");
  add("study/图形 学/说明 (1).md", "# 中文标题");
  nodes.delete("@config/config.yaml");
  start();
  await flush();
  assert.deepEqual(writes, []);
  add("@config/config.yaml", "vault: {}");
  events.emit("config");
  await flush();
  assert.match(contents("@INDEX.md"), /\n# 知识库目录\n\n- \[life\]\(life\/@INDEX.md\)\n- \[study\]\(study\/@INDEX.md\)\n- \[全库汇总\]\(Home.md\)\n$/);
  assert.doesNotMatch(contents("life/@INDEX.md"), /导读/);
  assert.ok([...backups.values()].includes(raw));
  assert.ok([...backups.values()].includes(old));
  assert.ok([...backups.keys()].every(p => /^@local\/backups\/navigation\/[0-9a-f]{64}(?:-first)?\.bak$/.test(p)));
  assert.match(contents("study/@INDEX.md"), /\[图形 学\]\(图形%20学\/@INDEX\.md\)/);
  assert.ok(contents("Home.md").includes("说明%20%281%29.md"));
  assert.ok(contents("Home.md").includes("隐藏主题"));
  blocked.add("life");
  policy.version++;
  events.emit("config");
  await flush();
  assert.doesNotMatch(contents("Home.md") + contents("@INDEX.md"), /life|生活|隐藏主题|失去的标签/);
  assert.ok(contents("Home.md").includes("中文标题"));
  writes.length = 0;
  const count = backups.size;
  await service.refresh();
  assert.deepEqual(writes, []);
  assert.equal(backups.size, count);
});

test("a failed backup never clobbers the original home or a handwritten directory", async t => {
  const {vault, add, start, service, flush, contents} = fixture();
  t.after(() => service.dispose());
  vault.adapter.write = async () => { throw new Error("readonly"); };
  const old = "# Home · XPKM 知识库总览\n\n> 由 `xpkm home --apply` 自动生成。\n";
  const intro = "# 别名\n\n- [已删除](gone.md) — 说明\n";
  add("Home.md", old);
  add("@INDEX.md", intro);
  start();
  assert.equal(await flush(), undefined);
  assert.equal(contents("@INDEX.md"), intro);
  assert.equal(contents("Home.md"), old);
});

test("manual additions under the generated overview header get a recovery copy", async t => {
  const {add, start, service, flush, backups, contents, modify} = fixture();
  t.after(() => service.dispose());
  add("study/a.md", "# 旧");
  start();
  await flush();
  const mine = contents("Home.md") + "\n## 我的导读\n单独保留\n";
  modify("Home.md", mine);
  modify("study/a.md", "# 新");
  await flush();
  assert.ok([...backups.values()].includes(mine));
  assert.ok(contents("Home.md").includes("[新]"));
});

test("home summaries update independently and an absent examples index excludes personal samples", async t => {
  const {host, add, modify, start, service, flush, contents, writes} = fixture();
  t.after(() => service.dispose());
  add("@example/01-cards.md", "# 示例一");
  add("@example/custom/02-private.md", "# 自定义示例");
  add("study/file.md", "# 可见");
  add("work/diary/2026-12/2026-12-10.md", "# 日记正文");
  let summary = "摘要 A";
  const original = host.mc;
  host.mc = f => ({ ...original(f), frontmatter: {
    title: f.title, type: f.path.includes("/diary/") ? "diary" : "note", summary, updated: "2026-12-01",
  }});
  start();
  await flush();
  assert.match(contents("@INDEX.md"), /\[@example\]\(@example\/@INDEX.md\)/);
  assert.equal(contents("@example/custom/@INDEX.md"), "");
  assert.match(contents("@example/@INDEX.md"), /示例一/);
  assert.doesNotMatch(contents("@example/@INDEX.md") + contents("Home.md"), /自定义示例|日记正文/);
  assert.match(contents("Home.md"), /另含单日日记 `1` 篇/);
  assert.match(contents("Home.md"), /摘要 A/);
  writes.length = 0;
  summary = "摘要 B";
  modify("study/file.md", "# 可见\n无标题改变");
  await flush();
  assert.match(contents("Home.md"), /摘要 B/);
  assert.deepEqual(writes, ["Home.md"]);
});

test("automatic search is idle-only, coalesced and cancelled on privacy changes", async t => {
  const {host, add, start, service, flush, events, modify} = fixture();
  t.after(() => service.dispose());
  t.mock.timers.enable({apis:["setTimeout"]});
  const signals:AbortSignal[] = [];
  Object.assign(host, {indexLocal: (signal: AbortSignal) => {
    signals.push(signal);
    return new Promise(resolve => signal.addEventListener("abort", resolve));
  }});
  add("study/p.md", "one");
  start();
  await flush();
  t.mock.timers.tick(11_000);
  modify("study/p.md", "two");
  modify("study/p.md", "three");
  await flush();
  t.mock.timers.tick(11_000);
  assert.equal(signals.length, 0);
  t.mock.timers.tick(1_200);
  assert.equal(signals.length, 1);
  events.emit("config");
  assert.equal(signals[0].aborted, true);
  service.dispose();
  t.mock.timers.tick(30_000);
  assert.equal(signals.length, 1);
});

test("repeated local search failures alert once without exposing the underlying diagnostic", async t => {
  const {host, add, start, service, flush, modify, notices} = fixture();
  t.after(() => service.dispose());
  t.mock.timers.enable({apis:["setTimeout"]});
  Object.assign(host, {indexLocal: async () => { throw new Error("PRIVATE"); }});
  add("study/p.md", "one");
  start();
  for (const text of ["two", "three"]) {
    modify("study/p.md", text);
    await flush();
    t.mock.timers.tick(12_100);
    await Promise.resolve();
  }
  assert.equal(notices.length, 1);
  assert.match(notices[0], /全文索引更新失败/);
  assert.doesNotMatch(notices[0], /PRIVATE/);
});
