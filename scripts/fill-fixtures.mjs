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
const fillSrc = readFileSync(join(root, "extension/fill.js"), "utf8").replace(/^export\s+function/m, "function");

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
];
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
  "custom-dropdown.html": [
    ["fills the full name", has("full_name")],
    ["answers or reports the custom notice-period dropdown", (r) => filledKeys(r).has("notice_period") || r.requiredLeft.some((l) => /notice/i.test(l))],
  ],
};

function run(file, dryRun = false) {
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
  const fill = w.eval(`(${fillSrc.slice(fillSrc.indexOf("function"))})`);
  let result;
  try {
    result = fill({ fields: FIELDS, resume: dryRun ? undefined : RESUME, dryRun: !!dryRun });
  } catch (e) {
    result = { error: e.message, filled: [], left: [], requiredLeft: [], unmatched: [], resume: false };
  }
  return { result, doc: w.document };
}

let failed = 0;
let gaps = 0;
let fixedGaps = 0;
for (const [file, checks] of Object.entries(FIXTURES)) {
  const { result, doc } = run(file);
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
// The nightly canary runs the filler dry on real company forms: it must
// change nothing, and still find what a real fill would fill.
const formState = (doc) =>
  JSON.stringify([...doc.querySelectorAll("input, textarea, select, [role=combobox]")].map((el) => [el.value, el.checked, el.textContent]));
console.log("\ndry run (canary)");
for (const file of Object.keys(FIXTURES)) {
  const { result: real } = run(file);
  const dry = run(file, true);
  const untouched = formState(dry.doc) === formState(run(file, "skip").doc);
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
