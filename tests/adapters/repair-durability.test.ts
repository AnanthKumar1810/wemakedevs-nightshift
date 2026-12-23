import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  executeBoundedRepair,
  RepairPendingError,
  type RepairInput,
} from '../../src/adapters/repair-pipeline.js';

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'repair-durable-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repoRoot = join(dir, 'repo');
  mkdirSync(join(repoRoot, 'src'), { recursive: true });
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim();
  const source = 'src/value.mjs';
  writeFileSync(join(repoRoot, source), 'export const value = () => globalThis.price ?? 100;\n');
  const bodies = {
    polluter: 'globalThis.price = 70',
    checkout: 'assert.equal(value(), 100)',
    control: 'assert.ok(true)',
    sale: 'globalThis.price = 50; assert.equal(value(), 50)',
  };
  const files = Object.entries(bodies).map(([name, body]) => {
    const file = name + '.test.mjs';
    writeFileSync(
      join(repoRoot, file),
      `
      import test from 'node:test';
      import assert from 'node:assert/strict';
      import {value} from './src/value.mjs';
      test('${name}', () => { ${body} });
    `,
    );
    return file;
  });
  git('init', '-qb', 'main');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=t@example.org', 'commit', '-qm', 'base');
  const [polluter, victimFile, controlFile] = files;
  const patchOutputPath = join(dir, 'review.patch');
  let calls = 0;
  const input: RepairInput = {
    repoRoot,
    victimFile,
    operationId: 'repair-1',
    expectedCommitSha: git('rev-parse', 'HEAD'),
    patchOutputPath,
    protectedTestFiles: files,
    allowedWritePrefixes: ['src'],
    diagnosis: {
      incidentId: 'case',
      repairEligible: true,
      verdict: 'CONFIRMED_POLLUTER',
      polluterFiles: [polluter],
      evidenceSummary: 'price leaked',
      falsifiedHypotheses: [],
    },
    tirionAdapter: {
      async requestBoundedRepair(req) {
        calls++;
        writeFileSync(join(req.worktreePath, source), 'export const value = () => 100;\n');
        return { status: 'SUCCESS', final_text: 'done', outcome: 'success', retryable: false };
      },
    },
  };
  return { input, patchOutputPath, calls: () => calls, files, controlFile, polluter };
}

test('E06 a constant checkout repair breaks an independent sale test', async (t) => {
  const { input, patchOutputPath, files, controlFile, polluter } = setup(t);
  const result = await executeBoundedRepair({
    ...input,
    originalPrefix: [controlFile, polluter],
    controlFile,
    regressionFiles: files,
  });
  assert.equal(result.verificationVerdict.status, 'REJECTED_TESTS_FAILED');
  assert.deepEqual(result.verificationVerdict.reasons, ['ISO FAIL']);
  assert.ok(!existsSync(patchOutputPath));
});

test('E08 recover interrupted export from a verified receipt and never clobber an existing file', async (t) => {
  const { input, patchOutputPath, calls } = setup(t);
  writeFileSync(patchOutputPath, 'other');
  assert.equal((await executeBoundedRepair(input)).repairResult.status, 'UNAVAILABLE');
  assert.equal(readFileSync(patchOutputPath, 'utf8'), 'other');
  rmSync(patchOutputPath);
  const renewed = await executeBoundedRepair(input);
  assert.equal(renewed.repairResult.status, 'PATCH_PRODUCED');
  assert.equal(readFileSync(patchOutputPath, 'utf8'), renewed.patchContent);
  assert.deepEqual(await executeBoundedRepair(input), renewed);
  const stale = await executeBoundedRepair({ ...input, expectedCommitSha: 'different' });
  assert.equal(stale.repairResult.status, 'UNAVAILABLE');
  assert.equal(calls(), 1);
});

test('E16 a successful Tirion invocation with failed Vortex vetoes the candidate', async (t) => {
  const { input, patchOutputPath } = setup(t);
  const result = await executeBoundedRepair({
    ...input,
    tirionAdapter: {
      async requestBoundedRepair(req) {
        return { ...(await input.tirionAdapter.requestBoundedRepair(req)), vortex_passed: false };
      },
    },
  });
  assert.equal(result.verificationVerdict.status, 'REJECTED_SONAR_GATE');
  assert.equal(result.repairResult.vortexPassed, false);
  assert.ok(!existsSync(patchOutputPath));
});

test('E24 concurrent resumes invoke the external adapter only once', async (t) => {
  const { input, calls } = setup(t);
  const first = executeBoundedRepair(input);
  await assert.rejects(executeBoundedRepair(input), RepairPendingError);
  assert.equal((await first).repairResult.status, 'PATCH_PRODUCED');
  assert.equal(calls(), 1);
});
