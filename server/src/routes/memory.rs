//! "What MATRIX remembers" (Settings): the candidate sees every fact MATRIX
//! keeps about them, deletes any of it, and marks new features as seen.

use axum::{
    extract::{Path, Query, State},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError},
    memory, AppState,
};

pub async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    Ok(Json(json!({
        "learning": memory::learning_on(&state.db, user.id).await?,
        "facts": memory::facts(&state.db, user.id).await?,
    })))
}

pub async fn forget(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    if !memory::forget(&state.db, user.id, id).await? {
        return Err(AppError::NotFound("That memory no longer exists.".into()));
    }
    crate::audit::record(&state.db, user.id, "memory_forgotten", json!({ "count": 1 })).await?;
    list(State(state), user).await
}

#[derive(Deserialize)]
pub struct KindQuery {
    kind: String,
}

/// Deletes a whole kind at once ("Forget everything learned").
pub async fn forget_kind(State(state): State<AppState>, user: AuthUser, Query(q): Query<KindQuery>) -> ApiResult<Json<Value>> {
    if !["learned", "stated", "goal"].contains(&q.kind.as_str()) {
        return Err(AppError::BadRequest("Unknown kind.".into()));
    }
    let n = memory::forget_kind(&state.db, user.id, &q.kind).await?;
    crate::audit::record(&state.db, user.id, "memory_forgotten", json!({ "count": n, "kind": q.kind })).await?;
    list(State(state), user).await
}

pub async fn seen(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<String>>> {
    Ok(Json(
        sqlx::query_scalar("SELECT feature FROM feature_seen WHERE user_id = $1 ORDER BY seen_at")
            .bind(user.id)
            .fetch_all(&state.db)
            .await?,
    ))
}

pub async fn mark_seen(State(state): State<AppState>, user: AuthUser, Path(feature): Path<String>) -> ApiResult<Json<Vec<String>>> {
    let ok = !feature.is_empty() && feature.len() <= 40 && feature.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !ok {
        return Err(AppError::BadRequest("Unknown feature.".into()));
    }
    sqlx::query("INSERT INTO feature_seen (user_id, feature) VALUES ($1, $2) ON CONFLICT DO NOTHING")
        .bind(user.id)
        .bind(&feature)
        .execute(&state.db)
        .await?;
    seen(State(state), user).await
}

#[derive(Deserialize)]
pub struct ImpressionsBody {
    #[serde(default)]
    surface: String,
    /// Jobs shown in a list.
    #[serde(default)]
    shown: Vec<String>,
    /// Jobs whose page was opened.
    #[serde(default)]
    opened: Vec<String>,
}

/// Which jobs the candidate saw and opened, for learning which ones they
/// keep skipping. Recorded only while learning is on; one row per job per day.
pub async fn impressions(State(state): State<AppState>, user: AuthUser, Json(b): Json<ImpressionsBody>) -> ApiResult<Json<Value>> {
    if !memory::learning_on(&state.db, user.id).await? {
        return Ok(Json(json!({ "recorded": false })));
    }
    let surface: String = b.surface.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').take(20).collect();
    let surface = if surface.is_empty() { "list".to_string() } else { surface };
    let shown: Vec<String> = b.shown.into_iter().filter(|j| j.len() <= 120).take(100).collect();
    let opened: Vec<String> = b.opened.into_iter().filter(|j| j.len() <= 120).take(20).collect();
    // Unknown job ids are skipped by the join.
    sqlx::query(
        "INSERT INTO job_impressions (user_id, job_id, surface) SELECT $1, j.id, $3 FROM jobs j WHERE j.id = ANY($2) \
         ON CONFLICT (user_id, job_id, day) DO UPDATE SET shown = job_impressions.shown + 1",
    )
    .bind(user.id)
    .bind(&shown)
    .bind(&surface)
    .execute(&state.db)
    .await?;
    sqlx::query(
        "INSERT INTO job_impressions (user_id, job_id, surface, shown, opened) SELECT $1, j.id, 'detail', 0, true FROM jobs j WHERE j.id = ANY($2) \
         ON CONFLICT (user_id, job_id, day) DO UPDATE SET opened = true",
    )
    .bind(user.id)
    .bind(&opened)
    .execute(&state.db)
    .await?;
    Ok(Json(json!({ "recorded": true })))
}
