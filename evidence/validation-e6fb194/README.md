# Partial validation for e6fb194

[Source revision](https://github.com/AnanthKumar1810/wemakedevs-nightshift/commit/e6fb194f23899bf9cec6b1f29b75264ad242ed7d) · [GitHub Actions](https://github.com/AnanthKumar1810/wemakedevs-nightshift/actions/runs/51286726959)

The [probe record](probes.json) contains 64 real Node subprocess observations from four bundled fixtures. Each includes an initial sweep and subsequent replay trials. The intentional failures are expected.

| Target | Observations | Result |
|---|---:|---|
| Checkout | 16 | Cache polluter confirmed |
| Invoice | 22 | Flag and rate override needed together |
| Standalone | 4 | Repeated independent failure |
| Sale | 22 | Discount precedes price failure |

Reproduce from the linked source revision using Node 24.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run test:coverage
node --import tsx scripts/probe-evidence.mjs
```

Local suite result was 156 passes with zero failures. The automated suite includes controlled test doubles. The independent probe command uses the real test runner without model or repair calls.

The six-hour patrol did not start. GPU inference, live model interruption recovery and Tirion/Vortex candidate validation remain unverified. The available machine lacked Docker, NVIDIA devices and the Tirion CLI. No timed patrol evidence is included here.

The [live SonarQube Cloud result](sonar.json) matched the source revision, passed the quality gate and returned zero open issues. GitHub Actions completed successfully.
