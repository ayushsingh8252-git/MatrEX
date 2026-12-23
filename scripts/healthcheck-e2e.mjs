/**
 * deploy/healthcheck.sh, the host-level check cron runs every 5 minutes,
 * against a stand-in API and webhook (no Docker, no real channel):
 *   - all well: nothing is sent;
 *   - the API answers 503: one CRITICAL alert arrives at the webhook;
 *   - the next run while it lasts sends nothing more (repeats wait 6 hours);
 *   - the API is back: one RESOLVED arrives;
 *   - a backup older than 26 hours, and a failed restore check, are alerts;
 *   - --dry-run prints and neither sends nor changes state.
 *
 * Usage: node scripts/healthcheck-e2e.mjs   (needs bash and curl)
 */
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let passed = 0;
const failures = [];
function check(name, cond, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

let apiStatus = 200;
let healthUrl = null; // null: the stand-in API
const received = [];
const server = createServer((req, res) => {
  if (req.url === "/api/health") {
    res.writeHead(apiStatus, { "content-type": "application/json" });
    return res.end(apiStatus === 200 ? '{"status":"ok","database":"ok"}' : '{"status":"degraded","database":"down"}');
  }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    received.push(JSON.parse(body));
    res.writeHead(200).end("ok");
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const work = mkdtempSync(join(tmpdir(), "mx-health-"));
const state = join(work, "state");
const backups = join(work, "backups");
const envFile = join(work, "test.env");
mkdirSync(backups, { recursive: true });
writeFileSync(envFile, `DOMAIN=health-test.local\nALERT_WEBHOOK_URL=http://127.0.0.1:${port}/hook\n`);
const now = () => Math.floor(Date.now() / 1000);
const fresh = () => {
  writeFileSync(join(backups, "last-success"), `${now() - 3600}\n`);
  writeFileSync(join(backups, "last-verified"), `${now() - 86400}\n`);
  rmSync(join(backups, "last-verify-failed"), { force: true });
};

/** Runs the check; returns the webhook messages it caused. */
async function runCheck(...args) {
  const before = received.length;
  // async: the stand-in API and webhook live in this process and must answer meanwhile
  const { stdout: out } = await promisify(execFile)("bash", ["deploy/healthcheck.sh", ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      MSYS_NO_PATHCONV: "1",
      HEALTH_ENV_FILE: envFile,
      HEALTH_URL: healthUrl ?? `http://127.0.0.1:${port}/api/health`,
      HEALTH_STATE: state,
      BACKUP_DIR: backups,
      HEALTH_DISK_PCT: "101", // the test machine's disk is not under test
      COMPOSE: "true", // no containers to list: the container check passes
    },
  });
  await new Promise((r) => setTimeout(r, 200));
  return { out, sent: received.slice(before).map((m) => m.text) };
}

try {
  fresh();
  let r = await runCheck();
  check("all well: nothing sent", r.sent.length === 0, JSON.stringify(r.sent));

  apiStatus = 503;
  r = await runCheck();
  check("API down: one critical alert", r.sent.length === 1 && /^\[MATRIX health-test\.local\] CRITICAL: .*answered 503/.test(r.sent[0]), JSON.stringify(r.sent));
  r = await runCheck();
  check("still down: not sent again before 6 hours", r.sent.length === 0, JSON.stringify(r.sent));
  r = await runCheck("--dry-run");
  check("dry run prints it but sends nothing", r.sent.length === 0 && /CRITICAL: .*answered 503/.test(r.out));

  apiStatus = 200;
  r = await runCheck();
  check("API back: resolved", r.sent.length === 1 && /RESOLVED: api is fine again/.test(r.sent[0]), JSON.stringify(r.sent));
  r = await runCheck();
  check("and quiet after that", r.sent.length === 0);

  healthUrl = "http://127.0.0.1:1/api/health"; // nothing listens there
  r = await runCheck();
  check("API unreachable: said plainly, no curl noise", r.sent.length === 1 && /didn't answer within 15 seconds/.test(r.sent[0]) && !/curl:/.test(r.sent[0]), JSON.stringify(r.sent));
  healthUrl = null;
  r = await runCheck();
  check("reachable again: resolved", r.sent.length === 1 && /RESOLVED: api/.test(r.sent[0]));

  writeFileSync(join(backups, "last-success"), `${now() - 27 * 3600}\n`);
  writeFileSync(join(backups, "last-verify-failed"), `${now()} pg_restore reported an error\n`);
  r = await runCheck();
  check("an old backup is an alert", r.sent.some((t) => /no good backup in the last 26 hours/.test(t)), JSON.stringify(r.sent));
  check("a failed restore check is an alert", r.sent.some((t) => /restore check of a stored backup failed: pg_restore reported an error/.test(t)));
  fresh();
  r = await runCheck();
  check("both resolved once fixed", r.sent.filter((t) => /RESOLVED: (backup|verify)/.test(t)).length === 2, JSON.stringify(r.sent));

  // With an S3 bucket, its copy must have been fetched back and restored too.
  writeFileSync(envFile, `DOMAIN=health-test.local\nALERT_WEBHOOK_URL=http://127.0.0.1:${port}/hook\nBACKUP_BUCKET=matrix-backups-test\n`);
  r = await runCheck();
  check("with S3: a copy never restore-checked is an alert", r.sent.length === 1 && /S3 copy .* wasn't fetched back and restore-checked/.test(r.sent[0]), JSON.stringify(r.sent));
  writeFileSync(join(backups, "last-verified-s3"), `${now() - 9 * 86400}\n`);
  r = await runCheck();
  check("…and an old one stays open, not sent again before 6 hours", r.sent.length === 0, JSON.stringify(r.sent));
  writeFileSync(join(backups, "last-verified-s3"), `${now() - 86400}\n`);
  r = await runCheck();
  check("…resolved once the S3 copy is restore-checked", r.sent.length === 1 && /RESOLVED: s3verify/.test(r.sent[0]), JSON.stringify(r.sent));

  const files = readdirSync(state);
  check("no state left open when all is well", !files.some((f) => !f.endsWith(".seen") && ["api", "backup", "verify", "s3verify", "disk", "containers"].includes(f)), files.join(","));
} catch (e) {
  check("health check e2e ran to the end", false, e.stack ?? String(e));
} finally {
  server.close();
  rmSync(work, { recursive: true, force: true });
}

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("\nFailures:\n- " + failures.join("\n- "));
  process.exit(1);
}
