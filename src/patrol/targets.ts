import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { confined } from '../kernel/test-runner.js';
import type { SweepTarget } from './incident.js';

const supported = /\.test\.(?:[cm]?js|m?ts)$/;
function git(root: string, ...args: string[]) {
  return execFileSync('/usr/bin/git', args, {
    cwd: root,
    timeout: 10000,
    maxBuffer: 32 * 1024 * 1024,
  });
}
export function validateTarget(t: SweepTarget) {
  const files = [...t.testFiles, t.controlFile];
  if (!t.id || !t.testFiles.length || files.some((f) => !supported.test(f)))
    throw Error('Expected Node test files and an independent control');
  if (new Set(files.map((f) => confined(t.workspaceRoot, f))).size !== files.length)
    throw Error('Duplicate test or control path');
}
export function discover(root: string, controlFile: string): SweepTarget {
  const testFiles = git(root, 'ls-files', '-z', '--', '.')
    .toString()
    .split('\0')
    .filter(
      (f) =>
        f !== controlFile &&
        supported.test(f) &&
        /['"]node:test['"]/.test(readFileSync(confined(root, f), 'utf8')),
    );
  const target = {
    id: 'node',
    workspaceRoot: root,
    testFiles,
    controlFile,
    allowedWritePrefixes: [],
    protectedTestFiles: [...testFiles, controlFile],
  };
  validateTarget(target);
  return target;
}
// Include tracked edits, configured files and optional local state (SQLite, sidecars, caches).
export function snapshot(t: SweepTarget) {
  const hash = createHash('sha256').update(
    git(t.workspaceRoot, 'diff', '--no-ext-diff', '--binary', 'HEAD', '--', '.'),
  );
  for (const name of [...t.testFiles, t.controlFile, ...(t.stateFiles ?? [])]) {
    hash.update(JSON.stringify(name));
    const data = existsSync(resolve(t.workspaceRoot, name))
      ? readFileSync(confined(t.workspaceRoot, name))
      : null;
    hash.update(data ? createHash('sha256').update(data).digest('hex') : 'missing');
  }
  return hash.digest('hex');
}
