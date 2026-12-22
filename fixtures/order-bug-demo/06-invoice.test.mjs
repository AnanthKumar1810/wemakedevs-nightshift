import test from 'node:test';
import assert from 'node:assert/strict';
import { invoice } from './shared-state.mjs';

test('06-invoice', () => {
  assert.equal(invoice(100), 118);
});
