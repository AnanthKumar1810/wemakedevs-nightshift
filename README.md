# FalsifyShift

**A falsification-first autonomous overnight CI investigator for Node.js tests.**

A checkout test fails in the suite and passes on its own. Which earlier test changed the result? FalsifyShift replays both orders, narrows the failing sequence and runs an unrelated control. In the morning, you can inspect the evidence before deciding what to fix.

[SonarQube Cloud](https://sonarcloud.io/dashboard?id=AnanthKumar1810_wemakedevs-nightshift&branch=main) · [Hosted tests](https://github.com/AnanthKumar1810/wemakedevs-nightshift/actions/runs/51221756162) · [Run log](runs/night-shift.log) · [Morning report](runs/morning-report.html) · [MIT](LICENSE)

> **[PENDING 6H RUN]** The run links above are reserved for the completed patrol. Until those artifacts are published, use the offline demonstration below.

### Clean-room origin

The team independently created the code, tests and traces for the WeMakeDevs Night Shift Hackathon, December 17–23, 2026. No code, tests, agents or execution records were copied from the earlier competition entry.

## Judge quickstart

Use Node.js 24, npm and Git on Linux. From a trusted checkout, install once with `npm ci --ignore-scripts`. The following rehearsal needs no credentials. Keep the same terminal open so both invocations use the same temporary directory.

```bash
DEMO_DIR=$(mktemp -d)
npm run demo:pull-the-plug -- --offline-stub --output-dir "$DEMO_DIR" --run-id judge-1 --pause-after-investigate-ms 15000
```

Press **Ctrl+C** when **CHECKPOINT 2 SAVED TO SQLITE** appears. Run the same command again.

```bash
npm run demo:pull-the-plug -- --offline-stub --output-dir "$DEMO_DIR" --run-id judge-1 --pause-after-investigate-ms 15000
cat "$DEMO_DIR/pull-the-plug-report/morning-report.md"
```

Open `$DEMO_DIR/pull-the-plug-report/morning-report.html` locally for the timeline. The offline provider supplies scripted decisions. Omega, SQLite, the test processes and the interruption are real. The demo withholds repairs.

**What to look for** — in a 7.59-second rehearsal after dependency installation, the second process reported `resumed: true`, skipped triage and investigation, then completed repair, verification and recording. The diagnosis was `CONFIRMED_POLLUTER` and patch review was `ABSTAINED`. Timing depends on the machine and when you interrupt.

| Probe | Observed checkout result | What it tests |
| --- | --- | --- |
| ISO | Passed 2/2 | Does checkout fail by itself? |
| ORD | Failed 4/4 across full and reduced sequences | Does running the cache test first reproduce the failure? |
| REV | Passed 2/2 | Does reversing the pair remove the failure? |
| CTRL | Passed 2/2 | Does an unrelated health test have the same effect? |

The [cache predecessor](fixtures/order-bug-demo/02-cache-polluter.test.mjs) changes the observed outcome of [checkout](fixtures/order-bug-demo/05-checkout.test.mjs). The experiment identifies an order dependency. Inspect the shared state before choosing a code change.

For live decisions, start a compatible model server and use a fresh directory. Set `OMEGA_API_KEY` privately if your provider requires it. Repeat the live command after the checkpoint interruption.

```bash
export OMEGA_BASE_URL=http://127.0.0.1:8080/v1 OMEGA_MODEL=qwen3-4b
LIVE_DIR=$(mktemp -d)
npm run demo:pull-the-plug -- --output-dir "$LIVE_DIR" --pause-after-investigate-ms 15000
```

## System architecture

```mermaid
flowchart TD
    S["Patrol sweeps and eligible CI or Sonar findings"] --> A["Three Omega agents"]
    A --> K["Node test runner and ordered.ts"]
    K --> D["ddmin and control probes"]
    D --> E{"Repair eligible, requested and configured?"}
    E -->|Yes| T["Headless Tirion in a Git worktree with configured Vortex"]
    E -->|No| N["Record diagnosis and abstain from repair"]
    T --> O["Oracle guard and local test checks"]
    O -->|Passed| G["SonarQube Cloud gate for the base SHA"]
    O -->|Failed| N
    G --> V["Verifier review with deterministic veto"]
    V --> R["Run logs and morning report"]
    N --> R
```

The [kernel](src/kernel/ddmin.ts) reduces the predecessor list while preserving failure. Mixed isolated outcomes and consistent standalone failures take separate paths. Missing reproduction or invalid controls prevent a confirmed polluter finding. A worktree separates edits but runs trusted code with the current user's OS permissions.

## Five stages, three agents

```mermaid
flowchart TD
    A["1 · Triage agent selects predecessors"] --> B["2 · Investigator reviews controlled experiments"]
    B --> C["3 · Repair worker proposes a patch or records no change"]
    C --> D["4 · Verifier agent reviews the result"]
    H["Oracle, test and base gate decisions"] -->|Can veto approval| D
    D --> E["5 · Recorder saves the outcome"]
    A -.-> S[("SQLite stage checkpoints")]
    B -.-> S
    C -.-> S
    D -.-> S
    E -.-> S
```

- **Future AGI Omega 1.9.0** runs the [workflow](src/omega/workflow.ts) with `defineWorkflow`, `OmegaRuntime` and `AgentWorkflowRunner`. The checkpoint callback stores SDK state and application snapshots in `SqliteWorkflowRunStore`. The [agents](src/omega/agents.ts) collect trace metadata through `TraceSink`. See the [installed declarations](docs/verified-apis.md).
- **Sonar Tirion** drafted early project components. The optional [repair adapter](src/adapters/tirion-adapter.ts) invokes `tirion --prompt <task> --cd <worktree> --timeout <seconds> --prompt-permission-mode fail-on-ask --format result-json`. Vortex requires local configuration. The default cache fixture has an empty write allowlist and cannot produce a Tirion patch.
- **SonarQube Cloud** checks trusted builds through [CI](.github/workflows/sonar.yml). At runtime the [repair pipeline](src/adapters/repair-pipeline.ts) compares the analyzed revision with the incident's **base commit**. This does not scan an uncommitted patch. Review the diff and run fresh CI on the candidate before merging. Earlier fixes [disabled dependency lifecycle scripts in CI](https://github.com/AnanthKumar1810/wemakedevs-nightshift/commit/3c4d98f) and [made asynchronous suite registration explicit](https://github.com/AnanthKumar1810/wemakedevs-nightshift/commit/f066968).

## Pull-the-plug recovery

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

## Evidence for judges

[Phase 5 build 23401b5](https://github.com/AnanthKumar1810/wemakedevs-nightshift/commit/23401b50442c4a16f88ac50b15dee160dc0a9e3c) passed 123 tests with zero failures or skips. The [hosted job](https://github.com/AnanthKumar1810/wemakedevs-nightshift/actions/runs/51221756162/job/158213255935) recorded 99.71% line coverage and 97.13% branch coverage with c8. SonarQube reported a passing gate, 99.0% overall coverage and zero open security, reliability or maintainability issues for this revision. Recheck later revisions separately.

| Qualifying patrol metric | Result | Evidence |
| --- | --- | --- |
| Wall and monotonic elapsed time | Pending | [Verification summary](runs/verification-summary.json) |
| Log entries and human intervention | Pending | [JSONL](runs/night-shift.jsonl) |
| Sweeps and workflow stages | Pending | [Verification summary](runs/verification-summary.json) |
| Incidents, falsified hypotheses and verified patches | Pending | [Morning report](runs/morning-report.md) |

After the patrol finishes, run `npm run verify-run -- --log runs/night-shift.jsonl`. Both clocks must span at least 21,600 seconds and every row must report zero intervention. The [verifier](src/report/verify-run.ts) requires a start and completion, successful or failing sweeps, consistent clocks, matching log lines and reports bound to the same timeline. Failed sweeps in investigation mode also require a completed workflow record. Local policy allows at most five minutes between work observations and 30 seconds of clock divergence. Recreate older reports with a fresh patrol. Also compare log rows, all five stages, probe counts and report totals. A passing summary alone cannot prove uninterrupted operation or live sponsor use.

## Overnight patrol

Run only trusted test suites. Tests execute as your OS user. Use a clean, dedicated checkout and an awake machine. The default bundled target sweeps two cache tests in both orders, with a separate health control. It is diagnostic only. It cannot establish performance on external repositories.

```sh
npm run nightshift -- start --dry-sweep-only --max-cycles 2 --poll-seconds 1 --output-dir runs/smoke
npm run nightshift -- start --hours 6 --poll-seconds 15 --run-id overnight-1 --output-dir runs
npm run verify-run -- --log runs/night-shift.jsonl
```

Use a fresh output directory per patrol. Open `morning-report.md` or `morning-report.html` after each cycle. Check `night-shift.log`, `night-shift.jsonl` and `verification-summary.json` before publishing. SIGINT or SIGTERM requests a stop after active work and flags intervention. The verifier checks consistency, elapsed wall and monotonic time, activity, secrets and report presence. It cannot authenticate the origin of a file or certify sponsor participation. A short test with `--min-seconds` is only a smoke check. No six-hour result is claimed here.

### Configuration

- `OMEGA_BASE_URL` defaults to `http://127.0.0.1:8080/v1`. Set `OMEGA_MODEL` (default `qwen3-4b`), optional `OMEGA_API_KEY` and optional `OMEGA_HEALTH_URL` for the live server.
- Keep `SONAR_TOKEN` in the process environment or CI secrets. The client checks the configured FalsifyShift project against the checkout SHA. Install and authenticate Tirion separately. The repair adapter receives `TIRION_VORTEX_TOKEN`, `TIRION_VORTEX_ORGANIZATION`, `TIRION_VORTEX_PROJECT`, `TIRION_VORTEX_SERVER_URL` and `TIRION_VORTEX_CLOUD` (eu or us). Never check in credentials.
- Supply `--repo PATH --targets suites.json` for trusted Node test files. Each target in the JSON array declares `id`, `workspaceRoot` relative to the repo, `testFiles`, `controlFile`, `protectedTestFiles` and `allowedWritePrefixes`. Use repository-relative paths ending in .test.js, .test.mjs .test.cjs, .test.ts or .test.mts for tests. Native TypeScript must work with Node 24 type stripping. Keep the control independent. Only allowlisted test files can become CI or Sonar investigation targets. Other issues provide context.
- For repairs, protect all tests, allow only production source directories and place `--store` outside the target checkout for private patch export. The gate covers the base commit. Review every diff and run fresh CI before merging.
- Use `npm run nightshift -- resume --run-id INCIDENT_ID --store runs/night-shift.sqlite --repo PATH --output-dir runs` for a saved incident. Find the incident ID on the patrol investigation line. Keep the same checkout revision, trusted SQLite file and adjacent private .state directory. Manual recovery writes a separate resume-report folder. It does not extend the original timed shift. Use one worker per run. An interrupted, uncommitted operation may need manual cleanup.

### Investigation and recovery options

Run a short local sweep across checkout, invoice, a persistent failure and a discounted price fixture. This exercises real probes with repairs disabled.

```sh
OUT=$(mktemp -d)
npm run nightshift -- start --targets fixtures/patrol.json --dry-sweep-only --max-cycles 4 --poll-seconds 1 --output-dir "$OUT"
npm run verify-run -- --log "$OUT/night-shift.jsonl" --min-seconds 0
```

Remove `--dry-sweep-only` for agent investigations with configured services. Use a fresh output directory outside the checkout and keep the store private. A zero-second threshold is for smoke tests only.

- Use `--discover-control path/to/health.test.mjs` instead of `--targets` for read-only discovery of tracked files referencing `node:test`. Review the file list before running untrusted projects. Jest, Vitest and pytest require separate adapters.
- List persistent local files such as SQLite databases and WAL files in each target's optional `stateFiles`. The patrol compares these, configured tests and tracked edits around probes. Detected state changes quarantine that target. External services and undeclared files need independent isolation.
- CI tickets need a matching revision and a 64-character hexadecimal fingerprint from the same probe format. Include `targetId` when paths overlap. The full observed order is checked before AI-selected subsets. A second disjoint failure or possible masking is recorded when budget permits.
- Inconclusive recurrences get up to three new attempts with increasing trial counts. Supply `--history /private/history.jsonl` to reuse frequency data across nights. This changes ordering only. Larger suites alternate permutations with directed pair coverage.
- A private job snapshot records each probe order, result, digest, timing and failure identity. Preserve the SQLite store and adjacent `.state` directory. A verified receipt permits safe patch republication. A pending claim without a receipt requires checking the original provider operation before any new repair.
- To continue scheduling, pass `--continue-from /previous/cursor.json` with the same target configuration and mode, a fresh run ID and a new output directory. This starts a separate timed segment. Resume interrupted incidents separately using the original store. Never join time across downtime.
- Set `requireVortex` on repair targets to withhold patches without explicit candidate approval. Any negative Vortex result vetoes the patch. Run independent CI on exported patches before merging. A base gate alone cannot evaluate the diff.

The regression matrix covers E01 through E30. Real subprocess, SQLite and Git tests run alongside controlled model responses, synthetic clock records and injected write failures. See [kernel cases](tests/kernel/edge-cases.test.ts), [repair cases](tests/adapters/repair-durability.test.ts), [patrol cases](tests/patrol) and [report cases](tests/report).

### Ubuntu GPU launcher

With Node 24, Docker GPU passthrough, Tirion, AC power and an RTX 5050, review the [launcher](scripts/FalsifyShift-OMEN-Docker.sh) and run it once from a clean checkout matching origin/main. It configures Vortex, starts a local model container, checks the base gate, rehearses a live interruption and starts a 6.25-hour [four-target patrol](fixtures/patrol.json). Only the sale fixture allows a bounded repair, which requires a positive Vortex result. Save the printed external SQLite path together with the adjacent private state folder. It requires a private SonarQube token. Use a fresh checkout if earlier run files exist.

```bash
bash scripts/FalsifyShift-OMEN-Docker.sh "/path/to/Qwen3-4B-Q4_K_M.gguf"
```

## Development and attribution

Sonar Tirion drafted the [classifier](docs/tirion-verdict.txt), [agent handoff](docs/tirion-crew.txt), [experiment controller](docs/tirion-experiment.txt) and initial contracts. Gemini contributed architecture and critique. Codex contributed implementation, SDK corrections, tests, CI wiring, patrol, reporting and documentation. The [development smoke record](evidence/fixture-smoke.json) covers an earlier two-agent experiment and six trials. It is separate from the timed patrol.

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

### Verifying live evidence

Run `node --import tsx scripts/probe-evidence.mjs` on a clean checkout to reproduce the four deterministic fixture diagnoses. This short check exercises real subprocesses independently of provider availability.

The GPU launcher also runs [check-live.mjs](scripts/check-live.mjs) after the standard six-hour audit. It checks model health samples and requires one sale incident with matching SQLite checkpoints, a Tirion session, a positive Vortex result, approval and an identical exported patch. Only then does it write `runs/live-summary.json`. Keep SQLite, the private state directory and raw server logs local. Review reports for private information before publishing. These consistency checks cannot independently authenticate the provider.
