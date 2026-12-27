import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { ProbeResultSchema, type ProbeResult } from '../types/contracts.js';

export interface ProbeRequest {
  workspaceRoot: string;
  sequence: string[];
  victimFile?: string;
  probeType: ProbeResult['probeType'];
  timeoutMs?: number;
  onOutput?: (tap: string, stderr: string) => void;
}

export function confined(root: string, name: string) {
  if (!name || isAbsolute(name) || name.split(/[\\/]/).includes('..'))
    throw Error('Unsafe relative path');
  const base = realpathSync(root);
  const file = realpathSync(resolve(base, name));
  const path = relative(base, file);
  if (isAbsolute(path) || path.startsWith('..') || !statSync(file).isFile())
    throw Error('Unsafe file');
  return file;
}

const driver = fileURLToPath(new URL('./ordered.ts', import.meta.url));
const limit = 512 * 1024;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export function normalize(text: string) {
  return stripVTControlCharacters(text)
    .replaceAll(/\/tmp\/[^/\s]+\//g, '<tmp>/')
    .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<date>')
    .replaceAll(/0x[\da-f]+/gi, '<hex>')
    .replaceAll(/duration_ms:? [\d.]+/g, 'duration_ms')
    .replaceAll(/\b[\d.]+ms\b/g, '<duration>');
}

async function execute(cwd: string, files: string[], timeout: number) {
  const grouped = process.platform !== 'win32';
  const child = spawn(
    process.execPath,
    ['--test', '--test-isolation=none', '--test-reporter=tap', driver],
    {
      cwd,
      detached: grouped,
      env: {
        PROBE_FILES: JSON.stringify(files),
        TZ: 'UTC',
        NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let bytes = 0;
  let timedOut = false;
  const chunks: Buffer[] = [],
    errors: Buffer[] = [];
  function capture(chunk: Buffer, stdout: boolean) {
    const room = limit - bytes;
    bytes += chunk.length;
    if (room > 0) (stdout ? chunks : errors).push(chunk.subarray(0, room));
  }
  child.stdout.on('data', (chunk) => capture(chunk, true));
  child.stderr.on('data', (chunk) => capture(chunk, false));
  function signal(name: NodeJS.Signals) {
    if (!child.pid) return;
    try {
      process.kill(grouped ? -child.pid : child.pid, name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  let escalation: Promise<void> | undefined;
  const timer = setTimeout(() => {
    timedOut = true;
    signal('SIGTERM');
    escalation = new Promise((done) =>
      setTimeout(() => {
        signal('SIGKILL');
        done();
      }, 150),
    );
  }, timeout);
  try {
    const code = await new Promise<number>((done, reject) => {
      child.once('error', reject);
      child.once('close', (status) => done(status ?? -1));
    });
    await escalation;
    return {
      code,
      timedOut,
      stderr: Buffer.concat(errors).toString(),
      truncated: bytes > limit,
      // Compare the same assertion across different checkout directories.
      tap: stripVTControlCharacters(
        Buffer.concat(chunks)
          .toString()
          .replaceAll(realpathSync(cwd) + sep, '<repo>/'),
      ).replaceAll(/^( *(?:# *)?duration_ms):? [\d.]+$/gm, '$1'),
    };
  } finally {
    clearTimeout(timer);
    if (grouped) signal('SIGKILL');
  }
}

export function parseTap(tap: string, sequence: string[]) {
  const rows = [...tap.matchAll(/^(not )?ok (\d+) - probe-(\d+)$/gm)];
  const skippedFiles = new Set<string>();
  const failures = new Map<string, string[]>();
  let fileIndex = 0;
  const tests = [...tap.matchAll(/^ +((?:not )?ok) \d+ - (.*)$/gm)].map((m) => {
    // TAP emits child results before their containing suite. Preserve every
    // failed parent row and depth, including duplicate leaf names in nested suites.
    while (rows[fileIndex] && rows[fileIndex].index! < m.index!) fileIndex++;
    const file = sequence[fileIndex];
    const depth = m[0].length - m[0].trimStart().length;
    const offset = m.index! + m[0].length;
    const end = tap.indexOf('\n' + ' '.repeat(depth + 2) + '...', offset);
    const details = end === -1 ? '' : tap.slice(offset, end);
    const cancelled = /failureType: '(?:cancelledByParent|testAborted)'/.test(details);
    const timedOut = details.includes("failureType: 'testTimeoutFailure'");
    const skipped = cancelled || /# (SKIP|TODO)\b/i.test(m[2]);
    if (skipped) skippedFiles.add(file);
    if (file && m[1] === 'not ok' && !skipped && !timedOut) {
      const entries = failures.get(file) ?? [];
      const [stable, stack = ''] = details.split('\n' + ' '.repeat(depth + 2) + 'stack:', 2);
      const source = stack.split('\n').find((line) => line.includes('<repo>/'));
      entries.push(JSON.stringify([depth, m[2], stable, source]));
      failures.set(file, entries);
    }
    const passed = m[1] === 'ok' && !skipped && !timedOut;
    return { name: m[2], skipped, timedOut, passed, failed: !passed && !skipped && !timedOut };
  });
  const skipped = /^# (?:cancelled|skipped|todo) [1-9]/m.test(tap) || tests.some((t) => t.skipped);
  const ordered =
    rows.length === sequence.length &&
    rows.every((row, i) => Number(row[2]) === i + 1 && Number(row[3]) === i);
  const complete =
    ordered &&
    tap.startsWith('TAP version 13\n') &&
    tap.includes('\n1..' + sequence.length + '\n# tests ') &&
    /^# duration_ms\s*$/.test(tap.slice(tap.lastIndexOf('# duration_ms'))) &&
    tap.match(/^    1\.\.[1-9]\d*$/gm)?.length === sequence.length;
  const failureFingerprints: Record<string, string> = Object.fromEntries(
    [...failures].map(([file, entries]) => [file, hash(JSON.stringify([file, entries]))]),
  );
  return {
    tests,
    skipped,
    complete,
    failureFingerprints,
    skippedFiles: [...skippedFiles],
    failed: sequence.filter((_, i) => rows[i]?.[1]),
  };
}

function statusOf(result: ProbeResult, valid: boolean) {
  if (result.timedOut) return 'TIMEOUT';
  if (result.skipped) return 'SKIP';
  if (!valid) return 'INVALID';
  return result.passed ? 'PASS' : 'FAIL';
}

// For trusted test code only. Path checks and process groups do not isolate arbitrary JS.
export async function runProbe(request: ProbeRequest) {
  const { workspaceRoot, probeType, timeoutMs = 30_000 } = request;
  const sequence = [...request.sequence];
  const files = sequence.map((name) => confined(workspaceRoot, name));
  const victim = request.victimFile ?? sequence.at(-1);
  if (
    !victim ||
    !sequence.includes(victim) ||
    new Set(files).size !== files.length ||
    files.some((file) => !/\.test\.(?:[cm]?js|m?ts)$/.test(file))
  )
    throw Error('Invalid test sequence');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647)
    throw Error('Invalid timeout');
  const start = performance.now();
  const {
    code,
    timedOut: deadline,
    truncated,
    tap,
    stderr,
  } = await execute(workspaceRoot, files, timeoutMs);
  request.onOutput?.(tap, stderr);
  const { tests, skipped, complete, failed, failureFingerprints, skippedFiles } = parseTap(
    tap,
    sequence,
  );
  const timedOut = deadline || tests.some((test) => test.timedOut);
  const valid =
    complete &&
    !truncated &&
    !timedOut &&
    !skipped &&
    failed.every((file) => !!failureFingerprints[file]) &&
    failed.every((file) => file === victim) &&
    code === Number(failed.length > 0);
  const result = ProbeResultSchema.parse({
    probeType,
    sequence,
    exitCode: code,
    passed: valid && code === 0,
    timedOut,
    skipped,
    stdoutHash: hash(normalize(tap)),
    durationMs: performance.now() - start,
  });
  // Sweeps can isolate unrelated skips. Directed investigation and repair
  // probes still fail closed on any skipped dependency or control.
  const eligibleFailures =
    complete && !timedOut && !truncated && code === 1 && (!skipped || skippedFiles.length > 0)
      ? failed.filter((file) => failureFingerprints[file] && !skippedFiles.includes(file))
      : [];
  const victimStatus = statusOf(result, valid);
  return {
    ...result,
    victimStatus,
    valid,
    tests,
    truncated,
    failed,
    skippedFiles,
    eligibleFailures,
    failureFingerprints,
    failureFingerprint: valid && code === 1 ? failureFingerprints[victim] : undefined,
  };
}
