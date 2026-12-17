//! Delivery reports for application emails (audit MX-10).
//!
//! `POST /api/email/events` with `Authorization: Bearer <EMAIL_WEBHOOK_SECRET>`
//! takes one report or a list of them:
//!
//! ```json
//! {"messageId": "<id@domain>", "event": "delivered" | "bounced" | "deferred",
//!  "reason": "550 5.1.1 user unknown", "provider": "ses"}
//! ```
//!
//! A provider's own webhook (SES, Postmark, SendGrid, Mailgun) or a poller of
//! the sender's bounce mailbox posts here through a small adapter. Matching is
//! by the Message-ID MATRIX set when it sent the email. Without the secret
//! configured the endpoint does not exist.
//!
//! "delivered" means the employer's mail server took it; the submission stays
//! unverified. "bounced" marks it bounced: it did not arrive, and the
//! candidate is told and may send it again.

use axum::{
    extract::{FromRequestParts, State},
    http::{header, request::Parts},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::{
    error::{ApiResult, AppError},
    submissions::{self, DeliveryEvent},
    AppState,
};

pub struct Provider;

impl FromRequestParts<AppState> for Provider {
    type Rejection = AppError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, Self::Rejection> {
        let Some(expected) = state.config.email_webhook_secret.as_ref() else {
            return Err(AppError::NotFound("Not found".into()));
        };
        let given = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .unwrap_or_default();
        if Sha256::digest(given.as_bytes()) == Sha256::digest(expected.expose().as_bytes()) {
            Ok(Provider)
        } else {
            Err(AppError::Unauthorized)
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    message_id: String,
    event: String,
    #[serde(default)]
    reason: Option<String>,
    #[serde(default)]
    provider: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
pub enum Reports {
    One(Report),
    Many(Vec<Report>),
}

pub async fn receive(State(state): State<AppState>, _p: Provider, Json(body): Json<Reports>) -> ApiResult<Json<Value>> {
    let reports = match body {
        Reports::One(r) => vec![r],
        Reports::Many(v) => v,
    };
    if reports.len() > 500 {
        return Err(AppError::BadRequest("At most 500 reports at a time.".into()));
    }
    let (mut matched, mut unknown, mut ignored) = (0, 0, 0);
    for r in reports {
        let Some(event) = DeliveryEvent::parse(&r.event) else {
            ignored += 1; // opens, clicks and the like say nothing about delivery
            continue;
        };
        // the reason only: never the message's content
        let reason: Option<String> = r.reason.map(|t| t.chars().filter(|c| !c.is_control()).take(300).collect());
        let detail = json!({ "event": r.event.chars().take(40).collect::<String>(), "reason": reason, "provider": r.provider.map(|p| p.chars().take(40).collect::<String>()) });
        let Some((run_id, user_id, status)) = submissions::delivery_event(&state.db, &r.message_id, event, detail).await? else {
            unknown += 1;
            continue;
        };
        matched += 1;
        if event == DeliveryEvent::Bounced {
            crate::audit::record(&state.db, user_id, "email_bounced", json!({ "runId": run_id, "status": status })).await?;
            let why = reason.as_deref().unwrap_or("the mail server gave no reason");
            crate::routes::agent::add_step(
                &state.db,
                run_id,
                "error",
                "The email bounced",
                Some(&format!("The employer's mail server returned it ({why}), so the application did not arrive. Check the address, or apply on the company's site.")),
                Some(json!({ "code": "EMAIL_BOUNCED" })),
            )
            .await?;
        }
    }
    Ok(Json(json!({ "matched": matched, "unknownMessage": unknown, "ignored": ignored })))
}
