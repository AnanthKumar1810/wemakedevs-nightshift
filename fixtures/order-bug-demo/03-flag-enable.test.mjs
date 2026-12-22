import test from 'node:test';
import assert from 'node:assert/strict';
import { billing } from './shared-state.mjs';

test('03-flag-enable', () => {
  billing.overridesEnabled = true;
  assert.ok(billing.overridesEnabled);
});
