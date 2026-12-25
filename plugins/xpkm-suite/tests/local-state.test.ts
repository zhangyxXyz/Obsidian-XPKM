import test from "node:test";
import assert from "node:assert/strict";
import { LocalStateService, type VaultStateAdapter } from "../src/services/local-state.ts";

function createMemoryAdapter(failWrites = false): {
  adapter: VaultStateAdapter;
  files: Map<string, string>;
  dirs: Set<string>;
} {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const adapter: VaultStateAdapter = {
    async exists(p: string) {
      return files.has(p) || dirs.has(p);
    },
    async mkdir(p: string) {
      if (failWrites) throw new Error("read-only");
      dirs.add(p);
    },
    async read(p: string) {
      const val = files.get(p);
      if (val === undefined) throw new Error("ENOENT");
      return val;
    },
    async write(p: string, data: string) {
      if (failWrites) throw new Error("EACCES");
      files.set(p, data);
    },
  };
  return { adapter, files, dirs };
}

test("LocalStateService persists volatile state in @local/obsidian-state.json without touching .obsidian", async () => {
  const mem = createMemoryAdapter(false);
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };

  const svc = new LocalStateService({
    adapter: mem.adapter,
    storage,
    vaultName: "xpkm-test",
    debounceMs: 10,
  });

  await svc.load();
  svc.update({ activeTrack: "life", tocPinned: true, todoActiveTab: "memo", composerKind: "memo" });
  svc.setCursor("work/note.md", { line: 42, ch: 8, scrollTop: 320 });
  await svc.flush();

  assert.equal(svc.isUsingFileBackend(), true);
  assert.equal(mem.dirs.has("@local"), true);
  assert.equal(mem.files.has("@local/obsidian-state.json"), true);
  assert.equal(
    [...mem.files.keys()].some((k) => k.startsWith(".obsidian")),
    false,
    "Must never write inside .obsidian",
  );

  // Reload in a fresh service instance
  const svc2 = new LocalStateService({
    adapter: mem.adapter,
    storage: null,
    vaultName: "xpkm-test",
  });
  const loaded = await svc2.load();
  assert.equal(loaded.activeTrack, "life");
  assert.equal(loaded.tocPinned, true);
  assert.equal(loaded.todoActiveTab, "memo");
  assert.equal(loaded.composerKind, "memo");
  assert.equal(loaded.cursors["work/note.md"]?.line, 42);
});

test("LocalStateService falls back cleanly to localStorage when @local/ is unavailable", async () => {
  const mem = createMemoryAdapter(true);
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };

  const svc = new LocalStateService({
    adapter: mem.adapter,
    storage,
    vaultName: "fallback-vault",
  });
  svc.update({ todoCalendarCollapsed: true });
  await svc.flush();
  assert.equal(svc.isUsingFileBackend(), false);

  const svc2 = new LocalStateService({
    adapter: mem.adapter,
    storage,
    vaultName: "fallback-vault",
  });
  const loaded = await svc2.load();
  assert.equal(loaded.todoCalendarCollapsed, true);
  assert.equal(loaded.todoActiveTab, "all");
  assert.equal(loaded.composerKind, "todo");
});

test("LocalStateService overwrites existing state file without ever removing it mid-flight", async () => {
  let sawMissingDuringOverwrite = false;
  const files = new Map<string, string>([["@local/obsidian-state.json", `{"version":1}`]]);
  const dirs = new Set<string>(["@local"]);
  const adapter: VaultStateAdapter = {
    async exists(p: string) {
      return files.has(p) || dirs.has(p);
    },
    async mkdir(p: string) {
      dirs.add(p);
    },
    async read(p: string) {
      return files.get(p) ?? "";
    },
    async write(p: string, data: string) {
      if (!files.has("@local/obsidian-state.json")) sawMissingDuringOverwrite = true;
      files.set(p, data);
    },
    async remove(p: string) {
      files.delete(p);
      if (p === "@local/obsidian-state.json") sawMissingDuringOverwrite = true;
    },
    async rename(from: string, to: string) {
      if (!files.has("@local/obsidian-state.json")) sawMissingDuringOverwrite = true;
      files.set(to, files.get(from) ?? "");
      files.delete(from);
    },
  };

  const svc = new LocalStateService({ adapter, storage: null, vaultName: "gapless" });
  await svc.load();
  svc.update({ tocPinned: true });
  await svc.flush();
  assert.equal(sawMissingDuringOverwrite, false, "Target state file never unlinked before replacement");

  // Verify localStorage does not mirror cursor paths when file backend succeeds, and failClosed omits cursors
  const lsMap = new Map<string, string>();
  const ls = { getItem: (k: string) => lsMap.get(k) ?? null, setItem: (k: string, v: string) => void lsMap.set(k, v) };
  let allowCursors = true;
  const mem2 = createMemoryAdapter(false);
  const svcGuard = new LocalStateService({
    adapter: mem2.adapter,
    storage: ls,
    vaultName: "privacy-check",
    canPersistCursors: () => allowCursors,
  });
  svcGuard.setCursor("secret/private.md", { line: 9, ch: 0 });
  await svcGuard.flush();
  const lsSaved = JSON.parse([...lsMap.values()][0]);
  assert.deepEqual(lsSaved.cursors, {}, "Cursor paths never leaked into localStorage when file backend succeeds");

  allowCursors = false;
  await svcGuard.flush();
  const diskWhileFailClosed = JSON.parse(mem2.files.get("@local/obsidian-state.json") ?? "{}");
  assert.deepEqual(diskWhileFailClosed.cursors, {}, "Unpruned cursors omitted while failClosed");
});
