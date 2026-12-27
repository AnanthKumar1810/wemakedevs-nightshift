# FalsifyShift · local-gguf

2026-12-27T06:24:31.386Z · 2026-12-27T06:26:44.915Z · https://sonarcloud.io/dashboard?id=AnanthKumar1810_wemakedevs-nightshift

- Elapsed · 0h 3m 33s

- Sweeps · 0

- Incidents · 1

- Kernel alternatives ruled out · 2

- Verified patches · 0

- Rejected / abstained · 1

- Sonar gate · NOT_CHECKED

- Recoveries · 1

- Human intervention · true

## fixtures/order-bug-demo/05-checkout.test.mjs · CONFIRMED_POLLUTER

ISO, REV and CTRL passed and minimal ORD failed in all 2 trials each

fixtures/order-bug-demo/02-cache-polluter.test.mjs

Agent suggestions (unverified) · The failure is due to an order dependency issue in the original order., The failure is due to a regression in the original order.

Kernel alternatives ruled out · Fails consistently alone, Mixed results in isolation

ISO 2 / ORD 4 / DDMIN 4 / REV 2 / CTRL 2

fixtures/order-bug-demo/05-checkout.test.mjs · CONFIRMED_POLLUTER · NO_CHANGE · checks ABSTAINED · review ABSTAINED · Repair disabled or missing required write scope, integration or revision checks Review deterministic checks and identify semantic risks
<!-- timeline in-progress report de23489a60a80caf152fea9cb997d2ac943614e4ccb17995a8243c6ffdad66d4 -->
