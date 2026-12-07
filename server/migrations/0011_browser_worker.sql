-- Phase G: a cloud browser fills the company's form, and submits it only
-- after the candidate approves a screenshot of the filled form.
--
-- awaiting_approval → browser (task fill) → awaiting_submit → browser (task
-- submit → submitting) → done; anything the browser can't finish goes to
-- handoff, where the candidate finishes it themselves.
--
-- browser_task 'submitting' is set just before the Submit button is pressed
-- and is never claimed again, so a form is submitted at most once.

ALTER TABLE agent_runs DROP CONSTRAINT agent_runs_status_check;
ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_status_check CHECK (status IN
    ('running', 'needs_input', 'awaiting_approval', 'browser', 'awaiting_submit',
     'handoff', 'done', 'cancelled', 'failed'));
ALTER TABLE agent_runs ADD COLUMN browser_task text
    CHECK (browser_task IN ('fill', 'submit', 'submitting'));
ALTER TABLE agent_runs ADD COLUMN browser_claimed_at timestamptz;
ALTER TABLE agent_runs ADD COLUMN browser_attempts integer NOT NULL DEFAULT 0;

DROP INDEX agent_runs_one_active;
CREATE UNIQUE INDEX agent_runs_one_active ON agent_runs (application_id)
    WHERE status IN ('running', 'needs_input', 'awaiting_approval', 'browser', 'awaiting_submit', 'handoff');
CREATE INDEX agent_runs_browser_idx ON agent_runs (updated_at) WHERE status = 'browser';
