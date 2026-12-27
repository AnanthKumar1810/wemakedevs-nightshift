# Reproduce the checkout investigation

A developer sees a checkout assertion fail in a suite and pass on retry. Before changing checkout, establish which earlier test changes the result. FalsifyShift checks a proposed explanation by replaying real Node tests in controlled orders. Each probe starts a fresh process. Tests within a probe share state.

## What the local model actually did

[Model decisions and stage timings](../evidence/forgehacks/local-model.json) · [Interactive report source](../evidence/forgehacks/morning-report.html) · [Readable outcome](../evidence/forgehacks/morning-report.md)

The Qwen run selected the cache writer from three candidates. All 14 probes ran in fresh Node processes. Two isolated trials passed. The failing order reduced to the writer and checkout. Reversing the pair passed, as did the unrelated control. Removing the writer from the original prefix also passed. The filenames and fixture label carry clues, so this is a demonstration on a known case. The generated narrative is unverified and sometimes imprecise. Trust the recorded controls over its wording.

The process received SIGKILL after the second durable checkpoint. A fresh process skipped triage and investigation, ran the remaining three stages and abstained. The model requested a repair but the demo grants no writes. The active elapsed metric excludes restart downtime and the first timeline timestamp marks completion of triage. No external gate was run. The original six-hour patrol and this one-incident recovery are separate experiments.

## Quick review on Linux

Use a trusted checkout of `forgehacks/evidence-review` with Node 24 and Git. The tests execute with your user permissions.

```bash
npm ci --ignore-scripts
OUT=$(mktemp -d)
npm run demo:pull-the-plug -- --offline-stub --output-dir "$OUT" --pause-after-investigate-ms 0
echo "$OUT/pull-the-plug-report/morning-report.html"
npm run judge
```

Open the printed HTML locally. The offline route uses scripted decisions and real test processes. Open the agent panel, then expand the recorded probes. Look for a failing forward sequence and passing isolation, reversed and unrelated-control trials. The probe hashes identify observations. A file that changes the outcome may itself be correct. Human review still needs to resolve which code should change.

The judge command exercises W01, W02, W03 and W05. It uses real temporary Git worktrees, Node probes, SQLite and an OS kill. Model, repair tool and gate responses are controlled fixtures. Expect a reviewable source patch, a vetoed protected-test edit, a skipped standalone repair and a restart after checkpoint two. This command does not validate a live Tirion, Sonar or Vortex account.

## Model runs

**Local CPU.** The optional script accepts a separate dependency installation and a local GGUF file. No service or model key is required. One small model plays three roles. Constrained decoding supplies the schema, a single file choice from the candidate list, and two hypothesis categories (order dependency and regression). The model selects the file and writes the explanations. The kernel determines the verdict. Use only the bundled fixture with this helper because it prints model responses to the terminal.

```bash
DEPS=$(mktemp -d)
npm install --prefix "$DEPS" --ignore-scripts node-llama-cpp@3.22.5
OUT=$(mktemp -d)
node --import tsx scripts/local-judge.mjs "$DEPS" "$MODEL_PATH" "$OUT" 15000
```

Set `MODEL_PATH` to the downloaded [Qwen2.5 1.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/tree/main) file. The tested file has SHA-256 `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e`. Use a compatible prebuilt CPU binary. At the checkpoint message interrupt the process and rerun only the last command with the same directory. A successful resume skips triage and investigation. A fresh experiment requires a fresh directory.

**Omega endpoint.** Use the [live command in the README](../README.md#interrupt-and-resume) with a trusted server. An optional second triage call is enabled by setting `OMEGA_ADAPTIVE_TRIAGE=1` before starting. Keep this setting unchanged on resume. The full prefix must reproduce the failure. If the first preferred subset passes and enough probes remain, the agent gets one opportunity to revise. Invalid, repeated or unavailable advice falls back to full reduction. New proposals cannot override the replay controls. This setting can incur an additional model call.

## Evaluate the choices

```bash
node --import tsx scripts/checkout-comparison.mjs
npm run --silent benchmark -- position > "$OUT/position.json"
# Optional, requires a configured Omega endpoint and runs 32 triage calls
npm run --silent benchmark -- omega > "$OUT/omega.json"
```

[Checkout](../evidence/forgehacks/checkout.json) compares no hint against all three possible single choices. The counters include verification probes. The timer in the larger benchmark includes selection and diagnosis, excluding the two conventional reruns and setup. It reports selector latency separately. Timing varies with CPU load.

[The 32-case comparison](../evidence/forgehacks/position.json) contains eight injected conditions with four placements each. Some negative controls deliberately repeat the same behaviour. These are controlled trials, not independently discovered defects. Conditions cover shared state, a pair of writers, environment leakage, a masking reset, a persistent failure, a clean suite, a skip and alternative causes.

| Strategy | Expected outcomes | False accusations | Inconclusive | Diagnosis probes |
|---|---:|---:|---:|---:|
| No hint | 32/32 | 0 | 12 | 516 |
| First two candidates, fixed heuristic | 32/32 | 0 | 12 | 530 |

Inconclusive is the expected response to masked, clean or skipped runs. Rerunning a complete suite twice supplies pass/fail observations only. It does not identify predecessors. The fixed heuristic used 14 extra probes. It is a negative control for shortcut quality. The optional Omega arm sees the same filenames without the injected ground truth, so its result measures robustness to weak hints. No claim of general AI acceleration follows from this experiment.

For a separate application example see the [LRU integration test](../tests/kernel/cache-integration.test.ts). Two tenants share a deliberately incorrect cache key. A controlled edit scopes it by tenant. This fixture uses the real lru-cache package and does not allege a defect in that package.

## Submission disclosure and walkthrough

FalsifyShift originated in WeMakeDevs Night Shift. The existing Omega workflow, SQLite recovery, deterministic reduction and original patrol predate this branch. This branch adds the three-candidate demonstration, conditional re-triage, probe evidence, more precise abstention reporting, telemetry checks, local CPU inference and paired evaluation. Preserve the original build history and list any earlier contributions explicitly.

| Video time | Show |
|---|---|
| 0–20 s | Checkout expects 100 and observes 70 only in the suite. |
| 20–50 s | Open the repository and identify the three possible predecessors. Label the provider used. |
| 50–95 s | Contrast the agent suggestion with actual forward, reverse and control observations. |
| 95–125 s | Show checkpoint two and the skipped stages after restarting. Label any time cuts. |
| 125–155 s | Show why no patch was approved. Separately label the controlled repair and veto tests. |
| 155–170 s | Compare no hint, correct hint and wrong hint. End on the evidence the developer can reproduce. |

Use a public video of at most three minutes for ForgeHacks. The repository contains no Devpost submission or public video upload.
