import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  TimelineStoreService,
  applyQuickAddTask,
  applyRolloverUnfinished,
  applyTaskStatusTransition,
  applyTaskTextEdit,
  applyUpsertDailySummary,
  buildMergedArchiveContent,
  buildWeeklyReportDraft,
  parseTimelineDocument,
  planYearlyArchive,
  pruneVerifiedArchivedSections,
  renderDiaryTemplateVariables,
  resolveTrackScanPaths,
  verifyPersistedArchiveSections,
} from "../src/services/timeline-store.ts";
import { assertVaultRealpathBoundary, clearRealpathBoundaryCache } from "../src/services/font-loader.ts";
import {
  computeNextSelectedTags,
  insertComposerTimestampSnippet,
  matchesSelectedTags,
} from "../src/utils/module-logic.ts";
import { normalizeTodoTracks } from "../src/types.ts";

const SAMPLE_TIMELINE = [
  "---",
  "type: timeline",
  "cssclasses: thino-timeline",
  "---",
  "",
  "# 2026-12-22",
  "> [!thino] 2026/12/22 10:20:00 %% [id::aaaa1111bbbb2222] [thinoType::TODO] %%",
  "> #todo #工作日志",
  "> - [ ] 父任务：重构渲染管线",
  ">\t- [ ] 子任务 A：提取材质缓存",
  ">\t- [x] 子任务 B：清理旧 Shader ✅ 2026-12-22",
  "> - [x] 已完成独立任务 ✅ 2026-12-22",
  "",
  "# 2025-11-18",
  "> [!thino] 2025/11/18 17:20:44 %% [id::8b796d3d80cd7e01] [thinoType::JOURNAL] %%",
  "> #todo #工作日志",
  "> - [x] 声纹优化显示优化",
  "> \t- [x] 同时显示的声纹数量限制",
  "> \t- [x] 暴露到视野或者被音叉扫描的不需要显示声纹",
  "",
].join("\r\n");

test("parseTimelineDocument builds indented subtask tree and preserves CRLF", () => {
  const doc = parseTimelineDocument(SAMPLE_TIMELINE, "work/todo-timeline.md");
  assert.equal(doc.eol, "\r\n");
  assert.equal(doc.hasTimelineType, true);
  assert.equal(doc.days.length, 2);

  const day1 = doc.days[0];
  assert.equal(day1.date, "2026-12-22");
  assert.equal(day1.rootTasks.length, 2);
  assert.equal(day1.rootTasks[0].cleanText, "父任务：重构渲染管线");
  assert.equal(day1.rootTasks[0].children.length, 2);
  assert.equal(day1.rootTasks[0].children[0].cleanText, "子任务 A：提取材质缓存");
  assert.equal(day1.rootTasks[0].children[1].status, "done");
  assert.deepEqual(day1.rootTasks[0].tags, ["#todo", "#工作日志"]);
});

test("applyTaskStatusTransition relocates shifted lines via blockId + fingerprint and carries subtasks", () => {
  const initialDoc = parseTimelineDocument(SAMPLE_TIMELINE, "work/todo-timeline.md");
  const parentTask = initialDoc.days[0].rootTasks[0];

  // Simulate external concurrent edit inserting 3 new lines right above the block!
  const shiftedContent = SAMPLE_TIMELINE.replace(
    "# 2026-12-22\r\n",
    "# 2026-12-22\r\n> [!summary] 临时插入行 1\r\n> 临时插入行 2\r\n\r\n",
  );

  const res = applyTaskStatusTransition(
    shiftedContent,
    "work/todo-timeline.md",
    parentTask.locator,
    "x",
    "2026-12-23",
    true,
  );
  assert.equal(res.mutated, true);
  assert.ok(res.content.includes("\r\n"), "Must preserve original CRLF line endings");

  const afterDoc = parseTimelineDocument(res.content, "work/todo-timeline.md");
  const updatedParent = afterDoc.days[0].rootTasks[0];
  assert.equal(updatedParent.status, "done");
  assert.equal(updatedParent.completedDate, "2026-12-23");
  assert.equal(updatedParent.children[0].status, "done");
  assert.equal(updatedParent.children[0].completedDate, "2026-12-23");
  // Existing completion date on child B is preserved
  assert.equal(updatedParent.children[1].completedDate, "2026-12-22");
});

test("applyTaskStatusTransition aborts safely on ambiguous or modified task fingerprint", () => {
  const initialDoc = parseTimelineDocument(SAMPLE_TIMELINE, "work/todo-timeline.md");
  const parentTask = initialDoc.days[0].rootTasks[0];

  const externallyRenamed = SAMPLE_TIMELINE.replace("父任务：重构渲染管线", "父任务：已被别人改名");
  const res = applyTaskStatusTransition(
    externallyRenamed,
    "work/todo-timeline.md",
    parentTask.locator,
    "x",
    "2026-12-23",
  );
  assert.equal(res.mutated, false);
  assert.equal(res.reason, "fingerprint-mismatch");
  assert.equal(res.content, externallyRenamed);
});

test("applyRolloverUnfinished carries parent + indented subtask hierarchy together into today", () => {
  const res = applyRolloverUnfinished(
    SAMPLE_TIMELINE,
    "work/todo-timeline.md",
    "2026-12-23",
  );
  assert.equal(res.mutated, true);
  assert.equal(res.movedCount, 1);
  assert.match(res.content, /> \[!timeline\] \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} %% \[id::[0-9a-f]{16}\] \[type::TODO\] %%/);

  const afterDoc = parseTimelineDocument(res.content, "work/todo-timeline.md");
  const today = afterDoc.days.find((d) => d.date === "2026-12-23");
  assert.ok(today, "Today section created");
  assert.equal(today.rootTasks.length, 1);
  assert.equal(today.rootTasks[0].cleanText, "父任务：重构渲染管线");
  assert.equal(today.rootTasks[0].children.length, 2, "Indented child subtasks carried intact");

  const prevDay = afterDoc.days.find((d) => d.date === "2026-12-22");
  assert.ok(prevDay);
  assert.equal(prevDay.rootTasks.length, 1);
  assert.equal(prevDay.rootTasks[0].cleanText, "已完成独立任务");
});

test("applyQuickAddTask, applyTaskTextEdit, applyUpsertDailySummary, and planYearlyArchive work end-to-end", () => {
  const added = applyQuickAddTask(
    SAMPLE_TIMELINE,
    "2026-12-23",
    "新任务：验证精排引擎\n\t子任务：检查 d3-nano criteria",
    { marker: "/" },
  );
  assert.equal(added.mutated, true);
  assert.match(added.content, /> \[!timeline\] \d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2} %% \[id::[0-9a-f]{16}\] \[type::TODO\] %%/);

  const doc1 = parseTimelineDocument(added.content, "work/todo-timeline.md");
  const addedRoot = doc1.days[0].rootTasks[0];
  assert.equal(addedRoot.status, "doing");
  assert.equal(addedRoot.children.length, 1);

  const edited = applyTaskTextEdit(
    added.content,
    "work/todo-timeline.md",
    addedRoot.locator,
    "新任务：验证混合精排引擎 (已更新)",
  );
  assert.equal(edited.mutated, true);
  assert.ok(edited.content.includes("新任务：验证混合精排引擎 (已更新)"));

  const withSummary = applyUpsertDailySummary(
    edited.content,
    "2026-12-23",
    ["**今日完成**：完成核心单测", "**明日计划**：联调 UI"],
  );
  assert.equal(withSummary.mutated, true);
  const docWithSummary = parseTimelineDocument(withSummary.content, "work/todo-timeline.md");
  assert.equal(docWithSummary.days[0].summaries.length, 1);

  // Yearly archive: move 2025 out of active 2026 timeline
  const plan = planYearlyArchive(withSummary.content, "work/todo-timeline.md", 2026);
  assert.equal(plan.movedSectionCount, 1);
  assert.equal(plan.archives.length, 1);
  assert.equal(plan.archives[0].year, 2025);
  assert.equal(plan.archives[0].archivePath, "work/archive/todo-2025.md");
  assert.ok(!plan.remainingActiveContent.includes("# 2025-11-18"));

  const mergedArchive = buildMergedArchiveContent(null, plan.archives[0], "2026-12-23", "\r\n");
  assert.ok(mergedArchive.includes("type: timeline"));
  assert.ok(mergedArchive.includes("cssclasses: [timeline]"));
  assert.ok(mergedArchive.includes("# 2025-11-18"));
});

function checkLegacyTimeline(raw: string) {
  const doc = parseTimelineDocument(raw, "Diary/timeline.thino.md");

  assert.equal(doc.days.length, 22, "Should parse all 22 date sections");
  const totalThinoBlocks = doc.days.reduce((acc, d) => acc + d.thinoBlocks.length, 0);
  assert.equal(totalThinoBlocks, 25, "Should parse all 25 [!thino] JOURNAL blocks");
  const indentedSubtasks = doc.allTasks.filter((task) => task.depth > 0);
  assert.equal(indentedSubtasks.length, 4, "Should parse all 4 Tab-indented subtasks");
  return doc;
}

// Synthetic entries preserve the legacy layout without requiring a private vault.
test("legacy Thino journals retain dates, block boundaries and tab-indented child tasks", () => {
  const sample = fs.readFileSync(new URL("./fixtures/legacy-timeline.thino.md", import.meta.url), "utf8");
  for (const eol of ["\n", "\r\n"]) {
    const doc = checkLegacyTimeline(sample.replace(/\r?\n/g, eol));
    assert.equal(doc.eol, eol);
    const blocks = doc.days.flatMap(day => day.thinoBlocks);
    assert.ok(blocks.every(b => b.calloutType === "thino" && b.thinoType === "JOURNAL"));
    assert.equal(new Set(blocks.map(b => b.blockId)).size, 25);
    assert.deepEqual(doc.days.filter(d => d.thinoBlocks.length === 2).map(d => d.date),
      ["2024-12-21", "2024-12-12", "2024-12-01"]);
    assert.equal(doc.allRootTasks.length, 25);
    assert.deepEqual(doc.days[0].rootTasks[0].children.map(task => task.status), ["done", "todo"]);
    assert.deepEqual(doc.days.at(-1)?.rootTasks.map(task => task.children.length), [0, 2]);
  }
});

const legacyPath = process.env.XPKM_LEGACY_TIMELINE_PATH;
if (legacyPath) {
  test("additional legacy timeline supplied by the test runner", () => {
    checkLegacyTimeline(fs.readFileSync(legacyPath, "utf8"));
  });
}

test("pruneVerifiedArchivedSections & buildMergedArchiveContent protect concurrent edits and existing archive metadata", () => {
  const snapshot = [
    "---",
    "type: timeline",
    "---",
    "",
    "# 2025-12-20",
    "> [!thino] 2025/12/20 10:00:00 %% [id::1111222233334444] %%",
    "> - [x] 旧任务 A",
    "",
    "# 2025-11-10",
    "> [!thino] 2025/11/10 09:00:00 %% [id::5555666677778888] %%",
    "> - [x] 旧任务 B",
    "",
  ].join("\n");

  const plan = planYearlyArchive(snapshot, "work/todo-timeline.md", 2026);
  const persistedMap = new Map<string, Set<string>>();
  for (const sec of plan.archives[0].sections) {
    persistedMap.set(sec.date, new Set([sec.exactText]));
  }

  // Simulate concurrent task added to 2025-12-20 BEFORE prune runs!
  const liveModified = snapshot.replace("> - [x] 旧任务 A", "> - [x] 旧任务 A\n> - [ ] 并发新增任务");
  const pruned = pruneVerifiedArchivedSections(liveModified, "work/todo-timeline.md", persistedMap);
  assert.equal(pruned.prunedCount, 1, "Only unchanged 2025-11-10 pruned");
  assert.ok(pruned.content.includes("并发新增任务"), "Concurrently modified 2025-12-20 preserved!");
  assert.ok(!pruned.content.includes("旧任务 B"), "Verified 2025-11-10 pruned");

  // Existing archive custom frontmatter + preamble + same-date block preserved on merge
  const existingArchive = [
    "---",
    "type: timeline",
    "owner: custom-meta",
    "---",
    "",
    "> 归档前言说明",
    "",
    "# 2025-12-20",
    "> [!thino] 2025/12/20 08:00:00 %% [id::99990000aaaabbbb] %%",
    "> - [x] 早间记录",
    "",
  ].join("\n");
  const merged = buildMergedArchiveContent(existingArchive, plan.archives[0], "2026-12-23", "\n");
  assert.ok(merged.includes("owner: custom-meta"));
  assert.ok(merged.includes("> 归档前言说明"));
  assert.ok(merged.includes("早间记录"));
  assert.ok(merged.includes("旧任务 A"));
});

test("swapped identical parent trees abort safely, code fences stay untouched, and continuation lines rollover intact", () => {
  const docText = [
    "# 2026-12-22",
    "> [!thino] 2026/12/22 10:00:00 %% [id::abcd1234abcd1234] %%",
    "> - [ ] 同名父任务",
    ">\t- [ ] 子项 1",
    "> - [ ] 同名父任务",
    ">\t- [ ] 子项 2",
  ].join("\n");
  const parsed = parseTimelineDocument(docText, "work/todo-timeline.md");
  // Ambiguous duplicate parent tasks with subtrees must abort rather than risking toggling a swapped tree
  const res = applyTaskStatusTransition(
    docText,
    "work/todo-timeline.md",
    parsed.days[0].rootTasks[0].locator,
    "x",
    "2026-12-23",
  );
  assert.equal(res.mutated, false);
  assert.equal(res.reason, "fingerprint-mismatch");

  // Continuation line rollover & fenced code block checkbox preservation
  const withFenceAndContinuation = [
    "# 2026-12-22",
    "> [!thino] 2026/12/22 11:00:00 %% [id::ffff0000ffff0000] %%",
    "> - [ ] 带续行与代码块的父任务",
    ">   补充说明第二行续行",
    ">   ```markdown",
    ">   - [ ] 代码块内的示例复选框绝不能被改写",
    ">   ```",
    ">\t- [ ] 真实子任务",
  ].join("\n");
  const p2 = parseTimelineDocument(withFenceAndContinuation, "work/todo-timeline.md");
  const toggled = applyTaskStatusTransition(
    withFenceAndContinuation,
    "work/todo-timeline.md",
    p2.days[0].rootTasks[0].locator,
    "x",
    "2026-12-23",
    true,
  );
  assert.equal(toggled.mutated, true);
  assert.ok(
    toggled.content.includes(">   - [ ] 代码块内的示例复选框绝不能被改写"),
    "Checkbox inside fenced code block untouched!",
  );

  const rolled = applyRolloverUnfinished(
    withFenceAndContinuation,
    "work/todo-timeline.md",
    "2026-12-23",
  );
  assert.equal(rolled.mutated, true);
  assert.ok(rolled.content.includes("补充说明第二行续行"), "Continuation line carried to today!");

  // Shifted duplicate leaf tasks in same block must abort safely instead of mutating wrong sibling
  const beforeShift = [
    "# 2026-12-22",
    "> [!thino] 2026/12/22 12:00:00 %% [id::1111222233334444] %%",
    "> - [ ] 说明行 A",
    "> - [ ] 同名叶任务",
    "> - [ ] 同名叶任务",
  ].join("\n");
  const parsedBefore = parseTimelineDocument(beforeShift, "work/todo-timeline.md");
  const firstDupLocator = parsedBefore.days[0].rootTasks[1].locator;
  // External edit deletes "说明行 A" so second duplicate shifts up onto firstDupLocator.lineNumber!
  const afterShift = [
    "# 2026-12-22",
    "> [!thino] 2026/12/22 12:00:00 %% [id::1111222233334444] %%",
    "> - [ ] 同名叶任务",
    "> - [ ] 同名叶任务",
  ].join("\n");
  const dupRes = applyTaskStatusTransition(afterShift, "work/todo-timeline.md", firstDupLocator, "x", "2026-12-23");
  assert.equal(dupRes.mutated, false, "Ambiguous shifted duplicate leaf tasks must abort safely");
});

test("yearly archive losslessly preserves empty date headings and 4-space indented code blocks", () => {
  const source = [
    "---",
    "type: timeline",
    "---",
    "",
    "# 2026-12-22",
    "> - [ ] 今年保留项",
    "",
    "# 2024-06-01",
    "",
    "# 2024-05-15",
    "    const indentedCode = 42;",
    "    console.log(indentedCode);",
    "",
  ].join("\n");

  const plan = planYearlyArchive(source, "work/todo-timeline.md", 2026);
  assert.equal(plan.archives.length, 1);
  const merged = buildMergedArchiveContent(null, plan.archives[0], "2026-12-23", "\n");

  assert.ok(merged.includes("# 2024-06-01"), "Empty date heading preserved in archive");
  assert.ok(merged.includes("    const indentedCode = 42;"), "4-space leading indentation preserved verbatim");

  const verified = verifyPersistedArchiveSections(merged, plan.archives[0].archivePath, plan.archives[0].sections);
  assert.equal(verified.size, 2, "Both empty heading section and 4-space code section verified on disk");

  // Yesterday-only default rollover + summary fingerprint conflict check + ISO week-year separation
  const multiDay = [
    "# 2026-12-22",
    "> - [ ] 昨日未完成任务",
    "> [!summary] 每日总结 · 2026-12-22",
    "> 原始总结版本",
    "# 2026-12-10",
    "> - [ ] 更早历史未完成任务",
    "# 2025-01-02",
    "> - [x] 去年第1周任务 ✅ 2025-01-02",
    "# 2025-12-29",
    "> - [x] 2026-W01 跨年周任务 ✅ 2025-12-29",
  ].join("\n");

  const rolledYesterdayOnly = applyRolloverUnfinished(multiDay, "work/todo-timeline.md", "2026-12-23");
  assert.equal(rolledYesterdayOnly.movedCount, 1, "Only yesterday 2026-12-22 rolled over by default");
  const afterRollDoc = parseTimelineDocument(rolledYesterdayOnly.content, "work/todo-timeline.md");
  assert.equal(
    afterRollDoc.days.find((d) => d.date === "2026-12-10")?.rootTasks.length,
    1,
    "Older 2026-12-10 task untouched by yesterday rollover",
  );

  const staleSummaryEdit = applyUpsertDailySummary(
    multiDay,
    "2026-12-22",
    ["被过期快照覆盖"],
    "work/todo-timeline.md",
    "旧的预期总结文本",
  );
  assert.equal(staleSummaryEdit.mutated, false);
  assert.equal(staleSummaryEdit.reason, "fingerprint-mismatch");

  const weekDraft = buildWeeklyReportDraft(parseTimelineDocument(multiDay, "work/todo-timeline.md"), 2026, 1);
  assert.ok(weekDraft.includes("2026-W01 跨年周任务"));
  assert.ok(!weekDraft.includes("去年第1周任务"), "2025-W01 excluded from 2026-W01 report");
});

test("TimelineStoreService never leaks private life track writes into legacy Diary/timeline.thino.md", async () => {
  const files = new Map<string, string>([
    ["Diary/timeline.thino.md", "---\ntype: timeline\n---\n\n# 2026-12-22\n> - [ ] Legacy work item\n"],
  ]);
  const folders = new Set<string>(["Diary"]);

  const makeTFile = (p: string) => ({ path: p, extension: "md" });
  const mockApp = {
    vault: {
      getAbstractFileByPath(p: string) {
        if (files.has(p)) return makeTFile(p);
        if (folders.has(p)) return { path: p };
        return null;
      },
      async createFolder(p: string) {
        folders.add(p);
      },
      async create(p: string, content: string) {
        files.set(p, content);
        return makeTFile(p);
      },
      async cachedRead(file: { path: string }) {
        return files.get(file.path) ?? "";
      },
      async read(file: { path: string }) {
        return files.get(file.path) ?? "";
      },
      async process(file: { path: string }, fn: (raw: string) => string) {
        const next = fn(files.get(file.path) ?? "");
        files.set(file.path, next);
        return next;
      },
    },
  };

  const store = new TimelineStoreService(
    mockApp as never,
    () => false,
    undefined,
    (norm) => norm.toLowerCase() === "work/todo-timeline.md",
  );

  // 1. Private life track does NOT exist yet while Diary/timeline.thino.md exists:
  //    quickAddTask MUST create life/todo-timeline.md and NEVER touch Diary/timeline.thino.md!
  const beforeLegacy = files.get("Diary/timeline.thino.md");
  const addedLife = await store.quickAddTask("life/todo-timeline.md", "私密个人体检预约", {
    dateISO: "2026-12-23",
  });
  assert.equal(addedLife, true);
  assert.equal(files.get("Diary/timeline.thino.md"), beforeLegacy);
  assert.ok(files.has("life/todo-timeline.md"));
  assert.match(files.get("life/todo-timeline.md") ?? "", /私密个人体检预约/);

  // 2. Custom private track path (e.g. personal/todos.md) also creates personal/todos.md without leaking!
  const addedCustomLife = await store.quickAddTask("personal/todos.md", "家庭财务账单", {
    dateISO: "2026-12-23",
  });
  assert.equal(addedCustomLife, true);
  assert.equal(files.get("Diary/timeline.thino.md"), beforeLegacy);
  assert.match(files.get("personal/todos.md") ?? "", /家庭财务账单/);

  // 3. Work track still falls back cleanly to legacy Diary/timeline.thino.md when work/todo-timeline.md is absent
  const addedWork = await store.quickAddTask("work/todo-timeline.md", "发布 XPKM v1.0", {
    dateISO: "2026-12-23",
  });
  assert.equal(addedWork, true);
  assert.equal(files.has("work/todo-timeline.md"), false);
  assert.match(files.get("Diary/timeline.thino.md") ?? "", /发布 XPKM v1\.0/);
});

test("dynamic todoTracks, #todo plain-list extraction, folder-bound track scanning, and dynamic priority sorting", async () => {
  // 1. Legacy migration & custom multi-track normalization
  const migrated = normalizeTodoTracks({
    workTimelinePath: "eng/todos.md",
    lifeTimelinePath: "private/life.md",
    todoTracks: [],
  });
  assert.deepEqual(migrated, [
    { id: "work", label: "工作", path: "eng/todos.md", paths: ["eng/todos.md"] },
    { id: "life", label: "私人", path: "private/life.md", paths: ["private/life.md"] },
  ]);

  // 2. Plain bullet / ordered list extraction under #todo heading & paragraph + status transition
  const studyNote = [
    "---",
    "title: LLM KV Cache 显存优化",
    "updated: 2026-12-23",
    "---",
    "",
    "## 核心结论",
    "- 普通知识要点（非 todo，不应被误识别为待办）",
    "",
    "## 后续实验清单 #todo",
    "- 对比 PagedAttention block=16 与 block=32 吞吐",
    "  - 补充 FP8 量化曲线",
    "- [x] 跑通 vLLM 基准脚本 ✅ 2026-12-22",
    "- [/] 采集 H100 显存峰值火焰图",
    "- [!] 修复长上下文 OOM 边界",
  ].join("\n");

  const files = new Map<string, string>([
    ["study/ai/llm-kv-cache.md", studyNote],
    ["study/secret/blocked-note.md", "## 私密 #todo\n- 绝密事项不应泄露\n"],
  ]);
  const folders = new Set<string>(["study", "study/ai", "study/secret"]);
  const makeTFile = (p: string) => ({
    path: p,
    name: p.split("/").pop() ?? p,
    extension: "md",
    stat: { mtime: Date.parse("2026-12-23T10:00:00Z"), size: (files.get(p) ?? "").length },
  });

  const mockApp = {
    vault: {
      getAbstractFileByPath(p: string) {
        if (files.has(p)) return makeTFile(p);
        if (folders.has(p)) return { path: p };
        return null;
      },
      getMarkdownFiles() {
        return [...files.keys()].map((p) => makeTFile(p));
      },
      async createFolder(p: string) {
        folders.add(p);
      },
      async create(p: string, content: string) {
        files.set(p, content);
        return makeTFile(p);
      },
      async cachedRead(f: { path: string }) {
        return files.get(f.path) ?? "";
      },
      async read(f: { path: string }) {
        return files.get(f.path) ?? "";
      },
      async process(f: { path: string }, fn: (raw: string) => string) {
        const next = fn(files.get(f.path) ?? "");
        files.set(f.path, next);
        return next;
      },
    },
  };

  const store = new TimelineStoreService(
    mockApp as never,
    (rel) => rel.toLowerCase().startsWith("study/secret"),
  );

  const doc = await store.readDocument("study");
  assert.ok(doc, "Folder-bound track document resolved");
  assert.equal(doc.allRootTasks.length, 4, "Extracted 4 #todo items, ignored non-todo & blocked subfolder");
  // Dynamic priority sort: [!] urgent -> [/] doing -> [ ] todo -> [x] done
  assert.deepEqual(
    doc.allRootTasks.map((t) => [t.markerChar, t.cleanText]),
    [
      ["!", "修复长上下文 OOM 边界"],
      ["/", "采集 H100 显存峰值火焰图"],
      [" ", "对比 PagedAttention block=16 与 block=32 吞吐"],
      ["x", "跑通 vLLM 基准脚本"],
    ],
  );

  // Transition plain bullet `- 对比 PagedAttention...` -> `[/]` in study/ai/llm-kv-cache.md
  const plainTask = doc.allRootTasks[2];
  assert.equal(plainTask.filePath, "study/ai/llm-kv-cache.md");
  assert.equal(plainTask.children.length, 1);
  const ok = await store.transitionTaskStatus(plainTask.locator, "/", false);
  assert.equal(ok, true);
  assert.match(files.get("study/ai/llm-kv-cache.md") ?? "", /- \[\/\] 对比 PagedAttention/);

  // Submitting new composer task on folder-bound track writes to study/todo-timeline.md when diaryShards disabled
  const added = await store.quickAddTask("study", "整理 FlashInfer 论文笔记", {
    dateISO: "2026-12-23",
  });
  assert.equal(added, true);
  assert.ok(files.has("study/todo-timeline.md"));
  assert.match(files.get("study/todo-timeline.md") ?? "", /整理 FlashInfer 论文笔记/);
});

test("diary/<period>/YYYY-MM-DD.md sharding preserves freeform diary prose, keeps summary at end, sorts by second-level timestamps, and auto-reorganizes on period switch", async () => {
  const files = new Map<string, string>();
  const folders = new Set<string>(["work", "study", "study/ai"]);
  let clock = Date.parse("2026-12-23T14:00:00Z");

  const makeTFile = (p: string) => ({
    path: p,
    name: p.split("/").pop() ?? p,
    extension: "md",
    stat: { mtime: ++clock, size: (files.get(p) ?? "").length },
  });

  // Seed legacy work/todo-timeline.md to verify automatic split into diary/2026-12/YYYY-MM-DD.md
  files.set(
    "work/todo-timeline.md",
    [
      "---",
      "type: timeline",
      "---",
      "",
      "# 2026-12-22",
      "> [!timeline] 2026/12/22 10:00:00 %% [id::1111222233334444] [type::TODO] %%",
      "> #todo #工作日志",
      "> - [ ] 昨日遗留未完成任务",
      "> \t- [ ] 子项跟进",
      "> - [x] 昨日已完成任务 ✅ 2026-12-22",
      "",
    ].join("\n"),
  );

  // Seed two study notes updated on the SAME day with different second-level timestamps
  files.set(
    "study/ai/older-note.md",
    [
      "---",
      "type: concept",
      "created: 2026-12-01 09:00:00",
      "updated: 2026-12-23 09:15:05",
      "---",
      "## 待办 #todo",
      "- [ ] 较早秒级笔记的待办",
    ].join("\n"),
  );
  files.set(
    "study/ai/newer-note.md",
    [
      "---",
      "type: concept",
      "created: 2026-12-01 09:00:00",
      "updated: 2026-12-23 21:45:58",
      "---",
      "## 待办 #todo",
      "- [ ] 较新秒级笔记的待办",
    ].join("\n"),
  );

  let activePeriod: "month" | "quarter" | "year" | "flat" = "month";

  const mockApp = {
    vault: {
      getAbstractFileByPath(p: string) {
        if (files.has(p)) return makeTFile(p);
        if (folders.has(p)) {
          const prefix = `${p}/`;
          const children = [...files.keys()].filter((k) => k.startsWith(prefix));
          return { path: p, children };
        }
        return null;
      },
      getMarkdownFiles() {
        return [...files.keys()].map((p) => makeTFile(p));
      },
      async createFolder(p: string) {
        folders.add(p);
      },
      async create(p: string, content: string) {
        files.set(p, content);
        return makeTFile(p);
      },
      async delete(af: { path: string }) {
        files.delete(af.path);
        folders.delete(af.path);
      },
      async cachedRead(f: { path: string }) {
        return files.get(f.path) ?? "";
      },
      async read(f: { path: string }) {
        return files.get(f.path) ?? "";
      },
      async process(f: { path: string }, fn: (raw: string) => string) {
        const next = fn(files.get(f.path) ?? "");
        files.set(f.path, next);
        return next;
      },
    },
    fileManager: {
      async renameFile(f: { path: string }, newPath: string) {
        const raw = files.get(f.path) ?? "";
        files.delete(f.path);
        files.set(newPath, raw);
      },
    },
  };

  const store = new TimelineStoreService(
    mockApp as never,
    () => false,
    undefined,
    undefined,
    () => ({ enabled: true, splitPeriod: activePeriod }),
  );

  // 1. Reorganize legacy work/todo-timeline.md into work/diary/2026-12/2026-12-22.md
  const mig = await store.reorganizeTimelineToDiary("work", "month");
  assert.equal(mig.splitDays, 1);
  assert.equal(files.has("work/todo-timeline.md"), false, "Legacy static todo-timeline.md removed after split");
  assert.equal(files.has("work/diary/2026-12/2026-12-22.md"), true);

  // 2. Write freeform diary prose + non-todo bullets into 2026-12-23.md, then upsert summary & quick-add task
  files.set(
    "work/diary/2026-12/2026-12-23.md",
    [
      "---",
      "type: timeline",
      "created: 2026-12-23 08:30:00",
      "updated: 2026-12-23 08:35:00",
      "tags:",
      "  - timeline",
      "  - diary",
      "---",
      "",
      "# 2026-12-23",
      "",
      "## 随想记录",
      "今天调试了渲染管线气泡，记两条非 todo 的观察：",
      "- 观察一：不应被当成 todo",
      "- [ ] 普通阅读摘录复选框（无待办标签锚点，不应混入待办面板）",
      "",
    ].join("\n"),
  );

  await store.upsertDailySummary("work", "2026-12-23", [
    "**今日完成 (1)**：完成调试",
    "**进行中 (0)**：无",
    "**核心推进 / 卡点**：",
    "**明日计划 (1)**：继续压测",
  ]);
  await store.quickAddTask("work", "新增今日正式待办项", { dateISO: "2026-12-23" });

  const raw23 = files.get("work/diary/2026-12/2026-12-23.md") ?? "";
  assert.ok(
    raw23.indexOf("新增今日正式待办项") < raw23.indexOf("> [!summary] 每日总结 · 2026-12-23"),
    "Daily summary stays anchored at the very end of the diary file even after adding new tasks",
  );

  // 3. Cross-file rollover moves unfinished task from 2026-12-22.md into 2026-12-23.md
  const rolled = await store.rolloverUnfinished("work", "2026-12-23");
  assert.equal(rolled, 1);

  const workDoc = await store.readDocument("work");
  assert.ok(workDoc);
  const day23 = workDoc.days.find((d) => d.date === "2026-12-23");
  assert.ok(day23);
  assert.equal(day23.hasDiaryProse, true, "Detects freeform diary prose alongside #todo");
  assert.deepEqual(
    day23.rootTasks.map((t) => t.cleanText),
    ["新增今日正式待办项", "昨日遗留未完成任务"],
    "Only #todo-anchored tasks are extracted; non-todo diary bullets are ignored",
  );

  // A root under a legacy timestamp remains a root after rollover into an existing list.
  const prev = "work/diary/2026-12/2026-12-22.md";
  files.set(prev, files.get(prev) + "\n## MEMO\n- 09:20 #todo\n\t- [ ] 跨日事项\n\t\t- [ ] 子项\n");
  store.invalidateCache(prev);
  assert.equal(await store.rolloverUnfinished("work", "2026-12-23"), 1);
  const carried = (await store.readDocument("work"))?.days.find(d => d.date === "2026-12-23")
    ?.rootTasks.find(t => t.cleanText === "跨日事项");
  assert.equal(carried?.children[0]?.cleanText, "子项");
  assert.ok(files.get(prev)?.includes("- 09:20 #todo"));
  assert.equal(await store.quickAddTask("work", "- 10:12 #todo", { dateISO: "2026-12-24" }), false);
  assert.equal(files.has("work/diary/2026-12/2026-12-24.md"), false);

  // 4. Switch splitPeriod from 'month' -> 'quarter' -> auto-reorganizes existing diary files!
  activePeriod = "quarter";
  const reorgQ = await store.reorganizeTimelineToDiary("work", "quarter");
  assert.equal(reorgQ.movedFiles, 2);
  assert.equal(files.has("work/diary/2026-q4/2026-12-23.md"), true);
  assert.equal(files.has("work/diary/2026-q4/2026-12-22.md"), true);
  assert.equal(files.has("work/diary/2026-12/2026-12-23.md"), false);

  // 5. Second-level YAML `updated` sorting on folder-bound track (`21:45:58` floats above `09:15:05`)
  const studyDoc = await store.readDocument("study");
  assert.ok(studyDoc);
  assert.deepEqual(
    studyDoc.allRootTasks.map((t) => t.cleanText),
    ["较新秒级笔记的待办", "较早秒级笔记的待办"],
  );
});

test("onlyDiary restricts primary directory to diary/ while exempting additional appended folders and files", async () => {
  assert.deepEqual(resolveTrackScanPaths(["work"], true), ["work/diary"]);
  assert.deepEqual(resolveTrackScanPaths(["life/diary"], true), ["life/diary"]);
  assert.deepEqual(
    resolveTrackScanPaths(["work", "work/project-aurora", "inbox", "work/roadmap.md"], true),
    ["work/diary", "work/project-aurora", "inbox", "work/roadmap.md"],
  );
  assert.deepEqual(
    resolveTrackScanPaths(["work", "work/project-aurora"], false),
    ["work", "work/project-aurora"],
  );

  const files = new Map<string, string>([
    ["work/diary/@INDEX.md", "# 日记\n## 示例 #todo\n- [ ] 索引页示例"],
    ["work/diary/2026-12/@INDEX.md", "# 十二月\n## 示例 #todo\n- [ ] 月份索引示例"],
    [
      "work/diary/2026-12/2026-12-23.md",
      [
        "---",
        "type: diary",
        "created: 2026-12-23 09:00:00",
        "updated: 2026-12-23 09:05:00",
        "---",
        "# 2026-12-23",
        "## 今日待办",
        "",
        "#todo #工作日志",
        "",
        "- [ ] 日记目录中的正式待办",
      ].join("\n"),
    ],
    [
      "work/architecture/ignored-subnote.md",
      [
        "---",
        "type: concept",
        "updated: 2026-12-23 10:00:00",
        "---",
        "## 待办 #todo",
        "- [ ] 未豁免子目录中的待办（应被 onlyDiary 忽略）",
      ].join("\n"),
    ],
    [
      "work/project-aurora/exempted-roadmap.md",
      [
        "---",
        "type: concept",
        "updated: 2026-12-23 11:00:00",
        "---",
        "## 待办 #todo",
        "- [ ] 额外追加豁免目录中的项目待办",
      ].join("\n"),
    ],
  ]);

  const makeTFile = (p: string) => ({
    path: p,
    name: p.split("/").pop() ?? p,
    extension: "md",
    stat: { mtime: Date.parse("2026-12-23T12:00:00Z"), size: (files.get(p) ?? "").length },
  });

  const mockApp = {
    vault: {
      getAbstractFileByPath(p: string) {
        if (files.has(p)) return makeTFile(p);
        if (["work", "work/diary", "work/project-aurora", "work/architecture"].includes(p)) {
          return { path: p };
        }
        return null;
      },
      getMarkdownFiles() {
        return [...files.keys()].map((p) => makeTFile(p));
      },
      async cachedRead(f: { path: string }) {
        return files.get(f.path) ?? "";
      },
      async read(f: { path: string }) {
        return files.get(f.path) ?? "";
      },
    },
  };

  const store = new TimelineStoreService(mockApp as never, () => false);

  // Without exemption: only work/diary is scanned
  const strictDoc = await store.readDocument(resolveTrackScanPaths(["work"], true));
  assert.deepEqual(
    strictDoc?.allRootTasks.map((t) => t.cleanText),
    ["日记目录中的正式待办"],
  );
  const timelineDoc = await store.readDocument(["work/todo-timeline.md"]);
  assert.deepEqual(timelineDoc?.allRootTasks.map(t => t.cleanText), ["日记目录中的正式待办"]);

  // With appended exempted folder `work/project-aurora`: aggregates diary + exempted folder, still ignores `work/architecture`
  const exemptedDoc = await store.readDocument(
    resolveTrackScanPaths(["work", "work/project-aurora"], true),
  );
  assert.deepEqual(
    exemptedDoc?.allRootTasks.map((t) => t.cleanText),
    ["额外追加豁免目录中的项目待办", "日记目录中的正式待办"],
  );

  // Verify realpath boundary cache works and still blocks traversal & blocked_paths
  clearRealpathBoundaryCache();
  assertVaultRealpathBoundary(process.cwd(), "package.json", (r) => r.startsWith("@local"));
  assert.throws(() =>
    assertVaultRealpathBoundary(process.cwd(), "@local/config.yaml", (r) => r.startsWith("@local")),
  );
});

const diaryListPath = "study/diary/2025-04/2025-04-05.md";
const parseDiaryList = (raw: string) => parseTimelineDocument(raw, diaryListPath, {
  strictTodoAnchor: true,
  allowPlainTodoLists: true,
});

test("diary metadata bullets alone never create tasks", () => {
  for (const raw of ["- #todo", "- 02:13 #todo", "- 02:19:17 #todo #学习", "#todo\n- 02:23:35"]) {
    const doc = parseDiaryList(raw);
    assert.equal(doc.allTasks.length, 0, raw);
    assert.equal(doc.allRootTasks.length, 0, raw);
  }
});

test("a later time resets local tags; explicit legacy re-anchoring preserves the original task", () => {
  const legacy = "- 02:19:17 #todo\r\n- 02:23:35\r\n\t- [x] 核对示例";
  assert.equal(parseDiaryList(legacy).allTasks.length, 0);
  const raw = legacy.replace("02:23:35", "02:23:35 #todo");
  const doc = parseDiaryList(raw);
  assert.equal(doc.allTasks.length, 1);
  assert.equal(doc.allRootTasks.length, 1);
  const [task] = doc.allRootTasks;
  assert.equal(task.cleanText, "核对示例");
  assert.equal(task.status, "done");
  assert.equal(task.depth, 0);
  assert.deepEqual(task.tags, ["#todo"]);
  assert.equal(task.timestamp, "2025-04-05 02:23:35");
  assert.deepEqual(doc.days[0].entries.map(e => e.timePart), ["02:23:35"]);
  assert.equal(task.lineNumber, 2);
  assert.deepEqual(task.locator.parentFingerprints, []);
  const edit = applyTaskStatusTransition(raw, diaryListPath, task.locator, " ", "2025-04-05");
  assert.equal(edit.content, raw.replace("[x]", "[ ]"), "write back the checkbox only");
});

test("minute precision and tag-only bullets supply time and labels without swallowing real subtasks", () => {
  for (const header of ["- #todo #学习\n- 02:13", "- 02:13 #todo #学习"]) {
    const doc = parseDiaryList(header + "\n  - [/] 整理笔记\n    - [x] 核对插图\n  - [ ] 归档");
    assert.deepEqual(doc.allRootTasks.map(t => [t.cleanText, t.status, t.depth]), [
      ["整理笔记", "doing", 0], ["归档", "todo", 0],
    ]);
    assert.equal(doc.allTasks.length, 3);
    assert.equal(doc.allRootTasks[0].children[0].cleanText, "核对插图");
    assert.equal(doc.allRootTasks[0].children[0].depth, 1);
    for (const task of doc.allTasks) {
      assert.equal(task.timestamp, "2025-04-05 02:13:00");
      assert.deepEqual(task.tags, ["#todo", "#学习"]);
    }
  }
});

test("ordinary tasks with words alongside tags or times still appear in the sidebar", () => {
  const doc = parseDiaryList("#todo\n- 普通列表项\n- 02:13 核对目录\n- #todo 完成复查\n- [ ] 02:20 提交记录");
  assert.deepEqual(doc.allRootTasks.map(t => t.cleanText), [
    "普通列表项", "02:13 核对目录", "#todo 完成复查", "02:20 提交记录",
  ]);
});

test("only an explicit todo scope turns diary entries into tasks", () => {
  const doc = parseDiaryList("- 10:00\n  - [ ] 普通备忘\n- 10:15 #todo\n  - [ ] 复习\n## 随记\n- 10:20\n  - [ ] 个人记录");
  assert.deepEqual(doc.allTasks.map(t => t.cleanText), ["复习"]);
});

test("quick add consumes MEMO markers without creating empty tasks or time groups", () => {
  const options = { filePath: diaryListPath };
  const add = (input: string) => applyQuickAddTask("## MEMO\n", "2025-04-05", input, options);
  assert.equal(add("- 10:15 #todo\n- 10:20").mutated, false);
  const doc = parseDiaryList(add("- 10:15 #todo #示例\n- 10:20\n\t- [x] 复查").content);
  assert.equal(doc.allTasks.length, 1);
  assert.equal(doc.allTasks[0].timestamp, "2025-04-05 10:20:00");
  assert.equal(doc.allTasks[0].status, "done");
  assert.deepEqual(doc.allTasks[0].tags, ["#todo"]);
});

test("equal text at different times can be edited safely, identical siblings remain ambiguous", () => {
  const raw = "#todo\n- 10:10\n  - [ ] 巡检\n- 10:30\n  - [ ] 巡检";
  const second = parseDiaryList(raw).allRootTasks[1];
  const edit = (text: string) => applyTaskStatusTransition(text, diaryListPath, second.locator, "/");
  assert.equal(edit(raw).content, raw.replace("10:30\n  - [ ]", "10:30\n  - [/]"));
  assert.equal(edit(raw + "\n  - [ ] 巡检").mutated, false);
});

test("multi-timestamp diary blocks append to last block without timestamp, create new block with timestamp, sort chronologically, and support Ctrl multi-tag & diary template", async () => {
  // 1. Composer timestamp snippet insertion (empty, on pure #tag line -> below #tag, or mid-list)
  const insEmpty = insertComposerTimestampSnippet("", 0, 0, "2026-12-23 09:30:15");
  assert.equal(insEmpty.value, "2026-12-23 09:30:15\n- [ ] ");

  const insBelowTag = insertComposerTimestampSnippet("#todo #工作日志", 11, 11, "2026-12-23 09:30:15");
  assert.equal(insBelowTag.value, "#todo #工作日志\n2026-12-23 09:30:15\n- [ ] ");

  const insMid = insertComposerTimestampSnippet(
    "- [ ] 上午第一项",
    11,
    11,
    "2026-12-23 15:40:22",
  );
  assert.equal(insMid.value, "- [ ] 上午第一项\n\n2026-12-23 15:40:22\n- [ ] ");

  // 2. Write local tags on the timestamp and skip empty template placeholders,
  // and sorts BOTH `entries` AND same-day `day.rootTasks` chronologically ascending!
  const diaryPath = "work/diary/2026-12/2026-12-23.md";
  let content = [
    "---",
    "type: diary",
    "created: 2026-12-23 00:20:00",
    "---",
    "",
    "## 待办清单",
    "",
    "#todo",
    "",
    "2026-12-23 00:20:00",
    "",
    "- [ ] ",
  ].join("\n");

  // Empty template cursor placeholder `- [ ] ` must NOT emit a ghost blank TodoTask!
  const emptyCheckDoc = parseTimelineDocument(content, diaryPath, {
    strictTodoAnchor: true,
    allowPlainTodoLists: true,
    defaultDate: "2026-12-23",
  });
  assert.equal(emptyCheckDoc.allRootTasks.length, 0, "Empty template `- [ ] ` placeholder is ignored");

  const r1 = applyQuickAddTask(content, "2026-12-23", "#todo #工作日志\n2026-12-23 00:21:01\n- [ ] 打通日历时间轴的创建逻辑", {
    filePath: diaryPath,
  });
  content = r1.content;
  assert.ok(
    content.includes("\n2026-12-23 00:21:01 #工作日志\n") && !content.includes("#todo #工作日志"),
    "Writes local tags on the timestamp and removes redundant #todo",
  );
  assert.ok(!/^\s*-\s+\[\s\]\s*$/m.test(content), "Cleans empty `- [ ] ` placeholder on quickAdd");

  // Second later timestamp (`00:21:49`) followed by untimestamped append (`测试2`)
  const r2 = applyQuickAddTask(content, "2026-12-23", "2026-12-23 00:21:49\n- [ ] 测试1", {
    filePath: diaryPath,
  });
  content = r2.content;
  const r2b = applyQuickAddTask(content, "2026-12-23", "测试2", {
    filePath: diaryPath,
  });
  content = r2b.content;

  // Submitting WITH an earlier morning timestamp (`00:15:00`) still sorts same-day tasks chronologically ascending!
  const r3 = applyQuickAddTask(content, "2026-12-23", "2026-12-23 00:15:00\n#todo #xpkm\n- [ ] 早上补记的任务", {
    filePath: diaryPath,
  });
  content = r3.content;

  const parsed = parseTimelineDocument(content, diaryPath, {
    strictTodoAnchor: true,
    allowPlainTodoLists: true,
    defaultDate: "2026-12-23",
  });
  const mergedSingle = TimelineStoreService;
  assert.ok(mergedSingle);
  assert.equal(parsed.days.length, 1);
  const entries = parsed.days[0].entries;
  assert.equal(entries.length, 3, "Splits into 3 distinct timestamp entries");
  assert.equal(entries[0].timePart, "00:15:00", "Chronologically sorted: 00:15:00 comes first");
  assert.deepEqual(entries[0].tags, ["#todo", "#xpkm"], "Merges standalone and local tags");
  assert.deepEqual(entries[0].rootTasks.map((t) => t.cleanText), ["早上补记的任务"]);
  assert.equal(entries[1].timePart, "00:21:01", "00:21:01 comes second");
  assert.deepEqual(entries[1].tags, ["#todo", "#工作日志"]);
  assert.equal(entries[2].timePart, "00:21:49", "00:21:49 comes third");
  assert.deepEqual(entries[2].rootTasks.map((t) => t.cleanText), ["测试1", "测试2"]);

  // Verify `mergeAndSortTimelineDocuments` (used by sidebar feed!) keeps same-day `day.rootTasks` chronologically ascending!
  const mockStore = new TimelineStoreService(
    {
      vault: {
        getAbstractFileByPath: (p: string) => (p === diaryPath ? { path: diaryPath, extension: "md", stat: { mtime: 1, size: content.length } } : null),
        getMarkdownFiles: () => [{ path: diaryPath, name: "2026-12-23.md", extension: "md", stat: { mtime: 1, size: content.length } }],
        cachedRead: async () => content,
        read: async () => content,
      },
    } as never,
    () => false,
  );
  const mergedDoc = await mockStore.readDocument(diaryPath);
  assert.deepEqual(
    mergedDoc?.days[0]?.rootTasks.map((t) => t.cleanText),
    ["早上补记的任务", "打通日历时间轴的创建逻辑", "测试1", "测试2"],
    "Sidebar feed same-day tasks assemble in chronological ascending order (00:15 -> 00:21:01 -> 00:21:49)",
  );

  // 3. Ctrl+Click multi-select tag chips & plain click switch / cancel
  let sel: string[] = [];
  sel = computeNextSelectedTags(sel, "#xpkm", false);
  assert.deepEqual(sel, ["#xpkm"]);
  sel = computeNextSelectedTags(sel, "#aurora", true); // Ctrl+Click adds #aurora
  assert.deepEqual(sel, ["#xpkm", "#aurora"]);
  assert.equal(matchesSelectedTags(["#aurora"], sel, false), true);
  assert.equal(matchesSelectedTags(["#aurora"], sel, true), false);
  sel = computeNextSelectedTags(sel, "#xpkm", true); // Ctrl+Click removes single #xpkm
  assert.deepEqual(sel, ["#aurora"]);
  sel = computeNextSelectedTags(["#xpkm", "#aurora"], "#rendering", false); // Plain click cancels previous & switches to single
  assert.deepEqual(sel, ["#rendering"]);
  sel = computeNextSelectedTags(sel, "#rendering", false); // Plain click on sole active tag cancels back to All
  assert.deepEqual(sel, []);

  // 4. Diary template variable rendering & openOrCreateDiaryForDate
  const renderedTpl = renderDiaryTemplateVariables(
    "# {{date:YYYY-MM-DD}} ({{date:dddd}})\n[timeline{{date:DDD}}::timeline]\n{{date:YYYY-MM-DD}} {{time:HH:mm:ss}}",
    "2026-12-23",
    new Date(2026, 11, 23, 23, 15, 9),
    "工作",
  );
  assert.match(renderedTpl, /# 2026-12-23 \(星期三\)/);
  assert.match(renderedTpl, /\[timeline357::timeline\]/);
  assert.match(renderedTpl, /2026-12-23 23:15:09/);
});

test("TemplateScriptEngine natively executes <% tp.* %>, <%* control flow %>, tp.file.include, tp.file.cursor, and @templates/scripts/*.js user scripts", async () => {
  const { TemplateScriptEngine } = await import("../src/services/template-engine.ts");
  const vaultMap = new Map<string, string>([
    ["@attachments/banners/aurora-sky.jpg", "BIN"],
    [
      "@templates/partials/footer.md",
      "> 模块归属：<% tp.file.folder(true) %>",
    ],
    [
      "@templates/scripts/greet.js",
      "module.exports = function(name) { return '你好，' + name + ' (' + tp.date.now('MMMM DD dddd') + ')'; };",
    ],
  ]);

  const mockApp = {
    vault: {
      getFiles: () =>
        [...vaultMap.keys()].map((p) => ({
          path: p,
          basename: p.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "",
          extension: p.split(".").pop() ?? "",
        })),
      getMarkdownFiles: () =>
        [...vaultMap.keys()]
          .filter((p) => p.endsWith(".md"))
          .map((p) => ({
            path: p,
            basename: p.split("/").pop()?.replace(/\.md$/, "") ?? "",
            extension: "md",
          })),
      getAbstractFileByPath: (p: string) =>
        vaultMap.has(p)
          ? {
              path: p,
              basename: p.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "",
              extension: p.split(".").pop() ?? "",
            }
          : null,
      cachedRead: async (f: { path: string }) => vaultMap.get(f.path) ?? "",
    },
  };

  const engine = new TemplateScriptEngine(mockApp as never, (p) => p.startsWith("private/"));
  const tpl = [
    "---",
    'uid: <% tp.date.now("YYYYMMDDHHmm") %>',
    'banner: "<% tp.user.getrandomImage("attachment/banner") %>"',
    "cssclass: mynote,noyaml",
    "---",
    '<%-* const kind = "work"; if (kind === "work") { -%>',
    '<% tp.user.greet("XPKM") %>',
    "<%-* } -%>",
    "[timeline{{date:DDD}}::timeline]",
    "- [ ] <% tp.file.cursor() %>",
    '<%- tp.file.include("[[footer]]") -%>',
  ].join("\n");

  const res = await engine.evaluateTemplate(tpl, {
    targetPath: "work/diary/2026-12/2026-12-23.md",
    dateISO: "2026-12-23",
    now: new Date(2026, 11, 23, 9, 5, 0),
  });

  assert.match(res.content, /uid: 202612230905/);
  assert.match(res.content, /banner: "@attachments\/banners\/aurora-sky\.jpg"/);
  assert.match(res.content, /cssclasses: \[mynote, noyaml\]/);
  assert.match(res.content, /你好，XPKM \(十二月 23 星期三\)/);
  assert.match(res.content, /\[timeline357::timeline\]/);
  assert.match(res.content, /> 模块归属：work\/diary\/2026-12/);
  assert.ok(res.cursorOffset !== null && res.cursorOffset > 0);
});
