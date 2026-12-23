import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalize, parseTap, runProbe } from '../../src/kernel/test-runner.js';

const root = 'fixtures/order-bug-demo';
const checkout = '05-checkout.test.mjs';
const polluter = '02-cache-polluter.test.mjs';
const probe = (sequence: string[], victimFile = checkout) =>
  runProbe({ workspaceRoot: root, sequence, victimFile, probeType: 'ORD' });

test('R01 exact file order, victim attribution and stable fingerprints', async () => {
  assert.ok((await probe([checkout])).passed);
  const a = await probe([polluter, checkout]);
  const b = await probe([polluter, checkout]);
  assert.equal(a.passed, false);
  assert.deepEqual(a.failed, [checkout]);
  assert.match(a.failureFingerprint ?? '', /^[a-f0-9]{64}$/);
  assert.equal(a.failureFingerprint, b.failureFingerprint);
  assert.equal(a.stdoutHash, b.stdoutHash);
  assert.ok((await probe([checkout, polluter])).passed);
  assert.equal((await probe(['07-standalone-broken.test.mjs', checkout])).valid, false);
});
test('R02 skip and TODO never pass, missing TAP is invalid', async () => {
  const s = '08-skipped-case.test.mjs';
  const result = await probe([s], s);
  assert.ok(result.skipped && !result.passed && !result.tests[0].passed);
  assert.ok(parseTap('    ok 1 - case # TODO', [s]).skipped);
  assert.equal(parseTap('', [s]).complete, false);
});
test('R03 normalized ANSI, timestamps, addresses and durations', () => {
  assert.equal(
    normalize('\x1b[31m/tmp/abc/a 2026-12-23T10:10:10Z 0xAA 42ms\x1b[0m'),
    '<tmp>/a <date> <hex> <duration>',
  );
});
test('R04 rejects duplicate, empty, absolute, traversal, non-test and bad timeout', async () => {
  for (const sequence of [
    [checkout, checkout],
    [],
    ['/etc/passwd'],
    ['../cache.mjs'],
    ['shared-state.mjs'],
  ]) {
    await assert.rejects(probe(sequence, sequence[0]));
  }
  await assert.rejects(
    runProbe({ workspaceRoot: root, sequence: [checkout], probeType: 'ISO', timeoutMs: 0 }),
  );
});
test('R05 symlink escape and canonical duplicates', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fs-path-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const req = { workspaceRoot: dir, probeType: 'ISO' as const };
  symlinkSync(process.execPath, join(dir, 'outside.test.mjs'));
  await assert.rejects(runProbe({ ...req, sequence: ['outside.test.mjs'] }));
  writeFileSync(join(dir, checkout), '');
  symlinkSync(checkout, join(dir, 'alias.test.mjs'));
  await assert.rejects(runProbe({ ...req, sequence: [checkout, 'alias.test.mjs'] }));
});
test('R06 forced timeout escalates and noisy output cannot pass', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fs-slow-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const req = { workspaceRoot: dir, sequence: [checkout], probeType: 'ISO' as const };
  const file = join(dir, checkout);
  writeFileSync(
    file,
    "import test from 'node:test'; process.on('SIGTERM',()=>{}); test('hang',()=>new Promise(()=>setInterval(()=>{},500)))",
  );
  const result = await runProbe({ ...req, timeoutMs: 500 });
  assert.ok(result.timedOut && !result.passed && result.durationMs < 4000);
  writeFileSync(file, "import test from 'node:test';test('loud',()=>console.log('x'.repeat(600000)))");
  const loud = await runProbe(req);
  assert.ok(loud.truncated && !loud.passed);
});

test('R07 Node test timeout, cancellation, empty suite and corrupt output abstain', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fs-invalid-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const check = async (body: string) => {
    writeFileSync(join(dir, checkout), "import test from 'node:test';" + body);
    return runProbe({ workspaceRoot: dir, sequence: [checkout], probeType: 'ISO', timeoutMs: 2500 });
  };
  const deadline = await check(
    "test('inner',{timeout:20},()=>new Promise(resolve=>setTimeout(resolve,80)))",
  );
  assert.ok(deadline.timedOut && !deadline.passed);
  const cancelled = await check("test('cancel',{signal:AbortSignal.abort()},()=>{})");
  assert.ok(cancelled.skipped && !cancelled.passed);
  assert.equal((await check('')).valid, false);
  assert.equal((await check('process.exit(0)')).valid, false);
});

test(
  'R08 timeout stops descendants with inherited pipes',
  { skip: process.platform === 'win32', timeout: 6000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'fs-child-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(
      join(dir, 'child.mjs'),
      `
    import {writeFileSync} from 'node:fs';
    process.on('SIGTERM',()=>{});
    writeFileSync('started','yes');
    setTimeout(()=>writeFileSync('survived','yes'),1800);
  `,
    );
    writeFileSync(
      join(dir, checkout),
      `
    import {spawn} from 'node:child_process';
    import test from 'node:test';
    test('child',()=>new Promise(done=>spawn(process.execPath,['child.mjs'],{stdio:'inherit'}).on('exit',done)));
  `,
    );
    const result = await runProbe({
      workspaceRoot: dir,
      sequence: [checkout],
      probeType: 'ISO',
      timeoutMs: 1200,
    });
    assert.ok(result.timedOut && result.durationMs < 1900);
    assert.ok(existsSync(join(dir, 'started')));
    await new Promise((done) => setTimeout(done, 800));
    assert.ok(!existsSync(join(dir, 'survived')));
  },
);

test('R09 large indented TAP output keeps stable duration normalization', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tap-spacing-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'spacing.test.mjs'),
    "import test from 'node:test';test('spacing',t=>t.diagnostic(' '.repeat(80000)+'data'));");
  const run = () => runProbe({ workspaceRoot: dir, sequence: ['spacing.test.mjs'], probeType: 'ISO' });
  const a = await run();
  assert.ok(a.passed);
  assert.equal(a.stdoutHash, (await run()).stdoutHash);
});
