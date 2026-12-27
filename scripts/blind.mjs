// Paired, blinded experiment using a local GGUF. Each arm starts new Node
// processes. The selector receives only anonymous code and an observed failure.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { diagnoseOrderDependency } from '../src/kernel/ddmin.ts';
import { runProbe } from '../src/kernel/test-runner.ts';
import assert from 'node:assert/strict';

const [install, gguf] = process.argv.slice(2);
if (!gguf) throw Error('Supply local dependency directory and model path');
const loader = createRequire(join(resolve(install), 'package.json'));
const { getLlama, LlamaChatSession } = await import(
  pathToFileURL(loader.resolve('node-llama-cpp')).href
);
const llama = await getLlama({ gpu: false, build: 'never' });
const model = await llama.loadModel({ modelPath: resolve(gguf) });
const context = await model.createContext({ contextSize: 1024, threads: 3 });
const grammar = await llama.createGrammarForJsonSchema({ enum: ['A', 'B', 'C'] });
const files = ['A.test.mjs', 'B.test.mjs', 'C.test.mjs'];
const root = mkdtempSync(join(tmpdir(), 'blind-'));
const victimFile = 'V.test.mjs',
  controlFile = 'U.test.mjs';
const rows = [];
function save(name, body) {
  writeFileSync(
    join(root, name),
    "import test from 'node:test'; import assert from 'node:assert/strict'; test('sample',()=>{" +
      body +
      '});',
  );
}
try {
  save(controlFile, '');
  for (let n = 0; n < 12; n++) {
    const source = ['globalThis', 'process.env', 'globalThis', 'process.env'][Math.floor(n / 3)];
    const names = ['price', 'tax', 'fee'].map((s) => s + n);
    const pos = [1, 2, 0, 2, 0, 1, 0, 2, 1, 1, 0, 2][n];
    const lines = files.map((file, i) => {
      const body = source + '.' + names[i] + "='70'";
      save(file, body);
      return body;
    });
    const victim = 'assert.equal(' + source + '.' + names[pos] + " ?? '100','100')";
    save(victimFile, victim);
    const observed = await runProbe({
      workspaceRoot: root,
      sequence: [...files, victimFile],
      victimFile,
      probeType: 'ORD',
    });
    assert.ok(observed.valid && observed.failureFingerprint);
    const prompt =
      lines.map((s, i) => 'ABC'[i] + ': ' + s).join('\n') +
      '\nV: ' +
      victim +
      '\nV got 70, expected 100. Which test writes the value V reads?';
    const start = performance.now();
    const sequence = context.getSequence();
    let chosen;
    try {
      const session = new LlamaChatSession({
        contextSequence: sequence,
        systemPrompt: 'Select one test label A, B or C. Match the exact variable name.',
      });
      chosen = JSON.parse(await session.prompt(prompt, { grammar, temperature: 0, maxTokens: 8 }));
    } finally {
      sequence.dispose();
    }
    const inferenceMs = Math.round(performance.now() - start);
    const measure = async (hint) => {
      const t = performance.now();
      const { diagnosis, history } = await diagnoseOrderDependency({
        incident: {
          id: 'blind',
          source: 'sweep',
          testId: victimFile,
          repoPath: root,
          commitSha: 'fixture',
          rawLogSnippet: '',
          failureFingerprint: observed.failureFingerprint,
        },
        victimFile,
        controlFile,
        candidatePredecessors: files,
        preferredPredecessors: hint,
        budget: { trialsPerCondition: 2, maxProbes: 48 },
      });
      return {
        files: diagnosis.polluterFiles,
        verdict: diagnosis.verdict,
        probes: history.length,
        elapsedMs: Math.round(performance.now() - t),
        correct:
          diagnosis.verdict === 'CONFIRMED_POLLUTER' &&
          diagnosis.polluterFiles.length === 1 &&
          diagnosis.polluterFiles[0] === files[pos],
      };
    };
    const arms = {};
    const strategies = {
      unguided: [],
      model: [chosen + '.test.mjs'],
      symbol: files.filter((_, i) => victim.includes(lines[i].split('=')[0] + ' ')),
    };
    for (let i = 0; i < 3; i++) {
      const key = Object.keys(strategies)[(i + n) % 3];
      arms[key] = await measure(strategies[key]);
    }
    rows.push({ prompt, chosen, expected: 'ABC'[pos], inferenceMs, ...arms });
    console.error(n, chosen, 'ABC'[pos], inferenceMs);
  }
  const summary = {};
  for (const key of ['unguided', 'model', 'symbol']) {
    summary[key] = {
      correct: rows.filter((r) => r[key].correct).length,
      probes: rows.reduce((s, r) => s + r[key].probes, 0),
      totalMs: rows.reduce(
        (s, r) => s + r[key].elapsedMs + (key === 'model' ? r.inferenceMs : 0),
        0,
      ),
    };
  }
  console.log(
    JSON.stringify(
      {
        node: process.version,
        modelSha256: createHash('sha256').update(readFileSync(gguf)).digest('hex'),
        top1: rows.filter((r) => r.chosen === r.expected).length,
        summary,
        rows,
      },
      null,
      2,
    ),
  );
  if (rows.some((r) => !r.unguided.correct || !r.model.correct || !r.symbol.correct))
    process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
  await context.dispose();
  await model.dispose();
  await llama.dispose();
}
