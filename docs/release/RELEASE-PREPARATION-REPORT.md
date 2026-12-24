# Release preparation report: `final-release` → `main`

23 December 2026, 17:56–18:20 UTC. This is the release audit that came before the push. It was done in the order the brief asked: audit and secret scan first, then push and open the pull request.

Pull request: **#3**, https://github.com/ayushsingh8252-git/MatrEX/pull/3. It is open and not merged.

## 1. Branch and commits

| | |
|---|---|
| Repository | `github.com/ayushsingh8252-git/MatrEX`, **public** |
| Branch | `final-release`, pushed as a fast-forward `89e3537..75a9602`, no force |
| Base | `main` = `89e3537`, which equalled `origin/final-release` before the push |
| Commits in the PR at the push | exactly the nine below. Later commits on this branch are listed in `PRODUCTION-DEPLOYMENT-REPORT.md` §1 |

| # | Commit | Subject |
|---|---|---|
| 1 | `582cd7e` | Closed beta covers Telegram; the team can pause an account (FX-26, FX-24) |
| 2 | `8d66a2a` | AI help pauses, and says for how long, when the provider's quota is used up (FX-23) |
| 3 | `7737d46` | Yes/no questions take only a yes or no (FX-25) |
| 4 | `d3e45fb` | An application's status commits with the run that sent it (FX-28) |
| 5 | `78e6d50` | Backups: the S3 copy is size-checked and restore-checked (FX-27, FX-29) |
| 6 | `50158d0` | Test suite: the API's port can be moved; backups are part of the run |
| 7 | `3c7370e` | Fix verify-backup's container name; the ops test exits when it passes |
| 8 | `bc9c632` | DataDome's "enable JS" page is a bot check, not a missing form (FX-30) |
| 9 | `75a9602` | Release documents: beta-hardening pass, verdict BLOCKED |

Checks on the nine commits:
- No unrelated commits. Each one touches only its fix, its tests or the release documents.
- No attribution lines.
- No binary files.
- 79 files changed, +9,664 / −230. About 8,000 of the added lines are JSON evidence from the read-only live ATS probes (`docs/release/evidence/live/*.json`).

Kept out on purpose (untracked, not pushed):
- `.claude/`;
- `docs/ARCHITECTURE.md`;
- four harness scripts under `docs/audit/2026-12-matrix-audit/evidence/harness/`;
- 112 probe screenshots (18 MB);
- `reports/`.

## 2. Secret scan

Tool: gitleaks 8.30.1 in a container, with `--redact`, so no value was printed.

| Scope | Findings | Verdict |
|---|---|---|
| All Git history, including the local stash | 4 | **No real secrets.** 3 come from a local `git stash` commit ("untracked files on main", 22 Dec) holding `harness/keys2.py`. That script reads key *names* from the environment; it holds no key value (checked by comparing it with every value in `.env`, values not printed). The stash was never pushed: the remote has no `refs/stash`. The 4th is `scripts/extension-e2e.mjs`'s `key` field, a fake question id (`c_0123…`, the hex digits in order) |
| Working tree | 19 | `.env`: 13 findings. It is gitignored and was never committed. `harness/keys2.py`: 3 findings, as above, untracked. `server/target/…rmeta`: 2 findings, sqlx's own test fixtures inside build output, which is gitignored |
| The nine commits only | 0 | Nothing |

Personal-data scan of the nine commits:
- The emails are all `@example.com` test personas, plus one employer's published HR address in public probe evidence.
- Two `+91 99999…` numbers are synthetic test fixtures in `ops-e2e.mjs`.
- No real student data. The live probes used a synthetic profile and submitted nothing.

Tracked configuration: the only `.env`-like file tracked is `deploy/.env.production.example`, which has no values.

**Related finding, not a leak in Git.** The configured Groq key is used outside this machine (`AI-PRODUCTION-READINESS.md` §2):
- At 18:10 UTC its daily quota was at 0, with `reset-requests: 24h0m0s`. That means a request had just been spent.
- No container on this machine holds that key while running.

## 3. Dependency advisories

| Component | Tool | Result |
|---|---|---|
| Web app (`package-lock.json`) | `npm audit` | 0 vulnerabilities (production and dev) |
| Worker (`worker/package-lock.json`) | `npm audit` | 0 vulnerabilities |
| API (`server/Cargo.lock`) | `cargo audit` 0.23.0, advisory database of 23 Dec | **0 vulnerabilities**. Two advisories are ignored by `server/.cargo/audit.toml`, for crates sqlx lists but MATRIX never builds; CI's `cargo tree` step enforces that. 5 warnings: `chrono` and `ttf-parser` unmaintained; `serde`/`serde_core`/`serde_derive` 1.0.229 yanked (low; bump with the next dependency update) |

## 4. Migration compatibility

Production was last seen at commit `3b40888` with migrations 1–30, inspected on 19 December. This branch adds:

| Migration | What | Compatible |
|---|---|---|
| 0031–0037 | New tables and columns. 0032 swaps a CHECK constraint for a looser one that existing rows satisfy. 0033/0034 backfill only their own new columns | Additive |
| 0038 | `users.suspended_at`, `users.suspended_reason`: nullable | Additive, instant |
| 0039 (added after the push, see the deployment report) | New tables `beta_invites` and `ops_switches` | Additive |

- Migrations 1–30 are byte-identical to `3b40888` (`git diff` is empty), so sqlx's checksum check passes on production's database.
- Not backward-compatible for rollback: the old binary refuses to start on a database with migrations it doesn't know. Rolling back therefore means restoring the pre-deploy dump, as the runbook says.

## 5. CI

`.github/workflows/ci.yml` runs on every push and PR:
- frontend build and fixtures;
- API tests, `cargo audit`, migrations on an empty database;
- worker egress and ATS regression;
- API smoke;
- cloud-browser and Apply Anywhere end-to-end.

Results for PR #3 are in `PRODUCTION-DEPLOYMENT-REPORT.md` §2.

## 6. Known risks

1. **The repository is public.** The release documents, including the security audit's open items, are readable by anyone, as earlier release documents already are on `main`. The open items are described without exploit steps.
2. **One Groq key serves every environment.** That covers the laptop, an old local test container and, per `deploy/EC2.md`, production. Someone is spending it now. Rotate it, and give production its own key.
3. **Local harness scripts call Groq with the spare keys.** `harness/keys.py` and `keys2.py` (untracked, from the 22 December audit) do this. They aren't in Git, but they do spend quota. Delete them, or keep them out of every commit.
4. **Fetching from this machine is flaky.**
   - Windows' TLS (schannel) fails to `github.com` with `SEC_E_MESSAGE_ALTERED`; `git -c http.sslBackend=openssl` works.
   - Docker's crates.io downloads failed twice ("HTTP2 framing layer", "empty reply").
   - This affects tooling only.

## 7. Release readiness

- **Code: ready for review.** The audit and scan passed; the PR is open.
- **Not ready to deploy.** Production is unreachable, AWS access is missing, the AI key needs rotating, and the owner hasn't approved a deploy. See `MATRIX-FINAL-RELEASE-DECISION.md`.
