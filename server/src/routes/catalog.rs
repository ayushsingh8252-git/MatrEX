use axum::{
    extract::{Path, State},
    Json,
};

use crate::{
    error::{ApiResult, AppError},
    models::{Company, Job, JobRow, COMPANY_COLUMNS, JOB_COLUMNS},
    AppState,
};

pub async fn list_companies(State(state): State<AppState>) -> ApiResult<Json<Vec<Company>>> {
    let rows = sqlx::query_as::<_, Company>(&format!(
        "SELECT {COMPANY_COLUMNS} FROM companies WHERE owner_id IS NULL ORDER BY featured DESC, name"
    ))
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows))
}

pub async fn get_company(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Company>> {
    sqlx::query_as::<_, Company>(&format!(
        "SELECT {COMPANY_COLUMNS} FROM companies WHERE id = $1 AND owner_id IS NULL"
    ))
    .bind(id)
    .fetch_optional(&state.db)
    .await?
    .map(Json)
    .ok_or_else(|| AppError::NotFound("Company not found".into()))
}

pub async fn list_jobs(State(state): State<AppState>) -> ApiResult<Json<Vec<Job>>> {
    let rows = sqlx::query_as::<_, JobRow>(&format!(
        "SELECT {JOB_COLUMNS} FROM jobs WHERE owner_id IS NULL ORDER BY status = 'open' DESC, posted_at DESC"
    ))
    .fetch_all(&state.db)
    .await?;
    Ok(Json(rows.into_iter().map(Job::from).collect()))
}

pub async fn get_job(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> ApiResult<Json<Job>> {
    sqlx::query_as::<_, JobRow>(&format!("SELECT {JOB_COLUMNS} FROM jobs WHERE id = $1 AND owner_id IS NULL"))
        .bind(id)
        .fetch_optional(&state.db)
        .await?
        .map(|r| Json(r.into()))
        .ok_or_else(|| AppError::NotFound("Job not found".into()))
}
