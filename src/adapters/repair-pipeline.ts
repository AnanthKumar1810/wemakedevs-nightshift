import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
  lstatSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { z } from 'zod';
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
  operationId?: string;
  requireVortex?: boolean;
  originalPrefix?: string[];
  controlFile?: string;
  regressionFiles?: string[];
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
  audit?: {
    diff: (patch: string) => void;
    probe: (sequence: string[], passed: boolean, tap: string, stderr: string) => void;
    intact: () => boolean;
  };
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
    verificationVerdict: VerificationVerdictSchema.parse({
      status: verdict,
      reasons,
      sonarGateStatus,
    }),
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
  const {
    protectedTestFiles: tests,
    allowedWritePrefixes,
    victimFile,
    diagnosis,
    trials = 2,
  } = input;
  const dirs = allowedWritePrefixes.map((dir) => dir.replace(/\/$/, ''));
  const required = [
    victimFile,
    ...diagnosis.polluterFiles,
    ...(input.originalPrefix ?? []),
    ...(input.regressionFiles ?? []),
    ...(input.controlFile === undefined ? [] : [input.controlFile]),
  ];
  return (
    diagnosis.verdict === 'CONFIRMED_POLLUTER' &&
    diagnosis.polluterFiles.length > 0 &&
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

function exportDirectory(path: string, root: string) {
  const parent = realpathSync(dirname(resolve(path)));
  const rel = relative(realpathSync(root), parent);
  if (rel !== '..' && !rel.startsWith('..' + sep)) throw Error('Unsafe export');
  return parent;
}

function publish(path: string, root: string, patch: string, replay = false) {
  const parent = exportDirectory(path, root);
  const tmp = join(parent, randomUUID() + '.tmp');
  writeFileSync(tmp, patch, { flag: 'wx', mode: 0o600, flush: true });
  try {
    linkSync(tmp, path);
  } catch (error) {
    if (
      !replay ||
      (error as NodeJS.ErrnoException).code !== 'EEXIST' ||
      !lstatSync(path).isFile() ||
      readFileSync(path, 'utf8') !== patch
    )
      throw error;
  } finally {
    unlinkSync(tmp);
  }
}

async function verifyTests(input: RepairInput, workspaceRoot: string) {
  const { victimFile, diagnosis, trials = 2 } = input;
  const files = diagnosis.polluterFiles;
  const matrix: ['ORD' | 'ISO' | 'REV' | 'CTRL', string[]][] = [
    ['ORD', [...files, victimFile]],
    ['ISO', [victimFile]],
    ['REV', [victimFile, ...files]],
  ];
  if (input.audit) for (const file of files) matrix.push(['ISO', [file]]);
  if (input.controlFile) matrix.push(['CTRL', [input.controlFile, victimFile]]);
  if (input.originalPrefix?.length) matrix.push(['ORD', [...input.originalPrefix, victimFile]]);
  // Each collateral test file gets a fresh process, so another file cannot mask its regression.
  for (const file of input.regressionFiles ?? []) matrix.push(['ISO', [file]]);
  if (input.regressionFiles?.length) matrix.push(['ORD', input.regressionFiles]);
  const checked = new Set<string>();
  for (const [probeType, sequence] of matrix) {
    const key = JSON.stringify(sequence);
    if (checked.has(key)) continue;
    checked.add(key);
    for (let i = 0; i < trials; i++) {
      let output = '',
        errors = '';
      const probe = await runProbe({
        workspaceRoot,
        probeType,
        sequence,
        victimFile: sequence.includes(victimFile) ? victimFile : sequence.at(-1),
        timeoutMs: input.probeTimeoutMs,
        onOutput: (tap, stderr) => {
          output = tap;
          errors = stderr;
        },
      });
      input.audit?.probe(sequence, probe.passed, output, errors);
      if (!probe.passed) return probeType + ' ' + probe.victimStatus;
    }
  }
  return undefined;
}

async function gateFor(input: RepairInput, worktree: string) {
  const { stdout } = await promisify(execFile)('git', ['rev-parse', 'HEAD'], {
    cwd: worktree,
    timeout: 5000,
  });
  const revision = stdout.trim();
  if (input.expectedCommitSha !== undefined && !matchesRevision(input.expectedCommitSha, revision))
    return { passed: false, status: 'STALE_SHA_MISMATCH' };
  if (!input.sonarClient) return { passed: true, status: 'NOT_CONFIGURED' };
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
  if (reply.status === 'POLICY_VIOLATION')
    return violation(['Repair adapter denied the operation']);
  if (reply.status !== 'SUCCESS')
    return result(reply.status, 'ABSTAINED', ['Repair adapter did not complete']);
  if (input.requireVortex && reply.vortex_passed === undefined)
    return result(
      'NO_CHANGE',
      'REJECTED_SONAR_GATE',
      ['Candidate Vortex result missing'],
      [],
      'VORTEX_UNREPORTED',
    );
  if (reply.vortex_passed === false)
    return result(
      'NO_CHANGE',
      'REJECTED_SONAR_GATE',
      ['Candidate Vortex check failed'],
      [],
      'VORTEX_FAILED',
      { vortexPassed: false },
    );
  const inspect = () => verifyCandidateDiff(worktreePath, snapshot, allowedWritePrefixes);
  const diff = await inspect();
  const { modifiedFiles, unifiedDiff } = diff;
  const clean = (value: string) => redactSecrets(value, [vortexEnv?.token ?? '']);
  if (!diff.ok) return violation(diff.violations.map(clean), modifiedFiles.map(clean));
  if (!modifiedFiles.length) return result('NO_CHANGE', 'ABSTAINED', ['Empty candidate']);
  if (!unifiedDiff || unifiedDiff !== clean(unifiedDiff)) return violation(['Unsafe patch']);
  input.audit?.diff(unifiedDiff);
  const failure = await verifyTests(input, worktreePath);
  if (input.audit && !input.audit.intact()) return violation(['Oracle inventory changed']);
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
      tirionSessionId: reply.session_id ? clean(reply.session_id) : undefined,
      vortexPassed: reply.vortex_passed,
    },
    unifiedDiff,
  );
}

export class RepairPendingError extends Error {}

const receipt = z.strictObject({
  binding: z.string(),
  checksum: z.string(),
  repairResult: RepairResultSchema,
  verificationVerdict: VerificationVerdictSchema,
  patchContent: z.string().optional(),
});

// A claim is never stolen after a timeout. A lost Tirion response cannot safely be
// distinguished from a still-running operation without provider-side idempotency.
function reserve(input: RepairInput) {
  if (!input.operationId) return;
  const output = input.patchOutputPath;
  if (!output || !input.expectedCommitSha) throw Error('Missing durable repair context');
  const parent = exportDirectory(output, input.repoRoot);
  const hash = (s: string) => createHash('sha256').update(s).digest('hex');
  const claim = join(parent, '.' + hash(input.operationId) + '.claim');
  const saved = claim + '.json';
  const binding = hash(
    JSON.stringify({
      repo: realpathSync(input.repoRoot),
      output,
      operation: input.operationId,
      sha: input.expectedCommitSha,
      base: input.baseRef,
      diagnosis: input.diagnosis,
      victim: input.victimFile,
      prefix: input.originalPrefix,
      control: input.controlFile,
      regressions: input.regressionFiles,
      tests: input.protectedTestFiles,
      allowed: input.allowedWritePrefixes,
      gate: !!input.sonarClient,
      trials: input.trials,
      timeout: input.probeTimeoutMs,
      requireVortex: input.requireVortex,
      project: input.vortexEnv?.projectKey,
      organization: input.vortexEnv?.organization,
      server: input.vortexEnv?.serverUrl,
      cloud: input.vortexEnv?.cloud,
    }),
  );
  try {
    writeFileSync(claim, binding, { flag: 'wx', mode: 0o600, flush: true });
    return {
      save: (outcome: ReturnType<typeof result>) =>
        publish(
          saved,
          input.repoRoot,
          JSON.stringify({ binding, checksum: hash(JSON.stringify(outcome)), ...outcome }),
        ),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (!existsSync(saved))
      throw new RepairPendingError(
        'Repair already claimed. Reconcile the external action before retrying.',
      );
    if (!lstatSync(saved).isFile()) throw Error('Invalid repair receipt');
    const previous = receipt.parse(JSON.parse(readFileSync(saved, 'utf8')));
    if (previous.binding !== binding) throw Error('Repair context changed');
    const { repairResult, verificationVerdict, patchContent } = previous;
    const outcome = { repairResult, verificationVerdict, patchContent };
    if (previous.checksum !== hash(JSON.stringify(outcome))) throw Error('Corrupt repair receipt');
    return { previous: outcome };
  }
}

export async function executeBoundedRepair(input: RepairInput) {
  if (input.diagnosis.repairEligible !== true)
    return result('NO_CHANGE', 'ABSTAINED', ['Ineligible diagnosis']);
  if (!safeScope(input)) return violation(['Invalid or overlapping write and test scope']);
  let phase = 'reserve operation';
  try {
    const reservation = reserve(input);
    if (reservation?.previous) {
      const previous = reservation.previous;
      phase = 'restore patch';
      if (previous.patchContent && input.patchOutputPath)
        publish(input.patchOutputPath, input.repoRoot, previous.patchContent, true);
      return previous;
    }
    phase = 'create isolated checkout';
    const tree = await createIsolatedWorktree(
      input.repoRoot,
      input.worktreeId ?? randomUUID(),
      input.baseRef,
    );
    let outcome;
    try {
      phase = 'apply or check repair';
      outcome = await repair(input, tree);
    } finally {
      try {
        await removeIsolatedWorktree(input.repoRoot, tree);
      } catch {
        phase = 'clean up isolated checkout';
        throw new Error('Cleanup failed');
      }
    }
    // Persist the verified result before the externally visible publication.
    phase = 'persist repair receipt';
    reservation?.save(outcome);
    phase = 'publish patch';
    if (outcome.patchContent && input.patchOutputPath)
      publish(input.patchOutputPath, input.repoRoot, outcome.patchContent);
    return outcome;
  } catch (error) {
    if (error instanceof RepairPendingError) throw error;
    return result('UNAVAILABLE', 'ABSTAINED', ['Could not ' + phase]);
  }
}
