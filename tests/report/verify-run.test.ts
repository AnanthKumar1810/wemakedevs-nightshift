import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyQualifyingRun } from '../../src/report/verify-run.js';
import { temp, entry } from './support.js';
const first = entry(1, 0),
  middle = entry(2, 60000),
  last = entry(3, 21600001);
test('V50 synthetic six hours, missing artifacts, empty files and minimum thresholds', (t) => {
  const dir = temp(t),
    jsonlPath = join(dir, 'night-shift.jsonl');
  const verify = () => verifyQualifyingRun({ jsonlPath });
  assert.equal(verify().passed, false);
  writeFileSync(jsonlPath, [first, middle, last].map((e) => JSON.stringify(e)).join('\n') + '\n');
  assert.deepEqual(verify().failures, ['siblingArtifacts']);
  for (const file of ['night-shift.log', 'morning-report.md', 'morning-report.html'])
    writeFileSync(join(dir, file), 'fixture');
  assert.equal(verify().passed, true);
  assert.equal(verify().metrics.sweeps, 3);
  assert.ok(
    verifyQualifyingRun({ jsonlPath, minDurationSeconds: 21601 }).failures.includes('minimumDuration'),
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
