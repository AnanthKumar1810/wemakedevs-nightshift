import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { diagnoseOrderDependency } from '../../src/kernel/ddmin.js';

// Deliberate application-level state leak using a real cache package.
// This fixture makes no claim about bugs in the dependency.
test('Shared LRU across tenants leaks a price and tenant-scoped keys remove the reproduction', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lru-demo-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const victimFile = 'tenant-b.test.mjs',
    writer = 'tenant-a.test.mjs',
    controlFile = 'health.test.mjs';
  const write = (name: string, code: string) => writeFileSync(join(root, name), code);
  const shared = (scoped: boolean) =>
    write(
      'cache.mjs',
      `
    import {LRUCache} from ${JSON.stringify(import.meta.resolve('lru-cache'))};
    export const cache = new LRUCache({max:10});
    export const key = tenant => ${scoped ? "tenant + ':price'" : "'price'"};
  `,
    );
  const setup =
    "import test from 'node:test'; import assert from 'node:assert/strict'; import {cache,key} from './cache.mjs';";
  write(writer, setup + "test('store',()=>cache.set(key('a'),70))");
  write(victimFile, setup + "test('quote',()=>assert.equal(cache.get(key('b')) ?? 100, 100))");
  write(controlFile, setup + "test('health',()=>assert.equal(cache.max,10))");
  const input = {
    incident: {
      id: 'lru',
      repoPath: root,
      commitSha: 'fixture',
      testId: victimFile,
      failureFingerprint: 'unbound',
      source: 'sweep' as const,
      rawLogSnippet: '',
    },
    candidatePredecessors: [writer],
    victimFile,
    controlFile,
    budget: { trialsPerCondition: 2, maxProbes: 30 },
  };
  shared(false);
  const before = await diagnoseOrderDependency(input);
  assert.deepEqual(before.diagnosis.polluterFiles, [writer]);
  shared(true);
  const after = await diagnoseOrderDependency(input);
  assert.equal(after.diagnosis.verdict, 'INCONCLUSIVE');
  assert.equal(after.diagnosis.evidenceSummary, 'Full prefix did not reproduce failure');
  assert.ok(after.history.every((p) => p.passed));
});
