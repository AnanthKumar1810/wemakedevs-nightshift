import { join, resolve } from 'node:path';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { runProbe } from '../kernel/test-runner.js';
import { IncidentSchema, RunLogEntrySchema, type RunLogEntry } from '../types/contracts.js';
import { appendRunLog, generateMorningReport, ist, type Summary } from '../report/morning-report.js';
import { digest, existing, investigate, revision, type Services, type SweepTarget } from './incident.js';

export interface PatrolOptions extends Services {
  runId: string;
  repoRoot: string;
  outputDir?: string;
  storePath?: string;
  targetDurationMs?: number;
  pollIntervalMs?: number;
  maxCycles?: number;
  sweepTargets: SweepTarget[];
  healthCheckUrl?: string;
  abortSignal?: AbortSignal;
  drySweepOnly?: boolean;
  queue?: { targetId: string; testId: string; source: 'ci' | 'sonar' }[];
}
export const projectUrl = 'https://sonarcloud.io/dashboard?id=AnanthKumar1810_wemakedevs-nightshift';
export function generateDeterministicPermutation(files: string[], seed: number) {
  // Mixed-radix Fisher-Yates indices enumerate all n! orders before wrapping.
  const order = [...files];
  let rank = seed;
  for (let i = order.length; i > 1; i--) {
    const j = rank % i;
    rank = Math.floor(rank / i);
    [order[i - 1], order[j]] = [order[j], order[i - 1]];
  }
  return order;
}
async function health(url: string) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2500), redirect: 'error' })).ok
      ? 'OK'
      : 'DOWN';
  } catch {
    return 'OFFLINE';
  }
}
async function telemetry(o: PatrolOptions, sha: string) {
  const [model, gate, issues, ci] = await Promise.all([
    o.healthCheckUrl ? health(o.healthCheckUrl) : 'NOT_CONFIGURED',
    o.sonarClient?.fetchQualityGateStatus(sha).catch(() => undefined),
    o.sonarClient?.fetchOpenIssues().catch(() => undefined),
    o.tirionAdapter?.readCiFailures(o.repoRoot).catch(() => undefined),
  ]);
  const status = gate?.status ?? 'UNAVAILABLE';
  const tickets = new Map<string, 'ci' | 'sonar'>();
  for (const issue of issues?.issues ?? []) tickets.set(issue.filePath, 'sonar');
  for (const row of ci?.failures ?? []) {
    if (row && typeof row === 'object' && 'testId' in row && typeof row.testId === 'string')
      tickets.set(row.testId, 'ci');
  }
  return {
    tickets,
    status,
    detail: `model=${model} gate=${status} issues=${issues?.issues.length ?? 'unavailable'} CI=${ci?.available ? ci.failures.length : 'unavailable'}`,
  };
}
function begin(o: PatrolOptions, dir: string) {
  mkdirSync(dir, { recursive: true });
  if (existsSync(join(dir, 'night-shift.log'))) throw Error('Choose an empty output directory');
  writeFileSync(join(dir, 'night-shift.jsonl'), '', { flag: 'wx', mode: 0o600 });
  const origin = performance.now();
  const utc = new Date().toISOString();
  const summary: Summary = {
    runId: o.runId,
    startedAtUtc: utc,
    finishedAtUtc: utc,
    elapsedMs: 0,
    humanIntervention: false,
    sonarGateStatus: 'PENDING',
    sonarProjectUrl: projectUrl,
    crashRecoveries: 0,
    sweepsExecuted: 0,
    incidents: [],
    timeline: [],
  };
  function log(phase: string, action: string, result: string, durationMs = 0, row?: RunLogEntry) {
    const ms = Date.now();
    const entry = appendRunLog(dir, {
      ...row,
      seq: summary.timeline.length + 1,
      runId: o.runId,
      utcTs: new Date(ms).toISOString(),
      istTs: ist(ms),
      monotonicMs: performance.now() - origin,
      phase,
      agentId: row?.agentId ?? 'patrol',
      action,
      result,
      durationMs,
      humanIntervention: summary.humanIntervention,
    });
    summary.timeline.push(entry);
  }
  log('patrol', 'start', o.drySweepOnly ? 'SWEEP ONLY' : 'STARTED');
  const start = performance.now();
  function refresh() {
    summary.elapsedMs = performance.now() - start;
    summary.finishedAtUtc = new Date().toISOString();
    generateMorningReport(summary, dir);
  }
  return { summary, log, refresh, seen: new Set<string>(), elapsed: () => performance.now() - start };
}
type Shift = ReturnType<typeof begin>;
async function handle(
  o: PatrolOptions,
  s: Shift,
  target: SweepTarget,
  store: string,
  order: string[],
  testId: string,
  source: 'sweep' | 'ci' | 'sonar',
  fingerprint: string,
) {
  const sha = revision(target.workspaceRoot);
  const id = digest(o.runId, target.id, sha, testId);
  if (s.seen.has(id)) return;
  const incident = IncidentSchema.parse({
    id,
    repoPath: target.workspaceRoot,
    commitSha: sha,
    testId,
    failureFingerprint: fingerprint,
    source,
    rawLogSnippet: source + ' failure in ' + testId,
  });
  const prefix = order.slice(0, order.indexOf(testId)).filter((f) => f !== target.controlFile);
  const candidates = prefix.length
    ? prefix
    : target.testFiles.filter((f) => f !== testId && f !== target.controlFile);
  s.log('patrol', 'investigate ' + testId, id);
  const result = await investigate(
    { incident, target, prefix: candidates, probeCounts: {}, offline: false },
    store,
    o,
    async () => {
      const checkpoint = await existing(store, id);
      const state: { runLogEntries: unknown[] } = JSON.parse(String(checkpoint?.metadata?.snapshot));
      const row = RunLogEntrySchema.parse(state.runLogEntries.at(-1));
      s.log(row.phase, row.action + ' ' + testId, row.result, row.durationMs, row);
    },
  );
  s.seen.add(id);
  s.summary.incidents.push(result);
  if (result.recovery.resumed) s.summary.crashRecoveries++;
}
async function cycle(o: PatrolOptions, s: Shift, n: number, store: string) {
  const start = performance.now();
  const target = o.sweepTargets[n % o.sweepTargets.length];
  const { tickets, status, detail } = await telemetry(o, revision(o.repoRoot));
  s.summary.sonarGateStatus = status;
  s.log('patrol', 'telemetry', detail, performance.now() - start);
  const seed = Math.floor(n / o.sweepTargets.length);
  const order = generateDeterministicPermutation(target.testFiles, seed);
  const sweep = await runProbe({
    workspaceRoot: target.workspaceRoot,
    sequence: order,
    probeType: 'ORD',
  });
  s.summary.sweepsExecuted++;
  const victim = sweep.failed[0];
  const failed =
    !!victim && !sweep.skipped && !sweep.timedOut && !sweep.truncated && sweep.exitCode === 1;
  s.log(
    'sweep',
    target.id + ' #' + seed + ' ' + order.join(' → '),
    failed ? 'FAIL ' + sweep.failed.join(', ') : sweep.victimStatus,
    sweep.durationMs,
  );
  if (o.drySweepOnly) return;
  for (const ticket of o.queue ?? [])
    if (ticket.targetId === target.id) tickets.set(ticket.testId, ticket.source);
  const pending = new Map<string, 'sweep' | 'ci' | 'sonar'>(tickets);
  if (failed) for (const file of sweep.failed) pending.set(file, 'sweep');
  for (const [file, source] of pending) {
    if (!order.includes(file) || o.abortSignal?.aborted) continue;
    try {
      const fingerprint = source === 'sweep' ? sweep.stdoutHash : digest(file, source);
      await handle(o, s, target, store, order, file, source, fingerprint);
    } catch {
      s.log('patrol', 'workflow ' + file, 'ERROR · incomplete investigation, retry on recurrence');
    }
  }
}
export async function runOvernightPatrol(o: PatrolOptions) {
  const dir = resolve(o.outputDir ?? 'runs');
  const store = resolve(o.storePath ?? join(dir, 'night-shift.sqlite'));
  const duration = o.targetDurationMs ?? 21600000,
    interval = o.pollIntervalMs ?? 15000,
    limit = o.maxCycles ?? Number.MAX_SAFE_INTEGER;
  if (
    !o.sweepTargets.length ||
    ![duration, interval, limit].every((x) => Number.isSafeInteger(x) && x > 0)
  )
    throw Error('Invalid patrol settings');
  const s = begin(o, dir);
  for (let n = 0; n < limit && s.elapsed() < duration && !o.abortSignal?.aborted; n++) {
    try {
      await cycle(o, s, n, store);
    } catch {
      s.log('patrol', 'cycle ' + (n + 1), 'ERROR · cycle incomplete');
    }
    s.refresh();
    const wait = Math.min(interval, duration - s.elapsed());
    if (n + 1 < limit && wait > 0)
      await delay(wait, undefined, { signal: o.abortSignal }).catch(() => undefined);
  }
  s.summary.humanIntervention = !!o.abortSignal?.aborted;
  s.log('patrol', 'finish', s.summary.humanIntervention ? 'STOPPED' : 'COMPLETED');
  s.refresh();
  return s.summary;
}
