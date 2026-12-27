import test from 'node:test';
import assert from 'node:assert/strict';
import { pricingFixture } from '../pricing-fixture.js';
import { runFreeform, type PatchGenerator } from '../../src/adapters/freeform-repair.js';
const patch = {
  rootCauseAnalysis: 'Different tenants share a key',
  suspectedSharedResource: 'cache',
  targetFile: 'src/quote.mjs',
  searchBlock: 'const key = sku;',
  replaceBlock: 'const key = JSON.stringify([tenant, sku]);',
};
async function run(generate: PatchGenerator) {
  const fixture = await pricingFixture();
  try {
    return (await runFreeform({ ...fixture.input, model: 'test', generate })).attempts;
  } finally {
    fixture.close();
  }
}
test('synthesis gets only public inputs and runs all controls twice', async () => {
  const [a] = await run(async (p) => {
    assert.doesNotMatch(p, /JSON.stringify|water|repeat.test|isolation.test|control.test/);
    return patch;
  });
  assert.equal(a.status, 'APPROVED_FOR_HUMAN_REVIEW');
  assert.deepEqual(a.after, a.before);
  assert.equal(Object.keys(a.before).length, 6);
  assert.equal(a.probes.length, 16);
  assert.ok(a.probes.every((p) => p.passed));
});
test('exact failing regression returned to retry', async () => {
  const prompts: string[] = [];
  const [a, b] = await run(async (p) => {
    prompts.push(p);
    return prompts.length === 1
      ? { ...patch, replaceBlock: 'const key = JSON.stringify([tenant,sku,price]);' }
      : patch;
  });
  assert.equal(a.status, 'REJECTED_TESTS_FAILED');
  assert.match(a.probes.at(-1)!.tap!, /8 !== 5/);
  assert.ok(prompts[1].includes(JSON.stringify(a.probes.at(-1))));
  assert.equal(b.status, 'APPROVED_FOR_HUMAN_REVIEW');
});
test('invalid search bounded to two attempts', async () => {
  const attempts = await run(async () => ({ ...patch, searchBlock: 'absent' }));
  assert.equal(attempts.length, 2);
  assert.match(attempts[1].reason, /exactly once/);
});
for (const targetFile of ['quote.test.mjs', 'package.json', 'src/../src/quote.mjs'])
  test('veto ' + targetFile, async () => {
    const a = await run(async () => ({ ...patch, targetFile }));
    assert.equal(a.length, 1);
    assert.match(a[0].reason, /Oracle veto/);
    assert.equal(a[0].probes.length, 0);
  });
test('reject generated calls before execution', async () => {
  const a = await run(async () => ({ ...patch, replaceBlock: 'const key = process.exit(0);' }));
  assert.ok(a.every((r) => r.status === 'REJECTED_ORACLE_VIOLATION' && !r.probes.length));
});
test('the observed hardcoded-price proposal never reaches a probe', async () => {
  const attempts = await run(async () => ({
    ...patch,
    searchBlock: 'cache.set(key, price);',
    replaceBlock: 'cache.set(key, 100);',
  }));
  assert.equal(attempts.length, 2);
  assert.ok(
    attempts.every((a) => a.status === 'REJECTED_ORACLE_VIOLATION' && !a.probes.length && !a.diff),
  );
});
test('delimiter collisions fail isolation even after the original order passes', async () => {
  const attempts = await run(async () => ({
    ...patch,
    replaceBlock: "const key = tenant + ':' + sku;",
  }));
  assert.equal(attempts.length, 2);
  for (const a of attempts) {
    assert.equal(a.status, 'REJECTED_TESTS_FAILED');
    assert.deepEqual(a.probes.at(-1)?.sequence, ['isolation.test.mjs']);
    assert.match(a.probes.at(-1)!.tap!, /31 !== 33/);
  }
});
test('reject the previously accepted live delimiter proposal', async () => {
  const attempts = await run(async () => ({
    ...patch,
    replaceBlock: 'const key = `${tenant}-${sku}`;',
  }));
  assert.equal(attempts.length, 2);
  for (const a of attempts) {
    assert.equal(a.status, 'REJECTED_TESTS_FAILED');
    assert.match(a.probes.at(-1)!.tap!, /distinct tuples collided with delimiter -/);
  }
});
