// Optional CPU-only demo. No network service, external repair or test uploads.
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runCli } from '../src/cli/nightshift.ts';
const [install, modelPath, output, pause = '0'] = process.argv.slice(2);
if (!output)
  throw new Error('Expected dependency directory, local GGUF and fresh output directory');
const loader = createRequire(join(resolve(install), 'package.json'));
const { getLlama, LlamaChatSession } = await import(
  pathToFileURL(loader.resolve('node-llama-cpp')).href
);
const llama = await getLlama({ gpu: false, build: 'never' });
const model = await llama.loadModel({ modelPath: resolve(modelPath) });
const context = await model.createContext({ contextSize: 4096, threads: 4 });
const modelProvider = {
  id: 'local-gguf',
  supports: ['text'],
  async generate({ agent, messages }) {
    const input = messages.at(-1).content;
    const schema = JSON.parse(agent.instructions.split('\n').at(-1));
    const fields = schema.properties;
    if (fields.selectedPredecessors) {
      const { candidates } = JSON.parse(input);
      // One proposed shortcut per turn. The kernel still validates the full order.
      fields.selectedPredecessors.items = { enum: candidates };
      fields.selectedPredecessors.maxItems = 1;
      fields.hypotheses.maxItems = 2;
      // Constrain category diversity, never the diagnosis or selected candidate.
      fields.hypotheses.prefixItems = ['ORDER_DEPENDENCY', 'REGRESSION'].map((kind, index) => {
        const slot = structuredClone(fields.hypotheses.items);
        slot.properties.id = { const: 'H' + (index + 1) };
        slot.properties.kind = { const: kind };
        slot.properties.status = { const: 'PROPOSED' };
        return slot;
      });
    }
    if (fields.additionalConcerns) fields.additionalConcerns.maxItems = 2;
    const grammar = await llama.createGrammarForJsonSchema(schema);
    const sequence = context.getSequence();
    try {
      const session = new LlamaChatSession({
        contextSequence: sequence,
        systemPrompt:
          agent.instructions.split('\n').slice(0, 2).join('\n') +
          '\nUse concise English. Use distinct hypothesis categories. Only report facts present in the input.',
      });
      const content = await session.prompt(input, { grammar, temperature: 0, maxTokens: 384 });
      console.log(agent.id, content);
      return { content };
    } finally {
      sequence.dispose();
    }
  },
};
try {
  process.exitCode = await runCli(
    [
      'demo:pull-the-plug',
      '--run-id',
      'local-gguf',
      '--output-dir',
      output,
      '--pause-after-investigate-ms',
      pause,
    ],
    { services: { modelProvider } },
  );
} finally {
  await context.dispose();
  await model.dispose();
  await llama.dispose();
}
