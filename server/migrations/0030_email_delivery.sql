-- What is known about an emailed application after the mail server took it
-- (audit MX-10). SMTP acceptance is not delivery, and delivery to the
-- employer's mail server is not the employer confirming it: the submission
-- stays submitted_unverified unless it bounces or someone confirms it.
ALTER TABLE submissions ADD COLUMN message_id text;
-- smtp_accepted: our mail server took it; delivered: the provider reports the
-- recipient's server took it; bounced: it was returned; unknown: the
-- connection broke while sending.
ALTER TABLE submissions ADD COLUMN delivery_status text
    CHECK (delivery_status IN ('smtp_accepted', 'delivered', 'bounced', 'unknown'));
-- {event, reason, provider} from the last delivery event; never message content
ALTER TABLE submissions ADD COLUMN delivery_detail jsonb;
ALTER TABLE submissions ADD COLUMN delivery_at timestamptz;
CREATE UNIQUE INDEX submissions_message_id ON submissions (message_id) WHERE message_id IS NOT NULL;

-- A bounced email is its own outcome, and like a failure it may be sent again.
ALTER TABLE submissions DROP CONSTRAINT submissions_status_check;
ALTER TABLE submissions ADD CONSTRAINT submissions_status_check
    CHECK (status IN ('submitting', 'submitted_unverified', 'submitted_verified', 'failed', 'bounced'));
DROP INDEX submissions_one_live;
CREATE UNIQUE INDEX submissions_one_live ON submissions (application_id) WHERE status NOT IN ('failed', 'bounced');
