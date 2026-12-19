-- Every change of an application's state, kept: the run's status (and its
-- browser task), the submission's status, and the cloud browser's own
-- pipeline states (FORM_REACHED … VALIDATED, written by the result handler).
--
-- Run and submission rows are written by triggers, in the same transaction
-- as the change itself, so no code path (API, worker, sweeper, admin) can
-- move a state without leaving a row. Append-only: nothing updates them.

CREATE TABLE state_transitions (
    id             bigserial PRIMARY KEY,
    application_id uuid NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
    run_id         uuid REFERENCES agent_runs (id) ON DELETE CASCADE,
    user_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- run: agent_runs.status[:browser_task]; submission: submissions.status;
    -- worker: the browser's pipeline state (worker/adapters.mjs)
    subject        text NOT NULL CHECK (subject IN ('run', 'submission', 'worker')),
    prev_state     text,
    new_state      text NOT NULL,
    -- the run and its browser attempt (run_id:attempt), or the submission
    execution_id   text NOT NULL,
    reason         text,
    -- where the proof is: agent_steps/<run>/<seq>, submissions/<id>, draft.metrics.<task>
    evidence_ref   text,
    at             timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX state_transitions_app_idx ON state_transitions (application_id, id);
CREATE INDEX state_transitions_run_idx ON state_transitions (run_id, id);

CREATE FUNCTION run_state_label(status text, task text) RETURNS text
    LANGUAGE sql IMMUTABLE AS $$ SELECT status || COALESCE(':' || task, '') $$;

CREATE FUNCTION log_run_transition() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    prev text;
    next text := run_state_label(NEW.status, NEW.browser_task);
    seq integer;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        prev := run_state_label(OLD.status, OLD.browser_task);
        IF prev = next THEN
            RETURN NEW;
        END IF;
    END IF;
    SELECT max(s.seq) INTO seq FROM agent_steps s WHERE s.run_id = NEW.id;
    INSERT INTO state_transitions (application_id, run_id, user_id, subject, prev_state, new_state, execution_id, reason, evidence_ref)
    VALUES (
        NEW.application_id, NEW.id, NEW.user_id, 'run', prev, next,
        NEW.id::text || ':' || NEW.browser_attempts,
        COALESCE(NEW.stop_code, CASE WHEN TG_OP = 'INSERT' THEN 'created (' || NEW.channel || ')' END),
        CASE WHEN seq IS NOT NULL THEN 'agent_steps/' || NEW.id || '/' || seq END
    );
    RETURN NEW;
END $$;

CREATE TRIGGER agent_runs_log_transition
    AFTER INSERT OR UPDATE OF status, browser_task ON agent_runs
    FOR EACH ROW EXECUTE FUNCTION log_run_transition();

CREATE FUNCTION log_submission_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN
        RETURN NEW;
    END IF;
    INSERT INTO state_transitions (application_id, run_id, user_id, subject, prev_state, new_state, execution_id, reason, evidence_ref)
    VALUES (
        NEW.application_id, NEW.run_id, NEW.user_id, 'submission',
        CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status,
        NEW.id::text,
        COALESCE(NEW.failure_reason, NEW.method),
        'submissions/' || NEW.id
    );
    RETURN NEW;
END $$;

CREATE TRIGGER submissions_log_transition
    AFTER INSERT OR UPDATE OF status ON submissions
    FOR EACH ROW EXECUTE FUNCTION log_submission_transition();

-- Runs that already exist get their current state as a first row.
INSERT INTO state_transitions (application_id, run_id, user_id, subject, prev_state, new_state, execution_id, reason, evidence_ref, at)
SELECT application_id, id, user_id, 'run', NULL, run_state_label(status, browser_task), id::text || ':' || browser_attempts,
       'state when the log began', NULL, updated_at
  FROM agent_runs;
INSERT INTO state_transitions (application_id, run_id, user_id, subject, prev_state, new_state, execution_id, reason, evidence_ref, at)
SELECT application_id, run_id, user_id, 'submission', NULL, status, id::text, 'state when the log began', 'submissions/' || id, updated_at
  FROM submissions;
