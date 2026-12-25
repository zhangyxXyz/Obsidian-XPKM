import test from "node:test";
import assert from "node:assert/strict";
import { clockPrefix, editComposer, inspectComposer } from "../src/utils/composer-entry.ts";
import { sanitizeVolatileState } from "../src/services/local-state.ts";

const date = "2026-12-24";
const now = date + " 22:26:04";
const memo = now + " #memo\n\n- ";
const todo = now + " #todo\n\n- [ ] ";

test("mode buttons insert bare, dated headers and switch an empty list in place", () => {
  const created = editComposer("", 0, now, "todo", { kind: "memo" });
  assert.deepEqual(created, { value: memo, cursor: memo.length });
  const changed = editComposer(memo, memo.length, now, "memo", { kind: "todo" });
  assert.deepEqual(changed, { value: todo, cursor: todo.length });
  assert.equal(inspectComposer(memo, 0, date, "todo").hasBody, false);
  assert.equal(inspectComposer(todo, 0, date, "memo").hasBody, false);
  assert.equal(inspectComposer("#memo #待整理\n\n- ", 0, date, "todo").hasBody, false);
});

test("tag picker updates the active header only, toggles tags and leaves body and cursor intact", () => {
  const tagged = todo + "已有内容 #xpkm\n\n" + memo + "试验 #idea";
  const edit = editComposer(tagged, tagged.length, now, "todo", { tag: "#待整理" });
  assert.equal(edit.value, tagged.replace("#memo", "#memo #待整理"));
  assert.equal(edit.cursor, edit.value.length);
  assert.equal(editComposer(edit.value, edit.cursor, now, "todo", { tag: "#待整理" }).value, tagged);
  const bare = editComposer("- 手输内容", 6, now, "memo", { tag: "#idea" });
  assert.equal(bare.value, "#memo #idea\n\n- 手输内容");
});

test("clock starts a new group in the same mode without inheriting local tags", () => {
  const tagged = memo.replace("#memo", "#memo #idea #待整理") + "第一条";
  const edit = editComposer(tagged, tagged.length, now, "todo", { clock: true });
  assert.equal(edit.value, tagged + "\n\n" + memo);
  assert.equal(edit.cursor, edit.value.length);
  const next = editComposer(tagged + "\n- ", tagged.length + 3, now, "todo", { clock: true });
  assert.equal(next.value, edit.value);
});

test("switching modes after typing leaves checklist status, formatting and targets untouched", () => {
  const src = "10:00:00 #todo #xpkm\n\n- [x] 完成\n  - [ ] 子项\n- [示例](../example.md)";
  const edit = editComposer(src, src.length, now, "todo", { kind: "memo" });
  assert.equal(edit.value, date + " " + src.replace("#todo", "#memo"));
  const state = inspectComposer(edit.value, edit.cursor, date, "todo");
  assert.equal(state.kind, "memo");
  assert.equal(state.hasBody, true);
  assert.equal(state.hasMemo, true);
  assert.equal(state.wrongDay, false);
  assert.equal(inspectComposer(edit.value, 0, "2026-12-25", "todo").wrongDay, true);
  assert.equal(inspectComposer("- 无时间", 0, date, "memo").kind, "memo");
});

test("clock pill only consumes the timestamp and preserves native hashtag links", () => {
  const line = now + " #memo #中文 #待整理";
  const clock = clockPrefix(line);
  assert.equal(clock?.hit.normalizedStamp, now);
  assert.equal(line.slice(clock?.length), " #memo #中文 #待整理");
  assert.equal(clockPrefix("10:11:12 #xpkm", date)?.length, 8);
  assert.equal(clockPrefix("10:11:12 正文 #todo", date), null);
  assert.equal(clockPrefix("- 10:11:12 #todo", date), null);
  assert.equal(clockPrefix("#todo", date), null);
});

test("composer remembers mode independently of task filters", () => {
  const restored = sanitizeVolatileState({ composerKind: "memo", todoActiveTags: ["#work"], todoActiveTab: "done" });
  assert.equal(restored.composerKind, "memo");
  assert.equal(restored.todoActiveTab, "done");
  assert.deepEqual(restored.todoActiveTags, ["#work"]);
  assert.equal(sanitizeVolatileState({ composerKind: "bad" }).composerKind, "todo");
});
