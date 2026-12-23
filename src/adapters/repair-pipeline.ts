import { randomUUID } from 'node:crypto';
import { linkSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  createIsolatedWorktree,
  removeIsolatedWorktree,
  snapshotProtectedOracles,
  verifyCandidateDiff,
} from '../kernel/oracle-guard.js';
import { runProbe } from '../kernel/test-runner.js';
import {
  RepairResultSchema,
  VerificationVerdictSchema,
  type Diagnosis,
  type RepairResult,
  type VerificationVerdict,
} from '../types/contracts.js';
import type { RepairRequest, TirionAdapter } from './tirion-adapter.js';
import { matchesRevision, redactSecrets } from './sonar-client.js';

export interface RepairInput extends Omit<RepairRequest, 'worktreePath' | 'prompt'> {
  repoRoot: string;
  worktreeId?: string;
  baseRef?: string;
  diagnosis: Diagnosis;
  victimFile: string;
  tirionAdapter: Pick<TirionAdapter, 'requestBoundedRepair'>;
  sonarClient?: {
    fetchQualityGateStatus: (sha: string) => Promise<{ status: string; passed: boolean }>;
  };
  expectedCommitSha?: string;
  patchOutputPath?: string;
  trials?: number;
  probeTimeoutMs?: number;
}

function result(
  status: RepairResult['status'],
  verdict: VerificationVerdict['status'],
  reasons: string[],
  modifiedFiles: string[] = [],
  sonarGateStatus = 'NOT_CHECKED',
  extra: Partial<RepairResult> = {},
  patchContent?: string,
) {
  return {
    repairResult: RepairResultSchema.parse({ ...extra, status, modifiedFiles }),
    verificationVerdict: VerificationVerdictSchema.parse({ status: verdict, reasons, sonarGateStatus }),
    patchContent,
  };
}
function violation(reasons: string[], files: string[] = []) {
  return result('POLICY_VIOLATION', 'REJECTED_ORACLE_VIOLATION', reasons, files);
}

function safeName(name: string) {
  return name
    .split('/')
    .every((part) => /^[a-zA-Z0-9_.-]+$/.test(part) && !['.', '..', '.git'].includes(part));
}
function safeScope(input: RepairInput) {
  const { protectedTestFiles: tests, allowedWritePrefixes, victimFile, diagnosis, trials = 2 } = input;
  const dirs = allowedWritePrefixes.map((dir) => dir.replace(/\/$/, ''));
  const required = [victimFile, ...diagnosis.polluterFiles];
  return (
    diagnosis.verdict === 'CONFIRMED_POLLUTER' &&
    required.length > 1 &&
    Number.isInteger(trials) &&
    trials >= 2 &&
    trials <= 3 &&
    dirs.length > 0 &&
    [...tests, ...dirs].every(safeName) &&
    required.every((file) => tests.includes(file)) &&
    dirs.every((dir) => !tests.some((file) => file === dir || file.startsWith(dir + '/')))
  );
}

function promptFor(input: RepairInput) {
  return [
    'Fix the shared state defect in source only. Do not commit or change Git metadata.',
    'Confirmed polluters: ' + input.diagnosis.polluterFiles.join(', '),
    'Victim: ' + input.victimFile + '. Fails after the polluters, passes alone and in reverse.',
    'Editable directories: ' + input.allowedWritePrefixes.join(', '),
    'Never modify these protected tests or weaken checks: ' + input.protectedTestFiles.join(', '),
  ].join('\n');
}

function publish(path: string, root: string, patch: string) {
  const parent = realpathSync(dirname(resolve(path)));
  const rel = relative(realpathSync(root), parent);
  if (rel !== '..' && !rel.startsWith('..' + sep)) throw Error('Unsafe export');
  const tmp = join(parent, randomUUID() + '.tmp');
  writeFileSync(tmp, patch, { flag: 'wx', mode: 0o600 });
  try {
    linkSync(tmp, path);
  } finally {
    unlinkSync(tmp);
  }
}

async function verifyTests(input: RepairInput, workspaceRoot: string) {
  const { victimFile, diagnosis, trials = 2 } = input;
  const files = diagnosis.polluterFiles;
  const sequences = { ORD: [...files, victimFile], ISO: [victimFile], REV: [victimFile, ...files] };
  for (const probeType of ['ORD', 'ISO', 'REV'] as const) {
    for (let i = 0; i < trials; i++) {
      const probe = await runProbe({
        workspaceRoot,
        probeType,
        victimFile,
        sequence: sequences[probeType],
        timeoutMs: input.probeTimeoutMs,
      });
      if (!probe.passed) return probeType + ' ' + probe.victimStatus;
    }
  }
  return undefined;
}

async function gateFor(input: RepairInput, worktree: string) {
  if (!input.sonarClient) return { passed: true, status: 'NOT_CONFIGURED' };
  const { stdout } = await promisify(execFile)('git', ['rev-parse', 'HEAD'], {
    cwd: worktree,
    timeout: 5000,
  });
  const revision = stdout.trim();
  if (input.expectedCommitSha !== undefined && !matchesRevision(input.expectedCommitSha, revision))
    return { passed: false, status: 'STALE_SHA_MISMATCH' };
  return input.sonarClient.fetchQualityGateStatus(revision);
}

async function repair(input: RepairInput, worktreePath: string) {
  const { protectedTestFiles, allowedWritePrefixes, timeoutSec, vortexEnv } = input;
  const snapshot = snapshotProtectedOracles(worktreePath, protectedTestFiles);
  const reply = await input.tirionAdapter.requestBoundedRepair({
    worktreePath,
    prompt: promptFor(input),
    protectedTestFiles,
    allowedWritePrefixes,
    timeoutSec,
    vortexEnv,
  });
  if (reply.status === 'POLICY_VIOLATION') return violation(['Tirion denied the operation']);
  if (reply.status !== 'SUCCESS') return result(reply.status, 'ABSTAINED', ['Tirion did not complete']);
  const inspect = () => verifyCandidateDiff(worktreePath, snapshot, allowedWritePrefixes);
  const diff = await inspect();
  const { modifiedFiles, unifiedDiff } = diff;
  const clean = (value: string) => redactSecrets(value, [vortexEnv?.token ?? '']);
  if (!diff.ok) return violation(diff.violations.map(clean), modifiedFiles.map(clean));
  if (!modifiedFiles.length) return result('NO_CHANGE', 'ABSTAINED', ['Empty candidate']);
  if (!unifiedDiff || unifiedDiff !== clean(unifiedDiff)) return violation(['Unsafe patch']);
  const failure = await verifyTests(input, worktreePath);
  if (failure) return result('NO_CHANGE', 'REJECTED_TESTS_FAILED', [failure], modifiedFiles);
  const gate = await gateFor(input, worktreePath);
  if (gate.passed !== true || (input.sonarClient && gate.status !== 'OK'))
    return result(
      'NO_CHANGE',
      'REJECTED_SONAR_GATE',
      ['Base revision gate did not pass'],
      modifiedFiles,
      gate.status,
    );
  const final = await inspect();
  if (!final.ok || final.unifiedDiff !== unifiedDiff)
    return violation(['Candidate changed during verification']);
  return result(
    'PATCH_PRODUCED',
    'APPROVED_FOR_HUMAN_REVIEW',
    [
      'Ordered, isolated and reverse tests passed. The uncommitted patch still requires review and its own CI scan.',
    ],
    modifiedFiles,
    gate.status,
    {
      branchOrPatchPath: input.patchOutputPath,
      tirionSessionId: reply.session_id,
      vortexPassed: reply.vortex_passed,
    },
    unifiedDiff,
  );
}

export async function executeBoundedRepair(input: RepairInput) {
  if (input.diagnosis.repairEligible !== true)
    return result('NO_CHANGE', 'ABSTAINED', ['Ineligible diagnosis']);
  if (!safeScope(input)) return violation(['Invalid or overlapping write and test scope']);
  try {
    const tree = await createIsolatedWorktree(
      input.repoRoot,
      input.worktreeId ?? randomUUID(),
      input.baseRef,
    );
    let outcome;
    try {
      outcome = await repair(input, tree);
    } finally {
      await removeIsolatedWorktree(input.repoRoot, tree);
    }
    if (outcome.patchContent && input.patchOutputPath)
      publish(input.patchOutputPath, input.repoRoot, outcome.patchContent);
    return outcome;
  } catch {
    return result('UNAVAILABLE', 'ABSTAINED', ['Repair, cleanup or export failed']);
  }
}
