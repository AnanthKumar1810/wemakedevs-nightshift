# 3 · Adversarial verification

## Failure identity

The [TAP parser](../../src/kernel/test-runner.ts) already hashes the file, nested test name and depth, stable assertion details and first relevant source frame. The [minimizer](../../src/kernel/ddmin.ts) refuses a different fingerprint. The new [real subprocess test](../../tests/kernel/failure-types.test.ts) uses the same victim and test name. With both writers present the victim raises an assertion. Removing either produces a TypeError. Both probes were valid failures with distinct hashes. Minimization stopped with a different-victim explanation and denied repair. No change to attribution was needed. This proves the specific example and does not establish perfect classification of every possible TAP producer.

## Missing execution

A separate test file passed while the victim was skipped or registered no tests. In both cases the directed probe returned valid=false and passed=false. Existing checks also cover TODO, cancellation, malformed TAP, timeouts, duplicate files and output truncation. The suite uses trusted Node tests. A malicious test process is outside its isolation model.

## Durable context

The previous checkpoint binding included caller-supplied incident metadata. The [workflow](../../src/omega/workflow.ts) now also reads the actual HEAD, hashes tracked differences under the workspace and fingerprints explicit probe, source and protected files. It binds provider identity, endpoint, fallback and repair availability alongside the existing policy fields. Only the digest enters SQLite metadata. Resume recomputes and compares the workflow input before reading saved results. A different digest refuses reuse, including an old-format checkpoint. Start a fresh run after an upgrade.

The [test](../../tests/omega/context-binding.test.ts) interrupts after triage, verifies one SQLite checkpoint and matches the 64-character metadata digest to the persisted input. It holds incident metadata fixed and separately changes repair availability, fallback policy, a tracked helper and HEAD via an empty commit. Every resume must fail. Outside Git only declared inputs are covered. Unlisted untracked dependencies, external services and changes during a running probe remain outside this check. Git errors or oversized tracked diffs fail closed.

## Verification

The focused kernel and checkpoint command passed 11/11. TypeScript passed. The additional SQLite assertion and the judge recovery suite were then rerun separately.
The strengthened checkpoint test passed 1/1 and npm run judge passed 4/4. W05 killed a real process after checkpoint two, resumed in a fresh Node process, reached five checkpoints and exited zero.
