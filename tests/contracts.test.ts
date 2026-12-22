import assert from 'node:assert/strict';
import test from 'node:test';
import type { ZodType } from 'zod';
import {
  DiagnosisSchema,
  HypothesisSchema,
  IncidentSchema,
  ProbeResultSchema,
  RepairResultSchema,
  RunLogEntrySchema,
  VerificationVerdictSchema,
  type Diagnosis,
  type Hypothesis,
  type Incident,
  type ProbeResult,
  type RepairResult,
  type RunLogEntry,
  type VerificationVerdict,
} from '../src/types/contracts.js';

const incident: Incident = {
  id: 'inc-1',
  repoPath: '/work/pricing',
  commitSha: 'a'.repeat(40),
  testId: 'regular-price',
  failureFingerprint: 'cache-price-mismatch',
  source: 'ci',
  rawLogSnippet: 'Expected 100, received 70',
};

const hypothesis: Hypothesis = {
  id: 'h-1',
  kind: 'REGRESSION',
  claim: 'The price changed independently of test order.',
  status: 'FALSIFIED',
};

const probe: ProbeResult = {
  probeType: 'ORD',
  sequence: ['seed-sale-cache', 'regular-price'],
  exitCode: 1,
  passed: false,
  skipped: false,
  timedOut: false,
  durationMs: 38.7,
  stdoutHash: 'f'.repeat(64),
};

const diagnosis: Diagnosis = {
  incidentId: incident.id,
  verdict: 'CONFIRMED_POLLUTER',
  polluterFiles: ['tests/sale.test.ts'],
  falsifiedHypotheses: [hypothesis],
  evidenceSummary: 'Only the forward pair failed.',
  repairEligible: false,
};

const repair: RepairResult = {
  status: 'PATCH_PRODUCED',
  branchOrPatchPath: 'review/cache.patch',
  modifiedFiles: ['src/pricing.ts'],
  tirionSessionId: 'session-1',
  vortexPassed: false,
};

const verification: VerificationVerdict = {
  status: 'REJECTED_SONAR_GATE',
  reasons: ['Quality gate failed'],
  sonarGateStatus: 'ERROR',
};

const entry: RunLogEntry = {
  seq: 1,
  utcTs: '2026-12-22T18:00:00Z',
  istTs: '2026-12-22T23:30:00+05:30',
  monotonicMs: 45,
  runId: 'run-1',
  phase: 'investigation',
  agentId: 'triage',
  action: 'collect',
  result: 'observed',
  durationMs: 12,
  humanIntervention: false,
};

function checkContract<T extends object>(
  id: string,
  schema: ZodType<T>,
  valid: T,
  invalid: readonly Record<string, unknown>[],
  optional: readonly string[] = [],
): void {
  test(id + ' accepts valid data without coercion', () => {
    assert.deepEqual(schema.parse(valid), valid);
  });
  test(id + ' rejects missing, extra and invalid fields', () => {
    for (const key of Object.keys(valid)) {
      if (optional.includes(key)) continue;
      const partial = { ...valid };
      Reflect.deleteProperty(partial, key);
      assert.equal(schema.safeParse(partial).success, false, 'Missing field accepted: ' + key);
    }
    assert.equal(schema.safeParse({ ...valid, unexpected: 1 }).success, false);
    for (const override of invalid) {
      const result = schema.safeParse({ ...valid, ...override });
      assert.equal(result.success, false, 'Unexpected acceptance of ' + JSON.stringify(override));
    }
  });
}

checkContract('C01 Incident', IncidentSchema, incident, [
  { id: '' }, { source: 'manual' }, { testId: null }, { rawLogSnippet: 5 },
]);
checkContract('C02 Hypothesis', HypothesisSchema, hypothesis, [
  { kind: 'UNKNOWN' }, { status: 'LIKELY' }, { claim: false },
]);
checkContract('C03 ProbeResult', ProbeResultSchema, probe, [
  { probeType: 'SHELL' }, { sequence: [5] }, { passed: 'false' },
  { durationMs: -1 }, { exitCode: 1.5 }, { timedOut: null },
]);
checkContract('C04 Diagnosis', DiagnosisSchema, diagnosis, [
  { verdict: 'FIXED' }, { polluterFiles: [null] }, { repairEligible: 1 },
  { falsifiedHypotheses: [{ ...hypothesis, status: 'INVALID' }] },
  { falsifiedHypotheses: [{ ...hypothesis, extra: true }] },
]);
checkContract('C05 RepairResult', RepairResultSchema, repair, [
  { status: 'APPLIED' }, { branchOrPatchPath: 10 }, { modifiedFiles: [false] },
  { tirionSessionId: null }, { vortexPassed: 'yes' },
], ['branchOrPatchPath', 'tirionSessionId', 'vortexPassed']);
checkContract('C06 VerificationVerdict', VerificationVerdictSchema, verification, [
  { status: 'APPROVED' }, { reasons: [42] }, { sonarGateStatus: true },
]);
checkContract('C07 RunLogEntry', RunLogEntrySchema, entry, [
  { seq: 2.5 }, { monotonicMs: -10 }, { humanIntervention: 'no' }, { durationMs: NaN },
  { utcTs: 42 }, { istTs: null }, { incidentId: false }, { checkpointId: 1 },
]);

test('C08 optional repair and run-log fields can be omitted or supplied', () => {
  const noChange = { status: 'NO_CHANGE', modifiedFiles: [] };
  assert.deepEqual(RepairResultSchema.parse(noChange), noChange);
  const saved = { ...entry, incidentId: incident.id, checkpointId: 'checkpoint-1' };
  assert.deepEqual(RunLogEntrySchema.parse(saved), saved);
});

test('C09 contract enums match all specified values exactly', () => {
  assert.deepEqual(IncidentSchema.shape.source.options, ['ci', 'sweep', 'sonar']);
  assert.deepEqual(HypothesisSchema.shape.kind.options, [
    'REGRESSION', 'ORDER_DEPENDENCY', 'INTRINSIC_FLAKE', 'SONAR_DEBT',
  ]);
  assert.deepEqual(HypothesisSchema.shape.status.options, [
    'PROPOSED', 'CONFIRMED', 'FALSIFIED', 'ABSTAINED',
  ]);
  assert.deepEqual(ProbeResultSchema.shape.probeType.options, ['ISO', 'ORD', 'REV', 'CTRL', 'DDMIN']);
  assert.deepEqual(DiagnosisSchema.shape.verdict.options, [
    'CONFIRMED_POLLUTER', 'STANDALONE_FAILURE', 'INTRINSIC_FLAKE', 'SONAR_DEBT', 'INCONCLUSIVE',
  ]);
  assert.deepEqual(RepairResultSchema.shape.status.options, [
    'PATCH_PRODUCED', 'NO_CHANGE', 'UNAVAILABLE', 'TIMEOUT', 'POLICY_VIOLATION',
  ]);
  assert.deepEqual(VerificationVerdictSchema.shape.status.options, [
    'APPROVED_FOR_HUMAN_REVIEW', 'REJECTED_ORACLE_VIOLATION', 'REJECTED_TESTS_FAILED',
    'REJECTED_SONAR_GATE', 'ABSTAINED',
  ]);
});
