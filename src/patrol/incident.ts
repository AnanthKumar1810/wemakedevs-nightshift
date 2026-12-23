import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { SqliteWorkflowRunStore, type ModelProvider } from '@future-agi/omega-core';
import { runProbe } from '../kernel/test-runner.js';
import { IncidentSchema, type Incident } from '../types/contracts.js';
import type { SonarClient } from '../adapters/sonar-client.js';
import type { TirionAdapter, RepairRequest } from '../adapters/tirion-adapter.js';
import { runIncidentWorkflow, resumeIncidentWorkflow, type WorkflowOptions } from '../omega/workflow.js';
import { atomic } from '../report/morning-report.js';

export interface SweepTarget {
  id: string;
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
}
function pathFor(store: string, id: string) {
  return join(dirname(store), '.state', digest(store, id) + '.json');
}
export function loadJob(store: string, id: string): Job {
  const job: Job = JSON.parse(readFileSync(pathFor(store, id), 'utf8'));
  IncidentSchema.parse(job.incident);
  if (job.incident.id !== id || revision(job.target.workspaceRoot) !== job.incident.commitSha)
    throw Error('Revision or incident mismatch');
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
  if (!tirionAdapter || !sonarClient || !allowedWritePrefixes.length) return undefined;
  return {
    tirionAdapter,
    sonarClient,
    vortexEnv,
    allowedWritePrefixes,
    protectedTestFiles,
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
  else atomic(path, JSON.stringify(job));
  const { incident, target, prefix } = job;
  const options: WorkflowOptions = {
    runId,
    storePath,
    incident,
    victimFile: incident.testId,
    controlFile: target.controlFile,
    candidatePredecessors: prefix,
    budget: { maxProbes: 40, trialsPerCondition: 2 },
    model: { provider: services.modelProvider },
    sonarClient: services.sonarClient,
    repairConfig: repair(job, storePath, services),
    runner: async (request) => {
      const probe = await runProbe(request);
      job.probeCounts[request.probeType] = (job.probeCounts[request.probeType] ?? 0) + 1;
      atomic(path, JSON.stringify(job));
      return probe;
    },
    onStageCommitted,
  };
  const result = prior
    ? await resumeIncidentWorkflow(runId, options)
    : await runIncidentWorkflow(options);
  return { ...result, testId: incident.testId, probeCounts: job.probeCounts };
}
