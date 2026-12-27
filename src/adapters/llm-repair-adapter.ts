import { readFileSync, realpathSync, lstatSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { confined } from '../kernel/test-runner.js';
import type { RepairRequest, TirionAdapter } from './tirion-adapter.js';
import { redactSecrets } from './sonar-client.js';

const edit = z.strictObject({ file: z.string(), expression: z.string().max(256) });
type Generator = (prompt: string) => Promise<unknown>;
// Restricted patch language for a trusted cache-key site. The model supplies
// the expression, never a shell command, path outside scope or arbitrary JS.
export function keyRepair(
  file: string,
  generate: Generator,
): Pick<TirionAdapter, 'requestBoundedRepair'> {
  return {
    async requestBoundedRepair(req: RepairRequest) {
      const reject = { status: 'POLICY_VIOLATION' as const, retryable: false };
      const { worktreePath: root } = req;
      if (
        !/^src\/(?:[\w-]+\/)*[\w-]+\.[cm]?js$/.test(file) ||
        req.protectedTestFiles.includes(file) ||
        !req.allowedWritePrefixes.some((p) => file.startsWith(p.replace(/\/$/, '') + '/'))
      )
        return reject;
      const path = confined(root, file);
      if (path !== resolve(realpathSync(root), file) || lstatSync(path).nlink !== 1) return reject;
      const source = readFileSync(path, 'utf8');
      const matches = [...source.matchAll(/^[ \t]*const key = (\w+);$/gm)];
      if (matches.length !== 1) return reject;
      const tests = req.protectedTestFiles.map((name) =>
        readFileSync(confined(root, name), 'utf8'),
      );
      const prompt = redactSecrets(
        [
          req.prompt,
          file,
          source,
          ...tests,
          'Repair the cache key. Return only the expression on the right side of const key. Use JSON.stringify with an array of the necessary parameter identifiers. Exclude values that are not part of lookup identity.',
        ].join('\n'),
        [],
      );
      const parsed = edit.safeParse(await generate(prompt));
      if (!parsed.success || parsed.data.file !== file) return reject;
      const expr = parsed.data.expression.trim();
      if (!/^JSON\.stringify\(\[\s*\w+(?:\s*,\s*\w+)*\s*\]\)$/.test(expr)) return reject;
      const parameters =
        source
          .match(/function\s+\w+\(([^()]*)\)\s*\{[^{}]*const key = /)?.[1]
          .split(',')
          .map((x) => x.trim()) ?? [];
      if (
        expr
          .slice(expr.indexOf('[') + 1, expr.indexOf(']'))
          .split(',')
          .some((x) => !parameters.includes(x.trim()))
      )
        return reject;
      // Revalidate after asynchronous inference before touching the checkout.
      if (
        confined(root, file) !== path ||
        lstatSync(path).nlink !== 1 ||
        readFileSync(path, 'utf8') !== source
      )
        return reject;
      writeFileSync(
        path,
        source.slice(0, matches[0].index) +
          matches[0][0].replace('= ' + matches[0][1] + ';', '= ' + expr + ';') +
          source.slice(matches[0].index! + matches[0][0].length),
      );
      return {
        status: 'SUCCESS',
        retryable: false,
        outcome: 'success',
        final_text: 'Generated cache key',
      };
    },
  };
}
