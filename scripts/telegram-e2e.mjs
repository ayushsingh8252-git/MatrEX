/**
 * End-to-end test of the Telegram apply loop against a mock Bot API.
 *
 * The API must run with TELEGRAM_BOT_TOKEN set and TELEGRAM_API_BASE pointing
 * at this script's mock (port 8099). With docker compose:
 *
 *   TELEGRAM_BOT_TOKEN=123456:e2e-test-token-not-a-real-bot-token-000 TELEGRAM_BOT_USERNAME=matrix_test_bot \
 *   TELEGRAM_API_BASE=http://host.docker.internal:8099 docker compose up -d
 *   node scripts/telegram-e2e.mjs
 *
 * Flow: sign up on the web, link Telegram, receive a job alert, tap Apply,
 * answer the agent's question by typing, approve, receive the resume, tap
 * "I've sent it", and check the application is Submitted. Uses
 * `docker compose exec db psql` to create the alert.
 */
import http from "node:http";
import { execFileSync } from "node:child_process";

const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
const CHAT = 990000 + Math.floor(Math.random() * 9999);
let passed = 0;
const failures = [];
const check = (name, cond, detail = "") => {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
};

/* ------------------------------------------------------------ mock Bot API */
const sent = []; // { method, chat_id, text, reply_markup, ... }
const updates = [];
let updateId = Math.floor(Date.now() / 1000); // the bot stores its offset, so keep ids increasing across runs
let messageId = 100;
const msg = (chatId, text) => ({ message_id: ++messageId, date: 0, chat: { id: chatId, type: "private" }, text });
const from = { id: CHAT, is_bot: false, first_name: "Tester", username: "tester" };
const pushText = (text) => updates.push({ update_id: updateId++, message: { ...msg(CHAT, text), from } });
const pushCallback = (data) =>
  updates.push({ update_id: updateId++, callback_query: { id: `cq${updateId}`, from, message: msg(CHAT, ""), data } });

const server = http.createServer((req, res) => {
  let body = Buffer.alloc(0);
  req.on("data", (c) => (body = Buffer.concat([body, c])));
  req.on("end", () => {
    const method = req.url.split("/").pop();
    let payload = {};
    if ((req.headers["content-type"] ?? "").includes("json") && body.length) payload = JSON.parse(body.toString());
    if (method === "sendDocument") {
      const text = body.toString("latin1");
      payload = { chat_id: Number(/name="chat_id"\r\n\r\n(\d+)/.exec(text)?.[1]), document: /filename="([^"]+)"/.exec(text)?.[1] };
    }
    const reply = (result) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, result }));
    };
    if (method === "getUpdates") {
      const offset = payload.offset ?? 0;
      const ready = () => updates.filter((u) => u.update_id >= offset);
      if (ready().length) return reply(ready());
      return setTimeout(() => reply(ready()), 500);
    }
    if (method === "getMe") return reply({ id: 1, is_bot: true, first_name: "MATRIX", username: "matrix_test_bot" });
    sent.push({ method, ...payload });
    if (method === "sendMessage" || method === "sendDocument") return reply(msg(payload.chat_id, payload.text ?? ""));
    return reply(true);
  });
});
await new Promise((r) => server.listen(8099, "0.0.0.0", r));

/* ------------------------------------------------------------- API client */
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
async function waitFor(name, pred, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = sent.find(pred);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 200));
  }
  check(name, false, "timed out");
  return undefined;
}
const toChat = (s) => s.chat_id === CHAT;
const buttons = (s) => JSON.stringify(s?.reply_markup ?? "");

try {
  // account with a resume
  const email = `tg-${Date.now()}@example.com`;
  let r = await call("POST", "/api/auth/signup", { fullName: "Telegram Tester", email, password: "correct horse battery" });
  check("signup", r.status === 201);
  r = await call("GET", "/api/me/profile");
  await call("PUT", "/api/me/profile", {
    ...r.data,
    phone: "+91 98765 43210",
    currentLocation: "Vadodara",
    currentRole: "Developer",
    totalExperienceYears: 2,
    skills: ["React"],
  });
  for (const [k, v] of [["current_ctc_lpa", "6"], ["work_authorization", "Indian citizen"], ["willing_to_relocate", "Yes"]]) {
    await call("PUT", `/api/me/answers/${k}`, { answer: v });
  }
  const form = new FormData();
  form.append("file", new Blob(["%PDF-1.4\n%%EOF"], { type: "application/pdf" }), "Tester_CV.pdf");
  await fetch(`${BASE}/api/me/resume`, { method: "POST", headers: { cookie }, body: form });

  // link Telegram
  r = await call("POST", "/api/me/telegram/link");
  const code = new URL(r.data.url).searchParams.get("start");
  check("link code issued", r.status === 200 && !!code, JSON.stringify(r.data));
  pushText(`/start ${code}`);
  await waitFor("bot confirms the link", (s) => toChat(s) && s.method === "sendMessage");
  r = await call("GET", "/api/me/telegram");
  check("chat linked", r.data.connected === true, JSON.stringify(r.data));

  // an alert for an open job at a company with an apply email
  const userId = psql(`SELECT id FROM users WHERE email = '${email}'`);
  const jobId = psql(
    "SELECT j.id FROM jobs j JOIN companies c ON c.id = j.company_id WHERE j.status = 'open' AND c.apply_email IS NOT NULL ORDER BY j.posted_at DESC LIMIT 1",
  ) || psql("SELECT id FROM jobs WHERE status = 'open' ORDER BY posted_at DESC LIMIT 1");
  const nid = psql(
    `INSERT INTO notifications (user_id, kind, job_id, title, body, score, telegram_sent_at) VALUES ('${userId}', 'job_match', '${jobId}', 'Test alert', 'Body', 80, now()) RETURNING id`,
  ).split("\n")[0];
  check("alert created", /^\d+$/.test(nid), nid);

  // Apply → the agent starts and asks for the notice period
  pushCallback(`apply:${nid}`);
  const toast = await waitFor("apply acknowledged", (s) => s.method === "answerCallbackQuery" && /agent is preparing/.test(s.text ?? ""));
  check("apply starts the agent", !!toast);
  const started = await waitFor("agent start message", (s) => toChat(s) && /Agent started/.test(s.text ?? ""));
  check("chat shows the agent started", !!started && buttons(started).includes("ag:stop:"));
  const ask = await waitFor("agent asks", (s) => toChat(s) && /notice period/i.test(s.text ?? "") && /Reply with your answer/.test(s.text ?? ""));
  check("agent asks for the notice period in chat", !!ask);

  // typed answer
  pushText("45 days");
  await waitFor("answer acknowledged", (s) => toChat(s) && s.text === "👍 Got it.");
  const draft = await waitFor("draft sent", (s) => toChat(s) && /^(✉️|📝)/.test(s.text ?? ""));
  check("draft arrives in chat", !!draft && (draft.text.includes("45 days") || draft.text.startsWith("📝")), draft?.text?.slice(0, 120));
  const approval = await waitFor("approval buttons", (s) => toChat(s) && buttons(s).includes("ag:ok:"));
  const runId = /ag:ok:([0-9a-f-]{36})/.exec(buttons(approval))?.[1];
  check("approval asked with buttons", !!runId);
  r = await call("GET", "/api/me/answers");
  check("typed answer saved to the answer bank", r.data.standard.find((s) => s.key === "notice_period")?.answer === "45 days");

  // approve → hand-off message and the resume file
  pushCallback(`ag:ok:${runId}`);
  const handoff = await waitFor("hand-off", (s) => toChat(s) && /Your turn/.test(s.text ?? ""));
  check("hand-off has Gmail/apply link and sent button", !!handoff && buttons(handoff).includes("ag:sent:") && /mail\.google\.com|"url"/.test(buttons(handoff)));
  const doc = await waitFor("resume sent", (s) => toChat(s) && s.method === "sendDocument");
  check("resume file sent to attach", doc?.document === "Tester_CV.pdf", JSON.stringify(doc));

  // "I've sent it" → done, Submitted
  pushCallback(`ag:sent:${runId}`);
  await waitFor("done message", (s) => toChat(s) && /Recorded as sent/.test(s.text ?? ""));
  r = await call("GET", "/api/me/applications");
  const app = r.data.find((a) => a.jobId === jobId);
  check("application Submitted from Telegram", app?.status === "Submitted" && !!app.appliedAt, app?.status);
  r = await call("GET", `/api/me/agent/runs/${runId}`);
  check("the same run is visible on the web", r.status === 200 && r.data.status === "done" && r.data.steps.length > 5);

  // follow-up button records an interview
  pushCallback(`fu:i:${app.id}`);
  await waitFor("follow-up answered", (s) => s.method === "answerCallbackQuery" && /Interview/.test(s.text ?? ""));
  r = await call("GET", "/api/me/applications");
  check("follow-up marks Interview", r.data.find((a) => a.id === app.id)?.status === "Interview");

  // someone else's run cannot be touched from this chat
  pushCallback(`ag:stop:00000000-0000-0000-0000-000000000000`);
  const denied = await waitFor("foreign run refused", (s) => s.method === "answerCallbackQuery" && /not found/i.test(s.text ?? ""));
  check("unknown run refused", !!denied);

  await call("DELETE", "/api/me", { password: "correct horse battery" });
} finally {
  server.close();
}

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  const transcript = sent.filter(toChat).map((m) => `  [${m.method}] ${(m.text ?? m.document ?? "").slice(0, 100).replace(/\n/g, " ")}`);
  console.log("\nChat transcript:\n" + transcript.join("\n"));
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
process.exit(0);
