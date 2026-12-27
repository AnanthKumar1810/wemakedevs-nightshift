import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const load = (file) => JSON.parse(readFileSync(file, 'utf8'));
const run = load(process.argv[2]);
const baseline = load(new URL('../evidence/forgehacks/current/semantic.json', import.meta.url));
const design = ({ kind, expected, prompt }) => ({ kind, expected, prompt });
assert.equal(run.rows.length, 12);
assert.deepEqual(run.rows.map(design), baseline.rows.map(design));
assert.equal(run.sha256, '1664fccab734674a50763490a8c6931b70e3f2f8ec10031b54806d30e5f956b6');
const sum = (rows, fn) => rows.reduce((n, r) => n + fn(r), 0);
function score({ rows, summary }) {
  const queried = rows.filter((r) => r.expected.length);
  const slots = ['A', 'B', 'C'].map((label) => queried.filter((r) => r.chosen === label).length);
  assert.equal(
    sum(slots, (n) => n),
    9,
  );
  const single = queried.filter((r) => r.expected.length === 1);
  const hit = (r) => r.expected.includes(r.chosen + '.test.mjs');
  const hits = queried.filter(hit).length;
  const indirect = rows.filter((r) => r.kind === 'indirect');
  const indirectProbes = {};
  for (const [arm, s] of Object.entries(summary)) {
    assert.equal(
      sum(rows, (r) => r.arms[arm].probes),
      s.probes,
    );
    assert.equal(rows.filter((r) => r.arms[arm].correct).length, s.correct);
    indirectProbes[arm] = sum(indirect, (r) => r.arms[arm].probes);
  }
  return {
    slots,
    hits,
    queries: queried.length,
    accuracy: hits / queried.length,
    singleHits: single.filter(hit).length,
    singles: single.length,
    indirectHits: indirect.filter(hit).length,
    indirectProbes,
  };
}
const projection = {};
for (const arm of ['semantic', 'hybrid']) {
  const inferenceMs = sum(run.rows, (r) =>
    arm === 'hybrid' && r.arms.static.hint.length > 0 && r.arms.static.hint.length < 3
      ? 0
      : r.inferenceMs,
  );
  const saved = run.summary.static.probes - run.summary[arm].probes;
  projection[arm] = {
    inferenceMs,
    probesSavedVsStatic: saved,
    secondsSaved: Object.fromEntries(
      [5, 15, 30].map((cost) => [cost, (saved * cost * 1000 - inferenceMs) / 1000]),
    ),
  };
}
console.log(
  JSON.stringify(
    {
      ...run,
      model: 'Qwen2.5-Coder-7B-Instruct-Q4_K_M',
      analysis: {
        selection: score(run),
        baseline15: score(baseline),
        projection,
        assumptions:
          'Analytical totals vs static for 12 cases. Delta probes × assumed seconds per probe minus measured inference. Ignore static parsing, startup, queueing and overlap. Negative values mean slower.',
      },
    },
    null,
    2,
  ),
);
