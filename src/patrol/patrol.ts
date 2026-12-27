import { snapshot, validateTarget } from './targets.js';
import { History, occurrenceKey } from './history.js';
import { join, resolve } from 'node:path';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { runProbe } from '../kernel/test-runner.js';
import { IncidentSchema, RunLogEntrySchema, type RunLogEntry } from '../types/contracts.js';
import {
  atomic,
  appendRunLog,
  generateMorningReport,
  ist,
  type Summary,
} from '../report/morning-report.js';
import {
  digest,
  existing,
  investigate,
  revision,
  type Services,
  type SweepTarget,
} from './incident.js';

export interface PatrolOptions extends Services {
  runId: string;
  repoRoot: string;
  historyPath?: string;
  continueFrom?: string;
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
export const projectUrl =
  'https://sonarcloud.io/dashboard?id=AnanthKumar1810_wemakedevs-nightshift';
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
type Ticket = { source: 'sweep' | 'ci' | 'sonar'; fingerprint?: string };
export async function telemetry(o: PatrolOptions, sha: string, target: SweepTarget) {
  const [model, gate, issues, ci] = await Promise.all([
    o.healthCheckUrl ? health(o.healthCheckUrl) : 'NOT_CONFIGURED',
    o.sonarClient?.fetchQualityGateStatus(sha).catch(() => undefined),
    o.sonarClient?.fetchOpenIssues().catch(() => undefined),
    o.tirionAdapter?.readCiFailures(target.workspaceRoot).catch(() => undefined),
  ]);
  const status =
    gate?.status === 'OK' && 'analyzedRevision' in gate && gate.analyzedRevision !== sha
      ? 'STALE_SHA_MISMATCH'
      : (gate?.status ?? 'UNAVAILABLE');
  const tickets = new Map<string, Ticket>();
  const batch: [string, Ticket][] = [];
  const unique = (file: string) =>
    o.sweepTargets.filter((t) => t.testFiles.includes(file)).length === 1;
  if (
    status === 'OK' &&
    gate &&
    'analyzedRevision' in gate &&
    gate.analyzedRevision === sha &&
    resolve(target.workspaceRoot) === resolve(o.repoRoot)
  )
    for (const issue of issues?.issues ?? [])
      if (unique(issue.filePath)) tickets.set(issue.filePath, { source: 'sonar' });
  for (const row of ci?.available ? ci.failures : []) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    if (
      typeof r.testId !== 'string' ||
      (r.targetId !== undefined ? r.targetId !== target.id : !unique(r.testId))
    )
      continue;
    if (
      ![r.commitSha, r.sha, r.revision].includes(sha) ||
      [r.commitSha, r.sha, r.revision].some((v) => v !== undefined && v !== sha)
    )
      continue;
    if (typeof r.failureFingerprint === 'string' && /^[a-f0-9]{64}$/.test(r.failureFingerprint)) {
      const ticket: Ticket = { source: 'ci', fingerprint: r.failureFingerprint };
      tickets.set(r.testId, ticket);
      batch.push([r.testId, ticket]);
    }
  }
  return {
    tickets,
    batch,
    status,
    detail: `model=${model} gate=${status} issues=${issues?.issues.length ?? 'unavailable'} CI=${ci?.available ? ci.failures.length : 'unavailable'} accepted=${batch.length} revision=${sha}`,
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
  return {
    summary,
    log,
    refresh,
    quarantined: new Set<string>(),
    orders: new Map<string, string[]>(),
    history: new History(o.historyPath ?? join(dir, 'history.jsonl')),
    pending: new Map<
      string,
      {
        file: string;
        order: string[];
        ticket: Ticket;
        sha: string;
        target: string;
        baseline: string;
      }
    >(),
    elapsed: () => performance.now() - start,
  };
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
  baseline: string,
) {
  const sha = revision(target.workspaceRoot);
  const key = occurrenceKey(o.runId, target.id, sha, testId, fingerprint);
  const attempt = s.history.attempt(key);
  const id = attempt?.id ?? key;
  const incident = IncidentSchema.parse({
    id,
    repoPath: target.workspaceRoot,
    commitSha: sha,
    testId,
    failureFingerprint: fingerprint,
    source,
    rawLogSnippet: source + ' failure in ' + testId,
  });
  if (!attempt) {
    s.history.observe(target.id, incident, 'REPEAT');
    return;
  }
  const prefix = order.slice(0, order.indexOf(testId)).filter((f) => f !== target.controlFile);
  const candidates = prefix.length
    ? prefix
    : target.testFiles.filter((f) => f !== testId && f !== target.controlFile);
  s.log('patrol', 'investigate ' + testId, id);
  const result = await investigate(
    {
      incident,
      target,
      prefix: candidates,
      baseline,
      attempts: attempt.attempts,
      probeCounts: {},
      offline: false,
    },
    store,
    o,
    async () => {
      const checkpoint = await existing(store, id);
      const state: { runLogEntries: unknown[] } = JSON.parse(
        String(checkpoint?.metadata?.snapshot),
      );
      const row = RunLogEntrySchema.parse(state.runLogEntries.at(-1));
      s.log(row.phase, row.action + ' ' + testId, row.result, row.durationMs, row);
    },
  );
  s.history.observe(target.id, incident, result.diagnosis.verdict);
  s.history.finish(key, result.diagnosis.verdict);
  s.summary.incidents.push(result);
  if (result.recovery.resumed) s.summary.crashRecoveries++;
}
async function cycle(o: PatrolOptions, s: Shift, n: number, store: string) {
  const start = performance.now();
  const target = o.sweepTargets[n % o.sweepTargets.length];
  const sha = revision(target.workspaceRoot);
  const { tickets, batch, status, detail } = await telemetry(o, sha, target);
  validateTarget(target);
  const baseline = snapshot(target);
  if (s.quarantined.has(target.id)) throw Error('Target state changed');
  s.summary.sonarGateStatus = status;
  s.log('patrol', 'telemetry', detail, performance.now() - start);
  const seed = Math.floor(n / o.sweepTargets.length);
  const order = generateDeterministicPermutation(s.orders.get(target.id) ?? target.testFiles, seed);
  // Alternate large-suite permutations with rotations to expose every adjacent pair.
  if (order.length > 6 && seed % 2) {
    const n = Math.floor(seed / 2),
      size = order.length,
      offset = n % size,
      distance = 1 + (Math.floor(n / size) % (size - 1));
    const pair = [target.testFiles[offset], target.testFiles[(offset + distance) % size]];
    order.splice(0, size, ...pair, ...order.filter((f) => !pair.includes(f)));
  }
  const sweep = await runProbe({
    workspaceRoot: target.workspaceRoot,
    sequence: order,
    timeoutMs: target.timeoutMs,
    probeType: 'ORD',
  });
  s.summary.sweepsExecuted++;
  if (snapshot(target) !== baseline || revision(target.workspaceRoot) !== sha) {
    s.quarantined.add(target.id);
    s.log('patrol', target.id, 'INVALID · state changed');
    return;
  }

  const failed = sweep.eligibleFailures.length > 0;
  s.log(
    'sweep',
    target.id + ' #' + seed + ' ' + order.join(' → '),
    failed ? 'FAIL ' + sweep.eligibleFailures.join(', ') : sweep.victimStatus,
    sweep.durationMs,
  );
  if (o.drySweepOnly) return;
  for (const ticket of o.queue ?? [])
    if (ticket.targetId === target.id) tickets.set(ticket.testId, { source: ticket.source });
  for (const file of sweep.eligibleFailures)
    tickets.set(file, { source: 'sweep', fingerprint: sweep.failureFingerprints[file] });
  for (const [file, ticket] of [...tickets, ...batch]) {
    if (!order.includes(file)) continue;
    const related = [...s.pending.values()].filter(
      (p) => p.target === target.id && p.sha === sha && p.file === file,
    );
    if (!ticket.fingerprint && related.length) continue;
    const key = digest(target.id, sha, file, ticket.fingerprint ?? ticket.source);
    if (!s.pending.has(key))
      s.pending.set(key, {
        file,
        order: order.filter((f) => !sweep.skippedFiles.includes(f)),
        ticket,
        sha,
        target: target.id,
        baseline,
      });
  }
  for (const [key, item] of s.pending) {
    if (item.target !== target.id || o.abortSignal?.aborted) continue;
    if (item.sha !== sha || item.baseline !== baseline) {
      s.pending.delete(key);
      s.log('patrol', 'retry', 'STALE');
      continue;
    }
    const { file, ticket } = item;
    try {
      await handle(
        o,
        s,
        target,
        store,
        item.order,
        file,
        ticket.source,
        ticket.fingerprint ?? digest(file, ticket.source),
        baseline,
      );
      s.pending.delete(key);
    } catch {
      if (snapshot(target) !== baseline || revision(target.workspaceRoot) !== sha) {
        s.quarantined.add(target.id);
        s.log('patrol', target.id, 'INVALID · state changed');
        return;
      }
      s.log('patrol', 'workflow ' + file, 'ERROR · incomplete investigation, retry pending');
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
    new Set(o.sweepTargets.map((t) => t.id)).size !== o.sweepTargets.length ||
    ![duration, interval, limit].every((x) => Number.isSafeInteger(x) && x > 0)
  )
    throw Error('Invalid patrol settings');
  const binding = digest(JSON.stringify(o.sweepTargets), String(!!o.drySweepOnly));
  const cursor = o.continueFrom ? JSON.parse(readFileSync(o.continueFrom, 'utf8')) : undefined;
  if (
    o.continueFrom &&
    (!cursor ||
      cursor.binding !== binding ||
      !Number.isSafeInteger(cursor.next) ||
      cursor.next < 0 ||
      cursor.runId === o.runId)
  )
    throw Error('Incompatible patrol cursor or reused run ID');
  const offset = cursor?.next ?? 0;
  const s = begin(o, dir);
  if (cursor)
    s.log('patrol', 'continued schedule', 'previous elapsed ms ' + Number(cursor.elapsedMs));
  if (o.historyPath)
    for (const t of o.sweepTargets) {
      const desired = s.history.prioritize(t.id, t.testFiles);
      // Invert the seed zero shuffle to place historical victims at the end.
      for (let j = 1; j < desired.length; j++) [desired[0], desired[j]] = [desired[j], desired[0]];
      s.orders.set(t.id, desired);
    }
  if (cursor) s.orders = new Map(cursor.orders);
  for (let n = 0; n < limit && s.elapsed() < duration && !o.abortSignal?.aborted; n++) {
    try {
      await cycle(o, s, offset + n, store);
    } catch {
      s.log('patrol', 'cycle ' + (n + 1), 'ERROR · cycle incomplete');
    }
    atomic(
      join(dir, 'cursor.json'),
      JSON.stringify({
        binding,
        next: offset + n + 1,
        runId: o.runId,
        orders: [...s.orders],
        elapsedMs: s.elapsed(),
      }),
    );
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
