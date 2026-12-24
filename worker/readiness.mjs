/**
 * Is this form really ready, and was it really sent? Shared by the cloud
 * browser worker (main.mjs) and the nightly readiness check (forms.mjs).
 *
 * Two kinds of functions live here:
 * - page functions (`formState`, `pageProof`, `authSigns`, `careerEmails`):
 *   run inside the page, so each is self-contained. They only look; nothing
 *   on the page changes except a mark on its Submit button.
 * - pure functions (`verdict`, `authWall`, `judgeOutcome`, `emailFromUrl`):
 *   decide from what those returned. Covered by scripts/ats-regression.mjs.
 *
 * What a page says is untrusted: its text is only matched, quoted and shown.
 */

/* ------------------------------------------------------- in the page */

/**
 * The state of the form the filler worked on: its Submit button (also when
 * it's switched off), required fields still empty, fields the page calls
 * invalid, and whether the resume is there.
 */
export function formState(resumeName) {
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const shown = (el) => {
    if (!el || !el.getClientRects().length) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden";
  };
  // Also inside open shadow roots (forms drawn by web components).
  const deep = (root, sel) => {
    const out = [...root.querySelectorAll(sel)];
    for (const host of root.querySelectorAll("*")) if (host.shadowRoot) out.push(...deep(host.shadowRoot, sel));
    return out;
  };
  const rootOf = (el) => (typeof el.getRootNode().querySelector === "function" ? el.getRootNode() : document);
  // The form most filled fields are in; a page without <form> is one form.
  const filled = deep(document, "[data-matrix-filled], [data-matrix-resume]");
  const count = new Map();
  for (const el of filled) count.set(el.closest("form"), (count.get(el.closest("form")) || 0) + 1);
  const form = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const scope = form || document;

  /* Submit */
  deep(document, "[data-matrix-submit]").forEach((el) => el.removeAttribute("data-matrix-submit"));
  const words = (b) => clean(b.textContent || b.value || b.getAttribute("aria-label"));
  const off = (b) => b.disabled || b.getAttribute("aria-disabled") === "true" || /(^|\s)disabled(\s|$)/.test(b.className) || getComputedStyle(b).pointerEvents === "none";
  const EXACT = /^(submit|apply|send)( (your |my |the |this )?(application|form|resume|cv|details|message))?( now)?$/i;
  const NOT = /with (linkedin|google|indeed|facebook|seek|xing)|sign ?in|log ?in|upload|browse|attach|search|subscribe|add another/i;
  // A step's Next button is never the Submit button, even as a <button type=submit> (adapters.mjs, nextOn).
  const STEP = /^(next( step| page)?|continue|save (and|&) continue|proceed|go to next step|back|previous)\s*[›»→>]?$/i;
  const pick = (root) => {
    const all = deep(root, "button, input[type=submit], input[type=button], a[role=button], [role=button]").filter((b) => shown(b) && !NOT.test(words(b)) && !STEP.test(words(b)));
    const submits = all.filter((b) => b.type === "submit");
    return (
      submits.find((b) => /submit|apply|send/i.test(words(b))) ||
      all.find((b) => EXACT.test(words(b))) ||
      submits.find((b) => !b.closest("[role=combobox], [class*='select' i], [class*='dropdown' i]") && words(b)) ||
      // JazzHR's Submit is a link the page's script submits with (live,
      // applytojob.com, 22 Dec 2026). Only inside a form, so a page's own
      // "Apply" link is never taken for it.
      deep(root, "a").find((a) => shown(a) && a.closest("form") && EXACT.test(words(a))) ||
      null
    );
  };
  // A form's button can sit outside the <form> (a dialog's footer).
  const button = pick(scope) || (form && (form.id && document.querySelector(`button[form="${CSS.escape(form.id)}"]`))) || (form && form.closest("[role=dialog], .modal, dialog") && pick(form.closest("[role=dialog], .modal, dialog"))) || null;
  if (button) button.setAttribute("data-matrix-submit", "1");

  /* fields */
  const label = (el) => {
    const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => rootOf(el).getElementById(id)?.textContent || "").join(" ");
    const l = (el.id && rootOf(el).querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("label");
    const host = el.getRootNode().host;
    const t = clean(by) || clean(el.getAttribute("aria-label")) || clean(l?.textContent) || clean(host?.getAttribute("label")) || clean(el.placeholder) || clean(el.getAttribute("formcontrolname") || el.name || el.id);
    return t.replace(/\s*[*✱]\s*$/, "").slice(0, 160);
  };
  // A radio group, or a group of checkboxes, answers the question in its
  // legend or its group's label: label(el) would name the first option
  // ("Yes"), which the candidate can't act on (live Recruitee, 23 Dec 2026).
  // Only a box holding this one question counts: a fieldset around the
  // whole form ("Application") would name every question the same.
  const only = (box, el) => !!box && [...box.querySelectorAll("input:not([type=hidden]), select, textarea")].every((f) => f.type === el.type && (el.type !== "radio" || f.name === el.name));
  const question = (el) => {
    const fs = only(el.closest("fieldset"), el) ? el.closest("fieldset") : null;
    const legend = fs && (fs.querySelector(":scope > legend") || fs.querySelector("legend"));
    const group = only(el.closest("[role=radiogroup], [role=group]"), el) ? el.closest("[role=radiogroup], [role=group]") : null;
    const byGroup = group && ((group.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => rootOf(el).getElementById(id)?.textContent || "").join(" ") || group.getAttribute("aria-label"));
    const t = clean(legend?.textContent) || clean(byGroup);
    return t ? t.replace(/\s*[*✱]\s*$/, "").slice(0, 160) : label(el);
  };
  const inGroup = (el) => {
    const box = el.closest("fieldset, [role=group]");
    return !!box && box.querySelectorAll("input[type=checkbox]").length > 1;
  };
  const isCode = (el) => /captcha|g-recaptcha|h-captcha|cf-turnstile/i.test(`${el.name || ""} ${el.id || ""} ${el.placeholder || ""}`);
  const live = (el) => el.type !== "hidden" && !el.disabled && !isCode(el) && (shown(el) || shown(el.parentElement));
  const required = [];
  const invalid = [];
  const radios = new Set();
  for (const el of deep(scope, "input, select, textarea")) {
    if (!live(el) || /^(submit|button|image|reset)$/.test(el.type)) continue;
    const must = el.required || el.getAttribute("aria-required") === "true";
    const drawn = el.closest("[role=radio], [role=checkbox]")?.getAttribute("aria-checked") === "true";
    if (el.type === "radio") {
      if (!must || radios.has(el.name)) continue;
      radios.add(el.name);
      if (!drawn && ![...rootOf(el).querySelectorAll(`input[type=radio][name="${CSS.escape(el.name)}"]`)].some((r) => r.checked || r.closest("[role=radio]")?.getAttribute("aria-checked") === "true")) required.push(question(el));
      continue;
    }
    // A file box is judged by the resume checks below: sites clear it once they have the file.
    if (el.type === "file") continue;
    const blank = el.type === "checkbox" ? !el.checked && !drawn : !el.value;
    if (blank) {
      if (must) required.push(el.type === "checkbox" && inGroup(el) ? question(el) : label(el));
      continue;
    }
    const v = el.validity;
    const bad = (v && !v.valid && !v.valueMissing) || el.getAttribute("aria-invalid") === "true" || el.classList.contains("ng-invalid");
    if (bad) invalid.push(label(el));
  }
  // What the page itself says is wrong.
  const ERR = "[role=alert], .error, .errors, .invalid-feedback, .field-error, .error-message, .help-block-error, .wpcf7-not-valid-tip, .parsley-errors-list li";
  const errors = [...new Set([...scope.querySelectorAll(ERR)].filter(shown).map((e) => clean(e.textContent)).filter((t) => t.length > 3 && t.length < 200 && /[a-z]/i.test(t) && !/captcha|robot/i.test(t)))].slice(0, 5);

  /* resume */
  const RESUMEISH = /resume|résumé|curriculum|(^|[^a-z])cv([^a-z]|$)/i;
  // A box in a hidden part of the form (a later step) isn't asked for yet. The
  // box itself and its wrapper are often hidden behind a drop zone: from there up.
  const laterStep = (f) => {
    const up = (n) => n.parentElement || n.getRootNode().host || null;
    for (let n = up(f) && up(up(f)); n && n.nodeType === 1; n = up(n)) if (n.hidden || getComputedStyle(n).display === "none") return true;
    return false;
  };
  const boxes = deep(scope, "input[type=file]").filter((f) => !f.disabled && !laterStep(f));
  const about = (f) => `${label(f)} ${f.name} ${f.id} ${f.getAttribute("data-field-identifier") || ""} ${f.getAttribute("data-ui") || ""}`;
  const held = boxes.some((f) => [...(f.files || [])].some((x) => x.name === resumeName && x.size > 0));
  const bodyText = clean(scope === document ? document.body.innerText : scope.innerText);
  const stem = (resumeName || "").replace(/\.[a-z0-9]+$/i, "");
  return {
    url: location.href,
    submit: button ? { text: words(button).slice(0, 60) || "Submit", disabled: !!off(button) } : null,
    required: [...new Set(required)].slice(0, 20),
    invalid: [...new Set(invalid)].slice(0, 20),
    errors,
    // where the resume is, as far as the page shows
    resume: {
      box: boxes.some((f) => RESUMEISH.test(about(f)) || f.hasAttribute("data-matrix-resume")),
      held,
      named: !!resumeName && (bodyText.includes(resumeName) || (stem.length >= 8 && bodyText.includes(stem))),
    },
    // filled fields that are empty now (the page reset them)
    emptied: filled.filter((el) => el.hasAttribute("data-matrix-filled") && el.isConnected && "value" in el && el.type !== "checkbox" && el.type !== "radio" && el.getAttribute("role") !== "combobox" && el.tagName !== "BUTTON" && !el.value).map(label).slice(0, 10),
    marked: filled.length,
  };
}

/** What the page shows now, for comparing before and after Submit. */
export function pageProof() {
  const text = (document.body?.innerText || "").replace(/\s+/g, " ");
  const shown = (el) => el.getClientRects().length > 0;
  const errs = [...document.querySelectorAll("[aria-invalid=true], [role=alert], .error, .errors, .invalid-feedback, .field-error, .error-message, .wpcf7-not-valid-tip, .wpcf7-response-output")].filter(shown).map((e) => e.textContent.replace(/\s+/g, " ").trim());
  return {
    url: location.href,
    title: document.title.slice(0, 200),
    text: text.slice(0, 20_000),
    fields: [...document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=search]), textarea, select")].filter(shown).length,
    marked: document.querySelectorAll("[data-matrix-filled]").length,
    errors: [...new Set(errs)].filter((t) => t.length > 3 && t.length < 200).slice(0, 5),
  };
}

/** Signs that the page wants the visitor to sign in. */
/**
 * In the page: the words of a site's anti-bot block ("Access is temporarily
 * restricted", Cloudflare's "Just a moment…", CloudFront's "The request
 * could not be satisfied"), when the page has no form. MATRIX never gets
 * around these; it says so instead of "no form found".
 */
export function botBlock() {
  const fields = [...document.querySelectorAll("input:not([type=hidden]), textarea, select")].filter((el) => el.getClientRects().length > 0).length;
  if (fields >= 2) return null;
  const text = `${document.title} ${(document.body?.innerText || "").slice(0, 4000)}`.replace(/\s+/g, " ");
  return (
    /\b(access (is )?(temporarily )?(restricted|denied|blocked)|unusual (activity|traffic) from your (device|network|computer)|automated \(bot\) activity|are you a (robot|human)\??|verify(ing)? (that )?you are (a )?human|just a moment\.\.\.|checking (if the site connection is secure|your browser)|attention required!? \| cloudflare|the request could not be satisfied|request (was )?blocked|pardon our interruption|please enable js and disable any ad ?blocker)/i.exec(text)?.[0] ?? null
  );
}

export function authSigns() {
  const shown = (el) => {
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && el.getClientRects().length > 0;
  };
  const text = (document.body?.innerText || "").replace(/\s+/g, " ").slice(0, 6000);
  const buttons = [...document.querySelectorAll("a, button, [role=button], input[type=submit]")].filter(shown).map((b) => (b.textContent || b.value || "").replace(/\s+/g, " ").trim());
  return {
    url: location.href,
    title: document.title.slice(0, 200),
    password: [...document.querySelectorAll("input[type=password]")].filter(shown).length,
    said: /\b((please |you (must|need to|have to) |kindly )?(sign|log) ?in (to|before|with)[^.]{0,30}(apply|continue|proceed|submit|fill|form|view)|login required|sign-in required|(create|register) (an|your|for an) account to (apply|continue)|(your )?session (has |is )?(expired|timed out))/i.exec(text)?.[0] ?? null,
    expired: /session (has |is )?(expired|timed out)/i.test(text),
    social: buttons.filter((b) => /^(sign in|log ?in|continue|sign up) with (google|linkedin|microsoft|facebook|apple|github)$/i.test(b)).slice(0, 4),
    chooser: /choose an account/i.test(text),
  };
}

/**
 * Addresses this page gives for applications: an Apply link that writes an
 * email, or a careers mailbox with the words around it. Others (sales@,
 * info@) are never returned. The API checks them again before using one.
 */
export function careerEmails() {
  const ROLE = /^(careers?|jobs?|hr|hrd|hiring|recruit(er|ment|ing)?|talent|resumes?|cvs?|joinus|join|people|work)([._-].*)?@/i;
  const ABOUT = /career|\bcvs?\b|resume|apply|application|recruit|\bhr\b|hiring|join (us|our)|job/i;
  const out = new Map();
  const add = (email, context) => {
    const e = email.toLowerCase().replace(/^[.\-_]+|[.\-_]+$/g, "");
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e) || /\.(png|jpe?g|svg|gif|webp)$/.test(e)) return;
    if (!out.has(e)) out.set(e, context.replace(/\s+/g, " ").trim().slice(0, 160));
  };
  for (const a of document.querySelectorAll("a[href^='mailto:']")) {
    const e = decodeURIComponent(a.getAttribute("href").slice(7).split("?")[0]).trim();
    const around = `${a.textContent} ${a.parentElement?.textContent ?? ""}`.slice(0, 300);
    if (ROLE.test(e) || (/^\s*apply\b/i.test(a.textContent || ""))) add(e, around);
  }
  const text = document.body?.innerText ?? "";
  for (const m of text.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) {
    const before = text.slice(Math.max(0, m.index - 100), m.index);
    if (ROLE.test(m[0]) && ABOUT.test(`${before} ${m[0]}`)) add(m[0], `${before}${m[0]}`);
  }
  return [...out].slice(0, 5).map(([email, context]) => ({ email, context }));
}

/* ------------------------------------------------------------- pure */

const IDP = [
  ["Google", /^accounts\.google\.com$/, null],
  ["Microsoft", /^login\.(microsoftonline|live)\.com$/, null],
  ["LinkedIn", /(^|\.)linkedin\.com$/, /^\/(login|uas|checkpoint|authwall|oauth|signup)/],
  ["GitHub", /^github\.com$/, /^\/(login|session)/],
  ["Apple", /^appleid\.apple\.com$/, null],
  ["Facebook", /(^|\.)facebook\.com$/, /^\/(login|dialog|v[\d.]+\/dialog)/],
  ["Okta", /\.okta(preview)?\.com$/, null],
  ["Auth0", /\.auth0\.com$/, null],
];
const LOGIN_PATH = /\/(log-?in|sign-?in|signin|sso|auth(enticate|orize)?|register|sign-?up|create-?account|users\/sign_in)(\/|$|\.|\?)/i;

/**
 * Whether this page is a sign-in wall instead of an application form.
 * `fields` is how many form fields it shows. Returns null, or
 * { code: "auth_required", provider, reason }.
 */
export function authWall(signs, fields) {
  let u = null;
  try {
    u = new URL(signs.url);
  } catch {
    // about:blank and the like
  }
  const host = u?.hostname ?? "";
  const wall = (provider, reason) => ({ code: "auth_required", provider, reason });
  const idp = u && IDP.find(([, h, path]) => h.test(host) && (!path || path.test(u.pathname)));
  if (idp) return wall(idp[0], `The company's form opens only after signing in with ${idp[0]}, and MATRIX doesn't sign in for you.`);
  if (signs.chooser) return wall("Google", "The page asks which account to sign in with, and MATRIX doesn't sign in for you.");
  if (signs.expired && fields < 4) return wall(host, "The site says its session expired and asks to sign in again.");
  if (signs.password >= 2) return wall(host, "The company asks you to create an account before applying, and MATRIX doesn't create accounts for you.");
  if (signs.password) return wall(host, "The page asks you to sign in, and MATRIX doesn't sign in for you.");
  if (fields < 4 && signs.said) return wall(host, `The page says “${signs.said.slice(0, 100)}”, and MATRIX doesn't sign in for you.`);
  if (fields < 4 && u && LOGIN_PATH.test(u.pathname) ) return wall(host, "The Apply button leads to a sign-in page, and MATRIX doesn't sign in for you.");
  if (fields < 2 && signs.social?.length) return wall(signs.social[0].split(" ").pop(), `The page offers only “${signs.social[0]}”, and MATRIX doesn't sign in for you.`);
  return null;
}

/**
 * The address an "email us" link writes to: mailto:, Gmail's and Outlook's
 * compose pages, also behind the sign-in page they redirect to.
 */
export function emailFromUrl(url, depth = 0) {
  if (!url || depth > 3) return null;
  const valid = (e) => (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test((e || "").trim()) ? e.trim().toLowerCase() : null);
  if (/^mailto:/i.test(url)) {
    try {
      return valid(decodeURIComponent(url.slice(7).split("?")[0]));
    } catch {
      return null;
    }
  }
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (/^mail\.google\.com$|^outlook\.(live|office)\.com$/.test(u.hostname)) return valid(u.searchParams.get("to"));
  if (u.hostname === "accounts.google.com") return emailFromUrl(u.searchParams.get("continue") ?? u.searchParams.get("followup"), depth + 1);
  return null;
}

/** How the resume is known to be on the form; null when it isn't. */
export function resumeProof(state, uploads = []) {
  if (uploads.some((u) => u.ok === false) && !uploads.some((u) => u.ok)) return null;
  if (state.resume.held) return "in the form's file box";
  if (uploads.some((u) => u.ok)) return "uploaded, and the site accepted it";
  if (state.resume.named) return "shown on the form by name";
  return null;
}

/**
 * The generic readiness check. `fill` is what the filler returned, `state`
 * is formState(). `captcha`: "none", "pending" (the candidate still has to
 * pass it) or "passed". `uploads`: file uploads seen ([{ ok, status }]).
 * `offline`: the nightly check fills with the network cut, so an upload
 * can't be confirmed there. `errorsBefore`: what the page showed before we
 * filled it.
 *
 * Ready means: nothing required is missing or invalid, the resume is on the
 * form, and the Submit button is there and works (or waits only for the
 * candidate's robot check).
 */
export function verdict({ fill, state, captcha = "none", uploads = [], wantResume = true, offline = false, wall = null, errorsBefore = [] }) {
  const blockers = [];
  const block = (code, detail, items) => blockers.push({ code, detail, ...(items?.length ? { items } : {}) });
  if (wall) block("auth_required", wall.reason);

  const consent = (fill.asks ?? []).filter((a) => a.kind === "consent").map((a) => a.label);
  const missing = fill.requiredLeft.filter((l) => !consent.includes(l));
  // Fields only the page marks; the same one under another label isn't named twice.
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const known = fill.requiredLeft.map(norm);
  const extra = missing.length || consent.length ? [] : state.required.filter((l) => !known.some((k) => k.includes(norm(l)) || norm(l).includes(k)));
  if (missing.length || extra.length) block("required", `These required fields need answers MATRIX doesn't have: ${[...missing, ...extra].join(", ")}.`, [...missing, ...extra]);
  if (consent.length) block("consent", `The form asks you to agree to: ${consent.join("; ")}`.slice(0, 600), consent);
  if (state.invalid.length) block("invalid_fields", `The form doesn't accept what's in: ${state.invalid.join(", ")}.`, state.invalid);

  const proof = resumeProof(state, uploads);
  const asked = fill.resumeField || state.resume.box;
  if (wantResume && asked) {
    if (fill.resumeProblem) block("resume_refused", fill.resumeProblem);
    else if (!fill.resume) block("resume_missing", "The form asks for a resume, and it couldn't be attached.");
    else if (uploads.length && !uploads.some((u) => u.ok) && !offline) block("upload_failed", `The company's site refused the resume upload${uploads[0].status ? ` (error ${uploads[0].status})` : ""}.`);
    else if (!proof && !offline) block("resume_unverified", "The form doesn't show that it has your resume.");
  }
  // A page error counts once nothing else explains it.
  const errors = state.errors.filter((e) => !errorsBefore.includes(e));
  if (!blockers.length && errors.length) block("page_errors", `The page shows: ${errors.join("; ")}`.slice(0, 400));

  if (!state.submit) block("submit_missing", "I couldn't find the form's Submit button.");
  else if (state.submit.disabled && fill.refused?.length) block("consent_refused", `The form can't be sent without agreeing to “${fill.refused[0].slice(0, 300)}”, and you said No to that.`, fill.refused);
  else if (state.submit.disabled && captcha !== "pending" && !blockers.length) block("submit_disabled", `The form's “${state.submit.text}” button is still switched off, so the form isn't complete.`);

  return {
    ready: blockers.length === 0,
    blockers,
    submit: state.submit,
    captcha,
    resume: asked ? (proof ?? (fill.resume ? "given, not confirmed" : "missing")) : "not asked for",
    checks: {
      signedOutPage: !wall,
      required: !missing.length && !extra.length,
      consent: !consent.length,
      valid: !state.invalid.length && !errors.length,
      resume: !blockers.some((b) => /^(resume|upload)_/.test(b.code)),
      submitFound: !!state.submit,
      submitEnabled: !!state.submit && !state.submit.disabled,
      robotCheck: captcha,
    },
  };
}

const CONFIRMED =
  /((thank(s| you))[^.!]{0,80}(appl(y|ied|ication)|submi|interest|message)[^.!]*[.!]?|(your )?application (has been |was |is )?(successfully )?(received|submitted|sent)[^.!]*[.!]?|(successfully|already) (submitted|applied)[^.!]*[.!]?|we('ve| have) received your (application|resume|details)[^.!]*[.!]?|(form|message|response|details) (has been |have been |was |were )(successfully )?(submitted|sent|recorded|received)[^.!]*[.!]?)/gi;
const DENIED = /\b(not|couldn'?t|could not|unable|fail(ed|ure)?|error|before|once|unless|until|closed|no longer|expired)\b|application will be/i;
const DONE_URL = /\/(success|thank[-_]?you|thanks|confirmation|confirmed|submitted|application[-_]?(complete|submitted|received)|applied)(\/|$|\?|\.|-)/i;
const REFERENCE = /\b(?:application|reference|ref|tracking|confirmation)\s*(?:id|no|number|code|#)?\s*[:#]\s*([a-z0-9][a-z0-9-]{3,30})\b/i;
/** A page asking for a code the employer just sent by email or SMS (audit MX-28). */
const SENT_CODE =
  /[^.!?\n]*(\b(enter|type|input|provide)\b[^.!?\n]{0,60}\b(code|pin|otp|one[- ]time password)\b[^.!?\n]{0,80}\b(sent|emailed|texted|e-?mail|inbox|sms|phone)\b|\bwe('ve| have)? (just )?(sent|emailed|texted)\b[^.!?\n]{0,80}\b(code|pin|otp)\b)[^.!?\n]*[.!?]?/gi;

/**
 * What pressing Submit led to, from the page before and after (pageProof).
 * Only something new on the page is proof: "Thank you for your interest in
 * joining us" above the form isn't.
 *
 * { status: "verified", evidence: { kind, text, url, reference? } }
 * | { status: "rejected" | "unverified" | "needs_code", text }
 */
export function judgeOutcome(before, after) {
  // "Enter the code we emailed you": not received yet, and not an error.
  // Only the candidate can finish it (MATRIX never reads their inbox).
  const code = [...after.text.matchAll(SENT_CODE)].map((m) => m[0].trim()).find((t) => !before.text.includes(t));
  if (code) {
    return {
      status: "needs_code",
      text: `After Submit, the company's page asked for a code it sent you: “${code.slice(0, 160)}”. The application may not be complete. Check your email or phone for the company's message and follow it; if it only works on the page MATRIX had open, apply again yourself on the apply page (the extension fills the form). Don't ask MATRIX to submit it again.`.slice(0, 600),
    };
  }
  const fresh = [...after.text.matchAll(CONFIRMED)].map((m) => m[0].trim()).filter((t) => !before.text.includes(t) && !DENIED.test(t));
  const reference = REFERENCE.exec(after.text);
  const isNew = reference && /\d/.test(reference[1]) && !before.text.includes(reference[0]) ? reference[1] : undefined;
  const newErrors = after.errors.filter((e) => !before.errors.includes(e) && !fresh.some((t) => e.includes(t)));
  // The form is still there, with complaints: it wasn't taken, whatever else it says.
  const stillThere = after.url === before.url && after.marked > 0 && after.fields >= before.fields;
  if (fresh.length && !(stillThere && newErrors.length)) {
    return { status: "verified", evidence: { kind: "confirmation_text", text: (fresh.find((t) => /received|submitted|sent|recorded/i.test(t)) ?? fresh[0]).slice(0, 200), url: after.url, ...(isNew ? { reference: isNew } : {}) } };
  }
  const moved = after.url !== before.url && DONE_URL.test(after.url) && !DONE_URL.test(before.url);
  if (moved && !newErrors.length && after.fields < Math.max(before.fields, 2)) {
    return { status: "verified", evidence: { kind: "confirmation_page", text: `The site moved to its confirmation page (${new URL(after.url).pathname})`.slice(0, 200), url: after.url, ...(isNew ? { reference: isNew } : {}) } };
  }
  if (newErrors.length && after.marked > 0) return { status: "rejected", text: `The page shows: ${newErrors.slice(0, 3).join("; ")}`.slice(0, 300) };
  return { status: "unverified", text: "The page didn't say the application was received." };
}

/**
 * Watches a page for file uploads (a site that sends the resume as soon as
 * it's chosen), so "attached" can be checked against the server's answer.
 */
export function watchUploads(page) {
  const seen = [];
  const pending = new Map();
  const isUpload = (req) => /^(POST|PUT)$/.test(req.method()) && /multipart\/form-data|application\/(pdf|msword|vnd\.openxml)/i.test(req.headers()["content-type"] ?? "");
  const onRequest = (req) => {
    if (!isUpload(req)) return;
    const u = { url: req.url().split("?")[0].slice(0, 200), ok: undefined, status: undefined };
    pending.set(req, u);
    seen.push(u);
  };
  const onResponse = (res) => {
    const u = pending.get(res.request());
    if (!u) return;
    u.status = res.status();
    u.ok = res.ok();
    pending.delete(res.request());
  };
  const onFailed = (req) => {
    const u = pending.get(req);
    if (!u) return;
    u.ok = false;
    pending.delete(req);
  };
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfailed", onFailed);
  return {
    seen,
    /** Waits until uploads that started have an answer. */
    async settled(ms = 15_000) {
      const end = Date.now() + ms;
      while (pending.size && Date.now() < end) await new Promise((r) => setTimeout(r, 150));
      for (const u of pending.values()) u.ok = false; // no answer in time
    },
    stop() {
      page.off("request", onRequest);
      page.off("response", onResponse);
      page.off("requestfailed", onFailed);
    },
  };
}
