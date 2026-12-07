-- Phase 1 of the application agent: reusable answers to the questions that
-- application forms ask (notice period, current CTC, work authorisation, ...).
--
-- Standard questions use fixed keys (see routes/answers.rs); the candidate's
-- own extra questions use keys of the form c_<hash of the question>.
-- The candidate writes every answer; nothing here is generated or guessed.

CREATE TABLE answer_bank (
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key        text NOT NULL,
    question   text NOT NULL,
    answer     text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
);
