import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyQualifyingRun } from '../../src/report/verify-run.js';
import { temp, entry } from './support.js';
import { generateMorningReport, humanLogLine } from '../../src/report/morning-report.js';
function events(count = 360) {
  return [
    { ...entry(1, 0), phase: 'patrol', action: 'start', result: 'STARTED', durationMs: 0 },
    ...Array.from({ length: count }, (_, n) =>
      entry(n + 2, Math.round(((n + 1) * 21600000) / count)),
    ),
    {
      ...entry(count + 2, 21600001),
      phase: 'patrol',
      action: 'finish',
      result: 'COMPLETED',
      durationMs: 0,
    },
  ];
}
function save(dir: string, timeline = events()) {
  const jsonlPath = join(dir, 'night-shift.jsonl');
  writeFileSync(jsonlPath, timeline.map((r) => JSON.stringify(r)).join('\n') + '\n');
  writeFileSync(join(dir, 'night-shift.log'), timeline.map(humanLogLine).join(''));
  generateMorningReport(
    {
      runId: timeline[0].runId,
      elapsedMs: timeline.at(-1)!.monotonicMs,
      startedAtUtc: timeline[0].utcTs,
      finishedAtUtc: timeline.at(-1)!.utcTs,
      humanIntervention: false,
      sonarGateStatus: 'PENDING',
      sonarProjectUrl: 'local',
      crashRecoveries: 0,
      sweepsExecuted: timeline.length - 2,
      incidents: [],
      timeline,
    },
    dir,
  );
  return verifyQualifyingRun({ jsonlPath });
}
const first = entry(1, 0),
  middle = entry(2, 60000),
  last = entry(3, 21600001);
test('V50 synthetic six hours, missing artifacts, empty files and minimum thresholds', (t) => {
  const dir = temp(t),
    jsonlPath = join(dir, 'night-shift.jsonl');
  const verify = () => verifyQualifyingRun({ jsonlPath });
  assert.equal(verify().passed, false);
  writeFileSync(
    jsonlPath,
    events()
      .map((e) => JSON.stringify(e))
      .join('\n') + '\n',
  );
  assert.deepEqual(verify().failures, ['siblingArtifacts']);
  for (const file of ['night-shift.log', 'morning-report.md', 'morning-report.html'])
    writeFileSync(join(dir, file), 'fixture');
  assert.deepEqual(verify().failures, ['siblingArtifacts']);
  assert.deepEqual(save(dir).failures, []);
  assert.equal(verify().metrics.sweeps, 360);
  assert.ok(
    verifyQualifyingRun({ jsonlPath, minDurationSeconds: 21601 }).failures.includes(
      'minimumDuration',
    ),
  );
});
test('V51 reject broken evidence on each independent check', (t) => {
  const jsonlPath = join(temp(t), 'log');
  function fail(reason: string, change: Partial<typeof middle>, suffix = '') {
    writeFileSync(
      jsonlPath,
      [first, { ...middle, ...change }, last].map((e) => JSON.stringify(e)).join('\n') + suffix,
    );
    const summary = verifyQualifyingRun({
      jsonlPath,
      requireSiblingArtifacts: false,
      secretPatterns: ['private-marker'],
    });
    assert.ok(summary.failures.includes(reason), reason);
  }
  for (const seq of [1, 4]) fail('monotonicSequence', { seq });
  fail('monotonicSequence', { runId: 'other' });
  fail('monotonicTime', { utcTs: '2020-01-01T00:00:00Z' });
  fail('monotonicTime', { monotonicMs: 30000000 });
  fail('zeroHumanIntervention', { humanIntervention: true });
  fail('nonEmpty', {}, '\n{');
  for (const result of ['squ_token', 'ghp_test', 'Bearer value', 'private-marker', 'sk-dummy'])
    fail('noSecretsLeaked', { result });
  writeFileSync(
    jsonlPath,
    [first, middle, last]
      .map((e) => JSON.stringify({ ...e, phase: 'patrol', action: 'heartbeat' }))
      .join('\n'),
  );
  assert.ok(
    verifyQualifyingRun({ jsonlPath, requireSiblingArtifacts: false }).failures.includes(
      'genuineWorkPerformed',
    ),
  );
});
test('E04 a millisecond of activity and six hours of silence cannot qualify', (t) => {
  const sparse = events(1);
  sparse[1].durationMs = 1;
  assert.deepEqual(save(temp(t), sparse).failures, ['continuousWork']);
  const stopped = events();
  stopped.at(-1)!.result = 'STOPPED';
  assert.deepEqual(save(temp(t), stopped).failures, ['lifecycle']);
});
test('E05 reports and logs must correspond to the same run', (t) => {
  const own = temp(t),
    other = temp(t);
  save(
    other,
    events().map((r) => ({ ...r, runId: 'other' })),
  );
  for (const file of ['night-shift.log', 'morning-report.html', 'morning-report.md']) {
    assert.equal(save(own).passed, true);
    copyFileSync(join(other, file), join(own, file));
    const result = verifyQualifyingRun({ jsonlPath: join(own, 'night-shift.jsonl') });
    assert.deepEqual(result.failures, ['siblingArtifacts']);
  }
});
test('E18 status is independent of error, skip and timeout filenames', (t) => {
  const rows = events();
  for (const e of rows.slice(1, -1)) e.action = 'timeout-error-skip.test.mjs';
  rows[1].result = 'FAIL timeout-error-skip.test.mjs';
  rows[2].result = 'TIMEOUT';
  assert.deepEqual(save(temp(t), rows).failures, ['investigationRecorded']);
  rows[0].result = 'SWEEP ONLY';
  const result = save(temp(t), rows);
  assert.deepEqual(result.failures, []);
  assert.equal(result.metrics.passedSweeps, 358);
  assert.equal(result.metrics.failedSweeps, 1);
  assert.equal(result.metrics.incompleteSweeps, 1);
});
test('E23 suspended monotonic clock compared with advancing UTC', (t) => {
  const paused = events();
  for (const row of paused.slice(180)) {
    const later = entry(row.seq, row.monotonicMs + 900000);
    row.utcTs = later.utcTs;
    row.istTs = later.istTs;
  }
  assert.deepEqual(save(temp(t), paused).failures, ['continuousWork', 'clockAgreement']);
});
test('E29 compact report preserves complete large log verification', (t) => {
  const dir = temp(t);
  const result = save(dir, events(10000));
  assert.deepEqual(result.failures, []);
  assert.equal(result.metrics.sweeps, 10000);
  const html = readFileSync(join(dir, 'morning-report.html'), 'utf8');
  assert.equal(html.match(/<tr data-phase=/g)?.length, 500);
  assert.match(html, /Latest 500 of 10002/);
});
