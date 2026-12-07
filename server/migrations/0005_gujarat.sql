-- The directory now covers digital-first companies across Gujarat, not only
-- Vadodara: the office address is the company's Gujarat office, and `city`
-- names the Gujarat city it is in.

ALTER TABLE companies RENAME COLUMN vadodara_address TO gujarat_address;
ALTER TABLE companies ADD COLUMN city text NOT NULL DEFAULT 'Vadodara';
ALTER TABLE companies ALTER COLUMN city DROP DEFAULT;
CREATE INDEX companies_city_idx ON companies (city);
