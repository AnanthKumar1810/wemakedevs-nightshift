import { readFileSync, lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RunLogEntrySchema, type RunLogEntry } from '../types/contracts.js';
import {
  atomic,
  credential,
  escapeHtml,
  humanLogLine,
  ist,
  reportFooter,
  timelineDigest,
} from './morning-report.js';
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
  const sweeps = rows.filter(
    (e) => e.phase === 'sweep' && e.durationMs > 0 && /^(PASS|FAIL(?: .+)?)$/.test(e.result),
  );
  const stages = rows.filter(
    (e) =>
      ['triage', 'investigate', 'repair', 'verify', 'record'].includes(e.phase) &&
      e.checkpointId &&
      e.incidentId &&
      e.durationMs > 0,
  );
  // Measure gaps in both clocks. A sleeping host can suspend its monotonic clock.
  const completed = new Set([...sweeps, ...stages]);
  let previous = first;
  let longestGapMs = 0;
  for (const row of rows) {
    if (!completed.has(row) && row !== last) continue;
    longestGapMs = Math.max(
      longestGapMs,
      row.monotonicMs - previous.monotonicMs,
      Date.parse(row.utcTs) - Date.parse(previous.utcTs),
    );
    previous = row;
  }
  return {
    entryCount: rows.length,
    mode: first?.result === 'SWEEP ONLY' ? 'sweep-only' : 'patrol',
    longestGapMs,
    passedSweeps: sweeps.filter((e) => e.result === 'PASS').length,
    failedSweeps: sweeps.filter((e) => e.result.startsWith('FAIL')).length,
    incompleteSweeps: rows.filter((e) => e.phase === 'sweep').length - sweeps.length,
    monotonicElapsedMs: last ? last.monotonicMs - first.monotonicMs : 0,
    wallElapsedMs: last ? Date.parse(last.utcTs) - Date.parse(first.utcTs) : 0,
    distinctPhases: [...new Set(rows.map((e) => e.phase))],
    workflowStages: stages.length,
    sweeps: sweeps.length,
    totalWorkDurationMs: [...stages, ...sweeps].reduce((a, b) => a + b.durationMs, 0),
  };
}
function matchingArtifacts(dir: string, rows: RunLogEntry[]) {
  const digest = timelineDigest(rows);
  const title = 'FalsifyShift · ' + escapeHtml(rows[0].runId);
  if (read(join(dir, 'night-shift.log')) !== rows.map(humanLogLine).join('')) return false;
  return ['md', 'html'].every((extension) => {
    const content = read(join(dir, 'morning-report.' + extension));
    const marker = content.lastIndexOf('\n<!-- timeline ');
    if (marker < 0) return false;
    const body = content.slice(0, marker);
    const expected = extension === 'md' ? '# ' + title + '\n' : '<title>' + title + '</title>';
    return body.includes(expected) && content.slice(marker) === reportFooter(digest, body);
  });
}
export function verifyQualifyingRun(o: Options) {
  const raw = read(o.jsonlPath);
  const { rows, valid } = parse(raw);
  const metrics = statistics(rows);
  const minimum = (o.minDurationSeconds ?? 21600) * 1000;
  const first = rows[0],
    last = rows.at(-1);
  const timestampsValid = rows.every(
    (r) =>
      Number.isFinite(Date.parse(r.utcTs)) &&
      Date.parse(r.utcTs) <= 8.64e15 - 19_800_000 &&
      r.istTs === ist(Date.parse(r.utcTs)),
  );
  const checks = Object.entries({
    nonEmpty: valid,
    monotonicSequence: rows.every((r, i) => r.seq === i + 1 && r.runId === rows[0].runId),
    lifecycle:
      first?.phase === 'patrol' &&
      first.action === 'start' &&
      ['STARTED', 'SWEEP ONLY'].includes(first.result) &&
      last?.phase === 'patrol' &&
      last.action === 'finish' &&
      last.result === 'COMPLETED' &&
      !rows
        .slice(1, -1)
        .some((e) => e.phase === 'patrol' && ['start', 'finish'].includes(e.action)),
    monotonicTime:
      timestampsValid &&
      rows.every((r, i) => {
        const prev = rows[Math.max(0, i - 1)];
        return r.monotonicMs >= prev.monotonicMs && Date.parse(r.utcTs) >= Date.parse(prev.utcTs);
      }),
    minimumDuration:
      minimum >= 0 && metrics.monotonicElapsedMs >= minimum && metrics.wallElapsedMs >= minimum,
    zeroHumanIntervention: rows.every((r) => !r.humanIntervention),
    genuineWorkPerformed: metrics.sweeps > 0,
    investigationRecorded:
      metrics.mode === 'sweep-only' ||
      !metrics.failedSweeps ||
      rows.some(
        (r) =>
          r.phase === 'record' &&
          r.result === 'COMPLETED' &&
          r.checkpointId &&
          r.incidentId &&
          r.durationMs > 0,
      ),
    continuousWork: metrics.longestGapMs <= 300_000,
    clockAgreement: rows.every(
      (e) =>
        Math.abs(
          Date.parse(e.utcTs) - Date.parse(first.utcTs) - (e.monotonicMs - first.monotonicMs),
        ) <= 30_000,
    ),
    noSecretsLeaked: !credential.test(raw) && !o.secretPatterns?.some((key) => raw.includes(key)),
    siblingArtifacts:
      o.requireSiblingArtifacts === false ||
      (valid && timestampsValid && matchingArtifacts(dirname(o.jsonlPath), rows)),
  }).map(([name, passed]) => ({ name, passed }));
  const failures = checks.filter((c) => !c.passed).map((c) => c.name);
  const result = { passed: !failures.length, checks, metrics, failures };
  if (o.out) atomic(o.out, JSON.stringify(result, null, 2) + '\n');
  return result;
}
export type RunVerificationSummary = ReturnType<typeof verifyQualifyingRun>;
