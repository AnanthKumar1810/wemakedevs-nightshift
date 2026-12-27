import { kinds, runCase } from '../src/evaluation/paired.ts';
import { createAgents } from '../src/omega/agents.ts';
const mode = process.argv[2] ?? 'position';
if (!['position', 'omega'].includes(mode)) throw Error('Use position or omega');
// Local CPU option for the filename-only Omega arm. The model chooses one
// candidate. Categories are constrained and never used as ground truth.
const local =
  mode === 'omega' && process.argv[3]
    ? await (await import('./gguf.mjs')).loadModel(...process.argv.slice(3))
    : undefined;
const provider = local
  ? {
      id: 'gguf',
      supports: ['text'],
      async generate(req) {
        const input = req.messages.at(-1).content;
        const { candidates } = JSON.parse(input);
        const selected = await local.ask(
          'Choose a single likely predecessor from this incident. ' + input,
          { enum: candidates },
          48,
        );
        return {
          content: JSON.stringify({
            priority: 'MEDIUM',
            selectedPredecessors: [selected],
            rationale: 'Local filename-only ranking',
            hypotheses: ['REGRESSION', 'ORDER_DEPENDENCY'].map((kind) => ({
              id: kind,
              kind,
              claim: kind,
              status: 'PROPOSED',
            })),
          }),
        };
      },
    }
  : undefined;
const agents = mode === 'omega' ? createAgents({ provider }) : undefined;
const select = agents
  ? async (incident, candidates) =>
      (await agents.triage(incident, incident.testId, candidates)).selectedPredecessors
  : async (_, candidates) => candidates.slice(0, 2);
const rows = [];
try {
  for (const kind of kinds)
    for (let variant = 0; variant < 4; variant++) {
      const row = await runCase(kind, variant, select);
      rows.push(row);
      console.error(kind, variant, row.baseline.verdict, row.baseline.probes, row.guided.probes);
    }
} finally {
  await local?.close();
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
  JSON.stringify(
    { mode, selectorSha: local?.sha256, node: process.version, cases: rows.length, summary, rows },
    null,
    2,
  ),
);
if (rows.some((row) => !row.baseline.correct || !row.guided.correct)) process.exitCode = 1;
