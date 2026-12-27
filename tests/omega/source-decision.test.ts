import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgents, AgentDecisionError } from '../../src/omega/agents.js';
import { incident, victim, polluter, triage } from './fixtures/support.js';
const sources = {
  untrustedSource: {
    [victim]: 'read()',
    [polluter]: 'warm()',
    'lib.mjs': 'function warm(){globalThis.price=70} function read(){return globalThis.price}',
  },
};
const analysis = 'warm writes price and read observes it';
async function decide(data: unknown) {
  let message = '';
  const crew = createAgents({
    provider: {
      id: 'fixture',
      supports: ['text'],
      async generate(req) {
        message = String(req.messages.at(-1)?.content);
        return { content: '<think>notes</think>' + JSON.stringify(data) };
      },
    },
  });
  const decision = await crew.triage(incident, victim, ['x.test.mjs', polluter], sources);
  assert.deepEqual(JSON.parse(message).issues, sources);
  return decision;
}
test('one-hop evidence is delimited by filename and reasoning tags are stripped', async () => {
  assert.equal((await decide({ analysis, ...triage })).analysis, analysis);
});
test('source triage rejects missing, late or oversized evidence summaries', async () => {
  for (const data of [triage, { ...triage, analysis }, { analysis: 'a'.repeat(351), ...triage }])
    await assert.rejects(decide(data), AgentDecisionError);
});
