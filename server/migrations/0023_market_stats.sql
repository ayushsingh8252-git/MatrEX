-- Phase 6: insights. Computed daily from open and recently closed listings,
-- per (role kind, city); city '' = all of the listings. Figures are stored
-- only with at least 5 listings behind them (the rest are NULL), and every
-- figure carries its sample size. No personal data.
CREATE TABLE market_stats (
    role_kind    text NOT NULL,
    city         text NOT NULL,
    jobs         integer NOT NULL,
    new_30d      integer NOT NULL,
    salary_n     integer NOT NULL,
    salary_p25   double precision,
    salary_p50   double precision,
    salary_p75   double precision,
    top_skills   jsonb NOT NULL DEFAULT '[]',
    computed_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (role_kind, city)
);
