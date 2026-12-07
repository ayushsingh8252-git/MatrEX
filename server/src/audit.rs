//! The audit trail (Phase H): what MATRIX did for a candidate, and what was
//! sent where. Candidates see theirs (`GET /me/audit`, and the data export);
//! limits count actions from it.

use serde::Serialize;
use serde_json::Value;
use uuid::Uuid;

use crate::error::ApiResult;

pub async fn record(db: &sqlx::PgPool, user_id: Uuid, action: &str, detail: Value) -> ApiResult<()> {
    sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES ($1, $2, $3)")
        .bind(user_id)
        .bind(action)
        .bind(detail)
        .execute(db)
        .await?;
    Ok(())
}

/// How often the candidate did `action` in the last 24 hours.
pub async fn count_today(db: &sqlx::PgPool, user_id: Uuid, action: &str) -> ApiResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT count(*) FROM audit_log WHERE user_id = $1 AND action = $2 AND at > now() - interval '1 day'",
    )
    .bind(user_id)
    .bind(action)
    .fetch_one(db)
    .await?)
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Entry {
    pub action: String,
    pub detail: Value,
    pub at: chrono::DateTime<chrono::Utc>,
}

pub async fn load(db: &sqlx::PgPool, user_id: Uuid, limit: i64) -> ApiResult<Vec<Entry>> {
    Ok(sqlx::query_as("SELECT action, detail, at FROM audit_log WHERE user_id = $1 ORDER BY at DESC, id DESC LIMIT $2")
        .bind(user_id)
        .bind(limit)
        .fetch_all(db)
        .await?)
}

/// On account deletion: keep only anonymous "what happened when" rows. The
/// details (addresses, page text) go, and the rows lose the user id when the
/// user is deleted (ON DELETE SET NULL).
pub async fn anonymize(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<()> {
    sqlx::query("UPDATE audit_log SET detail = '{}' WHERE user_id = $1")
        .bind(user_id)
        .execute(db)
        .await?;
    Ok(())
}
