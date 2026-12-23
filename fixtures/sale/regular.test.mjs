import test from 'node:test';
import assert from 'node:assert/strict';
import { quote } from './src/prices.mjs';

test('regular', () => {
  assert.equal(quote('tea'), 60);
});
