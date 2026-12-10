-- Feature plan, phase 4: one follow-up system (web, Telegram, email) and
-- interview dates.

-- Follow-ups for a submitted application: day 7 (seq 1) and day 14 (seq 2).
-- Active only while the application is Submitted or Under Review; an
-- Interview, Rejected or Offer status ends them without a write.
CREATE TABLE followups (
    id                uuid PRIMARY KEY,
    application_id    uuid NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
    user_id           uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    seq               integer NOT NULL CHECK (seq IN (1, 2)),
    due_at            timestamptz NOT NULL,
    status            text NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'sent', 'skipped')),
    -- the follow-up email, once the candidate sends one (to the address the
    -- application went to, and nowhere else)
    sent_to           text,
    sent_at           timestamptz,
    telegram_asked_at timestamptz,
    created_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (application_id, seq)
);
CREATE INDEX followups_due_idx ON followups (due_at) WHERE status = 'due';
CREATE INDEX followups_user_idx ON followups (user_id);

ALTER TABLE applications
    ADD COLUMN interview_at          timestamptz,
    ADD COLUMN interview_note        text,
    ADD COLUMN interview_reminded_at timestamptz;
