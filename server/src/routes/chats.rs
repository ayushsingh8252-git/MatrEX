//! Saved assistant chats (opt-in). Nothing is written unless the candidate
//! turned on "Keep my chat history"; turning it off deletes them all.

use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError},
    AppState,
};

pub const RETENTION_DAYS: i64 = 90;

pub async fn keeping(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<bool> {
    Ok(sqlx::query_scalar("SELECT keep_chat_history FROM user_settings WHERE user_id = $1")
        .bind(user_id)
        .fetch_optional(db)
        .await?
        .unwrap_or(false))
}

/// The chat to add to: the given one (if it's theirs) or a new one titled
/// after the question. None while history is off.
pub async fn open(db: &sqlx::PgPool, user_id: Uuid, chat_id: Option<Uuid>, question: &str) -> ApiResult<Option<Uuid>> {
    if !keeping(db, user_id).await? {
        return Ok(None);
    }
    if let Some(id) = chat_id {
        let mine: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM assistant_chats WHERE id = $1 AND user_id = $2)")
            .bind(id)
            .bind(user_id)
            .fetch_one(db)
            .await?;
        if mine {
            return Ok(Some(id));
        }
    }
    let title: String = question.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect();
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO assistant_chats (id, user_id, title) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(user_id)
        .bind(if title.is_empty() { "Chat".to_string() } else { title })
        .execute(db)
        .await?;
    Ok(Some(id))
}

pub async fn add(db: &sqlx::PgPool, chat_id: Uuid, role: &str, text: &str) -> ApiResult<()> {
    sqlx::query("INSERT INTO assistant_messages (chat_id, role, text) VALUES ($1, $2, $3)")
        .bind(chat_id)
        .bind(role)
        .bind(text)
        .execute(db)
        .await?;
    sqlx::query("UPDATE assistant_chats SET updated_at = now() WHERE id = $1").bind(chat_id).execute(db).await?;
    Ok(())
}

pub async fn delete_all(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<u64> {
    Ok(sqlx::query("DELETE FROM assistant_chats WHERE user_id = $1").bind(user_id).execute(db).await?.rows_affected())
}

pub async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let rows: Vec<(Uuid, String, DateTime<Utc>, i64)> = sqlx::query_as(
        "SELECT c.id, c.title, c.updated_at, (SELECT count(*) FROM assistant_messages m WHERE m.chat_id = c.id) \
         FROM assistant_chats c WHERE c.user_id = $1 ORDER BY c.updated_at DESC LIMIT 100",
    )
    .bind(user.id)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({
        "keeping": keeping(&state.db, user.id).await?,
        "retentionDays": RETENTION_DAYS,
        "chats": rows.into_iter().map(|(id, title, at, n)| json!({ "id": id, "title": title, "updatedAt": at, "messages": n })).collect::<Vec<_>>(),
    })))
}

async fn messages_of(db: &sqlx::PgPool, chat_id: Uuid) -> ApiResult<Vec<Value>> {
    let rows: Vec<(String, String, DateTime<Utc>)> =
        sqlx::query_as("SELECT role, text, created_at FROM assistant_messages WHERE chat_id = $1 ORDER BY id").bind(chat_id).fetch_all(db).await?;
    Ok(rows.into_iter().map(|(role, text, at)| json!({ "role": role, "content": text, "at": at })).collect())
}

pub async fn get(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let title: String = sqlx::query_scalar("SELECT title FROM assistant_chats WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("That chat no longer exists.".into()))?;
    Ok(Json(json!({ "id": id, "title": title, "messages": messages_of(&state.db, id).await? })))
}

pub async fn remove(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let n = sqlx::query("DELETE FROM assistant_chats WHERE id = $1 AND user_id = $2").bind(id).bind(user.id).execute(&state.db).await?.rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("That chat no longer exists.".into()));
    }
    crate::audit::record(&state.db, user.id, "chat_deleted", json!({ "count": 1 })).await?;
    Ok(Json(json!({ "deleted": 1 })))
}

pub async fn remove_all(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let n = delete_all(&state.db, user.id).await?;
    crate::audit::record(&state.db, user.id, "chat_deleted", json!({ "count": n })).await?;
    Ok(Json(json!({ "deleted": n })))
}

pub async fn export(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<Value> {
    let chats: Vec<(Uuid, String, DateTime<Utc>)> =
        sqlx::query_as("SELECT id, title, created_at FROM assistant_chats WHERE user_id = $1 ORDER BY created_at").bind(user_id).fetch_all(db).await?;
    let mut out = Vec::new();
    for (id, title, at) in chats {
        out.push(json!({ "id": id, "title": title, "createdAt": at, "messages": messages_of(db, id).await? }));
    }
    Ok(json!(out))
}
