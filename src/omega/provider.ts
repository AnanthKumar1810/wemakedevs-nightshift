import {
  ChatCompletionsCompatibleProvider,
  ProviderRegistry,
  type ModelProvider,
} from '@future-agi/omega-core';
import { redactSecrets } from '../adapters/sonar-client.js';

export class SerialQueue {
  private tail = Promise.resolve();
  run<T>(job: () => Promise<T>) {
    const result = this.tail.then(job);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
const gpu = new SerialQueue();
export interface ProviderOptions {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  timeoutMs?: number;
  provider?: ModelProvider;
  env?: NodeJS.ProcessEnv;
}
function endpoint(value: string) {
  if (!URL.canParse(value) || /\s|\p{Cc}|\\/u.test(value)) throw Error('Invalid Omega URL');
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(url.protocol === 'https:' || (local && url.protocol === 'http:'))
  )
    throw Error('Unsafe Omega endpoint');
  return local;
}
export function createOmegaProvider(options: ProviderOptions = {}) {
  const env = options.env ?? process.env;
  const baseUrl =
    options.baseUrl ??
    env.FALSIFYSHIFT_BASE_URL ??
    env.OMEGA_BASE_URL ??
    'http://127.0.0.1:8080/v1';
  const local = endpoint(baseUrl);
  const model = options.model ?? env.FALSIFYSHIFT_MODEL ?? env.OMEGA_MODEL ?? 'qwen3-4b';
  const timeoutMs = options.timeoutMs ?? 60000;
  const key =
    options.apiKey ?? (env.FALSIFYSHIFT_BASE_URL ? env.FALSIFYSHIFT_API_KEY : env.OMEGA_API_KEY);
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs <= 0 ||
    !model.trim() ||
    (key && (baseUrl.includes(key) || model.includes(key)))
  )
    throw Error('Invalid Omega configuration');
  const clean = (s: string) => redactSecrets(s, [key ?? '', env.OMEGA_API_KEY ?? '']);
  const id = 'falsifyshift';
  const inner =
    options.provider ??
    new ChatCompletionsCompatibleProvider({
      id,
      baseUrl,
      model,
      apiKey: key || (local ? 'local-placeholder' : undefined),
      totalTimeoutMs: timeoutMs,
    });
  const provider: ModelProvider = {
    id,
    supports: ['text'],
    generate: async (request) => {
      let expired = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          reject(Error('Omega provider deadline exceeded'));
        }, timeoutMs);
      });
      // Queue time counts. A stalled injected provider cannot block later incidents.
      try {
        const task = gpu.run(async () => {
          if (expired) throw Error('Expired request');
          try {
            const { content, decline, truncation } = await Promise.race([
              inner.generate(request),
              deadline,
            ]);
            if (typeof content !== 'string' || decline || truncation) throw Error();
            return { content: clean(content.replace(/^(?:\s*<think>[\s\S]*?<\/think>\s*)+/i, '')) };
          } catch {
            throw Error('Omega provider failed or returned incomplete text');
          }
        });
        return await Promise.race([task, deadline]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
  return {
    provider,
    providers: new ProviderRegistry().register(provider),
    model,
    baseUrl,
    timeoutMs,
    clean,
  };
}
