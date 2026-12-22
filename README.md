# FalsifyShift · WeMakeDevs Night Shift

Which earlier test changes the outcome of a failing test? This project investigates that question by comparing the same target alone, after a suspected predecessor, and before that predecessor.

**Development checkpoint.** The two-agent demo uses a local model and the Omega SDK. The tests check classification and execute controlled experiments against a bundled example. No six-hour result or SonarQube quality gate is claimed.

## Try the evidence checks

Use Node.js 24 and npm from the project root.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run test:coverage
```

The cases in [evidence.test.ts](tests/evidence.test.ts) exercise [verdict.ts](src/verdict.ts). Every group needs at least two observations of the target. Skips, errors and missing evidence block a positive finding.

| Test rows | Input or reason | Expected observation |
| --- | --- | --- |
| V01 | Pass alone, fail after, pass before | Order-sensitive under the measured conditions |
| V02–V04 | All failures, all passes, other pattern | Persistent, unreproduced, inconclusive |
| V05 | Both success and failure under identical conditions | Mixed |
| V06–V10 | Skip, error, short group, unknown result, mixed with error | Insufficient evidence |
| V11–V12 | Failure in both pair orders, empty experiment | Inconclusive, insufficient |

A positive result describes a pattern. Establishing the mechanism still requires inspecting the state the two tests share. Each trial needs a clean process. Within a pair the tests must share state and the predecessor must pass.

## Clean-Room Origin Note

The project code, tests and traces in this repository were independently created for the WeMakeDevs Night Shift Hackathon (Dec 17–23, 2026). No code, tests, agents or execution records were copied from the previous Nightshift CI entry.

## Build record

Tirion with a local Qwen3 4B Instruct model drafted the classifier, agent handoff and initial experiment controller. Codex handled setup, SDK corrections, independent execution of both pair orders, review, fixture integration, automated tests and documentation. The development prompt is in [docs](docs/tirion-verdict.txt). Omega CLI 1.9.0 created the development scaffold. Phase 1 removed the unused echo starter and placeholder tools. Tirion drafted the Phase 1 contracts. Codex corrected required fields, migrated the tests and added coverage and scanner configuration.

Next milestones are a real CI event queue, durable recovery, an analyzed revision in SonarQube Cloud and a morning report from a real unattended shift. The crew has no permission to merge or execute third-party code.

## Reproduce the fixture independently

Run these commands from the repository root. Each invocation starts a fresh Node process. Within one invocation the price lookup shares a cache keyed by SKU.

```sh
node fixtures/cache.mjs regular-price
node fixtures/cache.mjs seed-sale-cache regular-price
node fixtures/cache.mjs regular-price seed-sale-cache
node fixtures/cache.mjs regular-price sale-price
```

In F01 the regular price is correct alone. Loading the sale cache first makes the later lookup return 70 instead of 100. F02 checks an unrelated product. In F03 the target passes but the other test fails, which invalidates that control. F04 verifies that the adapter rejects invalid test selections before launching a process.

The fixture is deliberately small, runs only bundled code and contains no external CI data. It cannot demonstrate overnight stability or performance on other projects.

## Live Omega handoff on the bundled example

Start a local llama.cpp server with a trusted Qwen3-4B-Instruct-2507 GGUF, then run the demo in a second terminal.

```sh
llama-server -m "$MODEL_GGUF" --host 127.0.0.1 --port 9931 --alias qwen3-4b-instruct --ctx-size 4096 --parallel 1 --jinja
npm run demo
```

The demo sends a fixed fixture symptom and two possible predecessor IDs to a local model via Omega. The triage agent selects a candidate. A second Omega agent receives that selection and chooses whether to try the reverse pair first. The controller validates both choices before launching any test. Only the bundled fixture can run. Neither agent can run shell commands. Output includes the two run IDs and the measured test outcomes. A different candidate can lead to a different finding. Invalid model answers stop the demo.

Agent decisions currently affect the candidate and order of experiments. Both pair orders are required to judge the result. The reviewer does not yet use live SonarQube evidence or perform adaptive narrowing. The main demo uses the Omega SDK directly.

### Recorded development checks

- [Two live Omega calls and six test launches](evidence/fixture-smoke.json) on the bundled cache example. Read sequenceLog entries 1–2 for the isolated target, 3–4 for the forward pair and 5–6 for the reverse control. This short local smoke test is separate from the competition shift.
- [Pre-Phase 1 clean install results](evidence/checks.tap) contain 21 checks. V01–V12 cover the verdict, F01–F04 the runner and E01–E05 the experiments, including an invalid control and bad input.
- The [Tirion crew prompt](docs/tirion-crew.txt) and [experiment prompt](docs/tirion-experiment.txt) document the requested first drafts. SDK corrections used RunOutput.id and separate spec and input arguments. The experiment draft initially reused one direction for both pairs, so review replaced it with independent executions.

## Phase 1 contracts and coverage

[Verified local APIs](docs/verified-apis.md) identifies the installed Omega declarations and records Tirion and Vortex status. [Seven strict Zod schemas](src/types/contracts.ts) define the shared payloads. [Contract tests](tests/contracts.test.ts) cover valid and invalid inputs.

Run `npm run test:coverage` to execute the same Node tests under c8. The report at `coverage/lcov.info` includes all TypeScript source files, including those untouched by the tests. The automated suite does not require a model or a SonarQube token. D01–D02 substitute the Omega run responses for repeatability. D01 runs all six bundled fixture processes.

### SonarQube Cloud

[FalsifyShift on SonarQube Cloud](https://sonarcloud.io/project/information?id=AnanthKumar1810_wemakedevs-nightshift) uses organization `ananthkumar1810` and project `AnanthKumar1810_wemakedevs-nightshift`. Both keys are set in `sonar-project.properties`. Leave the optional GitHub variables `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY` unset to use these values. Store `SONAR_TOKEN` only as a GitHub Actions secret. Use CI analysis for this project and keep the event quality gate unchanged.

The workflow checks pushes and pull requests to `main`. It runs tests on fork and Dependabot pull requests without passing the scan credential. On trusted events it requires both keys, scans the source with LCOV and waits for the quality gate. A local coverage report does not establish a Cloud gate result.
