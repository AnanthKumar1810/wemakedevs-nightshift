import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { SerialQueue, createOmegaProvider } from '../../src/omega/provider.js';
import { triageAgent } from '../../src/omega/agents.js';
import type { ModelRequest } from '@future-agi/omega-core';
const request: ModelRequest = {
  agent: triageAgent,
  messages: [{ role: 'user', content: 'hello' }],
  tools: [],
  modalities: ['text'],
};
test('Q01 defaults, env overrides and local Chat Completions transport', async (t) => {
  const defaults = createOmegaProvider({ env: {} });
  assert.equal(defaults.baseUrl, 'http://127.0.0.1:8080/v1');
  assert.equal(defaults.model, 'qwen3-4b');
  assert.equal(defaults.timeoutMs, 60000);
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer mock-value');
    assert.equal(JSON.parse(body).model, 'fixture');
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'response' }, finish_reason: 'stop' }],
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const env = {
    OMEGA_BASE_URL: 'http://127.0.0.1:' + address.port + '/v1',
    OMEGA_MODEL: 'fixture',
    OMEGA_API_KEY: 'mock-value',
  };
  const config = createOmegaProvider({ env });
  assert.equal((await config.providers.get(triageAgent.model).generate(request)).content, 'response');
  assert.equal(createOmegaProvider({ env, model: 'override' }).model, 'override');
  assert.ok(createOmegaProvider({ env: {}, baseUrl: 'https://example.org/v1' }));
});
test('Q02 disallow remote HTTP, URL credentials, controls, and invalid limits', () => {
  for (const baseUrl of [
    'no',
    'http://localhost.invalid',
    'file:///tmp/x',
    'http://localhost/\n',
    'https://user:pass@example.org',
    'https://example.org/?key=x',
  ])
    assert.throws(() => createOmegaProvider({ baseUrl }));
  assert.throws(() => createOmegaProvider({ timeoutMs: 0 }));
  assert.throws(() => createOmegaProvider({ apiKey: 'example', baseUrl: 'https://example.org' }));
});
test('Q03 FIFO survives rejection with at most one active job', async () => {
  const queue = new SerialQueue();
  let active = 0,
    max = 0;
  const order: number[] = [];
  const results = await Promise.allSettled(
    [30, 15, 1].map((ms) =>
      queue.run(async () => {
        max = Math.max(max, ++active);
        await delay(ms);
        order.push(ms);
        active--;
        if (ms === 15) throw Error('expected');
      }),
    ),
  );
  assert.equal(results[1].status, 'rejected');
  assert.equal(max, 1);
  assert.deepEqual(order, [30, 15, 1]);
});
test('Q04 provider errors and incomplete answers fail closed without credentials', async () => {
  const secret = 'mock-only-value';
  const { provider } = createOmegaProvider({
    apiKey: secret,
    provider: {
      id: 'test',
      supports: ['text'],
      async generate() {
        throw Error(secret);
      },
    },
  });
  await assert.rejects(provider.generate(request), (e) => !String(e).includes(secret));
  const bad = createOmegaProvider({
    provider: {
      id: 'test',
      supports: ['text'],
      async generate() {
        return { content: [] };
      },
    },
  });
  await assert.rejects(bad.provider.generate(request), /failed/);
});
test('Q05 separate agents share the same GPU queue', async () => {
  let active = 0;
  const calls: number[] = [];
  function make(n: number) {
    return createOmegaProvider({
      provider: {
        id: 'fixture',
        supports: ['text'],
        async generate() {
          assert.equal(++active, 1);
          await delay(5);
          calls.push(n);
          active--;
          return { content: 'ok' };
        },
      },
    }).provider;
  }
  await Promise.all([1, 2, 3].map((n) => make(n).generate(request)));
  assert.deepEqual(calls, [1, 2, 3]);
});
