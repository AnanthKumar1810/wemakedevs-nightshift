import test from 'node:test';
import assert from 'node:assert/strict';
import { quote } from './src/prices.mjs';

test('price', () => {
  assert.equal(quote('coffee'), 100);
});
