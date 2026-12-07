//! The cloud browser worker's API (Phase G).
//!
//! The worker (worker/, a headless Chromium) asks for work, opens the
//! company's apply page, fills it with the candidate's approved answers and
//! posts a screenshot after every action. It stops at the filled form: the
//! candidate approves the screenshot, and only then does a second task fill
//! the form again and press Submit.
//!
//! Safety:
//! - Submit happens only from `awaiting_submit`, which only the candidate
//!   can leave by approving.
//! - The worker marks a run `submitting` just before it presses Submit. That
//!   task is never handed out again, so a form is submitted at most once.
//! - Every endpoint needs WORKER_TOKEN (`Authorization: Bearer …`).

use std::sync::atomic::Ordering;

use axum::{
    extract::{FromRequestParts, Path, State},
    http::{header, request::Parts, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::{
    agent::{add_over_to_you, add_step, shot_path, transition},
    applications::{build_pack, record_status},
};
use crate::{
    auth::sha256,
    error::{ApiResult, AppError, Validator},
    AppState,
};

/// A claimed task is handed out again after this long without news.
const LEASE: &str = "3 minutes";
/// Tries before a task goes back to the candidate.
const MAX_ATTEMPTS: i32 = 3;
const MAX_SHOT_BYTES: usize = 3 * 1024 * 1024;

pub struct Worker;

impl FromRequestParts<AppState> for Worker {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let Some(expected) = state.config.worker_token.as_ref() else {
            return Err(AppError::NotFound("Not found".into()));
        };
        let given = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .unwrap_or_default();
        // Compare digests, so the time taken says nothing about the token.
        if sha256(given.as_bytes()) == sha256(expected.expose().as_bytes()) {
            Ok(Worker)
        } else {
            Err(AppError::Unauthorized)
        }
    }
}

/// Hands the worker its next task, or 204 when there is none.
pub async fn claim(State(state): State<AppState>, _w: Worker) -> ApiResult<Response> {
    state.worker_seen.store(chrono::Utc::now().timestamp(), Ordering::Relaxed);
    let db = &state.db;

    // The worker went quiet after pressing Submit: the candidate checks.
    let lost: Vec<Uuid> = sqlx::query_scalar(&format!(
        "UPDATE agent_runs SET status = 'handoff', browser_task = NULL, updated_at = now() \
         WHERE status = 'browser' AND browser_task = 'submitting' AND browser_claimed_at < now() - interval '{LEASE}' \
         RETURNING id"
    ))
    .fetch_all(db)
    .await?;
    for id in lost {
        add_step(db, id, "observe", "I couldn't confirm the application went through", None, None).await?;
        add_over_to_you(db, id, "Check your email for a confirmation from the company. If there is one, tell me it's submitted; if not, submit the form yourself.").await?;
    }
    // Tried too often: back to the candidate, nothing submitted.
    let failed: Vec<Uuid> = sqlx::query_scalar(&format!(
        "UPDATE agent_runs SET status = 'handoff', browser_task = NULL, updated_at = now() \
         WHERE status = 'browser' AND browser_task IN ('fill', 'submit') AND browser_attempts >= {MAX_ATTEMPTS} \
           AND browser_claimed_at < now() - interval '{LEASE}' \
         RETURNING id"
    ))
    .fetch_all(db)
    .await?;
    for id in failed {
        add_step(db, id, "observe", "MATRIX's browser couldn't finish the form", None, None).await?;
        add_over_to_you(db, id, "Nothing was submitted. Open the apply page and fill it yourself; the extension can help.").await?;
    }

    let row: Option<(Uuid, Uuid, Uuid, String, Option<Value>)> = sqlx::query_as(&format!(
        "UPDATE agent_runs SET browser_claimed_at = now(), browser_attempts = browser_attempts + 1 \
         WHERE id = (SELECT id FROM agent_runs WHERE status = 'browser' AND browser_task IN ('fill', 'submit') \
                       AND browser_attempts < {MAX_ATTEMPTS} \
                       AND (browser_claimed_at IS NULL OR browser_claimed_at < now() - interval '{LEASE}') \
                     ORDER BY updated_at LIMIT 1 FOR UPDATE SKIP LOCKED) \
         RETURNING id, user_id, application_id, browser_task, draft"
    ))
    .fetch_optional(db)
    .await?;
    let Some((run_id, user_id, application_id, task, draft)) = row else {
        return Ok(StatusCode::NO_CONTENT.into_response());
    };

    let pack = build_pack(&state, user_id, application_id).await?;
    let resume: Option<(String, String, String)> =
        sqlx::query_as("SELECT original_name, content_type, storage_key FROM resumes WHERE user_id = $1")
            .bind(user_id)
            .fetch_optional(db)
            .await?;
    let resume = match resume {
        Some((name, content_type, key)) => match tokio::fs::read(state.config.upload_dir.join(key)).await {
            Ok(bytes) => Some(json!({
                "name": name,
                "type": content_type,
                "base64": base64::engine::general_purpose::STANDARD.encode(bytes),
            })),
            Err(_) => None,
        },
        None => None,
    };
    Ok(Json(json!({
        "runId": run_id,
        "task": task,
        "applyUrl": pack.apply_url,
        "ats": pack.ats,
        "fields": pack.fields.iter().filter_map(|f| f.value.as_ref().map(|v| json!({ "key": f.key, "label": f.label, "value": v }))).collect::<Vec<_>>(),
        "resume": resume,
        // what the candidate saw filled, for the submit task to match
        "approved": draft.as_ref().map(|d| d["browser"]["filled"].clone()).unwrap_or(Value::Null),
    }))
    .into_response())
}

/// The run must be the worker's current task.
async fn in_browser(state: &AppState, run_id: Uuid) -> ApiResult<String> {
    let task: Option<Option<String>> = sqlx::query_scalar("SELECT browser_task FROM agent_runs WHERE id = $1 AND status = 'browser'")
        .bind(run_id)
        .fetch_optional(&state.db)
        .await?;
    task.flatten().ok_or_else(|| AppError::Conflict("This run is no longer with the browser.".into()))
}

#[derive(Deserialize)]
pub struct StepBody {
    kind: String,
    title: String,
    detail: Option<String>,
    /// JPEG screenshot of the page after the action, base64.
    screenshot: Option<String>,
}

/// One action of the browser, with a screenshot of the page after it.
pub async fn step(
    State(state): State<AppState>,
    _w: Worker,
    Path(run_id): Path<Uuid>,
    Json(body): Json<StepBody>,
) -> ApiResult<Json<Value>> {
    in_browser(&state, run_id).await?;
    Validator::default()
        .check(matches!(body.kind.as_str(), "act" | "observe" | "think"), "kind", "Unknown step kind.")
        .check(!body.title.trim().is_empty() && body.title.chars().count() <= 200, "title", "Title must be 1–200 characters.")
        .check(body.detail.as_ref().is_none_or(|d| d.chars().count() <= 2000), "detail", "Detail is too long.")
        .finish()?;
    let shot = match &body.screenshot {
        Some(b64) => {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|_| AppError::BadRequest("Screenshot isn't base64.".into()))?;
            if bytes.len() > MAX_SHOT_BYTES || !bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
                return Err(AppError::BadRequest("Screenshot must be a JPEG under 3 MB.".into()));
            }
            Some(bytes)
        }
        None => None,
    };
    // Write the file first, so the step never points at a missing picture.
    let pending = shot_path(&state, run_id, 0).with_file_name(format!("pending-{}.jpg", Uuid::new_v4()));
    if let Some(bytes) = &shot {
        tokio::fs::create_dir_all(pending.parent().expect("has a parent")).await?;
        tokio::fs::write(&pending, bytes).await?;
    }
    let seq = add_step(
        &state.db,
        run_id,
        &body.kind,
        body.title.trim(),
        body.detail.as_deref(),
        shot.as_ref().map(|_| json!({ "shot": true })),
    )
    .await?;
    if shot.is_some() {
        tokio::fs::rename(&pending, shot_path(&state, run_id, seq)).await?;
    }
    // News from the worker renews its lease.
    sqlx::query("UPDATE agent_runs SET browser_claimed_at = now() WHERE id = $1 AND browser_task IN ('fill', 'submit')")
        .bind(run_id)
        .execute(&state.db)
        .await?;
    Ok(Json(json!({ "seq": seq })))
}

/// Called right before pressing Submit. 409 means stop: the candidate
/// cancelled, or this isn't a submit task.
pub async fn submitting(State(state): State<AppState>, _w: Worker, Path(run_id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let ok = sqlx::query(
        "UPDATE agent_runs SET browser_task = 'submitting', browser_claimed_at = now() \
         WHERE id = $1 AND status = 'browser' AND browser_task = 'submit'",
    )
    .bind(run_id)
    .execute(&state.db)
    .await?;
    if ok.rows_affected() == 0 {
        return Err(AppError::Conflict("Don't submit: this run isn't waiting for it.".into()));
    }
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultBody {
    /// filled | submitted | unconfirmed | blocked
    outcome: String,
    #[serde(default)]
    reason: String,
    #[serde(default)]
    filled: Vec<Filled>,
    #[serde(default)]
    left: Vec<String>,
    #[serde(default)]
    page: String,
}

#[derive(Deserialize)]
pub struct Filled {
    label: String,
    key: String,
}

/// How the browser's task ended.
pub async fn result(
    State(state): State<AppState>,
    _w: Worker,
    Path(run_id): Path<Uuid>,
    Json(body): Json<ResultBody>,
) -> ApiResult<Json<Value>> {
    let task = in_browser(&state, run_id).await?;
    let db = &state.db;
    let reason: String = body.reason.chars().take(500).collect();
    let left: Vec<String> = body.left.iter().take(30).map(|l| l.chars().take(120).collect()).collect();
    let run: (Uuid, Uuid, Option<Value>) = sqlx::query_as("SELECT user_id, application_id, draft FROM agent_runs WHERE id = $1")
        .bind(run_id)
        .fetch_one(db)
        .await?;
    let (user_id, application_id, draft) = run;

    match (task.as_str(), body.outcome.as_str()) {
        ("fill", "filled") => {
            let mut keys: Vec<String> = body.filled.iter().map(|f| f.key.clone()).collect();
            keys.sort();
            keys.dedup();
            let mut draft = draft.unwrap_or_else(|| json!({}));
            draft["browser"] = json!({
                "filled": keys,
                "labels": body.filled.iter().take(60).map(|f| f.label.chars().take(120).collect::<String>()).collect::<Vec<_>>(),
                "left": left,
                "page": body.page.chars().take(500).collect::<String>(),
            });
            sqlx::query("UPDATE agent_runs SET draft = $2, browser_task = NULL WHERE id = $1")
                .bind(run_id)
                .bind(&draft)
                .execute(db)
                .await?;
            if !transition(db, run_id, "browser", "awaiting_submit").await? {
                return Err(AppError::Conflict("This run is no longer with the browser.".into()));
            }
            let detail = if left.is_empty() {
                "Nothing has been submitted. Check the screenshot. If it's right, tap Submit it and I'll press the company's Submit button. Or finish it yourself.".to_string()
            } else {
                format!(
                    "Nothing has been submitted. These optional fields are empty: {}. Check the screenshot, then tap Submit it, or finish it yourself.",
                    left.join(", ")
                )
            };
            add_step(db, run_id, "approval", "Check the filled form", Some(&detail), Some(json!({ "gate": "submit" }))).await?;
        }
        ("submit" | "submitting", "submitted") => {
            if !transition(db, run_id, "browser", "done").await? {
                return Err(AppError::Conflict("This run is no longer with the browser.".into()));
            }
            sqlx::query("UPDATE agent_runs SET browser_task = NULL WHERE id = $1").bind(run_id).execute(db).await?;
            let note = "MATRIX's browser submitted the form on the company's page after you approved the filled form.";
            let detail = if reason.is_empty() { note.to_string() } else { format!("{note} The page said: “{reason}”") };
            add_step(db, run_id, "done", "Application sent", Some(&detail), None).await?;
            record_status(db, application_id, "Submitted", note).await?;
            crate::audit::record(
                db,
                user_id,
                "application_sent",
                json!({ "runId": run_id, "channel": "page", "by": "browser", "target": body.page.chars().take(500).collect::<String>(), "pageSaid": reason }),
            )
            .await?;
        }
        (_, outcome) => {
            // blocked before anything was sent, or pressed Submit without a confirmation
            let pressed = task == "submitting" || outcome == "unconfirmed";
            if !transition(db, run_id, "browser", "handoff").await? {
                return Err(AppError::Conflict("This run is no longer with the browser.".into()));
            }
            sqlx::query("UPDATE agent_runs SET browser_task = NULL WHERE id = $1").bind(run_id).execute(db).await?;
            let why = if reason.is_empty() { "The page didn't work as expected.".to_string() } else { reason };
            crate::audit::record(
                db,
                user_id,
                "browser_handoff",
                json!({ "runId": run_id, "reason": reason_kind(&why), "pressedSubmit": pressed, "detail": why }),
            )
            .await?;
            if pressed {
                add_step(db, run_id, "observe", "I pressed Submit but couldn't confirm it went through", Some(&why), None).await?;
                add_over_to_you(db, run_id, "Check your email for a confirmation from the company. If there is one, tell me it's submitted; if not, submit the form yourself.").await?;
            } else {
                add_step(db, run_id, "observe", "MATRIX's browser stopped", Some(&why), None).await?;
                add_over_to_you(db, run_id, "Nothing was submitted. Open the apply page and fill it yourself; the extension can help.").await?;
            }
        }
    }
    Ok(Json(json!({ "ok": true })))
}

/// A short category for a hand-off reason, for metrics.
fn reason_kind(reason: &str) -> &'static str {
    let r = reason.to_lowercase();
    if r.contains("captcha") {
        "captcha"
    } else if r.contains("sign in") {
        "sign-in"
    } else if r.contains("required fields") {
        "unknown required field"
    } else if r.contains("isn't the same") {
        "form changed"
    } else if r.contains("address") {
        "address refused"
    } else if r.contains("couldn't find") {
        "form not found"
    } else if r.contains("confirm") || r.contains("received") {
        "no confirmation"
    } else {
        "page error"
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn reason_kinds() {
        assert_eq!(super::reason_kind("The form has a captcha, which only a person should answer."), "captcha");
        assert_eq!(super::reason_kind("These required fields need answers MATRIX doesn't have: X"), "unknown required field");
        assert_eq!(super::reason_kind("MATRIX's browser doesn't open this address."), "address refused");
        assert_eq!(super::reason_kind("boom"), "page error");
    }
}
