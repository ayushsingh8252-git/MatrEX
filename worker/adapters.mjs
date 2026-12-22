/**
 * ATS adapters: which applicant-tracking system a form belongs to, what
 * MATRIX can honestly do on it, and the application's state machine.
 *
 * An adapter is a description, not a separate filler. Every adapter uses the
 * same shared pieces (forms.mjs for finding the form, fill.js for filling,
 * readiness.mjs for the readiness check and the outcome); an adapter only
 * says what differs: how the vendor is recognised, how its application page
 * is reached, whether steps may be advanced, what its confirmation looks
 * like, and what it can't do yet. The capability table is what the reports
 * (docs/v2/ATS-COMPATIBILITY-MATRIX.md) print, so it must stay honest:
 *   yes        covered by a regression test against a mock of that vendor's form
 *   partial    works in tests for the common case, with a known limitation
 *   candidate  the candidate does it (sign-in, account creation, robot check)
 *   no         not supported
 *
 * Nothing here weakens the browser's egress proxy or the approval gate: an
 * adapter can make the worker stop earlier, never go further.
 */

/* ------------------------------------------------------- state machine */

/** The states an application moves through, in order, and where it can stop. */
export const STATES = [
  "DISCOVERED",
  "MATCHED",
  "FORM_REACHED",
  "FORM_UNDERSTOOD",
  "FILLING",
  "FILLED",
  "VALIDATED",
  "APPROVAL_REQUIRED",
  "APPROVED",
  "SUBMITTING",
  "SUBMITTED_UNCONFIRMED",
  "SUBMITTED_CONFIRMED",
  // stops
  "LOGIN_REQUIRED",
  "CAPTCHA_REQUIRED",
  "ANSWER_REQUIRED",
  "VALIDATION_FAILED",
  "UPLOAD_FAILED",
  "SUBMISSION_FAILED",
  "SUBMISSION_UNKNOWN",
  // stops MATRIX adds: no form on the page, or a vendor left to the candidate
  "FORM_NOT_FOUND",
  "CANDIDATE_ASSISTED",
];

const STOPS_BEFORE_SUBMIT = ["LOGIN_REQUIRED", "CAPTCHA_REQUIRED", "ANSWER_REQUIRED", "VALIDATION_FAILED", "UPLOAD_FAILED", "FORM_NOT_FOUND", "CANDIDATE_ASSISTED"];

/** Which state may follow which. Submitting is reachable only from APPROVED. */
const NEXT = {
  DISCOVERED: ["MATCHED"],
  MATCHED: ["FORM_REACHED", "LOGIN_REQUIRED", "FORM_NOT_FOUND", "CANDIDATE_ASSISTED"],
  FORM_REACHED: ["FORM_UNDERSTOOD", "LOGIN_REQUIRED", "FORM_NOT_FOUND", "CANDIDATE_ASSISTED"],
  FORM_UNDERSTOOD: ["FILLING"],
  // FILLING → FILLING: the next step of a multi-step form
  FILLING: ["FILLING", "FILLED", "UPLOAD_FAILED", "ANSWER_REQUIRED", "VALIDATION_FAILED", "LOGIN_REQUIRED", "CANDIDATE_ASSISTED"],
  FILLED: ["VALIDATED", "ANSWER_REQUIRED", "VALIDATION_FAILED", "UPLOAD_FAILED"],
  // → VALIDATION_FAILED: at submit, the form isn't the one approved
  VALIDATED: ["APPROVAL_REQUIRED", "SUBMITTING", "CAPTCHA_REQUIRED", "VALIDATION_FAILED"],
  APPROVAL_REQUIRED: ["APPROVED"],
  // the approved form is opened and filled again before Submit
  APPROVED: ["FORM_REACHED", "LOGIN_REQUIRED", "FORM_NOT_FOUND"],
  // after the candidate's check the page may have changed
  CAPTCHA_REQUIRED: ["SUBMITTING", "ANSWER_REQUIRED", "VALIDATION_FAILED", "UPLOAD_FAILED"],
  SUBMITTING: ["SUBMITTED_UNCONFIRMED", "SUBMITTED_CONFIRMED", "SUBMISSION_FAILED", "SUBMISSION_UNKNOWN"],
  SUBMITTED_UNCONFIRMED: ["SUBMITTED_CONFIRMED"],
  SUBMISSION_UNKNOWN: ["SUBMITTED_CONFIRMED", "SUBMITTED_UNCONFIRMED"],
};

export function canMove(from, to) {
  return (NEXT[from] ?? []).includes(to);
}

/**
 * One application's path through the states, for one browser task. A move
 * the table doesn't allow throws: that's a bug in the worker, and the run
 * ends as an error rather than reporting a state it never reached.
 * SUBMITTING additionally needs the candidate's approval (`approved`).
 */
export class Pipeline {
  constructor({ start = "DISCOVERED", approved = false, now = () => Date.now() } = {}) {
    this.now = now;
    this.approved = approved;
    this.history = [{ state: start, at: now() }];
  }
  get state() {
    return this.history[this.history.length - 1].state;
  }
  to(state, detail) {
    if (!STATES.includes(state)) throw new Error(`unknown state ${state}`);
    if (!canMove(this.state, state)) throw new Error(`state ${this.state} can't move to ${state}`);
    if (state === "SUBMITTING" && !this.approved) throw new Error("submitting needs the candidate's approval");
    this.history.push({ state, at: this.now(), ...(detail ? { detail: String(detail).slice(0, 120) } : {}) });
    return this;
  }
  /** Moves only if the state isn't reached yet (FILLED after more steps). */
  ensure(state, detail) {
    return this.state === state ? this : this.to(state, detail);
  }
  stopped() {
    return STOPS_BEFORE_SUBMIT.includes(this.state);
  }
  /** States and milliseconds since the start, for the run's metrics. */
  trace() {
    const t0 = this.history[0].at;
    return this.history.map((h) => ({ state: h.state, ms: h.at - t0, ...(h.detail ? { detail: h.detail } : {}) }));
  }
}

/** The stop state for a readiness blocker or a worker stop code. */
export function stopState(code) {
  if (/^(auth_required|email_only)$/.test(code)) return "LOGIN_REQUIRED";
  if (/^captcha/.test(code)) return "CAPTCHA_REQUIRED";
  if (/^(required|consent|consent_refused)$/.test(code)) return "ANSWER_REQUIRED";
  if (/^(resume_refused|resume_missing|resume_unverified|upload_failed)$/.test(code)) return "UPLOAD_FAILED";
  if (code === "no_form") return "FORM_NOT_FOUND";
  if (/^(assisted_ats|step_saves_data|bot_blocked|consent_gate)$/.test(code)) return "CANDIDATE_ASSISTED";
  return "VALIDATION_FAILED"; // invalid_fields, page_errors, submit_missing, submit_disabled, changed, step_stuck
}

/* ------------------------------------------------------------ adapters */

const C = (o) => ({
  detection: "no", navigation: "no", login: "no", extraction: "no", classification: "no", mapping: "no", required: "no",
  choices: "no", upload: "no", multiStep: "no", validation: "no", submitPrep: "no", verification: "no", ...o,
});
/** What every form gets from the shared engine (fill.js, readiness.mjs), proven on the generic fixtures. */
const SHARED = {
  navigation: "yes", login: "yes", extraction: "yes", classification: "yes", mapping: "yes", required: "yes", choices: "yes",
  upload: "yes", validation: "yes", submitPrep: "yes", verification: "partial",
};

export const ADAPTERS = [
  {
    id: "keka",
    name: "Keka",
    priority: 1,
    mode: "automated",
    hosts: ["keka.com", "kekahire.com"],
    // its hosted form's own ids (keka.html was trimmed from live Keka pages)
    signs: [/keka\.com|kekahire|id="jobApplicationSubmitButton"/i],
    multiStep: false,
    capabilities: C({ ...SHARED, detection: "yes", multiStep: "no", verification: "yes" }),
    confirm: { url: /\/careers\/success\//i },
    limitations: [
      "Its picture code (text CAPTCHA) is typed by the candidate in the live view; MATRIX never reads it.",
      "Keka parses the uploaded resume into the form; MATRIX's approved answers are written after it, but a tenant that re-parses on Submit was not seen.",
      "Single-page form only; no Keka tenant with steps was found.",
    ],
  },
  {
    id: "workable",
    name: "Workable",
    priority: 1,
    mode: "automated",
    hosts: ["workable.com"],
    signs: [/workable\.com|workablecdn/i, /data-ui="(?:resume|cover_letter|qualification)/i],
    multiStep: false,
    capabilities: C({ ...SHARED, detection: "yes", multiStep: "no" }),
    confirm: {},
    limitations: [
      "Workable's form is one page; its 'Questions' section is filled with the rest. A Workable flow with separate steps was not seen.",
      "Confirmation is read from the page's own words; Workable's thank-you page wording is matched generically, not by a vendor rule.",
      "Workable may show Cloudflare Turnstile; the candidate does it.",
    ],
  },
  {
    id: "lever",
    name: "Lever",
    priority: 1,
    mode: "automated",
    hosts: ["lever.co"],
    signs: [/jobs\.lever\.co|lever-jobs|lever\.co\/.*\/apply/i, /name="cards\[[0-9a-f-]{36}\]/i],
    multiStep: false,
    capabilities: C({ ...SHARED, detection: "yes", multiStep: "no", verification: "partial" }),
    confirm: { url: /\/thanks(\/|$|\?)/i },
    limitations: [
      "Lever's job page is opened at its /apply address; custom 'cards' questions are answered only from saved answers.",
      "Lever runs hCaptcha; when it shows a visible challenge the candidate does it.",
      "Location is a free-text box with suggestions; the profile's city is typed, the suggestion is not picked.",
    ],
  },
  {
    id: "greenhouse",
    name: "Greenhouse",
    priority: 2,
    mode: "safe_fill",
    hosts: ["greenhouse.io"],
    signs: [/boards\.greenhouse\.io|job-boards\.greenhouse\.io|grnhse_app|greenhouse\.io\/embed|name="job_application\[/i],
    multiStep: false,
    capabilities: C({ ...SHARED, detection: "yes", verification: "partial", multiStep: "no" }),
    confirm: { url: /\/confirmation(\/|$|\?)/i },
    limitations: [
      "Tested only against mock forms shaped like Greenhouse's hosted and embedded (iframe) forms; no live Greenhouse form was opened in this phase.",
      "Education and employment repeaters (add another school) are not filled.",
      "Greenhouse runs invisible reCAPTCHA; when it escalates to a challenge, the candidate does it.",
    ],
  },
  {
    id: "ashby",
    name: "Ashby",
    priority: 2,
    mode: "safe_fill",
    hosts: ["ashbyhq.com"],
    signs: [/jobs\.ashbyhq\.com|ashby-application|_ashby|id="_systemfield_/i],
    multiStep: false,
    capabilities: C({ ...SHARED, detection: "yes", verification: "partial", multiStep: "no" }),
    confirm: {},
    limitations: [
      "Tested only against a mock shaped like Ashby's application tab; no live Ashby form was opened in this phase.",
      "Ashby's 'autofill from resume' is not used: the approved answers are typed.",
    ],
  },
  {
    id: "smartrecruiters",
    name: "SmartRecruiters",
    priority: 2,
    mode: "safe_fill",
    hosts: ["smartrecruiters.com"],
    signs: [/smartrecruiters\.com|(^|\s)oneclick-ui(\s|$)|(^|\s)spl-[a-z]+(\s|$)/im],
    multiStep: true,
    capabilities: C({ ...SHARED, detection: "yes", multiStep: "partial", verification: "partial", extraction: "partial", classification: "partial" }),
    confirm: {},
    limitations: [
      "Its form is drawn by web components; fields inside open shadow roots are filled, closed shadow roots can't be reached.",
      "Steps are advanced only when Next keeps the data in the page; a step that sends the candidate's data to the site before approval stops the run (candidate-assisted).",
      "Tested only against mocks; no live SmartRecruiters form was opened in this phase.",
    ],
  },
  {
    id: "workday",
    name: "Workday",
    priority: 3,
    mode: "assisted",
    hosts: ["myworkdayjobs.com", "myworkdaysite.com"],
    signs: [/myworkdayjobs|myworkdaysite|data-automation-id="(?:applyManually|signInLink|createAccountLink)"/i],
    multiStep: false,
    capabilities: C({ detection: "yes", login: "candidate", navigation: "partial", extraction: "partial" }),
    confirm: {},
    limitations: [
      "Applying needs an account with each company; MATRIX never creates accounts or signs in. The candidate applies, with the extension filling each step.",
      "Each step saves to Workday when Next is pressed, so steps can't be filled ahead of approval.",
    ],
  },
  {
    id: "icims",
    name: "iCIMS",
    priority: 3,
    mode: "assisted",
    hosts: ["icims.com"],
    signs: [/icims\.com|icims_content_iframe/i],
    multiStep: false,
    capabilities: C({ detection: "yes", login: "candidate", navigation: "partial", extraction: "partial" }),
    confirm: {},
    limitations: [
      "iCIMS asks the candidate to sign in or register before the form; MATRIX never does that.",
      "The form is inside an iframe on the employer's site; it is reached only when that frame's address passes the egress checks.",
    ],
  },
];

/** The fallback: an employer's own form (WordPress, custom HTML). */
export const CUSTOM = {
  id: "custom",
  name: "Company site",
  priority: 1,
  mode: "automated",
  hosts: [],
  signs: [],
  multiStep: true,
  capabilities: C({ ...SHARED, detection: "partial", multiStep: "partial" }),
  confirm: {},
  limitations: [
    "Every employer's form is different; each one is judged by the readiness check, and only its page's own words count as confirmation.",
    "Steps are advanced only when Next keeps the data in the page.",
    "Forms that only send an email, or need an account, are handed over.",
  ],
};

export const ALL_ADAPTERS = [...ADAPTERS, CUSTOM];

const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
};
const onDomain = (host, d) => host === d || host.endsWith(`.${d}`);

/** By address only: the job's apply link or the page's (or a frame's) URL. */
export function adapterForUrl(url) {
  const host = hostOf(url);
  return (host && ADAPTERS.find((a) => a.hosts.some((d) => onDomain(host, d)))) || null;
}

/** The server's ATS name (ats.rs) for an adapter id, and back. */
export function adapterByName(name) {
  return ALL_ADAPTERS.find((a) => a.name === name || a.id === name) ?? null;
}

/**
 * In the page: what tells an embedded ATS apart (an employer's careers page
 * with Greenhouse in an iframe). Only reads addresses and a few attributes.
 */
export function atsSigns() {
  const srcs = [...document.querySelectorAll("iframe[src], script[src]")].map((e) => e.src).slice(0, 80);
  const vendorName = (n) => /^(cards\[|job_application\[)/.test(n || "");
  const ids = [...document.querySelectorAll("[id], [data-ui], [data-automation-id], input[name^='cards['], textarea[name^='cards['], input[name^='job_application[']")]
    .slice(0, 400)
    .map((e) => `${e.id ? `id="${e.id}"` : ""} ${e.getAttribute("data-ui") ? `data-ui="${e.getAttribute("data-ui")}"` : ""} ${e.getAttribute("data-automation-id") ? `data-automation-id="${e.getAttribute("data-automation-id")}"` : ""} ${vendorName(e.getAttribute("name")) ? `name="${e.getAttribute("name")}"` : ""}`);
  const tags = [...new Set([...document.querySelectorAll("*")].slice(0, 3000).map((e) => e.tagName.toLowerCase()).filter((t) => t.includes("-")))].slice(0, 40);
  return { url: location.href, text: [...srcs, ...ids, ...tags].join("\n").slice(0, 20_000) };
}

/**
 * Which adapter a page needs: by the frame the form is in, the page's own
 * address, the job's apply link, then by what the page embeds. `by` says
 * which, for the run's record.
 */
export function pickAdapter({ applyUrl, pageUrl, frameUrl, signs = [] }) {
  for (const [by, url] of [["frame", frameUrl], ["page", pageUrl], ["link", applyUrl]]) {
    const a = url && adapterForUrl(url);
    if (a) return { adapter: a, by };
  }
  const text = signs.map((s) => s?.text ?? "").join("\n");
  const a = text && ADAPTERS.find((x) => x.signs.some((re) => re.test(text)));
  if (a) return { adapter: a, by: "page_signs" };
  return { adapter: CUSTOM, by: "default" };
}

/** Finds the adapter for an open page (all its frames). */
export async function detectAdapter(page, frame, applyUrl) {
  const signs = [];
  for (const f of new Set([page.mainFrame(), frame])) signs.push(await f.evaluate(atsSigns).catch(() => null));
  const frameUrl = frame && frame !== page.mainFrame() ? frame.url() : null;
  return pickAdapter({ applyUrl, pageUrl: page.url(), frameUrl, signs });
}

/** An adapter's capability card, for reports and the run record. */
export function capabilityReport(a) {
  return { id: a.id, name: a.name, priority: a.priority, mode: a.mode, multiStep: !!a.multiStep, capabilities: { ...a.capabilities }, limitations: [...a.limitations] };
}

/* --------------------------------------------------------- multi-step */

/**
 * In the page: marks a "Next" / "Continue" button of a form with steps, when
 * there's no Submit button yet. Returns its words or null.
 */
export function nextOn() {
  document.querySelectorAll("[data-matrix-next]").forEach((el) => el.removeAttribute("data-matrix-next"));
  const shown = (el) => {
    if (!el.getClientRects().length) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden";
  };
  const words = (b) => String(b.textContent || b.value || b.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
  const NEXT = /^(next( step| page)?|continue|save (and|&) continue|proceed|go to next step)\s*[›»→>]?$/i;
  const off = (b) => b.disabled || b.getAttribute("aria-disabled") === "true";
  const roots = [document];
  for (let i = 0; i < roots.length && i < 50; i++) for (const el of roots[i].querySelectorAll("*")) if (el.shadowRoot) roots.push(el.shadowRoot);
  for (const r of roots) {
    const b = [...r.querySelectorAll("button, input[type=submit], input[type=button], [role=button]")].find((x) => shown(x) && !off(x) && NEXT.test(words(x)));
    if (b) {
      b.setAttribute("data-matrix-next", "1");
      return words(b).slice(0, 40);
    }
  }
  return null;
}

/** In the page: the visible fields (also in open shadow roots), as one string to compare steps by. */
export function stepFields() {
  const roots = [document];
  for (let i = 0; i < roots.length && i < 50; i++) for (const el of roots[i].querySelectorAll("*")) if (el.shadowRoot) roots.push(el.shadowRoot);
  return roots
    .flatMap((r) => [...r.querySelectorAll("input, select, textarea")])
    .filter((e) => e.type !== "hidden" && e.getClientRects().length)
    .map((e) => e.name || e.id || e.type)
    .join("|");
}

/**
 * Presses the step's Next button while nothing may leave the browser but
 * page loads: a request that would write (POST, PUT, PATCH, DELETE, a
 * beacon) is stopped. If one carried the candidate's answers, the step saves
 * to the site before the candidate approved anything: `saves` is true and
 * the run must stop. Returns { moved, saves }.
 */
export async function advanceStep(page, frame, values, ms = 2500) {
  const before = await frame.evaluate(stepFields).catch(() => "");
  const needles = values.map((v) => String(v ?? "").trim()).filter((v) => v.length >= 4).slice(0, 40);
  let saves = false;
  const guard = async (route) => {
    const req = route.request();
    if (/^(GET|HEAD|OPTIONS)$/.test(req.method())) return route.fallback();
    const body = req.postData() ?? "";
    let decoded = body;
    try {
      decoded = decodeURIComponent(body.replace(/\+/g, " "));
    } catch {}
    if (needles.some((n) => body.includes(n) || decoded.includes(n))) saves = true;
    return route.abort("blockedbyclient");
  };
  await page.route("**/*", guard);
  try {
    const button = frame.locator("[data-matrix-next]").first();
    await button.click({ timeout: 4000 });
    const end = Date.now() + ms;
    let after = before;
    while (Date.now() < end && after === before) {
      await page.waitForTimeout(250);
      after = await frame.evaluate(stepFields).catch(() => before);
    }
    return { moved: after !== before, saves };
  } finally {
    await page.unroute("**/*", guard).catch(() => {});
  }
}
