-- Phase 5: memory layer.
--
-- profile_history: the profile as it was before each change, so the
-- candidate (and the assistant) can see what changed when. Written by a
-- trigger, so no code path can forget it. Kept two years (daily job) or
-- until the account is deleted; the candidate can clear it at any time.
CREATE TABLE profile_history (
    id          bigserial PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    snapshot    jsonb NOT NULL,
    changed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX profile_history_user_idx ON profile_history (user_id, changed_at DESC);

CREATE FUNCTION keep_profile_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (to_jsonb(OLD) - 'updated_at') IS DISTINCT FROM (to_jsonb(NEW) - 'updated_at') THEN
        INSERT INTO profile_history (user_id, snapshot)
        VALUES (OLD.user_id, to_jsonb(OLD) - 'user_id' - 'updated_at');
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER candidate_profiles_history
    BEFORE UPDATE ON candidate_profiles
    FOR EACH ROW EXECUTE FUNCTION keep_profile_history();
