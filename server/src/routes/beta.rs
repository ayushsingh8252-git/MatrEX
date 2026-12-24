//! Closed-beta controls (migration 0039), for the operator (ADMIN_TOKEN):
//!
//! - **Invitations.** `POST /api/admin/invites` makes a sign-up link for one
//!   email that works once, until it expires. MATRIX doesn't verify email
//!   addresses, so a listed email alone (SIGNUP_ALLOWED_EMAILS) lets whoever
//!   types it first take the account; the link's token is the proof the
//!   invite reached its student. Only the token's SHA-256 is kept. Google
//!   proves the email itself, so an open invite for it is enough there.
//! - **Emergency stops.** `POST /api/admin/switches/{automation|ai}/stop`
//!   and `/resume` (see `crate::switches`).

use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::admin::admin;
use crate::{
    error::{ApiResult, AppError},
    AppState,
};

/// How long an invite works unless the operator says otherwise, and at most.
pub const INVITE_DAYS: i64 = 7;
pub const INVITE_DAYS_MAX: i64 = 30;

/// What a student with a used, revoked, expired or unknown link is told.
pub const INVITE_GONE: &str = "This invite link has expired or was already used. Ask the MATRIX team for a new one.";
/// A valid link, but another email typed on the form.
pub const INVITE_OTHER_EMAIL: &str = "This invite is for a different email address. Sign up with the address the MATRIX team invited.";

pub fn token_hash(token: &str) -> String {
    hex::encode(crate::auth::sha256(token.trim().as_bytes()))
}

/// An open invite's id and email, found by its link's token.
async fn open_by_token(db: impl sqlx::PgExecutor<'_>, token: &str) -> ApiResult<Option<(Uuid, String, DateTime<Utc>)>> {
    Ok(sqlx::query_as(
        "SELECT id, email, expires_at FROM beta_invites \
         WHERE token_hash = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()",
    )
    .bind(token_hash(token))
    .fetch_optional(db)
    .await?)
}

/// For sign-up with a link: the open invite for `email`, or why not.
pub async fn invite_for_signup(db: impl sqlx::PgExecutor<'_>, token: &str, email: &str) -> ApiResult<Uuid> {
    match open_by_token(db, token).await? {
        None => Err(AppError::Forbidden(INVITE_GONE.into())),
        Some((_, invited, _)) if invited != email => Err(AppError::Forbidden(INVITE_OTHER_EMAIL.into())),
        Some((id, ..)) => Ok(id),
    }
}

/// For Google sign-in (the email is verified by Google): an open invite for it.
pub async fn open_invite_for(db: impl sqlx::PgExecutor<'_>, email: &str) -> ApiResult<Option<Uuid>> {
    Ok(sqlx::query_scalar(
        "SELECT id FROM beta_invites WHERE email = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now() \
         ORDER BY created_at DESC LIMIT 1",
    )
    .bind(email)
    .fetch_optional(db)
    .await?)
}

/// Marks the invite used by the new account, in its sign-up transaction.
/// Fails (and so undoes the sign-up) if another sign-up used it meanwhile.
pub async fn use_invite(db: impl sqlx::PgExecutor<'_>, invite: Uuid, user_id: Uuid) -> ApiResult<()> {
    let done = sqlx::query(
        "UPDATE beta_invites SET used_at = now(), used_by = $2 \
         WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()",
    )
    .bind(invite)
    .bind(user_id)
    .execute(db)
    .await?
    .rows_affected();
    if done == 0 {
        return Err(AppError::Forbidden(INVITE_GONE.into()));
    }
    Ok(())
}

#[derive(Deserialize)]
pub struct LookupQuery {
    token: String,
}

/// `GET /api/auth/invite?token=`: the sign-up page shows which email the
/// link is for, or that it no longer works.
pub async fn lookup(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<LookupQuery>) -> ApiResult<Json<Value>> {
    state.limiter.ip_hit("invite", &crate::auth::client_ip(&headers), crate::auth::ip_limits::SIGNUP)?;
    match open_by_token(&state.db, &q.token).await? {
        Some((_, email, expires_at)) => Ok(Json(json!({ "email": email, "expiresAt": expires_at }))),
        None => Err(AppError::NotFound(INVITE_GONE.into())),
    }
}

#[derive(Deserialize)]
pub struct InviteBody {
    email: String,
    days: Option<i64>,
    note: Option<String>,
}

/// `POST /api/admin/invites`: a sign-up link for one student. The token is
/// shown in this answer only. An open invite for the same email is revoked,
/// so the newest link is the one that works.
pub async fn create(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<InviteBody>) -> ApiResult<(StatusCode, Json<Value>)> {
    admin(&state, &headers)?;
    let email = body.email.trim().to_lowercase();
    if !super::auth::valid_email(&email) {
        return Err(AppError::BadRequest("Send the student's email address: {\"email\": \"...\"}.".into()));
    }
    let days = body.days.unwrap_or(INVITE_DAYS);
    if !(1..=INVITE_DAYS_MAX).contains(&days) {
        return Err(AppError::BadRequest(format!("days must be 1 to {INVITE_DAYS_MAX}.")));
    }
    let note = body.note.map(|n| n.trim().chars().take(200).collect::<String>()).filter(|n| !n.is_empty());
    let mut raw = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    let token = hex::encode(raw);

    let mut tx = state.db.begin().await?;
    let replaced = sqlx::query(
        "UPDATE beta_invites SET revoked_at = now() WHERE email = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()",
    )
    .bind(&email)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    let (id, expires_at): (Uuid, DateTime<Utc>) = sqlx::query_as(
        "INSERT INTO beta_invites (email, token_hash, note, expires_at) VALUES ($1, $2, $3, now() + make_interval(days => $4)) \
         RETURNING id, expires_at",
    )
    .bind(&email)
    .bind(token_hash(&token))
    .bind(&note)
    .bind(days as i32)
    .fetch_one(&mut *tx)
    .await?;
    let has_account: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE email = $1)").bind(&email).fetch_one(&mut *tx).await?;
    // The audit keeps the invite's id, not the student's email.
    sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES (NULL, 'invite_created', $1)")
        .bind(json!({ "inviteId": id, "days": days, "replaced": replaced }))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    tracing::info!("operator made invite {id} ({days} days)");
    Ok((
        StatusCode::CREATED,
        Json(json!({
            "id": id,
            "email": email,
            "expiresAt": expires_at,
            "link": format!("{}/login?mode=signup&invite={token}", state.config.app_url),
            "replaced": replaced,
            "accountExists": has_account,
            // false: sign-up is open to everyone, so the link isn't needed
            "closedBeta": state.config.closed_beta(),
        })),
    ))
}

/// `GET /api/admin/invites`: every invite, newest first, without tokens.
pub async fn list(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let rows: Vec<(Uuid, String, Option<String>, DateTime<Utc>, DateTime<Utc>, Option<DateTime<Utc>>, Option<Uuid>, Option<DateTime<Utc>>, String)> = sqlx::query_as(
        "SELECT id, email, note, created_at, expires_at, used_at, used_by, revoked_at, \
           CASE WHEN used_at IS NOT NULL THEN 'used' WHEN revoked_at IS NOT NULL THEN 'revoked' \
                WHEN expires_at <= now() THEN 'expired' ELSE 'open' END \
         FROM beta_invites ORDER BY created_at DESC LIMIT 500",
    )
    .fetch_all(&state.db)
    .await?;
    let invites: Vec<Value> = rows
        .into_iter()
        .map(|(id, email, note, created_at, expires_at, used_at, used_by, revoked_at, status)| {
            json!({ "id": id, "email": email, "note": note, "status": status, "createdAt": created_at, "expiresAt": expires_at,
                    "usedAt": used_at, "usedBy": used_by, "revokedAt": revoked_at })
        })
        .collect();
    Ok(Json(json!({ "invites": invites, "closedBeta": state.config.closed_beta() })))
}

/// `POST /api/admin/invites/{id}/revoke`: the link stops working. An account
/// already made with it is untouched (pause it instead).
pub async fn revoke(State(state): State<AppState>, headers: HeaderMap, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let status: Option<String> = sqlx::query_scalar(
        "UPDATE beta_invites i SET revoked_at = COALESCE(i.revoked_at, CASE WHEN i.used_at IS NULL THEN now() END) \
         FROM beta_invites old WHERE i.id = $1 AND old.id = i.id \
         RETURNING CASE WHEN old.used_at IS NOT NULL THEN 'used' WHEN old.revoked_at IS NOT NULL THEN 'revoked' ELSE 'open' END",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?;
    match status.as_deref() {
        None => Err(AppError::NotFound("No invite with this id.".into())),
        Some("used") => Err(AppError::Conflict("This invite was already used. Pause the account instead: POST /api/admin/users/{id}/suspend.".into())),
        Some(was) => {
            if was == "open" {
                sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES (NULL, 'invite_revoked', $1)")
                    .bind(json!({ "inviteId": id }))
                    .execute(&state.db)
                    .await?;
            }
            Ok(Json(json!({ "revoked": true, "already": was == "revoked" })))
        }
    }
}

/* ------------------------------------------- applications and consent */

#[derive(Deserialize)]
pub struct SubmissionsQuery {
    days: Option<i64>,
}

/// `GET /api/admin/submissions?days=7`: every application MATRIX sent or was
/// told about, newest first: who (sign-in email), where, how, the student's
/// approval it rests on, and what is known of the outcome. Resumes, answers
/// and page text stay out.
pub async fn submissions(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<SubmissionsQuery>) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let days = q.days.unwrap_or(7).clamp(1, 90);
    let rows: Vec<(Uuid, Uuid, Option<String>, String, String, String, String, Value, Option<String>, Option<Value>, Option<String>, DateTime<Utc>, DateTime<Utc>, Uuid)> = sqlx::query_as(
        "SELECT s.id, s.user_id, u.email::text, s.employer, s.ats, s.method, s.status, s.approval, s.outcome, \
                s.evidence, s.failure_reason, s.created_at, s.updated_at, s.run_id \
         FROM submissions s JOIN users u ON u.id = s.user_id \
         WHERE s.created_at > now() - make_interval(days => $1) ORDER BY s.created_at DESC LIMIT 1000",
    )
    .bind(days as i32)
    .fetch_all(&state.db)
    .await?;
    let list: Vec<Value> = rows
        .into_iter()
        .map(|(id, user_id, email, employer, ats, method, status, approval, outcome, evidence, failure, created, updated, run)| {
            json!({
                "id": id, "userId": user_id, "email": email, "employer": employer, "ats": ats, "method": method,
                "status": status, "outcome": outcome, "runId": run,
                // the student's approval this submission rests on: {step, at}
                "approval": approval,
                // only the kind of proof and its reference, not the page's text
                "evidence": evidence.map(|e| json!({ "kind": e["kind"], "reference": e["reference"] })),
                "failureReason": failure, "createdAt": created, "updatedAt": updated,
            })
        })
        .collect();
    Ok(Json(json!({ "days": days, "total": list.len(), "submissions": list })))
}

/* -------------------------------------------------------- emergency stops */

#[derive(Deserialize, Default)]
pub struct StopBody {
    reason: Option<String>,
}

fn known(name: &str) -> ApiResult<()> {
    if crate::switches::NAMES.contains(&name) {
        Ok(())
    } else {
        Err(AppError::NotFound("The switches are automation and ai.".into()))
    }
}

/// `GET /api/admin/switches`: what is stopped, since when and why, and the
/// AI allowance used today.
pub async fn switches(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    Ok(Json(overview(&state).await?))
}

async fn overview(state: &AppState) -> ApiResult<Value> {
    let rows: Vec<(String, DateTime<Utc>, Option<String>)> =
        sqlx::query_as("SELECT name, off_since, reason FROM ops_switches").fetch_all(&state.db).await?;
    let mut out = serde_json::Map::new();
    for name in crate::switches::NAMES {
        let row = rows.iter().find(|r| r.0 == name);
        out.insert(
            name.to_string(),
            json!({ "stopped": state.switches.is_off(name), "since": row.map(|r| r.1), "reason": row.and_then(|r| r.2.clone()) }),
        );
    }
    let now = Utc::now().timestamp();
    out.insert(
        "aiToday".into(),
        state.llm.as_ref().and_then(|l| l.budget()).map(|b| b.overview(now)).unwrap_or(Value::Null),
    );
    Ok(Value::Object(out))
}

/// `POST /api/admin/switches/{name}/stop`, body `{"reason": "..."}` or none.
pub async fn stop(State(state): State<AppState>, headers: HeaderMap, Path(name): Path<String>, body: axum::body::Bytes) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    known(&name)?;
    let body: StopBody = if body.is_empty() {
        StopBody::default()
    } else {
        serde_json::from_slice(&body).map_err(|_| AppError::BadRequest("Send {\"reason\": \"...\"} or nothing.".into()))?
    };
    let reason = body.reason.map(|r| r.trim().chars().take(300).collect::<String>()).filter(|r| !r.is_empty());
    let mut tx = state.db.begin().await?;
    let new = sqlx::query("INSERT INTO ops_switches (name, reason) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING")
        .bind(&name)
        .bind(&reason)
        .execute(&mut *tx)
        .await?
        .rows_affected()
        > 0;
    if new {
        sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES (NULL, 'switch_stopped', $1)")
            .bind(json!({ "switch": name, "reason": reason }))
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    state.switches.set(&name, true);
    tracing::warn!("operator STOPPED {name}{}", reason.as_deref().map(|r| format!(": {r}")).unwrap_or_default());
    let mut out = overview(&state).await?;
    if name == "automation" {
        // Runs already in the browser stop at their next step and never press Submit.
        let in_browser: i64 = sqlx::query_scalar("SELECT count(*) FROM agent_runs WHERE status = 'browser'").fetch_one(&state.db).await?;
        out["browserRunsStopping"] = json!(in_browser);
    }
    Ok(Json(out))
}

/// `POST /api/admin/switches/{name}/resume`.
pub async fn resume(State(state): State<AppState>, headers: HeaderMap, Path(name): Path<String>) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    known(&name)?;
    let was = sqlx::query("DELETE FROM ops_switches WHERE name = $1").bind(&name).execute(&state.db).await?.rows_affected() > 0;
    state.switches.set(&name, false);
    if was {
        sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES (NULL, 'switch_resumed', $1)")
            .bind(json!({ "switch": name }))
            .execute(&state.db)
            .await?;
        tracing::warn!("operator resumed {name}");
    }
    Ok(Json(overview(&state).await?))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_token_is_stored_as_its_hash() {
        let h = super::token_hash("abc");
        assert_eq!(h.len(), 64, "fits the column's CHECK");
        assert_eq!(h, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(super::token_hash(" abc\n"), h, "a pasted link's spaces don't matter");
    }
}
