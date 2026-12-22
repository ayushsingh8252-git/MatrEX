//! The signed-in candidate: profile, settings, saved jobs, activity feed,
//! data export and account deletion.

use std::collections::HashSet;

use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Duration, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::{applications::load_applications, auth::valid_email, resume};
use crate::{
    auth::{self, AuthUser},
    error::{ApiResult, AppError, Validator},
    models::{Activity, Candidate, Education, ProfileRow, ResumeFile, Settings},
    AppState,
};

/* ---------------------------------------------------------------- profile */

/// (name, size, uploaded, parse status, extracted skills)
type ResumeRow = (String, i64, DateTime<Utc>, String, Vec<String>);

pub async fn load_candidate(state: &AppState, user_id: Uuid) -> ApiResult<Candidate> {
    let row = sqlx::query_as::<_, ProfileRow>(
        "SELECT user_id, full_name, contact_email, phone, headline, current_location, preferred_locations, \
           total_experience_years, role_title, current_company, expected_salary_lpa, skills, preferred_roles, education \
         FROM candidate_profiles WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?
    .ok_or_else(|| AppError::NotFound("Profile not found".into()))?;
    let resume: Option<ResumeRow> = sqlx::query_as(
        "SELECT original_name, size_bytes, uploaded_at, parse_status, extracted_skills FROM resumes WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?;
    let resume = resume.map(
        |(name, size, uploaded_at, parse_status, extracted_skills)| ResumeFile {
            name,
            size_kb: (size / 1024).max(1),
            uploaded_at,
            parse_status,
            extracted_skills,
        },
    );
    Ok(Candidate::from_row(row, resume))
}

pub async fn get_profile(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Candidate>> {
    Ok(Json(load_candidate(&state, user.id).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInput {
    full_name: String,
    email: String,
    #[serde(default)]
    phone: String,
    headline: Option<String>,
    #[serde(default)]
    current_location: String,
    #[serde(default)]
    preferred_locations: Vec<String>,
    #[serde(default)]
    total_experience_years: f64,
    #[serde(default)]
    current_role: String,
    current_company: Option<String>,
    expected_salary_lpa: Option<f64>,
    #[serde(default)]
    skills: Vec<String>,
    #[serde(default)]
    preferred_roles: Vec<String>,
    #[serde(default)]
    education: Vec<Education>,
}

/// Trims, drops empties and case-insensitive duplicates.
fn clean_list(items: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    items
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && seen.insert(s.to_lowercase()))
        .collect()
}

fn opt(s: Option<String>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

pub async fn put_profile(
    State(state): State<AppState>,
    user: AuthUser,
    Json(p): Json<ProfileInput>,
) -> ApiResult<Json<Candidate>> {
    // Stored in canonical spelling, so every comparison sees the same names.
    let skills = crate::skills::canonical_list(clean_list(p.skills));
    let roles = clean_list(p.preferred_roles);
    let locations = clean_list(p.preferred_locations);
    let education: Vec<Education> = p
        .education
        .into_iter()
        .map(|e| Education {
            degree: e.degree.trim().into(),
            institution: e.institution.trim().into(),
            year: e.year.trim().into(),
        })
        .filter(|e| !(e.degree.is_empty() && e.institution.is_empty() && e.year.is_empty()))
        .collect();
    let digits = p.phone.chars().filter(char::is_ascii_digit).count();
    let short = |s: &String| s.chars().count() <= 80;

    Validator::default()
        .check(
            !p.full_name.trim().is_empty(),
            "fullName",
            "Name is required.",
        )
        .check(
            p.full_name.chars().count() <= 120,
            "fullName",
            "Name is too long.",
        )
        .check(
            valid_email(p.email.trim()),
            "email",
            "Enter a valid email address.",
        )
        .check(
            p.phone.trim().is_empty() || (10..=15).contains(&digits),
            "phone",
            "Enter a valid phone number.",
        )
        .check(
            (0.0..=50.0).contains(&p.total_experience_years),
            "totalExperienceYears",
            "Enter years between 0 and 50.",
        )
        .check(
            p.expected_salary_lpa
                .is_none_or(|v| (0.0..=500.0).contains(&v)),
            "expectedSalaryLpa",
            "Enter a realistic amount in LPA.",
        )
        .check(
            skills.len() <= 60 && skills.iter().all(short),
            "skills",
            "Up to 60 skills, 80 characters each.",
        )
        .check(
            roles.len() <= 20 && roles.iter().all(short),
            "preferredRoles",
            "Up to 20 roles.",
        )
        .check(
            locations.len() <= 20 && locations.iter().all(short),
            "preferredLocations",
            "Up to 20 locations.",
        )
        .check(
            education.len() <= 10,
            "education",
            "Up to 10 education entries.",
        )
        .check(
            p.headline.as_ref().is_none_or(|h| h.chars().count() <= 200),
            "headline",
            "Keep the headline under 200 characters.",
        )
        .finish()?;

    sqlx::query(
        "UPDATE candidate_profiles SET full_name = $2, contact_email = $3, phone = $4, headline = $5, current_location = $6, \
           preferred_locations = $7, total_experience_years = $8, role_title = $9, current_company = $10, \
           expected_salary_lpa = $11, skills = $12, preferred_roles = $13, education = $14, updated_at = now() \
         WHERE user_id = $1",
    )
    .bind(user.id)
    .bind(p.full_name.trim())
    .bind(p.email.trim())
    .bind(p.phone.trim())
    .bind(opt(p.headline))
    .bind(p.current_location.trim())
    .bind(&locations)
    .bind(p.total_experience_years)
    .bind(p.current_role.trim())
    .bind(opt(p.current_company))
    .bind(p.expected_salary_lpa)
    .bind(&skills)
    .bind(&roles)
    .bind(sqlx::types::Json(&education))
    .execute(&state.db)
    .await?;
    Ok(Json(load_candidate(&state, user.id).await?))
}

/* --------------------------------------------------------------- settings */

async fn load_settings(state: &AppState, user_id: Uuid) -> ApiResult<Settings> {
    let mut s = sqlx::query_as::<_, Settings>(
        "SELECT email_alerts, weekly_digest, min_match_for_alerts, ai_drafts, learn_from_activity, keep_resume_text, keep_chat_history \
         FROM user_settings WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await?;
    s.require_approval = true;
    Ok(s)
}

pub async fn get_settings(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Settings>> {
    Ok(Json(load_settings(&state, user.id).await?))
}

pub async fn put_settings(
    State(state): State<AppState>,
    user: AuthUser,
    Json(s): Json<Settings>,
) -> ApiResult<Json<Settings>> {
    Validator::default()
        .check(
            (0..=100).contains(&s.min_match_for_alerts),
            "minMatchForAlerts",
            "Choose a value between 0 and 100.",
        )
        .finish()?;
    let before = load_settings(&state, user.id).await?;
    sqlx::query(
        "UPDATE user_settings SET email_alerts = $2, weekly_digest = $3, min_match_for_alerts = $4, ai_drafts = $5, \
           learn_from_activity = $6, keep_resume_text = $7, keep_chat_history = $8, updated_at = now() WHERE user_id = $1",
    )
    .bind(user.id)
    .bind(s.email_alerts)
    .bind(s.weekly_digest)
    .bind(s.min_match_for_alerts)
    .bind(s.ai_drafts)
    .bind(s.learn_from_activity)
    .bind(s.keep_resume_text)
    .bind(s.keep_chat_history)
    .execute(&state.db)
    .await?;
    // Giving or withdrawing consent for AI writing help is part of the record.
    if before.ai_drafts != s.ai_drafts {
        let action = if s.ai_drafts { "ai_consent_given" } else { "ai_consent_withdrawn" };
        crate::audit::record(&state.db, user.id, action, json!({})).await?;
    }
    if before.learn_from_activity != s.learn_from_activity {
        let action = if s.learn_from_activity { "learning_consent_given" } else { "learning_consent_withdrawn" };
        crate::audit::record(&state.db, user.id, action, json!({})).await?;
        if s.learn_from_activity {
            crate::learn::relearn(&state.db, user.id).await?;
        } else {
            // Stop recording what was shown; what was learned stays until deleted.
            sqlx::query("DELETE FROM job_impressions WHERE user_id = $1").bind(user.id).execute(&state.db).await?;
        }
    }
    if before.keep_resume_text != s.keep_resume_text {
        let action = if s.keep_resume_text { "resume_text_consent_given" } else { "resume_text_consent_withdrawn" };
        crate::audit::record(&state.db, user.id, action, json!({})).await?;
        if !s.keep_resume_text {
            super::tailor::forget_text(&state, user.id).await?;
        }
    }
    if before.keep_chat_history != s.keep_chat_history {
        let action = if s.keep_chat_history { "chat_history_consent_given" } else { "chat_history_consent_withdrawn" };
        crate::audit::record(&state.db, user.id, action, json!({})).await?;
        if !s.keep_chat_history {
            super::chats::delete_all(&state.db, user.id).await?;
        }
    }
    Ok(Json(load_settings(&state, user.id).await?))
}

/* ------------------------------------------------------------- saved jobs */

async fn saved_ids(state: &AppState, user_id: Uuid) -> ApiResult<Vec<String>> {
    Ok(
        sqlx::query_scalar("SELECT job_id FROM saved_jobs WHERE user_id = $1 ORDER BY saved_at")
            .bind(user_id)
            .fetch_all(&state.db)
            .await?,
    )
}

pub async fn list_saved(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<String>>> {
    Ok(Json(saved_ids(&state, user.id).await?))
}

pub async fn save_job(
    State(state): State<AppState>,
    user: AuthUser,
    Path(job_id): Path<String>,
) -> ApiResult<Json<Vec<String>>> {
    // The catalog, or a job this candidate pasted: never another's.
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM jobs WHERE id = $1 AND (owner_id IS NULL OR owner_id = $2))")
        .bind(&job_id)
        .bind(user.id)
        .fetch_one(&state.db)
        .await?;
    if !exists {
        return Err(AppError::NotFound("Job not found".into()));
    }
    sqlx::query("INSERT INTO saved_jobs (user_id, job_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(user.id)
        .bind(&job_id)
        .execute(&state.db)
        .await?;
    crate::learn::relearn_soon(state.db.clone(), user.id);
    Ok(Json(saved_ids(&state, user.id).await?))
}

pub async fn unsave_job(
    State(state): State<AppState>,
    user: AuthUser,
    Path(job_id): Path<String>,
) -> ApiResult<Json<Vec<String>>> {
    sqlx::query("DELETE FROM saved_jobs WHERE user_id = $1 AND job_id = $2")
        .bind(user.id)
        .bind(&job_id)
        .execute(&state.db)
        .await?;
    crate::learn::relearn_soon(state.db.clone(), user.id);
    Ok(Json(saved_ids(&state, user.id).await?))
}

/* ------------------------------------------------------------ hidden jobs */

/// Jobs marked "not interested", oldest first.
async fn hidden_ids(state: &AppState, user_id: Uuid) -> ApiResult<Vec<String>> {
    Ok(
        sqlx::query_scalar("SELECT job_id FROM hidden_jobs WHERE user_id = $1 ORDER BY hidden_at")
            .bind(user_id)
            .fetch_all(&state.db)
            .await?,
    )
}

pub async fn list_hidden(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<String>>> {
    Ok(Json(hidden_ids(&state, user.id).await?))
}

#[derive(Deserialize, Default)]
pub struct HideBody {
    /// Why (optional): role | location | salary | company | seniority | other.
    reason: Option<String>,
}

/// "Not interested": hides the job, and similar kinds of role the candidate
/// never asked for score lower (see `matching::CandidateFacts::with_history`).
/// Sending it again with a reason records why.
pub async fn hide_job(
    State(state): State<AppState>,
    user: AuthUser,
    Path(job_id): Path<String>,
    body: Option<Json<HideBody>>,
) -> ApiResult<Json<Vec<String>>> {
    let reason = body.and_then(|b| b.0.reason).filter(|r| !r.is_empty());
    if let Some(r) = &reason {
        if !["role", "location", "salary", "company", "seniority", "other"].contains(&r.as_str()) {
            return Err(AppError::BadRequest("Unknown reason.".into()));
        }
    }
    // The catalog, or a job this candidate pasted: never another's.
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM jobs WHERE id = $1 AND (owner_id IS NULL OR owner_id = $2))")
        .bind(&job_id)
        .bind(user.id)
        .fetch_one(&state.db)
        .await?;
    if !exists {
        return Err(AppError::NotFound("Job not found".into()));
    }
    sqlx::query(
        "INSERT INTO hidden_jobs (user_id, job_id, reason) VALUES ($1, $2, $3) \
         ON CONFLICT (user_id, job_id) DO UPDATE SET reason = COALESCE(EXCLUDED.reason, hidden_jobs.reason)",
    )
    .bind(user.id)
    .bind(&job_id)
    .bind(&reason)
    .execute(&state.db)
    .await?;
    crate::learn::relearn_soon(state.db.clone(), user.id);
    Ok(Json(hidden_ids(&state, user.id).await?))
}

pub async fn unhide_job(
    State(state): State<AppState>,
    user: AuthUser,
    Path(job_id): Path<String>,
) -> ApiResult<Json<Vec<String>>> {
    sqlx::query("DELETE FROM hidden_jobs WHERE user_id = $1 AND job_id = $2")
        .bind(user.id)
        .bind(&job_id)
        .execute(&state.db)
        .await?;
    crate::learn::relearn_soon(state.db.clone(), user.id);
    Ok(Json(hidden_ids(&state, user.id).await?))
}

/* --------------------------------------------------------------- activity */

/// (event id, status, at, job id, job title, company id, company name)
type EventRow = (i64, String, DateTime<Utc>, String, String, String, String);
/// (job id, title, company id, company name, first discovered, verification)
type FreshJobRow = (String, String, String, String, DateTime<Utc>, String);

/// Activity feed derived from real records: the candidate's application
/// events, resume/profile updates, and roles discovered in the last 7 days.
pub async fn activity(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<Activity>>> {
    let mut items: Vec<Activity> = Vec::new();

    let events: Vec<EventRow> = sqlx::query_as(
        "SELECT e.id, e.status, e.at, j.id, j.title, c.id, c.name FROM application_events e          JOIN applications a ON a.id = e.application_id JOIN jobs j ON j.id = a.job_id          JOIN companies c ON c.id = j.company_id WHERE a.user_id = $1 ORDER BY e.at DESC LIMIT 30",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    for (id, status, at, job_id, title, company_id, company) in events {
        let title_text = if status == "Prepared" {
            "Application workspace created".to_string()
        } else {
            format!("Moved to {status}")
        };
        items.push(Activity {
            id: format!("evt-{id}"),
            kind: "application",
            title: title_text,
            description: format!("{title} · {company}"),
            at,
            job_id: Some(job_id),
            company_id: Some(company_id),
        });
    }

    if let Some((name, at)) = sqlx::query_as::<_, (String, DateTime<Utc>)>(
        "SELECT original_name, uploaded_at FROM resumes WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?
    {
        items.push(Activity {
            id: "resume".into(),
            kind: "profile_updated",
            title: "Resume uploaded".into(),
            description: name,
            at,
            job_id: None,
            company_id: None,
        });
    }

    let (created, updated): (DateTime<Utc>, DateTime<Utc>) = sqlx::query_as(
        "SELECT u.created_at, p.updated_at FROM users u JOIN candidate_profiles p ON p.user_id = u.id WHERE u.id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;
    if updated - created > Duration::seconds(5) {
        items.push(Activity {
            id: "profile".into(),
            kind: "profile_updated",
            title: "Profile updated".into(),
            description: "Your match scores were recalculated".into(),
            at: updated,
            job_id: None,
            company_id: None,
        });
    }
    items.push(Activity {
        id: "joined".into(),
        kind: "profile_updated",
        title: "Account created".into(),
        description: "Welcome to MATRIX".into(),
        at: created,
        job_id: None,
        company_id: None,
    });

    let fresh: Vec<FreshJobRow> = sqlx::query_as(
        "SELECT j.id, j.title, c.id, c.name, j.first_discovered_at, j.verification FROM jobs j \
         JOIN companies c ON c.id = j.company_id \
         WHERE j.status = 'open' AND j.owner_id IS NULL AND j.first_discovered_at > now() - interval '7 days' \
         ORDER BY j.first_discovered_at DESC LIMIT 6",
    )
    .fetch_all(&state.db)
    .await?;
    for (job_id, title, company_id, company, at, verification) in fresh {
        let demo = if verification == "demo" {
            " (demo listing)"
        } else {
            ""
        };
        items.push(Activity {
            id: format!("job-{job_id}"),
            kind: "job_discovered",
            title: "New role discovered".into(),
            description: format!("{title} at {company}{demo}"),
            at,
            job_id: Some(job_id),
            company_id: Some(company_id),
        });
    }

    items.sort_by_key(|a| std::cmp::Reverse(a.at));
    items.truncate(20);
    Ok(Json(items))
}

/* -------------------------------------------------- data rights (DPDP Act) */

pub async fn export(State(state): State<AppState>, user: AuthUser) -> ApiResult<Response> {
    let created_at: DateTime<Utc> =
        sqlx::query_scalar("SELECT created_at FROM users WHERE id = $1")
            .bind(user.id)
            .fetch_one(&state.db)
            .await?;
    let body: Value = json!({
        "exportedAt": Utc::now(),
        "account": { "id": user.id, "email": user.email, "createdAt": created_at },
        "profile": load_candidate(&state, user.id).await?,
        "settings": load_settings(&state, user.id).await?,
        "applications": load_applications(&state, user.id).await?,
        "answers": super::answers::load(&state, user.id).await?,
        "agentRuns": super::agent::load_all(&state, user.id).await?,
        "submissions": crate::submissions::export(&state.db, user.id).await?,
        "jobLinks": super::apply_anywhere::export(&state.db, user.id).await?,
        "savedJobIds": saved_ids(&state, user.id).await?,
        "hiddenJobIds": hidden_ids(&state, user.id).await?,
        "notifications": super::discovery::load_notifications(&state, user.id, 1000).await?,
        "telegram": super::telegram::load_status(&state, user.id).await?,
        "browserExtension": super::extension::load_status(&state, user.id).await?,
        "memory": crate::memory::all(&state.db, user.id).await?,
        "resume": super::tailor::export(&state, user.id).await?,
        "coverLetters": super::cover_letter::export(&state, user.id).await?,
        "followups": super::followups::export(&state, user.id).await?,
        "profileHistory": super::history::export(&state.db, user.id).await?,
        "assistantChats": super::chats::export(&state.db, user.id).await?,
        "outreach": super::contacts::export(&state, user.id).await?,
        "featuresSeen": sqlx::query_scalar::<_, String>("SELECT feature FROM feature_seen WHERE user_id = $1")
            .bind(user.id)
            .fetch_all(&state.db)
            .await?,
        "feedback": super::feedback::load(&state.db, user.id).await?,
        "auditLog": crate::audit::load(&state.db, user.id, 5000).await?,
    });
    let json = serde_json::to_vec_pretty(&body).map_err(|e| AppError::Internal(e.into()))?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/json".to_string()),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"matrix-data-export.json\"".to_string(),
            ),
        ],
        json,
    )
        .into_response())
}

#[derive(Deserialize)]
pub struct DeleteBody {
    /// Required for accounts with a password.
    #[serde(default)]
    password: String,
    /// Accounts without one (Google, Telegram) type DELETE instead.
    #[serde(default)]
    confirm: String,
}

pub async fn delete_account(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<DeleteBody>,
) -> ApiResult<Response> {
    let hash: Option<String> = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1")
        .bind(user.id)
        .fetch_one(&state.db)
        .await?;
    match hash {
        Some(hash) => {
            if !auth::verify_password(body.password, Some(hash)).await? {
                return Err(AppError::Validation(
                    [("password".to_string(), "Password is incorrect.".to_string())].into(),
                ));
            }
        }
        None => {
            if !body.confirm.trim().eq_ignore_ascii_case("delete") {
                return Err(AppError::Validation(
                    [("confirm".to_string(), "Type DELETE to confirm.".to_string())].into(),
                ));
            }
        }
    }
    resume::delete_file_for(&state, user.id).await?;
    super::agent::delete_shots_for(&state, user.id).await?;
    crate::audit::anonymize(&state.db, user.id).await?;
    sqlx::query("INSERT INTO audit_log (user_id, action) VALUES ($1, 'account_deleted')")
        .bind(user.id)
        .execute(&state.db)
        .await?;
    sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(user.id)
        .execute(&state.db)
        .await?;
    Ok((
        StatusCode::NO_CONTENT,
        [(header::SET_COOKIE, auth::clear_cookie(&state)?)],
    )
        .into_response())
}
