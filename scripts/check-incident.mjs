// Execute only trusted, reviewed test targets. Never accept paths from HTTP requests.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { inspectSources } from '../src/analysis/static-context.ts';
import { diagnoseOrderDependency } from '../src/kernel/ddmin.ts';
const path = process.argv[2] ?? 'fixtures/ci-incident.json';
const spec = z
  .strictObject({
    victim: z.string(),
    predecessors: z.array(z.string()).min(1),
    control: z.string(),
    helpers: z.array(z.string()),
    expected: z.array(z.string()).optional(),
  })
  .parse(JSON.parse(readFileSync(path, 'utf8')));
const commitSha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const context = inspectSources('.', spec.victim, spec.predecessors, spec.helpers);
const { diagnosis, history } = await diagnoseOrderDependency({
  incident: {
    id: 'ci',
    repoPath: '.',
    testId: spec.victim,
    commitSha,
    source: 'ci',
    failureFingerprint: 'unbound',
    rawLogSnippet: '',
  },
  candidatePredecessors: spec.predecessors,
  preferredPredecessors: context.selected,
  controlFile: spec.control,
  victimFile: spec.victim,
  budget: { maxProbes: 80, trialsPerCondition: 2 },
});
const probes = history.map(
  ({ probeType, sequence, passed, stdoutHash, durationMs, failureFingerprint }) => ({
    probeType,
    sequence,
    passed,
    stdoutHash,
    durationMs,
    failureFingerprint,
  }),
);
console.log(
  JSON.stringify(
    { commitSha, selection: 'static', matches: context.matches, diagnosis, probes },
    null,
    2,
  ),
);
if (
  spec.expected &&
  (diagnosis.verdict !== 'CONFIRMED_POLLUTER' ||
    JSON.stringify(diagnosis.polluterFiles) !== JSON.stringify(spec.expected))
)
  process.exitCode = 1;
