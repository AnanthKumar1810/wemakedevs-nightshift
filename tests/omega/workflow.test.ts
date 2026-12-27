import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteWorkflowRunStore } from '@future-agi/omega-core';
import { runIncidentWorkflow, resumeIncidentWorkflow } from '../../src/omega/workflow.js';
import { RunLogEntrySchema } from '../../src/types/contracts.js';
import {
  triage,
  git,
  setup,
  counters,
  control,
  polluter,
  victim,
  broken,
} from './fixtures/support.js';

const stages = ['triage', 'investigate', 'repair', 'verify', 'record'];
function fixture(t: TestContext, cheat = false) {
  const dir = mkdtempSync(join(tmpdir(), 'fs-omega-'));
  t.after(() => {
    try {
      assert.equal(git(dir, 'worktree', 'list').split('\n').length, 1);
      assert.equal(git(dir, 'status', '--porcelain'), '');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  mkdirSync(join(dir, 'repo', 'src'), { recursive: true });
  for (const file of [victim, control, polluter, broken, 'shared-state.mjs']) {
    const content = readFileSync(join('fixtures/order-bug-demo', file), 'utf8').replace(
      './shared-state.mjs',
      './src/shared-state.mjs',
    );
    writeFileSync(join(dir, 'repo', file === 'shared-state.mjs' ? 'src' : '', file), content);
  }
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'add', '.');
  git(dir, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.org', 'commit', '-qm', 'base');
  writeFileSync(
    join(dir, 'tirion.cjs'),
    `#!/usr/bin/env node
 const fs=require('node:fs');
 fs.appendFileSync(${JSON.stringify(join(dir, 'counts'))},'tirion\\n');
 const file='src/shared-state.mjs';
 if(${cheat})fs.appendFileSync('${victim}','// edit');
 else fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('cache.get(sku)',"cache.get('regular:' + sku)"));
 console.log(JSON.stringify({final_text:'done',outcome:'success'}));
 `,
    { mode: 0o700 },
  );
  return dir;
}
async function stored(dir: string) {
  const db = await SqliteWorkflowRunStore.open(join(dir, 'run.sqlite'));
  try {
    return await db.get('run4');
  } finally {
    db.close();
  }
}
test('W01 five stages, real probes, bounded repair and SHA gate', async (t) => {
  const dir = fixture(t);
  const options = setup(dir);
  const result = await runIncidentWorkflow(options);
  assert.equal(result.verificationVerdict.status, 'APPROVED_FOR_HUMAN_REVIEW');
  assert.equal(result.verifierReview.recommendedStatus, result.verificationVerdict.status);
  assert.deepEqual(result.diagnosis.polluterFiles, [polluter]);
  assert.deepEqual(
    result.runLogEntries.map((e) => RunLogEntrySchema.parse(e).phase),
    stages,
  );
  assert.equal(new Set(result.traces.map((e) => e.runId)).size, 3);
  assert.equal((await stored(dir))?.run.checkpoints.length, 5);
  assert.match(readFileSync(join(dir, 'review.patch'), 'utf8'), /regular:/);
  assert.deepEqual((await resumeIncidentWorkflow('run4', options)).recovery.executedStages, []);
  await assert.rejects(runIncidentWorkflow(options), /conflicting/);
  await assert.rejects(
    resumeIncidentWorkflow('run4', { ...options, victimFile: broken }),
    /conflicting/,
  );
});
test('W02 verifier cannot approve a test edit', async (t) => {
  const result = await runIncidentWorkflow(setup(fixture(t, true)));
  assert.equal(result.verificationVerdict.status, 'REJECTED_ORACLE_VIOLATION');
  assert.equal(result.verifierReview.recommendedStatus, result.verificationVerdict.status);
  assert.match(result.verifierReview.additionalConcerns.join(), /veto enforced/);
});
test('W03 standalone failure avoids Tirion', async (t) => {
  const dir = fixture(t);
  const result = await runIncidentWorkflow(setup(dir, broken));
  assert.equal(result.diagnosis.verdict, 'STANDALONE_FAILURE');
  assert.equal(result.repairResult.status, 'NO_CHANGE');
  assert.equal(result.investigator.requestRepair, false);
  assert.ok(!counters(dir).includes('tirion'));
});
const recovery = {
  resumed: true,
  skippedStages: stages.slice(0, 2),
  executedStages: stages.slice(2),
};
function exactlyOnce(dir: string) {
  const all = counters(dir);
  for (const name of [
    ...stages,
    'model-triage',
    'model-investigate',
    'model-verify',
    'tirion',
    'gate',
  ])
    assert.equal(all.filter((v) => v === name).length, 1, name);
  assert.equal(all.filter((v) => v === 'probe').length, 10);
}
test('W04 interrupt after investigation and resume', async (t) => {
  const dir = fixture(t),
    o = setup(dir);
  await assert.rejects(
    runIncidentWorkflow({
      ...o,
      async onStageCommitted(stage) {
        await o.onStageCommitted?.(stage);
        if (stage === 'investigate') throw Error('interrupt');
      },
    }),
  );
  assert.equal((await stored(dir))?.run.checkpoints.length, 2);
  const result = await resumeIncidentWorkflow('run4', o);
  assert.deepEqual(result.recovery, recovery);
  assert.equal(new Set(result.traces.map((e) => e.runId)).size, 3);
  exactlyOnce(dir);
});
async function processRun(dir: string, mode: string) {
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', 'tests/omega/fixtures/sigkill-worker.ts', dir, mode],
    { timeout: 60000 },
  );
  let out = '',
    errors = '';
  child.stderr.on('data', (chunk) => {
    errors += chunk;
  });
  child.stdout.on('data', (chunk) => {
    out += chunk;
    if (out.includes('COMMITTED')) child.kill('SIGKILL');
  });
  const [code, signal] = await once(child, 'close');
  assert.equal(code, mode === 'resume' ? 0 : null, errors);
  return { signal, out: out.trim() };
}
test('W05 real SIGKILL after SQLite commit, fresh Node resume', async (t) => {
  const dir = fixture(t);
  assert.deepEqual(await processRun(dir, 'start'), { signal: 'SIGKILL', out: 'COMMITTED' });
  assert.equal((await stored(dir))?.run.checkpoints.length, 2);
  const second = await processRun(dir, 'resume');
  assert.deepEqual(JSON.parse(second.out), recovery);
  const final = await stored(dir);
  assert.equal(final?.run.output, 'COMPLETED');
  assert.equal(final?.status, 'succeeded');
  assert.equal(final.run.checkpoints.length, 5);
  exactlyOnce(dir);
  console.log(
    'W05 verified SIGKILL -> exit 0, checkpoints 2 -> 5, persistent counters',
    counters(dir).join(','),
  );
});
test('W06 resume after repair keeps the exported patch and skips Tirion', async (t) => {
  const dir = fixture(t),
    options = setup(dir);
  await assert.rejects(
    runIncidentWorkflow({
      ...options,
      async onStageCommitted(phase) {
        await options.onStageCommitted?.(phase);
        if (phase === 'repair') throw Error('stop after patch');
      },
    }),
  );
  const patch = readFileSync(join(dir, 'review.patch'), 'utf8');
  const result = await resumeIncidentWorkflow('run4', options);
  assert.equal(result.patchContent, patch);
  assert.deepEqual(result.recovery.executedStages, ['verify', 'record']);
  exactlyOnce(dir);
});
test('W07 invalid triage fails before probes and never records completion', async (t) => {
  const dir = fixture(t);
  const o = setup(dir);
  const model = {
    provider: {
      id: 'invalid',
      supports: ['text'] as const,
      async generate() {
        return { content: 'bad json' };
      },
    },
  };
  await assert.rejects(
    runIncidentWorkflow({ ...o, model, runId: undefined, sonarClient: undefined }),
  );
  assert.deepEqual(git(dir, 'status', '--porcelain'), '');
  const db = await SqliteWorkflowRunStore.open(o.storePath);
  try {
    assert.equal((await db.list()).length, 0);
  } finally {
    db.close();
  }
});

test('W08 a failed suggestion triggers revision and independent verification', async (t) => {
  const dir = fixture(t);
  const neutral = 'z.test.mjs';
  writeFileSync(join(dir, 'repo', neutral), readFileSync(join(dir, 'repo', control)));
  git(dir, 'add', '.');
  git(
    dir,
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=test@example.org',
    'commit',
    '-qm',
    'control',
  );
  const o = setup(dir);
  o.adaptiveTriage = true;
  o.candidatePredecessors.push(neutral);
  o.budget.maxProbes = 60;
  const provider = o.model!.provider!;
  const original = provider.generate.bind(provider);
  let first = true;
  provider.generate = async (req) => {
    if (first) {
      first = false;
      return { content: JSON.stringify({ ...triage, selectedPredecessors: [neutral] }) };
    }
    return original(req);
  };
  const result = await runIncidentWorkflow(o);
  assert.deepEqual(result.revisedTriage?.selectedPredecessors, [polluter]);
  assert.deepEqual(result.diagnosis.polluterFiles, [polluter]);
  assert.equal(result.verificationVerdict.status, 'APPROVED_FOR_HUMAN_REVIEW');
});
test('W09 timed out triage preserves evidence and disables repairs', async (t) => {
  const o = setup(fixture(t));
  o.allowModelFallback = true;
  o.model!.timeoutMs = 20;
  o.model!.provider!.generate = () => new Promise(() => {});
  const result = await runIncidentWorkflow(o);
  assert.equal(result.fallbackStage, 'triage');
  assert.deepEqual(result.diagnosis.polluterFiles, [polluter]);
  assert.equal(result.investigator.requestRepair, false);
  assert.equal(result.verificationVerdict.status, 'ABSTAINED');
  assert.equal(result.verifierReview.recommendedStatus, 'ABSTAINED');
});

test('W10 direct shared state skips model triage and survives model outage', async (t) => {
  const o = setup(fixture(t));
  o.candidatePredecessors.push(broken);
  // Simulated runner here keeps the focus on model calls and checkpoint binding.
  o.runner = async ({ probeType, sequence }) => {
    const passed = !sequence.slice(0, sequence.indexOf(victim)).includes(polluter);
    return {
      passed,
      probeType,
      sequence,
      durationMs: 1,
      exitCode: Number(!passed),
      stdoutHash: 'synthetic',
      skipped: false,
      timedOut: false,
    };
  };
  o.allowModelFallback = true;
  o.sourceContext = {
    sources: {},
    selected: [polluter],
    matches: [{ file: polluter, resources: ['cache'] }],
  };
  const roles: string[] = [];
  o.model!.provider!.generate = async ({ agent }) => {
    roles.push(agent.id);
    throw Error('offline');
  };
  const result = await runIncidentWorkflow(o);
  assert.deepEqual(roles, ['falsifyshift-investigator']);
  assert.equal(result.fallbackStage, 'investigate');
  assert.deepEqual(result.diagnosis.polluterFiles, [polluter]);
  assert.equal(result.verificationVerdict.status, 'ABSTAINED');
  await assert.rejects(
    resumeIncidentWorkflow('run4', { ...o, sourceContext: undefined }),
    /conflicting/,
  );
});
test('W11 unresolved source reaches triage and invalid selection falls back', async (t) => {
  const o = setup(fixture(t), broken);
  o.sourceContext = { sources: { 'helper.js': 'function proxy(){}' }, matches: [], selected: [] };
  o.allowModelFallback = true;
  let prompt = '';
  o.model!.provider!.generate = async (req) => {
    prompt = String(req.messages.at(-1)?.content);
    return { content: JSON.stringify({ ...triage, selectedPredecessors: ['invented.js'] }) };
  };
  const result = await runIncidentWorkflow(o);
  assert.match(prompt, /function proxy/);
  assert.equal(result.fallbackStage, 'triage');
  assert.equal(result.diagnosis.verdict, 'STANDALONE_FAILURE');
});
