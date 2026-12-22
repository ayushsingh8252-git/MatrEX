/**
 * Operations alerts end to end, with a stand-in webhook: every alert the API
 * sends must arrive, say what is wrong, carry no candidate's personal data,
 * and be followed by "resolved" when the problem goes away.
 *
 *   1. the test alert (POST /api/admin/alerts/test) is delivered
 *   2. beta feedback: the operator hears that it arrived, not what it says;
 *      the admin inbox shows it and a reply reaches the student
 *   3. the cloud browser stops polling (worker container stopped) → alert,
 *      started again → resolved
 *   4. a submission whose outcome is unknown → one alert naming the run
 *   5. the database stops → alert from memory; back → resolved
 *
 * Needs a stack started with ALERT_WEBHOOK_URL=http://host.docker.internal:18095/hook,
 * ALERT_INTERVAL_SECS=5, ALERT_WORKER_OFFLINE_SECS=30, ADMIN_TOKEN, and the
 * worker profile; COMPOSE_PROJECT_NAME names it (containers <project>-worker-1, <project>-db-1).
 *
 * Usage: node scripts/ops-e2e.mjs [baseUrl]
 */
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";

const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
const ORIGIN = process.env.SMOKE_ORIGIN ?? "http://localhost:5173";
const ADMIN = process.env.ADMIN_TOKEN ?? "e2e-admin-token-0123456789";
const PROJECT = process.env.COMPOSE_PROJECT_NAME ?? "mxall-ops-e2e";
let passed = 0;
const failures = [];

function check(name, cond, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

/* ----------------------------------------------------- stand-in webhook */
const received = [];
const hook = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    try {
      received.push({ at: Date.now(), path: req.url, ...JSON.parse(body) });
    } catch {
      received.push({ at: Date.now(), path: req.url, raw: body });
    }
    res.writeHead(200).end("ok");
  });
});
await new Promise((r) => hook.listen(18095, "0.0.0.0", r));

/** Waits for a webhook message matching `re` that arrived after `since`. */
async function waitFor(re, since, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const m = received.find((x) => x.at >= since && re.test(x.text ?? ""));
    if (m) return m;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

async function call(method, path, { json, cookie, admin } = {}) {
  const headers = { origin: ORIGIN };
  if (cookie) headers.cookie = cookie;
  if (admin) headers["x-admin-token"] = ADMIN;
  if (json !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, data: type.includes("json") ? await res.json() : await res.text(), setCookie: res.headers.get("set-cookie") };
}

const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const psql = (sql) => docker("exec", `${PROJECT}-db-1`, "psql", "-U", "matrix", "-d", "matrix", "-tAc", sql).trim();

async function waitHealthy(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if ((await fetch(`${BASE}/api/health`)).status === 200) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

try {
  /* 1. test alert */
  let t0 = Date.now();
  let r = await call("POST", "/api/admin/alerts/test");
  check("test alert needs the admin token", r.status === 401, String(r.status));
  r = await call("POST", "/api/admin/alerts/test", { admin: true });
  check("test alert says it was delivered", r.status === 200 && r.data.ok === true && r.data.delivered.some((d) => d.channel === "webhook" && d.ok), JSON.stringify(r.data));
  let m = await waitFor(/Test alert/, t0, 5000);
  check("…and it arrived at the webhook", m && /^\[MATRIX [^\]]+\] TEST: /.test(m.text) && m.content === m.text, JSON.stringify(m));

  /* 2. a closed beta: this stack lets only @example.com sign up */
  const outsider = `ops-${Date.now()}@not-invited.test`;
  r = await call("POST", "/api/auth/signup", { json: { fullName: "Not Invited", email: outsider, password: "ops test password 1" } });
  check("a sign-up not on SIGNUP_ALLOWED_EMAILS is refused, and told why", r.status === 403 && /closed beta/.test(r.data?.error?.message ?? ""), `${r.status} ${JSON.stringify(r.data)}`);
  r = await call("POST", "/api/auth/signup", { json: { fullName: "Look Alike", email: `ops-${Date.now()}@evilexample.com`, password: "ops test password 1" } });
  check("…and so is a look-alike of a listed domain", r.status === 403, String(r.status));
  check("…and no account was made", psql(`SELECT count(*) FROM users WHERE email IN ('${outsider}') OR email LIKE '%@evilexample.com'`) === "0");

  /* 3. feedback */
  const email = `ops-${Date.now()}@example.com`;
  r = await call("POST", "/api/auth/signup", { json: { fullName: "Ops Student", email, password: "ops test password 1" } });
  const cookie = r.setCookie?.split(";")[0];
  check("a student on the list signs up", r.status === 201 && cookie, String(r.status));
  const secret = "my phone is 98765 43210 and the form ate my answers";
  t0 = Date.now();
  r = await call("POST", "/api/me/feedback", { json: { kind: "problem", message: secret, page: "/applications" }, cookie });
  const fb = r.data;
  check("feedback sent", r.status === 200 && fb.status === "new", JSON.stringify(r.data));
  m = await waitFor(/New beta feedback/, t0, 5000);
  check("the operator hears feedback arrived", m && m.text.includes("(problem)") && m.text.includes(fb.id), JSON.stringify(m));
  check("…but not what it says", m && !m.text.includes("98765") && !m.text.includes("form ate") && !m.text.includes(email));
  r = await call("GET", "/api/admin/feedback?status=new", { admin: true });
  const row = r.data.feedback?.find((f) => f.id === fb.id);
  check("admin inbox shows it, with who sent it", r.status === 200 && row?.message === secret && row?.from === email && row?.page === "/applications", JSON.stringify(row));
  r = await call("PATCH", `/api/admin/feedback/${fb.id}`, { json: { status: "resolved", reply: "Fixed, thanks!" }, admin: true });
  check("operator marks it done with a reply", r.status === 200);
  r = await call("PATCH", `/api/admin/feedback/${fb.id}`, { json: { status: "lost" }, admin: true });
  check("an unknown status is refused", r.status === 422);
  r = await call("PATCH", "/api/admin/feedback/00000000-0000-0000-0000-000000000000", { json: { status: "seen" }, admin: true });
  check("unknown feedback 404", r.status === 404);
  r = await call("GET", "/api/me/feedback", { cookie });
  check("the student sees the reply", r.data[0]?.status === "resolved" && r.data[0]?.reply === "Fixed, thanks!");

  /* 4. worker stops polling */
  r = await call("GET", "/api/admin/alerts", { admin: true });
  check("alerts overview lists the webhook channel", r.status === 200 && r.data.channels.includes("webhook") && r.data.intervalSecs === 5, JSON.stringify(r.data).slice(0, 200));
  t0 = Date.now();
  docker("stop", `${PROJECT}-worker-1`);
  m = await waitFor(/CRITICAL: The cloud browser hasn't asked for work/, t0, 75_000);
  check("worker stopped → critical alert within 75 s", m, `${received.length} messages`);
  await new Promise((res) => setTimeout(res, 2000)); // the row is updated just after sending
  r = await call("GET", "/api/admin/alerts", { admin: true });
  const open = r.data.alerts?.find((a) => a.key === "worker_offline");
  check("…and it is open in the admin overview", open && open.resolvedAt === null && open.sends === 1, JSON.stringify(open));
  await new Promise((res) => setTimeout(res, 12_000));
  check("…sent once, not every round", received.filter((x) => x.at >= t0 && /cloud browser hasn't asked/.test(x.text)).length === 1);
  t0 = Date.now();
  docker("start", `${PROJECT}-worker-1`);
  m = await waitFor(/RESOLVED: No longer seen: The cloud browser/, t0, 60_000);
  check("worker back → resolved", m);

  /* 5. a submission nobody can confirm */
  r = await call("GET", "/api/jobs");
  const job = r.data.find((j) => j.status === "open");
  r = await call("POST", "/api/me/applications", { json: { jobId: job.id }, cookie });
  const app = r.data;
  r = await call("POST", `/api/me/applications/${app.id}/agent`, { cookie });
  const run = r.data.id;
  t0 = Date.now();
  psql(
    `INSERT INTO submissions (user_id, application_id, run_id, job_id, employer, application_url, ats, method, approval, status, outcome, failure_reason) ` +
      `SELECT user_id, application_id, id, 'ops-job', 'Ops Test Employer', 'http://ops.test/apply', 'custom', 'browser', '{}'::jsonb, 'submitted_unverified', 'unknown', 'The browser went quiet after pressing Submit.' FROM agent_runs WHERE id = '${run}'`,
  );
  m = await waitFor(/outcome is unknown/, t0, 20_000);
  check("unknown submission → alert naming the run", m && m.text.includes(run), JSON.stringify(m));
  check("…without the candidate's details", m && !m.text.includes(email) && !m.text.includes("Ops Student"));
  await new Promise((res) => setTimeout(res, 12_000));
  check("…sent once only", received.filter((x) => x.at >= t0 && /outcome is unknown/.test(x.text)).length === 1);

  /* 6. database stops */
  t0 = Date.now();
  docker("stop", `${PROJECT}-db-1`);
  m = await waitFor(/CRITICAL: The database isn't answering/, t0, 90_000);
  check("database stopped → critical alert", m);
  r = await fetch(`${BASE}/api/health`).catch(() => null);
  check("health says 503 while it is down", r?.status === 503, String(r?.status));
  t0 = Date.now();
  docker("start", `${PROJECT}-db-1`);
  m = await waitFor(/RESOLVED: The database is answering again/, t0, 90_000);
  check("database back → resolved", m);
  check("API healthy again", await waitHealthy(30_000));

  /* nothing personal in any alert */
  const all = received.map((x) => x.text ?? "").join("\n");
  check("no alert carried the student's email, name or message", !all.includes(email) && !all.includes("Ops Student") && !all.includes("98765"));

  await call("DELETE", "/api/me", { json: { password: "ops test password 1" }, cookie });
} catch (e) {
  check("ops e2e ran to the end", false, e.stack ?? String(e));
} finally {
  hook.close();
}

console.log(`\nwebhook messages:\n${received.map((x) => `  ${new Date(x.at).toISOString()}  ${x.text}`).join("\n")}`);
console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
