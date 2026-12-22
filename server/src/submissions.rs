//! The record of each application really sent (table `submissions`): what
//! went where, on which approval, and how we know it arrived.
//!
//! - `begin` is called just before Submit is pressed or the email leaves. It
//!   needs a stored approval, and the database allows one live submission
//!   per application: a second attempt is refused until the first is known
//!   to have failed. That holds across retries, crashes and double taps.
//! - `finish` closes it with what is known: verified only with evidence.
//! - an attempt that was cut off stays unverified, and the candidate settles
//!   it (`agent::reconcile_run`); MATRIX never guesses.

use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::{ApiResult, AppError};

pub struct Begin<'a> {
    pub run_id: Uuid,
    /// browser, matrix_email, candidate_page or candidate_email
    pub method: &'a str,
    pub target: &'a str,
    pub resume: Option<Value>,
}

/// Name, size and fingerprint of the file that goes with the application.
pub fn resume_version(file: &(String, String, Vec<u8>)) -> Value {
    json!({ "name": file.0, "type": file.1, "bytes": file.2.len(), "sha256": hex::encode(Sha256::digest(&file.2)) })
}

/// Opens the submission; a Conflict says why it must not be sent.
///
/// Takes a connection, so it can be one transaction with whatever claims the
/// attempt: either both happen or neither.
pub async fn begin(db: &mut sqlx::PgConnection, b: Begin<'_>) -> ApiResult<()> {
    let approval: Option<(String, chrono::DateTime<chrono::Utc>)> = sqlx::query_as(
        "SELECT title, at FROM agent_steps WHERE run_id = $1 AND kind = 'act' AND title LIKE 'You approved%' ORDER BY seq DESC LIMIT 1",
    )
    .bind(b.run_id)
    .fetch_optional(&mut *db)
    .await?;
    let Some((step, at)) = approval else {
        return Err(AppError::Conflict("This application hasn't been approved, so it can't be sent.".into()));
    };
    type Row = (Uuid, Uuid, String, String, Option<String>, String);
    let (user_id, application_id, job_id, url, source_kind, employer): Row = sqlx::query_as(
        "SELECT r.user_id, r.application_id, j.id, j.source_url, j.source_kind, c.name FROM agent_runs r \
           JOIN applications a ON a.id = r.application_id JOIN jobs j ON j.id = a.job_id JOIN companies c ON c.id = j.company_id \
         WHERE r.id = $1",
    )
    .bind(b.run_id)
    .fetch_one(&mut *db)
    .await?;
    let opened = sqlx::query(
        "INSERT INTO submissions (user_id, application_id, run_id, job_id, employer, application_url, ats, method, target, resume, approval, status) \
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'submitting') ON CONFLICT DO NOTHING",
    )
    .bind(user_id)
    .bind(application_id)
    .bind(b.run_id)
    .bind(job_id)
    .bind(employer)
    .bind(&url)
    .bind(crate::ats::detect(&url, source_kind.as_deref()).name)
    .bind(b.method)
    .bind(b.target.chars().take(500).collect::<String>())
    .bind(b.resume)
    .bind(json!({ "step": step, "at": at, "by": "candidate" }))
    .execute(&mut *db)
    .await?;
    if opened.rows_affected() == 0 {
        return Err(AppError::Conflict(already_sent(live(&mut *db, application_id).await?.as_deref())));
    }
    Ok(())
}

/// Why an application with a live submission can't be sent again.
pub fn already_sent(status: Option<&str>) -> String {
    match status {
        Some("submitted_verified") => "This application was already sent, and the company confirmed it.",
        Some("submitting") => "This application is being sent right now.",
        _ => "This application may already have been sent. Check your email for a confirmation from the company and tell MATRIX first, so it isn't sent twice.",
    }
    .to_string()
}

/// The status of the application's live (not failed) submission, if any.
pub async fn live<'e>(db: impl sqlx::PgExecutor<'e>, application_id: Uuid) -> ApiResult<Option<String>> {
    Ok(sqlx::query_scalar("SELECT status FROM submissions WHERE application_id = $1 AND status NOT IN ('failed', 'bounced')")
        .bind(application_id)
        .fetch_optional(db)
        .await?)
}

/// What a final status says about the result (migration 0033): sent but
/// not confirmed is "unconfirmed"; use [`finish_unknown`] when MATRIX can't
/// tell whether it was sent at all.
pub fn outcome_of(status: &str) -> Option<&'static str> {
    match status {
        "submitted_verified" => Some("confirmed"),
        "submitted_unverified" => Some("unconfirmed"),
        "failed" | "bounced" => Some("failed"),
        _ => None,
    }
}

/// Closes the run's open submission. Returns false when there was none.
pub async fn finish(db: &sqlx::PgPool, run_id: Uuid, status: &str, evidence: Option<Value>, failure: Option<&str>) -> ApiResult<bool> {
    debug_assert!(status != "submitted_verified" || evidence.is_some(), "verified needs evidence");
    close(db, run_id, status, outcome_of(status), evidence, failure).await
}

/// Closes the run's open submission when nobody can tell whether it was
/// sent: the page broke after Submit, or the mail server never answered.
/// Never retried; the candidate settles it.
pub async fn finish_unknown(db: &sqlx::PgPool, run_id: Uuid, failure: &str) -> ApiResult<bool> {
    close(db, run_id, "submitted_unverified", Some("unknown"), None, Some(failure)).await
}

async fn close(db: &sqlx::PgPool, run_id: Uuid, status: &str, outcome: Option<&str>, evidence: Option<Value>, failure: Option<&str>) -> ApiResult<bool> {
    let done = sqlx::query(
        "UPDATE submissions SET status = $2, outcome = $5, evidence = COALESCE($3, evidence), failure_reason = $4, updated_at = now() \
         WHERE run_id = $1 AND status IN ('submitting', 'submitted_unverified')",
    )
    .bind(run_id)
    .bind(status)
    .bind(evidence)
    .bind(failure.map(|f| f.chars().take(500).collect::<String>()))
    .bind(outcome)
    .execute(db)
    .await?;
    Ok(done.rows_affected() > 0)
}

/// Records the Message-ID an email went out with, and what the mail
/// server said: smtp_accepted, or unknown when the connection broke.
pub async fn mark_email(db: &sqlx::PgPool, run_id: Uuid, message_id: &str, delivery: &str) -> ApiResult<()> {
    sqlx::query(
        "UPDATE submissions SET message_id = $2, delivery_status = $3, delivery_at = now(), updated_at = now() \
         WHERE id = (SELECT id FROM submissions WHERE run_id = $1 ORDER BY created_at DESC LIMIT 1)",
    )
    .bind(run_id)
    .bind(message_id)
    .bind(delivery)
    .execute(db)
    .await?;
    Ok(())
}

/// A delivery report from the mail provider, as `email_events` receives it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum DeliveryEvent {
    /// The recipient's mail server accepted it. Not a confirmation: the
    /// submission stays unverified.
    Delivered,
    /// Returned for good: the application did not arrive.
    Bounced,
    /// Delayed or returned for now; the provider keeps trying.
    Deferred,
}

impl DeliveryEvent {
    pub fn parse(event: &str) -> Option<Self> {
        match event.trim().to_lowercase().replace(['-', ' '], "_").as_str() {
            "delivered" | "delivery" => Some(Self::Delivered),
            "bounced" | "bounce" | "hard_bounce" | "hardbounce" | "permanent_failure" | "failed" | "dropped" | "rejected" => Some(Self::Bounced),
            "deferred" | "soft_bounce" | "softbounce" | "delayed" | "transient_failure" => Some(Self::Deferred),
            _ => None,
        }
    }
}

/// `<id@host>` and `id@host` are the same Message-ID.
pub fn normalize_message_id(id: &str) -> String {
    format!("<{}>", id.trim().trim_start_matches('<').trim_end_matches('>'))
}

/// Applies a delivery report to the submission sent with that Message-ID.
/// Returns (run, user, submission status after) when one matched.
pub async fn delivery_event(db: &sqlx::PgPool, message_id: &str, event: DeliveryEvent, detail: Value) -> ApiResult<Option<(Uuid, Uuid, String)>> {
    let id = normalize_message_id(message_id);
    let row: Option<(Uuid, Uuid, String)> = match event {
        // A later "delivered" never overrides a bounce.
        DeliveryEvent::Delivered => sqlx::query_as(
            "UPDATE submissions SET delivery_status = 'delivered', delivery_detail = $2, delivery_at = now(), updated_at = now() \
             WHERE message_id = $1 AND delivery_status IS DISTINCT FROM 'bounced' RETURNING run_id, user_id, status",
        )
        .bind(&id)
        .bind(&detail)
        .fetch_optional(db)
        .await?,
        // A bounce ends an unconfirmed submission; one the employer already
        // confirmed keeps its status, and the report is kept beside it.
        DeliveryEvent::Bounced => sqlx::query_as(
            "UPDATE submissions SET delivery_status = 'bounced', delivery_detail = $2, delivery_at = now(), updated_at = now(), \
               status = CASE WHEN status IN ('submitting', 'submitted_unverified') THEN 'bounced' ELSE status END, \
               outcome = CASE WHEN status IN ('submitting', 'submitted_unverified') THEN 'failed' ELSE outcome END, \
               failure_reason = CASE WHEN status IN ('submitting', 'submitted_unverified') THEN left('The email bounced: ' || COALESCE($2->>'reason', 'no reason given'), 500) ELSE failure_reason END \
             WHERE message_id = $1 RETURNING run_id, user_id, status",
        )
        .bind(&id)
        .bind(&detail)
        .fetch_optional(db)
        .await?,
        DeliveryEvent::Deferred => sqlx::query_as(
            "UPDATE submissions SET delivery_detail = $2, updated_at = now() WHERE message_id = $1 RETURNING run_id, user_id, status",
        )
        .bind(&id)
        .bind(&detail)
        .fetch_optional(db)
        .await?,
    };
    Ok(row)
}

/// Emails cut off by a restart: they may or may not have left, so the
/// candidate checks the copy they get in Cc. Runs once at startup, when no
/// email can still be on its way out of this process.
pub async fn recover_interrupted(db: &sqlx::PgPool) -> ApiResult<u64> {
    let runs: Vec<Uuid> = sqlx::query_scalar(
        "UPDATE submissions SET status = 'submitted_unverified', outcome = 'unknown', failure_reason = 'MATRIX restarted while sending', updated_at = now() \
         WHERE status = 'submitting' AND method = 'matrix_email' RETURNING run_id",
    )
    .fetch_all(db)
    .await?;
    for id in &runs {
        sqlx::query("UPDATE agent_runs SET stop_code = 'unconfirmed', draft = draft - 'sending' WHERE id = $1 AND status = 'handoff'")
            .bind(id)
            .execute(db)
            .await?;
        crate::routes::agent::add_step(
            db,
            *id,
            "observe",
            "I couldn't confirm the email was sent",
            Some("MATRIX restarted while sending it. If the copy reached your inbox (you're in Cc), it went out. Tell me which it is, so it isn't sent twice."),
            None,
        )
        .await?;
    }
    Ok(runs.len() as u64)
}

/// A submission, for the run's page and the data export.
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Submission {
    pub job_id: String,
    pub employer: String,
    pub application_url: String,
    pub ats: String,
    pub method: String,
    pub target: String,
    pub resume: Option<Value>,
    pub approval: Value,
    pub status: String,
    /// confirmed, unconfirmed, unknown or failed; None while submitting (0033).
    pub outcome: Option<String>,
    pub evidence: Option<Value>,
    pub failure_reason: Option<String>,
    /// smtp_accepted, delivered, bounced or unknown (emails only).
    pub delivery_status: Option<String>,
    pub delivery_at: Option<chrono::DateTime<chrono::Utc>>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

const COLUMNS: &str = "job_id, employer, application_url, ats, method, target, resume, approval, status, outcome, evidence, failure_reason, delivery_status, delivery_at, created_at, updated_at";

/// The run's latest submission.
pub async fn of_run(db: &sqlx::PgPool, run_id: Uuid) -> ApiResult<Option<Submission>> {
    Ok(sqlx::query_as(&format!("SELECT {COLUMNS} FROM submissions WHERE run_id = $1 ORDER BY created_at DESC LIMIT 1"))
        .bind(run_id)
        .fetch_optional(db)
        .await?)
}

pub async fn export(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<Vec<Submission>> {
    Ok(sqlx::query_as(&format!("SELECT {COLUMNS} FROM submissions WHERE user_id = $1 ORDER BY created_at")).bind(user_id).fetch_all(db).await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delivery_events_from_common_providers() {
        for e in ["delivered", "Delivery"] {
            assert_eq!(DeliveryEvent::parse(e), Some(DeliveryEvent::Delivered), "{e}");
        }
        for e in ["bounce", "Bounced", "hard-bounce", "HardBounce", "dropped", "permanent_failure"] {
            assert_eq!(DeliveryEvent::parse(e), Some(DeliveryEvent::Bounced), "{e}");
        }
        for e in ["deferred", "soft_bounce", "SoftBounce", "delayed"] {
            assert_eq!(DeliveryEvent::parse(e), Some(DeliveryEvent::Deferred), "{e}");
        }
        assert_eq!(DeliveryEvent::parse("opened"), None, "opens and clicks are not delivery facts");
        assert_eq!(normalize_message_id("abc@matrix.example"), "<abc@matrix.example>");
        assert_eq!(normalize_message_id(" <abc@matrix.example> "), "<abc@matrix.example>");
    }

    #[test]
    fn resumes_are_told_apart_by_content() {
        let a = resume_version(&("cv.pdf".into(), "application/pdf".into(), b"one".to_vec()));
        let b = resume_version(&("cv.pdf".into(), "application/pdf".into(), b"two".to_vec()));
        assert_eq!(a["bytes"], 3);
        assert_ne!(a["sha256"], b["sha256"]);
    }

    #[test]
    fn refusals_say_what_to_do() {
        assert!(already_sent(Some("submitted_verified")).contains("confirmed"));
        assert_eq!(outcome_of("submitted_verified"), Some("confirmed"));
        assert_eq!(outcome_of("submitted_unverified"), Some("unconfirmed"), "unknown is never derived: it needs finish_unknown");
        assert_eq!(outcome_of("bounced"), Some("failed"));
        assert_eq!(outcome_of("submitting"), None);
        assert!(already_sent(Some("submitted_unverified")).contains("isn't sent twice"));
    }
}
