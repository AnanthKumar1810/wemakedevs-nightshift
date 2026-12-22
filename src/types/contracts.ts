import { z } from 'zod';

const text = z.string().min(1);
const milliseconds = z.number().nonnegative();

export const IncidentSchema = z.strictObject({
  id: text,
  repoPath: text,
  commitSha: text,
  testId: text,
  failureFingerprint: text,
  source: z.enum(['ci', 'sweep', 'sonar']),
  rawLogSnippet: z.string()
});

export type Incident = z.infer<typeof IncidentSchema>;

export const HypothesisSchema = z.strictObject({
  id: text,
  kind: z.enum([
    'REGRESSION',
    'ORDER_DEPENDENCY',
    'INTRINSIC_FLAKE',
    'SONAR_DEBT',
  ]),
  claim: text,
  status: z.enum(['PROPOSED', 'CONFIRMED', 'FALSIFIED', 'ABSTAINED'])
});

export type Hypothesis = z.infer<typeof HypothesisSchema>;

export const ProbeResultSchema = z.strictObject({
  probeType: z.enum(['ISO', 'ORD', 'REV', 'CTRL', 'DDMIN']),
  sequence: z.array(text),
  exitCode: z.int(),
  passed: z.boolean(),
  skipped: z.boolean(),
  timedOut: z.boolean(),
  durationMs: milliseconds,
  stdoutHash: text
});

export type ProbeResult = z.infer<typeof ProbeResultSchema>;

export const DiagnosisSchema = z.strictObject({
  incidentId: text,
  verdict: z.enum([
    'CONFIRMED_POLLUTER',
    'STANDALONE_FAILURE',
    'INTRINSIC_FLAKE',
    'SONAR_DEBT',
    'INCONCLUSIVE',
  ]),
  polluterFiles: z.array(text),
  falsifiedHypotheses: z.array(HypothesisSchema),
  evidenceSummary: text,
  repairEligible: z.boolean()
});

export type Diagnosis = z.infer<typeof DiagnosisSchema>;

export const RepairResultSchema = z.strictObject({
  status: z.enum([
    'PATCH_PRODUCED',
    'NO_CHANGE',
    'UNAVAILABLE',
    'TIMEOUT',
    'POLICY_VIOLATION',
  ]),
  branchOrPatchPath: text.optional(),
  modifiedFiles: z.array(text),
  tirionSessionId: text.optional(),
  vortexPassed: z.boolean().optional()
});

export type RepairResult = z.infer<typeof RepairResultSchema>;

export const VerificationVerdictSchema = z.strictObject({
  status: z.enum([
    'APPROVED_FOR_HUMAN_REVIEW',
    'REJECTED_ORACLE_VIOLATION',
    'REJECTED_TESTS_FAILED',
    'REJECTED_SONAR_GATE',
    'ABSTAINED',
  ]),
  reasons: z.array(text),
  sonarGateStatus: text
});

export type VerificationVerdict = z.infer<typeof VerificationVerdictSchema>;

export const RunLogEntrySchema = z.strictObject({
  seq: z.int().nonnegative(),
  utcTs: text,
  istTs: text,
  monotonicMs: milliseconds,
  runId: text,
  phase: text,
  agentId: text,
  incidentId: text.optional(),
  action: text,
  result: text,
  durationMs: milliseconds,
  checkpointId: text.optional(),
  humanIntervention: z.boolean()
});

export type RunLogEntry = z.infer<typeof RunLogEntrySchema>;
