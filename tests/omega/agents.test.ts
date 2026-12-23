import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgents, AgentDecisionError } from '../../src/omega/agents.js';
import type { Diagnosis, VerificationVerdict } from '../../src/types/contracts.js';
import { victim, polluter, incident, triage, investigation, approval } from './fixtures/support.js';
const diagnosis: Diagnosis = {
  incidentId: 'ci',
  verdict: 'INCONCLUSIVE',
  repairEligible: false,
  polluterFiles: [],
  falsifiedHypotheses: [],
  evidenceSummary: 'insufficient',
};
const secret = 'mock-only-token';
function agents(value: unknown) {
  return createAgents({
    apiKey: secret,
    provider: {
      id: 'stub',
      supports: ['text'],
      async generate(request) {
        assert.ok(!JSON.stringify(request).includes(secret));
        return { content: typeof value === 'string' ? value : JSON.stringify(value) };
      },
    },
  });
}
test('A01 Omega fenced JSON, allowlist, trace capture and redaction', async () => {
  const crew = agents('```json\n' + JSON.stringify({ ...triage, rationale: secret }) + '\n```');
  const decision = await crew.triage({ ...incident, rawLogSnippet: secret }, victim, [polluter]);
  assert.equal(decision.rationale, '[redacted]');
  assert.ok(crew.trace.events.length > 0);
  assert.ok(!JSON.stringify(crew.trace.events).includes(secret));
});
test('A02 fabricated paths, victim, duplicate kinds, malformed and extra fields rejected', async () => {
  for (const value of [
    '{',
    'text ' + JSON.stringify(triage),
    { ...triage, extra: true },
    { ...triage, hypotheses: Array(2).fill(triage.hypotheses[0]) },
    ...[victim, '../x', polluter].map((f) => ({
      ...triage,
      selectedPredecessors: f === polluter ? [f, f] : [f],
    })),
  ]) {
    await assert.rejects(agents(value).triage(incident, victim, [polluter, victim]), AgentDecisionError);
  }
});
test('A03 ineligible diagnosis blocks a repair request', async () => {
  assert.equal((await agents(investigation).investigate(diagnosis, 3)).requestRepair, false);
});
function review(status: VerificationVerdict['status'], value: unknown) {
  return agents(value).verify(
    diagnosis,
    { status: 'NO_CHANGE', modifiedFiles: [] },
    { status, reasons: [], sonarGateStatus: 'NOT_CHECKED' },
  );
}
for (const status of [
  'REJECTED_ORACLE_VIOLATION',
  'REJECTED_SONAR_GATE',
  'REJECTED_TESTS_FAILED',
  'ABSTAINED',
] as const) {
  test('A04 enforce veto ' + status, async () => {
    const result = await review(status, approval);
    assert.equal(result.recommendedStatus, status);
    assert.ok(
      result.additionalConcerns.includes(
        'Verifier LLM attempted to override deterministic rejection; deterministic veto enforced',
      ),
    );
  });
}
test('A05 verifier can abstain over semantic concerns', async () => {
  const value = { ...approval, recommendedStatus: 'ABSTAINED', additionalConcerns: ['semantic risk'] };
  assert.deepEqual(await review('APPROVED_FOR_HUMAN_REVIEW', value), value);
});
