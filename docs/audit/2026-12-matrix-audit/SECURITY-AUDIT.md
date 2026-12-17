# Security audit

Code reading plus tests on isolated local copies. No third-party system was attacked. Not a penetration test, and the live server was not checked.

## Two direct answers

**Can AI output cause a submission nobody approved? No path was found.** Approval is stored and checked on the server, the AI cannot call the submit function, and sending before approval returned 409. One gap remains: what the candidate approves may contain invented text.

**Can a job description or web page manipulate the agent? Partly, yes.**

| Attack | Result |
|---|---|
| Job text tells the AI to add a link | **The model obeyed.** Blocked by luck (MX-03) |
| Job text tells the AI to claim skills or a PhD | Ignored |
| A form label tells the AI to map it to the salary | **Obeyed, 2 of 2.** The salary would be filled in; the candidate sees it at approval (MX-14) |
| A page tells the screenshot reader to say "submitted" | Ignored |
| A page sends the cloud browser to an internal address | **Works** through redirects (MX-01) |

## Findings

| Severity | Finding | Detail | Fix |
|---|---|---|---|
| Critical | None found | – | – |
| **High** | Cloud browser reaches internal addresses (SSRF) | Redirects are not re-checked. `[::ffff:127.0.0.1]`, `[::ffff:169.254.169.254]` and the NAT64 form count as public. Reproduced offline. On EC2 this could expose the metadata service | Send all browser traffic through a proxy that refuses private addresses, require IMDSv2, block 169.254.169.254 |
| **High** | Invented facts pass validation | See [AI-FEATURE-QUALITY.md](AI-FEATURE-QUALITY.md) | Allow-list and structured check |
| **High** | The email opening accepts links | Phishing text could leave from your mailbox | Refuse links |
| Medium | No per-IP limit | 30 accounts tried, 30 sign-ups and 40 admin-token guesses went through. Per-account limit works (429 after 8) | Limits in Caddy or the API |
| Medium | serde_json advisories | Stack overflow on untrusted input | Update to 1.0.157 or later |
| Medium | DNS rebinding | Known and written down in `docs/DPDP-REVIEW.md` | The same proxy fixes it |
| Medium | Secrets in `.env` on the server | Worker, admin and AI keys | Use a secret manager |
| Low | One shared admin token | No record of who used it | Admin accounts |
| Informational | Upload folder and database encryption not checked | Hosting setting | Confirm on the server |

The worker's own network keeps it off the database, which limits the first finding.

## Passed

- Another user's data: 11 of 11 attempts returned 404.
- No session: 401. Wrong worker token: 401.
- Session cookie is HttpOnly and SameSite=Lax. `Secure` is off in the local setup by design; production was not checked.
- Argon2 password hashes; tokens stored as hashes.
- Cross-site requests limited to the app's own address.
- `.env` is ignored by git. None of its secret values was found in the git history, the repository, the built site or the logs.
- No raw HTML insertion found in the frontend.

## Privacy

`docs/DPDP-REVIEW.md` lists open legal items: a privacy notice, a consent record, an 18+ statement, a grievance contact and a breach plan. Finish these before inviting the public.
