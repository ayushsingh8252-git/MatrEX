/**
 * End-to-end checks for the MATRIX API (Phase 2a).
 * Creates a throwaway account, exercises every endpoint, then deletes it.
 *
 * Usage: node scripts/api-smoke.mjs [baseUrl]   (default http://localhost:8080)
 */
const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
let cookie = "";
let passed = 0;
const failures = [];

async function call(method, path, { json, form, raw } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  let body;
  if (json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(json);
  } else if (form) body = form;
  else if (raw !== undefined) {
    headers["content-type"] = "application/json";
    body = raw;
  }
  const res = await fetch(BASE + path, { method, headers, body });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await res.json() : await res.arrayBuffer();
  return { status: res.status, data, headers: res.headers };
}

function check(name, cond, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

const email = `smoke-${Date.now()}@example.com`;
const password = "correct horse battery";

// --- public
let r = await call("GET", "/api/health");
check("health ok", r.status === 200 && r.data.status === "ok", JSON.stringify(r.data));
r = await call("GET", "/api/companies");
check("20 companies", r.status === 200 && r.data.length === 20, `got ${r.data.length}`);
check("company shape is camelCase", "careerPageUrl" in r.data[0] && "verifiedOn" in r.data[0]);
r = await call("GET", "/api/companies/ltts");
check("get company", r.status === 200 && r.data.name.includes("L&T"));
r = await call("GET", "/api/companies/nope");
check("unknown company 404", r.status === 404);
r = await call("GET", "/api/jobs");
const jobs = r.data;
check("jobs listed", r.status === 200 && jobs.length === 44, `got ${jobs.length}`);
check("jobs are demo-labelled", jobs.every((j) => j.verification === "demo"));
check("job shape", jobs[0].experience && "type" in jobs[0] && "postedAt" in jobs[0]);
check("demo jobs are recent", Date.now() - new Date(jobs[0].postedAt).getTime() < 3 * 864e5);
const job = jobs.find((j) => j.status === "open");

// --- auth guards
r = await call("GET", "/api/me/profile");
check("profile requires auth", r.status === 401);
r = await call("GET", "/api/auth/me");
check("me is null when signed out", r.status === 200 && r.data.user === null);

// --- signup
r = await call("POST", "/api/auth/signup", { json: { fullName: "", email: "bad", password: "short" } });
check("signup validation", r.status === 422 && r.data.error.fields.fullName && r.data.error.fields.email && r.data.error.fields.password);
r = await call("POST", "/api/auth/signup", { raw: "{not json" });
check("malformed json rejected", r.status === 400 || r.status === 422, `status ${r.status}`);
r = await call("POST", "/api/auth/signup", { json: { fullName: "Smoke Test", email, password } });
check("signup creates account + session", r.status === 201 && r.data.user.email === email && cookie.startsWith("matrix_session="));
const firstCookie = cookie;
r = await call("POST", "/api/auth/signup", { json: { fullName: "Again", email: email.toUpperCase(), password } });
check("duplicate email (case-insensitive) 409", r.status === 409);
cookie = firstCookie;
r = await call("GET", "/api/auth/me");
check("me returns user", r.status === 200 && r.data.user.email === email);

// --- profile
r = await call("GET", "/api/me/profile");
check("new profile has name + email", r.status === 200 && r.data.fullName === "Smoke Test" && r.data.email === email && r.data.resume === null);
const profile = {
  ...r.data,
  phone: "+91 98765 43210",
  currentLocation: "Vadodara, Gujarat",
  preferredLocations: ["Vadodara", "Remote", " remote "],
  totalExperienceYears: 3.5,
  currentRole: "Full-Stack Developer",
  expectedSalaryLpa: 14,
  skills: ["React", "TypeScript", "react", "Node.js"],
  preferredRoles: ["Full-Stack Developer"],
  education: [{ degree: "B.Tech", institution: "MSU Baroda", year: "2022" }],
  headline: "Builder",
};
r = await call("PUT", "/api/me/profile", { json: profile });
check("profile saved", r.status === 200 && r.data.currentRole === "Full-Stack Developer" && r.data.totalExperienceYears === 3.5);
check("lists de-duplicated", r.data.skills.length === 3 && r.data.preferredLocations.length === 2, JSON.stringify(r.data.skills));
r = await call("PUT", "/api/me/profile", { json: { ...profile, email: "nope", totalExperienceYears: 99, phone: "12" } });
check("profile validation", r.status === 422 && r.data.error.fields.email && r.data.error.fields.totalExperienceYears && r.data.error.fields.phone);

// --- settings
r = await call("GET", "/api/me/settings");
check("default settings", r.status === 200 && r.data.minMatchForAlerts === 70 && r.data.requireApproval === true);
r = await call("PUT", "/api/me/settings", { json: { emailAlerts: false, weeklyDigest: true, minMatchForAlerts: 85, requireApproval: false } });
check("settings saved; approval stays on", r.status === 200 && r.data.emailAlerts === false && r.data.minMatchForAlerts === 85 && r.data.requireApproval === true);
r = await call("PUT", "/api/me/settings", { json: { emailAlerts: true, weeklyDigest: true, minMatchForAlerts: 400 } });
check("settings validation", r.status === 422);

// --- saved jobs
r = await call("PUT", `/api/me/saved/${job.id}`);
check("save job", r.status === 200 && r.data.includes(job.id));
r = await call("PUT", `/api/me/saved/${job.id}`);
check("save is idempotent", r.status === 200 && r.data.length === 1);
r = await call("PUT", "/api/me/saved/does-not-exist");
check("save unknown job 404", r.status === 404);
r = await call("DELETE", `/api/me/saved/${job.id}`);
check("unsave job", r.status === 200 && r.data.length === 0);

// --- applications
r = await call("POST", "/api/me/applications", { json: { jobId: job.id } });
const app = r.data;
check("prepare application", r.status === 201 && app.status === "Prepared" && app.timeline.length === 1 && app.companyId === job.companyId && app.isDemo === false);
r = await call("POST", "/api/me/applications", { json: { jobId: job.id } });
check("prepare is idempotent", r.status === 200 && r.data.id === app.id);
r = await call("PATCH", `/api/me/applications/${app.id}`, { json: { status: "Submitted" } });
check("mark submitted sets appliedAt", r.status === 200 && r.data.status === "Submitted" && r.data.appliedAt && r.data.timeline.length === 2);
r = await call("PATCH", `/api/me/applications/${app.id}`, { json: { status: "Interview", note: "Round 1 on Monday" } });
check("custom note recorded", r.data.timeline.at(-1).note === "Round 1 on Monday");
r = await call("PATCH", `/api/me/applications/${app.id}`, { json: { status: "Interview" } });
check("same status adds no event", r.data.timeline.length === 3);
r = await call("PATCH", `/api/me/applications/${app.id}`, { json: { status: "Hired!!" } });
check("unknown status rejected", r.status === 422);
r = await call("GET", "/api/me/applications");
check("list applications", r.status === 200 && r.data.length === 1);

// --- resume
const pdf = new Blob(["%PDF-1.4\n% smoke test resume\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"], { type: "application/pdf" });
let form = new FormData();
form.append("file", pdf, "Smoke_Resume.pdf");
r = await call("POST", "/api/me/resume", { form });
check("upload pdf resume", r.status === 200 && r.data.resume?.name === "Smoke_Resume.pdf", JSON.stringify(r.data));
form = new FormData();
form.append("file", new Blob(["MZ fake exe"]), "resume.pdf");
r = await call("POST", "/api/me/resume", { form });
check("fake pdf rejected by content sniffing", r.status === 415, `status ${r.status}`);
form = new FormData();
form.append("file", new Blob([new Uint8Array(5 * 1024 * 1024 + 10)]), "big.pdf");
r = await call("POST", "/api/me/resume", { form });
check("oversized upload rejected", r.status === 413, `status ${r.status}`);
r = await call("GET", "/api/me/resume/file");
check("download resume", r.status === 200 && new TextDecoder().decode(r.data).startsWith("%PDF-") && r.headers.get("content-disposition")?.includes("Smoke_Resume.pdf"));

// --- activity + export
r = await call("GET", "/api/me/activity");
check("activity derived from real events", r.status === 200 && r.data.some((a) => a.title === "Moved to Interview") && r.data.some((a) => a.title === "Resume uploaded"));
r = await call("GET", "/api/me/export");
const exported = r.data;
check("data export", r.status === 200 && exported.account.email === email && exported.applications.length === 1);

// --- remove resume / application
r = await call("DELETE", "/api/me/resume");
check("delete resume", r.status === 200 && r.data.resume === null);
r = await call("DELETE", `/api/me/applications/${app.id}`);
check("delete application", r.status === 204);

// --- logout / login
r = await call("POST", "/api/auth/logout");
check("logout clears cookie", r.status === 204 && cookie === "");
r = await call("GET", "/api/me/profile");
check("session gone after logout", r.status === 401);
r = await call("POST", "/api/auth/login", { json: { email, password: "wrong password" } });
check("wrong password 401", r.status === 401 && r.data.error.message === "Incorrect email or password.");
r = await call("POST", "/api/auth/login", { json: { email: "nobody@example.com", password } });
check("unknown email gives same message", r.status === 401 && r.data.error.message === "Incorrect email or password.");
r = await call("POST", "/api/auth/login", { json: { email: email.toUpperCase(), password } });
check("login (case-insensitive email)", r.status === 200 && cookie.startsWith("matrix_session="));
r = await call("GET", "/api/me/profile");
check("data persisted across sessions", r.status === 200 && r.data.currentRole === "Full-Stack Developer");

// --- delete account
r = await call("DELETE", "/api/me", { json: { password: "nope" } });
check("delete needs correct password", r.status === 422);
r = await call("DELETE", "/api/me", { json: { password } });
check("account deleted", r.status === 204);
r = await call("POST", "/api/auth/login", { json: { email, password } });
check("deleted account cannot log in", r.status === 401);

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
