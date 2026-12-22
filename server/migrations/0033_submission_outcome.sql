-- What MATRIX knows about a submission's result, kept apart from its status:
--   confirmed    the employer's own evidence (or the candidate saw it)
--   unconfirmed  it was sent or Submit was pressed and the page answered,
--                but nothing confirms it was received
--   unknown      MATRIX can't tell whether it was sent at all: the browser
--                went quiet or the page broke after Submit, the mail server
--                didn't answer, or MATRIX restarted while sending
--   failed       it was refused, bounced, or the candidate found it wasn't sent
-- NULL while it is still being submitted. Neither unconfirmed nor unknown is
-- ever retried by MATRIX: the candidate settles both.

ALTER TABLE submissions ADD COLUMN outcome text
    CHECK (outcome IN ('confirmed', 'unconfirmed', 'unknown', 'failed'));

-- Earlier rows: the reasons below were the only record of an unknown result.
UPDATE submissions SET outcome = CASE
    WHEN status = 'submitted_verified' THEN 'confirmed'
    WHEN status IN ('failed', 'bounced') THEN 'failed'
    WHEN status = 'submitted_unverified' AND (
        failure_reason IN ('The browser went quiet after pressing Submit.', 'MATRIX restarted while sending')
        OR failure_reason LIKE 'The page didn''t load or respond as expected%'
        OR delivery_status = 'unknown'
    ) THEN 'unknown'
    WHEN status = 'submitted_unverified' THEN 'unconfirmed'
END;

-- Status and outcome can't disagree.
ALTER TABLE submissions ADD CONSTRAINT submissions_outcome_matches CHECK (
    (status = 'submitting' AND outcome IS NULL)
    OR (status = 'submitted_verified' AND outcome = 'confirmed')
    OR (status = 'submitted_unverified' AND outcome IN ('unconfirmed', 'unknown'))
    OR (status IN ('failed', 'bounced') AND outcome = 'failed')
);
