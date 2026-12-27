import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { confined } from '../kernel/test-runner.js';
import { createHash, randomUUID } from 'node:crypto';
import {
  AgentWorkflowRunner,
  createWorkflowCheckpointer,
  defineWorkflow,
  OmegaRuntime,
  SqliteWorkflowRunStore,
  ToolRegistry,
  toolStep,
  type TraceEvent,
  type AgentWorkflowRunnerOptions,
} from '@future-agi/omega-core';
import { z } from 'zod';
import { diagnoseOrderDependency } from '../kernel/ddmin.js';
import { executeBoundedRepair, type RepairInput } from '../adapters/repair-pipeline.js';
import type { SonarClient } from '../adapters/sonar-client.js';
import {
  DiagnosisSchema,
  RepairResultSchema,
  VerificationVerdictSchema,
  RunLogEntrySchema,
  type RunLogEntry,
} from '../types/contracts.js';
import {
  createAgents,
  triageAgent,
  investigatorAgent,
  verifierAgent,
  TriageDecisionSchema,
  InvestigatorDecisionSchema,
  VerifierReviewSchema,
} from './agents.js';
import type { ProviderOptions } from './provider.js';

export type WorkflowOptions = Parameters<typeof diagnoseOrderDependency>[0] & {
  runId?: string;
  storePath: string;
  model?: ProviderOptions;
  allowModelFallback?: boolean;
  sourceContext?: import('../analysis/static-context.js').SourceContext;
  adaptiveTriage?: boolean;
  sonarClient?: Pick<SonarClient, 'fetchOpenIssues'>;
  repairConfig?: Omit<
    RepairInput,
    'diagnosis' | 'repoRoot' | 'victimFile' | 'expectedCommitSha' | 'baseRef'
  >;
  beforeStage?: () => void;
  onStageCommitted?: (stageName: string) => void | Promise<void>;
};
const decisions = z.object({
  staticTriage: z.boolean().optional(),
  fallbackStage: z.enum(['triage', 'revision', 'investigate', 'verify']).optional(),
  triage: TriageDecisionSchema,
  revisedTriage: TriageDecisionSchema.optional(),
  diagnosis: DiagnosisSchema,
  investigator: InvestigatorDecisionSchema,
  repairResult: RepairResultSchema,
  verificationVerdict: VerificationVerdictSchema,
  verifierReview: VerifierReviewSchema,
  patchContent: z.string().optional(),
});
type Decisions = z.infer<typeof decisions>;
interface History {
  runLogEntries: RunLogEntry[];
  traces: TraceEvent[];
}
export type WorkflowExecutionResult = Decisions &
  History & {
    runId: string;
    status: 'COMPLETED';
    recovery: { resumed: boolean; skippedStages: string[]; executedStages: string[] };
  };
const stages = ['triage', 'investigate', 'repair', 'verify', 'record'] as const;
const owners = {
  triage: triageAgent.id,
  investigate: investigatorAgent.id,
  repair: 'bounded-repair',
  verify: verifierAgent.id,
  record: 'recorder',
};
function operations(
  o: WorkflowOptions,
  state: Partial<Decisions>,
  agents: ReturnType<typeof createAgents>,
) {
  const { incident, victimFile, candidatePredecessors, repairConfig } = o;
  async function consult<T>(
    stage: NonNullable<Decisions['fallbackStage']>,
    ask: () => Promise<T>,
    fallback: T,
  ): Promise<T> {
    if (state.fallbackStage) return fallback;
    try {
      return await ask();
    } catch (error) {
      if (!o.allowModelFallback) throw error;
      state.fallbackStage = stage;
      return fallback;
    }
  }
  return {
    async triage() {
      o.beforeStage?.();
      const issues = await o.sonarClient
        ?.fetchOpenIssues()
        .catch(() => ({ status: 'SONAR_UNAVAILABLE', issues: [] }));
      const direct = o.sourceContext?.selected ?? [];
      const staticHint =
        direct.length > 0 &&
        direct.length < candidatePredecessors.length &&
        JSON.stringify(candidatePredecessors.filter((f) => direct.includes(f))) ===
          JSON.stringify(direct);
      const defaultTriage = TriageDecisionSchema.parse({
        priority: 'MEDIUM',
        selectedPredecessors: staticHint ? direct : candidatePredecessors,
        hypotheses: ['REGRESSION', 'ORDER_DEPENDENCY'].map((kind) => ({
          id: kind,
          kind,
          claim: kind,
          status: 'PROPOSED',
        })),
        rationale: staticHint
          ? 'Static shared-state overlap. Confirm by replay.'
          : 'Provider unavailable or invalid. Evaluate the complete sequence.',
      });
      if (staticHint) state.staticTriage = true;
      state.triage = staticHint
        ? defaultTriage
        : await consult(
            'triage',
            () =>
              agents.triage(
                incident,
                victimFile,
                candidatePredecessors,
                o.sourceContext ? { issues, untrustedSource: o.sourceContext.sources } : issues,
              ),
            defaultTriage,
          );
      return state.triage.priority;
    },
    async investigate() {
      o.beforeStage?.();
      const { selectedPredecessors } = TriageDecisionSchema.parse(state.triage);
      const { diagnosis, history } = await diagnoseOrderDependency({
        ...o,
        preferredPredecessors: selectedPredecessors,
        reviseSelection: o.adaptiveTriage
          ? async (passedSubset) => {
              try {
                state.revisedTriage = await agents.triage(
                  incident,
                  victimFile,
                  candidatePredecessors,
                  {
                    observed:
                      'Full sequence fails, but the suggested subset passed. Suggest a different subset.',
                    passedSubset,
                    untrustedSource: o.sourceContext?.sources,
                  },
                );
                return state.revisedTriage.selectedPredecessors;
              } catch {
                if (o.allowModelFallback) state.fallbackStage = 'revision';
                // A second model call is optional. Continue with the complete candidate set.
                return [];
              }
            }
          : o.reviseSelection,
      });
      state.diagnosis = diagnosis;
      state.investigator = await consult(
        'investigate',
        () => agents.investigate(diagnosis, history.length),
        {
          requestRepair: false,
          repairGuidance: 'Manual review required',
          rootCauseExplanation: 'Probe result: ' + diagnosis.verdict,
        },
      );
      return diagnosis.verdict;
    },
    async repair() {
      o.beforeStage?.();
      const diagnosis = DiagnosisSchema.parse(state.diagnosis);
      if (diagnosis.repairEligible && state.investigator?.requestRepair && repairConfig) {
        Object.assign(
          state,
          await executeBoundedRepair({
            ...repairConfig,
            repoRoot: incident.repoPath,
            baseRef: incident.commitSha,
            expectedCommitSha: incident.commitSha,
            victimFile,
            diagnosis,
          }),
        );
      } else {
        state.repairResult = { status: 'NO_CHANGE', modifiedFiles: [] };
        state.verificationVerdict = {
          status: 'ABSTAINED',
          reasons: [
            !diagnosis.repairEligible
              ? 'Diagnosis does not permit repair'
              : !state.investigator?.requestRepair
                ? 'Investigator did not request a repair'
                : 'Repair disabled or missing required write scope, integration or revision checks',
          ],
          sonarGateStatus: 'NOT_CHECKED',
        };
      }
      return RepairResultSchema.parse(state.repairResult).status;
    },
    async verify() {
      o.beforeStage?.();
      state.verifierReview = await consult(
        'verify',
        () =>
          agents.verify(
            DiagnosisSchema.parse(state.diagnosis),
            RepairResultSchema.parse(state.repairResult),
            VerificationVerdictSchema.parse(state.verificationVerdict),
          ),
        VerifierReviewSchema.parse({
          recommendedStatus: 'ABSTAINED',
          additionalConcerns: ['Model review unavailable'],
          morningHeadline: 'Inspect deterministic evidence',
          nextHumanAction: 'Review the diagnosis manually',
        }),
      );
      if (
        state.fallbackStage === 'verify' &&
        state.verificationVerdict?.status === 'APPROVED_FOR_HUMAN_REVIEW'
      ) {
        state.verificationVerdict.status = 'ABSTAINED';
        state.verificationVerdict.reasons.push('Model review unavailable');
      }
      return state.verifierReview.recommendedStatus;
    },
    async record() {
      o.beforeStage?.();
      decisions.parse(state);
      return 'COMPLETED';
    },
  };
}
function repositoryContext(o: WorkflowOptions) {
  const cwd = o.incident.repoPath;
  const git = (...args: string[]) =>
    spawnSync('git', args, {
      cwd,
      timeout: 5000,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C' },
    });
  const head = git('rev-parse', '--verify', 'HEAD');
  const files = [
    o.victimFile,
    ...o.candidatePredecessors,
    ...(o.controlFile ? [o.controlFile] : []),
    ...Object.keys(o.sourceContext?.sources ?? {}),
    ...(o.repairConfig?.protectedTestFiles ?? []),
  ];
  const digest = createHash('sha256');
  for (const name of new Set(files)) {
    digest.update(JSON.stringify(name));
    try {
      digest.update(
        createHash('sha256')
          .update(readFileSync(confined(cwd, name)))
          .digest('hex'),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      digest.update('missing');
    }
  }
  if (head.status !== 0) {
    if (!head.stderr?.toString().includes('not a git repository'))
      throw Error('Cannot read checkpoint revision');
    return { gitHead: null, inputs: digest.digest('hex') };
  }
  const delta = git('diff', '--no-ext-diff', '--no-textconv', '--binary', 'HEAD', '--', '.');
  if (delta.status !== 0) throw Error('Cannot bind repository changes');
  return {
    gitHead: head.stdout.toString().trim(),
    inputs: digest.update(delta.stdout).digest('hex'),
  };
}
function contextDigest(o: WorkflowOptions) {
  const { incident, victimFile, controlFile, candidatePredecessors, budget, repairConfig } = o;
  return createHash('sha256')
    .update(
      JSON.stringify({
        repository: repositoryContext(o),
        policy: {
          repair: !!repairConfig,
          fallback: !!o.allowModelFallback,
          provider: o.model?.provider?.id,
          model: o.model?.model ?? process.env.FALSIFYSHIFT_MODEL ?? process.env.OMEGA_MODEL,
          endpoint:
            o.model?.baseUrl ?? process.env.FALSIFYSHIFT_BASE_URL ?? process.env.OMEGA_BASE_URL,
        },
        incident,
        victimFile,
        controlFile,
        candidatePredecessors,
        budget,
        fallback: o.allowModelFallback
          ? { timeout: o.model?.timeoutMs, model: o.model?.model ?? process.env.OMEGA_MODEL }
          : undefined,
        sourceContext: o.sourceContext,
        adaptiveTriage: o.adaptiveTriage || undefined,
        allowed: repairConfig?.allowedWritePrefixes,
        protected: repairConfig?.protectedTestFiles,
        patch: repairConfig?.patchOutputPath,
        gate: !!repairConfig?.sonarClient,
        regression: repairConfig?.regressionFiles,
        operation: repairConfig?.operationId,
        requireVortex: repairConfig?.requireVortex,
        originalPrefix: repairConfig?.originalPrefix,
        repairControl: repairConfig?.controlFile,
      }),
    )
    .digest('hex');
}
function buildGraph(runId: string, o: WorkflowOptions, state: Partial<Decisions> & History) {
  const agents = createAgents(o.model);
  const tasks = operations(o, state, agents);
  const logs = state.runLogEntries;
  const offset = logs.at(-1)?.monotonicMs ?? 0;
  const origin = performance.now();
  const steps = stages.map((phase, index) =>
    toolStep(phase, {
      name: phase,
      description: 'Run the ' + phase + ' stage',
      inputSchema: { type: 'object' },
      async execute() {
        if (index !== logs.length) throw Error('Unexpected stage order');
        const started = performance.now();
        const result = await tasks[phase]();
        const now = new Date();
        const end = performance.now();
        logs.push(
          RunLogEntrySchema.parse({
            runId,
            phase,
            seq: index + 1,
            agentId: owners[phase],
            incidentId: o.incident.id,
            action: phase,
            result,
            humanIntervention: false,
            durationMs: end - started,
            monotonicMs: offset + end - origin,
            utcTs: now.toISOString(),
            istTs: new Date(now.getTime() + 19800000).toISOString().replace('Z', '+05:30'),
          }),
        );
        state.traces.push(...agents.trace.events.splice(0));
        return { phase };
      },
    }),
  );
  const graph = defineWorkflow({ id: 'falsifyshift-v1', name: 'FalsifyShift', steps });
  const tools = new ToolRegistry();
  for (const tool of graph.tools) tools.register(tool);
  return { workflow: graph.workflow, runtime: new OmegaRuntime({ tools }) };
}
async function execute(
  store: SqliteWorkflowRunStore,
  runId: string,
  o: WorkflowOptions,
  resumed: boolean,
): Promise<WorkflowExecutionResult> {
  const cp = createWorkflowCheckpointer({ store, durability: 'sync' });
  const prior = await cp.store.get(runId);
  const input = { input: contextDigest(o) };
  if (resumed ? prior?.input.input !== input.input : !!prior)
    throw Error('Missing, conflicting or reused run');
  const state: Partial<Decisions> & History = JSON.parse(
    String(prior?.metadata?.snapshot ?? '{"runLogEntries":[],"traces":[]}'),
  );
  const skippedStages = state.runLogEntries.map((row) => row.phase);
  const result = (): WorkflowExecutionResult => ({
    ...decisions.parse(state),
    runId,
    status: 'COMPLETED',
    traces: state.traces,
    runLogEntries: state.runLogEntries,
    recovery: {
      resumed,
      skippedStages,
      executedStages: state.runLogEntries.slice(skippedStages.length).map((row) => row.phase),
    },
  });
  if (prior?.status === 'succeeded') return result();
  const { workflow, runtime } = buildGraph(runId, o, state);
  const checkpoints = [...(prior?.run.checkpoints ?? [])];
  const checkpoint = checkpoints.at(-1);
  const onCheckpoint: AgentWorkflowRunnerOptions['onCheckpoint'] = async (c, context) => {
    const row = state.runLogEntries.at(-1);
    if (c.phase !== 'after_superstep' || !row || row.checkpointId) return;
    row.checkpointId = c.id;
    checkpoints.push(c);
    const complete = row.phase === 'record';
    const saved = await store.saveIf(runId, (current) => {
      if (
        current?.run.checkpoints.length !==
        (checkpoints.length === 1 ? undefined : checkpoints.length - 1)
      )
        return undefined;
      return {
        workflow,
        input,
        metadata: { contextDigest: input.input, snapshot: JSON.stringify(state) },
        run: {
          id: runId,
          workflowId: context.workflowId,
          traceId: context.traceId,
          status: complete ? 'succeeded' : 'waiting',
          startedAt: checkpoints[0].createdAt,
          endedAt: c.createdAt,
          supersteps: c.superstep + 1,
          steps: [],
          checkpoints,
          output: complete ? result().status : null,
        },
      };
    });
    if (!saved) throw Error('Concurrent checkpoint conflict');
    await o.onStageCommitted?.(row.phase);
  };
  const runner = new AgentWorkflowRunner({
    runtime,
    durability: cp.durability,
    onCheckpoint,
    journal: false,
  });
  const output = checkpoint
    ? await runner.resume(workflow, input, {
        checkpoint,
        previousCheckpoints: [...checkpoints],
        runId,
      })
    : await runner.run(workflow, input);
  if (output.status !== 'succeeded' || checkpoints.length !== stages.length)
    throw Error('Workflow did not complete');
  return result();
}
async function withStore(id: string, o: WorkflowOptions, resume: boolean) {
  const store = await SqliteWorkflowRunStore.open(o.storePath);
  try {
    return await execute(store, id, o, resume);
  } finally {
    store.close();
  }
}
export function runIncidentWorkflow(options: WorkflowOptions) {
  return withStore(options.runId ?? randomUUID(), options, false);
}
export function resumeIncidentWorkflow(runId: string, options: WorkflowOptions) {
  return withStore(runId, options, true);
}
