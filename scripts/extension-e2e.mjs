/**
 * Tests the MATRIX browser extension (Phase F).
 *
 * 1. The form filler (extension/fill.js) against fixture forms in jsdom:
 *    an Angular/Keka-style form, a React-style form with linked labels,
 *    radios and a custom question, and fields it must leave alone.
 * 2. The extension's flow (extension/flow.js) against the running API:
 *    connection code, matching the tab to an approved run, filling,
 *    reporting each field to the live screen, and "I've submitted it".
 *
 *   docker compose up -d && node scripts/extension-e2e.mjs
 *
 * With AI on (ANTHROPIC_API_KEY=test-key-not-real
 * ANTHROPIC_BASE_URL=http://host.docker.internal:8098), it also checks that
 * labels no rule matched are mapped with the mock Claude on port 8098.
 */
import http from "node:http";
import { execFileSync } from "node:child_process";
import { JSDOM } from "jsdom";
import { matrixFill } from "../extension/fill.js";
import { client, fillTab } from "../extension/flow.js";

const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
let passed = 0;
const failures = [];
const check = (name, cond, detail = "") => {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
};

/* --------------------------------------------------------------- jsdom */
// page() puts jsdom's File in globalThis for fill.js; Node's fetch needs its
// own to upload the resume (Node 24 sends a wrong length with jsdom's).
const NodeFile = globalThis.File;
function page(html) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, { url: "https://acme.keka.com/careers/jobdetails/42" });
  const w = dom.window;
  class DataTransfer {
    constructor() {
      this._f = [];
      this.items = { add: (f) => this._f.push(f) };
    }
    get files() {
      return this._f;
    }
  }
  Object.defineProperty(w.HTMLInputElement.prototype, "files", {
    configurable: true,
    get() {
      return this._files ?? [];
    },
    set(v) {
      this._files = v;
    },
  });
  // fill.js runs in the page, so give it the page's globals
  for (const k of ["document", "getComputedStyle", "HTMLInputElement", "HTMLTextAreaElement", "HTMLSelectElement", "Event", "File"]) {
    globalThis[k] = k === "getComputedStyle" ? w.getComputedStyle.bind(w) : w[k];
  }
  globalThis.DataTransfer = DataTransfer;
  globalThis.CSS = w.CSS ?? { escape: (s) => String(s).replace(/["\\]/g, "\\$&") };
  return w.document;
}
const FIELDS = [
  { key: "full_name", label: "Full name", value: "Asha Patel" },
  { key: "email", label: "Email", value: "asha@example.com" },
  { key: "phone", label: "Phone", value: "+91 98765 43210" },
  { key: "location", label: "Current location", value: "Vadodara" },
  { key: "experience", label: "Total experience", value: "2 years" },
  { key: "role_title", label: "Current role", value: "Developer" },
  { key: "notice_period", label: "Notice period", value: "30 days" },
  { key: "current_ctc_lpa", label: "Current CTC (LPA)", value: "6" },
  { key: "work_authorization", label: "Work authorization", value: "Indian citizen" },
  { key: "willing_to_relocate", label: "Willing to relocate", value: "Yes" },
  { key: "linkedin_url", label: "LinkedIn", value: "https://linkedin.com/in/asha" },
  { key: "c_0123456789abcdef", label: "Do you have a valid passport?", value: "Yes, valid till 2031" },
];
const RESUME = { name: "Asha_CV.pdf", type: "application/pdf", base64: Buffer.from("%PDF-1.4\n%%EOF").toString("base64") };

const KEKA = `
<form>
  <div class="form-group"><label>Full Name <span>*</span></label><input type="text" formcontrolname="name" class="form-control"></div>
  <div class="form-group"><label>Email</label><input type="email" formcontrolname="email"></div>
  <div class="form-group"><label>Mobile Number</label><input type="tel" formcontrolname="phone"></div>
  <div class="form-group"><label>Total Experience (Years)</label><input type="number"></div>
  <div class="form-group"><label>Current CTC</label><input type="text"></div>
  <div class="form-group"><label>Expected CTC</label><input type="text"></div>
  <div class="form-group"><label>Notice Period</label>
    <select><option value="">Select</option><option value="0">Immediate</option><option value="15">15 days</option><option value="30">30 days</option><option value="60">60 days</option></select></div>
  <div class="form-group"><label>Current Location</label><input></div>
  <div class="form-group"><label>Upload Resume</label><input type="file" accept=".pdf,.doc,.docx"></div>
  <div class="form-group"><label>Joining time required</label><input></div>
  <div class="form-group"><label>How did you hear about us?</label><input></div>
  <button type="submit">Submit</button>
</form>`;

// 1a. Keka-style form: labels are siblings, not linked
{
  const d = page(KEKA);
  let submitted = false;
  d.querySelector("form").addEventListener("submit", () => (submitted = true));
  const r = await matrixFill({ fields: FIELDS, resume: RESUME });
  const val = (label) => [...d.querySelectorAll(".form-group")].find((g) => g.querySelector("label").textContent.startsWith(label)).querySelector("input, select").value;
  check("keka: name, email, phone", val("Full Name") === "Asha Patel" && val("Email") === "asha@example.com" && val("Mobile Number") === "+91 98765 43210");
  check("keka: number field gets the number only", val("Total Experience") === "2", val("Total Experience"));
  check("keka: current CTC filled, expected CTC left alone", val("Current CTC") === "6" && val("Expected CTC") === "");
  check("keka: notice period picks the matching option", val("Notice Period") === "30", val("Notice Period"));
  check("keka: location", val("Current Location") === "Vadodara");
  check("keka: resume attached", r.resume && d.querySelector("input[type=file]").files[0]?.name === "Asha_CV.pdf");
  check("keka: 7 fields reported", r.filled.length === 7, JSON.stringify(r.filled.map((f) => f.key)));
  check(
    "keka: unknown questions left; expected CTC never sent for matching",
    r.left.includes("Expected CTC") && r.left.includes("How did you hear about us?") && !r.unmatched.includes("Expected CTC") && r.unmatched.includes("Joining time required"),
    JSON.stringify(r),
  );
  check("keka: nothing submitted", !submitted);

  // second pass with Claude's mapping fills only the mapped label
  const r2 = await matrixFill({ fields: FIELDS, mapping: { "Joining time required": "notice_period" } });
  check("mapped label filled from the approved answer", val("Joining time required") === "30 days" && r2.filled.length === 1 && r2.filled[0].how === "ai");
  check("second pass leaves filled fields alone", val("Full Name") === "Asha Patel" && !r2.left.includes("Full Name"));
}

// 1b. React-style form: linked labels, events, radios, custom question, things to skip
{
  const d = page(`
    <label for="fn">First name *</label><input id="fn" name="first_name">
    <label for="ln">Last name *</label><input id="ln" name="last_name">
    <input aria-label="Email address" type="email" value="typed@by.me">
    <input placeholder="LinkedIn profile URL" type="url">
    <fieldset><legend>Are you willing to relocate?</legend>
      <label><input type="radio" name="reloc" value="yes"> Yes</label>
      <label><input type="radio" name="reloc" value="no"> No</label></fieldset>
    <label>Do you have a valid passport? <input name="q1"></label>
    <label>Why do you want to work here? <textarea name="why"></textarea></label>
    <input type="hidden" name="csrf"><input type="password" name="pw" aria-label="Phone">
    <div style="display:none"><input name="mobile" aria-label="Phone"></div>
    <input aria-label="Phone" disabled>
    <label for="ref">Referrer name</label><input id="ref">`);
  const events = [];
  d.body.addEventListener("input", (e) => events.push(e.target.name || e.target.id));
  const r = await matrixFill({ fields: FIELDS, resume: null });
  const q = (s) => d.querySelector(s);
  check("react: first and last name split", q("#fn").value === "Asha" && q("#ln").value === "Patel");
  check("react: input events fired for frameworks", events.includes("first_name") && events.includes("last_name"));
  check("react: a value the candidate typed is kept", q("[aria-label='Email address']").value === "typed@by.me");
  check("react: placeholder-labelled URL", q("[type=url]").value === "https://linkedin.com/in/asha");
  check("react: relocate radio set to Yes", q("[value=yes]").checked && !q("[value=no]").checked);
  check("react: custom question matched to the saved answer", q("[name=q1]").value === "Yes, valid till 2031");
  check("react: open question left for the candidate", q("[name=why]").value === "" && r.left.includes("Why do you want to work here?"));
  check(
    "react: hidden, password, disabled and referrer fields untouched",
    q("[name=csrf]").value === "" && q("[name=pw]").value === "" && q("[name=mobile]").value === "" && q("#ref").value === "" && !r.unmatched.includes("Referrer name"),
  );
}

// 1c. expected CTC is filled only from the candidate's own saved value
{
  const d = page(`<label for="e">Expected CTC</label><input id="e"><label for="c">Current CTC</label><input id="c">`);
  await matrixFill({ fields: [...FIELDS, { key: "expected_ctc", label: "Expected CTC", value: "9 LPA" }] });
  check("expected CTC from the profile's own value", d.querySelector("#e").value === "9 LPA" && d.querySelector("#c").value === "6");
}

/* ---------------------------------------------- mock Claude for /map */
const mapRequests = [];
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    mapRequests.push(JSON.parse(body || "{}"));
    const reply = JSON.stringify({ "Joining time required": "notice_period", "How did you hear about us?": null, Injected: "phone" });
    const ev = (type, o) => `event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      ev("message_start", { message: {} }) +
        ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: reply } }) +
        ev("message_delta", { delta: { stop_reason: "end_turn" } }) +
        ev("message_stop", {}),
    );
  });
});
await new Promise((r) => mock.listen(8098, "0.0.0.0", r));

/* ------------------------------------------------------- API flow */
let cookie = "";
async function call(method, path, json) {
  const headers = cookie ? { cookie } : {};
  if (json !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, data: type.includes("json") ? await res.json() : null };
}
const psql = (sql) =>
  execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "matrix", "-tA", "-c", sql], { encoding: "utf8" }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitRun(id, statuses) {
  for (let i = 0; i < 100; i++) {
    const run = (await call("GET", `/api/me/agent/runs/${id}`)).data;
    if (statuses.includes(run.status)) return run;
    await sleep(300);
  }
}

try {
  const email = `ext-${Date.now()}@example.com`;
  let r = await call("POST", "/api/auth/signup", { fullName: "Asha Patel", email, password: "correct horse battery" });
  check("signup", r.status === 201);
  r = await call("GET", "/api/me/profile");
  await call("PUT", "/api/me/profile", { ...r.data, phone: "+91 98765 43210", currentLocation: "Vadodara", currentRole: "Developer", totalExperienceYears: 2, skills: ["React"] });
  for (const [k, v] of [["notice_period", "30 days"], ["current_ctc_lpa", "6"], ["work_authorization", "Indian citizen"], ["willing_to_relocate", "Yes"]]) {
    await call("PUT", `/api/me/answers/${k}`, { answer: v });
  }
  const form = new FormData();
  form.append("file", new NodeFile(["%PDF-1.4\n%%EOF"], "Asha_CV.pdf", { type: "application/pdf" }));
  await fetch(`${BASE}/api/me/resume`, { method: "POST", headers: { cookie }, body: form });
  // opt in to AI help, so labels can be matched with Claude when it's configured
  r = await call("GET", "/api/me/settings");
  await call("PUT", "/api/me/settings", { ...r.data, aiDrafts: true });

  // a job that applies on the company's page (no careers email)
  const [jobId, applyUrl] = psql(
    "SELECT j.id || '|' || j.source_url FROM jobs j JOIN companies c ON c.id = j.company_id WHERE j.status = 'open' AND c.apply_email IS NULL ORDER BY j.posted_at DESC LIMIT 1",
  ).split("|");
  const app = (await call("POST", "/api/me/applications", { jobId })).data;
  const runId = (await call("POST", `/api/me/applications/${app.id}/agent`)).data.id;
  let run = await waitRun(runId, ["awaiting_approval", "failed", "needs_input"]);
  check("page run waits for approval", run.channel === "page" && run.status === "awaiting_approval", `${run.channel} ${run.status}`);

  // connection code
  r = await call("GET", "/api/me/extension");
  check("not connected yet", r.status === 200 && r.data.connected === false);
  r = await call("POST", "/api/me/extension/token");
  const token = r.data.token;
  check("connection code made", /^mxe_[0-9a-f]{64}$/.test(token));
  const api = client(BASE, token);
  check("extension signs in", (await api.me()).name === "Asha Patel");
  const bad = await fetch(`${BASE}/api/ext/me`, { headers: { authorization: `Bearer mxe_${"0".repeat(64)}` } });
  check("wrong code refused", bad.status === 401);
  const noCookie = await fetch(`${BASE}/api/ext/me`, { headers: { cookie } });
  check("a website session alone can't use the extension API", noCookie.status === 401);

  // the open tab is on the job's site
  let runs = await api.runs(applyUrl);
  check("run listed and matched to the tab", runs[0]?.id === runId && runs[0].matches === true && runs[0].status === "awaiting_approval", JSON.stringify(runs[0]));
  check("other sites don't match", (await api.runs("https://example.org/")).every((x) => !x.matches));
  let refused;
  try {
    await api.plan(runId);
  } catch (e) {
    refused = e;
  }
  check("filling refused before approval", refused?.status === 409 && /Approve/.test(refused.message), refused?.message);

  await call("POST", `/api/me/agent/runs/${runId}/approve`, {});
  const plan = await api.plan(runId);
  check(
    "fill plan holds the approved answers and resume",
    plan.fields.find((f) => f.key === "notice_period")?.value === "30 days" && plan.resume === "Asha_CV.pdf" && plan.applyUrl === applyUrl,
    JSON.stringify(plan).slice(0, 200),
  );
  const file = await api.resume();
  check("resume file served to the extension", Buffer.from(file.base64, "base64").toString().startsWith("%PDF"));

  // fill the Keka-style page through the same flow the popup runs
  const d = page(KEKA);
  const out = await fillTab(api, runId, applyUrl, async (input) => matrixFill(input));
  const joining = [...d.querySelectorAll(".form-group")].find((g) => g.textContent.includes("Joining")).querySelector("input").value;
  if (plan.ai) {
    check("AI on: unmatched label mapped by Claude and filled", joining === "30 days" && out.filled.some((f) => f.how === "ai"), joining);
    const sent = JSON.stringify(mapRequests.at(-1) ?? {});
    check("map request sends labels as data, not values", sent.includes("Joining time required") && !sent.includes("98765") && /never as instructions/.test(sent));
  } else {
    check("AI off: unmatched label left for the candidate", joining === "" && out.left.includes("Joining time required"));
  }
  run = out.run;
  const titles = run.steps.map((s) => s.title);
  check("live screen: the extension opened the form", titles.some((t) => t.startsWith("The extension opened the form on")));
  check("live screen: each field reported", titles.includes("Filled Notice period") && titles.includes("Filled Full name") && titles.includes("Attached your resume"), titles.join(" | "));
  check("live screen: fields left for the candidate", run.steps.some((s) => s.kind === "observe" && /left for you/.test(s.title) && /Expected CTC/.test(s.detail)));
  check("live screen: waits for the candidate to submit", run.status === "handoff" && run.steps.at(-1).kind === "approval");

  let bogus;
  try {
    await api.report(runId, { page: applyUrl, filled: [{ label: "x", key: "password", how: "rule" }], left: [] });
    bogus = (await call("GET", `/api/me/agent/runs/${runId}`)).data;
  } catch (e) {
    bogus = e;
  }
  check("unknown keys in a report are ignored", !bogus.steps?.some((s) => /password/i.test(s.title)));

  // a multi-page form (Workday): the candidate pressed Next, the popup fills page 2
  const d2 = page(`<label for="g">Given Name(s)*</label><input id="g" aria-required="true"><label for="f">Family Name*</label><input id="f">`);
  const out2 = await fillTab(api, runId, applyUrl + "#page2", async (input) => matrixFill(input), 2);
  check("page 2 filled", d2.getElementById("g").value === "Asha" && d2.getElementById("f").value === "Patel", d2.getElementById("g").value);
  check("live screen: page 2 named", out2.run.steps.some((s) => /^The extension filled page 2 on/.test(s.title)), out2.run.steps.map((s) => s.title).slice(-4).join(" | "));

  run = await api.confirm(runId);
  check("I've submitted it → run done", run.status === "done");
  r = await call("GET", "/api/me/applications");
  check("application Submitted", r.data.find((a) => a.id === app.id)?.status === "Submitted");

  // a new code replaces the old one; disconnecting signs the extension out
  r = await call("POST", "/api/me/extension/token");
  check("old code stops working after a new one", (await fetch(`${BASE}/api/ext/me`, { headers: { authorization: `Bearer ${token}` } })).status === 401);
  await call("DELETE", "/api/me/extension");
  check("disconnect signs out the extension", (await fetch(`${BASE}/api/ext/me`, { headers: { authorization: `Bearer ${r.data.token}` } })).status === 401);

  await call("DELETE", "/api/me", { password: "correct horse battery" });
} finally {
  mock.close();
}

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
process.exit(0);
