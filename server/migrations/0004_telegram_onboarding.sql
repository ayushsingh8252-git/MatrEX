-- Phase 2e: sign up and set up entirely inside Telegram.
--
-- Someone who messages the bot without a MATRIX account can share their
-- phone number (Telegram confirms it is theirs) and gets an account with no
-- email or password. The bot then collects a resume, experience and up to
-- five preferred locations.

ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
-- E.164 number shared through Telegram's contact button (so verified by Telegram).
ALTER TABLE users ADD COLUMN phone text UNIQUE;
ALTER TABLE users ADD COLUMN signup_source text NOT NULL DEFAULT 'web'
    CHECK (signup_source IN ('web', 'telegram'));
ALTER TABLE users ADD CONSTRAINT users_has_identity
    CHECK (email IS NOT NULL OR phone IS NOT NULL);

-- Where each chat is in the bot's conversation.
CREATE TABLE telegram_chats (
    chat_id    bigint PRIMARY KEY,
    -- welcome | phone_conflict | resume | skills_confirm | skills | experience
    -- | locations | location_text | ready
    step       text NOT NULL DEFAULT 'welcome',
    -- true while first-time setup runs (resume → experience → locations)
    onboarding boolean NOT NULL DEFAULT false,
    data       jsonb NOT NULL DEFAULT '{}',
    updated_at timestamptz NOT NULL DEFAULT now()
);
