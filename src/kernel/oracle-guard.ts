import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { confined } from './test-runner.js';

const execute = promisify(execFile);
const owned = new Map<string, { root: string; dir: string; sha: string }>();
async function git(cwd: string, ...args: string[]) {
  const { stdout } = await execute('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

export async function createIsolatedWorktree(repoRoot: string, worktreeId: string, baseRef = 'HEAD') {
  if (!/^[a-zA-Z0-9._-]+$/.test(worktreeId) || ['.', '..'].includes(worktreeId))
    throw Error('Invalid worktree ID');
  const root = realpathSync(repoRoot);
  const sha = (
    await git(root, 'rev-parse', '--verify', '--end-of-options', baseRef + '^{commit}')
  ).trim();
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'falsify-tree-'));
  const path = join(dir, worktreeId);
  try {
    await git(root, 'worktree', 'add', '--detach', path, sha);
    if (realpathSync(path) !== path) throw Error('Unsafe worktree');
    owned.set(path, { root, dir, sha });
    return path;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

export async function removeIsolatedWorktree(repoRoot: string, worktreePath: string) {
  const owner = owned.get(worktreePath);
  if (!owner || owner.root !== realpathSync(repoRoot) || realpathSync(owner.dir) !== owner.dir)
    throw Error('Not an owned worktree');
  try {
    await git(owner.root, 'worktree', 'remove', '--force', worktreePath);
  } catch {
    rmSync(worktreePath, { recursive: true, force: true });
    await git(owner.root, 'worktree', 'prune');
  }
  rmSync(owner.dir, { recursive: true, force: true });
  owned.delete(worktreePath);
}

function digest(root: string, name: string) {
  const path = confined(root, name);
  if (path !== resolve(root, name)) throw Error('Symlink in oracle');
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

export function snapshotProtectedOracles(path: string, files: string[]) {
  if (!files.length) throw Error('Missing oracles');
  const root = realpathSync(path);
  const hashes = Object.freeze(files.map((file) => Object.freeze({ file, hash: digest(root, file) })));
  return Object.freeze({ root, hashes });
}

function permitted(root: string, file: string, prefixes: string[]) {
  try {
    return (
      prefixes.some((p) => p.length > 0 && file.startsWith(p.endsWith('/') ? p : p + '/')) &&
      confined(root, file) === resolve(root, file)
    );
  } catch {
    return false;
  }
}

function weakened(diff: string) {
  const additions = diff
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++ '))
    .map((line) => line.slice(1))
    .join('\n');
  return /\.\s*(?:skip|only)\s*\(|\b(?:skip|todo)\s*:\s*true\b|\/\/\s*(?:@ts-ignore|@ts-nocheck|NOSONAR)/i.test(
    additions,
  );
}

export async function verifyCandidateDiff(
  path: string,
  snapshot: ReturnType<typeof snapshotProtectedOracles>,
  allowedWritePrefixes: string[],
) {
  const root = realpathSync(path);
  if (snapshot.root !== root) throw Error('Wrong oracle workspace');
  const violations: string[] = [];
  const base = owned.get(root)?.sha ?? 'HEAD';
  const head = (await git(root, 'rev-parse', 'HEAD')).trim();
  if (base !== 'HEAD' && base !== head) violations.push('POLICY_VIOLATION changed worktree HEAD');
  const status = await git(
    root,
    'status',
    '--porcelain=v1',
    '-z',
    '--no-renames',
    '--untracked-files=all',
    '--ignored',
  );
  const entries = status.split('\0').filter(Boolean);
  const changed = await git(root, 'diff', '--no-renames', '--name-only', '-z', base, '--');
  const modifiedFiles = [
    ...new Set([...entries.map((row) => row.slice(3)), ...changed.split('\0').filter(Boolean)]),
  ];
  for (const { file, hash } of snapshot.hashes) {
    let actual;
    try {
      actual = digest(root, file);
    } catch {
      actual = undefined;
    }
    if (actual !== hash || modifiedFiles.includes(file))
      violations.push('REJECTED_ORACLE_VIOLATION ' + file);
  }
  let unifiedDiff = await git(
    root,
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    base,
    '--',
  );
  for (const file of modifiedFiles) {
    if (!permitted(root, file, allowedWritePrefixes)) {
      violations.push('POLICY_VIOLATION unsafe path ' + file);
      continue;
    }
    if (entries.includes('?? ' + file) || entries.includes('!! ' + file)) {
      const body = readFileSync(join(root, file), 'utf8');
      const lines = body.replace(/\n$/, '').split('\n');
      unifiedDiff +=
        '--- /dev/null\n+++ b/' +
        file +
        '\n@@ -0,0 +1,' +
        lines.length +
        ' @@\n+' +
        lines.join('\n+') +
        '\n';
    }
  }
  const staged = await git(root, 'diff', '--cached', '--no-ext-diff', '--no-textconv', base, '--');
  if (weakened(unifiedDiff) || weakened(staged)) violations.push('POLICY_VIOLATION weakened tests');
  return { ok: violations.length === 0, violations, modifiedFiles, unifiedDiff };
}
