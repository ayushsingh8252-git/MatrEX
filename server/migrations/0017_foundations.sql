-- Feature plan, phase 0: memory, consent for it, and "new" badges.

-- Two more consents, both off until the candidate turns them on:
-- learning from what they do (saved, hidden, ignored jobs) and keeping their
-- resume's text (needed for tailoring; today only skill names are kept).
ALTER TABLE user_settings
    ADD COLUMN learn_from_activity boolean NOT NULL DEFAULT false,
    ADD COLUMN keep_resume_text    boolean NOT NULL DEFAULT false;

-- What MATRIX remembers about a candidate. A new value for the same
-- (kind, key) closes the old row (valid_to), so history is kept until the
-- candidate deletes it.
--   kind:   stated (they told us), learned (from activity), goal
--   source: profile, hide_reason, behaviour, chat, agent
CREATE TABLE user_facts (
    id          uuid PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind        text NOT NULL CHECK (kind IN ('stated', 'learned', 'goal')),
    key         text NOT NULL,
    value       jsonb NOT NULL,
    source      text NOT NULL,
    confidence  real NOT NULL DEFAULT 1 CHECK (confidence BETWEEN 0 AND 1),
    valid_from  timestamptz NOT NULL DEFAULT now(),
    valid_to    timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_facts_current_idx ON user_facts (user_id, kind) WHERE valid_to IS NULL;
CREATE UNIQUE INDEX user_facts_one_current ON user_facts (user_id, kind, key) WHERE valid_to IS NULL;

-- Which new features the candidate has seen, so their "New" badge goes away.
CREATE TABLE feature_seen (
    user_id  uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    feature  text NOT NULL,
    seen_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, feature)
);
