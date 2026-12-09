-- Ashby job boards (api.ashbyhq.com/posting-api) join the supported sources.
ALTER TABLE job_sources DROP CONSTRAINT job_sources_kind_check;
ALTER TABLE job_sources ADD CONSTRAINT job_sources_kind_check
    CHECK (kind IN ('lever', 'workable', 'ashby', 'workday', 'keka', 'jsonld', 'links', 'manual'));
