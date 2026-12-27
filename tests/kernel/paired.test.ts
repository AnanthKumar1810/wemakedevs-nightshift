import test from 'node:test';
import assert from 'node:assert/strict';
import { runCase } from '../../src/evaluation/paired.js';

test('A paired benchmark detects standalone failures and hides ground truth from selector', async () => {
  const row = await runCase('persistent', 0, async (incident, files) => {
    assert.equal(incident.repoPath, '.');
    assert.equal(files.length, 6);
    assert.ok(!JSON.stringify(incident).includes('persistent'));
    return [files[0]];
  });
  assert.deepEqual(row.repeat, ['FAIL', 'FAIL']);
  assert.equal(row.guided?.correct, true);
  assert.equal(row.baseline.correct, true);
  assert.equal(row.guided?.falseAccusation, false);
});
test('Reject invalid case variants before running test code', async () => {
  await assert.rejects(runCase('clean', 4), /Invalid variant/);
});
