'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { eligibleRuns, cleanup } = require('./cleanup-workflow-runs.cjs');
const now = new Date('2026-09-23T00:00:00Z');
const run = (id, age, extra = {}) => ({
  id, workflow_id: 1, status: 'completed', conclusion: 'success',
  created_at: new Date(now.getTime() - age * 86400000).toISOString(), ...extra,
});

test('retains six newest per workflow across branches and conclusions', () => {
  const runs = Array.from({ length: 8 }, (_, i) => run(i + 1, 40 + i, {
    conclusion: i % 2 ? 'failure' : 'cancelled', head_branch: i % 2 ? 'main' : 'topic',
  }));
  runs.push(...Array.from({ length: 6 }, (_, i) => run(20 + i, 80 + i, { workflow_id: 2 })));
  assert.deepEqual(eligibleRuns(runs.reverse(), now).map(r => r.id), [7, 8]);
});

test('retains recent, boundary, queued, and in-progress runs', () => {
  const runs = Array.from({ length: 6 }, (_, i) => run(i + 1, i));
  runs.push(run(7, 29), run(8, 30), run(9, 40, { status: 'in_progress' }),
    run(10, 50, { status: 'queued' }), run(11, 31));
  assert.deepEqual(eligibleRuns(runs, now).map(r => r.id), [11]);
});

test('duplicate pages do not reduce retained history; invalid metadata stops cleanup', () => {
  const runs = Array.from({ length: 7 }, (_, i) => run(i + 1, 40 + i));
  assert.deepEqual(eligibleRuns([...runs, ...runs], now).map(r => r.id), [7]);
  assert.throws(() => eligibleRuns([...runs, run(8, 40, { created_at: 'invalid' })], now));
});

test('preview performs no deletes; real cleanup excludes the active run', async () => {
  const deleted = [];
  let snapshotFinished = false;
  const github = {
    paginate: async () => {
      snapshotFinished = true;
      return Array.from({ length: 8 }, (_, i) => run(i + 1, 40 + i));
    },
    rest: { actions: {
      listWorkflowRunsForRepo() {},
      async deleteWorkflowRun({ run_id }) {
        assert.ok(snapshotFinished);
        deleted.push(run_id);
      },
    } },
  };
  const summary = { addHeading() { return this; }, addRaw() { return this; }, async write() {} };
  const args = { github, core: { info() {}, summary }, context: { repo: { owner: 'owner', repo: 'repo' }, runId: 8 }, now };
  const preview = await cleanup(args);
  assert.equal(preview.eligible, 1);
  assert.deepEqual(deleted, []);
  const result = await cleanup({ ...args, dryRun: false });
  assert.equal(result.deleted, 1);
  assert.deepEqual(deleted, [7]);
});
