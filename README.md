# Nightshift CI · WeMakeDevs Night Shift

Which earlier test changes the outcome of a failing test? This project investigates that question by comparing the same target alone, after a suspected predecessor, and before that predecessor.

**Development checkpoint.** The decision function is testable now. The local Omega starter still uses echo and contains placeholder tools. The test suite measures classification behavior. No six-hour result or SonarQube quality gate is claimed.

## Try the evidence checks

Use Node.js 24 and npm from the project root.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
```

The cases in [evidence.test.ts](src/evidence.test.ts) exercise [verdict.ts](src/verdict.ts). Every group needs at least two observations of the target. Skips, errors and missing evidence block a positive finding.

| Test rows | Input or reason | Expected observation |
| --- | --- | --- |
| V01 | Pass alone, fail after, pass before | Order-sensitive under the measured conditions |
| V02–V04 | All failures, all passes, other pattern | Persistent, unreproduced, inconclusive |
| V05 | Both success and failure under identical conditions | Mixed |
| V06–V10 | Skip, error, short group, unknown result, mixed with error | Insufficient evidence |
| V11–V12 | Failure in both pair orders, empty experiment | Inconclusive, insufficient |

A positive result describes a pattern. Establishing the mechanism still requires inspecting the state the two tests share. Each trial needs a clean process. Within a pair the tests must share state and the predecessor must pass.

## Build record

Fresh project for [WeMakeDevs Night Shift](https://www.wemakedevs.org/hackathons/nightshift). No previous entry was imported. Tirion with a local Qwen3 4B Instruct model drafted the classifier. Codex handled setup, review, a correction to skip and error handling, verification and documentation. The development prompt is in [docs](docs/tirion-verdict.txt). Omega CLI 1.9.0 created the development scaffold. The generated release guard intentionally blocks production packaging until placeholder tools have been replaced.

Next milestones are a model-backed Omega handoff, controlled trial execution, durable recovery, an analyzed revision in SonarQube Cloud and a morning report from a real unattended shift. The crew has no permission to merge or execute third-party code.
