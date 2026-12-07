-- Sign in with Google.
--
-- google_sub is Google's stable account id ("sub" in its user info). An
-- account found by it signs straight in; one found by a Google-verified
-- email is linked to it on first use.

ALTER TABLE users ADD COLUMN google_sub text UNIQUE;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_signup_source_check;
ALTER TABLE users ADD CONSTRAINT users_signup_source_check
    CHECK (signup_source IN ('web', 'telegram', 'google'));
