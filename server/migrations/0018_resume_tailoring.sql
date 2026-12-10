-- Feature plan, phase 1: a structured resume (only with consent) and
-- resumes tailored per application.

-- The resume's sections, read from the uploaded file and reviewed by the
-- candidate. Kept only while `user_settings.keep_resume_text` is on; deleted
-- with the resume, when the consent is withdrawn, and with the account.
-- Contact lines (email, phone, links) are not kept: the profile has them.
CREATE TABLE resume_documents (
    user_id    uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    sections   jsonb NOT NULL,
    parsed_at  timestamptz NOT NULL DEFAULT now(),
    edited_at  timestamptz
);

-- One tailored resume per application: the candidate's own lines, picked
-- and ordered for the job (AI rephrasing only with consent, and checked).
-- `chosen` = send this one instead of the uploaded file.
CREATE TABLE tailored_resumes (
    application_id uuid PRIMARY KEY REFERENCES applications (id) ON DELETE CASCADE,
    user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    content        jsonb NOT NULL,
    docx           bytea NOT NULL,
    ai_lines       integer NOT NULL DEFAULT 0,
    chosen         boolean NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tailored_resumes_user_idx ON tailored_resumes (user_id);
