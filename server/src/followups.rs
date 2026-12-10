//! Follow-ups after applying, one system for the web, Telegram and email.
//!
//! - Two per submitted application: 7 and 14 days after applying.
//! - Active only while the application is Submitted or Under Review; any
//!   later status (Interview, Rejected, Offer) ends them.
//! - A follow-up email goes only after the candidate approves it, only to
//!   the address the application itself went to, at most twice, at least
//!   seven days apart.

use chrono::{DateTime, FixedOffset, Utc};
use uuid::Uuid;

use crate::error::ApiResult;

pub const ACTIVE_STATUSES: &str = "('Submitted', 'Under Review')";
pub const MIN_GAP_DAYS: i64 = 7;
pub const MAX_SENT: i64 = 2;

/// Creates the follow-ups of submitted applications that don't have them
/// yet (one application, or all). Safe to call any number of times.
pub async fn ensure(db: &sqlx::PgPool, application_id: Option<Uuid>) -> ApiResult<u64> {
    let n = sqlx::query(&format!(
        "INSERT INTO followups (id, application_id, user_id, seq, due_at) \
         SELECT gen_random_uuid(), a.id, a.user_id, s.seq, a.applied_at + s.seq * interval '7 days' \
         FROM applications a CROSS JOIN (VALUES (1), (2)) AS s(seq) \
         WHERE a.applied_at IS NOT NULL AND a.status IN {ACTIVE_STATUSES} AND ($1::uuid IS NULL OR a.id = $1) \
         ON CONFLICT (application_id, seq) DO NOTHING"
    ))
    .bind(application_id)
    .execute(db)
    .await?
    .rows_affected();
    Ok(n)
}

/// The address the application went to by email, if it did.
pub async fn sent_to(db: &sqlx::PgPool, application_id: Uuid) -> ApiResult<Option<String>> {
    Ok(sqlx::query_scalar(
        "SELECT draft->>'to' FROM agent_runs WHERE application_id = $1 AND channel = 'email' AND status = 'done' \
           AND draft->>'to' IS NOT NULL ORDER BY updated_at DESC LIMIT 1",
    )
    .bind(application_id)
    .fetch_optional(db)
    .await?
    .flatten())
}

/// India time for messages ("Tue 16 Dec, 11:30").
pub fn ist(at: DateTime<Utc>) -> String {
    let tz = FixedOffset::east_opt(5 * 3600 + 1800).expect("valid offset");
    at.with_timezone(&tz).format("%a %-d %b, %H:%M").to_string()
}

/// The template follow-up email (the candidate edits it before sending).
pub fn draft(title: &str, company: &str, applied: DateTime<Utc>, name: &str, contact: &str) -> (String, String) {
    let tz = FixedOffset::east_opt(5 * 3600 + 1800).expect("valid offset");
    let date = applied.with_timezone(&tz).format("%-d %B").to_string();
    let subject = format!("Following up: application for {title}");
    let mut body = format!(
        "Dear Hiring Team at {company},\n\n\
         I applied for the {title} role on {date} and wanted to follow up. I'm still very interested in the role, \
         and I'd be glad to share anything else that would help.\n\n\
         Thank you for your time.\n\nRegards,\n{name}"
    );
    if !contact.is_empty() {
        body.push('\n');
        body.push_str(contact);
    }
    (subject, body)
}

/// Hourly: create missing follow-ups.
pub fn spawn(db: sqlx::PgPool) {
    tokio::spawn(async move {
        loop {
            if let Err(e) = ensure(&db, None).await {
                tracing::warn!("follow-ups: {e:#}");
            }
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draft_is_addressed_and_signed() {
        let at = DateTime::parse_from_rfc3339("2026-12-01T06:00:00Z").unwrap().with_timezone(&Utc);
        let (subject, body) = draft("Backend Engineer", "Acme", at, "Asha Patel", "asha@example.com");
        assert_eq!(subject, "Following up: application for Backend Engineer");
        assert!(body.starts_with("Dear Hiring Team at Acme,"));
        assert!(body.contains("on 1 December"));
        assert!(body.ends_with("Asha Patel\nasha@example.com"));
        assert_eq!(ist(at), "Tue 1 Dec, 11:30");
    }
}
