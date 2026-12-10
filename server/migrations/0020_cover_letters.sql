-- Feature plan, phase 3: a cover letter per application, from the
-- candidate's own facts (AI middle only with consent, and checked).
CREATE TABLE cover_letters (
    application_id uuid PRIMARY KEY REFERENCES applications (id) ON DELETE CASCADE,
    user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    body           text NOT NULL,
    ai             boolean NOT NULL DEFAULT false,
    edited         boolean NOT NULL DEFAULT false,
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cover_letters_user_idx ON cover_letters (user_id);
