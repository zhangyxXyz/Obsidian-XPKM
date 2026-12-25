import test from "node:test";
import assert from "node:assert/strict";
import type { XpkmSuiteHost } from "../src/context.ts";
import { IndexRefresh } from "../src/services/index-refresh.ts";

const success = { ok: true, total_pages: 87, pending_vectors: 0 };
const response = (data: Record<string, unknown> = success) => ({ exitCode: 0, stdout: JSON.stringify(data) });

function fixture() {
  const refresh = new IndexRefresh();
  const phases: (string | null)[] = [];
  const notices: string[] = [];
  const policy = { blocked: false, cli: true, editor: true };
  let change: (() => void) | undefined;
  const host = {
    cfg: {
      whenIdle: async () => {},
      isReady: () => true,
      onChange(cb: () => void) {
        change = cb;
        return () => change = undefined;
      },
    },
    fc: () => policy.blocked,
    canCli: () => policy.cli,
    on: () => policy.editor,
    emit(topic: string) {
      assert.equal(topic, "indexes");
      phases.push(refresh.phase);
    },
  } as unknown as XpkmSuiteHost;
  const run = (job: Parameters<IndexRefresh["run"]>[2]) =>
    refresh.run(host, text => notices.push(text), job);
  return { run, phases, policy, notices, change: () => change?.(), subscribed: () => !!change };
}

test("refresh serializes directory then search and shares its lock with standalone CLI", async () => {
  const {run, phases, notices, subscribed} = fixture();
  const steps: string[] = [];
  const combined = {
    async directory() { await Promise.resolve(); steps.push("directory"); return 3; },
    async search() { steps.push("search"); return response(); },
  };
  const standalone = async () => { steps.push("standalone"); };
  await Promise.all([run(combined), run(combined), run(standalone)]);
  assert.deepEqual(steps, ["directory", "search"]);
  assert.deepEqual(phases, ["directory", "search", null]);
  assert.match(notices.at(-1)!, /3 份.*87 页.*向量已同步/);
  assert.equal(subscribed(), false);
  await Promise.all([run(standalone), run(combined)]);
  assert.deepEqual(steps, ["directory", "search", "standalone"]);
});

test("blocked, disabled, interrupted and offline refreshes never launch a search", async () => {
  const {run, policy, notices} = fixture();
  const steps: string[] = [];
  const job = {
    async directory() { steps.push("directory"); return 0; },
    async search() { steps.push("search"); return response(); },
  };
  policy.blocked = true;
  await run(job);
  policy.blocked = false;
  policy.editor = false;
  await run(job);
  assert.match(notices.at(-1)!, /M8/);
  policy.editor = true;
  await run({...job, directory: async () => undefined});
  assert.match(notices.at(-1)!, /已跳过/);
  policy.cli = false;
  await run(job);
  assert.match(notices.at(-1)!, /0 份.*CLI 不可用/);
  assert.deepEqual(steps, ["directory"]);
});

test("pending or failed vectors cannot produce a full success toast or leak diagnostic data", async () => {
  const {run, notices, change, subscribed} = fixture();
  const directory = async () => 1;
  const results = [
    response({...success, pending_vectors: 8}),
    response({...success, embed_warning: "PRIVATE"}),
    response({...success, ok: false}),
    {exitCode: 1, stdout: "PRIVATE"},
    {exitCode: 0, stdout: "PRIVATE"},
    {exitCode: 0, stdout: '{"ok":true,"total_pages":"PRIVATE","pending_vectors":0}'},
  ];
  for (const result of results) await run({directory, search: async () => result});
  assert.match(notices[0], /待补向量 8/);
  assert.match(notices[1], /向量服务异常/);
  for (const text of notices.slice(2)) assert.match(text, /失败/);
  let aborted = false;
  await run({directory, search: async signal => {
    change();
    aborted = signal.aborted;
    return response();
  }});
  assert.ok(aborted);
  assert.equal(subscribed(), false);
  assert.match(notices.at(-1)!, /配置已变更/);
  assert.doesNotMatch(notices.join(" "), /PRIVATE|向量已同步/);
});
