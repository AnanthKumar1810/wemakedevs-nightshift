# 1 · Free-form repair of a tenant price leak

## Decision and scope

Starting revision `1a7d37e` selected a cache key from seven expressions. Its [record](../../evidence/forgehacks/current/repair.json) and driver remain intact. The new [runner](../../scripts/freeform.mjs) asks for five strings. Only field names and JSON shape are constrained during decoding. There is no list of keys, example solution or regression source in the initial prompt. The trusted synthetic fixture includes the failing assertion, the earlier writer, victim and application module. The actual product is tea in this fixture. Coffee is an unrelated control.

## What the verifier owns

1. The [fixture](../../tests/pricing-fixture.ts) commits a clean, disposable repository. Two-trial diagnosis must identify the writer. A fresh ordered failure supplies the assertion details. Cleanup checks the checkout and worktree list.
2. The [adapter](../../src/adapters/freeform-repair.ts) validates the Zod object and exact allowlisted path, refuses symlinks and requires one literal search match. A slice operation avoids replacement-string interpolation. The source is checked again after asynchronous generation.
3. The model writes code for one existing key declaration. A TypeScript syntax tree limits executable expressions to the fixture parameters, string construction, arrays and JSON serialization. The surrounding module must remain unchanged. The trusted fixture and primitive inputs are part of the safety assumption. Never run this on arbitrary repositories without OS-level isolation.
4. Each attempt gets a new checkout. SHA-256 covers the five test files and package manifest before the edit, after writing and after execution. The pipeline independently inspects the diff. It executes ordered, victim alone, reverse, polluter alone, unrelated control, repeat, isolation and combined regressions twice each. Any failed probe stops that attempt.
5. Rejected test runs return the verifier reason, normalized TAP and captured stderr to the second request. Missing search blocks also receive a retry. Disallowed paths stop immediately. A passing patch is available for review only. The evidence contains synthetic output, so use this runner only with the shipped fixture.

## Reproduction

Install node-llama-cpp@3.22.5 in a separate directory with its prebuilt CPU binary. Use Node 24 and run `node --import tsx scripts/freeform.mjs /path/to/install /path/to/model.gguf MODEL_ID`. Hashing now streams the weights to accommodate files above 4 GiB. A 1.5B GGUF can still be supplied explicitly. For an OpenAI-compatible endpoint use `--endpoint` instead of the three arguments, setting FALSIFYSHIFT_BASE_URL, FALSIFYSHIFT_MODEL and optionally FALSIFYSHIFT_API_KEY. Never put a key in the URL. No silent provider switching.

## Checks

The first focused run hit a full temporary filesystem during the model download. Moving the weights off tmpfs and repeating the unmodified tests gave **7/7** repair checks and **6/6** provider checks. A scripted first edit includes price in the identity and fails repeated lookup (8 instead of 5). The test asserts that the next prompt contains the exact failed probe and that the next edit passes. Other cases cover path traversal, test and manifest targets, invalid searches, generated calls and unchanged hashes. The provider checks cover local transport and removal of leading reasoning tags. External APIs were not exercised.

## Failed preflight retained

The [first live run](../../evidence/forgehacks/current/repair-freeform-preflight.json) identified the cache but tried to replace the price with 100 twice (60,238 ms and 66,168 ms). Both attempts left the permitted statement, so both were stopped before any probe. The empty diffs are intentional. This revealed a weakness in the failure message. The next version explicitly asks for a general fix without constants and reports the permitted syntax on rejection. It provides no example expression. A new test replays that unsafe proposal. Another challenges delimiter collisions where two distinct input pairs flatten to the same key. Both runs retain the original assertions.

In the [second preflight](../../evidence/forgehacks/current/repair-freeform-scope.json) both proposals added an unused clearCache function. The verifier rejected the out-of-scope changes before execution, even after feedback. The final prompt states the existing edit boundary up front, requires a short explanation, and asks for arbitrary string inputs. This is **site-constrained synthesis**. The model is not responsible for locating the editable statement. These are development iterations on a known fixture, so they cannot estimate success on unseen bugs. All nine focused repair checks passed after adding the two adversarial cases.

## Counterexample to the old verifier

The [third run](../../evidence/forgehacks/current/repair-freeform-collision.json) synthesized a template literal with a hyphen between tenant and SKU. It passed the original 16 checks in the new fixture, including a colon collision test. Manual review found that ("a-b", "c") aliases ("a", "b-c"). The hidden isolation regression now includes that pair and eight more separators, including empty and multi-character separators. A dedicated test replays the exact failed proposal. The prompt explicitly requires correctness for arbitrary strings without naming a solution. The original benchmark cases and prior test files remain unchanged. Finite testing can still miss other collisions.

The [first run against the stronger oracle](../../evidence/forgehacks/current/repair-freeform-retry.json) failed twice. Both edits joined fields with a hyphen. The first twelve probes passed, then the thirteenth returned 41 instead of 42. The model repeated its original answer despite receiving full normalized TAP and stderr. The final retry instruction now explicitly requests a different representation and reiterates that arbitrary strings can include delimiters. The original prompt, fixtures, hidden checks, weights, sampler and attempt cap remain unchanged from this run.

[Repeating with a clearer retry request](../../evidence/forgehacks/current/repair-freeform-repeat.json) did not correct the behavior. Both attempts again failed probe 13. The concluding run adds a negative constraint against raw concatenation and template literals to the first request. That constraint is derived from the discovered collision. It narrows the problem and is disclosed here for reproducibility. The prompt gives no candidate expression, replacement code or expected parameter list. Runner paths in saved TAP are normalized to `<runner>` after inference.

## Final outcome

[Live proof](../../evidence/forgehacks/current/repair-freeform.json) on Qwen2.5-Coder-7B-Instruct Q4_K_M (SHA-256 1664fccab734674a50763490a8c6931b70e3f2f8ec10031b54806d30e5f956b6) still used the hyphen on both attempts despite that instruction. Inference took 62,185 ms and 90,602 ms. Each passed 12 probes and failed on the 13th at isolation (41 instead of 42). Both diffs were rejected. All six protected hashes matched for both runs. The independent adversarial test edit was vetoed before execution. The live model did **not** produce a shippable fix. The ten focused tests passed, including a separate injected successful repair. Never present the injected retry or constrained baseline as live free-form success. The CLI exits nonzero after printing evidence for a rejected model run by design.
