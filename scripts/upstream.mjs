// Validate a controlled application bug against the published package and its original tests.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { diagnoseOrderDependency } from '../src/kernel/ddmin.ts';
const load = createRequire(join(resolve(process.argv[2]), 'package.json'));
const entry = load.resolve('fast-json-stable-stringify');
const pkg = load('fast-json-stable-stringify/package.json');
assert.equal(pkg.version, '2.1.0');
const testDir = join(dirname(entry), 'test');
const suites = readdirSync(testDir)
  .filter((n) => n.endsWith('.js'))
  .sort();
assert.equal(suites.length, 4);
const upstream = suites.map((name) => {
  const tap = execFileSync(process.execPath, [join(testDir, name)], { encoding: 'utf8' });
  assert.match(tap, /# ok/);
  return { name, passes: Number(tap.match(/# pass\s+(\d+)/)[1]) };
});
const root = mkdtempSync(join(tmpdir(), 'stable-app-'));
try {
  const files = ['a.test.mjs', 'b.test.mjs', 'c.test.mjs'],
    victimFile = 'quote.test.mjs',
    controlFile = 'health.test.mjs';
  const write = (f, body) => writeFileSync(join(root, f), body);
  const test = (f, body) =>
    write(
      f,
      "import test from 'node:test';import assert from 'node:assert/strict';import {quote} from './app.mjs';test('quote',()=>{" +
        body +
        '});',
    );
  test(files[0], "quote('US','tea',80)");
  test(files[1], "quote('UK','tea',80)");
  test(files[2], "quote('IN','coffee',85)");
  test(victimFile, "assert.equal(quote('IN','tea',100),100)");
  test(controlFile, "assert.equal(quote('IN','coffee',100),100)");
  const measure = async (scoped) => {
    write(
      'app.mjs',
      `import stringify from '${pathToFileURL(entry).href}';
 const cache=new Map();
 export function quote(country,item,price){
 const key=stringify({${scoped ? 'country,' : ''}item});
 if(!cache.has(key))cache.set(key,price);
 return cache.get(key);
 }`,
    );
    const { diagnosis, history } = await diagnoseOrderDependency({
      incident: {
        id: 'prices',
        source: 'sweep',
        repoPath: root,
        testId: victimFile,
        commitSha: 'fixture',
        rawLogSnippet: '',
        failureFingerprint: 'fixture',
      },
      controlFile,
      victimFile,
      candidatePredecessors: files,
      budget: { trialsPerCondition: 2, maxProbes: 60 },
    });
    return {
      diagnosis,
      probes: history.map(({ probeType, sequence, passed }) => ({ probeType, sequence, passed })),
    };
  };
  const before = await measure(false);
  assert.equal(before.diagnosis.verdict, 'CONFIRMED_POLLUTER');
  assert.match(before.diagnosis.evidenceSummary, /disjoint/);
  const after = await measure(true);
  assert.equal(after.diagnosis.verdict, 'INCONCLUSIVE');
  assert.ok(after.probes.every((p) => p.passed));
  console.log(
    JSON.stringify({ package: pkg.name, version: pkg.version, upstream, before, after }, null, 2),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
