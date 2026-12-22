-- Add explicit Indian state coverage to the company directory.
-- Existing rows remain Gujarat; new South Indian records set their state.

ALTER TABLE companies ADD COLUMN state text NOT NULL DEFAULT 'Gujarat';
ALTER TABLE companies ALTER COLUMN state DROP DEFAULT;
CREATE INDEX companies_state_idx ON companies (state);
