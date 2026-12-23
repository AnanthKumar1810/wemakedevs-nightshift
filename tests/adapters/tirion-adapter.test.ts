import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TirionAdapter } from '../../src/adapters/tirion-adapter.js';

const token = 'test-only-37943';
const req = {
  worktreePath: process.cwd(),
  prompt: 'Repair $(exit 42) literally',
  allowedWritePrefixes: ['src'],
  protectedTestFiles: ['test.mjs'],
};
function cli(t: TestContext, body: string, timeoutMs?: number) {
  const dir = mkdtempSync(join(tmpdir(), 'fs-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const binaryPath = join(dir, 'mock.cjs');
  writeFileSync(binaryPath, '#!/usr/bin/env node\n' + body, { mode: 0o700 });
  return new TirionAdapter({ binaryPath, timeoutMs });
}
test('T01 real argv, ephemeral credentials and redacted output', async (t) => {
  const adapter = cli(
    t,
    `
 const env=process.env; const token=env.TIRION_VORTEX_TOKEN;
 console.error(token);
 console.log(JSON.stringify({outcome:'success',final_text:token,session_id:'one',usage:{argv:process.argv.slice(2),echo:token,values:[env.TIRION_VORTEX_PROJECT,env.TIRION_VORTEX_CLOUD,env.TIRION_VORTEX_ORGANIZATION,env.TIRION_VORTEX_SERVER_URL]}}));
 `,
  );
  const r = await adapter.requestBoundedRepair({
    ...req,
    vortexEnv: {
      token,
      cloud: 'eu',
      organization: 'org',
      projectKey: 'key',
      serverUrl: 'https://sonarcloud.io',
    },
  });
  assert.equal(r.status, 'SUCCESS');
  assert.deepEqual(r.usage, {
    argv: [
      '--prompt',
      req.prompt,
      '--cd',
      process.cwd(),
      '--timeout',
      '180',
      '--prompt-permission-mode',
      'fail-on-ask',
      '--format',
      'result-json',
    ],
    echo: '[redacted]',
    values: ['key', 'eu', 'org', 'https://sonarcloud.io'],
  });
  assert.ok(!JSON.stringify(r).includes(token));
  assert.equal(r.session_id, 'one');
});
test('T02 maps exit codes, invalid output and provider failures', async (t) => {
  for (const code of [1, 2, 3, 75, 130, 143]) {
    const r = await cli(t, 'process.exit(' + code + ')').requestBoundedRepair(req);
    assert.equal(r.status, code >= 130 ? 'TIMEOUT' : 'UNAVAILABLE');
    assert.equal(r.retryable, code === 75);
  }
  for (const body of [
    'console.error("permission_fail")',
    'console.log(JSON.stringify({outcome:"permission_fail"}))',
  ]) {
    assert.equal(
      (await cli(t, body + ';process.exitCode=1').requestBoundedRepair(req)).status,
      'POLICY_VIOLATION',
    );
  }
  for (const body of [
    'console.log("bad")',
    'console.log("a".repeat(600000))',
    'console.log(JSON.stringify({outcome:"failed",final_text:"no"}))',
  ]) {
    assert.equal((await cli(t, body).requestBoundedRepair(req)).status, 'UNAVAILABLE');
  }
});
test('T03 missing CLI, invalid request and hard timeout', async (t) => {
  const absent = new TirionAdapter({ binaryPath: '/missing-tirion' });
  assert.equal((await absent.requestBoundedRepair(req)).status, 'UNAVAILABLE');
  assert.equal(
    (await absent.requestBoundedRepair({ ...req, worktreePath: '/bad-dir-fs' })).status,
    'UNAVAILABLE',
  );
  for (const overrides of [
    { timeoutSec: 601 },
    { prompt: '@secret' },
    { prompt: token, vortexEnv: { token } },
  ]) {
    assert.equal(
      (await absent.requestBoundedRepair({ ...req, ...overrides })).status,
      'POLICY_VIOLATION',
    );
  }
  assert.throws(() => new TirionAdapter({ timeoutMs: 0 }));
  const hung = cli(t, "process.on('SIGTERM',()=>{});setInterval(()=>{},500)", 300);
  assert.equal((await hung.requestBoundedRepair(req)).status, 'TIMEOUT');
});
test('T04 status and CI subcommand envelopes, disabled and offline', async (t) => {
  const tool = cli(
    t,
    `const cmd=process.argv.slice(2).join(' ');
 const data=cmd==='vortex status --json'?{phase:'ready'}:cmd==='ci failures --json'?{failures:[{id:5}]}:{};
 console.log(JSON.stringify({data}));`,
  );
  assert.equal((await tool.checkVortexStatus('.')).ready, true);
  assert.deepEqual(await tool.readCiFailures('.'), { available: true, failures: [{ id: 5 }] });
  const disabled = cli(t, 'console.log(JSON.stringify({data:{phase:"disabled"}}));process.exitCode=1');
  assert.deepEqual(await disabled.checkVortexStatus('.'), {
    available: true,
    ready: false,
    statusText: 'disabled',
  });
  assert.equal((await disabled.readCiFailures('.')).available, false);
  assert.equal((await cli(t, '').checkVortexStatus('.')).available, false);
});

test('T05 JSON escaping cannot conceal a token from redaction', async (t) => {
  const adapter = cli(
    t,
    "console.log(JSON.stringify({outcome:'success',final_text:process.env.TIRION_VORTEX_TOKEN}))",
  );
  const reply = await adapter.requestBoundedRepair({ ...req, vortexEnv: { token: 'secret"test' } });
  assert.equal(reply.status, 'SUCCESS');
  assert.equal(reply.final_text, '[redacted]');
});

test('T06 installed CLI aggregate uses nested outcome.status', async (t) => {
  const adapter = cli(
    t,
    `console.log(JSON.stringify({outcome:{status:'completed'},session_id:'session',final_text:'READY',exit_code:0}))`,
  );
  const result = await adapter.requestBoundedRepair(req);
  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.outcome, 'completed');
  assert.equal(result.final_text, 'READY');
});
