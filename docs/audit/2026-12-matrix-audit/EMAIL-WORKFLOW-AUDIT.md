# Email workflow audit

30.5% of open jobs (58 of 190) are applied for by email, so this path matters as much as forms. SMTP itself is covered in [SMTP-AUDIT.md](SMTP-AUDIT.md).

## The steps

| Step | What MATRIX does | Verified |
|---|---|---|
| 1. Find the address | Only an address published on the company's site | Code and tests; accuracy on live sites not measured |
| 2. Prepare | Subject, AI opening or fixed template, saved answers, resume | Real run (template); real AI in a separate run |
| 3. Approve | The candidate sees and can edit the email | Real run; sending first returned 409 |
| 4. Send | Once, with Reply-To and Cc to the candidate | Real run |
| 5. Record | Time, text, resume hash, server reply | Real run |
| 6. Confirm | Waits for the candidate | Real run |

## Keep these states apart

| State | Tracked today? | Comment |
|---|---|---|
| Prepared | Yes | – |
| Approved | Yes | Stored with approver and time |
| SMTP accepted | Yes | Stored as "submitted, unverified", shown in the list as "Submitted" |
| Delivery status available | **No** | Needs a delivery service with webhooks, or reading bounces |
| Employer acknowledged | Only if the candidate says so | Replies go to the candidate |

**A 250 reply is not delivery.** `nobody@example.invalid` got the same 250 as a real mailbox.

## Content risks

The email opening is the weakest check in the product:

- It accepted all 5 planted faults: a phishing link, a plain link, invented years, an invented employer and degree, and a cut-off sentence.
- A hostile job description got its own link into a draft from the real model. That draft was refused only because other words in it tripped the skill check.

The candidate still reads the email before it goes. That is the last safeguard, and it should not be the only one (MX-03).

## Recommended order

1. Correct the variable names.
2. Refuse links, and check numbers, employers and degrees in the opening.
3. Show "Sent, not confirmed" until something confirms it.
4. Set and store a Message-ID.
5. Move to a sending service with your own domain and bounce webhooks before opening to the public.
