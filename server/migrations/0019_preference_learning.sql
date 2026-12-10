-- Feature plan, phase 2: learning from what candidates do (with consent).

-- Why a job was hidden (optional): the strongest signal, given on purpose.
ALTER TABLE hidden_jobs ADD COLUMN reason text
    CHECK (reason IN ('role', 'location', 'salary', 'company', 'seniority', 'other'));

-- Which jobs a candidate was shown, one row per job per day, written only
-- while learning is on. A job shown on three days and never opened, saved
-- or applied to counts as skipped. Deleted after 90 days.
CREATE TABLE job_impressions (
    user_id  uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    job_id   text NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    day      date NOT NULL DEFAULT current_date,
    surface  text NOT NULL,
    shown    integer NOT NULL DEFAULT 1,
    opened   boolean NOT NULL DEFAULT false,
    PRIMARY KEY (user_id, job_id, day)
);
CREATE INDEX job_impressions_day_idx ON job_impressions (day);
