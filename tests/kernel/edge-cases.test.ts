import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diagnoseOrderDependency as diagnose } from '../../src/kernel/ddmin.js';
import { runProbe, type ProbeRequest } from '../../src/kernel/test-runner.js';

const incident = {
  id: 'incident',
  repoPath: 'fixtures/order-bug-demo',
  commitSha: 'local',
  testId: 'v',
  failureFingerprint: 'reported',
  source: 'ci' as const,
  rawLogSnippet: '',
};
const base = {
  incident,
  victimFile: 'v',
  controlFile: 'control',
  candidatePredecessors: ['a', 'b'],
  budget: { maxProbes: 60, trialsPerCondition: 2 },
};

function simulate(fail: (before: string[]) => boolean) {
  return async ({ sequence, probeType }: ProbeRequest) => {
    const passed = !fail(sequence.slice(0, sequence.indexOf('v')));
    return {
      sequence,
      probeType,
      passed,
      exitCode: Number(!passed),
      durationMs: 1,
      stdoutHash: 'mock',
      skipped: false,
      timedOut: false,
    };
  };
}

test('E01 minimization cannot substitute shipping for tax with the same error', async (t) => {
  const repoPath = mkdtempSync(join(tmpdir(), 'identity-'));
  t.after(() => rmSync(repoPath, { recursive: true, force: true }));
  for (const key of ['a', 'b', 'control'])
    writeFileSync(
      join(repoPath, key + '.test.mjs'),
      "import test from 'node:test';test('setup',()=>{globalThis." + key + '=true})',
    );
  writeFileSync(
    join(repoPath, 'v.test.mjs'),
    `import test from 'node:test';
    test('tax',()=>{if(globalThis.a && globalThis.b)throw Error('missing')});
    test('shipping',()=>{if(globalThis.a && !globalThis.b)throw Error('missing')});`,
  );
  const { diagnosis } = await diagnose({
    ...base,
    incident: { ...incident, repoPath },
    candidatePredecessors: ['a.test.mjs', 'b.test.mjs'],
    victimFile: 'v.test.mjs',
    controlFile: 'control.test.mjs',
  });
  assert.equal(diagnosis.repairEligible, false);
  assert.match(diagnosis.evidenceSummary, /Different victim/);
});

test('E03 reject a different failure from the first CI replay', async () => {
  const { diagnosis } = await diagnose({
    ...base,
    incident: { ...incident, failureFingerprint: 'f'.repeat(64) },
    candidatePredecessors: ['02-cache-polluter.test.mjs'],
    victimFile: '05-checkout.test.mjs',
    controlFile: '01-health.test.mjs',
  });
  assert.equal(diagnosis.repairEligible, false);
  assert.match(diagnosis.evidenceSummary, /Different victim/);
});

test('E07 omitted polluter survives triage shortcut', async () => {
  const { diagnosis, history } = await diagnose({
    ...base,
    preferredPredecessors: ['b'],
    runner: simulate((files) => files.includes('a')),
  });
  assert.deepEqual(diagnosis.polluterFiles, ['a']);
  assert.deepEqual(history[4].sequence, ['b', 'v']);
});

test('E10 record a second independent failing sequence', async () => {
  const { diagnosis } = await diagnose({
    ...base,
    runner: simulate((files) => files.includes('a') || files.includes('b')),
  });
  assert.deepEqual(diagnosis.polluterFiles, ['a']);
  assert.match(diagnosis.evidenceSummary, /disjoint failing sequence: \["b"\]/);
});

test('E11 three cooperating polluters separated by irrelevant files', async () => {
  const { diagnosis } = await diagnose({
    ...base,
    candidatePredecessors: ['a', 'x', 'b', 'c'],
    runner: simulate((files) => ['a', 'b', 'c'].every((f) => files.includes(f))),
  });
  assert.deepEqual(diagnosis.polluterFiles, ['a', 'b', 'c']);
});

test('E12 a masking test warrants investigation but no repair', async () => {
  const { diagnosis } = await diagnose({
    ...base,
    runner: simulate((files) => files.includes('a') && !files.includes('b')),
  });
  assert.match(diagnosis.evidenceSummary, /masking by b/);
  assert.equal(diagnosis.repairEligible, false);
});

test('E25 stop at probe budget for large interacting suites', async () => {
  const { diagnosis, history } = await diagnose({
    ...base,
    budget: { maxProbes: 10 },
    candidatePredecessors: Array.from({ length: 100 }, (_, i) => String(i)),
    runner: simulate((files) => files.length === 100),
  });
  assert.equal(history.length, 10);
  assert.equal(diagnosis.repairEligible, false);
  assert.match(diagnosis.evidenceSummary, /budget exhausted/);
});

test('E26 nested suites and native TypeScript distinguish identically named leaves', async (t) => {
  const workspaceRoot = mkdtempSync(join(tmpdir(), 'nested-'));
  t.after(() => rmSync(workspaceRoot, { recursive: true, force: true }));
  const probe = async (suite: string) => {
    writeFileSync(
      join(workspaceRoot, 'nested.test.mts'),
      `import test,{describe} from 'node:test';
      const label:string='${suite}';describe(label,()=>test('same',()=>{throw Error('same')}));`,
    );
    return runProbe({ workspaceRoot, sequence: ['nested.test.mts'], probeType: 'ISO' });
  };
  const a = await probe('billing'),
    b = await probe('checkout');
  assert.ok(a.failureFingerprint && b.failureFingerprint);
  assert.notEqual(a.failureFingerprint, b.failureFingerprint);
});

test('E30 unrelated skipped file does not hide sweep failure or validate a directed probe', async () => {
  const skip = '08-skipped-case.test.mjs',
    victim = '05-checkout.test.mjs';
  const sequence = ['02-cache-polluter.test.mjs', victim];
  const req = { workspaceRoot: incident.repoPath, probeType: 'ORD' as const };
  const sweep = await runProbe({ ...req, sequence: [skip, ...sequence] });
  assert.deepEqual(sweep.skippedFiles, [skip]);
  assert.deepEqual(sweep.eligibleFailures, [victim]);
  assert.equal(sweep.valid, false);
  assert.equal(
    sweep.failureFingerprints[victim],
    (await runProbe({ ...req, sequence })).failureFingerprint,
  );
});

test('A passing hint can trigger one revised experiment, never a verdict by itself', async () => {
  for (const answer of [['b'], ['fabricated'], ['a'], ['b', 'a'], []]) {
    let calls = 0;
    const { diagnosis, history } = await diagnose({
      ...base,
      candidatePredecessors: ['a', 'b', 'c'],
      preferredPredecessors: ['a'],
      runner: simulate((files) => files.includes('b')),
      reviseSelection: async (prior) => {
        calls++;
        assert.deepEqual(prior, ['a']);
        return answer;
      },
    });
    assert.equal(calls, 1);
    assert.deepEqual(diagnosis.polluterFiles, ['b']);
    assert.ok(history.every((p) => !p.sequence.includes('fabricated')));
    for (const type of ['CTRL', 'REV']) assert.ok(history.some((p) => p.probeType === type));
  }
});
test('A correct shortcut needs no second opinion', async () => {
  await diagnose({
    ...base,
    preferredPredecessors: ['a'],
    runner: simulate((files) => files.includes('a')),
    reviseSelection: async () => assert.fail('unnecessary retry'),
  });
});

test('12 probes suffice despite incorrect advice; reserve mandatory controls', async () => {
  for (const hint of [[], ['a'], ['b']]) {
    const { diagnosis, history } = await diagnose({
      ...base,
      preferredPredecessors: hint,
      budget: { maxProbes: 12, trialsPerCondition: 2 },
      runner: simulate((files) => files.includes('a')),
    });
    assert.deepEqual(diagnosis.polluterFiles, ['a']);
    assert.equal(history.length, 12);
    assert.deepEqual(
      history.slice(-6).map((p) => p.probeType),
      ['ORD', 'ORD', 'REV', 'REV', 'CTRL', 'CTRL'],
    );
  }
});
test('Passing subsets are reused during reduction, final forward check stays independent', async () => {
  const { history, diagnosis } = await diagnose({
    ...base,
    preferredPredecessors: ['a'],
    runner: simulate((files) => files.includes('b')),
  });
  assert.equal(history.filter((p) => p.probeType === 'DDMIN' && p.sequence[0] === 'a').length, 2);
  assert.equal(history.filter((p) => p.probeType === 'ORD').length, 4);
  assert.deepEqual(diagnosis.polluterFiles, ['b']);
});
