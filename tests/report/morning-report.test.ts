import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync, readdirSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { temp, entry } from './support.js';
import {
  atomic,
  appendRunLog,
  escapeHtml,
  generateMorningReport,
  type Finding,
  type Summary,
} from '../../src/report/morning-report.js';
test('L01 strict append, timestamp conversion, credential and newline scrubbing', (t) => {
  const dir = temp(t),
    e = entry(1, 0);
  assert.throws(() => appendRunLog(dir, { ...e, seq: -1 }));
  assert.throws(() => appendRunLog(dir, e, '../evil'));
  appendRunLog(dir, { ...e, result: 'squ_TEST ghp_TEST sk-test Bearer abc\nline' });
  appendRunLog(dir, entry(2, 1));
  for (const ext of ['log', 'jsonl']) {
    const log = readFileSync(join(dir, 'night-shift.' + ext), 'utf8');
    assert.equal(log.trim().split('\n').length, 2);
    assert.doesNotMatch(log, /TEST|sk-test|abc/);
    assert.match(log, /02:14:05/);
    assert.match(log, /20:44:05/);
  }
});
test('L02 offline report, actual counts, withheld approvals and hostile markup', (t) => {
  const dir = temp(t),
    x = '<script>alert("xss")</script>';
  const hyp = { id: 'one', kind: 'REGRESSION' as const, claim: x, status: 'FALSIFIED' as const };
  const i: Finding = {
    testId: 'checkout',
    triage: {
      rationale: 'compare orders',
      priority: 'HIGH',
      selectedPredecessors: ['polluter'],
      hypotheses: [hyp],
    },
    diagnosis: {
      incidentId: 'id',
      verdict: 'CONFIRMED_POLLUTER',
      falsifiedHypotheses: [hyp],
      polluterFiles: ['polluter'],
      evidenceSummary: 'observed',
      repairEligible: true,
    },
    probeCounts: { ISO: 2, REV: 2, ORD: 4 },
    repairResult: {
      status: 'PATCH_PRODUCED',
      modifiedFiles: ['src/lib.js'],
      branchOrPatchPath: "review's.patch",
      vortexPassed: true,
    },
    patchContent: x,
    verificationVerdict: {
      status: 'APPROVED_FOR_HUMAN_REVIEW',
      reasons: ['target passed'],
      sonarGateStatus: 'OK',
    },
    verifierReview: {
      recommendedStatus: 'APPROVED_FOR_HUMAN_REVIEW',
      nextHumanAction: 'review',
      morningHeadline: 'read',
      additionalConcerns: [],
    },
  };
  const s: Summary = {
    runId: 'id',
    elapsedMs: 21601000,
    startedAtUtc: entry(1, 0).utcTs,
    finishedAtUtc: entry(2, 21601000).utcTs,
    sonarGateStatus: 'OK',
    sonarProjectUrl: 'https://sonarcloud.io',
    sweepsExecuted: 2,
    humanIntervention: false,
    crashRecoveries: 0,
    timeline: [{ ...entry(1, 0), phase: x, action: x }],
    incidents: [
      i,
      { ...i, repairResult: { ...i.repairResult, branchOrPatchPath: undefined } },
      {
        ...i,
        verificationVerdict: {
          ...i.verificationVerdict,
          status: 'REJECTED_ORACLE_VIOLATION',
          reasons: ['test altered'],
        },
      },
      {
        ...i,
        diagnosis: { ...i.diagnosis, verdict: 'INCONCLUSIVE' },
        verifierReview: { ...i.verifierReview, recommendedStatus: 'ABSTAINED' },
      },
    ],
  };
  generateMorningReport(s, dir);
  const html = readFileSync(join(dir, 'morning-report.html'), 'utf8');
  for (const token of [
    '<del>',
    'ISO',
    'ORD',
    'REV',
    'CTRL',
    'test altered',
    'INCONCLUSIVE',
    'ABSTAINED',
    '6h 0m 1s',
    'git apply',
    'details',
    escapeHtml(x),
    'data-filter',
  ])
    assert.ok(html.includes(token), token);
  assert.doesNotMatch(html, /undefined|NaN|<script>alert|innerHTML|<script src/);
  assert.equal(escapeHtml('&<>"\''), '&amp;&lt;&gt;&quot;&#39;');
  assert.match(readFileSync(join(dir, 'morning-report.md'), 'utf8'), /REJECTED_ORACLE_VIOLATION/);
});
test('E22 ENOSPC mid-write leaves the prior checkpoint intact and cleans partial data', (t) => {
  const dir = temp(t),
    file = join(dir, 'checkpoint.json');
  atomic(file, '{"seq":1}');
  const original = fs.writeFileSync;
  const write = t.mock.method(fs, 'writeFileSync', (fd: number) => {
    original(fd, '{"seq":');
    throw Object.assign(new Error('Disk full'), { code: 'ENOSPC' });
  });
  try {
    syncBuiltinESMExports();
    assert.throws(() => atomic(file, '{"seq":2}'), { code: 'ENOSPC' });
  } finally {
    write.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(readFileSync(file, 'utf8'), '{"seq":1}');
  assert.deepEqual(readdirSync(dir), ['checkpoint.json']);
  atomic(file, '{"seq":2}');
  assert.equal(readFileSync(file, 'utf8'), '{"seq":2}');
});

test('Decision explanations and per-probe traces are safe and independently labelled', async (t) => {
  const { runCli } = await import('../../src/cli/nightshift.js');
  const dir = temp(t);
  const result = await runCli(
    [
      'demo:pull-the-plug',
      '--offline-stub',
      '--output-dir',
      dir,
      '--pause-after-investigate-ms',
      '0',
    ],
    { print: () => {} },
  );
  assert.equal(result, 0);
  const html = readFileSync(join(dir, 'pull-the-plug-report', 'morning-report.html'), 'utf8');
  for (const fact of [
    'Scripted offline replay',
    'Kernel alternatives ruled out',
    'individual claims remain unverified',
    'P1',
    'Failure fingerprint',
    'Test a subset',
    'DDMIN',
    'Download report',
    'CONFIRMED_POLLUTER',
  ])
    assert.ok(html.includes(fact), fact);
});
