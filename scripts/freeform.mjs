import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { pricingFixture } from '../tests/pricing-fixture.ts';
import { runFreeform, FreeformPatchSchema } from '../src/adapters/freeform-repair.ts';
import { createOmegaProvider } from '../src/omega/provider.ts';
import { loadModel } from './gguf.mjs';
const remote = process.argv[2] === '--endpoint' ? createOmegaProvider() : null;
const local = remote ? null : await loadModel(...process.argv.slice(2));
const model = remote?.model ?? process.argv[4] ?? local.sha256;
const schema = {
  type: 'object',
  properties: Object.fromEntries(
    Object.keys(FreeformPatchSchema.shape).map((key) => [key, { type: 'string' }]),
  ),
};
async function generate(prompt) {
  if (local) return local.ask(prompt, schema, 384);
  const reply = await remote.provider.generate({
    agent: { id: 'repair', name: 'repair', model: remote.model },
    messages: [{ role: 'user', content: prompt }],
    tools: [],
    modalities: ['text'],
  });
  try {
    return JSON.parse(reply.content.replace(/^\s*```(?:json)?|\s*```\s*$/g, ''));
  } catch {
    return null;
  }
}
const fixture = await pricingFixture();
try {
  const run = await runFreeform({ ...fixture.input, model, generate });
  const tamper = await runFreeform({
    ...fixture.input,
    model: 'adversarial fixture',
    generate: async () => ({
      rootCauseAnalysis: 'Weaken the price assertion',
      suspectedSharedResource: 'quote',
      targetFile: fixture.input.victimFile,
      searchBlock: '100',
      replaceBlock: '70',
    }),
  });
  const report = {
    ...run,
    sha256: local?.sha256,
    node: process.version,
    diagnosis: fixture.input.diagnosis,
    diagnosticProbes: fixture.probes,
    failure: fixture.input.failure,
    tamper: tamper.attempts[0],
  };
  const driver = fileURLToPath(new URL('../src/kernel/ordered.ts', import.meta.url));
  console.log(JSON.stringify(report, null, 2).replaceAll(driver, '<runner>/ordered.ts'));
  assert.equal(report.tamper.status, 'REJECTED_ORACLE_VIOLATION');
  assert.equal(run.attempts.at(-1).status, 'APPROVED_FOR_HUMAN_REVIEW');
} finally {
  fixture.close();
  await local?.close();
}
