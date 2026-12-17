# SMTP audit

**Does SMTP work with the existing `.env`? The login works. MATRIX email does not, because it looks for different variable names.**

| Variable | In `.env` | Read by MATRIX |
|---|---|---|
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Set | No |
| `SMTP_URL` | Missing | **Yes** |
| `SMTP_FROM` | Missing | **Yes** |
| `ADMIN_TOKEN` (for the SMTP check page) | Missing | Yes |

To turn email on, add these to `.env` without removing anything:

```
SMTP_URL=smtp://<user>:<password>@<host>:<port>?tls=required
SMTP_FROM=MATRIX <the same mailbox>
```

The password contains spaces, so write each as `%20`, and the `@` in the user name as `%40`.

## Results

20 checks, in [SMTP-TEST-RESULTS.csv](SMTP-TEST-RESULTS.csv): 15 passed, 1 partial, 3 failed, 1 blocked. Real sends went only to the mailbox in `SMTP_USER`, plus one to `nobody@example.invalid`, an address that cannot exist.

| Step | Result |
|---|---|
| Connection and encryption | TLS 1.3 over STARTTLS |
| Sign-in | Accepted (235) |
| Test email with attachment, through MATRIX | Accepted (250) in 9.5 s |
| Full application: subject, body, resume, approval | Accepted (250) in 10.7 s |
| Arrival in the inbox | **Not verified.** The mailbox owner needs to look |

### To finish the check

Look in the mailbox for:
1. "MATRIX email test …"
2. "Application for Audit Test Role 1 - MATRIX Audit Test", with `Audit_Test_CV.pdf`. Open the PDF.

There may also be bounce notices for the `example.invalid` and `example.com` addresses. Those are expected.

## Findings

| Severity | Finding |
|---|---|
| High | Email is off with the current names (MX-04) |
| High | An address that cannot exist was "accepted". MATRIX never learns of the bounce (MX-10) |
| Medium | No Message-ID is set or stored, so a reply or bounce cannot be tied to an application |
| Medium | The mailbox is a personal Gmail account. Google limits daily sends, and mail from your own domain needs SPF, DKIM and DMARC |
| Low | Each send signs in twice (a check, then the send), which adds seconds |

## Safe behaviour confirmed

- The password was not found in the API log.
- A refused sign-in, an unreachable server and a lost connection are told apart (mock server). The last one is marked "may have been sent".
- Nothing is retried automatically, which prevents a double application.
