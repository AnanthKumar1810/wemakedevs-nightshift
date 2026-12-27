import { SqliteWorkflowRunStore } from '@future-agi/omega-core';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runIncidentWorkflow, resumeIncidentWorkflow } from '../../src/omega/workflow.js';
import { git, setup, control, polluter, victim } from './fixtures/support.js';
test('checkpoint refuses changed files, policy and actual HEAD even with stale incident metadata', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'binding-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'repo'));
  for (const f of [control, polluter, victim, 'helper.js'])
    writeFileSync(join(dir, 'repo', f), '// base');
  git(dir, 'init', '-q', '-b', 'fixture');
  git(dir, 'add', '.');
  const commit = () =>
    git(
      dir,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=t@example.org',
      'commit',
      '--allow-empty',
      '-qm',
      'fixture',
    );
  commit();
  const opts = setup(dir);
  await assert.rejects(
    runIncidentWorkflow({
      ...opts,
      onStageCommitted: () => {
        throw Error('interrupt');
      },
    }),
  );
  const store = await SqliteWorkflowRunStore.open(opts.storePath);
  try {
    const checkpoint = await store.get('run4');
    assert.equal(checkpoint?.run.checkpoints.length, 1);
    assert.match(String(checkpoint?.metadata?.contextDigest), /^[0-9a-f]{64}$/);
    assert.equal(checkpoint?.metadata?.contextDigest, checkpoint?.input.input);
  } finally {
    store.close();
  }
  const refuse = (o = opts) => assert.rejects(resumeIncidentWorkflow('run4', o), /conflicting/);
  await refuse({ ...opts, repairConfig: undefined });
  await refuse({ ...opts, allowModelFallback: true });
  writeFileSync(join(dir, 'repo', 'helper.js'), '// dirty');
  await refuse();
  writeFileSync(join(dir, 'repo', 'helper.js'), '// base');
  commit();
  await refuse();
});
