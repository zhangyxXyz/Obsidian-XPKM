import test from "node:test";
import assert from "node:assert/strict";
import {
  applyMemoAction, applyQuickAddTask, buildDailySummaryDraftLines, buildWeeklyReportDraft,
  createDiaryDailySkeleton, mergeAndSortTimelineDocuments, parseTimelineDocument,
} from "../src/services/timeline-store.ts";
import { memoCardLine } from "../src/utils/markdown.ts";

const day = "2026-12-24";
const path = "work/diary/2026-12/2026-12-24.md";
const parse = (src: string) => parseTimelineDocument(src, path);

test("memo cards hide standalone and trailing block IDs without changing source or block links", () => {
  const lines = ["- First ^one-2", "- Second", "", "^abc123", "`^literal`", "[[Note#^abc123]]", "x^2", "\\^escaped", "^not an ID"];
  const memo = parse(["#memo", "09:00:00", ...lines].join("\n")).allMemos[0];
  assert.deepEqual(memo.bodyLines.map(memoCardLine).filter(Boolean), ["- First", "- Second", ...lines.slice(4)]);
  assert.deepEqual(memo.bodyLines, lines);
  assert.deepEqual(memo.rawLines.slice(1), lines);
});

const example = [
  "## 📋 待办清单", "", "#todo #工作日志", "", "09:00:00 #xpkm",
  "- [ ] 优化", "", "- [x] 测试", "", "10:01:00", "- [ ] 发布",
  "## 💡 MEMO", "", "#memo", "", "11:20:00 #idea #待整理", "- 初步想法", "- 继续补充",
  "", "12:00:00", "- [ ] 手写的普通复选框", "12:30 #todo", "- [ ] 显式任务",
  "13:00", "- 新记录", "14:00:00", "", "## 每日总结", "> [!summary] 每日总结", "> 原话",
].join("\r\n");

test("standalone type lines persist across timestamps, local tags and memo items do not leak", () => {
  const doc = parse(example);
  assert.deepEqual(doc.allTasks.map(t => t.tags), [
    ["#todo", "#工作日志", "#xpkm"], ["#todo", "#工作日志", "#xpkm"], ["#todo", "#工作日志"], ["#todo"],
  ]);
  assert.deepEqual(doc.allMemos.map(m => [m.timePart, m.tags, m.pending, m.bodyLines.length]), [
    ["11:20:00", ["#memo", "#idea", "#待整理"], true, 2],
    ["12:00:00", ["#memo"], false, 1], ["13:00:00", ["#memo"], false, 1],
  ]);
  assert.equal(doc.days[0].summaries[0].bodyLines[0], "原话");
  const merged = mergeAndSortTimelineDocuments([doc], "work");
  assert.equal(merged.allMemos.length, 3);
  assert.ok(merged.allTags.includes("#idea"));
  assert.ok(buildDailySummaryDraftLines(merged, day).some(s => s.includes("速记 (3)") && s.includes("待整理 1")));
  assert.match(buildWeeklyReportDraft(merged, 2026, 52), /本周速记 \(3\) · 待整理 1/);
});

test("timestamps alone never turn ordinary later records into tasks, even with no intervening blank", () => {
  for (const sep of ["\n", "\n\n", "\n\n\n\n"]) {
    const doc = parse("## 随记\n- 09:00:00 #todo #a\n  - [ ] 一\n  - [ ] 二" + sep + "- 11:00:00\n  - [ ] 三");
    assert.deepEqual(doc.allTasks.map(t => t.cleanText), ["一", "二"]);
  }
  assert.equal(parse("### 清单\n#todo\n- 任务\n#### 说明\n- 一般清单").allTasks.length, 1);
});

test("technical checklists under a notes heading stay outside both daily feeds", () => {
  const notes = "## 笔记\n### API 清单\n- [ ] 参数\n  - [x] 类型\n### 代码检查\n- [ ] 接口";
  for (const prefix of ["#todo\n- [x] 任务", "#memo\n- 速记", "## 💡 MEMO\n- [ ] 表单"]) {
    const doc = parse(prefix + "\n" + notes);
    assert.deepEqual(doc.allTasks.map(t => t.cleanText), prefix.startsWith("#todo") ? ["任务"] : []);
    assert.deepEqual(doc.allMemos.map(m => m.bodyLines), prefix.startsWith("#memo") ? [["- 速记"]] : []);
  }
});

test("memo actions guard stale source, keep notes and line endings and never convert twice", () => {
  const m = parse(example).allMemos[0];
  assert.equal(applyMemoAction("# 标题\n" + example, m, "flag").mutated, false);
  assert.equal(applyMemoAction(example.replace("继续补充", "改动"), m, "todo").mutated, false);
  const out = applyMemoAction(example, m, "unflag");
  assert.equal(out.content, example.replace(" #待整理", ""));
  assert.equal(applyMemoAction(out.content, parse(out.content).allMemos[0], "flag").content, example);
  const moved = applyMemoAction(example, m, "todo");
  const doc = parse(moved.content);
  assert.equal(doc.allMemos.length, 3);
  assert.ok(doc.allMemos[0].tags.includes("#已转待办"));
  assert.equal(doc.allMemos[0].pending, false);
  assert.equal(doc.allTasks.length, 5);
  assert.ok(doc.allTasks.some(t => t.cleanText === "初步想法" && t.tags.includes("#idea")));
  assert.ok(moved.content.includes("- 初步想法\r\n- 继续补充"));
  assert.doesNotMatch(moved.content, /(?<!\r)\n/);
  assert.equal(applyMemoAction(moved.content, doc.allMemos[0], "todo").mutated, false);
});

test("new diary uses distinct empty sections, filtering excludes placeholders and fenced examples", () => {
  const empty = createDiaryDailySkeleton(day);
  assert.match(empty, /## 📋 待办清单\n\n#todo\n\n## 💡 MEMO\n\n#memo\n\n## 每日总结/);
  assert.equal(parse(empty).allTasks.length, 0);
  assert.equal(parse(empty).allMemos.length, 0);
  const src = "#memo\n- 记录一\n  - 细节\n- 记录二\n\n~~~md\n#todo\n- [ ] 示例\n~~~";
  const doc = parse(src);
  assert.equal(doc.allMemos.length, 2);
  assert.equal(doc.allTasks.length, 0);
  const added = applyQuickAddTask(empty, day, day + " 15:00:00 #memo #idea\n- 灵感", { filePath: path });
  assert.equal(parse(added.content).allMemos.length, 1);
  assert.equal(parse(added.content).allTasks.length, 0);
  assert.match(added.content, /15:00:00 #idea\n\n- 灵感/);
});
