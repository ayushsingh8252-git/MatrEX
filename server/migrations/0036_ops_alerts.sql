-- Operations alerts (server/src/alerts.rs): one row per problem, so an alert
-- is sent once when it starts, repeated while it lasts, and closed with a
-- "resolved" message, across API restarts. It holds no candidate data:
-- keys name a check or a run id, messages are written by MATRIX.

CREATE TABLE ops_alerts (
    key          text PRIMARY KEY,
    severity     text NOT NULL CHECK (severity IN ('critical', 'warning')),
    message      text NOT NULL,
    first_at     timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    last_sent_at timestamptz,
    sends        integer NOT NULL DEFAULT 0,
    resolved_at  timestamptz
);

CREATE INDEX ops_alerts_open_idx ON ops_alerts (resolved_at) WHERE resolved_at IS NULL;
