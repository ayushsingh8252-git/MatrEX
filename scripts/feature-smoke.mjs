/**
 * Checks for the feature plan (docs/FEATURE-PLAN.md), phase by phase:
 * consent, memory, and that everything new is in the export and goes with
 * the account. Creates a throwaway account and deletes it at the end.
 *
 * Usage: node scripts/feature-smoke.mjs [baseUrl]   (default http://localhost:8080)
 */
import { crc32 } from "node:zlib";
import { execFileSync } from "node:child_process";

const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
let cookie = "";
let passed = 0;
const failures = [];

async function call(method, path, json) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  const form = json instanceof FormData;
  if (json !== undefined && !form) headers["content-type"] = "application/json";
  const res = await fetch(BASE + "/api" + path, { method, headers, body: json === undefined ? undefined : form ? json : JSON.stringify(json) });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await res.json() : type.includes("officedocument") ? Buffer.from(await res.arrayBuffer()) : await res.text();
  return { status: res.status, data, type };
}

function check(name, cond, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 300)}` : ""}`);
}

/** A minimal .docx (stored zip): one paragraph per line. */
function makeDocx(lines) {
  const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const name = Buffer.from("word/document.xml");
  const body = lines.map((l) => `<w:p><w:r><w:t>${esc(l)}</w:t></w:r></w:p>`).join("");
  const data = Buffer.from(`<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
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

const CV = [
  "Feature Smoke", "ft@example.com | +91 98765 43210", "Backend developer",
  "Summary", "Backend developer with 3 years of experience building web services.",
  "Experience", "Software Engineer · Acme", "2022 – Present",
  "• Organised team offsites", "• Built REST APIs in Java and Spring Boot for 40 clients", "• Wrote SQL reports in MySQL",
  "• Ran weekly demos", "• Set up CI pipelines with Jenkins and Docker",
  "Education", "B.Tech Computer Engineering, GTU, 2021",
  "Skills", "Java, Spring Boot, MySQL, Docker, Jenkins",
];

/** Shared between phases: the application used for tailoring. */
const ctx = {};

const email = `ft-${Date.now()}@example.com`;
const password = "feature-smoke-pass-1";

async function phase0() {
  const s = await call("GET", "/me/settings");
  check("settings: learning off by default", s.data.learnFromActivity === false, s.data);
  check("settings: resume text off by default", s.data.keepResumeText === false, s.data);

  const m = await call("GET", "/me/memory");
  check("memory: empty and learning off", m.status === 200 && m.data.learning === false && m.data.facts.length === 0, m.data);

  const on = await call("PUT", "/me/settings", { ...s.data, learnFromActivity: true });
  check("settings: turn learning on", on.data.learnFromActivity === true, on.data);
  const m2 = await call("GET", "/me/memory");
  check("memory: learning reported on", m2.data.learning === true, m2.data);

  const f = await call("PUT", "/me/features/seen/memory");
  check("features: mark seen", f.status === 200 && f.data.includes("memory"), f.data);
  const bad = await call("PUT", "/me/features/seen/" + encodeURIComponent("../x"));
  check("features: rejects odd ids", bad.status === 400 || bad.status === 404, bad.status);

  const forgetAll = await call("DELETE", "/me/memory?kind=learned");
  check("memory: forget all learned", forgetAll.status === 200, forgetAll.data);
  const badKind = await call("DELETE", "/me/memory?kind=everything");
  check("memory: rejects unknown kind", badKind.status === 400, badKind.status);
  const missing = await call("DELETE", "/me/memory/00000000-0000-0000-0000-000000000000");
  check("memory: missing fact is 404", missing.status === 404, missing.status);

  const audit = await call("GET", "/me/audit");
  check("audit: learning consent recorded", audit.data.some((e) => e.action === "learning_consent_given"), audit.data.map((e) => e.action));
}

async function exportAndDelete() {
  const ex = await call("GET", "/me/export");
  const body = typeof ex.data === "string" ? JSON.parse(ex.data) : ex.data;
  check("export: has memory", Array.isArray(body.memory), Object.keys(body));
  check("export: has featuresSeen", Array.isArray(body.featuresSeen) && body.featuresSeen.includes("memory"), body.featuresSeen);
  for (const extra of globalThis.EXPORT_KEYS ?? []) check(`export: has ${extra}`, extra in body, Object.keys(body));
  const del = await call("DELETE", "/me", { password });
  check("account deleted", del.status === 204, del.status);
}

async function phase1() {
  const prof = (await call("GET", "/me/profile")).data;
  const put = await call("PUT", "/me/profile", { ...prof, contactEmail: "ft@example.com", phone: "+91 98765 43210", currentLocation: "Ahmedabad", currentRole: "Backend developer", totalExperienceYears: 3, skills: ["Java"] });
  check("profile saved", put.status === 200, put.data);
  const form = new FormData();
  form.append("file", makeDocx(CV), "cv.docx");
  const up = await call("POST", "/me/resume", form);
  check("resume uploaded", up.status === 200 && up.data.resume, up.data);

  const rc = await call("GET", "/me/resume/check");
  check("resume check: score and checks", rc.status === 200 && rc.data.score > 0 && rc.data.checks.length >= 8, rc.data);
  check("resume check: failed checks first", rc.data.checks?.[0]?.ok === false || rc.data.checks.every((c) => c.ok), rc.data.checks);

  const d0 = await call("GET", "/me/resume/document");
  check("resume text: off, nothing kept", d0.data.consent === false && d0.data.sections === null, d0.data);

  const jobs = (await call("GET", "/jobs")).data;
  const job = jobs.find((j) => j.skills.some((s) => ["Java", "Spring Boot", "MySQL", "Docker"].includes(s))) ?? jobs[0];
  const app = await call("POST", "/me/applications", { jobId: job.id });
  check("application created", app.status === 201 || app.status === 200, app.data);
  ctx.app = app.data;
  ctx.job = job;
  const t0 = await call("POST", `/me/applications/${app.data.id}/tailor`, { ai: false });
  check("tailor refused without consent", t0.status === 409, t0.status);

  const s = (await call("GET", "/me/settings")).data;
  await call("PUT", "/me/settings", { ...s, keepResumeText: true });
  const d1 = await call("GET", "/me/resume/document");
  const kinds = (d1.data.sections ?? []).map((x) => x.kind);
  check("resume text: sections read", d1.data.consent && ["summary", "experience", "education", "skills"].every((k) => kinds.includes(k)), kinds);
  const flat = JSON.stringify(d1.data.sections);
  check("resume text: no contact details kept", !flat.includes("ft@example.com") && !flat.includes("98765"), flat.slice(0, 200));

  const bad = structuredClone(d1.data.sections);
  bad[0].entries[0].bullets[0].text = "Write to me at me@example.com";
  const pb = await call("PUT", "/me/resume/document", { sections: bad });
  check("resume text: contact line refused", pb.status === 400, pb.status);


  // Improve your resume: score, slop rate, suggestions; nothing is stored.
  const r0 = await call("POST", "/me/resume/review", {});
  check("review: uploaded file", r0.status === 200 && r0.data.ats.score > 0 && r0.data.slop.lines > 0 && r0.data.suggestions.length > 0, r0.data);
  const edited = structuredClone(d1.data.sections);
  const entry = edited.find((s) => ["experience", "projects"].includes(s.kind)).entries[0];
  entry.bullets[0].text = "Passionate about leveraging cutting-edge technologies";
  const r1 = await call("POST", "/me/resume/review", { sections: edited });
  check("review: generic line flagged", r1.data.slop?.flagged.some((f) => f.id === entry.bullets[0].id), r1.data);
  check("review: higher slop rate", r1.data.slop?.rate > r0.data.slop?.rate, [r0.data.slop?.rate, r1.data.slop?.rate]);
  const same = await call("GET", "/me/resume/document");
  check("review: stores nothing", JSON.stringify(same.data.sections) === JSON.stringify(d1.data.sections));
  check("review: contact details refused in lines", (await call("POST", "/me/resume/review", { sections: bad })).status === 400);
  check("suggest: needs AI help on", (await call("POST", "/me/resume/suggest", { sections: edited })).status === 409);
  await call("PUT", "/me/answers/github_url", { answer: "github.com/smoke-test" });
  const r2 = await call("POST", "/me/resume/review", { sections: edited });
  check("review: saved GitHub link counts", r2.data.links?.some((l) => l.key === "github_url") && !r2.data.suggestions.some((s) => s.id === "github"), r2.data);
  const word = await call("GET", "/me/resume/document/file");
  check("resume text as a Word file", word.status === 200 && Buffer.isBuffer(word.data) && word.data.subarray(0, 2).toString() === "PK", word.type);
  const rr = await call("POST", "/me/resume/document/reread");
  check("resume text read again", rr.status === 200 && rr.data.sections.length === d1.data.sections.length && rr.data.editedAt === null, rr.data);

  const t1 = await call("POST", `/me/applications/${app.data.id}/tailor`, { ai: false });
  check("tailored", t1.status === 200 && t1.data.content.sections.length > 0 && t1.data.chosen === false, t1.data);
  const source = d1.data.sections.flatMap((x) => x.entries.flatMap((e) => e.bullets.map((b) => b.text)));
  const lines = t1.data.content.sections.filter((x) => x.kind !== "skills").flatMap((x) => x.entries.flatMap((e) => e.lines));
  check("tailored: every line is the candidate's own", lines.every((l) => source.includes(l.text)), lines.map((l) => l.text));
  const skillsLine = t1.data.content.sections.find((x) => x.kind === "skills")?.entries[0]?.lines[0]?.text ?? "";
  // Every skill on the line comes from the resume's own text (or the profile).
  const cvText = CV.join(" ").toLowerCase();
  const jobOnly = ctx.job.skills.filter((x) => !cvText.includes(x.toLowerCase().split("/")[0].split(" ")[0]));
  check("tailored: skills line adds nothing", skillsLine.split(", ").every((x) => cvText.includes(x.toLowerCase().split("/")[0].split(" ")[0])), skillsLine);
  check("tailored: job-only skills not added", jobOnly.every((x) => !skillsLine.includes(x)), { jobOnly, skillsLine });

  const ch = await call("PUT", `/me/applications/${app.data.id}/tailor/choose`, { chosen: true });
  check("tailored: chosen", ch.data.chosen === true, ch.data);
  const file = await call("GET", `/me/applications/${app.data.id}/tailor/file`);
  check("tailored: docx download", file.status === 200 && Buffer.isBuffer(file.data) && file.data.subarray(0, 2).toString() === "PK", file.type);

  const audit = (await call("GET", "/me/audit")).data;
  check("audit: tailoring recorded", audit.some((e) => e.action === "resume_tailored"), audit.map((e) => e.action));

  // Withdrawing consent deletes the text and the tailored resumes.
  await call("PUT", "/me/settings", { ...s, keepResumeText: false });
  const gone = await call("GET", `/me/applications/${app.data.id}/tailor`);
  check("consent off: tailored resume deleted", gone.status === 404, gone.status);
  const d2 = await call("GET", "/me/resume/document");
  check("consent off: text deleted", d2.data.sections === null, d2.data);
  globalThis.EXPORT_KEYS = [...(globalThis.EXPORT_KEYS ?? []), "resume"];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function phase2() {
  // Salary: a high expectation marks well-paid-less jobs "below".
  const prof = (await call("GET", "/me/profile")).data;
  await call("PUT", "/me/profile", { ...prof, expectedSalaryLpa: 60 });
  const m1 = (await call("GET", "/me/matches")).data;
  const withPay = Object.values(m1).filter((m) => m.salaryFit !== "unknown");
  check("salary: jobs with pay are judged", withPay.length > 0 && withPay.every((m) => m.salaryFit === "below"), withPay.length);
  await call("PUT", "/me/profile", { ...prof, expectedSalaryLpa: null });
  const m0 = (await call("GET", "/me/matches")).data;
  check("salary: no expectation, no judgement", Object.values(m0).every((m) => m.salaryFit === "unknown"));

  // Learning: hiding with a reason teaches; the nudge is at most 10 points.
  const s = (await call("GET", "/me/settings")).data;
  await call("PUT", "/me/settings", { ...s, learnFromActivity: true });
  const jobs = (await call("GET", "/jobs")).data;
  const byCompany = {};
  for (const j of jobs) (byCompany[j.companyId] ??= []).push(j);
  const pair = Object.values(byCompany).find((js) => js.length >= 2 && !js.some((j) => j.id === ctx.job?.id));
  const [hideMe, other] = pair;
  const before = m0[other.id].score;
  const bad = await call("PUT", `/me/hidden/${hideMe.id}`, { reason: "because" });
  check("hide: unknown reason refused", bad.status === 400, bad.status);
  const h = await call("PUT", `/me/hidden/${hideMe.id}`, { reason: "company" });
  check("hide with reason", h.status === 200 && h.data.includes(hideMe.id), h.data);
  await sleep(1500);
  const mem = (await call("GET", "/me/memory")).data;
  const fact = mem.facts.find((f) => f.key === "avoid_company");
  check("learned: company to avoid", fact && fact.kind === "learned" && fact.source === "hide_reason" && fact.value.some((c) => c.id === hideMe.companyId), mem.facts);
  const m2 = (await call("GET", "/me/matches")).data;
  const after = m2[other.id];
  check("learned: reason shown on the score", (after.learned ?? []).some((r) => r.includes("company")), after);
  check("learned: at most 10 points", before - after.score <= 10 && after.score <= before, { before, after: after.score });

  // Impressions: recorded only with learning on.
  const imp = await call("POST", "/me/impressions", { surface: "jobs", shown: jobs.slice(0, 5).map((j) => j.id), opened: [jobs[0].id] });
  check("impressions recorded", imp.data.recorded === true, imp.data);

  // Forgetting the fact removes its effect.
  const f = await call("DELETE", `/me/memory/${fact.id}`);
  check("forget fact", f.status === 200 && !f.data.facts.some((x) => x.key === "avoid_company"), f.data);
  const m3 = (await call("GET", "/me/matches")).data;
  check("forgotten: no longer moves the score", !(m3[other.id].learned ?? []).length, m3[other.id]);

  await call("PUT", "/me/settings", { ...s, learnFromActivity: false });
  const imp2 = await call("POST", "/me/impressions", { surface: "jobs", shown: [jobs[0].id] });
  check("impressions ignored with learning off", imp2.data.recorded === false, imp2.data);
  await call("DELETE", `/me/hidden/${hideMe.id}`);
}

async function phase3() {
  const id = ctx.app.id;
  const none = await call("GET", `/me/applications/${id}/cover-letter`);
  check("cover letter: none yet", none.status === 404, none.status);
  const prof = (await call("GET", "/me/profile")).data;
  const w = await call("POST", `/me/applications/${id}/cover-letter`, { ai: false });
  const company = (await call("GET", `/companies/${ctx.job.companyId}`)).data.name;
  check("cover letter: written", w.status === 200 && w.data.body.startsWith(`Dear Hiring Team at ${company},`) && w.data.body.trim().endsWith(prof.fullName), w.data);
  check("cover letter: template, not AI", w.data.ai === false && w.data.edited === false, w.data);
  check("cover letter: names the role", w.data.body.includes(ctx.job.title), w.data.body);
  const pack = (await call("GET", `/me/applications/${id}/pack`)).data;
  check("pack: carries the letter for forms", pack.fields.some((f) => f.key === "cover_letter" && f.value === w.data.body), pack.fields.map((f) => f.key));
  const empty = await call("PUT", `/me/applications/${id}/cover-letter`, { body: "   " });
  check("cover letter: empty edit refused", empty.status === 400 || empty.status === 422, empty.status);
  const e = await call("PUT", `/me/applications/${id}/cover-letter`, { body: w.data.body + "\n\nP.S. Happy to share more." });
  check("cover letter: edited", e.data.edited === true && e.data.body.includes("P.S."), e.data);
  const file = await call("GET", `/me/applications/${id}/cover-letter/file`);
  check("cover letter: docx download", file.status === 200 && Buffer.isBuffer(file.data) && file.data.subarray(0, 2).toString() === "PK", file.type);
  const audit = (await call("GET", "/me/audit")).data;
  check("audit: letter recorded", audit.some((x) => x.action === "cover_letter_written"), audit.map((x) => x.action));
  globalThis.EXPORT_KEYS = [...(globalThis.EXPORT_KEYS ?? []), "coverLetters"];
  // Removing it takes it out of the pack.
  await call("DELETE", `/me/applications/${id}/cover-letter`);
  const pack2 = (await call("GET", `/me/applications/${id}/pack`)).data;
  check("cover letter: removed from the pack", !pack2.fields.some((f) => f.key === "cover_letter"), pack2.fields.map((f) => f.key));
  await call("POST", `/me/applications/${id}/cover-letter`, { ai: false });
}

/** Optional: a postgres container to backdate rows in (time can't be faked through the API). */
function sql(q) {
  const c = process.env.FT_DB_CONTAINER;
  if (!c) return null;
  return execFileSync("docker", ["exec", c, "psql", "-U", "matrix", "-d", "matrix", "-tAqc", q], { encoding: "utf8" }).trim();
}

async function phase4() {
  const id = ctx.app.id;
  const sub = await call("PATCH", `/me/applications/${id}`, { status: "Submitted" });
  check("followups: application submitted", sub.status === 200 && sub.data.appliedAt, sub.data);
  let list = (await call("GET", "/me/followups")).data;
  const mine = list.filter((f) => f.applicationId === id);
  check("followups: first one scheduled a week out", mine.length === 1 && mine[0].seq === 1 && mine[0].due === false && mine[0].channel === "page", mine);
  const days = (new Date(mine[0].dueAt) - new Date(sub.data.appliedAt)) / 864e5;
  check("followups: due 7 days after applying", Math.abs(days - 7) < 0.01, days);
  const ns0 = (await call("GET", "/me/next-step")).data;
  check("next step: nothing yet", ns0 === null, ns0);

  if (sql("SELECT 1") === "1") {
    sql(`UPDATE applications SET applied_at = now() - interval '8 days' WHERE id = '${id}'`);
    sql(`UPDATE followups SET due_at = now() - interval '1 day' WHERE application_id = '${id}'`);
    const ns = (await call("GET", "/me/next-step")).data;
    check("next step: follow-up due", ns?.kind === "followup" && ns.applicationId === id, ns);
    const d = await call("GET", `/me/followups/${mine[0].id}/draft`);
    const company = (await call("GET", `/companies/${ctx.job.companyId}`)).data.name;
    check("followups: draft names role and company", d.status === 200 && d.data.subject.includes(ctx.job.title) && d.data.body.includes(company), d.data);
    check("followups: draft makes nothing up", !/\[|\{|https?:/.test(d.data.body), d.data.body);
    check("followups: no email channel, can't send", d.data.canSend === false && d.data.to === null, d.data);
    const send = await call("POST", `/me/followups/${mine[0].id}/send`, { subject: d.data.subject, body: d.data.body });
    check("followups: send refused without an email address", send.status === 409, send.status);
    const skip = await call("POST", `/me/followups/${mine[0].id}/skip`);
    check("followups: skipped", skip.status === 200, skip.data);
    const again = await call("POST", `/me/followups/${mine[0].id}/skip`);
    check("followups: skip only once", again.status === 404, again.status);
    // Skipping the first schedules the second.
    list = (await call("GET", "/me/followups")).data.filter((f) => f.applicationId === id);
    check("followups: second one scheduled", list.length === 1 && list[0].seq === 2, list);
  } else {
    console.log("  (FT_DB_CONTAINER not set: skipping due follow-up checks)");
  }

  const at = new Date(Date.now() + 2 * 864e5).toISOString();
  const iv = await call("PUT", `/me/applications/${id}/interview`, { at, note: "Round 1, video" });
  check("interview: saved", iv.status === 200 && iv.data.interviewNote === "Round 1, video", iv.data);
  const app = (await call("GET", "/me/applications")).data.find((a) => a.id === id);
  check("interview: application moved to Interview", app.status === "Interview" && app.interviewAt && app.interviewNote === "Round 1, video", app);
  const ns2 = (await call("GET", "/me/next-step")).data;
  check("next step: interview first", ns2?.kind === "interview" && ns2.applicationId === id, ns2);
  const fl = (await call("GET", "/me/followups")).data.filter((f) => f.applicationId === id);
  check("followups: none while interviewing", fl.length === 0, fl);
  const long = await call("PUT", `/me/applications/${id}/interview`, { at, note: "x".repeat(301) });
  check("interview: long note refused", long.status === 400 || long.status === 422, long.status);
  const other = await call("PUT", `/me/applications/00000000-0000-0000-0000-000000000000/interview`, { at });
  check("interview: someone else's application refused", other.status === 404, other.status);
  globalThis.EXPORT_KEYS = [...(globalThis.EXPORT_KEYS ?? []), "followups"];
}

async function phase5() {
  const g0 = (await call("GET", "/me/goals")).data;
  check("goals: none at first", g0.targetRole === null && g0.timeline === null, g0);
  const bad = await call("PUT", "/me/goals", { targetRole: "Backend Engineer", timeline: "someday", targetSalaryLpa: 900 });
  check("goals: bad values refused", (bad.status === 400 || bad.status === 422) && bad.data.error?.fields?.timeline && bad.data.error?.fields?.targetSalaryLpa, bad.data);
  const g = await call("PUT", "/me/goals", { targetRole: "Backend Engineer", targetSalaryLpa: 18, timeline: "3_months", openToRelocate: true });
  check("goals: saved", g.status === 200 && g.data.targetRole === "Backend Engineer" && g.data.targetSalaryLpa === 18 && g.data.openToRelocate === true, g.data);
  let mem = (await call("GET", "/me/memory")).data;
  check("goals: in memory", mem.facts.filter((f) => f.kind === "goal").length === 4, mem.facts);
  const g2 = await call("PUT", "/me/goals", { targetRole: "Backend Engineer", targetSalaryLpa: null, timeline: "now", openToRelocate: true });
  check("goals: cleared one, changed one", g2.data.targetSalaryLpa === null && g2.data.timeline === "now", g2.data);
  mem = (await call("GET", "/me/memory")).data;
  check("goals: memory follows", mem.facts.filter((f) => f.kind === "goal").length === 3, mem.facts);

  await call("DELETE", "/me/profile-history");
  const prof = (await call("GET", "/me/profile")).data;
  await call("PUT", "/me/profile", { ...prof, currentRole: "Senior backend developer", skills: [...prof.skills, "Kafka"] });
  const h = (await call("GET", "/me/profile-history")).data;
  const latest = h[0]?.changes ?? [];
  check("history: role change kept", latest.some((c) => c.field === "Current role" && c.after === "Senior backend developer"), h);
  check("history: skills diff", latest.some((c) => c.field === "Skills" && c.added?.includes("Kafka")), latest);
  check("history: contact details not listed", !latest.some((c) => /phone|email/i.test(c.field)), latest);
  const cl = await call("DELETE", "/me/profile-history");
  check("history: cleared", cl.status === 200 && cl.data.cleared >= 1, cl.data);
  check("history: empty after clearing", (await call("GET", "/me/profile-history")).data.length === 0);
  await call("PUT", "/me/profile", { ...prof });
  const audit = (await call("GET", "/me/audit")).data;
  check("audit: goals and history clearing recorded", ["goals_updated", "profile_history_cleared"].every((a) => audit.some((x) => x.action === a)), audit.map((x) => x.action));
  globalThis.EXPORT_KEYS = [...(globalThis.EXPORT_KEYS ?? []), "profileHistory"];
}

async function phase6() {
  const r = await call("GET", "/me/insights");
  check("insights: loads", r.status === 200 && Array.isArray(r.data.skillGap) && Array.isArray(r.data.trends) && r.data.minSample === 5, r.data);
  const ok = (s) => !s?.salary || (s.salary.listings >= 5 && s.salary.p25 <= s.salary.median && s.salary.median <= s.salary.p75);
  check("insights: pay only with 5+ listings, ordered", ok(r.data.salary) && r.data.trends.every(ok), r.data);
  check("insights: demand only with 5+ listings", r.data.trends.every((t) => t.jobs >= 5), r.data.trends);
  check("insights: skill gap names unlocked jobs", r.data.skillGap.every((g) => g.unlocks >= 1 && g.jobIds.length >= 1 && g.jobIds.length <= 5), r.data.skillGap);
  check("insights: learn links are official https", r.data.skillGap.every((g) => !g.learn || g.learn.url.startsWith("https://")), r.data.skillGap);
  const jobs = (await call("GET", "/jobs")).data;
  let shown = 0;
  for (const j of jobs.slice(0, 15)) {
    const s = (await call("GET", `/jobs/${j.id}/salary-insight`)).data;
    if (s) {
      shown++;
      check(`salary line: ${j.title} has 5+ listings`, ok(s) && s.salary, s);
    }
  }
  console.log(`  (salary line shown on ${shown} of ${Math.min(15, jobs.length)} jobs)`);
  const none = await call("GET", "/jobs/no-such-job/salary-insight");
  check("salary line: unknown job 404", none.status === 404, none.status);
}

/** Sends one assistant message; returns the SSE events as [{event, data}]. */
async function ask(content, chatId) {
  const r = await call("POST", "/me/assistant", { messages: [{ role: "user", content }], chatId });
  if (r.status !== 200) return { status: r.status, events: [], data: r.data };
  const events = String(r.data)
    .split("\n\n")
    .map((raw) => {
      const ev = /^event:\s*(.*)$/m.exec(raw)?.[1];
      const data = raw.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      return ev && data ? { event: ev, data: JSON.parse(data) } : null;
    })
    .filter(Boolean);
  return { status: 200, events };
}

async function setSettings(patch) {
  const s = (await call("GET", "/me/settings")).data;
  return call("PUT", "/me/settings", { ...s, ...patch });
}

async function phase7() {
  const l0 = (await call("GET", "/me/assistant/chats")).data;
  check("chats: history off by default", l0.keeping === false && l0.chats.length === 0 && l0.retentionDays === 90, l0);
  const st = (await call("GET", "/me/assistant")).data;
  if (!st.available) {
    console.log("  (assistant not set up on this server: start it with GROQ_BASE_URL pointing at scripts/mock-groq.mjs; skipping chat checks)");
    return;
  }
  await setSettings({ aiDrafts: true });
  const a = await ask("What did I send to the company?");
  check("assistant: answers (mock)", a.status === 200 && a.events.some((e) => e.event === "done"), a);
  const text = a.events.filter((e) => e.event === "text").map((e) => e.data.t).join("");
  check("assistant: gets memory, insights and applications", ["[memory]", "[insights]", "[applications]"].every((t) => text.includes(t)), text);
  const actions = a.events.find((e) => e.event === "actions")?.data;
  check("assistant: next-step chips are links", Array.isArray(actions) && actions.length >= 1 && actions.every((x) => x.to.startsWith("/") && x.label), actions);
  check("chats: nothing saved with history off", !a.events.some((e) => e.event === "chat") && (await call("GET", "/me/assistant/chats")).data.chats.length === 0);

  await setSettings({ keepChatHistory: true });
  const b = await ask("Show my best-matching roles");
  const chatId = b.events.find((e) => e.event === "chat")?.data.id;
  check("chats: saved with history on", typeof chatId === "string", b.events.map((e) => e.event));
  await ask("And in Ahmedabad?", chatId);
  const c = (await call("GET", `/me/assistant/chats/${chatId}`)).data;
  check("chats: one chat, four turns in order", c.title === "Show my best-matching roles" && c.messages.map((m) => m.role).join() === "user,assistant,user,assistant", c);
  check("chats: reply text kept", c.messages[1].content.startsWith("Mock answer."), c.messages[1]);
  let ex = (await call("GET", "/me/export")).data;
  ex = typeof ex === "string" ? JSON.parse(ex) : ex;
  check("export: has the chat", ex.assistantChats?.some((x) => x.id === chatId && x.messages.length === 4), ex.assistantChats);
  const del = await call("DELETE", `/me/assistant/chats/${chatId}`);
  check("chats: deleted", del.status === 200, del.data);
  ex = (await call("GET", "/me/export")).data;
  ex = typeof ex === "string" ? JSON.parse(ex) : ex;
  check("export: deleted chat is gone", !ex.assistantChats.some((x) => x.id === chatId), ex.assistantChats);
  const other = await call("GET", `/me/assistant/chats/${chatId}`);
  check("chats: deleted chat 404", other.status === 404, other.status);

  await ask("One more");
  check("chats: new chat listed", (await call("GET", "/me/assistant/chats")).data.chats.length === 1);
  await setSettings({ keepChatHistory: false });
  check("chats: turning history off deletes them", (await call("GET", "/me/assistant/chats")).data.chats.length === 0);
  const audit = (await call("GET", "/me/audit")).data;
  check("audit: chat consent and deletion recorded", ["chat_history_consent_given", "chat_history_consent_withdrawn", "chat_deleted"].every((x) => audit.some((y) => y.action === x)), audit.map((y) => y.action));
  globalThis.EXPORT_KEYS = [...(globalThis.EXPORT_KEYS ?? []), "assistantChats"];
}

/** "Change it" on the tailored resume (needs the mock AI). */
async function resumeChange() {
  const id = ctx.app.id;
  const st = (await call("GET", "/me/assistant")).data;
  if (!st.available) return console.log("  (no AI on this server: skipping Change it checks)");
  await setSettings({ aiDrafts: true, keepResumeText: true });
  const before = (await call("POST", `/me/applications/${id}/tailor`, { ai: false })).data;
  const doc = (await call("GET", "/me/resume/document")).data.sections;
  const sg = await call("POST", "/me/resume/suggest", { sections: doc });
  check("suggest: only checked suggestions", sg.status === 200 && sg.data.rewrites.length === 0 && sg.data.ideas.length === 1 && sg.data.refused >= 1, sg.data);
  const empty = await call("POST", `/me/applications/${id}/tailor/change`, { instruction: "  " });
  check("change it: empty instruction refused", empty.status === 400 || empty.status === 422, empty.status);
  const p = await call("POST", `/me/applications/${id}/tailor/change`, { instruction: "Make it shorter and mention Kubernetes" });
  check("change it: proposal made", p.status === 200 && Array.isArray(p.data.changes), p.data);
  check("change it: removal proposed", p.data.changes.some((c) => c.kind === "removed" && c.lineId), p.data.changes);
  check("change it: added skill refused", p.data.refused.length === 1 && !p.data.changes.some((c) => c.kind === "reworded"), p.data);
  const waiting = (await call("GET", `/me/applications/${id}/tailor`)).data;
  check("change it: nothing changed before Keep", JSON.stringify(waiting.content) === JSON.stringify(before.content) && waiting.proposal, waiting);
  const kept = await call("PUT", `/me/applications/${id}/tailor/change`);
  const count = (t) => t.content.sections.flatMap((s) => s.entries).flatMap((e) => e.lines).length;
  check("change it: kept", kept.status === 200 && count(kept.data) === count(before) - 1 && !kept.data.proposal, kept.data);
  const text = JSON.stringify(kept.data.content);
  check("change it: no Kubernetes added", !text.includes("Kubernetes"), text.slice(0, 200));
  const again = await call("PUT", `/me/applications/${id}/tailor/change`);
  check("change it: keep only once", again.status === 409, again.status);
  await call("POST", `/me/applications/${id}/tailor/change`, { instruction: "Shorter again" });
  const disc = await call("DELETE", `/me/applications/${id}/tailor/change`);
  check("change it: discard leaves resume as it was", count(disc.data) === count(kept.data) && !disc.data.proposal, disc.data);
  const audit = (await call("GET", "/me/audit")).data;
  check("audit: change recorded", audit.some((x) => x.action === "resume_changed"), audit.map((x) => x.action));
}

/** Company contacts: visibility, daily list, contacted, reports, removal (needs FT_DB_CONTAINER). */
async function contacts() {
  if (sql("SELECT 1") !== "1") return console.log("  (FT_DB_CONTAINER not set: skipping contact checks)");
  const company = ctx.job.companyId;
  const tag = Date.now();
  const ins = (value, role, extra = "") =>
    sql(`INSERT INTO company_contacts (id, company_id, kind, value, role, source_url, evidence, domain_ok${extra ? ", last_verified_at" : ""})
         VALUES (gen_random_uuid(), '${company}', 'email', '${value}', '${role}', 'https://example.org/careers', 'Write to ${value}', true${extra ? `, ${extra}` : ""}) RETURNING id`);
  const hrId = ins(`hr${tag}@ft-contacts.test`, "hr");
  const genId = ins(`info${tag}@ft-contacts.test`, "general");
  const staleId = ins(`old${tag}@ft-contacts.test`, "hr", "now() - interval '45 days'");
  const list = (await call("GET", `/me/companies/${company}/contacts`)).data;
  const vals = list.contacts.map((c) => c.value);
  check("contacts: company shows fresh ones, HR first", list.contacts[0]?.role === "hr" && vals.includes(`info${tag}@ft-contacts.test`), list);
  check("contacts: not seen in 30 days is hidden", !vals.includes(`old${tag}@ft-contacts.test`), vals);
  check("contacts: each says where and when", list.contacts.every((c) => c.sourceUrl.startsWith("https://") && c.lastVerifiedAt && c.evidence), list.contacts);
  // The daily list: this company has a matching job (its applied job).
  const today = (await call("GET", "/me/contacts/today")).data;
  check("contacts: daily list loads with a limit", Array.isArray(today.companies) && today.dailyLimit === 25, today);
  const m = await call("POST", `/me/contacts/${hrId}/contacted`);
  check("contacts: marked contacted", m.status === 200 && m.data.outreachToday >= 1, m.data);
  const again = await call("POST", `/me/contacts/${hrId}/contacted`);
  check("contacts: marking twice counts once", again.data.outreachToday === m.data.outreachToday, again.data);
  const shown = (await call("GET", `/me/companies/${company}/contacts`)).data.contacts.find((c) => c.id === hrId);
  check("contacts: shows as contacted", shown?.contacted === true, shown);
  const r = await call("POST", `/me/contacts/${genId}/report`, { reason: "bounced" });
  check("contacts: reported", r.status === 200, r.data);
  const afterReport = (await call("GET", `/me/companies/${company}/contacts`)).data.contacts.map((c) => c.id);
  check("contacts: a bounce hides it until seen again", !afterReport.includes(genId), afterReport);
  const bad = await call("POST", `/me/contacts/${genId}/report`, { reason: "spam" });
  check("contacts: unknown report reason refused", bad.status === 400 || bad.status === 422, bad.status);
  const rm = await call("POST", "/contacts/removal", { value: `HR${tag}@ft-contacts.test`, reason: "It's mine" });
  check("contacts: removal request accepted", rm.status === 200, rm.data);
  const afterRm = (await call("GET", `/me/companies/${company}/contacts`)).data.contacts.map((c) => c.id);
  check("contacts: removed at once", !afterRm.includes(hrId), afterRm);
  const gone = await call("POST", `/me/contacts/${hrId}/contacted`);
  check("contacts: removed can't be marked", gone.status === 404, gone.status);
  // Hitting the daily limit.
  sql(`INSERT INTO contact_outreach (contact_id, user_id, created_at) SELECT c.id, u.id, now() FROM company_contacts c, users u
       WHERE u.email = '${email}' AND c.id <> '${staleId}' ON CONFLICT DO NOTHING`);
  const n = Number(sql(`SELECT count(*) FROM contact_outreach o JOIN users u ON u.id = o.user_id WHERE u.email = '${email}'`));
  if (n < 25) {
    const extra = Array.from({ length: 25 - n }, (_, i) => ins(`x${i}-${tag}@ft-contacts.test`, "hr"));
    for (const id of extra) sql(`INSERT INTO contact_outreach (contact_id, user_id) SELECT '${id}', id FROM users WHERE email = '${email}'`);
  }
  const fresh = ins(`late${tag}@ft-contacts.test`, "hr");
  const capped = await call("POST", `/me/contacts/${fresh}/contacted`);
  check("contacts: daily outreach limit", capped.status === 429, capped.status);
  const audit = (await call("GET", "/me/audit")).data;
  check("audit: outreach and report recorded", ["contact_reached", "contact_reported"].every((a) => audit.some((x) => x.action === a)), audit.map((x) => x.action));
  globalThis.EXPORT_KEYS = [...(globalThis.EXPORT_KEYS ?? []), "outreach"];
  sql(`DELETE FROM company_contacts WHERE value LIKE '%@ft-contacts.test'`);
  sql(`DELETE FROM contact_suppressions WHERE value LIKE '%@ft-contacts.test'`);
}

const PHASES = { 0: phase0, 1: phase1, 2: phase2, 3: phase3, 4: phase4, 5: phase5, 6: phase6, 7: phase7, "1b": resumeChange, contacts };

(async () => {
  const up = await call("POST", "/auth/signup", { fullName: "Feature Smoke", email, password });
  if (up.status !== 201 && up.status !== 200) throw new Error(`signup failed: ${up.status} ${JSON.stringify(up.data)}`);
  for (const [n, fn] of Object.entries(PHASES)) {
    try {
      await fn();
    } catch (e) {
      failures.push(`phase ${n} threw: ${e.stack ?? e}`);
    }
  }
  await exportAndDelete();
  console.log(`${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.log("  ✗ " + f);
  process.exit(failures.length ? 1 : 0);
})();
