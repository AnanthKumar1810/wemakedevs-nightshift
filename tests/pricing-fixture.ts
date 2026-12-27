import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { diagnoseOrderDependency } from '../src/kernel/ddmin.js';
import { runProbe } from '../src/kernel/test-runner.js';
export async function pricingFixture() {
  const root = mkdtempSync(join(tmpdir(), 'repair-proof-'));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const file = 'src/quote.mjs',
    writer = 'writer.test.mjs',
    victimFile = 'quote.test.mjs',
    controlFile = 'control.test.mjs',
    regression = 'repeat.test.mjs';
  const protectedTestFiles = [writer, victimFile, controlFile, regression];
  try {
    writeFileSync(join(root, 'package.json'), '{"private":true}');
    mkdirSync(join(root, 'src'));
    writeFileSync(
      join(root, file),
      `const cache = new Map();
export function quote(tenant, sku, price) {
  const key = sku;
  if (!cache.has(key)) cache.set(key, price);
  return cache.get(key);
}
`,
    );
    const test = (name: string, code: string) =>
      writeFileSync(
        join(root, name),
        "import test from 'node:test';import assert from 'node:assert/strict';import {quote} from './src/quote.mjs';test('price',()=>{" +
          code +
          '});',
      );
    test(writer, "quote('A','tea',70)");
    test(victimFile, "assert.equal(quote('B','tea',100),100)");
    test(controlFile, "assert.equal(quote('B','coffee',80),80)");
    test(
      regression,
      "assert.equal(quote('C','water',5),5);assert.equal(quote('C','water',8),5);assert.equal(quote('C','tea',7),7)",
    );
    const isolation = 'isolation.test.mjs';
    test(
      isolation,
      "assert.equal(quote('a:b','c',31),31);assert.equal(quote('a','b:c',33),33);assert.equal(quote('D','tea',7),7);assert.equal(quote('E','tea',8),8);for(const sep of ['-', '_', '/', '|', '', '.', '::', '#', ',']){assert.equal(quote('a'+sep+'b','c',41),41);assert.equal(quote('a','b'+sep+'c',42),42,'distinct tuples collided with delimiter '+sep)}",
    );
    protectedTestFiles.push(isolation);
    git('init', '-q', '-b', 'fixture');
    git('add', '.');
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=test@example.org',
      'commit',
      '-qm',
      'baseline',
    );
    const sha = git('rev-parse', 'HEAD');
    const { diagnosis, history } = await diagnoseOrderDependency({
      incident: {
        id: 'quotes',
        source: 'sweep',
        repoPath: root,
        testId: victimFile,
        commitSha: sha,
        rawLogSnippet: '',
        failureFingerprint: 'fixture',
      },
      candidatePredecessors: [writer],
      victimFile,
      controlFile,
      budget: { maxProbes: 24, trialsPerCondition: 2 },
    });
    assert.deepEqual(diagnosis.polluterFiles, [writer]);

    let failure = '';
    const replay = await runProbe({
      workspaceRoot: root,
      sequence: [writer, victimFile],
      victimFile,
      probeType: 'ORD',
      onOutput: (tap) => {
        failure = tap.split('error:')[1]?.split('stack:')[0] ?? '';
      },
    });
    assert.ok(replay.valid && !replay.passed && failure.includes('70'));
    const input = {
      mode: 'freeform' as const,
      sourceFile: file,
      repoRoot: root,
      diagnosis,
      victimFile,
      controlFile,
      protectedTestFiles,
      regressionFiles: [regression, isolation],
      expectedCommitSha: sha,
      failure,
    };
    return {
      input,
      probes: history.length,
      close() {
        try {
          assert.equal(git('status', '--porcelain'), '');
          assert.equal(git('worktree', 'list').split('\n').length, 1);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      },
    };
  } catch (e) {
    rmSync(root, { recursive: true, force: true });
    throw e;
  }
}
