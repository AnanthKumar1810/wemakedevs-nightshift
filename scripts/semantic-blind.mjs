// Generated, balanced positions. All strategies use identical files and budget.
// The oracle remains in this driver and never enters model context.
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diagnoseOrderDependency } from '../src/kernel/ddmin.ts';
import { runProbe } from '../src/kernel/test-runner.ts';
import { inspectSources } from '../src/analysis/static-context.ts';
import { loadModel } from './gguf.mjs';
const model = await loadModel(...process.argv.slice(2));
const root = mkdtempSync(join(tmpdir(), 'semantic-'));
const rows = [],
  files = ['A.test.mjs', 'B.test.mjs', 'C.test.mjs'],
  victimFile = 'V.test.mjs',
  controlFile = 'U.test.mjs';
const strategies = ['unguided', 'random', 'static', 'semantic', 'hybrid'];
let seed = 2026;
const sample = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 3;
const write = (file, body) => writeFileSync(join(root, file), body);
const test = (file, code) =>
  write(
    file,
    "import test from 'node:test';import assert from 'node:assert/strict';import * as api from './lib.mjs';test('check',()=>{" +
      code +
      '});',
  );
try {
  for (let i = 0; i < 12; i++) {
    const kind = ['direct', 'indirect', 'pair', 'clean'][Math.floor(i / 3)];
    const k = [2, 0, 1, 1, 2, 0, 0, 2, 1, 2, 1, 0][i],
      second = (k + 1) % 3;
    const keys = ['tax', 'rate', 'price'].map((x) => x + i);
    const names = ['refresh', 'clear', 'load'];
    const lib =
      keys
        .map((key, j) => 'export function ' + names[j] + '(){globalThis.' + key + '=70}')
        .join('\n') +
      '\nexport function read(){return globalThis.' +
      keys[k] +
      ' ?? 100}';
    write('lib.mjs', lib);
    const bodies = keys.map((key, j) =>
      kind === 'indirect' ? 'api.' + names[j] + '()' : 'globalThis.' + key + '=70',
    );
    files.forEach((file, j) => test(file, bodies[j]));
    const read =
      kind === 'indirect'
        ? 'api.read()'
        : kind === 'pair'
          ? '(globalThis.' + keys[k] + ' && globalThis.' + keys[second] + ') ?? 100'
          : kind === 'clean'
            ? 'globalThis.unrelated ?? 100'
            : 'globalThis.' + keys[k] + ' ?? 100';
    const victim = 'assert.equal(' + read + ',100)';
    test(victimFile, victim);
    test(controlFile, '');
    const expected = files.filter(
      (f, j) => kind !== 'clean' && (j === k || (kind === 'pair' && j === second)),
    );
    const replay = [];
    for (let j = 0; j < 2; j++) {
      const p = await runProbe({
        workspaceRoot: root,
        sequence: [...files, victimFile],
        victimFile,
        probeType: 'ORD',
      });
      if (!p.valid || p.passed !== !expected.length) throw Error('Broken fixture');
      replay.push({ passed: p.passed, fingerprint: p.failureFingerprint });
    }
    const t = performance.now();
    const context = inspectSources(root, victimFile, files, ['lib.mjs']);
    const staticMs = performance.now() - t;
    const prompt = [
      ...bodies.map((body, j) => 'ABC'[j] + ': ' + body),
      'Victim: ' + victim,
      lib,
      'Which earlier test changes the value the victim reads? Follow the function calls. Choose the single most likely label.',
    ].join('\n');
    const start = performance.now();
    const chosen = !replay[0].passed ? await model.ask(prompt, { enum: ['A', 'B', 'C'] }, 8) : null;
    const inferenceMs = Math.round(performance.now() - start);
    const hint = chosen ? [chosen + '.test.mjs'] : [];
    const direct = context.selected.length > 0 && context.selected.length < files.length;
    const inputs = {
      unguided: [],
      random: [files[sample()]],
      static: context.selected,
      semantic: hint,
      hybrid: direct ? context.selected : hint,
    };
    const arms = {};
    for (let j = 0; j < strategies.length; j++) {
      const arm = strategies[(i + j) % strategies.length];
      const then = performance.now();
      const { diagnosis: d, history } = await diagnoseOrderDependency({
        incident: {
          id: 'semantic',
          source: 'sweep',
          testId: victimFile,
          repoPath: root,
          commitSha: 'fixture',
          rawLogSnippet: '',
          failureFingerprint: replay[0].fingerprint ?? 'fixture',
        },
        victimFile,
        controlFile,
        candidatePredecessors: files,
        preferredPredecessors: inputs[arm],
        budget: { maxProbes: 52, trialsPerCondition: 2 },
      });
      const usesModel = arm === 'semantic' || (arm === 'hybrid' && !direct);
      const selectionMs =
        (usesModel ? inferenceMs : 0) + (['hybrid', 'static'].includes(arm) ? staticMs : 0);
      arms[arm] = {
        hint: inputs[arm],
        files: d.polluterFiles,
        verdict: d.verdict,
        correct:
          JSON.stringify(expected) === JSON.stringify(d.polluterFiles) &&
          d.verdict === (expected.length ? 'CONFIRMED_POLLUTER' : 'INCONCLUSIVE'),
        probes: history.length,
        elapsedMs: Math.round(performance.now() - then + selectionMs),
      };
    }
    rows.push({ kind, expected, replay, prompt, chosen, inferenceMs, arms });
    console.error(i, kind, chosen, expected, arms.hybrid.correct);
  }
  const summary = Object.fromEntries(
    strategies.map((arm) => {
      const results = rows.map((r) => r.arms[arm]);
      const sum = (k) => results.reduce((s, r) => s + Number(r[k]), 0);
      return [
        arm,
        {
          correct: sum('correct'),
          probes: sum('probes'),
          elapsedMs: sum('elapsedMs'),
          exactHints: results.filter(
            (r, i) =>
              rows[i].expected.length &&
              JSON.stringify(r.hint) === JSON.stringify(rows[i].expected),
          ).length,
        },
      ];
    }),
  );
  console.log(
    JSON.stringify({ node: process.version, sha256: model.sha256, summary, rows }, null, 2),
  );
  if (Object.values(summary).some((x) => x.correct !== rows.length)) process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
  await model.close();
}
