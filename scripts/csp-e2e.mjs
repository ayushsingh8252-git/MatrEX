/**
 * The production web server's Content-Security-Policy against the built app:
 * every page a student uses loads and renders with no CSP violation, and the
 * security headers are sent.
 *
 * It serves the real web image (deploy/web.Dockerfile: Caddy, deploy/Caddyfile
 * and the built app) on a running stack's network, then drives Chromium in the
 * worker image against it. Requests to other sites (Google Fonts) are blocked
 * after the CSP has judged them, so nothing leaves the machine.
 *
 *   docker build -f deploy/web.Dockerfile -t matrix-web .
 *   COMPOSE_PROJECT_NAME=<stack> node scripts/csp-e2e.mjs
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if (!process.env.CSP_INSIDE) {
  const project = process.env.COMPOSE_PROJECT_NAME ?? "mxall-e2e";
  const net_ = `${project}_default`;
  const web = `${project}-csp-web`;
  const env = { ...process.env, MSYS_NO_PATHCONV: "1" };
  spawnSync("docker", ["rm", "-f", web], { env });
  const up = spawnSync("docker", ["run", "-d", "--name", web, "--network", net_, "-e", "DOMAIN=:80", process.env.WEB_IMAGE ?? "matrix-web"], { env, encoding: "utf8" });
  if (up.status !== 0) {
    console.log(`FAIL  web image didn't start: ${up.stderr}`);
    process.exit(1);
  }
  const r = spawnSync(
    "docker",
    ["run", "--rm", "--shm-size=1g", "--network", net_, "-e", "CSP_INSIDE=1", "-e", `CSP_WEB=${web}`, "-v", `${root}:/repo:ro`, process.env.WORKER_IMAGE ?? "matrix-worker", "node", "/repo/scripts/csp-e2e.mjs"],
    { stdio: "inherit", env },
  );
  spawnSync("docker", ["rm", "-f", web], { env });
  process.exit(r.status ?? 1);
}

/* ------------------------------------------------- inside the worker image */
const { chromium } = createRequire("/app/")("playwright");
let passed = 0;
const failures = [];
function check(name, cond, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

// localhost:5173 → the web container, so the app runs at the origin the API trusts
const proxy = net.createServer((c) => {
  const s = net.connect(80, process.env.CSP_WEB);
  c.pipe(s).pipe(c);
  s.on("error", () => c.destroy());
  c.on("error", () => s.destroy());
});
await new Promise((r) => proxy.listen(5173, "127.0.0.1", r));
const BASE = "http://localhost:5173";
for (let i = 0; i < 30; i++) {
  try {
    if ((await fetch(`${BASE}/api/health`)).ok) break;
  } catch {}
  await new Promise((r) => setTimeout(r, 1000));
}

const res = await fetch(`${BASE}/`);
const csp = res.headers.get("content-security-policy") ?? "";
check("CSP header sent", /default-src 'self'/.test(csp) && /script-src 'self'(;|$)/.test(csp) && /object-src 'none'/.test(csp) && /frame-ancestors 'self' https:\/\/ayushships\.in/.test(csp), csp);
check("no 'unsafe-inline' or 'unsafe-eval' for scripts", !/script-src[^;]*unsafe/.test(csp));
check("nosniff, referrer and permissions headers", res.headers.get("x-content-type-options") === "nosniff" && !!res.headers.get("referrer-policy") && /camera=\(\)/.test(res.headers.get("permissions-policy") ?? ""));
check("no Server header", !res.headers.get("server"));
const apiRes = await fetch(`${BASE}/api/health`);
check("the API's answers carry the CSP too", !!apiRes.headers.get("content-security-policy"));

const browser = await chromium.launch();
const context = await browser.newContext();
const violations = [];
await context.addInitScript(() => {
  document.addEventListener("securitypolicyviolation", (e) => {
    // read by the test through console
    console.error(`CSP-VIOLATION ${e.violatedDirective} ${e.blockedURI} ${e.sourceFile ?? ""}:${e.lineNumber ?? ""}`);
  });
});
await context.route(/^https?:\/\/(?!localhost:5173)/, (route) => route.abort());
const page = await context.newPage();
page.on("console", (m) => {
  const t = m.text();
  if (/CSP-VIOLATION|Content Security Policy|Refused to (load|execute|apply|connect|frame)/.test(t)) violations.push(`${page.url()}: ${t}`);
});
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(`${page.url()}: ${e.message}`));

async function visit(path, expect) {
  const before = violations.length;
  await page.goto(BASE + path, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const text = await page.locator("body").innerText();
  const main = (await page.locator("main").innerText().catch(() => text)).replace(/\s+/g, " ");
  // innerText follows CSS text-transform, so compare without case
  check(`${path}: renders${expect ? ` (“${expect}”)` : ""}`, (!expect || main.toLowerCase().includes(expect.toLowerCase())) && !/Something went wrong/.test(text), main.slice(0, 300));
  check(`${path}: no CSP violation`, violations.length === before, violations.slice(before).join(" | "));
}

await visit("/", "MATRIX");
await visit("/login", "Log in");
await visit("/privacy", "How MATRIX handles your data");
// sign up through the page's own fetch, so the browser holds the session
const email = `csp-${Date.now()}@example.com`;
const signup = await page.evaluate(
  async ({ email }) => (await fetch("/api/auth/signup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fullName: "Csp Student", email, password: "csp test password 1" }) })).status,
  { email },
);
check("signed up from the page", signup === 201, String(signup));
const jobs = await page.evaluate(async () => (await (await fetch("/api/jobs")).json()).filter((j) => j.status === "open").slice(0, 1));
const companies = await page.evaluate(async () => (await (await fetch("/api/companies")).json()).slice(0, 1));
const app = await page.evaluate(async (jobId) => (await (await fetch("/api/me/applications", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jobId }) })).json()), jobs[0].id);
const run = await page.evaluate(async (id) => (await (await fetch(`/api/me/applications/${id}/agent`, { method: "POST" })).json()), app.id);
for (const [path, expect] of [
  ["/dashboard"],
  ["/jobs"],
  [`/jobs/${jobs[0].id}`],
  ["/companies", "Company directory"],
  [`/companies/${companies[0].id}`],
  ["/apply-anywhere"],
  ["/reach-out"],
  ["/applications"],
  [`/agent/${run.id}`],
  ["/profile"],
  ["/assistant"],
  ["/settings", "Beta feedback"],
]) {
  await visit(path, expect);
}
check("no script errors on any page", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
await page.evaluate(async () => fetch("/api/me", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "csp test password 1" }) }));
await browser.close();
proxy.close();

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
