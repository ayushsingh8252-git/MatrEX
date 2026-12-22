/**
 * Load test of the API as students use it: each virtual student signs up
 * (from their own address, as Caddy would pass it), fills a profile, then
 * for the test's duration loops through what the app's pages ask for (with a
 * think time between pages): the dashboard bundle, job and company lists, a
 * job, saving a job, opening applications, starting an application run and
 * reading it, and now and then the data export. Records latency per request
 * kind (p50 / p95 / p99), errors, throughput, and the containers' CPU and
 * memory every 2 seconds.
 *
 *   node scripts/load-test.mjs --students 25 --seconds 120 [--think 1000] [baseUrl]
 *
 * Point it at a disposable stack (it creates accounts and deletes them);
 * COMPOSE_PROJECT_NAME names the containers to watch.
 */
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const STUDENTS = Number(arg("students", 10));
const SECONDS = Number(arg("seconds", 60));
const THINK = Number(arg("think", 1000));
const BASE = (process.argv.find((a) => a.startsWith("http")) ?? "http://localhost:8080").replace(/\/$/, "");
const ORIGIN = process.env.SMOKE_ORIGIN ?? "http://localhost:5173";
const PROJECT = process.env.COMPOSE_PROJECT_NAME ?? "mxload";
const TAG = arg("tag", `${STUDENTS}x${SECONDS}s`);

const samples = {}; // kind → [ms]
const errors = {}; // kind → { status: count }
function record(kind, ms, status) {
  (samples[kind] ??= []).push(ms);
  if (status >= 400 || status === 0) {
    errors[kind] ??= {};
    errors[kind][status] = (errors[kind][status] ?? 0) + 1;
  }
}

function client(n) {
  const ip = `198.51.${Math.floor(n / 250)}.${(n % 250) + 1}`; // documentation range (RFC 5737)
  let cookie = "";
  return async function call(kind, method, path, body, { stream } = {}) {
    const h = { origin: ORIGIN, "x-forwarded-for": ip };
    if (cookie) h.cookie = cookie;
    if (body !== undefined) h["content-type"] = "application/json";
    const t = performance.now();
    let status = 0;
    let data = null;
    try {
      const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
      status = res.status;
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      if (stream) await res.body?.cancel();
      else data = (res.headers.get("content-type") ?? "").includes("json") ? await res.json() : await res.arrayBuffer();
    } catch {
      status = 0;
    }
    if (kind) record(kind, performance.now() - t, status);
    return { status, data };
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = () => THINK * (0.5 + Math.random());

/* -------------------------------------------- container stats, sampled */
const stats = [];
let statsTimer;
function sampleStats() {
  const p = spawn("docker", ["stats", "--no-stream", "--format", "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}"], { stdio: ["ignore", "pipe", "ignore"] });
  let out = "";
  p.stdout.on("data", (c) => (out += c));
  p.on("close", () => {
    const at = Date.now();
    for (const line of out.trim().split("\n")) {
      const [name, cpu, mem] = line.split("\t");
      if (!name?.startsWith(PROJECT)) continue;
      const m = /([\d.]+)\s*(MiB|GiB|KiB)/.exec(mem ?? "");
      const mib = m ? Number(m[1]) * (m[2] === "GiB" ? 1024 : m[2] === "KiB" ? 1 / 1024 : 1) : 0;
      stats.push({ at, name: name.replace(`${PROJECT}-`, "").replace(/-1$/, ""), cpu: parseFloat(cpu), mib });
    }
  });
}

/* ------------------------------------------------------------- setup */
console.log(`setup: ${STUDENTS} students`);
const pub = client(99999);
const jobs = (await pub(null, "GET", "/api/jobs")).data.filter((j) => j.status === "open");
const companies = (await pub(null, "GET", "/api/companies")).data;
const students = [];
for (let i = 0; i < STUDENTS; i += 10) {
  const batch = await Promise.all(
    Array.from({ length: Math.min(10, STUDENTS - i) }, async (_, k) => {
      const n = i + k;
      const call = client(n);
      const email = `load-${Date.now()}-${n}@example.com`;
      const r = await call("signup", "POST", "/api/auth/signup", { fullName: `Load Student ${n}`, email, password: "load test password 1" });
      if (r.status !== 201) return null;
      const p = (await call(null, "GET", "/api/me/profile")).data;
      await call("profile save", "PUT", "/api/me/profile", { ...p, phone: "+91 98250 00000", currentLocation: "Ahmedabad, Gujarat", totalExperienceYears: 2, currentRole: "Software Engineer", skills: ["React", "Node.js", "SQL"], preferredLocations: ["Ahmedabad"], preferredRoles: ["Software Engineer"] });
      return { n, call, email, runs: 0 };
    }),
  );
  students.push(...batch.filter(Boolean));
}
console.log(`setup done: ${students.length} signed in; load for ${SECONDS}s, think ${THINK}ms`);

/* -------------------------------------------------------------- load */
const end = Date.now() + SECONDS * 1000;
const started = Date.now();
statsTimer = setInterval(sampleStats, 2000);
sampleStats();
async function session(s) {
  while (Date.now() < end) {
    const r = Math.random();
    if (r < 0.3) {
      // the dashboard: what the app shell loads
      await Promise.all([
        s.call("auth/me", "GET", "/api/auth/me"),
        s.call("me/profile", "GET", "/api/me/profile"),
        s.call("me/applications", "GET", "/api/me/applications"),
        s.call("me/notifications", "GET", "/api/me/notifications"),
        s.call("me/matches", "GET", "/api/me/matches"),
      ]);
    } else if (r < 0.5) {
      await s.call("jobs", "GET", "/api/jobs");
    } else if (r < 0.6) {
      await s.call("companies", "GET", "/api/companies");
    } else if (r < 0.72) {
      const j = jobs[Math.floor(Math.random() * jobs.length)];
      await s.call("job", "GET", `/api/jobs/${j.id}`);
      await s.call("saved put", "PUT", `/api/me/saved/${j.id}`);
    } else if (r < 0.8) {
      const c = companies[Math.floor(Math.random() * companies.length)];
      await s.call("company", "GET", `/api/companies/${c.id}`);
    } else if (r < 0.88 && s.runs < 3) {
      // apply: an application, its agent run, and reading the run as the page polls it
      const j = jobs[(s.n * 7 + s.runs * 13) % jobs.length];
      const app = await s.call("application create", "POST", "/api/me/applications", { jobId: j.id });
      if (app.data?.id) {
        const run = await s.call("agent start", "POST", `/api/me/applications/${app.data.id}/agent`);
        s.runs++;
        if (run.data?.id) for (let k = 0; k < 3; k++) await s.call("agent run read", "GET", `/api/me/agent/runs/${run.data.id}`);
      }
    } else if (r < 0.9) {
      await s.call("export", "GET", "/api/me/export");
    } else {
      await s.call("me/settings", "GET", "/api/me/settings");
      await s.call("me/answers", "GET", "/api/me/answers");
    }
    await sleep(jitter());
  }
}
await Promise.all(students.map(session));
const elapsed = (Date.now() - started) / 1000;
clearInterval(statsTimer);
await sleep(500);

/* ---------------------------------------------------------- clean up */
for (const s of students) await s.call(null, "DELETE", "/api/me", { password: "load test password 1" });

/* ----------------------------------------------------------- results */
const pct = (xs, p) => {
  const a = xs.slice().sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)] : 0;
};
const rows = Object.entries(samples)
  .map(([kind, xs]) => ({ kind, n: xs.length, p50: pct(xs, 50), p95: pct(xs, 95), p99: pct(xs, 99), max: Math.max(...xs), errors: errors[kind] ?? {} }))
  .sort((a, b) => b.p95 - a.p95);
// signups happen in the setup, ten at a time: reported, not part of the steady load
const all = rows.filter((r) => !["signup", "profile save"].includes(r.kind)).flatMap((r) => samples[r.kind]);
const totalErrors = rows.reduce((s, r) => s + Object.values(r.errors).reduce((a, b) => a + b, 0), 0);
const peak = {};
for (const s of stats) {
  peak[s.name] ??= { cpuMax: 0, cpuAvg: 0, mibMax: 0, n: 0 };
  const p = peak[s.name];
  p.cpuMax = Math.max(p.cpuMax, s.cpu);
  p.cpuAvg += s.cpu;
  p.mibMax = Math.max(p.mibMax, s.mib);
  p.n++;
}
for (const p of Object.values(peak)) p.cpuAvg = +(p.cpuAvg / Math.max(1, p.n)).toFixed(1);

console.log(`\n${students.length} students, ${elapsed.toFixed(0)} s, ${all.length} requests, ${(all.length / elapsed).toFixed(1)} req/s, ${totalErrors} errors`);
console.log(`overall: p50 ${pct(all, 50).toFixed(0)} ms, p95 ${pct(all, 95).toFixed(0)} ms, p99 ${pct(all, 99).toFixed(0)} ms`);
console.log("\nkind                   n     p50     p95     p99     max  errors");
for (const r of rows) console.log(`${r.kind.padEnd(20)} ${String(r.n).padStart(4)} ${r.p50.toFixed(0).padStart(7)} ${r.p95.toFixed(0).padStart(7)} ${r.p99.toFixed(0).padStart(7)} ${r.max.toFixed(0).padStart(7)}  ${JSON.stringify(r.errors)}`);
console.log("\ncontainers: " + Object.entries(peak).map(([n, p]) => `${n} cpu avg ${p.cpuAvg}% max ${p.cpuMax}%, mem max ${p.mibMax.toFixed(0)} MiB`).join("; "));
mkdirSync(join(root, "docs/release/evidence"), { recursive: true });
writeFileSync(
  join(root, `docs/release/evidence/load-${TAG}.json`),
  JSON.stringify({ at: new Date().toISOString(), students: students.length, seconds: elapsed, think: THINK, requests: all.length, rps: all.length / elapsed, errors: totalErrors, overall: { p50: pct(all, 50), p95: pct(all, 95), p99: pct(all, 99) }, rows, containers: peak }, null, 2) + "\n",
);
process.exit(totalErrors > 0 ? 1 : 0);
