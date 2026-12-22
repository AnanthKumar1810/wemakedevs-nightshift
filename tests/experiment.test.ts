import assert from 'node:assert/strict';
import test from 'node:test';
import { investigate } from '../src/experiment.js';
import { trial } from '../src/fixture.js';

test('E01 measured order effect with reverse control first', () => {
  const sequences: string[][] = [];
  const result = investigate('regular-price','seed-sale-cache','reverse-first', (ids: string[]) => {
    sequences.push([...ids]);
    return trial(ids);
  });
  assert.equal(result.verdict, 'order-sensitive');
  assert.equal(sequences.length, 6);
  assert.deepEqual(sequences[2], ['regular-price','seed-sale-cache']);
});
test('E02 unrelated predecessor in forward-first trials', () => {
  assert.equal(investigate('regular-price','coffee-price','forward-first', trial).verdict, 'not-reproduced');
});
test('E03 second test failure defeats simple order explanation', () => {
  assert.equal(investigate('regular-price','sale-price','reverse-first', trial).verdict, 'insufficient');
});
test('E04 incomplete and failed executions cannot confirm an order effect', () => {
  for (const run of [() => ({}), () => { throw new Error('fixture unavailable'); }]) {
    assert.equal(investigate('regular-price','seed-sale-cache','reverse-first',run).verdict,'insufficient');
  }
});
test('E05 invalid budgets and repeated identities cannot launch trials', () => {
  let calls = 0;
  const probe = () => { calls++; return {}; };
  for (const n of [1, 2.5, 6, NaN]) {
    assert.throws(() => investigate('a', 'b', 'reverse-first', probe, n));
  }
  assert.throws(() => investigate('a', 'a', 'forward-first', probe));
  assert.throws(() => investigate('a', 'b', 'invalid', probe));
  assert.equal(calls, 0);
});
