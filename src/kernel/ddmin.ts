import {
  DiagnosisSchema,
  ProbeResultSchema,
  type Diagnosis,
  type Hypothesis,
  type Incident,
  type ProbeResult,
} from '../types/contracts.js';
import { runProbe, type ProbeRequest } from './test-runner.js';

type Observation = ProbeResult & { valid?: boolean; failureFingerprint?: string };
interface Investigation {
  incident: Incident;
  victimFile: string;
  controlFile: string;
  candidatePredecessors: string[];
  preferredPredecessors?: string[];
  // Called at most once, only after a proposed shortcut passed unexpectedly.
  reviseSelection?: (passedSubset: string[]) => Promise<string[]>;
  runner?: (request: ProbeRequest) => Promise<Observation>;
  budget: { maxProbes: number; trialsPerCondition?: number; timeoutMs?: number };
}

function partitions(files: string[], n: number) {
  const chunks: string[][] = [];
  const complements: string[][] = [];
  for (let i = 0; i < n; i++) {
    const start = Math.floor((i * files.length) / n);
    const end = Math.floor(((i + 1) * files.length) / n);
    chunks.push(files.slice(start, end));
    if (n > 2) complements.push([...files.slice(0, start), ...files.slice(end)]);
  }
  return chunks.concat(complements);
}

async function minimize(
  files: string[],
  reproduces: (part: string[]) => Promise<boolean>,
  priority: Set<string>,
) {
  let current = files;
  let n = 2;
  const ruledOut = new Set<string>();
  while (current.length > 1) {
    let smaller: string[] | undefined;
    // Rank whole subsets. Never change replay order inside a subset.
    const parts = partitions(current, n);
    const score = (part: string[]) => part.reduce((sum, f) => sum + Number(priority.has(f)), 0);
    if (priority.size) parts.sort((a, b) => score(b) - score(a));
    for (const part of parts) {
      const key = JSON.stringify(part);
      if (ruledOut.has(key)) continue;
      if (await reproduces(part)) {
        smaller = part;
        break;
      }
      ruledOut.add(key);
    }
    if (smaller) {
      current = smaller;
      n = 2;
    } else if (n === current.length) break;
    else n = Math.min(n * 2, current.length);
  }
  return current;
}

class Uncertain extends Error {}

function measure(input: Investigation, history: Observation[]) {
  const { incident, runner = runProbe, budget, victimFile } = input;
  // Legacy demo labels are descriptive only. Structured incident digests bind
  // every failing replay (including the first) to the observed victim.
  let fingerprint = /^[a-f0-9]{64}$/i.test(incident.failureFingerprint)
    ? incident.failureFingerprint.toLowerCase()
    : undefined;
  return async (probeType: ProbeResult['probeType'], sequence: string[]) => {
    if (history.length >= budget.maxProbes)
      throw new Uncertain('Probe budget exhausted during ' + probeType);
    const obs = await runner({
      workspaceRoot: incident.repoPath,
      sequence: [...sequence],
      victimFile,
      probeType,
      timeoutMs: budget.timeoutMs,
    });
    const { valid, failureFingerprint, ...fields } = obs;
    const parsed = ProbeResultSchema.parse(
      Object.fromEntries(
        Object.keys(ProbeResultSchema.shape).map((key) => [key, fields[key as keyof ProbeResult]]),
      ),
    );
    history.push(obs);
    if (
      parsed.probeType !== probeType ||
      JSON.stringify(parsed.sequence) !== JSON.stringify(sequence)
    )
      throw new Uncertain('Mismatched observation');
    if (obs.skipped || obs.timedOut || valid === false || obs.exitCode !== Number(!obs.passed))
      throw new Uncertain(probeType + ' skipped, timed out or invalid');
    if (!obs.passed && (fingerprint || failureFingerprint)) {
      fingerprint ??= failureFingerprint;
      if (fingerprint !== failureFingerprint) throw new Uncertain('Different victim failure');
    }
    return obs.passed;
  };
}

function checkBudget({ budget, candidatePredecessors, victimFile, controlFile }: Investigation) {
  const trials = budget.trialsPerCondition ?? 3;
  if (
    !Number.isSafeInteger(trials) ||
    trials < 1 ||
    !Number.isSafeInteger(budget.maxProbes) ||
    budget.maxProbes < 0
  )
    throw Error('Invalid probe budget');
  const files = [...candidatePredecessors, victimFile];
  if (
    !candidatePredecessors.length ||
    new Set(files).size !== files.length ||
    !controlFile ||
    controlFile === victimFile
  )
    throw new Uncertain('Missing or duplicate test files');
  return trials;
}

export async function diagnoseOrderDependency(input: Investigation) {
  const {
    incident,
    victimFile: victim,
    candidatePredecessors: prefix,
    controlFile: control,
  } = input;
  const hypotheses: Hypothesis[] = [
    { id: 'H1', kind: 'REGRESSION', claim: 'Fails consistently alone', status: 'PROPOSED' },
    {
      id: 'H2',
      kind: 'ORDER_DEPENDENCY',
      claim: 'Fails only after a predecessor subset',
      status: 'PROPOSED',
    },
    { id: 'H3', kind: 'INTRINSIC_FLAKE', claim: 'Mixed results in isolation', status: 'PROPOSED' },
  ];
  const history: Observation[] = [];
  const probe = measure(input, history);
  function finish(
    verdict: Diagnosis['verdict'],
    reason: string,
    winner?: Hypothesis['kind'],
    files: string[] = [],
  ) {
    for (const h of hypotheses) {
      if (winner) h.status = h.kind === winner ? 'CONFIRMED' : 'FALSIFIED';
      else if (h.status === 'PROPOSED') h.status = 'ABSTAINED';
    }
    const diagnosis = DiagnosisSchema.parse({
      incidentId: incident.id,
      verdict,
      polluterFiles: files,
      falsifiedHypotheses: hypotheses.filter((h) => h.status === 'FALSIFIED'),
      repairEligible: verdict === 'CONFIRMED_POLLUTER',
      evidenceSummary: reason,
    });
    return { diagnosis, history, hypotheses };
  }
  try {
    const trials = checkBudget(input);
    async function passes(type: ProbeResult['probeType'], sequence: string[]) {
      let count = 0;
      for (let i = 0; i < trials; i++) count += Number(await probe(type, sequence));
      if (type !== 'ISO' && count > 0 && count < trials)
        throw new Uncertain('Mixed results for ' + type);
      return count;
    }
    const isolated = await passes('ISO', [victim]);
    if (!isolated) return finish('STANDALONE_FAILURE', 'Failed every isolated trial', 'REGRESSION');
    if (isolated < trials)
      return finish('INTRINSIC_FLAKE', 'Mixed isolated trials', 'INTRINSIC_FLAKE');
    const room = () => input.budget.maxProbes - history.length;
    // Reuse only completed elimination trials inside this incident. The final
    // forward, reversed and negative-control sequences always run afresh.
    const eliminated = new Set<string>();
    const reproduces = async (part: string[]) => {
      const key = JSON.stringify(part);
      if (eliminated.has(key)) return false;
      const failed = !(await passes('DDMIN', [...part, victim]));
      if (!failed) eliminated.add(key);
      return failed;
    };
    if (await passes('ORD', [...prefix, victim])) {
      // Leave-one-out checks can reveal a masking test, but cannot establish
      // the original incident. Do not authorize repair from this signal.
      for (const file of prefix) {
        if (prefix.length < 2 || room() < trials) break;
        if (await reproduces(prefix.filter((item) => item !== file)))
          return finish(
            'INCONCLUSIVE',
            'Possible masking by ' + file + ': failure only after removal',
          );
      }
      return finish('INCONCLUSIVE', 'Full prefix did not reproduce failure');
    }
    // AI can suggest a shortcut but cannot remove candidates from the baseline.
    const preferred = prefix.filter((file) => input.preferredPredecessors?.includes(file));
    // Allow up to two probes per binary split for a single writer, plus
    // fresh forward, reverse and control groups. Interactions may cost more.
    const reserve = 3 + 2 * Math.ceil(Math.log2(prefix.length));
    const spare = () => room() >= (reserve + 1) * trials;
    const priority = new Set<string>();
    if (spare() && preferred.length < prefix.length) preferred.forEach((f) => priority.add(f));
    let search = prefix;
    if (preferred.length && preferred.length < prefix.length && spare()) {
      if (await reproduces(preferred)) search = preferred;
      else if (input.reviseSelection && spare()) {
        const next = await input.reviseSelection([...preferred]);
        const ordered = prefix.filter((f) => next.includes(f));
        if (
          ordered.length &&
          ordered.length < prefix.length &&
          JSON.stringify(ordered) === JSON.stringify(next) &&
          JSON.stringify(next) !== JSON.stringify(preferred) &&
          (await reproduces(ordered))
        )
          search = ordered;
      }
    }
    const minimal = await minimize(
      search,
      async (part) => {
        if (!eliminated.has(JSON.stringify(part)) && room() < 4 * trials && priority.size)
          throw new Uncertain('Probe budget exhausted before final controls');
        return reproduces(part);
      },
      priority,
    );
    if (minimal.includes(control)) throw new Uncertain('Control overlaps polluters');
    if (await passes('ORD', [...minimal, victim]))
      throw new Uncertain('Forward failure disappeared');
    if (!(await passes('REV', [victim, ...minimal]))) throw new Uncertain('Reverse control failed');
    if (!(await passes('CTRL', [control, victim]))) throw new Uncertain('Negative control failed');
    // Search for a disjoint alternative without promising exhaustive discovery.
    let extra = '';
    const rest = prefix.filter((file) => !minimal.includes(file) && file !== control);
    if (rest.length && room() >= trials && (await reproduces(rest))) {
      extra = '; disjoint failing sequence: ' + JSON.stringify(rest);
    }
    return finish(
      'CONFIRMED_POLLUTER',
      'ISO, REV and CTRL passed and minimal ORD failed in all ' + trials + ' trials each' + extra,
      'ORDER_DEPENDENCY',
      minimal,
    );
  } catch (error) {
    if (!(error instanceof Uncertain)) throw error;
    return finish('INCONCLUSIVE', error.message);
  }
}
