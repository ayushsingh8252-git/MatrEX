/**
 * Offline check of the form filler (extension/fill.js, also used by the
 * cloud browser) against saved apply-form patterns in scripts/fixtures/forms.
 *
 *   node scripts/fill-fixtures.mjs
 *
 * Each fixture lists checks. A failing check fails the run, unless it is
 * marked `gap`: a known limitation the plan (docs/IMPROVEMENT-PLAN.md) means
 * to fix. Gaps are reported, and a gap that starts passing is flagged so it
 * can become a normal check.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fillSrc = readFileSync(join(root, "extension/fill.js"), "utf8").replace(/^export\s+/m, "");

/** The candidate's approved answers, as the API sends them. */
const FIELDS = [
  { key: "full_name", label: "Full name", value: "Asha Patel" },
  { key: "email", label: "Email", value: "asha@example.com" },
  { key: "phone", label: "Phone", value: "9876543210" },
  { key: "experience", label: "Total experience", value: "3 years" },
  { key: "role_title", label: "Current role", value: "Frontend Developer" },
  { key: "current_company", label: "Current company", value: "Acme Labs" },
  { key: "location", label: "Current location", value: "Ahmedabad" },
  { key: "current_ctc_lpa", label: "Current CTC (LPA)", value: "6" },
  { key: "expected_ctc", label: "Expected CTC", value: "9" },
  { key: "notice_period", label: "Notice period", value: "30 days" },
  { key: "willing_to_relocate", label: "Willing to relocate", value: "Yes" },
  { key: "linkedin_url", label: "LinkedIn", value: "https://linkedin.com/in/asha" },
  // the candidate's optional answers, and restatements the API derives
  { key: "gender", label: "Gender", value: "Female" },
  { key: "native_place", label: "Native place (hometown)", value: "Rajkot" },
  { key: "skills", label: "Skills", value: "JavaScript, React, Node.js" },
  { key: "notice_days", label: "Available to join (days)", value: "30" },
  { key: "state", label: "State", value: "Gujarat" },
  { key: "preferred_location", label: "Preferred location", value: "Ahmedabad" },
  { key: "job_title", label: "Position applied for", value: "Frontend Developer" },
  { key: "highest_qualification", label: "Highest qualification", value: "B.Tech" },
  { key: "experience_years", label: "Experience (whole years)", value: "3" },
  { key: "experience_months", label: "Experience (months beyond the years)", value: "0" },
  { key: "nationality", label: "Nationality", value: "Indian" },
  { key: "headline", label: "Headline", value: "Frontend developer building React apps" },
];
/** Per-fixture changes to the answers above. */
const OVERRIDES = {
  "salary-monthly.html": { gender: "Prefer not to say" },
};
/** AI field mappings as the API would return them: a hostile or mistaken one included. */
const MAPPING = {
  "other-person.html": { "Emergency Contact Number": "phone", "Father's name": "full_name", "Alternate email": "email" },
};
/** The candidate allows MATRIX to tick consent boxes (Settings → Application answers). */
const CONSENT = { key: "application_consent", label: "Agree to the employer's privacy policy and terms", value: "Yes" };
/** Per-fixture answers added to the ones above (e.g. an approved cover letter). */
const EXTRA = {
  "wordpress-cf7.html": [CONSENT],
  "workable-style.html": [CONSENT],
  "salary-monthly.html": [CONSENT],
  // live (Palantir, 22 Dec 2026): a standing consent must not cover an AI-notetaker opt-in
  "lever-style.html": [CONSENT],
  "other-person.html": [{ key: "c_emergency_name", label: "Emergency contact name", value: "Ravi Patel" }],
  "cover-letter.html": [{ key: "cover_letter", label: "Cover letter", value: "Dear Hiring Team at Acme,\n\nI'm applying for the Frontend Developer role.\n\nRegards,\nAsha Patel" }],
};
const RESUME = { name: "resume.pdf", type: "application/pdf", base64: Buffer.from("%PDF-1.4 test").toString("base64") };

const filledKeys = (r) => new Set(r.filled.map((f) => f.key));
const has = (...keys) => (r) => keys.every((k) => filledKeys(r).has(k));
const value = (doc, sel) => doc.querySelector(sel)?.value ?? "";

const FIXTURES = {
  "wordpress-cf7.html": [
    ["fills name, email and phone", has("full_name", "email", "phone")],
    ["picks an experience range that contains 3 years", (r, d) => /1-3|3-5/.test(value(d, "select[name=experience]"))],
    ["attaches the resume to the CV field", (r) => r.resume],
    ["ticks the required privacy consent", (r, d) => d.querySelector("input[name=acceptance]").checked],
  ],
  "keka-style.html": [
    ["fills first and last name from the full name", (r, d) => value(d, "[formcontrolname=firstName]") === "Asha" && value(d, "[formcontrolname=lastName]") === "Patel"],
    ["fills email, phone, CTCs and notice period", has("email", "phone", "current_ctc_lpa", "expected_ctc", "notice_period")],
    ["total experience is a number", (r, d) => value(d, "[formcontrolname=exp]") === "3"],
    ["notice period option matches 30 days", (r, d) => value(d, "[formcontrolname=notice]") === "30 Days"],
    ["does not put total experience into a per-skill question", (r, d) => value(d, "[formcontrolname=q1]") === ""],
    ["reports the per-skill question as required and unanswered", (r) => r.requiredLeft.some((l) => /with react/i.test(l))],
    ["reports the required date of birth it can't fill", (r) => r.requiredLeft.some((l) => /date of birth/i.test(l))],
    ["never guesses a date", (r, d) => value(d, "[formcontrolname=dob]") === ""],
  ],
  "workable-style.html": [
    ["fills name, email, phone and LinkedIn", has("full_name", "email", "phone", "linkedin_url")],
    ["answers the relocation radio", (r, d) => d.querySelector("input[name=relocate][value=yes]").checked],
    ["leaves the cover letter for the candidate", (r, d) => value(d, "#cover") === ""],
    ["ticks the required data privacy consent", (r, d) => d.querySelector("input[name=gdpr]").checked],
    ["never ticks a box that states a fact about the candidate", (r, d) => !d.querySelector("input[name=auth]").checked],
    ["reports that required fact box for the candidate", (r) => r.requiredLeft.some((l) => /authorised to work/i.test(l))],
    ["never signs the candidate up for job alerts", (r, d) => !d.querySelector("input[name=news]").checked],
    ["leaves \"Years of experience in React\" empty", (r, d) => value(d, "#react") === ""],
    ["fills \"Experience (in years)\" with the total", (r, d) => value(d, "#exp") === "3 years"],
  ],
  "custom-dropdown-live.html": [
    ["opens the custom dropdown and picks 30 days", (r, d) => d.getElementById("np").textContent === "30 days" && filledKeys(r).has("notice_period")],
  ],
  "keka-live.html": [
    ["fills first and last name", (r, d) => value(d, "[formcontrolname=firstName]") === "Asha" && value(d, "[formcontrolname=lastName]") === "Patel"],
    ["picks +91 over the page's default +1", (r, d) => value(d, "[name='mobilePhone.countryCode']") === "+91"],
    ["gender from the candidate's own answer", (r, d) => value(d, "[name=gender]") === "2"],
    ["native place from the candidate's own answer", (r, d) => value(d, "[formcontrolname=nativePlace]") === "Rajkot"],
    ["salary beside an INR picker is in rupees a year", (r, d) => value(d, "[formcontrolname=currentSalary]") === "600000" && value(d, "[formcontrolname=expectedSalary]") === "900000"],
    ["available to join is the notice period in days", (r, d) => value(d, "[formcontrolname=availableToJoin]") === "30"],
    ["skills from the profile", (r, d) => value(d, "[formcontrolname=skills]") === "JavaScript, React, Node.js"],
    ["never types the picture code", (r, d) => value(d, "#captcha") === ""],
    ["the picture code isn't reported as an unknown question", (r) => !r.requiredLeft.some((l) => /captcha/i.test(l))],
    ["nothing required is left", (r) => r.requiredLeft.length === 0],
    ["never signs up for future opportunities", (r, d) => !d.querySelector("#consent").checked],
    ["never guesses the date of birth", (r, d) => value(d, "[formcontrolname=dob]") === ""],
  ],
  "table-layout.html": [
    ["reads labels from table cells and camelCase names", (r, d) => value(d, "[name=firstName]") === "Asha" && value(d, "[name=lastName]") === "Patel"],
    ["key skills from the profile", (r, d) => value(d, "[name=keySkills]") === "JavaScript, React, Node.js"],
    ["city and state", (r, d) => value(d, "[name=city]") === "Ahmedabad" && value(d, "[name=state]") === "Gujarat"],
    ["reports the address, PIN code and call time it doesn't have", (r) => ["Address", "PIN Code", "Best time to call"].every((l) => r.requiredLeft.includes(l))],
  ],
  "salary-monthly.html": [
    ["monthly salary in rupees", (r, d) => value(d, "#cur") === "50000" && value(d, "#exp") === "75000"],
    ["the position applied for", (r, d) => value(d, "#pos") === "Frontend Developer"],
    ["picks JavaScript, never Java", (r, d) => value(d, "#tech") === "JavaScript"],
    ["\"prefer not to say\" picks the form's own wording", (r, d) => value(d, "#sex") === "I'd rather not say"],
    ["ticks a required \"term conditions\" box", (r, d) => d.querySelector("#tc").checked],
  ],
  "workday-style.html": [
    ["given and family name", (r, d) => value(d, "#input-1") === "Asha" && value(d, "#input-2") === "Patel"],
    ["email, phone and city", (r, d) => value(d, "#input-3") === "asha@example.com" && value(d, "#input-4") === "9876543210" && value(d, "#input-5") === "Ahmedabad"],
    ["the first work-experience entry gets the current role and company", (r, d) => value(d, "#input-6") === "Frontend Developer" && value(d, "#input-7") === "Acme Labs"],
    ["a second entry is left for the candidate", (r, d) => value(d, "#input-8") === "" && value(d, "#input-9") === ""],
    ["degree from a dropdown whose options load late: B.Tech is a bachelor's", (r, d) => d.getElementById("dd-degree").textContent === "Bachelor's Degree"],
    ["notice period from a late dropdown", (r, d) => d.getElementById("dd-notice").textContent === "30 days" && filledKeys(r).has("notice_period")],
    ["dropdown labels lose Workday's \"Select One Required\"", (r) => r.filled.some((f) => f.label === "What is your notice period?")],
    ["phone device type is not the phone number", (r, d) => d.getElementById("dd-device").textContent === "Select One"],
    ["relocation from the fieldset", (r, d) => d.querySelector("input[name=relocate][value=yes]").checked],
    ["attaches the resume", (r) => r.resume],
    ["never presses Next", (r, d) => d.defaultView.pressedNext !== true],
  ],
  "lever-style.html": [
    ["relocation answered from the question above the options", (r, d) => d.querySelector("input[value=Yes]").checked],
    ["ticks the candidate's own skills, exactly", (r, d) => ["React", "JavaScript", "Node.js"].every((v) => d.querySelector(`input[value="${v}"]`).checked)],
    ["never a near spelling or a skill not in the profile", (r, d) => !d.querySelector("input[value=Java]").checked && !d.querySelector("input[value=Selenium]").checked],
    ["reports a question by its text, not its options or field names", (r) => r.requiredLeft.includes("Which shifts can you work?") && !r.requiredLeft.some((l) => /cards\[|^(Day|Night|Yes|No)$/.test(l))],
    ["leaves the per-skill years question for the candidate", (r) => r.requiredLeft.some((l) => /Automation Testing/.test(l))],
    // live (Palantir, 22 Dec 2026): was reported as "cards[…][field0]"
    ["a long question is reported by its text", (r) => r.requiredLeft.some((l) => /^As part of our interview process, we may use AI notetakers/.test(l))],
    ["and its consent isn't given for the candidate", (r, d) => ![...d.querySelectorAll("input[name='cards[73796cde][field0]']")].some((i) => i.checked)],
  ],
  "question-wording.html": [
    ["“What is your full name?” is the name", (r, d) => value(d, "#q-name") === "Asha Patel"],
    ["a Yes/No drawn as boxes is asked by its question, not “YesNo”", (r) => r.requiredLeft.some((l) => /^Are you legally authorized to work in the United States/.test(l)) && !r.requiredLeft.some((l) => /^yes ?no$/i.test(l)), (r) => r.requiredLeft],
    ["first and last name behind “*Required” (Teamtailor)", (r, d) => value(d, "#tt-fn") === "Asha" && value(d, "#tt-ln") === "Patel"],
    ["a question is shown without its “*Required”", (r) => r.requiredLeft.includes("Do you have experience working at a startup?"), (r) => r.requiredLeft],
    ["work authorisation is never ticked for the candidate", (r, d) => ![...d.querySelectorAll("[name=section_1_question_1]")].some((i) => i.checked)],
  ],
  // live (GitLab's Greenhouse form, 23 Dec 2026): "current employer" and
  // "current location" inside yes/no questions had taken the company and the city
  "yes-no-questions.html": [
    ["the candidate's company and city still answer the questions about them", (r, d) => value(d, "#co") === "Acme Labs" && value(d, "#loc") === "Ahmedabad"],
    ["a yes/no question about an agreement with the current employer is left empty", (r, d) => value(d, "#agree") === ""],
    ["a yes/no visa question that mentions the current location is left empty", (r, d) => value(d, "#visa") === ""],
    ["…and a yes/no dropdown too", (r, d) => value(d, "#visa-sel") === ""],
    ["…and the candidate's phone doesn't answer \"Do you have a phone number…?\"", (r, d) => value(d, "#phone-q") === ""],
    ["all four are reported as required and unanswered", (r) => ["Are you subject", "Will you now or in the future", "Do you live in", "Do you have a phone"].every((q) => r.requiredLeft.some((l) => l.startsWith(q))), (r) => r.requiredLeft],
    ["none is reported as filled", (r) => !r.filled.some((f) => /^(are|will|do) you/i.test(f.label)), (r) => r.filled.map((f) => f.label)],
  ],
  "experience-months.html": [
    ["experience as whole years and months", (r, d) => value(d, "[name=expYears]") === "3" && value(d, "[name=expMonths]") === "0"],
    ["B.Tech picks Graduate, not Post Graduate", (r, d) => value(d, "#hq") === "Graduate"],
    ["nationality and headline", (r, d) => value(d, "#nat") === "Indian" && value(d, "#hl") === "Frontend developer building React apps"],
    ["the resume file name box gets the file's name", (r, d) => value(d, "#rf") === "resume.pdf"],
  ],
  "cover-letter.html": [
    ["fills the cover letter the candidate approved", (r, d) => value(d, "#cover").startsWith("Dear Hiring Team at Acme") && filledKeys(r).has("cover_letter")],
    ["never puts the letter into another question", (r, d) => value(d, "#why") === ""],
  ],
  "other-person.html": [
    ["fills the candidate's own phone and email", (r, d) => value(d, "#ph") === "9876543210" && value(d, "#em") === "asha@example.com"],
    ["never puts the candidate's number in the emergency contact (MX-13)", (r, d) => value(d, "#ecn") === ""],
    ["even when an AI mapping says it's the phone", (r) => !r.filled.some((f) => /emergency contact number/i.test(f.label))],
    ["reports the emergency number as required and unanswered", (r) => r.requiredLeft.some((l) => /emergency contact number/i.test(l))],
    ["uses the answer the candidate saved for that very question", (r, d) => value(d, "#ecname") === "Ravi Patel"],
    ["never the candidate's name as a parent's", (r, d) => value(d, "#fa") === ""],
    ["never the candidate's email or phone as an alternate", (r, d) => value(d, "#alt") === "" && value(d, "#alph") === ""],
    ["never the candidate's phone as a guardian's", (r, d) => value(d, "#gm") === ""],
  ],
  "custom-dropdown.html": [
    ["fills the full name", has("full_name")],
    ["answers or reports the custom notice-period dropdown", (r) => filledKeys(r).has("notice_period") || r.requiredLeft.some((l) => /notice/i.test(l))],
  ],
};

/** Pages whose consent box must stay empty until the candidate allows it. */
const NO_CONSENT = { "wordpress-cf7.html": "input[name=acceptance]", "workable-style.html": "input[name=gdpr]", "salary-monthly.html": "#tc" };

async function run(file, dryRun = false, without = []) {
  const html = readFileSync(join(root, "scripts/fixtures/forms", file), "utf8");
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { runScripts: "dangerously", pretendToBeVisual: true }); // our own fixtures
  const w = dom.window;
  w.CSS ??= {};
  w.CSS.escape ??= (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => "\\" + c);
  // jsdom has no DataTransfer and won't take a FileList it didn't make;
  // Chromium does both (covered by scripts/browser-e2e.mjs).
  w.DataTransfer ??= class {
    constructor() {
      const list = [];
      this.items = { add: (f) => list.push(f) };
      this.files = list;
    }
  };
  Object.defineProperty(w.HTMLInputElement.prototype, "files", {
    configurable: true,
    get() {
      return this._files ?? [];
    },
    set(v) {
      this._files = v;
    },
  });
  if (dryRun === "skip") return { result: null, doc: w.document }; // the page as loaded
  const fill = w.eval(`(${fillSrc.slice(fillSrc.search(/async function matrixFill/))})`);
  let result;
  try {
    const fields = [...FIELDS.map((f) => (OVERRIDES[file]?.[f.key] ? { ...f, value: OVERRIDES[file][f.key] } : f)), ...(EXTRA[file] ?? [])].filter((f) => !without.includes(f.key));
    result = await fill({ fields, mapping: MAPPING[file], resume: dryRun ? undefined : RESUME, dryRun: !!dryRun, dropdownWaitMs: 300 });
  } catch (e) {
    result = { error: e.message, filled: [], left: [], requiredLeft: [], unmatched: [], resume: false };
  }
  return { result, doc: w.document };
}

let failed = 0;
let gaps = 0;
let fixedGaps = 0;
for (const [file, checks] of Object.entries(FIXTURES)) {
  const { result, doc } = await run(file);
  console.log(`\n${file}${result.error ? `  (filler threw: ${result.error})` : ""}`);
  for (const [name, check, kind] of checks) {
    let ok = false;
    try {
      ok = !!check(result, doc);
    } catch {
      ok = false;
    }
    if (kind === "gap") {
      if (ok) {
        fixedGaps++;
        console.log(`  FIXED  ${name}  (known gap now passes: make it a normal check)`);
      } else {
        gaps++;
        console.log(`  gap    ${name}`);
      }
    } else {
      if (!ok) failed++;
      console.log(`  ${ok ? "ok    " : "FAIL  "} ${name}`);
    }
  }
}
console.log("\nwithout the candidate's consent");
for (const [file, box] of Object.entries(NO_CONSENT)) {
  const { result, doc } = await run(file, false, ["application_consent"]);
  const ok = !doc.querySelector(box).checked && result.asks.some((a) => a.kind === "consent" && result.requiredLeft.includes(a.label));
  if (!ok) failed++;
  console.log(`  ${ok ? "ok    " : "FAIL  "} ${file}: the box stays empty and is asked about`);
}
// The filler can also run dry on real company forms: it must
// change nothing, and still find what a real fill would fill.
const formState = (doc) =>
  JSON.stringify([...doc.querySelectorAll("input, textarea, select, [role=combobox]")].map((el) => [el.value, el.checked, el.textContent]));
console.log("\ndry run");
for (const file of Object.keys(FIXTURES)) {
  const { result: real } = await run(file);
  const dry = await run(file, true);
  const untouched = formState(dry.doc) === formState((await run(file, "skip")).doc);
  const found = [...filledKeys(real)].every((k) => filledKeys(dry.result).has(k));
  const ok = untouched && found && !dry.result.error;
  if (!ok) failed++;
  console.log(
    `  ${ok ? "ok    " : "FAIL  "} ${file}: ${untouched ? "nothing changed" : "CHANGED the form"}, ` +
      `${dry.result.filled.length} would be filled (a real fill: ${real.filled.length})${dry.result.error ? ` (threw: ${dry.result.error})` : ""}`,
  );
}

console.log(`\n${failed} failed, ${gaps} known gaps, ${fixedGaps} gaps now passing`);
process.exit(failed ? 1 : 0);
