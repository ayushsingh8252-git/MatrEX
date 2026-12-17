# Test strategy

Five tiers. Nothing below tier E may submit anything to a real employer, and tier E needs the candidate's explicit, recorded approval for each application. Test fixtures never count toward real-world metrics.

| Tier | What | Network | Where | Runs |
|---|---|---|---|---|
| A. Unit | Rust logic: fact check, gates, state moves, SMTP settings, delivery events, limits, sweeper | none | `cargo test --locked` | CI, every push |
| B. DOM fixtures | `extension/fill.js` on saved form patterns in jsdom | none | `scripts/fill-fixtures.mjs` | CI, every push |
| C. Browser integration | Real Chromium on saved employer pages; the egress proxy against every bypass | `--network none` | `scripts/ats-regression.mjs`, `scripts/egress-e2e.mjs` | CI, every push |
| C2. Stack | API, database and mocks end to end | local only | `api-smoke`, `feature-smoke`, `browser-e2e`, `reliability-e2e`, `limits-e2e`, `llm-e2e`, `extension-e2e`, `google-e2e`, `telegram-e2e` | `api-smoke` in CI; the rest by hand |
| D. Live read-only | Real employer pages, filled with the browser cut off from the network; Submit never pressed | real, then cut | `worker/probe.mjs`, the nightly canary | By hand, and nightly in production |
| E. Approved real applications | A real candidate, real approval, real submission | real | Production | Only with the candidate's authorization; each one recorded in LIVE_TEST_RESULTS.md |

## Required coverage per adapter

Simple, complex and multi-step forms; custom questions; file upload acceptance; dynamic fields; shadow DOM; iframes; sign-in walls; captcha hand-over; validation errors; session expiry; browser crash; network interruption; duplicate submission; recovery after an uncertain submission; confirmation-page detection.

Today the fixtures cover simple and complex forms, custom questions, dynamic dropdowns, iframes, sign-in walls, captcha detection, upload failure and duplicate protection (mock). **Not yet covered:** shadow DOM (known gap), multi-step in the cloud browser, session expiry, network interruption mid-fill.

## Rules

- A failing test is reported, never skipped silently. Known gaps are marked as gaps in the harness and listed in REMAINING_ISSUES.md.
- Every new check is shown to fail without the fix it protects (done for MX-13 and the egress control).
- Live numbers are reported with numerator, denominator and sample size.
