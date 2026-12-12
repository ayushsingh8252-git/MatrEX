-- Resumes are read better now (bullets, wrapped lines, dates, project links).
-- Forget text read the old way so it is read again on next use; anything a
-- candidate corrected by hand stays.
DELETE FROM resume_documents WHERE edited_at IS NULL;
