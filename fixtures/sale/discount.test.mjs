import test from 'node:test';
import assert from 'node:assert/strict';
import { quote } from './src/prices.mjs';

test('discount', () => {
  assert.equal(quote('coffee', 30), 70);
});
