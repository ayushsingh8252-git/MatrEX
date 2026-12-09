-- Jobs a candidate marked "not interested". The job is hidden from their
-- lists, and similar kinds of role they never asked for score lower.
CREATE TABLE hidden_jobs (
    user_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    job_id    text NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    hidden_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, job_id)
);
