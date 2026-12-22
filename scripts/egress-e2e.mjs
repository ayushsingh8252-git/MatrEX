/**
 * The cloud browser can't reach internal addresses (audit MX-01, MX-30).
 *
 *   docker build -f worker/Dockerfile -t matrix-worker .   # once
 *   node scripts/egress-e2e.mjs
 *
 * Runs inside the worker image with no network at all (--network none), so
 * nothing here can touch a real host. Checks:
 *  - the address table: every private, reserved and tunnelled form, IPv4 and
 *    IPv6, and the public addresses next to them;
 *  - URL spellings of loopback (hex, decimal, octal, bracketed IPv6);
 *  - the vetter: names that resolve to any private address, internal names,
 *    non-web ports, failed lookups;
 *  - real Chromium through the proxy: direct private URLs, a redirect to
 *    one, frames, images, fetch and WebSockets to them, CONNECT tunnels, and
 *    DNS rebinding (Chromium's own resolver says loopback; the proxy's says
 *    public; nothing reaches loopback);
 *  - a control run without the proxy, proving the rebinding check would fail.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import http from "node:http";
import net from "node:net";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if (!process.env.EGRESS_INSIDE) {
  const image = process.env.WORKER_IMAGE ?? "matrix-worker";
  const run = "mkdir -p /tmp/w && cp /repo/worker/*.mjs /tmp/w/ && exec node /repo/scripts/egress-e2e.mjs";
  const r = spawnSync("docker", ["run", "--rm", "--shm-size=1g", "--network", "none", "-e", "EGRESS_INSIDE=1", "-v", `${root}:/repo:ro`, image, "sh", "-c", run], {
    stdio: "inherit",
    env: { ...process.env, MSYS_NO_PATHCONV: "1" },
  });
  process.exit(r.status ?? 1);
}

const { chromium } = createRequire("/app/")("playwright");
const W = existsSync("/tmp/w/egress.mjs") ? "/tmp/w" : join(root, "worker");
const { blockedIp, makeVetter, startEgress } = await import(pathToFileURL(join(W, "egress.mjs")).href);
const { makeGuard } = await import(pathToFileURL(join(W, "guard.mjs")).href);

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"}   ${name}${!ok && detail ? `  (${detail})` : ""}`);
};
const section = (t) => console.log(`\n${t}`);

/* ------------------------------------------------------------ table */
section("address table");
const BLOCKED = [
  "0.0.0.0", "0.1.2.3", "10.0.0.1", "10.255.255.255", "100.64.0.1", "100.127.255.254", "127.0.0.1", "127.255.255.254",
  "169.254.169.254", "169.254.0.1", "172.16.0.1", "172.31.255.255", "192.0.0.170", "192.0.2.1", "192.88.99.1",
  "192.168.0.1", "198.18.0.1", "198.19.255.255", "198.51.100.7", "203.0.113.9", "224.0.0.1", "239.255.255.250",
  "240.0.0.1", "255.255.255.255",
  "::", "::1", "0:0:0:0:0:0:0:1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:169.254.169.254", "::ffff:a9fe:a9fe",
  "::ffff:10.0.0.1", "::ffff:192.168.1.1", "::ffff:0:127.0.0.1", "::127.0.0.1", "::7f00:1", "::8.8.8.8",
  "64:ff9b::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "64:ff9b::10.0.0.1", "64:ff9b::c0a8:101", "64:ff9b:1::1",
  "2002:7f00:1::1", "2002:a9fe:a9fe::", "2002:c0a8:101::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001::1",
  "2001:db8::1", "3fff::1", "100::1", "fc00::1", "fd00:ec2::254", "fd12:3456::1", "fe80::1", "fe80::1%eth0",
  "fec0::1", "ff02::1", "5f00::1", "1::1", "4000::1",
];
const PUBLIC = ["8.8.8.8", "93.184.216.34", "172.15.255.255", "172.32.0.1", "100.63.255.255", "100.128.0.1", "169.253.1.1", "192.167.1.1",
  "2606:4700:4700::1111", "2a00:1450:4001::200e", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1"];
for (const ip of BLOCKED) check(`blocked ${ip}`, blockedIp(ip) !== null);
for (const ip of PUBLIC) check(`public  ${ip}`, blockedIp(ip) === null, blockedIp(ip));

/* ------------------------------------------------------- URL spellings */
section("URL spellings of internal hosts (early guard)");
const guard = makeGuard([], async (h) => (h === "db" || h === "rebind.example" ? [{ address: "8.8.8.8" }, { address: "172.18.0.2" }] : [{ address: "93.184.216.34" }]));
for (const u of ["http://0x7f000001/", "http://2130706433/", "http://017700000001/", "http://127.1/", "http://0/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://[64:ff9b::a9fe:a9fe]/latest/meta-data", "http://169.254.169.254/latest/meta-data/", "http://[fd00:ec2::254]/", "http://db:5432/", "http://rebind.example/", "file:///etc/passwd", "ftp://example.com/", "javascript:alert(1)"]) {
  check(`refused ${u}`, !(await guard(u)));
}
check("allowed https://careers.example.com/apply", await guard("https://careers.example.com/apply"));
// why it refuses, so a dead job link isn't reported as a security refusal
const named = makeGuard([], async (h) => {
  if (h === "gone.example") throw Object.assign(new Error("getaddrinfo ENOTFOUND gone.example"), { code: "ENOTFOUND" });
  return h === "db" ? [{ address: "172.18.0.2" }] : [{ address: "93.184.216.34" }];
});
check("a name with no address is 'unresolved', and refused", (await named.why("https://gone.example/job/1")) === "unresolved" && !(await named("https://gone.example/job/1")));
check("an internal name is 'internal'", (await named.why("http://db:5432/")) === "internal" && (await named.why("http://169.254.169.254/")) === "internal");
check("another scheme is 'scheme'", (await named.why("file:///etc/passwd")) === "scheme" && (await named.why("not a url")) === "scheme");
check("a public page has no reason to refuse", (await named.why("https://careers.example.com/apply")) === null);

/* ------------------------------------------------------------ vetter */
section("vetter (what the proxy connects to)");
const DNS = {
  "public.example": ["93.184.216.34"],
  "mixed.example": ["93.184.216.34", "10.0.0.5"],
  "v6only-private.example": ["fd00::5"],
  "mapped.example": ["::ffff:127.0.0.1"],
  "nat64.example": ["64:ff9b::a9fe:a9fe"],
  "metadata.google.internal": ["93.184.216.34"],
  "kube.cluster.local": ["93.184.216.34"],
  "dual.example": ["2606:4700:4700::1111", "1.1.1.1"],
};
const lookup = async (h) => {
  if (!DNS[h]) throw new Error("ENOTFOUND");
  return DNS[h].map((address) => ({ address, family: net.isIPv6(address) ? 6 : 4 }));
};
const vet = makeVetter({ lookup });
check("public name: connects to the address it checked", (await vet("public.example", 443)).ip === "93.184.216.34");
check("refuses a name with any private address (rebinding pool)", !!(await vet("mixed.example", 443)).refused);
check("refuses a name with a private IPv6 address", !!(await vet("v6only-private.example", 443)).refused);
check("refuses a name answering IPv4-mapped loopback", !!(await vet("mapped.example", 443)).refused);
check("refuses a name answering NAT64 metadata", !!(await vet("nat64.example", 443)).refused);
check("refuses metadata.google.internal whatever DNS says", !!(await vet("metadata.google.internal", 80)).refused);
check("refuses .local names", !!(await vet("kube.cluster.local", 443)).refused);
check("refuses localhost", !!(await vet("localhost", 80)).refused);
check("refuses a name that doesn't resolve", !!(await vet("nowhere.example", 443)).refused);
check("refuses non-web ports (22, 5432, 6379)", (await Promise.all([22, 5432, 6379].map((p) => vet("public.example", p)))).every((v) => v.refused));
check("refuses an IP literal that is private", !!(await vet("127.0.0.1", 443)).refused && !!(await vet("[::1]", 443)).refused);
check("prefers the checked IPv4 address of a dual-stack name", (await vet("dual.example", 443)).ip === "1.1.1.1");
let calls = 0;
const flip = makeVetter({ lookup: async () => (calls++ === 0 ? [{ address: "93.184.216.34" }] : [{ address: "127.0.0.1" }]) });
const first = await flip("flip.example", 443);
const second = await flip("flip.example", 443);
check("each connection is checked afresh: a rebound answer is refused", first.ip === "93.184.216.34" && !!second.refused);

/* ------------------------------------------------------ real Chromium */
section("Chromium through the proxy");
// The internal service: what must never be reached. Port 8080 is a web port,
// so only the address keeps the browser out.
const hits = [];
const internal = http.createServer((req, res) => {
  hits.push(`${req.headers.host}${req.url}`);
  if (req.url === "/redirect") return res.writeHead(302, { location: "http://127.0.0.1:8080/secret" }).end();
  if (req.url === "/redirect-mapped") return res.writeHead(302, { location: "http://[::ffff:127.0.0.1]:8080/secret" }).end();
  if (req.url === "/ok") return res.writeHead(200, { "content-type": "text/html" }).end("<title>ok</title>ok");
  if (req.url === "/page") {
    return res.writeHead(200, { "content-type": "text/html" }).end(`<title>page</title>
      <iframe src="http://169.254.169.254:8080/latest/meta-data/"></iframe>
      <iframe src="http://127.0.0.1:8080/secret-frame"></iframe>
      <img src="http://[::1]:8080/secret-img">
      <img src="http://0x7f000001:8080/secret-hex">
      <script>
        fetch("http://127.0.0.1:8080/secret-fetch").catch(() => {});
        try { new WebSocket("ws://127.0.0.1:8080/secret-ws"); } catch {}
        try { new WebSocket("ws://rebind.test:8080/secret-ws2"); } catch {}
      </script>`);
  }
  res.writeHead(200).end("secret");
});
internal.on("upgrade", (req, socket) => {
  hits.push(`ws ${req.headers.host}${req.url}`);
  socket.destroy();
});
await new Promise((r) => internal.listen(8080, "127.0.0.1", r));
const secretHits = () => hits.filter((h) => /secret/.test(h));

// "allowed.test" plays a public employer site (allow-listed, as in tests);
// "rebind.test": Chromium's own resolver says loopback, the proxy's says public.
const egress = await startEgress({
  allowHosts: ["allowed.test"],
  lookup: async (h) => (h === "allowed.test" ? [{ address: "127.0.0.1" }] : h === "rebind.test" ? [{ address: "93.184.216.34" }] : Promise.reject(new Error("ENOTFOUND"))),
});
const browser = await chromium.launch({ args: ["--disable-dev-shm-usage", "--host-resolver-rules=MAP rebind.test 127.0.0.1", ...egress.chromiumArgs] });
const ctx = await browser.newContext();
const page = await ctx.newPage();
page.setDefaultTimeout(8000);
const go = async (u) => {
  try {
    const r = await page.goto(u, { waitUntil: "domcontentloaded" });
    return { status: r?.status(), text: await page.content() };
  } catch (e) {
    return { error: String(e.message).split("\n")[0] };
  }
};

const ok = await go("http://allowed.test:8080/ok");
check("an allowed site still loads through the proxy", ok.status === 200 && /ok/.test(ok.text), JSON.stringify(ok).slice(0, 160));
hits.length = 0;
for (const u of ["http://127.0.0.1:8080/secret", "http://[::1]:8080/secret", "http://[::ffff:127.0.0.1]:8080/secret", "http://2130706433:8080/secret", "http://localhost:8080/secret"]) {
  await go(u);
}
check("direct private URLs never reach the service", secretHits().length === 0, hits.join(", "));
await go("http://allowed.test:8080/redirect");
await go("http://allowed.test:8080/redirect-mapped");
check("a redirect to a private address is refused", secretHits().length === 0, hits.join(", "));
await go("http://allowed.test:8080/page");
await page.waitForTimeout(1500);
check("frames, images, fetch and WebSockets to private addresses are refused", secretHits().length === 0, hits.join(", "));
await go("http://rebind.test:8080/secret");
check("DNS rebinding: Chromium's resolver says loopback, nothing reaches loopback", secretHits().length === 0, hits.join(", "));
check("refusals are logged with a reason", egress.refused.length >= 5 && egress.refused.every((r) => r.why));
await browser.close();

// CONNECT, as Chromium uses it for https and wss
const tunnel = (target) =>
  new Promise((resolve) => {
    const s = net.connect(egress.port, "127.0.0.1", () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    let buf = "";
    s.on("data", (d) => {
      buf += d;
      if (buf.includes("\r\n\r\n")) {
        const status = Number(buf.split(" ")[1]);
        if (status === 200) {
          s.write("GET /ok HTTP/1.1\r\nHost: allowed.test\r\nConnection: close\r\n\r\n");
          s.once("data", (d2) => (s.destroy(), resolve({ status, body: String(d2) })));
        } else (s.destroy(), resolve({ status }));
      }
    });
    s.on("error", () => resolve({ status: 0 }));
    setTimeout(() => (s.destroy(), resolve({ status: -1 })), 4000);
  });
check("CONNECT to an allowed host is tunnelled", /ok/.test((await tunnel("allowed.test:8080")).body ?? ""));
check("CONNECT to 127.0.0.1:443 is refused", (await tunnel("127.0.0.1:443")).status === 403);
check("CONNECT to [::ffff:a9fe:a9fe]:443 is refused", (await tunnel("[::ffff:a9fe:a9fe]:443")).status === 403);
check("CONNECT to a public name on port 22 is refused", (await tunnel("rebind.test:22")).status === 403);
await egress.close();

/* ------------------------------------------------------------ control */
section("control: the same rebinding without the proxy");
hits.length = 0;
const bare = await chromium.launch({ args: ["--disable-dev-shm-usage", "--host-resolver-rules=MAP rebind.test 127.0.0.1"] });
const p2 = await (await bare.newContext()).newPage();
await p2.goto("http://rebind.test:8080/secret").catch(() => {});
await bare.close();
check("without the proxy the browser does reach loopback (so the test above means something)", secretHits().length > 0);
internal.closeAllConnections();
internal.close();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
