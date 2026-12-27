import test from "node:test";
import assert from "node:assert/strict";
import { refreshTimelineTitle } from "../src/utils/timeline-title.ts";

test("switching tracks updates both the Obsidian tab and the current pane title", () => {
  let track = "工作";
  let tab = "";
  const title = { textContent: "动态时间轴 · 工作" };
  const leaf = { view: null as unknown, updateHeader() { tab = view.getDisplayText(); } };
  const doc = { title: title.textContent + " - Sample - Obsidian" };
  const workspace = { activeLeaf: leaf as unknown };
  const view = {
    leaf, app: { workspace },
    getDisplayText: () => `动态时间轴 · ${track}`,
    containerEl: { ownerDocument: doc, querySelector(selector: string) {
      assert.equal(selector, ".view-header .view-header-title");
      return title;
    } },
  } as unknown as Parameters<typeof refreshTimelineTitle>[0];
  leaf.view = view;
  for (track of ["私人", "研学", "工作"]) {
    refreshTimelineTitle(view);
    assert.equal(tab, view.getDisplayText());
    assert.equal(title.textContent, tab);
    assert.equal(doc.title, tab + " - Sample - Obsidian");
  }
  workspace.activeLeaf = null;
  track = "研学";
  refreshTimelineTitle(view);
  assert.equal(doc.title, "动态时间轴 · 工作 - Sample - Obsidian");
  workspace.activeLeaf = leaf;
  doc.title = "Other note - Sample - Obsidian";
  track = "工作";
  refreshTimelineTitle(view);
  assert.equal(doc.title, "Other note - Sample - Obsidian");
  leaf.view = null;
  track = "私人";
  refreshTimelineTitle(view);
  assert.equal(title.textContent, "动态时间轴 · 工作");
  assert.equal(tab, title.textContent);
});
