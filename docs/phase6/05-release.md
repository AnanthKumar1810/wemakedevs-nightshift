# 5 · Release verification and entry checklist

## Review order

Start with the [submission description](../forge-entry.md), the [judging matrix](../../README.md#forgehacks-december--open-innovation) and the [methods](../forgehacks.md). The comparison table describes the limits of each workflow used alone. It makes no vendor performance claim. The historical Night Shift results are separated from current validation. The [previous validation record](../../evidence/forgehacks/current/validation-1a7d37e.json) is retained verbatim.

## Local verification

All 199 tests passed twice, including the coverage run. Coverage reached 98.64% of statements, 93.44% of branches, 100.0% of functions and 98.64% of lines. Typecheck, all four judge scenarios and the CI incident replay passed.

[Machine-readable measurements](../../evidence/forgehacks/current/validation.json) include the source tree identifier, command results, coverage, UI smoke checks and scoring summary. The branch CI separately runs typecheck, the test suite and a controlled checkout investigation. Coverage and the 7B experiments were run locally. CI does not download the model. Check the [branch run history](https://github.com/AnanthKumar1810/wemakedevs-nightshift/actions/workflows/falsifyshift-ci.yml?query=branch%3Aforgehacks%2Fevidence-review) against the submission commit.

Run from a clean checkout on Node 24 with Git. The tests execute trusted fixtures.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run test:coverage
npm run judge
npm run --silent investigate
```

## Integrity

The source tree matched GitHub's tree object before adding reports and evidence. No pre-existing test file changed. Checked SHA equality for the 0.5B blind, 1.5B semantic and seven-choice repair artifacts. For each of six new model runs, the audit checked the two-attempt limit, six matching protected hashes per attempt and a blocked test edit with zero probes. The only accepted free-form development run was disproved by a later counterexample. The current record rejects both proposed changes. Real 7B inference used a CPU model. The Workbench comparison uses scripted roles with real subprocesses. No service credentials, model weights or live adapter accounts were needed.

## Organizer requirements

[Official rules](https://forgehacks-december-2026.devpost.com/rules) · [Event and submission fields](https://forgehacks-december-2026.devpost.com/)

- Open Innovation fits the developer-tool use case. All five criteria carry equal weight. The rules permit pretrained models and AI-assisted development.
- Verify participant registration and eligibility. The overview lists registration through December 19. Late entry is unconfirmed. Include every team member.
- Disclose the prior Night Shift work and identify substantial event additions. Use the submission branch URL and give judges access. Include the architecture diagram.
- Supply a public video up to three minutes long and a working source link. Neither posting a video nor entering the competition is part of this release.
- The posted cutoff is December 27, 2026 at noon Eastern, 10:30 PM India time. Submit early and verify the confirmation in Devpost. The organizers determine eligibility.
