import { inspectSources } from '../analysis/static-context.js';
import { snapshot } from './targets.js';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { SqliteWorkflowRunStore, type ModelProvider } from '@future-agi/omega-core';
import { runProbe } from '../kernel/test-runner.js';
import { IncidentSchema, type Incident } from '../types/contracts.js';
import type { SonarClient } from '../adapters/sonar-client.js';
import type { TirionAdapter, RepairRequest } from '../adapters/tirion-adapter.js';
import {
  runIncidentWorkflow,
  resumeIncidentWorkflow,
  type WorkflowOptions,
} from '../omega/workflow.js';
import { atomic } from '../report/morning-report.js';

export interface SweepTarget {
  id: string;
  stateFiles?: string[];
  timeoutMs?: number;
  requireVortex?: boolean;
  workspaceRoot: string;
  testFiles: string[];
  controlFile: string;
  allowedWritePrefixes: string[];
  protectedTestFiles: string[];
}
export interface Services {
  modelProvider?: ModelProvider;
  sonarClient?: Pick<SonarClient, 'fetchOpenIssues' | 'fetchQualityGateStatus'>;
  tirionAdapter?: Pick<TirionAdapter, 'readCiFailures' | 'requestBoundedRepair'>;
  vortexEnv?: RepairRequest['vortexEnv'];
}
export function revision(root: string) {
  return execFileSync('/usr/bin/git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    timeout: 5000,
  }).trim();
}
export function digest(...values: string[]) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 24);
}
export interface Job {
  incident: Incident;
  target: SweepTarget;
  prefix: string[];
  probeCounts: Record<string, number>;
  offline: boolean;
  baseline?: string;
  attempts?: number;
  evidence?: Array<{
    probeType: string;
    sequence: string[];
    exitCode: number;
    stdoutHash: string;
    durationMs: number;
    victimStatus: string;
    failureFingerprint?: string;
    utc: string;
  }>;
}
function pathFor(store: string, id: string) {
  return join(dirname(store), '.state', digest(store, id) + '.json');
}
export function loadJob(store: string, id: string): Job {
  const job: Job = JSON.parse(readFileSync(pathFor(store, id), 'utf8'));
  IncidentSchema.parse(job.incident);
  if (job.incident.id !== id || revision(job.target.workspaceRoot) !== job.incident.commitSha)
    throw Error('Revision or incident mismatch');
  if (job.baseline && snapshot(job.target) !== job.baseline) throw Error('Workspace changed');
  return job;
}
export async function existing(store: string, id: string) {
  const db = await SqliteWorkflowRunStore.open(store);
  try {
    return await db.get(id);
  } finally {
    db.close();
  }
}
function repair(job: Job, store: string, services: Services) {
  const { tirionAdapter, sonarClient, vortexEnv } = services;
  const { allowedWritePrefixes, protectedTestFiles } = job.target;
  if (
    !/^[a-f0-9]{64}$/.test(job.incident.failureFingerprint) ||
    execFileSync('/usr/bin/git', ['diff', '--name-only', 'HEAD', '--', '.'], {
      cwd: job.target.workspaceRoot,
    }).length
  )
    return undefined;
  if (!tirionAdapter || !sonarClient || !allowedWritePrefixes.length) return undefined;
  return {
    tirionAdapter,
    sonarClient,
    vortexEnv,
    allowedWritePrefixes,
    protectedTestFiles,
    requireVortex: job.target.requireVortex,
    originalPrefix: job.prefix,
    regressionFiles: job.target.testFiles,
    controlFile: job.target.controlFile,
    operationId: job.incident.id,
    patchOutputPath: join(dirname(store), '.state', digest(job.incident.id) + '.patch'),
  };
}
export async function investigate(
  job: Job,
  storePath: string,
  services: Services,
  onStageCommitted?: WorkflowOptions['onStageCommitted'],
) {
  const runId = job.incident.id;
  const path = pathFor(storePath, runId);
  mkdirSync(dirname(path), { recursive: true });
  const prior = existsSync(storePath) && (await existing(storePath, runId));
  if (prior) job = loadJob(storePath, runId);
  else {
    job.baseline ??= snapshot(job.target);
    atomic(path, JSON.stringify(job));
  }
  function assertStable() {
    if (
      revision(job.target.workspaceRoot) !== job.incident.commitSha ||
      snapshot(job.target) !== job.baseline
    )
      throw Error('Workspace changed during investigation');
  }
  assertStable();
  const { incident, target, prefix } = job;
  const options: WorkflowOptions = {
    runId,
    storePath,
    incident,
    victimFile: incident.testId,
    controlFile: target.controlFile,
    candidatePredecessors: prefix,
    budget: {
      maxProbes: Math.min(240, 40 + prefix.length * 4 + 20 * (job.attempts ?? 0)),
      trialsPerCondition: Math.min(5, 2 + (job.attempts ?? 0)),
      timeoutMs: target.timeoutMs,
    },
    allowModelFallback: !job.offline && !services.modelProvider,
    sourceContext:
      !job.offline && process.env.OMEGA_SOURCE_CONTEXT === '1'
        ? inspectSources(target.workspaceRoot, incident.testId, prefix, target.stateFiles)
        : undefined,
    adaptiveTriage: !job.offline && process.env.OMEGA_ADAPTIVE_TRIAGE === '1',
    model: { provider: services.modelProvider },
    sonarClient: services.sonarClient,
    repairConfig: repair(job, storePath, services),
    runner: async (request) => {
      assertStable();
      const probe = await runProbe(request);
      const {
        probeType,
        sequence,
        exitCode,
        stdoutHash,
        durationMs,
        victimStatus,
        failureFingerprint,
      } = probe;
      (job.evidence ??= []).push({
        probeType,
        sequence,
        exitCode,
        stdoutHash,
        durationMs,
        victimStatus,
        failureFingerprint,
        utc: new Date().toISOString(),
      });
      job.probeCounts[request.probeType] = (job.probeCounts[request.probeType] ?? 0) + 1;
      atomic(path, JSON.stringify(job));
      assertStable();
      return probe;
    },
    beforeStage: assertStable,
    onStageCommitted,
  };
  const result = prior
    ? await resumeIncidentWorkflow(runId, options)
    : await runIncidentWorkflow(options);
  return {
    ...result,
    testId: incident.testId,
    probeCounts: job.probeCounts,
    probes: job.evidence ?? [],
    decisionSource: result.fallbackStage
      ? 'Deterministic fallback at ' + result.fallbackStage
      : result.staticTriage
        ? 'Static triage with model review'
        : job.offline
          ? 'Scripted offline replay'
          : services.modelProvider
            ? 'Injected provider'
            : 'Omega provider',
  };
}
