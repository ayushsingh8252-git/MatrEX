//! Job discovery status, server-side match scores and in-app job alerts.

use std::collections::HashMap;

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    crawler::{self, CrawlSummary},
    error::{ApiResult, AppError},
    matching::{self, JobFacts, MatchBreakdown},
    models::ProfileRow,
    AppState,
};

/* --------------------------------------------------------------- sources */

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct SourceStatus {
    company_id: String,
    kind: String,
    /// Openings are read automatically (false = check the career page yourself).
    automated: bool,
    note: Option<String>,
    last_run_at: Option<DateTime<Utc>>,
    last_success_at: Option<DateTime<Utc>>,
    last_error: Option<String>,
    open_jobs: i64,
}

/// How each company's openings are discovered and when they were last checked.
pub async fn sources(State(state): State<AppState>) -> ApiResult<Json<Vec<SourceStatus>>> {
    let rows = sqlx::query_as::<_, SourceStatus>(
        "SELECT s.company_id, s.kind, s.kind <> 'manual' AS automated, s.note, s.last_run_at, s.last_success_at, \
           s.last_error, (SELECT count(*) FROM jobs j WHERE j.company_id = s.company_id AND j.status = 'open' \
             AND j.verification = 'live') AS open_jobs \
         FROM job_sources s ORDER BY s.company_id",
    )
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

/// Runs discovery now. Enabled only when `ADMIN_TOKEN` is configured.
pub async fn run_crawl(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<CrawlSummary>> {
    let Some(expected) = state.config.admin_token.as_deref() else {
        return Err(AppError::NotFound("Not found".into()));
    };
    let given = headers
        .get("x-admin-token")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    // constant-time comparison
    let ok = given.len() == expected.len()
        && given
            .bytes()
            .zip(expected.bytes())
            .fold(0u8, |acc, (a, b)| acc | (a ^ b))
            == 0;
    if !ok {
        return Err(AppError::Unauthorized);
    }
    crawler::run(&state, "manual")
        .await
        .map(Json)
        .map_err(|e| AppError::Conflict(format!("{e:#}")))
}

/* --------------------------------------------------------------- matches */

type MatchJobRow = (String, String, String, String, Vec<String>, f64, f64, bool, Option<f64>, Option<f64>, String);

/// Match score for every open job, for the signed-in candidate.
pub async fn matches(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<HashMap<String, MatchBreakdown>>> {
    Ok(Json(score_jobs(&state.db, user.id, true, None).await?.into_iter().collect()))
}

/// Scores every open job in the catalog for one candidate. Shared with the
/// Telegram bot; jobs other candidates pasted are never among them.
pub async fn score_open_jobs(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<Vec<(String, MatchBreakdown)>> {
    score_jobs(db, user_id, false, None).await
}

/// The match for one job the candidate can see (open or closed).
pub async fn score_job(db: &sqlx::PgPool, user_id: Uuid, job_id: &str) -> ApiResult<Option<MatchBreakdown>> {
    let profile: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM candidate_profiles WHERE user_id = $1)").bind(user_id).fetch_one(db).await?;
    if !profile {
        return Ok(None);
    }
    Ok(score_jobs(db, user_id, true, Some(job_id)).await?.pop().map(|(_, m)| m))
}

/// `own`: also the jobs this candidate pasted (Apply Anywhere).
async fn score_jobs(db: &sqlx::PgPool, user_id: Uuid, own: bool, only: Option<&str>) -> ApiResult<Vec<(String, MatchBreakdown)>> {
    let profile = sqlx::query_as::<_, ProfileRow>(
        "SELECT user_id, full_name, contact_email, phone, headline, current_location, preferred_locations,            total_experience_years, role_title, current_company, expected_salary_lpa, skills, preferred_roles, education          FROM candidate_profiles WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_one(db)
    .await?;
    let facts = matching::load_facts(db, &profile).await?;
    let hidden = matching::hidden_ids(db, user_id).await?;
    let jobs: Vec<MatchJobRow> = sqlx::query_as(
        "SELECT id, title, location, work_mode, skills, experience_min, experience_max, experience_stated, salary_min_lpa, salary_max_lpa, company_id FROM jobs \
         WHERE (status = 'open' OR $3::text IS NOT NULL) AND (owner_id IS NULL OR ($2 AND owner_id = $1)) AND ($3::text IS NULL OR id = $3)",
    )
    .bind(user_id)
    .bind(own)
    .bind(only)
    .fetch_all(db)
    .await?;
    Ok(jobs
        .into_iter()
        .map(
            |(id, title, location, work_mode, skills, emin, emax, stated, smin, smax, company_id)| {
                let mut m = matching::score(
                    &facts,
                    &JobFacts {
                        title: &title,
                        location: &location,
                        work_mode: &work_mode,
                        skills: &skills,
                        experience: stated.then_some((emin, emax)),
                        salary: smax.map(|max| (smin.unwrap_or(max), max)),
                        company_id: &company_id,
                    },
                );
                m.hidden = hidden.contains(&id);
                (id, m)
            },
        )
        .collect())
}

/* --------------------------------------------------------- notifications */

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Notification {
    id: i64,
    kind: String,
    title: String,
    body: String,
    job_id: Option<String>,
    company_id: Option<String>,
    score: Option<i32>,
    created_at: DateTime<Utc>,
    read: bool,
}

pub async fn load_notifications(
    state: &AppState,
    user_id: Uuid,
    limit: i64,
) -> ApiResult<Vec<Notification>> {
    Ok(sqlx::query_as::<_, Notification>(
        "SELECT n.id, n.kind, n.title, n.body, n.job_id, j.company_id, n.score, n.created_at, \
           n.read_at IS NOT NULL AS read \
         FROM notifications n LEFT JOIN jobs j ON j.id = n.job_id \
         WHERE n.user_id = $1 ORDER BY n.created_at DESC LIMIT $2",
    )
    .bind(user_id)
    .bind(limit)
    .fetch_all(&state.db)
    .await?)
}

pub async fn notifications(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<Notification>>> {
    Ok(Json(load_notifications(&state, user.id, 30).await?))
}

pub async fn mark_read(State(state): State<AppState>, user: AuthUser) -> ApiResult<StatusCode> {
    sqlx::query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL")
        .bind(user.id)
        .execute(&state.db)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
