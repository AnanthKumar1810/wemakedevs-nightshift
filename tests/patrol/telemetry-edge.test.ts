import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { temp } from '../report/support.js';
import { runCli } from '../../src/cli/nightshift.js';
import { telemetry, type PatrolOptions } from '../../src/patrol/patrol.js';
import type { SweepTarget } from '../../src/patrol/incident.js';

const checkout = '05-checkout.test.mjs';
const sha = 'a'.repeat(40);
const other = 'b'.repeat(40);
const fingerprint = '1'.repeat(64);
const target: SweepTarget = {
  id: 'A',
  workspaceRoot: 'fixtures/order-bug-demo',
  testFiles: [checkout],
  controlFile: '01-health.test.mjs',
  protectedTestFiles: [checkout, '01-health.test.mjs'],
  allowedWritePrefixes: [],
};

function options(failures: unknown[], analyzedRevision: string): PatrolOptions {
  return {
    runId: 'telemetry',
    repoRoot: target.workspaceRoot,
    sweepTargets: [target],
    tirionAdapter: {
      async readCiFailures() {
        return { available: true, failures };
      },
      async requestBoundedRepair() {
        throw Error('unexpected repair');
      },
    },
    sonarClient: {
      async fetchQualityGateStatus() {
        return { status: 'OK', passed: true, analyzedRevision };
      },
      async fetchOpenIssues() {
        return {
          status: 'OK',
          issues: [
            {
              component: checkout,
              key: '1',
              message: 'issue',
              rule: 'rule',
              filePath: checkout,
              severity: 'MAJOR',
              type: 'BUG',
              status: 'OPEN',
            },
          ],
        };
      },
    },
  };
}

test('E17 two real timeouts fail the CLI patrol even though both sweeps ran', async (t) => {
  const dir = temp(t);
  const status = await runCli(
    [
      'start',
      '--output-dir',
      dir,
      '--dry-sweep-only',
      '--max-cycles',
      '2',
      '--poll-seconds',
      '0.001',
    ],
    { sweepTargets: [{ ...target, timeoutMs: 1 }], services: {}, print: () => {} },
  );
  assert.equal(status, 1);
  const rows = readFileSync(join(dir, 'night-shift.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    rows.filter((r) => r.phase === 'sweep').map((r) => r.result),
    ['TIMEOUT', 'TIMEOUT'],
  );
});

test('E19 CI and Sonar tickets must not cross revisions', async () => {
  const row = { testId: checkout, failureFingerprint: fingerprint };
  const stale = options([{ ...row, commitSha: other }], sha);
  assert.deepEqual((await telemetry(stale, sha, target)).tickets.get(checkout), {
    source: 'sonar',
  });
  const current = options([{ ...row, revision: sha }], other);
  assert.deepEqual((await telemetry(current, sha, target)).tickets.get(checkout), {
    source: 'ci',
    fingerprint,
  });
  assert.equal(
    (await telemetry(options([{ ...row, sha: other }], other), sha, target)).tickets.size,
    0,
  );
});

test('E20 identical test paths require explicit target ownership', async () => {
  const second = { ...target, id: 'B', workspaceRoot: 'another' };
  const row = { testId: checkout, failureFingerprint: fingerprint, sha };
  const config = options([row, { ...row, targetId: second.id }], sha);
  config.sweepTargets.push(second);
  assert.equal((await telemetry(config, sha, target)).tickets.size, 0);
  assert.deepEqual((await telemetry(config, sha, second)).tickets.get(checkout), {
    source: 'ci',
    fingerprint,
  });
});

test('CI batch preserves simultaneous fingerprints and skips unversioned claims', async () => {
  const row = { testId: checkout, sha, failureFingerprint: fingerprint };
  const data = await telemetry(
    options(
      [row, { ...row, failureFingerprint: other.padEnd(64, 'b') }, { ...row, sha: undefined }],
      sha,
    ),
    sha,
    target,
  );
  assert.equal(data.batch.length, 2);
  assert.notEqual(data.batch[0][1].fingerprint, data.batch[1][1].fingerprint);
});

test('Stale Sonar and unavailable CI never present as fresh evidence', async () => {
  const row = { testId: checkout, sha, failureFingerprint: fingerprint };
  const config = options([], other);
  config.tirionAdapter!.readCiFailures = async () => ({ available: false, failures: [row] });
  const measured = await telemetry(config, sha, target);
  assert.equal(measured.status, 'STALE_SHA_MISMATCH');
  assert.equal(measured.batch.length, 0);
  assert.match(measured.detail, /CI=unavailable accepted=0/);
});
