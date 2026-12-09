/**
 * Page helpers shared by the cloud browser worker (main.mjs), its nightly
 * form check, and the form probe (probe.mjs): finding the application form,
 * spotting sign-in walls and "I'm not a robot" checks, and a dry run of the
 * filler that types nothing.
 */
import { matrixFill } from "./fill.js";

export const VIEW = { width: 1280, height: 900 };

/* ------------------------------------------------- page checks (in page) */
export function pageBlockers() {
  const shown = (el) => {
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && el.getClientRects().length > 0;
  };
  if ([...document.querySelectorAll("input[type=password]")].some(shown)) return "The page asks you to sign in, and MATRIX doesn't sign in for you.";
  return null;
}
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
    (i) => i.type !== "hidden" && i.getClientRects().length > 0 && !/response/i.test(i.name) && (i.value || "").trim().length >= 3,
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
  return [...document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=search]), textarea, select")].filter(
    (el) => el.getClientRects().length > 0,
  ).length;
}
/** Marks the form's submit button with data-matrix-submit; returns its text, or null. */
export function markSubmit() {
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
export function outcome() {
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

/** Opens a page, trying twice more after a network error (a dropped TLS session, say). */
export async function open(page, url) {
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
      (orApply) => {
        const shown = (el) => el.getClientRects().length > 0;
        const fields = [...document.querySelectorAll("input:not([type=hidden]), textarea, select")].filter(shown).length;
        const apply = orApply && [...document.querySelectorAll("a, button")].some((el) => shown(el) && /^\s*apply\b/i.test(el.textContent || ""));
        return fields >= 4 || apply;
      },
      orApply,
      { timeout: 6_000, polling: 300 },
    )
    .catch(() => {});
}

export const APPLY = /^\s*(apply( now| online| here| to (this )?job| for (this|the) (job|position|role|opening))?|i'?m interested)\s*$/i;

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

/**
 * Clicks a job page's Apply button or link (the usual words, or exactly
 * `name`). Returns the page the form opened on (a popup, or the same page),
 * or null when there is no such button.
 */
export async function clickApply(ctx, page, name) {
  const by = name ? { name, exact: true } : { name: APPLY };
  const apply = page.getByRole("button", by).or(page.getByRole("link", by)).first();
  if (!(await apply.count())) return null;
  const popup = ctx.waitForEvent("page", { timeout: 4_000 }).catch(() => null);
  await apply.click();
  const opened = (await popup) ?? page;
  await opened.waitForLoadState("domcontentloaded").catch(() => {});
  await opened.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  await settle(opened);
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

export async function checkForm(browser, t, fields, allowed) {
  const ctx = await guardedContext(browser, allowed);
  try {
    if (!(await allowed(t.url))) return { problem: "address refused" };
    let page = await ctx.newPage();
    page.setDefaultTimeout(20_000);
    await open(page, t.url);
    await toForm(page);
    let blocker = await page.evaluate(pageBlockers);
    let { frame, fields: n, ready } = await formFrame(page);
    if (!blocker && !ready) {
      const opened = await clickApply(ctx, page);
      if (opened) page = opened;
      blocker = await page.evaluate(pageBlockers);
      ({ frame, fields: n } = await formFrame(page));
    }
    if (!blocker && frame !== page.mainFrame()) blocker = await frame.evaluate(pageBlockers).catch(() => null);
    if (!blocker && n < 2) blocker = "no application form found";
    if (blocker) return { fields: n, problem: blocker.slice(0, 300), ...(await page.evaluate(elsewhere).catch(() => ({}))) };
    const r = await frame.evaluate(matrixFill, { fields, dryRun: true });
    const captcha = !!((await page.evaluate(captchaOn)) || (frame !== page.mainFrame() && (await frame.evaluate(captchaOn).catch(() => null))));
    return { opened: true, fields: n, filled: r.filled.length, requiredLeft: r.requiredLeft, unmatched: r.unmatched, captcha, page: page.url() };
  } catch (e) {
    return { problem: `page error: ${String(e.message).split("\n")[0].slice(0, 200)}` };
  } finally {
    await ctx.close().catch(() => {});
  }
}

