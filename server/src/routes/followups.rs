//! Follow-ups (web), interview dates, and the one "next step" the Overview
//! shows.

use axum::{
    extract::{Path, State},
    Json,
};
use chrono::{DateTime, Duration, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError, Validator},
    followups::{self, ACTIVE_STATUSES, MAX_SENT, MIN_GAP_DAYS},
    AppState,
};

/// (id, application, seq, due, job title, company, applied)
type Row = (Uuid, Uuid, i32, DateTime<Utc>, String, String, DateTime<Utc>);

async fn active(state: &AppState, user_id: Uuid, id: Option<Uuid>) -> ApiResult<Vec<Row>> {
    Ok(sqlx::query_as(&format!(
        "SELECT f.id, f.application_id, f.seq, f.due_at, j.title, c.name, a.applied_at FROM followups f \
           JOIN applications a ON a.id = f.application_id JOIN jobs j ON j.id = a.job_id JOIN companies c ON c.id = j.company_id \
         WHERE f.user_id = $1 AND f.status = 'due' AND a.status IN {ACTIVE_STATUSES} AND a.applied_at IS NOT NULL \
           AND NOT EXISTS (SELECT 1 FROM followups p WHERE p.application_id = f.application_id AND p.seq < f.seq AND p.status = 'due') \
           AND ($2::uuid IS NULL OR f.id = $2) ORDER BY f.due_at"
    ))
    .bind(user_id)
    .bind(id)
    .fetch_all(&state.db)
    .await?)
}

/// Active follow-ups (the next one per application), soonest first. `due` = it's time.
pub async fn list(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    followups::ensure(&state.db, None).await?;
    let now = Utc::now();
    let mut out = Vec::new();
    for (id, app, seq, due_at, title, company, applied) in active(&state, user.id, None).await? {
        let to = followups::sent_to(&state.db, app).await?;
        out.push(json!({
            "id": id, "applicationId": app, "seq": seq, "dueAt": due_at, "due": due_at <= now,
            "jobTitle": title, "company": company, "appliedAt": applied,
            "channel": if to.is_some() { "email" } else { "page" }, "to": to,
        }));
    }
    Ok(Json(json!(out)))
}

async fn one(state: &AppState, user_id: Uuid, id: Uuid) -> ApiResult<Row> {
    active(state, user_id, Some(id)).await?.into_iter().next().ok_or_else(|| AppError::NotFound("That follow-up isn't open any more.".into()))
}

async fn contact(state: &AppState, user_id: Uuid) -> ApiResult<(String, String)> {
    let (name, email, phone): (String, String, String) =
        sqlx::query_as("SELECT full_name, contact_email, phone FROM candidate_profiles WHERE user_id = $1")
            .bind(user_id)
            .fetch_one(&state.db)
            .await?;
    let c: Vec<&str> = [phone.as_str(), email.as_str()].into_iter().filter(|s| !s.trim().is_empty()).collect();
    Ok((name, c.join(" | ")))
}

pub async fn draft(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let (_, app, _, _, title, company, applied) = one(&state, user.id, id).await?;
    let (name, contact) = contact(&state, user.id).await?;
    let (subject, body) = followups::draft(&title, &company, applied, &name, &contact);
    let to = followups::sent_to(&state.db, app).await?;
    Ok(Json(json!({ "subject": subject, "body": body, "to": to, "canSend": to.is_some() && state.mailer.is_some() })))
}

#[derive(Deserialize)]
pub struct SendBody {
    subject: String,
    body: String,
}

/// Sends the approved follow-up email, to the address the application went
/// to and nowhere else.
pub async fn send(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Json(b): Json<SendBody>) -> ApiResult<Json<Value>> {
    state.switches.automation()?;
    let (_, app, _, _, _, _, _) = one(&state, user.id, id).await?;
    let subject = b.subject.trim().to_string();
    let body = b.body.trim().to_string();
    Validator::default()
        .check(!subject.is_empty() && subject.chars().count() <= 200, "subject", "Write a subject under 200 characters.")
        .check(!body.is_empty() && body.chars().count() <= 3000, "body", "Write the message (under 3000 characters).")
        .finish()?;
    let Some(to) = followups::sent_to(&state.db, app).await? else {
        return Err(AppError::Conflict("This application didn't go by email, so there's no address to follow up with. Copy the message instead.".into()));
    };
    let Some(mailer) = state.mailer.clone() else {
        return Err(AppError::Conflict("MATRIX can't send email here. Copy the message and send it from your mail app.".into()));
    };
    let (sent, last): (i64, Option<DateTime<Utc>>) =
        sqlx::query_as("SELECT count(*), max(sent_at) FROM followups WHERE application_id = $1 AND status = 'sent'")
            .bind(app)
            .fetch_one(&state.db)
            .await?;
    if sent >= MAX_SENT {
        return Err(AppError::Conflict("You've already followed up twice on this application.".into()));
    }
    if last.is_some_and(|l| Utc::now() - l < Duration::days(MIN_GAP_DAYS)) {
        return Err(AppError::Conflict("Give it at least a week after your last follow-up.".into()));
    }
    // Claim it: one tap, one email.
    let claimed = sqlx::query("UPDATE followups SET status = 'sent', sent_to = $2, sent_at = now() WHERE id = $1 AND status = 'due'")
        .bind(id)
        .bind(&to)
        .execute(&state.db)
        .await?
        .rows_affected();
    if claimed == 0 {
        return Err(AppError::Conflict("This follow-up was already sent.".into()));
    }
    let (name, _) = contact(&state, user.id).await?;
    let reply_to: String = sqlx::query_scalar("SELECT contact_email FROM candidate_profiles WHERE user_id = $1").bind(user.id).fetch_one(&state.db).await?;
    if reply_to.trim().is_empty() {
        sqlx::query("UPDATE followups SET status = 'due', sent_to = NULL, sent_at = NULL WHERE id = $1").bind(id).execute(&state.db).await?;
        return Err(AppError::Conflict("Add your contact email to your profile, so the company can reply to you.".into()));
    }
    let out = crate::mailer::Outgoing { candidate_name: &name, candidate_email: &reply_to, to: &to, subject: &subject, body: &body, attachment: None };
    if let Err(e) = mailer.send(&out).await {
        tracing::warn!("follow-up email failed: {e}");
        if let crate::mailer::NotSent::Unknown(_) = e {
            // It may have gone out, so it isn't offered again.
            return Err(AppError::Conflict("The connection broke while sending, so the email may have gone out. If a copy reached your inbox (you're in Cc), it did.".into()));
        }
        sqlx::query("UPDATE followups SET status = 'due', sent_to = NULL, sent_at = NULL WHERE id = $1").bind(id).execute(&state.db).await?;
        return Err(AppError::Conflict("The email couldn't be sent. Nothing was sent; try again later or send it from your mail app.".into()));
    }
    let status: String = sqlx::query_scalar("SELECT status FROM applications WHERE id = $1").bind(app).fetch_one(&state.db).await?;
    sqlx::query("INSERT INTO application_events (application_id, status, note) VALUES ($1, $2, $3)")
        .bind(app)
        .bind(&status)
        .bind(format!("MATRIX emailed your follow-up to {to}, with you in Cc."))
        .execute(&state.db)
        .await?;
    crate::audit::record(&state.db, user.id, "followup_sent", json!({ "target": to, "applicationId": app })).await?;
    Ok(Json(json!({ "sent": true, "to": to })))
}

/// "Done" (followed up some other way) or "not needed".
pub async fn skip(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let n = sqlx::query("UPDATE followups SET status = 'skipped' WHERE id = $1 AND user_id = $2 AND status = 'due'")
        .bind(id)
        .bind(user.id)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("That follow-up isn't open any more.".into()));
    }
    Ok(Json(json!({ "skipped": true })))
}

#[derive(Deserialize)]
pub struct InterviewBody {
    at: Option<DateTime<Utc>>,
    #[serde(default)]
    note: Option<String>,
}

/// Sets (or clears) the interview date; a date moves the application to Interview.
pub async fn interview(State(state): State<AppState>, user: AuthUser, Path(id): Path<Uuid>, Json(b): Json<InterviewBody>) -> ApiResult<Json<Value>> {
    let note = b.note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    Validator::default().check(note.as_ref().is_none_or(|n| n.chars().count() <= 300), "note", "Keep the note under 300 characters.").finish()?;
    let n = sqlx::query("UPDATE applications SET interview_at = $3, interview_note = $4, interview_reminded_at = NULL, updated_at = now() WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .bind(b.at)
        .bind(&note)
        .execute(&state.db)
        .await?
        .rows_affected();
    if n == 0 {
        return Err(AppError::NotFound("Application not found".into()));
    }
    if let Some(at) = b.at {
        let current: String = sqlx::query_scalar("SELECT status FROM applications WHERE id = $1").bind(id).fetch_one(&state.db).await?;
        if ["Submitted", "Under Review", "Prepared", "Awaiting Approval"].contains(&current.as_str()) {
            super::applications::record_status(&state.db, id, "Interview", &format!("Interview on {}.", followups::ist(at))).await?;
        }
    }
    Ok(Json(json!({ "interviewAt": b.at, "interviewNote": note })))
}

/// The single most useful thing to do now, or null: an interview within
/// three days, then a follow-up that's due.
pub async fn next_step(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let interview: Option<(Uuid, DateTime<Utc>, String, String)> = sqlx::query_as(
        "SELECT a.id, a.interview_at, j.title, c.name FROM applications a JOIN jobs j ON j.id = a.job_id JOIN companies c ON c.id = j.company_id \
         WHERE a.user_id = $1 AND a.status = 'Interview' AND a.interview_at BETWEEN now() - interval '2 hours' AND now() + interval '3 days' \
         ORDER BY a.interview_at LIMIT 1",
    )
    .bind(user.id)
    .fetch_optional(&state.db)
    .await?;
    if let Some((app, at, title, company)) = interview {
        return Ok(Json(json!({ "kind": "interview", "applicationId": app, "at": at, "jobTitle": title, "company": company })));
    }
    followups::ensure(&state.db, None).await?;
    let due = active(&state, user.id, None).await?.into_iter().find(|r| r.3 <= Utc::now());
    if let Some((id, app, _, _, title, company, applied)) = due {
        return Ok(Json(json!({ "kind": "followup", "followupId": id, "applicationId": app, "jobTitle": title, "company": company, "appliedAt": applied })));
    }
    Ok(Json(Value::Null))
}

pub async fn export(state: &AppState, user_id: Uuid) -> ApiResult<Value> {
    let rows: Vec<(Uuid, i32, DateTime<Utc>, String, Option<String>, Option<DateTime<Utc>>)> =
        sqlx::query_as("SELECT application_id, seq, due_at, status, sent_to, sent_at FROM followups WHERE user_id = $1 ORDER BY due_at")
            .bind(user_id)
            .fetch_all(&state.db)
            .await?;
    Ok(json!(rows
        .into_iter()
        .map(|(a, seq, due, status, to, at)| json!({ "applicationId": a, "seq": seq, "dueAt": due, "status": status, "sentTo": to, "sentAt": at }))
        .collect::<Vec<_>>()))
}
