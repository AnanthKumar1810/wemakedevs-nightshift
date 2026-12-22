import { classify } from './verdict.js';

export function investigate(
  target: string, predecessor: string, order: string,
  trial: (sequence: string[]) => Record<string, string>, repeats = 2
) {
  if (!Number.isInteger(repeats) || repeats < 2 || repeats > 5 || !['forward-first', 'reverse-first'].includes(order)) {
    throw new Error('Expected 2–5 repeats and a valid experiment order');
  }
  if (!target.trim() || !predecessor.trim() || target === predecessor) {
    throw new Error('Expected distinct, nonempty test IDs');
  }

  const run = (sequence: string[]) => Array.from({ length: repeats }, () => {
    try {
      const observed = trial([...sequence]);
      if (sequence.length > 1 && observed[predecessor] !== 'pass') return 'error';
      return observed[target] ?? 'error';
    } catch {
      return 'error';
    }
  });
  const alone = run([target]);
  const forward = [predecessor, target];
  const reverse = [target, predecessor];
  const [after, reversed] = order === 'forward-first'
    ? [run(forward), run(reverse)]
    : [run(reverse), run(forward)].reverse();
  return { target, predecessor, alone, after, reversed, verdict: classify(alone, after, reversed) };
}
