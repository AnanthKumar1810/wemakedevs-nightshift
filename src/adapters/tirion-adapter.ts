import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { z } from 'zod';
import { redactSecrets } from './sonar-client.js';

export interface RepairRequest {
  worktreePath: string;
  prompt: string;
  allowedWritePrefixes: string[];
  protectedTestFiles: string[];
  timeoutSec?: number;
  vortexEnv?: {
    token?: string;
    cloud?: 'eu' | 'us';
    organization?: string;
    projectKey?: string;
    serverUrl?: string;
  };
}
interface Options {
  binaryPath?: string;
  timeoutMs?: number;
}
const aggregate = z.object({
  final_text: z.string(),
  outcome: z.union([z.string(), z.object({ status: z.string() }).transform((value) => value.status)]),
  session_id: z.string().optional(),
  usage: z.unknown().optional(),
  vortex_passed: z.boolean().optional(),
});
const limit = 512 * 1024;

function environment(v: RepairRequest['vortexEnv'] = {}) {
  const { PATH, HOME, USERPROFILE, SystemRoot } = process.env;
  return {
    PATH,
    TIRION_OFFLINE: process.env.TIRION_OFFLINE,
    TIRION_BUILD_PROVIDER_PROFILE: process.env.TIRION_BUILD_PROVIDER_PROFILE,
    TIRION_BUILD_BASE_MODEL: process.env.TIRION_BUILD_BASE_MODEL,
    HOME,
    USERPROFILE,
    SystemRoot,
    TIRION_VORTEX_TOKEN: v.token,
    TIRION_VORTEX_CLOUD: v.cloud,
    TIRION_VORTEX_ORGANIZATION: v.organization,
    TIRION_VORTEX_PROJECT: v.projectKey,
    TIRION_VORTEX_SERVER_URL: v.serverUrl,
  };
}
function decode(text: string, secret: string) {
  try {
    const value: unknown = JSON.parse(text);
    return JSON.parse(
      redactSecrets(JSON.stringify(value), [JSON.stringify(secret).slice(1, -1)]),
    ) as unknown;
  } catch {
    return null;
  }
}
function terminate(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(process.platform === 'win32' ? pid : -pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}
async function invoke(
  binary: string,
  cwd: string,
  args: string[],
  timeout: number,
  vortex?: RepairRequest['vortexEnv'],
) {
  const child = spawn(binary, args, {
    cwd,
    env: environment(vortex),
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let size = 0;
  function collect(chunk: Buffer, output: Buffer[]) {
    size += chunk.length;
    if (size <= limit) output.push(chunk);
  }
  child.stdout.on('data', (chunk) => collect(chunk, stdout));
  child.stderr.on('data', (chunk) => collect(chunk, stderr));
  let expired = false;
  const code = await new Promise<number>((done) => {
    const timer = setTimeout(() => {
      expired = true;
      const pid = child.pid;
      if (pid) terminate(pid, 'SIGTERM');
      setTimeout(() => {
        if (pid) terminate(pid, 'SIGKILL');
        child.stdout.destroy();
        child.stderr.destroy();
        done(143);
      }, 150);
    }, timeout);
    function finish(status: number) {
      clearTimeout(timer);
      if (!expired) done(status);
    }
    child.once('error', () => finish(2));
    child.once('close', (status, signal) => finish(status ?? (signal === 'SIGINT' ? 130 : 143)));
  });
  const token = vortex?.token ?? '';
  const body = size > limit ? '' : Buffer.concat(stdout).toString();
  return {
    code,
    data: decode(body, token),
    stderr: redactSecrets(Buffer.concat(stderr).toString(), [token]),
  };
}

function failure(status: 'TIMEOUT' | 'UNAVAILABLE' | 'POLICY_VIOLATION', retryable = false) {
  return { status, retryable };
}

export class TirionAdapter {
  private readonly binary: string;
  private readonly timeout: number;
  constructor({ binaryPath = 'tirion', timeoutMs = 615000 }: Options = {}) {
    this.binary = binaryPath;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw Error('Invalid timeout');
    this.timeout = timeoutMs;
  }
  private async inspect(cwd: string, args: string[]) {
    return invoke(this.binary, cwd, [...args, '--json'], Math.min(this.timeout, 10000));
  }
  async checkVortexStatus(cwd: string) {
    const { code, data } = await this.inspect(cwd, ['vortex', 'status']);
    const parsed = z.object({ data: z.object({ phase: z.string() }) }).safeParse(data);
    const statusText = parsed.success ? parsed.data.data.phase : 'unavailable';
    return {
      available: parsed.success && code <= 1,
      ready: code === 0 && statusText === 'ready',
      statusText,
    };
  }
  async readCiFailures(cwd: string) {
    const { code, data } = await this.inspect(cwd, ['ci', 'failures']);
    const list = z.object({ failures: z.array(z.unknown()) });
    const parsed = z
      .union([list, z.object({ data: list }).transform((value) => value.data)])
      .safeParse(data);
    if (code !== 0 || !parsed.success) return { available: false, failures: [] };
    return { available: true, failures: parsed.data.failures };
  }
  async requestBoundedRepair(request: RepairRequest) {
    const { timeoutSec = 180, prompt, vortexEnv } = request;
    if (
      !Number.isInteger(timeoutSec) ||
      timeoutSec < 1 ||
      timeoutSec > 600 ||
      /^\s*[@-]/.test(prompt) ||
      (vortexEnv?.token && prompt.includes(vortexEnv.token))
    )
      return failure('POLICY_VIOLATION');
    try {
      const cwd = realpathSync(request.worktreePath);
      const args = [
        '--prompt',
        prompt,
        '--cd',
        cwd,
        '--timeout',
        String(timeoutSec),
        '--prompt-permission-mode',
        'fail-on-ask',
        '--format',
        'result-json',
      ];
      const { code, data, stderr } = await invoke(
        this.binary,
        cwd,
        args,
        Math.min(this.timeout, (timeoutSec + 15) * 1000),
        vortexEnv,
      );
      if (code === 130 || code === 143) return failure('TIMEOUT');
      if (/permission_fail/i.test(JSON.stringify(data) + stderr)) return failure('POLICY_VIOLATION');
      const parsed = aggregate.safeParse(data);
      if (code !== 0 || !parsed.success || !['success', 'completed', 'ok'].includes(parsed.data.outcome))
        return failure('UNAVAILABLE', code === 75);
      return { status: 'SUCCESS' as const, ...parsed.data, retryable: false };
    } catch {
      return failure('UNAVAILABLE');
    }
  }
}
