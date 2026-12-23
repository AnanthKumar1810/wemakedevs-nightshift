import { z } from 'zod';

export function redactSecrets(text: string, secrets: readonly string[]) {
  return secrets.filter(Boolean).reduce((value, key) => value.replaceAll(key, '[redacted]'), text);
}

interface Config {
  baseUrl?: string;
  organization: string;
  projectKey: string;
  token?: string;
  branch?: string;
  timeoutMs?: number;
  maxRetries?: number;
  allowLocalHttp?: boolean;
  fetchImpl?: typeof fetch;
}
const issue = z.object({
  key: z.string(),
  rule: z.string(),
  severity: z.string(),
  type: z.string(),
  component: z.string(),
  line: z.number().optional(),
  message: z.string(),
  status: z.string(),
});
const analysis = z.object({ key: z.string().optional(), revision: z.string().optional() });
const gate = z.object({
  status: z.enum(['OK', 'NONE', 'ERROR', 'WARN']),
  conditions: z.array(z.looseObject({ status: z.string() })).default([]),
});
type Params = Record<string, string>;
class Denied extends Error {}
function degraded(error: unknown) {
  return error instanceof Denied ? ('AUTH_ERROR' as const) : ('SONAR_UNAVAILABLE' as const);
}
export function matchesRevision(expected: string, actual: string) {
  return (
    /^[a-f0-9]{7,64}$/i.test(expected) &&
    /^[a-f0-9]{7,64}$/i.test(actual) &&
    (expected.length < 40 || expected.length === actual.length) &&
    actual.toLowerCase().startsWith(expected.toLowerCase())
  );
}
function validate(config: Config) {
  const base = config.baseUrl ?? 'https://sonarcloud.io';
  if (!URL.canParse(base)) throw Error('Invalid Sonar URL');
  const url = new URL(base);
  const local =
    config.allowLocalHttp &&
    ['localhost', '127.0.0.1'].includes(url.hostname) &&
    url.protocol === 'http:';
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash)
    throw Error('Unsafe Sonar URL');
  for (const value of [config.organization, config.projectKey, config.branch ?? 'main']) {
    if (!value.trim() || [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127))
      throw Error('Invalid Sonar key');
  }
  return url;
}

export class SonarClient {
  private readonly url: URL;
  private readonly branch: string;
  private readonly retries: number;
  private readonly timeout: number;
  constructor(private readonly config: Config) {
    this.url = validate(config);
    this.branch = config.branch ?? 'main';
    this.retries = config.maxRetries ?? 2;
    this.timeout = config.timeoutMs ?? 10000;
    if (
      !Number.isInteger(this.retries) ||
      this.retries < 0 ||
      this.retries > 5 ||
      !Number.isInteger(this.timeout) ||
      this.timeout < 1 ||
      this.timeout > 120000
    )
      throw Error('Invalid Sonar bounds');
  }

  private async attempt(url: URL) {
    const { token, fetchImpl = fetch } = this.config;
    const signal = AbortSignal.timeout(this.timeout);
    const response = await fetchImpl(url, {
      signal,
      redirect: 'error',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { code: response.status, delay: response.headers.get('retry-after') };
    }
    const raw = await response.text();
    const parsed: unknown = JSON.parse(raw);
    return {
      data: token
        ? (JSON.parse(
            redactSecrets(JSON.stringify(parsed), [JSON.stringify(token).slice(1, -1)]),
          ) as unknown)
        : parsed,
    };
  }

  private async get(path: string, params: Params): Promise<unknown> {
    const url = new URL('/api/' + path, this.url);
    url.search = new URLSearchParams(params).toString();
    const { token } = this.config;
    if (
      token &&
      (url.href.includes(token) || Object.values(params).some((value) => value.includes(token)))
    )
      throw Error('Unsafe request');
    for (let i = 0; i <= this.retries; i++) {
      const response = await this.attempt(url).catch(() => ({ code: 503, delay: null }));
      if ('data' in response) return response.data;
      if ([401, 403].includes(response.code)) throw new Denied();
      if (response.code !== 429 && response.code < 500) break;
      const delay =
        response.delay && /^\d+$/.test(response.delay)
          ? Math.min(2000, Number(response.delay) * 1000)
          : 50 * 2 ** i;
      if (i < this.retries) await new Promise((done) => setTimeout(done, delay));
    }
    throw Error('Sonar unavailable');
  }

  async fetchOpenIssues(options: { types?: string[]; pageSize?: number } = {}) {
    const { projectKey, organization } = this.config;
    const params: Params = {
      componentKeys: projectKey,
      organization,
      branch: this.branch,
      resolved: 'false',
      ps: String(options.pageSize ?? 100),
    };
    if (options.types?.length) params.types = options.types.join(',');
    try {
      const { issues } = z
        .object({ issues: z.array(issue) })
        .parse(await this.get('issues/search', params));
      return {
        status: 'OK' as const,
        issues: issues.map((row) => ({
          ...row,
          filePath: row.component.startsWith(projectKey + ':')
            ? row.component.slice(projectKey.length + 1)
            : row.component,
        })),
      };
    } catch (error) {
      return { status: degraded(error), issues: [] };
    }
  }

  private async latest() {
    const data = await this.get('project_analyses/search', {
      project: this.config.projectKey,
      branch: this.branch,
      ps: '1',
    });
    return z.object({ analyses: z.array(analysis) }).parse(data).analyses[0];
  }

  async fetchQualityGateStatus(expectedCommitSha?: string) {
    const { projectKey } = this.config;
    try {
      // CE activity can require additional permissions on public projects.
      const activity = await this.get('ce/activity', { component: projectKey, ps: '1' }).catch(
        () => null,
      );
      const ce = z.object({ tasks: z.array(z.object({ status: z.string() })) }).safeParse(activity);
      if (ce.success && ['PENDING', 'IN_PROGRESS'].includes(ce.data.tasks[0]?.status))
        return { status: 'SONAR_PENDING', passed: false };
      const current = await this.latest();
      const meta = {
        analysisId: current?.key,
        analyzedRevision: current?.revision,
        expectedRevision: expectedCommitSha,
      };
      if (
        expectedCommitSha !== undefined &&
        !matchesRevision(expectedCommitSha, current?.revision ?? '')
      )
        return { ...meta, status: 'STALE_SHA_MISMATCH', passed: false };
      const query: Params = current?.key
        ? { analysisId: current.key }
        : { projectKey, branch: this.branch };
      const raw = await this.get('qualitygates/project_status', query);
      const { projectStatus } = z.object({ projectStatus: gate }).parse(raw);
      if (!current?.key && expectedCommitSha && (await this.latest())?.revision !== current.revision)
        return { ...meta, status: 'STALE_SHA_MISMATCH', passed: false };
      const { conditions } = projectStatus;
      const status = conditions.length ? projectStatus.status : 'NONE';
      return {
        ...meta,
        status,
        conditions,
        passed: status === 'OK' && conditions.every((c) => c.status === 'OK'),
      };
    } catch (error) {
      return { status: degraded(error), passed: false };
    }
  }
}
