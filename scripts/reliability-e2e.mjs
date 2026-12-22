/**
 * End-to-end test of what keeps applications honest: forms behind a sign-in,
 * submissions nobody confirmed, duplicates, the worker's readiness gate, the
 * nightly readiness audit and the SMTP checks. Uses a fixture careers site
 * (port 8097), a mail server (2525) and the real worker. Nothing leaves the
 * machine.
 *
 * Use a project of its own, with no real keys in it:
 *   COMPOSE_PROJECT_NAME=matrix-e2e CRAWL_ENABLED=false CANARY_FIRST_SECONDS=5 \
 *   ADMIN_TOKEN=e2e-admin-token-0123456789 WORKER_TOKEN=e2e-worker-token-0123456789abcdefghij \
 *   WORKER_ALLOW_HOSTS=host.docker.internal SMTP_URL=smtp://host.docker.internal:2525 SMTP_FROM=apply@matrix.test \
 *   docker compose --profile worker up --build -d
 *   COMPOSE_PROJECT_NAME=matrix-e2e node scripts/reliability-e2e.mjs
 */
import http from "node:http";
import net from "node:net";
import { execFileSync, spawn } from "node:child_process";

const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
const SITE = "http://host.docker.internal:8097";
const ADMIN = process.env.ADMIN_TOKEN ?? "e2e-admin-token-0123456789";
const WORKER = process.env.WORKER_TOKEN ?? "e2e-worker-token-0123456789abcdefghij";
if (!/e2e|mxv2rel/i.test(process.env.COMPOSE_PROJECT_NAME ?? "")) {
  console.error("Set COMPOSE_PROJECT_NAME to a test project (matrix-e2e): this script edits its database.");
  process.exit(2);
}
let passed = 0;
const failures = [];
const check = (name, cond, detail = "") => {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------- fixture careers site */
const submissions = {};
const bodies = {}; // what each employer got, last
/** A position only the page's own popup can set, as on Seaflux's form. */
const PICKER = `<p><label for="pos">Position *</label><input id="pos" name="position" readonly placeholder="Search and select position"></p>
  <script>document.getElementById("pos").onclick = () => {
    const d = document.createElement("div"); d.setAttribute("role", "dialog");
    d.innerHTML = "<ul><li><button type=button>Intern (0 Years)</button></li><li><button type=button>Senior Engineer (3-6 Years)</button></li></ul>";
    d.onclick = (e) => { if (e.target.tagName === "BUTTON") { document.getElementById("pos").value = e.target.textContent; d.remove(); } };
    document.addEventListener("keydown", (e) => e.key === "Escape" && d.remove());
    document.body.append(d);
  };</script>`;
const form = (n, o = {}) => `<!doctype html><title>Apply</title><h1>Apply for Frontend Developer</h1>
<form method="post" action="/apply/${n}" enctype="multipart/form-data">
  <p><label for="name">Full name *</label><input id="name" name="name" required></p>
  <p><label for="email">Email *</label><input id="email" name="email" type="email" required></p>
  <p><label for="phone">Phone</label><input id="phone" name="phone" type="tel"></p>
  ${o.ask ? `<p><label for="zone">Which office would you join? *</label><select id="zone" name="zone" required><option value="">Select</option><option>Vesu (main)</option><option>Other</option></select></p>` : ""}
  ${o.pos ? PICKER : ""}
  <p><label for="cv">Resume *</label><input id="cv" name="cv" type="file" required></p>
  <button type="submit" ${o.off ? "disabled" : ""}>Submit application</button>
</form>`;
const wall = (mail) => `<!doctype html><title>Apply</title><h1>Frontend Developer</h1><p>To apply, sign in with your Google account.</p>
<a href="https://accounts.google.com/o/oauth2/v2/auth?client_id=x"><button>Sign in with Google</button></a>${mail ? `<p>You can also send your resume to <a href="mailto:${mail}">${mail}</a>.</p>` : ""}`;
const site = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (d) => chunks.push(d));
  req.on("end", () => {
    const path = new URL(req.url, SITE).pathname;
    const n = path.split("/").pop();
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.method === "POST") {
      submissions[n] = (submissions[n] ?? 0) + 1;
      bodies[n] = Buffer.concat(chunks).toString("latin1");
      // "quiet": the page says nothing about the application
      return res.end(
        n.startsWith("quiet")
          ? `<!doctype html><title>Careers</title><h1>Life at Acme</h1><p>Read about our teams.</p>`
          : `<!doctype html><title>Thanks</title><h1>Thank you for applying!</h1><p>We have received your application. Reference: APP-4411</p>`,
      );
    }
    if (path === "/wall/mail") return res.end(wall("careers@host.docker.internal"));
    if (path === "/wall/none") return res.end(wall());
    if (path.startsWith("/apply/")) return res.end(form(n, { off: n === "off", ask: n === "ask", pos: n.startsWith("pos") }));
    res.statusCode = 404;
    res.end("not found");
  });
});
await new Promise((r) => site.listen(8097, "0.0.0.0", r));

/* ------------------------------------------- mail server (port 2525) */
const mails = [];
let hangUp = false; // breaks the connection after the message
const smtp = net.createServer((sock) => {
  let buf = "";
  let data = false;
  sock.write("220 e2e-smtp ready\r\n");
  sock.on("data", (chunk) => {
    buf += chunk.toString("latin1");
    for (;;) {
      if (data) {
        const end = buf.indexOf("\r\n.\r\n");
        if (end < 0) return;
        mails.push(buf.slice(0, end));
        buf = buf.slice(end + 5);
        data = false;
        if (hangUp) return sock.destroy();
        sock.write("250 queued as E2E\r\n");
        continue;
      }
      const nl = buf.indexOf("\r\n");
      if (nl < 0) return;
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 2);
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === "EHLO") sock.write("250-e2e-smtp\r\n250 8BITMIME\r\n");
      else if (cmd === "DATA") (data = true), sock.write("354 go on\r\n");
      else if (cmd === "QUIT") sock.end("221 bye\r\n");
      else sock.write("250 ok\r\n");
    }
  });
  sock.on("error", () => {});
});
await new Promise((r) => smtp.listen(2525, "0.0.0.0", r));

/* ------------------------------------------------------------- helpers */
let cookie = "";
async function call(method, path, json, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(json !== undefined ? { "content-type": "application/json" } : {}), ...headers },
    body: json === undefined ? undefined : JSON.stringify(json),
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return { status: res.status, data: (res.headers.get("content-type") ?? "").includes("json") ? await res.json() : null };
}
const admin = (method, path, json) => call(method, path, json, { "x-admin-token": ADMIN });
const asWorker = (method, path, json) => call(method, path, json, { authorization: `Bearer ${WORKER}` });
const compose = (...args) => execFileSync("docker", ["compose", "--profile", "worker", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const psql = (sql) => execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "matrix", "-tA", "-c", sql], { encoding: "utf8" }).trim();
const get = async (id) => (await call("GET", `/api/me/agent/runs/${id}`)).data;
async function waitRun(id, pred, ms = 90_000) {
  const ok = typeof pred === "function" ? pred : (r) => pred.includes(r.status);
  const end = Date.now() + ms;
  let run;
  while (Date.now() < end && !ok((run = await get(id)))) await sleep(400);
  return run;
}
const T = Date.now();
const co = (n) => `e2e-rel-${T}-${n}`;
const jobs = {};
function add(n, path) {
  // Checked "just now" in the same statement: the readiness audit (due 5 s
  // after the worker starts) must never visit a half-built fixture.
  psql(
    `WITH c AS (INSERT INTO companies (id, name, initials, tint, website, career_page_status, industry, presence, headquarters, description, verified_on, city) ` +
      `VALUES ('${co(n)}', 'E2E ${n}', 'EE', '#64748b', '${SITE}', 'not_verified', 'Software', 'Office', 'Vadodara', 'Test company.', current_date, 'Vadodara') RETURNING id) ` +
      `INSERT INTO form_canaries (target, ats, url, opened) SELECT id, 'Company site', '${SITE}', true FROM c`,
  );
  jobs[n] = psql(
    `INSERT INTO jobs (id, company_id, title, category, job_type, work_mode, location, experience_min, experience_max, summary, source_url, posted_at, first_discovered_at, last_checked_at, status, verification) ` +
      `VALUES ('${co(n)}-1', '${co(n)}', 'Frontend Developer ${n}', 'Engineering', 'Full-time', 'On-site', 'Vadodara', 0, 5, 'Build React apps.', '${SITE}${path}', now(), now(), now(), 'open', 'live') RETURNING id`,
  ).split("\n")[0];
}
async function start(n) {
  psql(`DELETE FROM agent_runs WHERE status IN ('done', 'cancelled', 'failed') AND id NOT IN (SELECT run_id FROM submissions)`);
  const app = (await call("POST", "/api/me/applications", { jobId: jobs[n] })).data;
  const r = await call("POST", `/api/me/applications/${app.id}/agent`);
  return { app, run: await waitRun(r.data.id, ["awaiting_approval", "needs_input", "failed"], 20_000) };
}
async function fill(id) {
  psql(`DELETE FROM audit_log WHERE action = 'browser_fill'`); // the day's limit has its own test
  const r = await call("POST", `/api/me/agent/runs/${id}/browser`);
  if (r.status !== 200) throw new Error(`browser: ${r.status} ${JSON.stringify(r.data)}`);
  return waitRun(id, (x) => x.status !== "browser" && x.status !== "running");
}
const records = (id) => psql(`SELECT status FROM submissions WHERE run_id = '${id}' ORDER BY created_at`).split("\n").map((x) => x.trim()).filter(Boolean);
const toBrowser = (id, task, claimed = "now()") =>
  psql(`UPDATE agent_runs SET status = 'browser', browser_task = '${task}', browser_claimed_at = ${claimed}, browser_attempts = 1 WHERE id = '${id}'`);

try {
  psql(`DELETE FROM companies WHERE id LIKE 'e2e-%'`);
  for (const [n, path] of Object.entries({ ok: "/apply/ok", mail: "/wall/mail", none: "/wall/none", quiet: "/apply/quiet", quiet2: "/apply/quiet2", off: "/apply/off", ask: "/apply/ask", pos1: "/apply/pos1", pos2: "/apply/pos2", gate: "/apply/gate", email: "/apply/email" })) add(n, path);
  psql(`UPDATE companies SET apply_email = 'jobs@email-e2e.example' WHERE id = '${co("email")}'`);
  // The audit has its own part at the end: until then nothing is due.
  // (each fixture company was marked checked as it was added, in add())
  const email = `reliability-${T}@example.com`;
  await call("POST", "/api/auth/signup", { fullName: "Asha Patel", email, password: "correct horse battery" });
  const p = (await call("GET", "/api/me/profile")).data;
  await call("PUT", "/api/me/profile", { ...p, phone: "+91 98765 43210", currentLocation: "Vadodara", currentRole: "Developer", totalExperienceYears: 2, skills: ["React"] });
  for (const [k, v] of [["notice_period", "30 days"], ["current_ctc_lpa", "6"], ["work_authorization", "Indian citizen"], ["willing_to_relocate", "Yes"]]) {
    await call("PUT", `/api/me/answers/${k}`, { answer: v });
  }
  const upload = async (text) => {
    const fd = new FormData();
    fd.append("file", new Blob([`%PDF-1.4\n${text}\n%%EOF`], { type: "application/pdf" }), "Asha_CV.pdf");
    await fetch(`${BASE}/api/me/resume`, { method: "POST", headers: { cookie }, body: fd });
  };
  await upload("one");
  let r;

  console.log("\n— verified submission");
  let { app, run } = await start("ok");
  for (let i = 0; i < 60 && !run.cloudBrowser; i++) {
    await sleep(500);
    run = await get(run.id);
  }
  run = await fill(run.id);
  check(
    "ready: the form passed the readiness check",
    run.status === "awaiting_submit" && run.state === "AWAITING_APPROVAL" && run.submissionState === "READY" && run.draft.browser.readiness.ready === true,
    `${run.status} ${run.steps.at(-2)?.detail}`,
  );
  check("the approval covers one exact resume", /^[0-9a-f]{64}$/.test(run.draft.browser?.resume?.sha256 ?? ""), JSON.stringify(run.draft.browser?.resume));
  check("each answer says where it came from", (run.draft.browser?.answers ?? [{}]).every((a) => a.key && ["rule", "saved", "ai"].includes(a.how)), JSON.stringify(run.draft.browser?.answers));
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  run = await waitRun(run.id, ["done", "handoff"]);
  const s = run.submission ?? {};
  check("submitted, with the page's own words as evidence", run.status === "done" && run.submissionState === "SUBMITTED_VERIFIED" && /received your application/.test(s.evidence?.text ?? ""), JSON.stringify(s));
  check("the reference number is kept", s.evidence?.reference === "APP-4411", JSON.stringify(s.evidence));
  check(
    "the record names job, employer, method, resume, approval and time",
    s.jobId === jobs.ok && s.employer === "E2E ok" && s.method === "browser" && s.resume?.name === "Asha_CV.pdf" && s.approval?.step === "You approved the filled form" && !!s.createdAt,
    JSON.stringify(s),
  );
  r = await call("POST", `/api/me/applications/${app.id}/agent`);
  check("a sent application can't be started again", r.status === 409, String(r.status));

  console.log("\n— sign-in, with an official address");
  ({ run } = await start("mail"));
  run = await fill(run.id);
  check(
    "the sign-in page isn't taken for a form: it goes by email instead",
    run.channel === "email" && run.status === "awaiting_approval" && run.draft?.to === "careers@host.docker.internal",
    `${run.channel} ${run.status} ${run.steps.at(-1)?.detail}`,
  );
  check("the step says why and where the address is from", run.steps.some((x) => x.title === "Applying by email instead" && /sign in/i.test(x.detail) && x.data?.page?.includes("/wall/mail")));
  check("the email has a subject and a message, and nothing is sent", !!run.draft?.subject && /Regards/.test(run.draft?.body ?? "") && mails.length === 0);
  r = await call("POST", `/api/me/agent/runs/${run.id}/send`);
  check("not sent before approval", r.status === 409 && mails.length === 0, String(r.status));
  await call("POST", `/api/me/agent/runs/${run.id}/approve`, {});
  r = await call("POST", `/api/me/agent/runs/${run.id}/send`);
  check(
    "sent after approval, with the resume",
    r.data?.status === "done" && mails.length === 1 && mails[0].includes("Asha_CV.pdf") && mails[0].includes("careers@host.docker.internal"),
    `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`,
  );
  check("the server taking it isn't called verified", r.data?.submissionState === "SUBMITTED_UNVERIFIED" && r.data.submission.evidence.kind === "smtp_accepted", JSON.stringify(r.data?.submission));
  r = await call("POST", `/api/me/agent/runs/${run.id}/reconcile`, { received: true });
  check("the company's answer verifies it", r.data?.submissionState === "SUBMITTED_VERIFIED" && r.data.submission.evidence.kind === "candidate_received_confirmation", JSON.stringify(r.data).slice(0, 200));

  console.log("\n— sign-in, no address");
  ({ run } = await start("none"));
  run = await fill(run.id);
  check(
    "AUTH_REQUIRED, with the extension as the way on",
    run.status === "handoff" && run.state === "AUTH_REQUIRED" && /never signs in/.test(run.steps.at(-1).detail) && /extension/.test(run.steps.at(-1).detail),
    `${run.status} ${run.state} ${run.steps.at(-1)?.detail}`,
  );
  check("no address was made up", psql(`SELECT found_apply_email IS NULL FROM companies WHERE id = '${co("none")}'`) === "t");
  await call("POST", `/api/me/agent/runs/${run.id}/cancel`);

  console.log("\n— Submit stays off");
  ({ run } = await start("off"));
  run = await fill(run.id);
  check(
    "every field filled, Submit disabled: never offered for approval",
    run.status === "handoff" && run.stopCode === "submit_disabled" && run.state === "BLOCKED" && !run.steps.some((x) => x.data?.gate === "submit"),
    `${run.status} ${run.stopCode} ${run.steps.at(-2)?.detail}`,
  );
  await call("POST", `/api/me/agent/runs/${run.id}/cancel`);

  console.log("\n— the form's own question, asked with its options");
  ({ run } = await start("ask"));
  run = await fill(run.id);
  const q = run.steps.at(-1)?.data?.asks?.[0];
  check("asked with the form's real options", run.stopCode === "required" && q?.kind === "choice" && q.options.join() === "Vesu (main),Other", `${run.stopCode} ${JSON.stringify(run.steps.at(-1)?.data)}`);
  r = await call("POST", `/api/me/agent/runs/${run.id}/retry`, { answers: [{ question: q?.label, answer: "Goa" }] });
  check("an answer the form doesn't have is refused", r.status === 422, String(r.status));
  await call("POST", `/api/me/agent/runs/${run.id}/retry`, { answers: [{ question: q?.label, answer: "Other" }] });
  run = await waitRun(run.id, ["awaiting_submit", "handoff"]);
  check(
    "the saved answer fills it, and is marked as the candidate's own",
    run.status === "awaiting_submit" && run.draft.browser.answers.some((a) => a.label === q?.label && a.how === "saved"),
    `${run.status} ${JSON.stringify(run.draft?.browser?.answers)}`,
  );
  await upload("two");
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  run = await waitRun(run.id, ["done", "handoff"]);
  check(
    "another resume than the approved one: Submit isn't pressed",
    run.status === "handoff" && run.stopCode === "changed" && !submissions.ask && records(run.id).length === 0,
    `${run.status} ${run.stopCode} ${run.steps.at(-2)?.detail}`,
  );
  await call("POST", `/api/me/agent/runs/${run.id}/cancel`);

  console.log("\n— a question about this job only");
  ({ run } = await start("pos1"));
  run = await fill(run.id);
  const which = run.steps.at(-1)?.data?.asks?.[0];
  check("the page's own picker is asked with its options", which?.label === "Position" && which.options?.join() === "Intern (0 Years),Senior Engineer (3-6 Years)", JSON.stringify(run.steps.at(-1)?.data));
  await call("POST", `/api/me/agent/runs/${run.id}/retry`, { answers: [{ question: "Position", answer: "Intern (0 Years)" }] });
  run = await waitRun(run.id, ["awaiting_submit", "handoff"]);
  check("the answer is picked", run.status === "awaiting_submit" && run.draft.browser.labels.includes("Position"), `${run.status} ${run.steps.at(-2)?.detail}`);
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  run = await waitRun(run.id, ["done", "handoff"]);
  check("and it's what the employer gets", run.status === "done" && /name="position"\r\n\r\nIntern \(0 Years\)/.test(bodies.pos1 ?? ""), `${run.status} ${run.steps.at(-2)?.detail}`);
  r = await call("GET", "/api/me/answers");
  check("it isn't saved for other forms", !(r.data.custom ?? []).some((x) => x.question === "Position"), JSON.stringify(r.data.custom));
  ({ run } = await start("pos2"));
  run = await fill(run.id);
  check("the next job asks its own position", run.status === "handoff" && run.steps.at(-1)?.data?.asks?.[0]?.label === "Position", `${run.status} ${run.steps.at(-1)?.detail}`);
  await call("POST", `/api/me/agent/runs/${run.id}/cancel`);

  console.log("\n— a submission nobody confirmed");
  ({ app, run } = await start("quiet"));
  run = await fill(run.id);
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  run = await waitRun(run.id, ["done", "handoff"]);
  check(
    "no confirmation on the page: not counted as sent",
    run.status === "handoff" && run.submissionState === "SUBMITTED_UNVERIFIED" && run.state === "NEEDS_USER" && submissions.quiet === 1,
    `${run.status} ${run.submissionState} ${JSON.stringify(run.submission)}`,
  );
  check("the page answered: unconfirmed, not unknown", run.submission?.outcome === "unconfirmed" && run.pipelineState === "SUBMITTED_UNCONFIRMED", `${run.submission?.outcome} ${run.pipelineState}`);
  const apps = (await call("GET", "/api/me/applications")).data;
  check("the tracker doesn't say Submitted", apps.find((a) => a.id === app.id)?.status !== "Submitted");
  r = await call("POST", `/api/me/agent/runs/${run.id}/cancel`);
  check("it can't be stopped and started again before it's settled", r.status === 409, String(r.status));
  r = await call("POST", `/api/me/agent/runs/${run.id}/reconcile`, { received: false });
  check("“it didn't go through” → failed, back to the candidate", r.data?.submissionState === "FAILED" && r.data.stopCode === "not_received", JSON.stringify(r.data).slice(0, 200));
  r = await call("POST", `/api/me/agent/runs/${run.id}/confirm`);
  check(
    "then they submit it themselves: recorded as their word",
    r.data?.status === "done" && r.data.submission.evidence.kind === "candidate_statement" && r.data.submission.status === "submitted_unverified",
    JSON.stringify(r.data?.submission ?? r.data),
  );
  check("both attempts are on record", records(run.id).join() === "failed,submitted_unverified", records(run.id).join());
  ({ app, run } = await start("quiet2"));
  run = await fill(run.id);
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  run = await waitRun(run.id, ["done", "handoff"]);
  r = await call("POST", `/api/me/agent/runs/${run.id}/reconcile`, { received: true });
  check("“the confirmation arrived” → verified and done", r.data?.status === "done" && r.data.submissionState === "SUBMITTED_VERIFIED" && submissions.quiet2 === 1, JSON.stringify(r.data?.submission ?? r.data));

  console.log("\n— every state change is on record");
  const log = (await call("GET", `/api/me/agent/runs/${run.id}/transitions`)).data?.transitions ?? [];
  const path = (subject) => log.filter((t) => t.subject === subject).map((t) => t.newState).join(" > ");
  check(
    "the run's whole lifecycle, in order",
    path("run").includes("awaiting_approval > browser:fill > awaiting_submit > browser:submit > browser:submitting") && path("run").endsWith(" > done"),
    path("run"),
  );
  check("the submission's: sending, unconfirmed, then verified", path("submission") === "submitting > submitted_unverified > submitted_verified", path("submission"));
  check("the browser's pipeline, fill and submit", /FORM_REACHED.*FILLED.*VALIDATED/.test(path("worker")) && path("worker").includes("SUBMITTING"), path("worker"));
  check(
    "each row: application, previous state, time, execution and proof",
    log.length > 0 && log.every((t) => t.applicationId === app.id && t.at && t.executionId && t.newState) && log.filter((t) => t.subject === "run").slice(1).every((t, i) => t.prevState === log.filter((x) => x.subject === "run")[i].newState),
    (() => {
      const runs = log.filter((x) => x.subject === "run");
      const i = runs.findIndex((t, k) => k > 0 && t.prevState !== runs[k - 1].newState);
      if (i > 0) return `row ${i}: ${runs[i - 1].newState} then ${runs[i].prevState} → ${runs[i].newState}`;
      const bad = log.find((t) => !(t.applicationId === app.id && t.at && t.executionId && t.newState));
      return bad ? `incomplete row: ${JSON.stringify(bad)}` : JSON.stringify(log.slice(0, 3));
    })(),
  );
  check("evidence references point at the steps and the submission", log.some((t) => /^agent_steps\//.test(t.evidenceRef ?? "")) && log.some((t) => /^submissions\//.test(t.evidenceRef ?? "")));
  check("the reason a run stopped is kept", log.some((t) => t.subject === "run" && /handoff/.test(t.newState) && t.reason), JSON.stringify(log.filter((t) => /handoff/.test(t.newState))));
  check("someone else's run: not found", (await call("GET", `/api/me/agent/runs/00000000-0000-4000-8000-000000000000/transitions`)).status === 404);

  console.log("\n— the API doesn't take the worker's word for it");
  // This run is held by the script: to the real worker it looks claimed.
  const id = (await start("gate")).run.id;
  toBrowser(id, "fill");
  // A status and the steps that explain it are written together (the status
  // race in PRODUCTION-READINESS-AUDIT.md, D): while step writes are held
  // back by a lock, the run must not show its new status either.
  const lock = spawn("docker", ["compose", "exec", "-T", "db", "psql", "-U", "matrix", "-tA", "-c", "BEGIN; LOCK TABLE agent_steps IN EXCLUSIVE MODE; SELECT pg_sleep(5); COMMIT;"], { stdio: "ignore" });
  const unlocked = new Promise((ok) => lock.on("exit", ok));
  const held = () => psql(`SELECT count(*) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE c.relname = 'agent_steps' AND l.mode = 'ExclusiveLock' AND l.granted`) === "1";
  for (let i = 0; i < 40 && !held(); i++) await sleep(250);
  const lockHeld = held();
  const sent = asWorker("POST", `/api/worker/runs/${id}/result`, { outcome: "filled", filled: [{ label: "Full name", key: "full_name" }] });
  await sleep(1000);
  const during = await get(id);
  await sent;
  await unlocked;
  run = await get(id);
  check(
    "a run never shows a new status without the steps that explain it",
    lockHeld && during.status === "browser" && run.status === "handoff" && run.steps.at(-1)?.title === "Over to you",
    `lock held: ${lockHeld}; while steps were held back: ${during.status}; after: ${run.status} “${run.steps.at(-1)?.title}”`,
  );
  check("“filled” without a passed readiness check never reaches approval", run.status === "handoff" && run.stopCode === "unchecked", `${run.status} ${run.stopCode}`);
  toBrowser(id, "submit");
  r = await asWorker("POST", `/api/worker/runs/${id}/submitting`);
  check("no approval on record: not submitted", r.status === 409 && records(id).length === 0 && (await get(id)).status === "handoff", `${r.status} ${JSON.stringify(r.data)}`);
  // The browser was lost before it pressed Submit, on every attempt (ATS
  // audit, 22 Dec 2026): the run goes back to the candidate, nothing sent.
  psql(`UPDATE agent_runs SET status = 'browser', browser_task = 'submit', browser_claimed_at = now() - interval '10 minutes', browser_attempts = 3 WHERE id = '${id}'`);
  run = await waitRun(id, (x) => x.status === "handoff", 20_000);
  check("a browser lost before Submit, every attempt: handed back, nothing sent", run.stopCode === "browser_failed" && records(id).length === 0, `${run.status} ${run.stopCode} ${records(id)}`);
  psql(`INSERT INTO agent_steps (run_id, seq, kind, title) SELECT '${id}', max(seq) + 1, 'act', 'You approved the filled form' FROM agent_steps WHERE run_id = '${id}'`);
  toBrowser(id, "submit");
  const both = await Promise.all([1, 2, 3].map(() => asWorker("POST", `/api/worker/runs/${id}/submitting`)));
  check("three at once: one may press Submit", both.map((x) => x.status).sort().join() === "200,409,409" && records(id).join() === "submitting", `${both.map((x) => x.status)} ${records(id)}`);
  check("its state is SUBMITTING", (await get(id)).state === "SUBMITTING");
  await asWorker("POST", `/api/worker/runs/${id}/result`, { outcome: "submitted", reason: "done" });
  run = await get(id);
  check("“submitted” without evidence is unverified", run.status === "handoff" && run.submissionState === "SUBMITTED_UNVERIFIED", `${run.status} ${run.submissionState}`);
  toBrowser(id, "submit");
  r = await asWorker("POST", `/api/worker/runs/${id}/submitting`);
  check("and it isn't submitted a second time", r.status === 409 && records(id).length === 1, `${r.status} ${records(id)}`);
  psql(`UPDATE submissions SET status = 'submitting', outcome = NULL WHERE run_id = '${id}'`);
  toBrowser(id, "submitting", "now() - interval '10 minutes'");
  run = await waitRun(id, (x) => x.status === "handoff", 20_000);
  check(
    "a browser lost after Submit: outcome unknown, not unconfirmed",
    run.submissionState === "OUTCOME_UNKNOWN" && run.pipelineState === "SUBMISSION_UNKNOWN" && run.submission?.outcome === "unknown" && run.stopCode === "unconfirmed",
    `${run.status} ${run.submissionState} ${run.pipelineState} ${run.submission?.outcome}`,
  );
  // the page broke after the press: the worker says it can't tell
  psql(`UPDATE submissions SET status = 'submitting', outcome = NULL WHERE run_id = '${id}'`);
  toBrowser(id, "submitting");
  await asWorker("POST", `/api/worker/runs/${id}/result`, { outcome: "unknown", reason: "The page didn't load or respond as expected (net::ERR_CONNECTION_RESET)." });
  run = await get(id);
  check("a page that broke after Submit: outcome unknown", run.status === "handoff" && run.submission?.outcome === "unknown" && run.pipelineState === "SUBMISSION_UNKNOWN", `${run.status} ${run.submission?.outcome} ${run.pipelineState}`);
  toBrowser(id, "submit");
  r = await asWorker("POST", `/api/worker/runs/${id}/submitting`);
  check("an unknown outcome is never pressed again", r.status === 409 && records(id).length === 1, `${r.status} ${records(id)}`);

  console.log("\n— email cut off while sending");
  ({ run } = await start("email"));
  await call("POST", `/api/me/agent/runs/${run.id}/approve`, {});
  hangUp = true;
  const before = mails.length;
  r = await call("POST", `/api/me/agent/runs/${run.id}/send`);
  hangUp = false;
  check(
    "may have gone out: unverified, the candidate is asked",
    r.data?.status === "handoff" && r.data.stopCode === "unconfirmed" && r.data.submissionState === "OUTCOME_UNKNOWN" && r.data.submission?.outcome === "unknown",
    `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`,
  );
  r = await call("POST", `/api/me/agent/runs/${run.id}/send`);
  check("not sent again until they answer", r.status === 409 && mails.length === before + 1, `${r.status} ${mails.length - before}`);
  await call("POST", `/api/me/agent/runs/${run.id}/reconcile`, { received: false });
  r = await call("POST", `/api/me/agent/runs/${run.id}/send`);
  check("“it didn't go out” → sent once more", r.data?.status === "done" && mails.length === before + 2, `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);

  console.log("\n— cut off by a restart");
  psql(`UPDATE submissions SET status = 'submitting', outcome = NULL WHERE run_id = '${run.id}' AND status = 'submitted_unverified'`);
  psql(`UPDATE agent_runs SET status = 'handoff', draft = draft || '{"sending": true}' WHERE id = '${run.id}'`);
  compose("restart", "api");
  for (let i = 0; i < 60; i++) {
    if ((await fetch(`${BASE}/api/health`).catch(() => null))?.ok) break;
    await sleep(500);
  }
  run = await get(run.id);
  check(
    "an email cut off by a restart is settled by the candidate, not resent",
    run.stopCode === "unconfirmed" && run.submissionState === "OUTCOME_UNKNOWN" && run.submission?.outcome === "unknown" && !("sending" in run.draft) && mails.length === before + 2,
    `${run.stopCode} ${run.submissionState}`,
  );

  console.log("\n— the database goes away");
  compose("stop", "db");
  r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(45_000) }).catch((e) => ({ status: 0, e }));
  const down = r.status ? await r.json().catch(() => ({})) : {};
  check("health says unavailable (503), not a server bug (500)", r.status === 503 && down.database === "unavailable", `${r.status} ${JSON.stringify(down)}`);
  compose("start", "db");
  let back = false;
  for (let i = 0; i < 60 && !back; i++) {
    back = !!(await fetch(`${BASE}/api/health`).catch(() => null))?.ok;
    if (!back) await sleep(500);
  }
  check("and healthy again once it's back, without restarting the API", back);

  console.log("\n— SMTP checks");
  check("admin only", (await call("GET", "/api/admin/smtp")).status === 401);
  psql("DELETE FROM smtp_tests");
  r = await admin("GET", "/api/admin/smtp");
  check(
    "configured and connected; no login in the settings; delivery not proven",
    r.data?.SMTP_CONFIGURED === true && r.data.SMTP_CONNECTION_VALID === true && r.data.SMTP_AUTHENTICATED === null && r.data.SMTP_TEST_DELIVERY_SUCCESSFUL === false,
    JSON.stringify(r.data),
  );
  r = await admin("POST", "/api/admin/smtp/test", { to: "operator@example.com" });
  const code = /MATRIX email test ([0-9a-f]{8})/.exec(mails.at(-1) ?? "")?.[1];
  check("test email with an attachment; its code isn't in the reply", r.data?.acceptedByServer === true && !!code && mails.at(-1).includes("test.txt") && !JSON.stringify(r.data).includes(code), JSON.stringify(r.data));
  check("the server taking it isn't delivery", (await admin("GET", "/api/admin/smtp")).data.SMTP_TEST_DELIVERY_SUCCESSFUL === false);
  check("a wrong code proves nothing", (await admin("POST", "/api/admin/smtp/confirm", { code: "00000000" })).status === 404);
  await admin("POST", "/api/admin/smtp/confirm", { code });
  check("the code from the inbox does", (await admin("GET", "/api/admin/smtp")).data.SMTP_TEST_DELIVERY_SUCCESSFUL === true);

  console.log("\n— nightly readiness audit");
  const sentBefore = JSON.stringify(submissions);
  psql(`UPDATE companies SET found_apply_email = NULL, found_apply_email_at = NULL WHERE id = '${co("mail")}'`);
  psql("DELETE FROM form_canaries");
  compose("restart", "worker");
  let report;
  for (let i = 0; i < 180; i++) {
    report = (await admin("GET", "/api/admin/readiness")).data;
    if (report.notChecked.jobs === 0) break;
    await sleep(1000);
  }
  const by = Object.fromEntries(report.byCompany.map((c) => [c.company.split("-").pop(), c]));
  check("every company checked, each job counted once", report.notChecked.jobs === 0 && report.jobs === 11 && report.companies === 11, JSON.stringify(report).slice(0, 400));
  check("ready forms are ready", by.ok?.status === "ready" && by.quiet?.status === "ready", JSON.stringify(by.ok));
  check("a dead Submit button is blocked", by.off?.status === "blocked" && by.off.codes.includes("submit_disabled") && report.submitButtonFailures === 1, JSON.stringify(by.off));
  check("a question only the candidate can answer", by.ask?.status === "needs_answers" && by.pos1?.status === "needs_answers", JSON.stringify(by.ask));
  check("a sign-in without an address", by.none?.status === "auth_required", JSON.stringify(by.none));
  check("a sign-in with one is an email route now", by.mail?.status === "email" && psql(`SELECT found_apply_email FROM companies WHERE id = '${co("mail")}'`) === "careers@host.docker.internal", JSON.stringify(by.mail));
  check("percentages of unique jobs", report.authRequired.percent === 9.1 && report.email.jobs === 2, JSON.stringify([report.authRequired, report.email]));
  check("the audit submitted nothing", JSON.stringify(submissions) === sentBefore, JSON.stringify(submissions));
  check("no employer saw the made-up profile", !mails.some((m) => /Matrix Canary/.test(m)));

  const ex = (await call("GET", "/api/me/export")).data;
  check("the data export has the submissions", ex.submissions?.length >= 6, String(ex.submissions?.length));
  await call("DELETE", "/api/me", { password: "correct horse battery" });
  check("and they go with the account", psql("SELECT count(*) FROM submissions") === "0", psql("SELECT count(*) FROM submissions"));
} catch (e) {
  failures.push(`stopped: ${e.stack}`);
} finally {
  try {
    psql(`DELETE FROM companies WHERE id LIKE 'e2e-%'`);
  } catch {}
  site.close();
  smtp.close();
}
console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) console.log("\nFailures:\n- " + failures.join("\n- "));
process.exit(failures.length ? 1 : 0);
