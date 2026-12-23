import test from 'node:test';
import assert from 'node:assert/strict';
import { SonarClient } from '../../src/adapters/sonar-client.js';
const config = { projectKey: 'org_demo', organization: 'org' };
const sha = 'abc12345'.repeat(5);
const secret = 'mock-token-5649';
const active = { tasks: [{ status: 'SUCCESS' }] };
const latest = { analyses: [{ revision: sha, key: 'id' }] };
function gate(status = 'OK', conditions = [{ status, metricKey: 'coverage', actualValue: '78' }]) {
  return { projectStatus: { status, conditions } };
}
function queue(...values: unknown[]) {
  const urls: URL[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    urls.push(url);
    assert.ok(!url.href.includes(secret));
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + secret);
    const value = values.shift();
    return value instanceof Response ? value : Response.json(value);
  };
  return { urls, client: new SonarClient({ ...config, token: secret, fetchImpl, maxRetries: 0 }) };
}
test('S01 typed open issues, encoded filters and secret scrubbing', async () => {
  const row = {
    key: 'K',
    rule: 'ts:1',
    severity: 'HIGH',
    type: 'BUG',
    component: 'org_demo:src/x.ts',
    message: secret,
    status: 'OPEN',
    line: 19,
  };
  const { urls, client } = queue({ issues: [row, { ...row, component: 'root' }] });
  const data = await client.fetchOpenIssues({ types: ['BUG', 'CODE_SMELL'], pageSize: 5 });
  assert.deepEqual(data.issues[0], { ...row, filePath: 'src/x.ts', message: '[redacted]' });
  assert.equal(data.issues[1].filePath, 'root');
  assert.deepEqual(Object.fromEntries(urls[0].searchParams), {
    componentKeys: 'org_demo',
    organization: 'org',
    branch: 'main',
    resolved: 'false',
    types: 'BUG,CODE_SMELL',
    ps: '5',
  });
});
test('S02 gate pin, safe prefix, condition details and no empty pass', async () => {
  for (const status of ['OK', 'WARN', 'ERROR', 'NONE']) {
    const { client, urls } = queue(active, latest, gate(status));
    const g = await client.fetchQualityGateStatus(sha.slice(0, 12));
    assert.equal(g.passed, status === 'OK');
    assert.equal(g.status, status);
    assert.equal(urls[2].search, '?analysisId=id');
    assert.ok('conditions' in g);
    assert.deepEqual(g.conditions, gate(status).projectStatus.conditions);
  }
  assert.equal(
    (await queue(active, latest, gate('OK', [])).client.fetchQualityGateStatus()).status,
    'NONE',
  );
  assert.equal(
    (
      await queue(
        active,
        latest,
        gate('OK', gate('ERROR').projectStatus.conditions),
      ).client.fetchQualityGateStatus()
    ).passed,
    false,
  );
});
test('S03 stale, missing, empty SHA and pending never pass', async () => {
  for (const revision of [undefined, 'abcdef1', '', sha + 'ff']) {
    const { client, urls } = queue(active, { analyses: [{ revision }] });
    assert.equal((await client.fetchQualityGateStatus(sha)).status, 'STALE_SHA_MISMATCH');
    assert.equal(urls.length, 2);
  }
  for (const status of ['PENDING', 'IN_PROGRESS']) {
    const { client, urls } = queue({ tasks: [{ status }] });
    assert.equal((await client.fetchQualityGateStatus()).status, 'SONAR_PENDING');
    assert.equal(urls.length, 1);
  }
});
test('S04 branch fallback rechecks revision and handles CE permissions', async () => {
  const bare = { analyses: [{ revision: sha }] };
  for (const again of [bare, { analyses: [] }]) {
    const { client, urls } = queue(new Response(null, { status: 403 }), bare, gate(), again);
    assert.equal((await client.fetchQualityGateStatus(sha)).passed, again === bare);
    assert.equal(urls[2].search, '?projectKey=org_demo&branch=main');
  }
  assert.equal(
    (await queue(active, new Response(null, { status: 401 })).client.fetchQualityGateStatus()).status,
    'AUTH_ERROR',
  );
});
test('S05 retries 429 and 500 only within limits and no auth header by default', async () => {
  for (const code of [401, 403, 404, 500, 429]) {
    let calls = 0;
    const client = new SonarClient({
      ...config,
      fetchImpl: async (_, init) => {
        calls++;
        assert.equal(new Headers(init?.headers).has('authorization'), false);
        if (code === 429 && calls === 2) return Response.json({ issues: [] });
        return new Response(secret, {
          status: code,
          headers: code === 429 ? { 'Retry-After': '0' } : {},
        });
      },
    });
    const output = await client.fetchOpenIssues();
    assert.equal(calls, code === 500 ? 3 : code === 429 ? 2 : 1);
    assert.equal(
      output.status,
      code === 429 ? 'OK' : [401, 403].includes(code) ? 'AUTH_ERROR' : 'SONAR_UNAVAILABLE',
    );
    assert.ok(!JSON.stringify(output).includes(secret));
  }
});
test('S06 timeout aborts and transport error never exposes token', async () => {
  let aborted = false;
  const keepAlive = setTimeout(() => {}, 2000);
  try {
    const client = new SonarClient({
      ...config,
      token: secret,
      maxRetries: 0,
      timeoutMs: 20,
      fetchImpl: async (url, init) =>
        new Promise((_, reject) => {
          assert.ok(!String(url).includes(secret));
          init?.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(Error(secret));
          });
        }),
    });
    assert.deepEqual(await client.fetchOpenIssues(), { status: 'SONAR_UNAVAILABLE', issues: [] });
    assert.ok(aborted);
  } finally {
    clearTimeout(keepAlive);
  }
});
test('S07 reject unsafe authority, keys, bounds and token reuse in URL', async () => {
  for (const options of [
    { baseUrl: 'http://example.com', allowLocalHttp: true },
    { baseUrl: 'http://localhost' },
    { projectKey: 'x\r\n' },
    { branch: '' },
    { maxRetries: 6 },
    { timeoutMs: 0 },
  ]) {
    assert.throws(() => new SonarClient({ ...config, ...options }));
  }
  const local = new SonarClient({
    ...config,
    token: secret,
    projectKey: secret,
    allowLocalHttp: true,
    baseUrl: 'http://127.0.0.1',
  });
  assert.equal((await local.fetchOpenIssues()).status, 'SONAR_UNAVAILABLE');
});

test('S08 invalid authority and encoded credentials never enter a transport', async () => {
  const token = 'bad token/%';
  assert.throws(() => new SonarClient({ ...config, baseUrl: token }), /Invalid Sonar URL/);
  let requests = 0;
  const c = new SonarClient({
    ...config,
    token,
    branch: token,
    fetchImpl: async () => {
      requests++;
      throw Error(token);
    },
  });
  assert.equal((await c.fetchOpenIssues()).status, 'SONAR_UNAVAILABLE');
  assert.equal(requests, 0);
});
