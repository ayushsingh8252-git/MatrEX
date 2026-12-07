-- Apply by email: the careers/HR address a company publishes on its own
-- careers page (seeded from src/data/companies.ts). NULL when none is known.

ALTER TABLE companies ADD COLUMN apply_email text;
