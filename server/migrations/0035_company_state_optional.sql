-- 0034 made companies.state required with no default. Directory companies
-- always have one (the seed sets it), but other companies don't: the employer
-- of a job a candidate pastes into Apply Anywhere can be anywhere, and every
-- insert that didn't name a state failed (a 500 on "Read this job").
-- NULL means "not known", never a guess.

ALTER TABLE companies ALTER COLUMN state DROP NOT NULL;
