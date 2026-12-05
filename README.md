# MATRIX — AI-Powered Job Discovery & Application Platform

> Your next job. Already in motion.

MATRIX is a company-centric job discovery platform. It maintains a directory of companies and their official career pages, surfaces fresh openings, matches them to a candidate's profile and (in later phases) assists with approval-gated applications.

**Phase 1 (this repo): frontend only.** No backend, agents, scraping, auth, emails or real applications.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
npm run preview    # serve the production build
```

## Routes

| Route | Page |
|---|---|
| `/` | Landing page |
| `/dashboard` | Candidate dashboard |
| `/jobs`, `/jobs/:id` | Job discovery (search, 8 filters, sorting) and job detail |
| `/companies`, `/companies/:id` | Vadodara company directory and company profile |
| `/applications` | Application tracker (7 statuses, timeline) |
| `/profile` | Resume upload UI and editable candidate profile |
| `/assistant` | AI assistant + agent roadmap (not live in Phase 1) |
| `/settings` | Notification preferences, demo-data reset |
| `/login` | Sign-in / sign-up UI (no auth backend yet) |

## Structure

```
src/
  types/          Domain types (Company, Job, Candidate, Application, …)
  data/           Structured mock data — companies (researched), jobs/apps/activities (demo)
  services/api.ts Data access layer — the single swap point for the future Rust REST API
  lib/            Pure business logic: matching, job filters, formatting, dates
  store/          Client state (profile, applications, saved jobs) persisted to localStorage
  hooks/          useAsync, useCatalog, useDocumentTitle
  components/
    ui/           Design-system primitives (Button, Badge, Card, Form, Modal, …)
    layout/       Marketing + app shells, sidebar, topbar
    landing/      Landing page sections
    jobs/ companies/ applications/ dashboard/ profile/
  pages/          Route components (code-split)
```

## Data integrity

- **Companies** (`src/data/companies.ts`): 20 companies with a Vadodara presence, researched on 5 Dec 2026 from each official website. A career-page URL is filled in only if it is linked from the official site *and* loaded during research; otherwise it is empty and marked **"Career page not verified"**. Each record lists its verification sources.
- **Jobs, applications, activity**: simulated and labelled **DEMO DATA** throughout the UI. They are not live vacancies, and no application has been submitted anywhere.

## Integrating the backend (Phase 2)

Replace the bodies in `src/services/api.ts` with REST calls (`VITE_API_BASE_URL`), and move store mutations in `src/store/AppState.tsx` to API calls. `lib/matching.ts` returns the same `MatchBreakdown` shape the Job Matching Agent should return.
