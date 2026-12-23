import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { TirionAdapter } from '../../../src/adapters/tirion-adapter.js';
import { runProbe } from '../../../src/kernel/test-runner.js';
import type { WorkflowOptions } from '../../../src/omega/workflow.js';

export const victim = '05-checkout.test.mjs',
  polluter = '02-cache-polluter.test.mjs',
  control = '01-health.test.mjs',
  broken = '07-standalone-broken.test.mjs';
export const incident = {
  id: 'checkout',
  testId: '05-checkout',
  failureFingerprint: 'price-mismatch',
  source: 'ci' as const,
  rawLogSnippet: 'price mismatch',
  repoPath: '.',
  commitSha: 'abcdef0',
};
export const triage = {
  priority: 'HIGH',
  selectedPredecessors: [polluter],
  hypotheses: ['REGRESSION', 'ORDER_DEPENDENCY'].map((kind) => ({
    kind,
    id: kind,
    claim: kind,
    status: 'PROPOSED',
  })),
  rationale: 'Check the cache',
};
export const investigation = {
  requestRepair: true,
  repairGuidance: 'separate cache',
  rootCauseExplanation: 'observed order effect',
};
export const approval = {
  recommendedStatus: 'APPROVED_FOR_HUMAN_REVIEW',
  additionalConcerns: [],
  morningHeadline: 'Review',
  nextHumanAction: 'Read patch',
};
export function git(dir: string, ...args: string[]) {
  return execFileSync('git', args, { cwd: join(dir, 'repo'), encoding: 'utf8' }).trim();
}
export function counters(dir: string) {
  return readFileSync(join(dir, 'counts'), 'utf8').trim().split('\n');
}
export function setup(dir: string, victimFile = victim): WorkflowOptions {
  const commitSha = git(dir, 'rev-parse', 'HEAD');
  function count(value: string) {
    appendFileSync(join(dir, 'counts'), value + '\n');
  }
  return {
    runId: 'run4',
    storePath: join(dir, 'run.sqlite'),
    incident: { ...incident, repoPath: join(dir, 'repo'), commitSha, testId: victimFile },
    candidatePredecessors: [polluter],
    controlFile: control,
    victimFile,
    budget: { maxProbes: 20, trialsPerCondition: 2 },
    runner: async (req) => {
      count('probe');
      return runProbe(req);
    },
    model: {
      provider: {
        id: 'stub',
        supports: ['text'],
        async generate(req) {
          const instructions = String(req.messages[0].content);
          const role = instructions.includes('Prioritize')
            ? 'triage'
            : instructions.includes('Explain the measured')
              ? 'investigate'
              : 'verify';
          count('model-' + role);
          return {
            content: JSON.stringify({ triage, investigate: investigation, verify: approval }[role]),
          };
        },
      },
    },
    sonarClient: {
      async fetchOpenIssues() {
        throw Error('offline');
      },
    },
    repairConfig: {
      protectedTestFiles: [victimFile, polluter, control],
      allowedWritePrefixes: ['src'],
      tirionAdapter: new TirionAdapter({ binaryPath: join(dir, 'tirion.cjs') }),
      patchOutputPath: join(dir, 'review.patch'),
      sonarClient: {
        async fetchQualityGateStatus(sha) {
          count('gate');
          return { passed: sha === commitSha, status: 'OK' };
        },
      },
    },
    onStageCommitted: (phase) => count(phase),
  };
}
