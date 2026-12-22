-- Beta feedback: what a candidate tells the operator from inside the app
-- (a problem, an idea, a question). Deleted with the account; included in
-- the candidate's data export.

CREATE TABLE feedback (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind       text NOT NULL CHECK (kind IN ('problem', 'idea', 'question', 'other')),
    message    text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 4000),
    -- the app page it was sent from (a path, never a full address)
    page       text CHECK (page IS NULL OR char_length(page) <= 200),
    -- the application run it is about, if any (kept even if the run goes)
    run_id     uuid REFERENCES agent_runs (id) ON DELETE SET NULL,
    status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'seen', 'resolved')),
    -- the operator's reply, shown to the candidate
    reply      text CHECK (reply IS NULL OR char_length(reply) <= 4000),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX feedback_user_idx ON feedback (user_id, created_at DESC);
CREATE INDEX feedback_open_idx ON feedback (created_at) WHERE status <> 'resolved';
