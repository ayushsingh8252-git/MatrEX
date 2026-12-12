/**
 * End-to-end test of Sign in with Google against a mock Google (port 8096),
 * plus the public counts (/api/stats) and the admin account metrics.
 *
 * Start the API with the mock's addresses (the auth URL is opened by the
 * browser, the other two by the API container):
 *
 *   GOOGLE_CLIENT_ID=e2e-client.apps.googleusercontent.com GOOGLE_CLIENT_SECRET=e2e-google-secret \
 *   GOOGLE_AUTH_URL=http://host.docker.internal:8096/auth \
 *   GOOGLE_TOKEN_URL=http://host.docker.internal:8096/token \
 *   GOOGLE_USERINFO_URL=http://host.docker.internal:8096/userinfo \
 *   ADMIN_TOKEN=e2e-admin-token-0123456789 docker compose up -d
 *   node scripts/google-e2e.mjs
 *
 * `node scripts/google-e2e.mjs --mock-only` just runs the mock Google (for a
 * browser test of the login page); POST /_next with a JSON identity picks who
 * signs in next.
 *
 * Checks: the redirect to Google (client, redirect URI, scopes, PKCE, state
 * cookie), the mock checks the code exchange (secret, redirect URI, PKCE
 * verifier, single-use code), new accounts, returning sign-ins, linking an
 * existing email account (password removed, other sessions ended), a
 * conflicting link, unverified emails, cancel, bad or missing state, a failed
 * exchange, unsafe `next` values, and deleting a Google account.
 */
import http from "node:http";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const BASE = (process.argv.find((a) => a.startsWith("http")) ?? "http://localhost:8080").replace(/\/$/, "");
const MOCK_ONLY = process.argv.includes("--mock-only");
const CLIENT_ID = "e2e-client.apps.googleusercontent.com";
const CLIENT_SECRET = "e2e-google-secret";
const ADMIN = "e2e-admin-token-0123456789";

let passed = 0;
const failures = [];
const check = (name, cond, detail = "") => {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
};

/* ------------------------------------------------------------ mock Google */
const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let identity = { sub: "100000000000000000001", email: "asha@example.com", email_verified: true, name: "Asha Patel" };
let tokenFails = false;
const codes = new Map(); // code → { challenge, redirect, clientId, who }
const tokens = new Map(); // access token → identity
const authRequests = [];
const tokenRequests = [];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const url = new URL(req.url, "http://mock");
    if (url.pathname === "/_next" && req.method === "POST") {
      identity = JSON.parse(body);
      return res.end("ok");
    }
    if (url.pathname === "/auth") {
      const p = Object.fromEntries(url.searchParams);
      authRequests.push(p);
      const code = crypto.randomBytes(12).toString("hex");
      codes.set(code, { challenge: p.code_challenge, redirect: p.redirect_uri, clientId: p.client_id, who: { ...identity } });
      const back = (q) => `${p.redirect_uri}?${new URLSearchParams({ ...q, state: p.state ?? "" })}`;
      res.writeHead(200, { "content-type": "text/html" });
      return res.end(`<!doctype html><title>Sign in - Google Accounts (mock)</title>
<h1>Choose an account</h1><p>to continue to MATRIX</p>
<a id="pick" href="${esc(back({ code, scope: "openid email profile" }))}">Continue as ${esc(identity.name ?? identity.email)}</a>
<a id="cancel" href="${esc(back({ error: "access_denied" }))}">Cancel</a>`);
    }
    if (url.pathname === "/token" && req.method === "POST") {
      const f = Object.fromEntries(new URLSearchParams(body));
      tokenRequests.push({ form: f, type: req.headers["content-type"] });
      const json = (status, obj) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      if (tokenFails) return json(500, { error: "server_error" });
      const c = codes.get(f.code);
      const pkce = c && b64url(crypto.createHash("sha256").update(f.code_verifier ?? "").digest()) === c.challenge;
      if (!c || f.grant_type !== "authorization_code" || f.client_id !== CLIENT_ID || f.client_secret !== CLIENT_SECRET || f.redirect_uri !== c.redirect || c.clientId !== CLIENT_ID || !pkce) {
        return json(400, { error: "invalid_grant" });
      }
      codes.delete(f.code); // single use
      const token = `ya29.${crypto.randomBytes(16).toString("hex")}`;
      tokens.set(token, c.who);
      return json(200, { access_token: token, token_type: "Bearer", expires_in: 3599, scope: "openid email profile", id_token: "unused" });
    }
    if (url.pathname === "/userinfo") {
      const who = tokens.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
      res.writeHead(who ? 200 : 401, { "content-type": "application/json" });
      return res.end(JSON.stringify(who ?? { error: "invalid_token" }));
    }
    res.writeHead(404).end();
  });
});
await new Promise((r) => mock.listen(8096, "0.0.0.0", r));
if (MOCK_ONLY) {
  console.log("mock Google on :8096");
  await new Promise(() => {});
}

/* ------------------------------------------------------------- helpers */
const psql = (sql) =>
  execFileSync("docker", ["compose", "exec", "-T", "db", "psql", "-U", "matrix", "-tA", "-c", sql], { encoding: "utf8" }).trim();
/** The browser opens Google's page; from this machine the mock is on localhost. */
const toMock = (u) => u.replace(/^https?:\/\/[^/]+/, "http://localhost:8096");
const cookiesOf = (res) => res.headers.getSetCookie?.() ?? [];
const pick = (cookies, name) => cookies.find((c) => c.startsWith(`${name}=`));
const value = (cookie) => cookie?.split(";")[0];
async function api(method, path, { cookie, json } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (json !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json), redirect: "manual" });
  const type = res.headers.get("content-type") ?? "";
  return { res, status: res.status, data: type.includes("json") ? await res.json() : null };
}

/** The whole flow: start → mock Google page → callback. Returns where the
 * browser ends up and the session cookie, if any. */
async function googleSignIn({ next, who, cancel = false, tamperState = false, dropCookie = false } = {}) {
  if (who) identity = who;
  const start = await fetch(`${BASE}/api/auth/google${next !== undefined ? `?next=${encodeURIComponent(next)}` : ""}`, { redirect: "manual" });
  const oauth = value(pick(cookiesOf(start), "matrix_oauth"));
  const page = await (await fetch(toMock(start.headers.get("location")))).text();
  const href = /id="(pick|cancel)" href="([^"]+)"[\s\S]*id="cancel" href="([^"]+)"/.exec(page);
  let back = (cancel ? href[3] : href[2]).replace(/&amp;/g, "&");
  back = back.replace(/^https?:\/\/[^/]+/, BASE); // the callback, straight to the API
  if (tamperState) back = back.replace(/state=[^&]+/, "state=" + "0".repeat(32));
  const cb = await fetch(back, { headers: dropCookie || !oauth ? {} : { cookie: oauth }, redirect: "manual" });
  const session = value(pick(cookiesOf(cb), "matrix_session"));
  return { start, oauth, cb, location: cb.headers.get("location") ?? "", session, startCookies: cookiesOf(start), cbCookies: cookiesOf(cb) };
}

const stamp = Date.now();
const created = [];
try {
  /* 0. public counts */
  {
    const { res, status, data } = await api("GET", "/api/stats");
    const users = Number(psql("SELECT count(*) FROM users"));
    const recent = Number(psql("SELECT count(*) FROM users WHERE created_at > now() - interval '61 seconds'"));
    const keys = ["candidates", "joinedThisWeek", "companies", "verifiedCareerPages", "liveJobs", "newJobsThisWeek", "applicationsSent"];
    check("stats: public, all counts are whole numbers", status === 200 && keys.every((k) => Number.isInteger(data?.[k]) && data[k] >= 0), JSON.stringify(data));
    check("stats: people joined is the real number of accounts", data.candidates <= users && users - data.candidates <= recent, `${data.candidates} vs ${users}`);
    const live = Number(psql("SELECT count(*) FROM jobs WHERE status = 'open' AND verification = 'live'"));
    check("stats: open roles counts live jobs only (no demo listings)", data.liveJobs === live, `${data.liveJobs} vs ${live}`);
    check("stats: cached for a minute", /max-age=60/.test(res.headers.get("cache-control") ?? ""));
  }

  /* 1. providers and the redirect to Google */
  let r = await api("GET", "/api/auth/providers");
  // The login page hides the password form once Google is on (PASSWORD_LOGIN=true shows both).
  check("providers: Google offered", r.status === 200 && r.data.google === true && typeof r.data.password === "boolean", JSON.stringify(r.data));

  const start = await fetch(`${BASE}/api/auth/google?next=${encodeURIComponent("/jobs?q=react")}`, { redirect: "manual" });
  const to = new URL(start.headers.get("location") ?? "http://x");
  const appUrl = to.searchParams.get("redirect_uri")?.replace(/\/api\/auth\/google\/callback$/, "");
  check("start: 303 to Google's sign-in page", start.status === 303 && to.pathname === "/auth", `${start.status} ${to}`);
  check(
    "start: client id, callback address, scopes, account chooser",
    to.searchParams.get("client_id") === CLIENT_ID &&
      /^https?:\/\/[^/]+\/api\/auth\/google\/callback$/.test(to.searchParams.get("redirect_uri") ?? "") &&
      to.searchParams.get("response_type") === "code" &&
      to.searchParams.get("scope") === "openid email profile" &&
      to.searchParams.get("prompt") === "select_account",
    to.search,
  );
  check(
    "start: PKCE (S256) and a random state",
    to.searchParams.get("code_challenge_method") === "S256" && /^[A-Za-z0-9_-]{43}$/.test(to.searchParams.get("code_challenge") ?? "") && /^[0-9a-f]{32}$/.test(to.searchParams.get("state") ?? ""),
  );
  const sc = pick(cookiesOf(start), "matrix_oauth") ?? "";
  check("start: state kept in a short-lived HttpOnly cookie for the callback only", /HttpOnly/.test(sc) && /Path=\/api\/auth\/google/.test(sc) && /Max-Age=600/.test(sc) && /SameSite=Lax/.test(sc), sc);
  check("start: never cached", (start.headers.get("cache-control") ?? "").includes("no-store"));
  const again = await fetch(`${BASE}/api/auth/google`, { redirect: "manual" });
  check("start: a new state every time", new URL(again.headers.get("location")).searchParams.get("state") !== to.searchParams.get("state"));

  /* 2. a new account */
  const asha = { sub: `g-${stamp}-1`, email: `Asha.${stamp}@Example.com`, email_verified: true, name: "Asha Patel" };
  let g = await googleSignIn({ who: asha, next: "/jobs?q=react" });
  created.push(asha.email.toLowerCase());
  const tr = tokenRequests.at(-1);
  check("exchange: form-encoded, with secret, callback address and PKCE verifier", tr?.type === "application/x-www-form-urlencoded" && tr.form.client_secret === CLIENT_SECRET && tr.form.code_verifier?.length === 64);
  check("new account: back to the page they came from", g.cb.status === 303 && g.location === `${appUrl}/jobs?q=react`, g.location);
  check("new account: signed in (session cookie set)", !!g.session);
  check("state cookie cleared after use", /Max-Age=0/.test(pick(g.cbCookies, "matrix_oauth") ?? ""));
  r = await api("GET", "/api/auth/me", { cookie: g.session });
  const ashaId = r.data.user?.id;
  check(
    "new account: email lower-cased, linked to Google, no password",
    r.data.user?.email === asha.email.toLowerCase() && r.data.user.google === true && r.data.user.hasPassword === false,
    JSON.stringify(r.data.user),
  );
  r = await api("GET", "/api/me/profile", { cookie: g.session });
  check("new account: profile named from Google, contact email set", r.data.fullName === "Asha Patel" && r.data.email === asha.email.toLowerCase(), JSON.stringify({ n: r.data.fullName, e: r.data.email }));
  check("new account: recorded as a Google sign-up", psql(`SELECT signup_source FROM users WHERE id = '${ashaId}'`) === "google");

  g = await googleSignIn({ who: { ...asha, sub: `g-${stamp}-1b`, email: `fresh.${stamp}@example.com` } });
  created.push(`fresh.${stamp}@example.com`);
  check("new account without next: to the profile, with a welcome", g.location === `${appUrl}/profile?google=new`, g.location);

  /* 3. signing in again */
  g = await googleSignIn({ who: { ...asha, name: "Someone Else" } });
  r = await api("GET", "/api/auth/me", { cookie: g.session });
  check("returning: same account, to the dashboard", r.data.user?.id === ashaId && g.location === `${appUrl}/dashboard`, g.location);
  check("returning: recorded as a Google login", Number(psql(`SELECT count(*) FROM audit_log WHERE user_id = '${ashaId}' AND action = 'login' AND detail->>'method' = 'google'`)) === 1);
  r = await api("POST", "/api/auth/login", { json: { email: asha.email, password: "anything at all" } });
  check("password login on a Google account explains what to do", r.status === 401 && /signs in with Google/.test(r.data?.error?.message ?? ""), JSON.stringify(r.data));

  /* 4. linking an existing email account */
  const ravi = `ravi.${stamp}@example.com`;
  created.push(ravi);
  r = await api("POST", "/api/auth/signup", { json: { fullName: "Ravi Shah", email: ravi, password: "correct horse battery" } });
  const oldSession = value(pick(cookiesOf(r.res), "matrix_session"));
  const raviId = r.data.user.id;
  g = await googleSignIn({ who: { sub: `g-${stamp}-2`, email: ravi.toUpperCase(), email_verified: true, name: "Ravi S" } });
  check("link: existing account, told it's now linked", g.location === `${appUrl}/dashboard?google=linked`, g.location);
  r = await api("GET", "/api/auth/me", { cookie: g.session });
  check("link: same account, now Google-only", r.data.user?.id === raviId && r.data.user.google && !r.data.user.hasPassword, JSON.stringify(r.data.user));
  r = await api("GET", "/api/me/profile", { cookie: oldSession });
  check("link: sessions from before are signed out", r.status === 401, String(r.status));
  r = await api("POST", "/api/auth/login", { json: { email: ravi, password: "correct horse battery" } });
  check("link: the old password no longer works", r.status === 401, String(r.status));
  check("link: recorded in the activity log", psql(`SELECT detail->>'passwordRemoved' FROM audit_log WHERE user_id = '${raviId}' AND action = 'google_linked'`) === "true");
  r = await api("GET", "/api/me/profile", { cookie: g.session });
  check("link: profile name kept (not overwritten by Google)", r.data.fullName === "Ravi Shah", r.data.fullName);

  /* 5. refusals */
  g = await googleSignIn({ who: { sub: `g-${stamp}-3`, email: ravi, email_verified: true, name: "Other" } });
  check("conflict: email already linked to another Google account", g.location === `${appUrl}/login?error=google_conflict` && !g.session, g.location);
  g = await googleSignIn({ who: { sub: `g-${stamp}-4`, email: `unverified.${stamp}@example.com`, email_verified: false, name: "U" } });
  check("unverified Google email refused", g.location === `${appUrl}/login?error=google_unverified` && !g.session, g.location);
  check("unverified: no account made", psql(`SELECT count(*) FROM users WHERE email = 'unverified.${stamp}@example.com'`) === "0");
  g = await googleSignIn({ who: { sub: `g-${stamp}-5`, name: "No Email" } });
  check("no email from Google refused", g.location === `${appUrl}/login?error=google_unverified`, g.location);
  g = await googleSignIn({ who: asha, cancel: true });
  check("cancel on Google's page → back to login", g.location === `${appUrl}/login?error=google_cancelled` && !g.session, g.location);
  g = await googleSignIn({ who: asha, tamperState: true });
  check("wrong state refused (CSRF)", g.location === `${appUrl}/login?error=google_expired` && !g.session, g.location);
  g = await googleSignIn({ who: asha, dropCookie: true });
  check("no state cookie refused (other browser or expired)", g.location === `${appUrl}/login?error=google_expired` && !g.session, g.location);
  tokenFails = true;
  g = await googleSignIn({ who: asha });
  tokenFails = false;
  check("Google's token endpoint failing → friendly error", g.location === `${appUrl}/login?error=google_failed` && !g.session, g.location);

  // a code can only be used once
  {
    identity = asha;
    const s = await fetch(`${BASE}/api/auth/google`, { redirect: "manual" });
    const oauth = value(pick(cookiesOf(s), "matrix_oauth"));
    const page = await (await fetch(toMock(s.headers.get("location")))).text();
    const back = /id="pick" href="([^"]+)"/.exec(page)[1].replace(/&amp;/g, "&").replace(/^https?:\/\/[^/]+/, BASE);
    const first = await fetch(back, { headers: { cookie: oauth }, redirect: "manual" });
    const second = await fetch(back, { headers: { cookie: oauth }, redirect: "manual" });
    check("a sign-in code works once", !!value(pick(cookiesOf(first), "matrix_session")) && /error=google_failed/.test(second.headers.get("location") ?? ""), second.headers.get("location"));
  }

  /* 6. unsafe return addresses are ignored */
  for (const bad of ["//evil.example.com/x", "https://evil.example.com", "/\\evil.example.com"]) {
    g = await googleSignIn({ who: asha, next: bad });
    check(`next=${bad} ignored`, g.location === `${appUrl}/dashboard`, g.location);
  }

  /* 7. admin metrics count accounts and Google logins */
  r = await fetch(`${BASE}/api/admin/metrics?days=1`, { headers: { "x-admin-token": ADMIN } }).then((x) => x.json());
  check(
    "admin metrics: accounts, Google sign-ups and logins",
    r.accounts?.total >= 3 && r.accounts.withGoogle >= 3 && r.accounts.bySource?.google >= 2 && r.accounts.logins?.google >= 1 && r.accounts.usersSignedIn >= 2,
    JSON.stringify(r.accounts),
  );

  /* 8. deleting a Google account (no password: type DELETE) */
  g = await googleSignIn({ who: asha });
  r = await api("DELETE", "/api/me", { cookie: g.session, json: { password: "" } });
  check("delete without password: asks to type DELETE", r.status === 422 && !!r.data?.error?.fields?.confirm, `${r.status} ${JSON.stringify(r.data)}`);
  r = await api("DELETE", "/api/me", { cookie: g.session, json: { password: "", confirm: "delete" } });
  check("delete with DELETE typed: account gone", r.status === 204 && psql(`SELECT count(*) FROM users WHERE id = '${ashaId}'`) === "0", String(r.status));
  g = await googleSignIn({ who: asha });
  r = await api("GET", "/api/auth/me", { cookie: g.session });
  check("after deleting, the same Google account starts fresh", g.location === `${appUrl}/profile?google=new` && r.data.user?.id !== ashaId, g.location);

  // a password account still deletes with its password
  const pw = `pw.${stamp}@example.com`;
  r = await api("POST", "/api/auth/signup", { json: { fullName: "P W", email: pw, password: "correct horse battery" } });
  const pwCookie = value(pick(cookiesOf(r.res), "matrix_session"));
  r = await api("DELETE", "/api/me", { cookie: pwCookie, json: { confirm: "DELETE" } });
  check("password account: DELETE alone is not enough", r.status === 422 && !!r.data?.error?.fields?.password, String(r.status));
  r = await api("DELETE", "/api/me", { cookie: pwCookie, json: { password: "correct horse battery" } });
  check("password account: deletes with its password", r.status === 204, String(r.status));
} finally {
  // tidy up whatever the run created
  const list = created.map((e) => `'${e.replace(/'/g, "")}'`).join(",");
  if (list) psql(`DELETE FROM users WHERE email IN (${list})`);
  mock.close();
}

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
process.exit(0);
