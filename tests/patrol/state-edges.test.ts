import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { discover, snapshot, validateTarget } from '../../src/patrol/targets.js';
import { runProbe } from '../../src/kernel/test-runner.js';

function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'workspace-state-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const write = (name: string, data: string) => writeFileSync(join(root, name), data);
  const controlFile = 'control.test.mjs';
  write(controlFile, "import test from 'node:test';test('healthy',()=>{});");
  write('source.js', 'export const state=1;');
  write(
    'victim.test.ts',
    "import test from 'node:test';const title:string='ok';test(title,()=>{});",
  );
  git('init', '-q');
  git('add', '.');
  git(
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.org',
    'commit',
    '-qm',
    'initial',
  );
  return { root, write, git, target: discover(root, controlFile) };
}

test('E13 persistent SQLite rows invalidate the configured state snapshot', (t) => {
  const { root, target } = workspace(t);
  const tracked = { ...target, stateFiles: ['state.sqlite'] };
  const db = new DatabaseSync(join(root, 'state.sqlite'));
  try {
    db.exec('CREATE TABLE checkout (price INTEGER)');
    const before = snapshot(tracked);
    db.exec('INSERT INTO checkout VALUES(70)');
    assert.notEqual(snapshot(tracked), before);
  } finally {
    db.close();
  }
});

test('E14 persistent untracked cache created by a real probe is detected', async (t) => {
  const { root, target, write } = workspace(t);
  write(
    'victim.test.ts',
    `import test from 'node:test';import {writeFileSync} from 'node:fs';
  const path:string='cache';test('mutate',()=>writeFileSync(path,'coffee'));`,
  );
  const tracked = { ...target, stateFiles: ['cache'] };
  const before = snapshot(tracked);
  const result = await runProbe({
    sequence: target.testFiles,
    workspaceRoot: root,
    probeType: 'ISO',
  });
  assert.equal(result.passed, true);
  assert.notEqual(snapshot(tracked), before);
});

test('E15 tracked source edits invalidate evidence without a new revision', (t) => {
  const { target, write, git } = workspace(t);
  const head = git('rev-parse', 'HEAD'),
    before = snapshot(target);
  write('source.js', 'export const state=2;');
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.notEqual(snapshot(target), before);
});

test('E27 canonical file aliases are rejected before starting the patrol', (t) => {
  const { root, target } = workspace(t);
  symlinkSync('victim.test.ts', join(root, 'alias.test.ts'));
  assert.throws(
    () => validateTarget({ ...target, testFiles: [...target.testFiles, 'alias.test.ts'] }),
    /Duplicate/,
  );
});

test('E28 reject an unsupported framework target and discover only Node test imports', (t) => {
  const { root, target, write, git } = workspace(t);
  write('other.test.js', "import test from 'vitest';test('other',()=>{});");
  git('add', 'other.test.js');
  assert.deepEqual(discover(root, target.controlFile).testFiles, ['victim.test.ts']);
  assert.throws(() => validateTarget({ ...target, testFiles: ['test_checkout.py'] }), /Node test/);
});
