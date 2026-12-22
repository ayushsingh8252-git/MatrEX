-- Apply Anywhere: a candidate pastes the link of a job from any public
-- career page, and MATRIX reads it into an ordinary job, so the existing
-- application engine (agent runs, approval, cloud browser, submissions)
-- works on it unchanged.
--
-- Such a job belongs to the candidate who pasted it (owner_id): it never
-- appears in the shared catalog, matches, alerts or market statistics, and
-- the crawler never closes or deletes it (it touches 'live' jobs only).
-- Text the candidate typed for one job can't reach another candidate.

ALTER TABLE jobs DROP CONSTRAINT jobs_verification_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_verification_check CHECK (verification IN ('demo', 'live', 'external'));
ALTER TABLE jobs ADD COLUMN owner_id uuid REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE jobs ADD CONSTRAINT jobs_external_owned CHECK ((verification = 'external') = (owner_id IS NOT NULL));
CREATE INDEX jobs_owner_idx ON jobs (owner_id) WHERE owner_id IS NOT NULL;

-- An employer MATRIX didn't know, named on a pasted job. Kept out of the
-- company directory and the contact discovery.
ALTER TABLE companies ADD COLUMN owner_id uuid REFERENCES users (id) ON DELETE CASCADE;
CREATE INDEX companies_owner_idx ON companies (owner_id) WHERE owner_id IS NOT NULL;

-- One row per link a candidate pasted: what was read from it, and how.
CREATE TABLE job_intakes (
    id             uuid PRIMARY KEY,
    user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- as pasted (trimmed), and the form duplicates are found by
    url            text NOT NULL,
    normalized_url text NOT NULL,
    -- the job board the link is on: Greenhouse, Lever, …, Company site
    ats            text NOT NULL,
    -- extracting: being read; ready: a job exists; needs_details: the page
    -- didn't say enough, the candidate fills in the rest; failed: see error
    status         text NOT NULL CHECK (status IN ('extracting', 'ready', 'needs_details', 'failed')),
    -- how it was read: greenhouse_api, lever_api, ashby_api, workable_api,
    -- smartrecruiters_api, workday_api, jsonld, page, catalog, candidate
    method         text,
    -- high: the board's own structured data; medium: schema.org data on the
    -- page; low: guessed from the page's headings; candidate: typed by them
    confidence     text CHECK (confidence IN ('high', 'medium', 'low', 'candidate')),
    -- what the page didn't state (title, company, description, …)
    missing        text[] NOT NULL DEFAULT '{}',
    -- best guesses shown in the details form: {title, company, location}
    guess          jsonb NOT NULL DEFAULT '{}',
    job_id         text REFERENCES jobs (id) ON DELETE SET NULL,
    error          text,
    -- invalid_url, unsafe_url, unreachable, http_error, not_html, too_large,
    -- robots, timeout, not_a_job, interrupted
    error_code     text,
    attempts       integer NOT NULL DEFAULT 1,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, normalized_url)
);
CREATE INDEX job_intakes_user_idx ON job_intakes (user_id, updated_at DESC);
CREATE INDEX job_intakes_job_idx ON job_intakes (job_id);
