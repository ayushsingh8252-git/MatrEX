/**
 * Form probe: how far could the cloud browser get on real apply pages?
 *
 * Opens each page, clicks Apply if needed, cuts the browser off from the
 * network, and only then fills the form with a complete made-up profile
 * (the nightly readiness check, checkForm): nothing typed can leave, and
 * Submit is never pressed. Prints one JSON line per page, then a summary.
 *
 *   docker run --rm -v "$PWD/worker:/app/w" -v "$PWD/extension/fill.js:/app/w/fill.js" \
 *     -w /app/w matrix-worker node probe.mjs urls.json > report.jsonl
 *
 * urls.json: [{ "url": "...", "label": "...", "weight": 3 }]. A page per
 * site is enough (one site's jobs share a form); `weight` is how many jobs
 * it stands for. It waits PROBE_DELAY_MS (default 4000) between pages.
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { makeGuard } from "./guard.mjs";
import { startEgress } from "./egress.mjs";
import { checkForm } from "./forms.mjs";

/** A complete profile, so a field left is one MATRIX really can't answer. */
const PROFILE = [
  ["full_name", "Full name", "Matrix Probe"],
  ["email", "Email", "probe@example.invalid"],
  ["phone", "Phone", "9000000000"],
  ["location", "Current location", "Ahmedabad"],
  ["experience", "Total experience", "3 years"],
  ["role_title", "Current role", "Software Engineer"],
  ["current_company", "Current company", "Example Ltd"],
  ["expected_ctc", "Expected CTC", "10 LPA"],
  ["notice_period", "Notice period", "30 days"],
  ["current_ctc_lpa", "Current CTC (LPA)", "8"],
  ["work_authorization", "Work authorization", "Yes"],
  ["willing_to_relocate", "Willing to relocate", "Yes"],
  ["linkedin_url", "LinkedIn", "https://www.linkedin.com/in/example"],
  ["github_url", "GitHub", "https://github.com/example"],
  ["portfolio_url", "Portfolio", "https://example.com"],
  // optional answers a candidate gives once, and what the API derives
  ["gender", "Gender", process.env.PROBE_GENDER ?? "Prefer not to say"],
  ["native_place", "Native place (hometown)", "Rajkot"],
  ["address", "Full address", "12 Example Society, Ahmedabad"],
  ["pin_code", "PIN code", "380015"],
  ["skills", "Skills", "JavaScript, React, Node.js, SQL"],
  ["preferred_location", "Preferred location", "Ahmedabad"],
  ["state", "State", "Gujarat"],
  ["notice_days", "Available to join (days)", "30"],
  ["job_title", "Position applied for", "Software Engineer"],
  ["highest_qualification", "Highest qualification", "B.Tech"],
  ["experience_years", "Experience (whole years)", "3"],
  ["experience_months", "Experience (months beyond the years)", "0"],
  ["nationality", "Nationality", "Indian"],
  ["headline", "Headline", "Software engineer building web apps"],
  ["application_consent", "Application consent", process.env.PROBE_CONSENT ?? "Yes"],
].map(([key, label, value]) => ({ key, label, value }));

const list = JSON.parse(readFileSync(process.argv[2], "utf8"));
const delay = Number(process.env.PROBE_DELAY_MS ?? 4000);
const allowed = makeGuard([]);
const egress = await startEgress();
const browser = await chromium.launch({ args: ["--disable-dev-shm-usage", ...egress.chromiumArgs] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
for (const t of list) {
  const r = await Promise.race([checkForm(browser, t, PROFILE, allowed), sleep(60_000).then(() => ({ problem: "timed out" }))]);
  const row = { label: t.label, url: t.url, weight: t.weight ?? 1, ...r };
  results.push(row);
  console.log(JSON.stringify(row));
  await sleep(delay);
}
await browser.close();
await egress.close();

const w = (rows) => rows.reduce((a, r) => a + r.weight, 0);
const total = w(results);
const pct = (n) => `${Math.round((100 * n) / Math.max(total, 1))}%`;
const by = (status) => results.filter((r) => r.status === status);
console.error(
  [
    `pages ${results.length}, jobs they stand for ${total}`,
    `ready: ${pct(w(by("ready")))}`,
    `ready after the candidate's robot check: ${pct(w(by("user_action")))}`,
    `needs answers from the candidate: ${pct(w(by("needs_answers")))}`,
    `sign-in required: ${pct(w(by("auth_required")))} (with an application email on the page: ${pct(w(by("auth_required").filter((r) => r.emails?.length)))})`,
    `blocked: ${pct(w(by("blocked")))}`,
    `no form found, or the page failed: ${pct(w(by("failed")))} (with an application email on the page: ${pct(w(by("failed").filter((r) => r.emails?.length)))})`,
  ].join("\n"),
);
