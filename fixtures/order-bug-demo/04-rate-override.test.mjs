import test from 'node:test';
import assert from 'node:assert/strict';
import { billing } from './shared-state.mjs';

test('04-rate-override', () => {
  billing.rates.set('standard', 0.05);
  assert.equal(billing.rates.get('standard'), 0.05);
});
