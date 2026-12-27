import { kinds, runCase } from '../src/evaluation/paired.ts';
import { createAgents } from '../src/omega/agents.ts';
const mode = process.argv[2] ?? 'position';
if (!['position', 'omega'].includes(mode)) throw Error('Use position or omega');
const agents = mode === 'omega' ? createAgents() : undefined;
const select = agents
  ? async (incident, candidates) =>
      (await agents.triage(incident, incident.testId, candidates)).selectedPredecessors
  : async (_, candidates) => candidates.slice(0, 2);
const rows = [];
for (const kind of kinds)
  for (let variant = 0; variant < 4; variant++) {
    const row = await runCase(kind, variant, select);
    rows.push(row);
    console.error(kind, variant, row.baseline.verdict, row.baseline.probes, row.guided.probes);
  }
const total = (key, field) => rows.reduce((sum, row) => sum + Number(row[key][field]), 0);
const summary = Object.fromEntries(
  ['baseline', 'guided'].map((key) => [
    key,
    {
      correct: total(key, 'correct'),
      falseAccusations: total(key, 'falseAccusation'),
      probes: total(key, 'probes'),
      elapsedMs: total(key, 'elapsedMs'),
      selectionMs: total(key, 'selectionMs'),
      inconclusive: rows.filter((row) => row[key].verdict === 'INCONCLUSIVE').length,
    },
  ]),
);
console.log(
  JSON.stringify({ mode, node: process.version, cases: rows.length, summary, rows }, null, 2),
);
if (rows.some((row) => !row.baseline.correct || !row.guided.correct)) process.exitCode = 1;
