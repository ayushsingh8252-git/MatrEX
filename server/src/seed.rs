//! Startup seeding: the researched company directory (always) and the
//! clearly-labelled demo job listings (while `SEED_DEMO_JOBS` is on).
//!
//! Data comes from `seed/*.json`, generated from the frontend's researched
//! data by `node scripts/export-seed.mjs`.

use chrono::{DateTime, NaiveDate, Utc};
use serde::Deserialize;

use crate::models::Job;

const COMPANIES: &str = include_str!("../seed/companies.json");
const DEMO_JOBS: &str = include_str!("../seed/demo-jobs.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedCompany {
    id: String,
    name: String,
    initials: String,
    tint: String,
    website: String,
    career_page_url: String,
    career_page_status: String,
    #[serde(default)]
    apply_email: Option<String>,
    industry: String,
    tags: Vec<String>,
    presence: String,
    #[serde(default = "default_state")]
    state: String,
    city: String,
    gujarat_address: Option<String>,
    headquarters: String,
    founded: Option<i32>,
    description: String,
    sources: serde_json::Value,
    verified_on: NaiveDate,
    #[serde(default)]
    featured: bool,
}

fn default_state() -> String {
    "Gujarat".to_string()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedJobs {
    exported_at: DateTime<Utc>,
    jobs: Vec<Job>,
}

pub async fn run(db: &sqlx::PgPool, demo_jobs: bool) -> anyhow::Result<()> {
    let companies: Vec<SeedCompany> = serde_json::from_str(COMPANIES)?;
    let mut tx = db.begin().await?;
    for c in &companies {
        sqlx::query(
            "INSERT INTO companies (id, name, initials, tint, website, career_page_url, career_page_status, industry, tags, \
               presence, state, city, gujarat_address, headquarters, founded, description, sources, verified_on, featured, apply_email) \
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) \
             ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, initials = EXCLUDED.initials, tint = EXCLUDED.tint, \
               website = EXCLUDED.website, career_page_url = EXCLUDED.career_page_url, \
               career_page_status = EXCLUDED.career_page_status, industry = EXCLUDED.industry, tags = EXCLUDED.tags, \
               presence = EXCLUDED.presence, state = EXCLUDED.state, city = EXCLUDED.city, gujarat_address = EXCLUDED.gujarat_address, \
               headquarters = EXCLUDED.headquarters, founded = EXCLUDED.founded, description = EXCLUDED.description, \
               sources = EXCLUDED.sources, verified_on = EXCLUDED.verified_on, featured = EXCLUDED.featured, \
               apply_email = EXCLUDED.apply_email, updated_at = now()",
        )
        .bind(&c.id)
        .bind(&c.name)
        .bind(&c.initials)
        .bind(&c.tint)
        .bind(&c.website)
        .bind(&c.career_page_url)
        .bind(&c.career_page_status)
        .bind(&c.industry)
        .bind(&c.tags)
        .bind(&c.presence)
        .bind(&c.state)
        .bind(&c.city)
        .bind(&c.gujarat_address)
        .bind(&c.headquarters)
        .bind(c.founded)
        .bind(&c.description)
        .bind(&c.sources)
        .bind(c.verified_on)
        .bind(c.featured)
        .bind(&c.apply_email)
        .execute(&mut *tx)
        .await?;
    }

    let mut job_count = 0;
    if demo_jobs {
        let seed: SeedJobs = serde_json::from_str(DEMO_JOBS)?;
        // keep demo listings "fresh": shift every timestamp by the time since export
        let shift = Utc::now() - seed.exported_at;
        for j in &seed.jobs {
            anyhow::ensure!(
                j.verification == "demo",
                "seed job {} must be marked demo",
                j.id
            );
            sqlx::query(
                "INSERT INTO jobs (id, company_id, title, category, job_type, work_mode, location, experience_min, \
                   experience_max, salary_min_lpa, salary_max_lpa, skills, summary, responsibilities, source_url, \
                   posted_at, first_discovered_at, last_checked_at, status, verification) \
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) \
                 ON CONFLICT (id) DO UPDATE SET company_id = EXCLUDED.company_id, title = EXCLUDED.title, \
                   category = EXCLUDED.category, job_type = EXCLUDED.job_type, work_mode = EXCLUDED.work_mode, \
                   location = EXCLUDED.location, experience_min = EXCLUDED.experience_min, \
                   experience_max = EXCLUDED.experience_max, salary_min_lpa = EXCLUDED.salary_min_lpa, \
                   salary_max_lpa = EXCLUDED.salary_max_lpa, skills = EXCLUDED.skills, summary = EXCLUDED.summary, \
                   responsibilities = EXCLUDED.responsibilities, source_url = EXCLUDED.source_url, \
                   posted_at = EXCLUDED.posted_at, first_discovered_at = EXCLUDED.first_discovered_at, \
                   last_checked_at = EXCLUDED.last_checked_at, status = EXCLUDED.status, \
                   verification = EXCLUDED.verification, updated_at = now() \
                 WHERE jobs.verification = 'demo'",
            )
            .bind(&j.id)
            .bind(&j.company_id)
            .bind(&j.title)
            .bind(&j.category)
            .bind(&j.job_type)
            .bind(&j.work_mode)
            .bind(&j.location)
            .bind(j.experience.map_or(0.0, |e| e.min))
            .bind(j.experience.map_or(0.0, |e| e.max))
            .bind(j.salary.map(|s| s.min_lpa))
            .bind(j.salary.map(|s| s.max_lpa))
            .bind(&j.skills)
            .bind(&j.summary)
            .bind(&j.responsibilities)
            .bind(&j.source_url)
            .bind(j.posted_at + shift)
            .bind(j.first_discovered_at + shift)
            .bind(j.last_checked_at + shift)
            .bind(&j.status)
            .bind(&j.verification)
            .execute(&mut *tx)
            .await?;
            job_count += 1;
        }
    }
    tx.commit().await?;
    tracing::info!(
        "seeded {} companies, {} demo jobs",
        companies.len(),
        job_count
    );
    Ok(())
}
