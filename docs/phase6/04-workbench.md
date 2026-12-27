# 4 · Judge Workbench

## Reading order

The [page](../../scripts/workbench/index.html) opens with the recorded coffee incident, confirmed cache writer, 18 to 14 checkout comparison and outcome of the separate tenant experiment. These cards stay labeled as recordings during fresh investigations. A five-row evidence drawer links to the original data. The free-form panel reads the actual attempts, timing, failed test, diff, manifest comparison and tampering verdict. The constrained baseline stays in its own panel. The comparison includes all five arms, two prior model rows and the separate 0.5B design. The cost note uses computed values from the artifact.

The [diagram](../assets/falsifyshift-architecture.svg) distinguishes untrusted advice from the kernel. The repair trial and the live investigation share verification infrastructure. They run separately. Workbench never applies a proposed patch. The server uses a fixed asset allowlist, loopback and origin checks. The browser renders model outputs as text.

## Browser verification

A Playwright smoke test in headless Chromium launched the server and browser in the same network namespace. The initial test harness disabled browser web security and omitted the expected origin, producing HTTP 403. Restoring normal browser behavior resolved it without weakening the server. Inline SVG styles initially conflicted with the content security policy. Native SVG attributes fixed that issue. The rerun opened the direct SVG with no blocked styles, and visual inspection confirmed legible columns and connectors.

At 375 and 1280 CSS pixels the expanded document widths were 375 and 1280. Checks counted seven comparison rows, two free-form diffs, a matching hash badge and successful responses for all local evidence links. At 375 pixels Compare executed both POST requests with HTTP 200. The runs isolated 02-cache-polluter.test.mjs in 18 and 14 probes. Recovery skipped the saved triage and investigation stages. The page retained its width after results. The validation card used the prior validation file pending the full release run. This is a browser emulation check, not a physical phone test.
