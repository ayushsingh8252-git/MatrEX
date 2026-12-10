/**
 * Form probe: how far could the cloud browser get on real apply pages?
 *
 * Opens each page, clicks Apply if needed, and runs the filler dry with a
 * complete made-up profile: it works out what it would fill but types,
 * ticks, attaches and submits nothing (the nightly canary's check). Prints
 * one JSON line per page, then a summary.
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
].map(([key, label, value]) => ({ key, label, value }));

const list = JSON.parse(readFileSync(process.argv[2], "utf8"));
const delay = Number(process.env.PROBE_DELAY_MS ?? 4000);
const allowed = makeGuard([]);
const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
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

const w = (rows) => rows.reduce((a, r) => a + r.weight, 0);
const total = w(results);
const opened = results.filter((r) => r.opened);
const clear = opened.filter((r) => !r.requiredLeft?.length);
const email = results.filter((r) => !r.opened && r.emails?.length);
const boards = results.filter((r) => !r.opened && !r.emails?.length && r.boards?.length);
const pct = (n) => `${Math.round((100 * n) / Math.max(total, 1))}%`;
console.error(
  [
    `pages ${results.length}, jobs they stand for ${total}`,
    `form found: ${pct(w(opened))}`,
    `form found, nothing required left: ${pct(w(clear))}`,
    `form found, required questions left: ${pct(w(opened) - w(clear))}`,
    `no form, an email address shown: ${pct(w(email))}`,
    `no form, a job board linked: ${pct(w(boards))}`,
    `no form, nothing found: ${pct(total - w(opened) - w(email) - w(boards))}`,
  ].join("\n"),
);
