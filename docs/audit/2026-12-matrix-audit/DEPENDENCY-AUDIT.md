# Dependency audit

| Part | Check | Result |
|---|---|---|
| Web app (npm, production) | `npm audit --omit=dev` | 0 known vulnerabilities |
| Browser worker (npm) | `npm audit` | 0 known vulnerabilities |
| API (392 locked crates) | `Cargo.lock` compared with the RustSec database | 3 advisories in one compiled crate; 2 unmaintained crates |

`cargo audit` could not be installed in the time allowed (exit 124). The comparison used a local copy of the RustSec database and a small matching script, so run the official tool once to confirm.

## Findings

| Crate | Finding | Compiled in? | Severity | Action |
|---|---|---|---|---|
| serde_json 1.0.154 | RUSTSEC-2026-0649, -0650, -0659. One is a stack overflow on untrusted input | Yes | Medium | Update to 1.0.157 or later |
| chrono, ttf-parser | Marked unmaintained | Yes | Low | Plan a replacement; no known hole |
| rsa, libsqlite3-sys | Advisories exist | **No**, only in the lock file | Informational | None |

The API parses JSON from users, the browser worker and AI providers, so the serde_json update matters.

## Updates available (npm)

Minor versions only: type packages, lucide-react, react-router 7.18.8, vite 8.4.4. None is a security fix.

## Process gaps

- No CI, so no automatic dependency check.
- No update bot.
- Docker base images are pinned by tag, not by digest.
