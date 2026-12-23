import { readFileSync, lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RunLogEntrySchema, type RunLogEntry } from '../types/contracts.js';
import { atomic, credential } from './morning-report.js';
interface Options {
  jsonlPath: string;
  minDurationSeconds?: number;
  secretPatterns?: string[];
  requireSiblingArtifacts?: boolean;
  out?: string;
}
function read(path: string) {
  try {
    if (lstatSync(path).isFile()) return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
  return '';
}
function parse(raw: string) {
  const rows: RunLogEntry[] = [];
  const lines = raw.replace(/\r?\n$/, '').split(/\r?\n/);
  for (const line of lines) {
    try {
      rows.push(RunLogEntrySchema.parse(JSON.parse(line)));
    } catch {
      continue;
    }
  }
  return { rows, valid: rows.length > 0 && rows.length === lines.length };
}
function statistics(rows: RunLogEntry[]) {
  const first = rows[0],
    last = rows.at(-1);
  const work = rows.filter(
    (e) =>
      !/(idle|heartbeat|error|unavailable|invalid|timeout|skip)/i.test(e.action + ' ' + e.result) &&
      e.durationMs > 0,
  );
  const stages = work.filter((e) =>
    ['triage', 'investigate', 'repair', 'verify', 'record'].includes(e.phase),
  );
  const sweeps = work.filter((e) => e.phase === 'sweep');
  return {
    entryCount: rows.length,
    monotonicElapsedMs: last ? last.monotonicMs - first.monotonicMs : 0,
    wallElapsedMs: last ? Date.parse(last.utcTs) - Date.parse(first.utcTs) : 0,
    distinctPhases: [...new Set(rows.map((e) => e.phase))],
    workflowStages: stages.length,
    sweeps: sweeps.length,
    totalWorkDurationMs: [...stages, ...sweeps].reduce((a, b) => a + b.durationMs, 0),
  };
}
export function verifyQualifyingRun(o: Options) {
  const raw = read(o.jsonlPath);
  const { rows, valid } = parse(raw);
  const metrics = statistics(rows);
  const minimum = (o.minDurationSeconds ?? 21600) * 1000;
  const checks = Object.entries({
    nonEmpty: valid,
    monotonicSequence: rows.every((r, i) => r.seq === i + 1 && r.runId === rows[0].runId),
    monotonicTime: rows.every((r, i) => {
      const prev = rows[Math.max(0, i - 1)];
      return r.monotonicMs >= prev.monotonicMs && Date.parse(r.utcTs) >= Date.parse(prev.utcTs);
    }),
    minimumDuration:
      minimum >= 0 && metrics.monotonicElapsedMs >= minimum && metrics.wallElapsedMs >= minimum,
    zeroHumanIntervention: rows.every((r) => !r.humanIntervention),
    genuineWorkPerformed: metrics.totalWorkDurationMs > 0,
    noSecretsLeaked: !credential.test(raw) && !o.secretPatterns?.some((key) => raw.includes(key)),
    siblingArtifacts:
      o.requireSiblingArtifacts === false ||
      ['night-shift.log', 'morning-report.md', 'morning-report.html'].every(
        (name) => !!read(join(dirname(o.jsonlPath), name)).trim(),
      ),
  }).map(([name, passed]) => ({ name, passed }));
  const failures = checks.filter((c) => !c.passed).map((c) => c.name);
  const result = { passed: !failures.length, checks, metrics, failures };
  if (o.out) atomic(o.out, JSON.stringify(result, null, 2) + '\n');
  return result;
}
export type RunVerificationSummary = ReturnType<typeof verifyQualifyingRun>;
