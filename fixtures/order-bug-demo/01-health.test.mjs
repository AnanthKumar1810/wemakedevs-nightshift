import test from 'node:test';
import assert from 'node:assert/strict';

test('01-health', () => {
  assert.equal(new URL('https://example.org/health').pathname, '/health');
});
