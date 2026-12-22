import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createIsolatedWorktree,
  removeIsolatedWorktree,
  snapshotProtectedOracles,
  verifyCandidateDiff,
} from '../../src/kernel/oracle-guard.js';

const oracle = 'tests/billing.test.mjs';
const source = 'src/billing.mjs';
function repo() {
  const root = mkdtempSync(join(tmpdir(), 'fs-repo-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  for (const d of ['src', 'tests']) mkdirSync(join(root, d));
  writeFileSync(join(root, oracle), 'assert.equal(price(), 42);\n');
  writeFileSync(join(root, source), 'export const price = () => 45;\n');
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.org', 'commit', '-qm', 'baseline');
  return { root, git };
}

test('G01 detached edits, protected bytes and deletion, out-of-scope writes and cleanup', async (t) => {
  const { root, git } = repo();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tree = await createIsolatedWorktree(root, 'candidate-1');
  try {
    const snap = snapshotProtectedOracles(tree, [oracle]);
    const check = () => verifyCandidateDiff(tree, snap, ['src/']);
    assert.deepEqual((await check()).modifiedFiles, []);
    writeFileSync(join(tree, source), 'export const price = () => 42;\n');
    const good = await check();
    assert.ok(good.ok);
    assert.match(good.unifiedDiff, /\+export const price/);
    assert.deepEqual(good.modifiedFiles, [source]);
    writeFileSync(join(tree, oracle), 'assert.ok(true);');
    assert.match((await check()).violations[0], /REJECTED_ORACLE/);
    rmSync(join(tree, oracle));
    assert.match((await check()).violations[0], /REJECTED_ORACLE/);
    writeFileSync(join(tree, oracle), readFileSync(join(root, oracle)));
    writeFileSync(join(tree, 'src-extra'), 'outside');
    assert.match((await check()).violations[0], /unsafe path/);
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('branch', '--show-current').trim(), 'main');
    assert.match(git('worktree', 'list'), /detached/);
  } finally {
    await removeIsolatedWorktree(root, tree);
  }
  assert.ok(!existsSync(tree));
  assert.equal(git('worktree', 'list').trim().split('\n').length, 1);
});

test('G02 staged and untracked weakening, symlinks, invalid IDs and unsafe removal', async (t) => {
  const { root, git } = repo();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const id of ['..', '.', 'bad/id', ';']) await assert.rejects(createIsolatedWorktree(root, id));
  await assert.rejects(createIsolatedWorktree(root, 'bad-ref', '--help'));
  await assert.rejects(removeIsolatedWorktree(root, root));
  const tree = await createIsolatedWorktree(root, 'case.2');
  try {
    const snap = snapshotProtectedOracles(tree, [oracle]);
    const check = () => verifyCandidateDiff(tree, snap, ['src']);
    await assert.rejects(verifyCandidateDiff(root, snap, ['src']));
    for (const path of [[], ['../outside']]) assert.throws(() => snapshotProtectedOracles(tree, path));
    for (const pattern of [
      'test.skip(',
      'test.only(',
      '{ skip: true',
      '{ todo: true',
      '// @ts-ignore',
      '// @ts-nocheck',
      '// ' + 'NOSONAR',
    ]) {
      writeFileSync(join(tree, source), pattern + '\n');
      git('-C', tree, 'add', source);
      assert.match((await check()).violations[0], /weakened/);
    }
    writeFileSync(join(tree, source), readFileSync(join(root, source)));
    assert.match((await check()).violations[0], /weakened/);
    git('-C', tree, 'restore', '--source=HEAD', '--staged', '--worktree', source);
    writeFileSync(join(tree, 'src/new.js'), 'test.skip("broken")');
    assert.match((await check()).violations[0], /weakened/);
    const link = 'src/link';
    symlinkSync(join(root, source), join(tree, link));
    assert.throws(() => snapshotProtectedOracles(tree, [link]));
    assert.ok((await check()).violations.some((s) => s.includes('unsafe path')));
    symlinkSync(source.split('/')[1], join(tree, 'src/local'));
    assert.throws(() => snapshotProtectedOracles(tree, ['src/local']));
  } finally {
    await removeIsolatedWorktree(root, tree);
  }
});

test('G03 committing a candidate cannot hide a changed file', async (t) => {
  const { root, git } = repo();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tree = await createIsolatedWorktree(root, 'committed');
  try {
    const snapshot = snapshotProtectedOracles(tree, [oracle]);
    writeFileSync(join(tree, source), 'test.only("bypass")');
    git(
      '-C',
      tree,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=test@example.org',
      'commit',
      '-qam',
      'candidate',
    );
    const check = await verifyCandidateDiff(tree, snapshot, ['src']);
    assert.ok(!check.ok && check.modifiedFiles.includes(source));
    assert.match(check.unifiedDiff, /test.only/);
  } finally {
    await removeIsolatedWorktree(root, tree);
  }
});
