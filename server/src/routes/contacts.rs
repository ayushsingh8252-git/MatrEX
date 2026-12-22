//! Company contacts for candidates: a daily list of companies worth reaching
//! out to (their open jobs match you) with the HR, careers and founder
//! contacts each company publishes, where each was found and when it was
//! last checked; plus marking "contacted", reporting a bad contact, and a
//! public removal request.

use std::collections::HashMap;

use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    contacts::FRESH_DAYS,
    error::{ApiResult, AppError, Validator},
    matching::{self, JobFacts},
    models::ProfileRow,
    AppState,
};

/// Companies in the daily list.
const DAILY_COMPANIES: usize = 15;
/// "Contacted" marks a candidate can make per day (keeps outreach personal, not bulk).
pub const DAILY_OUTREACH: i64 = 25;
/// A job this good makes its company worth reaching.
const MIN_SCORE: i32 = 50;

/// Contacts shown to candidates: seen on the company's site in the last
/// FRESH_DAYS days, not removed on request, and not reported as bounced
/// (or wrong by two candidates) since they were last seen.
fn visible(alias: &str) -> String {
    format!(
        "{a}.status = 'active' AND {a}.last_verified_at > now() - interval '{FRESH_DAYS} days' \
         AND lower({a}.value) NOT IN (SELECT lower(value) FROM contact_suppressions) \
         AND NOT EXISTS (SELECT 1 FROM contact_reports r WHERE r.contact_id = {a}.id AND r.created_at > {a}.last_verified_at AND r.reason = 'bounced') \
         AND (SELECT count(*) FROM contact_reports r WHERE r.contact_id = {a}.id AND r.created_at > {a}.last_verified_at) < 2",
        a = alias
    )
}

#[derive(sqlx::FromRow)]
struct ContactRow {
    id: Uuid,
    company_id: String,
    kind: String,
    value: String,
    role: String,
    person_name: Option<String>,
    person_title: Option<String>,
    source_url: String,
    evidence: String,
    domain_ok: Option<bool>,
    first_seen_at: DateTime<Utc>,
    last_verified_at: DateTime<Utc>,
    contacted: bool,
    reported: bool,
}

fn contact_json(c: &ContactRow) -> Value {
    json!({
        "id": c.id, "kind": c.kind, "value": c.value, "role": c.role,
        "personName": c.person_name, "personTitle": c.person_title,
        "sourceUrl": c.source_url, "evidence": c.evidence, "domainOk": c.domain_ok,
        "firstSeenAt": c.first_seen_at, "lastVerifiedAt": c.last_verified_at,
        "contacted": c.contacted, "reported": c.reported,
    })
}

async fn contacts_for(state: &AppState, user_id: Uuid, company_ids: &[String]) -> ApiResult<Vec<ContactRow>> {
    Ok(sqlx::query_as(&format!(
        "SELECT c.id, c.company_id, c.kind, c.value, c.role, c.person_name, c.person_title, c.source_url, c.evidence, c.domain_ok, \
                c.first_seen_at, c.last_verified_at, \
                EXISTS (SELECT 1 FROM contact_outreach o WHERE o.contact_id = c.id AND o.user_id = $2) AS contacted, \
                EXISTS (SELECT 1 FROM contact_reports r WHERE r.contact_id = c.id AND r.user_id = $2) AS reported \
         FROM company_contacts c WHERE c.company_id = ANY($1) AND {} \
         ORDER BY CASE c.role WHEN 'hr' THEN 0 WHEN 'founder' THEN 1 WHEN 'leadership' THEN 2 ELSE 3 END, \
                  CASE c.kind WHEN 'email' THEN 0 WHEN 'phone' THEN 1 ELSE 2 END, c.value",
        visible("c")
    ))
    .bind(company_ids)
    .bind(user_id)
    .fetch_all(&state.db)
    .await?)
}

#[derive(sqlx::FromRow)]
struct OpenJob {
    id: String,
    title: String,
    company_id: String,
    company: String,
    location: String,
    work_mode: String,
    skills: Vec<String>,
    experience_min: f64,
    experience_max: f64,
    experience_stated: bool,
    salary_min_lpa: Option<f64>,
    salary_max_lpa: Option<f64>,
}

#[derive(Deserialize, Default)]
pub struct TodayQuery {
    /// Every matching company, not just today's 15.
    #[serde(default)]
    all: bool,
}

/// Today's companies to reach out to: ones whose open jobs match you (best
/// first), that publish at least one contact, not yet contacted first.
pub async fn today(State(state): State<AppState>, user: AuthUser, Query(q): Query<TodayQuery>) -> ApiResult<Json<Value>> {
    let all = q.all;
    let profile = sqlx::query_as::<_, ProfileRow>(
        "SELECT user_id, full_name, contact_email, phone, headline, current_location, preferred_locations, \
           total_experience_years, role_title, current_company, expected_salary_lpa, skills, preferred_roles, education \
         FROM candidate_profiles WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;
    let jobs: Vec<OpenJob> = sqlx::query_as(&format!(
        "SELECT j.id, j.title, j.company_id, co.name AS company, j.location, j.work_mode, j.skills, j.experience_min, j.experience_max, \
                j.experience_stated, j.salary_min_lpa, j.salary_max_lpa \
         FROM jobs j JOIN companies co ON co.id = j.company_id \
         WHERE j.status = 'open' AND j.owner_id IS NULL AND j.id NOT IN (SELECT job_id FROM hidden_jobs WHERE user_id = $1) \
           AND EXISTS (SELECT 1 FROM company_contacts c WHERE c.company_id = j.company_id AND {})",
        visible("c")
    ))
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    let facts = matching::load_facts(&state.db, &profile).await?;
    // Best matching job per company.
    let mut best: HashMap<String, (i32, Vec<(String, String, i32)>, String)> = HashMap::new();
    for j in &jobs {
        let m = matching::score(
            &facts,
            &JobFacts {
                title: &j.title,
                location: &j.location,
                work_mode: &j.work_mode,
                skills: &j.skills,
                experience: j.experience_stated.then_some((j.experience_min, j.experience_max)),
                salary: j.salary_max_lpa.map(|max| (j.salary_min_lpa.unwrap_or(max), max)),
                company_id: &j.company_id,
            },
        );
        if m.score < MIN_SCORE {
            continue;
        }
        let e = best.entry(j.company_id.clone()).or_insert((0, Vec::new(), j.company.clone()));
        e.0 = e.0.max(m.score);
        e.1.push((j.id.clone(), j.title.clone(), m.score));
    }
    let ids: Vec<String> = best.keys().cloned().collect();
    let contacts = contacts_for(&state, user.id, &ids).await?;
    let mut companies: Vec<(String, i32, Vec<(String, String, i32)>, String, Vec<&ContactRow>)> = best
        .into_iter()
        .map(|(id, (score, mut jobs, name))| {
            jobs.sort_by(|a, b| b.2.cmp(&a.2));
            jobs.truncate(3);
            let cs: Vec<&ContactRow> = contacts.iter().filter(|c| c.company_id == id).collect();
            (id, score, jobs, name, cs)
        })
        .filter(|c| !c.4.is_empty())
        .collect();
    // Not contacted yet first, then the best match, then most recently verified.
    companies.sort_by(|a, b| {
        let done = |c: &(String, i32, Vec<(String, String, i32)>, String, Vec<&ContactRow>)| c.4.iter().any(|x| x.contacted);
        done(a)
            .cmp(&done(b))
            .then(b.1.cmp(&a.1))
            .then(b.4.iter().map(|x| x.last_verified_at).max().cmp(&a.4.iter().map(|x| x.last_verified_at).max()))
            .then(a.3.cmp(&b.3))
    });
    let total = companies.len();
    if !all {
        companies.truncate(DAILY_COMPANIES);
    }
    let used = outreach_today(&state, user.id).await?;
    let ids: Vec<String> = companies.iter().map(|c| c.0.clone()).collect();
    let info: Vec<(String, String, String, String, i64)> = sqlx::query_as(
        "SELECT co.id, co.city, co.industry, co.website, (SELECT count(*) FROM jobs j WHERE j.company_id = co.id AND j.status = 'open' AND j.owner_id IS NULL) \
         FROM companies co WHERE co.id = ANY($1)",
    )
    .bind(&ids)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({
        "date": Utc::now().date_naive(),
        "companies": companies.iter().map(|(id, score, jobs, name, cs)| {
            let i = info.iter().find(|x| &x.0 == id);
            json!({
            "companyId": id, "company": name, "bestScore": score,
            "city": i.map(|x| x.1.clone()), "industry": i.map(|x| x.2.clone()), "website": i.map(|x| x.3.clone()), "openJobs": i.map(|x| x.4).unwrap_or(0),
            "matchingJobs": jobs.len(),
            "jobs": jobs.iter().map(|(jid, t, s)| json!({ "id": jid, "title": t, "score": s })).collect::<Vec<_>>(),
            "contacts": cs.iter().map(|c| contact_json(c)).collect::<Vec<_>>(),
        })}).collect::<Vec<_>>(),
        "totalCompanies": total,
        "outreachToday": used,
        "dailyLimit": DAILY_OUTREACH,
        "freshDays": FRESH_DAYS,
    })))
}

/// Hiring activity from MATRIX's own crawl of company career pages (real
/// listings only, unless the server has nothing but samples): who posted
/// the most new roles this week, the newest roles, and what closed.
pub async fn hiring_activity(State(state): State<AppState>, _user: AuthUser) -> ApiResult<Json<Value>> {
    let live: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM jobs WHERE verification = 'live')").fetch_one(&state.db).await?;
    let busiest: Vec<(String, String, i64, Vec<String>)> = sqlx::query_as(
        "SELECT co.id, co.name, count(*), (array_agg(j.title ORDER BY j.first_discovered_at DESC))[1:3] FROM jobs j JOIN companies co ON co.id = j.company_id \
         WHERE j.first_discovered_at > now() - interval '7 days' AND j.status = 'open' AND j.owner_id IS NULL AND (NOT $1 OR j.verification = 'live') \
         GROUP BY co.id, co.name ORDER BY count(*) DESC, co.name LIMIT 6",
    )
    .bind(live)
    .fetch_all(&state.db)
    .await?;
    let newest: Vec<(String, String, String, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT j.id, j.title, co.id, co.name, j.first_discovered_at FROM jobs j JOIN companies co ON co.id = j.company_id \
         WHERE j.status = 'open' AND j.owner_id IS NULL AND (NOT $1 OR j.verification = 'live') ORDER BY j.first_discovered_at DESC LIMIT 8",
    )
    .bind(live)
    .fetch_all(&state.db)
    .await?;
    let (new_week, closed_week, open, companies): (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT count(*) FILTER (WHERE first_discovered_at > now() - interval '7 days' AND status = 'open'), \
                count(*) FILTER (WHERE closed_at > now() - interval '7 days'), \
                count(*) FILTER (WHERE status = 'open'), count(DISTINCT company_id) FILTER (WHERE status = 'open') \
         FROM jobs WHERE owner_id IS NULL AND (NOT $1 OR verification = 'live')",
    )
    .bind(live)
    .fetch_one(&state.db)
    .await?;
    let last_crawl: Option<DateTime<Utc>> = sqlx::query_scalar("SELECT max(finished_at) FROM crawl_runs").fetch_one(&state.db).await.unwrap_or(None);
    Ok(Json(json!({
        "sample": !live,
        "lastCrawl": last_crawl,
        "openJobs": open, "hiringCompanies": companies, "newThisWeek": new_week, "closedThisWeek": closed_week,
        "busiest": busiest.iter().map(|(id, n, c, t)| json!({ "companyId": id, "company": n, "newRoles": c, "titles": t })).collect::<Vec<_>>(),
        "newest": newest.iter().map(|(id, t, cid, cn, at)| json!({ "id": id, "title": t, "companyId": cid, "company": cn, "foundAt": at })).collect::<Vec<_>>(),
    })))
}

/// One company's published contacts.
pub async fn for_company(State(state): State<AppState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    let checked: Option<Option<DateTime<Utc>>> =
        sqlx::query_scalar("SELECT contacts_checked_at FROM companies WHERE id = $1").bind(&id).fetch_optional(&state.db).await?;
    let Some(checked) = checked else {
        return Err(AppError::NotFound("Company not found".into()));
    };
    let cs = contacts_for(&state, user.id, std::slice::from_ref(&id)).await?;
    Ok(Json(json!({ "checkedAt": checked, "contacts": cs.iter().map(contact_json).collect::<Vec<_>>(), "freshDays": FRESH_DAYS })))
}

async fn outreach_today(state: &AppState, user_id: Uuid) -> ApiResult<i64> {
    Ok(sqlx::query_scalar("SELECT count(*) FROM contact_outreach WHERE user_id = $1 AND created_at > date_trunc('day', now())")
        .bind(user_id)
        .fetch_one(&state.db)
        .await?)
}

async fn visible_contact(state: &AppState, id: Uuid) -> ApiResult<(String, String)> {
    sqlx::query_as(&format!("SELECT c.company_id, c.kind FROM company_contacts c WHERE c.id = $1 AND {}", visible("c")))
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("That contact isn't available any more.".into()))
}

pub async fn contacted(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let (company, kind) = visible_contact(&state, id).await?;
    let used = outreach_today(&state, user.id).await?;
    if used >= DAILY_OUTREACH {
        crate::audit::record(&state.db, user.id, "limit_hit", json!({ "limit": "daily_outreach" })).await?;
        return Err(AppError::TooManyRequests(format!(
            "You've reached out {DAILY_OUTREACH} times today. A few personal messages work better than many: try again tomorrow."
        )));
    }
    let n = sqlx::query("INSERT INTO contact_outreach (contact_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(id)
        .bind(user.id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n > 0 {
        crate::audit::record(&state.db, user.id, "contact_reached", json!({ "companyId": company, "kind": kind })).await?;
    }
    Ok(Json(json!({ "contacted": true, "outreachToday": used + n as i64, "dailyLimit": DAILY_OUTREACH })))
}

pub async fn uncontacted(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    sqlx::query("DELETE FROM contact_outreach WHERE contact_id = $1 AND user_id = $2").bind(id).bind(user.id).execute(&state.db).await?;
    Ok(Json(json!({ "contacted": false })))
}

#[derive(Deserialize)]
pub struct ReportBody {
    reason: String,
}

/// "Bounced" hides it at once; two other reports hide it; it shows again
/// only if the company's site still lists it at the next check.
pub async fn report(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Json(b): Json<ReportBody>) -> ApiResult<Json<Value>> {
    Validator::default()
        .check(["bounced", "wrong", "not_hr", "other"].contains(&b.reason.as_str()), "reason", "Pick a reason.")
        .finish()?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM company_contacts WHERE id = $1)").bind(id).fetch_one(&state.db).await?;
    if !exists {
        return Err(AppError::NotFound("That contact isn't available any more.".into()));
    }
    sqlx::query("INSERT INTO contact_reports (contact_id, user_id, reason) VALUES ($1, $2, $3) ON CONFLICT (contact_id, user_id) DO UPDATE SET reason = EXCLUDED.reason, created_at = now()")
        .bind(id)
        .bind(user.id)
        .bind(&b.reason)
        .execute(&state.db)
        .await?;
    crate::audit::record(&state.db, user.id, "contact_reported", json!({ "reason": b.reason })).await?;
    Ok(Json(json!({ "reported": true })))
}

#[derive(Deserialize)]
pub struct RemovalBody {
    value: String,
    #[serde(default)]
    reason: Option<String>,
}

/// Public: anyone can ask for an email, phone or profile link to be removed.
/// It's hidden at once and never stored again.
pub async fn removal(State(state): State<AppState>, Json(b): Json<RemovalBody>) -> ApiResult<Json<Value>> {
    let value = b.value.trim().to_lowercase();
    Validator::default().check((3..=300).contains(&value.chars().count()), "value", "Enter the email, phone number or link to remove.").finish()?;
    let value = crate::contacts::extract::normalize_phone(&value).filter(|_| !value.contains('@') && !value.contains('/')).unwrap_or(value);
    sqlx::query("INSERT INTO contact_suppressions (value, reason) VALUES ($1, $2) ON CONFLICT (value) DO NOTHING")
        .bind(&value)
        .bind(b.reason.map(|r| r.chars().take(300).collect::<String>()))
        .execute(&state.db)
        .await?;
    sqlx::query("UPDATE company_contacts SET status = 'hidden' WHERE lower(value) = $1").bind(&value).execute(&state.db).await?;
    Ok(Json(json!({ "removed": true })))
}

#[derive(Deserialize)]
pub struct RunBody {
    #[serde(rename = "companyId")]
    company_id: Option<String>,
}

/// Admin: run contact discovery now (all due companies, or one).
pub async fn run_now(State(state): State<AppState>, headers: HeaderMap, body: Option<Json<RunBody>>) -> ApiResult<Json<Value>> {
    super::admin::admin(&state, &headers)?;
    let only = body.and_then(|b| b.0.company_id);
    let s = crate::contacts::run(&state, only.as_deref()).await.map_err(AppError::Internal)?;
    Ok(Json(json!(s)))
}

/// The candidate's outreach marks and reports, for the data download.
pub async fn export(state: &AppState, user_id: Uuid) -> ApiResult<Value> {
    let marks: Vec<(String, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT c.company_id, c.value, o.created_at FROM contact_outreach o JOIN company_contacts c ON c.id = o.contact_id WHERE o.user_id = $1 ORDER BY o.created_at",
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await?;
    let reports: Vec<(String, String, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT c.company_id, c.value, r.reason, r.created_at FROM contact_reports r JOIN company_contacts c ON c.id = r.contact_id WHERE r.user_id = $1",
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await?;
    Ok(json!({
        "contacted": marks.into_iter().map(|(c, v, at)| json!({ "companyId": c, "contact": v, "at": at })).collect::<Vec<_>>(),
        "reported": reports.into_iter().map(|(c, v, r, at)| json!({ "companyId": c, "contact": v, "reason": r, "at": at })).collect::<Vec<_>>(),
    }))
}
