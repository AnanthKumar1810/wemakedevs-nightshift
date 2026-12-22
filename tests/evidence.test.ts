import assert from 'node:assert/strict';
import test from 'node:test';
import { classify } from '../src/verdict.js';

const P = ['pass', 'pass'];
const F = ['fail', 'fail'];
const variants = [
  ['V01', P, F, P, 'order-sensitive'],
  ['V02', F, F, F, 'persistent'],
  ['V03', P, P, P, 'not-reproduced'],
  ['V04', F, P, P, 'inconclusive'],
  ['V05', P, ['pass', 'fail'], P, 'mixed'],
  ['V06', P, ['fail', 'skip'], P, 'insufficient'],
  ['V07', P, ['fail', 'error'], P, 'insufficient'],
  ['V08', P, F, ['pass'], 'insufficient'],
  ['V09', P, ['fail', 'TIMEOUT'], P, 'insufficient'],
  ['V10', ['pass', 'fail'], ['fail', 'error'], P, 'insufficient'],
  ['V11', P, F, F, 'inconclusive'],
  ['V12', [], [], [], 'insufficient'],
] as const;

for (const [id, alone, after, reversed, expected] of variants) {
  test(id + ' ' + expected, () => {
    assert.equal(classify(alone, after, reversed), expected);
  });
}
