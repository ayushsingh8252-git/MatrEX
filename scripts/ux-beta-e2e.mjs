// Walkthrough of the closed-beta screens a student and the operator see:
// the invite link, signing up from it, a used link, sign-up without a link,
// the AI stop as the assistant shows it, the invite page on a phone.
//
// It runs in the worker image's Chromium against the real web image (Caddy
// and the built app), on a TEST stack only: it creates accounts and invites
// and turns the AI stop on and off. Never point it at production.
//
//   1. A stack with SIGNUP_INVITE_ONLY=true and an ADMIN_TOKEN, e.g.
//        docker compose -p mxux --env-file ux.env up --build -d
//   2. The web image on that stack's network:
//        docker build -f deploy/web.Dockerfile -t matrix-web .
//        docker run -d --name mxux-web --network mxux_default -e DOMAIN=:80 matrix-web
//   3. This script in the worker image, screenshots to ./ux-out:
//        docker run --rm --shm-size=1g --network mxux_default \
//          -e UX_WEB=mxux-web -e ADMIN_TOKEN=<the stack's token> \
//          -v "$PWD/scripts:/ux:ro" -v "$PWD/ux-out:/out" \
//          matrix-worker node /ux/ux-beta-e2e.mjs
//
// Exit code 0 when every check passes.
import net from "node:net";
import { createRequire } from "node:module";
const { chromium } = createRequire("/app/")("playwright");
const OUT = process.env.UX_OUT || "/out";
const ADMIN = process.env.ADMIN_TOKEN;
if (!ADMIN || !process.env.UX_WEB) { console.error("Set ADMIN_TOKEN and UX_WEB (the web container's name); see the top of this file."); process.exit(2); }
const proxy = net.createServer((c) => { const s = net.connect(80, process.env.UX_WEB); c.pipe(s).pipe(c); s.on("error", () => c.destroy()); c.on("error", () => s.destroy()); });
await new Promise((r) => proxy.listen(5173, "127.0.0.1", r));
const BASE = "http://localhost:5173";
for (let i = 0; i < 60; i++) { if ((await fetch(`${BASE}/api/health`).catch(() => null))?.ok) break; await new Promise((r) => setTimeout(r, 1000)); }
const admin = (method, path, body) => fetch(`${BASE}/api${path}`, { method, headers: { "x-admin-token": ADMIN, "content-type": "application/json", origin: BASE }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
const results = [];
const note = (what, ok, seen = "") => { results.push({ what, ok }); console.log(`${ok ? "PASS" : "FAIL"}  ${what}${!ok && seen ? `  (${seen})` : ""}`); };
const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
const errors = [];
async function ctxPage(viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(String(e)));
  return { ctx, p };
}
const email = `ux-${Date.now()}@college.test`;
const inv = await admin("POST", "/admin/invites", { email, days: 7, note: "ux walkthrough" });
const link = inv.link.replace(/^https?:\/\/[^/]+/, BASE);

// 1. the invite link
let { ctx, p } = await ctxPage();
await p.goto(link);
const status = p.getByRole("status").filter({ hasText: "invited as" });
await status.waitFor({ timeout: 15000 }).catch(() => {});
const field = p.locator("#l-email");
const said = await status.innerText().catch(() => "");
note("the invite link says who it's for and when it ends", (await status.count()) > 0 && /works once, until/.test(said), said);
note("…with the date written out the Indian way, as elsewhere in MATRIX (not 12/31/2026)", /until \d{1,2} [A-Z][a-z]{2,4} \d{4}\./.test(said), said);
note("…and fills in the email, locked", (await field.inputValue()) === email && (await field.getAttribute("readonly")) !== null);
await shot(p, "ux-01-invite-link");
// 2. sign up from it
await p.fill("#l-name", "Ux Student");
await p.fill("#l-pass", "ux walkthrough password 1");
await p.getByRole("button", { name: "Create account" }).click();
await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 }).catch(() => {});
note("signing up from the link lands in the app", !new URL(p.url()).pathname.startsWith("/login"), p.url());
await p.waitForTimeout(1500);
await shot(p, "ux-02-after-signup");
// 5. AI stopped: the assistant says so
await admin("POST", "/admin/switches/ai/stop", { reason: "ux walkthrough" });
await p.goto(`${BASE}/assistant`);
const off = p.getByText("The MATRIX team has turned AI help off for now");
await off.waitFor({ timeout: 15000 }).catch(() => {});
note("with AI stopped, the assistant tells the student", (await off.count()) > 0);
await shot(p, "ux-05-ai-stopped");
await admin("POST", "/admin/switches/ai/resume");
await ctx.close();
// 3. the same link again
({ ctx, p } = await ctxPage());
await p.goto(link);
const used = p.getByRole("alert").filter({ hasText: "expired or was already used" });
await used.waitFor({ timeout: 15000 }).catch(() => {});
note("a used link says so and what to do", (await used.count()) > 0);
await shot(p, "ux-03-used-link");
await ctx.close();
// 4. sign-up without a link, an address not on the list
({ ctx, p } = await ctxPage());
await p.goto(`${BASE}/login?mode=signup&password=1`);
await p.fill("#l-name", "No Link");
await p.fill("#l-email", `ux-nolink-${Date.now()}@college.test`);
await p.fill("#l-pass", "ux walkthrough password 1");
await p.getByRole("button", { name: "Create account" }).click();
const closed = p.getByRole("alert").filter({ hasText: "invite link" });
await closed.waitFor({ timeout: 15000 }).catch(() => {});
note("sign-up without a link explains the closed beta", (await closed.count()) > 0, await p.getByRole("alert").allInnerTexts().then((t) => t.join(" | ")));
await shot(p, "ux-04-no-link");
await ctx.close();
// 6. the invite link on a phone
const inv2 = await admin("POST", "/admin/invites", { email: `ux-phone-${Date.now()}@college.test` });
({ ctx, p } = await ctxPage({ width: 375, height: 760 }));
await p.goto(inv2.link.replace(/^https?:\/\/[^/]+/, BASE));
await p.getByRole("status").filter({ hasText: "invited as" }).waitFor({ timeout: 15000 }).catch(() => {});
const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
note("on a 375 px phone the invite page fits (no sideways scroll)", !overflow);
await shot(p, "ux-06-invite-phone");
await ctx.close();
note("no script errors on these pages", errors.length === 0, errors.join(" | ").slice(0, 300));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
