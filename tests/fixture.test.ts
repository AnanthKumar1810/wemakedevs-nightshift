import test from 'node:test';
import assert from 'node:assert/strict';
import { trial } from '../src/fixture.js';

const target = 'regular-price';
const seed = 'seed-sale-cache';

test('F01 fresh process per trial and shared cache within pair', () => {
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(trial([target]), { [target]: 'pass' });
    assert.deepEqual(trial([seed, target]), { [seed]: 'pass', [target]: 'fail' });
    assert.deepEqual(trial([target, seed]), { [target]: 'pass', [seed]: 'pass' });
  }
});

test('F02 unrelated test leaves price alone', () => {
  assert.equal(trial(['coffee-price', target])[target], 'pass');
});

test('F03 reverse pair reveals a second failure, retain both outcomes', () => {
  assert.deepEqual(trial([target, 'sale-price']), { [target]: 'pass', 'sale-price': 'fail' });
});

test('F04 reject unknown tests, repeated IDs and invalid lengths before launch', () => {
  for (const ids of [[], ['other'], [target, target], [seed, target, 'coffee-price']]) {
    assert.throws(() => trial(ids), /invalid trial/);
  }
});
