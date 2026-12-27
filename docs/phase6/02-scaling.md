# 2 · Model scaling under identical conditions

## Two different questions

The source-aware Omega route now requires a nonempty analysis of up to 350 characters before selecting predecessors. It asks for evidence of a write and a read via one helper. Source excerpts remain a JSON object keyed by path, drawn only from the explicitly configured files. This does not recursively follow arbitrary imports. The order of predecessors is real execution order. Sorting them could change the failure. No ground truth goes into the triage payload. Static overlap can bypass the model. Older decisions without source context still parse. The two new tests and eight existing agent checks passed. A typecheck initially flagged a generic comparison between Zod schemas. Using object identity fixed that check.

Separately, the [frozen benchmark](../../scripts/semantic-blind.mjs) asks for one of A, B and C. It never calls the new Omega schema. This isolates the weight change for the same nine decisions. Three clean controls skip inference. Each direct and indirect group places the true writer in each slot once. The pair group rotates two writers. The helper source appears after the victim in the fixed prompt. Final diagnoses use repeated real tests regardless of selection. The 0.5B benchmark has a different direct-only design and is excluded from paired comparisons.

## Reproduce and audit

1. Run `node --import tsx scripts/semantic-blind.mjs /path/to/install /path/to/7b.gguf > raw.json` with the same installation as phase 1.
2. Run `node scripts/score-semantic.mjs raw.json > strong.json`. The [scorer](../../scripts/score-semantic.mjs) asserts identical prompts, case kinds and expected sets against the saved 1.5B inputs. It checks the 7B weight hash and recomputes diagnosis counts and probe totals.
3. A top-one hit credits either member of a true pair. Exact-set hints require both. Positions count only actual calls. Compare single-writer accuracy separately. Five arms rotate execution order. Wall times are single-machine observations, with model selection time attributed to each applicable arm. Workload and machine differences make cross-run times descriptive.
4. For the CI projection, multiply the saved probe count relative to static by each assumed cost and subtract observed model inference on the route. Ignore startup, static parsing, parallelism and queueing. A negative saving means additional time. This is a model of a serial CI workload. No production CI latency was measured.

## Observations

[Full 7B record](../../evidence/forgehacks/current/semantic-strong.json) · [1.5B record](../../evidence/forgehacks/current/semantic.json)

| Arm | Probes | Seconds | Exact nonempty sets | Correct diagnoses |
|---|---:|---:|---:|---:|
| Unguided | 194 | 47.318 | 0 | 12/12 |
| Random | 180 | 42.944 | 4 | 12/12 |
| Static | 178 | 43.530 | 6 | 12/12 |
| 1.5B semantic | 186 | 76.330 | 2 | 12/12 |
| 1.5B hybrid | 174 | 53.770 | 7 | 12/12 |
| 7B semantic | 182 | 126.236 | 3 | 12/12 |
| 7B hybrid | 174 | 64.054 | 7 | 12/12 |

The larger model hit 5/9 vs 4/9 overall and 3/6 vs 2/6 on single writers. Slots changed from 0/6/3 to 0/5/4. Both missed slot A entirely and caught one of three indirect writers. Indirect probes totaled 52 unguided, 44 random, 52 static and 48 for either AI route. There is no evidence here that scaling eliminates bias or beats random on indirect cases. Use static for cheap local probes. Hybrid ties the smaller model on probes. With 21.133 seconds of applicable inference its projected savings over static are −1.133, +38.867 and +98.867 seconds across the suite at 5, 15 and 30 seconds per probe. Pure semantic is slower at all three costs. These are small synthetic samples.
