-- What was really sent, and how we know (see src/submissions.rs).
--
-- One row per attempt to send an application: opened just before Submit is
-- pressed or the email leaves, closed with what is known afterwards. A click
-- is never proof: without evidence from the company's site or the candidate
-- it stays 'submitted_unverified'.
CREATE TABLE submissions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    application_id  uuid NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
    run_id          uuid NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
    -- as they were when it was sent (jobs and companies change later)
    job_id          text NOT NULL,
    employer        text NOT NULL,
    application_url text NOT NULL,
    ats             text NOT NULL,
    -- browser and matrix_email: MATRIX sent it; candidate_*: they did, and told us
    method          text NOT NULL CHECK (method IN ('browser', 'matrix_email', 'candidate_page', 'candidate_email')),
    -- the page or address it went to
    target          text NOT NULL DEFAULT '',
    -- {name, type, bytes, sha256} of the file that went with it
    resume          jsonb,
    -- {step, at}: the candidate's approval this rests on
    approval        jsonb NOT NULL,
    status          text NOT NULL CHECK (status IN ('submitting', 'submitted_unverified', 'submitted_verified', 'failed')),
    -- {kind, text, url, reference}: what shows it was received
    evidence        jsonb,
    failure_reason  text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX submissions_run_idx ON submissions (run_id, created_at DESC);
CREATE INDEX submissions_user_idx ON submissions (user_id, created_at DESC);
-- One application is sent once: a second attempt is possible only after the
-- first is known to have failed.
CREATE UNIQUE INDEX submissions_one_live ON submissions (application_id) WHERE status <> 'failed';

-- Why a run is with the candidate: auth_required, required, consent,
-- unconfirmed, rejected, … (see src/run_state.rs). NULL: nothing stopped it.
ALTER TABLE agent_runs ADD COLUMN stop_code text;

-- An application address the cloud browser read on the company's own pages
-- when its form needed a sign-in. Kept apart from the researched apply_email,
-- which the seed rewrites at every start.
ALTER TABLE companies ADD COLUMN found_apply_email text;
ALTER TABLE companies ADD COLUMN found_apply_email_source text;
ALTER TABLE companies ADD COLUMN found_apply_email_at timestamptz;

-- The nightly check now really fills each form (with its browser cut off
-- from the network) and judges whether it could be sent.
ALTER TABLE form_canaries ADD COLUMN status text NOT NULL DEFAULT ''
    CHECK (status IN ('', 'ready', 'user_action', 'needs_answers', 'auth_required', 'blocked', 'failed'));
ALTER TABLE form_canaries ADD COLUMN codes text[] NOT NULL DEFAULT '{}';
-- {checks, resume, submit, captchaKind, asks, emails}
ALTER TABLE form_canaries ADD COLUMN detail jsonb NOT NULL DEFAULT '{}';

-- Test emails an operator sent to check the mail server (src/mailer.rs).
-- Delivered means the operator read the code in the inbox and confirmed it;
-- the server accepting the message isn't proof.
CREATE TABLE smtp_tests (
    code         text PRIMARY KEY,
    accepted     boolean NOT NULL,
    -- the mail server's reply, or why it failed; never credentials
    reply        text NOT NULL DEFAULT '',
    sent_at      timestamptz NOT NULL DEFAULT now(),
    confirmed_at timestamptz
);
