import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diagnoseOrderDependency } from '../kernel/ddmin.js';
import { runProbe } from '../kernel/test-runner.js';
import type { Incident } from '../types/contracts.js';

const victim = 'checkout.test.mjs';
const control = 'health.test.mjs';
export type Selector = (incident: Incident, candidates: string[]) => Promise<string[]>;
export const kinds = [
  'cache',
  'pair',
  'environment',
  'reset',
  'persistent',
  'clean',
  'skip',
  'alternative',
] as const;
type Kind = (typeof kinds)[number];

// Generated fixtures run in real Node subprocesses. The oracle is constructed
// before calling any selector. Only test names and incident metadata reach it.
function build(root: string, kind: Kind, variant: number) {
  const names = ['currency', 'discount', 'region', 'account', 'locale', 'shipping'];
  const candidates = names.map((n) => n + '.test.mjs');
  const first = [0, 2, 1, 4][variant];
  const second = [3, 5, 4, 5][variant];
  const setup = (name: string, code: string) =>
    writeFileSync(
      join(root, name),
      "import test from 'node:test';\nimport assert from 'node:assert/strict';\n" +
        "test('case',()=>{" +
        code +
        '});\n',
    );
  setup(control, '');
  for (const [i, file] of candidates.entries()) {
    let code = '';
    if (i === first)
      code = kind === 'environment' ? "process.env.PRICE_MODE='sale'" : 'globalThis.a=true';
    if (i === second) code = kind === 'reset' ? 'globalThis.a=false' : 'globalThis.b=true';
    setup(file, code);
  }
  const condition = {
    cache: 'globalThis.a',
    pair: 'globalThis.a && globalThis.b',
    environment: 'process.env.PRICE_MODE',
    reset: 'globalThis.a',
    persistent: 'true',
    clean: 'false',
    alternative: 'globalThis.a || globalThis.b',
    skip: '',
  }[kind];
  if (kind === 'skip')
    writeFileSync(join(root, victim), "import test from 'node:test';test.skip('skipped',()=>{});");
  else setup(victim, 'assert.equal(Boolean(' + condition + '),false)');
  const a = candidates[first],
    b = candidates[second];
  const allowed =
    kind === 'pair'
      ? [[a, b]]
      : kind === 'alternative'
        ? [[a], [b]]
        : kind === 'environment' || kind === 'cache'
          ? [[a]]
          : [];
  const expected = allowed.length
    ? 'CONFIRMED_POLLUTER'
    : kind === 'persistent'
      ? 'STANDALONE_FAILURE'
      : 'INCONCLUSIVE';
  return { candidates, expected, allowed };
}

export async function runCase(kind: Kind, variant: number, select?: Selector) {
  if (!Number.isInteger(variant) || variant < 0 || variant > 3) throw Error('Invalid variant');
  const root = mkdtempSync(join(tmpdir(), 'paired-'));
  try {
    const { candidates, allowed, expected } = build(root, kind, variant);
    const incident: Incident = {
      id: 'checkout',
      source: 'sweep',
      repoPath: root,
      commitSha: 'fixture',
      rawLogSnippet: 'Investigate checkout',
      failureFingerprint: 'unbound',
      testId: victim,
    };
    const input = {
      incident,
      victimFile: victim,
      candidatePredecessors: candidates,
      controlFile: control,
      budget: { maxProbes: 512, trialsPerCondition: 2 },
    };
    const replay = async () =>
      runProbe({
        workspaceRoot: root,
        sequence: [...candidates, victim],
        victimFile: victim,
        probeType: 'ORD',
      });
    const repeat = [await replay(), await replay()].map((x) => x.victimStatus);
    const measure = async (selector?: Selector) => {
      const start = performance.now();
      const selected = selector
        ? await selector({ ...incident, repoPath: '.' }, [...candidates])
        : [];
      const selectionMs = Math.round(performance.now() - start);
      const { diagnosis: d, history } = await diagnoseOrderDependency({
        ...input,
        preferredPredecessors: selected,
      });
      const correctSet = allowed.some(
        (group) => JSON.stringify(group) === JSON.stringify(d.polluterFiles),
      );
      return {
        selected,
        verdict: d.verdict,
        files: d.polluterFiles,
        probes: history.length,
        selectionMs,
        elapsedMs: Math.round(performance.now() - start),
        falseAccusation: d.polluterFiles.length > 0 && !correctSet,
        correct: d.verdict === expected && (allowed.length ? correctSet : !d.polluterFiles.length),
      };
    };
    // Rotate arm order to avoid always paying warmup in one arm.
    const guided = select && variant % 2 ? await measure(select) : undefined;
    const baseline = await measure();
    return {
      kind,
      variant,
      expected,
      allowed,
      repeat,
      baseline,
      guided: guided ?? (select ? await measure(select) : undefined),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
