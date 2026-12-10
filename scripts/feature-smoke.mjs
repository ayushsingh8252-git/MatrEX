/**
 * Checks for the feature plan (docs/FEATURE-PLAN.md), phase by phase:
 * consent, memory, and that everything new is in the export and goes with
 * the account. Creates a throwaway account and deletes it at the end.
 *
 * Usage: node scripts/feature-smoke.mjs [baseUrl]   (default http://localhost:8080)
 */
const BASE = (process.argv[2] ?? "http://localhost:8080").replace(/\/$/, "");
let cookie = "";
let passed = 0;
const failures = [];

async function call(method, path, json) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (json !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + "/api" + path, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("json") ? await res.json() : await res.text();
  return { status: res.status, data };
}

function check(name, cond, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 300)}` : ""}`);
}

const email = `ft-${Date.now()}@example.com`;
const password = "feature-smoke-pass-1";

async function phase0() {
  const s = await call("GET", "/me/settings");
  check("settings: learning off by default", s.data.learnFromActivity === false, s.data);
  check("settings: resume text off by default", s.data.keepResumeText === false, s.data);

  const m = await call("GET", "/me/memory");
  check("memory: empty and learning off", m.status === 200 && m.data.learning === false && m.data.facts.length === 0, m.data);

  const on = await call("PUT", "/me/settings", { ...s.data, learnFromActivity: true });
  check("settings: turn learning on", on.data.learnFromActivity === true, on.data);
  const m2 = await call("GET", "/me/memory");
  check("memory: learning reported on", m2.data.learning === true, m2.data);

  const f = await call("PUT", "/me/features/seen/memory");
  check("features: mark seen", f.status === 200 && f.data.includes("memory"), f.data);
  const bad = await call("PUT", "/me/features/seen/" + encodeURIComponent("../x"));
  check("features: rejects odd ids", bad.status === 400 || bad.status === 404, bad.status);

  const forgetAll = await call("DELETE", "/me/memory?kind=learned");
  check("memory: forget all learned", forgetAll.status === 200, forgetAll.data);
  const badKind = await call("DELETE", "/me/memory?kind=everything");
  check("memory: rejects unknown kind", badKind.status === 400, badKind.status);
  const missing = await call("DELETE", "/me/memory/00000000-0000-0000-0000-000000000000");
  check("memory: missing fact is 404", missing.status === 404, missing.status);

  const audit = await call("GET", "/me/audit");
  check("audit: learning consent recorded", audit.data.some((e) => e.action === "learning_consent_given"), audit.data.map((e) => e.action));
}

async function exportAndDelete() {
  const ex = await call("GET", "/me/export");
  const body = typeof ex.data === "string" ? JSON.parse(ex.data) : ex.data;
  check("export: has memory", Array.isArray(body.memory), Object.keys(body));
  check("export: has featuresSeen", Array.isArray(body.featuresSeen) && body.featuresSeen.includes("memory"), body.featuresSeen);
  for (const extra of globalThis.EXPORT_KEYS ?? []) check(`export: has ${extra}`, extra in body, Object.keys(body));
  const del = await call("DELETE", "/me", { password });
  check("account deleted", del.status === 204, del.status);
}

const PHASES = { 0: phase0 };

(async () => {
  const up = await call("POST", "/auth/signup", { fullName: "Feature Smoke", email, password });
  if (up.status !== 201 && up.status !== 200) throw new Error(`signup failed: ${up.status} ${JSON.stringify(up.data)}`);
  for (const [n, fn] of Object.entries(PHASES)) {
    try {
      await fn();
    } catch (e) {
      failures.push(`phase ${n} threw: ${e.stack ?? e}`);
    }
  }
  await exportAndDelete();
  console.log(`${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.log("  ✗ " + f);
  process.exit(failures.length ? 1 : 0);
})();
