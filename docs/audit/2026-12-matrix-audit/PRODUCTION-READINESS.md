# Production readiness

**Verdict: not ready for the public. Close to ready for a small supervised pilot, once the P0 list is done.**

| Area | Status | Why |
|---|---|---|
| Core flow (find, match, fill, approve) | Ready for a pilot | Every suite passes |
| Single submission and approval | Ready | Proved with real email and mock sites |
| Real submissions to employers | **Unproven** | No confirmed one was found |
| Email | Not ready | Off with the current settings; no bounces |
| AI writing | Not ready | Invented facts pass; 100 calls a day |
| AI failover | Not ready | None between keys or providers |
| Security | Not ready | Cloud browser reaches internal addresses |
| Background jobs | Nearly | Stuck runs |
| Monitoring and alerts | Not ready | Tracing exists, switched off |
| Backups | Unproven | No restore shown |
| Release process | Not ready | Uncommitted work, no CI |
| Privacy | Not ready | Open legal items |

## Gate for a supervised pilot

- [ ] The P0 list is closed.
- [ ] The test email is seen in the inbox, and its PDF opens.
- [ ] The false notice is gone, and "Sent, not confirmed" is shown.
- [ ] Each tester has read a plain privacy notice and agreed.
- [ ] Someone checks every application before it goes.

## Gate for the public

- [ ] The P1 list is closed.
- [ ] At least 30 real applications with known outcomes.
- [ ] A restore has been done from a real backup.
- [ ] An alert reached a person during a test failure.
- [ ] The live server was checked: firewall, HTTPS, cookies, encryption, IMDSv2.

The live server was not inspected in this audit.
