/**
 * End-to-end test of Apply Anywhere: a pasted job link, read by the real
 * API, applied to by the real cloud browser, on a fixture employer site
 * (port 8094). Nothing reaches a real employer.
 *
 *   WORKER_TOKEN=e2e-worker-token-0123456789abcdefghij WORKER_ALLOW_HOSTS=host.docker.internal \
 *   INTAKE_ALLOW_HOSTS=host.docker.internal CRAWL_ENABLED=false CANARY_FIRST_SECONDS=9999999 \
 *   docker compose --profile worker up --build -d
 *   node scripts/apply-anywhere-e2e.mjs
 *
 * Run it after extension-e2e on a shared stack: that test takes the newest
 * open job, and this one leaves the candidate's own jobs open.
 *
 * Checks:
 * - unsafe links are refused before anything is stored or fetched, and a
 *   redirect from a public page to a private address is refused;
 * - wrong content type, oversized pages, robots.txt, list pages and pages
 *   with too little data end in a plain failure or a request for details;
 * - a job page with schema.org data becomes the candidate's own job: out of
 *   the catalog, invisible to another candidate, found again by the same
 *   link with tracking added;
 * - the existing agent prepares it, waits for approval, the browser fills
 *   it, waits again, then submits exactly once; the company's own words are
 *   the evidence, and the link shows the submission as confirmed;
 * - a Submit the company's page doesn't confirm stays unconfirmed and is
 *   never pressed again.
 */
import http from "node:http";

const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
const PORT = Number(process.env.E2E_ANYWHERE_PORT ?? 8094);
const SITE = `http://host.docker.internal:${PORT}`;
const ADMIN = process.env.ADMIN_TOKEN ?? "e2e-admin-token-0123456789";
let passed = 0;
const failures = [];
const check = (name, cond, detail = "") => {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------- fixture employer site */
const posts = {}; // form -> [fields]
const hits = {}; // path -> count
const jsonld = (o) => `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "JobPosting", ...o })}</script>`;
const description =
  "<p>Anywhere Labs builds tools for hiring teams.</p><h3>Responsibilities</h3><ul><li>Build React interfaces with TypeScript</li><li>Work with designers on new features</li></ul><h3>Requirements</h3><ul><li>2+ years of experience with React</li><li>Good communication</li></ul>";
const jobPage = (title, form, org = "Anywhere Labs") => `<!doctype html><html><head><title>${title} · Careers</title>
${jsonld({ title, hiringOrganization: { "@type": "Organization", name: org }, jobLocation: { "@type": "Place", address: { addressLocality: "Vadodara", addressRegion: "Gujarat" } }, employmentType: "FULL_TIME", datePosted: "2026-12-01", description })}
</head><body><h1>${title}</h1><p>Join us.</p><a href="/apply/${form}">Apply now</a></body></html>`;
const applyForm = (form) => `<!doctype html><html><head><title>Apply</title></head><body><h1>Apply</h1>
<form method="post" action="/apply/${form}" enctype="multipart/form-data">
  <label for="name">Full name *</label><input id="name" name="name" required>
  <label for="email">Email *</label><input id="email" name="email" type="email" required>
  <label for="phone">Phone</label><input id="phone" name="phone" type="tel">
  <label for="cv">Resume</label><input id="cv" name="cv" type="file" required>
  <button type="submit">Submit application</button>
</form></body></html>`;
function parseMultipart(body) {
  const text = body.toString("latin1");
  const out = {};
  for (const m of text.matchAll(/name="([^"]+)"(?:; filename="([^"]*)")?\r\n(?:Content-Type: [^\r]+\r\n)?\r\n([\s\S]*?)\r\n--/g)) out[m[1]] = m[2] !== undefined ? `file:${m[2]}` : m[3];
  return out;
}
const site = http.createServer((req, res) => {
  let body = Buffer.alloc(0);
  req.on("data", (c) => (body = Buffer.concat([body, c])));
  req.on("end", () => {
    const url = new URL(req.url, SITE);
    const p = url.pathname;
    hits[p] = (hits[p] ?? 0) + 1;
    const html = (s, status = 200) => {
      res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
      res.end(s);
    };
    if (p === "/robots.txt") return res.writeHead(200, { "content-type": "text/plain" }), res.end("User-agent: *\nDisallow: /private/\n");
    if (req.method === "POST" && p.startsWith("/apply/")) {
      const form = p.split("/").pop();
      (posts[form] ??= []).push(parseMultipart(body));
      if (form === "aa2") return html(`<!doctype html><title>Apply</title><h1>Your request is being processed</h1><p>Please keep this window open.</p>`);
      return html(`<!doctype html><title>Thanks</title><h1>Thank you for applying!</h1><p>We have received your application for this role.</p>`);
    }
    if (p.startsWith("/apply/")) return html(applyForm(p.split("/").pop()));
    if (p === "/careers/frontend") return html(jobPage("Frontend Developer", "aa1"));
    if (p === "/careers/backend") return html(jobPage("Backend Developer", "aa2", "Elsewhere Systems"));
    if (p === "/careers/plain")
      return html(`<!doctype html><title>QA Engineer | Plainsite</title><body><main><h1>QA Engineer</h1><p>We need a tester. Requirements: 1 year of experience in manual testing. Responsibilities: write test cases and report bugs. Apply by email.</p></main></body>`);
    if (p === "/careers/all")
      return html(`<!doctype html><title>Jobs</title>${jsonld({ title: "A", url: `${SITE}/careers/a` })}${jsonld({ title: "B", url: `${SITE}/careers/b` })}<h1>Open roles</h1>`);
    if (p === "/private/job") return html(jobPage("Secret Role", "aa9"));
    if (p === "/to-metadata") return res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }), res.end();
    if (p === "/to-localhost") return res.writeHead(302, { location: "http://localhost:8080/api/health" }), res.end();
    if (p === "/data.json") return res.writeHead(200, { "content-type": "application/json" }), res.end(JSON.stringify({ title: "Not a page" }));
    if (p === "/huge") return html(`<!doctype html><title>Huge</title><p>${"x".repeat(7 * 1024 * 1024)}</p>`);
    if (p === "/gone") return html("gone", 404);
    html("not found", 404);
  });
});
await new Promise((r) => site.listen(PORT, "0.0.0.0", r));

/* ------------------------------------------------------------- helpers */
function client() {
  let cookie = "";
  const call = async function (method, path, json) {
    const headers = cookie ? { cookie } : {};
    if (json !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(BASE + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, data: type.includes("json") ? await res.json() : null };
  };
  call.cookie = () => cookie;
  return call;
}
const call = client();
const other = client();
async function settle(c, id, ms = 60_000) {
  const end = Date.now() + ms;
  let link;
  while (Date.now() < end) {
    link = (await c("GET", `/api/me/apply-anywhere/${id}`)).data;
    if (link?.status !== "extracting") return link;
    await sleep(400);
  }
  return link;
}
async function paste(url, c = call) {
  const r = await c("POST", "/api/me/apply-anywhere", { url });
  if (r.status !== 202 && r.status !== 200) return { status: r.status, link: r.data };
  return { status: r.status, link: await settle(c, r.data.id) };
}
async function waitRun(id, statuses, ms = 90_000) {
  const end = Date.now() + ms;
  let run;
  while (Date.now() < end) {
    run = (await call("GET", `/api/me/agent/runs/${id}`)).data;
    if (statuses.includes(run.status)) {
      // The API sets the status, then writes that status's steps (the
      // approval, "Over to you") in separate statements: read once more so
      // the checks see them. Known race, PRODUCTION-READINESS-AUDIT.md D.
      await sleep(400);
      const settled = (await call("GET", `/api/me/agent/runs/${id}`)).data;
      return settled.status === run.status ? settled : run;
    }
    await sleep(500);
  }
  return run;
}

try {
  const email = `anywhere-${Date.now()}@example.com`;
  let r = await call("POST", "/api/auth/signup", { fullName: "Asha Patel", email, password: "correct horse battery" });
  check("signup", r.status === 201, String(r.status));
  r = await call("GET", "/api/me/profile");
  await call("PUT", "/api/me/profile", { ...r.data, phone: "+91 98765 43210", currentLocation: "Vadodara", currentRole: "Developer", totalExperienceYears: 2, skills: ["React", "TypeScript"] });
  for (const [k, v] of [["notice_period", "30 days"], ["current_ctc_lpa", "6"], ["work_authorization", "Indian citizen"], ["willing_to_relocate", "Yes"]]) await call("PUT", `/api/me/answers/${k}`, { answer: v });
  const fd = new FormData();
  fd.append("file", new Blob(["%PDF-1.4\n%%EOF"], { type: "application/pdf" }), "Asha_CV.pdf");
  await fetch(`${BASE}/api/me/resume`, { method: "POST", headers: { cookie: call.cookie() }, body: fd });

  /* 1. unsafe links: refused before anything is stored or fetched */
  for (const [url, why] of [
    ["http://localhost:8080/api/health", "localhost"],
    ["http://169.254.169.254/latest/meta-data/", "cloud metadata"],
    ["http://10.0.0.8/jobs", "private range"],
    ["http://[::1]/", "IPv6 loopback"],
    ["http://db:5432/", "internal service name"],
    ["https://metadata.google.internal/computeMetadata/v1/", "internal domain"],
    ["https://example.com:6379/", "unusual port"],
    ["file:///etc/passwd", "file scheme"],
    ["https://user:secret@example.com/job", "credentials in the link"],
    ["not a link at all", "not a URL"],
  ]) {
    r = await call("POST", "/api/me/apply-anywhere", { url });
    check(`refused: ${why}`, r.status === 400 && typeof r.data?.error?.message === "string", `${r.status} ${JSON.stringify(r.data)}`);
  }
  r = await call("GET", "/api/me/apply-anywhere");
  check("nothing stored for refused links", r.status === 200 && r.data.length === 0, JSON.stringify(r.data));

  /* 2. pages that can't become a job */
  let x = await paste(`${SITE}/to-metadata`);
  check("redirect to cloud metadata refused", x.link?.status === "failed" && x.link?.errorCode === "unsafe_url", JSON.stringify(x.link?.error));
  check("an unsafe failure can't be retried or typed in", x.link?.canRetry === false && x.link?.canEdit === false);
  x = await paste(`${SITE}/to-localhost`);
  check("redirect to localhost refused", x.link?.errorCode === "unsafe_url", x.link?.errorCode);
  x = await paste(`${SITE}/data.json`);
  check("JSON instead of a page refused", x.link?.errorCode === "not_html", x.link?.errorCode);
  x = await paste(`${SITE}/huge`);
  check("oversized page refused", x.link?.errorCode === "too_large", x.link?.errorCode);
  x = await paste(`${SITE}/gone`);
  check("missing page reported as gone", x.link?.errorCode === "not_found" && x.link?.canRetry === true, x.link?.errorCode);
  x = await paste(`${SITE}/careers/all`);
  check("a page listing several jobs isn't guessed", x.link?.errorCode === "not_a_job", x.link?.errorCode);
  x = await paste(`${SITE}/private/job`);
  check("robots.txt honoured", x.link?.errorCode === "robots" && (hits["/private/job"] ?? 0) === 0, `${x.link?.errorCode} hits=${hits["/private/job"]}`);
  check("after robots.txt the candidate may type the details", x.link?.canEdit === true);
  r = await call("POST", `/api/me/apply-anywhere/${x.link.id}/details`, { title: "Secret Role", company: "Robots Ltd", location: "Ahmedabad" });
  check("typed details make a job", r.status === 200 && r.data.status === "ready" && r.data.confidence === "candidate" && r.data.job?.title === "Secret Role", JSON.stringify(r.data?.status));

  /* 3. too little data: the candidate confirms, nothing is guessed into a job */
  x = await paste(`${SITE}/careers/plain`);
  check("plain page needs the candidate's details", x.link?.status === "needs_details" && x.link?.job === null, x.link?.status);
  check("heading offered as a guess only", x.link?.guess?.title === "QA Engineer" && x.link?.missing.includes("company"), JSON.stringify(x.link?.guess));
  r = await call("POST", `/api/me/apply-anywhere/${x.link.id}/details`, { title: "", company: "" });
  check("empty details refused field by field", r.status === 422 && r.data?.error?.fields?.title && r.data?.error?.fields?.company, `${r.status} ${JSON.stringify(r.data)}`);
  r = await call("POST", `/api/me/apply-anywhere/${x.link.id}/details`, { title: "QA Engineer", company: "Plainsite" });
  check("confirmed details make a job", r.data?.status === "ready" && r.data.company?.name === "Plainsite", JSON.stringify(r.data?.status));
  check("page text kept as the job's description", /test cases/i.test(`${r.data?.job?.summary} ${(r.data?.job?.responsibilities ?? []).join(" ")}`), r.data?.job?.summary);

  /* 4. a real job page: read, owned, private, deduplicated */
  x = await paste(`${SITE}/careers/frontend`);
  const link = x.link;
  check("job page read", x.status === 202 && link?.status === "ready", `${x.status} ${link?.status} ${link?.error}`);
  check("read from the page's job data", link?.method === "jsonld" && link?.confidence === "medium", `${link?.method} ${link?.confidence}`);
  check("title, employer and place as the page states them", link?.job?.title === "Frontend Developer" && link?.company?.name === "Anywhere Labs" && /Vadodara/.test(link?.job?.location), `${link?.job?.title} / ${link?.company?.name} / ${link?.job?.location}`);
  check("the job is the candidate's own", link?.job?.verification === "external" && link?.fromCatalog === false);
  check("skills read and matched to the profile", link?.match?.matchedSkills?.includes("React") && link?.job?.skills.includes("React"), JSON.stringify(link?.match));
  check("no duplicates yet", link?.duplicates?.length === 0 && link?.application === null);
  r = await call("POST", "/api/me/apply-anywhere", { url: `${SITE}/careers/frontend/?utm_source=linkedin&ref=feed#apply` });
  check("same link with tracking: the same entry, not read again", r.status === 200 && r.data.id === link.id && hits["/careers/frontend"] === 1, `${r.status} hits=${hits["/careers/frontend"]}`);
  r = await call("GET", "/api/jobs");
  check("not in the public catalog", !r.data.some((j) => j.id === link.job.id));
  check("not served by id to anyone", (await call("GET", `/api/jobs/${link.job.id}`)).status === 404);
  r = await call("GET", "/api/companies");
  check("its employer not in the company directory", !r.data.some((c) => c.id === link.company.id));
  r = await call("GET", "/api/me/external-jobs");
  check("listed among the candidate's own jobs", r.data.jobs.some((j) => j.id === link.job.id) && r.data.companies.some((c) => c.id === link.company.id));
  r = await call("GET", "/api/me/matches");
  check("scored in the candidate's matches", typeof r.data[link.job.id]?.score === "number");

  r = await other("POST", "/api/auth/signup", { fullName: "Ravi Shah", email: `other-${Date.now()}@example.com`, password: "correct horse battery" });
  check("another candidate signs up", r.status === 201);
  check("another candidate can't open the link", (await other("GET", `/api/me/apply-anywhere/${link.id}`)).status === 404);
  check("another candidate can't change it", (await other("POST", `/api/me/apply-anywhere/${link.id}/details`, { title: "Hacked", company: "X" })).status === 404);
  check("another candidate can't apply from it", (await other("POST", `/api/me/apply-anywhere/${link.id}/apply`)).status === 404);
  r = await other("GET", "/api/me/external-jobs");
  check("another candidate sees none of these jobs", r.data.jobs.length === 0, JSON.stringify(r.data.jobs.map((j) => j.id)));
  r = await other("GET", "/api/me/matches");
  check("nor scores them", !(link.job.id in r.data));
  r = await other("POST", "/api/me/applications", { jobId: link.job.id });
  check("another candidate can't open an application on the job by its id", r.status === 404, String(r.status));
  check("nor save or hide it by its id", (await other("PUT", `/api/me/saved/${link.job.id}`)).status === 404 && (await other("PUT", `/api/me/hidden/${link.job.id}`)).status === 404);
  check("the public salary line doesn't reveal it", (await fetch(`${BASE}/api/jobs/${link.job.id}/salary-insight`)).status === 404);
  check("the candidate may save their own job", (await call("PUT", `/api/me/saved/${link.job.id}`)).status === 200);

  /* 5. the existing engine applies: approval, fill, approval, submit once, evidence */
  r = await call("POST", `/api/me/apply-anywhere/${link.id}/apply`);
  check("application prepared from the link", r.status === 200 && r.data.runId && r.data.applicationId, `${r.status} ${JSON.stringify(r.data)}`);
  let run = await waitRun(r.data.runId, ["awaiting_approval", "needs_input", "failed"], 30_000);
  check("agent waits for approval, on the pasted page", run.status === "awaiting_approval" && run.channel === "page", `${run.status} ${run.channel} ${run.steps?.at(-1)?.detail}`);
  check("nothing submitted before approval", !posts.aa1);
  r = await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  check("submit refused before the filled form was approved", r.status === 409, String(r.status));
  r = await call("POST", `/api/me/agent/runs/${run.id}/browser`);
  check("cloud browser starts filling", r.status === 200, `${r.status} ${JSON.stringify(r.data?.error)}`);
  run = await waitRun(run.id, ["awaiting_submit", "handoff", "done", "cancelled"]);
  check("form filled and waiting for approval", run.status === "awaiting_submit", `${run.status} ${run.steps?.at(-2)?.title}: ${run.steps?.at(-2)?.detail}`);
  const titles = run.steps.map((s) => s.title);
  check("opened the pasted page, clicked Apply, filled and attached", titles.includes("Clicked Apply") && titles.includes("Filled Full name") && titles.includes("Attached your resume"), titles.join(" | "));
  check("still nothing submitted", !posts.aa1);
  r = await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  check("candidate approves the filled form", r.status === 200 && r.data.status === "browser", String(r.status));
  run = await waitRun(run.id, ["done", "handoff", "cancelled"]);
  check("submitted and done", run.status === "done", `${run.status} ${run.steps?.at(-1)?.detail}`);
  check("company received exactly one application", (posts.aa1 ?? []).length === 1, String((posts.aa1 ?? []).length));
  check("with the candidate's own details and resume", posts.aa1?.[0]?.name === "Asha Patel" && posts.aa1?.[0]?.email === email && posts.aa1?.[0]?.cv === "file:Asha_CV.pdf", JSON.stringify(posts.aa1?.[0]));
  check("confirmed only by the company's own words", run.submission?.status === "submitted_verified" && run.submission?.outcome === "confirmed" && /received your application/.test(run.submission?.evidence?.text ?? ""), JSON.stringify(run.submission));
  check("evidence names the page it came from", /host\.docker\.internal/.test(run.submission?.evidence?.url ?? ""), run.submission?.evidence?.url);
  r = await call("GET", `/api/me/apply-anywhere/${link.id}`);
  check("the link shows the confirmed submission", r.data.application?.submission === "submitted_verified" && r.data.application?.status === "Submitted", JSON.stringify(r.data.application));
  check("details can't change once applied", r.data.canEdit === false);
  r = await call("POST", `/api/me/apply-anywhere/${link.id}/apply`);
  check("applying again is refused", r.status === 409, `${r.status} ${r.data?.error?.message}`);
  r = await call("POST", `/api/me/apply-anywhere/${link.id}/details`, { title: "Changed", company: "Changed" });
  check("changing the job after applying is refused", r.status === 409, String(r.status));
  check("still exactly one application at the company", (posts.aa1 ?? []).length === 1);

  /* 6. a Submit the company doesn't confirm: unconfirmed, never pressed again */
  x = await paste(`${SITE}/careers/backend`);
  check("second job read", x.link?.status === "ready" && x.link?.company?.name === "Elsewhere Systems", `${x.link?.status} ${x.link?.company?.name}`);
  r = await call("POST", `/api/me/apply-anywhere/${x.link.id}/apply`);
  run = await waitRun(r.data.runId, ["awaiting_approval", "needs_input", "failed"], 30_000);
  await call("POST", `/api/me/agent/runs/${run.id}/browser`);
  run = await waitRun(run.id, ["awaiting_submit", "handoff", "done"]);
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  run = await waitRun(run.id, ["done", "handoff", "cancelled"]);
  check("pressed once", (posts.aa2 ?? []).length === 1, String((posts.aa2 ?? []).length));
  check("without the company's confirmation it stays unconfirmed", run.submission?.status === "submitted_unverified" && run.status === "handoff" && run.stopCode === "unconfirmed", `${run.status} ${run.stopCode} ${run.submission?.status}`);
  check("reported as not confirmed, not as sent", run.pipelineState === "SUBMITTED_UNCONFIRMED" && run.submission?.outcome === "unconfirmed", `${run.pipelineState} ${run.submission?.outcome}`);
  r = await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  check("an unconfirmed submission can't be pressed again", r.status === 409, String(r.status));
  await sleep(3000);
  check("still pressed only once", (posts.aa2 ?? []).length === 1);

  /* 7. an operator can see what happened, without the database */
  const m = await fetch(`${BASE}/api/admin/metrics?days=1`, { headers: { "x-admin-token": ADMIN } });
  if (m.status === 404) console.log("SKIP  admin metrics (no ADMIN_TOKEN on this stack)");
  else {
    const metrics = await m.json();
    check("admin metrics count links read and refused", metrics.jobLinks?.byStatus?.ready >= 3 && metrics.jobLinks?.failedBy?.unsafe_url >= 2, JSON.stringify(metrics.jobLinks));
    check("and submissions by outcome", metrics.submissionOutcomes?.confirmed >= 1 && metrics.submissionOutcomes?.unconfirmed >= 1, JSON.stringify(metrics.submissionOutcomes));
  }

  /* 8. forgetting a link keeps the application */
  r = await call("DELETE", `/api/me/apply-anywhere/${link.id}`);
  check("link forgotten", r.status === 204);
  r = await call("GET", "/api/me/applications");
  check("the application and its job stay", r.data.some((a) => a.jobId === link.job.id && a.status === "Submitted"));
} catch (e) {
  check("no unexpected error", false, e.stack);
} finally {
  site.close();
}

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.map((f) => `  - ${f}`).join("\n"));
  process.exit(1);
}
