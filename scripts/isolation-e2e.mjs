/**
 * Student isolation: one student can never read, change or act on another's
 * data. Student A creates one of everything; student B (signed in, with an
 * extension code of their own) tries every route that takes an id with A's
 * ids, and must get "not found" every time. Then A's data is checked to be
 * unchanged, and B's lists and data export to hold nothing of A's.
 *
 * Usage: node scripts/isolation-e2e.mjs [baseUrl]   (default http://localhost:8080)
 * Needs a stack with at least one open job (the seed has them).
 */
const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
const ORIGIN = process.env.SMOKE_ORIGIN ?? "http://localhost:5173";
let passed = 0;
const failures = [];

function check(name, cond, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

/** A signed-in student: `call(method, path, body)` with their cookie. */
async function student(name) {
  const email = `iso-${name.toLowerCase()}-${Date.now()}@example.com`;
  const password = "isolation test password";
  let cookie = "";
  async function call(method, path, body, headers = {}) {
    const h = { origin: ORIGIN, ...headers };
    if (cookie) h.cookie = cookie;
    if (body !== undefined) h["content-type"] = "application/json";
    const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get("set-cookie");
    if (set && !headers.authorization) cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
    const type = res.headers.get("content-type") ?? "";
    const data = type.includes("json") ? await res.json() : await res.text();
    return { status: res.status, data };
  }
  const r = await call("POST", "/api/auth/signup", { fullName: `Student ${name}`, email, password });
  check(`student ${name} signs up`, r.status === 201, String(r.status));
  return { email, password, call, get cookie() { return cookie; } };
}

const A = await student("A");
const B = await student("B");

/* ---------------------------------------------------- A's data, one of each */
let r = await A.call("GET", "/api/me/profile");
await A.call("PUT", "/api/me/profile", { ...r.data, phone: "+91 98765 43210", currentRole: "Backend Developer", totalExperienceYears: 2, skills: ["Rust", "SQL"], currentLocation: "Pune" });
await A.call("PUT", "/api/me/answers/notice_period", { answer: "30 days" });
await A.call("PUT", "/api/me/goals", { targetRole: "Backend Engineer", targetSalaryLpa: 12, timeline: "3_months", openToRelocate: false });
{
  const form = new FormData();
  form.append("file", new Blob(["%PDF-1.4\n% isolation resume of student A\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"], { type: "application/pdf" }), "A_Resume.pdf");
  const res = await fetch(`${BASE}/api/me/resume`, { method: "POST", headers: { origin: ORIGIN, cookie: A.cookie }, body: form });
  check("A uploads a resume", res.status === 200, String(res.status));
}
const jobs = (await A.call("GET", "/api/jobs")).data;
const open = (Array.isArray(jobs) ? jobs : jobs.jobs ?? []).filter((j) => j.status === "open");
check("there are open jobs to apply to", open.length >= 2, String(open.length));
r = await A.call("POST", "/api/me/applications", { jobId: open[0].id });
const appA = r.data;
check("A tracks an application", r.status === 201 || r.status === 200, String(r.status));
r = await A.call("POST", `/api/me/applications/${appA.id}/agent`);
const runA = r.data;
check("A starts an agent run", r.status === 201, String(r.status));
await A.call("PUT", `/api/me/saved/${open[1].id}`);
r = await A.call("POST", "/api/me/feedback", { kind: "problem", message: "A's private note" });
const feedbackA = r.data;
const memoryA = (await A.call("GET", "/api/me/memory")).data.facts ?? [];
check("A has something remembered", memoryA.length > 0, String(memoryA.length));
// give the run a moment to settle on its first stop
await new Promise((res) => setTimeout(res, 3000));
const runBefore = (await A.call("GET", `/api/me/agent/runs/${runA.id}`)).data;

/* ------------------------------------------- B tries everything with A's ids */
r = await B.call("POST", "/api/me/extension/token");
const tokenB = r.data.token;
check("B has an extension code", r.status === 200 && typeof tokenB === "string", String(r.status));
const ext = (method, path, body) => B.call(method, path, body, { authorization: `Bearer ${tokenB}` });

const app = appA.id;
const run = runA.id;
const attempts = [
  ["PATCH", `/api/me/applications/${app}`, { status: "Rejected", note: "B was here" }],
  ["DELETE", `/api/me/applications/${app}`],
  ["GET", `/api/me/applications/${app}/pack`],
  ["GET", `/api/me/applications/${app}/agent`],
  ["POST", `/api/me/applications/${app}/agent`],
  ["GET", `/api/me/applications/${app}/tailor`],
  ["POST", `/api/me/applications/${app}/tailor`, { ai: false }],
  ["PUT", `/api/me/applications/${app}/tailor/choose`, { chosen: true }],
  ["POST", `/api/me/applications/${app}/tailor/change`, { instruction: "shorter" }],
  ["GET", `/api/me/applications/${app}/tailor/file`],
  ["GET", `/api/me/applications/${app}/cover-letter`],
  ["POST", `/api/me/applications/${app}/cover-letter`, { ai: false }],
  ["PUT", `/api/me/applications/${app}/cover-letter`, { body: "B's words" }],
  ["DELETE", `/api/me/applications/${app}/cover-letter`],
  ["GET", `/api/me/applications/${app}/cover-letter/file`],
  ["PUT", `/api/me/applications/${app}/interview`, { at: new Date(Date.now() + 86400000).toISOString() }],
  ["GET", `/api/me/agent/runs/${run}`],
  ["GET", `/api/me/agent/runs/${run}/transitions`],
  ["POST", `/api/me/agent/runs/${run}/answer`, { key: "notice_period", value: "1 day" }],
  ["POST", `/api/me/agent/runs/${run}/answers`, { answers: { notice_period: "1 day" } }],
  ["POST", `/api/me/agent/runs/${run}/approve`, {}],
  ["POST", `/api/me/agent/runs/${run}/confirm`],
  ["POST", `/api/me/agent/runs/${run}/reconcile`, { received: true }],
  ["POST", `/api/me/agent/runs/${run}/cancel`],
  ["POST", `/api/me/agent/runs/${run}/browser`],
  ["POST", `/api/me/agent/runs/${run}/send`],
  ["POST", `/api/me/agent/runs/${run}/retry`, { answers: [] }],
  ["POST", `/api/me/agent/runs/${run}/submit`],
  ["POST", `/api/me/agent/runs/${run}/self`],
  ["GET", `/api/me/agent/runs/${run}/shots/1`],
  ["GET", `/api/me/agent/runs/${run}/live`],
  ["POST", `/api/me/agent/runs/${run}/live/click`, { x: 10, y: 10 }],
  ["POST", `/api/me/agent/runs/${run}/live/type`, { text: "x" }],
  ...memoryA.slice(0, 1).map((f) => ["DELETE", `/api/me/memory/${f.id}`]),
];
for (const [method, path, body] of attempts) {
  const res = await B.call(method, path, body);
  const leaked = typeof res.data === "string" ? res.data.includes(A.email) : JSON.stringify(res.data).includes(A.email);
  check(`B: ${method} ${path.replace(app, "{A's application}").replace(run, "{A's run}")} → not found`, res.status === 404 && !leaked, `${res.status} ${JSON.stringify(res.data).slice(0, 160)}`);
}
// the live stream: refused before it starts
{
  const res = await fetch(`${BASE}/api/me/agent/runs/${run}/events`, { headers: { cookie: B.cookie } });
  check("B: GET {A's run}/events → refused", res.status === 404 || res.status === 401, String(res.status));
  res.body?.cancel();
}
// the extension, with B's own code
for (const [method, path, body] of [
  ["GET", `/api/ext/runs/${run}/fill`],
  ["POST", `/api/ext/runs/${run}/map`, { labels: ["Notice period"] }],
  ["POST", `/api/ext/runs/${run}/report`, { page: "https://careers.example/apply", filled: [], left: [] }],
  ["POST", `/api/ext/runs/${run}/confirm`],
]) {
  const res = await ext(method, path, body);
  check(`B's extension: ${method} ${path.replace(run, "{A's run}")} → not found`, res.status === 404, `${res.status} ${JSON.stringify(res.data).slice(0, 160)}`);
}
// a feedback message can't be tied to someone else's run
r = await B.call("POST", "/api/me/feedback", { kind: "question", message: "about that run", runId: run });
check("B: feedback naming A's run is not linked to it", r.status === 200 && r.data.runId === null, JSON.stringify(r.data));

/* ------------------------------------------------- nothing of A's shows to B */
const lists = {
  "/api/me/applications": (d) => d,
  "/api/me/saved": (d) => d,
  "/api/me/feedback": (d) => d,
  "/api/me/memory": (d) => d.facts,
  "/api/me/followups": (d) => d.followups ?? d,
  "/api/me/notifications": (d) => d.notifications ?? d,
  "/api/me/activity": (d) => d,
  "/api/me/audit": (d) => d,
};
for (const [path] of Object.entries(lists)) {
  const res = await B.call("GET", path);
  const text = JSON.stringify(res.data);
  check(`B's ${path} holds nothing of A's`, res.status === 200 && !text.includes(app) && !text.includes(run) && !text.includes(feedbackA.id) && !text.includes(A.email) && !text.includes("A's private note"), `${res.status} ${text.slice(0, 160)}`);
}
r = await B.call("GET", "/api/me/resume/file");
check("B can't download a resume they never uploaded", r.status === 404, String(r.status));
r = await B.call("GET", "/api/me/export");
{
  const text = JSON.stringify(r.data);
  check("B's data export holds nothing of A's", r.status === 200 && ![A.email, app, run, feedbackA.id, "A's private note", "+91 98765 43210"].some((x) => text.includes(x)));
}

/* ----------------------------------------------------- A's data is unchanged */
r = await A.call("GET", "/api/me/applications");
const stillThere = r.data.find((a) => a.id === app);
check("A's application is still there, unchanged", stillThere && stillThere.status !== "Rejected" && !JSON.stringify(stillThere).includes("B was here"));
r = await A.call("GET", `/api/me/agent/runs/${run}`);
check("A's run is where it was", r.status === 200 && r.data.status === runBefore.status && r.data.steps.length >= runBefore.steps.length, `${runBefore.status} → ${r.data.status}`);
r = await A.call("GET", "/api/me/memory");
check("A's memory is intact", (r.data.facts ?? []).length === memoryA.length);
r = await A.call("GET", "/api/me/feedback");
check("A sees only their own feedback", r.data.length === 1 && r.data[0].id === feedbackA.id);
r = await A.call("GET", "/api/me/resume/file");
check("A's resume is A's", r.status === 200 && String(r.data).includes("student A"));

/* ----------------------------------------------------------------- clean up */
for (const s of [A, B]) {
  r = await s.call("DELETE", "/api/me", { password: s.password });
  check(`student ${s === A ? "A" : "B"} deleted`, r.status === 204, String(r.status));
}

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
