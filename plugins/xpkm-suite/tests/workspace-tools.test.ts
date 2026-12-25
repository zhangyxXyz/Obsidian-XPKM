import test from "node:test";
import assert from "node:assert/strict";
import type { Workspace } from "obsidian";
import { canvasText, csvText, openCopilot, tableRows } from "../src/workspace-tools-core.ts";

test("Canvas keeps selection order and Markdown without expanding files or groups", () => {
  const nodes = new Set([
    { text: "## 标题\n- 项目" },
    { type: "file", text: "not a text node" },
    { getData: () => ({ type: "group", text: "not selected contents" }) },
    { type: "link", text: "https://example.org" },
    { getData: () => ({ type: "text", text: "  第二段  " }) },
    { type: "text", text: "  \n " },
  ]);
  assert.equal(canvasText(nodes), "## 标题\n- 项目\n\n  第二段  ");
  assert.equal(canvasText(), "");
  assert.equal(canvasText([{ type: "file" }]), "");
});

test("CSV is UTF-8 with BOM and quotes commas, newlines, quotes and empty fields", () => {
  assert.equal(csvText([["姓名", "附注"], ['A, "B"', "第一行\n第二行"], ["", ""]]),
    '\ufeff"姓名","附注"\r\n"A, ""B""","第一行\n第二行"\r\n"",""\r\n');
});

test("CSV neutralizes formulas behind whitespace, Unicode controls and full-width signs", () => {
  for (const cell of ["=1+1", "+1", "-2", "@a", " \tCMD", "\r123", "\n=", "\u200b @a",
    "\ufeff\u0000+1", "＝", "＋", "－", "＠", "  -cmd"]) {
    assert.equal(csvText([[cell]]), '\ufeff"\'' + cell + '"\r\n');
  }
  assert.equal(csvText([['x","=1', "a@b"]]), '\ufeff"x"",""=1","a@b"\r\n');
});

test("rendered table rows export visible cell text and task checkboxes", () => {
  const cell = (innerText: string, ...checked: boolean[]) => ({
    innerText, querySelectorAll: () => checked.map(value => ({ checked: value })),
  });
  const table = {
    rows: [
      { cells: [cell("任务"), cell("状态")] },
      { cells: [cell("发布"), cell("", true)] },
      { cells: [cell("复核"), cell("待办", false)] },
    ],
  } as unknown as HTMLTableElement;
  assert.deepEqual(tableRows(table), [["任务", "状态"], ["发布", "[x] "], ["复核", "[ ] 待办"]]);
});

function fixture(existing = false, failure?: "empty" | "markdown") {
  const log: string[] = [];
  let view = existing ? "copilot-chat-view" : "empty";
  const leaf = {
    view: { getViewType: () => view },
    detach: () => log.push("detach"),
    async setViewState(state: object) {
      assert.deepEqual(state, { type: "copilot-chat-view", active: true });
      log.push("open");
      view = failure ?? "copilot-chat-view";
      if (failure) throw new Error("view unavailable");
    },
  };
  const workspace = {
    getLeavesOfType(type: string) {
      assert.equal(type, "copilot-chat-view");
      return existing ? [leaf] : [];
    },
    getLeaf(...args: string[]) { log.push(args.join(" ")); return leaf; },
    async revealLeaf(target: unknown) { assert.equal(target, leaf); log.push("reveal"); },
    setActiveLeaf(target: unknown) { assert.equal(target, leaf); log.push("focus"); },
  } as unknown as Workspace;
  return { log, workspace };
}

test("Copilot reuses a chat tab even in a sidebar and never opens a duplicate", async () => {
  const { workspace, log } = fixture(true);
  assert.equal(await openCopilot(workspace, true, false), true);
  assert.deepEqual(log, ["reveal", "focus"]);
});

test("missing Copilot leaves the workspace unchanged", async () => {
  const { workspace, log } = fixture();
  assert.equal(await openCopilot(workspace, false, false), false);
  assert.deepEqual(log, []);
});

test("Copilot opens an empty desktop split or a new mobile tab without sending content", async () => {
  for (const mobile of [false, true]) {
    const { workspace, log } = fixture();
    assert.equal(await openCopilot(workspace, true, mobile), true);
    assert.deepEqual(log, [mobile ? "tab" : "split vertical", "open", "reveal", "focus"]);
  }
});

test("Copilot only cleans up a split still empty on failure", async () => {
  for (const view of ["empty", "markdown"] as const) {
    const { workspace, log } = fixture(false, view);
    await assert.rejects(openCopilot(workspace, true, false), /view unavailable/);
    assert.deepEqual(log, ["split vertical", "open", ...(view === "empty" ? ["detach"] : [])]);
  }
});
