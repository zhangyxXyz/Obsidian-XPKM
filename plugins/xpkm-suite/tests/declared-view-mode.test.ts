import test from "node:test";
import assert from "node:assert/strict";
import type { CachedMetadata, MarkdownView, ViewState, WorkspaceLeaf } from "obsidian";
import { DeclaredViewModeSync } from "../src/utils/declared-view-mode.ts";

const preview = { frontmatter: { "view-mode": "preview" } };

function fixture() {
  const retries: (() => void)[] = [];
  const modes = new DeclaredViewModeSync(resume => retries.push(resume));
  const file = { path: "@INDEX.md" };
  const state = { file: file.path, mode: "source", source: false };
  let actual = state.mode;
  const view = { file, getMode: () => actual } as MarkdownView;
  const writes: ViewState[] = [];
  const leaf = {
    view,
    getViewState: () => ({ type: "markdown", pinned: true, state: { ...state } }),
    setViewState: async (next: ViewState) => {
      writes.push(next);
      Object.assign(state, next.state);
      actual = state.mode;
    },
  } as unknown as WorkspaceLeaf;
  const sync = (cache: CachedMetadata | null = preview, explicit = false) =>
    modes.sync(leaf, view, cache, () => "live", explicit);
  const manualEdit = () => { actual = state.mode = "source"; };
  return { file, state, writes, leaf, view, sync, manualEdit, retries };
}

test("M8 waits for the file state and late frontmatter, even after an empty cache", async () => {
  const { file, state, sync, writes } = fixture();
  state.file = "previous.md";
  await sync();
  assert.equal(writes.length, 0);
  state.file = file.path;
  await sync(null);
  await sync({});
  assert.equal(writes.length, 0);
  await sync();
  assert.equal(state.mode, "preview");
  assert.equal(writes[0].state?.file, "@INDEX.md");
  assert.equal(writes[0].pinned, true);
});

test("M8 keeps manual edits through focus and metadata changes until an explicit explorer reopen", async () => {
  const { sync, writes, state, manualEdit } = fixture();
  await sync();
  manualEdit();
  await sync();
  await sync({ frontmatter: { ...preview.frontmatter, updated: "2026-01-01" } });
  assert.equal(state.mode, "source");
  assert.equal(writes.length, 1);
  await sync(preview, true);
  assert.equal(state.mode, "preview");
  assert.equal(writes.length, 2);
});

test("M8 restores the vault default on the next ordinary note without changing other notes", async () => {
  const { file, state, sync, writes } = fixture();
  await sync({});
  assert.equal(writes.length, 0);
  await sync();
  file.path = state.file = "ordinary.md";
  await sync(null);
  await sync({});
  assert.equal(state.mode, "source");
  assert.equal(state.source, false);
  file.path = state.file = "another.md";
  state.source = true;
  await sync({});
  assert.equal(state.source, true);
  assert.equal(writes.length, 2);
  file.path = state.file = "@INDEX.md";
  await sync();
  assert.equal(state.mode, "preview");
});

test("M8 waits out a busy leaf even when multiple file-open/layout events arrive during navigation", async () => {
  const { leaf, state, sync, writes, retries } = fixture();
  state.mode = "preview"; // Workspace JSON says preview while the live view is still editing.
  const commit = leaf.setViewState;
  let attempts = 0;
  leaf.setViewState = async (next) => {
    if (++attempts <= 2) return;
    await commit(next);
  };
  await Promise.all([sync(), sync()]);
  assert.equal(attempts, 1);
  await sync();
  await sync();
  assert.equal(attempts, 1);
  retries.shift()!();
  await sync();
  assert.equal(attempts, 2);
  retries.shift()!();
  await sync();
  assert.equal(attempts, 3);
  assert.equal(writes.length, 1);
  assert.equal(retries.length, 0);
});

test("M8 keeps Source mode and Live Preview distinct when navigating in the same leaf", async () => {
  const { file, state, sync } = fixture();
  await sync();
  file.path = state.file = "source.md";
  await sync({ frontmatter: { "view-mode": "source" } });
  assert.equal(state.mode, "source");
  assert.equal(state.source, true);
  file.path = state.file = "live.md";
  await sync({ frontmatter: { "view-mode": "live" } });
  assert.equal(state.mode, "source");
  assert.equal(state.source, false);
});

test("M8 cannot loop on a rejected write or update a replaced Markdown view", async () => {
  const { leaf, sync, retries } = fixture();
  let attempts = 0;
  leaf.setViewState = async () => { attempts++; throw new Error("view closed"); };
  for (let i = 0; i < 10; i++) {
    retries.shift()?.();
    await sync();
  }
  assert.equal(attempts, 5);
  leaf.view = {} as MarkdownView;
  await sync(preview, true);
  assert.equal(attempts, 5);
});

test("M8 drops pending retries when navigation replaces the file", async () => {
  const { file, leaf, state, sync, retries } = fixture();
  const commit = leaf.setViewState;
  leaf.setViewState = async () => {};
  await sync();
  file.path = state.file = "ordinary.md";
  leaf.setViewState = commit;
  await sync({});
  retries.shift()!();
  await sync({});
  assert.equal(state.mode, "source");
});
