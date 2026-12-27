// Conservative lexical hints for trusted JS fixtures. No imports are executed.
// Unresolved aliases and computed keys stay available to the experiment planner.
import { readFileSync, statSync } from 'node:fs';
import { confined } from '../kernel/test-runner.js';
import { redactSecrets } from '../adapters/sonar-client.js';
export interface SourceContext {
  sources: Record<string, string>;
  matches: { file: string; resources: string[] }[];
  selected: string[];
}
function writes(code: string, reads: Set<string>) {
  const keys = new Set<string>();
  for (const match of code.matchAll(
    /\b((?:globalThis|process\.env|[A-Za-z_$][\w$]*)(?:\.[\w$]+)+)\s*=(?!=|>)/g,
  ))
    keys.add(match[1]);
  for (const match of code.matchAll(/\b([\w$]+(?:\.[\w$]+)*)\.(?:set|add|delete|clear)\s*\(/g))
    if (['get', 'has', 'size', 'values', 'entries'].some((op) => reads.has(match[1] + '.' + op)))
      keys.add(match[1]);
  return [...keys];
}
export function analyzeSources(
  sources: Record<string, string>,
  victim: string,
  candidates: string[],
): SourceContext {
  let reads = sources[victim];
  // Expand named helper bodies one hop only. Never infer ownership of an
  // unrelated module or treat the result as a proof of shared identity.
  for (const [name, text] of Object.entries(sources)) {
    if (name === victim || candidates.includes(name)) continue;
    for (const m of text.matchAll(/\bfunction\s+([\w$]+)\s*\([^)]*\)\s*\{([^{}]*)\}/g))
      if (sources[victim].includes(m[1] + '(')) reads += '\n' + m[2];
  }
  const tokens = new Set(reads.match(/[\w$]+(?:\.[\w$]+)*/g) ?? []);
  const matches = candidates.map((file) => ({
    file,
    resources: writes(sources[file], tokens).filter(
      (key) => tokens.has(key) || [...tokens].some((t) => t.startsWith(key + '.')),
    ),
  }));
  return {
    sources,
    matches,
    selected: matches.filter((m) => m.resources.length).map((m) => m.file),
  };
}
export function inspectSources(
  root: string,
  victim: string,
  candidates: string[],
  helpers: string[] = [],
) {
  const files = [...new Set([victim, ...candidates, ...helpers])];
  let remaining = 32768;
  const sources = Object.fromEntries(
    files.map((f) => {
      if (!/\.[cm]?[jt]s$/.test(f)) throw Error('Unsupported context file');
      const path = confined(root, f);
      remaining -= statSync(path).size;
      if (remaining < 0) throw Error('Context exceeds local limit');
      return [f, redactSecrets(readFileSync(path, 'utf8'), [])];
    }),
  );
  return analyzeSources(sources, victim, candidates);
}
