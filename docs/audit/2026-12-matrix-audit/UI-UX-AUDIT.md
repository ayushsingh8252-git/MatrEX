# UI and UX audit

17 screens, each opened on desktop and mobile with Playwright. Screenshots of three are in `evidence/results/`. Some states were created directly in the database to show the screen.

## Works well

- No sideways scrolling on any screen, desktop or mobile.
- Every button has a name and every image has alternative text.
- The application page says plainly what is proven: "Not confirmed by the company yet".
- The approval step shows the filled form and what AI wrote.

## Problems

| Priority | Problem | Where | Fix |
|---|---|---|---|
| High | A notice says MATRIX "has **not submitted any application** to any employer" and that automated submission isn't live. Both are now untrue for anyone who used it | My applications, `src/pages/Applications.tsx:98` | Remove it, or show it only when nothing was sent |
| High | Confirmed and unconfirmed applications both read "Submitted" | My applications | Add "Sent, not confirmed" |
| Medium | Failed, submitting and unconfirmed runs can read "Awaiting approval" | My applications | Show the run's own state |
| Medium | Leaving gender, address or native place empty lowers ready jobs from 66.3% to 40.0%, and nothing explains it | Profile, saved answers | Show which answers would unlock how many jobs |
| Low | One input has no label | Profile | Add one |
| Low | Some "not found" requests are logged in the browser console. The cause was not traced | Application screens | Trace them |

## Not tested

- Screen readers, colour contrast, keyboard-only use.
- Real phones. Mobile means a small browser window here.
- Real candidates. No usability session was held.
