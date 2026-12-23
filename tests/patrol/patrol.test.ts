import { once } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  generateDeterministicPermutation,
  runOvernightPatrol,
  type PatrolOptions,
} from '../../src/patrol/patrol.js';
import { temp } from '../report/support.js';
import { setup, control, polluter, victim } from '../omega/fixtures/support.js';
import { verifyQualifyingRun } from '../../src/report/verify-run.js';
import { runCli } from '../../src/cli/nightshift.js';
import { loadJob } from '../../src/patrol/incident.js';
test('N01 reproducible factorial cycle spans all 24 orders', () => {
  const files = ['a', 'b', 'c', 'd'],
    orders = new Set<string>();
  for (let n = 0; n < 24; n++) {
    const order = generateDeterministicPermutation(files, n);
    assert.deepEqual(order, generateDeterministicPermutation(files, n));
    orders.add(order.join());
    assert.deepEqual(order.sort(), files);
  }
  assert.equal(orders.size, 24);
});
test('N02 real sweeps and repair with transient Sonar outage then resume report', async (t) => {
  const dir = temp(t),
    repo = join(dir, 'repo'),
    out = join(dir, 'runs');
  mkdirSync(join(repo, 'src'), { recursive: true });
  for (const f of [victim, polluter, control, 'shared-state.mjs']) {
    const data = readFileSync(join('fixtures/order-bug-demo', f), 'utf8').replace(
      './shared-state.mjs',
      './src/shared-state.mjs',
    );
    writeFileSync(join(repo, f.startsWith('shared') ? 'src' : '', f), data);
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '-qb', 'main');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.org', 'commit', '-qm', 'start');
  const modelProvider = setup(dir).model?.provider;
  let calls = 0;
  const options: PatrolOptions = {
    repoRoot: repo,
    outputDir: out,
    runId: 'patrol',
    maxCycles: 2,
    pollIntervalMs: 1,
    healthCheckUrl: 'http://127.0.0.1:1/health',
    modelProvider,
    sweepTargets: [
      {
        id: 'suite',
        workspaceRoot: repo,
        testFiles: [victim, polluter],
        controlFile: control,
        allowedWritePrefixes: ['src'],
        protectedTestFiles: [victim, polluter, control],
      },
    ],
    sonarClient: {
      async fetchOpenIssues() {
        return { issues: [], status: 'OK' };
      },
      async fetchQualityGateStatus(sha) {
        if (++calls === 1) throw Error('offline');
        return { status: 'OK', passed: sha === git('rev-parse', 'HEAD') };
      },
    },
    tirionAdapter: {
      async readCiFailures() {
        return { available: true, failures: [{ testId: 'untrusted.mjs' }] };
      },
      async requestBoundedRepair({ worktreePath }) {
        const path = join(worktreePath, 'src/shared-state.mjs');
        writeFileSync(
          path,
          readFileSync(path, 'utf8').replace('cache.get(sku)', "cache.get('regular:'+sku)"),
        );
        return { status: 'SUCCESS', final_text: 'done', outcome: 'success', retryable: false };
      },
    },
  };
  const summary = await runOvernightPatrol(options);
  assert.equal(summary.sweepsExecuted, 2);
  assert.equal(summary.sonarGateStatus, 'OK');
  assert.equal(summary.incidents.length, 1);
  const result = summary.incidents[0];
  assert.equal(result.verificationVerdict.status, 'APPROVED_FOR_HUMAN_REVIEW');
  assert.deepEqual(result.probeCounts, { ISO: 2, ORD: 4, REV: 2, CTRL: 2 });
  assert.match(readFileSync(join(out, 'night-shift.log'), 'utf8'), /gate=UNAVAILABLE/);
  const verified = verifyQualifyingRun({
    jsonlPath: join(out, 'night-shift.jsonl'),
    minDurationSeconds: 0,
  });
  assert.deepEqual(verified.failures, []);
  assert.equal(verified.metrics.workflowStages, 5);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('worktree', 'list').split('\n').length, 1);
  const id = result.diagnosis.incidentId,
    store = join(out, 'night-shift.sqlite');
  const args = ['resume', '--store', store, '--run-id', id, '--output-dir', out];
  assert.equal(await runCli(args, { print: () => {} }), 1);
  assert.equal(await runCli([...args, '--repo', repo], { services: options, print: () => {} }), 0);
  await assert.rejects(runOvernightPatrol(options));
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=test@example.org',
    'commit',
    '--allow-empty',
    '-qm',
    'changed',
  );
  assert.throws(() => loadJob(store, id));
});
test('N03 transient invalid suite, heartbeat and abort during wait', async (t) => {
  const dir = temp(t);
  const controller = new AbortController();
  const opts: PatrolOptions = {
    runId: 'abort',
    repoRoot: '.',
    outputDir: dir,
    pollIntervalMs: 5000,
    abortSignal: controller.signal,
    sweepTargets: [
      {
        id: 'missing',
        workspaceRoot: '.',
        testFiles: ['missing.test.js'],
        controlFile: 'control',
        allowedWritePrefixes: [],
        protectedTestFiles: [],
      },
    ],
    sonarClient: {
      async fetchOpenIssues() {
        throw Error();
      },
      async fetchQualityGateStatus() {
        throw Error();
      },
    },
    tirionAdapter: {
      async readCiFailures() {
        throw Error();
      },
      async requestBoundedRepair() {
        throw Error();
      },
    },
  };
  const pending = runOvernightPatrol(opts);
  await delay(80);
  controller.abort();
  const s = await pending;
  assert.ok(s.humanIntervention);
  assert.ok(s.timeline.some((e) => e.result.includes('ERROR')));
  await assert.rejects(runOvernightPatrol({ ...opts, maxCycles: 0 }));
});
test('N04 queued incident retries with original prefix and resumes only unfinished stages', async (t) => {
  const dir = temp(t);
  const folder = 'fixtures/order-bug-demo/';
  const file = folder + victim,
    first = folder + polluter;
  const { createServer } = await import('node:http');
  let hits = 0;
  const server = createServer((_, res) => {
    res.writeHead(++hits === 1 ? 503 : 200);
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  let attempts = 0,
    triages = 0;
  const { triage, investigation, approval } = await import('../omega/fixtures/support.js');
  const summary = await runOvernightPatrol({
    runId: 'pending',
    repoRoot: '.',
    outputDir: dir,
    maxCycles: 3,
    pollIntervalMs: 1,
    queue: [{ targetId: 'suite', testId: file, source: 'ci' }],
    healthCheckUrl: 'http://127.0.0.1:' + addr.port + '/health',
    sweepTargets: [
      {
        id: 'suite',
        workspaceRoot: '.',
        testFiles: [file, first],
        controlFile: folder + control,
        allowedWritePrefixes: [],
        protectedTestFiles: [],
      },
    ],
    sonarClient: {
      async fetchQualityGateStatus() {
        return { passed: false, status: 'NONE' };
      },
      async fetchOpenIssues() {
        return {
          status: 'OK',
          issues: [
            {
              filePath: file,
              key: 'k',
              rule: 'r',
              severity: 'LOW',
              type: 'CODE_SMELL',
              component: 'test',
              message: 'check',
              status: 'OPEN',
            },
          ],
        };
      },
    },
    modelProvider: {
      id: 'retry',
      supports: ['text'],
      async generate({ agent }) {
        if (agent.id.endsWith('triage')) {
          triages++;
          return { content: JSON.stringify({ ...triage, selectedPredecessors: [first] }) };
        }
        if (agent.id.endsWith('investigator')) {
          if (++attempts === 1) throw Error('transient');
          return { content: JSON.stringify(investigation) };
        }
        return { content: JSON.stringify(approval) };
      },
    },
  });
  assert.equal(triages, 1);
  assert.equal(attempts, 2);
  assert.equal(summary.incidents.length, 1);
  assert.equal(summary.crashRecoveries, 1);
  assert.ok(summary.timeline.some((e) => e.result.includes('model=DOWN')));
  assert.ok(summary.timeline.some((e) => e.result.includes('model=OK')));
  assert.equal(summary.incidents[0].diagnosis.verdict, 'CONFIRMED_POLLUTER');
});
