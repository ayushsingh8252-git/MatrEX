//! Beta feedback: a candidate tells the operator about a problem, an idea or
//! a question from inside the app; the operator reads, marks and answers it
//! with the admin token. The operator's alert channel hears that something
//! arrived, never what it says (it may hold personal details).

use axum::{
    extract::{Path, Query, State},
    http::HeaderMap,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError, Validator},
    AppState,
};

/// Messages one candidate may send in a day.
pub const DAILY: i64 = 20;
const KINDS: &[&str] = &["problem", "idea", "question", "other"];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewFeedback {
    kind: String,
    message: String,
    /// The app page it was sent from.
    page: Option<String>,
    /// The application run it is about.
    run_id: Option<Uuid>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Feedback {
    id: Uuid,
    kind: String,
    message: String,
    page: Option<String>,
    run_id: Option<Uuid>,
    status: String,
    reply: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

const COLUMNS: &str = "id, kind, message, page, run_id, status, reply, created_at, updated_at";

/// Only a path inside the app: `/agent/…?x` → `/agent/…`.
fn clean_page(page: Option<&str>) -> Option<String> {
    let p = page?.trim();
    let p = p.split(['?', '#']).next().unwrap_or("");
    (p.starts_with('/') && !p.starts_with("//") && p.len() <= 200 && p.chars().all(|c| c.is_ascii_graphic())).then(|| p.to_string())
}

pub async fn create(State(state): State<AppState>, user: AuthUser, Json(body): Json<NewFeedback>) -> ApiResult<Json<Feedback>> {
    let message = body.message.trim().to_string();
    Validator::default()
        .check(KINDS.contains(&body.kind.as_str()), "kind", "Choose what kind of feedback this is.")
        .check(!message.is_empty(), "message", "Write a few words.")
        .check(message.chars().count() <= 4000, "message", "Keep it under 4000 characters.")
        .finish()?;
    let today: i64 = sqlx::query_scalar("SELECT count(*) FROM feedback WHERE user_id = $1 AND created_at > now() - interval '1 day'")
        .bind(user.id)
        .fetch_one(&state.db)
        .await?;
    if today >= DAILY {
        return Err(AppError::TooManyRequests(format!("You've sent {DAILY} messages today. Thank you! Send more tomorrow.")));
    }
    // a run that isn't the candidate's own is ignored, never linked
    let run_id = match body.run_id {
        Some(id) => sqlx::query_scalar::<_, Uuid>("SELECT id FROM agent_runs WHERE id = $1 AND user_id = $2")
            .bind(id)
            .bind(user.id)
            .fetch_optional(&state.db)
            .await?,
        None => None,
    };
    let saved: Feedback = sqlx::query_as(&format!(
        "INSERT INTO feedback (user_id, kind, message, page, run_id) VALUES ($1, $2, $3, $4, $5) RETURNING {COLUMNS}"
    ))
    .bind(user.id)
    .bind(&body.kind)
    .bind(&message)
    .bind(clean_page(body.page.as_deref()))
    .bind(run_id)
    .fetch_one(&state.db)
    .await?;
    crate::audit::record(&state.db, user.id, "feedback_sent", json!({ "id": saved.id, "kind": saved.kind })).await?;
    let state2 = state.clone();
    let (id, kind) = (saved.id, saved.kind.clone());
    tokio::spawn(async move {
        crate::alerts::send(&state2, "feedback", &format!("New beta feedback ({kind}), id {id}. Read it with GET /api/admin/feedback.")).await;
    });
    Ok(Json(saved))
}

pub async fn mine(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<Feedback>>> {
    Ok(Json(load(&state.db, user.id).await?))
}

/// The candidate's feedback, newest first (also in their data export).
pub async fn load(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<Vec<Feedback>> {
    Ok(sqlx::query_as(&format!("SELECT {COLUMNS} FROM feedback WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200"))
        .bind(user_id)
        .fetch_all(db)
        .await?)
}

#[derive(Deserialize)]
pub struct AdminQuery {
    status: Option<String>,
}

/// The operator's inbox: open feedback first, with who sent it, so they can answer.
pub async fn admin_list(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<AdminQuery>) -> ApiResult<Json<Value>> {
    super::admin::admin(&state, &headers)?;
    let rows: Vec<(Uuid, String, String, Option<String>, Option<Uuid>, String, Option<String>, DateTime<Utc>, String)> = sqlx::query_as(
        "SELECT f.id, f.kind, f.message, f.page, f.run_id, f.status, f.reply, f.created_at, COALESCE(u.email::text, '') \
           FROM feedback f JOIN users u ON u.id = f.user_id \
          WHERE ($1::text IS NULL OR f.status = $1) \
          ORDER BY f.status = 'resolved', f.created_at DESC LIMIT 200",
    )
    .bind(q.status.filter(|s| ["new", "seen", "resolved"].contains(&s.as_str())))
    .fetch_all(&state.db)
    .await?;
    let list: Vec<Value> = rows
        .into_iter()
        .map(|(id, kind, message, page, run_id, status, reply, at, email)| {
            json!({ "id": id, "kind": kind, "message": message, "page": page, "runId": run_id, "status": status, "reply": reply, "createdAt": at, "from": email })
        })
        .collect();
    Ok(Json(json!({ "feedback": list })))
}

#[derive(Deserialize)]
pub struct AdminUpdate {
    status: String,
    reply: Option<String>,
}

pub async fn admin_update(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>, Json(body): Json<AdminUpdate>) -> ApiResult<Json<Value>> {
    super::admin::admin(&state, &headers)?;
    let reply = body.reply.map(|r| r.trim().to_string()).filter(|r| !r.is_empty());
    Validator::default()
        .check(["new", "seen", "resolved"].contains(&body.status.as_str()), "status", "new, seen or resolved")
        .check(reply.as_ref().is_none_or(|r| r.chars().count() <= 4000), "reply", "Keep it under 4000 characters.")
        .finish()?;
    let done = sqlx::query("UPDATE feedback SET status = $2, reply = COALESCE($3, reply), updated_at = now() WHERE id = $1")
        .bind(id)
        .bind(&body.status)
        .bind(&reply)
        .execute(&state.db)
        .await?;
    if done.rows_affected() == 0 {
        return Err(AppError::NotFound("No such feedback.".into()));
    }
    Ok(Json(json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::clean_page;

    #[test]
    fn only_an_app_path_is_kept() {
        assert_eq!(clean_page(Some("/agent/123?tab=steps#x")).as_deref(), Some("/agent/123"));
        assert_eq!(clean_page(Some("https://evil.example/x")), None);
        assert_eq!(clean_page(Some("//evil.example/x")), None);
        assert_eq!(clean_page(Some("/a b")), None);
        assert_eq!(clean_page(None), None);
    }
}
