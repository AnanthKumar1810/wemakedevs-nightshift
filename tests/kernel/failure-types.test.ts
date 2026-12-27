import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runProbe } from '../../src/kernel/test-runner.js';
import { diagnoseOrderDependency } from '../../src/kernel/ddmin.js';
test('same victim assertion and TypeError cannot substitute during minimization', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'finger-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (f: string, body: string) =>
    writeFileSync(
      join(root, f),
      "import test from 'node:test';import assert from 'node:assert/strict';test('price',()=>{" +
        body +
        '})',
    );
  const [a, b, c, v] = ['a', 'b', 'c', 'v'].map((n) => n + '.test.mjs');
  write(a, 'globalThis.a=true');
  write(b, 'globalThis.b=true');
  write(c, '');
  write(
    v,
    "if(globalThis.a&&globalThis.b)assert.equal(70,100);else if(globalThis.a||globalThis.b)throw new TypeError('undefined')",
  );
  const probe = (sequence: string[]) =>
    runProbe({ workspaceRoot: root, sequence, victimFile: v, probeType: 'ORD' });
  const ord = await probe([a, b, v]),
    sub = await probe([a, v]);
  assert.ok(ord.valid && sub.valid && ord.failureFingerprint && sub.failureFingerprint);
  assert.notEqual(ord.failureFingerprint, sub.failureFingerprint);
  const { diagnosis } = await diagnoseOrderDependency({
    incident: {
      id: 'type',
      source: 'ci',
      repoPath: root,
      testId: v,
      commitSha: 'fixture',
      rawLogSnippet: '',
      failureFingerprint: ord.failureFingerprint,
    },
    candidatePredecessors: [a, b],
    victimFile: v,
    controlFile: c,
    budget: { maxProbes: 32, trialsPerCondition: 2 },
  });
  assert.equal(diagnosis.repairEligible, false);
  assert.match(diagnosis.evidenceSummary, /Different victim/);
  for (const code of [
    "import test from 'node:test';test.skip('price',()=>{})",
    'export const empty=true;',
  ]) {
    writeFileSync(join(root, v), code);
    const result = await probe([a, v]);
    assert.equal(result.valid, false);
    assert.equal(result.passed, false);
  }
});
