// Trusted sample for integration tests. Each process starts with a new module cache.
import assert from 'node:assert/strict';

const prices = new Map();
function lookup(sku, catalog) {
  if (!prices.has(sku)) prices.set(sku, catalog[sku]);
  return prices.get(sku);
}

const checks = new Map([
  ['seed-sale-cache', () => { prices.set('tea', 70); assert.equal(lookup('tea', {}), 70); }],
  ['sale-price', () => assert.equal(lookup('tea', { tea: 70 }), 70)],
  ['coffee-price', () => assert.equal(lookup('coffee', { coffee: 50 }), 50)],
  ['regular-price', () => assert.equal(lookup('tea', { tea: 100 }), 100)],
]);
const ids = process.argv.slice(2);
assert.ok(ids.length > 0 && ids.length <= 2 && new Set(ids).size === ids.length);
const results = new Map();
for (const id of ids) {
  const check = checks.get(id);
  assert.ok(check);
  try {
    check();
    results.set(id, 'pass');
  } catch (err) {
    results.set(id, err instanceof assert.AssertionError ? 'fail' : 'error');
  }
}
console.log(JSON.stringify(Object.fromEntries(results)));
