import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnoseOrderDependency as diagnose } from '../../src/kernel/ddmin.js';
import type { ProbeRequest } from '../../src/kernel/test-runner.js';
import { DiagnosisSchema } from '../../src/types/contracts.js';

const names = [
  '01-health',
  '02-cache-polluter',
  '03-flag-enable',
  '04-rate-override',
  '05-checkout',
  '06-invoice',
  '07-standalone-broken',
  '08-skipped-case',
].map((n) => n + '.test.mjs');
const [controlFile, polluter, flag, rate, checkout, invoice, broken, skip] = names;
const base = {
  incident: {
    id: 'case',
    repoPath: 'fixtures/order-bug-demo',
    commitSha: 'local',
    testId: 'victim',
    failureFingerprint: 'reported',
    source: 'ci' as const,
    rawLogSnippet: '',
  },
  controlFile,
  candidatePredecessors: names.slice(0, 4),
  victimFile: checkout,
  budget: { maxProbes: 60 },
};
for (const [id, victimFile, expected] of [
  ['M01', checkout, [polluter]],
  ['M02', invoice, [flag, rate]],
] as const) {
  test(id + ' real 1-minimal prefix and full matrix', async () => {
    const { diagnosis, history } = await diagnose({ ...base, victimFile });
    assert.equal(DiagnosisSchema.parse(diagnosis).verdict, 'CONFIRMED_POLLUTER');
    assert.deepEqual(diagnosis.polluterFiles, expected);
    assert.equal(diagnosis.repairEligible, true);
    assert.deepEqual(
      diagnosis.falsifiedHypotheses.map((h) => h.kind),
      ['REGRESSION', 'INTRINSIC_FLAKE'],
    );
    for (const type of ['ISO', 'REV', 'CTRL'])
      assert.equal(history.filter((h) => h.probeType === type && h.passed).length, 3);
    assert.equal(
      history.filter(
        (h) => h.probeType === 'ORD' && !h.passed && h.sequence.length === expected.length + 1,
      ).length,
      3,
    );
  });
}
test('M03 real standalone stops at ISO and skipped victim abstains', async () => {
  const r = await diagnose({ ...base, victimFile: broken });
  assert.equal(r.diagnosis.verdict, 'STANDALONE_FAILURE');
  assert.equal(r.history.length, 3);
  assert.equal(r.diagnosis.repairEligible, false);
  assert.equal((await diagnose({ ...base, victimFile: skip })).diagnosis.verdict, 'INCONCLUSIVE');
});

function simulate(mode: string) {
  let count = 0;
  return async ({ sequence, probeType }: ProbeRequest) => {
    count++;
    let passed = probeType !== 'ORD';
    if (mode === 'flake') passed = count !== 2;
    if (mode === 'no-repro' || (mode === 'lost' && count > 6) || (mode === 'mixed' && count === 4))
      passed = true;
    if (mode === probeType) passed = false;
    return {
      sequence,
      probeType,
      passed,
      exitCode: passed ? 0 : 1,
      durationMs: 1,
      stdoutHash: 'raw',
      skipped: mode === 'skip',
      timedOut: mode === 'timeout',
      failureFingerprint: mode === 'different' ? String(count) : undefined,
    };
  };
}
const mock = { ...base, candidatePredecessors: [polluter] };
test('M04 mixed isolation', async () => {
  const r = await diagnose({ ...mock, runner: simulate('flake') });
  assert.equal(r.diagnosis.verdict, 'INTRINSIC_FLAKE');
  assert.equal(r.hypotheses[2].status, 'CONFIRMED');
});
for (const mode of ['REV', 'CTRL', 'timeout', 'skip', 'no-repro', 'lost', 'mixed', 'different']) {
  test('M05 abstain on ' + mode, async () => {
    const { diagnosis } = await diagnose({ ...mock, runner: simulate(mode) });
    assert.equal(diagnosis.verdict, 'INCONCLUSIVE');
    assert.equal(diagnosis.repairEligible, false);
  });
}
test('M06 budget, invalid controls and wrong observations', async () => {
  const runner = simulate('normal');
  const result = await diagnose({ ...mock, runner, budget: { maxProbes: 5 } });
  assert.equal(result.history.length, 5);
  assert.equal(result.diagnosis.verdict, 'INCONCLUSIVE');
  for (const control of [checkout, polluter]) {
    assert.equal(
      (await diagnose({ ...mock, runner, controlFile: control })).diagnosis.verdict,
      'INCONCLUSIVE',
    );
  }
  await assert.rejects(diagnose({ ...mock, runner, budget: { maxProbes: -1 } }));
  const mismatch = await diagnose({
    ...mock,
    runner: async (req) => ({ ...(await runner(req)), sequence: ['wrong'] }),
  });
  assert.match(mismatch.diagnosis.evidenceSummary, /Mismatched/);
});
test('M07 complements isolate separated cooperating files', async () => {
  const runner = simulate('normal');
  const result = await diagnose({
    ...base,
    runner: async (req) => {
      const r = await runner(req);
      const passed = !(
        req.sequence.at(-1) === checkout &&
        req.sequence.includes(polluter) &&
        req.sequence.includes(rate)
      );
      return { ...r, passed, exitCode: passed ? 0 : 1 };
    },
  });
  assert.deepEqual(result.diagnosis.polluterFiles, [polluter, rate]);
});
