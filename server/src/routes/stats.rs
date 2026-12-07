//! Public, real counts for the landing and login pages: how many people have
//! joined, the career pages indexed, the open jobs. Counted from the
//! database (cached for a minute), never made up.

use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::{
    extract::State,
    http::{header, HeaderValue},
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;

use crate::{error::ApiResult, AppState};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    /// Accounts, however they signed up (web, Google, Telegram).
    candidates: i64,
    joined_this_week: i64,
    companies: i64,
    verified_career_pages: i64,
    /// Open jobs found on official career pages (demo listings excluded).
    live_jobs: i64,
    new_jobs_this_week: i64,
    /// Applications sent after the candidate approved them.
    applications_sent: i64,
}

static CACHE: Mutex<Option<(Instant, Stats)>> = Mutex::new(None);
const FRESH: Duration = Duration::from_secs(60);

pub async fn public(State(state): State<AppState>) -> ApiResult<Response> {
    let cached = CACHE
        .lock()
        .ok()
        .and_then(|c| c.as_ref().filter(|(at, _)| at.elapsed() < FRESH).map(|(_, s)| s.clone()));
    let stats = match cached {
        Some(s) => s,
        None => {
            let s = count(&state.db).await?;
            if let Ok(mut c) = CACHE.lock() {
                *c = Some((Instant::now(), s.clone()));
            }
            s
        }
    };
    let mut res = Json(stats).into_response();
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=60"));
    Ok(res)
}

async fn count(db: &sqlx::PgPool) -> ApiResult<Stats> {
    let (candidates, joined_this_week): (i64, i64) = sqlx::query_as(
        "SELECT count(*), count(*) FILTER (WHERE created_at > now() - interval '7 days') FROM users",
    )
    .fetch_one(db)
    .await?;
    let (companies, verified_career_pages): (i64, i64) = sqlx::query_as(
        "SELECT count(*), count(*) FILTER (WHERE career_page_status = 'verified') FROM companies",
    )
    .fetch_one(db)
    .await?;
    let (live_jobs, new_jobs_this_week): (i64, i64) = sqlx::query_as(
        "SELECT count(*), count(*) FILTER (WHERE first_discovered_at > now() - interval '7 days') \
         FROM jobs WHERE status = 'open' AND verification = 'live'",
    )
    .fetch_one(db)
    .await?;
    let applications_sent: i64 =
        sqlx::query_scalar("SELECT count(*) FROM audit_log WHERE action = 'application_sent'")
            .fetch_one(db)
            .await?;
    Ok(Stats {
        candidates,
        joined_this_week,
        companies,
        verified_career_pages,
        live_jobs,
        new_jobs_this_week,
        applications_sent,
    })
}
