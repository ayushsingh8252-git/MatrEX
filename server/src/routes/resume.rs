//! Resume upload / download / delete. Files are stored privately in
//! `UPLOAD_DIR` under a random key. On upload the text is read once to find
//! skills (PDF and DOCX); only the skill names are kept.

use axum::{
    extract::{Multipart, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::account::load_candidate;
use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError},
    models::Candidate,
    AppState,
};

pub const MAX_BYTES: usize = 5 * 1024 * 1024;

/// Detects the document type from its first bytes — the browser-supplied
/// content type and extension are not trusted on their own.
fn sniff(bytes: &[u8], name: &str) -> Option<&'static str> {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "pdf" if bytes.starts_with(b"%PDF-") => Some("application/pdf"),
        "docx" if bytes.starts_with(b"PK\x03\x04") => {
            Some("application/vnd.openxmlformats-officedocument.wordprocessingml.document")
        }
        "doc" if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) => {
            Some("application/msword")
        }
        _ => None,
    }
}

fn clean_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or(raw);
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && *c != '"')
        .take(120)
        .collect();
    if cleaned.trim().is_empty() {
        "resume".into()
    } else {
        cleaned.trim().to_string()
    }
}

pub async fn upload(
    State(state): State<AppState>,
    user: AuthUser,
    mut multipart: Multipart,
) -> ApiResult<Json<Candidate>> {
    let mut file: Option<(String, Vec<u8>)> = None;
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|_| AppError::BadRequest("Could not read the upload. Please try again.".into()))?
    {
        if field.name() == Some("file") {
            let name = clean_name(field.file_name().unwrap_or("resume"));
            let bytes = field
                .bytes()
                .await
                .map_err(|_| AppError::PayloadTooLarge("File is larger than 5 MB.".into()))?;
            file = Some((name, bytes.to_vec()));
            break;
        }
    }
    let (name, bytes) =
        file.ok_or_else(|| AppError::BadRequest("Attach a file in the \"file\" field.".into()))?;
    if bytes.len() > MAX_BYTES {
        return Err(AppError::PayloadTooLarge(
            "File is larger than 5 MB.".into(),
        ));
    }
    if bytes.is_empty() {
        return Err(AppError::BadRequest("The file is empty.".into()));
    }
    store(&state, user.id, &name, bytes).await?;
    Ok(Json(load_candidate(&state, user.id).await?))
}

/// What was read from a stored resume.
pub struct StoredResume {
    /// parsed | unsupported | failed
    pub parse_status: &'static str,
    pub skills: Vec<String>,
}

/// Checks, stores and reads a resume for a user, replacing any earlier one.
/// Shared by the website upload and the Telegram bot.
pub async fn store(
    state: &AppState,
    user_id: Uuid,
    name: &str,
    bytes: Vec<u8>,
) -> ApiResult<StoredResume> {
    if bytes.len() > MAX_BYTES {
        return Err(AppError::PayloadTooLarge("File is larger than 5 MB.".into()));
    }
    if bytes.is_empty() {
        return Err(AppError::BadRequest("The file is empty.".into()));
    }
    let name = clean_name(name);
    let content_type = sniff(&bytes, &name).ok_or_else(|| {
        AppError::UnsupportedMedia(
            "Please upload a PDF or Word document (.pdf, .doc, .docx).".into(),
        )
    })?;

    let key = Uuid::new_v4().to_string();
    let path = state.config.upload_dir.join(&key);
    tokio::fs::write(&path, &bytes).await?;
    let digest = hex::encode(Sha256::digest(&bytes));

    let previous: Option<String> =
        sqlx::query_scalar("SELECT storage_key FROM resumes WHERE user_id = $1")
            .bind(user_id)
            .fetch_optional(&state.db)
            .await?;
    let saved = sqlx::query(
        "INSERT INTO resumes (id, user_id, original_name, content_type, size_bytes, sha256, storage_key)          VALUES ($1, $2, $3, $4, $5, $6, $7)          ON CONFLICT (user_id) DO UPDATE SET id = EXCLUDED.id, original_name = EXCLUDED.original_name,            content_type = EXCLUDED.content_type, size_bytes = EXCLUDED.size_bytes, sha256 = EXCLUDED.sha256,            storage_key = EXCLUDED.storage_key, uploaded_at = now()",
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(&name)
    .bind(content_type)
    .bind(bytes.len() as i64)
    .bind(&digest)
    .bind(&key)
    .execute(&state.db)
    .await;
    if let Err(e) = saved {
        let _ = tokio::fs::remove_file(&path).await;
        return Err(e.into());
    }
    if let Some(old) = previous {
        let _ = tokio::fs::remove_file(state.config.upload_dir.join(old)).await;
    }
    // The sections are read again from the new file on next use.
    sqlx::query("DELETE FROM resume_documents WHERE user_id = $1").bind(user_id).execute(&state.db).await?;

    let parsed = crate::resume_parse::parse(bytes, content_type.to_string()).await;
    sqlx::query("UPDATE resumes SET parse_status = $2, extracted_skills = $3 WHERE user_id = $1")
        .bind(user_id)
        .bind(parsed.status)
        .bind(&parsed.skills)
        .execute(&state.db)
        .await?;
    Ok(StoredResume {
        parse_status: parsed.status,
        skills: parsed.skills,
    })
}

pub async fn download(State(state): State<AppState>, user: AuthUser) -> ApiResult<Response> {
    file_response(&state, user.id).await
}

/// The candidate's resume file as a download (also used by the extension).
pub async fn file_response(state: &AppState, user_id: Uuid) -> ApiResult<Response> {
    let row: Option<(String, String, String)> = sqlx::query_as(
        "SELECT original_name, content_type, storage_key FROM resumes WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?;
    let (name, content_type, key) =
        row.ok_or_else(|| AppError::NotFound("No resume uploaded".into()))?;
    let bytes = tokio::fs::read(state.config.upload_dir.join(key))
        .await
        .map_err(|_| {
            AppError::NotFound("Resume file is missing. Please upload it again.".into())
        })?;
    let ascii: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_graphic() || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    Ok((
        [
            (header::CONTENT_TYPE, content_type),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{ascii}\""),
            ),
            (header::CACHE_CONTROL, "private, no-store".to_string()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
        ],
        bytes,
    )
        .into_response())
}

pub async fn delete_file_for(state: &AppState, user_id: Uuid) -> ApiResult<bool> {
    let key: Option<String> =
        sqlx::query_scalar("DELETE FROM resumes WHERE user_id = $1 RETURNING storage_key")
            .bind(user_id)
            .fetch_optional(&state.db)
            .await?;
    if let Some(key) = &key {
        let _ = tokio::fs::remove_file(state.config.upload_dir.join(key)).await;
    }
    // Everything made from the resume goes with it.
    super::tailor::forget_text(state, user_id).await?;
    Ok(key.is_some())
}

pub async fn remove(State(state): State<AppState>, user: AuthUser) -> ApiResult<impl IntoResponse> {
    delete_file_for(&state, user.id).await?;
    Ok((StatusCode::OK, Json(load_candidate(&state, user.id).await?)))
}
