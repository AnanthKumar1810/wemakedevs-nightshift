import test from 'node:test';
import assert from 'node:assert/strict';
import { checkout } from './shared-state.mjs';

test('05-checkout', () => {
  assert.equal(checkout('coffee'), 100);
});
