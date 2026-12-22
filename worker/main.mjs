/**
 * MATRIX cloud browser worker (Phase G).
 *
 * Asks the API for work, opens the company's apply page in headless
 * Chromium, fills it with the candidate's approved answers (the same filler
 * as the browser extension) and posts a screenshot after every action.
 *
 * - task "fill": stop at the filled form; the candidate approves the screenshot.
 * - task "submit": fill again, check the same fields were filled and the
 *   form is ready, tell the API we're about to submit (it refuses if the
 *   candidate cancelled), press Submit once, and report the evidence: a
 *   click is never reported as an application.
 *
 * "Ready" is judged by readiness.mjs, never by fields filled alone: nothing
 * required missing or refused, consent given, the resume on the form, and a
 * Submit button that works. A sign-in page is reported as one, with the
 * company's own address for applications when the page gives it.
 *
 * With the candidate's consent to AI help, the API has Gemini read some of
 * the screenshots (POST /look): to find the Apply button when the usual
 * words don't match, to check the filled form before the candidate approves
 * it, and to read the page after Submit. The API checks each answer against
 * the page's own text; without AI the worker works as before.
 *
 * An "I'm not a robot" check is never answered by MATRIX: at submit, the
 * candidate ticks it in a live view of this browser (frames go to the API,
 * the candidate's clicks come back), and Submit is pressed once it passes.
 *
 * It never logs in, solves captchas or opens private addresses: every
 * connection Chromium makes goes through egress.mjs.
 */
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { makeGuard } from "./guard.mjs";
import { startEgress } from "./egress.mjs";
import { VIEW, CODE_BOX, applyEmail, captchaIn, captchaPassed, captchaToView, checkForm, checkReady, clickApply, emailRoutes, fillSteps, findBlock, findGate, findWall, formFrame, gateReason, guardedContext, open, pressSubmit, readyAfterCheck, toForm } from "./forms.mjs";
import { emailFromUrl } from "./readiness.mjs";
import { Pipeline, detectAdapter, stopState } from "./adapters.mjs";
import { matrixFill } from "./fill.js";

const API = (process.env.MATRIX_API ?? "http://api:8080").replace(/\/+$/, "");
const TOKEN = process.env.WORKER_TOKEN ?? "";
const ALLOW_HOSTS = (process.env.WORKER_ALLOW_HOSTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const allowed = makeGuard(ALLOW_HOSTS);
const IDLE_MS = 1000;
const MAX_SHOT = 2_500_000;
/** How long the candidate has to finish an "I'm not a robot" check. */
const HUMAN_MS = Number(process.env.HUMAN_CHECK_SECONDS ?? 240) * 1000;
/** How often an idle worker asks whether the nightly form check is due (the API decides). */
const CANARY_POLL_MS = Number(process.env.CANARY_POLL_MINUTES ?? 10) * 60_000;
const CANARY_FIRST_MS = Number(process.env.CANARY_FIRST_SECONDS ?? 120) * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

if (TOKEN.length < 32) {
  console.error("WORKER_TOKEN (32+ characters) is required");
  process.exit(1);
}

async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  return { status: res.status, data };
}

async function screenshot(page) {
  let buf = await page.screenshot({ type: "jpeg", quality: 55, fullPage: true }).catch(() => null);
  if (!buf || buf.length > MAX_SHOT) buf = await page.screenshot({ type: "jpeg", quality: 50 }).catch(() => null);
  return buf && buf.length <= MAX_SHOT ? buf.toString("base64") : undefined;
}

/* ------------------------------------------------------- readiness audit */
/**
 * The nightly readiness check of the apply forms: one at a time, so a
 * candidate's run never waits for more than one. Each form is filled with a
 * made-up profile after its browser was cut off from the network; nothing
 * is sent or submitted (forms.mjs, checkForm). The API keeps the results,
 * compares them with the last ones and reports what changed.
 */
async function canary(browser, { targets, fields }) {
  for (const t of targets) {
    const r = await Promise.race([checkForm(browser, t, fields, allowed), sleep(90_000).then(() => ({ status: "failed", codes: ["timeout"], problem: "timed out" }))]);
    const result = { target: t.target, ats: t.ats, jobId: t.jobId, url: t.url, opened: false, fields: 0, filled: 0, requiredLeft: [], captcha: false, ...r };
    log(`readiness ${t.target}: ${r.status}${r.codes?.length ? ` (${r.codes.join(", ")})` : ""}`);
    const res = await api("POST", "/api/worker/canary", { results: [result] });
    for (const a of res.data?.alerts ?? []) log(`readiness alert: ${a}`);
    if (res.status !== 200) {
      log(`readiness ${t.target}: the API didn't store it (${res.status})`);
      return false; // it would hand out the same one again: wait for the next poll
    }
  }
  return true;
}

/* ------------------------------------------------------------------ work */
async function work(browser, job) {
  const { runId, task } = job;
  /** Posts a step; returns its seq when it carries a screenshot. */
  const step = async (kind, title, detail, page, live = false) => {
    const shot = page ? await screenshot(page) : undefined;
    const r = await api("POST", `/api/worker/runs/${runId}/step`, { kind, title, detail, screenshot: shot, live });
    return shot && r.status === 200 ? r.data.seq : null;
  };
  /** Asks the API to have the AI read the screenshot of step `seq`; null without AI. */
  const look = async (purpose, seq, page) => {
    if (seq == null) return null;
    const pageText = await page.evaluate(() => document.body?.innerText ?? "").catch(() => "");
    const r = await api("POST", `/api/worker/runs/${runId}/look`, { purpose, seq, pageText: pageText.slice(0, 6000) }).catch(() => null);
    return r?.status === 200 && !r.data?.skipped ? r.data : null;
  };
  // The application's path through the states (adapters.mjs), and what this
  // run measured, for the ATS-wise analytics. Counts and states only: no
  // answers, no page text.
  const started = Date.now();
  const pipe = new Pipeline({ start: task === "fill" ? "MATCHED" : "APPROVED", approved: task !== "fill" });
  const metrics = { adapter: null, detectedBy: null, steps: 0, fields: 0, understood: 0, filled: 0, left: 0, requiredLeft: 0, resumeAsked: false, resumeVerified: false, multiStep: false, fieldRecords: [] };
  /** The state a result ends in; a move the table refuses is recorded, not hidden. */
  const finalState = (body) => {
    const o = body.outcome;
    if (o === "filled") return "APPROVAL_REQUIRED";
    if (o === "submitted") return "SUBMITTED_CONFIRMED";
    if (o === "unconfirmed") return pressed ? "SUBMITTED_UNCONFIRMED" : null;
    if (o === "rejected") return "SUBMISSION_FAILED";
    if (o === "auth_required") return "LOGIN_REQUIRED";
    if (pressed) return "SUBMISSION_UNKNOWN";
    return body.code ? stopState(body.code) : null;
  };
  const result = (body) => {
    const end = finalState(body);
    if (end && pipe.state !== end) {
      try {
        pipe.to(end, body.code);
      } catch (e) {
        metrics.stateError = String(e.message).slice(0, 120);
      }
    }
    return api("POST", `/api/worker/runs/${runId}/result`, { ...body, metrics: { ...metrics, task, ms: Date.now() - started, state: pipe.state, states: pipe.trace() } });
  };
  /**
   * The candidate ticks "I'm not a robot" in a live view of this page.
   * Returns true once it passed, false when time ran out, "stopped" when
   * the candidate stopped the run.
   */
  const humanCheck = async (page, frame = page.mainFrame(), kind = "captcha") => {
    await frame.evaluate(captchaToView);
    await sleep(500);
    if (kind === "text") {
      await step(
        "observe",
        "Type the code from the picture",
        "The company's form shows a picture code only you may answer. Type the characters you see in the live view into the box under it, and press Send. I'll press Submit right after.",
        page,
        true,
      );
    } else {
      await step(
        "observe",
        "Tick “I'm not a robot”",
        "The company's form has a check only you may answer. Tick it in the live view below, and solve any picture puzzle it shows. I'll press Submit as soon as it's accepted.",
        page,
        true,
      );
    }
    const end = Date.now() + HUMAN_MS;
    while (Date.now() < end) {
      if (await frame.evaluate(captchaPassed).catch(() => false)) return true;
      const buf = await page.screenshot({ type: "jpeg", quality: 60 }).catch(() => null);
      if (!buf) return false;
      const r = await api("POST", `/api/worker/runs/${runId}/live`, { screenshot: buf.toString("base64") }).catch(() => null);
      if (r?.status === 409) return "stopped";
      const clicks = r?.data?.clicks ?? [];
      for (const c of clicks) {
        await page.mouse.click(Math.round(c.x * VIEW.width), Math.round(c.y * VIEW.height));
        await sleep(200);
      }
      // What the candidate typed goes into the picture-code box, or wherever
      // they clicked last. MATRIX never reads the picture itself.
      const texts = r?.data?.texts ?? [];
      for (const t of texts) {
        const box = frame.locator(CODE_BOX).first();
        if (kind === "text" && (await box.count())) await box.fill(String(t).slice(0, 40));
        else await page.keyboard.type(String(t).slice(0, 40), { delay: 40 });
      }
      await sleep(clicks.length || texts.length ? 400 : 700);
    }
    return false;
  };
  let pressed = false;

  const ctx = await guardedContext(browser, allowed);
  try {
    const refused = await allowed.why(job.applyUrl);
    if (refused === "unresolved") {
      // a dead link, not a refusal: say so, so the student looks elsewhere
      const host = new URL(job.applyUrl).hostname;
      return await result({ outcome: "blocked", reason: `The job link's site (${host}) has no address on the internet right now, so its page couldn't be opened. The posting may have moved or the site may be down: look for the job on the company's careers page.` });
    }
    if (refused) {
      return await result({ outcome: "blocked", reason: "MATRIX's browser doesn't open this address." });
    }
    let page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await open(page, job.applyUrl);
    const host = new URL(page.url()).hostname;
    let openedSeq = await step("act", `Opened ${host}`, (await page.title()).slice(0, 200) || undefined, page);
    if (await toForm(page)) openedSeq = await step("act", "Opened the application form", undefined, page);

    // Where the company takes applications by email, if this page says so.
    const viaApply = await applyEmail(page);
    let emails = await emailRoutes(page, viaApply);
    let { frame, fields, ready } = await formFrame(page);
    let wall = await findWall(page, frame, fields);
    if (!wall && !ready && viaApply) wall = { code: "auth_required", provider: "email", reason: "The company's Apply button writes an email instead of opening a form." };
    if (!wall && !ready) {
      // a job page: the form is behind an Apply button or link
      let opened = await clickApply(ctx, page);
      let found = "Clicked Apply";
      let how;
      if (!opened) {
        // Not the usual words: the AI reads the page for the button that opens the form.
        const seen = await look("find_form", openedSeq, page);
        if (seen?.button) {
          opened = await clickApply(ctx, page, seen.button);
          found = `Clicked “${seen.button}”`.slice(0, 200);
          how = "Gemini found this button on the screenshot.";
        }
      }
      if (opened) {
        page = opened;
        await step("act", found, how, page);
      }
      ({ frame, fields } = await formFrame(page));
      wall = await findWall(page, frame, fields);
      const composed = emailFromUrl(page.url()); // Apply opened Gmail's compose page
      if (composed && !emails.some((e) => e.email === composed)) emails = [{ email: composed, source: "apply_link", context: "The job's Apply button writes to this address.", page: job.applyUrl }, ...emails].slice(0, 5);
    }
    const found = await detectAdapter(page, frame, job.applyUrl);
    const adapter = found.adapter;
    metrics.adapter = adapter.id;
    metrics.detectedBy = found.by;
    metrics.fields = fields;
    if (wall) {
      await step("observe", "The company asks you to sign in", wall.reason, page);
      return await result({ outcome: "auth_required", code: "auth_required", provider: wall.provider, reason: wall.reason, emails, page: page.url().split("?")[0] });
    }
    if (adapter.mode === "assisted") {
      // Login-heavy systems stay with the candidate until tests show more is safe.
      const reason = `${adapter.name} forms are filled by you, with the MATRIX extension: ${adapter.limitations[0]}`;
      await step("observe", "Over to you on this site", reason, page);
      return await result({ outcome: "blocked", code: "assisted_ats", reason, emails });
    }
    const block = fields < 2 && (await findBlock(page));
    if (block) {
      const reason = `The site refused an automated browser (it said “${block.slice(0, 80)}”), and MATRIX doesn't get around that. Nothing was submitted.`;
      await step("observe", "The site blocked the browser", reason, page);
      return await result({ outcome: "blocked", code: "bot_blocked", reason, emails });
    }
    const gate = fields < 4 && (await findGate(page, frame));
    if (gate) {
      const reason = gateReason(gate, new URL(page.url()).hostname);
      await step("observe", "The company asks for your consent first", reason, page);
      return await result({ outcome: "blocked", code: "consent_gate", reason, emails });
    }
    if (fields < 2) {
      const reason = "I couldn't find the application form on the page.";
      await step("observe", "Stopped here", reason, page);
      return await result({ outcome: "blocked", code: "no_form", reason, emails });
    }
    if (frame !== page.mainFrame()) await step("observe", "The form is embedded in the page", `It's served by ${new URL(frame.url()).hostname}.`.slice(0, 200));
    pipe.to("FORM_REACHED", adapter.id);
    // Understood: how many of its fields the candidate's answers can fill (a dry run: nothing typed).
    const plan = await frame.evaluate(matrixFill, { fields: job.fields, dryRun: true }).catch(() => null);
    metrics.understood = plan ? new Set(plan.filled.map((f) => f.label)).size : 0;
    pipe.to("FORM_UNDERSTOOD", `${fields} fields`);
    pipe.to("FILLING", "step 1");
    metrics.steps = 1;

    const post = (path, body) => api("POST", `/api/worker/runs/${runId}/${path}`, body).catch(() => null);
    const fillOptions = {
      fields: job.fields,
      resume: job.resume,
      resumeAlt: job.resumeAlt,
      // Labels no rule knows: the API asks the AI which saved answer each
      // means (with the candidate's consent; at submit, the same answer as
      // at fill). Values still come only from the candidate's answers.
      labels: async (labels) => {
        const m = await post("labels", { labels });
        return m?.status === 200 ? m.data?.mapping : {};
      },
      // Required free-text questions ("Why do you want to join us?"): the API
      // may draft answers from the profile and the job, checked, with consent.
      // Kept on the run, so the submit task types the same text that was approved.
      drafts: async (questions) => {
        const d = await post("drafts", { questions });
        return d?.status === 200 ? d.data?.answers : {};
      },
    };
    const done = await fillSteps(page, frame, fillOptions, {
      multiStep: adapter.multiStep,
      values: job.fields.map((f) => f.value),
      onStep: async (n, next) => {
        metrics.multiStep = true;
        metrics.steps = n;
        pipe.to("FILLING", `step ${n}`);
        await step("act", `Pressed “${next}”`, `Step ${n} of the form. Nothing has been sent to the company.`, page);
      },
    });
    frame = done.frame;
    let r = done.fill;
    let v;
    const resumeName = r.resumeName;
    if (done.stop) {
      await step("observe", done.stop.code === "step_saves_data" ? "Stopped at a step that saves" : "Stopped here", done.stop.reason, page);
      return await result({ outcome: "blocked", code: done.stop.code, reason: done.stop.reason, emails });
    }
    pipe.to("FILLED", `${r.filled.length} fields`);
    metrics.filled = new Set(r.filled.map((f) => f.label)).size;
    metrics.requiredLeft = r.requiredLeft?.length ?? 0;
    metrics.left = r.left?.length ?? 0;
    // Keep only field metadata and provenance, never the candidate's value.
    // This supports audits and per-ATS metrics without storing form answers.
    metrics.fieldRecords = [
      ...r.filled.map((f) => ({ label: f.label, key: f.key, source: f.how, result: "filled" })),
      ...r.left.map((label) => ({ label, source: "none", result: "left_blank" })),
    ].slice(0, 200);
    for (const f of r.filled) {
      const title = f.key === "consent" ? `Ticked “${f.label}”` : f.key === "consent_refused" ? `Answered No to “${f.label}”` : `Filled ${f.label}`;
      const how = f.key.startsWith("ai_")
        ? "AI wrote this answer from your profile and the job. Read it before you approve."
        : f.how === "ai"
          ? "AI matched this question to your saved answer."
          : f.how === "saved"
            ? "Your own answer to this question."
            : f.key === "consent"
              ? "You allowed this in Settings → Application answers."
              : undefined;
      await step("act", title.slice(0, 200), how);
    }
    const filledKeys = [...new Set(r.filled.map((f) => f.key))].sort();
    const captchaKind = await captchaIn(page, frame);
    const captcha = !!captchaKind;
    v = await checkReady(page, frame, r, { resumeName, captcha: captcha ? "pending" : "none" });
    metrics.resumeAsked = v.resume !== "not asked for";
    metrics.resumeVerified = metrics.resumeAsked && v.resume !== "missing" && !/not confirmed/.test(v.resume);
    if (r.resume) {
      const note = r.usedAlt ? "This form doesn't take Word files, so I attached the PDF you uploaded instead of the tailored resume." : "";
      const checked = v.resume === "missing" || /not confirmed/.test(v.resume) ? "" : `Checked: ${v.resume}.`;
      await step("act", "Attached your resume", `${note} ${checked}`.trim() || undefined);
    }
    const report = {
      filled: r.filled.map(({ label, key, how }) => ({ label, key, how })),
      left: r.left,
      page: page.url(),
      resumeAlt: r.usedAlt,
      captcha,
      captchaKind,
      readiness: { ready: v.ready, checks: v.checks, blockers: v.blockers, resume: v.resume, submit: v.submit?.text ?? null },
    };
    /** Reports why it stopped; questions the candidate can answer go with it. */
    const stop = async (reason, code, extra = {}) => {
      await step("observe", "Stopped here", reason, page);
      return await result({ outcome: "blocked", code, reason, ...report, ...extra });
    };
    if (v.ready) pipe.to("VALIDATED");
    if (!v.ready) {
      const code = v.blockers[0].code;
      const asks = r.asks.filter((a) => a.label);
      const onlyAnswers = v.blockers.every((b) => b.code === "required" || b.code === "consent" || b.code === "submit_disabled");
      const help = code === "required" ? " Add them in Settings → Application answers, or fill them yourself." : "";
      return await stop(v.blockers.map((b) => b.detail).join(" ").slice(0, 900) + help, code, onlyAnswers ? { requiredLeft: r.requiredLeft, asks } : {});
    }
    if (task === "fill") {
      const seq = await step(
        "observe",
        "Here's the filled form",
        `${r.filled.length} fields filled${r.resume ? ", resume attached" : v.resume === "not asked for" ? " (this form doesn't ask for a resume)" : ""}, and its “${v.submit.text}” button ${captcha ? "waits only for its robot check, which you'll do when you submit" : "works"}. Nothing submitted.`,
        page,
      );
      await look("filled", seq, page); // the API adds the AI's check to the live screen
      return await result({ outcome: "filled", ...report });
    }

    // task "submit": the form must be filled exactly as the candidate saw it
    const approved = [...new Set(job.approved ?? [])].sort();
    if (JSON.stringify(approved) !== JSON.stringify(filledKeys)) return await stop("The form isn't the same as the one you approved, so I didn't submit it.", "changed");
    if (captcha) {
      pipe.to("CAPTCHA_REQUIRED", captchaKind);
      const passed = await humanCheck(page, frame, captchaKind);
      if (passed === "stopped") {
        log(`run ${runId}: stopped during the robot check`);
        return; // nothing pressed
      }
      if (!passed) return await stop("The “I'm not a robot” check wasn't finished in time, so nothing was submitted.", "captcha_timeout");
      // The page may have changed: Submit switched on, or fields reset.
      const again = await readyAfterCheck(page, frame, r, { resumeName });
      if (!again.ready) return await stop(`The check passed, but the form isn't ready: ${again.blockers.map((b) => b.detail).join(" ")} Nothing was submitted.`.slice(0, 900), again.blockers[0].code);
      await step("act", "The check passed", "Pressing the company's Submit button now.", page);
    }
    const go = await api("POST", `/api/worker/runs/${runId}/submitting`);
    if (go.status !== 200) {
      log(`run ${runId}: not submitting (${go.status})`);
      return; // cancelled meanwhile, or already sent once: nothing pressed
    }
    pressed = true;
    pipe.to("SUBMITTING");
    const o = await pressSubmit(page, frame);
    const afterSeq = await step("observe", "The page after Submit", o.evidence?.text ?? o.text, page);
    if (o.status !== "verified" && o.status !== "needs_code") {
      // The usual wording isn't there: the AI reads the page. Its answer only
      // counts with a sentence the page really shows (checked by the API) and
      // didn't show before Submit.
      const seen = await look("after_submit", afterSeq, page);
      if (seen?.outcome === "submitted" && seen.quote && !o.before.text.includes(seen.quote)) {
        o.status = "verified";
        o.evidence = { kind: "ai_read", text: seen.quote.slice(0, 200), url: page.url() };
        await step("think", "AI read the confirmation", `Gemini read the page: “${seen.quote}”`.slice(0, 2000));
      } else if (seen?.outcome === "error" && seen.quote) {
        o.status = "rejected";
        o.text = `The page shows: ${seen.quote}`;
      }
    }
    if (o.status === "verified") return await result({ outcome: "submitted", reason: o.evidence.text, evidence: o.evidence, ...report });
    return await result({ outcome: o.status === "rejected" ? "rejected" : "unconfirmed", reason: o.text, ...report });
  } catch (e) {
    log(`run ${runId}: ${e.message}`);
    const reason = `The page didn't load or respond as expected (${String(e.message).split("\n")[0].slice(0, 160)}).`;
    // After the press nobody knows whether the company got it: "unknown",
    // never retried. Before it, nothing was sent.
    await result({ outcome: pressed ? "unknown" : "blocked", reason });
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * The container's health check reads this file's age (docker-compose.yml).
 * A timer writes it, so a long form task keeps it fresh and only a hung
 * process (a blocked event loop) lets it go stale. A loop that stops asking
 * for work is the API's "cloud browser silent" alert (server/src/alerts.rs).
 */
const HEARTBEAT = process.env.WORKER_HEARTBEAT_FILE ?? "/tmp/matrix-worker-heartbeat";
function beat() {
  try {
    writeFileSync(HEARTBEAT, String(Date.now()));
  } catch {
    // a read-only /tmp only costs the health check
  }
}
setInterval(beat, 30_000).unref();

async function main() {
  // Every connection the browser makes goes through the egress proxy, which
  // refuses private and reserved addresses and connects to the one it checked.
  const egress = await startEgress({ allowHosts: ALLOW_HOSTS, onRefuse: (r) => log(`egress refused ${r.host}:${r.port}: ${r.why}`) });
  const browser = await chromium.launch({ args: ["--disable-dev-shm-usage", ...egress.chromiumArgs] });
  // Without its browser every claim would fail: start over (Docker restarts it).
  browser.on("disconnected", () => {
    log("the browser closed; restarting");
    process.exit(1);
  });
  log(`worker ready, asking ${API} for work`);
  let canaryAt = Date.now() + CANARY_FIRST_MS;
  for (;;) {
    beat();
    try {
      const { status, data } = await api("POST", "/api/worker/claim");
      if (status === 200 && data) {
        log(`run ${data.runId}: ${data.task} ${data.applyUrl}`);
        await work(browser, data);
        continue;
      }
      if (status !== 204) log(`claim answered ${status}`);
      // Idle: is the nightly form check due? (Candidates' work comes first.)
      if (Date.now() >= canaryAt) {
        canaryAt = Date.now() + CANARY_POLL_MS;
        const c = await api("GET", "/api/worker/canary");
        if (c.status === 200 && c.data?.due) {
          // The API hands out a few at a time; the next come right after any candidate's work.
          if (await canary(browser, c.data)) canaryAt = Date.now() + IDLE_MS;
        }
      }
    } catch (e) {
      log(`API unreachable: ${e.message}`);
    }
    await sleep(IDLE_MS);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
