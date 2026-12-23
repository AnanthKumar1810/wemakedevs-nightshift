import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { History, occurrenceKey } from '../../src/patrol/history.js';
import { loadJob } from '../../src/patrol/incident.js';
import { runOvernightPatrol } from '../../src/patrol/patrol.js';
import { temp } from '../report/support.js';
import { approval, triage, investigation, incident } from '../omega/fixtures/support.js';

test('E02 same file new failure opens a distinct investigation and history survives restart', (t) => {
  const path = join(temp(t), 'history.jsonl');
  const h = new History(path);
  const key = (f: string) => occurrenceKey('run', 'target', 'abc', 'victim', f);
  h.observe('target', { ...incident, testId: 'victim' }, 'STANDALONE_FAILURE');
  h.finish(key('tax'), 'STANDALONE_FAILURE');
  assert.equal(h.attempt(key('tax')), undefined);
  assert.ok(h.attempt(key('shipping')));
  assert.deepEqual(new History(path).prioritize('target', ['victim', 'other']), [
    'other',
    'victim',
  ]);
});
test('E09 inconclusive recurrence gets a fresh id and bounded escalation', (t) => {
  const h = new History(join(temp(t), 'history'));
  const ids = new Set<string>();
  for (let n = 0; n < 4; n++) {
    const a = h.attempt('one')!;
    assert.equal(a.attempts, n);
    ids.add(a.id);
    h.finish('one', 'INCONCLUSIVE');
  }
  assert.equal(ids.size, 4);
  assert.equal(h.attempt('one'), undefined);
});
test('E21 retry model outage on next clean sweep with original order and saved probe evidence', async (t) => {
  const dir = temp(t);
  const target = JSON.parse(readFileSync('fixtures/patrol.json', 'utf8'))[0];
  let calls = 0;
  const s = await runOvernightPatrol({
    runId: 'outage',
    repoRoot: '.',
    outputDir: dir,
    pollIntervalMs: 1,
    maxCycles: 2,
    sweepTargets: [target],
    modelProvider: {
      id: 'retry',
      supports: ['text'],
      async generate({ agent }) {
        if (++calls === 1) throw Error('offline');
        return {
          content: JSON.stringify(
            agent.id.endsWith('triage')
              ? { ...triage, selectedPredecessors: [target.testFiles[1]] }
              : agent.id.endsWith('investigator')
                ? investigation
                : approval,
          ),
        };
      },
    },
  });
  assert.equal(s.incidents.length, 1);
  assert.equal(s.incidents[0].diagnosis.verdict, 'CONFIRMED_POLLUTER');
  assert.equal(
    loadJob(join(dir, 'night-shift.sqlite'), s.incidents[0].diagnosis.incidentId).evidence?.length,
    10,
  );
  assert.ok(s.timeline.some((e) => e.result.includes('retry pending')));
});

test('continued schedule starts at next permutation with independent evidence clocks', async (t) => {
  const dir = temp(t);
  const targets = JSON.parse(readFileSync('fixtures/patrol.json', 'utf8'));
  const options = {
    runId: 'segment1',
    repoRoot: '.',
    outputDir: dir,
    maxCycles: 1,
    sweepTargets: [targets[0]],
    drySweepOnly: true,
  };
  const first = await runOvernightPatrol(options);
  const next = { ...options, outputDir: join(dir, 'next'), continueFrom: join(dir, 'cursor.json') };
  await assert.rejects(runOvernightPatrol(next), /cursor/);
  const second = await runOvernightPatrol({ ...next, runId: 'segment2' });
  assert.ok(first.timeline.some((e) => e.action.includes('#0') && e.result.startsWith('FAIL')));
  assert.ok(second.timeline.some((e) => e.action.includes('#1') && e.result === 'PASS'));
  assert.equal(second.timeline[0].seq, 1);
});
