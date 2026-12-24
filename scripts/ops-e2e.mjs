/**
 * Operations alerts end to end, with a stand-in webhook: every alert the API
 * sends must arrive, say what is wrong, carry no candidate's personal data,
 * and be followed by "resolved" when the problem goes away.
 *
 *   1. the test alert (POST /api/admin/alerts/test) is delivered
 *   2. the closed beta: sign-ups off the list are refused, on the website and
 *      on Telegram (a stand-in Bot API on port 8099); account controls: the
 *      operator pauses a student (sessions, extension, Telegram end; no sign-in
 *      by password or Telegram) and resumes them
 *   2d. invitations: a sign-up link for one email works once, until it
 *      expires; revoked, replaced and expired links don't; tokens are stored hashed
 *   3. beta feedback: the operator hears that it arrived, not what it says;
 *      the admin inbox shows it and a reply reaches the student
 *   3b. emergency stops: applying and AI are stopped and resumed by the
 *      operator; students are refused and told why; the stop alerts and is audited
 *   4. the cloud browser stops polling (worker container stopped) → alert,
 *      started again → resolved
 *   5. a submission whose outcome is unknown → one alert naming the run
 *   6. the database stops → alert from memory; back → resolved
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

/* ---------------------------------------- stand-in Telegram Bot API (8099) */
const tgSent = []; // what the bot sent: { method, chat_id, text, ... }
const tgUpdates = [];
let tgUpdateId = Math.floor(Date.now() / 1000); // the bot stores its offset: keep ids increasing
let tgMessageId = 100;
const tg = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const method = req.url.split("/").pop();
    const payload = (req.headers["content-type"] ?? "").includes("json") && body ? JSON.parse(body) : {};
    const reply = (result) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, result }));
    if (method === "getUpdates") {
      const ready = () => tgUpdates.filter((u) => u.update_id >= (payload.offset ?? 0));
      return ready().length ? reply(ready()) : setTimeout(() => reply(ready()), 500);
    }
    if (method === "getMe") return reply({ id: 1, is_bot: true, first_name: "MATRIX", username: "matrix_test_bot" });
    tgSent.push({ method, ...payload });
    if (method === "sendMessage") return reply({ message_id: ++tgMessageId, date: 0, chat: { id: payload.chat_id, type: "private" }, text: payload.text });
    return reply(true);
  });
});
await new Promise((r) => tg.listen(8099, "0.0.0.0", r));
/** A Telegram user writes to the bot; `extra` is the message's content. */
function tgSay(chat, extra) {
  const from = { id: chat, is_bot: false, first_name: "Tester", username: `t${chat}` };
  tgUpdates.push({ update_id: tgUpdateId++, message: { message_id: ++tgMessageId, date: 0, chat: { id: chat, type: "private" }, from, ...extra } });
}
const tgContact = (chat, phone) => tgSay(chat, { contact: { phone_number: phone, first_name: "Tester", user_id: chat } });
async function tgWait(chat, re, since, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = tgSent.slice(since).find((s) => s.chat_id === chat && re.test(s.text ?? ""));
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}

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

  /* 2b. …and on Telegram, whose accounts are made from a phone number, with no email to be on the list */
  const stranger = 880000 + Math.floor(Math.random() * 9999);
  let tgMark = tgSent.length;
  tgSay(stranger, { text: "/start" });
  check("the bot's welcome says up front that it's a closed beta", !!(await tgWait(stranger, /Welcome to MATRIX[\s\S]*closed beta/, tgMark)), JSON.stringify(tgSent.slice(tgMark)).slice(0, 300));
  tgMark = tgSent.length;
  tgContact(stranger, "+91 99999 12345");
  const shut = await tgWait(stranger, /closed beta/, tgMark);
  check("a stranger sharing their number on Telegram is told it's a closed beta", !!shut && /sign up on the website with your invited email/.test(shut.text), JSON.stringify(tgSent.slice(tgMark)).slice(0, 300));
  check("…and no account is made from that number", psql("SELECT count(*) FROM users WHERE phone = '+919999912345'") === "0");
  // An account made on Telegram before the list was set still signs in there.
  const tgUser = psql(
    "WITH u AS (INSERT INTO users (id, phone, signup_source) VALUES (gen_random_uuid(), '+919999954321', 'telegram') RETURNING id), " +
      "p AS (INSERT INTO candidate_profiles (user_id, full_name, phone) SELECT id, 'Telegram Student', '+919999954321' FROM u), " +
      "s AS (INSERT INTO user_settings (user_id) SELECT id FROM u) SELECT id FROM u",
  ).split("\n")[0];
  const known = stranger + 1;
  tgMark = tgSent.length;
  tgContact(known, "+91 99999 54321");
  check("an existing Telegram account is welcomed back during the closed beta", !!(await tgWait(known, /Welcome back/, tgMark)), JSON.stringify(tgSent.slice(tgMark)).slice(0, 300));

  /* 2c. account controls: the operator pauses a student */
  const paused = `ops-paused-${Date.now()}@example.com`;
  r = await call("POST", "/api/auth/signup", { json: { fullName: "Paused Student", email: paused, password: "ops test password 2" } });
  const pausedCookie = r.setCookie?.split(";")[0];
  const pausedId = r.data?.user?.id;
  r = await call("POST", "/api/me/extension/token", { cookie: pausedCookie });
  const extToken = r.data?.token;
  check("(setup) the student connects the extension", r.status === 200 && !!extToken, JSON.stringify(r.data));
  r = await call("GET", "/api/admin/users");
  check("the account list needs the admin token", r.status === 401, String(r.status));
  r = await call("GET", "/api/admin/users", { admin: true });
  const listed = r.data?.users?.find((u) => u.id === pausedId);
  check("the operator sees the account, not paused", r.status === 200 && listed?.email === paused && listed.suspendedAt === null && listed.lastSignInAt, JSON.stringify(listed));
  r = await call("POST", `/api/admin/users/${pausedId}/suspend`, { json: { reason: "left the beta" } });
  check("pausing needs the admin token", r.status === 401, String(r.status));
  r = await call("POST", `/api/admin/users/${pausedId}/suspend`, { json: { reason: "left the beta" }, admin: true });
  check("the operator pauses it: its session ends, the extension is disconnected", r.status === 200 && r.data.suspended === true && r.data.sessionsEnded >= 1 && r.data.extensionDisconnected === true, JSON.stringify(r.data));
  // /auth/me answers 200 {"user": null} when nobody is signed in; a page that
  // needs a session refuses outright.
  r = await call("GET", "/api/auth/me", { cookie: pausedCookie });
  const me = await call("GET", "/api/me/profile", { cookie: pausedCookie });
  check("…the old web session no longer works", r.status === 200 && r.data?.user === null && me.status === 401, `${r.status} ${JSON.stringify(r.data)}; profile ${me.status}`);
  const ext = await fetch(`${BASE}/api/ext/me`, { headers: { authorization: `Bearer ${extToken}` } });
  check("…nor the extension's token", ext.status === 401, String(ext.status));
  r = await call("POST", "/api/auth/login", { json: { email: paused, password: "a wrong password" } });
  check("a wrong password is told only that (the pause isn't revealed)", r.status === 401 && !/paused/.test(JSON.stringify(r.data)), `${r.status} ${JSON.stringify(r.data)}`);
  r = await call("POST", "/api/auth/login", { json: { email: paused, password: "ops test password 2" } });
  check("the right password is refused: the account is paused", r.status === 403 && /paused/.test(r.data?.error?.message ?? "") && !r.setCookie, `${r.status} ${JSON.stringify(r.data)}`);
  r = await call("GET", "/api/admin/users", { admin: true });
  check("the list shows it paused, with the reason", r.data.users.find((u) => u.id === pausedId)?.suspendedReason === "left the beta");
  r = await call("POST", "/api/admin/users/00000000-0000-0000-0000-000000000000/suspend", { admin: true });
  check("pausing an unknown account is 404", r.status === 404, String(r.status));
  r = await call("POST", `/api/admin/users/${pausedId}/resume`, { admin: true });
  check("the operator resumes it", r.status === 200 && r.data.resumed === true, JSON.stringify(r.data));
  r = await call("POST", "/api/auth/login", { json: { email: paused, password: "ops test password 2" } });
  check("…and the student signs in again", r.status === 200 && !!r.setCookie, String(r.status));
  check(
    "the audit log records the pause and the resume",
    psql(`SELECT string_agg(action, ',' ORDER BY id) FROM audit_log WHERE user_id = '${pausedId}' AND action LIKE 'account_%'`) === "account_suspended,account_resumed",
  );
  // Paused on Telegram too: the link ends, and sharing the number again doesn't bring it back.
  r = await call("POST", `/api/admin/users/${tgUser}/suspend`, { admin: true });
  check("pausing a Telegram account unlinks its chat", r.status === 200 && r.data.telegramUnlinked === true, JSON.stringify(r.data));
  tgMark = tgSent.length;
  tgContact(known, "+91 99999 54321");
  check("…and sharing the number again is refused: paused", !!(await tgWait(known, /paused/, tgMark)), JSON.stringify(tgSent.slice(tgMark)).slice(0, 300));
  check("…with no chat linked", psql(`SELECT count(*) FROM telegram_links WHERE user_id = '${tgUser}'`) === "0");

  /* 2d. invitations: a link for one email, used once, until it expires */
  const invitee = `ops-invited-${Date.now()}@college.test`; // not on the stack's list
  r = await call("POST", "/api/admin/invites", { json: { email: invitee } });
  check("making an invite needs the admin token", r.status === 401, String(r.status));
  r = await call("POST", "/api/admin/invites", { json: { email: invitee.toUpperCase(), days: 3, note: "e2e" }, admin: true });
  const inv = r.data;
  const token = new URL(inv?.link ?? "http://x/").searchParams.get("invite") ?? "";
  check(
    "the operator makes an invite: a sign-up link for that email, 3 days",
    r.status === 201 && inv.email === invitee && /\/login\?mode=signup&invite=[0-9a-f]{64}$/.test(inv.link) && Math.abs(new Date(inv.expiresAt) - Date.now() - 3 * 86_400_000) < 120_000,
    JSON.stringify(inv),
  );
  check("…only the token's hash is stored", psql(`SELECT count(*) FROM beta_invites WHERE token_hash = encode(sha256('${token}'::bytea), 'hex')`) === "1" && psql(`SELECT count(*) FROM beta_invites WHERE token_hash = '${token}'`) === "0");
  r = await call("GET", `/api/auth/invite?token=${token}`);
  check("the link shows which email it is for", r.status === 200 && r.data.email === invitee, JSON.stringify(r.data));
  r = await call("POST", "/api/auth/signup", { json: { fullName: "Invited Student", email: invitee, password: "ops test password 3" } });
  check("the invited email without the link is still refused (no proof it's theirs)", r.status === 403, String(r.status));
  r = await call("POST", "/api/auth/signup", { json: { fullName: "Someone Else", email: `ops-other-${Date.now()}@college.test`, password: "ops test password 3", invite: token } });
  check("the link with another email is refused", r.status === 403 && /different email/.test(r.data?.error?.message ?? ""), `${r.status} ${JSON.stringify(r.data)}`);
  r = await call("POST", "/api/auth/signup", { json: { fullName: "Invited Student", email: invitee, password: "ops test password 3", invite: token } });
  const invitedId = r.data?.user?.id;
  check("the invited student signs up from the link", r.status === 201 && !!r.setCookie && !!invitedId, `${r.status} ${JSON.stringify(r.data)}`);
  r = await call("POST", "/api/auth/signup", { json: { fullName: "Again", email: `ops-again-${Date.now()}@college.test`, password: "ops test password 3", invite: token } });
  check("…and the link works only once", r.status === 403 && /expired or was already used/.test(r.data?.error?.message ?? ""), `${r.status} ${JSON.stringify(r.data)}`);
  check("…its lookup says so too", (await call("GET", `/api/auth/invite?token=${token}`)).status === 404);
  r = await call("GET", "/api/admin/invites", { admin: true });
  const usedRow = r.data?.invites?.find((i) => i.id === inv.id);
  check("the operator sees it used, by that account, without its token", r.status === 200 && usedRow?.status === "used" && usedRow.usedBy === invitedId && !JSON.stringify(r.data).includes(token), JSON.stringify(usedRow));
  r = await call("GET", "/api/admin/users", { admin: true });
  const invitedRow = r.data?.users?.find((u) => u.id === invitedId);
  check("the account list shows AI use and runs handed back per student", invitedRow?.aiUsesLast24h === 0 && invitedRow?.runsHandedBackLast7Days === 0, JSON.stringify(invitedRow));
  // Revoked, replaced and expired links stop working.
  const second = `ops-invited2-${Date.now()}@college.test`;
  const first = (await call("POST", "/api/admin/invites", { json: { email: second }, admin: true })).data;
  const again = (await call("POST", "/api/admin/invites", { json: { email: second }, admin: true })).data;
  const tokenOf = (i) => new URL(i.link).searchParams.get("invite");
  check("inviting the same email again replaces the old link", again.replaced === 1 && (await call("GET", `/api/auth/invite?token=${tokenOf(first)}`)).status === 404, JSON.stringify(again));
  r = await call("POST", `/api/admin/invites/${again.id}/revoke`, { admin: true });
  check("the operator revokes the new one", r.status === 200 && r.data.revoked === true && (await call("GET", `/api/auth/invite?token=${tokenOf(again)}`)).status === 404, JSON.stringify(r.data));
  r = await call("POST", "/api/auth/signup", { json: { fullName: "Revoked", email: second, password: "ops test password 3", invite: tokenOf(again) } });
  check("…and nobody signs up with it", r.status === 403, String(r.status));
  r = await call("POST", `/api/admin/invites/${inv.id}/revoke`, { admin: true });
  check("a used invite can't be revoked (pause the account instead)", r.status === 409, String(r.status));
  const third = (await call("POST", "/api/admin/invites", { json: { email: `ops-invited3-${Date.now()}@college.test` }, admin: true })).data;
  psql(`UPDATE beta_invites SET created_at = now() - interval '9 days', expires_at = now() - interval '1 day' WHERE id = '${third.id}'`);
  check("an expired link stops working", (await call("GET", `/api/auth/invite?token=${tokenOf(third)}`)).status === 404);
  r = await call("POST", "/api/admin/invites", { json: { email: "no-at-sign" }, admin: true });
  const longer = await call("POST", "/api/admin/invites", { json: { email: second, days: 90 }, admin: true });
  check("a bad email or more than 30 days is refused", r.status === 400 && longer.status === 400, `${r.status} ${longer.status}`);
  check(
    "the audit log records invites by id, never the student's email",
    Number(psql("SELECT count(*) FROM audit_log WHERE action IN ('invite_created', 'invite_revoked', 'invite_used')")) >= 5 &&
      psql("SELECT count(*) FROM audit_log WHERE action LIKE 'invite_%' AND detail::text LIKE '%college.test%'") === "0",
  );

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

  /* 3b. emergency stops: the operator stops applying, or AI, without a redeploy */
  r = await call("GET", "/api/admin/switches");
  check("the switches need the admin token", r.status === 401, String(r.status));
  r = await call("GET", "/api/admin/switches", { admin: true });
  check("nothing is stopped at first", r.status === 200 && r.data.automation?.stopped === false && r.data.ai?.stopped === false, JSON.stringify(r.data));
  const openJobs = (await call("GET", "/api/jobs")).data.filter((j) => j.status === "open");
  r = await call("POST", "/api/me/applications", { json: { jobId: openJobs[openJobs.length - 1].id }, cookie });
  const stopApp = r.data;
  t0 = Date.now();
  r = await call("POST", "/api/admin/switches/automation/stop", { json: { reason: "e2e: checking the stop" }, admin: true });
  check("the operator stops applying", r.status === 200 && r.data.automation?.stopped === true && r.data.automation.reason === "e2e: checking the stop", JSON.stringify(r.data));
  r = await call("POST", `/api/me/applications/${stopApp.id}/agent`, { cookie });
  check("…a student can't start an application meanwhile, and is told why", r.status === 503 && /paused applying/.test(r.data?.error?.message ?? ""), `${r.status} ${JSON.stringify(r.data)}`);
  check("…the stop is kept in the database", psql("SELECT count(*) FROM ops_switches WHERE name = 'automation'") === "1");
  m = await waitFor(/Applying is STOPPED/, t0, 20_000);
  check("…and the operator's alerts say it's stopped", !!m, `${received.length} messages`);
  docker("restart", `${PROJECT}-api-1`);
  await waitHealthy(60_000);
  r = await call("POST", `/api/me/applications/${stopApp.id}/agent`, { cookie });
  check("…and an API restart doesn't undo it", r.status === 503 && /paused applying/.test(r.data?.error?.message ?? ""), `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  r = await call("POST", "/api/admin/switches/automation/resume", { admin: true });
  check("the operator resumes applying", r.status === 200 && r.data.automation?.stopped === false, JSON.stringify(r.data));
  r = await call("POST", `/api/me/applications/${stopApp.id}/agent`, { cookie });
  check("…and the application starts", r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  m = await waitFor(/RESOLVED: No longer seen: Applying is STOPPED/, t0, 20_000);
  check("…and the alert resolves", !!m);
  r = await call("POST", "/api/admin/switches/ai/stop", { admin: true });
  let ai = await call("GET", "/api/me/assistant", { cookie });
  check("stopping AI shows on the assistant page", r.status === 200 && ai.data?.switchedOff === true, `${r.status} ${JSON.stringify(ai.data)}`);
  r = await call("POST", "/api/admin/switches/ai/resume", { admin: true });
  ai = await call("GET", "/api/me/assistant", { cookie });
  check("…and resuming clears it", r.status === 200 && ai.data?.switchedOff === false, JSON.stringify(ai.data));
  r = await call("POST", "/api/admin/switches/everything/stop", { admin: true });
  check("an unknown switch is 404", r.status === 404, String(r.status));
  check(
    "the audit log records each stop and resume",
    psql("SELECT string_agg((detail->>'switch') || ':' || action, ',' ORDER BY id) FROM audit_log WHERE action LIKE 'switch_%'") ===
      "automation:switch_stopped,automation:switch_resumed,ai:switch_stopped,ai:switch_resumed",
  );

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
  r = await call("GET", "/api/admin/submissions?days=1");
  check("the application history needs the admin token", r.status === 401, String(r.status));
  r = await call("GET", "/api/admin/submissions?days=1", { admin: true });
  const sub = r.data?.submissions?.find((s) => s.runId === run);
  check(
    "the operator's application history shows it: who, where, the approval it rests on, the outcome",
    r.status === 200 && sub?.email === email && sub.employer === "Ops Test Employer" && sub.status === "submitted_unverified" && sub.outcome === "unknown" && "approval" in sub,
    JSON.stringify(sub),
  );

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
  // The API keeps its Telegram long-poll connection open: without ending it,
  // close() waits for it forever and the script never exits.
  for (const server of [hook, tg]) {
    server.close();
    server.closeAllConnections();
  }
}

console.log(`\nwebhook messages:\n${received.map((x) => `  ${new Date(x.at).toISOString()}  ${x.text}`).join("\n")}`);
console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) console.log("\nFailures:\n- " + failures.join("\n- "));
process.exit(failures.length ? 1 : 0);
