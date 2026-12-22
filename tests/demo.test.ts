import assert from 'node:assert/strict';
import test from 'node:test';
import { OmegaRuntime, type AgentSpec, type RunInput } from '@future-agi/omega-core';
import { z } from 'zod';
import { plan } from '../src/crew.js';

// Replace only the external inference boundary. The demo still runs the actual six fixture processes.
test('D01 demo passes the chosen predecessor to the investigator and runs the selected order', async t => {
  const agents: string[] = [];
  t.mock.method(OmegaRuntime.prototype, 'run', async (agent: AgentSpec, input: RunInput) => {
    agents.push(agent.id);
    if (agent.id === 'triage') return { id: 't1', content: 'seed-sale-cache' };
    assert.equal(agent.id, 'investigator');
    assert.match(String(input.input), /"test":"seed-sale-cache"/);
    return { id: 'i1', content: 'reverse-first' };
  });
  const output: string[] = [];
  t.mock.method(console, 'log', (line: string) => { output.push(line); });
  await import('../src/demo.js');
  assert.deepEqual(agents, ['triage', 'investigator']);
  assert.equal(output.length, 1);
  const report = z.object({
    kind: z.literal('fixture-smoke'),
    sequenceLog: z.array(z.object({ ids: z.array(z.string()) })).length(6),
    result: z.object({ verdict: z.literal('order-sensitive') }),
  }).parse(JSON.parse(output[0]));
  assert.deepEqual(report.sequenceLog[2].ids, ['regular-price', 'seed-sale-cache']);
  assert.deepEqual(report.sequenceLog[4].ids, ['seed-sale-cache', 'regular-price']);
});

test('D02 no candidates, invalid selections and non-text responses stop planning', async t => {
  const replies: unknown[] = [null, 'unknown-test', 'seed-sale-cache', 'unsafe-order'];
  const calls = t.mock.method(OmegaRuntime.prototype, 'run', async () => ({
    id: 'test-run', content: replies.shift(),
  }));
  const attempt = () => plan('regular-price', ['seed-sale-cache'], 'unexpected price');
  await assert.rejects(plan('regular-price', [], 'unexpected price'), /No candidates/);
  assert.equal(calls.mock.callCount(), 0);
  await assert.rejects(attempt(), /Expected a text answer/);
  await assert.rejects(attempt(), /not in candidate list/);
  await assert.rejects(attempt(), /Invalid order/);
  assert.equal(calls.mock.callCount(), 4);
});
