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
 * It never logs in, solves captchas or opens private addresses.
 */
import { chromium } from "playwright";
import { matrixFill } from "./fill.js";
import { makeGuard } from "./guard.mjs";

const API = (process.env.MATRIX_API ?? "http://api:8080").replace(/\/+$/, "");
const TOKEN = process.env.WORKER_TOKEN ?? "";
const allowed = makeGuard((process.env.WORKER_ALLOW_HOSTS ?? "").split(",").map((s) => s.trim()).filter(Boolean));
const IDLE_MS = 2000;
const MAX_SHOT = 2_500_000;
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
  if (document.querySelector("iframe[src*='recaptcha'], iframe[src*='hcaptcha'], iframe[src*='turnstile'], .g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]"))
    return "The form has a captcha, which only a person should answer.";
  if ([...document.querySelectorAll("input[type=password]")].some(shown)) return "The page asks you to sign in, and MATRIX doesn't sign in for you.";
  return null;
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

/* ------------------------------------------------------------------ work */
async function work(browser, job) {
  const { runId, task } = job;
  /** Posts a step; returns its seq when it carries a screenshot. */
  const step = async (kind, title, detail, page) => {
    const shot = page ? await screenshot(page) : undefined;
    const r = await api("POST", `/api/worker/runs/${runId}/step`, { kind, title, detail, screenshot: shot });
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
  let pressed = false;

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: false, serviceWorkers: "block" });
  await ctx.route("**/*", async (route) => ((await allowed(route.request().url())) ? route.continue() : route.abort("blockedbyclient")));
  try {
    if (!(await allowed(job.applyUrl))) {
      return await result({ outcome: "blocked", reason: "MATRIX's browser doesn't open this address." });
    }
    let page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await page.goto(job.applyUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
    const host = new URL(page.url()).hostname;
    const openedSeq = await step("act", `Opened ${host}`, (await page.title()).slice(0, 200) || undefined, page);

    let blocker = await page.evaluate(pageBlockers);
    if (!blocker && (await page.evaluate(fieldCount)) < 2) {
      // a job page: the form is behind an Apply button or link
      let apply = page
        .getByRole("button", { name: /^\s*apply( now| for this (job|position|role))?\s*$/i })
        .or(page.getByRole("link", { name: /^\s*apply( now| for this (job|position|role))?\s*$/i }))
        .first();
      let found = "Clicked Apply";
      let how;
      if (!(await apply.count())) {
        // Not the usual words: the AI reads the page for the button that opens the form.
        const seen = await look("find_form", openedSeq, page);
        if (seen?.button) {
          const name = seen.button;
          apply = page.getByRole("button", { name, exact: true }).or(page.getByRole("link", { name, exact: true })).first();
          found = `Clicked “${name}”`.slice(0, 200);
          how = "Gemini found this button on the screenshot.";
        }
      }
      if (await apply.count()) {
        const popup = ctx.waitForEvent("page", { timeout: 4_000 }).catch(() => null);
        await apply.click();
        const opened = await popup;
        if (opened) page = opened;
        await page.waitForLoadState("domcontentloaded").catch(() => {});
        await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
        await step("act", found, how, page);
      }
      blocker = await page.evaluate(pageBlockers);
    }
    if (!blocker && (await page.evaluate(fieldCount)) < 2) blocker = "I couldn't find the application form on the page.";
    if (blocker) {
      await step("observe", "Stopped here", blocker, page);
      return await result({ outcome: "blocked", reason: blocker });
    }

    const r = await page.evaluate(matrixFill, { fields: job.fields, resume: job.resume });
    for (const f of r.filled) await step("act", `Filled ${f.label}`.slice(0, 200));
    if (r.resume) await step("act", "Attached your resume");
    const filledKeys = [...new Set(r.filled.map((f) => f.key))].sort();
    const report = { filled: r.filled.map(({ label, key }) => ({ label, key })), left: r.left, page: page.url() };

    if (r.requiredLeft.length) {
      const reason = `These required fields need answers MATRIX doesn't have: ${r.requiredLeft.join(", ")}. Add them in Settings → Application answers, or fill them yourself.`;
      await step("observe", "Stopped here", reason, page);
      return await result({ outcome: "blocked", reason, ...report });
    }
    if (task === "fill") {
      const seq = await step("observe", "Here's the filled form", `${r.filled.length} fields filled${r.resume ? ", resume attached" : ""}. Nothing submitted.`, page);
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
    const button = await page.evaluate(markSubmit);
    if (!button) {
      const reason = "I couldn't find the form's Submit button, so I didn't submit it.";
      await step("observe", "Stopped here", reason, page);
      return await result({ outcome: "blocked", reason, ...report });
    }
    const go = await api("POST", `/api/worker/runs/${runId}/submitting`);
    if (go.status !== 200) {
      log(`run ${runId}: not submitting (${go.status})`);
      return; // cancelled meanwhile: nothing pressed
    }
    pressed = true;
    const nav = page.waitForNavigation({ timeout: 10_000 }).catch(() => null);
    await page.locator("[data-matrix-submit]").first().click();
    await nav;
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
    const o = await page.evaluate(outcome);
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
  for (;;) {
    try {
      const { status, data } = await api("POST", "/api/worker/claim");
      if (status === 200 && data) {
        log(`run ${data.runId}: ${data.task} ${data.applyUrl}`);
        await work(browser, data);
        continue;
      }
      if (status !== 204) log(`claim answered ${status}`);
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
