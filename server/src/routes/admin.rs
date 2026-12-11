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
    let given = headers.get("x-admin-token").and_then(|v| v.to_str().ok()).unwrap_or("");
    let same = given.len() == expected.len() && given.bytes().zip(expected.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0;
    if same {
        Ok(())
    } else {
        Err(AppError::Unauthorized)
    }
}

#[derive(Deserialize)]
pub struct MetricsQuery {
    days: Option<i32>,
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
                   AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.company_id = s.company_id AND j.status = 'open') ORDER BY 1"
                    .into(),
            )
            .await?,
        },
        // nightly dry-run checks of real apply forms, latest per target
        "canary": super::canary::latest(&state).await?,
        "limitsHit": by(format!("SELECT detail->>'limit', count(*) FROM audit_log WHERE at > {since} AND action = 'limit_hit' GROUP BY 1")).await?,
    })))
}

/// Deletes the screenshots of runs that ended more than 30 days ago.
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
