-- Phase H: consent, limits, audit trail, retention.

-- AI writing help sends profile facts and the job description to Anthropic's
-- Claude. Under the DPDP Act that is a purpose of its own, so it needs the
-- candidate's opt-in (off until they turn it on in Settings).
ALTER TABLE user_settings ADD COLUMN ai_drafts boolean NOT NULL DEFAULT false;

-- Screenshots from the cloud browser are deleted 30 days after the run ends.
ALTER TABLE agent_runs ADD COLUMN shots_purged_at timestamptz;
CREATE INDEX agent_runs_finished_idx ON agent_runs (finished_at)
    WHERE finished_at IS NOT NULL AND shots_purged_at IS NULL;

-- What was sent where, and the limits that count actions per day.
CREATE INDEX audit_log_user_idx ON audit_log (user_id, at DESC);
CREATE INDEX audit_log_action_idx ON audit_log (action, at DESC);
