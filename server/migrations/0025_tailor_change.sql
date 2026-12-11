-- "Change it" on a tailored resume: the AI's checked proposal waits here
-- until the candidate keeps or discards it.
ALTER TABLE tailored_resumes ADD COLUMN proposal jsonb;
