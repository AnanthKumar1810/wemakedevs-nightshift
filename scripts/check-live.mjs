// Run only against the private SQLite store created by the live launcher.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { existing, loadJob } from '../src/patrol/incident.ts';
import { verifyQualifyingRun } from '../src/report/verify-run.ts';
import { atomic } from '../src/report/morning-report.ts';

const [dir, store, revision] = process.argv.slice(2);
const jsonlPath = join(dir, 'night-shift.jsonl');
const audit = verifyQualifyingRun({ jsonlPath });
if (!audit.passed || audit.metrics.mode !== 'patrol') throw Error('Incomplete six-hour patrol');
const rows = readFileSync(jsonlPath, 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
const telemetry = rows.filter((r) => r.action === 'telemetry');
if (!telemetry.length || telemetry.some((r) => !r.result.startsWith('model=OK ')))
  throw Error('Missing or interrupted model health checks');
const approved = 'APPROVED_FOR_HUMAN_REVIEW';
const hash = (value) => createHash('sha256').update(value).digest('hex');
async function check(id) {
  const stages = rows.filter((r) => r.incidentId === id);
  if (stages.map((r) => r.phase).join() !== 'triage,investigate,repair,verify,record') return;
  if (
    stages
      .slice(1)
      .map((r) => r.result)
      .join() !== ['CONFIRMED_POLLUTER', 'PATCH_PRODUCED', approved, 'COMPLETED'].join()
  )
    return;
  const job = loadJob(store, id);
  if (
    job.offline ||
    job.incident.commitSha !== revision ||
    job.target.id !== 'sale' ||
    !job.target.requireVortex ||
    !job.evidence?.length
  )
    return;
  const saved = await existing(store, id);
  if (saved?.status !== 'succeeded') return;
  const state = JSON.parse(saved.metadata.snapshot);
  const repair = state.repairResult;
  if (
    !repair.tirionSessionId ||
    repair.vortexPassed !== true ||
    !state.patchContent ||
    repair.status !== 'PATCH_PRODUCED' ||
    state.verifierReview.recommendedStatus !== approved ||
    state.verificationVerdict.status !== approved ||
    state.verificationVerdict.sonarGateStatus !== 'OK' ||
    !stages.every(
      (r, i) => r.checkpointId && r.checkpointId === state.runLogEntries[i]?.checkpointId,
    ) ||
    readFileSync(repair.branchOrPatchPath, 'utf8') !== state.patchContent
  )
    return;
  return {
    incidentId: id,
    sessionDigest: hash(repair.tirionSessionId),
    patchDigest: hash(state.patchContent),
    vortexPassed: true,
    probes: job.evidence.length,
  };
}
const candidates = rows.filter((r) => r.phase === 'repair' && r.result === 'PATCH_PRODUCED');
const repairs = (await Promise.all(candidates.map((r) => check(r.incidentId)))).filter(Boolean);
if (!repairs.length)
  throw Error('No completed, Vortex-approved Tirion repair with matching checkpoints and patch');
atomic(
  join(dir, 'live-summary.json'),
  JSON.stringify(
    {
      runId: rows[0].runId,
      revision,
      modelHealthChecks: telemetry.length,
      metrics: audit.metrics,
      repairs,
    },
    null,
    2,
  ) + '\n',
);
console.log('Live workflow checks passed. Review the evidence before publication.');
