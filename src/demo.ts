import { plan } from './crew.js';
import { investigate } from './experiment.js';
import { trial } from './fixture.js';

const target = 'regular-price';
const candidates = ['coffee-price', 'seed-sale-cache'];
const started = new Date().toISOString();
const observation = await plan(target, candidates, 'Expected tea price 100 but got 70 from a prior cached sale.');
const sequenceLog: { ids: string[], results: Record<string,string> }[] = [];
const result = investigate(target, observation.predecessor, observation.order, (ids: string[]) => {
  const results = trial(ids);
  sequenceLog.push({ids, results});
  return results;
});
console.log(JSON.stringify({
  kind: 'fixture-smoke', started, ended: new Date().toISOString(),
  target, candidates, observation, sequenceLog, result,
  limits: ['One bundled test fixture', 'No source mutation', 'No SonarQube analysis included']
}, null, 2));
