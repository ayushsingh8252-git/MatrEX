# ATS adapter architecture

## Runtime path

`worker/main.mjs` owns the safe application lifecycle. It opens pages through the guarded browser context, asks `worker/adapters.mjs` to identify the ATS, and then uses the shared form engine in `worker/forms.mjs` plus `extension/fill.js`. Vendor records describe how a form is recognized, whether navigation is safe, its capabilities, confirmation evidence, and known limits. Vendor code must not bypass the shared readiness check, egress guard, candidate approval, or submission idempotency.

## Adapter contract

Each adapter must provide: stable `id` and display name; URL and page-sign detection; mode (`automated`, `safe_fill`, or `assisted`); capability values for detection, navigation, login, extraction, classification, mapping, required fields, choices, uploads, multi-step, validation, submit preparation, and evidence; a confirmation rule when one is supported; and explicit limitations. `capabilityReport` is the serializable contract used by tests and docs.

`CUSTOM` is the fallback adapter. It shares the generic form engine. Vendor-specific behavior belongs in an adapter only when a fixture demonstrates why it differs. Keka, Workable, custom forms, and Lever are priority 1; Greenhouse, Ashby, and SmartRecruiters are priority 2; Workday and iCIMS remain candidate-assisted.

## Safety boundaries

- `worker/guard.mjs` and `worker/egress.mjs` govern every browser request.
- `worker/readiness.mjs` decides whether a filled form is eligible for approval.
- Only a candidate-approved, unchanged form reaches Submit.
- CAPTCHA and sign-in are handed to the candidate; automation does not defeat them.
- A click or SMTP acceptance is unconfirmed. Confirmation needs page or candidate evidence.
- Field telemetry stores labels, categories, provenance, and outcome only; entered values are never included.

## Known limits

The cloud worker supports only explicitly enabled multi-step adapters and stops if a step would send candidate values before approval. The browser extension can fill candidate-controlled steps. Real support levels require live form evidence; mock fixtures do not raise them.
