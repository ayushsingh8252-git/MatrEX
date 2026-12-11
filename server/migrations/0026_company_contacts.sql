-- Company contacts: only what a company publishes on its own website
-- (HR/careers/general emails, phone numbers, its LinkedIn page, and
-- founders' or HR people's LinkedIn/email where the site lists them with
-- their role). Every row keeps the page it came from, the words around it,
-- and when it was last seen there. Nothing is guessed.
CREATE TABLE company_contacts (
    id                uuid PRIMARY KEY,
    company_id        text NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
    kind              text NOT NULL CHECK (kind IN ('email', 'phone', 'linkedin')),
    value             text NOT NULL,
    role              text NOT NULL CHECK (role IN ('hr', 'general', 'founder', 'leadership')),
    person_name       text,
    person_title      text,
    source_url        text NOT NULL,
    evidence          text NOT NULL,
    -- email: the domain accepts mail (MX record); null = not checked (phones, links)
    domain_ok         boolean,
    status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'gone', 'hidden')),
    -- runs in a row where the source no longer showed it; 2 = gone
    misses            integer NOT NULL DEFAULT 0,
    first_seen_at     timestamptz NOT NULL DEFAULT now(),
    last_verified_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (company_id, kind, value)
);
CREATE INDEX company_contacts_company_idx ON company_contacts (company_id) WHERE status = 'active';

ALTER TABLE companies ADD COLUMN contacts_checked_at timestamptz;

-- Anyone can ask for their contact to be removed; it is never shown or stored again.
CREATE TABLE contact_suppressions (
    value       text PRIMARY KEY,
    reason      text,
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- Candidates' reports ("bounced", "wrong person"): two from different
-- candidates, or one bounce, hide the contact until it is seen again.
CREATE TABLE contact_reports (
    contact_id  uuid NOT NULL REFERENCES company_contacts (id) ON DELETE CASCADE,
    user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    reason      text NOT NULL CHECK (reason IN ('bounced', 'wrong', 'not_hr', 'other')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (contact_id, user_id)
);

-- What a candidate marked as contacted (so they don't contact twice; daily limit).
CREATE TABLE contact_outreach (
    contact_id  uuid NOT NULL REFERENCES company_contacts (id) ON DELETE CASCADE,
    user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (contact_id, user_id)
);

CREATE TABLE contact_runs (
    id          bigserial PRIMARY KEY,
    started_at  timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    companies   integer NOT NULL DEFAULT 0,
    pages       integer NOT NULL DEFAULT 0,
    found       integer NOT NULL DEFAULT 0,
    new         integer NOT NULL DEFAULT 0,
    gone        integer NOT NULL DEFAULT 0,
    errors      integer NOT NULL DEFAULT 0
);
