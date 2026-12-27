import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { diagnoseOrderDependency } from '../src/kernel/ddmin.ts';
import { executeBoundedRepair } from '../src/adapters/repair-pipeline.ts';
import { keyRepair } from '../src/adapters/llm-repair-adapter.ts';
import { loadModel } from './gguf.mjs';
const model = await loadModel(...process.argv.slice(2));
const root = mkdtempSync(join(tmpdir(), 'repair-proof-'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const file = 'src/quote.mjs',
  writer = 'writer.test.mjs',
  victimFile = 'quote.test.mjs',
  controlFile = 'control.test.mjs',
  regression = 'repeat.test.mjs';
const protectedTestFiles = [writer, victimFile, controlFile, regression];
const hash = () =>
  protectedTestFiles.map((f) =>
    createHash('sha256')
      .update(readFileSync(join(root, f)))
      .digest('hex'),
  );
try {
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
  const test = (name, code) =>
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
  git('init', '-q', '-b', 'fixture');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.org', 'commit', '-qm', 'baseline');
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
  const before = hash();
  const execute = (generate) =>
    executeBoundedRepair({
      repoRoot: root,
      baseRef: sha,
      expectedCommitSha: sha,
      diagnosis,
      victimFile,
      controlFile,
      regressionFiles: [regression],
      protectedTestFiles,
      allowedWritePrefixes: ['src'],
      tirionAdapter: keyRepair(file, generate),
    });
  let expression;
  const start = performance.now();
  let result;
  const attempts = [];
  const params = readFileSync(join(root, file), 'utf8')
    .match(/function quote\(([^)]+)\)/)[1]
    .split(', ');
  const keys = params
    .reduce((sets, name) => [...sets, ...sets.map((s) => [...s, name])], [[]])
    .slice(1)
    .map((s) => 'JSON.stringify([' + s.join(', ') + '])');
  for (let round = 0; round < keys.length; round++) {
    result = await execute(async (prompt) => {
      const feedback = attempts
        .map((a) => 'Rejected ' + a.expression + ' because ' + a.reasons.join(', '))
        .join('\n');
      const remaining = keys.filter((key) => !attempts.some((a) => a.expression === key));
      const task =
        'Choose a different cache key from the remaining expressions. Preserve repeated lookups and separate unrelated customers and products.';
      expression = await model.ask([prompt, feedback, task, ...remaining].join('\n'), {
        enum: remaining,
      });
      if (!remaining.includes(expression)) throw Error('Out of scope choice');
      return { file, expression };
    });
    attempts.push({ expression, ...result.verificationVerdict });
    if (result.verificationVerdict.status !== 'REJECTED_TESTS_FAILED') break;
  }
  const elapsedMs = Math.round(performance.now() - start);
  const veto = await execute(async () => ({ file: victimFile, expression: 'true' }));
  const bad = await execute(async () => ({
    file,
    expression: 'JSON.stringify([tenant,sku,price])',
  }));
  assert.deepEqual(hash(), before);
  assert.equal(git('status', '--porcelain'), '');
  console.log(
    JSON.stringify(
      {
        model: model.sha256,
        expression,
        elapsedMs,
        attempts,
        keys,
        diagnosis,
        probes: history.length,
        protectedTestHashes: before,
        result,
        attemptedTestEdit: veto.verificationVerdict,
        regressionViolation: bad.verificationVerdict,
      },
      null,
      2,
    ),
  );
  assert.equal(veto.verificationVerdict.status, 'REJECTED_ORACLE_VIOLATION');
  assert.equal(bad.verificationVerdict.status, 'REJECTED_TESTS_FAILED');
  assert.equal(result.verificationVerdict.status, 'APPROVED_FOR_HUMAN_REVIEW');
} finally {
  await model.close();
  rmSync(root, { recursive: true, force: true });
}
