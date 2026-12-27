import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { inspectSources, analyzeSources } from '../../src/analysis/static-context.js';
import { keyRepair } from '../../src/adapters/llm-repair-adapter.js';
import { diagnoseOrderDependency } from '../../src/kernel/ddmin.js';

for (const n of [6, 10]) {
  test('budgeted ordered priority at size ' + n, async () => {
    const files = Array.from({ length: n }, (_, i) => 'f' + i);
    const run = (hint: string[], writers: string[]) =>
      diagnoseOrderDependency({
        incident: {
          id: 'p',
          commitSha: 'fixture',
          repoPath: '.',
          testId: 'v',
          source: 'sweep',
          rawLogSnippet: '',
          failureFingerprint: 'fixture',
        },
        victimFile: 'v',
        controlFile: 'u',
        candidatePredecessors: files,
        preferredPredecessors: hint,
        budget: { maxProbes: 40 + n * 4, trialsPerCondition: 2 },
        runner: async ({ sequence, probeType }) => {
          const prior = sequence.slice(0, sequence.indexOf('v'));
          const indices = prior.filter((f) => files.includes(f)).map((f) => files.indexOf(f));
          assert.deepEqual(
            indices,
            [...indices].sort((a, b) => a - b),
          );
          const passed = !writers.every((f) => prior.includes(f));
          return {
            probeType,
            sequence,
            passed,
            exitCode: Number(!passed),
            durationMs: 1,
            stdoutHash: 'test',
            timedOut: false,
            skipped: false,
          };
        },
      });
    const last = [files[n - 1]];
    const baseline = await run([], last);
    const good = await run(last, last);
    assert.ok(good.history.length < baseline.history.length);
    for (const writer of files) {
      for (const hint of [[writer], [files[(files.indexOf(writer) + 1) % n]]]) {
        const result = await run(hint, [writer]);
        assert.deepEqual(result.diagnosis.polluterFiles, [writer]);
        for (const type of ['REV', 'CTRL'])
          assert.equal(result.history.filter((p) => p.probeType === type).length, 2);
        assert.ok(result.history.filter((p) => p.probeType === 'ORD').length >= 4);
      }
    }
    const both = [files[0], files[n - 1]];
    const pair = await run([...both].reverse(), both);
    assert.deepEqual(pair.diagnosis.polluterFiles, both);
    console.log({ n, unguided: baseline.history.length, guided: good.history.length });
  });
}
test('one-hop cache reads and feature dependencies are suggestions', () => {
  const dir = 'fixtures/order-bug-demo/';
  const candidates = ['03-flag-enable', '02-cache-polluter', '04-rate-override'].map(
    (f) => f + '.test.mjs',
  );
  for (const [victim, expected] of [
    ['05-checkout', [1]],
    ['06-invoice', [0, 2]],
    ['07-standalone-broken', [0, 2]],
  ] as const) {
    const result = inspectSources(dir, victim + '.test.mjs', candidates, ['shared-state.mjs']);
    assert.deepEqual(
      result.selected,
      expected.map((i) => candidates[i]),
    );
  }
});
test('direct global and environment writes preserve order, comparisons are not assignments', () => {
  assert.deepEqual(
    analyzeSources(
      {
        a: 'process.env.KEY = 1',
        b: 'globalThis.foo === 2',
        c: 'globalThis.foo=3',
        v: 'process.env.KEY + globalThis.foo',
      },
      'v',
      ['c', 'b', 'a'],
    ).selected,
    ['c', 'a'],
  );
});
test('source context refuses traversal, non-code and oversized input', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'context-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'v.js'), 'x'.repeat(33000));
  for (const path of ['../v.js', 'key.env', 'v.js'])
    assert.throws(() => inspectSources(dir, path, []));
});
for (const mode of [
  'ok',
  'test edit',
  'outside',
  'code',
  'unknown',
  'alias',
  'ambiguous',
  'changed',
]) {
  test('restricted model edit ' + mode, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'keys-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, 'src'));
    const file = 'src/a.js',
      path = join(root, file),
      body = 'function read(id,tenant){\n const key = id;\n return key;\n}';
    writeFileSync(path, mode === 'ambiguous' ? body + body : body);
    writeFileSync(join(root, 'a.test.js'), 'untouched');
    if (mode === 'alias') symlinkSync('a.js', join(root, 'src/b.js'));
    const adapter = keyRepair(
      mode === 'alias' ? 'src/b.js' : mode === 'outside' ? '../a.js' : file,
      async () => {
        if (mode === 'changed') writeFileSync(path, 'changed');
        return {
          file: mode === 'test edit' ? 'a.test.js' : file,
          expression:
            mode === 'code'
              ? 'JSON.stringify([id]); throw Error()'
              : mode === 'unknown'
                ? 'JSON.stringify([absent])'
                : 'JSON.stringify([id,tenant])',
        };
      },
    );
    const result = await adapter.requestBoundedRepair({
      worktreePath: root,
      protectedTestFiles: ['a.test.js'],
      allowedWritePrefixes: ['src'],
      prompt: 'fix',
    });
    assert.equal(result.status, mode === 'ok' ? 'SUCCESS' : 'POLICY_VIOLATION');
    assert.equal(readFileSync(join(root, 'a.test.js'), 'utf8'), 'untouched');
    assert.equal(readFileSync(path, 'utf8').includes('JSON.stringify'), mode === 'ok');
  });
}
test('an overlapping resource cannot convert standalone failure to a polluter', async () => {
  const repoPath = 'fixtures/order-bug-demo',
    victimFile = '07-standalone-broken.test.mjs';
  const candidatePredecessors = ['03-flag-enable.test.mjs', '04-rate-override.test.mjs'];
  const { diagnosis } = await diagnoseOrderDependency({
    incident: {
      id: 'standalone',
      commitSha: 'fixture',
      repoPath,
      testId: victimFile,
      source: 'sweep',
      rawLogSnippet: '',
      failureFingerprint: 'fixture',
    },
    victimFile,
    candidatePredecessors,
    controlFile: '01-health.test.mjs',
    preferredPredecessors: candidatePredecessors,
    budget: { maxProbes: 52, trialsPerCondition: 2 },
  });
  assert.equal(diagnosis.verdict, 'STANDALONE_FAILURE');
  assert.equal(diagnosis.repairEligible, false);
});

test('a namespace clear and read do not establish collection identity', () => {
  const data = analyzeSources({ a: 'api.clear()', v: 'api.read()' }, 'v', ['a']);
  assert.deepEqual(data.selected, []);
});
