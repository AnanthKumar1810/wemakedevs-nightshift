import test from 'node:test';
import assert from 'node:assert/strict';
import { createOmegaProvider } from '../../src/omega/provider.js';
import { triageAgent } from '../../src/omega/agents.js';
test('coding provider removes leading reasoning and preserves quoted data', async () => {
  const config = createOmegaProvider({
    env: {
      FALSIFYSHIFT_MODEL: 'coder',
      FALSIFYSHIFT_API_KEY: 'private-token',
      FALSIFYSHIFT_BASE_URL: 'http://localhost:11434/v1',
    },
    provider: {
      id: 'fake',
      supports: ['text'],
      generate: async () => ({
        content: '<think>hidden\nnotes</think>\n{"value":"<think>data</think>"}',
      }),
    },
  });
  assert.equal(config.model, 'coder');
  assert.equal(config.clean('private-token'), '[redacted]');
  assert.equal(config.baseUrl, 'http://localhost:11434/v1');
  const response = await config.provider.generate({
    agent: triageAgent,
    messages: [],
    tools: [],
    modalities: ['text'],
  });
  assert.equal(response.content, '{"value":"<think>data</think>"}');
});
