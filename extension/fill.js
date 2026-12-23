/**
 * Fills a job application form on the open page with the candidate's
 * approved answers. Injected into the tab by the popup
 * (chrome.scripting.executeScript), so it must stay self-contained: no
 * imports and no outside variables.
 *
 * It never submits, never presses Next or Submit, and never overwrites a field
 * that already has a value. It clicks only to open a dropdown and pick an
 * option, to tick a box it may tick, and to choose a radio answer. It returns what it filled and what it left.
 *
 * Checkboxes: a consent box (privacy policy, terms, "I agree to my data being
 * processed") is ticked only when the candidate allowed it: the standing
 * answer `application_consent`, or their own "Yes" to that exact text. An
 * opt-in to interviews being recorded or transcribed needs the latter.
 * Otherwise it is reported, also when the page doesn't mark it required
 * (Keka keeps its Submit button off until it's ticked). A box that states a
 * fact about the candidate ("I am authorised to work…") or signs them up for
 * something (newsletters, talent pools) is ticked only on their own "Yes" to
 * that exact text. Dates are never guessed: only a date the candidate saved
 * for that question is used.
 *
 * Where an answer comes from, in order: the profile and standard answers
 * (rules), the candidate's saved answer to this exact question, then a label
 * match or draft by AI (`mapping`). If one doesn't fit the field (no such
 * option, say), the next is tried.
 *
 * input: {
 *   fields: [{ key, label, value }],   // approved answers from MATRIX
 *   mapping?: { [pageLabel]: key },     // extra matches suggested by Claude
 *   resume?: { name, type, base64 },    // the resume to attach, if any
 *   dropdownWaitMs?: number,            // how long a custom dropdown may take to show its options (default 1500)
 *   dryRun?: boolean,                   // match fields but change nothing
 *   phase?: "resume",                   // only attach the resume (for sites that fill the form from it)
 * }
 * returns: {
 *   filled: [{ label, key, how: "rule" | "saved" | "ai" }], // key "consent" for a ticked consent box
 *   unmatched: [label],   // empty fields no rule matched (worth asking about)
 *   left: [label],        // fields still empty after filling
 *   requiredLeft: [label], // of those, the ones the form marks required
 *   openLeft: [label],    // of those, free-text boxes (an AI draft may answer them, after checks)
 *   asks: [{ label, kind, options? }], // requiredLeft with the kind of answer it takes and the form's own options:
 *                         // text | long | number | date | month | choice | multi | consent | fact, or
 *                         // file | manual (only the candidate can do it, on the page)
 *   refused: [label],     // consent boxes left unticked because the candidate said No to them
 *   resume: boolean,      // whether the resume was given to the form (the worker still verifies it)
 *   resumeField: boolean, // the form has a place for a resume
 *   resumeProblem?: string, // why the resume can't go there (file type, size)
 * }
 */
export async function matrixFill(input) {
  const values = new Map(input.fields.map((f) => [f.key, f.value]));
  const mapping = input.mapping || {};
  // Dry run: work out what would be filled without typing, ticking or
  // attaching anything, so a check of a real company form leaves no trace.
  const dry = !!input.dryRun;
  const doc = document;
  /**
   * Every element matching `sel`, also inside open shadow roots (forms drawn
   * by web components). A closed shadow root can't be reached by any script.
   */
  const deepAll = (sel, root = doc) => {
    const out = [...root.querySelectorAll(sel)];
    for (const host of root.querySelectorAll("*")) if (host.shadowRoot) out.push(...deepAll(sel, host.shadowRoot));
    return out;
  };
  /** The document or shadow root a field lives in: its labels are looked up there. */
  const rootOf = (el) => {
    const r = el.getRootNode();
    return r && typeof r.querySelector === "function" ? r : doc;
  };

  /* ---------------------------------------------------------- labels */
  const norm = (s) =>
    String(s || "")
      .toLowerCase()
      // "First name*Required" (Teamtailor), "…?*(required)" (Recruitee)
      .replace(/[*✱]\s*\(?required\)?|\*|✱|\(required\)|\(optional\)/g, " ")
      .replace(/[^a-z0-9+#]+/g, " ")
      .trim();
  const clean = (s) => String(s || "").replace(/\s+/g, " ").replace(/\s*[*✱]\s*\(?required\)?\s*$/i, "").replace(/\s*[*✱]\s*$/, "").trim();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const text = (el) => {
    if (!el) return "";
    if (!el.querySelector("svg, style, script")) return clean(el.textContent);
    const copy = el.cloneNode(true); // an icon's fallback text isn't the label's
    copy.querySelectorAll("svg, style, script").forEach((n) => n.remove());
    return clean(copy.textContent);
  };
  /** Fields whose nearby label carries a required mark ("Position *"), noticed while reading labels. */
  const starred = new WeakSet();
  const STAR = /^\s*[*✱]|[*✱]\s*:?\s*$/;

  function labelOf(el) {
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by
        .split(/\s+/)
        .map((id) => text(rootOf(el).getElementById(id)))
        .join(" ")
        .trim();
      if (t) return t;
    }
    if (el.getAttribute("aria-label")) {
      const t = clean(el.getAttribute("aria-label").replace(/\b(select one|required|optional)\b/gi, " "));
      if (t) return t;
    }
    if (el.id) {
      const l = rootOf(el).querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (text(l)) return text(l);
    }
    const wrap = el.closest("label");
    if (wrap) {
      const copy = wrap.cloneNode(true);
      copy.querySelectorAll("input, select, textarea, option").forEach((n) => n.remove());
      if (text(copy)) return text(copy);
    }
    // A label-like element just before the field in its container (common in
    // Angular/Keka forms that don't link labels to inputs).
    let node = el;
    for (let depth = 0; depth < 4 && node && node !== doc.body && node.tagName !== "FORM"; depth++) { // what's above a form isn't a field's label
      let prev = node.previousElementSibling;
      while (prev) {
        // another field comes first: what's before it is that field's label
        if (prev.matches("input, select, textarea, button") || prev.querySelector("input, select, textarea")) break;
        const forOther = prev.matches("label[for]") && prev.htmlFor !== el.id && !rootOf(el).getElementById(prev.htmlFor)?.contains(el);
        // A hidden validation message ("A full name is required", Breezy) sits
        // between the last field and this one's label: never a label.
        const message = prev.matches("[class*='error'], [role=alert], [aria-live]") || (!prev.matches("label") && !shown(prev));
        if (!forOther && !message && prev.matches("label, legend, .label, [class*='label'], h3, h4, h5, h6, p, span, div, td, th, dt")) {
          const t = text(prev);
          if (t && t.length <= 160) {
            if (STAR.test(prev.textContent)) starred.add(el);
            return t;
          }
        }
        prev = prev.previousElementSibling;
      }
      node = node.parentElement;
    }
    // "--Are you willing to relocate?--": the question is the list's first line.
    const first = el instanceof HTMLSelectElement && el.options[0];
    if (first && (/\?/.test(first.text) || (!first.value && norm(first.text).split(" ").length >= 4))) {
      return clean(first.text.replace(/^[\s\-–—]+|[\s\-–—]+$/g, ""));
    }
    // Inside a web component: the component's own label attribute, or the label before it.
    const host = el.getRootNode()?.host;
    if (host) {
      const t = clean(host.getAttribute("label") || host.getAttribute("aria-label") || "");
      if (t) return t;
      if (host.id) {
        const l = rootOf(host).querySelector(`label[for="${CSS.escape(host.id)}"]`);
        if (text(l)) return text(l);
      }
      const prev = host.previousElementSibling;
      if (prev && prev.matches("label, legend, .label, [class*='label']") && text(prev) && text(prev).length <= 160) return text(prev);
    }
    if (el.placeholder) return clean(el.placeholder);
    if (el.name) return clean(el.name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.[\]]+/g, " "));
    return "";
  }

  /* ----------------------------------------------------------- rules */
  const RULES = [
    ["first_name", /^(legal )?(first|given)( ?names?)?( s)?$|^fname$/],
    ["last_name", /^(legal )?(last|family|sur)( ?name)?$|^surname$|^lname$/],
    // "What is your full name?" (live, bunq's Recruitee form); never "legal name"
    ["full_name", /^(full |your |candidate |applicant )?name$|^name of (the )?(candidate|applicant)$|^(what is|what s|please (enter|give|provide|state)|enter) your (full )?name$/],
    ["email", /e ?mail/],
    ["phone", /phone(?! (device|type|extension|ext|code))|mobile(?! (device|type))|contact (no|number)|whatsapp|cell/],
    ["expected_ctc", /(expected|desired)( monthly| annual| yearly)? (ctc|salary|compensation|package)|salary expectation/],
    ["current_ctc_lpa", /(current|present|existing|last drawn)( monthly| annual| yearly)? (ctc|salary|compensation|package)|^ctc$/],
    // "Available to join (in days)", "Notice period (in days)": a number of days
    ["notice_days", /\b(join|joining|notice)\b.*\bdays?\b|\bdays?\b.*\b(join|joining|notice)\b/],
    ["notice_period", /notice/],
    ["experience_months", /\bexperience\b.*\bmonths?\b|\bmonths?\b.*\bexperience\b/],
    ["experience", /total (work )?experience|years of experience|experience in years|^(work )?experience( years)?$|^exp$/],
    ["role_title", /current (role|designation|title|position|job title)|^designation$/],
    ["current_company", /current (company|employer|organi[sz]ation)|^(company|employer) name$/],
    // Only ever the candidate's own answers (Settings → Application answers).
    ["gender", /^gender$|^sex$|^gender identity$/],
    ["highest_qualification", /highest (qualification|education|degree)|^(educational )?qualification$|^education( qualification)?$|^degree$/],
    ["nationality", /nationality/],
    ["headline", /^(profile |professional )?headline$/],
    // Only when the candidate approved a cover letter for this application.
    ["cover_letter", /^(your )?cover(ing)? ?letter( text)?$|^motivation(al)? letter$|^paste (your )?cover letter/],
    ["resume_name", /(resume|cv) file ?name/],
    ["native_place", /native|home ?town|place of origin/],
    ["pin_code", /pin ?code|postal ?code|zip ?code|^pin$|^zip$/],
    ["address", /^(full |residential |current |permanent |postal |correspondence )?address( line 1)?$/],
    ["state", /^state$|^state (province|region)$/],
    ["preferred_location", /location preference|preferred (job |work )?location|^job location$|^preferred city$/],
    ["location", /current (city|location)|^city$|^(current )?location( city)?$|where are you (based|located)/],
    ["skills", /^(key |technical |primary |core )?skills?( set)?( comma separated)?$|^skill set|^technolog(y|ies)( stack)?$|^tech stack$/],
    ["job_title", /^(position|post|role|job|opening)( applied| applying)?( for)?$|^appl(y|ying|ied) for( the)?( position| post| role| job| technology)?$|^job title$/],
    ["work_authorization", /work authori[sz]ation|authori[sz]ed to work|right to work|visa status|citizenship/],
    ["willing_to_relocate", /relocat/],
    ["linkedin_url", /linked ?in/],
    ["github_url", /git ?hub/],
    ["portfolio_url", /portfolio|personal (website|site)|^website$/],
  ];
  const NEVER = /reference|referr|captcha|password|\botp\b|security code/;
  // Questions about someone else: an emergency contact, a parent, a spouse.
  // The candidate's own phone, email or name never answers them (MX-13):
  // only an answer the candidate saved for that very question does.
  const OTHER_PERSON = /emergency|next of kin|\bguardian|\bfather|\bmother(?! tongue)|\bparents?\b|\bspouse|\bhusband|\bwife\b|\brelatives?\b|\bnominee|alternat(e|ive)|secondary|second (phone|mobile|number|contact|email)|other (phone|mobile|number|contact)|\bfriends?\b|supervisor|\bmanager s|reporting (manager|to)|\bhr (contact|name|email|phone)|recruiter s|\breferee|landline|office (phone|number)/;
  const otherPerson = (n) => OTHER_PERSON.test(n);
  // Without a saved value these are the candidate's call: never sent to Claude
  // for matching, so "Expected CTC" can't end up with the current salary.
  const OWN_CALL = /expected|desired|expectation/;
  const byLabel = new Map(input.fields.filter((f) => !/^c_/.test(f.key)).map((f) => [norm(f.label), f.key]));
  // The candidate's own answers to questions forms asked. Long questions are
  // saved shortened, so a saved one may be the start of the form's.
  const savedAnswers = input.fields.filter((f) => /^c_/.test(f.key)).map((f) => [norm(f.label), f.key, f.value]);
  function saved(label) {
    const n = norm(label);
    if (!n) return undefined;
    const hit = savedAnswers.find(([q]) => q === n) || savedAnswers.find(([q]) => q.length >= 150 && n.startsWith(q));
    return hit && { key: hit[1], value: hit[2], how: "saved" };
  }
  // "Right to work in the UK?" isn't answered by the right to work in India.
  const ABROAD = /\b(uk|u k|united kingdom|britain|england|usa|u s|united states|america|canada|australia|new zealand|eu|europe|european|germany|france|netherlands|ireland|singapore|uae|dubai|qatar|saudi)\b/;
  const abroad = (label, n) => ABROAD.test(n) || /\bUS\b/.test(label);

  function valueFor(key) {
    const full = values.get("full_name") || "";
    if (key === "first_name") return full.split(/\s+/)[0] || undefined;
    if (key === "last_name") return full.split(/\s+/).slice(1).join(" ") || undefined;
    if (key === "resume_name") return input.resume?.name || (dry ? "resume" : undefined); // a dry run types nothing
    return values.get(key);
  }
  // "Years of experience with React?" asks about one skill, not the total.
  const GENERAL = new Set(["experience", "years", "yrs", "months", "the", "it", "industry", "relevant", "total", "work", "professional", "overall"]);
  function perSkill(n) {
    if (/\b(total|overall)\b/.test(n)) return false;
    return [...n.matchAll(/\b(?:with|in|using|on|of)\s+([a-z0-9+#.]+)/g)].some((m) => !GENERAL.has(m[1]));
  }
  // "Are you subject to any employment agreements with your current
  // employer?", "Will you require sponsorship for a visa to remain in your
  // current location?": a yes/no question is never answered with a fact such
  // as the candidate's company or city (live, GitLab's Greenhouse form,
  // 23 Dec 2026). Only keys whose answer is itself a yes or no may take one;
  // the rest are the candidate's to answer.
  const YES_NO = /^(are|is|will|would|do|does|did|have|has|had|can|could|were|was|should|may|must)\b/;
  const YES_NO_KEYS = new Set(["work_authorization", "willing_to_relocate"]);
  function ruleKey(label) {
    const n = norm(label);
    if (!n || NEVER.test(n)) return undefined;
    if (byLabel.has(n)) return byLabel.get(n); // the same question as a saved answer
    if (otherPerson(n)) return undefined;
    for (const [key, re] of RULES) {
      if (YES_NO.test(n) && !YES_NO_KEYS.has(key)) continue;
      if ((key === "experience" || key === "experience_months") && perSkill(n)) continue;
      if ((key === "work_authorization" || key === "willing_to_relocate") && abroad(label, n)) continue;
      if (re.test(n) && valueFor(key) !== undefined) return key;
    }
    return undefined;
  }

  // What counts as consent to this application, and what never does.
  const CONSENT = /\b(agree|accept|consent|acknowledge)\b|privacy (policy|notice|statement)|terms? (and |& |of )?(conditions|use|service)|data (protection|processing|privacy)|gdpr|dpdp|process(ing)? (of )?my (personal )?(data|information)|\b(confirm|declare|certify) that (the |all )?(information|details|above)/;
  const CLAIM = /\bi (am|hold|was|will)\b|\bi have (?!read|understood|reviewed)|\byears?\b|citizen|visa|authori[sz]ed to work|right to work|sponsorship|degree|graduat|relocat|over the age|\b18\b|criminal|convict|currently employed|notice period|disabilit|veteran/;
  const SIGNUP = /newsletter|marketing|promotion|offers|updates|future|talent (pool|community|network)|job alerts|subscribe|contact me about|whatsapp|\bsms\b/;
  // Agreements with a price: never covered by a general consent.
  const TERMS_OF_WORK = /\bbond\b|service agreement|salary|\bctc\b|\bshifts?\b|penalty|\bfees?\b|deposit|background (check|verification)|probation|non compete/;
  // Opt-ins to how interviews are handled, never covered by a general
  // consent: Palantir asks whether AI notetakers may transcribe interviews,
  // citing its privacy policy (live, 22 Dec 2026).
  const OPT_IN = /\bopt (in|out)\b|transcri|note ?takers?|(audio|video|interviews?|conversations?|calls?) (are |will be |may be )?record|record(ed|ing)? (of )?(the |your |our )?(audio|video|interviews?|conversations?|calls?)/;
  // When the page doesn't mark its box required, the box must plainly be
  // about this application's data or terms.
  const CONSENT_FOR = /privacy|personal (data|information)|data (protection|processing|privacy)|process(ing)? (of )?(the |my |your )?(personal )?(data|information)|terms/;
  const consentLike = (n, required) => CONSENT.test(n) && !CLAIM.test(n) && !SIGNUP.test(n) && !TERMS_OF_WORK.test(n) && (required || CONSENT_FOR.test(n));
  const says = (v) => (/^\s*(i )?(agree|accept|consent)\b/i.test(v || "") ? "yes" : yesNo(v || ""));
  /** "yes" when the candidate allowed this consent, "no" when they refused it, else undefined: ask. */
  const consentTo = (label) =>
    says(saved(label)?.value) ?? (!OPT_IN.test(norm(label)) && says(values.get("application_consent")) === "yes" ? "yes" : undefined);

  /* --------------------------------------------------------- setting */
  function visible(el) {
    if (el.disabled || el.readOnly || el.hidden || el.closest("[hidden], [aria-hidden='true']")) return false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement || n.getRootNode()?.host) { // up through web components too
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden") return false;
    }
    return true;
  }
  /** Shown on the page, whatever its own attributes say (a label, a wrapper, a read-only box). */
  function shown(el) {
    if (!el || el.closest("[hidden]")) return false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement || n.getRootNode()?.host) { // up through web components too
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden") return false;
    }
    return true;
  }
  // Libraries that hide the real <select> and draw their own beside it.
  const WIDGET = ".select2, .select2-container, .chosen-container, .nice-select, .selectize-control, .ts-wrapper, .bootstrap-select";
  const behindWidget = (el) =>
    el instanceof HTMLSelectElement && !el.disabled && [el.nextElementSibling, el.previousElementSibling, el.parentElement].some((n) => n && n.matches(WIDGET) && shown(n));
  /** What a person would click for a radio or checkbox whose input is hidden behind a drawn one. */
  function face(el) {
    const f = el.closest("[role=radio], [role=checkbox]") || el.closest("label") || (el.id && rootOf(el).querySelector(`label[for="${CSS.escape(el.id)}"]`));
    return f && !f.closest("[aria-hidden='true']") && shown(f) ? f : null;
  }
  const isOn = (el) => el.checked || face(el)?.getAttribute("aria-checked") === "true";
  /** Ticks a radio or checkbox; false if the page didn't take it. */
  async function choose(el) {
    if (dry || isOn(el)) return true;
    const f = face(el);
    for (const target of visible(el) || !f ? [el, f] : [f, el]) {
      if (!target) continue;
      target.click();
      if (!isOn(el)) await wait(60); // the page may redraw it
      if (isOn(el)) {
        el.setAttribute("data-matrix-filled", "");
        return true;
      }
    }
    return false;
  }
  async function chooseAll(els) {
    for (const el of els) if (!(await choose(el))) return false;
    return true;
  }
  function usable(el) {
    // A file box is often hidden behind a drop zone or an "Upload" label: usable when that is shown.
    if (el.type === "file") return !el.disabled && (visible(el) || shown(el.parentElement) || (!!el.id && [...rootOf(el).querySelectorAll(`label[for="${CSS.escape(el.id)}"]`)].some(shown)));
    if (visible(el)) return true;
    if (el.type === "radio" || el.type === "checkbox") return !el.disabled && !!face(el);
    return behindWidget(el) || dateText(el);
  }
  function setNative(el, value) {
    if (dry) return;
    el.removeAttribute("data-matrix-blank");
    el.setAttribute("data-matrix-filled", "");
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
    el.focus && el.focus();
    setter.call(el, value); // React tracks the native setter, not el.value =
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  }
  const number = (v) => {
    const m = /\d+(\.\d+)?/.exec(v);
    return m ? m[0] : undefined;
  };
  const yesNo = (v) => (/^\s*(yes|y|true|open)\b/i.test(v) ? "yes" : /^\s*(no|n|false|not)\b/i.test(v) ? "no" : undefined);

  /* A date the candidate saved ("2000-01-31", "31/01/2000", "31 Jan 2000",
     "Jan 2000"); day first, as in India. Never a guess. */
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function parseDate(v) {
    const t = String(v || "").trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/,/g, " ").replace(/\s+/g, " ");
    let m;
    let y, mo, d;
    if ((m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(t))) [y, mo, d] = [m[1], m[2], m[3]];
    else if ((m = /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})$/.exec(t))) [d, mo, y] = [m[1], m[2], m[3]];
    else if ((m = /^(\d{1,2})[/.\-](\d{4})$/.exec(t))) [mo, y] = [m[1], m[2]];
    else if ((m = /^(?:(\d{1,2}) )?([a-z]{3,9}) (?:(\d{1,2}) )?(\d{4})$/.exec(t))) {
      mo = MONTHS.findIndex((name) => name.toLowerCase().startsWith(m[2]) || m[2] === `${name.toLowerCase().slice(0, 3)}t`) + 1;
      [d, y] = [m[1] || m[3], m[4]];
    } else return undefined;
    [y, mo, d] = [Number(y), Number(mo), d === undefined ? undefined : Number(d)];
    if (mo < 1 || mo > 12 || y < 1900 || y > 2100) return undefined;
    if (d !== undefined && (d < 1 || d > new Date(y, mo, 0).getDate())) return undefined;
    return { y, mo, d };
  }
  const two = (n) => String(n).padStart(2, "0");
  /** The date format a text box asks for ("DD-MM-YYYY"), from its placeholder or label. */
  const dateFormat = (el, label) =>
    /(?<![a-z])(d{1,2}|m{1,4}|y{4})([/.\- ])(d{1,2}|m{1,4}|y{2,4})(?:\2(d{1,2}|m{1,4}|y{2,4}))?(?![a-z])/i.exec(`${el.placeholder || ""} ${el.getAttribute("data-date-format") || ""} ${label || ""}`)?.[0];
  const DATE_Q = /\b(date of birth|birth ?date|dob|date of joining|(joining|start|end|relieving) date|date)\b/;
  /** A text box that takes a date, also a read-only one that a calendar fills. */
  function dateText(el) {
    if (el.tagName !== "INPUT" || !/^(text|)$/.test(el.type) || el.disabled || !shown(el)) return false;
    if (/hasDatepicker|datepicker|flatpickr/i.test(el.className) || dateFormat(el)) return true;
    const n = norm(`${labelOf(el)} ${el.readOnly ? (el.name || "").replace(/([a-z])([A-Z])/g, "$1 $2") : ""}`);
    return DATE_Q.test(n) && !/notice|days|\btime\b/.test(n);
  }
  /** Writes a saved date the way this field wants it; false when it can't. */
  function setDate(el, value, label) {
    const p = parseDate(value);
    if (!p || el.type === "datetime-local") return false;
    let out;
    if (el.type === "date") out = p.d && `${p.y}-${two(p.mo)}-${two(p.d)}`;
    else if (el.type === "month") out = `${p.y}-${two(p.mo)}`;
    else {
      const f = dateFormat(el, label) || (p.d ? "DD-MM-YYYY" : "MM-YYYY");
      if (/d/i.test(f) && !p.d) return false;
      out = f.replace(/y{4}|y{2}|m{1,4}|d{1,2}/gi, (x) => {
        if (/y/i.test(x)) return String(p.y).slice(-x.length);
        if (/d/i.test(x)) return x.length === 2 ? two(p.d) : String(p.d);
        return x.length === 4 ? MONTHS[p.mo - 1] : x.length === 3 ? MONTHS[p.mo - 1].slice(0, 3) : x.length === 2 ? two(p.mo) : String(p.mo);
      });
    }
    if (!out) return false;
    if (dry) return true;
    const before = el.value;
    setNative(el, out);
    const v = el.validity;
    if (el.value && !(v && (v.rangeUnderflow || v.rangeOverflow || v.badInput || v.patternMismatch))) return true;
    setNative(el, before); // outside the dates the form accepts
    return false;
  }

  // Levels of education, so "B.Tech" picks "Graduate" or "Bachelor's" and
  // "MCA" picks "Post Graduate"; never a level the candidate didn't state.
  const LEVELS = [
    ["doctorate", /\b(ph ?d|doctor(ate)?)\b/, /\b(ph ?d|doctor(ate|al)?)\b/],
    ["master", /\b(m ?tech|m ?e|mca|mba|m ?sc|m ?com|m ?a|master'?s?|post ?graduat\w*|pg)\b/, /\b(master'?s?|post ?graduat\w*|pg|m ?tech|mca|mba)\b/],
    ["bachelor", /\b(b ?tech|b ?e|bca|bba|b ?sc|b ?com|b ?a|bachelor'?s?|graduat\w*|ug|engineering)\b/, /\b(bachelor'?s?|graduat\w*|ug|degree|b ?tech)\b/],
    ["diploma", /\bdiploma\b/, /\bdiploma\b/],
    ["twelfth", /\b(12th|hsc|higher secondary|intermediate)\b/, /\b(12th|hsc|higher secondary|intermediate)\b/],
    ["tenth", /\b(10th|ssc|matric\w*)\b/, /\b(10th|ssc|matric\w*)\b/],
  ];
  function levelOption(opts, value) {
    const v = norm(value);
    const level = LEVELS.find(([, mine]) => mine.test(v));
    if (!level) return undefined;
    const higher = LEVELS.slice(0, LEVELS.indexOf(level)).map(([, , opt]) => opt);
    return opts.find((o) => {
      const t = norm(o.text);
      return level[2].test(t) && !higher.some((re) => re.test(t)) && !(level[0] === "bachelor" && /post|master|pg\b/.test(t));
    });
  }

  function pickOption(options, value, key) {
    const v = norm(value);
    const yn = yesNo(value);
    const n = parseFloat(number(value) ?? "NaN");
    const opts = options.filter((o) => norm(o.text) && !/^(select|choose|please select|\-+)/.test(norm(o.text)));
    // "Prefer not to say" is worded many ways; never anything else in its place
    const UNSAID = /prefer not|rather not|not (to )?(say|disclose|specif)|undisclosed|decline/;
    if (UNSAID.test(v)) return opts.find((o) => UNSAID.test(norm(o.text)));
    return (
      opts.find((o) => norm(o.text) === v || norm(o.value) === v) ||
      (yn && opts.find((o) => norm(o.text).startsWith(yn))) ||
      (!Number.isNaN(n) &&
        opts.find((o) => {
          const r = /(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)/.exec(o.text);
          if (r) return n >= parseFloat(r[1]) && n <= parseFloat(r[2]);
          const one = number(o.text);
          return one !== undefined && parseFloat(one) === n && norm(o.text).replace(/[0-9. ]/g, "").length <= 12;
        })) ||
      (v.length >= 3 && opts.find((o) => norm(o.text).includes(v) || v.includes(norm(o.text)))) ||
      (key === "highest_qualification" ? levelOption(opts, value) : undefined)
    );
  }

  /** A phone country-code picker, when the candidate's number is Indian. */
  function dialCode(el, label) {
    const opts = [...el.options];
    if (opts.filter((o) => /\+\s?\d{1,4}\b/.test(o.text)).length < 5) return false;
    if (!/country|dial|isd|code|^\+\d+$/.test(norm(`${label} ${el.name || ""} ${el.id || ""}`))) return false;
    const phone = (values.get("phone") || "").replace(/\D/g, "");
    return phone.length === 10 || (phone.length === 12 && phone.startsWith("91"));
  }
  /**
   * Rupees stated next to the field: a currency picker with INR, or a fixed
   * INR box (Keka draws "INR" as a read-only input beside Expected Salary).
   */
  function currencyNear(el) {
    const box = el.parentElement?.parentElement?.parentElement;
    if (!box) return false;
    if ([...box.querySelectorAll("select")].some((s) => s !== el && [...s.options].some((o) => /\binr\b|₹|rupee/i.test(o.text)))) return true;
    const rupees = /^\s*(inr|₹|rs\.?)\s*$/i;
    return [...box.querySelectorAll("input[readonly], input[disabled], span, div")].some(
      (n) => n !== el && !n.contains(el) && (n.matches("input") ? rupees.test(n.value) : !n.children.length && rupees.test(n.textContent || "")),
    );
  }
  /**
   * The candidate's CTC (in LPA) in the unit the field states: per month or
   * per year in rupees, or lakhs. With no unit stated, or a value that isn't
   * a plain LPA figure ("Fresher"), it stays as the candidate wrote it.
   */
  function salary(value, label, el) {
    if (!/^\s*\d+(\.\d+)?\s*(lpa|lakhs?|lacs?)?( per annum)?\s*$/i.test(value)) return value;
    const lpa = parseFloat(number(value));
    const n = norm(label);
    if (/month|\bpm\b/.test(n)) return String(Math.round((lpa * 100000) / 12));
    if (/\blpa\b|lakh|\blac/.test(n)) return String(lpa);
    if (/annual|yearly|per annum|\bpa\b|\binr\b|\brs\b|rupees/.test(n) || currencyNear(el)) return String(Math.round(lpa * 100000));
    return value;
  }

  function fill(el, value, key) {
    if ((key === "current_ctc_lpa" || key === "expected_ctc") && !(el instanceof HTMLSelectElement)) value = salary(value, labelOf(el), el);
    if (key === "skills" && el instanceof HTMLSelectElement) {
      // one of the candidate's own skills, exactly; never a near spelling ("Java" for "JavaScript")
      const mine = value.split(",").map(norm);
      const o = [...el.options].find((o) => mine.includes(norm(o.text)));
      if (!o) return false;
      setNative(el, o.value);
      return true;
    }
    if (el instanceof HTMLSelectElement) {
      const o = pickOption([...el.options], value, key);
      if (!o) return false;
      setNative(el, o.value);
      return true;
    }
    if (el.type === "number") {
      const n = number(value);
      if (n === undefined) return false;
      setNative(el, n);
      return true;
    }
    // A text box that takes only digits ("10 LPA" → "10").
    if (/^(current_ctc_lpa|expected_ctc|experience|notice_days)/.test(key || "") && number(value) !== undefined) {
      let refuses = /^(numeric|decimal)$/.test(el.inputMode || "");
      try {
        refuses ||= !!el.pattern && !new RegExp(`^(?:${el.pattern})$`).test(value);
      } catch { /* not a pattern we can read */ }
      if (refuses) value = number(value);
    }
    if (el.maxLength > 0 && value.length > el.maxLength) return false;
    setNative(el, value);
    return true;
  }

  /* ------------------------------------------------------------ walk */
  const filled = [];
  const unmatched = [];
  const left = [];
  const requiredLeft = []; // left empty although the form requires them
  const openLeft = []; // of those, free-text boxes
  const labelEl = (el) => (el.id && rootOf(el).querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("label");
  const refused = []; // consents the candidate said No to, left unticked
  const asks = []; // what kind of answer each required question takes
  const ask = (label, kind, options) => {
    if (!label || asks.some((a) => a.label === label)) return;
    const o = [...new Set((options || []).map(clean).filter(Boolean))];
    asks.push({ label, kind, ...(o.length && o.length <= 60 ? { options: o } : {}) });
  };
  const kindOf = (el) => {
    if (el instanceof HTMLSelectElement) return "choice";
    if (el.tagName === "TEXTAREA") return "long";
    if (el.type === "file" || el.type === "month" || el.type === "number") return el.type;
    return el.type === "date" || dateText(el) ? "date" : "text";
  };
  const realOptions = (el) => [...el.options].filter((o) => o.value && norm(o.text) && !/^(select|choose|please select)\b/.test(norm(o.text))).map((o) => o.text);
  const isRequired = (el) =>
    el.required || starred.has(el) || /[*✱]\s*$/.test(el.placeholder || "") || el.getAttribute("aria-required") === "true" || /\brequired\b/i.test(el.getAttribute("aria-label") || "") || /[*✱]/.test(labelEl(el)?.textContent || "") || !!el.closest(".wpcf7-acceptance, .wpcf7-validates-as-required");
  const leave = (label, el, kind) => {
    left.push(label);
    if (el && isRequired(el)) {
      requiredLeft.push(label);
      // A list with nothing to choose from (it never loaded) can't be answered for them.
      const k = kind || (el instanceof HTMLSelectElement && !realOptions(el).length ? "manual" : kindOf(el));
      ask(label, k, el instanceof HTMLSelectElement ? realOptions(el) : undefined);
      // free text; never a date, a fact or a file
      if (k === "long" || (k === "text" && el.tagName === "INPUT" && /^(text|)$/.test(el.type))) openLeft.push(label);
    }
  };
  const TEXTY = /^(text|email|tel|url|number|search|date|month|datetime-local|)$/;
  const DATE = /^(date|month|datetime-local)$/;
  // A text input that opens a list (React libraries, Workable): a dropdown, not a text box.
  const isCombo = (el) => el.tagName === "INPUT" && (el.getAttribute("role") === "combobox" || (el.getAttribute("aria-autocomplete") === "list" && el.getAttribute("aria-haspopup") === "listbox"));
  let controls = deepAll("input, textarea, select").filter(
    (el) => !isCombo(el) && (el.tagName !== "INPUT" || TEXTY.test(el.type) || el.type === "radio" || el.type === "file" || el.type === "checkbox") && usable(el),
  );
  // An application and a "contact us" on one page: only the application is
  // filled. It's the one with a resume box, else the biggest; a form that asks
  // for the email again is another form. Sections of one application don't.
  const RESUMEISH = /resume|résumé|curriculum|(^|[^a-z])cv([^a-z]|$)/i;
  const aboutFile = (el) => `${labelOf(el)} ${el.name || ""} ${el.id || ""} ${el.getAttribute("data-field-identifier") || ""} ${el.getAttribute("data-ui") || ""}`;
  const byForm = new Map();
  for (const el of controls) byForm.set(el.form, [...(byForm.get(el.form) || []), el]);
  const otherForms = new Set();
  const asksEmail = (els) => els.some((e) => e.type === "email" || (e.tagName === "INPUT" && /e ?mail/.test(norm(`${labelOf(e)} ${e.name || ""}`))));
  if (byForm.size > 1) {
    const score = ([form, els]) => {
      const files = form ? [...form.querySelectorAll("input[type=file]")] : els.filter((e) => e.type === "file");
      return els.length + (files.some((e) => RESUMEISH.test(aboutFile(e))) ? 100 : files.length ? 50 : 0);
    };
    const [home, ...rest] = [...byForm].filter(([, els]) => asksEmail(els)).sort((a, b) => score(b) - score(a));
    if (home) rest.forEach(([f]) => otherForms.add(f));
    controls = controls.filter((el) => !otherForms.has(el.form));
  }
  const inHome = (el) => !otherForms.has(el.closest("form"));
  // a select with no answer yet: no value, or a first option like "Select…"
  const placeholder = (el) => !el.value || (el.selectedIndex === 0 && /^\s*(select|choose|please|-)/i.test(el.options[0]?.text || ""));
  // Nobody chose this option: the browser's or the page's own default
  // ("Immediate" as the first notice period). Ours replaces it.
  const untouched = (el) =>
    [...el.options].every((o) => o.selected === o.defaultSelected) || (el.selectedIndex === 0 && !el.options[0]?.defaultSelected);
  // Was empty when the resume went in, and the site may since have filled it
  // from the resume: the candidate's approved answer still wins.
  const parsed = (el) => el.hasAttribute("data-matrix-blank");
  const empty = (el) => {
    if (parsed(el)) return true;
    if (!(el instanceof HTMLSelectElement)) return !el.value;
    return placeholder(el) || untouched(el);
  };
  const keyFor = (label) => {
    const k = ruleKey(label);
    if (k) return [k, "rule"];
    const own = saved(label);
    if (own) return [own.key, "saved"];
    if (otherPerson(norm(label))) return [undefined, undefined]; // never the candidate's own facts by AI either
    return mapping[label] ? [mapping[label], "ai"] : [undefined, undefined];
  };
  /** Every answer that may fit this question, best first. */
  const answersTo = (label, key, how) => {
    if (otherPerson(norm(label))) {
      const own = saved(label);
      return own && own.value !== undefined ? [own] : [];
    }
    const all = [{ key, value: key && valueFor(key), how }, saved(label), { key: mapping[label], value: mapping[label] && valueFor(mapping[label]), how: "ai" }];
    return all.filter((a, i) => a && a.value !== undefined && all.findIndex((b) => b && b.key === a.key) === i);
  };

  /* --------------------------------------------------------- resume */
  const NOT_RESUME = /photo|picture|image|avatar|certificate|additional|portfolio|cover ?letter|marksheet|other document/i;
  const fileBoxes = controls.filter((c) => c.type === "file");
  const resumeBox =
    fileBoxes.filter((f) => RESUMEISH.test(aboutFile(f))).sort((a, b) => Number(visible(b)) - Number(visible(a)))[0] ||
    (fileBoxes.length === 1 && !NOT_RESUME.test(aboutFile(fileBoxes[0])) ? fileBoxes[0] : undefined);
  // Given already: the box holds a file, or the page took it and shows its name.
  let resumeAttached = !!resumeBox?.files?.length || !!doc.querySelector("[data-matrix-resume]") || (!!input.resume?.name && text(doc.body).includes(input.resume.name));
  let resumeProblem;
  /** Why this file can't go into that box, by the box's own rules. */
  function misfit(el) {
    const name = (input.resume.name || "").toLowerCase();
    const type = (input.resume.type || "").toLowerCase();
    const accept = (el.accept || "").toLowerCase().split(",").map((a) => a.trim()).filter(Boolean);
    const ok = !accept.length || accept.some((a) => (a.startsWith(".") ? name.endsWith(a) : a.endsWith("/*") ? type.startsWith(a.slice(0, -1)) : a === type));
    if (!ok) return `The form takes only ${accept.join(", ")} files, and your resume is ${/\.[a-z0-9]+$/.exec(name)?.[0] || "another type"}.`;
    let zone = el.parentElement;
    for (let i = 0; i < 3 && zone && !/\d\s*mb\b/i.test(zone.textContent); i++) zone = zone.parentElement;
    const max = zone && zone.textContent.length < 1500 && /(\d+(?:\.\d+)?)\s*mb\b/i.exec(zone.textContent);
    if (max && (input.resume.base64.length * 3) / 4 > parseFloat(max[1]) * 1024 * 1024) return `The form takes files up to ${max[1]} MB, and your resume is larger.`;
    return undefined;
  }
  function attachResume(el) {
    if (resumeAttached) return;
    if (dry) {
      resumeAttached = true; // a resume would go here
      return;
    }
    if (!input.resume) return;
    resumeProblem = misfit(el);
    if (resumeProblem) return;
    try {
      const bytes = Uint8Array.from(atob(input.resume.base64), (c) => c.charCodeAt(0));
      const file = new File([bytes], input.resume.name, { type: input.resume.type || "application/pdf" });
      const dt = new DataTransfer();
      dt.items.add(file);
      el.files = dt.files;
      el.setAttribute("data-matrix-resume", input.resume.name);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      resumeAttached = true;
    } catch {
      resumeProblem = "The form didn't take the resume file.";
    }
  }
  const resumeResult = () => ({ resume: resumeAttached, resumeField: !!resumeBox, ...(resumeProblem ? { resumeProblem } : {}) });
  if (input.phase === "resume") {
    for (const el of controls) {
      if (el.type === "file" || el.type === "radio" || el.type === "checkbox") continue;
      if (el instanceof HTMLSelectElement ? placeholder(el) || untouched(el) : !el.value) el.setAttribute("data-matrix-blank", "");
    }
    if (resumeBox) attachResume(resumeBox);
    return { filled, unmatched, left, requiredLeft, openLeft, asks, ...resumeResult() };
  }

  /**
   * The question a group of radios or checkboxes answers, and its raw text
   * (for a required mark): the legend, the group's own label, or the text
   * just before the options (Lever puts it in a div above the list).
   */
  function groupLabel(inputs, name) {
    const raw = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
    const fs = inputs[0].closest("fieldset");
    const legend = fs && fs.querySelector("legend");
    if (text(legend)) return [text(legend), raw(legend)];
    let box = inputs[0].parentElement;
    while (box && box !== doc.body && !inputs.every((i) => box.contains(i))) box = box.parentElement;
    const options = new Set(inputs.map((i) => norm(boxLabel(i) || i.value)));
    const group = inputs[0].closest("[role=radiogroup], [role=group]");
    if (group && (group.getAttribute("aria-labelledby") || group.getAttribute("aria-label"))) {
      const t = labelOf(group);
      if (t && !options.has(norm(t))) return [t, t];
    }
    if (box && box !== doc.body) {
      const c = box.cloneNode(true);
      c.querySelectorAll("input, label").forEach((n) => n.remove());
      const own = text(c);
      // Breezy writes each option's text in a span beside its box: the
      // leftover text is then just the options run together ("YesNo")
      const squash = (s) => norm(s).replace(/\s+/g, "");
      const onlyOptions = squash(own) === inputs.map((i) => squash(boxLabel(i) || i.value)).join("");
      if (own && own.length <= 160 && !options.has(norm(own)) && !onlyOptions) return [own, raw(c)];
      const t = labelOf(box);
      if (t && !options.has(norm(t))) {
        let prev = box;
        let rawText = t;
        for (let i = 0; i < 4 && prev; i++, prev = prev.parentElement) {
          const sib = prev.previousElementSibling;
          if (sib && text(sib) === t) rawText = raw(sib);
        }
        return [t, rawText];
      }
      // A long question is still the question, and better than the field's
      // name: Lever's consent paragraphs run past 300 characters (live,
      // Palantir, 22 Dec 2026). Only the text just before the group.
      for (let p = box, i = 0; i < 4 && p && p !== doc.body; i++, p = p.parentElement) {
        const sib = p.previousElementSibling;
        const q = text(sib);
        if (q && q.length <= 600 && !options.has(norm(q)) && !sib.querySelector("input:not([type=hidden]), select, textarea, [role=combobox]")) return [q, raw(sib)];
        if (sib) break;
      }
    }
    return [clean(name), ""];
  }
  const markedRequired = (inputs, rawQuestion) => inputs.some(isRequired) || /[*✱]/.test(rawQuestion);

  /** A radio's or checkbox's own text: linked, around it, or right after it (Keka writes it in a span beside the box). */
  function boxLabel(el) {
    const linked = el.getAttribute("aria-labelledby") || el.getAttribute("aria-label") || text(el.id && rootOf(el).querySelector(`label[for="${CSS.escape(el.id)}"]`)) || text(el.closest("label"));
    if (linked) return labelOf(el);
    for (let n = el.nextSibling; n; n = n.nextSibling) {
      if (n.nodeType !== 1 && n.nodeType !== 3) continue;
      if (n.nodeType === 1 && (n.matches("input, select, textarea, button") || n.querySelector("input, select, textarea"))) break;
      const t = clean(n.textContent);
      if (t) {
        if (STAR.test(n.textContent)) starred.add(el);
        return t;
      }
    }
    const box = el.parentElement;
    if (box && box.querySelectorAll("input, select, textarea").length === 1 && text(box)) return text(box);
    return labelOf(el);
  }

  // radio groups, by name
  const groups = new Map();
  for (const el of controls.filter((c) => c.type === "radio")) {
    const g = groups.get(el.name) || [];
    g.push(el);
    groups.set(el.name, g);
  }
  for (const [name, radios] of groups) {
    if (radios.some(isOn)) continue;
    const [label, rawQ] = groupLabel(radios, name);
    const required = markedRequired(radios, rawQ);
    const option = (r) => boxLabel(r) || r.value;
    const pickFor = (value) => {
      const yn = yesNo(value);
      return radios.find((r) => norm(option(r)) === norm(value)) || (yn && radios.find((r) => norm(option(r)).split(" ")[0] === yn));
    };
    // "…your information is processed under our privacy policy: yes / no" is a consent, not a question.
    if (consentLike(norm(label), false) && pickFor("Yes")) {
      const answer = consentTo(label);
      const pick = answer && pickFor(answer);
      if (pick && (await choose(pick))) {
        filled.push({ label, key: answer === "yes" ? "consent" : "consent_refused", how: saved(label) ? "saved" : "rule" });
        continue;
      }
      left.push(label);
      if (required) {
        requiredLeft.push(label);
        ask(label, "consent");
      }
      continue;
    }
    const [key, how] = keyFor(label);
    let used;
    for (const a of answersTo(label, key, how)) {
      const pick = pickFor(a.value);
      if (pick && (await choose(pick))) {
        used = a;
        break;
      }
    }
    if (used) {
      filled.push({ label, key: used.key, how: used.how });
      continue;
    }
    if (!key) unmatched.push(label);
    left.push(label);
    if (required) {
      requiredLeft.push(label);
      ask(label, "choice", radios.map(option));
    }
  }

  // Checkbox lists ("Which of these tools have you used?"): the candidate's
  // own skills, exactly as written in the profile, or their saved answer.
  const SKILL_Q = /skill|tool|technolog|framework|language|hands on|experience (with|in)|familiar|proficien|which of (the following|these)|stack/;
  const mySkills = (valueFor("skills") || "").split(",").map(norm).filter(Boolean);
  const lists = new Map();
  for (const el of controls.filter((c) => c.type === "checkbox" && c.name)) {
    const g = lists.get(el.name) || [];
    g.push(el);
    lists.set(el.name, g);
  }
  const inList = new Set();
  for (const [name, boxes] of lists) {
    if (boxes.length < 2) continue;
    boxes.forEach((b) => inList.add(b));
    if (boxes.some(isOn)) continue;
    const [label, rawQ] = groupLabel(boxes, name);
    const option = (b) => boxLabel(b) || b.value;
    const named = (v) => boxes.find((b) => norm(option(b)) === norm(v));
    // A saved answer counts only if every choice it names is on this list.
    const own = saved(label);
    const mine = own && (named(own.value) ? [named(own.value)] : own.value.split(/[;\n]/.test(own.value) ? /[;\n]/ : /,/).filter((v) => norm(v)).map(named));
    const skills = SKILL_Q.test(norm(label)) ? boxes.filter((b) => mySkills.includes(norm(option(b)))) : [];
    if (mine?.length && mine.every(Boolean) && (await chooseAll(mine))) {
      filled.push({ label, key: own.key, how: "saved" });
      continue;
    }
    if (skills.length && (await chooseAll(skills))) {
      filled.push({ label, key: "skills", how: "rule" });
      continue;
    }
    left.push(label);
    if (markedRequired(boxes, rawQ)) {
      requiredLeft.push(label);
      ask(label, "multi", boxes.map(option));
    }
  }

  for (const el of controls.filter((c) => c.type === "checkbox" && !inList.has(c))) {
    if (isOn(el)) continue;
    const label = boxLabel(el) || clean(el.value);
    const required = isRequired(el);
    const own = saved(label);
    if (consentLike(norm(label), required)) {
      const answer = consentTo(label);
      if (answer === "yes" && (await choose(el))) {
        filled.push({ label, key: "consent", how: own ? "saved" : "rule" });
        continue;
      }
      left.push(label);
      // Not allowed yet: ask, even if the page doesn't say it needs the box.
      if (required || answer !== "no") {
        requiredLeft.push(label);
        ask(label, "consent");
      }
      if (answer === "no") refused.push(label);
      continue;
    }
    // A statement about the candidate, or a sign-up: only on their own "Yes" to this very text.
    if (own && says(own.value) === "yes" && (await choose(el))) {
      filled.push({ label, key: own.key, how: "saved" });
      continue;
    }
    leave(label, el, "fact");
  }

  /**
   * Which work-experience entry a field belongs to (Workday's "My Experience"
   * and similar wizards): 0 outside one, else the entry's number from a
   * heading like "Work Experience 2" (1 when unnumbered). Only the first
   * entry gets the current role and company; others are the candidate's.
   */
  function experienceEntry(el) {
    const EXP = /experience|employment|work ?history/i;
    let n = el.parentElement;
    for (let depth = 0; depth < 8 && n && n !== doc.body; depth++, n = n.parentElement) {
      const by = n.getAttribute("aria-labelledby");
      const head = n.querySelector(":scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > legend, :scope > [role=heading], :scope > div > h3, :scope > div > h4");
      const words = [by ? text(doc.getElementById(by)) : "", text(head), n.getAttribute("data-automation-id") || "", n.id || ""].join(" | ");
      if (EXP.test(words) && !/years? of|total|relevant/i.test(words)) {
        const m = /(\d+)\s*(\||$)/.exec([by ? text(doc.getElementById(by)) : "", text(head)].join(" | "));
        return m ? parseInt(m[1], 10) : 1;
      }
    }
    return 0;
  }
  // Keka asks experience as years and months: then the years are whole.
  const monthsField = controls.some((c) => c.type !== "radio" && c.type !== "checkbox" && /\bmonths?\b/.test(norm(labelOf(c))) && /experience/.test(norm(labelOf(c))));

  /**
   * A list drawn by Choices.js (WPForms): the real select holds only the
   * chosen option, so the others are read from, and picked in, the widget.
   */
  async function choicesList(el, label) {
    const box = el.closest(".choices");
    const options = [...box.querySelectorAll(".choices__list--dropdown .choices__item--choice")]
      .filter((o) => o.dataset.value && !o.matches(".choices__placeholder, .choices__item--disabled"))
      .map((o) => ({ el: o, text: text(o), value: o.dataset.value }));
    const [key, how] = keyFor(label);
    for (const a of options.length ? answersTo(label, key, how) : []) {
      const o = pickOption(options, a.value, a.key);
      if (!o) continue;
      if (!dry) {
        box.querySelector(".choices__inner").click();
        await wait(50);
        // opening may draw the list again
        ([...box.querySelectorAll(".choices__item--choice")].find((n) => n.dataset.value === o.value) || o.el).dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        for (let t = 0; t < 1000 && el.value !== o.value; t += 100) await wait(100);
        if (el.value !== o.value) break;
      }
      filled.push({ label: label || a.key, key: a.key, how: a.how });
      return;
    }
    if (!label) return;
    if (!key && !NEVER.test(norm(label)) && !OWN_CALL.test(norm(label))) unmatched.push(label);
    left.push(label);
    if (!isRequired(el)) return;
    requiredLeft.push(label);
    ask(label, options.length ? "choice" : "manual", options.map((o) => o.text));
  }

  if (resumeBox) attachResume(resumeBox); // first: a site may read the form's fields from it
  for (const el of controls.filter((c) => c.type !== "radio" && c.type !== "checkbox")) {
    const label = labelOf(el);
    if (el.type === "file") {
      if (el === resumeBox && resumeProblem) continue; // reported as that, not as a missing answer
      if (el.files?.length || (resumeAttached && (el === resumeBox || RESUMEISH.test(aboutFile(el))))) continue; // a second box for the same resume needs nothing
      if (isRequired(el)) leave(label || "File upload", el);
      continue;
    }
    // A picture code is the candidate's to type, at submit (live view).
    if (/captcha|security code/.test(norm(`${label} ${el.name || ""} ${el.id || ""} ${el.placeholder || ""}`))) continue;
    // The phone's country code: +91 for an Indian number.
    if (el instanceof HTMLSelectElement && dialCode(el, label)) {
      const o = [...el.options].find((o) => /\+\s?91\b|\(91\)/.test(o.text) || /^\+?91$/.test(o.value.trim()));
      // a code someone chose stays; the page's default (often +1) doesn't
      if (o && el.value !== o.value && empty(el)) {
        setNative(el, o.value);
        filled.push({ label: label || "Country code", key: "phone", how: "rule" });
      }
      continue;
    }
    if (!empty(el)) continue;
    if (el instanceof HTMLSelectElement && !el.multiple && el.closest(".choices")) {
      await choicesList(el, label);
      continue;
    }
    if (DATE.test(el.type) || dateText(el)) {
      // Only a date the candidate saved for this question; never a guess.
      const own = saved(label);
      if (own && setDate(el, own.value, label)) filled.push({ label, key: own.key, how: "saved" });
      else if (label && !el.value) leave(label, el);
      continue;
    }
    let [key, how] = keyFor(label);
    // a phone box labelled only by its dial code ("+91"), or typed as tel
    if (!key && !otherPerson(norm(label)) && (el.type === "tel" || /^\+\d{1,4}$/.test(norm(label))) && valueFor("phone")) [key, how] = ["phone", "rule"];
    if (key === "experience" && monthsField && valueFor("experience_years") !== undefined) key = "experience_years";
    // "Job title" and "Company" in a work-experience entry are the candidate's own, not the job applied for
    if (how !== "ai" && how !== "saved" && /^(job )?title$|^(position|designation|role)$|^(company|employer|organi[sz]ation)( name)?$/.test(norm(label))) {
      const entry = experienceEntry(el);
      if (entry) {
        key = entry === 1 ? (/^(company|employer|organi)/.test(norm(label)) ? "current_company" : "role_title") : undefined;
        how = "rule";
        if (key && valueFor(key) === undefined) key = undefined;
      }
    }
    // A file name is typed only beside a resume the form has.
    if (key === "resume_name" && !resumeAttached) key = undefined;
    const used = answersTo(label, key, how).find((a) => fill(el, a.value, a.key));
    if (used) {
      filled.push({ label: label || used.key, key: used.key === "first_name" || used.key === "last_name" ? "full_name" : used.key, how: used.how });
    } else if (parsed(el) && el.value && !(el instanceof HTMLSelectElement && placeholder(el))) {
      // The site read it from the resume and the candidate has no other answer: it stays.
    } else if (el instanceof HTMLSelectElement && !placeholder(el)) {
      // A default we couldn't improve on: it stays, so it isn't "required and empty".
      if (!key && label && !NEVER.test(norm(label)) && !OWN_CALL.test(norm(label))) unmatched.push(label);
      if (label) left.push(label);
    } else {
      // Fields like "Expected CTC" are the candidate's call, never matched.
      if (!key && label && !NEVER.test(norm(label)) && !OWN_CALL.test(norm(label))) unmatched.push(label);
      if (label) leave(label, el);
    }
  }
  // Custom dropdowns, as React and Angular libraries and Workday draw them
  // (a button or div that opens a list): open, wait for the options, pick the
  // matching one, check it took. A list with no match is closed again.
  const unset = (t) => !t || /^(select|choose|please|-)/i.test(t);
  const waitMs = input.dropdownWaitMs ?? 1500;
  // Lists another dropdown left open: never read as this one's options.
  let stale = new Set();
  const openLists = () => [...doc.querySelectorAll("[role=listbox]")].filter(visible);
  const optionsOf = (box) => {
    const ids = (box.getAttribute("aria-controls") || box.getAttribute("aria-owns") || "").split(/\s+/).filter(Boolean);
    let lists = ids.map((id) => doc.getElementById(id)).filter(Boolean);
    const by = box.getAttribute("aria-labelledby");
    if (!lists.length && by) lists = [...doc.querySelectorAll("[role=listbox]")].filter((l) => l.getAttribute("aria-labelledby") === by);
    if (!lists.length) lists = openLists().filter((l) => !stale.has(l));
    return lists
      .flatMap((l) => [...l.querySelectorAll("[role=option]")])
      .filter((o) => visible(o))
      .map((o) => ({ el: o, text: text(o), value: o.getAttribute("data-value") || text(o) }));
  };
  const dropdowns = [...doc.querySelectorAll("[role=combobox], [aria-haspopup=listbox]")].filter(
    (el) =>
      !el.closest(WIDGET) && inHome(el) &&
      (el.tagName === "INPUT" ? isCombo(el) && !el.disabled && shown(el) && !el.closest("[aria-hidden='true']") : !el.matches("select, textarea") && visible(el)),
  );
  const FIELD = "[role=combobox], input:not([type=hidden]):not([aria-hidden='true']), select, textarea";
  /** The part of the page that belongs to this dropdown alone: its label, shown choice and hidden input. */
  const around = (box) => {
    let n = box.parentElement || box;
    for (let i = 0; i < 4 && n.parentElement && n.parentElement.querySelectorAll(FIELD).length <= 1; i++) n = n.parentElement;
    return n;
  };
  /** What the dropdown is set to; "" when nothing is chosen. */
  const current = (box) => {
    if (box.tagName !== "INPUT") return unset(text(box)) ? "" : text(box);
    return box.value || text(box.parentElement?.parentElement?.querySelector("[class*='singleValue'], [class*='single-value']"));
  };
  const untilOptions = async (box) => {
    for (let t = 0; t < waitMs && !optionsOf(box).length; t += 100) await wait(100);
    return optionsOf(box);
  };
  const typeInto = (box, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(box, v);
    box.dispatchEvent(new Event("input", { bubbles: true })); // no blur: that would close the list
  };
  const openList = async (box, typed) => {
    if (!optionsOf(box).length) {
      if (box.tagName === "INPUT") box.focus();
      box.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      box.click();
    }
    const options = await untilOptions(box);
    if (options.length || !typed || box.tagName !== "INPUT" || box.readOnly) return options;
    typeInto(box, typed); // a search box lists options once something is typed
    return untilOptions(box);
  };
  for (const box of dropdowns) {
    const label = labelOf(box);
    if (!label || current(box)) continue;
    const [key, how] = keyFor(label);
    const tries = answersTo(label, key, how);
    stale = new Set(openLists());
    if (tries.length && dry) {
      filled.push({ label, key: tries[0].key, how: tries[0].how }); // its options show only once opened
      continue;
    }
    const required = isRequired(box) || (box.tagName === "INPUT" && !!around(box).querySelector("input[required]"));
    let options = [];
    let used;
    for (const a of tries) {
      options = await openList(box, a.value);
      if (!options.length && box.tagName === "INPUT" && !box.readOnly && box.value && box.getAttribute("aria-expanded") !== "true") {
        setNative(box, a.value); // calls itself a list, but none came: a plain text box
        used = a;
        break;
      }
      const o = pickOption(options, a.value, a.key);
      if (!o) continue;
      const want = norm(o.text);
      o.el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      o.el.click();
      const took = () => {
        if (box.tagName !== "INPUT") return !!current(box);
        const now = norm(current(box));
        return !optionsOf(box).length && (now ? now.includes(want) || want.includes(now) : ` ${norm(text(around(box)))} `.includes(` ${want} `));
      };
      for (let t = 0; t < 1000 && !took(); t += 100) await wait(100);
      if (took()) {
        box.setAttribute("data-matrix-filled", "");
        used = a;
        break;
      }
    }
    if (used) {
      filled.push({ label, key: used.key, how: used.how });
      continue;
    }
    // Read the form's own options, so the candidate is asked with them.
    if (required && !dry && !options.length) options = await openList(box);
    if (options.length && !dry) {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      doc.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); // some close on a click elsewhere
    }
    if (!dry && box.tagName === "INPUT" && !box.readOnly && box.value) typeInto(box, ""); // typed text isn't a choice
    if (!key && !NEVER.test(norm(label)) && !OWN_CALL.test(norm(label))) unmatched.push(label);
    left.push(label);
    if (required) {
      requiredLeft.push(label);
      ask(label, "choice", options.map((o) => o.text));
    }
  }

  // A required box that only the page's own picker can fill (Seaflux's
  // "Position", a popup of plain buttons): an exact match is picked, anything
  // else is asked with the picker's own options, never guessed or skipped.
  const POPUP = "[role=dialog], [role=listbox], [role=menu], [data-radix-popper-content-wrapper]";
  for (const el of doc.querySelectorAll("input[readonly]")) {
    if (!TEXTY.test(el.type) || isCombo(el) || el.value || !inHome(el) || controls.includes(el) || !shown(el) || el.closest("[aria-hidden='true']")) continue;
    const label = labelOf(el);
    if (!label || !isRequired(el) || el.hasAttribute("data-matrix-filled")) continue;
    if (dry || dateText(el)) {
      leave(label, el, "manual");
      continue;
    }
    const open = new Set([...doc.querySelectorAll(POPUP)].filter(visible));
    const choices = () => {
      const pop = [...doc.querySelectorAll(POPUP)].filter((p) => !open.has(p) && visible(p));
      // a calendar is a picker too, and its days aren't answers
      if (pop.some((p) => p.querySelector("table, [role=grid]"))) return [];
      const all = [...new Set(pop.flatMap((p) => [...p.querySelectorAll("[role=option], li button, li")]))].filter((o) => visible(o) && text(o));
      return all.filter((o) => !all.some((x) => x !== o && o.contains(x))).map((o) => ({ el: o, text: text(o) }));
    };
    el.click();
    for (let t = 0; t < waitMs && !choices().length; t += 100) await wait(100);
    const options = choices();
    const bare = (t) => norm(t.replace(/\([^)]*\)/g, " "));
    const [key, how] = keyFor(label);
    let used;
    for (const a of answersTo(label, key, how)) {
      const exact = options.filter((o) => norm(o.text) === norm(a.value));
      const hits = exact.length ? exact : options.filter((o) => bare(o.text) === norm(a.value));
      if (hits.length !== 1) continue;
      const want = norm(hits[0].text);
      hits[0].el.click();
      const took = () => norm(el.value) === want || ` ${norm(text(around(el)))} `.includes(` ${want} `);
      for (let t = 0; t < 1000 && !took(); t += 100) await wait(100);
      if (took()) used = a;
      break;
    }
    if (choices().length) {
      (doc.activeElement || el).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      for (let t = 0; t < 500 && choices().length; t += 100) await wait(100);
    }
    if (used) {
      el.setAttribute("data-matrix-filled", "");
      filled.push({ label, key: used.key, how: used.how });
      continue;
    }
    left.push(label);
    requiredLeft.push(label);
    ask(label, options.length ? "choice" : "manual", options.map((o) => o.text));
  }

  // What the site filled from the resume has been looked at once; after this
  // pass every value on the page is kept.
  if (!dry) doc.querySelectorAll("[data-matrix-blank]").forEach((el) => el.value && el.removeAttribute("data-matrix-blank"));

  const uniq = (a) => [...new Set(a)].slice(0, 30);
  return { filled, unmatched: uniq(unmatched), left: uniq(left), requiredLeft: uniq(requiredLeft), openLeft: uniq(openLeft), asks: asks.slice(0, 30), refused: uniq(refused), ...resumeResult() };
}
