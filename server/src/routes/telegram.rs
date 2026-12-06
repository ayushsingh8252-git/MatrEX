//! Telegram alerts: connect, pause and disconnect from Settings.
//! The bot itself lives in `crate::telegram`.

use axum::{extract::State, http::StatusCode, Json};
use chrono::{DateTime, Duration, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError},
    telegram::{self, LINK_CODE_MINUTES},
    AppState,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelegramStatus {
    /// The server has a bot configured.
    available: bool,
    bot_username: Option<String>,
    connected: bool,
    telegram_username: Option<String>,
    alerts_enabled: bool,
    linked_at: Option<DateTime<Utc>>,
    /// The candidate blocked the bot in Telegram.
    blocked: bool,
}

pub async fn load_status(state: &AppState, user_id: Uuid) -> ApiResult<TelegramStatus> {
    let row: Option<(Option<String>, bool, DateTime<Utc>, bool)> = sqlx::query_as(
        "SELECT username, alerts_enabled, linked_at, blocked_at IS NOT NULL FROM telegram_links WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?;
    let available = state.telegram.is_some();
    let bot_username = state.config.telegram_bot_username.clone().filter(|_| available);
    Ok(match row {
        Some((username, alerts_enabled, linked_at, blocked)) => TelegramStatus {
            available,
            bot_username,
            connected: true,
            telegram_username: username,
            alerts_enabled,
            linked_at: Some(linked_at),
            blocked,
        },
        None => TelegramStatus {
            available,
            bot_username,
            connected: false,
            telegram_username: None,
            alerts_enabled: false,
            linked_at: None,
            blocked: false,
        },
    })
}

pub async fn status(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<TelegramStatus>> {
    Ok(Json(load_status(&state, user.id).await?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkResponse {
    /// Opens the bot with a one-time code; tapping Start links the chat.
    url: String,
    expires_at: DateTime<Utc>,
}

/// Issues a one-time "Connect Telegram" link. Earlier unused links stop working.
pub async fn link(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<LinkResponse>> {
    let (Some(_), Some(bot_username)) = (&state.telegram, &state.config.telegram_bot_username)
    else {
        return Err(AppError::NotFound(
            "Telegram alerts aren't set up on this server.".into(),
        ));
    };
    let mut raw = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    let code = hex::encode(raw);
    let expires_at = Utc::now() + Duration::minutes(LINK_CODE_MINUTES);

    let mut tx = state.db.begin().await?;
    sqlx::query("DELETE FROM telegram_link_codes WHERE user_id = $1 OR expires_at < now()")
        .bind(user.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO telegram_link_codes (code_hash, user_id, expires_at) VALUES ($1, $2, $3)")
        .bind(telegram::hash_code(&code))
        .bind(user.id)
        .bind(expires_at)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(LinkResponse {
        url: format!("https://t.me/{bot_username}?start={code}"),
        expires_at,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateBody {
    alerts_enabled: bool,
}

/// Pauses or resumes alerts. Resuming never replays alerts from the pause.
pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<UpdateBody>,
) -> ApiResult<Json<TelegramStatus>> {
    let updated = sqlx::query(
        "UPDATE telegram_links SET alerts_enabled = $2, \
           alerts_since = CASE WHEN $2 AND NOT alerts_enabled THEN now() ELSE alerts_since END \
         WHERE user_id = $1",
    )
    .bind(user.id)
    .bind(body.alerts_enabled)
    .execute(&state.db)
    .await?
    .rows_affected();
    if updated == 0 {
        return Err(AppError::NotFound("Telegram isn't connected.".into()));
    }
    Ok(Json(load_status(&state, user.id).await?))
}

/// Disconnects the chat and tells it so.
pub async fn unlink(State(state): State<AppState>, user: AuthUser) -> ApiResult<StatusCode> {
    let chat_id: Option<i64> =
        sqlx::query_scalar("DELETE FROM telegram_links WHERE user_id = $1 RETURNING chat_id")
            .bind(user.id)
            .fetch_optional(&state.db)
            .await?;
    let Some(chat_id) = chat_id else {
        return Ok(StatusCode::NO_CONTENT);
    };
    sqlx::query("INSERT INTO audit_log (user_id, action) VALUES ($1, 'telegram_unlinked')")
        .bind(user.id)
        .execute(&state.db)
        .await?;
    if let Some(bot) = state.telegram.clone() {
        tokio::spawn(async move {
            let _ = bot
                .send_message(
                    chat_id,
                    "This chat is no longer connected to MATRIX, so you won't get alerts here. You can reconnect from Settings at any time.",
                    None,
                )
                .await;
        });
    }
    Ok(StatusCode::NO_CONTENT)
}
