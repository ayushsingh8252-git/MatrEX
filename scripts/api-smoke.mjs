/**
 * End-to-end checks for the MATRIX API (accounts, discovery, matching).
 * Creates a throwaway account, exercises every endpoint, then deletes it.
 * Run at least one crawl first if you want the live-listing checks to count.
 *
 * Usage: node scripts/api-smoke.mjs [baseUrl]   (default http://localhost:8080)
 */
import { crc32 } from "node:zlib";
import { readFileSync } from "node:fs";

// Expected directory size comes from the seed the API loads.
const seed = (f) => JSON.parse(readFileSync(new URL(`../server/seed/${f}`, import.meta.url), "utf8"));
const SEED_COMPANIES = seed("companies.json").length;
const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
let cookie = "";
let passed = 0;
const failures = [];

async function call(method, path, { json, form, raw, headers: extra = {}, as } = {}) {
  const headers = { ...extra };
  const jar = as ?? cookie;
  if (jar) headers.cookie = jar;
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
  // `as`: a call made with another session's cookie leaves this one alone
  if (set && as === undefined) cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await res.json() : await res.arrayBuffer();
  return { status: res.status, data, headers: res.headers };
}

function check(name, cond, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

/** A one-page PDF whose text layer says `text` (standard Helvetica font). */
function makePdf(text) {
  const stream = `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objs.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([out], { type: "application/pdf" });
}

/** A minimal .docx: a zip holding word/document.xml (stored, uncompressed). */
function makeDocx(text) {
  const name = Buffer.from("word/document.xml");
  const data = Buffer.from(
    `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
  );
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  const cdOffset = local.length + name.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(cdOffset, 16);
  return new Blob([Buffer.concat([local, name, data, central, name, end])]);
}

const email = `smoke-${Date.now()}@example.com`;
const password = "correct horse battery";

// --- public
let r = await call("GET", "/api/health");
check("health ok", r.status === 200 && r.data.status === "ok" && r.data.database === "ok", JSON.stringify(r.data));
check("health names the cloud browser's state", ["online", "offline", "not configured"].includes(r.data.cloudBrowser), JSON.stringify(r.data));
r = await call("GET", "/api/companies");
check(`${SEED_COMPANIES} companies`, r.status === 200 && r.data.length === SEED_COMPANIES, `got ${r.data.length}`);
check("company shape is camelCase", "careerPageUrl" in r.data[0] && "verifiedOn" in r.data[0]);
const companies = r.data;
const seedEmails = seed("companies.json").filter((c) => c.applyEmail).length;
check("apply emails served", companies.filter((c) => c.applyEmail).length === seedEmails && seedEmails > 0, `${seedEmails} in seed`);
r = await call("GET", "/api/companies/ltts");
check("get company", r.status === 200 && r.data.name.includes("L&T"));
r = await call("GET", "/api/companies/nope");
check("unknown company 404", r.status === 404);
r = await call("GET", "/api/jobs");
const jobs = r.data;
const demoJobs = jobs.filter((j) => j.verification === "demo");
const liveJobs = jobs.filter((j) => j.verification === "live");
check("demo jobs listed", r.status === 200 && demoJobs.length === 44, `got ${demoJobs.length}`);
check("every job is demo or live", jobs.every((j) => j.verification === "demo" || j.verification === "live"));
check("job shape", "experience" in jobs[0] && "type" in jobs[0] && "postedAt" in jobs[0]);
check("demo jobs are recent", Date.now() - new Date(demoJobs[0].postedAt).getTime() < 3 * 864e5);
check(
  "live jobs link to an https official source",
  liveJobs.every((j) => j.sourceUrl.startsWith("https://") && j.title && (j.experience === null || j.experience.min <= j.experience.max)),
);
console.log(`      (${liveJobs.length} live listings, ${liveJobs.filter((j) => j.status === "open").length} open)`);
const job = demoJobs.find((j) => j.status === "open");

// --- discovery
r = await call("GET", "/api/sources");
check("discovery sources listed", r.status === 200 && r.data.length === SEED_COMPANIES, `got ${r.data?.length}`);
check("sources say whether they are automated", r.data.every((s) => typeof s.automated === "boolean" && s.kind) && r.data.some((s) => s.automated));
r = await call("POST", "/api/admin/crawl");
check("manual crawl needs the admin token", r.status === 401 || r.status === 404, `status ${r.status}`);

// --- auth guards
r = await call("GET", "/api/me/matches");
check("matches require auth", r.status === 401);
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

// --- server-side matching
r = await call("GET", "/api/me/matches");
const openCount = jobs.filter((j) => j.status === "open").length;
check("a score for every open job", r.status === 200 && Object.keys(r.data).length === openCount, `${Object.keys(r.data ?? {}).length} vs ${openCount}`);
const reactJob = demoJobs.find((j) => j.status === "open" && j.skills.includes("React") && j.skills.includes("TypeScript"));
const m = r.data[reactJob.id];
check(
  "match uses profile skills",
  m && m.matchedSkills.includes("React") && m.matchedSkills.includes("TypeScript") && typeof m.score === "number",
  JSON.stringify(m),
);
check("score breakdown shape", Object.values(r.data).every((x) => ["under", "within", "over", "unknown"].includes(x.experienceFit) && x.score >= 0 && x.score <= 98));

// --- job alerts
r = await call("GET", "/api/me/notifications");
check("notifications list", r.status === 200 && Array.isArray(r.data));
r = await call("POST", "/api/me/notifications/read");
check("mark notifications read", r.status === 204);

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

// --- resume skill extraction
form = new FormData();
form.append("file", makePdf("Skills: React, TypeScript, Node.js, PostgreSQL and Docker. 4 years as a developer."), "cv.pdf");
r = await call("POST", "/api/me/resume", { form });
check(
  "pdf resume text is read for skills",
  r.status === 200 && r.data.resume.parseStatus === "parsed" && ["React", "PostgreSQL", "Docker"].every((s) => r.data.resume.extractedSkills.includes(s)),
  JSON.stringify(r.data.resume),
);
check("profile skills are not changed by parsing", r.data.skills.length === 3);
form = new FormData();
form.append("file", makeDocx("Experience with Kubernetes, Terraform &amp; AWS. Golang services."), "cv.docx");
r = await call("POST", "/api/me/resume", { form });
check(
  "docx resume text is read for skills",
  r.status === 200 && r.data.resume.parseStatus === "parsed" && ["Kubernetes", "Terraform", "AWS", "Golang"].every((s) => r.data.resume.extractedSkills.includes(s)),
  JSON.stringify(r.data.resume),
);
form = new FormData();
form.append("file", new Blob([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3])]), "old.doc");
r = await call("POST", "/api/me/resume", { form });
check("legacy .doc stored but not parsed", r.status === 200 && r.data.resume.parseStatus === "unsupported");

// --- answer bank + application package
r = await call("GET", "/api/me/answers");
check("answer bank lists standard questions", r.status === 200 && r.data.standard.length >= 4 && r.data.standard.every((s) => s.answer === null) && r.data.custom.length === 0);
r = await call("GET", `/api/me/applications/${app.id}/pack`);
check(
  "pack lists missing answers",
  r.status === 200 && r.data.ready === false && r.data.resumeAttached === true && r.data.missing.includes("Notice period") && r.data.fields.find((f) => f.key === "experience")?.value === "3.5 years",
  JSON.stringify(r.data.missing),
);
check("pack names the apply page", typeof r.data.ats === "string" && r.data.applyUrl === job.sourceUrl);
const jobCompany = companies.find((c) => c.id === job.companyId);
check(
  "pack channel follows the company's apply email",
  r.data.channel === (jobCompany?.applyEmail ? "email" : "page") && r.data.applyEmail === jobCompany?.applyEmail,
  `${r.data.channel} ${r.data.applyEmail}`,
);
for (const [key, answer] of [["notice_period", "30 days"], ["current_ctc_lpa", "8"], ["work_authorization", "Indian citizen"], ["willing_to_relocate", "Yes"]]) {
  r = await call("PUT", `/api/me/answers/${key}`, { json: { answer: ` ${answer} ` } });
}
check("standard answers saved and trimmed", r.status === 200 && r.data.standard.find((s) => s.key === "notice_period").answer === "30 days");
r = await call("GET", `/api/me/applications/${app.id}/pack`);
check("pack ready once required answers exist", r.status === 200 && r.data.ready === true && r.data.missing.length === 0, JSON.stringify(r.data.missing));
r = await call("POST", "/api/me/answers", { json: { question: "Why do you want to join us?", answer: "I like the product." } });
const customKey = r.data.custom?.[0]?.key;
check("custom question added", r.status === 201 && customKey?.startsWith("c_"));
r = await call("POST", "/api/me/answers", { json: { question: "  why do you want to JOIN us? ", answer: "Updated." } });
check("same question (case/spacing) updates, not duplicates", r.data.custom.length === 1 && r.data.custom[0].answer === "Updated.");
r = await call("PUT", `/api/me/answers/${customKey}`, { json: { answer: "" } });
check("custom answer cannot be blanked", r.status === 422);
r = await call("PUT", "/api/me/answers/c_doesnotexist", { json: { answer: "x" } });
check("unknown answer key 404", r.status === 404);
r = await call("PUT", "/api/me/answers/notice_period", { json: { answer: "x".repeat(1001) } });
check("answer length limit", r.status === 422);
r = await call("DELETE", `/api/me/answers/${customKey}`);
check("custom answer removed", r.status === 200 && r.data.custom.length === 0);
r = await call("PUT", "/api/me/answers/linkedin_url", { json: { answer: "https://linkedin.com/in/smoke" } });
r = await call("PUT", "/api/me/answers/linkedin_url", { json: { answer: "" } });
check("blank standard answer clears it", r.data.standard.find((s) => s.key === "linkedin_url").answer === null);
r = await call("GET", "/api/me/applications/00000000-0000-0000-0000-000000000000/pack");
check("pack of unknown application 404", r.status === 404);

// --- application agent (Phase C)
async function waitRun(id, statuses, ms = 20000) {
  const end = Date.now() + ms;
  let run;
  while (Date.now() < end) {
    run = (await call("GET", `/api/me/agent/runs/${id}`)).data;
    if (statuses.includes(run.status)) return run;
    await new Promise((res) => setTimeout(res, 300));
  }
  return run;
}
const openJobs = jobs.filter((j) => j.status === "open" && j.id !== job.id);
const emailJob = openJobs.find((j) => companies.find((c) => c.id === j.companyId)?.applyEmail) ?? openJobs[0];
const otherJob = openJobs.find((j) => j.id !== emailJob.id);
r = await call("POST", "/api/me/applications", { json: { jobId: emailJob.id } });
const agentApp = r.data;
await call("PUT", "/api/me/answers/notice_period", { json: { answer: "" } });
r = await call("POST", `/api/me/applications/${agentApp.id}/agent`);
const runId = r.data.id;
check("agent run starts", r.status === 201 && r.data.status === "running" && ["email", "page"].includes(r.data.channel), JSON.stringify(r.data));
r = await call("POST", `/api/me/applications/${agentApp.id}/agent`);
check("starting again returns the same run", r.status === 200 && r.data.id === runId);
// live stream: read until both a step and a status event arrived
{
  const ctl = new AbortController();
  const res = await fetch(`${BASE}/api/me/agent/runs/${runId}/events`, { headers: { cookie }, signal: ctl.signal });
  const reader = res.body.getReader();
  let text = "";
  const until = Date.now() + 15000;
  while (Date.now() < until && !(/event: status/.test(text) && /event: step/.test(text))) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  ctl.abort();
  check("live events stream steps and status", res.headers.get("content-type")?.includes("text/event-stream") && /event: step/.test(text) && /event: status/.test(text));
}
let run = await waitRun(runId, ["needs_input", "awaiting_approval", "failed"]);
const ask = run.steps.findLast((s) => s.kind === "ask");
check("agent asks for the missing answer", run.status === "needs_input" && ask?.data?.key === "notice_period", `${run.status} ${JSON.stringify(ask)}`);
check("agent explains its choice", run.steps.some((s) => s.kind === "think" && s.title === "Choosing how to apply"));
r = await call("POST", `/api/me/agent/runs/${runId}/answer`, { json: { key: "phone", value: "x" } });
check("answer to a question not asked is refused", r.status === 409);
r = await call("POST", `/api/me/agent/runs/${runId}/answer`, { json: { key: "notice_period", value: "" } });
check("empty answer refused", r.status === 422);
r = await call("POST", `/api/me/agent/runs/${runId}/answer`, { json: { key: "notice_period", value: "15 days" } });
check("answer accepted, run continues", r.status === 200 && r.data.status === "running");
r = await call("GET", "/api/me/answers");
check("agent answer saved to the answer bank", r.data.standard.find((s) => s.key === "notice_period").answer === "15 days");
run = await waitRun(runId, ["awaiting_approval", "failed"]);
const draftStep = run.steps.findLast((s) => s.kind === "draft");
check("agent drafts and waits for approval", run.status === "awaiting_approval" && draftStep && run.steps.at(-1).kind === "approval", run.status);
if (run.channel === "email") {
  check(
    "email draft uses the candidate's facts",
    run.draft.to === companies.find((c) => c.id === emailJob.companyId).applyEmail && run.draft.body.includes("15 days") && run.draft.body.includes(emailJob.title),
  );
}
r = await call("GET", "/api/me/applications");
check("application moves to Awaiting Approval", r.data.find((a) => a.id === agentApp.id)?.status === "Awaiting Approval");
r = await call("POST", `/api/me/agent/runs/${runId}/confirm`);
check("cannot confirm before approving", r.status === 409);
r = await call(
  "POST",
  `/api/me/agent/runs/${runId}/approve`,
  run.channel === "email" ? { json: { subject: "Edited subject", body: run.draft.body + "\n\nP.S. edited" } } : { json: {} },
);
check("approve hands off to the candidate", r.status === 200 && r.data.status === "handoff" && (run.channel !== "email" || (r.data.draft.subject === "Edited subject" && r.data.draft.edited === true)));
r = await call("POST", `/api/me/agent/runs/${runId}/confirm`);
check("confirm finishes the run", r.status === 200 && r.data.status === "done" && r.data.steps.at(-1).kind === "done");
r = await call("GET", "/api/me/applications");
const sent = r.data.find((a) => a.id === agentApp.id);
check("application marked Submitted with a note", sent.status === "Submitted" && sent.appliedAt && /prepared by the MATRIX agent|answers prepared by the MATRIX agent/.test(sent.timeline.at(-1).note));
r = await call("POST", `/api/me/applications/${agentApp.id}/agent`);
check("no new run once submitted", r.status === 409);
r = await call("GET", `/api/me/applications/${agentApp.id}/agent`);
check("latest run can be replayed", r.status === 200 && r.data.id === runId && r.data.status === "done");
r = await call("POST", "/api/me/applications", { json: { jobId: otherJob.id } });
const cancelApp = r.data;
r = await call("POST", `/api/me/applications/${cancelApp.id}/agent`);
const cancelRun = r.data.id;
r = await call("POST", `/api/me/agent/runs/${cancelRun}/cancel`);
check("run can be cancelled", r.status === 200 && r.data.status === "cancelled");
await new Promise((res) => setTimeout(res, 2500));
r = await call("GET", `/api/me/agent/runs/${cancelRun}`);
check("cancelled run stays stopped", r.data.status === "cancelled" && r.data.steps.some((s) => s.title === "You cancelled this run") && !r.data.steps.some((s) => s.kind === "approval"));
r = await call("GET", "/api/me/agent/runs/00000000-0000-0000-0000-000000000000");
check("unknown run 404", r.status === 404);
await call("DELETE", `/api/me/applications/${agentApp.id}`);
await call("DELETE", `/api/me/applications/${cancelApp.id}`);

// --- beta feedback
r = await call("POST", "/api/me/feedback", { json: { kind: "problem", message: "  The Apply button did nothing.  ", page: "/jobs?x=1", runId: "00000000-0000-0000-0000-000000000000" } });
check("feedback sent", r.status === 200 && r.data.kind === "problem" && r.data.message === "The Apply button did nothing." && r.data.status === "new", JSON.stringify(r.data));
check("feedback keeps only the app path, and no run that isn't yours", r.data.page === "/jobs" && r.data.runId === null);
const feedbackId = r.data.id;
r = await call("POST", "/api/me/feedback", { json: { kind: "rant", message: "" } });
check("feedback without a kind or message refused", r.status === 422 && r.data.error.fields.kind && r.data.error.fields.message, JSON.stringify(r.data));
r = await call("POST", "/api/me/feedback", { json: { kind: "idea", message: "x".repeat(4001) } });
check("feedback over 4000 characters refused", r.status === 422);
r = await call("GET", "/api/me/feedback");
check("feedback listed", r.status === 200 && r.data.length === 1 && r.data[0].id === feedbackId);
r = await call("GET", "/api/admin/feedback");
check("operator inbox needs the admin token", r.status === 401 || r.status === 404);

// --- requests from other sites (CSRF): refused when they carry the session
const SAME_ORIGIN = process.env.SMOKE_ORIGIN ?? "http://localhost:5173";
const current = (await call("GET", "/api/me/settings")).data; // written back unchanged
r = await call("PUT", "/api/me/settings", { json: current, headers: { origin: "https://evil.example" } });
check("write from another site refused", r.status === 403 && /didn't come from MATRIX/.test(r.data.error?.message ?? ""), `${r.status}`);
r = await call("PUT", "/api/me/settings", { json: current, headers: { "sec-fetch-site": "same-site" } });
check("write from a sibling subdomain refused", r.status === 403);
r = await call("PUT", "/api/me/settings", { json: current, headers: { origin: SAME_ORIGIN, "sec-fetch-site": "same-origin" } });
check("write from MATRIX itself accepted", r.status === 200 && r.data.minMatchForAlerts === current.minMatchForAlerts, `${r.status}`);
r = await call("GET", "/api/me/profile", { headers: { origin: "https://evil.example" } });
check("reads are not blocked by the origin check (CORS guards those)", r.status === 200);

// --- activity + export
r = await call("GET", "/api/me/activity");
check("activity derived from real events", r.status === 200 && r.data.some((a) => a.title === "Moved to Interview") && r.data.some((a) => a.title === "Resume uploaded"));
r = await call("GET", "/api/me/export");
const exported = r.data;
check("data export", r.status === 200 && exported.account.email === email && exported.applications.length === 1 && Array.isArray(exported.notifications) && exported.answers?.standard.some((s) => s.answer === "15 days") && Array.isArray(exported.agentRuns));
check("data export includes feedback", exported.feedback?.length === 1 && exported.feedback[0].id === feedbackId);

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

// --- sign out of all devices
{
  const first = cookie;
  r = await call("POST", "/api/auth/login", { json: { email, password } });
  const second = cookie;
  check("a second session", r.status === 200 && second && second !== first);
  r = await call("GET", "/api/me/profile", { as: first });
  check("the first session still works", r.status === 200);
  r = await call("POST", "/api/auth/logout-all");
  check("sign out everywhere", r.status === 204 && cookie === "");
  r = await call("GET", "/api/me/profile", { as: first });
  check("the other session ended too", r.status === 401);
  r = await call("GET", "/api/me/profile", { as: second });
  check("and this one", r.status === 401);
  r = await call("POST", "/api/auth/login", { json: { email, password } });
  check("can sign in again", r.status === 200 && cookie.startsWith("matrix_session="));
}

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
