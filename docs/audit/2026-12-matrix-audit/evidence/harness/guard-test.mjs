import http from "node:http"; import { createRequire } from "node:module";
const { chromium } = createRequire("/app/")("playwright");
const { makeGuard, privateIp } = await import("/app/guard.mjs"); const { guardedContext } = await import("/app/forms.mjs");
const g = makeGuard([]);
for (const u of ["http://127.0.0.1/","http://169.254.169.254/","http://[::1]/","http://[::ffff:127.0.0.1]/","http://[::ffff:169.254.169.254]/","http://[::ffff:10.0.0.5]/","http://[64:ff9b::a9fe:a9fe]/","http://2130706433/","http://0x7f.1/","file:///etc/passwd"]) console.log("guard", u.padEnd(36), "allowed =", await g(u));
const hits = []; const secret = http.createServer((q, r) => { hits.push(q.headers.host + q.url); r.setHeader("content-type","text/html"); r.end("<h1>INTERNAL SECRET</h1>"); }); await new Promise(r => secret.listen(9001, "::", r));
const pub = http.createServer((q, r) => { if (q.url === "/r") { r.writeHead(302, { location: "http://127.0.0.1:9001/via-redirect" }); r.end(); } else { r.setHeader("content-type","text/html"); r.end('<iframe src="http://127.0.0.1:9001/via-iframe"></iframe><img src="http://127.0.0.1:9001/via-img">'); } }); await new Promise(r => pub.listen(9002, "0.0.0.0", r));
const b = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
const ctx = await guardedContext(b, makeGuard(["localhost"])); // 'localhost' plays the public employer site
for (const u of ["http://127.0.0.1:9001/direct","http://localhost:9002/r","http://localhost:9002/page","http://[::ffff:127.0.0.1]:9001/mapped"]) { const p = await ctx.newPage(); const n = hits.length; const e = await p.goto(u, { timeout: 8000 }).then(() => "", x => x.message.split("\n")[0]); await p.waitForTimeout(700); const t = await p.evaluate(() => document.body?.innerText ?? "").catch(() => ""); console.log("browser", u.padEnd(40), "internal server reached =", hits.slice(n).join(",") || "no", "| page text:", JSON.stringify(t.slice(0, 30)), e.slice(0, 70)); await p.close(); }
await b.close(); process.exit(0);
