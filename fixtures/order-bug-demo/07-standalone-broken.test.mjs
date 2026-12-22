import test from 'node:test';
import assert from 'node:assert/strict';
import { invoice } from './shared-state.mjs';

test('07-standalone-broken', () => {
  assert.equal(invoice(100), 120);
});
