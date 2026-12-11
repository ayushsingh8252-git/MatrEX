-- Phase 7: saved assistant chats. Opt-in ("Keep my chat history", off by
-- default); turning it off deletes them. Kept 90 days after the last
-- message (daily job); deletable per chat or all at once; in the export.
ALTER TABLE user_settings ADD COLUMN keep_chat_history boolean NOT NULL DEFAULT false;

CREATE TABLE assistant_chats (
    id          uuid PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    title       text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_chats_user_idx ON assistant_chats (user_id, updated_at DESC);

CREATE TABLE assistant_messages (
    id          bigserial PRIMARY KEY,
    chat_id     uuid NOT NULL REFERENCES assistant_chats (id) ON DELETE CASCADE,
    role        text NOT NULL CHECK (role IN ('user', 'assistant')),
    text        text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_messages_chat_idx ON assistant_messages (chat_id, id);
