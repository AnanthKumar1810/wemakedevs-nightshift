import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('../fixtures/cache.mjs', import.meta.url));
const known = new Set(['seed-sale-cache', 'regular-price', 'coffee-price', 'sale-price']);

// Grant access to the bundled fixture only. A user-selected test runner requires separate isolation.
export function trial(ids: string[]): Record<string, string> {
  if (ids.length < 1 || ids.length > 2 || ids.some(id => !known.has(id)) || new Set(ids).size !== ids.length) {
    throw new Error('Unknown or invalid trial');
  }
  const child = spawnSync(process.execPath, [fixture, ...ids], {
    timeout: 4000, maxBuffer: 4096, shell: false, env: {}, encoding: 'utf8'
  });
  if (child.status !== 0 || child.error) throw new Error('Fixture execution failed');
  const result = JSON.parse(child.stdout);
  if (Object.keys(result).length !== ids.length || ids.some(id => !['pass', 'fail', 'error'].includes(result[id]))) {
    throw new Error('Missing or invalid observation');
  }
  return result;
}
