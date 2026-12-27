# FalsifyShift — Catch the bug that a green rerun hides

**Track** · Open Innovation

**Short description** · FalsifyShift replays failing Node.js tests to find which earlier test changed the result. It challenges AI-generated patches against protected tests before a developer sees them for approval.

## Who needs it

A promotion test leaves a discounted coffee price in a shared cache. Checkout expects ₹100 and gets ₹70. Running checkout alone gives a reassuring green result because that new process has no memory of the discount. A developer on CI duty needs the smallest reproducible sequence and evidence that fixing one customer’s price will preserve other customers’ behavior.

## How it works

Static analysis looks for shared reads and writes. When the evidence is ambiguous, an AI agent can suggest which earlier tests to investigate. The kernel reduces the sequence in fresh Node processes, checks the same failure fingerprint, reverses the order and adds an unrelated control. SQLite checkpoints let the investigation resume after interruption. The Workbench shows the observations behind each decision.

## What surprised us

In a separate tenant pricing experiment, a local Qwen2.5-Coder 7B model generated a key that joined tenant and product with a hyphen. The patch passed our first checks. We then found two distinct pairs that both become `a-b-c`. We added the counterexample to an independent regression. The verifier rejected both live attempts and stopped a separate edit targeting the test itself. The earlier constrained 1.5B experiment found a reviewable fix from seven options. No patch was merged automatically.

## What we measured

The checkout fixture took 18 probes unguided and 14 with a correct hint. Wrong hints saved nothing. On twelve synthetic cases, hybrid guidance used 174 probes versus 178 for static analysis. Both diagnosed every case correctly. Static analysis finished faster locally. These experiments show how a developer can inspect a diagnosis and catch an unsafe shortcut. We have yet to measure production impact on external incidents.

## Prior work and ForgeHacks contribution

FalsifyShift began as a WeMakeDevs Night Shift entry. The earlier project provided the Node replay kernel, Omega workflow, SQLite recovery and overnight patrol. The ForgeHacks branch added source-aware prioritization, adaptive triage, budget-aware reduction, local model comparisons, constrained and free-form repair trials, collision regressions, stronger resume checks, the comparison Workbench and a read-only CI investigation. The free-form experiment is limited to a trusted cache-key declaration. External adapter tests use controlled responses.

[Review the submission branch](https://github.com/AnanthKumar1810/wemakedevs-nightshift/tree/forgehacks/evidence-review) · [Architecture](assets/falsifyshift-architecture.svg) · [Reproduce the evidence](forgehacks.md) · [Compare to main](https://github.com/AnanthKumar1810/wemakedevs-nightshift/compare/main...forgehacks/evidence-review)
