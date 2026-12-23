import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { runCli } from '../../src/cli/nightshift.js';
import { temp } from '../report/support.js';
const quiet = { print: () => {} };
test('J01 help, invalid inputs, missing store, thin wrapper', async () => {
  assert.match(
    execFileSync(process.execPath, ['--import', 'tsx', 'src/cli/main.ts', '--help'], {
      encoding: 'utf8',
    }),
    /verify-run/,
  );
  for (const args of [
    ['unknown'],
    ['start', '--other'],
    ['resume'],
    ['start', '--offline-stub'],
    ['verify-run'],
    ['verify-run', '--log', 'x', '--min-seconds', '-1'],
    ['verify-run', '--log', 'x', '--out', 'x'],
  ])
    assert.equal(await runCli(args, quiet), 2);
  assert.equal(await runCli([], quiet), 0);
});
test('J02 bounded sweep, audit thresholds and artifact protection', async (t) => {
  const dir = temp(t);
  const args = [
    'start',
    '--dry-sweep-only',
    '--output-dir',
    dir,
    '--max-cycles',
    '1',
    '--hours',
    '0.01',
    '--poll-seconds',
    '1',
  ];
  assert.equal(await runCli(args, { services: {}, ...quiet }), 0);
  const verify = ['verify-run', '--log', join(dir, 'night-shift.jsonl')];
  assert.equal(await runCli(verify, quiet), 1);
  assert.equal(
    await runCli([...verify, '--min-seconds', '0', '--out', join(dir, 'short.json')], quiet),
    0,
  );
  assert.ok(existsSync(join(dir, 'verification-summary.json')));
  assert.equal(await runCli(args, quiet), 1);
});
test('J03 interrupt CLI via SIGKILL and automatically resume with isolated evidence', async (t) => {
  const dir = temp(t);
  const args = [
    'demo:pull-the-plug',
    '--offline-stub',
    '--output-dir',
    dir,
    '--pause-after-investigate-ms',
    '30000',
  ];
  const proc = spawn(process.execPath, ['--import', 'tsx', 'src/cli/main.ts', ...args], {
    timeout: 60000,
  });
  let banner = '';
  proc.stdout.on('data', (chunk) => {
    banner += chunk;
    if (banner.includes('SAFE TO KILL NOW')) proc.kill('SIGKILL');
  });
  const [code, signal] = await once(proc, 'close');
  assert.equal(code, null);
  assert.equal(signal, 'SIGKILL');
  const messages: string[] = [];
  const deps = {
    print: (s: string) => {
      messages.push(s);
    },
  };
  assert.equal(
    await runCli(
      args.filter((x) => x !== '--offline-stub'),
      deps,
    ),
    1,
  );
  assert.equal(await runCli(args, deps), 0);
  assert.match(
    messages.join(''),
    /"skippedStages":\["triage","investigate"\],"executedStages":\["repair","verify","record"\]/,
  );
  assert.equal(await runCli(args, deps), 0);
  assert.equal(readFileSync(join(dir, 'pull-the-plug-demo.log'), 'utf8').trim().split('\n').length, 5);
  assert.ok(!existsSync(join(dir, 'night-shift.log')));
  assert.match(
    readFileSync(join(dir, 'pull-the-plug-report/morning-report.html'), 'utf8'),
    /CONFIRMED_POLLUTER/,
  );
});
test('J04 clean offline demo plus custom suite loading', async (t) => {
  const dir = temp(t);
  const args = [
    'demo:pull-the-plug',
    '--offline-stub',
    '--run-id',
    'clean',
    '--pause-after-investigate-ms',
    '0',
    '--output-dir',
    dir,
  ];
  assert.equal(await runCli(args, quiet), 0);
  const path = join(dir, 'targets.json');
  writeFileSync(path, '[]');
  assert.equal(
    await runCli(['start', '--targets', path, '--max-cycles', '1', '--output-dir', dir], quiet),
    1,
  );
});
test('J05 clean SIGTERM during a bounded wait, invalid pause', async (t) => {
  const dir = temp(t);
  assert.equal(await runCli(['demo:pull-the-plug', '--pause-after-investigate-ms', '-1'], quiet), 2);
  const { setTimeout: delay } = await import('node:timers/promises');
  const cli = runCli(['start', '--dry-sweep-only', '--output-dir', dir], { ...quiet, services: {} });
  await delay(50);
  process.emit('SIGTERM', 'SIGTERM');
  assert.equal(await cli, 130);
  assert.match(readFileSync(join(dir, 'night-shift.log'), 'utf8'), /STOPPED/);
});
