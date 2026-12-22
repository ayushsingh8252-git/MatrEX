//! Cover letters per application: write (template, or AI middle with
//! consent), edit, download, remove. An existing letter is the opening of
//! the application email and fills a form's "Cover letter" box.

use axum::{
    extract::{Path, State},
    http::header,
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::applications::build_pack;
use crate::{
    auth::AuthUser,
    cover_letter::{self, Facts, JobFacts},
    error::{ApiResult, AppError},
    AppState,
};

#[derive(sqlx::FromRow)]
struct Row {
    body: String,
    ai: bool,
    edited: bool,
    updated_at: DateTime<Utc>,
}

fn view(r: &Row, id: Uuid) -> Value {
    json!({ "applicationId": id, "body": r.body, "ai": r.ai, "edited": r.edited, "updatedAt": r.updated_at })
}

async fn load(state: &AppState, user_id: Uuid, id: Uuid) -> ApiResult<Option<Row>> {
    Ok(sqlx::query_as("SELECT body, ai, edited, updated_at FROM cover_letters WHERE application_id = $1 AND user_id = $2")
        .bind(id)
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?)
}

/// The stored letter's text, if any (for the email and the form filler).
pub async fn body_for(db: &sqlx::PgPool, user_id: Uuid, application_id: Uuid) -> ApiResult<Option<String>> {
    Ok(sqlx::query_scalar("SELECT body FROM cover_letters WHERE application_id = $1 AND user_id = $2")
        .bind(application_id)
        .bind(user_id)
        .fetch_optional(db)
        .await?)
}

pub async fn get(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let r = load(&state, user.id, id).await?.ok_or_else(|| AppError::NotFound("No cover letter yet.".into()))?;
    Ok(Json(view(&r, id)))
}

#[derive(Deserialize, Default)]
pub struct WriteBody {
    #[serde(default)]
    ai: bool,
}

pub async fn write(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, body: Option<Json<WriteBody>>) -> ApiResult<Json<Value>> {
    let want_ai = body.map(|b| b.0.ai).unwrap_or(false);
    let job: Option<(String, String, Vec<String>)> = sqlx::query_as(
        "SELECT j.title, c.name, j.skills FROM applications a JOIN jobs j ON j.id = a.job_id \
           JOIN companies c ON c.id = j.company_id WHERE a.id = $1 AND a.user_id = $2",
    )
    .bind(id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?;
    let Some((title, company, job_skills)) = job else {
        return Err(AppError::NotFound("Application not found".into()));
    };
    let pack = build_pack(&state, user.id, id).await?;
    let v = |k: &str| pack.value(k).unwrap_or_default().to_string();
    let (name, role, experience, current_company) = (v("full_name"), v("role_title"), v("experience"), pack.value("current_company").map(str::to_string));
    if name.trim().is_empty() {
        return Err(AppError::Conflict("Add your name to your profile first.".into()));
    }
    // Job skills the candidate has (profile and resume), never the rest.
    let mine: Vec<String> = sqlx::query_scalar(
        "SELECT unnest(skills) FROM candidate_profiles WHERE user_id = $1 UNION SELECT unnest(extracted_skills) FROM resumes WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    let known = crate::skills::with_implied(&mine.iter().map(|s| crate::skills::key(s)).collect::<std::collections::HashSet<String>>());
    let matched: Vec<String> = job_skills.iter().filter(|s| known.contains(&crate::skills::key(s))).cloned().collect();
    // Their own lines that show the job's skills, from a tailored resume.
    let highlights: Vec<String> = match sqlx::query_scalar::<_, sqlx::types::Json<crate::tailor::Tailored>>(
        "SELECT content FROM tailored_resumes WHERE application_id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?
    {
        Some(t) => t
            .0
            .sections
            .iter()
            .filter(|s| s.kind == "experience" || s.kind == "projects")
            .flat_map(|s| s.entries.iter().flat_map(|e| e.lines.iter()))
            .filter(|l| !l.shows.is_empty())
            .take(2)
            .map(|l| l.original.clone().unwrap_or_else(|| l.text.clone()))
            .collect(),
        None => Vec::new(),
    };
    let facts = Facts { name: &name, role: &role, experience: &experience, current_company: current_company.as_deref(), matched: &matched, highlights: &highlights };
    let jf = JobFacts { title: &title, company: &company, skills: &job_skills };
    let mut middle = cover_letter::template_middle(&facts, &jf);
    let mut used_ai = false;
    let mut vendor = None;
    if want_ai {
        if let Some(ai) = super::agent::ai_for(&state, user.id).await? {
            if crate::audit::count_today(&state.db, user.id, "ai_cover_letter").await? >= crate::tailor::DAILY_TAILOR {
                crate::audit::record(&state.db, user.id, "limit_hit", json!({ "limit": "ai_cover_letter" })).await?;
            } else {
                let all = cover_letter::facts_text(&facts, &jf);
                crate::audit::record(
                    &state.db,
                    user.id,
                    "ai_cover_letter",
                    json!({ "applicationId": id, "sent": ["your role, experience and matching skills", "two of your resume lines", "the job"], "to": ai.vendor() }),
                )
                .await?;
                vendor = Some(ai.vendor());
                let trace = state.observe.trace("write-cover-letter", user.id, Some(id), cover_letter::AI_SYSTEM);
                trace.input(json!({ "matched_skills": matched.len(), "resume_lines": highlights.len() }), &format!("{title} at {company}"));
                match ai.stream(&trace, "generate-letter", cover_letter::AI_SYSTEM, &format!("<facts>\n{all}\n</facts>"), |_| {}).await {
                    Ok(r) if r.stop_reason.as_deref() == Some("end_turn") => {
                        if cover_letter::acceptable_middle(&r.text, &all, &cover_letter::candidate_text(&facts)) {
                            middle = r.text.trim().to_string();
                            used_ai = true;
                            trace.check("check-facts", true, json!({}));
                            trace.finish("used", &middle);
                        } else {
                            tracing::info!("cover letter: AI text failed the check; template used");
                            trace.check("check-facts", false, json!({}));
                            trace.finish("template", "");
                        }
                    }
                    Ok(r) => {
                        trace.finish("failed", "");
                        tracing::info!("cover letter: AI stopped early ({:?})", r.stop_reason);
                    }
                    Err(e) => {
                        trace.finish("failed", "");
                        tracing::warn!("cover letter: AI failed: {e:#}");
                    }
                }
            }
        }
    }
    let text = cover_letter::letter(&facts, &jf, &middle);
    sqlx::query(
        "INSERT INTO cover_letters (application_id, user_id, body, ai, edited) VALUES ($1, $2, $3, $4, false) \
         ON CONFLICT (application_id) DO UPDATE SET body = EXCLUDED.body, ai = EXCLUDED.ai, edited = false, updated_at = now()",
    )
    .bind(id)
    .bind(user.id)
    .bind(&text)
    .bind(used_ai)
    .execute(&state.db)
    .await?;
    crate::audit::record(&state.db, user.id, "cover_letter_written", json!({ "applicationId": id, "company": company, "ai": used_ai, "to": vendor })).await?;
    get(State(state), user, Path(id)).await
}

#[derive(Deserialize)]
pub struct EditBody {
    body: String,
}

/// The candidate's own edits (their words, so no fact check; size limits only).
pub async fn edit(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Json(b): Json<EditBody>) -> ApiResult<Json<Value>> {
    let body = b.body.trim();
    if body.is_empty() || body.chars().count() > 5000 {
        return Err(AppError::Validation([("body".to_string(), "Write the letter (under 5000 characters).".to_string())].into()));
    }
    let n = sqlx::query("UPDATE cover_letters SET body = $3, edited = true, updated_at = now() WHERE application_id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .bind(body)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("No cover letter yet.".into()));
    }
    get(State(state), user, Path(id)).await
}

pub async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    // someone else's application is "not found", as everywhere else; one's
    // own without a letter is already in the state asked for
    let mine: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM applications WHERE id = $1 AND user_id = $2)")
        .bind(id)
        .bind(user.id)
        .fetch_one(&state.db)
        .await?;
    if !mine {
        return Err(AppError::NotFound("Application not found".into()));
    }
    sqlx::query("DELETE FROM cover_letters WHERE application_id = $1 AND user_id = $2").bind(id).bind(user.id).execute(&state.db).await?;
    Ok(Json(json!({ "removed": true })))
}

pub async fn download(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Response> {
    let r = load(&state, user.id, id).await?.ok_or_else(|| AppError::NotFound("No cover letter yet.".into()))?;
    let p: (String, String, String) = sqlx::query_as("SELECT full_name, contact_email, phone FROM candidate_profiles WHERE user_id = $1")
        .bind(user.id)
        .fetch_one(&state.db)
        .await?;
    let contact: Vec<&str> = [p.1.as_str(), p.2.as_str()].into_iter().filter(|s| !s.trim().is_empty()).collect();
    let bytes = crate::docx::letter(&p.0, &contact.join(" · "), &r.body).map_err(AppError::Internal)?;
    let safe: String = p.0.chars().filter(|c| c.is_ascii_alphanumeric() || *c == ' ').collect::<String>().split_whitespace().collect::<Vec<_>>().join("_");
    let file = if safe.is_empty() { "Cover_letter.docx".to_string() } else { format!("{safe}_Cover_letter.docx") };
    Ok((
        [
            (header::CONTENT_TYPE, crate::docx::CONTENT_TYPE.to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{file}\"")),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        bytes,
    )
        .into_response())
}

pub async fn export(state: &AppState, user_id: Uuid) -> ApiResult<Value> {
    let rows: Vec<(Uuid, String, bool, bool, DateTime<Utc>)> =
        sqlx::query_as("SELECT application_id, body, ai, edited, updated_at FROM cover_letters WHERE user_id = $1 ORDER BY updated_at")
            .bind(user_id)
            .fetch_all(&state.db)
            .await?;
    Ok(json!(rows
        .into_iter()
        .map(|(a, b, ai, ed, at)| json!({ "applicationId": a, "body": b, "ai": ai, "edited": ed, "updatedAt": at }))
        .collect::<Vec<_>>()))
}
