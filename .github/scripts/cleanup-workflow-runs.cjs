'use strict';

const KEEP_RUNS = 6;
const RETAIN_DAYS = 30;

function eligibleRuns(runs, now = new Date()) {
  const cutoff = now.getTime() - RETAIN_DAYS * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(cutoff)) throw new Error('Invalid retention clock');
  const workflows = new Map();
  const seen = new Set();
  for (const run of runs) {
    if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.workflow_id) || !Number.isFinite(Date.parse(run.created_at))) {
      throw new Error('Invalid workflow run metadata; cleanup stopped');
    }
    if (seen.has(run.id)) continue;
    seen.add(run.id);
    const group = workflows.get(run.workflow_id) || [];
    group.push(run);
    workflows.set(run.workflow_id, group);
  }
  return Array.from(workflows.values()).flatMap(group => group
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)
    .slice(KEEP_RUNS)
    .filter(run => run.status === 'completed' && Date.parse(run.created_at) < cutoff));
}

async function cleanup({ github, context, core, dryRun = true, now = new Date() }) {
  // Snapshot every page before deleting: live pagination would shift after deletes.
  // Repository-wide listing also covers historical runs of removed workflows.
  const runs = await github.paginate(github.rest.actions.listWorkflowRunsForRepo, {
    ...context.repo, per_page: 100,
  });
  const candidates = eligibleRuns(runs, now).filter(run => run.id !== context.runId);
  let deleted = 0;
  for (const run of candidates) {
    core.info(`${dryRun ? 'Would delete' : 'Delete'} workflow ${run.workflow_id}, run ${run.id}, created ${run.created_at}`);
    if (!dryRun) {
      await github.rest.actions.deleteWorkflowRun({ ...context.repo, run_id: run.id });
      deleted++;
    }
  }
  const result = { dryRun, scanned: runs.length, eligible: candidates.length, deleted };
  core.info(JSON.stringify(result));
  await core.summary
    .addHeading('Workflow run cleanup')
    .addRaw(`Keep each workflow's newest ${KEEP_RUNS} runs and every run from the last ${RETAIN_DAYS} days. Only completed runs are eligible.\n\n`)
    .addRaw(`Dry run: ${dryRun}; scanned: ${runs.length}; eligible: ${candidates.length}; deleted: ${deleted}.\n`)
    .write();
  return result;
}

module.exports = { eligibleRuns, cleanup };
