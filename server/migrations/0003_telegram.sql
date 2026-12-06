-- Phase 2d: job alerts on Telegram.
--
-- A candidate links a Telegram chat from Settings: MATRIX issues a one-time
-- code, the candidate opens t.me/<bot>?start=<code> and taps Start, and the
-- bot stores the chat. Alerts are the existing job_match notifications,
-- delivered a second time to the linked chat.

CREATE TABLE telegram_links (
    user_id        uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    chat_id        bigint NOT NULL UNIQUE,
    username       text,
    alerts_enabled boolean NOT NULL DEFAULT true,
    -- Only alerts created after this are sent, so linking (or turning alerts
    -- back on) never replays a backlog.
    alerts_since   timestamptz NOT NULL DEFAULT now(),
    linked_at      timestamptz NOT NULL DEFAULT now(),
    -- Set when the candidate blocks the bot; cleared when they press Start again.
    blocked_at     timestamptz
);

-- One-time link codes; only the SHA-256 of the code is stored.
CREATE TABLE telegram_link_codes (
    code_hash  bytea PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX telegram_link_codes_user_idx ON telegram_link_codes (user_id);

-- The last Telegram update handled, so a restart does not handle one twice.
CREATE TABLE telegram_state (
    id            boolean PRIMARY KEY DEFAULT true CHECK (id),
    update_offset bigint NOT NULL DEFAULT 0
);
INSERT INTO telegram_state (id) VALUES (true);

ALTER TABLE notifications ADD COLUMN telegram_sent_at timestamptz;
ALTER TABLE notifications ADD COLUMN telegram_attempts integer NOT NULL DEFAULT 0;
CREATE INDEX notifications_telegram_pending_idx ON notifications (created_at)
    WHERE telegram_sent_at IS NULL;
