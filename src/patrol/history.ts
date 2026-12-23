import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { digest } from './incident.js';
import type { Incident } from '../types/contracts.js';

export function occurrenceKey(
  run: string,
  target: string,
  sha: string,
  file: string,
  fingerprint: string,
) {
  return digest(run, target, sha, file, fingerprint);
}
export class History {
  private completed = new Set<string>();
  private retries = new Map<string, number>();
  private risks = new Map<string, number>();
  constructor(private path: string) {
    if (existsSync(path))
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        if (!line) continue;
        const row = JSON.parse(line);
        if (typeof row.risk === 'string') this.bump(row.risk);
      }
  }
  private bump(key: string) {
    this.risks.set(key, (this.risks.get(key) ?? 0) + 1);
  }
  prioritize(target: string, files: string[]) {
    const score = (f: string) => this.risks.get(digest(target, f)) ?? 0;
    return [...files].sort((a, b) => score(a) - score(b));
  }
  attempt(key: string) {
    if (this.completed.has(key)) return;
    const attempts = this.retries.get(key) ?? 0;
    return { id: attempts ? digest(key, String(attempts)) : key, attempts };
  }
  observe(target: string, incident: Incident, verdict: string) {
    const risk = digest(target, incident.testId);
    appendFileSync(
      this.path,
      JSON.stringify({ utc: new Date().toISOString(), risk, id: incident.id, verdict }) + '\n',
      { mode: 0o600 },
    );
    this.bump(risk);
  }
  finish(key: string, verdict: string) {
    const n = this.retries.get(key) ?? 0;
    if (verdict === 'INCONCLUSIVE' && n < 3) this.retries.set(key, n + 1);
    else this.completed.add(key);
  }
}
