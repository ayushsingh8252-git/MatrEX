//! Job discovery: reads openings from each company's official career source,
//! keeps the catalog in step with it, and raises in-app job alerts.
//!
//! - New listings are inserted as `verification = 'live'`.
//! - Listings a source stops publishing are closed (`status = 'closed'`), and
//!   so are listings past their published "apply by" date.
//! - Closed listings nobody saved or applied to are purged after 60 days.
//! - A source that suddenly returns nothing while it had several open
//!   listings is treated as a failure, not as "every job closed".

pub(crate) mod fetch;
pub mod normalize;
pub(crate) mod sources;

use std::time::Duration;

use chrono::{DateTime, Utc};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::{
    matching::{self, JobFacts},
    models::ProfileRow,
    AppState,
};
use fetch::Fetcher;
use normalize as n;
use sources::{RawJob, Source};

const SOURCES: &str = include_str!("../../seed/job-sources.json");

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrawlSummary {
    pub run_id: i64,
    pub sources_ok: i32,
    pub sources_failed: i32,
    pub jobs_found: i32,
    pub jobs_new: i32,
    pub jobs_closed: i32,
    pub alerts_created: i32,
    pub errors: Vec<String>,
}

/* ------------------------------------------------------------- seeding */

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedSource {
    company_id: String,
    kind: String,
    #[serde(default)]
    config: serde_json::Value,
    note: Option<String>,
}

/// Upserts the researched source list; crawl statistics are kept.
pub async fn seed_sources(db: &sqlx::PgPool) -> anyhow::Result<()> {
    let list: Vec<SeedSource> = serde_json::from_str(SOURCES)?;
    for s in &list {
        Source::from_row(&s.kind, &s.config)?; // validate before storing
        sqlx::query(
            "INSERT INTO job_sources (company_id, kind, config, note) VALUES ($1, $2, $3, $4) \
             ON CONFLICT (company_id) DO UPDATE SET kind = EXCLUDED.kind, config = EXCLUDED.config, \
               note = EXCLUDED.note, updated_at = now()",
        )
        .bind(&s.company_id)
        .bind(&s.kind)
        .bind(&s.config)
        .bind(&s.note)
        .execute(db)
        .await?;
    }
    tracing::info!("seeded {} job sources", list.len());
    Ok(())
}

/* ----------------------------------------------------------- scheduling */

pub fn spawn_scheduler(state: AppState) {
    let cfg = state.config.clone();
    if !cfg.crawl_enabled {
        tracing::info!("job discovery disabled (CRAWL_ENABLED=false)");
        return;
    }
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(cfg.crawl_initial_delay_secs)).await;
        loop {
            match run(&state, "schedule").await {
                Ok(s) => tracing::info!(
                    "crawl {}: {} ok, {} failed, {} found, {} new, {} closed, {} alerts",
                    s.run_id,
                    s.sources_ok,
                    s.sources_failed,
                    s.jobs_found,
                    s.jobs_new,
                    s.jobs_closed,
                    s.alerts_created
                ),
                Err(e) => tracing::error!("crawl failed: {e:#}"),
            }
            tokio::time::sleep(Duration::from_secs(cfg.crawl_interval_hours * 3600)).await;
        }
    });
}

/* ------------------------------------------------------------------ run */

pub async fn run(state: &AppState, trigger: &str) -> anyhow::Result<CrawlSummary> {
    let Ok(_guard) = state.crawl_lock.try_lock() else {
        anyhow::bail!("a crawl is already running");
    };
    let db = &state.db;
    let run_id: i64 =
        sqlx::query_scalar("INSERT INTO crawl_runs (trigger) VALUES ($1) RETURNING id")
            .bind(trigger)
            .fetch_one(db)
            .await?;
    let fetcher = Fetcher::new(
        &state.config.crawler_user_agent,
        Duration::from_millis(state.config.crawl_delay_ms),
    )?;
    let mut summary = CrawlSummary {
        run_id,
        ..Default::default()
    };
    let mut new_ids: Vec<String> = Vec::new();

    let rows: Vec<(String, String, serde_json::Value)> =
        sqlx::query_as("SELECT company_id, kind, config FROM job_sources WHERE kind <> 'manual' ORDER BY company_id")
            .fetch_all(db)
            .await?;

    for (company_id, kind, config) in rows {
        let result = async {
            let source = Source::from_row(&kind, &config)?;
            let raw = source.fetch(&fetcher).await?;
            store(state, &company_id, &kind, raw).await
        }
        .await;
        match result {
            Ok(r) => {
                summary.sources_ok += 1;
                summary.jobs_found += r.found;
                summary.jobs_new += r.new_ids.len() as i32;
                summary.jobs_closed += r.closed;
                new_ids.extend(r.new_ids);
                sqlx::query(
                    "UPDATE job_sources SET last_run_at = now(), last_success_at = now(), last_error = $2, \
                       last_found = $3 WHERE company_id = $1",
                )
                .bind(&company_id)
                .bind(r.warning)
                .bind(r.found)
                .execute(db)
                .await?;
            }
            Err(e) => {
                summary.sources_failed += 1;
                let msg = format!("{e:#}");
                tracing::warn!("source {company_id} ({kind}) failed: {msg}");
                summary.errors.push(format!("{company_id}: {msg}"));
                sqlx::query("UPDATE job_sources SET last_run_at = now(), last_error = $2 WHERE company_id = $1")
                    .bind(&company_id)
                    .bind(msg.chars().take(400).collect::<String>())
                    .execute(db)
                    .await?;
            }
        }
    }

    // listings past their published "apply by" date
    summary.jobs_closed += sqlx::query(
        "UPDATE jobs SET status = 'closed', closed_at = now(), updated_at = now() \
         WHERE verification = 'live' AND status = 'open' AND valid_through < now()",
    )
    .execute(db)
    .await?
    .rows_affected() as i32;

    // closed long ago and nobody depends on it
    sqlx::query(
        "DELETE FROM jobs j WHERE j.verification = 'live' AND j.status = 'closed' \
           AND j.closed_at < now() - interval '60 days' \
           AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id) \
           AND NOT EXISTS (SELECT 1 FROM saved_jobs s WHERE s.job_id = j.id)",
    )
    .execute(db)
    .await?;

    summary.alerts_created = create_alerts(db, &new_ids).await?;

    sqlx::query(
        "UPDATE crawl_runs SET finished_at = now(), sources_ok = $2, sources_failed = $3, jobs_found = $4, \
           jobs_new = $5, jobs_closed = $6, alerts_created = $7 WHERE id = $1",
    )
    .bind(run_id)
    .bind(summary.sources_ok)
    .bind(summary.sources_failed)
    .bind(summary.jobs_found)
    .bind(summary.jobs_new)
    .bind(summary.jobs_closed)
    .bind(summary.alerts_created)
    .execute(db)
    .await?;
    Ok(summary)
}

struct Stored {
    found: i32,
    new_ids: Vec<String>,
    closed: i32,
    warning: Option<String>,
}

fn job_id(company_id: &str, external_id: &str) -> String {
    let h = hex::encode(Sha256::digest(external_id.as_bytes()));
    format!("live-{company_id}-{}", &h[..12])
}

/// Saves one source's listings and closes the ones it no longer publishes.
async fn store(
    state: &AppState,
    company_id: &str,
    kind: &str,
    raw: Vec<RawJob>,
) -> anyhow::Result<Stored> {
    let db = &state.db;
    let now = Utc::now();
    let mut seen: Vec<String> = Vec::new();
    let mut new_ids = Vec::new();

    let open_before: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM jobs WHERE company_id = $1 AND verification = 'live' AND status = 'open'",
    )
    .bind(company_id)
    .fetch_one(db)
    .await?;
    if raw.is_empty() && open_before >= 3 {
        anyhow::bail!(
            "source returned no listings but {open_before} were open; kept them until the next run"
        );
    }

    let company_name: String = sqlx::query_scalar("SELECT name FROM companies WHERE id = $1")
        .bind(company_id)
        .fetch_optional(db)
        .await?
        .unwrap_or_default();
    // Read every listing first, so text all of the company's pages share can
    // be told apart from what one role asks for.
    let mut found: Vec<(String, RawJob)> = Vec::new();
    let mut listings: Vec<n::Listing> = Vec::new();
    for r in raw {
        if r.title.is_empty() || r.valid_through.is_some_and(|v| v < now) {
            continue;
        }
        let id = job_id(company_id, &r.external_id);
        if found.iter().any(|(p, _)| *p == id) {
            continue;
        }
        let experience = r
            .experience_text
            .as_deref()
            .and_then(n::experience)
            .or_else(|| n::experience(&r.text));
        listings.push(n::Listing {
            title: r.title.clone(),
            category: n::category(&r.title, r.department.as_deref()),
            skills: n::skills_for(&r.title, &r.text, &r.skills, &company_name),
            experience,
        });
        found.push((id, r));
    }
    n::strip_shared(&mut listings);

    for ((id, r), listing) in found.into_iter().zip(listings) {
        let exp = listing.experience;
        let skills = listing.skills;
        let posted: DateTime<Utc> = r.posted_at.filter(|p| *p <= now).unwrap_or(now);
        let inserted: bool = sqlx::query_scalar(
            "INSERT INTO jobs (id, company_id, title, category, job_type, work_mode, location, experience_min, \
               experience_max, experience_stated, salary_min_lpa, salary_max_lpa, skills, summary, responsibilities, \
               source_url, posted_at, first_discovered_at, last_checked_at, status, verification, external_id, \
               source_kind, valid_through, closed_at) \
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NULL,NULL,$11,$12,$13,$14,$15,now(),now(),'open','live',$16,$17,$18,NULL) \
             ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, category = EXCLUDED.category, \
               job_type = EXCLUDED.job_type, work_mode = EXCLUDED.work_mode, location = EXCLUDED.location, \
               experience_min = EXCLUDED.experience_min, experience_max = EXCLUDED.experience_max, \
               experience_stated = EXCLUDED.experience_stated, skills = EXCLUDED.skills, summary = EXCLUDED.summary, \
               responsibilities = EXCLUDED.responsibilities, source_url = EXCLUDED.source_url, \
               posted_at = EXCLUDED.posted_at, last_checked_at = now(), status = 'open', closed_at = NULL, \
               valid_through = EXCLUDED.valid_through, updated_at = now() \
             RETURNING (xmax = 0)",
        )
        .bind(&id)
        .bind(company_id)
        .bind(&r.title)
        .bind(listing.category)
        .bind(n::job_type(r.job_type.as_deref(), &r.title))
        .bind(n::work_mode_at(r.work_mode.as_deref(), &r.places, &r.text))
        .bind(n::location_label(&r.places))
        .bind(exp.map_or(0.0, |e| e.0))
        .bind(exp.map_or(0.0, |e| e.1))
        .bind(exp.is_some())
        .bind(&skills)
        .bind(n::summary(&r.text))
        .bind(n::bullets(&r.text))
        .bind(&r.source_url)
        .bind(posted)
        .bind(&r.external_id)
        .bind(kind)
        .bind(r.valid_through)
        .fetch_one(db)
        .await?;
        if inserted {
            new_ids.push(id.clone());
        }
        seen.push(id);
    }

    let closed = sqlx::query(
        "UPDATE jobs SET status = 'closed', closed_at = now(), updated_at = now() \
         WHERE company_id = $1 AND verification = 'live' AND status = 'open' AND NOT (id = ANY($2))",
    )
    .bind(company_id)
    .bind(&seen)
    .execute(db)
    .await?
    .rows_affected() as i32;

    Ok(Stored {
        found: seen.len() as i32,
        new_ids,
        closed,
        warning: None,
    })
}

/* ---------------------------------------------------------------- alerts */

type AlertJobRow = (
    String,
    String,
    String,
    String,
    String,
    Vec<String>,
    f64,
    f64,
    bool,
    String,
    Option<f64>,
    Option<f64>,
);

/// In-app alerts for new listings that meet each candidate's threshold.
/// Only candidates with job alerts on and at least one skill are scored.
pub async fn create_alerts(db: &sqlx::PgPool, job_ids: &[String]) -> anyhow::Result<i32> {
    if job_ids.is_empty() {
        return Ok(0);
    }
    let jobs: Vec<AlertJobRow> = sqlx::query_as(
        "SELECT j.id, j.title, j.location, j.work_mode, c.name, j.skills, j.experience_min, j.experience_max, \
           j.experience_stated, j.company_id, j.salary_min_lpa, j.salary_max_lpa FROM jobs j JOIN companies c ON c.id = j.company_id \
         WHERE j.id = ANY($1) AND j.status = 'open'",
    )
    .bind(job_ids)
    .fetch_all(db)
    .await?;
    let users: Vec<(ProfileRow, i32)> = sqlx::query_as::<_, ProfileRowWithMin>(
        "SELECT p.user_id, p.full_name, p.contact_email, p.phone, p.headline, p.current_location, \
           p.preferred_locations, p.total_experience_years, p.role_title, p.current_company, p.expected_salary_lpa, \
           p.skills, p.preferred_roles, p.education, s.min_match_for_alerts \
         FROM candidate_profiles p JOIN user_settings s ON s.user_id = p.user_id \
         LEFT JOIN resumes r ON r.user_id = p.user_id \
         WHERE s.email_alerts AND (cardinality(p.skills) > 0 OR cardinality(r.extracted_skills) > 0)",
    )
    .fetch_all(db)
    .await?
    .into_iter()
    .map(|r| (r.profile, r.min_match_for_alerts))
    .collect();

    let mut created = 0;
    for (profile, min) in &users {
        // Profile, resume skills, and the jobs they saved, applied to or hid.
        let facts = matching::load_facts(db, profile).await?;
        for (id, title, location, work_mode, company, skills, emin, emax, stated, company_id, smin, smax) in &jobs {
            let m = matching::score(
                &facts,
                &JobFacts {
                    title,
                    location,
                    work_mode,
                    skills,
                    experience: stated.then_some((*emin, *emax)),
                    salary: smax.map(|max| (smin.unwrap_or(max), max)),
                    company_id,
                },
            );
            if m.score < *min {
                continue;
            }
            let body = if m.matched_skills.is_empty() {
                format!("{company} · {location}")
            } else {
                format!(
                    "{company} · {location} · matches {}",
                    m.matched_skills.join(", ")
                )
            };
            created += sqlx::query(
                "INSERT INTO notifications (user_id, kind, job_id, title, body, score) \
                 VALUES ($1, 'job_match', $2, $3, $4, $5) ON CONFLICT DO NOTHING",
            )
            .bind(profile.user_id)
            .bind(id)
            .bind(format!("{}% match: {title}", m.score))
            .bind(body)
            .bind(m.score)
            .execute(db)
            .await?
            .rows_affected() as i32;
        }
    }
    Ok(created)
}

struct ProfileRowWithMin {
    profile: ProfileRow,
    min_match_for_alerts: i32,
}

impl<'r> sqlx::FromRow<'r, sqlx::postgres::PgRow> for ProfileRowWithMin {
    fn from_row(row: &'r sqlx::postgres::PgRow) -> Result<Self, sqlx::Error> {
        use sqlx::Row;
        Ok(Self {
            profile: ProfileRow::from_row(row)?,
            min_match_for_alerts: row.try_get("min_match_for_alerts")?,
        })
    }
}
