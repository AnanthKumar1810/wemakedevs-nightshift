import test from 'node:test';
import assert from 'node:assert/strict';
import { cache } from './shared-state.mjs';

test('02-cache-polluter', () => {
  cache.set('coffee', 70);
  assert.equal(cache.get('coffee'), 70);
});
