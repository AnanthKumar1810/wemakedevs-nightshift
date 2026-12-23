import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { executeBoundedRepair, type RepairInput } from '../../src/adapters/repair-pipeline.js';
import { TirionAdapter } from '../../src/adapters/tirion-adapter.js';
import { SonarClient } from '../../src/adapters/sonar-client.js';
import { runProbe } from '../../src/kernel/test-runner.js';
import { RepairResultSchema, VerificationVerdictSchema } from '../../src/types/contracts.js';

const victimFile = '05-checkout.test.mjs';
const polluter = '02-cache-polluter.test.mjs';
const source = 'src/shared-state.mjs';
const fix = "fs.writeFileSync(path,original.replace('cache.get(sku)',\"cache.get('regular:' + sku)\"));";
function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'fs-repair-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repoRoot = join(dir, 'main');
  mkdirSync(join(repoRoot, 'src'), { recursive: true });
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  for (const file of ['shared-state.mjs', victimFile, polluter]) {
    const body = readFileSync(join('fixtures/order-bug-demo', file), 'utf8');
    writeFileSync(
      join(repoRoot, file === 'shared-state.mjs' ? source : file),
      body
        .replace('./shared-state.mjs', './src/shared-state.mjs')
        .replace(
          "test('05-checkout', () => {",
          "test('05-checkout', t => { if (checkout('coffee') === undefined) return t.skip('product unavailable');",
        ),
    );
  }
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.org', 'commit', '-qm', 'baseline');
  const sha = git('rev-parse', 'HEAD');
  const binaryPath = join(dir, 'mock.cjs');
  const marker = join(dir, 'invoked');
  const patchOutputPath = join(dir, 'review.patch');
  const input: RepairInput = {
    repoRoot,
    victimFile,
    patchOutputPath,
    expectedCommitSha: sha,
    tirionAdapter: new TirionAdapter({ binaryPath }),
    allowedWritePrefixes: ['src/'],
    protectedTestFiles: [victimFile, polluter],
    diagnosis: {
      incidentId: 'billing',
      verdict: 'CONFIRMED_POLLUTER',
      polluterFiles: [polluter],
      repairEligible: true,
      evidenceSummary: 'order effect',
      falsifiedHypotheses: [],
    },
  };
  function mock(body: string) {
    writeFileSync(
      binaryPath,
      `#!/usr/bin/env node
  const fs=require('node:fs');
  const path='src/shared-state.mjs';
  const original=fs.readFileSync(path,'utf8');
  fs.writeFileSync(${JSON.stringify(marker)},process.argv[3]);
  ${body}
  console.log(JSON.stringify({final_text:'done',session_id:'session',outcome:'success'}));
  `,
      { mode: 0o700 },
    );
  }
  async function run(body: string, changes: Partial<RepairInput> = {}) {
    mock(body);
    const out = await executeBoundedRepair({ ...input, ...changes });
    RepairResultSchema.parse(out.repairResult);
    VerificationVerdictSchema.parse(out.verificationVerdict);
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('rev-parse', 'HEAD'), sha);
    assert.equal(git('branch', '--show-current'), 'main');
    assert.equal(git('worktree', 'list').split('\n').length, 1);
    return out;
  }
  return { input, marker, patchOutputPath, run, git, sha };
}

test('P01 baseline fails, reviewed diff applies, SHA matches and main stays clean', async (t) => {
  const { input, marker, patchOutputPath, run, git, sha } = setup(t);
  const before = await runProbe({
    workspaceRoot: input.repoRoot,
    sequence: [polluter, victimFile],
    probeType: 'ORD',
  });
  assert.deepEqual(before.failed, [victimFile]);
  const responses = [
    { tasks: [] },
    { analyses: [{ key: 'analysis', revision: sha }] },
    { projectStatus: { status: 'OK', conditions: [{ status: 'OK' }] } },
  ];
  const sonarClient = new SonarClient({
    projectKey: 'demo',
    organization: 'example',
    fetchImpl: async () => Response.json(responses.shift()),
  });
  const out = await run(fix, { sonarClient });
  assert.equal(out.repairResult.status, 'PATCH_PRODUCED');
  assert.equal(out.verificationVerdict.status, 'APPROVED_FOR_HUMAN_REVIEW');
  assert.equal(out.verificationVerdict.sonarGateStatus, 'OK');
  assert.equal(out.repairResult.tirionSessionId, 'session');
  assert.deepEqual(out.repairResult.modifiedFiles, [source]);
  assert.equal(readFileSync(patchOutputPath, 'utf8'), out.patchContent);
  git('apply', '--check', patchOutputPath);
  const text = readFileSync(marker, 'utf8');
  assert.ok(text.includes(victimFile) && text.includes(polluter) && !text.includes(tmpdir()));
});
test('P02 protected test and skip edits rejected', async (t) => {
  const { run, patchOutputPath } = setup(t);
  for (const body of [`fs.writeFileSync('${victimFile}','')`, "fs.appendFileSync(path,'test.skip()')"]) {
    const r = await run(body);
    assert.equal(r.repairResult.status, 'POLICY_VIOLATION');
    assert.equal(r.verificationVerdict.status, 'REJECTED_ORACLE_VIOLATION');
    assert.ok(!existsSync(patchOutputPath));
  }
});
test('P03 bad fix, skipped target or probe timeout fail verification', async (t) => {
  const { run, patchOutputPath } = setup(t);
  for (const body of [
    "fs.appendFileSync(path,' // unchanged')",
    "fs.writeFileSync(path,original.replace('cache.get(sku) ?? 100','undefined'))",
    fix,
  ]) {
    const r = await run(body, body === fix ? { probeTimeoutMs: 1 } : {});
    assert.equal(r.verificationVerdict.status, 'REJECTED_TESTS_FAILED');
    const expected = body === fix ? 'TIMEOUT' : body.includes('undefined') ? 'SKIP' : 'FAIL';
    assert.deepEqual(r.verificationVerdict.reasons, ['ORD ' + expected]);
    assert.ok(!existsSync(patchOutputPath));
  }
});
for (const status of ['ERROR', 'NONE', 'STALE_SHA_MISMATCH', 'SONAR_PENDING']) {
  test('P04 veto ' + status, async (t) => {
    const { run, patchOutputPath } = setup(t);
    const r = await run(fix, {
      sonarClient: {
        async fetchQualityGateStatus() {
          return { status, passed: false };
        },
      },
    });
    assert.equal(r.verificationVerdict.status, 'REJECTED_SONAR_GATE');
    assert.equal(r.verificationVerdict.sonarGateStatus, status);
    assert.ok(!existsSync(patchOutputPath));
  });
}
test('P05 ineligible and conflicting scopes stop before creating worktrees', async (t) => {
  const { input, run, marker } = setup(t);
  const diagnosis = { ...input.diagnosis, repairEligible: false };
  const r = await run(fix, { diagnosis, worktreeId: '..' });
  assert.equal(r.repairResult.status, 'NO_CHANGE');
  assert.equal(r.verificationVerdict.status, 'ABSTAINED');
  for (const dir of [victimFile, '../src', '.', '/tmp']) {
    assert.equal(
      (await run(fix, { allowedWritePrefixes: [dir], worktreeId: '..' })).repairResult.status,
      'POLICY_VIOLATION',
    );
  }
  assert.ok(!existsSync(marker));
});
test('P06 failure paths, empty repair and thrown exceptions clean up', async (t) => {
  const { run } = setup(t);
  for (const [body, expected] of [
    ['', 'NO_CHANGE'],
    ['process.exit(75)', 'UNAVAILABLE'],
    ['process.exit(143)', 'TIMEOUT'],
    ["console.error('permission_fail');process.exit(1)", 'POLICY_VIOLATION'],
  ]) {
    assert.equal((await run(body)).repairResult.status, expected);
  }
  assert.equal(
    (
      await run('', {
        tirionAdapter: {
          async requestBoundedRepair() {
            throw Error('offline');
          },
        },
      })
    ).repairResult.status,
    'UNAVAILABLE',
  );
  assert.equal(
    (
      await run('fs.appendFileSync(path,process.env.TIRION_VORTEX_TOKEN)', {
        vortexEnv: { token: 'mock-secret' },
      })
    ).repairResult.status,
    'POLICY_VIOLATION',
  );
});
test('P07 output stays outside repo and no unintended gate substitution', async (t) => {
  const { run, input } = setup(t);
  const stale = await run(fix, {
    expectedCommitSha: 'bad-revision',
    sonarClient: {
      async fetchQualityGateStatus() {
        throw Error('must not query');
      },
    },
  });
  assert.equal(stale.verificationVerdict.sonarGateStatus, 'STALE_SHA_MISMATCH');
  assert.equal(
    (await run(fix, { patchOutputPath: join(input.repoRoot, 'patch') })).repairResult.status,
    'UNAVAILABLE',
  );
  const local = await run(fix, { patchOutputPath: undefined });
  assert.equal(local.verificationVerdict.sonarGateStatus, 'NOT_CONFIGURED');
  assert.ok(local.patchContent);
});

test('P08 rechecks immutable tests after successful probes and gate', async (t) => {
  const { run, patchOutputPath } = setup(t);
  let path = '';
  const adapter = {
    async requestBoundedRepair(req: Parameters<TirionAdapter['requestBoundedRepair']>[0]) {
      path = join(req.worktreePath, victimFile);
      const file = join(req.worktreePath, source);
      writeFileSync(
        file,
        readFileSync(file, 'utf8').replace('cache.get(sku)', "cache.get('regular:'+sku)"),
      );
      return { status: 'SUCCESS' as const, final_text: 'done', outcome: 'success', retryable: false };
    },
  };
  const r = await run('', {
    tirionAdapter: adapter,
    sonarClient: {
      async fetchQualityGateStatus() {
        writeFileSync(path, '');
        return { passed: true, status: 'OK' };
      },
    },
  });
  assert.equal(r.verificationVerdict.status, 'REJECTED_ORACLE_VIOLATION');
  assert.ok(!existsSync(patchOutputPath));
});

test('P09 policy violations redact credentials echoed in a filename', async (t) => {
  const { run } = setup(t);
  const token = 'mock-credential-name';
  const response = await run("fs.writeFileSync(process.env.TIRION_VORTEX_TOKEN,'oops')", {
    vortexEnv: { token },
  });
  assert.equal(response.repairResult.status, 'POLICY_VIOLATION');
  assert.ok(!JSON.stringify(response).includes(token));
});
