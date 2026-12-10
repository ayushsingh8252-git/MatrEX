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
 * Checkboxes: it ticks only a required consent box (privacy policy, terms,
 * "I agree to my data being processed"). It never ticks one that states a
 * fact about the candidate ("I am authorised to work…") or signs them up
 * for anything (newsletters, talent pools); a required one of those is
 * left for the candidate. Date fields are never guessed.
 *
 * input: {
 *   fields: [{ key, label, value }],   // approved answers from MATRIX
 *   mapping?: { [pageLabel]: key },     // extra matches suggested by Claude
 *   resume?: { name, type, base64 },    // the resume to attach, if any
 *   dropdownWaitMs?: number,            // how long a custom dropdown may take to show its options (default 1500)
 *   dryRun?: boolean,                   // match fields but change nothing (the nightly canary)
 * }
 * returns: {
 *   filled: [{ label, key, how: "rule" | "ai" }],   // key "consent" for a ticked consent box
 *   unmatched: [label],   // empty fields no rule matched (worth asking about)
 *   left: [label],        // fields still empty after filling
 *   requiredLeft: [label], // of those, the ones the form marks required
 *   openLeft: [label],    // of those, free-text boxes (an AI draft may answer them, after checks)
 *   resume: boolean,      // whether the resume was attached
 * }
 */
export async function matrixFill(input) {
  const values = new Map(input.fields.map((f) => [f.key, f.value]));
  const mapping = input.mapping || {};
  // Dry run: work out what would be filled without typing, ticking or
  // attaching anything, so a check of a real company form leaves no trace.
  const dry = !!input.dryRun;
  const doc = document;

  /* ---------------------------------------------------------- labels */
  const norm = (s) =>
    String(s || "")
      .toLowerCase()
      .replace(/\*|✱|\(required\)|\(optional\)/g, " ")
      .replace(/[^a-z0-9+#]+/g, " ")
      .trim();
  const clean = (s) => String(s || "").replace(/\s+/g, " ").replace(/\s*[*✱]\s*$/, "").trim();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const text = (el) => (el ? clean(el.textContent) : "");

  function labelOf(el) {
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by
        .split(/\s+/)
        .map((id) => text(doc.getElementById(id)))
        .join(" ")
        .trim();
      if (t) return t;
    }
    if (el.getAttribute("aria-label")) {
      const t = clean(el.getAttribute("aria-label").replace(/\b(select one|required|optional)\b/gi, " "));
      if (t) return t;
    }
    if (el.id) {
      const l = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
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
    for (let depth = 0; depth < 4 && node && node !== doc.body; depth++) {
      let prev = node.previousElementSibling;
      while (prev) {
        // another field comes first: what's before it is that field's label
        if (prev.matches("input, select, textarea, button") || prev.querySelector("input, select, textarea")) break;
        const forOther = prev.matches("label[for]") && prev.htmlFor !== el.id;
        if (!forOther && prev.matches("label, legend, .label, [class*='label'], h4, h5, h6, p, span, div, td, th, dt")) {
          const t = text(prev);
          if (t && t.length <= 160) return t;
        }
        prev = prev.previousElementSibling;
      }
      node = node.parentElement;
    }
    if (el.placeholder) return clean(el.placeholder);
    if (el.name) return clean(el.name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.[\]]+/g, " "));
    return "";
  }

  /* ----------------------------------------------------------- rules */
  const RULES = [
    ["first_name", /^(legal )?(first|given)( ?names?)?( s)?$|^fname$/],
    ["last_name", /^(legal )?(last|family|sur)( ?name)?$|^surname$|^lname$/],
    ["full_name", /^(full |your |candidate |applicant )?name$|^name of (the )?(candidate|applicant)$/],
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
    ["location", /current (city|location)|^city$|^(current )?location$|where are you (based|located)/],
    ["skills", /^(key |technical |primary |core )?skills?( set)?( comma separated)?$|^skill set|^technolog(y|ies)( stack)?$|^tech stack$/],
    ["job_title", /^(position|post|role|job|opening)( applied| applying)?( for)?$|^appl(y|ying|ied) for( the)?( position| post| role| job| technology)?$|^job title$/],
    ["work_authorization", /work authori[sz]ation|authori[sz]ed to work|right to work|visa status|citizenship/],
    ["willing_to_relocate", /relocat/],
    ["linkedin_url", /linked ?in/],
    ["github_url", /git ?hub/],
    ["portfolio_url", /portfolio|personal (website|site)|^website$/],
  ];
  const NEVER = /reference|referr|captcha|password|\botp\b|security code/;
  // Without a saved value these are the candidate's call: never sent to Claude
  // for matching, so "Expected CTC" can't end up with the current salary.
  const OWN_CALL = /expected|desired|expectation/;
  const byLabel = new Map(input.fields.map((f) => [norm(f.label), f.key]));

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
  function ruleKey(label) {
    const n = norm(label);
    if (!n || NEVER.test(n)) return undefined;
    if (byLabel.has(n)) return byLabel.get(n); // the same question as a saved answer
    for (const [key, re] of RULES) {
      if ((key === "experience" || key === "experience_months") && perSkill(n)) continue;
      if (re.test(n) && valueFor(key) !== undefined) return key;
    }
    return undefined;
  }

  // Checkboxes MATRIX may tick: required consent, nothing else.
  const CONSENT = /\b(agree|accept|consent|acknowledge)\b|privacy (policy|notice|statement)|terms? (and |& |of )?(conditions|use|service)|data (protection|processing|privacy)|gdpr|dpdp|process(ing)? (of )?my (personal )?(data|information)|\b(confirm|declare|certify) that (the |all )?(information|details|above)/;
  const CLAIM = /\bi (am|hold|was|will)\b|\bi have (?!read|understood|reviewed)|\byears?\b|citizen|visa|authori[sz]ed to work|right to work|sponsorship|degree|graduat|relocat|over the age|\b18\b|criminal|convict|currently employed|notice period|disabilit|veteran/;
  const SIGNUP = /newsletter|marketing|promotion|offers|updates|future (job )?opportunit|talent (pool|community|network)|job alerts|subscribe|contact me about/;

  /* --------------------------------------------------------- setting */
  function visible(el) {
    if (el.disabled || el.readOnly || el.hidden || el.closest("[hidden], [aria-hidden='true']")) return false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.display === "none" || s.visibility === "hidden") return false;
    }
    return true;
  }
  function setNative(el, value) {
    if (dry) return;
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
  /** A currency picker next to the field (Keka's "INR" beside the salary). */
  function currencyNear(el) {
    const box = el.parentElement?.parentElement?.parentElement;
    return !!box && [...box.querySelectorAll("select")].some((s) => s !== el && [...s.options].some((o) => /\binr\b|₹|rupee/i.test(o.text)));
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
  const labelEl = (el) => (el.id && doc.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("label");
  const isRequired = (el) =>
    el.required || el.getAttribute("aria-required") === "true" || /\brequired\b/i.test(el.getAttribute("aria-label") || "") || /[*✱]/.test(labelEl(el)?.textContent || "") || !!el.closest(".wpcf7-acceptance, .wpcf7-validates-as-required");
  const leave = (label, el) => {
    left.push(label);
    if (el && isRequired(el)) {
      requiredLeft.push(label);
      if (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && /^(text|)$/.test(el.type))) openLeft.push(label);
    }
  };
  const TEXTY = /^(text|email|tel|url|number|search|date|month|datetime-local|)$/;
  const DATE = /^(date|month|datetime-local)$/;
  const controls = [...doc.querySelectorAll("input, textarea, select")].filter(
    (el) => visible(el) && (el.tagName !== "INPUT" || TEXTY.test(el.type) || el.type === "radio" || el.type === "file" || el.type === "checkbox"),
  );
  // a select with no answer yet: no value, or a first option like "Select…"
  const placeholder = (el) => !el.value || (el.selectedIndex === 0 && /^\s*(select|choose|please|-)/i.test(el.options[0]?.text || ""));
  // Nobody chose this option: the browser's or the page's own default
  // ("Immediate" as the first notice period). Ours replaces it.
  const untouched = (el) =>
    [...el.options].every((o) => o.selected === o.defaultSelected) || (el.selectedIndex === 0 && !el.options[0]?.defaultSelected);
  const empty = (el) => {
    if (!(el instanceof HTMLSelectElement)) return !el.value;
    return placeholder(el) || untouched(el);
  };
  const keyFor = (label) => {
    if (mapping[label]) return [mapping[label], "ai"];
    const k = ruleKey(label);
    return k ? [k, "rule"] : [undefined, undefined];
  };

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
    const options = new Set(inputs.map((i) => norm(labelOf(i) || i.value)));
    const group = inputs[0].closest("[role=radiogroup], [role=group]");
    if (group && (group.getAttribute("aria-labelledby") || group.getAttribute("aria-label"))) {
      const t = labelOf(group);
      if (t && !options.has(norm(t))) return [t, t];
    }
    if (box && box !== doc.body) {
      const c = box.cloneNode(true);
      c.querySelectorAll("input, label").forEach((n) => n.remove());
      const own = text(c);
      if (own && own.length <= 160 && !options.has(norm(own))) return [own, raw(c)];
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
    }
    return [clean(name), ""];
  }
  const markedRequired = (inputs, rawQuestion) => inputs.some(isRequired) || /[*✱]/.test(rawQuestion);

  // radio groups, by name
  const groups = new Map();
  for (const el of controls.filter((c) => c.type === "radio")) {
    const g = groups.get(el.name) || [];
    g.push(el);
    groups.set(el.name, g);
  }
  for (const [name, radios] of groups) {
    if (radios.some((r) => r.checked)) continue;
    const [label, rawQ] = groupLabel(radios, name);
    const [key, how] = keyFor(label);
    const value = key && valueFor(key);
    const yn = value && yesNo(value);
    const pick = value && radios.find((r) => {
      const t = norm(labelOf(r) || r.value);
      return t === norm(value) || (yn && t.startsWith(yn));
    });
    if (pick) {
      if (!dry) pick.click();
      filled.push({ label, key, how });
    } else {
      if (!key) unmatched.push(label);
      left.push(label);
      if (markedRequired(radios, rawQ)) requiredLeft.push(label);
    }
  }

  // Checkbox lists ("Which of these tools have you used?"): only the
  // candidate's own skills are ticked, exactly as written in the profile.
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
    if (boxes.some((b) => b.checked)) continue;
    const [label, rawQ] = groupLabel(boxes, name);
    const picks = SKILL_Q.test(norm(label)) ? boxes.filter((b) => mySkills.includes(norm(labelOf(b) || b.value))) : [];
    if (picks.length) {
      if (!dry) picks.forEach((b) => b.click());
      filled.push({ label, key: "skills", how: "rule" });
      continue;
    }
    left.push(label);
    if (markedRequired(boxes, rawQ)) requiredLeft.push(label);
  }

  for (const el of controls.filter((c) => c.type === "checkbox" && !inList.has(c))) {
    if (el.checked) continue;
    const label = labelOf(el) || clean(el.value);
    const n = norm(label);
    if (isRequired(el) && CONSENT.test(n) && !CLAIM.test(n) && !SIGNUP.test(n)) {
      if (!dry) el.click();
      if (dry || el.checked) {
        filled.push({ label, key: "consent", how: "rule" });
        continue;
      }
    }
    leave(label, el); // anything else is the candidate's to tick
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

  let resumeAttached = false;
  for (const el of controls.filter((c) => c.type !== "radio" && c.type !== "checkbox")) {
    const label = labelOf(el);
    if (el.type === "file") {
      if (el.files && el.files.length) continue;
      const files = controls.filter((c) => c.type === "file");
      const isResume = /resume|cv|curriculum/i.test(label + " " + (el.name || "") + " " + (el.id || "")) || files.length === 1;
      if (dry && isResume && !resumeAttached) {
        resumeAttached = true; // a resume would go here
        continue;
      }
      if (!input.resume || resumeAttached || !isResume) {
        if (isRequired(el)) leave(label || "File upload", el);
        continue;
      }
      try {
        const bytes = Uint8Array.from(atob(input.resume.base64), (c) => c.charCodeAt(0));
        const file = new File([bytes], input.resume.name, { type: input.resume.type || "application/pdf" });
        const dt = new DataTransfer();
        dt.items.add(file);
        el.files = dt.files;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        resumeAttached = true;
      } catch {
        leave(label || "Resume", el);
      }
      continue;
    }
    // A picture code is the candidate's to type, at submit (live view).
    if (/captcha|security code/.test(norm(`${label} ${el.name || ""} ${el.id || ""}`))) continue;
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
    if (DATE.test(el.type)) {
      if (label) leave(label, el); // dates are never guessed
      continue;
    }
    let [key, how] = keyFor(label);
    // a phone box labelled only by its dial code ("+91"), or typed as tel
    if (!key && (el.type === "tel" || /^\+\d{1,4}$/.test(norm(label))) && valueFor("phone")) [key, how] = ["phone", "rule"];
    if (key === "experience" && monthsField && valueFor("experience_years") !== undefined) key = "experience_years";
    // "Job title" and "Company" in a work-experience entry are the candidate's own, not the job applied for
    if (how !== "ai" && /^(job )?title$|^(position|designation|role)$|^(company|employer|organi[sz]ation)( name)?$/.test(norm(label))) {
      const entry = experienceEntry(el);
      if (entry) {
        key = entry === 1 ? (/^(company|employer|organi)/.test(norm(label)) ? "current_company" : "role_title") : undefined;
        how = "rule";
        if (key && valueFor(key) === undefined) key = undefined;
      }
    }
    const value = key && valueFor(key);
    if (value && fill(el, value, key)) {
      filled.push({ label: label || key, key: key === "first_name" || key === "last_name" ? "full_name" : key, how });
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
  const optionsOf = (box) => {
    const ids = (box.getAttribute("aria-controls") || box.getAttribute("aria-owns") || "").split(/\s+/).filter(Boolean);
    let lists = ids.map((id) => doc.getElementById(id)).filter(Boolean);
    const by = box.getAttribute("aria-labelledby");
    if (!lists.length) lists = [...doc.querySelectorAll("[role=listbox]")].filter((l) => (by && l.getAttribute("aria-labelledby") === by) || visible(l));
    return lists
      .flatMap((l) => [...l.querySelectorAll("[role=option]")])
      .filter((o) => visible(o))
      .map((o) => ({ el: o, text: text(o), value: o.getAttribute("data-value") || text(o) }));
  };
  const dropdowns = [...new Set(doc.querySelectorAll("[role=combobox], button[aria-haspopup=listbox], [aria-haspopup=listbox]"))].filter(
    (el) => !el.matches("input, select, textarea") && visible(el),
  );
  for (const box of dropdowns) {
    const label = labelOf(box);
    if (!label || !unset(text(box))) continue;
    const [key, how] = keyFor(label);
    const value = key && valueFor(key);
    if (value && dry) {
      filled.push({ label, key, how }); // its options show only once opened
      continue;
    }
    if (value) {
      box.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      box.click();
      let options = optionsOf(box);
      for (let t = 0; t < waitMs && !options.length; t += 100) {
        await wait(100);
        options = optionsOf(box);
      }
      const o = pickOption(options, value, key);
      if (o) {
        o.el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        o.el.click();
        for (let t = 0; t < 1000 && unset(text(box)); t += 100) await wait(100);
        if (!unset(text(box))) {
          filled.push({ label, key, how });
          continue;
        }
      } else if (options.length) {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      }
    }
    if (!key && !NEVER.test(norm(label)) && !OWN_CALL.test(norm(label))) unmatched.push(label);
    leave(label, box);
  }

  const uniq = (a) => [...new Set(a)].slice(0, 30);
  return { filled, unmatched: uniq(unmatched), left: uniq(left), requiredLeft: uniq(requiredLeft), openLeft: uniq(openLeft), resume: resumeAttached };
}
