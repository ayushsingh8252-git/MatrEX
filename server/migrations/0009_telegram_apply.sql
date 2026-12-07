-- Phase D: the apply loop in Telegram.
--
-- Runs started from a Telegram alert are followed in the chat: the bot sends
-- the agent's questions, draft and approval buttons as the run reaches them.
-- telegram_seq is the last step already sent, so a restart never repeats one.

ALTER TABLE agent_runs ADD COLUMN source text NOT NULL DEFAULT 'web'
    CHECK (source IN ('web', 'telegram'));
ALTER TABLE agent_runs ADD COLUMN telegram_seq integer NOT NULL DEFAULT 0;
CREATE INDEX agent_runs_telegram_idx ON agent_runs (updated_at)
    WHERE source = 'telegram';

-- After an application is submitted, the bot asks for news a week later
-- (at most three times) and records the answer on the timeline.
ALTER TABLE applications ADD COLUMN telegram_followups integer NOT NULL DEFAULT 0;
ALTER TABLE applications ADD COLUMN last_followup_at timestamptz;
