# Final performance report: MATRIX `final-release`, 22–23 December 2026

**Summary.** At a human pace, 50 simultaneous students cost the API a quarter of one CPU and under 80 MiB, with p95 latency of 12 ms and no errors. Load testing found one serious defect: password hashing kept ~19 MiB per sign-in, so a burst of sign-ups crashed the API under its production memory cap (FX-18, fixed). The cloud browser handles one form at a time and was not load-tested; it, not the API, limits throughput for a beta.

## 1. Method

`scripts/load-test.mjs --students N --seconds S --think MS --tag T`

- Each student signs up (reported separately), saves a profile, then loops a weighted mix of what students do: their applications, profile, notifications, matches, jobs and companies, a job and a company, saving jobs, settings and answers, creating applications, starting the agent, reading a run, and exporting their data.
- Each student comes from its own address (`X-Forwarded-For` 198.51.x.x, a documentation range), so the per-IP sign-in limits apply as in production.
- Against the API directly (no Caddy), on Docker Desktop (Windows), with production-like caps: **API 1 CPU / 768 MiB, database 1 CPU / 1 GiB**. `docker stats` sampled throughout.
- Test-only keys; crawler off; no AI provider calls in the mix.

Evidence: `docs/release/evidence/load-<tag>.json` (per-route percentiles, errors by status, container CPU and memory).

## 2. Results

| Run | Students | Think | Requests | Req/s | Errors | p50 / p95 / p99 (ms) | API CPU avg / max | API memory max | DB memory max |
|---|---|---|---|---|---|---|---|---|---|
| `load-10x60s` | 10 | 1 s | 1,573 | 26 | 0 | 4 / 13 / 79 | — | — | — |
| `load-50x120s` (**before FX-18**) | 50 (31 signed up) | 1 s | 8,907 | 73 | **8,927** | — | — | OOM-killed (exit 137) | — |
| `load-50-students` (after) | 50 | 1 s | 14,913 | 123 | 0 | 4 / 12 / 23 | 24% / 33% | 79 MiB | 111 MiB |
| `load-150-students-stress` | 150 | 250 ms | 40,295 | 443 | 0 | 203 / 869 / 2,809 | 100% / 109% (saturated) | 156 MiB | 120 MiB |

Per route, 50 students (p50 / p95 ms): sign-up 480 / 613 (Argon2, by design); export 19 / 23; agent start 10 / 15; matches 9 / 12; application create 7 / 11; everything else ≤ 7 / ≤ 11.

Per route, 150-student stress (p50 / p95 ms): export 2,743 / 3,092; agent start 983 / 1,131; matches 726 / 904; application create 440 / 600; reads 70–380.

## 3. FX-18: memory retained by password hashing

- Symptom: during sign-ups the API was OOM-killed under 768 MiB; Docker restarted it, and every in-flight request failed (status 0).
- Burst test: each Argon2 hash (`Argon2::default()`, 19 MiB) stayed in glibc's per-thread arenas; 80 sign-ups left 1.27 GiB resident, never released.
- Fix: at most 4 hashes at once (a semaphore in `server/src/auth.rs`), and the API image sets `MALLOC_MMAP_THRESHOLD_=131072` (large blocks are mapped and returned on free) and `MALLOC_ARENA_MAX=2`.
- After: 80 sign-ups and 130 sign-ins leave the API at ~20 MiB; 50 simultaneous sign-ins finish in 826 ms. Control run (semaphore only, allocator settings blanked): plateau ~107 MiB. Hashing strength is unchanged.

## 4. What limits a beta

| Resource | Capacity | Note |
|---|---|---|
| API | 50 active students: ~25% of a CPU | Ample for 5–10 students; saturates near 150 very fast students on one CPU |
| Data export | p50 2.7 s under stress | Acceptable (rare action); a candidate for caching if it grows |
| Cloud browser | **One form at a time** per worker; a fill takes tens of seconds to minutes (pages, uploads, vision checks) | 10 students × 10 fills a day could queue at busy hours. Not load-tested. More workers need more memory (worker capped at 1.5 GiB) |
| AI | Groq free tier: 100 requests a day | The real limit on AI features (`FINAL-AI-EVALUATION.md`) |
| Server | t3.medium-class (2 vCPU, 4 GB) per `deploy/EC2.md`; memory caps total ~3.5 GiB | Production on 19 Dec: 985 MB of 3.8 GB used, load 0.03 |

## 5. Not measured

- Through Caddy and TLS on the real server.
- The cloud browser under concurrent runs; AI latency under real load (quota).
- Long-running behaviour (memory over days); the production server's own numbers after deploying this release.
