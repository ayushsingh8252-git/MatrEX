-- Operators can pause a beta account (a student leaves the beta, or misuses
-- it) without deleting it: no sign-in by any route (password, Google,
-- Telegram, the extension), no session, no new cloud-browser work, until it is
-- resumed. The student's data is kept; it is deleted only by the usual route.
-- Additive and nullable: instant on a live table, and old code ignores it.
ALTER TABLE users ADD COLUMN suspended_at timestamptz;
ALTER TABLE users ADD COLUMN suspended_reason text
    CHECK (suspended_reason IS NULL OR char_length(suspended_reason) <= 300);
