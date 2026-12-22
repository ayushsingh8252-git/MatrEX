/**
 * End-to-end test of the cloud browser worker (Phase G), on a fixture
 * careers site (port 8097) and a mock Telegram Bot API (port 8099).
 *
 *   WORKER_TOKEN=e2e-worker-token-0123456789abcdefghij WORKER_ALLOW_HOSTS=host.docker.internal \
 *   TELEGRAM_BOT_TOKEN=123456:e2e-test-token-not-a-real-bot-token-000 TELEGRAM_BOT_USERNAME=matrix_test_bot \
 *   TELEGRAM_API_BASE=http://host.docker.internal:8099 docker compose --profile worker up --build -d
 *   node scripts/browser-e2e.mjs
 *
 * Checks that the browser fills the form and shows screenshots, never
 * submits before the candidate approves the filled form, submits exactly
 * once after, and hands over (with nothing submitted) on an unknown
 * required field, a form that changed, a cancel, or a private address. A
 * form with an "I'm not a robot" check is filled, then the candidate ticks
 * it in the live view and it is submitted once. A form embedded in an
 * iframe is found, its required consent box ticked only once the candidate
 * agreed, named in the approval, and submitted once. Then the same one-tap loop from Telegram.
 *
 * Next to a running dev stack, use another project so `docker compose exec`
 * here reaches the test database: COMPOSE_PROJECT_NAME=matrix-e2e.
 */
import http from "node:http";
import net from "node:net";
import { execFileSync } from "node:child_process";

const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
const SITE_PORT = Number(process.env.E2E_SITE_PORT ?? 8097); // another port when 8097 is taken
const SITE = `http://host.docker.internal:${SITE_PORT}`;
let passed = 0;
const failures = [];
const check = (name, cond, detail = "") => {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ----------------------------------------- address guard (unit checks) */
{
  const { privateIp, makeGuard } = await import("../worker/guard.mjs");
  check(
    "private ranges recognised",
    ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.20.0.5", "192.168.1.1", "100.64.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"].every(privateIp) &&
      !["8.8.8.8", "142.250.1.1", "2606:4700::1111"].some(privateIp),
  );
  const guard = makeGuard(["host.docker.internal"], async (h) => (h === "db" ? [{ address: "172.18.0.2" }] : [{ address: "93.184.216.34" }]));
  check(
    "guard: public and allowed hosts only, http(s) only",
    (await guard("https://careers.example.com/apply")) &&
      (await guard("http://host.docker.internal:8097/x")) &&
      !(await guard("http://db:5432/")) &&
      !(await guard("http://169.254.169.254/latest")) &&
      !(await guard("file:///etc/passwd")) &&
      !(await guard("ftp://example.com/")),
  );
}

/* ------------------------------------------------- fixture careers site */
const submissions = {}; // path -> [fields]
const gets = {};
const form = (n, { captcha = false, extra = false, phone = true, consent = false, code = false, why = false } = {}) => `<!doctype html><html><head><title>Apply · E2E Forms</title></head><body>
<h1>Apply for Frontend Developer</h1>
<form method="post" action="/apply/${n}" enctype="multipart/form-data">
  <div class="field"><label for="name">Full name *</label><input id="name" name="name" required></div>
  <div class="field"><label for="email">Email *</label><input id="email" name="email" type="email" required></div>
  ${phone ? `<div class="field"><label for="phone">Phone</label><input id="phone" name="phone" type="tel"></div>` : ""}
  <div class="field"><label for="notice">Notice period</label>
    <select id="notice" name="notice"><option value="">Select</option><option value="0">Immediate</option><option value="30">30 days</option><option value="60">60 days</option></select></div>
  <div class="field"><label for="ctc">Current CTC (LPA)</label><input id="ctc" name="ctc"></div>
  ${extra ? `<div class="field"><label for="besttime">Best time to call *</label><input id="besttime" name="besttime" required></div>` : ""}
  ${why ? `<div class="field"><label for="why">Why do you want to join us? *</label><textarea id="why" name="why" required></textarea></div>` : ""}
  <div class="field"><label for="cv">Resume</label><input id="cv" name="cv" type="file" required></div>
  <div class="field"><label for="note">Anything else?</label><textarea id="note" name="note"></textarea></div>
  ${consent ? `<div class="field"><label><input type="checkbox" name="consent" value="yes" required> I agree to the privacy policy *</label></div>` : ""}
  ${code ? `<div class="d-flex"><img id="imgCaptcha" alt="Captcha" width="120" height="40" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="><input type="text" id="captcha" name="captcha" placeholder="Captcha" required></div>` : ""}
  ${captcha ? `<div style="height:700px"></div>
  <div class="g-recaptcha" data-sitekey="test" style="width:100%;height:140px;border:1px solid #999;display:flex;align-items:center;justify-content:center;cursor:pointer"
    onclick="this.querySelector('textarea').value='token-' + Date.now(); this.querySelector('span').textContent='Verified'">
    <span>I'm not a robot</span><textarea name="g-recaptcha-response" style="display:none"></textarea></div>
  <div style="height:900px"></div>` : ""}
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
      return res.end(`<!doctype html><title>Thanks</title><h1>Thank you for applying!</h1><p>We have received your application.</p>`);
    }
    if (url.pathname.startsWith("/embed/")) {
      return res.end(`<!doctype html><title>Careers</title><h1>Frontend Developer</h1><iframe src="/apply/${n}" style="width:100%;height:1400px;border:0"></iframe>`);
    }
    if (url.pathname.startsWith("/jobs/")) {
      return res.end(`<!doctype html><title>Frontend Developer</title><h1>Frontend Developer</h1><p>Join us.</p><a href="/apply/${n}">Apply now</a>`);
    }
    if (url.pathname.startsWith("/apply/")) {
      gets[n] = (gets[n] ?? 0) + 1;
      return res.end(form(n, { captcha: n === "2" || n === "8", extra: n === "3", phone: !(n === "4" && gets[n] > 1), consent: n === "9", code: n === "10", why: n === "11" }));
    }
    res.statusCode = 404;
    res.end("not found");
  });
});
await new Promise((r) => site.listen(SITE_PORT, "0.0.0.0", r));

/* ------------------------------------------------------- mock Bot API */
const CHAT = 980000 + Math.floor(Math.random() * 9999);
const sent = [];
const updates = [];
let updateId = Math.floor(Date.now() / 1000); // the bot stores its offset: keep ids increasing across runs
let messageId = 500;
const tgMsg = (text) => ({ message_id: ++messageId, date: 0, chat: { id: CHAT, type: "private" }, text });
const from = { id: CHAT, is_bot: false, first_name: "Asha", username: "asha" };
const pushText = (text) => updates.push({ update_id: updateId++, message: { ...tgMsg(text), from } });
const pushCallback = (data) => updates.push({ update_id: updateId++, callback_query: { id: `cq${updateId}`, from, message: tgMsg(""), data } });
const bot = http.createServer((req, res) => {
  let body = Buffer.alloc(0);
  req.on("data", (c) => (body = Buffer.concat([body, c])));
  req.on("end", () => {
    const method = req.url.split("/").pop();
    let payload = {};
    if ((req.headers["content-type"] ?? "").includes("json") && body.length) payload = JSON.parse(body.toString());
    if (method === "sendDocument" || method === "sendPhoto") {
      const t = body.toString("latin1");
      payload = {
        chat_id: Number(/name="chat_id"\r\n\r\n(\d+)/.exec(t)?.[1]),
        caption: /name="caption"\r\n\r\n([\s\S]*?)\r\n--/.exec(t)?.[1],
        jpeg: t.includes("\xff\xd8\xff"),
      };
    }
    const reply = (result) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, result }));
    };
    if (method === "getUpdates") {
      const ready = () => updates.filter((u) => u.update_id >= (payload.offset ?? 0));
      if (ready().length) return reply(ready());
      return setTimeout(() => reply(ready()), 500);
    }
    if (method === "getMe") return reply({ id: 1, is_bot: true, first_name: "MATRIX", username: "matrix_test_bot" });
    sent.push({ method, ...payload });
    if (["sendMessage", "sendDocument", "sendPhoto"].includes(method)) return reply(tgMsg(payload.text ?? ""));
    return reply(true);
  });
});
await new Promise((r) => bot.listen(8099, "0.0.0.0", r));

/* ------------------------------------------- SMTP sink (port 2525) */
// With SMTP_URL=smtp://host.docker.internal:2525 the API sends approved emails here.
const mails = [];
const smtp = net.createServer((sock) => {
  let buf = "";
  let mail = null;
  let data = false;
  sock.write("220 e2e-smtp ready\r\n");
  sock.on("data", (chunk) => {
    buf += chunk.toString("latin1");
    for (;;) {
      if (data) {
        const end = buf.indexOf("\r\n.\r\n");
        if (end < 0) return;
        mail.data = buf.slice(0, end);
        buf = buf.slice(end + 5);
        data = false;
        mails.push(mail);
        sock.write("250 queued\r\n");
        continue;
      }
      const nl = buf.indexOf("\r\n");
      if (nl < 0) return;
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 2);
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === "EHLO" || cmd === "HELO") sock.write("250-e2e-smtp\r\n250 8BITMIME\r\n");
      else if (cmd === "MAIL") (mail = { from: line, rcpt: [] }), sock.write("250 ok\r\n");
      else if (cmd === "RCPT") mail.rcpt.push(line), sock.write("250 ok\r\n");
      else if (cmd === "DATA") (data = true), sock.write("354 go on\r\n");
      else if (cmd === "QUIT") sock.end("221 bye\r\n");
      else sock.write("250 ok\r\n");
    }
  });
  sock.on("error", () => {});
});
await new Promise((r) => smtp.listen(2525, "0.0.0.0", r));

/* ------------------------------------------- mock Claude (port 8098) */
// Answer drafts get a written answer; anything else (label matching) gets none.
const WHY_ANSWER =
  "I enjoy building React interfaces as a Developer, and this Frontend Developer role lets me keep doing that on products people use every day. I would bring care for detail, clear communication and steady delivery to the team.";
const draftRequests = [];
const ai = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const text = JSON.stringify(JSON.parse(body || "{}").messages ?? []);
    let reply = "{}";
    if (text.includes("<questions>")) {
      draftRequests.push(text);
      reply = JSON.stringify({ answers: { "Why do you want to join us?": WHY_ANSWER } });
    }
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
await new Promise((r) => ai.listen(8098, "0.0.0.0", r));

/* ------------------------------------------------------------- helpers */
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
async function waitRun(id, statuses, ms = 90_000) {
  const end = Date.now() + ms;
  let run;
  while (Date.now() < end) {
    run = (await call("GET", `/api/me/agent/runs/${id}`)).data;
    // A status and its steps are written together (reliability-e2e checks
    // it), so the first read with the status has the steps too.
    if (statuses.includes(run.status)) return run;
    await sleep(500);
  }
  return run;
}
async function waitSent(name, pred, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = sent.find(pred);
    if (hit) return hit;
    await sleep(250);
  }
  check(name, false, "timed out");
}
const toChat = (s) => s.chat_id === CHAT;
const buttons = (s) => JSON.stringify(s?.reply_markup ?? "");
const CO = `e2e-browser-${Date.now()}`;
const job = (n, url, company = CO) =>
  psql(
    `INSERT INTO jobs (id, company_id, title, category, job_type, work_mode, location, experience_min, experience_max, summary, source_url, posted_at, first_discovered_at, last_checked_at, status, verification) ` +
      `VALUES ('${CO}-${n}', '${company}', 'Frontend Developer ${n}', 'Engineering', 'Full-time', 'On-site', 'Vadodara', 0, 5, 'Build React apps.', '${url}', now(), now(), now(), 'open', 'live') RETURNING id`,
  ).split("\n")[0];
const company = (id, name) =>
  psql(
    `INSERT INTO companies (id, name, initials, tint, website, career_page_status, industry, presence, headquarters, description, verified_on, city) ` +
      `VALUES ('${id}', '${name}', 'EF', '#64748b', '${SITE}', 'not_verified', 'Software', 'Office', 'Vadodara', 'Test company for the browser worker.', current_date, 'Vadodara')`,
  );
async function startRun(jobId) {
  const app = (await call("POST", "/api/me/applications", { jobId })).data;
  const r = await call("POST", `/api/me/applications/${app.id}/agent`);
  const run = await waitRun(r.data.id, ["awaiting_approval", "needs_input", "failed"], 20_000);
  return { app, run };
}
async function fillAndWait(runId) {
  const r = await call("POST", `/api/me/agent/runs/${runId}/browser`);
  if (r.status !== 200) return { status: r.status, run: r.data };
  return { status: 200, run: await waitRun(runId, ["awaiting_submit", "handoff", "done", "cancelled"]) };
}

try {
  company(CO, "E2E Forms Ltd");
  // Its own company: MATRIX sends at most 3 applications to one company.
  company(`${CO}-embed`, "E2E Embedded Ltd");
  company(`${CO}-code`, "E2E Picture Code Ltd");
  company(`${CO}-why`, "E2E Why Ltd");
  company(`${CO}-mail`, "E2E Mail Ltd");
  company(`${CO}-wd`, "E2E Workday Ltd");
  company(`${CO}-gone`, "E2E Gone Ltd");
  psql(`UPDATE companies SET apply_email = 'careers@mail-e2e.example' WHERE id = '${CO}-mail'`);
  const ids = {
    happy: job(1, `${SITE}/jobs/1`),
    captcha: job(2, `${SITE}/apply/2`),
    extra: job(3, `${SITE}/apply/3`),
    changing: job(4, `${SITE}/apply/4`),
    telegram: job(5, `${SITE}/jobs/5`),
    cancel: job(6, `${SITE}/apply/6`),
    metadata: job(7, "http://169.254.169.254/latest/meta-data/"),
    captchaStop: job(8, `${SITE}/apply/8`),
    embedded: job(9, `${SITE}/embed/9`, `${CO}-embed`),
    code: job(10, `${SITE}/apply/10`, `${CO}-code`),
    why: job(11, `${SITE}/apply/11`, `${CO}-why`),
    whyAi: job(12, `${SITE}/apply/11?again`, `${CO}-why`),
    mail: job(13, `${SITE}/jobs/13`, `${CO}-mail`),
    workday: job(14, "https://e2e.wd1.myworkdayjobs.com/en-US/careers/job/Vadodara/Frontend-Developer_14", `${CO}-wd`),
    // .invalid never resolves (RFC 2606): a job link whose site is gone
    gone: job(15, "https://careers.gone-e2e.invalid/jobs/15", `${CO}-gone`),
  };

  const email = `browser-${Date.now()}@example.com`;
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

  /* 1. web: fill, screenshot, approve, submit once */
  let { app, run } = await startRun(ids.happy);
  check("page run waits for approval", run.channel === "page" && run.status === "awaiting_approval", `${run.channel} ${run.status}`);
  for (let i = 0; i < 40 && !run.cloudBrowser; i++) {
    await sleep(500);
    run = (await call("GET", `/api/me/agent/runs/${run.id}`)).data;
  }
  check("cloud browser offered (worker is polling)", run.cloudBrowser === true);
  const { run: filled } = await fillAndWait(run.id);
  check("browser filled the form and waits", filled.status === "awaiting_submit", `${filled.status} ${filled.steps.at(-1)?.title}: ${filled.steps.at(-1)?.detail}`);
  const titles = filled.steps.map((s) => s.title);
  check("opened the job page, then clicked Apply", titles.includes("Opened host.docker.internal") && titles.includes("Clicked Apply"), titles.join(" | "));
  check("each field reported", ["Filled Full name", "Filled Email", "Filled Notice period", "Filled Current CTC (LPA)"].every((t) => titles.includes(t)) && titles.includes("Attached your resume"), titles.join(" | "));
  const shots = filled.steps.filter((s) => s.data?.shot);
  check("screenshots after actions", shots.length >= 3, `${shots.length}`);
  const img = await fetch(`${BASE}/api/me/agent/runs/${run.id}/shots/${shots.at(-1).seq}`, { headers: { cookie } });
  const bytes = new Uint8Array(await img.arrayBuffer());
  check("screenshot served as JPEG", img.status === 200 && img.headers.get("content-type") === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8);
  check("screenshot private to the candidate", (await fetch(`${BASE}/api/me/agent/runs/${run.id}/shots/${shots.at(-1).seq}`)).status === 401);
  check("nothing submitted before approval", !submissions["1"]);
  check("filled form waits for approval", filled.steps.at(-1).kind === "approval" && /Nothing has been submitted/.test(filled.steps.at(-1).detail));
  r = await call("GET", "/api/me/applications");
  check("application still Awaiting Approval", r.data.find((a) => a.id === app.id)?.status === "Awaiting Approval");

  r = await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  check("approve submit", r.status === 200 && r.data.status === "browser");
  run = await waitRun(run.id, ["done", "handoff", "cancelled"]);
  check("submitted and done", run.status === "done", `${run.status} ${run.steps.at(-1)?.detail}`);
  const got = submissions["1"] ?? [];
  check("submitted exactly once", got.length === 1, `${got.length}`);
  check(
    "company received the approved answers and the resume",
    got[0]?.name === "Asha Patel" && got[0]?.email === email && got[0]?.notice === "30" && got[0]?.ctc === "6" && got[0]?.cv === "file:Asha_CV.pdf" && got[0]?.note === "",
    JSON.stringify(got[0]),
  );
  check("proof from the page", /We have received your application/.test(run.steps.find((s) => s.title === "Application sent")?.detail ?? ""));
  check("screenshot of the page after Submit", run.steps.some((s) => s.title === "The page after Submit" && s.data?.shot));
  r = await call("GET", "/api/me/applications");
  check("application Submitted", r.data.find((a) => a.id === app.id)?.status === "Submitted");
  r = await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  check("a finished run can't be submitted again", r.status === 409);

  /* 2. "I'm not a robot": filled, then ticked by the candidate in the live view */
  const liveStep = async (id) => {
    for (let i = 0; i < 120; i++) {
      const cur = (await call("GET", `/api/me/agent/runs/${id}`)).data;
      if (cur.status !== "browser") return { cur };
      const s = cur.steps.at(-1);
      if (s?.data?.live) return { cur, step: s };
      await sleep(500);
    }
    return {};
  };
  ({ run } = await startRun(ids.captcha));
  ({ run } = await fillAndWait(run.id));
  check("robot-check form is filled, not handed over", run.status === "awaiting_submit", `${run.status} ${run.steps.at(-2)?.detail}`);
  check("approval says the candidate will tick it", /I'm not a robot/.test(run.steps.at(-1)?.detail ?? ""), run.steps.at(-1)?.detail);
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  let live = await liveStep(run.id);
  check("live view asks the candidate to tick it", live.step?.title === "Tick “I'm not a robot”", live.cur?.status);
  check("nothing submitted before the check", !submissions["2"]);
  let frame;
  for (let i = 0; i < 20 && frame?.status !== 200; i++) {
    frame = await fetch(`${BASE}/api/me/agent/runs/${run.id}/live`, { headers: { cookie } });
    if (frame.status !== 200) await sleep(500);
  }
  check("live frame is a JPEG for the candidate only", frame.status === 200 && frame.headers.get("content-type") === "image/jpeg" && (await fetch(`${BASE}/api/me/agent/runs/${run.id}/live`)).status === 401);
  r = await call("POST", `/api/me/agent/runs/${run.id}/live/click`, { x: 2, y: 0.5 });
  check("clicks outside the view refused", r.status === 422);
  r = await call("POST", `/api/me/agent/runs/${run.id}/live/click`, { x: 0.5, y: 0.5 });
  check("candidate's click accepted", r.status === 204, String(r.status));
  run = await waitRun(run.id, ["done", "handoff"]);
  check("submitted once after the candidate's tick", run.status === "done" && (submissions["2"] ?? []).length === 1, `${run.status} ${run.steps.at(-1)?.detail}`);
  check("the check's token went with the form", /^token-/.test(submissions["2"]?.[0]?.["g-recaptcha-response"] ?? ""), JSON.stringify(submissions["2"]?.[0]));
  check("live view closed after the run", (await fetch(`${BASE}/api/me/agent/runs/${run.id}/live`, { headers: { cookie } })).status === 404);

  /* 2b. stopped during the robot check: nothing submitted */
  ({ run } = await startRun(ids.captchaStop));
  ({ run } = await fillAndWait(run.id));
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  live = await liveStep(run.id);
  r = await call("POST", `/api/me/agent/runs/${run.id}/cancel`);
  check("stop during the robot check", live.step && r.data.status === "cancelled");
  await sleep(3000);
  check("stopped robot-check form not submitted", !submissions["8"]);

  /* 2c. a picture code (as on Keka): the candidate types it in the live view */
  ({ run } = await startRun(ids.code));
  ({ run } = await fillAndWait(run.id));
  check("picture-code form is filled, not handed over", run.status === "awaiting_submit", `${run.status} ${run.steps.at(-2)?.detail}`);
  check("approval says the candidate types the picture code", /picture code/.test(run.steps.at(-1)?.detail ?? ""), run.steps.at(-1)?.detail);
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  live = await liveStep(run.id);
  check("live view asks for the picture code", live.step?.title === "Type the code from the picture", live.step?.title);
  r = await call("POST", `/api/me/agent/runs/${run.id}/live/type`, { text: " " });
  check("an empty code is refused", r.status === 422, String(r.status));
  // as on the page: the code box appears with the first live picture
  for (let i = 0; i < 40 && (await fetch(`${BASE}/api/me/agent/runs/${run.id}/live`, { headers: { cookie } })).status !== 200; i++) await sleep(250);
  r = await call("POST", `/api/me/agent/runs/${run.id}/live/type`, { text: "7XK2P" });
  check("the candidate's code accepted", r.status === 204, String(r.status));
  run = await waitRun(run.id, ["done", "handoff"]);
  check("submitted once with the candidate's code", run.status === "done" && (submissions["10"] ?? []).length === 1 && submissions["10"][0].captcha === "7XK2P", `${run.status} ${JSON.stringify(submissions["10"]?.[0])}`);

  /* 3. a required field MATRIX has no answer for */
  ({ run } = await startRun(ids.extra));
  ({ run } = await fillAndWait(run.id));
  check("unknown required field → over to you", run.status === "handoff" && run.steps.some((s) => /Best time to call/.test(s.detail ?? "")), run.steps.at(-2)?.detail);
  const over = run.steps.at(-1);
  check("the hand-off asks the form's question", over.title === "Over to you" && JSON.stringify(over.data?.questions) === JSON.stringify(["Best time to call"]), JSON.stringify(over.data));
  r = await call("POST", `/api/me/agent/runs/${run.id}/retry`, { answers: [{ question: "Something else", answer: "x" }] });
  check("only the form's own questions are accepted", r.status === 422, String(r.status));
  r = await call("POST", `/api/me/agent/runs/${run.id}/retry`, { answers: [{ question: "Best time to call", answer: "After 6 pm" }] });
  check("answer once: the form is filled again", r.status === 200 && r.data.status === "browser", `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  run = await waitRun(run.id, ["awaiting_submit", "handoff", "done", "cancelled"]);
  check("the retried form is ready for approval", run.status === "awaiting_submit", `${run.status} ${run.steps.at(-1)?.detail}`);
  check("the answer was typed into the form", (run.draft?.browser?.labels ?? []).includes("Best time to call"), JSON.stringify(run.draft?.browser));
  r = await call("GET", "/api/me/answers");
  check("the answer is saved for later forms", (r.data.custom ?? []).some((c) => c.question === "Best time to call" && c.answer === "After 6 pm"), JSON.stringify(r.data.custom));
  await call("POST", `/api/me/agent/runs/${run.id}/cancel`);

  /* 3b. a required open question: no draft without consent, then an AI draft named for approval */
  ({ run } = await startRun(ids.why));
  ({ run } = await fillAndWait(run.id));
  check("no AI draft without consent to AI help", run.status === "handoff" && draftRequests.length === 0, `${run.status} ${draftRequests.length}`);
  await call("POST", `/api/me/agent/runs/${run.id}/cancel`);
  r = await call("GET", "/api/me/settings");
  await call("PUT", "/api/me/settings", { ...r.data, aiDrafts: true });
  ({ run } = await startRun(ids.whyAi));
  ({ run } = await fillAndWait(run.id));
  check("open question drafted: the form waits for approval", run.status === "awaiting_submit", `${run.status} ${run.steps.at(-1)?.detail}`);
  const wrote = run.steps.find((s) => s.title === "Filled Why do you want to join us?");
  check("the drafted answer is marked as AI-written", /AI wrote this answer/.test(wrote?.detail ?? ""), JSON.stringify(wrote));
  const gateWhy = run.steps.at(-1);
  check("the approval shows the AI's text", gateWhy.kind === "approval" && /Written by AI/.test(gateWhy.detail) && gateWhy.detail.includes(WHY_ANSWER), gateWhy.detail);
  check("nothing submitted before approval (AI draft)", !submissions["11"]);
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  run = await waitRun(run.id, ["done", "handoff"]);
  check("submitted once with the approved text", run.status === "done" && (submissions["11"] ?? []).length === 1 && submissions["11"][0].why === WHY_ANSWER, `${run.status} ${JSON.stringify(submissions["11"]?.[0])}`);
  check("drafted once, not again at submit", draftRequests.length === 1, String(draftRequests.length));
  check("the draft's prompt holds the job, not contact details", draftRequests[0]?.includes("Frontend Developer 12") && !draftRequests[0]?.includes(email) && !draftRequests[0]?.includes("98765"));
  r = await call("GET", "/api/me/settings");
  await call("PUT", "/api/me/settings", { ...r.data, aiDrafts: false });
  // eight browser fills so far; the day's limit is 10: start the rest fresh
  psql(`DELETE FROM audit_log WHERE user_id = (SELECT id FROM users WHERE email = '${email}') AND action = 'browser_fill'`);

  /* 4. the form changed between approval and submit */
  ({ run } = await startRun(ids.changing));
  ({ run } = await fillAndWait(run.id));
  check("changing form filled first", run.status === "awaiting_submit");
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  run = await waitRun(run.id, ["done", "handoff"]);
  check("changed form → not submitted", run.status === "handoff" && !submissions["4"] && run.steps.some((s) => /isn't the same/.test(s.detail ?? "")), run.steps.at(-2)?.detail);

  /* 4b. a form embedded in an iframe, with a required consent box */
  ({ run } = await startRun(ids.embedded));
  ({ run } = await fillAndWait(run.id));
  const ask9 = run.steps.at(-1)?.data?.asks?.[0];
  check("a consent isn't ticked without permission: the candidate is asked", run.status === "handoff" && run.stopCode === "consent" && run.state === "NEEDS_INPUT" && ask9?.kind === "consent", `${run.status} ${run.stopCode} ${JSON.stringify(run.steps.at(-1)?.data)}`);
  check("and no step says it was ticked", !run.steps.some((s) => /^Ticked/.test(s.title)));
  r = await call("POST", `/api/me/agent/runs/${run.id}/retry`, { answers: [{ question: ask9?.label, answer: "maybe" }] });
  check("agreeing takes a clear Yes", r.status === 422, String(r.status));
  r = await call("POST", `/api/me/agent/runs/${run.id}/retry`, { answers: [{ question: ask9?.label, answer: "Yes" }] });
  check("the candidate agrees: filled again", r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  run = await waitRun(run.id, ["awaiting_submit", "handoff", "done", "cancelled"]);
  const t9 = run.steps.map((s) => s.title);
  check("embedded form found and filled", run.status === "awaiting_submit" && t9.includes("The form is embedded in the page") && t9.includes("Filled Email"), `${run.status} ${t9.join(" | ")}`);
  check("required consent ticked and named for approval", t9.some((t) => /^Ticked “I agree to the privacy policy/.test(t)) && /required consent/.test(run.steps.at(-1)?.detail ?? ""), run.steps.at(-1)?.detail);
  check("nothing submitted before approval (embedded)", !submissions["9"]);
  await call("POST", `/api/me/agent/runs/${run.id}/submit`);
  run = await waitRun(run.id, ["done", "handoff"]);
  check("embedded form submitted once, with consent", run.status === "done" && (submissions["9"] ?? []).length === 1 && submissions["9"][0].consent === "yes", `${run.status} ${run.steps.at(-1)?.detail} ${JSON.stringify(submissions["9"])}`);

  /* 5. cancel at the filled form */
  ({ run } = await startRun(ids.cancel));
  ({ run } = await fillAndWait(run.id));
  r = await call("POST", `/api/me/agent/runs/${run.id}/cancel`);
  check("cancel at the filled form", r.data.status === "cancelled");
  await sleep(3000);
  check("cancelled form not submitted", !submissions["6"]);

  /* 6. private addresses are never opened */
  ({ run } = await startRun(ids.metadata));
  const startedAs = run.status;
  let opened;
  ({ run, status: opened } = await fillAndWait(run.id));
  check("private address refused", run.status === "handoff" && run.steps?.some((s) => /doesn't open this address/.test(s.detail ?? "")), `started ${startedAs}, /browser ${opened}, ${run.status}: ${JSON.stringify(run.error ?? run.steps?.slice(-3).map((s) => s.title))}`);
  // a dead link is said to be one, not passed off as a security refusal
  ({ run } = await startRun(ids.gone));
  ({ run } = await fillAndWait(run.id));
  check("a job link whose site has no address is called that", run.status === "handoff" && run.steps?.some((s) => /careers\.gone-e2e\.invalid\) has no address/.test(s.detail ?? "")) && !run.steps?.some((s) => /doesn't open this address/.test(s.detail ?? "")), `${run.status}: ${JSON.stringify(run.steps?.slice(-3).map((s) => [s.title, s.detail]))}`);

  /* 6b. email: approved, then sent by MATRIX once, only to the published address */
  ({ run } = await startRun(ids.mail));
  check("email run waits for approval", run.channel === "email" && run.status === "awaiting_approval", `${run.channel} ${run.status}`);
  r = await call("POST", `/api/me/agent/runs/${run.id}/send`);
  check("can't send before approval", r.status === 409 && mails.length === 0, String(r.status));
  r = await call("POST", `/api/me/agent/runs/${run.id}/approve`, { subject: "Application: Frontend Developer 13", body: "Hello,\n\nI would like to apply.\n\nAsha" });
  check("approved email offers Send it for me", r.status === 200 && r.data.status === "handoff" && r.data.canSend === true, JSON.stringify(r.data).slice(0, 200));
  psql(`UPDATE companies SET apply_email = 'someone-else@elsewhere.example' WHERE id = '${CO}-mail'`);
  r = await call("POST", `/api/me/agent/runs/${run.id}/send`);
  check("not sent when the published address changed", r.status === 409 && mails.length === 0, String(r.status));
  psql(`UPDATE companies SET apply_email = 'careers@mail-e2e.example' WHERE id = '${CO}-mail'`);
  r = await call("POST", `/api/me/agent/runs/${run.id}/send`);
  check("sent by MATRIX: run done", r.status === 200 && r.data.status === "done", `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  check("exactly one email", mails.length === 1, String(mails.length));
  const m0 = mails[0] ?? { rcpt: [], data: "" };
  const head = m0.data.split("\r\n\r\n")[0];
  check(
    "to the company, Cc the candidate",
    m0.rcpt.length === 2 && m0.rcpt.some((x) => x.includes("careers@mail-e2e.example")) && m0.rcpt.some((x) => x.includes(email)),
    JSON.stringify(m0.rcpt),
  );
  check("from the candidate via MATRIX, replies to the candidate", /From: "?Asha Patel via MATRIX"? <apply@matrix\.test>/.test(head) && /Reply-To:/.test(head) && head.includes(email), head);
  check("the approved text and the resume", m0.data.includes("Application: Frontend Developer 13") && m0.data.includes("I would like to apply.") && m0.data.includes("Asha_CV.pdf"));
  r = await call("POST", `/api/me/agent/runs/${run.id}/send`);
  check("a sent email isn't sent again", r.status === 409 && mails.length === 1, String(r.status));
  r = await call("GET", "/api/me/applications");
  check("email application Submitted", r.data.find((a) => a.jobId === ids.mail)?.status === "Submitted", JSON.stringify(r.data.find((a) => a.jobId === ids.mail)));

  /* 6c. a site that needs the candidate's own account (Workday): assisted, never signed in for them */
  ({ run } = await startRun(ids.workday));
  check("account site: no cloud browser offered", run.status === "awaiting_approval" && run.cloudBrowser === false, `${run.status} ${run.cloudBrowser}`);
  check("account site: says it needs the candidate's own account", run.steps.some((s) => /needs your own account/.test(s.detail ?? "")), run.steps.map((s) => s.detail).join(" | ").slice(0, 300));
  r = await call("POST", `/api/me/agent/runs/${run.id}/browser`);
  check("account site: the cloud browser refuses it", r.status === 409, String(r.status));
  r = await call("POST", `/api/me/agent/runs/${run.id}/approve`, {});
  const guide = r.data?.steps?.find((s) => s.title === "You approved the answers")?.detail ?? "";
  check("account site: step-by-step guide after approval", r.status === 200 && r.data.status === "handoff" && /Fill this step/.test(guide) && /never handles passwords/.test(guide), guide);
  await call("POST", `/api/me/agent/runs/${run.id}/cancel`);

  /* 7. worker API needs its token */
  check("worker API refuses without token", (await fetch(`${BASE}/api/worker/claim`, { method: "POST" })).status === 401);

  /* 8. Telegram: one tap to fill, one tap to submit */
  r = await call("POST", "/api/me/telegram/link");
  pushText(`/start ${new URL(r.data.url).searchParams.get("start")}`);
  await waitSent("bot linked", (s) => toChat(s) && s.method === "sendMessage");
  const userId = psql(`SELECT id FROM users WHERE email = '${email}'`);
  // the scenarios above used the day's browser fills (10, a real limit): start this one fresh
  psql(`DELETE FROM audit_log WHERE user_id = '${userId}' AND action = 'browser_fill'`);
  const nid = psql(
    `INSERT INTO notifications (user_id, kind, job_id, title, body, score, telegram_sent_at) VALUES ('${userId}', 'job_match', '${ids.telegram}', 'Alert', 'Body', 80, now()) RETURNING id`,
  ).split("\n")[0];
  pushCallback(`apply:${nid}`);
  const offer = await waitSent("Fill it for me offered", (s) => toChat(s) && buttons(s).includes("ag:fill:"));
  const runId = /ag:fill:([0-9a-f-]{36})/.exec(buttons(offer))?.[1];
  check("Telegram offers Fill it for me", !!runId);
  pushCallback(`ag:fill:${runId}`);
  const photo = await waitSent("filled form photo", (s) => toChat(s) && s.method === "sendPhoto" && /filled form/.test(s.caption ?? ""));
  check("screenshot of the filled form sent as a photo", photo?.jpeg === true);
  const gate = await waitSent("submit buttons", (s) => toChat(s) && buttons(s).includes("ag:sub:"));
  check("Submit it / I'll do it myself buttons", buttons(gate).includes("ag:self:"));
  check("nothing submitted from Telegram yet", !submissions["5"]);
  pushCallback(`ag:sub:${runId}`);
  await waitSent("done in Telegram", (s) => toChat(s) && /Recorded as sent/.test(s.text ?? ""), 90_000);
  check("submitted once from Telegram", (submissions["5"] ?? []).length === 1);
  check("photo of the page after Submit", sent.some((s) => toChat(s) && s.method === "sendPhoto" && /after Submit/.test(s.caption ?? "")));

  await call("DELETE", "/api/me", { password: "correct horse battery" });
} finally {
  try {
    psql(`DELETE FROM companies WHERE id = '${CO}'`);
  } catch {}
  site.close();
  bot.close();
  ai.close();
  smtp.close();
}

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  const transcript = sent.filter(toChat).map((m) => `  [${m.method}] ${(m.text ?? m.caption ?? "").slice(0, 100).replace(/\n/g, " ")}`);
  console.log("\nChat transcript:\n" + transcript.join("\n"));
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
process.exit(0);
