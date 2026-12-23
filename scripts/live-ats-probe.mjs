/**
 * Read-only validation of real, public ATS application forms, with the
 * worker's own code (forms.mjs, readiness.mjs, adapters.mjs, fill.js).
 *
 * For each URL it opens the page through the egress proxy, follows Apply,
 * detects the ATS, sign-in walls and robot checks, and reads the form. Then
 * it CUTS THE BROWSER'S NETWORK (every request aborted, context offline) and
 * only then fills the form with a synthetic test profile and a dummy PDF, so
 * nothing typed or uploaded can leave the browser. It never presses Submit.
 * Candidate-assisted vendors (Workday, iCIMS) are not filled, as in production.
 *
 *   docker build -f worker/Dockerfile -t matrix-worker .
 *   node scripts/live-ats-probe.mjs [targets.json]     # writes reports/phase-2-validation/evidence/live/
 *
 * PROBE_OUT sets the output folder and PROBE_RUN prefixes each result's id,
 * as for the release evidence (docs/release/FINAL-ATS-COMPATIBILITY.md §4):
 *
 *   PROBE_OUT=docs/release/evidence/live PROBE_RUN=jv2 node scripts/live-ats-probe.mjs docs/release/evidence/live/targets-jobvite.json
 *
 * It starts itself in the worker image, with network access (real sites).
 * Not part of CI or scripts/test-all.sh: it opens real employers' pages.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_REL = process.env.PROBE_OUT ?? "reports/phase-2-validation/evidence/live";
if (!process.env.PROBE_INSIDE) {
  mkdirSync(join(root, OUT_REL), { recursive: true });
  const image = process.env.WORKER_IMAGE ?? "matrix-worker";
  const targets = [...(process.argv[2] ? ["-e", `PROBE_TARGETS=/repo/${process.argv[2]}`] : []), "-e", `PROBE_RUN=${process.env.PROBE_RUN ?? ""}`];
  const run = "mkdir -p /tmp/w && cp /repo/worker/*.mjs /repo/extension/fill.js /tmp/w/ && exec node /repo/scripts/live-ats-probe.mjs";
  const r = spawnSync(
    "docker",
    ["run", "--rm", "--shm-size=1g", "-e", "PROBE_INSIDE=1", ...targets, "-v", `${root}:/repo:ro`, "-v", `${join(root, OUT_REL)}:/out`, image, "sh", "-c", run],
    { stdio: "inherit", env: { ...process.env, MSYS_NO_PATHCONV: "1" } },
  );
  process.exit(r.status ?? 1);
}

const { chromium } = createRequire("/app/")("playwright");
const load = (f) => import(pathToFileURL(join("/tmp/w", f)).href);
const { applyEmail, captchaIn, clickApply, emailRoutes, fillSteps, findBlock, findGate, findWall, formFrame, gateReason, guardedContext, open, toForm } = await load("forms.mjs");
const { formState, verdict } = await load("readiness.mjs");
const { detectAdapter } = await load("adapters.mjs");
const { makeGuard } = await load("guard.mjs");
const { startEgress } = await load("egress.mjs");

/** Synthetic profile: no real person's data. Offline, it never leaves the browser anyway. */
const PROFILE = {
  full_name: "Test Candidate", first_name: "Test", last_name: "Candidate", email: "matrix.qa.candidate@example.com", phone: "9000000001",
  location: "Vadodara", experience: "3 years", experience_years: "3", role_title: "Software Engineer", current_company: "Example Labs",
  current_ctc_lpa: "6", expected_ctc: "9", notice_period: "30 days", notice_days: "30", linkedin_url: "https://www.linkedin.com/in/matrix-qa-test",
  portfolio_url: "https://example.com/portfolio", skills: "JavaScript, React, Node.js", job_title: "Software Engineer",
};
const FIELDS = Object.entries(PROFILE).map(([key, value]) => ({ key, label: key, value }));
const PDF = { name: "test-candidate-resume.pdf", type: "application/pdf", base64: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64") };

const DEFAULT_TARGETS = [
  ["Keka", "https://matrixcomsec.keka.com/careers/jobdetails/14114"],
  ["Keka", "https://ecosmob.keka.com/careers/jobdetails/65428"],
  ["Workable", "https://apply.workable.com/j/D9452920ED"],
  ["Workable", "https://apply.workable.com/j/92F42906E7"],
  ["Lever", "https://jobs.lever.co/Allata/214c76ab-d085-491f-ab11-7148ce52a7aa"],
  ["Lever", "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd"],
  ["Greenhouse", "https://job-boards.greenhouse.io/gitlab/jobs/8985068002"],
  ["Greenhouse", "https://boards.greenhouse.io/figma/jobs/6280374004?gh_jid=6280374004"],
  ["Ashby", "https://jobs.ashbyhq.com/sophos/b650d644-4363-4306-8bd8-8434f3d665db"],
  ["Ashby", "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff"],
  ["SmartRecruiters", "https://jobs.smartrecruiters.com/BoschGroup/744000167960469"],
  ["SmartRecruiters", "https://jobs.smartrecruiters.com/Equinox/744000167978409"],
  ["Workday", "https://mastercard.wd1.myworkdayjobs.com/CorporateCareers/job/Vadodara-India/Senior-Software-Engineer-2_R-292981-1"],
  ["iCIMS", "https://careers-gdit.icims.com/jobs/search?ss=1"],
  ["Breezy HR", "https://breezy.breezy.hr/p/98323abf2296-employee-12"],
];
const targets = process.env.PROBE_TARGETS ? JSON.parse(readFileSync(process.env.PROBE_TARGETS, "utf8")) : DEFAULT_TARGETS;

/** In the page: every field MATRIX filled, with its label and the value now in it. */
function filledValues() {
  const deep = (root, sel) => [...root.querySelectorAll(sel), ...[...root.querySelectorAll("*")].filter((h) => h.shadowRoot).flatMap((h) => deep(h.shadowRoot, sel))];
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const label = (el) => {
    const r = el.getRootNode();
    const q = typeof r.querySelector === "function" ? r : document;
    const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => q.getElementById(id)?.textContent || "").join(" ");
    const l = (el.id && q.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("label");
    return clean(by) || clean(el.getAttribute("aria-label")) || clean(l?.textContent) || clean(el.placeholder) || clean(el.name || el.id);
  };
  return deep(document, "[data-matrix-filled], [data-matrix-resume]").map((el) => ({
    label: label(el).slice(0, 140),
    type: el.type || el.tagName.toLowerCase(),
    value: el.type === "checkbox" || el.type === "radio" ? (el.checked ? "checked" : "unchecked") : el.tagName === "SELECT" ? clean(el.selectedOptions[0]?.text) : el.type === "file" ? [...(el.files || [])].map((f) => f.name).join(",") : clean(el.value).slice(0, 140),
  }));
}

const allowed = makeGuard([]);
const egress = await startEgress({ allowHosts: [], onRefuse: (r) => console.log(`  egress refused ${r.host}:${r.port}: ${r.why}`) });
const browser = await chromium.launch({ args: ["--disable-dev-shm-usage", ...egress.chromiumArgs] });
const results = [];
let n = 0;
for (const [vendor, url] of targets) {
  const id = `${process.env.PROBE_RUN ? `${process.env.PROBE_RUN}-` : ""}${String(++n).padStart(2, "0")}-${vendor.toLowerCase().replace(/[^a-z]+/g, "")}`;
  const r = { id, vendor, url, startedAt: new Date().toISOString(), submitted: false };
  const t0 = Date.now();
  const ctx = await guardedContext(browser, allowed);
  await ctx.routeWebSocket(/.*/, (ws) => ws.close()).catch(() => {});
  try {
    let page = await ctx.newPage();
    page.setDefaultTimeout(25_000);
    await open(page, url);
    r.title = (await page.title()).slice(0, 120);
    const viaApply = await applyEmail(page);
    r.emails = (await emailRoutes(page, viaApply)).map((e) => e.email);
    r.openedFormAddress = await toForm(page);
    let { frame, fields, ready } = await formFrame(page);
    let wall = await findWall(page, frame, fields);
    if (!wall && !ready && !viaApply) {
      const opened = await clickApply(ctx, page);
      r.clickedApply = !!opened;
      if (opened) page = opened;
      ({ frame, fields } = await formFrame(page));
      wall = await findWall(page, frame, fields);
    }
    r.finalUrl = page.url().split("?")[0].slice(0, 200);
    r.formInFrame = frame !== page.mainFrame() ? new URL(frame.url()).hostname : null;
    const found = await detectAdapter(page, frame, url);
    r.detected = { adapter: found.adapter.id, by: found.by, mode: found.adapter.mode, matchesExpected: found.adapter.name === vendor || (vendor === "Breezy HR" && found.adapter.id === "custom") };
    r.fields = fields;
    r.wall = wall ? { code: wall.code, provider: wall.provider ?? null, reason: wall.reason } : null;
    r.botBlock = fields < 2 ? await findBlock(page) : null;
    // a country / data-consent step before the form is the candidate's (as in main.mjs)
    const gate = !wall && fields < 4 ? await findGate(page, frame) : null;
    r.gate = gate ? { country: !!gate.country, consent: !!gate.consent, reason: gateReason(gate, new URL(page.url()).hostname) } : null;
    r.captcha = await captchaIn(page, frame);
    const before = await frame.evaluate(formState, "").catch(() => null);
    r.requiredOnPage = before?.required ?? [];
    r.submitButton = before?.submit ?? null;
    await page.screenshot({ path: `/out/${id}-before.png`, fullPage: false }).catch(() => {});

    // From here on nothing leaves the browser.
    await ctx.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.route("**/*", (route) => route.abort());
    await ctx.setOffline(true);
    r.networkCutBeforeFill = true;

    if (wall) r.outcome = "login_required";
    else if (r.botBlock) r.outcome = `bot_blocked (not bypassed): ${r.botBlock}`;
    else if (found.adapter.mode === "assisted") r.outcome = "candidate_assisted (not filled, as in production)";
    else if (r.gate) r.outcome = "consent_gate (the candidate's step: not answered, not filled)";
    else if (fields < 2) r.outcome = "no_form";
    else {
      const done = await fillSteps(page, frame, { fields: FIELDS, resume: PDF }, { multiStep: found.adapter.multiStep, values: Object.values(PROFILE) });
      frame = done.frame;
      const fill = done.fill;
      await page.waitForTimeout(600);
      const state = await frame.evaluate(formState, PDF.name);
      const v = verdict({ fill, state, captcha: r.captcha ? "pending" : "none", uploads: fill.uploads, offline: true, errorsBefore: fill.errorsBefore });
      r.steps = done.steps;
      r.stepStop = done.stop?.code ?? null;
      r.filled = fill.filled.map(({ label, key, how }) => ({ label: label.slice(0, 140), key, how }));
      r.left = fill.left;
      r.requiredLeft = fill.requiredLeft;
      r.asks = fill.asks.map((a) => ({ label: a.label.slice(0, 140), kind: a.kind }));
      r.resume = { field: fill.resumeField || state.resume.box, given: fill.resume, problem: fill.resumeProblem ?? null, verdict: v.resume };
      r.readiness = { ready: v.ready, blockers: v.blockers.map((b) => b.code), submit: state.submit };
      r.values = await frame.evaluate(filledValues).catch(() => []);
      r.outcome = v.ready ? (r.captcha ? "ready_except_robot_check" : "ready") : `not_ready: ${v.blockers.map((b) => b.code).join(",")}`;
    }
    await page.screenshot({ path: `/out/${id}-after.png`, fullPage: true }).catch(() => {});
  } catch (e) {
    r.outcome = "error";
    r.error = String(e.message).split("\n")[0].slice(0, 240);
  } finally {
    await ctx.close().catch(() => {});
  }
  r.ms = Date.now() - t0;
  results.push(r);
  console.log(`${id} ${vendor}: ${r.detected?.adapter ?? "-"} | fields ${r.fields ?? "-"} | ${r.outcome}${r.error ? ` (${r.error})` : ""}`);
  writeFileSync(`/out/${id}.json`, JSON.stringify(r, null, 2));
}
writeFileSync(`/out/${process.env.PROBE_RUN ? `${process.env.PROBE_RUN}-` : ""}summary.json`, JSON.stringify({ at: new Date().toISOString(), profile: "synthetic (example.com)", submitted: 0, adapters: results.map((r) => r.detected?.adapter), results }, null, 2));
await browser.close();
egress.close();
console.log(`\n${results.length} forms probed, 0 submitted`);
