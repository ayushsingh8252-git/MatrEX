-- Phase C: the application agent's runs, shown live on the agent screen.
--
-- One run per "Auto apply" attempt. Its steps are what the candidate sees:
-- think (the agent explains a decision), act, observe, ask (needs an answer),
-- draft (the email or form answers), approval (waits for the candidate),
-- done and error. Nothing reaches an employer without the candidate's
-- approval; in this phase the candidate sends from their own mailbox or on
-- the company's page and confirms here.

CREATE TABLE agent_runs (
    id             uuid PRIMARY KEY,
    user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    application_id uuid NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
    -- email: the company publishes a careers email; page: its own apply page
    channel        text NOT NULL CHECK (channel IN ('email', 'page')),
    -- running → needs_input ⇄ running → awaiting_approval → handoff → done,
    -- or cancelled / failed
    status         text NOT NULL CHECK (status IN
                     ('running', 'needs_input', 'awaiting_approval', 'handoff', 'done', 'cancelled', 'failed')),
    -- The draft the candidate approves: {to, subject, body} or {applyUrl, fields}
    draft          jsonb,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    finished_at    timestamptz
);
CREATE INDEX agent_runs_user_idx ON agent_runs (user_id, created_at DESC);
CREATE INDEX agent_runs_application_idx ON agent_runs (application_id, created_at DESC);
-- At most one unfinished run per application.
CREATE UNIQUE INDEX agent_runs_one_active ON agent_runs (application_id)
    WHERE status IN ('running', 'needs_input', 'awaiting_approval', 'handoff');

CREATE TABLE agent_steps (
    run_id uuid NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
    seq    integer NOT NULL,
    kind   text NOT NULL CHECK (kind IN ('think', 'act', 'observe', 'ask', 'draft', 'approval', 'done', 'error')),
    title  text NOT NULL,
    detail text,
    data   jsonb,
    at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (run_id, seq)
);
