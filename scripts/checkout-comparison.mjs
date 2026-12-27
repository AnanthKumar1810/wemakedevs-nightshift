// Compare the recorded choice from the three-candidate demo against no prioritization.
// This is a replay of a decision. It does not call the model or estimate inference cost.
import assert from 'node:assert/strict';
import { diagnoseOrderDependency } from '../src/kernel/ddmin.ts';
const dir = 'fixtures/order-bug-demo/';
const victimFile = dir + '05-checkout.test.mjs';
const expected = dir + '02-cache-polluter.test.mjs';
const candidatePredecessors = [
  dir + '03-flag-enable.test.mjs',
  expected,
  dir + '04-rate-override.test.mjs',
];
const report = [];
for (const choice of [undefined, ...candidatePredecessors]) {
  const { history, diagnosis } = await diagnoseOrderDependency({
    incident: {
      id: 'checkout',
      repoPath: '.',
      commitSha: 'fixture',
      source: 'sweep',
      testId: victimFile,
      rawLogSnippet: '',
      failureFingerprint: 'cache-order-demo',
    },
    victimFile,
    candidatePredecessors,
    controlFile: dir + '01-health.test.mjs',
    budget: { maxProbes: 52, trialsPerCondition: 2 },
    preferredPredecessors: choice ? [choice] : [],
  });
  assert.deepEqual(diagnosis.polluterFiles, [expected]);
  report.push({
    choice: choice ?? 'no hint',
    probes: history.length,
    outcome: diagnosis.verdict,
    files: diagnosis.polluterFiles,
  });
}
console.log(JSON.stringify(report, null, 2));
