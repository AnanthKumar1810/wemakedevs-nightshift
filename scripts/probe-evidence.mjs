// Independent Node probes only. No model, repair or virtual elapsed time.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { generateDeterministicPermutation } from '../src/patrol/patrol.ts';
import { revision } from '../src/patrol/incident.ts';
import { runProbe } from '../src/kernel/test-runner.ts';
import { diagnoseOrderDependency } from '../src/kernel/ddmin.ts';
import { snapshot } from '../src/patrol/targets.ts';

const commitSha = revision('.');
const startedAt = new Date().toISOString();
const targets = JSON.parse(readFileSync('fixtures/patrol.json', 'utf8'));
const cases = [];
const expected = {
  checkout: ['02-cache-polluter.test.mjs'],
  invoice: ['03-flag-enable.test.mjs', '04-rate-override.test.mjs'],
  standalone: [],
  sale: ['discount.test.mjs'],
};
for (const { id, testFiles, controlFile, workspaceRoot } of targets) {
  const before = snapshot({ testFiles, controlFile, workspaceRoot });
  const sequence = generateDeterministicPermutation(testFiles, 0);
  const testId = testFiles[0];
  const sweep = await runProbe({ workspaceRoot, sequence, probeType: 'ORD', victimFile: testId });
  assert.deepEqual(sweep.eligibleFailures, [testId]);
  const failureFingerprint = sweep.failureFingerprints[testId];
  assert.match(failureFingerprint, /^[0-9a-f]{64}$/);
  const incident = {
    id,
    repoPath: workspaceRoot,
    testId,
    commitSha,
    source: 'sweep',
    failureFingerprint,
    rawLogSnippet: '',
  };
  const candidatePredecessors = sequence.slice(0, sequence.indexOf(testId));
  const { diagnosis, history } = await diagnoseOrderDependency({
    incident,
    victimFile: testId,
    controlFile,
    candidatePredecessors: candidatePredecessors.length
      ? candidatePredecessors
      : testFiles.slice(1),
    budget: { maxProbes: 80, trialsPerCondition: 3 },
  });
  assert.equal(
    diagnosis.verdict,
    id === 'standalone' ? 'STANDALONE_FAILURE' : 'CONFIRMED_POLLUTER',
  );
  assert.deepEqual(diagnosis.polluterFiles.map((x) => x.split('/').at(-1)).sort(), expected[id]);
  assert.equal(snapshot({ testFiles, controlFile, workspaceRoot }), before);
  cases.push({
    id,
    testId,
    failureFingerprint,
    diagnosis,
    observations: [sweep, ...history].map(
      ({ probeType, sequence, victimStatus, stdoutHash, durationMs }) => ({
        probeType,
        sequence,
        victimStatus,
        stdoutHash,
        durationMs,
      }),
    ),
  });
}
assert.equal(revision('.'), commitSha);
execFileSync('git', ['diff', '--quiet', 'HEAD', '--', 'src', 'scripts', 'fixtures']);
console.log(
  JSON.stringify(
    {
      scope: 'Node fixture probes only. No overnight, GPU, model or repair claim.',
      commitSha,
      node: process.version,
      startedAt,
      finishedAt: new Date().toISOString(),
      cases,
    },
    null,
    2,
  ),
);
