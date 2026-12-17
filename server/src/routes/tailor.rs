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
    resume_review,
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
    let missing = best_match_missing(&state, user.id).await?;
    let report = crate::resume_check::run(&bytes, &kind, text.as_deref(), &missing);
    Ok(Json(serde_json::to_value(report).map_err(|e| AppError::Internal(e.into()))?))
}

/// Skills the best matches ask for and the candidate lacks, most common first.
async fn best_match_missing(state: &AppState, user_id: Uuid) -> ApiResult<Vec<String>> {
    let mut scored = super::discovery::score_open_jobs(&state.db, user_id).await?;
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
    Ok(missing.into_iter().map(|(s, _)| s).collect())
}

/* ------------------------------------------- the review while editing */

#[derive(Deserialize, Default)]
pub struct ReviewBody {
    /// The edited sections; without them the uploaded file is reviewed.
    #[serde(default)]
    sections: Option<Vec<Section>>,
}

/// ATS score, slop rate and what to add, for the uploaded file or an edited
/// version of it. Rules only, and nothing is stored.
pub async fn review(State(state): State<AppState>, user: AuthUser, Json(body): Json<ReviewBody>) -> ApiResult<Json<Value>> {
    let Some((_, kind, bytes)) = resume_file(&state, user.id).await? else {
        return Err(AppError::NotFound("Upload your resume first.".into()));
    };
    let text = match crate::resume_parse::read_text(bytes.clone(), kind.clone()).await {
        Text::Read(t) => Some(t),
        _ => None,
    };
    let missing = best_match_missing(&state, user.id).await?;
    let links = links_for(&state, user.id, text.as_deref()).await?;
    let (ats, sections) = match body.sections {
        Some(sections) => {
            resume_doc::validate(&sections).map_err(AppError::BadRequest)?;
            let docx = build_docx(&state, user.id, &sections).await?;
            let read = crate::resume_parse::docx_text(&docx).map_err(AppError::Internal)?;
            (crate::resume_check::run(&docx, crate::docx::CONTENT_TYPE, Some(&read), &missing), sections)
        }
        None => (
            crate::resume_check::run(&bytes, &kind, text.as_deref(), &missing),
            text.as_deref().map(resume_doc::structure).unwrap_or_default(),
        ),
    };
    let suggestions = if sections.is_empty() { Vec::new() } else { resume_review::suggestions(&sections, &links, &ats.missing_keywords) };
    Ok(Json(json!({
        "slop": resume_review::slop(&sections),
        "suggestions": suggestions,
        "links": links.iter().map(|(k, l)| json!({ "key": k, "url": l })).collect::<Vec<_>>(),
        "ats": ats,
    })))
}

#[derive(Deserialize)]
pub struct SuggestBody {
    sections: Vec<Section>,
}

/// AI suggestions for the edited resume: checked rewrites, and ideas for
/// true things to add. Nothing is changed or stored.
pub async fn suggest(State(state): State<AppState>, user: AuthUser, Json(body): Json<SuggestBody>) -> ApiResult<Json<Value>> {
    if !keep_text(&state, user.id).await? {
        return Err(AppError::Conflict("Turn on \"Keep my resume text\" first.".into()));
    }
    resume_doc::validate(&body.sections).map_err(AppError::BadRequest)?;
    let sections = body.sections;
    if sections.iter().flat_map(|s| &s.entries).all(|e| e.bullets.is_empty()) {
        return Err(AppError::BadRequest("Add a few lines first.".into()));
    }
    let Some(ai) = super::agent::ai_for(&state, user.id).await? else {
        return Err(AppError::Conflict("Turn on AI help in Settings to get AI suggestions.".into()));
    };
    if crate::audit::count_today(&state.db, user.id, "ai_resume_review").await? >= resume_review::DAILY_SUGGEST {
        crate::audit::record(&state.db, user.id, "limit_hit", json!({ "limit": "ai_resume_review" })).await?;
        return Err(AppError::TooManyRequests(format!("You can ask for AI suggestions {} times a day. Try again tomorrow.", resume_review::DAILY_SUGGEST)));
    }
    let role: String = sqlx::query_scalar("SELECT role_title FROM candidate_profiles WHERE user_id = $1").bind(user.id).fetch_one(&state.db).await?;
    let have: std::collections::HashSet<String> = crate::skills::extract(&resume_doc::all_text(&sections)).iter().map(|s| crate::skills::key(s)).collect();
    let missing: Vec<String> = best_match_missing(&state, user.id).await?.into_iter().filter(|s| !have.contains(&crate::skills::key(s))).take(6).collect();
    let weak = resume_review::weak_lines(&sections);
    let lines: usize = sections.iter().flat_map(|s| &s.entries).map(|e| e.bullets.len()).sum();
    crate::audit::record(
        &state.db,
        user.id,
        "ai_resume_review",
        json!({ "lines": lines, "sent": ["your resume's lines (no contact details or links)", "your target role"], "to": ai.vendor() }),
    )
    .await?;
    let trace = state.observe.trace("review-resume", user.id, None, resume_review::SYSTEM);
    trace.input(json!({ "lines": lines, "weak": weak.len() }), &role);
    let reply = ai
        .stream(&trace, "generate-suggestions", resume_review::SYSTEM, &resume_review::prompt(&sections, &weak, &missing, &role), |_| {})
        .await
        .map_err(|e| {
            trace.finish("failed", "");
            tracing::warn!("resume review: AI failed: {e:#}");
            AppError::Conflict("The AI is busy right now. Try again in a minute.".into())
        })?;
    let Some(v) = crate::llm::parse_json_object(&reply.text).filter(|_| reply.stop_reason.as_deref() == Some("end_turn")) else {
        trace.finish("failed", "");
        return Err(AppError::Conflict("The AI's answer couldn't be used. Try again.".into()));
    };
    let (rewrites, ideas, refused) = resume_review::read_reply(&sections, &weak, &v);
    trace.check("check-suggestions", refused == 0, json!({ "rewrites": rewrites.len(), "ideas": ideas.len(), "refused": refused }));
    trace.finish(if rewrites.is_empty() && ideas.is_empty() { "no_change" } else { "proposed" }, &reply.text);
    Ok(Json(json!({ "rewrites": rewrites, "ideas": ideas, "refused": refused })))
}

/// The saved resume text as a Word file.
pub async fn document_file(State(state): State<AppState>, user: AuthUser) -> ApiResult<Response> {
    let Some((sections, _, _)) = load_document(&state, user.id).await? else {
        return Err(AppError::NotFound("There's no resume text to download yet.".into()));
    };
    let bytes = build_docx(&state, user.id, &sections).await?;
    let name: String = sqlx::query_scalar("SELECT full_name FROM candidate_profiles WHERE user_id = $1").bind(user.id).fetch_one(&state.db).await?;
    Ok(word_file(bytes, &file_name(&name, "")))
}

/// Forgets the edits and reads the uploaded file again.
pub async fn reread_document(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    if !keep_text(&state, user.id).await? {
        return Err(AppError::Conflict("Turn on \"Keep my resume text\" first.".into()));
    }
    sqlx::query("DELETE FROM resume_documents WHERE user_id = $1").bind(user.id).execute(&state.db).await?;
    get_document(State(state), user).await
}

fn word_file(bytes: Vec<u8>, name: &str) -> Response {
    (
        [
            (header::CONTENT_TYPE, crate::docx::CONTENT_TYPE.to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{name}\"")),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
        ],
        bytes,
    )
        .into_response()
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
    proposal: Option<sqlx::types::Json<crate::tailor_change::Proposal>>,
    ai_lines: i32,
    chosen: bool,
    created_at: DateTime<Utc>,
    /// The resume's text changed (or was read again) after this was made.
    stale: bool,
}

fn view(r: &TailoredRow, application_id: Uuid) -> Value {
    json!({
        "applicationId": application_id,
        "content": r.content.0,
        "aiLines": r.ai_lines,
        "chosen": r.chosen,
        "createdAt": r.created_at,
        "stale": r.stale,
        "proposal": r.proposal.as_ref().map(|p| &p.0),
    })
}

async fn load_tailored(state: &AppState, user_id: Uuid, application_id: Uuid) -> ApiResult<Option<TailoredRow>> {
    Ok(sqlx::query_as(
        "SELECT t.content, t.proposal, t.ai_lines, t.chosen, t.created_at, \
           t.created_at < COALESCE(GREATEST(d.parsed_at, d.edited_at), now()) AS stale \
         FROM tailored_resumes t LEFT JOIN resume_documents d ON d.user_id = t.user_id \
         WHERE t.application_id = $1 AND t.user_id = $2",
    )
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
    let profile_skills: Vec<String> =
        sqlx::query_scalar("SELECT skills FROM candidate_profiles WHERE user_id = $1").bind(user.id).fetch_one(&state.db).await?;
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
                    let trace = state.observe.trace("tailor-resume", user.id, Some(id), tailor::AI_SYSTEM);
                    trace.input(json!({ "lines": asked.len() }), &title);
                    match ai.stream(&trace, "generate-rephrased-lines", tailor::AI_SYSTEM, &tailor::ai_prompt(&asked, &info), |_| {}).await {
                        Ok(r) if r.stop_reason.as_deref() == Some("end_turn") => {
                            ai_lines = tailor::apply_ai(&mut t, &r.text, &asked);
                            trace.check("check-lines", ai_lines > 0, json!({ "asked": asked.len(), "used": ai_lines }));
                            trace.finish(if ai_lines > 0 { "used" } else { "rejected" }, &r.text);
                        }
                        Ok(r) => {
                            trace.finish("failed", "");
                            tracing::info!("tailor: AI stopped early ({:?})", r.stop_reason);
                        }
                        Err(e) => {
                            trace.finish("failed", "");
                            tracing::warn!("tailor: AI failed: {e:#}");
                        }
                    }
                    ai_vendor = Some(ai.vendor());
                }
            }
        }
    }

    let docx = build_docx(&state, user.id, &tailor::to_sections(&t)).await?;
    sqlx::query(
        "INSERT INTO tailored_resumes (application_id, user_id, content, docx, ai_lines) VALUES ($1, $2, $3, $4, $5) \
         ON CONFLICT (application_id) DO UPDATE SET content = EXCLUDED.content, docx = EXCLUDED.docx, ai_lines = EXCLUDED.ai_lines, \
           proposal = NULL, created_at = now()",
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

/// The Word file for a resume, with the candidate's name, contact
/// line and headline.
async fn build_docx(state: &AppState, user_id: Uuid, sections: &[Section]) -> ApiResult<Vec<u8>> {
    let (name, email, phone, city, headline, role): (String, String, String, String, Option<String>, String) = sqlx::query_as(
        "SELECT full_name, contact_email, phone, current_location, headline, role_title FROM candidate_profiles WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_one(&state.db)
    .await?;
    let text = match resume_file(state, user_id).await? {
        Some((_, kind, bytes)) => match crate::resume_parse::read_text(bytes, kind).await {
            Text::Read(t) => Some(t),
            _ => None,
        },
        None => None,
    };
    let phone = if phone.trim().is_empty() { text.as_deref().and_then(resume_doc::header_phone).unwrap_or_default() } else { phone };
    let contact: Vec<&str> = [email.as_str(), phone.as_str(), city.as_str()].into_iter().filter(|s| !s.trim().is_empty()).collect();
    let headline = headline.filter(|h| !h.trim().is_empty()).unwrap_or(role);
    let links = links_for(state, user_id, text.as_deref()).await?.into_iter().map(|(_, l)| l).collect::<Vec<_>>();
    crate::docx::build(&name, &contact.join("  |  "), &links, &headline, sections).map_err(AppError::Internal)
}

/// The profile links a resume shows, in order: the candidate's saved ones,
/// and those at the top of the resume they uploaded.
async fn links_for(state: &AppState, user_id: Uuid, resume_text: Option<&str>) -> ApiResult<Vec<(String, String)>> {
    let saved: Vec<(String, String)> = sqlx::query_as("SELECT key, answer FROM answer_bank WHERE user_id = $1 AND key = ANY($2)")
        .bind(user_id)
        .bind(LINK_KEYS)
        .fetch_all(&state.db)
        .await?;
    let found = resume_text.map(resume_doc::header_links).unwrap_or_default();
    Ok(LINK_KEYS
        .iter()
        .filter_map(|k| {
            let own = saved.iter().find(|(key, _)| key == k).and_then(|(_, v)| resume_doc::web_address(v));
            let link = own.or_else(|| found.iter().find(|(key, _)| key == k).map(|(_, l)| l.clone()))?;
            Some((k.to_string(), link))
        })
        .collect())
}

const LINK_KEYS: &[&str] = &["linkedin_url", "github_url", "leetcode_url", "portfolio_url"];

#[derive(Deserialize)]
pub struct ChangeBody {
    instruction: String,
}

/// "Change it": asks the AI to edit the tailored resume per the candidate's
/// instruction, checks every edit, and stores the result as a proposal.
pub async fn propose_change(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Json(b): Json<ChangeBody>) -> ApiResult<Json<Value>> {
    use crate::tailor_change::{self as change, MAX_INSTRUCTION};
    let instruction = b.instruction.split_whitespace().collect::<Vec<_>>().join(" ");
    crate::error::Validator::default()
        .check(!instruction.is_empty() && instruction.chars().count() <= MAX_INSTRUCTION, "instruction", "Write what to change, in under 300 characters.")
        .finish()?;
    let row = load_tailored(&state, user.id, id).await?.ok_or_else(|| AppError::NotFound("Make a tailored resume first.".into()))?;
    let Some(ai) = super::agent::ai_for(&state, user.id).await? else {
        return Err(AppError::Conflict("Turn on AI help in Settings to change your resume by instruction.".into()));
    };
    if crate::audit::count_today(&state.db, user.id, "ai_tailor").await? >= tailor::DAILY_TAILOR {
        crate::audit::record(&state.db, user.id, "limit_hit", json!({ "limit": "ai_tailor" })).await?;
        return Err(AppError::TooManyRequests(format!("You can use AI on resumes {} times a day. Try again tomorrow.", tailor::DAILY_TAILOR)));
    }
    let (title, job_skills): (String, Vec<String>) =
        sqlx::query_as("SELECT j.title, j.skills FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.id = $1").bind(id).fetch_one(&state.db).await?;
    crate::audit::record(
        &state.db,
        user.id,
        "ai_tailor",
        json!({ "applicationId": id, "instruction": true, "sent": ["your tailored resume lines (no contact details)", "your instruction", "the job's title and skills"], "to": ai.vendor() }),
    )
    .await?;
    let trace = state.observe.trace("change-resume", user.id, Some(id), change::SYSTEM);
    trace.input(json!({ "instruction_chars": instruction.chars().count() }), &instruction);
    let reply = ai.stream(&trace, "generate-edits", change::SYSTEM, &change::prompt(&row.content.0, &instruction, &title, &job_skills), |_| {}).await.map_err(|e| {
        trace.finish("failed", "");
        tracing::warn!("tailor change: AI failed: {e:#}");
        AppError::Conflict("The AI is busy right now. Try again in a minute.".into())
    })?;
    let Some(v) = crate::llm::parse_json_object(&reply.text).filter(|_| reply.stop_reason.as_deref() == Some("end_turn")) else {
        trace.finish("failed", "");
        return Err(AppError::Conflict("The AI's answer couldn't be used. Try saying it another way.".into()));
    };
    let proposal = change::apply(&row.content.0, &v, &instruction);
    trace.finish(if proposal.changes.is_empty() { "no_change" } else { "proposed" }, &reply.text);
    drop(trace);
    sqlx::query("UPDATE tailored_resumes SET proposal = $3 WHERE application_id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .bind(sqlx::types::Json(&proposal))
        .execute(&state.db)
        .await?;
    Ok(Json(json!(proposal)))
}

/// Keeps the proposal: it becomes the tailored resume (and its Word file).
pub async fn keep_change(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let row = load_tailored(&state, user.id, id).await?.ok_or_else(|| AppError::NotFound("No tailored resume yet.".into()))?;
    let Some(p) = row.proposal else {
        return Err(AppError::Conflict("There's no change waiting to be kept.".into()));
    };
    let t = p.0.content;
    let ai_lines = t.sections.iter().flat_map(|s| &s.entries).flat_map(|e| &e.lines).filter(|l| l.ai).count();
    let docx = build_docx(&state, user.id, &tailor::to_sections(&t)).await?;
    sqlx::query("UPDATE tailored_resumes SET content = $3, docx = $4, ai_lines = $5, proposal = NULL, created_at = now() WHERE application_id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .bind(sqlx::types::Json(&t))
        .bind(&docx)
        .bind(ai_lines as i32)
        .execute(&state.db)
        .await?;
    crate::audit::record(&state.db, user.id, "resume_changed", json!({ "applicationId": id, "changes": p.0.changes.len() })).await?;
    get_tailored(State(state), user, Path(id)).await
}

pub async fn discard_change(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    sqlx::query("UPDATE tailored_resumes SET proposal = NULL WHERE application_id = $1 AND user_id = $2").bind(id).bind(user.id).execute(&state.db).await?;
    get_tailored(State(state), user, Path(id)).await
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

/// The candidate's own upload, when a tailored Word file goes with this
/// application and the upload is a PDF: some forms refuse Word files.
pub async fn other_file(state: &AppState, user_id: Uuid, application_id: Uuid) -> ApiResult<Option<(String, String, Vec<u8>)>> {
    let word = matches!(file_for(state, user_id, Some(application_id)).await?, Some((_, kind, _)) if kind == crate::docx::CONTENT_TYPE);
    if !word {
        return Ok(None);
    }
    Ok(resume_file(state, user_id).await?.filter(|f| f.1 == "application/pdf"))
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
    Ok(word_file(bytes, &file_name(&name, &company)))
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
