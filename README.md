# FalsifyShift

A ₹100 coffee rings up at ₹70 after a promotion test leaves a price in memory.<br />
Rerunning checkout alone turns CI green and hides the shared state.<br />
FalsifyShift isolates the writer, challenges the diagnosis and blocks fixes that break other behavior.

![FalsifyShift trust boundary](docs/assets/falsifyshift-architecture.svg)

## ForgeHacks December · Open Innovation

[Run the Workbench](#forgehacks-review) · [Reproduce the experiments](docs/forgehacks.md) · [Submission overview](docs/forge-entry.md) · [Branch CI](https://github.com/AnanthKumar1810/wemakedevs-nightshift/actions/workflows/falsifyshift-ci.yml?query=branch%3Aforgehacks%2Fevidence-review)

| Judging criterion | What to inspect | Evidence |
|---|---|---|
| Real-world impact & relevance · 20% | Checkout fails only after an earlier cache write | [Coffee fixture](fixtures/order-bug-demo/05-checkout.test.mjs) · [Four order comparisons](evidence/forgehacks/checkout.json) |
| Technical implementation & AI use · 20% | Priority-guided minimization and model selection | [Five strategies](evidence/forgehacks/current/semantic-strong.json) · [Scoring method](docs/phase6/02-scaling.md) |
| Innovation & creativity · 20% | An independent regression disproves an apparently successful patch | [Earlier false pass](evidence/forgehacks/current/repair-freeform-collision.json) · [Stronger verifier](evidence/forgehacks/current/repair-freeform.json) |
| Execution & completeness · 20% | Real Node processes, isolated worktrees, SQLite restart and CI | [Validation](evidence/forgehacks/current/validation.json) · [Recovery](docs/phase6/03-reliability.md) |
| Presentation & communication · 20% | Compare runs, filter observations and export evidence | [Workbench](scripts/workbench/index.html) · [Mobile checks](docs/phase6/04-workbench.md) |

### What the latest experiment changed

The 7B coding model wrote a cache key by joining tenant and product with a hyphen. That edit passed the first 16 checks. Then we tried two different pairs, `a-b` with `c` and `a` with `b-c`. Both become `a-b-c`. The strengthened verifier rejected the edit twice and blocked a separate attempt to change the test. **No free-form fix was approved.** [See each run and its limitations](docs/phase6/01-repair.md).

| Experiment | Finding |
|---|---|
| [0.5B blind](evidence/forgehacks/current/blind.json) | Chose B 12 times, correct 4 times. Different direct-only task. |
| [1.5B semantic / hybrid](evidence/forgehacks/current/semantic.json) | 186 / 174 probes. First choice hit a true writer 4/9 times. |
| [7B semantic / hybrid](evidence/forgehacks/current/semantic-strong.json) | 182 / 174 probes. First choice hit 5/9. Neither model chose A. |
| [7B-run controls](evidence/forgehacks/current/semantic-strong.json) | Unguided 194, random 180, static 178. All five strategies reached 12/12 expected outcomes. Static took 43.53 s vs 64.05 s hybrid. |

### Why existing approaches can fall short

| Approach used alone | Useful result | Question left open |
|---|---|---|
| Blind CI rerun | Checks whether a failure recurs | Which earlier write changed the result? |
| Flaky-test quarantine | Keeps unrelated builds moving | Can we reproduce the defect outside quarantine? |
| Unguarded AI edits | Produces a candidate quickly | Did the edit weaken a test or break another behavior? |
| FalsifyShift | Replays controlled orders and checks a protected regression suite | What untested behavior remains? Human review is still required. |

## ForgeHacks review

A checkout test expects **100** and gets **70** after a promotion test. Rerunning checkout alone hides the bug. FalsifyShift isolates the earlier writer, reverses the order, runs a negative control and records the result.

**Try it with Node 24 and Git** on a trusted checkout of `forgehacks/evidence-review`.

```bash
npm ci --ignore-scripts
npm run workbench
```

Open [the local workbench](http://127.0.0.1:4178/) and choose **Compare unguided & static**. Inspect the writer and resource, filter probes, then export both runs. Checkout took [18 probes without a hint and 14 with the right hint](evidence/forgehacks/checkout.json). Both wrong hints took 18. The invoice needs two writers. A standalone failure provides a negative control.

**Earlier seven-choice baseline.** In a [separate cache experiment](evidence/forgehacks/current/repair.json), Qwen2.5 1.5B ranked restricted source edits. An independent test rejected its first choice because the cache stopped reusing earlier prices. Its second choice, a key combining tenant and product, passed in a temporary worktree. A test edit was blocked. The workbench shows the saved diff and never applies it.

**Where AI struggled.** A [blind 0.5B run](evidence/forgehacks/current/blind.json) picked the writer 4/12 times. A direct variable matcher used fewer probes. The [five-strategy experiment](evidence/forgehacks/current/semantic.json) separates direct assignments, helper calls, interacting writes and clean cases. Treat these as controlled experiments. They establish neither general AI acceleration nor a production repair rate.

[Methods and limitations](docs/forgehacks.md) · [32 cases](evidence/forgehacks/current/position.json) · [Local model ranking](evidence/forgehacks/current/omega.json) · [Recovery evidence](evidence/forgehacks/local-model.json) · [Validation](evidence/forgehacks/current/validation.json)

**Project history.** The Night Shift entry supplied the original experiment kernel, Omega workflow, persistent recovery and patrol. The ForgeHacks branch adds source-aware prioritization, adaptive triage, timeout handling, controlled model repair, comparative benchmarks, an interactive workbench and a CI investigation job. [Inspect the branch changes](https://github.com/AnanthKumar1810/wemakedevs-nightshift/compare/main...forgehacks/evidence-review).

## The problem

Checkout expects a coffee to cost **100**. An earlier test stores **70** in a shared cache and leaves it there. Both tests pass on their own. Run the cache test first and checkout fails.

FalsifyShift repeats the failure, reverses the order and substitutes an unrelated health check. Here’s what happened in the [recorded checkout experiment](evidence/validation-e6fb194/probes.json).

<p align="center">
  <img src="docs/img/checkout-replay.svg" width="860" alt="Checkout passed all three trials alone, in reverse order and with a health check. All six replays after the cache test failed." />
</p>

The result tells you where to look. Compare the [cache writer](fixtures/order-bug-demo/02-cache-polluter.test.mjs), the [checkout assertion](fixtures/order-bug-demo/05-checkout.test.mjs) and the [shared state](fixtures/order-bug-demo/shared-state.mjs) before deciding whether the test or application needs a change.

## Quickstart

Use **Node.js 24, npm and Git on Linux**. Run only trusted tests. They execute with your operating system permissions.

```bash
git clone --branch forgehacks/evidence-review https://github.com/AnanthKumar1810/wemakedevs-nightshift.git
cd wemakedevs-nightshift
npm ci --ignore-scripts
node --import tsx scripts/probe-evidence.mjs
```

The last command prints JSON for four bundled cases. Look for three `CONFIRMED_POLLUTER` results and one `STANDALONE_FAILURE`. A polluter is an earlier test that changes a later test’s result. No model, GPU or API key is required.

| What you want to try | Start here | What you need |
| --- | --- | --- |
| Inspect the results without installing anything | [Published evidence](evidence/validation-e6fb194/README.md) | A browser |
| Stop a workflow and recover its progress | [Interrupt and resume](#interrupt-and-resume) | Local setup above |
| Exercise the patrol and report writer | [Short sweep](#short-sweep) | Local setup above |
| Investigate your own tests | [Configure a target](#configure-a-target) | A trusted checkout and a compatible model for agent decisions |
| Run the full GPU demonstration | [Overnight patrol](#overnight-patrol) | Ubuntu, GPU, Docker and configured services |

## Validation results

**Current ForgeHacks branch.** All 199 tests passed twice, including the coverage run. Coverage reached 98.64% of statements, 93.44% of branches, 100.0% of functions and 98.64% of lines. Typecheck, all four judge scenarios and the CI incident replay passed. See [the current test and benchmark record](evidence/forgehacks/current/validation.json). The read-only [GitHub workflow](.github/workflows/falsifyshift-ci.yml) runs type checking, the test suite and a controlled checkout investigation. Run `npm run --silent investigate` to print the same incident evidence locally. For another trusted target, pass a reviewed manifest with `npm run --silent investigate -- path/to/incident.json`. The [example](fixtures/ci-incident.json) uses an optional expected set to check the result after diagnosis.

### Historical Night Shift validation

[Source revision e6fb194](https://github.com/AnanthKumar1810/wemakedevs-nightshift/commit/e6fb194f23899bf9cec6b1f29b75264ad242ed7d) · [GitHub Actions](https://github.com/AnanthKumar1810/wemakedevs-nightshift/actions/runs/51286726959) · [SonarQube analysis](evidence/validation-e6fb194/sonar.json)

**156 automated tests passed** with zero failures or skips. The SonarQube quality gate passed with zero open issues at that revision. The suite includes controlled provider responses, simulated clock changes and injected write failures.

The separate [probe record](evidence/validation-e6fb194/probes.json) contains **64 real Node subprocess observations**. Each count includes the first sweep and subsequent trials. No model or repair service participated.

| Fixture | Observations | Finding |
| --- | ---: | --- |
| Checkout | 16 | The cache test changed the checkout result. |
| Invoice | 22 | The feature flag and rate override had to run together to reproduce the failure. |
| Standalone | 4 | The test also failed in isolation. |
| Sale | 22 | An earlier discount affected a regular-price quote. |

**Six-hour patrol completed.** The [run log](runs/night-shift.log) records **6 hours 15 minutes** of operation across **1,238 test sweeps**. The [morning report](runs/morning-report.html) shows three confirmed order dependencies, one standalone failure and no recorded human intervention. The verifier approved no patches. The patrol reached six hours after the Night Shift deadline. Its CI source was unavailable and the final Sonar revision was stale. The eight alternatives in the historical report are predefined kernel categories across four incidents. The revised report labels agent suggestions separately.

## Interrupt and resume

The offline demo uses scripted agent decisions, real test processes and SQLite checkpoints. It deliberately withholds patches.

**1. Start the investigation.** Keep this terminal open so the second command uses the same directory.

```bash
DEMO_DIR=$(mktemp -d)
npm run demo:pull-the-plug -- --offline-stub --output-dir "$DEMO_DIR" --run-id judge-1 --pause-after-investigate-ms 15000
```

**2. Press Ctrl+C** when you see `CHECKPOINT 2 SAVED TO SQLITE`.

**3. Run the same command again** and open the report.

```bash
npm run demo:pull-the-plug -- --offline-stub --output-dir "$DEMO_DIR" --run-id judge-1 --pause-after-investigate-ms 15000
cat "$DEMO_DIR/pull-the-plug-report/morning-report.md"
```

Expect `resumed: true`. Triage and investigation should be skipped. Repair, verification and recording should finish with a confirmed order dependency and an `ABSTAINED` patch decision. Open `$DEMO_DIR/pull-the-plug-report/morning-report.html` for the timeline.

<details>
<summary><strong>How recovery works and how to try a live model</strong></summary>

```mermaid
sequenceDiagram
    participant P as First Node process
    participant S as SQLite
    participant W as W05 test
    participant R as Fresh Node process
    P->>S: Commit triage and investigation checkpoints
    P->>W: Checkpoint 2 saved
    W->>P: SIGKILL
    W->>R: Restart with the same store and run ID
    R->>S: Load saved state
    S-->>R: Stages 1 and 2 complete
    Note over R: Skip triage and investigation
    R->>S: Commit repair, verify and record
    R-->>W: Completed with five checkpoints
```

[W05](tests/omega/workflow.test.ts) uses a real OS kill and controlled provider responses. It checks the persistent counters across processes. The quickstart uses SIGINT. Recovery covers committed stage boundaries with one worker per run. A crash during unfinished work can leave external effects requiring inspection.

For live decisions, start a compatible model server and use a fresh directory. Set `OMEGA_API_KEY` privately if your provider requires it. Repeat the live command after the checkpoint interruption.

```bash
export OMEGA_BASE_URL=http://127.0.0.1:8080/v1 OMEGA_MODEL=qwen3-4b
LIVE_DIR=$(mktemp -d)
npm run demo:pull-the-plug -- --output-dir "$LIVE_DIR" --pause-after-investigate-ms 15000
```

</details>

## How it works

A patrol varies the order of test files and records failures against a Git revision. Three agents handle prioritization, interpretation and review. The test runner decides whether the proposed explanation survives replay.

```mermaid
flowchart TD
    A["Sweep or eligible CI finding"] --> B["Triage agent prioritizes earlier tests"]
    B --> C["Replay the original order and isolate the failing test"]
    C --> D["Reduce the sequence and run controls"]
    D --> E{"Same failure confirmed?"}
    E -->|No| F["Record the diagnosis and withhold repair"]
    E -->|Yes| G{"Repair requested and allowed?"}
    G -->|No| F
    G -->|Yes| H["Tirion proposes a patch in a Git worktree"]
    H --> I["Check protected files, regressions and quality gates"]
    I --> J["Verifier reviews the results"]
    F --> K["Morning report"]
    J --> K
```

### Checkpointed Omega workflow

```mermaid
flowchart TD
    T["Triage"] --> I["Investigate"]
    I --> R["Repair or abstain"]
    R --> V["Verify or withhold approval"]
    V --> F["Record"]
    T -.-> S["SQLite checkpoints"]
    I -.-> S
    R -.-> S
    V -.-> S
    F -.-> S
```

Completed stages are checkpointed for recovery. The [workflow implementation](src/omega/workflow.ts) defines stage ordering and the [W05 recovery test](tests/omega/workflow.test.ts) checks restart behavior across processes.

### Reading a diagnosis

| Probe | Question |
| --- | --- |
| `ISO` | Does the affected test fail by itself? |
| `ORD` | Does the original execution order reproduce the same failure? |
| `DDMIN` | Which earlier tests can we remove while preserving that failure? |
| `REV` | Does running the affected test first make it pass? |
| `CTRL` | Does an unrelated predecessor also trigger the failure? |

The [investigation kernel](src/kernel/ddmin.ts) checks the full sequence before using an agent’s suggested subset. It compares failure fingerprints so a different assertion with the same message cannot silently replace the original finding. The reduced sequence can be one of several explanations.

Repeated isolated failures indicate a standalone failure. Mixed isolated results suggest intrinsic flakiness. Invalid controls, exhausted budgets or a failure that disappears lead to an inconclusive result.

### Repair safeguards

- **Scope.** The [repair pipeline](src/adapters/repair-pipeline.ts) edits only permitted directories in a separate worktree. The [oracle guard](src/kernel/oracle-guard.ts) checks protected tests and the final diff. A worktree shares the host’s permissions.
- **Regression checks.** Replays cover the original sequence, reduced sequence, reverse order, controls and configured regression files. A verifier cannot override a deterministic rejection.
- **Quality gates.** SonarQube checks the base commit. Vortex rejection blocks the patch. A target with `requireVortex` also blocks missing approval.
- **Human review.** Inspect the exported diff and run fresh CI on the candidate before merging. FalsifyShift leaves the merge decision to you.

## Short sweep

Run one sweep per [bundled target](fixtures/patrol.json) without agent decisions or repairs. Intentional fixture failures should appear in the log.

```bash
OUT=$(mktemp -d)
npm run nightshift -- start --targets fixtures/patrol.json --dry-sweep-only --max-cycles 4 --poll-seconds 1 --output-dir "$OUT"
npm run verify-run -- --log "$OUT/night-shift.jsonl" --min-seconds 0
```

The zero-second threshold checks the short run only. Use a fresh output directory for each patrol.

| Output | What to inspect |
| --- | --- |
| `morning-report.html` and `morning-report.md` | Findings, withheld repairs and patches awaiting review |
| `night-shift.log` and `night-shift.jsonl` | Human-readable events and structured timing records |
| `verification-summary.json` | Each audit check and its result |
| `cursor.json` | Next scheduled permutation for a separate segment |
| `night-shift.sqlite` and adjacent `.state/` | Private incident checkpoints, probe evidence and repair receipts when workflows run |

## Overnight patrol

The [Ubuntu launcher](scripts/FalsifyShift-OMEN-Docker.sh) targets an RTX 5050 on AC power. It requires a clean checkout matching `origin/main`, Node.js 24, Docker with GPU access, Python 3, curl, systemd, authenticated Tirion, a private SonarQube token and a local Qwen3-4B Q4_K_M GGUF file.

```bash
bash scripts/FalsifyShift-OMEN-Docker.sh "/path/to/Qwen3-4B-Q4_K_M.gguf"
```

The launcher checks the GPU and base revision, configures Vortex, starts the model container and rehearses interruption recovery. It then schedules a **6.25-hour patrol** across four targets. Only the sale fixture allows repairs. Save the printed private store location for recovery.

### Verify the run

```bash
npm run verify-run -- --log runs/night-shift.jsonl
```

The [standard audit](src/report/verify-run.ts) requires six hours on both clocks, zero intervention, valid start and finish events, completed sweeps and matching artifacts. Local policy permits up to five minutes between work observations and 30 seconds of clock divergence. A patrol with failed sweeps in investigation mode must also record a completed workflow.

The launcher then runs [live checks](scripts/check-live.mjs) against model health samples and private SQLite records. It requires a matching sale incident, Tirion session, positive Vortex result, approved review and identical exported patch before writing `runs/live-summary.json`. These checks establish internal consistency. Review the evidence and remove private information before publication.

## Configure a target

Use `--repo PATH --targets suites.json` with the [bundled configuration](fixtures/patrol.json) as a template. The default CLI target exercises only the cache example and disables writes.

| Setting | Purpose |
| --- | --- |
| `id`, `workspaceRoot` | Unique target name and checkout path relative to the repository |
| `testFiles`, `controlFile` | Ordered candidates and a separate, unrelated control |
| `protectedTestFiles`, `allowedWritePrefixes` | Protect all tests and restrict edits to selected source directories |
| `stateFiles` | Watch local database, WAL or cache files for changes between probes |
| `requireVortex`, `timeoutMs` | Require positive candidate approval and set a probe deadline |

The runner supports `node:test` files ending in `.test.js`, `.test.cjs`, `.test.mjs`, `.test.ts` and `.test.mts`. TypeScript must work with Node 24 type stripping. For read-only discovery, replace `--targets` with `--discover-control path/to/health.test.mjs`. Discovery looks for tracked files referencing `node:test`. Jest, Vitest and pytest need separate adapters.

<details>
<summary><strong>Model, SonarQube and Tirion settings</strong></summary>

| Environment variable | Usage |
| --- | --- |
| `OMEGA_BASE_URL` | Chat completions endpoint, default `http://127.0.0.1:8080/v1` |
| `OMEGA_MODEL` | Model name, default `qwen3-4b` |
| `OMEGA_API_KEY`, `OMEGA_HEALTH_URL` | Optional provider credential and health endpoint |
| `SONAR_TOKEN` | Private token for the configured SonarQube project |
| `TIRION_VORTEX_TOKEN`, `TIRION_VORTEX_ORGANIZATION`, `TIRION_VORTEX_PROJECT` | Vortex credentials and project identity |
| `TIRION_VORTEX_SERVER_URL`, `TIRION_VORTEX_CLOUD` | Server URL and cloud region, `eu` or `us` |

Keep credentials in the local environment or CI secrets. Model requests can include test paths, incident details and Sonar findings. Tirion operates on the repair worktree. Keep SQLite stores, raw server logs and private state out of Git.

</details>

<details>
<summary><strong>Scheduling, incident identity and retries</strong></summary>

- CI findings need the matching revision and a 64-character hexadecimal fingerprint from the same probe format. Include `targetId` for overlapping file paths.
- Inconclusive recurrences get up to three additional attempts with increasing trial counts. Larger suites alternate permutations with directed pair coverage.
- Use `--history /private/history.jsonl` to prioritize previously affected tests. History influences ordering only.
- Changes to tracked edits, configured tests or watched state files can quarantine a target. Isolate external services and undeclared state separately.

</details>

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The demo starts from stage one | Reuse the same directory, run ID, provider mode and checkout revision. Interrupt only after checkpoint two. |
| No patch appears | Check the diagnosis, agent request, write permissions and Vortex result. Use an external `--store` path for patch export. |
| Sonar reports `STALE_SHA_MISMATCH` | Compare the analyzed revision with the incident SHA. Wait for CI to finish analyzing that commit. |
| The audit rejects a short sweep | Use `--min-seconds 0` for a smoke test. Keep the default threshold for overnight evidence. |
| A repair claim has no receipt | Check the original Tirion operation before retrying. An interruption can leave an external action unfinished. |

### Resume a saved incident

Use one worker per run. Locate the incident ID in the patrol log and preserve the original SQLite store and adjacent `.state` directory.

```bash
npm run nightshift -- resume --run-id INCIDENT_ID --store /private/night-shift.sqlite --repo PATH --output-dir runs
```

Recovery writes a separate report. To continue the permutation schedule, use `start --continue-from /previous/cursor.json` with the same targets and mode, a fresh run ID and a new output directory. Each segment has its own clock. Downtime cannot count toward the six-hour requirement.

## Developer guide

| Start with | Responsibility |
| --- | --- |
| [CLI](src/cli/nightshift.ts) and [patrol](src/patrol/patrol.ts) | Parse commands, select test orders and open incidents |
| [Test runner](src/kernel/test-runner.ts) and [delta debugging](src/kernel/ddmin.ts) | Execute probes, parse TAP and reduce failing sequences |
| [Agents](src/omega/agents.ts) and [workflow](src/omega/workflow.ts) | Run triage, investigation, repair, verification and recording with Omega and SQLite |
| [Tirion](src/adapters/tirion-adapter.ts) and [SonarQube](src/adapters/sonar-client.ts) | Request bounded repairs and verify the base revision |
| [Reports](src/report/morning-report.ts) and [audit](src/report/verify-run.ts) | Render findings and check execution evidence |

```bash
npm run typecheck
npm test
npm run test:coverage
```

The E01–E30 regression cases cover [diagnosis](tests/kernel/edge-cases.test.ts), [repairs](tests/adapters/repair-durability.test.ts), [patrol behavior](tests/patrol) and [report verification](tests/report). See the [Omega API notes](docs/verified-apis.md) and [CI workflow](.github/workflows/sonar.yml) for integration details.

<details>
<summary><strong>Classifier checks and independent cache fixture</strong></summary>

The cases in [evidence.test.ts](tests/evidence.test.ts) exercise [verdict.ts](src/verdict.ts). Every group needs at least two observations of the target. Skips, errors and missing evidence block a positive finding.

| Test rows | Input or reason | Expected observation |
| --- | --- | --- |
| V01 | Pass alone, fail after, pass before | Order-sensitive under the measured conditions |
| V02–V04 | All failures, all passes, other pattern | Persistent, unreproduced, inconclusive |
| V05 | Both success and failure under identical conditions | Mixed |
| V06–V10 | Skip, error, short group, unknown result, mixed with error | Insufficient evidence |
| V11–V12 | Failure in both pair orders, empty experiment | Inconclusive, insufficient |

A positive result describes a pattern. Establishing the mechanism still requires inspecting the state the two tests share. Each trial needs a clean process. Within a pair the tests must share state and the predecessor must pass.

**Reproduce the fixture independently**

Run these commands from the repository root. Each invocation starts a fresh Node process. Within one invocation the price lookup shares a cache keyed by SKU.

```sh
node fixtures/cache.mjs regular-price
node fixtures/cache.mjs seed-sale-cache regular-price
node fixtures/cache.mjs regular-price seed-sale-cache
node fixtures/cache.mjs regular-price sale-price
```

In F01 the regular price is correct alone. Loading the sale cache first makes the later lookup return 70 instead of 100. F02 checks an unrelated product. In F03 the target passes but the other test fails, which invalidates that control. F04 verifies that the adapter rejects invalid test selections before launching a process.

The fixture is deliberately small, runs only bundled code and contains no external CI data. It cannot demonstrate overnight stability or performance on other projects.

</details>

## Development and attribution

The team independently created the code, tests and traces for the WeMakeDevs Night Shift Hackathon, December 17–23, 2026. No code, tests, agents or execution records were copied from the earlier competition entry.

Sonar Tirion drafted the [classifier](docs/tirion-verdict.txt), [agent handoff](docs/tirion-crew.txt), [experiment controller](docs/tirion-experiment.txt) and initial contracts. Gemini contributed architecture and critique. Codex contributed implementation, SDK corrections, tests, CI wiring, patrol, reporting and documentation. The [development smoke record](evidence/fixture-smoke.json) covers an earlier two-agent experiment and six trials. It is separate from the timed patrol.
