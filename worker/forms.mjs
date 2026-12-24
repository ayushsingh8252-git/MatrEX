/**
 * Page helpers shared by the cloud browser worker (main.mjs), its nightly
 * form check, and the form probe (probe.mjs): finding the application form,
 * spotting sign-in walls and "I'm not a robot" checks, and a dry run of the
 * filler that types nothing.
 */
import { matrixFill } from "./fill.js";
import { advanceStep, nextOn } from "./adapters.mjs";
import { authSigns, authWall, botBlock, careerEmails, emailFromUrl, formState, judgeOutcome, pageProof, verdict, watchUploads } from "./readiness.mjs";

export const VIEW = { width: 1280, height: 900 };

/* ------------------------------------------------- page checks (in page) */
/** A visible check only a person may answer ("I'm not a robot"); invisible scoring badges don't count. */
export function captchaOn() {
  const seen = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 30 && r.height > 30 && s.display !== "none" && s.visibility !== "hidden";
  };
  const frames = [...document.querySelectorAll("iframe")].filter(seen).map((f) => f.src || "");
  if (frames.some((u) => /recaptcha\/(api2|enterprise)\/anchor/.test(u) && !/size=invisible/.test(u))) return "recaptcha";
  if (frames.some((u) => /hcaptcha\.com/.test(u))) return "hcaptcha";
  if (frames.some((u) => /challenges\.cloudflare\.com/.test(u))) return "turnstile";
  if ([...document.querySelectorAll(".g-recaptcha, .h-captcha, .cf-turnstile")].some(seen)) return "captcha";
  // A picture code: characters in an image, typed into a text box (Keka).
  const code = [...document.querySelectorAll("input[name*='captcha' i], input[id*='captcha' i], input[placeholder*='captcha' i]")].find(
    (i) => i.type !== "hidden" && i.getClientRects().length > 0 && !/response/i.test(i.name),
  );
  return code ? "text" : null;
}
/** The check was passed: its widget put a token in the form, or the picture code was typed. */
export function captchaPassed() {
  const token = [...document.querySelectorAll("[name='g-recaptcha-response'], [name='h-captcha-response'], [name='cf-turnstile-response']")].some(
    (e) => (e.value || "").length > 10,
  );
  const typed = [...document.querySelectorAll("input[name*='captcha' i], input[id*='captcha' i], input[placeholder*='captcha' i]")].some(
    (i) => i.type !== "hidden" && i.getClientRects().length > 0 && !/response/i.test(i.name) && (i.value || "").trim().length >= 1, // "10 + 6 =" has a two-character answer
  );
  return token || typed;
}
export function captchaToView() {
  const el = document.querySelector(
    "iframe[src*='recaptcha/api2/anchor'], iframe[src*='recaptcha/enterprise/anchor'], iframe[src*='hcaptcha'], iframe[src*='challenges.cloudflare'], .g-recaptcha, .h-captcha, .cf-turnstile, input[name*='captcha' i]:not([type=hidden]):not([name*='response' i]), input[id*='captcha' i]:not([type=hidden])",
  );
  el?.scrollIntoView({ block: "center" });
}
/** CSS for a picture-code text box, for typing the candidate's answer into it. */
export const CODE_BOX = "input[name*='captcha' i]:not([type=hidden]):not([name*='response' i]), input[id*='captcha' i]:not([type=hidden]), input[placeholder*='captcha' i]";
export function fieldCount() {
  const SEL = "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=search]), textarea, select";
  // also fields inside open shadow roots (forms drawn by web components)
  const deep = (root) => [...root.querySelectorAll(SEL), ...[...root.querySelectorAll("*")].filter((h) => h.shadowRoot).flatMap((h) => deep(h.shadowRoot))];
  return deep(document).filter((el) => el.getClientRects().length > 0).length;
}
/**
 * The page or frame that holds the form: the one with the most fields.
 * Career sites often embed their ATS's form in an iframe.
 */
export async function formFrame(page) {
  let frame = page.mainFrame();
  let fields = await frame.evaluate(fieldCount).catch(() => 0);
  for (const f of page.frames()) {
    if (f === page.mainFrame()) continue;
    const n = await f.evaluate(fieldCount).catch(() => 0);
    if (n > fields) [frame, fields] = [f, n];
  }
  // An application form has a file field or several fields; a newsletter or
  // search box (two fields) on a job page means the form is behind Apply.
  // A file field counts only next to visible fields: a closed "Apply now"
  // modal keeps its (styled, hidden) file input in the page.
  const file = await frame.evaluate(() => [...document.querySelectorAll("input[type=file]")].length > 0).catch(() => false);
  return { frame, fields, ready: fields >= 4 || (file && fields >= 2) };
}

/**
 * Opens a page, trying twice more after a network error (a dropped TLS
 * session, say). When the page's own scripts or styles are lost on the way
 * (a broken TLS record, a reset connection), the page draws but doesn't
 * work: a Keka job page came up unstyled and its Apply opened nothing,
 * reported as "no form" (FX-32). It is reloaded once. Requests the guard
 * refused (blocked by client) or the page itself cancelled don't count.
 */
export async function open(page, url) {
  let lost = 0;
  const onFail = (r) => {
    const why = r.failure()?.errorText ?? "";
    if (["script", "stylesheet"].includes(r.resourceType()) && !/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test(why)) lost++;
  };
  page.on("requestfailed", onFail);
  try {
    for (let i = 0; ; i++) {
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
        break;
      } catch (e) {
        if (i > 1 || !/net::ERR_/.test(String(e.message))) throw e;
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
    if (lost > 0) {
      await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => {});
      await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
    }
  } finally {
    page.off("requestfailed", onFail);
  }
  await settle(page, true);
}

/**
 * Pages built in the browser (Keka, say) can still be empty when loaded:
 * waits up to 6 s for a form, or (`orApply`) an Apply button, before the
 * worker decides there is neither.
 */
export async function settle(page, orApply = false) {
  await page
    .waitForFunction(
      ({ orApply, start }) => {
        const shown = (el) => el.getClientRects().length > 0;
        const fields = [...document.querySelectorAll("input:not([type=hidden]), textarea, select")].filter(shown).length;
        const words = new RegExp(start, "i");
        const apply = orApply && [...document.querySelectorAll("a, button")].some((el) => shown(el) && words.test(el.textContent || ""));
        return fields >= 4 || apply;
      },
      { orApply, start: APPLY_START.source },
      { timeout: 6_000, polling: 300 },
    )
    .catch(() => {});
}

// Apply buttons in English and in the other languages MATRIX has met on
// employers' pages (French SmartRecruiters pages say "Postuler"). Only the
// button's whole text counts, so "Apply filters" or "Postuler plus tard" don't.
const APPLY_WORDS =
  "apply( now| online| here| (to|for) ((this|the) )?(job|position|role|opening))?|i'?m interested" +
  "|postuler( maintenant| en ligne| à cette offre)?|postulez( maintenant)?|je postule|candidater|je suis intéressée?|je suis intéressé\\(e\\)" +
  "|(jetzt )?(online )?bewerben|solicitar( empleo)?|aplicar( ahora)?|postularme|postúlate|candidatar(-se)?|candidatar-me|candidati( ora)?|solliciteer( nu)?";
export const APPLY = new RegExp(`^\\s*(${APPLY_WORDS})\\s*$`, "i");
/** The start of an Apply button's text, for waiting until one is drawn (runs in the page). */
const APPLY_START = /^\s*(apply|postuler|postulez|je postule|candidater|bewerben|jetzt bewerben|solicitar|aplicar|candidatar|candidati|solliciteer)\b/i;

/**
 * Hosted job boards put the application form at its own address, and their
 * job page has a tab, not an Apply button: open the form directly.
 */
export function formAddress(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const path = u.pathname.replace(/\/+$/, "");
  if (u.hostname === "apply.workable.com" && /^\/[^/]+\/j\/[a-z0-9]+$/i.test(path)) return `${u.origin}${path}/apply/`;
  if (u.hostname === "jobs.lever.co" && /^\/[^/]+\/[0-9a-f-]{36}$/i.test(path)) return `${u.origin}${path}/apply`;
  if (u.hostname === "jobs.ashbyhq.com" && /^\/[^/]+\/[0-9a-f-]{36}$/i.test(path)) return `${u.origin}${path}/application`;
  return null;
}

/** After the job page loads: go to the form's own address when there is one. */
export async function toForm(page) {
  const direct = formAddress(page.url());
  if (!direct) return false;
  await open(page, direct);
  return true;
}

const applyButton = (page, name) => {
  const by = name ? { name, exact: true } : { name: APPLY };
  return page.getByRole("button", by).or(page.getByRole("link", by)).first();
};

/** The address the Apply link writes an email to, when that's what it does. */
export async function applyEmail(page) {
  const apply = applyButton(page);
  if (!(await apply.count().catch(() => 0))) return null;
  return emailFromUrl(await apply.evaluate((el) => el.closest("a")?.href ?? null).catch(() => null));
}

/**
 * Clicks a job page's Apply button or link (the usual words, or exactly
 * `name`). Returns the page the form opened on (a popup, or the same page),
 * or null when there is no such button.
 */
export async function clickApply(ctx, page, name) {
  const apply = applyButton(page, name);
  if (!(await apply.count())) return null;
  const before = { url: page.url(), fields: (await formFrame(page)).fields };
  const popup = ctx.waitForEvent("page", { timeout: 4_000 }).catch(() => null);
  try {
    await apply.click({ timeout: 10_000 });
  } catch (e) {
    // Still animating, or under a banner that never moves (seen on a
    // Recruitee page): Playwright waits for a clean click and times out. The
    // button's own click does what the candidate's would; it only opens the
    // form, it never sends anything.
    if (!/Timeout/i.test(String(e?.message))) throw e;
    await apply.evaluate((el) => (el.scrollIntoView({ block: "center" }), el.click()));
  }
  let opened = (await popup) ?? page;
  await opened.waitForLoadState("domcontentloaded").catch(() => {});
  await opened.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  await settle(opened);
  // A page drawn in the browser can show its Apply button before its script
  // listens, so the first click does nothing (a live Recruitee page, once in
  // three probes, 22 Dec 2026). Nothing opened, moved or appeared: click once
  // more. Apply only opens the form, so a second click can't send anything.
  const now = opened === page && page.url() === before.url ? await formFrame(page) : null;
  if (now && !now.ready && now.fields <= before.fields && (await apply.count().catch(() => 0))) {
    const again = ctx.waitForEvent("page", { timeout: 4_000 }).catch(() => null);
    await apply.evaluate((el) => (el.scrollIntoView({ block: "center" }), el.click())).catch(() => {});
    opened = (await again) ?? page;
    await opened.waitForLoadState("domcontentloaded").catch(() => {});
    await opened.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
    await settle(opened);
  }
  return opened;
}

/** A browser context that only reaches addresses the guard allows. */
export async function guardedContext(browser, allowed) {
  const ctx = await browser.newContext({ viewport: VIEW, acceptDownloads: false, serviceWorkers: "block" });
  await ctx.route("**/*", async (route) => ((await allowed(route.request().url())) ? route.continue() : route.abort("blockedbyclient")));
  return ctx;
}

/**
 * Where a page without a form sends applicants: email addresses it shows
 * (mailto links, or "send your CV to …"), and job boards it links to.
 */
export function elsewhere() {
  const emails = new Set();
  for (const a of document.querySelectorAll("a[href^='mailto:']")) {
    const e = decodeURIComponent(a.getAttribute("href").slice(7).split("?")[0]).trim().toLowerCase();
    if (e.includes("@")) emails.add(e);
  }
  const text = document.body?.innerText ?? "";
  for (const m of text.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) emails.add(m[0].toLowerCase());
  const boards = new Set();
  for (const a of document.querySelectorAll("a[href]")) {
    const h = a.href.toLowerCase();
    const m = /(linkedin\.com\/jobs|naukri\.com|indeed\.(com|co\.in)|docs\.google\.com\/forms|forms\.gle|instahyre\.com|wellfound\.com|cutshort\.io)/.exec(h);
    if (m) boards.add(m[1]);
  }
  return { emails: [...emails].slice(0, 5), boards: [...boards].slice(0, 5) };
}

/** Email routes found on the way: the Apply link's own address first, then the job page's careers mailbox. */
export async function emailRoutes(page, viaApply) {
  const found = await page.evaluate(careerEmails).catch(() => []);
  const url = page.url();
  return [
    ...(viaApply ? [{ email: viaApply, source: "apply_link", context: "The job's Apply button writes to this address.", page: url }] : []),
    ...found.filter((f) => f.email !== viaApply).map((f) => ({ ...f, source: "job_page", page: url })),
  ].slice(0, 5);
}

/** Sign-in wall on this page or in its form frame, or null. */
export async function findWall(page, frame, fields) {
  for (const f of new Set([page.mainFrame(), frame])) {
    const signs = await f.evaluate(authSigns).catch(() => null);
    const wall = signs && authWall(signs, fields);
    if (wall) return wall;
  }
  return null;
}

/**
 * The site refused this browser as automated: the words it said, or null.
 * Anti-bot services often draw their page in an iframe (DataDome's
 * captcha-delivery.com on SmartRecruiters), so every frame is read.
 */
export async function findBlock(page) {
  for (const f of page.frames()) {
    if (/(^|\.)captcha-delivery\.com$/.test(hostOf(f.url()))) return "DataDome bot check";
    const said = await f.evaluate(botBlock).catch(() => null);
    if (said) return said;
  }
  return null;
}
const hostOf = (u) => {
  try {
    return new URL(u).hostname;
  } catch {
    return "";
  }
};

/**
 * A step before the form where the employer asks the applicant to pick their
 * country and agree to its data-privacy notice (Jobvite, some Workday and
 * SuccessFactors sites). Runs in the page; returns what it asks, or null.
 * Agreeing is the candidate's decision, so MATRIX never answers it: the run
 * stops and says why, instead of reporting that there is no form.
 */
export function consentGate() {
  const shown = (el) => el.getClientRects().length > 0;
  const fields = [...document.querySelectorAll("input:not([type=hidden]), textarea, select")].filter(shown);
  // a real form, with a consent box at its end, is not a gate
  if (fields.filter((el) => !/^(checkbox|radio)$/.test(el.type)).length > 3) return null;
  const text = (document.body?.innerText ?? "").replace(/\s+/g, " ");
  const privacy = /(privacy (policy|notice|statement)|data (protection|privacy)|personal (data|information)|\bconsent\b|\bgdpr\b|datenschutz|données personnelles|protección de datos)/i;
  if (!privacy.test(text)) return null;
  const ticks = [...document.querySelectorAll("input[type=checkbox], input[type=radio], [role=checkbox], [role=radio]")].filter(shown);
  const about = (el) => `${el.name ?? ""} ${el.id ?? ""} ${el.getAttribute("aria-label") ?? ""} ${[...(el.labels ?? [])].map((l) => l.innerText).join(" ")} ${el.closest("label, fieldset, div")?.innerText?.slice(0, 200) ?? ""}`;
  const country = [...document.querySelectorAll("select, [role=combobox], input[list]")].filter(shown).some((el) => /countr|residen|\bpays\b|\bland\b|país|region/i.test(about(el)));
  if (!ticks.length && !country) return null;
  const go = [...document.querySelectorAll("button, a, input[type=submit], input[type=button]")]
    .filter(shown)
    .map((el) => (el.innerText || el.value || "").replace(/\s+/g, " ").trim())
    .find((t) => /^(continue|next|proceed|accept( and continue)?|i agree|agree( and continue)?|start( (my|your))?( application)?|weiter|continuer|suivant|accepter|continuar|siguiente|aceptar)\b/i.test(t) && t.length <= 40);
  // Live Jobvite (egnyte, progress; 22 Dec 2026) titles the step "Data
  // Consent" and shows only a residence choice and Back: its Continue comes
  // after the choice. A step whose own heading names consent (not a footer's
  // "Privacy") needs no Continue to be one.
  const title = [...document.querySelectorAll("h1, h2, h3, h4, legend, [role=heading]")]
    .filter((h) => shown(h) && !h.closest("footer, nav"))
    .map((h) => (h.innerText ?? "").replace(/\s+/g, " ").trim())
    .find((t) => t.length <= 80 && /\bconsent\b|einwilligung|consentement|consentimiento/i.test(t));
  if (!go && !(title && country)) return null;
  // the employer's own sentence, from a paragraph or label rather than the
  // run of page text before it, else the step's heading
  const own = [...document.querySelectorAll("p, label, li")].filter(shown).map((el) => (el.innerText ?? "").replace(/\s+/g, " ").trim()).find((t) => t.length <= 600 && privacy.test(t));
  const sentence = ((own ?? (title ? "" : text)).match(new RegExp(`[^.!?]*${privacy.source}[^.!?]*[.!?]?`, "i"))?.[0] ?? title ?? "").trim().slice(0, 300);
  return { button: go ?? null, country, consent: ticks.length > 0, text: sentence };
}

/** The pre-form consent step on the page or in the form's frame, or null. */
export async function findGate(page, frame) {
  for (const f of new Set([page.mainFrame(), frame])) {
    const gate = await f.evaluate(consentGate).catch(() => null);
    if (gate) return gate;
  }
  return null;
}

/** What to tell the candidate about a consent step before the form. */
export function gateReason(gate, host) {
  const asks = [gate.country && "choose your country", gate.consent && "agree to its data-privacy notice"].filter(Boolean).join(" and ") || "accept its terms";
  return `Before its application form, ${host} asks you to ${asks}${gate.text ? ` (“${gate.text.slice(0, 160)}”)` : ""}. That is your decision, so MATRIX stops here and nothing was submitted. Open the apply page, accept it if you agree, then fill the form with the MATRIX extension.`;
}

/** The robot check on the page or in the form's frame: its kind, or null. */
export async function captchaIn(page, frame) {
  return (await page.evaluate(captchaOn).catch(() => null)) || (frame !== page.mainFrame() && (await frame.evaluate(captchaOn).catch(() => null))) || null;
}

/**
 * Gives the form the resume before anything else, and waits for the site to
 * take it: some (Keka) upload it at once and fill the form from it, which
 * would overwrite answers typed earlier.
 */
export async function resumeFirst(page, frame, resume, uploads, waitMs = 2500) {
  if (!resume) return null;
  const r = await frame.evaluate(matrixFill, { fields: [], resume, phase: "resume" }).catch(() => null);
  if (!r?.resume) return r;
  await page.waitForTimeout(600); // uploads start on change
  await uploads?.settled();
  if (uploads?.seen.length) await page.waitForTimeout(waitMs); // the site writes what it read
  return r;
}

/** Which fields the form shows now; a new one means an answer revealed a question. */
const fieldNames = () =>
  [...document.querySelectorAll("input:not([type=hidden]), textarea, select")].filter((el) => el.getClientRects().length > 0).map((el) => el.name || el.id || el.type).join("|");

/**
 * The whole filling: resume first, then the answers, then (with the
 * candidate's consent to AI) label matches and drafts, then questions that
 * only appeared once others were answered. `labels(list)` returns
 * { label: key }, `drafts(list)` returns { question: text }. `resumeAlt` is
 * attached when the form refuses the type of `resume` (then `usedAlt`).
 */
export async function fillForm(page, frame, { fields, resume, resumeAlt, labels, drafts }) {
  const errorsBefore = (await frame.evaluate(formState, "").catch(() => null))?.errors ?? [];
  const uploads = watchUploads(page);
  let early = await resumeFirst(page, frame, resume, uploads);
  let usedAlt = false;
  if (early?.resumeProblem && resumeAlt) {
    // The form refuses this file type: the candidate's own PDF instead.
    const other = await resumeFirst(page, frame, resumeAlt, uploads);
    if (other?.resume) [early, resume, usedAlt] = [other, resumeAlt, true];
  }
  const all = [];
  let mapping = {};
  let extra = [];
  let r;
  const pass = async () => {
    r = await frame.evaluate(matrixFill, { fields: [...fields, ...extra], resume, mapping });
    all.push(...r.filled);
    return r.filled.length;
  };
  const names = await frame.evaluate(fieldNames).catch(() => "");
  await pass();
  if (r.unmatched.length && labels) {
    mapping = (await labels(r.unmatched.slice(0, 30))) ?? {};
    if (Object.keys(mapping).length) await pass();
  }
  if (r.openLeft.length && drafts) {
    const answers = (await drafts(r.openLeft.slice(0, 10))) ?? {};
    extra = Object.entries(answers).map(([label, value], i) => ({ key: `ai_${i}`, label, value }));
    if (extra.length) {
      mapping = { ...mapping, ...Object.fromEntries(extra.map((f) => [f.label, f.key])) };
      await pass();
    }
  }
  for (let i = 0, before = names; i < 3; i++) {
    await page.waitForTimeout(400);
    const now = await frame.evaluate(fieldNames).catch(() => before);
    if (now === before) break;
    before = now;
    if (!(await pass())) break;
  }
  await uploads.settled();
  uploads.stop();
  const seen = new Set();
  const filled = all.filter((f) => !seen.has(`${f.key}|${f.label}`) && seen.add(`${f.key}|${f.label}`));
  return { ...r, filled, resume: r.resume || !!early?.resume, resumeField: r.resumeField || !!early?.resumeField, resumeProblem: r.resumeProblem ?? early?.resumeProblem, uploads: uploads.seen, errorsBefore, resumeName: resume?.name, usedAlt };
}

/** Most steps of a multi-step form filled in one run. */
export const MAX_STEPS = 6;

/**
 * Fills a form, and for a form with steps (when the adapter allows it)
 * presses Next and fills the next step, while every step so far is complete
 * and Next keeps the answers in the page (adapters.mjs, advanceStep).
 * Returns { fill, frame, steps, stop? }: `fill` merges every step's report;
 * `stop` ({ code, reason }) means it stopped at a step: step_saves_data
 * (Next sends the answers to the site before approval) or step_stuck.
 */
export async function fillSteps(page, frame, options, { multiStep = false, values = [], onStep = async () => {}, maxSteps = MAX_STEPS } = {}) {
  let r = await fillForm(page, frame, options);
  const resumeName = r.resumeName;
  let steps = 1;
  if (!multiStep) return { fill: r, frame, steps };
  let v = await checkReady(page, frame, r, { resumeName });
  while (!v.submit && steps < maxSteps && v.blockers.every((b) => b.code === "submit_missing")) {
    const next = await frame.evaluate(nextOn).catch(() => null);
    if (!next) break;
    const moved = await advanceStep(page, frame, values);
    if (moved.saves) {
      return { fill: r, frame, steps, stop: { code: "step_saves_data", reason: "This form sends your answers to the company at each step, before you've approved them, so I stopped. Nothing was submitted. Fill it yourself; the MATRIX extension fills each step." } };
    }
    if (!moved.moved) return { fill: r, frame, steps, stop: { code: "step_stuck", reason: `The form didn't move on after “${next}”, so I stopped. Nothing was submitted.` } };
    steps++;
    await onStep(steps, next);
    ({ frame } = await formFrame(page));
    const more = await fillForm(page, frame, options);
    r = {
      ...more,
      filled: [...r.filled, ...more.filled],
      uploads: [...(r.uploads ?? []), ...(more.uploads ?? [])],
      resume: r.resume || more.resume,
      resumeField: r.resumeField || more.resumeField,
      resumeProblem: more.resumeProblem ?? r.resumeProblem,
      resumeName: r.resumeName ?? more.resumeName,
      usedAlt: r.usedAlt || more.usedAlt,
      errorsBefore: [...(r.errorsBefore ?? []), ...(more.errorsBefore ?? [])],
    };
    v = await checkReady(page, frame, r, { resumeName });
  }
  return { fill: r, frame, steps };
}

/** Looks at the filled form and decides whether it's ready (readiness.mjs). */
export async function checkReady(page, frame, fill, { resumeName, captcha = "none" } = {}) {
  const state = await frame.evaluate(formState, resumeName ?? "");
  return { ...verdict({ fill, state, captcha, uploads: fill.uploads, wantResume: !!resumeName, errorsBefore: fill.errorsBefore }), emptied: state.emptied };
}

/**
 * After the candidate passed the robot check: the page may have changed
 * (Submit switched on, fields reset, a new error), so it's judged again
 * from scratch, waiting up to `ms` for Submit to come alive.
 */
export async function readyAfterCheck(page, frame, fill, { resumeName, ms = 10_000 } = {}) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await checkReady(page, frame, fill, { resumeName, captcha: "passed" });
    if (v.emptied.length) {
      const detail = `The page cleared fields after the check: ${v.emptied.join(", ")}.`;
      return { ...v, ready: false, blockers: [{ code: "page_changed", detail }, ...v.blockers] };
    }
    if (v.ready || Date.now() >= end) return v;
    await page.waitForTimeout(400);
  }
}

/**
 * Presses Submit once and judges the result by what changed on the page
 * (readiness.mjs). Never presses twice.
 */
export async function pressSubmit(page, frame, waitMs = 15_000) {
  const where = () => (frame !== page.mainFrame() && !frame.isDetached() ? [frame, page.mainFrame()] : [page.mainFrame()]);
  const blank = { url: "", title: "", text: "", fields: 0, marked: 0, errors: [] };
  const before = new Map();
  for (const f of where()) before.set(f, (await f.evaluate(pageProof).catch(() => null)) ?? blank);
  await frame.locator("[data-matrix-submit]").first().click();
  const end = Date.now() + waitMs;
  let o = { status: "unverified", text: "The page didn't say the application was received." };
  while (Date.now() < end) {
    await page.waitForTimeout(500);
    let found = null;
    for (const f of where()) {
      const after = await f.evaluate(pageProof).catch(() => null); // mid-navigation
      if (!after) continue;
      const j = judgeOutcome(before.get(f) ?? blank, after);
      // the employer's word (received, or "enter the code we sent you") settles it
      const settled = j.status === "verified" || j.status === "needs_code";
      if (settled || (j.status === "rejected" && !found)) found = j;
      if (settled) break;
    }
    if (found?.status === "verified" || found?.status === "needs_code") return { ...found, before: before.get(page.mainFrame()) };
    if (found) {
      // a complaint must stay to count: some pages flash one while sending
      if (o.status === "rejected") return { ...found, before: before.get(page.mainFrame()) };
      o = found;
    } else o = { status: "unverified", text: "The page didn't say the application was received." };
  }
  return { ...o, before: before.get(page.mainFrame()) };
}

/** A one-page PDF for the nightly check; it never leaves the browser. */
const CHECK_RESUME = { name: "matrix-check-resume.pdf", type: "application/pdf", base64: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF").toString("base64") };

/**
 * The readiness check of one real apply form, for the nightly audit: opens
 * it, then cuts this browser off from the network, and only then fills it
 * for real with a made-up profile. So it can prove that consent unlocks the
 * Submit button, the resume goes in and nothing required is missed, while
 * nothing typed can reach the employer. Submit is never pressed.
 *
 * status: ready | user_action (only a robot check is left) | needs_answers
 * | auth_required | blocked | failed
 */
export async function checkForm(browser, t, fields, allowed) {
  const ctx = await guardedContext(browser, allowed);
  await ctx.routeWebSocket(/.*/, (ws) => ws.close()).catch(() => {}); // route() doesn't cover these
  const base = { opened: false, fields: 0, filled: 0, requiredLeft: [], captcha: false };
  try {
    if (!(await allowed(t.url))) return { ...base, status: "failed", problem: "address refused" };
    let page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await open(page, t.url);
    const viaApply = await applyEmail(page);
    const emails = await emailRoutes(page, viaApply);
    await toForm(page);
    let { frame, fields: n, ready } = await formFrame(page);
    let wall = await findWall(page, frame, n);
    if (!wall && !ready && !viaApply) {
      const opened = await clickApply(ctx, page);
      if (opened) page = opened;
      ({ frame, fields: n } = await formFrame(page));
      wall = await findWall(page, frame, n);
    }
    const composed = viaApply ?? emailFromUrl(page.url());
    const found = { ...base, fields: n, emails, page: page.url().slice(0, 500) };
    if (composed && n < 4) return { ...found, status: "auth_required", codes: ["email_only"], problem: "The Apply button writes an email instead of opening a form." };
    if (wall) return { ...found, status: "auth_required", codes: ["auth_required"], problem: wall.reason };
    const block = n < 2 && (await findBlock(page));
    if (block) return { ...found, status: "blocked", codes: ["bot_blocked"], problem: `The site refused an automated browser (“${block.slice(0, 80)}”); MATRIX doesn't get around that.` };
    const gate = n < 4 && (await findGate(page, frame));
    // blocked, not user_action: the form behind the gate was never seen
    if (gate) return { ...found, status: "blocked", codes: ["consent_gate"], problem: gateReason(gate, hostOf(page.url())) };
    if (n < 2) return { ...found, ...(await page.evaluate(elsewhere).catch(() => ({}))), emails, status: "failed", codes: ["no_form"], problem: "no application form found" };

    const errorsBefore = (await frame.evaluate(formState, "").catch(() => null))?.errors ?? [];
    const captcha = await captchaIn(page, frame);
    await ctx.unrouteAll({ behavior: "ignoreErrors" });
    await ctx.route("**/*", (r) => r.abort());
    await ctx.setOffline(true);
    const uploads = watchUploads(page);
    await resumeFirst(page, frame, CHECK_RESUME, uploads, 300);
    const r = await frame.evaluate(matrixFill, { fields, resume: CHECK_RESUME });
    await page.waitForTimeout(800);
    const state = await frame.evaluate(formState, CHECK_RESUME.name);
    const v = verdict({ fill: r, state, captcha: captcha ? "pending" : "none", uploads: uploads.seen, offline: true, errorsBefore });
    const codes = v.blockers.map((b) => b.code);
    const status = v.ready ? (captcha ? "user_action" : "ready") : codes.every((c) => c === "required" || c === "consent") ? "needs_answers" : "blocked";
    return {
      ...found,
      opened: true,
      status,
      codes,
      problem: v.blockers.map((b) => b.detail).join(" ").slice(0, 600) || undefined,
      filled: new Set(r.filled.map((f) => f.label)).size,
      requiredLeft: r.requiredLeft,
      asks: r.asks,
      unmatched: r.unmatched,
      captcha: !!captcha,
      captchaKind: captcha,
      resume: v.resume,
      submit: state.submit ? (state.submit.disabled ? "disabled" : "enabled") : "missing",
      checks: v.checks,
    };
  } catch (e) {
    return { ...base, status: "failed", codes: ["page_error"], problem: `page error: ${String(e.message).split("\n")[0].slice(0, 200)}` };
  } finally {
    await ctx.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {});
    await ctx.close().catch(() => {});
  }
}
