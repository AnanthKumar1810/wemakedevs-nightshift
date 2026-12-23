import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { ist } from '../../src/report/morning-report.js';
export function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'fs5-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
export function entry(seq: number, monotonicMs: number) {
  const ms = Date.UTC(2026, 11, 22, 20, 44, 5) + monotonicMs;
  return {
    runId: 'synthetic',
    agentId: 'patrol',
    seq,
    phase: 'sweep',
    action: 'execute',
    result: 'PASS',
    monotonicMs,
    utcTs: new Date(ms).toISOString(),
    istTs: ist(ms),
    durationMs: 55,
    humanIntervention: false,
  };
}
