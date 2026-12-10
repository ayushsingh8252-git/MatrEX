//! The resume check, the structured resume (with consent), and resumes
//! tailored per application.

use std::collections::HashMap;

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

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError},
    resume_doc::{self, Section},
    resume_parse::Text,
    tailor, AppState,
};

/// (name, content type, storage key)
async fn resume_file(state: &AppState, user_id: Uuid) -> ApiResult<Option<(String, String, Vec<u8>)>> {
    let row: Option<(String, String, String)> =
        sqlx::query_as("SELECT original_name, content_type, storage_key FROM resumes WHERE user_id = $1")
            .bind(user_id)
            .fetch_optional(&state.db)
            .await?;
    let Some((name, kind, key)) = row else { return Ok(None) };
    Ok(tokio::fs::read(state.config.upload_dir.join(key)).await.ok().map(|b| (name, kind, b)))
}

/* ------------------------------------------------------------ the check */

pub async fn check(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let Some((_, kind, bytes)) = resume_file(&state, user.id).await? else {
        return Err(AppError::NotFound("Upload your resume first.".into()));
    };
    let text = match crate::resume_parse::read_text(bytes.clone(), kind.clone()).await {
        Text::Read(t) => Some(t),
        _ => None,
    };
    // Skills the best matches ask for and the candidate lacks, most common first.
    let mut scored = super::discovery::score_open_jobs(&state.db, user.id).await?;
    scored.retain(|(_, m)| !m.hidden);
    scored.sort_by_key(|(_, m)| std::cmp::Reverse(m.score));
    let mut freq: HashMap<String, usize> = HashMap::new();
    for (_, m) in scored.iter().take(20) {
        for s in &m.missing_skills {
            *freq.entry(s.clone()).or_default() += 1;
        }
    }
    let mut missing: Vec<(String, usize)> = freq.into_iter().filter(|(_, n)| *n >= 2).collect();
    missing.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let missing: Vec<String> = missing.into_iter().map(|(s, _)| s).collect();
    let report = crate::resume_check::run(&bytes, &kind, text.as_deref(), &missing);
    Ok(Json(serde_json::to_value(report).map_err(|e| AppError::Internal(e.into()))?))
}

/* --------------------------------------------- the structured resume */

async fn keep_text(state: &AppState, user_id: Uuid) -> ApiResult<bool> {
    Ok(sqlx::query_scalar("SELECT keep_resume_text FROM user_settings WHERE user_id = $1")
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?
        .unwrap_or(false))
}

/// The candidate's sections, read from their file on first use (consent needed).
pub async fn load_document(state: &AppState, user_id: Uuid) -> ApiResult<Option<(Vec<Section>, DateTime<Utc>, Option<DateTime<Utc>>)>> {
    if !keep_text(state, user_id).await? {
        return Ok(None);
    }
    let row: Option<(sqlx::types::Json<Vec<Section>>, DateTime<Utc>, Option<DateTime<Utc>>)> =
        sqlx::query_as("SELECT sections, parsed_at, edited_at FROM resume_documents WHERE user_id = $1")
            .bind(user_id)
            .fetch_optional(&state.db)
            .await?;
    if let Some((s, p, e)) = row {
        return Ok(Some((s.0, p, e)));
    }
    let Some((_, kind, bytes)) = resume_file(state, user_id).await? else { return Ok(None) };
    let Text::Read(text) = crate::resume_parse::read_text(bytes, kind).await else { return Ok(None) };
    let sections = resume_doc::structure(&text);
    if sections.is_empty() {
        return Ok(None);
    }
    sqlx::query("INSERT INTO resume_documents (user_id, sections) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING")
        .bind(user_id)
        .bind(sqlx::types::Json(&sections))
        .execute(&state.db)
        .await?;
    Ok(Some((sections, Utc::now(), None)))
}

pub async fn get_document(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let consent = keep_text(&state, user.id).await?;
    let doc = load_document(&state, user.id).await?;
    Ok(Json(json!({
        "consent": consent,
        "sections": doc.as_ref().map(|d| &d.0),
        "parsedAt": doc.as_ref().map(|d| d.1),
        "editedAt": doc.as_ref().and_then(|d| d.2),
    })))
}

#[derive(Deserialize)]
pub struct DocumentBody {
    sections: Vec<Section>,
}

pub async fn put_document(State(state): State<AppState>, user: AuthUser, Json(body): Json<DocumentBody>) -> ApiResult<Json<Value>> {
    if !keep_text(&state, user.id).await? {
        return Err(AppError::Conflict("Turn on \"Keep my resume text\" first.".into()));
    }
    resume_doc::validate(&body.sections).map_err(AppError::BadRequest)?;
    sqlx::query(
        "INSERT INTO resume_documents (user_id, sections, edited_at) VALUES ($1, $2, now()) \
         ON CONFLICT (user_id) DO UPDATE SET sections = EXCLUDED.sections, edited_at = now()",
    )
    .bind(user.id)
    .bind(sqlx::types::Json(&body.sections))
    .execute(&state.db)
    .await?;
    get_document(State(state), user).await
}

/// Called when the consent is withdrawn: the text and everything made from it go.
pub async fn forget_text(state: &AppState, user_id: Uuid) -> ApiResult<()> {
    sqlx::query("DELETE FROM resume_documents WHERE user_id = $1").bind(user_id).execute(&state.db).await?;
    sqlx::query("DELETE FROM tailored_resumes WHERE user_id = $1").bind(user_id).execute(&state.db).await?;
    Ok(())
}

/* ------------------------------------------------- tailored resumes */

#[derive(sqlx::FromRow)]
struct TailoredRow {
    content: sqlx::types::Json<tailor::Tailored>,
    ai_lines: i32,
    chosen: bool,
    created_at: DateTime<Utc>,
}

fn view(r: &TailoredRow, application_id: Uuid) -> Value {
    json!({
        "applicationId": application_id,
        "content": r.content.0,
        "aiLines": r.ai_lines,
        "chosen": r.chosen,
        "createdAt": r.created_at,
    })
}

async fn load_tailored(state: &AppState, user_id: Uuid, application_id: Uuid) -> ApiResult<Option<TailoredRow>> {
    Ok(sqlx::query_as("SELECT content, ai_lines, chosen, created_at FROM tailored_resumes WHERE application_id = $1 AND user_id = $2")
        .bind(application_id)
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?)
}

pub async fn get_tailored(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let row = load_tailored(&state, user.id, id).await?.ok_or_else(|| AppError::NotFound("No tailored resume yet.".into()))?;
    Ok(Json(view(&row, id)))
}

#[derive(Deserialize, Default)]
pub struct TailorBody {
    /// Let AI rephrase the strongest lines (needs AI help turned on).
    #[serde(default)]
    ai: bool,
}

pub async fn make_tailored(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    body: Option<Json<TailorBody>>,
) -> ApiResult<Json<Value>> {
    let want_ai = body.map(|b| b.0.ai).unwrap_or(false);
    let job: Option<(String, String, Vec<String>, String)> = sqlx::query_as(
        "SELECT j.title, j.summary, j.skills, c.name FROM applications a JOIN jobs j ON j.id = a.job_id \
           JOIN companies c ON c.id = j.company_id WHERE a.id = $1 AND a.user_id = $2",
    )
    .bind(id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?;
    let Some((title, summary, job_skills, company)) = job else {
        return Err(AppError::NotFound("Application not found".into()));
    };
    if !keep_text(&state, user.id).await? {
        return Err(AppError::Conflict("Turn on \"Keep my resume text\" on your Resume page to tailor resumes.".into()));
    }
    let Some((sections, _, _)) = load_document(&state, user.id).await? else {
        return Err(AppError::Conflict("MATRIX couldn't read your resume's sections. Upload a PDF or DOCX with text in it.".into()));
    };
    type P = (String, String, String, String, Option<String>, String, Vec<String>);
    let (name, email, phone, city, headline, role, profile_skills): P = sqlx::query_as(
        "SELECT full_name, contact_email, phone, current_location, headline, role_title, skills FROM candidate_profiles WHERE user_id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;
    let resume_skills: Vec<String> = sqlx::query_scalar("SELECT unnest(extracted_skills) FROM resumes WHERE user_id = $1")
        .bind(user.id)
        .fetch_all(&state.db)
        .await?;
    let candidate_skills: Vec<String> = profile_skills.into_iter().chain(resume_skills).collect();

    let info = tailor::JobInfo { title: &title, skills: &job_skills, summary: &summary };
    let mut t = tailor::by_rules(&sections, &candidate_skills, &info);

    let mut ai_lines = 0usize;
    let mut ai_vendor = None;
    if want_ai {
        if let Some(ai) = super::agent::ai_for(&state, user.id).await? {
            if crate::audit::count_today(&state.db, user.id, "ai_tailor").await? >= tailor::DAILY_TAILOR {
                crate::audit::record(&state.db, user.id, "limit_hit", json!({ "limit": "ai_tailor" })).await?;
            } else {
                let asked = tailor::rephrase_candidates(&t, 8);
                if !asked.is_empty() {
                    crate::audit::record(
                        &state.db,
                        user.id,
                        "ai_tailor",
                        json!({ "applicationId": id, "lines": asked.len(), "sent": ["resume lines (no contact details)", "the job's title and skills"], "to": ai.vendor() }),
                    )
                    .await?;
                    match ai.stream(tailor::AI_SYSTEM, &tailor::ai_prompt(&asked, &info), |_| {}).await {
                        Ok(r) if r.stop_reason.as_deref() == Some("end_turn") => ai_lines = tailor::apply_ai(&mut t, &r.text, &asked),
                        Ok(r) => tracing::info!("tailor: AI stopped early ({:?})", r.stop_reason),
                        Err(e) => tracing::warn!("tailor: AI failed: {e:#}"),
                    }
                    ai_vendor = Some(ai.vendor());
                }
            }
        }
    }

    let contact: Vec<&str> = [email.as_str(), phone.as_str(), city.as_str()].into_iter().filter(|s| !s.trim().is_empty()).collect();
    let headline = headline.filter(|h| !h.trim().is_empty()).unwrap_or(role);
    let docx = crate::docx::build(&name, &contact.join(" · "), &headline, &tailor::to_sections(&t)).map_err(AppError::Internal)?;
    sqlx::query(
        "INSERT INTO tailored_resumes (application_id, user_id, content, docx, ai_lines) VALUES ($1, $2, $3, $4, $5) \
         ON CONFLICT (application_id) DO UPDATE SET content = EXCLUDED.content, docx = EXCLUDED.docx, ai_lines = EXCLUDED.ai_lines, created_at = now()",
    )
    .bind(id)
    .bind(user.id)
    .bind(sqlx::types::Json(&t))
    .bind(&docx)
    .bind(ai_lines as i32)
    .execute(&state.db)
    .await?;
    crate::audit::record(
        &state.db,
        user.id,
        "resume_tailored",
        json!({ "applicationId": id, "company": company, "aiLines": ai_lines, "to": ai_vendor }),
    )
    .await?;
    let row = load_tailored(&state, user.id, id).await?.expect("just saved");
    Ok(Json(view(&row, id)))
}

#[derive(Deserialize)]
pub struct ChooseBody {
    chosen: bool,
}

/// Use the tailored resume for this application (or go back to the uploaded one).
pub async fn choose(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Json(b): Json<ChooseBody>) -> ApiResult<Json<Value>> {
    let n = sqlx::query("UPDATE tailored_resumes SET chosen = $3 WHERE application_id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .bind(b.chosen)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("No tailored resume yet.".into()));
    }
    get_tailored(State(state), user, Path(id)).await
}

fn file_name(name: &str, company: &str) -> String {
    let clean = |s: &str| s.chars().filter(|c| c.is_ascii_alphanumeric() || *c == ' ').collect::<String>().split_whitespace().collect::<Vec<_>>().join("_");
    let n = clean(name);
    let c = clean(company);
    match (n.is_empty(), c.is_empty()) {
        (false, false) => format!("{n}_Resume_{c}.docx"),
        (false, true) => format!("{n}_Resume.docx"),
        _ => "Resume.docx".into(),
    }
}

/// The resume to send for an application: the tailored one when chosen,
/// otherwise the uploaded file. (name, content type, bytes)
pub async fn file_for(state: &AppState, user_id: Uuid, application_id: Option<Uuid>) -> ApiResult<Option<(String, String, Vec<u8>)>> {
    if let Some(app) = application_id {
        let row: Option<(Vec<u8>, String, String)> = sqlx::query_as(
            "SELECT t.docx, p.full_name, c.name FROM tailored_resumes t \
               JOIN applications a ON a.id = t.application_id JOIN jobs j ON j.id = a.job_id JOIN companies c ON c.id = j.company_id \
               JOIN candidate_profiles p ON p.user_id = t.user_id \
             WHERE t.application_id = $1 AND t.user_id = $2 AND t.chosen",
        )
        .bind(app)
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?;
        if let Some((bytes, name, company)) = row {
            return Ok(Some((file_name(&name, &company), crate::docx::CONTENT_TYPE.to_string(), bytes)));
        }
    }
    resume_file(state, user_id).await
}

pub async fn download(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Response> {
    let row: Option<(Vec<u8>, String, String)> = sqlx::query_as(
        "SELECT t.docx, p.full_name, c.name FROM tailored_resumes t \
           JOIN applications a ON a.id = t.application_id JOIN jobs j ON j.id = a.job_id JOIN companies c ON c.id = j.company_id \
           JOIN candidate_profiles p ON p.user_id = t.user_id WHERE t.application_id = $1 AND t.user_id = $2",
    )
    .bind(id)
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?;
    let (bytes, name, company) = row.ok_or_else(|| AppError::NotFound("No tailored resume yet.".into()))?;
    Ok((
        [
            (header::CONTENT_TYPE, crate::docx::CONTENT_TYPE.to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{}\"", file_name(&name, &company))),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
        ],
        bytes,
    )
        .into_response())
}

/// For the data export: tailored resumes without the file bytes.
pub async fn export(state: &AppState, user_id: Uuid) -> ApiResult<Value> {
    let rows: Vec<(Uuid, sqlx::types::Json<Value>, bool, DateTime<Utc>)> =
        sqlx::query_as("SELECT application_id, content, chosen, created_at FROM tailored_resumes WHERE user_id = $1 ORDER BY created_at")
            .bind(user_id)
            .fetch_all(&state.db)
            .await?;
    let doc: Option<sqlx::types::Json<Value>> = sqlx::query_scalar("SELECT sections FROM resume_documents WHERE user_id = $1")
        .bind(user_id)
        .fetch_optional(&state.db)
        .await?;
    Ok(json!({
        "resumeSections": doc.map(|d| d.0),
        "tailoredResumes": rows.into_iter().map(|(a, c, ch, at)| json!({ "applicationId": a, "content": c.0, "chosen": ch, "createdAt": at })).collect::<Vec<_>>(),
    }))
}
