import assert from "node:assert/strict";
import test from "node:test";
import { writeDiaryEntry } from "../src/services/diary-writer.ts";
import { applyMemoAction, parseTimelineDocument } from "../src/services/timeline-store.ts";

const day = "2026-12-24";
const options = {
  filePath: `work/diary/2026-12/${day}.md`,
  now: new Date(2026, 11, 30, 22, 26, 4),
};
const todo = "## 📋 待办清单\n\n#todo";
const memo = "## 💡 MEMO\n\n#memo";
const summary = "## 📊 每日总结\n\n> [!summary] 每日总结\n> 保留原文\n";

function write(base: string, input: string, kind: "todo" | "memo" = "todo") {
  const result = writeDiaryEntry(base, day, input, { ...options, kind });
  assert.equal(result.mutated, true);
  return result.content;
}

test("mixed drafts land in typed sections before the summary and never copy type tags into timestamps", () => {
  const original = "# 当日日记\n\n" + summary;
  const result = write(original, [
    "2026-12-24 09:00:00 #memo #xpkm",
    "- 收集想法",
    "  - 相关材料",
    "10:00 #todo #work",
    "- [ ] 检查结果",
    "  - [x] 核对路径",
    "11:00 #memo #待整理",
    "补一条记录",
  ].join("\n"));
  assert.equal(result, [
    "# 当日日记", todo, day + " 10:00:00 #work", "- [ ] 检查结果\n  - [x] 核对路径",
    memo, day + " 09:00:00 #xpkm", "- 收集想法\n  - 相关材料", day + " 11:00:00 #待整理",
    "- 补一条记录", summary,
  ].join("\n\n"));
});

test("untimed additions compare only the last physical group and use the selected date for tag changes", () => {
  const original = todo + " #工作日志\n\n14:00:00\n\n- [ ] 较晚的记录\n\n09:00:00 #work #xpkm\n\n- [ ] 原记录";
  const joined = write(original, "#todo #工作日志 #xpkm #work\n- [ ] 同类任务");
  assert.equal(joined, original + "\n- [ ] 同类任务");
  const split = write(joined, "- [ ] 普通任务");
  assert.equal(split, joined + "\n\n2026-12-24 22:26:04\n\n- [ ] 普通任务");
  const same = write(split, "直接追加");
  assert.equal(same, split + "\n- [ ] 直接追加");
  assert.equal(write(same, "#study\n新类型"), same + "\n\n2026-12-24 22:26:04 #study\n\n- [ ] 新类型");
});

test("the first untimed item needs no clock and does not add a default track tag", () => {
  assert.equal(write(todo, "开始整理"), todo + "\n\n- [ ] 开始整理");
  assert.equal(write(memo, "随手记录", "memo"), memo + "\n\n- 随手记录");
  const first = write(memo, "#memo #待整理\n- 想法");
  assert.equal(first, memo + "\n\n- 想法 #待整理");
  assert.equal(write(first, "#memo #待整理\n- 补充"), first + "\n- 补充 #待整理");
  assert.equal(write(first, "#memo\n- 普通速记"), first + "\n- 普通速记");
});

test("untimed memo status belongs to one root item, never to the shared category or a sibling", () => {
  const first = write(memo, "#memo #idea #待整理\n- 想法\n  - 细节\n- 另一条");
  const raw = write(first, "#memo #idea\n- 普通速记");
  assert.equal(raw, memo + "\n\n#idea\n\n- 想法 #待整理\n  - 细节\n- 另一条 #待整理\n- 普通速记");
  const parse = (source: string) => parseTimelineDocument(source, options.filePath).allMemos;
  const entries = parse(raw);
  assert.deepEqual(entries.map(m => m.pending), [true, true, false]);
  assert.deepEqual(entries[0].rawLines, ["- 想法 #待整理", "  - 细节"]);
  const off = applyMemoAction(raw, entries[0], "unflag");
  assert.equal(off.mutated, true);
  assert.deepEqual(parse(off.content).map(m => m.pending), [false, true, false]);
  const on = applyMemoAction(off.content, parse(off.content)[0], "flag");
  assert.equal(on.content, raw);
  assert.ok(parse(on.content).every(m => m.tags.includes("#idea")));
});

test("a second category never borrows the first group's tags or pending status", () => {
  const result = write(todo + "\n\n" + memo, [
    "#memo #idea", "- 普通速记", "#memo #render #待整理", "- 资料", "#memo", "- 阅读",
    "#todo #work", "- [ ] 会议", "#todo #study", "- [ ] 翻译", "#todo", "- [ ] 回复",
  ].join("\n"));
  const parsed = parseTimelineDocument(result, options.filePath);
  assert.deepEqual(parsed.allMemos.map(m => m.tags), [["#memo", "#idea"], ["#memo", "#render", "#待整理"], ["#memo"]]);
  assert.deepEqual(parsed.allTasks.map(t => t.tags), [["#todo", "#work"], ["#todo", "#study"], ["#todo"]]);
  const prev = write(memo, "10:00 #memo\n- 已有内容 #待整理");
  const added = write(prev, "#memo\n- 新内容");
  assert.deepEqual(parseTimelineDocument(added, options.filePath).allMemos.map(m => m.pending), [true, false]);
});

test("typing tags on either side of an old timestamp normalizes the clock and resets local tags at the next one", () => {
  const result = write("## 调试日志 #todo #工作日志", [
    "#todo #工作日志 #xpkm",
    "- 08:10",
    "\t- [x] 调试",
    "\t\t- [ ] 子项",
    "09:30:00",
    "#todo #review",
    "- [/] 复核",
    "10:00:00 #过时分类",
    "11:00:00",
    "- [ ] 整理",
  ].join("\n"));
  assert.equal(result, [
    "## 调试日志 #todo #工作日志",
    day + " 08:10:00 #xpkm",
    "- [x] 调试\n\t- [ ] 子项",
    day + " 09:30:00 #review",
    "- [/] 复核",
    day + " 11:00:00",
    "- [ ] 整理",
  ].join("\n\n"));
});

test("legacy mixed MEMO timestamps are neither a task destination nor a reason to reclassify old notes", () => {
  const old = "## 💡 MEMO\n\n- 02:19 #todo\n\t- [x] 历史待办\n- 02:25\n\t- 原始速记";
  const result = write(old + "\n\n" + summary, "10:00 #todo\n新建任务\n11:00 #memo\n新建速记");
  assert.equal(result, [
    todo, day + " 10:00:00", "- [ ] 新建任务", old, "#memo", day + " 11:00:00", "- 新建速记", summary,
  ].join("\n\n"));
});

test("fenced examples, old placeholders, CRLF, and other sections keep their original text", () => {
  const prefix = "\uFEFF---\r\ntags: [diary]\r\n---\r\n\r\n~~~md\r\n## 待办\r\n#todo\r\n- [ ] \r\n~~~\r\n";
  const old = "## 待办清单\r\n\r\n#todo\r\n\r\n2026-12-24 08:00:00\r\n\r\n- [ ] \r\n\r\n";
  const suffix = "## 今天的随笔\n- [ ] \n\n" + summary;
  assert.equal(write(prefix + old + suffix, "09:00 #todo\n- [ ] 核对"),
    prefix + "## 待办清单\r\n\r\n#todo\r\n\r\n2026-12-24 09:00:00\r\n\r\n- [ ] 核对\r\n\r\n" + suffix);
  const sample = "~~~md\n#todo\n\n14:00:00\n- [ ] 样例\n~~~";
  assert.equal(write(memo, "12:00 #memo\n- 代码示例\n" + sample), memo + "\n\n" + day + " 12:00:00\n\n- 代码示例\n" + sample);
});

test("empty placeholders, tags or timestamps never mutate the diary", () => {
  for (const draft of ["", "- ", "#memo #待整理\n-", "11:00 #todo\n- [ ] ", "10:00 #memo\n-\n12:00 #todo\n- [ ]"]) {
    assert.deepEqual(writeDiaryEntry("原文", day, draft, options), {
      mutated: false, content: "原文", reason: "empty-input",
    });
  }
});
