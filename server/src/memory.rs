//! What MATRIX remembers about a candidate (`user_facts`), shared by every
//! agent: matching, the application agent, the assistant and Telegram.
//!
//! Safety:
//! - facts learned from activity are written only while the candidate has
//!   `learn_from_activity` on; stated facts and goals are what they typed;
//! - remembering a new value for the same (kind, key) closes the old one, so
//!   "what was true when" is kept, and the candidate sees and deletes both;
//! - everything is in the data export and goes with the account.

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::Value;
use uuid::Uuid;

use crate::error::ApiResult;

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Fact {
    pub id: Uuid,
    pub kind: String,
    pub key: String,
    pub value: Value,
    pub source: String,
    pub confidence: f32,
    pub valid_from: DateTime<Utc>,
    pub valid_to: Option<DateTime<Utc>>,
}

const COLS: &str = "id, kind, key, value, source, confidence, valid_from, valid_to";

/// Whether the candidate lets MATRIX learn from what they do.
pub async fn learning_on(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<bool> {
    Ok(sqlx::query_scalar("SELECT learn_from_activity FROM user_settings WHERE user_id = $1")
        .bind(user_id)
        .fetch_optional(db)
        .await?
        .unwrap_or(false))
}

/// Current facts (not replaced), newest first.
pub async fn facts(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<Vec<Fact>> {
    Ok(sqlx::query_as(&format!(
        "SELECT {COLS} FROM user_facts WHERE user_id = $1 AND valid_to IS NULL ORDER BY valid_from DESC"
    ))
    .bind(user_id)
    .fetch_all(db)
    .await?)
}

/// Every fact, including replaced ones (for the export and history views).
pub async fn all(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<Vec<Fact>> {
    Ok(sqlx::query_as(&format!("SELECT {COLS} FROM user_facts WHERE user_id = $1 ORDER BY valid_from DESC"))
        .bind(user_id)
        .fetch_all(db)
        .await?)
}

/// Remembers `value` for (kind, key). Learned facts are skipped unless the
/// candidate turned learning on. An unchanged value is left as it is.
/// Returns whether anything was written.
pub async fn remember(
    db: &sqlx::PgPool,
    user_id: Uuid,
    kind: &str,
    key: &str,
    value: Value,
    source: &str,
    confidence: f32,
) -> ApiResult<bool> {
    if kind == "learned" && !learning_on(db, user_id).await? {
        return Ok(false);
    }
    let mut tx = db.begin().await?;
    let current: Option<Value> = sqlx::query_scalar(
        "SELECT value FROM user_facts WHERE user_id = $1 AND kind = $2 AND key = $3 AND valid_to IS NULL FOR UPDATE",
    )
    .bind(user_id)
    .bind(kind)
    .bind(key)
    .fetch_optional(&mut *tx)
    .await?;
    if current.as_ref() == Some(&value) {
        return Ok(false);
    }
    sqlx::query("UPDATE user_facts SET valid_to = now() WHERE user_id = $1 AND kind = $2 AND key = $3 AND valid_to IS NULL")
        .bind(user_id)
        .bind(kind)
        .bind(key)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO user_facts (id, user_id, kind, key, value, source, confidence) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(kind)
    .bind(key)
    .bind(value)
    .bind(source)
    .bind(confidence.clamp(0.0, 1.0))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(true)
}

/// Ends a fact without a replacement (the value no longer holds).
pub async fn close(db: &sqlx::PgPool, user_id: Uuid, kind: &str, key: &str) -> ApiResult<()> {
    sqlx::query("UPDATE user_facts SET valid_to = now() WHERE user_id = $1 AND kind = $2 AND key = $3 AND valid_to IS NULL")
        .bind(user_id)
        .bind(kind)
        .bind(key)
        .execute(db)
        .await?;
    Ok(())
}

/// Deletes one fact and its history (same kind and key). Returns whether it existed.
pub async fn forget(db: &sqlx::PgPool, user_id: Uuid, id: Uuid) -> ApiResult<bool> {
    let n = sqlx::query(
        "DELETE FROM user_facts f USING user_facts t \
         WHERE t.id = $2 AND t.user_id = $1 AND f.user_id = $1 AND f.kind = t.kind AND f.key = t.key",
    )
    .bind(user_id)
    .bind(id)
    .execute(db)
    .await?
    .rows_affected();
    Ok(n > 0)
}

/// Deletes every fact of one kind ("learned" for "forget what you learned").
pub async fn forget_kind(db: &sqlx::PgPool, user_id: Uuid, kind: &str) -> ApiResult<u64> {
    Ok(sqlx::query("DELETE FROM user_facts WHERE user_id = $1 AND kind = $2")
        .bind(user_id)
        .bind(kind)
        .execute(db)
        .await?
        .rows_affected())
}

/// The current value of one fact, if any.
pub fn get<'a>(facts: &'a [Fact], kind: &str, key: &str) -> Option<&'a Value> {
    facts.iter().find(|f| f.kind == kind && f.key == key && f.valid_to.is_none()).map(|f| &f.value)
}
