-- Phase F: the MATRIX browser extension fills company application forms.
--
-- The extension signs in with a connection code made in Settings (one per
-- candidate; making a new one replaces the old). Only its SHA-256 is stored.

CREATE TABLE extension_tokens (
    token_hash   bytea PRIMARY KEY,
    user_id      uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz
);
