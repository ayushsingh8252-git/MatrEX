//! Insights for the candidate (skill gap, typical pay for their role, demand)
//! and the salary line on a job. Figures come from market_stats and appear
//! only with at least MIN_SAMPLE listings behind them, with the count.

use std::collections::HashMap;

use axum::{
    extract::{Path, State},
    Json,
};
use serde_json::{json, Value};

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError},
    insights::{self, MIN_SAMPLE},
    matching::{self, JobFacts},
    models::ProfileRow,
    AppState,
};

/// A strong match, as on the Overview's "Recommended jobs".
const STRONG: i32 = 70;

type StatRow = (String, String, i32, i32, i32, Option<f64>, Option<f64>, Option<f64>, Value);

fn stat_json(r: &StatRow) -> Value {
    let (kind, city, jobs, new_30d, n, p25, p50, p75, skills) = r;
    json!({
        "roleKind": kind, "city": city, "jobs": jobs, "new30d": new_30d,
        "salary": p50.map(|m| json!({ "listings": n, "p25": p25, "median": m, "p75": p75 })),
        "topSkills": skills,
    })
}

async fn ensure_stats(state: &AppState) -> ApiResult<()> {
    let any: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM market_stats)").fetch_one(&state.db).await?;
    if !any {
        insights::refresh(&state.db).await?;
    }
    Ok(())
}

/// Stats for a role kind, in the city if that has a salary figure, else overall.
async fn stat_for(state: &AppState, kinds: &[String], city: &str) -> ApiResult<Option<StatRow>> {
    let rows: Vec<StatRow> = sqlx::query_as(
        "SELECT role_kind, city, jobs, new_30d, salary_n, salary_p25, salary_p50, salary_p75, top_skills FROM market_stats \
         WHERE role_kind = ANY($1) AND (city = $2 OR city = '') AND salary_p50 IS NOT NULL AND salary_n >= $3",
    )
    .bind(kinds)
    .bind(city)
    .bind(MIN_SAMPLE as i32)
    .fetch_all(&state.db)
    .await?;
    // City first, then the biggest sample.
    Ok(rows.into_iter().max_by_key(|r| (r.1 == city && !city.is_empty(), r.4)))
}

#[derive(sqlx::FromRow)]
struct OpenJob {
    id: String,
    title: String,
    company_id: String,
    location: String,
    work_mode: String,
    skills: Vec<String>,
    experience_min: f64,
    experience_max: f64,
    experience_stated: bool,
    salary_min_lpa: Option<f64>,
    salary_max_lpa: Option<f64>,
}

fn facts_of(j: &OpenJob) -> JobFacts<'_> {
    JobFacts {
        title: &j.title,
        location: &j.location,
        work_mode: &j.work_mode,
        skills: &j.skills,
        experience: j.experience_stated.then_some((j.experience_min, j.experience_max)),
        salary: j.salary_max_lpa.map(|max| (j.salary_min_lpa.unwrap_or(max), max)),
        company_id: &j.company_id,
    }
}

pub async fn mine(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    ensure_stats(&state).await?;
    let profile = sqlx::query_as::<_, ProfileRow>(
        "SELECT user_id, full_name, contact_email, phone, headline, current_location, preferred_locations, \
           total_experience_years, role_title, current_company, expected_salary_lpa, skills, preferred_roles, education \
         FROM candidate_profiles WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;
    let live: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM jobs WHERE verification = 'live' AND status = 'open')").fetch_one(&state.db).await?;
    let jobs: Vec<OpenJob> = sqlx::query_as(
        "SELECT id, title, company_id, location, work_mode, skills, experience_min, experience_max, experience_stated, salary_min_lpa, salary_max_lpa \
         FROM jobs WHERE status = 'open' AND owner_id IS NULL AND (NOT $1 OR verification = 'live') \
           AND id NOT IN (SELECT job_id FROM hidden_jobs WHERE user_id = $2)",
    )
    .bind(live)
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    let facts = matching::load_facts(&state.db, &profile).await?;

    // Skill gap: for jobs just short of a strong match, which one missing
    // skill would make them strong? Count jobs per skill.
    let scored: Vec<(&OpenJob, matching::MatchBreakdown)> = jobs.iter().map(|j| (j, matching::score(&facts, &facts_of(j)))).collect();
    let strong = scored.iter().filter(|(_, m)| m.score >= STRONG).count();
    let near: Vec<&(&OpenJob, matching::MatchBreakdown)> = scored.iter().filter(|(_, m)| m.score >= STRONG - 25 && m.score < STRONG).collect();
    let mut freq: HashMap<String, usize> = HashMap::new();
    for (_, m) in &near {
        for s in &m.missing_skills {
            *freq.entry(s.clone()).or_default() += 1;
        }
    }
    let mut candidates: Vec<(String, usize)> = freq.into_iter().collect();
    candidates.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let mut gap: Vec<(String, Vec<String>)> = candidates
        .into_iter()
        .take(25)
        .map(|(skill, _)| {
            let with = facts.clone().with_resume_skills(std::slice::from_ref(&skill));
            let unlocked: Vec<String> = near
                .iter()
                .filter(|(j, m)| m.missing_skills.contains(&skill) && matching::score(&with, &facts_of(j)).score >= STRONG)
                .map(|(j, _)| j.id.clone())
                .collect();
            (skill, unlocked)
        })
        .filter(|(_, u)| !u.is_empty())
        .collect();
    gap.sort_by(|a, b| b.1.len().cmp(&a.1.len()).then(a.0.cmp(&b.0)));
    gap.truncate(5);
    let skill_gap: Vec<Value> = gap
        .iter()
        .map(|(skill, ids)| {
            json!({
                "skill": skill, "unlocks": ids.len(), "jobIds": ids.iter().take(5).collect::<Vec<_>>(),
                "learn": crate::skills::learn_link(skill).map(|(t, u)| json!({ "title": t, "url": u })),
            })
        })
        .collect();

    // Typical pay for the candidate's kind of role.
    let mut kinds: Vec<String> = matching::role_kinds(&profile.role_title).into_iter().collect();
    for r in &profile.preferred_roles {
        kinds.extend(matching::role_kinds(r));
    }
    kinds.sort();
    kinds.dedup();
    let city = insights::city(&profile.current_location);
    let salary = if kinds.is_empty() { None } else { stat_for(&state, &kinds, &city).await?.map(|r| stat_json(&r)) };

    // Demand: the role kinds with the most listings (enough to count).
    let trends: Vec<StatRow> = sqlx::query_as(
        "SELECT role_kind, city, jobs, new_30d, salary_n, salary_p25, salary_p50, salary_p75, top_skills FROM market_stats \
         WHERE city = '' AND jobs >= $1 ORDER BY jobs DESC, role_kind LIMIT 5",
    )
    .bind(MIN_SAMPLE as i32)
    .fetch_all(&state.db)
    .await?;

    Ok(Json(json!({
        "strongMatches": strong,
        "skillGap": skill_gap,
        "salary": salary,
        "trends": trends.iter().map(stat_json).collect::<Vec<_>>(),
        "minSample": MIN_SAMPLE,
        "sample": !live,
    })))
}

/// "Typical for this role in Ahmedabad: 6–9 LPA (from 23 listings)", or null.
pub async fn job_salary(State(state): State<AppState>, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    ensure_stats(&state).await?;
    let (title, location): (String, String) = sqlx::query_as("SELECT title, location FROM jobs WHERE id = $1 AND owner_id IS NULL")
        .bind(&id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Job not found".into()))?;
    let kinds: Vec<String> = matching::role_kinds(&title).into_iter().collect();
    if kinds.is_empty() {
        return Ok(Json(Value::Null));
    }
    let city = insights::city(&location);
    Ok(Json(stat_for(&state, &kinds, &city).await?.map(|r| stat_json(&r)).unwrap_or(Value::Null)))
}
