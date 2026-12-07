/**
 * Phase H: consent, limits, audit trail, metrics and screenshot retention.
 *
 *   ADMIN_TOKEN=e2e-admin-token-0123456789 docker compose up -d
 *   node scripts/limits-e2e.mjs
 *
 * Uses `docker compose exec` (psql, and the API container's filesystem) to
 * set up test companies and an old screenshot.
 */
import { execFileSync } from "node:child_process";

const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
const ADMIN = process.env.ADMIN_TOKEN ?? "e2e-admin-token-0123456789";
let passed = 0;
const failures = [];
const check = (name, cond, detail = "") => {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
const dc = (...args) => execFileSync("docker", ["compose", ...args], { encoding: "utf8" }).trim();
const psql = (sql) => dc("exec", "-T", "db", "psql", "-U", "matrix", "-tA", "-c", sql);
async function waitRun(id, statuses) {
  for (let i = 0; i < 80; i++) {
    const run = (await call("GET", `/api/me/agent/runs/${id}`)).data;
    if (statuses.includes(run.status)) return run;
    await sleep(300);
  }
}

const CO = `e2e-limits-${Date.now()}`;
const company = (id, email) =>
  psql(
    `INSERT INTO companies (id, name, initials, tint, website, career_page_status, industry, presence, headquarters, description, verified_on, city, apply_email) ` +
      `VALUES ('${id}', 'Limits Test ${id.slice(-4)}', 'LT', '#64748b', 'https://example.com', 'not_verified', 'Software', 'Office', 'Vadodara', 'Test company.', current_date, 'Vadodara', ${email ? `'${email}'` : "NULL"})`,
  );
const job = (co, n) =>
  psql(
    `INSERT INTO jobs (id, company_id, title, category, job_type, work_mode, location, experience_min, experience_max, summary, source_url, posted_at, first_discovered_at, last_checked_at, status, verification) ` +
      `VALUES ('${co}-${n}', '${co}', 'Developer ${n}', 'Engineering', 'Full-time', 'On-site', 'Vadodara', 0, 5, 'Test job.', 'https://example.com/jobs/${n}', now(), now(), now(), 'open', 'live') RETURNING id`,
  ).split("\n")[0];

try {
  company(`${CO}-a`, "careers@limits-a.example");
  company(`${CO}-b`, null);
  const mailJob = job(`${CO}-a`, 1);
  const pageJobs = [1, 2, 3, 4].map((n) => job(`${CO}-b`, n));

  const email = `limits-${Date.now()}@example.com`;
  let r = await call("POST", "/api/auth/signup", { fullName: "Asha Patel", email, password: "correct horse battery" });
  check("signup", r.status === 201);
  r = await call("GET", "/api/me/profile");
  await call("PUT", "/api/me/profile", { ...r.data, phone: "+91 98765 43210", currentLocation: "Vadodara", currentRole: "Developer", totalExperienceYears: 2, skills: ["React"] });
  for (const [k, v] of [["notice_period", "30 days"], ["current_ctc_lpa", "6"], ["work_authorization", "Indian citizen"], ["willing_to_relocate", "Yes"]]) {
    await call("PUT", `/api/me/answers/${k}`, { answer: v });
  }
  const fd = new FormData();
  fd.append("file", new Blob(["%PDF-1.4\n%%EOF"], { type: "application/pdf" }), "Asha_CV.pdf");
  await fetch(`${BASE}/api/me/resume`, { method: "POST", headers: { cookie }, body: fd });

  /* consent */
  r = await call("GET", "/api/me/settings");
  check("AI writing help off by default", r.data.aiDrafts === false);
  await call("PUT", "/api/me/settings", { ...r.data, aiDrafts: true });
  await call("PUT", "/api/me/settings", { ...r.data, aiDrafts: false });
  r = await call("GET", "/api/me/audit");
  const actions = () => r.data.map((e) => e.action);
  check("consent given and withdrawn are recorded", actions().includes("ai_consent_given") && actions().includes("ai_consent_withdrawn"));

  /* audit trail of an email application */
  let app = (await call("POST", "/api/me/applications", { jobId: mailJob })).data;
  r = await call("POST", `/api/me/applications/${app.id}/agent`);
  let run = await waitRun(r.data.id, ["awaiting_approval", "needs_input", "failed"]);
  check("email run reaches approval", run?.status === "awaiting_approval", `${run?.status} ${run?.steps.at(-1)?.title}`);
  r = await call("POST", `/api/me/agent/runs/${run.id}/approve`, {});
  check("approved", r.status === 200, JSON.stringify(r.data));
  r = await call("POST", `/api/me/agent/runs/${run.id}/confirm`);
  check("confirmed sent", r.status === 200, JSON.stringify(r.data));
  r = await call("GET", "/api/me/audit");
  const sent = r.data.find((e) => e.action === "application_sent");
  check("audit: run started, approved, sent", ["agent_started", "agent_approved", "application_sent"].every((a) => actions().includes(a)), actions().join(","));
  check("audit says what went where", sent?.detail.target === "careers@limits-a.example" && sent.detail.by === "candidate" && sent.detail.runId === run.id, JSON.stringify(sent));
  check("audit: the AI draft decision is recorded only with consent", !actions().includes("ai_draft"));

  /* per-company limit: 3 applications sent to one company in 30 days */
  for (const jobId of pageJobs.slice(0, 3)) {
    app = (await call("POST", "/api/me/applications", { jobId })).data;
    await call("PATCH", `/api/me/applications/${app.id}`, { status: "Submitted" });
  }
  app = (await call("POST", "/api/me/applications", { jobId: pageJobs[3] })).data;
  r = await call("POST", `/api/me/applications/${app.id}/agent`);
  check("4th application to one company in 30 days is held back", r.status === 429 && /3 times in the last 30 days/.test(r.data?.error?.message ?? ""), JSON.stringify(r.data));
  r = await call("GET", "/api/me/audit");
  check("limit hit recorded", r.data.some((e) => e.action === "limit_hit" && e.detail.limit === "per_company"));

  /* data export carries the audit log */
  const exp = await fetch(`${BASE}/api/me/export`, { headers: { cookie } }).then((x) => x.json());
  check("export includes the audit log and extension status", Array.isArray(exp.auditLog) && exp.auditLog.length >= 5 && exp.browserExtension?.connected === false);

  /* metrics */
  r = await call("GET", "/api/admin/metrics");
  check("metrics need the admin token", r.status === 401 || r.status === 404);
  r = await call("GET", "/api/admin/metrics?days=1", undefined, { "x-admin-token": ADMIN });
  check(
    "metrics: funnel, channels, limits",
    r.status === 200 && r.data.funnel.started >= 1 && r.data.funnel.sent >= 1 && r.data.sentBy.candidate >= 1 && r.data.limitsHit.per_company >= 1 && r.data.runs.byChannel.email >= 1,
    JSON.stringify(r.data).slice(0, 300),
  );

  /* screenshot retention: 30 days after a run ends */
  const shotRun = run.id;
  psql(`INSERT INTO agent_steps (run_id, seq, kind, title, data) SELECT '${shotRun}', MAX(seq) + 1, 'observe', 'Old screenshot', '{"shot": true}' FROM agent_steps WHERE run_id = '${shotRun}'`);
  const seq = psql(`SELECT MAX(seq) FROM agent_steps WHERE run_id = '${shotRun}'`);
  const dir = `/data/uploads/shots/${shotRun}`;
  dc("exec", "-T", "api", "sh", "-c", `mkdir -p ${dir} && printf '\\377\\330\\377' > ${dir}/${seq}.jpg`);
  r = await fetch(`${BASE}/api/me/agent/runs/${shotRun}/shots/${seq}`, { headers: { cookie } });
  check("fresh screenshot is served", r.status === 200);
  await call("POST", "/api/admin/retention", undefined, { "x-admin-token": ADMIN });
  r = await fetch(`${BASE}/api/me/agent/runs/${shotRun}/shots/${seq}`, { headers: { cookie } });
  check("a run that ended today keeps its screenshots", r.status === 200);
  psql(`UPDATE agent_runs SET finished_at = now() - interval '31 days' WHERE id = '${shotRun}'`);
  r = await call("POST", "/api/admin/retention", undefined, { "x-admin-token": ADMIN });
  check("retention removes screenshots after 30 days", r.status === 200 && r.data.runsPurged >= 1, JSON.stringify(r.data));
  r = await fetch(`${BASE}/api/me/agent/runs/${shotRun}/shots/${seq}`, { headers: { cookie } });
  const step = (await call("GET", `/api/me/agent/runs/${shotRun}`)).data.steps.find((s) => s.seq === Number(seq));
  check("file gone, step marked", r.status === 404 && step.data?.shotPurged === true, JSON.stringify(step?.data));

  /* account deletion keeps an anonymous record only */
  const userId = psql(`SELECT id FROM users WHERE email = '${email}'`);
  await call("DELETE", "/api/me", { password: "correct horse battery" });
  check("deleting the account removes the person from the log", psql(`SELECT count(*) FROM audit_log WHERE user_id = '${userId}'`) === "0");
  check("and clears the details of their entries", psql(`SELECT count(*) FROM audit_log WHERE detail->>'runId' = '${run.id}'`) === "0");
} finally {
  try {
    psql(`DELETE FROM companies WHERE id IN ('${CO}-a', '${CO}-b')`);
  } catch {}
}

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
process.exit(0);
