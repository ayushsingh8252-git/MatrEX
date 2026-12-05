-- MATRIX Phase 2a schema: accounts, sessions, candidate data, directory, jobs.

CREATE EXTENSION IF NOT EXISTS citext;

-- ----------------------------------------------------------------- accounts

CREATE TABLE users (
    id            uuid PRIMARY KEY,
    email         citext NOT NULL UNIQUE,
    password_hash text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Opaque session tokens; only the SHA-256 of the token is stored.
CREATE TABLE sessions (
    token_hash bytea PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    user_agent text
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE candidate_profiles (
    user_id                uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    full_name              text NOT NULL DEFAULT '',
    contact_email          text NOT NULL DEFAULT '',
    phone                  text NOT NULL DEFAULT '',
    headline               text,
    current_location       text NOT NULL DEFAULT '',
    preferred_locations    text[] NOT NULL DEFAULT '{}',
    total_experience_years double precision NOT NULL DEFAULT 0,
    role_title             text NOT NULL DEFAULT '',
    current_company        text,
    expected_salary_lpa    double precision,
    skills                 text[] NOT NULL DEFAULT '{}',
    preferred_roles        text[] NOT NULL DEFAULT '{}',
    education              jsonb NOT NULL DEFAULT '[]',
    updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_settings (
    user_id              uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    email_alerts         boolean NOT NULL DEFAULT true,
    weekly_digest        boolean NOT NULL DEFAULT true,
    min_match_for_alerts integer NOT NULL DEFAULT 70 CHECK (min_match_for_alerts BETWEEN 0 AND 100),
    updated_at           timestamptz NOT NULL DEFAULT now()
);

-- One current resume per user; the file lives in UPLOAD_DIR under storage_key.
CREATE TABLE resumes (
    id            uuid PRIMARY KEY,
    user_id       uuid NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    original_name text NOT NULL,
    content_type  text NOT NULL,
    size_bytes    bigint NOT NULL,
    sha256        text NOT NULL,
    storage_key   text NOT NULL,
    uploaded_at   timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------- directory & jobs

CREATE TABLE companies (
    id                 text PRIMARY KEY,
    name               text NOT NULL,
    initials           text NOT NULL,
    tint               text NOT NULL,
    website            text NOT NULL,
    career_page_url    text NOT NULL DEFAULT '',
    career_page_status text NOT NULL CHECK (career_page_status IN ('verified', 'not_verified')),
    industry           text NOT NULL,
    tags               text[] NOT NULL DEFAULT '{}',
    presence           text NOT NULL,
    vadodara_address   text,
    headquarters       text NOT NULL,
    founded            integer,
    description        text NOT NULL,
    sources            jsonb NOT NULL DEFAULT '[]',
    verified_on        date NOT NULL,
    featured           boolean NOT NULL DEFAULT false,
    updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE jobs (
    id                  text PRIMARY KEY,
    company_id          text NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
    title               text NOT NULL,
    category            text NOT NULL,
    job_type            text NOT NULL,
    work_mode           text NOT NULL,
    location            text NOT NULL,
    experience_min      double precision NOT NULL,
    experience_max      double precision NOT NULL,
    salary_min_lpa      double precision,
    salary_max_lpa      double precision,
    skills              text[] NOT NULL DEFAULT '{}',
    summary             text NOT NULL,
    responsibilities    text[] NOT NULL DEFAULT '{}',
    source_url          text NOT NULL,
    posted_at           timestamptz NOT NULL,
    first_discovered_at timestamptz NOT NULL,
    last_checked_at     timestamptz NOT NULL,
    status              text NOT NULL CHECK (status IN ('open', 'closed')),
    verification        text NOT NULL CHECK (verification IN ('demo', 'live')),
    updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_company_idx ON jobs (company_id);
CREATE INDEX jobs_posted_idx ON jobs (posted_at DESC);

-- ------------------------------------------------------ candidate activity

CREATE TABLE applications (
    id         uuid PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    job_id     text NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    status     text NOT NULL CHECK (status IN ('Prepared', 'Awaiting Approval', 'Submitted', 'Under Review', 'Interview', 'Rejected', 'Offer')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    applied_at timestamptz,
    UNIQUE (user_id, job_id)
);

CREATE TABLE application_events (
    id             bigserial PRIMARY KEY,
    application_id uuid NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
    status         text NOT NULL,
    note           text NOT NULL,
    at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX application_events_app_idx ON application_events (application_id, at);

CREATE TABLE saved_jobs (
    user_id  uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    job_id   text NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    saved_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, job_id)
);

-- Security-relevant events (sign-up, sign-in, account deletion, …).
CREATE TABLE audit_log (
    id      bigserial PRIMARY KEY,
    user_id uuid REFERENCES users (id) ON DELETE SET NULL,
    action  text NOT NULL,
    detail  jsonb NOT NULL DEFAULT '{}',
    at      timestamptz NOT NULL DEFAULT now()
);
