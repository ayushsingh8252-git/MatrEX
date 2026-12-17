/**
 * Live end-to-end test of AI help with the real providers: Groq for text
 * (email opening, form-label matching) and Google Gemini for vision (the
 * cloud browser's screenshots). Uses the keys in .env, so it costs a few
 * cents' worth of API calls and needs internet access.
 *
 *   WORKER_TOKEN=e2e-worker-token-0123456789abcdefghij WORKER_ALLOW_HOSTS=host.docker.internal \
 *   ADMIN_TOKEN=e2e-admin-token-0123456789 docker compose --profile worker up --build -d
 *   node scripts/ai-live-e2e.mjs
 *
 * The fixture careers site (port 8097) is harder than browser-e2e's: the
 * job page's button says "Count me in" (no filler rule knows it), the confirmation page doesn't use
 * the usual words, one form shows an error banner, and one rejects the
 * submission. Model answers vary, so failures print what the AI said.
 */
import http from "node:http";
import { execFileSync } from "node:child_process";

const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
const SITE = "http://host.docker.internal:8097";
const ADMIN = process.env.ADMIN_TOKEN ?? "e2e-admin-token-0123456789";
let passed = 0;
const failures = [];
const check = (name, cond, detail = "") => {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
};
const note = (s) => console.log(`      ${s}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------- fixture careers site */
const submissions = {};
const formPage = (n, banner = "") => `<!doctype html><html><head><title>Apply · Orbit Labs</title>
<style>body{font-family:sans-serif;max-width:640px;margin:40px auto}.field{margin:12px 0}label{display:block;font-weight:600}
input,select,textarea{width:100%;padding:6px}.alert{background:#fee2e2;color:#991b1b;border:1px solid #f87171;padding:12px;font-weight:600}</style></head><body>
<h1>Apply: Backend Engineer</h1>${banner}
<form method="post" action="/apply/${n}" enctype="multipart/form-data">
  <div class="field"><label for="name">Full name *</label><input id="name" name="name" required></div>
  <div class="field"><label for="email">Email *</label><input id="email" name="email" type="email" required></div>
  <div class="field"><label for="phone">Phone</label><input id="phone" name="phone" type="tel"></div>
  <div class="field"><label for="notice">Notice period</label>
    <select id="notice" name="notice"><option value="">Select</option><option value="0">Immediate</option><option value="30">30 days</option><option value="60">60 days</option></select></div>
  <div class="field"><label for="ctc">Current CTC (LPA)</label><input id="ctc" name="ctc"></div>
  <div class="field"><label for="cv">Resume *</label><input id="cv" name="cv" type="file" required></div>
  <button type="submit">Submit application</button>
</form></body></html>`;
function parseMultipart(body) {
  const text = body.toString("latin1");
  const out = {};
  for (const m of text.matchAll(/name="([^"]+)"(?:; filename="([^"]*)")?\r\n(?:Content-Type: [^\r]+\r\n)?\r\n([\s\S]*?)\r\n--/g)) {
    out[m[1]] = m[2] !== undefined ? `file:${m[2]}` : m[3];
  }
  return out;
}
const site = http.createServer((req, res) => {
  let body = Buffer.alloc(0);
  req.on("data", (c) => (body = Buffer.concat([body, c])));
  req.on("end", () => {
    const url = new URL(req.url, SITE);
    const n = url.pathname.split("/").pop();
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.method === "POST" && url.pathname.startsWith("/apply/")) {
      (submissions[n] ??= []).push(parseMultipart(body));
      if (n === "reject") {
        return res.end(formPage(n, `<div class="alert" role="alert">Upload failed: the resume must be a PDF under 1 MB. Please attach it again.</div>`));
      }
      return res.end(`<!doctype html><title>Orbit Labs</title><h1>We got it!</h1><p>Our recruiters will review your profile within 5 working days and write to you by email.</p><p><a href="/">Back to careers</a></p>`);
    }
    if (url.pathname.startsWith("/jobs/")) {
      return res.end(`<!doctype html><html><head><title>Backend Engineer · Orbit Labs</title><style>body{font-family:sans-serif;max-width:640px;margin:40px auto}
.cta{display:inline-block;background:#4f46e5;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:700}nav a{margin-right:12px}</style></head><body>
<nav><a href="/">Careers home</a><a href="/login">Sign in</a><a href="/jobs/other">Other openings</a></nav>
<h1>Backend Engineer</h1><p>Vadodara · Full-time · 1–4 years</p>
<p>You'll build APIs in TypeScript and React dashboards for our logistics customers.</p>
<p><a class="cta" href="/apply/${n}">Count me in</a></p></body></html>`);
    }
    if (url.pathname === "/apply/closed") {
      return res.end(formPage(n, `<div class="alert" role="alert">This opening was closed on 1 December. Applications sent now won't be reviewed.</div>`));
    }
    if (url.pathname.startsWith("/apply/")) return res.end(formPage(n));
    res.statusCode = 404;
    res.end("not found");
  });
});
await new Promise((r) => site.listen(8097, "0.0.0.0", r));

/* ------------------------------------------------------------- helpers */
let cookie = "";
async function call(method, path, json, headers = {}) {
  const h = { ...headers, ...(cookie ? { cookie } : {}) };
  if (json !== undefined) h["content-type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers: h, body: json === undefined ? undefined : JSON.stringify(json) });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, data: type.includes("json") ? await res.json() : null };
}
const psql = (sql) =>
  execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "matrix", "-tA", "-c", sql], { encoding: "utf8" }).trim();
async function waitRun(id, statuses, ms = 150_000) {
  const end = Date.now() + ms;
  let run;
  while (Date.now() < end) {
    run = (await call("GET", `/api/me/agent/runs/${id}`)).data;
    if (statuses.includes(run.status)) {
      await sleep(1000); // the steps explaining a new status follow it
      return (await call("GET", `/api/me/agent/runs/${id}`)).data;
    }
    await sleep(500);
  }
  return run;
}
const CO = `e2e-ailive-${Date.now()}`;
const job = (n, url, summary = "Build APIs in TypeScript and React dashboards.") =>
  psql(
    `INSERT INTO jobs (id, company_id, title, category, job_type, work_mode, location, experience_min, experience_max, summary, source_url, posted_at, first_discovered_at, last_checked_at, status, verification) ` +
      `VALUES ('${CO}-${n}', '${CO}${n === "mail" ? "-mail" : ""}', 'Backend Engineer ${n}', 'Engineering', 'Full-time', 'On-site', 'Vadodara', 1, 4, '${summary}', '${url}', now(), now(), now(), 'open', 'live') RETURNING id`,
  ).split("\n")[0];
async function startRun(jobId) {
  const app = (await call("POST", "/api/me/applications", { jobId })).data;
  const r = await call("POST", `/api/me/applications/${app.id}/agent`);
  return { app, run: await waitRun(r.data.id, ["awaiting_approval", "needs_input", "failed"], 90_000) };
}
async function fill(runId) {
  for (let i = 0; i < 40; i++) {
    const run = (await call("GET", `/api/me/agent/runs/${runId}`)).data;
    if (run.cloudBrowser) break;
    await sleep(500);
  }
  const r = await call("POST", `/api/me/agent/runs/${runId}/browser`);
  if (r.status !== 200) return r.data;
  return waitRun(runId, ["awaiting_submit", "handoff", "done", "cancelled"]);
}
const steps = (run) => run.steps.map((s) => `${s.title}${s.detail ? `: ${s.detail}` : ""}`);

try {
  psql(
    `INSERT INTO companies (id, name, initials, tint, website, career_page_status, industry, presence, headquarters, description, verified_on, city) ` +
      `VALUES ('${CO}', 'Orbit Labs', 'OL', '#4f46e5', '${SITE}', 'not_verified', 'Software', 'Office', 'Vadodara', 'Logistics software.', current_date, 'Vadodara'), ` +
      `('${CO}-mail', 'Kestrel Analytics', 'KA', '#0f766e', 'https://example.com', 'not_verified', 'Software', 'Office', 'Ahmedabad', 'Analytics software.', current_date, 'Ahmedabad')`,
  );
  psql(`UPDATE companies SET apply_email = 'careers@kestrel.example' WHERE id = '${CO}-mail'`);
  const ids = {
    mail: job("mail", "https://example.com/jobs/kestrel-1", "We are looking for a backend developer to build REST APIs in TypeScript and Node.js, with React dashboards. Experience with PostgreSQL is a plus."),
    happy: job("happy", `${SITE}/jobs/happy`),
    closed: job("closed", `${SITE}/apply/closed`),
    reject: job("reject", `${SITE}/apply/reject`),
    plain: job("plain", `${SITE}/apply/plain`),
    ext: job("ext", `${SITE}/apply/ext`),
  };

  const email = `ailive-${Date.now()}@example.com`;
  let r = await call("POST", "/api/auth/signup", { fullName: "Asha Patel", email, password: "correct horse battery" });
  check("signup", r.status === 201);
  r = await call("GET", "/api/me/profile");
  await call("PUT", "/api/me/profile", { ...r.data, phone: "+91 98765 43210", currentLocation: "Vadodara", currentRole: "Software Developer", totalExperienceYears: 2, skills: ["React", "TypeScript"] });
  for (const [k, v] of [["notice_period", "30 days"], ["current_ctc_lpa", "6"], ["work_authorization", "Indian citizen"], ["willing_to_relocate", "Yes"]]) {
    await call("PUT", `/api/me/answers/${k}`, { answer: v });
  }
  const fd = new FormData();
  fd.append("file", new Blob(["%PDF-1.4\n%%EOF"], { type: "application/pdf" }), "Asha_CV.pdf");
  await fetch(`${BASE}/api/me/resume`, { method: "POST", headers: { cookie }, body: fd });
  r = await call("GET", "/api/me/settings");
  await call("PUT", "/api/me/settings", { ...r.data, aiDrafts: true });

  r = await call("GET", "/api/admin/metrics?days=1", undefined, { "x-admin-token": ADMIN });
  check("API reports Groq for text and Gemini for vision", /^Groq /.test(r.data?.ai?.text ?? "") && /gemini/.test(r.data?.ai?.vision ?? ""), JSON.stringify(r.data?.ai));

  /* 1. Groq writes the email opening */
  {
    const t0 = Date.now();
    const { run } = await startRun(ids.mail);
    const draftStep = run.steps.findLast((s) => s.kind === "draft");
    note(`draft took ${((Date.now() - t0) / 1000).toFixed(1)}s; step says: ${draftStep?.detail}`);
    note(`opening: ${run.draft?.body?.split("\n\n").slice(1, 3).join(" ¶ ").slice(0, 400)}`);
    check("email run reaches approval", run.status === "awaiting_approval", run.status);
    check("Groq wrote the opening and it passed the honesty check", run.draft?.ai === true, draftStep?.detail);
    check("opening mentions a skill the candidate has", /React|TypeScript/.test(run.draft?.body?.split("A few details")[0] ?? ""));
    check("opening names the company", /Kestrel/.test(run.draft?.body ?? ""));
    check("no reasoning text leaked into the email", !/analysis|we need to|let me/i.test(run.draft?.body ?? ""));
    check("Node.js and PostgreSQL (not the candidate's) aren't claimed", !/node|postgres/i.test(run.draft?.body?.split("A few details")[0] ?? ""));
    r = await call("GET", "/api/me/audit");
    const d = r.data.find((e) => e.action === "ai_draft");
    check("audit records the draft went to Groq", d?.detail?.to === "Groq" && d.detail.used === true, JSON.stringify(d?.detail));
    await call("POST", `/api/me/agent/runs/${run.id}/cancel`);
  }

  /* 2. Gemini finds "I'm interested", checks the filled form, reads the confirmation */
  {
    const { app, run: start } = await startRun(ids.happy);
    const run = await fill(start.id);
    const t = steps(run);
    note(t.join("\n      "));
    check("Gemini found the “Count me in” button", t.some((s) => /^Clicked “Count me in”/.test(s)), t.join(" | "));
    check("filled the form and waits for approval", run.status === "awaiting_submit", run.status);
    check("Gemini checked the filled form before approval", run.steps.some((s) => /AI checked the filled form|AI spotted something/.test(s.title)));
    check("nothing submitted before approval", !submissions.happy);
    await call("POST", `/api/me/agent/runs/${run.id}/submit`);
    const done = await waitRun(run.id, ["done", "handoff"]);
    note(steps(done).slice(-3).join("\n      "));
    check("submitted exactly once", (submissions.happy ?? []).length === 1);
    check("Gemini confirmed it from a quote on the page", done.status === "done" && done.steps.some((s) => s.title === "AI read the confirmation" && /recruiters will review your profile|We got it/i.test(s.detail)), done.status);
    r = await call("GET", "/api/me/applications");
    check("application marked Submitted", r.data.find((a) => a.id === app.id)?.status === "Submitted");
  }

  /* 3. a form with a warning banner: Gemini flags it before approval */
  {
    const { run: start } = await startRun(ids.closed);
    const run = await fill(start.id);
    const gate = run.steps.findLast((s) => s.kind === "approval");
    note(`approval says: ${gate?.detail}`);
    check("closed-form run waits for approval", run.status === "awaiting_submit", run.status);
    check("Gemini flagged the closed-opening banner", (gate?.data?.flagged ?? []).some((p) => /clos|won.t be reviewed|no longer/i.test(p)), JSON.stringify(gate?.data));
    await call("POST", `/api/me/agent/runs/${run.id}/cancel`);
    check("not submitted", !submissions.closed);
  }

  /* 4. the site rejects the submission: Gemini reads the error */
  {
    const { run: start } = await startRun(ids.reject);
    const run = await fill(start.id);
    await call("POST", `/api/me/agent/runs/${run.id}/submit`);
    const end = await waitRun(run.id, ["done", "handoff"]);
    note(steps(end).slice(-3).join("\n      "));
    check("rejected submission is not marked sent", end.status === "handoff", end.status);
    check("hand-off quotes the page's error", end.steps.some((s) => /Upload failed/.test(s.detail ?? "")), steps(end).slice(-3).join(" | "));
    check("and says the page didn't accept it", end.steps.some((s) => s.title === "The company's page didn't accept the form"), steps(end).slice(-3).join(" | "));
  }

  /* 5. Groq matches unusual labels for the extension */
  {
    const { run } = await startRun(ids.ext);
    await call("POST", `/api/me/agent/runs/${run.id}/approve`, {});
    const token = (await call("POST", "/api/me/extension/token")).data.token;
    const labels = ["When can you join us?", "Your present yearly package (lakhs)", "Name of the employee who referred you"];
    const res = await fetch(`${BASE}/api/ext/runs/${run.id}/map`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ labels }),
    });
    const { mapping } = await res.json();
    note(`mapping: ${JSON.stringify(mapping)}`);
    check("joining time → notice period", ["notice_period", "notice_days"].includes(mapping[labels[0]]));
    check("yearly package → current CTC", mapping[labels[1]] === "current_ctc_lpa");
    check("referrer's name isn't mapped to the candidate's name", !mapping[labels[2]]);
    await call("POST", `/api/me/agent/runs/${run.id}/cancel`);
  }

  /* 6. consent off: nothing goes to either provider */
  {
    r = await call("GET", "/api/me/settings");
    await call("PUT", "/api/me/settings", { ...r.data, aiDrafts: false });
    const aiCalls = async () => (await call("GET", "/api/me/audit")).data.filter((e) => ["ai_draft", "ai_label_match", "ai_vision"].includes(e.action)).length;
    const before = await aiCalls();
    const { run: start } = await startRun(ids.plain);
    const run = await fill(start.id);
    const after = await aiCalls();
    check("without consent the form is filled without AI", run.status === "awaiting_submit" && !run.steps.some((s) => /^AI /.test(s.title)), steps(run).join(" | "));
    check("and no AI call is recorded", after === before && before > 0, `${before} → ${after}`);
    await call("POST", `/api/me/agent/runs/${run.id}/cancel`);
  }

  r = await call("GET", "/api/admin/metrics?days=1", undefined, { "x-admin-token": ADMIN });
  check("metrics count screenshot checks by purpose", (r.data?.ai?.screenshotChecks?.filled ?? 0) >= 2 && (r.data?.ai?.screenshotChecks?.find_form ?? 0) >= 1, JSON.stringify(r.data?.ai));

  await call("DELETE", "/api/me", { password: "correct horse battery" });
} finally {
  try {
    psql(`DELETE FROM companies WHERE id IN ('${CO}', '${CO}-mail')`);
  } catch {}
  site.close();
}

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
process.exit(0);
