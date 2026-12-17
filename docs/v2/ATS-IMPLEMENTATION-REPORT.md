# ATS implementation report

## Delivered in this pass

- Common ATS detection and capability records, shared generic filling, safe readiness gate, and explicit limitations.
- Priority ATS fixtures and regression coverage for Keka, custom forms, Workable, Lever, Greenhouse, Ashby, and SmartRecruiters.
- Shadow-root traversal in the shared browser filler and safe multi-step fixture handling.
- Candidate approval and evidence-backed submission states; duplicate protection and failure handoff.
- ATS-separated stage analytics with numerator, denominator, sample size, and Wilson 95% intervals.
- Field-level metadata is stored without candidate-entered values.

## Verification

- ATS regression: 168 passed, 0 failed, offline fixtures.
- Reliability regression: 61 passed, 0 failed, local mocks.
- These runs do not count as real employer applications.

## Not qualified

No ATS meets production support qualification. There are no independently confirmed real employer submissions in the evidence set, and the five-distinct-live-form threshold has not been met for each ATS. SmartRecruiters' cloud fixture does not complete all steps. These gaps need supervised, candidate-approved live testing and are not inferred from fixtures.
