/**
 * Browser regression suite for the apply forms MATRIX meets: the worker's
 * own code (worker/forms.mjs, worker/readiness.mjs, extension/fill.js) in
 * real Chromium, against forms trimmed from the employers' live pages
 * (scripts/fixtures/ats). A local server plays the employer, so a Submit
 * here reaches nobody; addresses outside *.test are refused.
 *
 *   docker build -f worker/Dockerfile -t matrix-worker .   # once
 *   node scripts/ats-regression.mjs
 *
 * It starts itself in the worker's image, for its browser.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if (!process.env.ATS_INSIDE) {
  const image = process.env.WORKER_IMAGE ?? "matrix-worker";
  const run = "mkdir -p /tmp/w && cp /repo/worker/*.mjs /repo/extension/fill.js /tmp/w/ && exec node /repo/scripts/ats-regression.mjs";
  const r = spawnSync("docker", ["run", "--rm", "--shm-size=1g", "--network", "none", "-e", "ATS_INSIDE=1", "-v", `${root}:/repo:ro`, image, "sh", "-c", run], { stdio: "inherit", env: { ...process.env, MSYS_NO_PATHCONV: "1" } });
  process.exit(r.status ?? 1);
}

const { chromium } = createRequire("/app/")("playwright");
const W = existsSync("/tmp/w/forms.mjs") ? "/tmp/w" : join(root, "worker");
const load = (f) => import(pathToFileURL(join(W, f)).href);
const { APPLY, applyEmail, captchaIn, captchaPassed, checkForm, checkReady, clickApply, emailRoutes, fillForm, fillSteps, findBlock, findGate, findWall, formFrame, guardedContext, open, pressSubmit, readyAfterCheck } = await load("forms.mjs");
const { ADAPTERS, CUSTOM, Pipeline, STATES, canMove, capabilityReport, detectAdapter, pickAdapter, stopState } = await load("adapters.mjs");
const { emailFromUrl, formState, judgeOutcome } = await load("readiness.mjs");

/* ------------------------------------------------------- the employers */
const page = (f) => readFileSync(join(root, "scripts/fixtures/ats", f), "utf8");
const text = (id, label, req) => `<div><label for="${id}">${label}${req ? " *" : ""}</label><input type="text" id="${id}" name="${id}" ${req ? "required" : ""}></div>`;
const area = (id, label) => `<div><label for="${id}">${label} *</label><textarea id="${id}" name="${id}" required></textarea></div>`;
const SALARY = `<div class="row"><div><select name="currentSalary.currency"><option>INR</option><option>USD</option></select></div><div><label for="currentSalary">Current Salary</label><input type="text" id="currentSalary"></div></div>`;
/** What each of the four Keka tenants adds to the common form. */
const KEKA = {
  matrixcomsec: SALARY + text("native", "Native Place", true) + text("skills", "Skills"),
  prakashsoftware: SALARY + text("skills", "Skills") + area("tech", "Technology"),
  ecosmob: SALARY + text("skills", "Skills"),
  aubergine: text("skills", "Skills", true) + text("portfolio", "Portfolio Link", true) + text("li", "LinkedIn Profile Link", true) + text("source", "From where did you get to know about this job opening?", true) + area("q1", "Describe one campaign or test you stopped. What was the stop rule, and how much had you spent by then?"),
};
const sent = []; // applications the "employers" received
let refuseUpload = false;
let stepPosts = 0; // answers a step tried to send before approval
let dropScripts = 0; // assets-lost.js requests to cut off mid-way (FX-32)
let scriptAsks = 0;
const server = http.createServer((req, res) => {
  const host = (req.headers.host ?? "").split(":")[0];
  const path = req.url.split("?")[0];
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("latin1");
    const json = (o, code = 200) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(o));
    const html = (s) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(s);
    if (path === "/api/resumeparser") return json({}, refuseUpload ? 500 : 200);
    if (path === "/step") {
      stepPosts++;
      return json({ ok: true });
    }
    if (/\/(confirmation|thanks)$/.test(path)) return html("<title>Thanks</title><h1>Thank you for applying</h1><p>Your application has been received.</p>");
    if (path === "/submit") {
      const right = host.startsWith("codezeros") ? /name="solution"\r\n\r\n16\r\n/.test(body) : host.includes("keka") ? /"captcha":"AB12"/.test(body) : true;
      if (right) sent.push({ host, body });
      return json(right ? { ok: true } : { ok: false, error: "Captcha does not match" });
    }
    if (path.startsWith("/careers/success/")) return html("<title>Careers</title><h1>All done</h1>");
    if (path === "/assets-lost.js") {
      scriptAsks++;
      if (dropScripts > 0) {
        // Lost on the way, after its first bytes (so the browser can't quietly
        // retry it): a failed request, as a broken TLS record gives.
        dropScripts--;
        res.writeHead(200, { "content-type": "text/javascript", "content-length": "4000" });
        res.write("// the rest never arrives");
        return setTimeout(() => res.socket?.destroy(), 50);
      }
      return res.writeHead(200, { "content-type": "text/javascript" }).end(
        `document.getElementById("apply").addEventListener("click", () => { document.getElementById("application").hidden = false; document.title = "Apply - Lost Ltd"; });`,
      );
    }
    if (host.endsWith(".keka.test")) return html(page("keka.html").replace("{{FIELDS}}", KEKA[host.split(".")[0]]));
    const f = `${path.slice(1)}.html`;
    if (existsSync(join(root, "scripts/fixtures/ats", f))) return html(page(f));
    res.writeHead(404).end();
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const PORT = server.address().port;
const at = (host, path = "/apply") => `http://${host}.test${path}`;
const browser = await chromium.launch({ args: ["--disable-dev-shm-usage", `--host-resolver-rules=MAP *.test 127.0.0.1:${PORT}`] });

/* ------------------------------------------------------- the candidate */
const PROFILE = Object.entries({
  full_name: "Asha Patel", email: "asha@example.com", phone: "9876543210", location: "Ahmedabad", experience: "3 years", experience_years: "3",
  role_title: "Frontend Developer", current_company: "Acme Labs", current_ctc_lpa: "6", expected_ctc: "9", notice_period: "30 days", notice_days: "30",
  work_authorization: "Indian citizen", gender: "Female", native_place: "Rajkot", skills: "JavaScript, React, Node.js", linkedin_url: "https://linkedin.com/in/asha",
  portfolio_url: "https://asha.example.com", job_title: "Content Writer",
}).map(([key, value]) => ({ key, label: key, value }));
const CONSENT = { key: "application_consent", label: "Application consent", value: "Yes" };
const RELOCATE = (v) => ({ key: "willing_to_relocate", label: "Willing to relocate", value: v });
let n = 0;
const own = (label, value) => ({ key: `c_${++n}`, label, value });
const PDF = { name: "asha-resume.pdf", type: "application/pdf", base64: Buffer.from("%PDF-1.4\n%%EOF").toString("base64") };
const DOCX = { ...PDF, name: "asha-resume.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };

/** Opens a form as the worker does and fills it. */
async function apply(url, extra = [], { resume = PDF, resumeAlt } = {}) {
  const ctx = await guardedContext(browser, async (u) => /^(https?:\/\/[^/]*\.test(:|\/|$)|data:|blob:|about:)/.test(u));
  let p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  await open(p, url);
  const { frame } = await formFrame(p);
  const fill = await fillForm(p, frame, { fields: [...PROFILE, ...extra], resume, resumeAlt });
  const captcha = await captchaIn(p, frame);
  const ready = (c = captcha ? "pending" : "none") => checkReady(p, frame, fill, { resumeName: fill.resumeName, captcha: c });
  return { ctx, p, frame, fill, captcha, ready, v: await ready(), val: (s) => frame.locator(s).first().inputValue(), on: (s) => frame.locator(s).first().isChecked() };
}
const codes = (v) => v.blockers.map((b) => b.code);
const key = (fill, k) => fill.filled.some((f) => f.key === k);

/** Field accuracy per vendor mock: known fields filled with exactly the right value. */
const accuracy = {};
const tally = async (ats, s, expected) => {
  const a = (accuracy[ats] ??= { right: 0, known: 0, uploads: 0, uploadsAsked: 0, steps: [] });
  for (const [sel, want] of Object.entries(expected)) {
    a.known++;
    const got = await s.frame.locator(sel).first().inputValue().catch(() => null);
    if (got === want) a.right++;
    else console.log(`  (field ${sel}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)})`);
  }
};
const upload = (ats, ok) => {
  const a = (accuracy[ats] ??= { right: 0, known: 0, uploads: 0, uploadsAsked: 0, steps: [] });
  a.uploadsAsked++;
  if (ok) a.uploads++;
};

/* ------------------------------------------------------------- checks */
let failed = 0;
let passed = 0;
async function test(name, fn) {
  const checks = [];
  const ok = (what, cond, seen) => checks.push([what, !!cond, seen]);
  const open = [];
  try {
    await fn(ok, (s) => (open.push(s.ctx), s));
  } catch (e) {
    checks.push([`threw: ${String(e.message).split("\n")[0]}`, false]);
  }
  for (const c of open) await c.close().catch(() => {});
  console.log(`\n${name}`);
  for (const [what, good, seen] of checks) {
    good ? passed++ : failed++;
    console.log(`  ${good ? "ok    " : "FAIL  "} ${what}${good || seen === undefined ? "" : `  (${JSON.stringify(seen).slice(0, 300)})`}`);
  }
}

for (const tenant of Object.keys(KEKA)) {
  const answers = [own("From where did you get to know about this job opening?", "LinkedIn"), own("Describe one campaign or test you stopped. What was the stop rule, and how much had you spent by then?", "A/B test on signup.")];
  await test(`Keka: ${tenant}`, async (ok, use) => {
    const no = use(await apply(at(`${tenant}.keka`, "/careers/applyjob/1"), answers));
    ok("without the candidate's consent the box stays off", !(await no.on("#candidateConsent")));
    ok("and the form is not ready: it asks for the consent, by its text", codes(no.v)[0] === "consent" && /Privacy Policy and give consent/.test(no.v.blockers[0].detail), no.v.blockers);
    ok("reported as a consent to answer", no.fill.asks.some((a) => a.kind === "consent"), no.fill.asks);

    const s = use(await apply(at(`${tenant}.keka`, "/careers/applyjob/1"), [...answers, CONSENT]));
    ok("with it the box is ticked", await s.on("#candidateConsent"));
    ok("Apply Now is found and switched on", s.v.submit?.text === "Apply Now" && !s.v.submit.disabled, s.v.submit);
    ok("ready, waiting only for the picture code", s.v.ready && s.captcha === "text", s.v.blockers);
    ok("the resume upload was accepted", s.fill.uploads.some((u) => u.ok) && /accepted/.test(s.v.resume), s.v.resume);
    ok("the approved answers win over the site's resume parser", (await s.val("#email")) === "asha@example.com" && (await s.val("#firstName")) === "Asha" && (await s.val("#currentLocation")) === "Ahmedabad", await s.val("#email"));
    ok("the date of birth isn't guessed", (await s.val("#dateOfBirth")) === "");
    await tally("keka", s, { "#firstName": "Asha", "#lastName": "Patel", "#email": "asha@example.com", "#currentLocation": "Ahmedabad", "#dateOfBirth": "" });
    upload("keka", s.fill.uploads.some((u) => u.ok) && /accepted/.test(s.v.resume));

    if (tenant !== "ecosmob") return;
    await s.frame.locator("#captcha").fill("WRONG");
    await readyAfterCheck(s.p, s.frame, s.fill, { resumeName: PDF.name, ms: 1500 });
    const before = sent.length;
    const bad = await pressSubmit(s.p, s.frame, 4000);
    ok("a wrong code is a refusal, not an application", bad.status === "rejected" && /Invalid captcha/i.test(bad.text) && sent.length === before, bad);
    await s.frame.locator("#captcha").fill("AB12");
    const good = await pressSubmit(s.p, s.frame, 6000);
    ok("moving to Keka's success page is proof", good.status === "verified" && good.evidence.kind === "confirmation_page" && /success/.test(good.evidence.url), good);
    ok("one application arrived", sent.length === before + 1, sent.length - before);
  });
}

await test("A page asking for a code the employer sent is not proof, and not an error (MX-28)", async (ok) => {
  const form = { url: "https://jobs.test/apply", text: "Apply for Backend Engineer. First name. Email. Submit application.", fields: 6, marked: 0, errors: [] };
  const after = (text, more = {}) => ({ ...form, url: "https://jobs.test/apply/verify", fields: 1, text, ...more });
  const a = judgeOutcome(form, after("Thank you for applying! We've sent a verification code to a***@example.com. Enter the code to complete your application."));
  ok("“thank you” with a code still to enter is not received", a.status === "needs_code" && /code it sent you/.test(a.text) && /Don't ask MATRIX to submit it again/.test(a.text), a);
  const b = judgeOutcome(form, after("Verify your email. Please enter the 6-digit code we emailed you."));
  ok("“enter the code we emailed you” is the candidate's step", b.status === "needs_code", b);
  const c = judgeOutcome({ ...form, text: form.text + " Enter the code sent to your phone to verify it." }, after("Enter the code sent to your phone to verify it. Your application has been received."));
  ok("a phone check the form had before Submit doesn't count; the confirmation does", c.status === "verified", c);
  const d = judgeOutcome(form, after("Your application has been received. Reference code: AB-1234."));
  ok("a reference code is a confirmation, not a code to enter", d.status === "verified" && d.evidence.reference === "AB-1234", d);
});

await test("Keka: the site refuses the resume upload", async (ok, use) => {
  refuseUpload = true;
  const s = use(await apply(at("ecosmob.keka", "/careers/applyjob/1"), [CONSENT]));
  refuseUpload = false;
  ok("not ready: the upload failed", !s.v.ready && codes(s.v).includes("upload_failed"), s.v.blockers);
});

await test("Consent the candidate gave once, for this exact text", async (ok, use) => {
  const words = "By applying, you hereby accept the data processing terms under the Privacy Policy and give consent to processing of the data as part of this job application.";
  const yes = use(await apply(at("ecosmob.keka", "/careers/applyjob/1"), [own(words, "Yes")]));
  ok("a Yes ticks it", await yes.on("#candidateConsent"));
  const no = use(await apply(at("ecosmob.keka", "/careers/applyjob/1"), [own(words, "No"), CONSENT]));
  ok("a No wins over the general consent, and Submit stays off", !(await no.on("#candidateConsent")) && codes(no.v).join() === "consent_refused", no.v.blockers);
});

await test("Codezeros: hidden resume box", async (ok, use) => {
  const s = use(await apply(at("codezeros", "/codezeros")));
  ok("the hidden box holds the resume", (await s.frame.evaluate(() => document.getElementById("dropzone-file").files[0]?.name)) === PDF.name);
  ok("verified in the form", s.v.resume === "in the form's file box" && s.v.ready, s.v);
  ok("the sum is left for the candidate", s.captcha === "text" && (await s.val("[name=solution]")) === "");
  const without = use(await apply(at("codezeros", "/codezeros"), [], { resume: { ...PDF, base64: "A".repeat(3_000_000) } }));
  ok("a resume over the 2MB limit: not ready, and it says why", codes(without.v).includes("resume_refused") && /2 MB/.test(without.v.blockers[0].detail), without.v.blockers);
  const lost = use(await apply(at("codezeros", "/codezeros")));
  await lost.frame.evaluate(() => { document.getElementById("dropzone-file").value = ""; document.getElementById("chosen").textContent = ""; });
  ok("a resume the page dropped: not ready", codes(await lost.ready()).includes("resume_unverified"), (await lost.ready()).blockers);
  await s.frame.locator("[name=solution]").fill("16");
  ok("a two-digit answer counts as typed", await s.frame.evaluate(captchaPassed));
  const before = sent.length;
  const o = await pressSubmit(s.p, s.frame, 6000);
  ok("the confirmation text is the proof", o.status === "verified" && o.evidence.kind === "confirmation_text" && /received/.test(o.evidence.text), o);
  ok("the resume arrived with the application", sent.length === before + 1 && sent.at(-1).body.includes(`filename="${PDF.name}"`));
});

await test("Rlogical: relocation behind a select2 list", async (ok, use) => {
  const yes = use(await apply(at("rlogical", "/rlogical"), [RELOCATE("Yes")]));
  ok("Yes is chosen from the saved preference", (await yes.val("[name=relocate]")) === "Yes" && key(yes.fill, "willing_to_relocate"));
  ok("the widget shows it", (await yes.frame.locator("#select2-relocate").textContent()) === "Yes");
  ok("ready but for the picture code", yes.v.ready && yes.captcha === "text", yes.v.blockers);
  const no = use(await apply(at("rlogical", "/rlogical"), [RELOCATE("No")]));
  ok("No is chosen too", (await no.val("[name=relocate]")) === "No");
  const ask = use(await apply(at("rlogical", "/rlogical")));
  const q = ask.fill.asks.find((a) => /willing to relocate/i.test(a.label));
  ok("without a preference nothing is chosen, and the candidate is asked", (await ask.val("[name=relocate]")) === "" && q?.kind === "choice" && q.options.join() === "Yes,No", ask.fill.asks);
  ok("and it isn't ready", codes(ask.v).includes("required"), ask.v.blockers);
  const docx = use(await apply(at("rlogical", "/rlogical"), [RELOCATE("Yes")], { resume: DOCX }));
  ok("a .docx the form doesn't take: not ready, and it says why", codes(docx.v).includes("resume_refused") && /\.pdf, \.doc/.test(docx.v.blockers[0].detail), docx.v.blockers);
  const alt = use(await apply(at("rlogical", "/rlogical"), [RELOCATE("Yes")], { resume: DOCX, resumeAlt: { ...PDF, name: "asha-upload.pdf" } }));
  ok("with the candidate's own PDF at hand, that one is attached", alt.fill.usedAlt && alt.fill.resumeName === "asha-upload.pdf" && !codes(alt.v).includes("resume_refused"), { v: alt.v.blockers, used: alt.fill.resumeName });
  await yes.frame.locator("[name='captcha-170']").fill("X7KD");
  const o = await pressSubmit(yes.p, yes.frame, 6000);
  ok("the text above the form is no proof, the new message is", o.status === "verified" && /has been sent|your message/.test(o.evidence.text), o);
});

const POSITION = [{ key: "c_pos", label: "Position", value: "Software Engineer (0-3 Years)" }];
await test("Seaflux: Submit comes alive after the robot check", async (ok, use) => {
  const s = use(await apply(at("seaflux", "/seaflux"), POSITION));
  ok("the position is chosen in the page's own picker", (await s.val("#pos")) === "Software Engineer (0-3 Years)" && s.fill.filled.some((f) => f.label === "Position" && f.how === "saved"), s.fill.filled);
  ok("the check is seen", s.captcha === "captcha", s.captcha);
  ok("Submit is found though it's off, and only the check is left", s.v.ready && s.v.submit.disabled && s.v.checks.submitEnabled === false, s.v);
  ok("without the check it is not ready", codes(await s.ready("none")).includes("submit_disabled"));
  ok("nobody passed the check for the candidate", !(await s.frame.evaluate(captchaPassed)));
  await s.p.locator("#robot").click(); // the candidate, in the live view
  ok("the pass is seen", await s.frame.evaluate(captchaPassed));
  const again = await readyAfterCheck(s.p, s.frame, s.fill, { resumeName: PDF.name, ms: 4000 });
  ok("waits until Submit is on, then it's ready", again.ready && !again.submit.disabled, again.blockers);
  const o = await pressSubmit(s.p, s.frame, 6000);
  ok("sent, with the site's reference number", o.status === "verified" && o.evidence.reference === "SFX-20931", o);

  const reset = use(await apply(at("seaflux", "/seaflux?reset"), POSITION));
  await reset.p.locator("#robot").click();
  const r = await readyAfterCheck(reset.p, reset.frame, reset.fill, { resumeName: PDF.name, ms: 2500 });
  ok("a page that cleared a field is noticed", !r.ready && codes(r)[0] === "page_changed" && /Full Name/.test(r.blockers[0].detail), r.blockers);
  const stuck = use(await apply(at("seaflux", "/seaflux?stuck"), POSITION));
  await stuck.p.locator("#robot").click();
  const k = await readyAfterCheck(stuck.p, stuck.frame, stuck.fill, { resumeName: PDF.name, ms: 1500 });
  ok("a Submit that stays off is never pressed", !k.ready && codes(k).includes("submit_disabled"), k.blockers);
  const unsaid = use(await apply(at("seaflux", "/seaflux"), [{ key: "job_title", label: "Job title", value: "Software Engineer (MERN Stack)" }]));
  const pos = unsaid.fill.asks.find((a) => a.label === "Position");
  ok("a job title that fits no option isn't guessed: the candidate gets the picker's options", pos?.kind === "choice" && pos.options.length === 5 && pos.options.includes("Senior Software Engineer (3-6 Years)") && (await unsaid.val("#pos")) === "" && !unsaid.v.ready, unsaid.fill.asks);
  ok("and the picker is closed again", (await unsaid.p.locator("[role=dialog]").count()) === 0);
  const exact = use(await apply(at("seaflux", "/seaflux"), [{ key: "job_title", label: "Job title", value: "Quality Assurance" }]));
  ok("the job's own title is picked when it's on the list", (await exact.val("#pos")) === "Quality Assurance" && exact.v.ready, exact.v.blockers);
  const nolist = use(await apply(at("seaflux", "/seaflux?nolist"), POSITION));
  ok("a picker that opens nothing is reported", nolist.fill.asks.some((a) => a.label === "Position" && a.kind === "manual") && !nolist.v.ready, nolist.fill.asks);
  const silent = use(await apply(at("seaflux", "/seaflux?silent"), POSITION));
  await silent.p.locator("#robot").click();
  await readyAfterCheck(silent.p, silent.frame, silent.fill, { resumeName: PDF.name, ms: 4000 });
  const before = sent.length;
  const u = await pressSubmit(silent.p, silent.frame, 2500);
  ok("a click the page says nothing about stays unverified", u.status === "unverified" && sent.length === before + 1, u);
});

await test("Apexon (WPForms): lists drawn by Choices.js", async (ok, use) => {
  const ask = use(await apply(at("apexon", "/apexon")));
  const q = ask.fill.asks.find((a) => a.label.startsWith("Current Location"));
  ok("a city that isn't on the list is asked, with the widget's options", q?.kind === "choice" && q.options.join() === "India,United Kingdom,United States" && !ask.v.ready, ask.fill.asks);
  const s = use(await apply(at("apexon", "/apexon"), [{ key: "c_loc", label: q?.label ?? "", value: "India" }]));
  ok("the answer is picked in the widget", (await s.val("#f50")) === "India" && s.v.ready, { asks: s.fill.asks, v: s.v.blockers });
  await tally("custom", s, { "#n": "Asha Patel", "#e": "asha@example.com", "#f50": "India" });
  upload("custom", (await s.frame.locator("#cv").evaluate((el) => el.files[0]?.name)) === PDF.name);
  const before = sent.length;
  const o = await pressSubmit(s.p, s.frame, 6000);
  ok("and it's what the employer gets", o.status === "verified" && sent.length === before + 1 && /name="f50"\r\n\r\nIndia/.test(sent.at(-1).body), o);
});

await test("Civica (Workable): lists, drawn radios, consent as a radio", async (ok, use) => {
  const ask = use(await apply(at("civica", "/civica")));
  const job = ask.fill.asks.find((a) => /Role Preference/.test(a.label));
  ok("the list is reported with its real options", job?.kind === "choice" && job.options.length === 4 && job.options.includes("Business Analysis, UX & UR"), job);
  const works = ask.fill.asks.find((a) => /currently work at Civica/.test(a.label));
  ok("the radio question too, without icon text", works?.options?.[0].startsWith("Yes (if yes") && works.options[1] === "No", works);
  ok("the right to work in the UK isn't answered from India's", ask.fill.asks.some((a) => /work in the UK/.test(a.label)) && !key(ask.fill, "work_authorization"));
  ok("the consent radio is asked as a consent", ask.fill.asks.some((a) => a.kind === "consent" && /privacy notice/.test(a.label)), ask.fill.asks);
  ok("not ready", !ask.v.ready);
  const s = use(await apply(at("civica", "/civica"), [CONSENT, own("Do you currently work at Civica?", "No"), own("Role Preference - Civica Job Family", "Software Development"), own("Do you currently have the right to work in the UK?", "I require Visa sponsorship")]));
  ok("saved answers fill the lists", (await s.val("#i_15702")) === "Software Development" && (await s.val("#i_9")) === "I require Visa sponsorship");
  ok("and the radios", await s.frame.evaluate(() => document.querySelector("[name=CA_37602][value='2']").checked && document.querySelector("[name=gdpr][value=y]").checked));
  ok("ready", s.v.ready && /file box/.test(s.v.resume), s.v.blockers);
  await tally("workable", s, { "input[name=firstname]": "Asha", "input[name=lastname]": "Patel", "input[name=email]": "asha@example.com", "#i_15702": "Software Development", "#i_9": "I require Visa sponsorship" });
  upload("workable", (await s.frame.locator("#resume_in").evaluate((el) => el.files[0]?.name)) === PDF.name);
  const wrong = use(await apply(at("civica", "/civica"), [CONSENT, own("Role Preference - Civica Job Family", "Astronaut")]));
  ok("an answer that isn't an option is never forced: asked again", (await wrong.val("#i_15702")) === "" && wrong.fill.asks.some((a) => /Role Preference/.test(a.label)));
});

await test("Dates, lists of boxes, facts and follow-up questions", async (ok, use) => {
  const none = use(await apply(at("q", "/questions")));
  const kind = (l) => none.fill.asks.find((a) => a.label.startsWith(l))?.kind;
  ok("each question is reported with its kind", kind("Date of birth") === "date" && kind("When did you join") === "month" && kind("Last working") === "date" && kind("Graduation") === "date" && kind("Which shifts") === "multi" && kind("I have worked") === "fact" && kind("I agree") === "consent", none.fill.asks);
  ok("the list comes with its options", none.fill.asks.find((a) => a.kind === "multi").options.join("|") === "Morning|Evening, late|Night");
  ok("no date, fact or sign-up was made up", (await none.val("#dob")) === "" && !(await none.on("#fact")) && !(await none.on("#news")));
  ok("a date is never offered to AI to write", !none.fill.openLeft.some((l) => /date|join/i.test(l)), none.fill.openLeft);

  const s = use(await apply(at("q", "/questions"), [CONSENT, own("Date of birth", "2000-01-31"), own("When did you join your current company?", "Jan 2023"), own("Last working date", "15/02/2027"), own("Graduation date", "2021-12-05"), own("Which shifts can you work?", "Morning; Evening, late"), own("I have worked on a payments product before", "Yes"), own("Do you own a vehicle?", "Yes"), own("Driving licence type", "LMV")]));
  ok("an HTML date", (await s.val("#dob")) === "2000-01-31", await s.val("#dob"));
  ok("a month and year", (await s.val("#joined")) === "2023-01", await s.val("#joined"));
  ok("a US-style text date, from a day-first answer", (await s.val("#left")) === "02/15/2027", await s.val("#left"));
  ok("a read-only calendar box, with the month's name", (await s.val("#grad")) === "05 Dec 2021", await s.val("#grad"));
  ok("exactly the chosen boxes", (await s.on("[name=shift][value='1']")) && (await s.on("[name=shift][value='2']")) && !(await s.on("[name=shift][value='3']")));
  ok("the fact, on the candidate's own Yes; never the sign-up", (await s.on("#fact")) && !(await s.on("#news")));
  ok("the question that appeared is answered too", (await s.val("#lic")) === "LMV");
  ok("ready", s.v.ready, s.v.blockers);
  const bad = use(await apply(at("q", "/questions"), [own("Date of birth", "2015-01-31"), own("Last working date", "sometime soon"), own("Which shifts can you work?", "Morning; Weekend")]));
  ok("a date outside the form's range isn't forced in", (await bad.val("#dob")) === "" && bad.fill.asks.some((a) => a.label === "Date of birth"));
  ok("nor words as a date, nor a list with an unknown choice", (await bad.val("#left")) === "" && !(await bad.on("[name=shift][value='1']")));
});

await test("A form drawn late, a question that appears, a multi-select (ATS audit)", async (ok, use) => {
  // The candidate is willing to relocate but never said where to.
  const s = use(await apply(at("late", "/late-form"), [RELOCATE("Yes")]));
  ok("the form drawn 1.5 s late is found and filled", (await s.val("#em")) === "asha@example.com" && (await s.val("#fn")) === "Asha" && (await s.val("#ln")) === "Patel", [await s.val("#fn"), await s.val("#em")]);
  ok("relocation answered from the profile", (await s.val("#reloc")) === "Yes");
  ok("the city it asks next isn't made up", (await s.frame.locator("#city").count()) === 1 && (await s.val("#city")) === "");
  const picked = await s.frame.locator("#sk").evaluate((el) => [...el.selectedOptions].map((o) => o.value));
  ok("the multi-select holds only the candidate's own skills", picked.every((v) => ["JavaScript", "React", "Node.js"].includes(v)), picked);
  ok("not ready: a required answer is missing, and it says which", !s.v.ready && codes(s.v).includes("required") && JSON.stringify(s.v.blockers).includes("Which city"), s.v.blockers);
  const all = use(await apply(at("late", "/late-form"), [RELOCATE("Yes"), own("Which city would you move to?", "Pune")]));
  ok("given the answer, it's typed", (await all.val("#city")) === "Pune");
  const left = await all.frame.locator("#sk").evaluate((el) => el.selectedOptions.length);
  ok(left ? "ready once every required answer is in" : "the empty multi-select is reported, not skipped", left ? all.v.ready : !all.v.ready && codes(all.v).includes("required"), [left, all.v.blockers]);
});

await test("JazzHR (live markup): Submit is a link inside the form", async (ok, use) => {
  const s = use(await apply(at("jazz", "/jazzhr")));
  ok("the contact details are filled", (await s.val("#resumator-email-value")) === "asha@example.com" && (await s.val("#resumator-firstname-value")) === "Asha");
  ok("its Submit link is the form's Submit, not the page's Apply link", s.v.submit?.text === "Submit Application", s.v.submit);
  ok("ready, and nothing was sent", s.v.ready && !sent.some((x) => x.host.startsWith("jazz")), s.v.blockers);
});

await test("Two forms on a page (Albiorix)", async (ok, use) => {
  const s = use(await apply(at("albiorix", "/two-forms")));
  ok("the application is filled, resume included", (await s.val("#submit-resume [name=your-email]")) === "asha@example.com" && s.v.resume === "in the form's file box", s.v.resume);
  ok("the contact form is left alone", (await s.val("#contact [name=your-email]")) === "" && !(await s.on("#contact [type=checkbox]")));
  ok("Submit is the application's own", (await s.frame.evaluate(() => document.querySelector("[data-matrix-submit]").closest("form").id)) === "submit-resume" && s.v.ready, s.v.blockers);
});

/* Google's pages are played by the fixture; nothing leaves the container. */
async function jobPage(path) {
  const ctx = await guardedContext(browser, async () => true);
  const google = `https://accounts.google.com/v3/signin/identifier?continue=${encodeURIComponent("https://docs.google.com/forms/d/e/1/viewform")}&service=wise`;
  await ctx.route(/forms\.gle|docs\.google\.com/, (r) => r.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(google)})</script>` }));
  await ctx.route(/accounts\.google\.com/, (r) => r.fulfill({ contentType: "text/html", body: page("auth-google.html") }));
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  await open(p, at("jobs", path));
  return { ctx, p };
}
await test("Zignuts: Apply leads to a Google sign-in", async (ok, use) => {
  const { ctx, p } = use(await jobPage("/zignuts-job"));
  const emails = await emailRoutes(p, await applyEmail(p));
  const opened = await clickApply(ctx, p);
  const f = await formFrame(opened);
  const wall = await findWall(opened, f.frame, f.fields);
  ok("seen as a sign-in page, not a form", wall?.code === "auth_required" && wall.provider === "Google", wall);
  ok("the page's careers mailbox is the fallback; sales@ never is", emails.length === 1 && emails[0].email === "talent@zignuts.com" && /Career Inquiries/i.test(emails[0].context), emails);
});
await test("Sufalam: Apply writes an email", async (ok, use) => {
  const { p } = use(await jobPage("/sufalam-job"));
  const via = await applyEmail(p);
  const emails = await emailRoutes(p, via);
  ok("the address comes from the Apply link itself", via === "career@sufalamtech.com" && emails[0].source === "apply_link", emails);
  ok("info@ is never offered", !emails.some((e) => /^info@/.test(e.email)), emails);
  ok("also when Gmail sent us to its sign-in page first", emailFromUrl(`https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent("https://mail.google.com/mail/u/0/?view=cm&to=career@sufalamtech.com&su=Hi")}`) === "career@sufalamtech.com");
});

await test("Breezy HR: “Apply To Position” opens the form", async (ok, use) => {
  ok("Apply wordings", ["Apply To Position", "Apply for position", "Apply to this role", "Apply now", "Apply"].every((w) => APPLY.test(w)) && !["Apply filters", "Applying tips"].some((w) => APPLY.test(w)));
  const { ctx, p } = use(await jobPage("/breezy-job"));
  const before = await formFrame(p);
  const opened = await clickApply(ctx, p);
  const after = await formFrame(opened);
  ok("the button was found and the form appeared", before.fields < 2 && !!opened && after.fields >= 3, [before.fields, after.fields]);
});
await test("Breezy HR (live markup): each answer in its own box, the honeypot untouched", async (ok, use) => {
  const r = use(await apply(at("jobs", "/breezy")));
  ok("full name in Full Name", (await r.val("[name=cName]")) === "Asha Patel", await r.val("[name=cName]"));
  ok("email in Email Address", (await r.val("[name=cEmail]")) === "asha@example.com", await r.val("[name=cEmail]"));
  ok("phone in Phone Number, never the email", (await r.val("[name=cPhoneNumber]")) === "9876543210", await r.val("[name=cPhoneNumber]"));
  ok("the hidden trap field stays empty", (await r.val("[name=hp_7f2b]")) === "");
  ok("no error message read as a label", !r.fill.filled.some((f) => /is required/i.test(f.label)), r.fill.filled.map((f) => f.label));
  ok("SMS consent isn't ticked for the candidate", !(await r.on("[name=smsConsent]")));
});
await test("A hidden validation message is never a field's label", async (ok, use) => {
  const r = use(await apply(at("jobs", "/errors-before-field")));
  ok("name, email and phone each in their own box", (await r.val("[name=a]")) === "Asha Patel" && (await r.val("[name=b]")) === "asha@example.com" && (await r.val("[name=c]")) === "9876543210", [await r.val("[name=a]"), await r.val("[name=b]"), await r.val("[name=c]")]);
});
await test("An anti-bot page is said to be one, never bypassed", async (ok, use) => {
  const { p } = use(await jobPage("/bot-block"));
  const block = await findBlock(p);
  ok("seen as a block, with the site's words", /access is temporarily restricted/i.test(block ?? ""), block);
  ok("a stop state the candidate takes over", stopState("bot_blocked") === "CANDIDATE_ASSISTED");
  const r = await checkForm(browser, { url: at("jobs", "/bot-block") }, [], async (u) => /\.test/.test(u));
  ok("the nightly check reports it as blocked, not as no form", r.status === "blocked" && r.codes?.[0] === "bot_blocked", r);
  const { p: framed } = use(await jobPage("/bot-block-frame"));
  await framed.waitForTimeout(300);
  ok("also when the block is drawn in an iframe", /access is temporarily restricted/i.test((await findBlock(framed)) ?? ""));
  // DataDome's page when its challenge doesn't draw (live, SmartRecruiters, 23 Dec)
  const { p: nojs } = use(await jobPage("/bot-block-nojs"));
  ok("DataDome's \"enable JS\" page is a block too", /enable js and disable any ad blocker/i.test((await findBlock(nojs)) ?? ""), await findBlock(nojs));
  const r2 = await checkForm(browser, { url: at("jobs", "/bot-block-nojs") }, [], async (u) => /\.test/.test(u));
  ok("…reported as blocked, not as no form", r2.status === "blocked" && r2.codes?.[0] === "bot_blocked", r2);
  const { p: form } = use(await jobPage("/breezy-job"));
  ok("a page with a form isn't a block", (await findBlock(form)) === null);
});
await test("A French Apply button opens the form (SmartRecruiters “Postuler”)", async (ok, use) => {
  ok("Apply words in French, German, Spanish and Dutch", ["Postuler", " Je postule ", "Postuler maintenant", "Jetzt bewerben", "Solicitar", "Solliciteer nu", "Apply now"].every((t) => APPLY.test(t)));
  ok("but only a button's whole text", ["Filtrer les offres", "Apply filters", "Postuler plus tard", "Recommander un ami", "Bewerbungstipps"].every((t) => !APPLY.test(t)));
  const { ctx, p } = use(await jobPage("/smartrecruiters-fr"));
  const opened = await clickApply(ctx, p);
  const f = opened ? await formFrame(opened) : { fields: 0 };
  ok("“Postuler” is found and the form opens", opened && f.ready && f.fields >= 4, { url: opened?.url(), fields: f.fields });
  const r = await checkForm(browser, { url: at("jobs", "/smartrecruiters-fr") }, PROFILE, async (u) => /\.test/.test(u));
  ok("the nightly check reaches the form, not “no form”", !r.codes?.includes("no_form") && r.fields >= 4, r);
});
await test("A consent step before the form is the candidate's, never answered for them (Jobvite)", async (ok, use) => {
  const { p } = use(await jobPage("/jobvite-gate"));
  const gate = await findGate(p, p.mainFrame());
  ok("seen as a consent step: country, consent box and Continue", gate?.button === "Continue" && gate.country && gate.consent, gate);
  ok("the employer's own sentence is quoted", /Privacy Notice/.test(gate?.text ?? ""), gate);
  ok("a stop the candidate takes over", stopState("consent_gate") === "CANDIDATE_ASSISTED");
  // even with the candidate's standing consent to application terms
  const r = await checkForm(browser, { url: at("jobs", "/jobvite-gate") }, [...PROFILE, CONSENT], async (u) => /\.test/.test(u));
  ok("the nightly check says so, not “no form”", r.status === "blocked" && r.codes?.[0] === "consent_gate" && /data-privacy notice/.test(r.problem ?? ""), r);
  const { p: real } = use(await jobPage("/greenhouse"));
  ok("a real form isn't a consent step", (await findGate(real, (await formFrame(real)).frame)) === null);
  const { p: fr } = use(await jobPage("/smartrecruiters-fr"));
  ok("nor is a job page", (await findGate(fr, fr.mainFrame())) === null);
});
await test("Jobvite's live “Data Consent” step, whose Continue comes only after a choice, is still the candidate's", async (ok, use) => {
  const before = sent.length;
  const { p } = use(await jobPage("/jobvite-data-consent"));
  const gate = await findGate(p, p.mainFrame());
  ok("seen as a consent step: a residence choice under a consent heading, with only Back", gate !== null && gate.country && gate.button === null, gate);
  ok("the step's own heading is quoted, not the page's run of text", gate?.text === "Data Consent", gate);
  const r = await checkForm(browser, { url: at("jobs", "/jobvite-data-consent") }, [...PROFILE, CONSENT], async (u) => /\.test/.test(u));
  ok("the nightly check says consent step, not “no form”", r.status === "blocked" && r.codes?.[0] === "consent_gate" && /choose your country/.test(r.problem ?? ""), r);
  ok("the choice was left as the employer showed it", (await p.$eval("#jv-country-select", (s) => s.value)) === "");
  ok("nothing was sent to the employer", sent.length === before);
});
await test("An Apply button under a banner that never moves still opens the form", async (ok, use) => {
  const { ctx, p } = use(await jobPage("/apply-under-banner"));
  const opened = await clickApply(ctx, p);
  const f = opened ? await formFrame(opened) : { fields: 0 };
  ok("the form opened (the button's own click, after the clean click timed out)", opened && f.fields >= 4, { url: opened?.url(), fields: f.fields });
  ok("nothing was sent to the employer", !sent.some((s) => s.host.startsWith("jobs")));
});

await test("Employer questions are named by the question, not by their first option (Recruitee)", async (ok, use) => {
  const s = use(await apply(at("jobs", "/recruitee-questions")));
  const req = s.v.blockers.find((b) => b.code === "required");
  const items = req?.items ?? [];
  ok("not ready: the employer's questions are the candidate's", !s.v.ready && !!req, s.v.blockers);
  ok("each named by its question", items.includes("Are you a US citizen?") && items.some((i) => /highest level clearance/.test(i)) && items.includes("Which office locations can you work from?"), items);
  ok("no option given as a question, nor the form-wide legend", !items.some((i) => /^(Yes|No|None|Secret|Alexandria|Chantilly)\b|Your application/.test(i)), items);
  // the page's own reading (used when the filler reports nothing missing, and by the nightly check and probe)
  const page = (await s.frame.evaluate(formState, "")).required;
  ok("the page's reading names the questions too", page.includes("Are you a US citizen?") && page.includes("Which office locations can you work from?") && !page.some((i) => /^(Yes|No|None|Secret|Alexandria|Chantilly)\b|Your application/.test(i)), page);
  ok("the name and email were filled", (await s.val("#input-name")) === "Asha Patel" && (await s.val("#input-email")) === "asha@example.com");
  ok("no answer was chosen for the candidate", !(await s.on("#q1-yes")) && !(await s.on("#q1-no")) && !(await s.on("#q2-none")) && !(await s.on("#q3-a")));
});
await test("An Apply button that listens late still opens the form; one that works is clicked once", async (ok, use) => {
  const before = sent.length;
  const { ctx, p } = use(await jobPage("/apply-late"));
  const opened = await clickApply(ctx, p);
  const f = opened ? await formFrame(opened) : { fields: 0, ready: false };
  ok("the form opened, after a second click because the first did nothing", f.ready && /Apply \(1\)/.test(await p.title()), { fields: f.fields, title: await p.title() });
  const { ctx: c2, p: now } = use(await jobPage("/apply-late?now"));
  const t0 = Date.now();
  const once = await clickApply(c2, now);
  const g = once ? await formFrame(once) : { fields: 0, ready: false };
  ok("a button that works is clicked once, and its form stays open", g.ready && /Apply \(1\)/.test(await now.title()), { fields: g.fields, title: await now.title() });
  ok("without the second try's wait", Date.now() - t0 < 9000, `${Date.now() - t0} ms`);
  ok("nothing was sent to the employer", sent.length === before);
});

await test("A job page whose script was lost on the way is reloaded once, and its Apply works (FX-32)", async (ok, use) => {
  const before = sent.length;
  dropScripts = 1;
  scriptAsks = 0;
  const { ctx, p } = use(await jobPage("/assets-lost"));
  ok("the page was loaded again after its script failed", scriptAsks === 2, scriptAsks);
  const opened = await clickApply(ctx, p);
  const f = opened ? await formFrame(opened) : { fields: 0, ready: false };
  ok("Apply opens the form (it was 'no form' live)", f.ready, f.fields);
  scriptAsks = 0;
  use(await jobPage("/assets-lost"));
  ok("a page that loaded whole isn't loaded again", scriptAsks === 1, scriptAsks);
  dropScripts = 5;
  scriptAsks = 0;
  const t0 = Date.now();
  use(await jobPage("/assets-lost"));
  dropScripts = 0;
  ok("a script that never arrives: one reload only, then on", scriptAsks === 2 && Date.now() - t0 < 20_000, { asks: scriptAsks, ms: Date.now() - t0 });
  ok("nothing was sent to the employer", sent.length === before);
});

/* ----------------------------------------------------- ATS adapters */
/** Opens a vendor mock, picks its adapter, fills every step the adapter allows. */
async function applyAts(url, extra = [], { profile = PROFILE, multiStep } = {}) {
  const ctx = await guardedContext(browser, async (u) => /^(https?:\/\/[^/]*\.test(:|\/|$)|data:|blob:|about:)/.test(u));
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  await open(p, url);
  let { frame, fields } = await formFrame(p);
  const found = await detectAdapter(p, frame, url);
  const all = [...profile, ...extra];
  const done = await fillSteps(p, frame, { fields: all, resume: PDF }, { multiStep: multiStep ?? found.adapter.multiStep, values: all.map((f) => f.value) });
  frame = done.frame;
  const captcha = await captchaIn(p, frame);
  const v = await checkReady(p, frame, done.fill, { resumeName: PDF.name, captcha: captcha ? "pending" : "none" });
  return { ctx, p, frame, fields, found, fill: done.fill, steps: done.steps, stop: done.stop, v, val: (sel) => frame.locator(sel).first().inputValue() };
}

await test("Adapters: picked by address, by embed, else the employer's own form", async (ok) => {
  const by = (url) => pickAdapter({ applyUrl: url }).adapter.id;
  ok("Keka", by("https://acme.keka.com/careers/jobdetails/1") === "keka" && by("https://x.kekahire.com/j/1") === "keka");
  ok("Workable", by("https://apply.workable.com/acme/j/ABC/apply/") === "workable");
  ok("Lever", by("https://jobs.lever.co/acme/0c8ad6a4-6c4e-4b3e-9b1c-2a0f5f0e1d11/apply") === "lever");
  ok("Greenhouse (old and new boards)", by("https://boards.greenhouse.io/acme/jobs/1") === "greenhouse" && by("https://job-boards.greenhouse.io/acme/jobs/1") === "greenhouse");
  ok("Ashby", by("https://jobs.ashbyhq.com/acme/0c8ad6a4-6c4e-4b3e-9b1c-2a0f5f0e1d11/application") === "ashby");
  ok("SmartRecruiters", by("https://jobs.smartrecruiters.com/Acme/123-frontend") === "smartrecruiters");
  ok("Workday and iCIMS", by("https://acme.wd3.myworkdayjobs.com/en-US/careers/job/x") === "workday" && by("https://careers-acme.icims.com/jobs/1/job") === "icims");
  ok("a look-alike domain is not the vendor", by("https://notlever.co/x") === "custom" && by("https://evil.test/jobs.lever.co/acme") === "custom");
  ok("the frame the form is in wins over the page", pickAdapter({ pageUrl: "https://careers.acme.com/job/1", frameUrl: "https://boards.greenhouse.io/embed/job_app?for=acme" }).by === "frame");
  ok("an embed is recognised by what the page loads", pickAdapter({ pageUrl: "https://careers.acme.com/job/1", signs: [{ text: 'id="grnhse_app"' }] }).adapter.id === "greenhouse");
  ok("an employer's own form is the custom adapter", pickAdapter({ pageUrl: "https://careers.acme.com/apply" }).adapter === CUSTOM);
  const cards = [...ADAPTERS, CUSTOM].map(capabilityReport);
  const KEYS = ["detection", "navigation", "login", "extraction", "classification", "mapping", "required", "choices", "upload", "multiStep", "validation", "submitPrep", "verification"];
  ok("every adapter states all 13 capabilities and its limitations", cards.every((c) => KEYS.every((k) => ["yes", "partial", "no", "candidate"].includes(c.capabilities[k])) && c.limitations.length > 0), cards.map((c) => c.id));
  ok("no adapter claims to verify submissions on its own besides Keka", cards.filter((c) => c.capabilities.verification === "yes").map((c) => c.id).join() === "keka");
  ok("login-heavy systems are candidate-assisted", cards.filter((c) => c.mode === "assisted").map((c) => c.id).sort().join() === "icims,workday");
});

await test("Adapters: the forms trimmed from live pages are recognised", async (ok) => {
  const ctx = await guardedContext(browser, async (u) => /^(https?:\/\/[^/]*\.test(:|\/|$)|data:|blob:|about:)/.test(u));
  try {
    const on = async (url) => {
      const p = await ctx.newPage();
      await open(p, url);
      const { frame } = await formFrame(p);
      return (await detectAdapter(p, frame, url)).adapter.id;
    };
    ok("a Keka tenant's form is Keka", (await on(at("ecosmob.keka", "/careers/applyjob/1"))) === "keka");
    ok("Civica's form is Workable", (await on(at("civica", "/civica"))) === "workable");
    ok("a WPForms page is the employer's own form", (await on(at("apexon", "/apexon"))) === "custom");
    ok("a Contact Form 7 page too", (await on(at("rlogical", "/rlogical"))) === "custom");
  } finally {
    await ctx.close();
  }
});

await test("The application state machine", async (ok) => {
  const p = new Pipeline({ start: "MATCHED" });
  for (const s of ["FORM_REACHED", "FORM_UNDERSTOOD", "FILLING", "FILLING", "FILLED", "VALIDATED", "APPROVAL_REQUIRED", "APPROVED"]) p.to(s);
  ok("the fill path ends at the candidate's approval", p.state === "APPROVED" && p.trace().length === 9);
  const throws = (f) => {
    try {
      f();
      return false;
    } catch {
      return true;
    }
  };
  ok("Submit is never reached without approval", throws(() => new Pipeline({ start: "MATCHED" }).to("FORM_REACHED").to("FORM_UNDERSTOOD").to("FILLING").to("FILLED").to("VALIDATED").to("SUBMITTING")));
  const s = new Pipeline({ start: "APPROVED", approved: true });
  s.to("FORM_REACHED").to("FORM_UNDERSTOOD").to("FILLING").to("FILLED").to("VALIDATED").to("CAPTCHA_REQUIRED").to("SUBMITTING").to("SUBMITTED_UNCONFIRMED");
  ok("after approval: the robot check, Submit, then unconfirmed until evidence", s.state === "SUBMITTED_UNCONFIRMED" && canMove("SUBMITTED_UNCONFIRMED", "SUBMITTED_CONFIRMED"));
  ok("a filled form can't skip the readiness check", !canMove("FILLED", "APPROVAL_REQUIRED") && !canMove("FILLING", "VALIDATED"));
  ok("a confirmed application is final", !(STATES.some((x) => canMove("SUBMITTED_CONFIRMED", x))));
  ok("stops map to their states", stopState("auth_required") === "LOGIN_REQUIRED" && stopState("captcha_timeout") === "CAPTCHA_REQUIRED" && stopState("consent") === "ANSWER_REQUIRED" && stopState("upload_failed") === "UPLOAD_FAILED" && stopState("invalid_fields") === "VALIDATION_FAILED" && stopState("step_saves_data") === "CANDIDATE_ASSISTED" && stopState("no_form") === "FORM_NOT_FOUND");
});

const HEAR = own("How did you hear about this job?", "LinkedIn");
await test("Greenhouse (mock): fill, check, submit, confirmation page", async (ok, use) => {
  const s = use(await applyAts(at("boards.greenhouse", "/greenhouse"), [HEAR]));
  ok("seen as Greenhouse by its page", s.found.adapter.id === "greenhouse", s.found);
  ok("ready", s.v.ready, s.v.blockers);
  await tally("greenhouse", s, { "#first_name": "Asha", "#last_name": "Patel", "#email": "asha@example.com", "#phone": "9876543210", "#job_application_location": "Ahmedabad", "#q_linkedin": "https://linkedin.com/in/asha", "#q_notice": "30 days" });
  ok("the list question takes the candidate's saved answer", (await s.val("#q_hear")) === "1");
  ok("the gender list takes the candidate's own saved answer", (await s.val("#gender")) === "2", await s.val("#gender"));
  ok("an emergency contact's phone is never the candidate's", (await s.val("#emergency_phone")) === "");
  const resume = await s.frame.locator("#resume").evaluate((el) => el.files[0]?.name);
  upload("greenhouse", resume === PDF.name && /attached|held|named|accepted|file box/.test(s.v.resume));
  ok("the resume is on the form", resume === PDF.name, s.v.resume);
  const before = sent.length;
  const o = await pressSubmit(s.p, s.frame, 6000);
  ok("the confirmation page is the proof", o.status === "verified" && /\/confirmation$/.test(o.evidence.url ?? ""), o);
  ok("one application arrived", sent.length === before + 1);
});
await test("Greenhouse (mock): a missing required answer stops it", async (ok, use) => {
  const noPhone = PROFILE.filter((f) => f.key !== "phone");
  const s = use(await applyAts(at("boards.greenhouse", "/greenhouse"), [HEAR], { profile: noPhone }));
  ok("not ready: the phone is asked for, by its label", !s.v.ready && codes(s.v).includes("required") && s.fill.requiredLeft.includes("Phone"), s.v.blockers);
  ok("and that is ANSWER_REQUIRED", stopState(codes(s.v)[0]) === "ANSWER_REQUIRED");
});

const WHY = own("Why are you interested in Acme?", "I build accessible React interfaces and Acme's product is used by teams I've worked with.");
await test("Lever (mock): links, custom cards, /thanks", async (ok, use) => {
  const s = use(await applyAts(at("jobs.lever", "/lever"), [WHY]));
  ok("seen as Lever by its form", s.found.adapter.id === "lever", s.found);
  ok("ready", s.v.ready, s.v.blockers);
  await tally("lever", s, { "input[name=name]": "Asha Patel", "input[name=email]": "asha@example.com", "input[name=phone]": "9876543210", "input[name=location]": "Ahmedabad", "input[name=org]": "Acme Labs", "input[name='urls[LinkedIn]']": "https://linkedin.com/in/asha", "input[name='urls[Portfolio]']": "https://asha.example.com" });
  ok("the custom question gets the candidate's own answer", (await s.val("textarea")) === WHY.value);
  const resume = await s.frame.locator("#resume-upload-input").evaluate((el) => el.files[0]?.name);
  upload("lever", resume === PDF.name);
  const before = sent.length;
  const o = await pressSubmit(s.p, s.frame, 6000);
  ok("/thanks is the proof", o.status === "verified" && /thanks/.test(o.evidence.url ?? ""), o);
  ok("one application arrived", sent.length === before + 1);
});
await test("Lever (mock): without an answer to its question, nothing is invented", async (ok, use) => {
  const s = use(await applyAts(at("jobs.lever", "/lever")));
  ok("the question is left empty and asked", (await s.val("textarea")) === "" && !s.v.ready && codes(s.v).includes("required"), s.v.blockers);
});

await test("Ashby (mock): a drawn list, the thank-you in place", async (ok, use) => {
  const s = use(await applyAts(at("jobs.ashbyhq", "/ashby")));
  ok("seen as Ashby", s.found.adapter.id === "ashby", s.found);
  await tally("ashby", s, { "#_systemfield_name": "Asha Patel", "#_systemfield_email": "asha@example.com", "#phone": "9876543210", "#li": "https://linkedin.com/in/asha", "#exp": "2-4" });
  const resume = await s.frame.locator("#_systemfield_resume").evaluate((el) => el.files[0]?.name);
  upload("ashby", resume === PDF.name);
  ok("ready", s.v.ready, { blockers: s.v.blockers, left: s.fill.left });
  if (!s.v.ready) return;
  const before = sent.length;
  const o = await pressSubmit(s.p, s.frame, 6000);
  ok("the page's own thank-you is the proof", o.status === "verified", o);
  ok("one application arrived", sent.length === before + 1);
});

await test("SmartRecruiters-style (mock): web components and two steps", async (ok, use) => {
  const before = sent.length;
  const s = use(await applyAts(at("jobs.smartrecruiters", "/smartrecruiters")));
  ok("seen as SmartRecruiters by its components", s.found.adapter.id === "smartrecruiters", s.found);
  ok("fields inside shadow roots are found", s.fields >= 4, s.fields);
  ok("Next was pressed once, and nothing was sent by it", s.steps === 2 && !s.stop && stepPosts === 0, { steps: s.steps, stop: s.stop });
  const inShadow = (name) => s.frame.locator(`spl-input[name=${name}], spl-select[name=${name}]`).evaluate((c) => c.value);
  const a = (accuracy["smartrecruiters"] ??= { right: 0, known: 0, uploads: 0, uploadsAsked: 0, steps: [] });
  for (const [name, want] of Object.entries({ firstName: "Asha", lastName: "Patel", email: "asha@example.com", phoneNumber: "9876543210", city: "Ahmedabad", notice: "30 days", linkedin: "https://linkedin.com/in/asha" })) {
    a.known++;
    const got = await inShadow(name).catch(() => null);
    if (got === want) a.right++;
    else console.log(`  (field ${name}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)})`);
  }
  a.steps.push(s.steps === 2 && s.v.ready);
  const resume = await s.frame.locator("spl-file input").evaluate((el) => el.files[0]?.name).catch(() => null);
  upload("smartrecruiters", resume === PDF.name);
  ok("the resume is in the step-2 box", resume === PDF.name, resume);
  ok("ready on the last step, and Submit (in a shadow root) is found", s.v.ready && s.v.submit?.text === "Submit", s.v.blockers);
  if (!s.v.ready) return;
  ok("no application left the page before Submit", sent.length === before);
  const o = await pressSubmit(s.p, s.frame, 6000);
  ok("the thank-you is the proof", o.status === "verified", o);
  ok("one application arrived", sent.length === before + 1);
});
await test("Steps: Next is not pressed unless the adapter allows it", async (ok, use) => {
  const s = use(await applyAts(at("jobs.smartrecruiters", "/smartrecruiters"), [], { multiStep: false }));
  ok("one step, no Submit found, so not ready", s.steps === 1 && !s.v.ready && codes(s.v).includes("submit_missing"), s.v.blockers);
});
await test("Steps: a Next that sends the answers before approval stops the run", async (ok, use) => {
  const before = sent.length;
  stepPosts = 0;
  const s = use(await applyAts(at("jobs.smartrecruiters", "/smartrecruiters?saves=1")));
  ok("stopped as step_saves_data, candidate-assisted", s.stop?.code === "step_saves_data" && stopState(s.stop.code) === "CANDIDATE_ASSISTED", s.stop);
  ok("the site got nothing: the step's request was stopped in the browser", stepPosts === 0 && sent.length === before, stepPosts);
  (accuracy["smartrecruiters"] ??= { right: 0, known: 0, uploads: 0, uploadsAsked: 0, steps: [] }).steps.push(false);
});

await test("Workday and iCIMS (mock): handed to the candidate, nothing typed", async (ok, use) => {
  const ctx = await guardedContext(browser, async (u) => /^(https?:\/\/[^/]*\.test(:|\/|$)|data:|blob:|about:)/.test(u));
  use({ ctx });
  const w = await ctx.newPage();
  await open(w, at("acme.myworkdayjobs-mock", "/workday"));
  const wf = await formFrame(w);
  const wd = await detectAdapter(w, wf.frame, at("acme.myworkdayjobs-mock", "/workday"));
  ok("Workday is recognised by its markup, and is candidate-assisted", wd.adapter.id === "workday" && wd.adapter.mode === "assisted", wd);
  ok("nothing was typed into its account form", (await w.locator("#em").inputValue()) === "" && (await w.locator("#pw").inputValue()) === "");
  const p = await ctx.newPage();
  await open(p, at("careers-acme", "/icims"));
  const { frame, fields } = await formFrame(p);
  const found = await detectAdapter(p, frame, at("careers-acme", "/icims"));
  ok("iCIMS is recognised by its iframe", found.adapter.id === "icims", found);
  const wall = await findWall(p, frame, fields);
  ok("and its sign-in is seen as one", wall?.code === "auth_required", wall);
});

await test("The nightly readiness check sends nothing", async (ok) => {
  const before = sent.length;
  const all = [...PROFILE, CONSENT, RELOCATE("Yes")];
  const on = (host, path) => checkForm(browser, { url: at(host, path) }, all, async (u) => /\.test|^data:|^blob:/.test(u));
  const k = await on("ecosmob.keka", "/careers/applyjob/1");
  ok("Keka: only the candidate's check is left", k.status === "user_action" && k.submit === "enabled", k);
  const r = await on("rlogical", "/rlogical");
  ok("Rlogical: the same", r.status === "user_action" && /file box/.test(r.resume), r);
  const c = await on("civica", "/civica");
  ok("Civica: needs answers, and names them", c.status === "needs_answers" && c.asks.length === 3, c);
  const s = await on("jobs", "/sufalam-job");
  ok("Sufalam: no form, and the official address", s.status === "auth_required" && s.emails[0].email === "career@sufalamtech.com", s);
  ok("no employer got anything", sent.length === before);
});

await browser.close();
server.close();
console.log("\nPer vendor mock (fields right / known fields, uploads verified / asked, steps completed / step flows):");
for (const [ats, a] of Object.entries(accuracy)) console.log(`  ${ats}: fields ${a.right}/${a.known}, uploads ${a.uploads}/${a.uploadsAsked}${a.steps.length ? `, steps ${a.steps.filter(Boolean).length}/${a.steps.length}` : ""}`);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
