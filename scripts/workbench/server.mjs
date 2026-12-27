import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { runIncidentWorkflow, resumeIncidentWorkflow } from '../../src/omega/workflow.ts';
import { runProbe } from '../../src/kernel/test-runner.ts';

import { inspectSources } from '../../src/analysis/static-context.ts';
const host = '127.0.0.1:4178';
const files = [
  '01-health',
  '03-flag-enable',
  '02-cache-polluter',
  '04-rate-override',
  '05-checkout',
  '06-invoice',
  '07-standalone-broken',
].map((n) => 'fixtures/order-bug-demo/' + n + '.test.mjs');
const [controlFile, neutral, cache, rate, ...victims] = files;
const candidates = [neutral, cache, rate];
const revision = () =>
  createHash('sha256')
    .update(
      JSON.stringify(
        [...files, 'fixtures/order-bug-demo/shared-state.mjs'].map((f) => [
          f,
          readFileSync(f, 'utf8'),
        ]),
      ),
    )
    .digest('hex');
function scripted(hint) {
  return {
    id: 'workbench',
    supports: ['text'],
    async generate({ agent }) {
      const role = agent.id.split('.').at(-1);
      const data = role.endsWith('triage')
        ? {
            analysis: 'Scripted comparison on the supplied fixture.',
            priority: 'MEDIUM',
            selectedPredecessors: hint,
            hypotheses: ['REGRESSION', 'ORDER_DEPENDENCY'].map((kind) => ({
              kind,
              id: kind,
              status: 'PROPOSED',
              claim: kind,
            })),
            rationale: 'Controlled selection for comparison',
          }
        : role.endsWith('investigator')
          ? {
              requestRepair: false,
              repairGuidance: 'Read only',
              rootCauseExplanation: 'Inspect the measured contrasts.',
            }
          : {
              recommendedStatus: 'ABSTAINED',
              additionalConcerns: [],
              morningHeadline: 'Read-only investigation',
              nextHumanAction: 'Inspect the order and controls.',
            };
      return { content: JSON.stringify(data) };
    },
  };
}
const choices = new Map();
async function investigate(index, mode, pause, send) {
  const root = mkdtempSync(join(tmpdir(), 'fs-workbench-'));
  try {
    const victimFile = victims[index],
      sha = revision();
    const started = performance.now();
    const context = inspectSources('.', victimFile, candidates, [
      'fixtures/order-bug-demo/shared-state.mjs',
    ]);
    const key = JSON.stringify([
      sha,
      victimFile,
      candidates,
      process.env.FALSIFYSHIFT_MODEL ?? process.env.OMEGA_MODEL ?? 'qwen3-4b',
    ]);
    const cached = mode === 'cached' ? choices.get(key) : undefined;
    if (mode === 'cached' && !cached) throw Error('no cache');
    const hint =
      cached ??
      (mode === 'wrong'
        ? [index === 1 ? cache : neutral]
        : mode === 'guided'
          ? index === 1
            ? [neutral, rate]
            : [cache]
          : candidates);
    const live = mode === 'live' || mode === 'hybrid';
    const stable = () => {
      if (sha !== revision()) throw Error('fixture changed');
    };
    const probes = [];
    const options = {
      runId: 'inspection',
      storePath: join(root, 'run.sqlite'),
      incident: {
        id: 'inspection',
        testId: victimFile,
        source: 'sweep',
        repoPath: '.',
        commitSha: sha,
        rawLogSnippet: 'Investigate a suspected order dependency',
        failureFingerprint: 'fixture',
      },
      victimFile,
      controlFile,
      candidatePredecessors: candidates,
      budget: { maxProbes: 52, trialsPerCondition: 2 },
      model: {
        provider: live ? undefined : scripted(hint),
        baseUrl: 'http://127.0.0.1:8080/v1',
        apiKey: 'local-placeholder',
        timeoutMs: 15000,
      },
      sourceContext: ['static', 'hybrid'].includes(mode) ? context : undefined,
      adaptiveTriage: live,
      allowModelFallback: live,
      beforeStage: stable,
      runner: async (request) => {
        stable();
        const p = await runProbe(request);
        stable();
        const { probeType, sequence, victimStatus, durationMs, stdoutHash, failureFingerprint } = p;
        const row = {
          probeType,
          sequence,
          victimStatus,
          durationMs,
          stdoutHash,
          failureFingerprint,
        };
        probes.push(row);
        send({ probe: row });
        return p;
      },
    };
    let interrupted = false;
    let result;
    try {
      result = await runIncidentWorkflow({
        ...options,
        onStageCommitted: (stage) => {
          send({ stage });
          if (stage === 'investigate' && pause) {
            interrupted = true;
            throw Error('checkpoint drill');
          }
        },
      });
    } catch (e) {
      if (!interrupted) throw e;
      send({ stage: 'reopening SQLite checkpoint' });
      result = await resumeIncidentWorkflow(options.runId, {
        ...options,
        onStageCommitted: (stage) => send({ stage }),
      });
    }
    stable();
    if (mode === 'live' && !result.fallbackStage)
      choices.set(key, result.triage.selectedPredecessors);
    if (choices.size > 12) choices.delete(choices.keys().next().value);
    const {
      triage,
      revisedTriage,
      diagnosis,
      recovery,
      runLogEntries,
      fallbackStage,
      verificationVerdict,
    } = result;
    send({
      report: {
        mode,
        victimFile,
        fixtureDigest: sha,
        elapsedMs: Math.round(performance.now() - started),
        staticMatches: context.matches,
        sourceMode: live ? 'local provider with fallback' : 'scripted roles',
        candidates,
        triage,
        revisedTriage,
        diagnosis,
        recovery,
        runLogEntries,
        fallbackStage,
        verificationVerdict,
        probes,
      },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
let busy = false;
createServer(async (req, res) => {
  const fail = (code) => {
    res.writeHead(code);
    res.end();
  };
  if (req.headers.host !== host) return fail(403);
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  );
  res.setHeader('Cache-Control', 'no-store');
  const assets = new Map([
    ['/', ['index.html', 'text/html']],
    ['/repair.json', ['../../evidence/forgehacks/current/repair.json', 'application/json']],
    ['/architecture.svg', ['../../docs/assets/falsifyshift-architecture.svg', 'image/svg+xml']],
    ['/checkout.json', ['../../evidence/forgehacks/checkout.json', 'application/json']],
    ...['blind', 'semantic', 'semantic-strong', 'repair-freeform', 'validation'].map((name) => [
      '/' + name + '.json',
      ['../../evidence/forgehacks/current/' + name + '.json', 'application/json'],
    ]),
    ['/app.js', ['app.js', 'text/javascript']],
    ['/style.css', ['style.css', 'text/css']],
  ]);
  if (req.method === 'GET' && assets.has(req.url)) {
    const [file, mime] = assets.get(req.url);
    res.setHeader('Content-Type', mime + '; charset=utf-8');
    return res.end(readFileSync(new URL(file, import.meta.url)));
  }
  const match =
    /^\/run\/([012])\/(baseline|guided|wrong|live|cached|static|hybrid)\/(yes|no)$/.exec(req.url);
  if (
    !match ||
    req.method !== 'POST' ||
    req.headers.origin !== 'http://' + host ||
    req.headers['x-falsifyshift'] !== 'inspect'
  )
    return fail(403);
  if (busy) return fail(409);
  busy = true;
  res.setHeader('Content-Type', 'application/x-ndjson');
  const send = (row) => res.write(JSON.stringify(row) + '\n');
  try {
    await investigate(+match[1], match[2], match[3] === 'yes', send);
  } catch {
    send({
      error:
        match[2] === 'cached'
          ? 'Run a successful local model investigation for this case first.'
          : 'Investigation stopped. Check the fixture and local setup.',
    });
  } finally {
    busy = false;
    res.end();
  }
}).listen(4178, '127.0.0.1', () => console.log('http://' + host));
