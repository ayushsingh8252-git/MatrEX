//! Job alerts on Telegram (Phase 2d).
//!
//! * **Linking.** Settings issues a one-time code (see `routes::telegram`);
//!   the candidate opens `t.me/<bot>?start=<code>` and taps Start, and the
//!   bot stores their chat in `telegram_links`.
//! * **Alerts.** The crawler already writes `job_match` notifications. A
//!   sender loop delivers every new one to the candidate's linked chat, with
//!   Apply / Skip buttons. Nothing changes in the crawler.
//! * **Updates.** The bot long-polls Telegram (`getUpdates`), so it needs no
//!   public URL and works on localhost. Run one API instance with the token
//!   set: two pollers on the same bot conflict.
//!
//! * **Onboarding.** Someone without an account can sign up by sharing their
//!   phone number, then send a resume and pick up to five locations, all in
//!   the chat (see `onboarding`).
//!
//! Apply only adds the job to the candidate's tracker as "Prepared".
//! MATRIX never contacts the employer.

mod agent_feed;
pub mod api;
mod onboarding;

use std::{sync::Arc, time::Duration};

use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use self::api::{escape, Bot, CallbackQuery, Message, TgError, Update};
use crate::{
    error::AppError,
    routes::{agent, applications},
    AppState,
};

/// How long a "Connect Telegram" link stays valid.
pub const LINK_CODE_MINUTES: i64 = 15;
/// How often the sender looks for new alerts.
const SEND_INTERVAL: Duration = Duration::from_secs(15);
/// Alerts older than this are not sent (e.g. after a long outage).
const MAX_ALERT_AGE_HOURS: i32 = 72;
/// Give up on an alert after this many failed sends.
const MAX_ATTEMPTS: i32 = 5;

pub fn hash_code(code: &str) -> Vec<u8> {
    Sha256::digest(code.as_bytes()).to_vec()
}

/// Starts the update poller and the alert sender when a bot token is set.
pub fn spawn(state: AppState) {
    let Some(bot) = state.telegram.clone() else {
        tracing::info!("telegram alerts disabled (TELEGRAM_BOT_TOKEN not set)");
        return;
    };
    tokio::spawn(poll_updates(state.clone(), bot.clone()));
    tokio::spawn(agent_feed::feed_loop(state.clone(), bot.clone()));
    tokio::spawn(agent_feed::followup_loop(state.clone(), bot.clone()));
    tokio::spawn(send_alerts(state, bot));
}

/* --------------------------------------------------------------- updates */

async fn poll_updates(state: AppState, bot: Arc<Bot>) {
    match bot.get_me().await {
        Ok(me) => {
            let name = me.username.unwrap_or_default();
            if state.config.telegram_bot_username.as_deref() != Some(name.as_str()) {
                tracing::warn!(
                    "telegram: the token belongs to @{name}, but TELEGRAM_BOT_USERNAME is different; connect links will open the wrong bot"
                );
            }
            tracing::info!("telegram: bot @{name} connected");
        }
        Err(e) => tracing::error!("telegram: could not reach the bot (check the token): {e}"),
    }
    if let Err(e) = bot.delete_webhook().await {
        tracing::warn!("telegram: deleteWebhook failed: {e}");
    }

    let mut offset: i64 = sqlx::query_scalar("SELECT update_offset FROM telegram_state")
        .fetch_one(&state.db)
        .await
        .unwrap_or(0);
    loop {
        match bot.get_updates(offset, 50).await {
            Ok(updates) => {
                for update in updates {
                    let id = update.update_id;
                    if let Err(e) = handle_update(&state, &bot, update).await {
                        tracing::error!("telegram: update {id} failed: {e:#}");
                    }
                    offset = id + 1;
                    if let Err(e) = sqlx::query("UPDATE telegram_state SET update_offset = $1")
                        .bind(offset)
                        .execute(&state.db)
                        .await
                    {
                        tracing::warn!("telegram: could not save the update offset: {e}");
                    }
                }
            }
            Err(TgError::RetryAfter(secs)) => tokio::time::sleep(Duration::from_secs(secs)).await,
            Err(e) => {
                tracing::warn!("telegram: getUpdates failed: {e}");
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
        }
    }
}

async fn handle_update(state: &AppState, bot: &Bot, update: Update) -> anyhow::Result<()> {
    if let Some(message) = update.message {
        return handle_message(state, bot, message).await;
    }
    if let Some(query) = update.callback_query {
        return handle_callback(state, bot, query).await;
    }
    if let Some(change) = update.my_chat_member {
        // "kicked" = the candidate blocked the bot; "member" = they unblocked it.
        match change.new_chat_member.status.as_str() {
            "kicked" => {
                sqlx::query("UPDATE telegram_links SET blocked_at = now() WHERE chat_id = $1 AND blocked_at IS NULL")
                    .bind(change.chat.id)
                    .execute(&state.db)
                    .await?;
            }
            "member" => {
                sqlx::query(
                    "UPDATE telegram_links SET blocked_at = NULL, alerts_since = now() \
                     WHERE chat_id = $1 AND blocked_at IS NOT NULL",
                )
                .bind(change.chat.id)
                .execute(&state.db)
                .await?;
            }
            _ => {}
        }
    }
    Ok(())
}

async fn handle_message(state: &AppState, bot: &Bot, message: Message) -> anyhow::Result<()> {
    let chat_id = message.chat.id;
    if message.chat.kind != "private" {
        if message.text.as_deref().is_some_and(|t| t.starts_with('/')) {
            reply(bot, chat_id, "MATRIX only works in a private chat. Message me directly.").await?;
        }
        return Ok(());
    }
    if let Some(contact) = &message.contact {
        return onboarding::on_contact(state, bot, &message, contact).await;
    }
    if let Some(document) = &message.document {
        return onboarding::on_document(state, bot, chat_id, document).await;
    }
    let Some(text) = message.text.as_deref().map(str::trim) else {
        return Ok(());
    };
    if !text.starts_with('/') {
        // An agent question is the newest thing the candidate was asked, so
        // it takes the reply before any unfinished setup prompt.
        if let Some(user_id) = onboarding::linked_user(&state.db, chat_id).await? {
            if agent_feed::on_text(state, bot, chat_id, user_id, text).await? {
                return Ok(());
            }
        }
        if onboarding::on_text(state, bot, &message, text).await? {
            return Ok(());
        }
        return help(state, bot, chat_id).await;
    }

    let mut parts = text.splitn(2, char::is_whitespace);
    // "/start@matrix_jobs_bot" → "/start"
    let command = parts
        .next()
        .unwrap_or_default()
        .split('@')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let arg = parts.next().unwrap_or_default().trim();
    let username = message.from.as_ref().and_then(|u| u.username.clone());
    match command.as_str() {
        "/start" => {
            let linked = onboarding::linked_user(&state.db, chat_id).await?;
            if arg.is_empty() && linked.is_none() {
                return onboarding::welcome(state, bot, chat_id).await;
            }
            let text = start(state, chat_id, arg, username).await?;
            reply(bot, chat_id, &text).await?;
            if let Some(user_id) = onboarding::linked_user(&state.db, chat_id).await? {
                if !onboarding::continue_setup(state, bot, chat_id, user_id).await? {
                    onboarding::mark_ready(&state.db, chat_id).await?;
                }
            }
            Ok(())
        }
        "/stop" => reply(bot, chat_id, &stop(state, chat_id).await?).await,
        "/matches" => reply(bot, chat_id, &matches(state, chat_id).await?).await,
        "/profile" => onboarding::show_profile(state, bot, chat_id).await,
        "/resume" => onboarding::command_resume(state, bot, chat_id).await,
        "/locations" => onboarding::command_locations(state, bot, chat_id).await,
        "/delete" => onboarding::command_delete(state, bot, chat_id).await,
        _ => help(state, bot, chat_id).await,
    }
}

async fn reply(bot: &Bot, chat_id: i64, html: &str) -> anyhow::Result<()> {
    match bot.send_message(chat_id, html, None).await {
        Ok(_) | Err(TgError::Blocked) => Ok(()),
        Err(e) => Err(e.into()),
    }
}

async fn start(
    state: &AppState,
    chat_id: i64,
    code: &str,
    username: Option<String>,
) -> anyhow::Result<String> {
    if !code.is_empty() {
        let user_id: Option<Uuid> = if is_link_code(code) {
            sqlx::query_scalar(
                "DELETE FROM telegram_link_codes WHERE code_hash = $1 AND expires_at > now() RETURNING user_id",
            )
            .bind(hash_code(code))
            .fetch_optional(&state.db)
            .await?
        } else {
            None
        };
        let Some(user_id) = user_id else {
            return Ok(format!(
                "That connect link has expired or was already used.\n\nIn MATRIX, open Settings and tap <b>Connect Telegram</b> again:\n{}",
                escape(&settings_url(state))
            ));
        };
        if crate::auth::suspended(&state.db, user_id).await? {
            return Ok(escape(crate::auth::SUSPENDED));
        }
        let mut tx = state.db.begin().await?;
        // A chat belongs to one account: linking it here unlinks it elsewhere.
        sqlx::query("DELETE FROM telegram_links WHERE chat_id = $1 AND user_id <> $2")
            .bind(chat_id)
            .bind(user_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT INTO telegram_links (user_id, chat_id, username) VALUES ($1, $2, $3) \
             ON CONFLICT (user_id) DO UPDATE SET chat_id = EXCLUDED.chat_id, username = EXCLUDED.username, \
               alerts_enabled = true, alerts_since = now(), linked_at = now(), blocked_at = NULL",
        )
        .bind(user_id)
        .bind(chat_id)
        .bind(&username)
        .execute(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM telegram_link_codes WHERE user_id = $1")
            .bind(user_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO audit_log (user_id, action) VALUES ($1, 'telegram_linked')")
            .bind(user_id)
            .execute(&mut *tx)
            .await?;
        let email: String = sqlx::query_scalar("SELECT email::text FROM users WHERE id = $1")
            .bind(user_id)
            .fetch_one(&mut *tx)
            .await?;
        tx.commit().await?;
        return Ok(format!(
            "✅ <b>Connected to MATRIX</b> as {}.\n\n\
             When a new role scores at or above your match threshold, you'll get a message here. \
             Tap <b>Apply</b> to add it to your tracker.\n\n\
             /matches shows your latest matches. /stop pauses alerts.",
            escape(&mask_email(&email))
        ));
    }

    // Plain /start: turn alerts back on for a linked chat.
    let updated = sqlx::query(
        "UPDATE telegram_links SET alerts_enabled = true, \
           alerts_since = CASE WHEN alerts_enabled AND blocked_at IS NULL THEN alerts_since ELSE now() END, \
           blocked_at = NULL, username = COALESCE($2, username) \
         WHERE chat_id = $1",
    )
    .bind(chat_id)
    .bind(&username)
    .execute(&state.db)
    .await?
    .rows_affected();
    Ok(if updated > 0 {
        "🔔 <b>Alerts are on.</b> You'll get a message here when a new role matches your profile.\n\n/matches shows your latest matches. /stop pauses alerts.".to_string()
    } else {
        not_linked()
    })
}

async fn stop(state: &AppState, chat_id: i64) -> anyhow::Result<String> {
    let updated = sqlx::query("UPDATE telegram_links SET alerts_enabled = false WHERE chat_id = $1")
        .bind(chat_id)
        .execute(&state.db)
        .await?
        .rows_affected();
    Ok(if updated > 0 {
        "🔕 <b>Alerts paused.</b> Send /start to turn them back on. To disconnect Telegram completely, use Settings in MATRIX.".to_string()
    } else {
        not_linked()
    })
}

async fn matches(state: &AppState, chat_id: i64) -> anyhow::Result<String> {
    let user_id: Option<Uuid> =
        sqlx::query_scalar("SELECT user_id FROM telegram_links WHERE chat_id = $1")
            .bind(chat_id)
            .fetch_optional(&state.db)
            .await?;
    let Some(user_id) = user_id else {
        return Ok(not_linked());
    };
    let rows: Vec<(Option<i32>, String, String, String)> = sqlx::query_as(
        "SELECT n.score, j.title, c.name, j.location FROM notifications n \
         JOIN jobs j ON j.id = n.job_id JOIN companies c ON c.id = j.company_id \
         WHERE n.user_id = $1 AND n.kind = 'job_match' AND j.status = 'open' \
         ORDER BY n.created_at DESC LIMIT 5",
    )
    .bind(user_id)
    .fetch_all(&state.db)
    .await?;
    if rows.is_empty() {
        return Ok(format!(
            "No open matches yet. You'll get a message here as soon as a new role clears your match threshold.\n\nBrowse all openings: {}",
            escape(&format!("{}/jobs", state.config.app_url))
        ));
    }
    let mut out = String::from("<b>Your latest matches</b>\n");
    for (score, title, company, location) in rows {
        let score = score.map(|s| format!("{s}% · ")).unwrap_or_default();
        out.push_str(&format!(
            "\n• <b>{}{}</b>\n   {} · {}",
            escape(&score),
            escape(&title),
            escape(&company),
            escape(&location)
        ));
    }
    out.push_str(&format!(
        "\n\nAll jobs: {}",
        escape(&format!("{}/jobs", state.config.app_url))
    ));
    Ok(out)
}

async fn help(state: &AppState, bot: &Bot, chat_id: i64) -> anyhow::Result<()> {
    if onboarding::linked_user(&state.db, chat_id).await?.is_none() {
        return onboarding::welcome(state, bot, chat_id).await;
    }
    reply(
        bot,
        chat_id,
        "<b>MATRIX job alerts</b>\n\n\
         When MATRIX finds a new opening on a company's career page that fits your profile, it messages you here.\n\n\
         /profile: see and change your profile\n\
         /resume: send a new resume\n\
         /locations: change where you want to work\n\
         /matches: your latest matches\n\
         /stop: pause alerts\n\
         /start: turn alerts back on\n\
         /delete: delete your data\n\n\
         Tapping <b>Apply</b> adds the job to your MATRIX tracker as Prepared. Nothing is sent to the employer.",
    )
    .await
}

fn not_linked() -> String {
    "This chat isn't connected to MATRIX yet. Send /start to sign up with your phone number or connect an existing account.".to_string()
}

fn settings_url(state: &AppState) -> String {
    format!("{}/settings", state.config.app_url)
}

/// Codes are 64 hex characters (see `routes::telegram::link`).
fn is_link_code(code: &str) -> bool {
    code.len() == 64 && code.chars().all(|c| c.is_ascii_hexdigit())
}

/// "ayush@gmail.com" → "a****@gmail.com"
fn mask_email(email: &str) -> String {
    match email.split_once('@') {
        Some((local, domain)) => {
            let first: String = local.chars().take(1).collect();
            format!("{first}****@{domain}")
        }
        None => "your account".to_string(),
    }
}

/* -------------------------------------------------------------- buttons */

async fn handle_callback(state: &AppState, bot: &Bot, query: CallbackQuery) -> anyhow::Result<()> {
    let data = query.data.clone().unwrap_or_default();
    let (action, id) = data.split_once(':').unwrap_or((data.as_str(), ""));
    if matches!(action, "ag" | "fu") {
        let chat_id = query.message.as_ref().map(|m| m.chat.id).unwrap_or(query.from.id);
        let Some(user_id) = onboarding::linked_user(&state.db, chat_id).await? else {
            let _ = bot.answer_callback(&query.id, Some("Link your MATRIX account first.")).await;
            return Ok(());
        };
        return agent_feed::on_callback(state, bot, &query, user_id).await;
    }
    if !matches!(action, "apply" | "skip") {
        return onboarding::on_callback(state, bot, &query).await;
    }
    let Ok(notification_id) = id.parse::<i64>() else {
        let _ = bot.answer_callback(&query.id, None).await;
        return Ok(());
    };
    let chat_id = query
        .message
        .as_ref()
        .map(|m| m.chat.id)
        .unwrap_or(query.from.id);

    let row: Option<(Uuid, String, String)> = sqlx::query_as(
        "SELECT n.user_id, n.job_id, j.status FROM notifications n \
         JOIN telegram_links l ON l.user_id = n.user_id JOIN jobs j ON j.id = n.job_id \
         WHERE n.id = $1 AND l.chat_id = $2",
    )
    .bind(notification_id)
    .bind(chat_id)
    .fetch_optional(&state.db)
    .await?;
    let Some((user_id, job_id, job_status)) = row else {
        let _ = bot
            .answer_callback(
                &query.id,
                Some("This alert isn't linked to your MATRIX account any more."),
            )
            .await;
        return Ok(());
    };

    let (toast, label) = if action == "skip" {
        ("Skipped. You won't be asked about this role again.", "Skipped")
    } else if job_status != "open" {
        ("This role has closed.", "Role closed")
    } else {
        let (application_id, _) = applications::prepare(&state.db, user_id, &job_id).await?;
        match agent::start_run(state, user_id, application_id, "telegram").await {
            Ok(_) => (
                "The agent is preparing your application. Follow along here; nothing is sent without your approval.",
                "🤖 Agent working",
            ),
            Err(AppError::Conflict(_)) => ("You've already applied for this role.", "✅ In your tracker"),
            Err(AppError::TooManyRequests(_)) => (
                "You've reached today's limit of agent runs. It's in your tracker; try again tomorrow.",
                "✅ In your tracker",
            ),
            Err(e) => return Err(anyhow::anyhow!("{e}")),
        }
    };
    sqlx::query("UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1")
        .bind(notification_id)
        .execute(&state.db)
        .await?;
    let _ = bot.answer_callback(&query.id, Some(toast)).await;

    if let Some(message) = &query.message {
        let mut keyboard = vec![json!([{ "text": label, "callback_data": "done" }])];
        keyboard.extend(view_row(state, &job_id));
        // Fails harmlessly when the buttons already show this state.
        let _ = bot
            .edit_buttons(message.chat.id, message.message_id, Value::Array(keyboard))
            .await;
    }
    Ok(())
}

/// `APP_URL` + path, or None while APP_URL is a local address: Telegram
/// rejects localhost URLs in buttons.
pub fn public_url(state: &AppState, path: &str) -> Option<String> {
    let base = &state.config.app_url;
    let host = url::Url::parse(base).ok()?.host_str()?.to_string();
    let local = host == "localhost" || host.starts_with("127.") || host == "0.0.0.0" || !host.contains('.');
    (!local).then(|| format!("{base}{path}"))
}

/// A "View in MATRIX" link button, when APP_URL is public.
fn view_row(state: &AppState, job_id: &str) -> Option<Value> {
    let url = public_url(state, &format!("/jobs/{}", urlencode(job_id)))?;
    Some(json!([{ "text": "View in MATRIX", "url": url }]))
}

/// An alert's text and buttons (Apply / Skip, and View when possible).
pub fn alert_message(
    state: &AppState,
    notification_id: i64,
    job_id: &str,
    score: Option<i32>,
    title: &str,
    body: &str,
    posted_at: DateTime<Utc>,
) -> (String, Value) {
    let mut keyboard = vec![json!([
        { "text": "✅ Apply", "callback_data": format!("apply:{notification_id}") },
        { "text": "Skip", "callback_data": format!("skip:{notification_id}") },
    ])];
    keyboard.extend(view_row(state, job_id));
    (alert_text(score, title, body, posted_at), Value::Array(keyboard))
}

fn urlencode(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

/* --------------------------------------------------------------- alerts */

/// (notification id, chat, job id, score, job title, body, posted at)
type PendingAlert = (i64, i64, String, Option<i32>, String, String, DateTime<Utc>);

async fn send_alerts(state: AppState, bot: Arc<Bot>) {
    tokio::time::sleep(Duration::from_secs(5)).await;
    loop {
        let pause = match send_pending(&state, &bot).await {
            Ok(Some(retry_after)) => Duration::from_secs(retry_after),
            Ok(None) => SEND_INTERVAL,
            Err(e) => {
                tracing::error!("telegram: sending alerts failed: {e:#}");
                Duration::from_secs(30)
            }
        };
        tokio::time::sleep(pause).await;
    }
}

/// Sends one batch of new alerts. Returns a wait time when rate limited.
async fn send_pending(state: &AppState, bot: &Bot) -> anyhow::Result<Option<u64>> {
    let rows: Vec<PendingAlert> = sqlx::query_as(
        "SELECT n.id, l.chat_id, n.job_id, n.score, j.title, n.body, j.posted_at \
         FROM notifications n \
         JOIN telegram_links l ON l.user_id = n.user_id \
         JOIN jobs j ON j.id = n.job_id \
         WHERE n.telegram_sent_at IS NULL AND n.telegram_attempts < $1 AND n.kind = 'job_match' \
           AND l.alerts_enabled AND l.blocked_at IS NULL \
           AND n.created_at >= l.alerts_since \
           AND n.created_at > now() - make_interval(hours => $2) \
           AND j.status = 'open' \
         ORDER BY n.created_at LIMIT 25",
    )
    .bind(MAX_ATTEMPTS)
    .bind(MAX_ALERT_AGE_HOURS)
    .fetch_all(&state.db)
    .await?;

    for (id, chat_id, job_id, score, title, body, posted_at) in rows {
        let (text, keyboard) = alert_message(state, id, &job_id, score, &title, &body, posted_at);
        match bot.send_message(chat_id, &text, Some(keyboard)).await
        {
            Ok(_) => {
                sqlx::query("UPDATE notifications SET telegram_sent_at = now() WHERE id = $1")
                    .bind(id)
                    .execute(&state.db)
                    .await?;
            }
            Err(TgError::Blocked) => {
                sqlx::query("UPDATE telegram_links SET blocked_at = now() WHERE chat_id = $1")
                    .bind(chat_id)
                    .execute(&state.db)
                    .await?;
            }
            Err(TgError::RetryAfter(secs)) => return Ok(Some(secs.max(1))),
            Err(e) => {
                tracing::warn!("telegram: alert {id} failed: {e}");
                sqlx::query(
                    "UPDATE notifications SET telegram_attempts = telegram_attempts + 1 WHERE id = $1",
                )
                .bind(id)
                .execute(&state.db)
                .await?;
            }
        }
        // Stay well under Telegram's limit of ~30 messages a second.
        tokio::time::sleep(Duration::from_millis(60)).await;
    }
    Ok(None)
}

fn alert_text(score: Option<i32>, title: &str, body: &str, posted_at: DateTime<Utc>) -> String {
    let headline = match score {
        Some(s) => format!("🎯 <b>{s}% match</b>"),
        None => "🎯 <b>New match</b>".to_string(),
    };
    format!(
        "{headline}\n<b>{}</b>\n{}\n🕒 Posted {}",
        escape(title),
        escape(body),
        posted_ago(posted_at)
    )
}

fn posted_ago(t: DateTime<Utc>) -> String {
    let hours = (Utc::now() - t).num_hours().max(0);
    match hours {
        0 => "within the last hour".to_string(),
        1 => "1 hour ago".to_string(),
        2..=23 => format!("{hours} hours ago"),
        24..=47 => "yesterday".to_string(),
        _ => format!("{} days ago", hours / 24),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_email() {
        assert_eq!(mask_email("ayush@gmail.com"), "a****@gmail.com");
        assert_eq!(mask_email("nope"), "your account");
    }

    #[test]
    fn link_codes_are_64_hex() {
        assert!(is_link_code(&"ab".repeat(32)));
        assert!(!is_link_code("abc"));
        assert!(!is_link_code(&"zz".repeat(32)));
    }

    #[test]
    fn alert_text_escapes_html() {
        let t = alert_text(Some(87), "R&D <Lead>", "Acme · Vadodara", Utc::now());
        assert!(t.contains("87% match"));
        assert!(t.contains("R&amp;D &lt;Lead&gt;"));
        assert!(t.contains("within the last hour"));
    }

    #[test]
    fn posted_ago_buckets() {
        let now = Utc::now();
        assert_eq!(posted_ago(now - chrono::Duration::hours(5)), "5 hours ago");
        assert_eq!(posted_ago(now - chrono::Duration::hours(30)), "yesterday");
        assert_eq!(posted_ago(now - chrono::Duration::days(4)), "4 days ago");
    }
}
