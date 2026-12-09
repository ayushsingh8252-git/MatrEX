-- Nightly checks of real apply forms, one per applicant-tracking system (and
-- per company site). The cloud browser opens the form and works out what it
-- would fill, without typing or submitting anything. A form that stops
-- opening, or loses fields the filler used to fill, raises an alert so the
-- filler is fixed before candidates run into it.
CREATE TABLE form_canaries (
    id            bigserial PRIMARY KEY,
    -- the ATS name, or the host for a company's own site
    target        text NOT NULL,
    ats           text NOT NULL,
    job_id        text REFERENCES jobs (id) ON DELETE SET NULL,
    url           text NOT NULL,
    checked_at    timestamptz NOT NULL DEFAULT now(),
    -- the application form was found
    opened        boolean NOT NULL,
    fields        integer NOT NULL DEFAULT 0,
    filled        integer NOT NULL DEFAULT 0,
    required_left text[] NOT NULL DEFAULT '{}',
    captcha       boolean NOT NULL DEFAULT false,
    -- why the form didn't open
    problem       text,
    -- set when this check is worse than the last one for the target
    alert         text
);
CREATE INDEX form_canaries_target_idx ON form_canaries (target, checked_at DESC);
