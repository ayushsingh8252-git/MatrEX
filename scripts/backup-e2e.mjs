/**
 * Backups end to end: deploy/backup.sh and deploy/verify-backup.sh, run for
 * real against a running stack, with a stand-in for the AWS CLI's `s3`
 * commands that keeps "S3" in a local folder.
 *
 *   1. backup.sh dumps the database and the uploads, copies both to "S3",
 *      checks the copies are whole, and writes last-success
 *   2. verify-backup.sh restores the newest local dump AND the newest S3 copy
 *      (fetched back) into throwaway Postgres containers; writes
 *      last-verified and last-verified-s3
 *   3. an S3 copy that doesn't restore (corrupted) fails the check, says
 *      why, and writes last-verify-failed for the health check to alert on
 *   4. a missing uploads archive in S3 fails the check
 *   5. a truncated S3 upload fails the backup itself: no last-success
 *
 * Real S3 (the instance's IAM role, the bucket's lifecycle) is checked on the
 * server: deploy/verify-backup.sh --from-s3 (docs/release/FINAL-DEPLOYMENT-RUNBOOK.md).
 *
 * Needs a stack with data (the ops stack after ops-e2e): COMPOSE_PROJECT_NAME
 * names it. Usage: node scripts/backup-e2e.mjs
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync, rmSync, readFileSync, statSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const PROJECT = process.env.COMPOSE_PROJECT_NAME ?? "mxall-ops-e2e";
const BUCKET = "matrix-backups-e2e";
let passed = 0;
const failures = [];
function check(name, cond, detail = "") {
  if (cond) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${!cond && detail ? `  (${detail})` : ""}`);
}

const work = mkdtempSync(join(tmpdir(), "mx-backup-"));
const backups = join(work, "backups");
const s3 = join(work, "s3");
const bin = join(work, "bin");
const scratch = join(work, "tmp"); // verify-backup.sh's mktemp goes here
mkdirSync(bin, { recursive: true });
mkdirSync(scratch, { recursive: true });
mkdirSync(s3, { recursive: true });
// The AWS CLI's `s3 cp` and `s3 ls`, on $FAKE_S3 (s3://bucket/key → $FAKE_S3/bucket/key).
// FAKE_S3_TRUNCATE=1 stores only the first 100 bytes of an upload;
// FAKE_S3_NO_LIST=1 refuses `ls` as an IAM role without s3:ListBucket would.
writeFileSync(
  join(bin, "aws"),
  `#!/usr/bin/env bash
set -euo pipefail
root="\${FAKE_S3:?}"
[ "$1" = "s3" ] || { echo "fake aws: only s3" >&2; exit 2; }
cmd="$2"; shift 2
at() { echo "$root/\${1#s3://}"; }
case "$cmd" in
  cp)
    src="$1"; dst="$2"
    if [[ "$src" == s3://* ]]; then
      [ -f "$(at "$src")" ] || { echo "fatal error: An error occurred (404) when calling the HeadObject operation: Key not found" >&2; exit 1; }
      cp "$(at "$src")" "$dst"
    else
      d="$(at "$dst")"; [[ "$d" == */ ]] && d="$d$(basename "$src")"
      mkdir -p "$(dirname "$d")"
      if [ -n "\${FAKE_S3_TRUNCATE:-}" ]; then head -c 100 "$src" > "$d"; else cp "$src" "$d"; fi
    fi ;;
  ls)
    [ -z "\${FAKE_S3_NO_LIST:-}" ] || { echo "An error occurred (AccessDenied) when calling the ListObjectsV2 operation: Access Denied" >&2; exit 1; }
    p="$(at "$1")"
    if [[ "$1" == */ ]]; then dir="$p"; pre=""; else dir="$(dirname "$p")"; pre="$(basename "$p")"; fi
    [ -d "$dir" ] || exit 1
    found=1
    for f in "$dir"/"$pre"*; do
      [ -f "$f" ] || continue
      printf '%s %10s %s\\n' "$(date -u +'%Y-%m-%d %H:%M:%S')" "$(wc -c < "$f" | tr -d ' ')" "$(basename "$f")"; found=0
    done
    exit $found ;;
  *) echo "fake aws: s3 $cmd isn't supported" >&2; exit 2 ;;
esac
`,
);
chmodSync(join(bin, "aws"), 0o755);

// Forward slashes: bash on Windows reads backslashes in a glob as escapes.
const fwd = (p) => p.replace(/\\/g, "/");

/** Runs a deploy script; resolves { code, out } (never throws). */
async function script(name, args = [], extra = {}) {
  try {
    const { stdout, stderr } = await promisify(execFile)("bash", [`deploy/${name}`, ...args], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      env: {
        ...process.env,
        MSYS_NO_PATHCONV: "1",
        // the stand-in aws first; bash turns this Windows path into its own form
        PATH: `${fwd(bin)}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}`,
        FAKE_S3: fwd(s3),
        BACKUP_DIR: fwd(backups),
        BACKUP_BUCKET: BUCKET,
        COMPOSE: `docker compose -p ${PROJECT}`,
        TMPDIR: fwd(scratch),
        ...extra,
      },
    });
    return { code: 0, out: stdout + stderr };
  } catch (e) {
    return { code: e.code ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}
const s3Files = (dir) => (existsSync(join(s3, BUCKET, dir)) ? readdirSync(join(s3, BUCKET, dir)) : []);

try {
  // 1. a backup, copied to S3
  let r = await script("backup.sh");
  check("backup.sh succeeds", r.code === 0, r.out.slice(-600));
  check("…and says it copied to S3", /backup \d{8}-\d{6} done \(\d+ bytes database, \d+ bytes uploads, copied to S3\)/.test(r.out), r.out.slice(-300));
  const dumps = readdirSync(backups).filter((f) => /^db-\d{8}-\d{6}\.dump$/.test(f));
  check("a database dump and an uploads archive are on disk", dumps.length === 1 && readdirSync(backups).some((f) => /^uploads-\d{8}-\d{6}\.tgz$/.test(f)), readdirSync(backups).join(","));
  check("no half-written file is left", !readdirSync(backups).some((f) => f.endsWith(".part")));
  check("last-success is written", existsSync(join(backups, "last-success")));
  const local = join(backups, dumps[0]);
  check("the S3 copy is the same size as the dump", s3Files("db").includes(dumps[0]) && statSync(join(s3, BUCKET, "db", dumps[0])).size === statSync(local).size, s3Files("db").join(","));
  check("…and the uploads archive is copied too", s3Files("uploads").length === 1, s3Files("uploads").join(","));
  if (process.platform !== "win32") {
    check("the dump is readable by its owner only", (statSync(local).mode & 0o777) === 0o600, (statSync(local).mode & 0o777).toString(8));
  }

  // 2. both copies restore
  r = await script("verify-backup.sh");
  check("verify-backup.sh restores the local dump", r.code === 0 && /local backup verified/.test(r.out), r.out.slice(-800));
  check("…and the S3 copy, fetched back", /== S3: db-\d{8}-\d{6}\.dump/.test(r.out) && /S3 backup verified/.test(r.out), r.out.slice(-800));
  const latest = readdirSync("server/migrations").filter((f) => f.endsWith(".sql")).length;
  check(`…at the newest migration (${latest}), with every migration succeeded`, new RegExp(`migrations 1\\.\\.${latest} all succeeded`).test(r.out), (r.out.match(/migrations 1\.\.\d+[^\n]*/g) ?? []).join(" | "));
  check("…with the students' rows counted", /rows: users [1-9]\d*, profiles [1-9]/.test(r.out), (r.out.match(/rows:[^\n]*/) ?? [""])[0]);
  check("last-verified and last-verified-s3 are written", existsSync(join(backups, "last-verified")) && existsSync(join(backups, "last-verified-s3")));
  check("the copy fetched from S3 is deleted afterwards", readdirSync(scratch).length === 0, readdirSync(scratch).join(","));

  // 3. an S3 copy that doesn't restore
  const s3dump = join(s3, BUCKET, "db", dumps[0]);
  const good = readFileSync(s3dump);
  // A valid header and then junk: pg_restore reads it as an empty archive and
  // "restores" it without an error (seen 23 Dec), so the check must notice.
  writeFileSync(s3dump, Buffer.concat([good.subarray(0, 64), Buffer.alloc(4096, 7)]));
  r = await script("verify-backup.sh", ["--from-s3"]);
  check("a corrupted S3 copy fails the restore check", r.code !== 0 && /verify-backup FAILED: the S3 dump isn't a readable MATRIX backup/.test(r.out), r.out.slice(-500));
  check("…and leaves last-verify-failed for the health check", existsSync(join(backups, "last-verify-failed")) && /S3/.test(readFileSync(join(backups, "last-verify-failed"), "utf8")));
  // Cut in half: the catalogue still lists everything, the data doesn't restore.
  writeFileSync(s3dump, good.subarray(0, Math.floor(good.length / 2)));
  rmSync(join(backups, "last-verify-failed"), { force: true });
  r = await script("verify-backup.sh", ["--from-s3"]);
  check("a half S3 copy fails the restore itself", r.code !== 0 && /verify-backup FAILED: (pg_restore reported an error \(S3 |the S3 dump isn't a readable)/.test(r.out), r.out.slice(-500));
  check("…and is recorded too", existsSync(join(backups, "last-verify-failed")) && /S3/.test(readFileSync(join(backups, "last-verify-failed"), "utf8")));
  writeFileSync(s3dump, good);
  r = await script("verify-backup.sh", ["--from-s3"]);
  check("restored copy passes again and clears the failure", r.code === 0 && !existsSync(join(backups, "last-verify-failed")), r.out.slice(-400));

  // 4. the uploads archive missing from S3
  const uploads = s3Files("uploads")[0];
  rmSync(join(s3, BUCKET, "uploads", uploads));
  r = await script("verify-backup.sh", ["--from-s3"]);
  check("a missing S3 uploads archive fails the check, by name", r.code !== 0 && /couldn't download s3:\/\/matrix-backups-e2e\/uploads\/uploads-/.test(r.out), r.out.slice(-400));

  // 5. a truncated upload fails the backup
  await new Promise((res) => setTimeout(res, 1100)); // a new stamp
  rmSync(join(backups, "last-success"));
  r = await script("backup.sh", [], { FAKE_S3_TRUNCATE: "1" });
  check("a truncated S3 copy fails the backup", r.code !== 0 && /FAILED: the S3 copy of db-\d{8}-\d{6}\.dump is 100, not \d+ bytes/.test(r.out), r.out.slice(-400));
  check("…and no last-success is written (the health check alerts)", !existsSync(join(backups, "last-success")));

  // 6. a role that may upload but not list (the policy deploy/EC2.md gave before FX-31)
  await new Promise((res) => setTimeout(res, 1100));
  r = await script("backup.sh", [], { FAKE_S3_NO_LIST: "1" });
  check("an S3 copy that can't be read back fails the backup, naming the missing permission", r.code !== 0 && /FAILED: couldn't read the S3 copy of db-\d{8}-\d{6}\.dump back: .*s3:ListBucket.*AccessDenied/.test(r.out), r.out.slice(-500));
  check("…and still no last-success", !existsSync(join(backups, "last-success")));
} catch (e) {
  check("backup e2e ran to the end", false, e.stack ?? String(e));
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(`\n${passed}/${passed + failures.length} passed`);
if (failures.length) {
  console.log("Failures:\n- " + failures.join("\n- "));
  process.exit(1);
}
