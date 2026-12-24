//! Operator endpoints (ADMIN_TOKEN) and housekeeping for the application
//! agent (Phase H): metrics, and deleting old cloud-browser screenshots.

use std::time::Duration;

use axum::{
    extract::{Query, State},
    http::HeaderMap,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError},
    AppState,
};

/// Screenshots are kept this long after a run ends.
pub const SHOT_RETENTION_DAYS: i64 = 30;

pub(crate) fn admin(state: &AppState, headers: &HeaderMap) -> ApiResult<()> {
    let Some(expected) = state.config.admin_token.as_deref() else {
        return Err(AppError::NotFound("Not found".into()));
    };
    let ip = crate::auth::client_ip(headers);
    // wrong tokens from one address are limited (MX-15)
    state.limiter.ip_check("admin", &ip, crate::auth::ip_limits::ADMIN)?;
    let given = headers.get("x-admin-token").and_then(|v| v.to_str().ok()).unwrap_or("");
    let same = given.len() == expected.len() && given.bytes().zip(expected.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0;
    if same {
        Ok(())
    } else {
        state.limiter.ip_count("admin", &ip, crate::auth::ip_limits::ADMIN.1);
        // A wrong token is a guess; no token at all is just a page asked for.
        if !given.is_empty() {
            crate::alerts::record_auth_failure(crate::alerts::AuthFailure::AdminToken);
        }
        Err(AppError::Unauthorized)
    }
}

#[derive(Deserialize)]
pub struct MetricsQuery {
    days: Option<i32>,
}

/// Operations alerts: open and recent problems, and the channels they go to.
pub async fn alerts(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    Ok(Json(crate::alerts::overview(&state).await?))
}

/// Sends a test alert to every configured channel and says which got it,
/// so delivery is checked, not assumed.
pub async fn alerts_test(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    if crate::alerts::channels(&state).is_empty() {
        return Err(AppError::Conflict(
            "No alert channel is configured: set ALERT_WEBHOOK_URL and/or ALERT_TELEGRAM_CHAT_ID (with the Telegram bot).".into(),
        ));
    }
    let delivered = crate::alerts::send(&state, "test", "Test alert. If you can read this, MATRIX's operations alerts reach you.").await;
    let ok = delivered.iter().all(|d| d.ok);
    Ok(Json(json!({ "ok": ok, "delivered": delivered })))
}

/// How the application agent is doing: funnel, channels, AI, browser,
/// extension and limits, over the last `days` (default 30).
pub async fn metrics(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<MetricsQuery>) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let days = q.days.unwrap_or(30).clamp(1, 365);
    let db = &state.db;
    let since = format!("now() - interval '{days} days'");

    let by = |sql: String| async move {
        let rows: Vec<(Option<String>, i64)> = sqlx::query_as(&sql).fetch_all(db).await?;
        Ok::<_, AppError>(Value::Object(rows.into_iter().map(|(k, n)| (k.unwrap_or_else(|| "none".into()), json!(n))).collect()))
    };
    let names = |sql: String| async move { Ok::<Vec<String>, AppError>(sqlx::query_scalar(&sql).fetch_all(db).await?) };
    let count = |sql: String| async move { Ok::<i64, AppError>(sqlx::query_scalar(&sql).fetch_one(db).await?) };

    let started = count(format!("SELECT count(*) FROM agent_runs WHERE created_at > {since}")).await?;
    let reached = count(format!(
        "SELECT count(DISTINCT s.run_id) FROM agent_steps s JOIN agent_runs r ON r.id = s.run_id \
         WHERE r.created_at > {since} AND s.kind = 'approval' AND s.title = 'Waiting for your approval'"
    ))
    .await?;
    let approved = count(format!(
        "SELECT count(DISTINCT detail->>'runId') FROM audit_log WHERE at > {since} AND action IN ('agent_approved', 'browser_fill')"
    ))
    .await?;
    let sent = count(format!("SELECT count(*) FROM audit_log WHERE at > {since} AND action = 'application_sent'")).await?;
    let median_minutes: Option<f64> = sqlx::query_scalar(&format!(
        "SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM finished_at - created_at) / 60) \
         FROM agent_runs WHERE status = 'done' AND created_at > {since}"
    ))
    .fetch_one(db)
    .await?;

    Ok(Json(json!({
        "days": days,
        "accounts": {
            "total": count("SELECT count(*) FROM users".into()).await?,
            "bySource": by("SELECT signup_source, count(*) FROM users GROUP BY 1".into()).await?,
            "withGoogle": count("SELECT count(*) FROM users WHERE google_sub IS NOT NULL".into()).await?,
            "signups": count(format!("SELECT count(*) FROM users WHERE created_at > {since}")).await?,
            "logins": by(format!("SELECT COALESCE(detail->>'method', 'password'), count(*) FROM audit_log WHERE at > {since} AND action = 'login' GROUP BY 1")).await?,
            "usersSignedIn": count(format!("SELECT count(DISTINCT user_id) FROM audit_log WHERE at > {since} AND action IN ('login', 'signup')")).await?,
        },
        "funnel": { "started": started, "reachedApproval": reached, "approved": approved, "sent": sent, "medianMinutesToSend": median_minutes },
        "runs": {
            "byStatus": by(format!("SELECT status, count(*) FROM agent_runs WHERE created_at > {since} GROUP BY 1")).await?,
            "byChannel": by(format!("SELECT channel, count(*) FROM agent_runs WHERE created_at > {since} GROUP BY 1")).await?,
            "bySource": by(format!("SELECT source, count(*) FROM agent_runs WHERE created_at > {since} GROUP BY 1")).await?,
        },
        "sentBy": by(format!("SELECT detail->>'by', count(*) FROM audit_log WHERE at > {since} AND action = 'application_sent' GROUP BY 1")).await?,
        "ai": {
            "configured": state.llm.is_some(),
            "text": state.llm.as_ref().map(|l| format!("{} {}", l.vendor(), l.model)),
            "vision": state.vision.as_ref().map(|v| v.models.join(", ")),
            "consentedUsers": count("SELECT count(*) FROM user_settings WHERE ai_drafts".into()).await?,
            "drafts": by(format!("SELECT CASE WHEN (detail->>'used')::boolean THEN 'ai' ELSE 'template' END, count(*) FROM audit_log WHERE at > {since} AND action = 'ai_draft' GROUP BY 1")).await?,
            "labelMatches": count(format!("SELECT count(*) FROM audit_log WHERE at > {since} AND action = 'ai_label_match'")).await?,
            "screenshotChecks": by(format!("SELECT detail->>'purpose', count(*) FROM audit_log WHERE at > {since} AND action = 'ai_vision' GROUP BY 1")).await?,
        },
        "browser": {
            "workerOnline": state.cloud_browser(),
            "fills": count(format!("SELECT count(*) FROM audit_log WHERE at > {since} AND action = 'browser_fill'")).await?,
            "submitApprovals": count(format!("SELECT count(*) FROM audit_log WHERE at > {since} AND action = 'browser_submit_approved'")).await?,
            "handoffs": by(format!("SELECT detail->>'reason', count(*) FROM audit_log WHERE at > {since} AND action = 'browser_handoff' GROUP BY 1 ORDER BY 2 DESC LIMIT 10")).await?,
            // Where the cloud browser ends, per applicant-tracking system:
            // "Keka · submitted", "Company site · handoff: captcha", …
            "outcomesByAts": by(format!(
                "SELECT COALESCE(r.draft->>'ats', 'unknown') || ' · ' || CASE \
                   WHEN a.action = 'application_sent' THEN 'submitted' \
                   WHEN a.action = 'browser_fill' THEN 'fill started' \
                   ELSE 'handoff: ' || COALESCE(a.detail->>'reason', 'other') END, count(*) \
                 FROM audit_log a JOIN agent_runs r ON r.id::text = a.detail->>'runId' \
                 WHERE a.at > {since} AND (a.action IN ('browser_fill', 'browser_handoff') \
                   OR (a.action = 'application_sent' AND a.detail->>'by' = 'browser')) \
                 GROUP BY 1 ORDER BY 2 DESC LIMIT 40"
            ))
            .await?,
            "filledFormsByAts": by(format!(
                "SELECT COALESCE(r.draft->>'ats', 'unknown'), count(DISTINCT r.id) FROM agent_steps s \
                   JOIN agent_runs r ON r.id = s.run_id \
                 WHERE r.created_at > {since} AND s.kind = 'approval' AND s.data->>'gate' = 'submit' GROUP BY 1"
            ))
            .await?,
        },
        "extension": {
            "connectedUsers": count("SELECT count(*) FROM extension_tokens".into()).await?,
            "fills": count(format!("SELECT count(*) FROM audit_log WHERE at > {since} AND action = 'extension_filled'")).await?,
        },
        // Career-page coverage: automated sources that fail, haven't
        // succeeded in two crawl intervals, or find nothing.
        "sources": {
            "automated": count("SELECT count(*) FROM job_sources WHERE kind <> 'manual'".into()).await?,
            "manual": count("SELECT count(*) FROM job_sources WHERE kind = 'manual'".into()).await?,
            "byKind": by("SELECT kind, count(*) FROM job_sources GROUP BY 1 ORDER BY 2 DESC".into()).await?,
            "companiesWithOpenJobs": count("SELECT count(DISTINCT company_id) FROM jobs WHERE status = 'open' AND verification = 'live'".into()).await?,
            "failing": names(
                "SELECT company_id || ': ' || left(last_error, 160) FROM job_sources WHERE kind <> 'manual' AND last_error IS NOT NULL ORDER BY 1"
                    .into(),
            )
            .await?,
            "stale": names(format!(
                "SELECT company_id FROM job_sources WHERE kind <> 'manual' AND (last_success_at IS NULL OR last_success_at < now() - interval '{} hours') ORDER BY 1",
                state.config.crawl_interval_hours * 2
            )).await?,
            "findingNothing": names(
                "SELECT s.company_id FROM job_sources s WHERE s.kind <> 'manual' AND COALESCE(s.last_found, 0) = 0 \
                   AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.company_id = s.company_id AND j.status = 'open' AND j.owner_id IS NULL) ORDER BY 1"
                    .into(),
            )
            .await?,
        },
        // nightly dry-run checks of real apply forms, latest per target
        "canary": super::canary::latest(&state).await?,
        "limitsHit": by(format!("SELECT detail->>'limit', count(*) FROM audit_log WHERE at > {since} AND action = 'limit_hit' GROUP BY 1")).await?,
        // What became of submissions: unknown ones need a person (0033).
        "submissionOutcomes": by(format!("SELECT COALESCE(outcome, 'in_progress'), count(*) FROM submissions WHERE created_at > {since} GROUP BY 1")).await?,
        // Pasted job links (Apply Anywhere): what was read, what failed and why.
        "jobLinks": {
            "byStatus": by(format!("SELECT status, count(*) FROM job_intakes WHERE created_at > {since} GROUP BY 1")).await?,
            "failedBy": by(format!("SELECT error_code, count(*) FROM job_intakes WHERE created_at > {since} AND status = 'failed' GROUP BY 1 ORDER BY 2 DESC")).await?,
            "byAts": by(format!("SELECT ats, count(*) FROM job_intakes WHERE created_at > {since} GROUP BY 1 ORDER BY 2 DESC")).await?,
            "byMethod": by(format!("SELECT method, count(*) FROM job_intakes WHERE created_at > {since} AND status = 'ready' GROUP BY 1")).await?,
        },
    })))
}

/// Deletes the screenshots of runs that ended more than 30 days ago.
/// ATS-wise analytics over the last `days` (default 90): per applicant-tracking
/// system, each stage as numerator / denominator (ats_analytics.rs). Demo
/// jobs are left out.
pub async fn ats_analytics(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<MetricsQuery>) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let days = q.days.unwrap_or(90).clamp(1, 365);
    let db = &state.db;
    type Row = (String, Option<String>, Option<Value>, Option<Value>, bool, Option<String>, Option<String>, Option<f64>);
    let rows: Vec<Row> = sqlx::query_as(&format!(
        "SELECT j.source_url, j.source_kind, r.draft->'metrics'->'fill', r.draft->'metrics'->'submit', \
           (r.browser_task IN ('submit', 'submitting') OR r.draft->'metrics' ? 'submit' OR s.status IS NOT NULL), \
           s.status, r.stop_code, extract(epoch FROM r.finished_at - r.created_at)::float8 \
         FROM agent_runs r JOIN applications a ON a.id = r.application_id JOIN jobs j ON j.id = a.job_id \
         LEFT JOIN LATERAL (SELECT status FROM submissions WHERE run_id = r.id AND method = 'browser' ORDER BY created_at DESC LIMIT 1) s ON true \
         WHERE r.channel = 'page' AND j.verification = 'live' AND r.created_at > now() - interval '{days} days'"
    ))
    .fetch_all(db)
    .await?;
    let runs: Vec<crate::ats_analytics::RunFacts> = rows
        .into_iter()
        .map(|(url, kind, fill, submit, approved, submission, stop, secs)| crate::ats_analytics::RunFacts {
            ats: crate::ats::detect(&url, kind.as_deref()).name.to_string(),
            url,
            fill: fill.filter(|v| v.is_object()),
            submit: submit.filter(|v| v.is_object()),
            approved,
            submission,
            stop,
            total_secs: secs,
        })
        .collect();
    let jobs: Vec<(String, Option<String>)> =
        sqlx::query_as("SELECT source_url, source_kind FROM jobs WHERE verification = 'live' AND status = 'open'").fetch_all(db).await?;
    let mut discovered = std::collections::BTreeMap::new();
    for (url, kind) in jobs {
        *discovered.entry(crate::ats::detect(&url, kind.as_deref()).name.to_string()).or_insert(0u64) += 1;
    }
    // Distinct live forms the nightly read-only check opened, per ATS.
    let opened: Vec<(String, String)> =
        sqlx::query_as(&format!("SELECT ats, url FROM form_canaries WHERE opened AND checked_at > now() - interval '{days} days'")).fetch_all(db).await?;
    let mut live_forms: std::collections::BTreeMap<String, std::collections::BTreeSet<String>> = Default::default();
    for (ats, url) in opened {
        live_forms.entry(ats).or_default().insert(url);
    }
    Ok(Json(json!({
        "days": days,
        "note": "Each stage is its own rate with numerator, denominator and sample size; they are not combined. Rates under 5 samples are marked smallSample.",
        "byAts": crate::ats_analytics::by_ats_with_forms(&runs, &discovered, &live_forms),
    })))
}

pub async fn purge_shots(state: &AppState) -> ApiResult<usize> {
    let ids: Vec<Uuid> = sqlx::query_scalar(&format!(
        "SELECT id FROM agent_runs WHERE finished_at < now() - interval '{SHOT_RETENTION_DAYS} days' AND shots_purged_at IS NULL LIMIT 500"
    ))
    .fetch_all(&state.db)
    .await?;
    for id in &ids {
        let dir = state.config.upload_dir.join("shots").join(id.to_string());
        match tokio::fs::remove_dir_all(&dir).await {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                tracing::warn!("retention: screenshots of run {id} not removed: {e}");
                continue;
            }
        }
        sqlx::query("UPDATE agent_steps SET data = '{\"shotPurged\": true}' WHERE run_id = $1 AND data ? 'shot'")
            .bind(id)
            .execute(&state.db)
            .await?;
        sqlx::query("UPDATE agent_runs SET shots_purged_at = now() WHERE id = $1")
            .bind(id)
            .execute(&state.db)
            .await?;
    }
    Ok(ids.len())
}

/// Runs the retention job now (it also runs every hour).
pub async fn retention(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    Ok(Json(json!({ "runsPurged": purge_shots(&state).await? })))
}

pub fn spawn_retention(state: AppState) {
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(120)).await;
        loop {
            match purge_shots(&state).await {
                Ok(0) => {}
                Ok(n) => tracing::info!("retention: removed screenshots of {n} finished runs"),
                Err(e) => tracing::warn!("retention: {e}"),
            }
            tokio::time::sleep(Duration::from_secs(3600)).await;
        }
    });
}

/// The candidate's own audit trail: what MATRIX did and what was sent where.
pub async fn my_audit(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Vec<crate::audit::Entry>>> {
    Ok(Json(crate::audit::load(&state.db, user.id, 200).await?))
}

/* ------------------------------------------------------------------ SMTP */

/// The last test email: (reply or problem, accepted, confirmed).
async fn last_smtp_test(db: &sqlx::PgPool) -> ApiResult<Value> {
    type Row = (chrono::DateTime<chrono::Utc>, bool, String, Option<chrono::DateTime<chrono::Utc>>);
    let row: Option<Row> = sqlx::query_as("SELECT sent_at, accepted, reply, confirmed_at FROM smtp_tests ORDER BY sent_at DESC LIMIT 1").fetch_optional(db).await?;
    Ok(row.map(|(at, accepted, reply, confirmed)| json!({ "sentAt": at, "acceptedByServer": accepted, "reply": reply, "confirmedAt": confirmed })).unwrap_or(Value::Null))
}

/// Whether MATRIX can really send email, each part checked on its own, now:
/// settings present, server reached, login accepted, and a test email that
/// the operator saw arrive. Never shows credentials.
pub async fn smtp(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let found = match &state.mailer {
        Some(m) => m.diagnose().await,
        None => Default::default(),
    };
    let last = last_smtp_test(&state.db).await?;
    let delivered = last["confirmedAt"].is_string();
    Ok(Json(json!({
        "SMTP_CONFIGURED": found.configured,
        "SMTP_CONNECTION_VALID": found.connection_valid,
        "SMTP_AUTHENTICATED": found.authenticated,
        "SMTP_TEST_DELIVERY_SUCCESSFUL": delivered,
        "problem": found.problem,
        "lastTest": last,
        "next": if !found.configured { "Set SMTP_URL and SMTP_FROM on the API, then check again." }
                else if !found.connection_valid || found.authenticated == Some(false) { "Fix the problem above, then check again." }
                else if !delivered { "POST /api/admin/smtp/test {\"to\": \"your own address\"}; when it's in the inbox, POST /api/admin/smtp/confirm {\"code\": \"…\"}." }
                else { "Nothing: email works." },
    })))
}

#[derive(Deserialize)]
pub struct SmtpTest {
    to: String,
}

/// Sends a test email with an attachment to the operator's own address.
pub async fn smtp_test(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<SmtpTest>) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let to = body.to.trim();
    if !super::auth::valid_email(to) {
        return Err(AppError::BadRequest("Give the address to send the test to.".into()));
    }
    let Some(mailer) = &state.mailer else {
        return Err(AppError::Conflict("SMTP_URL and SMTP_FROM aren't set on the API.".into()));
    };
    let today: i64 = sqlx::query_scalar("SELECT count(*) FROM smtp_tests WHERE sent_at > now() - interval '1 hour'").fetch_one(&state.db).await?;
    if today >= 10 {
        return Err(AppError::TooManyRequests("Ten test emails an hour is enough.".into()));
    }
    let code = Uuid::new_v4().simple().to_string()[..8].to_string();
    let sent = mailer.send_test(to, &code).await;
    let (accepted, reply) = match &sent {
        Ok(reply) => (true, reply.clone()),
        Err(e) => (false, e.to_string()),
    };
    sqlx::query("INSERT INTO smtp_tests (code, accepted, reply) VALUES ($1, $2, $3)").bind(&code).bind(accepted).bind(&reply).execute(&state.db).await?;
    Ok(Json(json!({
        "acceptedByServer": accepted,
        "reply": reply,
        "next": if accepted { "The server took it. Delivery counts only once you confirm the code in the email: POST /api/admin/smtp/confirm." } else { "Not sent." },
    })))
}

#[derive(Deserialize)]
pub struct SmtpConfirm {
    code: String,
}

/// The test email arrived: the code in it proves it.
pub async fn smtp_confirm(State(state): State<AppState>, headers: HeaderMap, Json(body): Json<SmtpConfirm>) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let ok = sqlx::query("UPDATE smtp_tests SET confirmed_at = now() WHERE code = $1 AND accepted AND confirmed_at IS NULL AND sent_at > now() - interval '7 days'")
        .bind(body.code.trim())
        .execute(&state.db)
        .await?;
    if ok.rows_affected() == 0 {
        return Err(AppError::NotFound("No test email with this code.".into()));
    }
    Ok(Json(json!({ "SMTP_TEST_DELIVERY_SUCCESSFUL": true })))
}

/* ------------------------------------------------------- beta accounts */

type UserRow = (
    Uuid,
    Option<String>,
    String,
    chrono::DateTime<chrono::Utc>,
    Option<chrono::DateTime<chrono::Utc>>,
    Option<String>,
    Option<chrono::DateTime<chrono::Utc>>,
    i64,
    i64,
    i64,
    i64,
);

/// The beta's accounts: when each signed up and last signed in, how much it
/// uses MATRIX, and whether it is paused. Only the sign-in email is shown;
/// profiles, resumes and applications stay the students' own.
pub async fn users(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let rows: Vec<UserRow> = sqlx::query_as(
        "SELECT u.id, u.email::text, u.signup_source, u.created_at, u.suspended_at, u.suspended_reason, \
           (SELECT max(a.at) FROM audit_log a WHERE a.user_id = u.id AND a.action IN ('login', 'signup', 'signup_telegram')), \
           (SELECT count(*) FROM applications p WHERE p.user_id = u.id), \
           (SELECT count(*) FROM agent_runs r WHERE r.user_id = u.id AND r.created_at > now() - interval '7 days'), \
           (SELECT count(*) FROM audit_log a WHERE a.user_id = u.id AND a.action LIKE 'ai\\_%' AND a.at > now() - interval '1 day'), \
           (SELECT count(*) FROM agent_runs r WHERE r.user_id = u.id AND r.status = 'handoff' AND r.updated_at > now() - interval '7 days') \
         FROM users u ORDER BY u.created_at",
    )
    .fetch_all(&state.db)
    .await?;
    let users: Vec<Value> = rows
        .into_iter()
        .map(|(id, email, source, created, suspended, reason, last, apps, runs, ai_today, handed_back)| {
            json!({
                "id": id, "email": email, "signupSource": source, "createdAt": created,
                "lastSignInAt": last, "applications": apps, "runsLast7Days": runs,
                // AI uses in the last 24 hours (one per assistant message, draft, label match, ...)
                "aiUsesLast24h": ai_today,
                // runs that stopped and went back to the student, last 7 days
                "runsHandedBackLast7Days": handed_back,
                "suspendedAt": suspended, "suspendedReason": reason,
            })
        })
        .collect();
    Ok(Json(json!({ "total": users.len(), "users": users })))
}

#[derive(Deserialize, Default)]
struct SuspendBody {
    reason: Option<String>,
}

/// Pauses an account: every web session, the extension's connection, the
/// Telegram link and any pending Telegram connect code end now, and no sign-in
/// route works until it is resumed. Queued cloud-browser work isn't started;
/// a browser already working on the form finishes, because stopping it
/// part-way through Submit is how an outcome becomes unknown. Data is kept.
/// Body (optional): `{"reason": "..."}`, for the operator's own record.
pub async fn suspend_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<Uuid>,
    body: axum::body::Bytes,
) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let body: SuspendBody = if body.is_empty() {
        SuspendBody::default()
    } else {
        serde_json::from_slice(&body).map_err(|_| AppError::BadRequest("Send {\"reason\": \"...\"} or nothing.".into()))?
    };
    let reason = body.reason.map(|r| r.trim().chars().take(300).collect::<String>()).filter(|r| !r.is_empty());
    let mut tx = state.db.begin().await?;
    let found = sqlx::query(
        "UPDATE users SET suspended_at = COALESCE(suspended_at, now()), suspended_reason = $2, updated_at = now() WHERE id = $1",
    )
    .bind(id)
    .bind(&reason)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if found == 0 {
        return Err(AppError::NotFound("No account with this id.".into()));
    }
    let sessions = sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(id).execute(&mut *tx).await?.rows_affected();
    let extension = sqlx::query("DELETE FROM extension_tokens WHERE user_id = $1").bind(id).execute(&mut *tx).await?.rows_affected();
    let telegram = sqlx::query("DELETE FROM telegram_links WHERE user_id = $1").bind(id).execute(&mut *tx).await?.rows_affected();
    sqlx::query("DELETE FROM telegram_link_codes WHERE user_id = $1").bind(id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES ($1, 'account_suspended', $2)")
        .bind(id)
        .bind(json!({ "by": "operator", "sessionsEnded": sessions }))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let in_browser: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM agent_runs WHERE user_id = $1 AND status = 'browser' AND browser_claimed_at IS NOT NULL",
    )
    .bind(id)
    .fetch_one(&state.db)
    .await?;
    tracing::info!("operator paused account {id}: {sessions} sessions ended");
    Ok(Json(json!({
        "suspended": true,
        "sessionsEnded": sessions,
        "extensionDisconnected": extension > 0,
        "telegramUnlinked": telegram > 0,
        "browserTasksFinishing": in_browser,
    })))
}

/// Resumes a paused account. The student signs in again and reconnects the
/// extension and Telegram themselves; queued cloud-browser work goes on.
pub async fn resume_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<Uuid>,
) -> ApiResult<Json<Value>> {
    admin(&state, &headers)?;
    let was: Option<bool> = sqlx::query_scalar(
        "UPDATE users u SET suspended_at = NULL, suspended_reason = NULL, updated_at = now() \
         FROM users old WHERE u.id = $1 AND old.id = u.id RETURNING old.suspended_at IS NOT NULL",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await?;
    let Some(was) = was else {
        return Err(AppError::NotFound("No account with this id.".into()));
    };
    if was {
        sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES ($1, 'account_resumed', $2)")
            .bind(id)
            .bind(json!({ "by": "operator" }))
            .execute(&state.db)
            .await?;
        tracing::info!("operator resumed account {id}");
    }
    Ok(Json(json!({ "resumed": was })))
}
