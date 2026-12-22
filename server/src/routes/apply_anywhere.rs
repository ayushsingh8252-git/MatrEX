//! Apply Anywhere routes: a pasted job link becomes a job the candidate
//! owns, then goes through the same application engine as every other job
//! (applications::prepare, agent::start_run). See src/apply_anywhere.rs.
//!
//!   POST   /me/apply-anywhere              {url}: read a link (202 while reading)
//!   GET    /me/apply-anywhere              the candidate's recent links
//!   GET    /me/apply-anywhere/{id}         one link: job, match, duplicates, application
//!   POST   /me/apply-anywhere/{id}/retry   read it again after a failure
//!   POST   /me/apply-anywhere/{id}/details the candidate states what the page didn't
//!   POST   /me/apply-anywhere/{id}/apply   prepare the application (starts the agent)
//!   DELETE /me/apply-anywhere/{id}         forget the link (not an application)
//!   GET    /me/external-jobs               the candidate's pasted jobs and their employers

use std::time::Duration;

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    apply_anywhere::{self as aa, Board, Link, Refusal},
    auth::AuthUser,
    crawler::{fetch::Fetcher, normalize as n, sources::RawJob},
    error::{ApiResult, AppError, Validator},
    models::{Company, Job, JobRow, COMPANY_COLUMNS, JOB_COLUMNS},
    AppState,
};

/// Links one candidate may add in a day: reading a page costs the site and us.
const DAILY_LINKS: i64 = 30;
/// Links being read at once, per candidate.
const AT_ONCE: i64 = 3;
/// A link is read in at most this long, redirects and robots.txt included.
const READ_SECS: u64 = 60;
/// Reading that went quiet this long was cut off (a restart).
const STALE: &str = "3 minutes";
const MAX_ATTEMPTS: i32 = 5;

fn refused(r: Refusal) -> AppError {
    AppError::BadRequest(r.message)
}

#[derive(Deserialize)]
pub struct CreateBody {
    url: String,
}

/// Reads a pasted link. The same link again returns what was read before
/// (200); a new one starts reading it (202) and the page polls.
pub async fn create(State(state): State<AppState>, user: AuthUser, Json(body): Json<CreateBody>) -> ApiResult<(StatusCode, Json<Value>)> {
    let allow = &state.config.intake_allow_hosts;
    let link = aa::parse_link(&body.url, allow).map_err(refused)?;
    let existing: Option<Uuid> = sqlx::query_scalar("SELECT id FROM job_intakes WHERE user_id = $1 AND normalized_url = $2")
        .bind(user.id)
        .bind(&link.key)
        .fetch_optional(&state.db)
        .await?;
    if let Some(id) = existing {
        return Ok((StatusCode::OK, Json(load(&state, user.id, id).await?)));
    }
    let (today, reading): (i64, i64) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE created_at > now() - interval '1 day'), \
                count(*) FILTER (WHERE status = 'extracting' AND updated_at > now() - interval '3 minutes') \
         FROM job_intakes WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;
    if today >= DAILY_LINKS {
        crate::audit::record(&state.db, user.id, "limit_hit", json!({ "limit": "daily_links" })).await?;
        return Err(AppError::TooManyRequests(format!("You can add {DAILY_LINKS} job links a day. Try again tomorrow.")));
    }
    if reading >= AT_ONCE {
        return Err(AppError::TooManyRequests("MATRIX is still reading your other links. Wait a moment, then try again.".into()));
    }
    aa::check_resolves(&link, allow).await.map_err(refused)?;

    let id = Uuid::new_v4();
    let ats = crate::ats::detect(link.fetch.as_str(), link.board.source_kind()).name;
    let inserted = sqlx::query(
        "INSERT INTO job_intakes (id, user_id, url, normalized_url, ats, status) VALUES ($1, $2, $3, $4, $5, 'extracting') \
         ON CONFLICT (user_id, normalized_url) DO NOTHING",
    )
    .bind(id)
    .bind(user.id)
    .bind(body.url.trim().chars().take(2000).collect::<String>())
    .bind(&link.key)
    .bind(ats)
    .execute(&state.db)
    .await?;
    if inserted.rows_affected() == 0 {
        // the same link, pasted twice at once
        let id: Uuid = sqlx::query_scalar("SELECT id FROM job_intakes WHERE user_id = $1 AND normalized_url = $2")
            .bind(user.id)
            .bind(&link.key)
            .fetch_one(&state.db)
            .await?;
        return Ok((StatusCode::OK, Json(load(&state, user.id, id).await?)));
    }
    crate::audit::record(&state.db, user.id, "job_link_added", json!({ "intakeId": id, "ats": ats })).await?;
    spawn_read(state.clone(), id);
    Ok((StatusCode::ACCEPTED, Json(load(&state, user.id, id).await?)))
}

fn spawn_read(state: AppState, id: Uuid) {
    tokio::spawn(async move {
        let outcome = match tokio::time::timeout(Duration::from_secs(READ_SECS), read(&state, id)).await {
            Ok(Ok(())) => return,
            Ok(Err(r)) => r,
            Err(_) => Refusal { code: "timeout", message: "The site took too long to answer. Try again later, or type the job's details yourself.".into() },
        };
        tracing::info!("job link {id}: {} ({})", outcome.code, outcome.message);
        let _ = sqlx::query(
            "UPDATE job_intakes SET status = 'failed', error_code = $2, error = $3, updated_at = now() WHERE id = $1 AND status = 'extracting'",
        )
        .bind(id)
        .bind(outcome.code)
        .bind(&outcome.message)
        .execute(&state.db)
        .await;
    });
}

fn internal(e: impl std::fmt::Display) -> Refusal {
    tracing::error!("job link: {e}");
    Refusal { code: "internal", message: "Something went wrong on MATRIX's side. Try again.".into() }
}

/// Reads one link into a job (or into a request for the candidate's help).
async fn read(state: &AppState, id: Uuid) -> Result<(), Refusal> {
    let db = &state.db;
    let (user_id, url): (Uuid, String) = sqlx::query_as("SELECT user_id, url FROM job_intakes WHERE id = $1 AND status = 'extracting'")
        .bind(id)
        .fetch_one(db)
        .await
        .map_err(internal)?;
    let allow = &state.config.intake_allow_hosts;
    let link = aa::parse_link(&url, allow)?;
    let fetcher = Fetcher::allowing(&state.config.crawler_user_agent, Duration::from_millis(300), allow).map_err(internal)?;
    let ex = match aa::extract(&fetcher, &link).await {
        Ok(r) => r?,
        Err(e) => return Err(aa::classify(&e)),
    };
    let missing: Vec<String> = ex.missing.iter().map(|s| s.to_string()).collect();
    let Some(raw) = ex.job else {
        sqlx::query(
            "UPDATE job_intakes SET status = 'needs_details', method = $2, confidence = $3, missing = $4, guess = $5, updated_at = now() \
             WHERE id = $1 AND status = 'extracting'",
        )
        .bind(id)
        .bind(ex.method)
        .bind(ex.confidence)
        .bind(&missing)
        .bind(&ex.guess)
        .execute(db)
        .await
        .map_err(internal)?;
        return Ok(());
    };

    // MATRIX may list this job already: then that one is used.
    let (job_id, method) = match listed_job(db, &link, &raw).await.map_err(internal)? {
        Some(listed) => (listed, "catalog"),
        None => {
            let company = company_for(db, user_id, &link, ex.company.as_deref().unwrap_or_default(), raw.places.first()).await.map_err(internal)?;
            (store_job(db, user_id, &link, &raw, &company, ex.company.as_deref().unwrap_or_default()).await.map_err(internal)?, ex.method)
        }
    };
    sqlx::query(
        "UPDATE job_intakes SET status = 'ready', job_id = $2, method = $3, confidence = $4, missing = $5, guess = $6, updated_at = now() \
         WHERE id = $1 AND status = 'extracting'",
    )
    .bind(id)
    .bind(&job_id)
    .bind(method)
    .bind(ex.confidence)
    .bind(&missing)
    .bind(json!({ "title": raw.title, "company": ex.company, "companyFrom": ex.company_from }))
    .execute(db)
    .await
    .map_err(internal)?;
    Ok(())
}

/// A job MATRIX lists already (from the crawl) at the same board id or page.
async fn listed_job(db: &sqlx::PgPool, link: &Link, raw: &RawJob) -> sqlx::Result<Option<String>> {
    let pages: Vec<String> = [link.fetch.as_str(), raw.source_url.as_str(), link.key.as_str()]
        .iter()
        .map(|u| u.trim_end_matches('/').to_string())
        .collect();
    sqlx::query_scalar(
        "SELECT id FROM jobs WHERE owner_id IS NULL AND verification = 'live' \
           AND ((source_kind = $1 AND external_id = $2) OR rtrim(source_url, '/') = ANY($3)) \
         ORDER BY status = 'open' DESC LIMIT 1",
    )
    .bind(link.board.source_kind())
    .bind(&raw.external_id)
    .bind(&pages)
    .fetch_optional(db)
    .await
}

/// The employer: a company MATRIX knows (same job board, same website or
/// the same name), else one known only to this candidate.
async fn company_for(db: &sqlx::PgPool, user_id: Uuid, link: &Link, name: &str, place: Option<&String>) -> sqlx::Result<String> {
    let source: Option<String> = match &link.board {
        Board::Lever { site, .. } => source_company(db, "lever", "site", site).await?,
        Board::Ashby { board, .. } => source_company(db, "ashby", "board", board).await?,
        Board::Workable { account, .. } => source_company(db, "workable", "account", account).await?,
        Board::Workday { host, .. } => source_company(db, "workday", "host", host).await?,
        Board::Keka { tenant, .. } => source_company(db, "keka", "subdomain", tenant).await?,
        // A known company's own site, unless the page names another
        // employer: one site can carry several companies' jobs.
        Board::Page => {
            let host = aa::site_host(link.fetch.as_str()).unwrap_or_default();
            let sites: Vec<(String, String, String, String)> =
                sqlx::query_as("SELECT id, name, website, career_page_url FROM companies WHERE owner_id IS NULL").fetch_all(db).await?;
            sites
                .into_iter()
                .find(|(_, known, web, careers)| {
                    (name.trim().is_empty() || aa::same_employer(name, known))
                        && [web, careers].iter().filter_map(|u| aa::site_host(u)).any(|h| !h.is_empty() && (host == h || host.ends_with(&format!(".{h}"))))
                })
                .map(|(id, ..)| id)
        }
        _ => None,
    };
    if let Some(id) = source {
        return Ok(id);
    }
    owned_company(db, user_id, link, name, place).await
}

async fn source_company(db: &sqlx::PgPool, kind: &str, key: &str, value: &str) -> sqlx::Result<Option<String>> {
    sqlx::query_scalar(
        "SELECT s.company_id FROM job_sources s JOIN companies c ON c.id = s.company_id \
         WHERE s.kind = $1 AND lower(s.config->>$2) = lower($3) AND c.owner_id IS NULL LIMIT 1",
    )
    .bind(kind)
    .bind(key)
    .bind(value)
    .fetch_optional(db)
    .await
}

/// A known company of the same name, or the candidate's own record of it.
async fn owned_company(db: &sqlx::PgPool, user_id: Uuid, link: &Link, name: &str, place: Option<&String>) -> sqlx::Result<String> {
    let name = name.trim();
    let name = if name.is_empty() { "Unnamed company" } else { name };
    let known: Option<String> = sqlx::query_scalar("SELECT id FROM companies WHERE owner_id IS NULL AND lower(name) = lower($1) LIMIT 1")
        .bind(name)
        .fetch_optional(db)
        .await?;
    if let Some(id) = known {
        return Ok(id);
    }
    let id = aa::company_id(user_id, name);
    // A company's own page is its website; a job board's isn't.
    let website = if link.board == Board::Page { link.fetch.origin().ascii_serialization() } else { String::new() };
    sqlx::query(
        "INSERT INTO companies (id, name, initials, tint, website, career_page_url, career_page_status, industry, tags, presence, city, \
           headquarters, description, sources, verified_on, featured, owner_id) \
         VALUES ($1, $2, $3, $4, $5, $5, 'not_verified', '', '{}', 'Hiring location', $6, '', '', $7, current_date, false, $8) \
         ON CONFLICT (id) DO NOTHING",
    )
    .bind(&id)
    .bind(name.chars().take(120).collect::<String>())
    .bind(aa::initials(name))
    .bind(aa::tint(name))
    .bind(&website)
    .bind(place.map(|p| n::city_name(p)).unwrap_or_default())
    .bind(json!([{ "label": "The job link you added", "url": link.fetch.as_str() }]))
    .bind(user_id)
    .execute(db)
    .await?;
    Ok(id)
}

/// Saves the candidate's copy of the job. A job that already has an
/// application keeps what it had, so the agent never works from text that
/// changed under it.
async fn store_job(db: &sqlx::PgPool, user_id: Uuid, link: &Link, raw: &RawJob, company_id: &str, company: &str) -> sqlx::Result<String> {
    let id = aa::job_id(user_id, &link.key);
    let now = Utc::now();
    let exp = raw.experience_text.as_deref().and_then(n::experience).or_else(|| n::experience(&raw.text));
    let closed = raw.valid_through.is_some_and(|v| v < now);
    let location = if raw.places.is_empty() { "Location not stated".to_string() } else { n::location_label(&raw.places) };
    sqlx::query(
        "INSERT INTO jobs (id, company_id, title, category, job_type, work_mode, location, experience_min, experience_max, experience_stated, \
           salary_min_lpa, salary_max_lpa, skills, summary, responsibilities, source_url, posted_at, first_discovered_at, last_checked_at, \
           status, verification, external_id, source_kind, valid_through, closed_at, owner_id) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NULL,NULL,$11,$12,$13,$14,$15,now(),now(),$16,'external',$17,$18,$19, \
                 CASE WHEN $16 = 'closed' THEN now() END, $20) \
         ON CONFLICT (id) DO UPDATE SET company_id = EXCLUDED.company_id, title = EXCLUDED.title, category = EXCLUDED.category, \
           job_type = EXCLUDED.job_type, work_mode = EXCLUDED.work_mode, location = EXCLUDED.location, \
           experience_min = EXCLUDED.experience_min, experience_max = EXCLUDED.experience_max, experience_stated = EXCLUDED.experience_stated, \
           skills = EXCLUDED.skills, summary = EXCLUDED.summary, responsibilities = EXCLUDED.responsibilities, source_url = EXCLUDED.source_url, \
           last_checked_at = now(), status = EXCLUDED.status, closed_at = EXCLUDED.closed_at, valid_through = EXCLUDED.valid_through, updated_at = now() \
         WHERE jobs.owner_id = EXCLUDED.owner_id AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = jobs.id)",
    )
    .bind(&id)
    .bind(company_id)
    .bind(raw.title.chars().take(200).collect::<String>())
    .bind(n::category(&raw.title, raw.department.as_deref()))
    .bind(n::job_type(raw.job_type.as_deref(), &raw.title))
    .bind(n::work_mode_at(raw.work_mode.as_deref(), &raw.places, &raw.text))
    .bind(location)
    .bind(exp.map_or(0.0, |e| e.0))
    .bind(exp.map_or(0.0, |e| e.1))
    .bind(exp.is_some())
    .bind(n::skills_for(&raw.title, &raw.text, &raw.skills, company))
    .bind(n::summary(&raw.text))
    .bind(n::bullets(&raw.text))
    .bind(aa::apply_page(&raw.source_url, link))
    .bind(raw.posted_at.filter(|p| *p <= now).unwrap_or(now))
    .bind(if closed { "closed" } else { "open" })
    .bind(raw.external_id.chars().take(300).collect::<String>())
    .bind(link.board.source_kind())
    .bind(raw.valid_through)
    .bind(user_id)
    .execute(db)
    .await?;
    Ok(id)
}

/* ------------------------------------------------------------------ reads */

type IntakeRow = (Uuid, String, String, String, String, Option<String>, Option<String>, Vec<String>, Value, Option<String>, Option<String>, Option<String>, i32, DateTime<Utc>, DateTime<Utc>);

/// One link, with everything the page shows about it.
pub async fn load(state: &AppState, user_id: Uuid, id: Uuid) -> ApiResult<Value> {
    let db = &state.db;
    // reading cut off by a restart: say so, so it can be tried again
    sqlx::query(&format!(
        "UPDATE job_intakes SET status = 'failed', error_code = 'interrupted', error = 'Reading the link was interrupted. Try again.', updated_at = now() \
         WHERE id = $1 AND status = 'extracting' AND updated_at < now() - interval '{STALE}'"
    ))
    .bind(id)
    .execute(db)
    .await?;
    let row: Option<IntakeRow> = sqlx::query_as(
        "SELECT id, url, normalized_url, ats, status, method, confidence, missing, guess, job_id, error, error_code, attempts, created_at, updated_at \
         FROM job_intakes WHERE id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(user_id)
    .fetch_optional(db)
    .await?;
    let (id, url, key, ats, status, method, confidence, missing, guess, job_id, error, error_code, attempts, created_at, updated_at) =
        row.ok_or_else(|| AppError::NotFound("Link not found".into()))?;

    let mut job: Option<Job> = None;
    let mut company: Option<Company> = None;
    let mut application = Value::Null;
    let mut duplicates: Vec<Value> = Vec::new();
    let mut score = Value::Null;
    if let Some(job_id) = &job_id {
        let row: Option<JobRow> = sqlx::query_as(&format!("SELECT {JOB_COLUMNS} FROM jobs WHERE id = $1 AND (owner_id IS NULL OR owner_id = $2)"))
            .bind(job_id)
            .bind(user_id)
            .fetch_optional(db)
            .await?;
        if let Some(r) = row {
            company = sqlx::query_as::<_, Company>(&format!("SELECT {COMPANY_COLUMNS} FROM companies WHERE id = $1"))
                .bind(&r.company_id)
                .fetch_optional(db)
                .await?;
            job = Some(r.into());
        }
        if let Some(m) = super::discovery::score_job(db, user_id, job_id).await? {
            score = serde_json::to_value(m).unwrap_or(Value::Null);
        }
        application = application_for(db, user_id, job_id).await?;
        if let (Some(j), Some(c)) = (&job, &company) {
            duplicates = possible_duplicates(db, user_id, job_id, &j.title, &c.name).await?;
        }
    }
    let owned = job.as_ref().is_some_and(|j| j.verification == "external");
    let can_edit = match status.as_str() {
        "needs_details" => true,
        "failed" => error_code.as_deref().is_some_and(Refusal::manual_ok),
        "ready" => owned && application.is_null(),
        _ => false,
    };
    Ok(json!({
        "id": id,
        "url": url,
        "normalizedUrl": key,
        "ats": ats,
        "status": status,
        "method": method,
        "confidence": confidence,
        "missing": missing,
        // the page's text stays on the server
        "guess": { "title": guess["title"], "company": guess["company"], "companyFrom": guess["companyFrom"], "location": guess["location"] },
        "error": error,
        "errorCode": error_code,
        "attempts": attempts,
        "canRetry": status == "failed" && error_code.as_deref().is_some_and(|c| !matches!(c, "invalid_url" | "unsafe_url")) && attempts < MAX_ATTEMPTS,
        "canEdit": can_edit,
        "fromCatalog": job.is_some() && !owned,
        "job": job,
        "company": company,
        "match": score,
        "application": application,
        "duplicates": duplicates,
        "createdAt": created_at,
        "updatedAt": updated_at,
    }))
}

/// The candidate's application for the job, its latest run and what is
/// known about sending it.
async fn application_for(db: &sqlx::PgPool, user_id: Uuid, job_id: &str) -> ApiResult<Value> {
    type Row = (Uuid, String, Option<Uuid>, Option<String>, Option<String>);
    let row: Option<Row> = sqlx::query_as(
        "SELECT a.id, a.status, \
           (SELECT r.id FROM agent_runs r WHERE r.application_id = a.id ORDER BY r.created_at DESC LIMIT 1), \
           (SELECT r.status FROM agent_runs r WHERE r.application_id = a.id ORDER BY r.created_at DESC LIMIT 1), \
           (SELECT CASE WHEN s.outcome = 'unknown' THEN 'outcome_unknown' ELSE s.status END FROM submissions s WHERE s.application_id = a.id ORDER BY s.created_at DESC LIMIT 1) \
         FROM applications a WHERE a.user_id = $1 AND a.job_id = $2",
    )
    .bind(user_id)
    .bind(job_id)
    .fetch_optional(db)
    .await?;
    Ok(match row {
        Some((id, status, run_id, run_status, submission)) => {
            json!({ "id": id, "status": status, "runId": run_id, "runStatus": run_status, "submission": submission })
        }
        None => Value::Null,
    })
}

/// Other applications of the candidate's to the same title at the same
/// employer: shown as a warning, never decided by guesswork.
async fn possible_duplicates(db: &sqlx::PgPool, user_id: Uuid, job_id: &str, title: &str, company: &str) -> ApiResult<Vec<Value>> {
    let rows: Vec<(Uuid, String, String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT a.id, j.id, j.title, c.name, a.status, \
           (SELECT CASE WHEN s.outcome = 'unknown' THEN 'outcome_unknown' ELSE s.status END FROM submissions s WHERE s.application_id = a.id ORDER BY s.created_at DESC LIMIT 1) \
         FROM applications a JOIN jobs j ON j.id = a.job_id JOIN companies c ON c.id = j.company_id \
         WHERE a.user_id = $1 AND a.job_id <> $2 AND lower(c.name) = lower($4) \
           AND lower(regexp_replace(j.title, '\\s+', ' ', 'g')) = lower(regexp_replace($3, '\\s+', ' ', 'g')) \
         ORDER BY a.updated_at DESC LIMIT 5",
    )
    .bind(user_id)
    .bind(job_id)
    .bind(title.trim())
    .bind(company.trim())
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, job_id, title, company, status, submission)| json!({ "applicationId": id, "jobId": job_id, "title": title, "company": company, "status": status, "submission": submission }))
        .collect())
}

/// The candidate's recent links.
pub async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<Value>>> {
    type Row = (Uuid, String, String, String, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, DateTime<Utc>);
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT i.id, i.url, i.ats, i.status, i.error, j.title, c.name, i.guess->>'title', \
           (SELECT a.status FROM applications a WHERE a.user_id = i.user_id AND a.job_id = i.job_id), i.updated_at \
         FROM job_intakes i LEFT JOIN jobs j ON j.id = i.job_id LEFT JOIN companies c ON c.id = j.company_id \
         WHERE i.user_id = $1 ORDER BY i.updated_at DESC LIMIT 20",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|(id, url, ats, status, error, title, company, guessed, application, updated_at)| {
                json!({ "id": id, "url": url, "ats": ats, "status": status, "error": error, "title": title.or(guessed), "company": company, "applicationStatus": application, "updatedAt": updated_at })
            })
            .collect(),
    ))
}

pub async fn get(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    Ok(Json(load(&state, user.id, id).await?))
}

/// Reads a link again after it failed for a reason that may pass.
pub async fn retry(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<(StatusCode, Json<Value>)> {
    load(&state, user.id, id).await?; // settles a cut-off read first
    let again: Option<Uuid> = sqlx::query_scalar(&format!(
        "UPDATE job_intakes SET status = 'extracting', error = NULL, error_code = NULL, attempts = attempts + 1, updated_at = now() \
         WHERE id = $1 AND user_id = $2 AND status = 'failed' AND error_code NOT IN ('invalid_url', 'unsafe_url') AND attempts < {MAX_ATTEMPTS} \
         RETURNING id"
    ))
    .bind(id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?;
    if again.is_none() {
        return Err(AppError::Conflict("This link can't be read again. Type the job's details yourself, or paste another link.".into()));
    }
    spawn_read(state.clone(), id);
    Ok((StatusCode::ACCEPTED, Json(load(&state, user.id, id).await?)))
}

#[derive(Deserialize)]
pub struct DetailsBody {
    title: String,
    company: String,
    #[serde(default)]
    location: Option<String>,
    #[serde(default)]
    description: Option<String>,
}

/// The candidate states what the page didn't (or corrects a guessed
/// company name) before any application exists. Typed text is kept as
/// theirs: it never reaches another candidate.
pub async fn details(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Json(body): Json<DetailsBody>) -> ApiResult<Json<Value>> {
    let title = body.title.split_whitespace().collect::<Vec<_>>().join(" ");
    let company = body.company.split_whitespace().collect::<Vec<_>>().join(" ");
    let location = body.location.unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ");
    let description = body.description.unwrap_or_default().trim().to_string();
    Validator::default()
        .check((2..=150).contains(&title.chars().count()), "title", "Enter the job title (up to 150 characters).")
        .check((1..=120).contains(&company.chars().count()), "company", "Enter the company's name (up to 120 characters).")
        .check(location.chars().count() <= 100, "location", "Keep the location under 100 characters.")
        .check(description.chars().count() <= 20_000, "description", "Keep the description under 20,000 characters.")
        .finish()?;
    let current = load(&state, user.id, id).await?;
    if current["canEdit"] != true {
        return Err(AppError::Conflict(if current["fromCatalog"] == true {
            "This job comes from MATRIX's own listings, so its details can't be changed.".into()
        } else if !current["application"].is_null() {
            "You've started an application for this job, so its details stay as they were when you did.".into()
        } else {
            "This link isn't waiting for details.".into()
        }));
    }
    let db = &state.db;
    let (url, guess): (String, Value) = sqlx::query_as("SELECT url, guess FROM job_intakes WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .fetch_one(db)
        .await?;
    let link = aa::parse_link(&url, &state.config.intake_allow_hosts).map_err(refused)?;
    // what the page said, unless the candidate wrote their own
    let text = if description.is_empty() {
        match &current["job"] {
            Value::Object(j) => [j.get("summary"), j.get("responsibilities")]
                .into_iter()
                .flatten()
                .map(|v| v.as_str().map(str::to_string).unwrap_or_else(|| v.as_array().map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n")).unwrap_or_default()))
                .collect::<Vec<_>>()
                .join("\n"),
            _ => guess["text"].as_str().unwrap_or_default().to_string(),
        }
    } else {
        description
    };
    let raw = RawJob {
        external_id: link.key.clone(),
        title: title.clone(),
        places: if location.is_empty() { Vec::new() } else { vec![location] },
        text,
        source_url: link.fetch.to_string(),
        ..Default::default()
    };
    let company_id = owned_company(db, user.id, &link, &company, raw.places.first()).await?;
    let job_id = store_job(db, user.id, &link, &raw, &company_id, &company).await?;
    sqlx::query(
        "UPDATE job_intakes SET status = 'ready', job_id = $3, method = COALESCE(method, 'candidate'), confidence = 'candidate', missing = '{}', \
           error = NULL, error_code = NULL, guess = guess - 'text' || $4, updated_at = now() WHERE id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(user.id)
    .bind(&job_id)
    .bind(json!({ "title": title, "company": company, "companyFrom": "candidate" }))
    .execute(db)
    .await?;
    crate::audit::record(db, user.id, "job_link_details", json!({ "intakeId": id })).await?;
    Ok(Json(load(&state, user.id, id).await?))
}

/// Prepares the application: the same as for any listed job. The agent then
/// asks for anything missing and waits for the candidate's approval;
/// nothing is sent from here.
pub async fn apply(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let current = load(&state, user.id, id).await?;
    let Some(job_id) = current["job"]["id"].as_str().filter(|_| current["status"] == "ready") else {
        return Err(AppError::Conflict("MATRIX hasn't finished reading this job yet.".into()));
    };
    if current["job"]["status"] == "closed" {
        return Err(AppError::Conflict("This job is closed, so there is nothing to apply to.".into()));
    }
    let (application_id, created) = super::applications::prepare(&state.db, user.id, job_id).await?;
    if created {
        crate::learn::relearn_soon(state.db.clone(), user.id);
    }
    let (_, run) = super::agent::start_run(&state, user.id, application_id, "web").await?;
    crate::audit::record(&state.db, user.id, "job_link_apply", json!({ "intakeId": id, "applicationId": application_id, "runId": run.id })).await?;
    Ok(Json(json!({ "applicationId": application_id, "runId": run.id, "intake": load(&state, user.id, id).await? })))
}

/// Forgets a link. An application made from it stays (with its job).
pub async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<StatusCode> {
    let job: Option<Option<String>> = sqlx::query_scalar("DELETE FROM job_intakes WHERE id = $1 AND user_id = $2 RETURNING job_id")
        .bind(id)
        .bind(user.id)
        .fetch_optional(&state.db)
        .await?;
    let Some(job) = job else {
        return Err(AppError::NotFound("Link not found".into()));
    };
    if let Some(job_id) = job {
        // the candidate's copy goes too, unless something depends on it
        sqlx::query(
            "DELETE FROM jobs j WHERE j.id = $1 AND j.owner_id = $2 \
               AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id) \
               AND NOT EXISTS (SELECT 1 FROM job_intakes i WHERE i.job_id = j.id)",
        )
        .bind(&job_id)
        .bind(user.id)
        .execute(&state.db)
        .await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

/// The candidate's pasted jobs and their employers, for the pages that look
/// jobs up by id (applications, the agent). Never part of the catalog.
pub async fn external_jobs(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let rows: Vec<JobRow> = sqlx::query_as(&format!("SELECT {JOB_COLUMNS} FROM jobs WHERE owner_id = $1 ORDER BY first_discovered_at DESC"))
        .bind(user.id)
        .fetch_all(&state.db)
        .await?;
    let ids: Vec<String> = rows.iter().map(|r| r.company_id.clone()).collect();
    let companies: Vec<Company> = sqlx::query_as(&format!("SELECT {COMPANY_COLUMNS} FROM companies WHERE id = ANY($1) AND (owner_id IS NULL OR owner_id = $2)"))
        .bind(&ids)
        .bind(user.id)
        .fetch_all(&state.db)
        .await?;
    let jobs: Vec<Job> = rows.into_iter().map(Job::from).collect();
    Ok(Json(json!({ "jobs": jobs, "companies": companies })))
}

/// The candidate's links, for the data export.
pub async fn export(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<Vec<Value>> {
    let rows: Vec<(Uuid, String, String, String, Option<String>, Option<String>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, url, ats, status, method, job_id, created_at FROM job_intakes WHERE user_id = $1 ORDER BY created_at",
    )
    .bind(user_id)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, url, ats, status, method, job_id, created_at)| json!({ "id": id, "url": url, "ats": ats, "status": status, "method": method, "jobId": job_id, "createdAt": created_at }))
        .collect())
}
