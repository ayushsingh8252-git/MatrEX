-- Indexes for foreign keys that had none (audit MX-26), so deleting a job or
-- a user doesn't scan these tables, and for two new lookups.
CREATE INDEX IF NOT EXISTS applications_job_idx ON applications (job_id);
CREATE INDEX IF NOT EXISTS saved_jobs_job_idx ON saved_jobs (job_id);
CREATE INDEX IF NOT EXISTS notifications_job_idx ON notifications (job_id);
CREATE INDEX IF NOT EXISTS hidden_jobs_job_idx ON hidden_jobs (job_id);
CREATE INDEX IF NOT EXISTS form_canaries_job_idx ON form_canaries (job_id);
CREATE INDEX IF NOT EXISTS job_impressions_job_idx ON job_impressions (job_id);
CREATE INDEX IF NOT EXISTS user_facts_user_idx ON user_facts (user_id);
CREATE INDEX IF NOT EXISTS contact_reports_user_idx ON contact_reports (user_id);
CREATE INDEX IF NOT EXISTS contact_outreach_user_idx ON contact_outreach (user_id);
-- An application's latest submission (My applications shows it).
CREATE INDEX IF NOT EXISTS submissions_application_idx ON submissions (application_id, created_at DESC);
-- The sweeper's search for runs left "running" by a crash (routes/agent.rs).
CREATE INDEX IF NOT EXISTS agent_runs_running_idx ON agent_runs (updated_at) WHERE status = 'running';
