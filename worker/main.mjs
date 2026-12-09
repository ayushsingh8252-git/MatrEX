/**
 * MATRIX cloud browser worker (Phase G).
 *
 * Asks the API for work, opens the company's apply page in headless
 * Chromium, fills it with the candidate's approved answers (the same filler
 * as the browser extension) and posts a screenshot after every action.
 *
 * - task "fill": stop at the filled form; the candidate approves the screenshot.
 * - task "submit": fill again, check the same fields were filled, tell the
 *   API we're about to submit (it refuses if the candidate cancelled), press
 *   Submit once, and report what the page said.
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
 * It never logs in, solves captchas or opens private addresses.
 */
import { chromium } from "playwright";
import { matrixFill } from "./fill.js";
import { makeGuard } from "./guard.mjs";

const API = (process.env.MATRIX_API ?? "http://api:8080").replace(/\/+$/, "");
const TOKEN = process.env.WORKER_TOKEN ?? "";
const allowed = makeGuard((process.env.WORKER_ALLOW_HOSTS ?? "").split(",").map((s) => s.trim()).filter(Boolean));
const IDLE_MS = 1000;
const MAX_SHOT = 2_500_000;
const VIEW = { width: 1280, height: 900 };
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

/* ------------------------------------------------- page checks (in page) */
function pageBlockers() {
  const shown = (el) => {
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && el.getClientRects().length > 0;
  };
  if ([...document.querySelectorAll("input[type=password]")].some(shown)) return "The page asks you to sign in, and MATRIX doesn't sign in for you.";
  return null;
}
/** A visible check only a person may answer ("I'm not a robot"); invisible scoring badges don't count. */
function captchaOn() {
  const seen = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 30 && r.height > 30 && s.display !== "none" && s.visibility !== "hidden";
  };
  const frames = [...document.querySelectorAll("iframe")].filter(seen).map((f) => f.src || "");
  if (frames.some((u) => /recaptcha\/(api2|enterprise)\/anchor/.test(u) && !/size=invisible/.test(u))) return "recaptcha";
  if (frames.some((u) => /hcaptcha\.com/.test(u))) return "hcaptcha";
  if (frames.some((u) => /challenges\.cloudflare\.com/.test(u))) return "turnstile";
  return [...document.querySelectorAll(".g-recaptcha, .h-captcha, .cf-turnstile")].some(seen) ? "captcha" : null;
}
/** The check was passed: its widget put a token in the form. */
function captchaPassed() {
  return [...document.querySelectorAll("[name='g-recaptcha-response'], [name='h-captcha-response'], [name='cf-turnstile-response']")].some(
    (e) => (e.value || "").length > 10,
  );
}
function captchaToView() {
  const el = document.querySelector("iframe[src*='recaptcha/api2/anchor'], iframe[src*='recaptcha/enterprise/anchor'], iframe[src*='hcaptcha'], iframe[src*='challenges.cloudflare'], .g-recaptcha, .h-captcha, .cf-turnstile");
  el?.scrollIntoView({ block: "center" });
}
function fieldCount() {
  return [...document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=search]), textarea, select")].filter(
    (el) => el.getClientRects().length > 0,
  ).length;
}
/** Marks the form's submit button with data-matrix-submit; returns its text, or null. */
function markSubmit() {
  const visible = (el) => el.getClientRects().length > 0 && !el.disabled;
  const filled = [...document.querySelectorAll("input, textarea, select")].find((el) => el.value && el.type !== "hidden");
  const scope = filled?.closest("form") ?? document;
  const candidates = [...scope.querySelectorAll("button, input[type=submit]")].filter(visible);
  const pick =
    candidates.find((b) => b.type === "submit" && /submit|apply|send/i.test(b.textContent + " " + b.value)) ||
    candidates.find((b) => /^(submit|apply|send)( application| my application| now)?$/i.test((b.textContent || b.value).trim())) ||
    candidates.find((b) => b.type === "submit");
  if (!pick) return null;
  pick.setAttribute("data-matrix-submit", "1");
  return (pick.textContent || pick.value || "Submit").trim().slice(0, 60);
}
function outcome() {
  const text = document.body.innerText.replace(/\s+/g, " ");
  const ok = /(thank(s| you)[^.!]{0,80}(appl|interest|submi)[^.!]*[.!]?|application (has been |was )?(received|submitted|sent)[^.!]*[.!]?|successfully (submitted|applied)[^.!]*[.!]?|we('ve| have) received your application[^.!]*[.!]?)/i.exec(text);
  if (ok) return { submitted: true, text: ok[0].trim().slice(0, 200) };
  const invalid = [...document.querySelectorAll("[aria-invalid=true], .error, .invalid-feedback, .field-error")].map((e) => e.textContent.trim()).filter(Boolean);
  return { submitted: false, text: invalid.length ? `The page shows: ${invalid.slice(0, 3).join("; ").slice(0, 200)}` : "The page didn't say the application was received." };
}

/**
 * The page or frame that holds the form: the one with the most fields.
 * Career sites often embed their ATS's form in an iframe.
 */
async function formFrame(page) {
  let frame = page.mainFrame();
  let fields = await frame.evaluate(fieldCount).catch(() => 0);
  for (const f of page.frames()) {
    if (f === page.mainFrame()) continue;
    const n = await f.evaluate(fieldCount).catch(() => 0);
    if (n > fields) [frame, fields] = [f, n];
  }
  return { frame, fields };
}

const APPLY = /^\s*apply( now| for this (job|position|role))?\s*$/i;

/**
 * Clicks a job page's Apply button or link (the usual words, or exactly
 * `name`). Returns the page the form opened on (a popup, or the same page),
 * or null when there is no such button.
 */
async function clickApply(ctx, page, name) {
  const by = name ? { name, exact: true } : { name: APPLY };
  const apply = page.getByRole("button", by).or(page.getByRole("link", by)).first();
  if (!(await apply.count())) return null;
  const popup = ctx.waitForEvent("page", { timeout: 4_000 }).catch(() => null);
  await apply.click();
  const opened = (await popup) ?? page;
  await opened.waitForLoadState("domcontentloaded").catch(() => {});
  await opened.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  return opened;
}

/** A browser context that only reaches addresses the guard allows. */
async function guardedContext(browser) {
  const ctx = await browser.newContext({ viewport: VIEW, acceptDownloads: false, serviceWorkers: "block" });
  await ctx.route("**/*", async (route) => ((await allowed(route.request().url())) ? route.continue() : route.abort("blockedbyclient")));
  return ctx;
}

/* ---------------------------------------------------------------- canary */
/**
 * The nightly form check: opens one real apply form per ATS and company
 * site and runs the filler dry. Nothing is typed, ticked, attached or
 * submitted. The API compares each result with the last one and raises an
 * alert when a form stopped opening or lost fields.
 */
async function canary(browser, { targets, fields }) {
  const results = [];
  for (const t of targets) {
    const r = await Promise.race([checkForm(browser, t, fields), sleep(60_000).then(() => ({ problem: "timed out" }))]);
    results.push({ target: t.target, ats: t.ats, jobId: t.jobId, url: t.url, opened: false, fields: 0, filled: 0, requiredLeft: [], captcha: false, ...r });
    log(`canary ${t.target}: ${r.opened ? `${r.filled}/${r.fields} fields` : r.problem}`);
  }
  const res = await api("POST", "/api/worker/canary", { results });
  for (const a of res.data?.alerts ?? []) log(`canary alert: ${a}`);
}

async function checkForm(browser, t, fields) {
  const ctx = await guardedContext(browser);
  try {
    if (!(await allowed(t.url))) return { problem: "address refused" };
    let page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(t.url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
    let blocker = await page.evaluate(pageBlockers);
    let { frame, fields: n } = await formFrame(page);
    if (!blocker && n < 2) {
      const opened = await clickApply(ctx, page);
      if (opened) page = opened;
      blocker = await page.evaluate(pageBlockers);
      ({ frame, fields: n } = await formFrame(page));
    }
    if (!blocker && frame !== page.mainFrame()) blocker = await frame.evaluate(pageBlockers).catch(() => null);
    if (!blocker && n < 2) blocker = "no application form found";
    if (blocker) return { fields: n, problem: blocker.slice(0, 300) };
    const r = await frame.evaluate(matrixFill, { fields, dryRun: true });
    const captcha = !!((await page.evaluate(captchaOn)) || (frame !== page.mainFrame() && (await frame.evaluate(captchaOn).catch(() => null))));
    return { opened: true, fields: n, filled: r.filled.length, requiredLeft: r.requiredLeft, captcha };
  } catch (e) {
    return { problem: `page error: ${String(e.message).split("\n")[0].slice(0, 200)}` };
  } finally {
    await ctx.close().catch(() => {});
  }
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
  const result = (body) => api("POST", `/api/worker/runs/${runId}/result`, body);
  /**
   * The candidate ticks "I'm not a robot" in a live view of this page.
   * Returns true once it passed, false when time ran out, "stopped" when
   * the candidate stopped the run.
   */
  const humanCheck = async (page, frame = page.mainFrame()) => {
    await frame.evaluate(captchaToView);
    await sleep(500);
    await step(
      "observe",
      "Tick “I'm not a robot”",
      "The company's form has a check only you may answer. Tick it in the live view below, and solve any picture puzzle it shows. I'll press Submit as soon as it's accepted.",
      page,
      true,
    );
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
      await sleep(clicks.length ? 400 : 700);
    }
    return false;
  };
  let pressed = false;

  const ctx = await guardedContext(browser);
  try {
    if (!(await allowed(job.applyUrl))) {
      return await result({ outcome: "blocked", reason: "MATRIX's browser doesn't open this address." });
    }
    let page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(job.applyUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
    const host = new URL(page.url()).hostname;
    const openedSeq = await step("act", `Opened ${host}`, (await page.title()).slice(0, 200) || undefined, page);

    let blocker = await page.evaluate(pageBlockers);
    let { frame, fields } = await formFrame(page);
    if (!blocker && fields < 2) {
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
      blocker = await page.evaluate(pageBlockers);
      ({ frame, fields } = await formFrame(page));
    }
    if (!blocker && frame !== page.mainFrame()) blocker = await frame.evaluate(pageBlockers).catch(() => null);
    if (!blocker && fields < 2) blocker = "I couldn't find the application form on the page.";
    if (blocker) {
      await step("observe", "Stopped here", blocker, page);
      return await result({ outcome: "blocked", reason: blocker });
    }
    if (frame !== page.mainFrame()) await step("observe", "The form is embedded in the page", `It's served by ${new URL(frame.url()).hostname}.`.slice(0, 200));

    let r = await frame.evaluate(matrixFill, { fields: job.fields, resume: job.resume });
    if (r.unmatched.length) {
      // Labels no rule knows: the API asks the AI which saved answer each
      // means (with the candidate's consent; at submit, the same answer as
      // at fill). Values still come only from the candidate's answers.
      const m = await api("POST", `/api/worker/runs/${runId}/labels`, { labels: r.unmatched.slice(0, 30) }).catch(() => null);
      const mapping = m?.status === 200 ? m.data?.mapping ?? {} : {};
      if (Object.keys(mapping).length) {
        const again = await frame.evaluate(matrixFill, { fields: job.fields, resume: job.resume, mapping });
        r = { ...again, filled: [...r.filled, ...again.filled], resume: r.resume || again.resume };
      }
    }
    for (const f of r.filled) {
      const title = f.key === "consent" ? `Ticked “${f.label}”` : `Filled ${f.label}`;
      await step("act", title.slice(0, 200), f.how === "ai" ? "AI matched this question to your saved answer." : undefined);
    }
    if (r.resume) await step("act", "Attached your resume");
    const filledKeys = [...new Set(r.filled.map((f) => f.key))].sort();
    const captchaIn = async () => (await page.evaluate(captchaOn)) || (frame !== page.mainFrame() && (await frame.evaluate(captchaOn).catch(() => null)));
    const captcha = !!(await captchaIn());
    const report = { filled: r.filled.map(({ label, key }) => ({ label, key })), left: r.left, page: page.url(), captcha };

    if (r.requiredLeft.length) {
      const reason = `These required fields need answers MATRIX doesn't have: ${r.requiredLeft.join(", ")}. Add them in Settings → Application answers, or fill them yourself.`;
      await step("observe", "Stopped here", reason, page);
      return await result({ outcome: "blocked", reason, ...report });
    }
    if (task === "fill") {
      const seq = await step(
        "observe",
        "Here's the filled form",
        `${r.filled.length} fields filled${r.resume ? ", resume attached" : ""}. Nothing submitted.${captcha ? " The form has an “I'm not a robot” check, which you'll tick when you submit." : ""}`,
        page,
      );
      await look("filled", seq, page); // the API adds the AI's check to the live screen
      return await result({ outcome: "filled", ...report });
    }

    // task "submit": the form must be filled exactly as the candidate saw it
    const approved = [...new Set(job.approved ?? [])].sort();
    if (JSON.stringify(approved) !== JSON.stringify(filledKeys)) {
      const reason = "The form isn't the same as the one you approved, so I didn't submit it.";
      await step("observe", "Stopped here", reason, page);
      return await result({ outcome: "blocked", reason, ...report });
    }
    const button = await frame.evaluate(markSubmit);
    if (!button) {
      const reason = "I couldn't find the form's Submit button, so I didn't submit it.";
      await step("observe", "Stopped here", reason, page);
      return await result({ outcome: "blocked", reason, ...report });
    }
    if (captcha) {
      const passed = await humanCheck(page, frame);
      if (passed === "stopped") {
        log(`run ${runId}: stopped during the robot check`);
        return; // nothing pressed
      }
      if (!passed) {
        const reason = "The “I'm not a robot” check wasn't finished in time, so nothing was submitted.";
        await step("observe", "Stopped here", reason, page);
        return await result({ outcome: "blocked", reason, ...report });
      }
      await step("act", "The check passed", "Pressing the company's Submit button now.", page);
      await frame.evaluate(markSubmit); // the widget may have moved it
    }
    const go = await api("POST", `/api/worker/runs/${runId}/submitting`);
    if (go.status !== 200) {
      log(`run ${runId}: not submitting (${go.status})`);
      return; // cancelled meanwhile: nothing pressed
    }
    pressed = true;
    const nav = frame.waitForNavigation({ timeout: 10_000 }).catch(() => null);
    await frame.locator("[data-matrix-submit]").first().click();
    await nav;
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
    // An embedded form shows its confirmation in its frame, or the page moves on.
    let o = frame !== page.mainFrame() && !frame.isDetached() ? await frame.evaluate(outcome).catch(() => null) : null;
    if (!o?.submitted) {
      const onPage = await page.evaluate(outcome);
      if (onPage.submitted || !o) o = onPage;
    }
    const afterSeq = await step("observe", "The page after Submit", o.text, page);
    if (!o.submitted) {
      // The usual wording isn't there: the AI reads the page. Its answer only
      // counts with a sentence the page really shows (checked by the API).
      const seen = await look("after_submit", afterSeq, page);
      if (seen?.outcome === "submitted" && seen.quote) {
        o.submitted = true;
        o.text = seen.quote;
        await step("think", "AI read the confirmation", `Gemini read the page: “${seen.quote}”`.slice(0, 2000));
      } else if (seen?.outcome === "error" && seen.quote) {
        o.text = `The page shows: ${seen.quote}`;
        o.rejected = true;
      }
    }
    return await result({ outcome: o.submitted ? "submitted" : o.rejected ? "rejected" : "unconfirmed", reason: o.text, ...report });
  } catch (e) {
    log(`run ${runId}: ${e.message}`);
    const reason = `The page didn't load or respond as expected (${String(e.message).split("\n")[0].slice(0, 160)}).`;
    await result({ outcome: pressed ? "unconfirmed" : "blocked", reason });
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function main() {
  const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
  log(`worker ready, asking ${API} for work`);
  let canaryAt = Date.now() + CANARY_FIRST_MS;
  for (;;) {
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
          log(`canary: checking ${c.data.targets.length} apply forms (dry run, nothing typed or submitted)`);
          await canary(browser, c.data);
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
