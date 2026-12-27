import { discover } from '../patrol/targets.js';
import { parseArgs } from 'node:util';
import { join, resolve, dirname, basename } from 'node:path';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import type { ModelProvider } from '@future-agi/omega-core';
import { SonarClient } from '../adapters/sonar-client.js';
import { TirionAdapter } from '../adapters/tirion-adapter.js';
import { runOvernightPatrol, projectUrl } from '../patrol/patrol.js';
import {
  existing,
  investigate,
  loadJob,
  revision,
  type Job,
  type Services,
  type SweepTarget,
} from '../patrol/incident.js';
import { appendRunLog, generateMorningReport } from '../report/morning-report.js';
import { verifyQualifyingRun } from '../report/verify-run.js';
import { RunLogEntrySchema } from '../types/contracts.js';

const help =
  'nightshift start [--hours 6 --poll-seconds 15 --dry-sweep-only] | resume --run-id ID --store PATH | demo:pull-the-plug [--offline-stub] | verify-run --log PATH';
const str = { type: 'string' } as const;
function flags(args: string[]) {
  return parseArgs({
    args,
    options: {
      repo: str,
      hours: str,
      'poll-seconds': str,
      'run-id': str,
      'output-dir': str,
      store: str,
      'max-cycles': str,
      'dry-sweep-only': { type: 'boolean' },
      'offline-stub': { type: 'boolean' },
      'pause-after-investigate-ms': str,
      log: str,
      'min-seconds': str,
      out: str,
      targets: str,
      'discover-control': str,
      history: str,
      'continue-from': str,
    },
  }).values;
}
type Flags = ReturnType<typeof flags>;
interface Dependencies {
  print?: (message: string) => void;
  services?: Services;
  sweepTargets?: SweepTarget[];
  onCheckpoint?: () => void;
}
function services(): Services {
  const env = process.env;
  return {
    sonarClient: new SonarClient({
      organization: 'ananthkumar1810',
      projectKey: 'AnanthKumar1810_wemakedevs-nightshift',
      token: env.SONAR_TOKEN,
      timeoutMs: 4500,
      maxRetries: 0,
    }),
    tirionAdapter: new TirionAdapter(),
    vortexEnv: {
      token: env.TIRION_VORTEX_TOKEN,
      organization: env.TIRION_VORTEX_ORGANIZATION,
      projectKey: env.TIRION_VORTEX_PROJECT,
      serverUrl: env.TIRION_VORTEX_SERVER_URL,
      cloud: env.TIRION_VORTEX_CLOUD === 'us' ? 'us' : 'eu',
    },
  };
}
const folder = 'fixtures/order-bug-demo';
const polluter = folder + '/02-cache-polluter.test.mjs',
  victim = folder + '/05-checkout.test.mjs',
  control = folder + '/01-health.test.mjs';
function target(root: string): SweepTarget {
  return {
    id: 'cache-fixture',
    workspaceRoot: root,
    testFiles: [victim, polluter],
    controlFile: control,
    allowedWritePrefixes: [],
    protectedTestFiles: [victim, polluter, control],
  };
}
function suite(f: Flags, root: string) {
  if (f['discover-control']) return [discover(root, f['discover-control'])];
  if (!f.targets) return [target(root)];
  const targets: SweepTarget[] = JSON.parse(readFileSync(f.targets, 'utf8'));
  return targets.map((t) => ({ ...t, workspaceRoot: resolve(root, t.workspaceRoot) }));
}
async function start(f: Flags, d: Dependencies, dir: string) {
  const root = resolve(f.repo ?? '.');
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const summary = await runOvernightPatrol({
      ...(d.services ?? services()),
      runId: f['run-id'] ?? randomUUID(),
      repoRoot: root,
      historyPath: f.history,
      continueFrom: f['continue-from'],
      outputDir: dir,
      storePath: f.store,
      targetDurationMs: Math.round(Number(f.hours ?? 6) * 3600000),
      pollIntervalMs: Math.round(Number(f['poll-seconds'] ?? 15) * 1000),
      maxCycles: Number(f['max-cycles'] ?? Number.MAX_SAFE_INTEGER),
      drySweepOnly: f['dry-sweep-only'],
      abortSignal: controller.signal,
      sweepTargets: d.sweepTargets ?? suite(f, root),
      healthCheckUrl: process.env.OMEGA_HEALTH_URL,
    });
    if (summary.humanIntervention) return 130;
    return summary.timeline.some((e) => e.phase === 'sweep' && /^(PASS$|FAIL )/.test(e.result))
      ? 0
      : 1;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
const offline: ModelProvider = {
  id: 'offline-demo',
  supports: ['text'],
  async generate({ agent }) {
    const decisions: Record<string, unknown> = {
      'falsifyshift-triage': {
        priority: 'HIGH',
        selectedPredecessors: [polluter],
        hypotheses: ['REGRESSION', 'ORDER_DEPENDENCY'].map((kind) => ({
          id: kind,
          kind,
          claim: kind,
          status: 'PROPOSED',
        })),
        rationale: 'Test shared cache against an isolated failure',
      },
      'falsifyshift-investigator': {
        requestRepair: false,
        repairGuidance: '',
        rootCauseExplanation: 'Inspect measured order contrast',
      },
      'falsifyshift-verifier': {
        recommendedStatus: 'ABSTAINED',
        additionalConcerns: ['Offline demonstration'],
        morningHeadline: 'Inspect cache isolation',
        nextHumanAction: 'Review the probe matrix',
      },
    };
    return { content: JSON.stringify(decisions[agent.id]) };
  },
};
function freshDemo(dir: string, id: string, stub: boolean): Job {
  const root = mkdtempSync(join(dir, 'pull-the-plug-temp-'));
  cpSync(folder, join(root, folder), { recursive: true });
  const git = (...args: string[]) => execFileSync('/usr/bin/git', args, { cwd: root });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('-c', 'user.name=Demo', '-c', 'user.email=demo@example.org', 'commit', '-qm', 'Fixture');
  const prefix = [
    folder + '/03-flag-enable.test.mjs',
    polluter,
    folder + '/04-rate-override.test.mjs',
  ];
  const fixture = target(root);
  fixture.testFiles = [victim, ...prefix];
  fixture.protectedTestFiles = [...fixture.testFiles, control];
  return {
    offline: stub,
    probeCounts: {},
    target: fixture,
    prefix,
    incident: {
      id,
      repoPath: root,
      commitSha: revision(root),
      source: 'sweep',
      testId: victim,
      failureFingerprint: 'cache-order-demo',
      rawLogSnippet: 'Checkout expected 100 but observed 70 in the original order',
    },
  };
}
async function checkpoint(store: string, id: string) {
  const record = await existing(store, id);
  const state: { runLogEntries: unknown[] } = JSON.parse(String(record?.metadata?.snapshot));
  return RunLogEntrySchema.parse(state.runLogEntries.at(-1));
}
async function replay(
  f: Flags,
  d: Dependencies,
  dir: string,
  demo: boolean,
  print: (s: string) => void,
) {
  const id = f['run-id'] ?? 'pull-the-plug';
  mkdirSync(dir, { recursive: true });
  const store = demo ? join(dir, 'pull-the-plug.sqlite') : resolve(String(f.store));
  const prior = await existing(store, id);
  const reportDir = join(dir, demo ? 'pull-the-plug-report' : 'resume-report');
  if (demo && prior?.status === 'succeeded') {
    print('Already completed. Skipped all five stages. Use a new run ID to repeat the demo.');
    return reportDir;
  }
  const stub = !!f['offline-stub'];
  const job = demo && !prior ? freshDemo(dir, id, stub) : loadJob(store, id);
  if (job.offline !== stub) throw Error('Demo mode mismatch');
  const root = job.target.workspaceRoot;
  if (!demo && resolve(f.repo ?? '.') !== resolve(root)) throw Error('Repository mismatch');
  const clients = demo
    ? { modelProvider: stub ? offline : d.services?.modelProvider }
    : (d.services ?? services());
  const pause = Number(f['pause-after-investigate-ms'] ?? 4000);
  const result = await investigate(job, store, clients, async (stage) => {
    const row = await checkpoint(store, id);
    appendRunLog(dir, { ...row, humanIntervention: true }, demo ? 'pull-the-plug-demo' : 'resume');
    if (demo && stage === 'investigate') {
      print(
        'CHECKPOINT 2 SAVED TO SQLITE — SAFE TO KILL NOW (Ctrl+C / kill -9) AND RE-RUN THIS EXACT COMMAND TO VERIFY ZERO REPEATED STAGES',
      );
      d.onCheckpoint?.();
      await delay(pause);
    }
  });
  const rows = result.runLogEntries;
  generateMorningReport(
    {
      runId: (stub ? 'OFFLINE DEMO · ' : '') + id,
      startedAtUtc: rows[0].utcTs,
      finishedAtUtc: rows[rows.length - 1].utcTs,
      elapsedMs: rows[rows.length - 1].monotonicMs,
      humanIntervention: true,
      sonarGateStatus: result.verificationVerdict.sonarGateStatus,
      sonarProjectUrl: projectUrl,
      crashRecoveries: Number(result.recovery.resumed),
      sweepsExecuted: 0,
      incidents: [result],
      timeline: rows,
    },
    reportDir,
  );
  print(
    JSON.stringify({
      ...result.recovery,
      verdict: result.diagnosis.verdict,
      review: result.verifierReview.recommendedStatus,
      status: result.status,
    }),
  );
  if (demo && dirname(root) === dir && /^pull-the-plug-temp-\w{6}$/.test(basename(root)))
    rmSync(root, { recursive: true, force: true });
  return reportDir;
}
function verify(f: Flags, print: (s: string) => void) {
  if (!f.log) return 2;
  const minDurationSeconds = Number(f['min-seconds'] ?? 21600);
  if (!Number.isFinite(minDurationSeconds) || minDurationSeconds < 0) return 2;
  const out = f.out ?? join(dirname(f.log), 'verification-summary.json');
  if (resolve(out) === resolve(f.log)) return 2;
  const summary = verifyQualifyingRun({ jsonlPath: f.log, minDurationSeconds, out });
  for (const c of summary.checks) print((c.passed ? 'PASS ' : 'FAIL ') + c.name);
  print(JSON.stringify(summary.metrics));
  return summary.passed ? 0 : 1;
}
export async function runCli(argv: string[], deps: Dependencies = {}): Promise<number> {
  const print = deps.print ?? console.log;
  const [command, ...args] = argv;
  if (!command || command === '--help') {
    print(help);
    return 0;
  }
  let f: Flags;
  try {
    f = flags(args);
  } catch {
    print(help);
    return 2;
  }
  if (command === 'resume' && (!f.store || !f['run-id'])) return 2;
  if (f['offline-stub'] && command !== 'demo:pull-the-plug') return 2;
  const pause = Number(f['pause-after-investigate-ms'] ?? 4000);
  if (!Number.isSafeInteger(pause) || pause < 0 || pause > 2147483647) return 2;
  try {
    if (command === 'verify-run') return verify(f, print);
    let dir = resolve(f['output-dir'] ?? 'runs');
    let code = 0;
    if (command === 'start') code = await start(f, deps, dir);
    else if (command === 'demo:pull-the-plug' || command === 'resume')
      dir = await replay(f, deps, dir, command !== 'resume', print);
    else {
      print(help);
      return 2;
    }
    print(join(dir, 'morning-report.md'));
    print(join(dir, 'morning-report.html'));
    return code;
  } catch {
    print('Command failed. Check the store, run ID, model, trusted checkout and output directory.');
    return 1;
  }
}
