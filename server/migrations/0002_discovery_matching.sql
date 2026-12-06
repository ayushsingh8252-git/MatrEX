-- MATRIX Phase 2b/2c: job discovery from official career sources, resume
-- skill extraction and in-app job alerts.

-- ------------------------------------------------------------------ jobs

-- Many real listings do not state an experience range.
ALTER TABLE jobs ADD COLUMN experience_stated boolean NOT NULL DEFAULT true;
-- Identity of a crawled listing at its source (ATS id or URL).
ALTER TABLE jobs ADD COLUMN external_id text;
ALTER TABLE jobs ADD COLUMN source_kind text;
-- "Apply by" date published by the source, when given.
ALTER TABLE jobs ADD COLUMN valid_through timestamptz;
-- When the listing disappeared from its source.
ALTER TABLE jobs ADD COLUMN closed_at timestamptz;
CREATE INDEX jobs_status_idx ON jobs (status, verification);

-- ------------------------------------------------------------- crawling

-- Where and how each company's openings are read. One row per company.
CREATE TABLE job_sources (
    company_id      text PRIMARY KEY REFERENCES companies (id) ON DELETE CASCADE,
    kind            text NOT NULL CHECK (kind IN ('lever', 'workable', 'workday', 'keka', 'jsonld', 'links', 'manual')),
    config          jsonb NOT NULL DEFAULT '{}',
    note            text,
    last_run_at     timestamptz,
    last_success_at timestamptz,
    last_error      text,
    last_found      integer,
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE crawl_runs (
    id             bigserial PRIMARY KEY,
    trigger        text NOT NULL,
    started_at     timestamptz NOT NULL DEFAULT now(),
    finished_at    timestamptz,
    sources_ok     integer NOT NULL DEFAULT 0,
    sources_failed integer NOT NULL DEFAULT 0,
    jobs_found     integer NOT NULL DEFAULT 0,
    jobs_new       integer NOT NULL DEFAULT 0,
    jobs_closed    integer NOT NULL DEFAULT 0,
    alerts_created integer NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------- resumes

-- Only the skills found are kept, not the resume text.
ALTER TABLE resumes ADD COLUMN parse_status text NOT NULL DEFAULT 'pending'
    CHECK (parse_status IN ('pending', 'parsed', 'unsupported', 'failed'));
ALTER TABLE resumes ADD COLUMN extracted_skills text[] NOT NULL DEFAULT '{}';

-- ------------------------------------------------------------ job alerts

-- In-app alerts. MATRIX does not send email yet.
CREATE TABLE notifications (
    id         bigserial PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind       text NOT NULL CHECK (kind IN ('job_match')),
    job_id     text REFERENCES jobs (id) ON DELETE CASCADE,
    title      text NOT NULL,
    body       text NOT NULL,
    score      integer,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at    timestamptz,
    UNIQUE (user_id, kind, job_id)
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);
