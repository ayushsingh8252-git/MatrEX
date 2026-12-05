//! Application tracker. In Phase 2a nothing is sent to employers: candidates
//! create a workspace per role and record their own progress.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError, Validator},
    models::{status_note, Application, ApplicationEvent, APPLICATION_STATUSES},
    AppState,
};

type AppRow = (
    Uuid,
    String,
    String,
    String,
    DateTime<Utc>,
    DateTime<Utc>,
    Option<DateTime<Utc>>,
);

const APP_SELECT: &str =
    "SELECT a.id, a.job_id, j.company_id, a.status, a.created_at, a.updated_at, a.applied_at \
     FROM applications a JOIN jobs j ON j.id = a.job_id";

async fn attach_events(state: &AppState, rows: Vec<AppRow>) -> ApiResult<Vec<Application>> {
    let ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    let events: Vec<(Uuid, String, DateTime<Utc>, String)> = sqlx::query_as(
        "SELECT application_id, status, at, note FROM application_events WHERE application_id = ANY($1) ORDER BY at, id",
    )
    .bind(&ids)
    .fetch_all(&state.db)
    .await?;
    Ok(rows
        .into_iter()
        .map(
            |(id, job_id, company_id, status, created_at, updated_at, applied_at)| Application {
                timeline: events
                    .iter()
                    .filter(|e| e.0 == id)
                    .map(|e| ApplicationEvent {
                        status: e.1.clone(),
                        at: e.2,
                        note: e.3.clone(),
                    })
                    .collect(),
                id,
                job_id,
                company_id,
                status,
                created_at,
                updated_at,
                applied_at,
                is_demo: false,
            },
        )
        .collect())
}

pub async fn load_applications(state: &AppState, user_id: Uuid) -> ApiResult<Vec<Application>> {
    let rows: Vec<AppRow> = sqlx::query_as(&format!(
        "{APP_SELECT} WHERE a.user_id = $1 ORDER BY a.updated_at DESC"
    ))
    .bind(user_id)
    .fetch_all(&state.db)
    .await?;
    attach_events(state, rows).await
}

async fn load_one(state: &AppState, user_id: Uuid, id: Uuid) -> ApiResult<Application> {
    let rows: Vec<AppRow> =
        sqlx::query_as(&format!("{APP_SELECT} WHERE a.user_id = $1 AND a.id = $2"))
            .bind(user_id)
            .bind(id)
            .fetch_all(&state.db)
            .await?;
    attach_events(state, rows)
        .await?
        .pop()
        .ok_or_else(|| AppError::NotFound("Application not found".into()))
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<Application>>> {
    Ok(Json(load_applications(&state, user.id).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateBody {
    job_id: String,
}

/// Creates a "Prepared" workspace for a job (idempotent per job).
pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreateBody>,
) -> ApiResult<(StatusCode, Json<Application>)> {
    let job_exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM jobs WHERE id = $1)")
        .bind(&body.job_id)
        .fetch_one(&state.db)
        .await?;
    if !job_exists {
        return Err(AppError::NotFound("Job not found".into()));
    }
    let mut tx = state.db.begin().await?;
    let new_id = Uuid::new_v4();
    let inserted: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO applications (id, user_id, job_id, status) VALUES ($1, $2, $3, 'Prepared') \
         ON CONFLICT (user_id, job_id) DO NOTHING RETURNING id",
    )
    .bind(new_id)
    .bind(user.id)
    .bind(&body.job_id)
    .fetch_optional(&mut *tx)
    .await?;
    let (id, status) = match inserted {
        Some(id) => {
            sqlx::query("INSERT INTO application_events (application_id, status, note) VALUES ($1, 'Prepared', $2)")
                .bind(id)
                .bind(status_note("Prepared"))
                .execute(&mut *tx)
                .await?;
            (id, StatusCode::CREATED)
        }
        None => {
            let id: Uuid = sqlx::query_scalar(
                "SELECT id FROM applications WHERE user_id = $1 AND job_id = $2",
            )
            .bind(user.id)
            .bind(&body.job_id)
            .fetch_one(&mut *tx)
            .await?;
            (id, StatusCode::OK)
        }
    };
    tx.commit().await?;
    Ok((status, Json(load_one(&state, user.id, id).await?)))
}

#[derive(Deserialize)]
pub struct UpdateBody {
    status: String,
    note: Option<String>,
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateBody>,
) -> ApiResult<Json<Application>> {
    let note = body
        .note
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty());
    Validator::default()
        .check(
            APPLICATION_STATUSES.contains(&body.status.as_str()),
            "status",
            "Unknown status.",
        )
        .check(
            note.as_ref().is_none_or(|n| n.chars().count() <= 500),
            "note",
            "Keep notes under 500 characters.",
        )
        .finish()?;

    let mut tx = state.db.begin().await?;
    let current: Option<String> = sqlx::query_scalar(
        "SELECT status FROM applications WHERE id = $1 AND user_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(user.id)
    .fetch_optional(&mut *tx)
    .await?;
    let current = current.ok_or_else(|| AppError::NotFound("Application not found".into()))?;
    if current != body.status {
        sqlx::query(
            "UPDATE applications SET status = $2, updated_at = now(), \
               applied_at = CASE WHEN $2 = 'Submitted' THEN COALESCE(applied_at, now()) ELSE applied_at END \
             WHERE id = $1",
        )
        .bind(id)
        .bind(&body.status)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO application_events (application_id, status, note) VALUES ($1, $2, $3)",
        )
        .bind(id)
        .bind(&body.status)
        .bind(note.as_deref().unwrap_or(status_note(&body.status)))
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(Json(load_one(&state, user.id, id).await?))
}

pub async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let res = sqlx::query("DELETE FROM applications WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .execute(&state.db)
        .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Application not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}
