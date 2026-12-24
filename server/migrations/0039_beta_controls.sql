-- Closed-beta controls the operator runs without a redeploy.
--
-- Invitations: POST /api/admin/invites makes a link for one email that works
-- once, until it expires. MATRIX doesn't verify email addresses, so a listed
-- email alone (SIGNUP_ALLOWED_EMAILS) lets whoever types it first take the
-- account; the link's token is the proof the invite reached its student.
-- Only the token's SHA-256 is stored. Google sign-in proves the email itself,
-- so an open invite for that email is enough there.
CREATE TABLE beta_invites (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email      text NOT NULL CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
    token_hash text NOT NULL UNIQUE CHECK (char_length(token_hash) = 64),
    note       text CHECK (note IS NULL OR char_length(note) <= 200),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    used_at    timestamptz,
    used_by    uuid REFERENCES users (id) ON DELETE SET NULL,
    revoked_at timestamptz,
    CHECK (expires_at > created_at)
);
CREATE INDEX beta_invites_email_idx ON beta_invites (email, created_at DESC);

-- Emergency stops: a row means that part of MATRIX is stopped, since when
-- and why. 'automation': no run starts, the cloud browser gets no work and
-- presses no Submit, no email is sent for a student, the extension doesn't
-- fill. 'ai': no request reaches an AI provider; every feature falls back to
-- its template or rules. Kept in the database so a restart doesn't undo them.
CREATE TABLE ops_switches (
    name     text PRIMARY KEY CHECK (name IN ('automation', 'ai')),
    off_since timestamptz NOT NULL DEFAULT now(),
    reason   text CHECK (reason IS NULL OR char_length(reason) <= 300)
);
