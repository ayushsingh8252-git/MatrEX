//! Phase D: the apply loop in Telegram.
//!
//! A run started from an alert's Apply button is followed in the chat: the
//! feed sends the agent's steps as they are stored (its questions, the draft,
//! the approval buttons, the hand-off), the candidate answers by typing or
//! tapping, and a week after submitting the bot asks for news.

use std::{sync::Arc, time::Duration};

use serde_json::{json, Value};
use uuid::Uuid;

use super::api::{escape, Bot, CallbackQuery, TgError};
use crate::{
    error::AppError,
    routes::{agent, applications::record_status},
    AppState,
};

/// A stored step, as the feed reads it.
pub struct FeedStep {
    pub kind: String,
    pub title: String,
    pub detail: Option<String>,
    pub data: Option<Value>,
}

fn enc(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

fn button(text: &str, data: String) -> Value {
    json!({ "text": text, "callback_data": data })
}

fn url_button(text: &str, url: &str) -> Value {
    json!({ "text": text, "url": url })
}

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(max).collect::<String>())
    }
}

/// The chat message for a step, or None for steps the chat skips.
/// `draft` is the run's current draft; `edit_url` opens the run on the web;
/// `cloud` is whether MATRIX's browser can fill this form (Phase G).
pub fn step_message(
    run_id: Uuid,
    channel: &str,
    step: &FeedStep,
    draft: Option<&Value>,
    edit_url: Option<&str>,
    cloud: bool,
) -> Option<(String, Option<Value>)> {
    let stop = || json!([button("Stop", format!("ag:stop:{run_id}"))]);
    let detail = step.detail.as_deref().map(escape).unwrap_or_default();
    match (step.kind.as_str(), step.title.as_str()) {
        ("act", "Reading the job") => Some((
            format!("🤖 <b>Agent started</b>\nApplying for {detail}."),
            Some(json!([stop()])),
        )),
        ("think", "Choosing how to apply") => Some((format!("💭 {detail}"), None)),
        ("ask", title) => {
            let resume = step.data.as_ref().and_then(|d| d["input"].as_str()) == Some("resume");
            if resume {
                Some((
                    format!(
                        "❓ <b>{}</b>\nSend your resume here as a PDF or Word file, then tap Continue.",
                        escape(title)
                    ),
                    Some(json!([[button("Continue", format!("ag:cont:{run_id}"))], stop()])),
                ))
            } else {
                // The web asks for every missing detail in one form; here it's one at a time.
                let data = step.data.as_ref();
                let title = data.and_then(|d| d["question"].as_str()).unwrap_or(title);
                let detail = match data.and_then(|d| d.get("question")) {
                    Some(_) => data.and_then(|d| d["hint"].as_str()).map(escape).unwrap_or_default(),
                    None => detail,
                };
                let hint = if detail.is_empty() { String::new() } else { format!("\n<i>{detail}</i>") };
                Some((
                    format!("❓ <b>{}</b>{hint}\n\nReply with your answer.", escape(title)),
                    Some(json!([stop()])),
                ))
            }
        }
        ("draft", _) => {
            let d = step.data.as_ref()?;
            if let Some(subject) = d["subject"].as_str() {
                Some((
                    format!(
                        "✉️ <b>Email to {}</b>\n<b>Subject:</b> {}\n\n<pre>{}</pre>",
                        escape(d["to"].as_str().unwrap_or_default()),
                        escape(subject),
                        escape(&truncate(d["body"].as_str().unwrap_or_default(), 3000)),
                    ),
                    None,
                ))
            } else {
                let fields = d["fields"]
                    .as_array()
                    .map(|f| {
                        f.iter()
                            .map(|x| {
                                format!(
                                    "• {}: <code>{}</code>",
                                    escape(x["label"].as_str().unwrap_or_default()),
                                    escape(x["value"].as_str().unwrap_or_default())
                                )
                            })
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                    .unwrap_or_default();
                Some((
                    format!(
                        "📝 <b>Answers for the {} form</b>\n{fields}",
                        escape(d["ats"].as_str().unwrap_or("application"))
                    ),
                    None,
                ))
            }
        }
        ("approval", "Check the filled form") => Some((
            format!(
                "🖼 <b>Check the filled form</b> (screenshot above)\n{}",
                escape(&truncate(step.detail.as_deref().unwrap_or_default(), 3000))
            ),
            Some(json!([
                [button("✅ Submit it", format!("ag:sub:{run_id}"))],
                [button("✋ I'll do it myself", format!("ag:self:{run_id}"))],
                stop()
            ])),
        )),
        ("approval", "Check the form and press Submit") => Some((
            "🧩 The extension filled the form. Check every field on the page and submit it there.".to_string(),
            Some(json!([[button("✅ I've submitted it", format!("ag:sent:{run_id}"))], stop()])),
        )),
        ("approval", _) if channel == "page" && cloud => Some((
            "Nothing has been sent. <b>Fill it for me</b>: MATRIX's browser fills the company's form and sends you a screenshot to approve before submitting. Or fill it yourself.".to_string(),
            Some(json!([
                [button("🤖 Fill it for me", format!("ag:fill:{run_id}"))],
                [button("I'll fill it myself", format!("ag:ok:{run_id}"))],
                stop()
            ])),
        )),
        ("approval", _) => {
            let mut rows = vec![json!([button("✅ Approve", format!("ag:ok:{run_id}"))])];
            if let Some(url) = edit_url {
                rows.push(json!([url_button("✏️ Edit in MATRIX", url)]));
            }
            rows.push(stop());
            Some((
                "Nothing has been sent. <b>Approve</b> to continue.".to_string(),
                Some(Value::Array(rows)),
            ))
        }
        ("act", "You approved the answers for MATRIX's browser") => Some((
            "🤖 <b>On it.</b> I'm opening the company's apply page in a cloud browser. Nothing is submitted until you approve.".to_string(),
            Some(json!([stop()])),
        )),
        ("act", "You approved the filled form") => Some(("🚀 Submitting the form…".to_string(), None)),
        ("observe", "Tick “I'm not a robot”") => Some((
            "🧩 <b>One check only you can do.</b> The company's form asks you to tick “I'm not a robot”. Open the live view in MATRIX, tick it, and I'll press Submit right after.".to_string(),
            edit_url.map(|u| json!([[url_button("Open the live view", u)]])),
        )),
        ("observe", t) if t.contains("browser") || t.contains("confirm") || t.contains("didn't accept") => {
            Some((format!("⚠️ <b>{}</b>\n{detail}", escape(t)), None))
        }
        ("act", "Over to you")
            if step.data.as_ref().and_then(|d| d["questions"].as_array()).is_some_and(|q| !q.is_empty()) =>
        {
            // The form asked questions MATRIX has no answer for: answered once
            // in MATRIX, saved, and the form is filled again.
            let qs: Vec<String> = step.data.as_ref().and_then(|d| d["questions"].as_array()).into_iter().flatten()
                .filter_map(|q| q.as_str()).map(|q| format!("• {}", escape(q))).collect();
            let mut rows = Vec::new();
            if let Some(u) = edit_url {
                rows.push(json!([url_button("✍️ Answer in MATRIX", u)]));
            }
            rows.push(stop());
            Some((
                format!("📝 <b>The form asks a few things I don't know yet</b>
{}

Answer them once in MATRIX: I save them for every form that asks, and fill this one again. Nothing is submitted without you.", qs.join("
")),
                Some(Value::Array(rows)),
            ))
        }
        ("observe", "Type the code from the picture") => Some((
            "🧩 <b>One check only you can do.</b> The company's form shows a picture code. Open the live view in MATRIX, type the characters you see, and I'll press Submit right after.".to_string(),
            edit_url.map(|u| json!([[url_button("Open the live view", u)]])),
        )),
        // Submit was pressed, or an email may have left: one answer settles it.
        ("act", "Over to you") if step.detail.as_deref().is_some_and(|d| d.starts_with("Check your email for a confirmation")) => Some((
            format!("📝 <b>Over to you</b>\n{detail}"),
            Some(json!([
                [button("✅ The confirmation arrived", format!("ag:got:{run_id}"))],
                [button("❌ It didn't go through", format!("ag:not:{run_id}"))],
            ])),
        )),
        ("observe", "I couldn't confirm the email was sent") => Some((
            format!("⚠️ <b>I couldn't confirm the email was sent</b>\n{detail}"),
            Some(json!([
                [button("✅ It's in my inbox", format!("ag:sent:{run_id}"))],
                [button("❌ It didn't go out", format!("ag:not:{run_id}"))],
            ])),
        )),
        ("think", "Applying by email instead") => Some((format!("✉️ <b>Applying by email instead</b>\n{detail}"), None)),
        ("act", "Over to you") => {
            let url = draft.and_then(|d| d["applyUrl"].as_str()).unwrap_or_default();
            let mut rows = Vec::new();
            if !url.is_empty() {
                rows.push(json!([url_button("Open apply page", url)]));
            }
            rows.push(json!([button("✅ I've submitted it", format!("ag:sent:{run_id}"))]));
            rows.push(stop());
            Some((format!("📝 <b>Over to you</b>\n{detail}"), Some(Value::Array(rows))))
        }
        ("act", "You approved the email" | "You approved the answers") => {
            let d = draft?;
            if channel == "email" {
                let gmail = format!(
                    "https://mail.google.com/mail/?view=cm&fs=1&to={}&su={}",
                    enc(d["to"].as_str().unwrap_or_default()),
                    enc(d["subject"].as_str().unwrap_or_default())
                );
                let to = escape(d["to"].as_str().unwrap_or_default());
                if d["canSend"].as_bool() == Some(true) {
                    return Some((
                        format!(
                            "📨 <b>Your turn</b>\nTap <b>Send it for me</b> and MATRIX emails it to <code>{to}</code> with your resume, from “your name via MATRIX”, with you in Cc and replies going to you.\nOr send it from Gmail yourself."
                        ),
                        Some(json!([
                            [button("📤 Send it for me", format!("ag:mail:{run_id}"))],
                            [url_button("Open Gmail", &gmail)],
                            [button("✅ I've sent it myself", format!("ag:sent:{run_id}"))],
                            stop()
                        ])),
                    ));
                }
                Some((
                    format!("📨 <b>Your turn</b>\nOpen Gmail, paste the email (tap it above to copy), attach your resume (sent below) and press Send.\n\nTo: <code>{to}</code>"),
                    Some(json!([
                        [url_button("Open Gmail", &gmail)],
                        [button("✅ I've sent it", format!("ag:sent:{run_id}"))],
                        stop()
                    ])),
                ))
            } else {
                let url = d["applyUrl"].as_str().unwrap_or_default();
                let how = d["ats"].as_str().and_then(crate::ats::account_guide).map(escape).unwrap_or_else(|| {
                    "Open the apply page, fill the form with the answers above, attach your resume (sent below) and submit.".to_string()
                });
                Some((
                    format!("📝 <b>Your turn</b>\n{how}"),
                    Some(json!([
                        [url_button("Open apply page", url)],
                        [button("✅ I've submitted it", format!("ag:sent:{run_id}"))],
                        stop()
                    ])),
                ))
            }
        }
        ("done", "Application sent") => Some((
            "🎉 <b>Recorded as sent.</b> I'll check in with you in about a week.".to_string(),
            None,
        )),
        ("done", _) => Some(("Stopped. Nothing was sent.".to_string(), None)),
        ("error", title) => Some((format!("⚠️ <b>{}</b>\n{detail}", escape(title)), None)),
        _ => None,
    }
}

/// Sends new steps of Telegram runs to their chats, every couple of seconds.
pub async fn feed_loop(state: AppState, bot: Arc<Bot>) {
    loop {
        if let Err(e) = feed_once(&state, &bot).await {
            tracing::warn!("telegram agent feed: {e:#}");
        }
        tokio::time::sleep(Duration::from_millis(1500)).await;
    }
}

type FeedRow = (Uuid, Uuid, String, Option<Value>, i64, i32, String, String, Option<String>, Option<Value>);

async fn feed_once(state: &AppState, bot: &Bot) -> anyhow::Result<()> {
    let rows: Vec<FeedRow> = sqlx::query_as(
        "SELECT r.id, r.user_id, r.channel, r.draft, l.chat_id, s.seq, s.kind, s.title, s.detail, s.data \
         FROM agent_runs r JOIN telegram_links l ON l.user_id = r.user_id \
           JOIN agent_steps s ON s.run_id = r.id AND s.seq > r.telegram_seq \
         WHERE r.source = 'telegram' AND l.blocked_at IS NULL AND r.updated_at > now() - interval '2 days' \
         ORDER BY r.updated_at, r.id, s.seq LIMIT 100",
    )
    .fetch_all(&state.db)
    .await?;
    let mut stalled: Option<Uuid> = None;
    for (run_id, user_id, channel, draft, chat_id, seq, kind, title, detail, data) in rows {
        if stalled == Some(run_id) {
            continue; // keep this run's steps in order; retry next tick
        }
        if data.as_ref().is_some_and(|d| d["streaming"] == true) {
            stalled = Some(run_id); // the draft is still being written; send it once final
            continue;
        }
        let step = FeedStep { kind, title, detail, data };
        // The browser's key screenshots (the filled form, the page after
        // Submit) go to the chat as photos; the rest stay on the web screen.
        let shot = step.data.as_ref().is_some_and(|d| d["shot"] == true);
        if shot && step.kind == "observe" {
            let path = agent::shot_path(state, run_id, seq);
            if let Ok(bytes) = tokio::fs::read(&path).await {
                let caption = format!(
                    "<b>{}</b>{}",
                    escape(&step.title),
                    step.detail.as_deref().map(|d| format!("\n{}", escape(&truncate(d, 800)))).unwrap_or_default()
                );
                match bot.send_photo(chat_id, bytes, &caption, None).await {
                    Ok(_) | Err(TgError::Blocked) => {}
                    Err(TgError::RetryAfter(_)) => return Ok(()),
                    Err(e) => {
                        tracing::warn!("telegram: screenshot not sent: {e}");
                        stalled = Some(run_id);
                        continue;
                    }
                }
            }
        }
        let edit_url = super::public_url(state, &format!("/agent/{run_id}"));
        let cloud = state.cloud_browser() && agent::cloud_eligible(draft.as_ref());
        let live = step.data.as_ref().is_some_and(|d| d["live"] == true);
        let message = if shot && !live { None } else { step_message(run_id, &channel, &step, draft.as_ref(), edit_url.as_deref(), cloud) };
        if let Some((html, keyboard)) = message {
            match bot.send_message(chat_id, &html, keyboard).await {
                Ok(_) | Err(TgError::Blocked) => {}
                Err(TgError::RetryAfter(_)) => return Ok(()),
                Err(e) => {
                    tracing::warn!("telegram: agent step not sent: {e}");
                    stalled = Some(run_id);
                    continue;
                }
            }
            if step.kind == "act" && matches!(step.title.as_str(), "You approved the email" | "You approved the answers" | "Over to you") {
                send_resume(state, bot, chat_id, user_id).await;
            }
        }
        sqlx::query("UPDATE agent_runs SET telegram_seq = $2 WHERE id = $1 AND telegram_seq < $2")
            .bind(run_id)
            .bind(seq)
            .execute(&state.db)
            .await?;
    }
    Ok(())
}

/// Sends the candidate their stored resume, to attach to the application.
async fn send_resume(state: &AppState, bot: &Bot, chat_id: i64, user_id: Uuid) {
    let row: Option<(String, String)> =
        sqlx::query_as("SELECT original_name, storage_key FROM resumes WHERE user_id = $1")
            .bind(user_id)
            .fetch_optional(&state.db)
            .await
            .ok()
            .flatten();
    let Some((name, key)) = row else { return };
    match tokio::fs::read(state.config.upload_dir.join(key)).await {
        Ok(bytes) => {
            if let Err(e) = bot.send_document(chat_id, &name, bytes, "Your resume, to attach.").await {
                tracing::warn!("telegram: resume not sent: {e}");
            }
        }
        Err(e) => tracing::warn!("telegram: resume file unreadable: {e}"),
    }
}

/// The message an API error should show the candidate.
fn error_text(e: &AppError) -> String {
    match e {
        AppError::Validation(fields) => fields.values().next().cloned().unwrap_or_else(|| e.to_string()),
        AppError::Internal(_) => "Something went wrong. Please try again.".to_string(),
        other => other.to_string(),
    }
}

/// Text typed while a Telegram run waits for an answer. Returns true when it
/// was taken as the answer.
pub async fn on_text(state: &AppState, bot: &Bot, chat_id: i64, user_id: Uuid, text: &str) -> anyhow::Result<bool> {
    let Some((run_id, key)) = agent::telegram_pending(state, user_id).await? else {
        return Ok(false);
    };
    if key == "resume" {
        return Ok(false); // a document is expected; let the usual handling reply
    }
    let reply = match agent::answer_run(state, user_id, run_id, &key, text).await {
        Ok(_) => "👍 Got it.".to_string(),
        Err(e) => format!("{} Please try again.", escape(&error_text(&e))),
    };
    let _ = bot.send_message(chat_id, &reply, None).await;
    Ok(true)
}

/// Agent buttons ("ag:<action>:<run>") and follow-up buttons ("fu:<answer>:<application>").
pub async fn on_callback(state: &AppState, bot: &Bot, query: &CallbackQuery, user_id: Uuid) -> anyhow::Result<()> {
    let data = query.data.clone().unwrap_or_default();
    let mut parts = data.splitn(3, ':');
    let (kind, action, id) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
    let Ok(id) = id.parse::<Uuid>() else {
        let _ = bot.answer_callback(&query.id, None).await;
        return Ok(());
    };

    let (toast, label): (String, Option<&str>) = if kind == "ag" {
        let result = match action {
            "ok" => agent::approve_run(state, user_id, id, None, None).await.map(|_| ("Approved.", "✅ Approved")),
            "stop" => agent::cancel_run(state, user_id, id).await.map(|_| ("Stopped. Nothing was sent.", "Stopped")),
            "sent" => agent::confirm_run(state, user_id, id).await.map(|_| ("Recorded as sent.", "✅ Sent")),
            "got" => agent::reconcile_run(state, user_id, id, true).await.map(|_| ("Great, it's confirmed.", "✅ Confirmed")),
            "not" => agent::reconcile_run(state, user_id, id, false).await.map(|_| ("Okay, it counts as not sent.", "❌ Not sent")),
            "mail" => agent::send_run(state, user_id, id).await.map(|_| ("Sent.", "📤 Sent by MATRIX")),
            "cont" => agent::answer_run(state, user_id, id, "resume", "").await.map(|_| ("Continuing.", "✅ Resume received")),
            "fill" => agent::browser_fill_run(state, user_id, id).await.map(|_| ("Filling the form…", "🤖 MATRIX is filling it")),
            "sub" => agent::browser_submit_run(state, user_id, id).await.map(|_| ("Submitting…", "✅ Submit approved")),
            "self" => agent::browser_self_run(state, user_id, id).await.map(|_| ("Over to you.", "✋ You'll finish it")),
            _ => Err(AppError::BadRequest("Unknown action.".into())),
        };
        match result {
            Ok((toast, label)) => (toast.to_string(), Some(label)),
            Err(e) => (error_text(&e), None),
        }
    } else {
        // follow-up answer about a submitted application
        let owned: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM applications WHERE id = $1 AND user_id = $2)")
            .bind(id)
            .bind(user_id)
            .fetch_one(&state.db)
            .await?;
        if !owned {
            ("This application isn't in your tracker any more.".to_string(), None)
        } else {
            match action {
                "i" => {
                    record_status(&state.db, id, "Interview", "You told MATRIX on Telegram that you have an interview.").await?;
                    ("Great news! Marked as Interview.".to_string(), Some("🎉 Interview"))
                }
                "r" => {
                    record_status(&state.db, id, "Rejected", "You told MATRIX on Telegram the company moved ahead with others.").await?;
                    ("Sorry to hear that. Marked as Rejected.".to_string(), Some("Rejected"))
                }
                _ => ("Okay, I'll ask again in a week.".to_string(), Some("No reply yet")),
            }
        }
    };
    let _ = bot.answer_callback(&query.id, Some(&toast)).await;
    if let (Some(label), Some(message)) = (label, &query.message) {
        let _ = bot
            .edit_buttons(message.chat.id, message.message_id, json!([[button(label, "done".into())]]))
            .await;
    }
    Ok(())
}

/// When a follow-up is due (7 and 14 days after applying), asks whether the
/// company replied; the day before an interview, reminds the candidate.
pub async fn followup_loop(state: AppState, bot: Arc<Bot>) {
    tokio::time::sleep(Duration::from_secs(60)).await;
    loop {
        if let Err(e) = followups_once(&state, &bot).await {
            tracing::warn!("telegram follow-ups: {e:#}");
        }
        tokio::time::sleep(Duration::from_secs(3600)).await;
    }
}

async fn followups_once(state: &AppState, bot: &Bot) -> anyhow::Result<()> {
    crate::followups::ensure(&state.db, None).await?;
    let due: Vec<(Uuid, Uuid, i64, String, String)> = sqlx::query_as(&format!(
        "SELECT f.id, a.id, l.chat_id, j.title, c.name FROM followups f \
           JOIN applications a ON a.id = f.application_id \
           JOIN telegram_links l ON l.user_id = a.user_id \
           JOIN jobs j ON j.id = a.job_id JOIN companies c ON c.id = j.company_id \
         WHERE f.status = 'due' AND f.due_at <= now() AND f.telegram_asked_at IS NULL \
           AND NOT EXISTS (SELECT 1 FROM followups p WHERE p.application_id = f.application_id AND p.seq < f.seq \
                             AND p.status = 'due' AND p.telegram_asked_at IS NULL) \
           AND a.status IN {} AND l.blocked_at IS NULL AND l.alerts_enabled \
         LIMIT 50",
        crate::followups::ACTIVE_STATUSES
    ))
    .fetch_all(&state.db)
    .await?;
    for (followup_id, app_id, chat_id, title, company) in due {
        let (html, keyboard) = followup_message(app_id, &title, &company);
        match bot.send_message(chat_id, &html, Some(keyboard)).await {
            Ok(_) | Err(TgError::Blocked) => {}
            Err(TgError::RetryAfter(_)) => return Ok(()),
            Err(e) => {
                tracing::warn!("telegram: follow-up not sent: {e}");
                continue;
            }
        }
        sqlx::query("UPDATE followups SET telegram_asked_at = now() WHERE id = $1").bind(followup_id).execute(&state.db).await?;
        sqlx::query("UPDATE applications SET telegram_followups = telegram_followups + 1, last_followup_at = now() WHERE id = $1")
            .bind(app_id)
            .execute(&state.db)
            .await?;
    }
    // Interviews in the next 24 hours, reminded once.
    let soon: Vec<(Uuid, i64, String, String, chrono::DateTime<chrono::Utc>)> = sqlx::query_as(
        "SELECT a.id, l.chat_id, j.title, c.name, a.interview_at FROM applications a \
           JOIN telegram_links l ON l.user_id = a.user_id \
           JOIN jobs j ON j.id = a.job_id JOIN companies c ON c.id = j.company_id \
         WHERE a.status = 'Interview' AND a.interview_at BETWEEN now() AND now() + interval '24 hours' \
           AND a.interview_reminded_at IS NULL AND l.blocked_at IS NULL AND l.alerts_enabled LIMIT 50",
    )
    .fetch_all(&state.db)
    .await?;
    for (app_id, chat_id, title, company, at) in soon {
        let html = format!(
            "🗓 Interview with <b>{}</b> for <b>{}</b>: {} (India time). Good luck!",
            escape(&company),
            escape(&title),
            crate::followups::ist(at)
        );
        match bot.send_message(chat_id, &html, None).await {
            Ok(_) | Err(TgError::Blocked) => {}
            Err(TgError::RetryAfter(_)) => return Ok(()),
            Err(e) => {
                tracing::warn!("telegram: interview reminder not sent: {e}");
                continue;
            }
        }
        sqlx::query("UPDATE applications SET interview_reminded_at = now() WHERE id = $1").bind(app_id).execute(&state.db).await?;
    }
    Ok(())
}

pub fn followup_message(app_id: Uuid, title: &str, company: &str) -> (String, Value) {
    (
        format!("📬 Any news from <b>{}</b> about <b>{}</b>?", escape(company), escape(title)),
        json!([[
            button("🎉 Interview", format!("fu:i:{app_id}")),
            button("Rejected", format!("fu:r:{app_id}")),
            button("No reply yet", format!("fu:n:{app_id}")),
        ]]),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(kind: &str, title: &str, detail: Option<&str>, data: Option<Value>) -> FeedStep {
        FeedStep { kind: kind.into(), title: title.into(), detail: detail.map(Into::into), data }
    }

    #[test]
    fn cloud_browser_buttons() {
        let id = Uuid::nil();
        let draft = json!({"applyUrl":"https://acme.keka.com/careers/1","ats":"Keka","fields":[]});
        let waiting = step("approval", "Waiting for your approval", None, None);
        let (_, kb) = step_message(id, "page", &waiting, Some(&draft), None, true).unwrap();
        let kb = kb.unwrap().to_string();
        assert!(kb.contains("ag:fill:") && kb.contains("ag:ok:"));
        let (_, kb) = step_message(id, "page", &waiting, Some(&draft), None, false).unwrap();
        assert!(!kb.unwrap().to_string().contains("ag:fill:"));
        let (_, kb) = step_message(id, "page", &step("approval", "Check the filled form", Some("Nothing has been submitted."), Some(json!({"gate":"submit"}))), Some(&draft), None, true).unwrap();
        let kb = kb.unwrap().to_string();
        assert!(kb.contains("ag:sub:") && kb.contains("ag:self:"));
        let (_, kb) = step_message(id, "page", &step("approval", "Check the form and press Submit", None, None), Some(&draft), None, true).unwrap();
        assert!(kb.unwrap().to_string().contains("ag:sent:"));
        let (html, kb) = step_message(id, "page", &step("act", "Over to you", Some("Nothing was submitted."), None), Some(&draft), None, true).unwrap();
        assert!(html.contains("Nothing was submitted") && kb.unwrap().to_string().contains("acme.keka.com"));
        // the browser's own approvals don't look like the email/answers hand-off
        let (html, _) = step_message(id, "page", &step("act", "You approved the filled form", None, None), Some(&draft), None, true).unwrap();
        assert!(html.contains("Submitting"));
        // the AI read an error on the page after Submit
        let (html, _) = step_message(id, "page", &step("observe", "The company's page didn't accept the form", Some("The page shows: Upload failed."), None), Some(&draft), None, true).unwrap();
        assert!(html.contains("Upload failed"));
    }

    #[test]
    fn asks_and_escapes() {
        let id = Uuid::nil();
        let (html, kb) = step_message(id, "email", &step("ask", "I need your <notice> period", Some("e.g. 30 days"), Some(json!({"key":"notice_period","input":"text"}))), None, None, false).unwrap();
        assert!(html.contains("&lt;notice&gt;") && html.contains("Reply with your answer"));
        assert!(kb.unwrap().to_string().contains(&format!("ag:stop:{id}")));
        let (html, kb) = step_message(id, "email", &step("ask", "I need your resume", None, Some(json!({"key":"resume","input":"resume"}))), None, None, false).unwrap();
        assert!(html.contains("PDF or Word") && kb.unwrap().to_string().contains("ag:cont:"));
        // Several missing: the web shows one form, Telegram still asks one question.
        let data = json!({"key":"notice_period","input":"text","question":"I need your notice period","hint":"For example: 30 days","all":[{},{}]});
        let (html, _) = step_message(id, "email", &step("ask", "I need 2 details from you", Some("They're saved"), Some(data)), None, None, false).unwrap();
        assert!(html.contains("I need your notice period") && html.contains("30 days") && !html.contains("2 details"));
    }

    #[test]
    fn approval_and_handoff_buttons() {
        let id = Uuid::nil();
        let (_, kb) = step_message(id, "email", &step("approval", "Waiting", None, None), None, Some("https://matrix.example/agent/x"), false).unwrap();
        let kb = kb.unwrap().to_string();
        assert!(kb.contains("ag:ok:") && kb.contains("Edit in MATRIX"));
        let draft = json!({"to":"careers@acme.in","subject":"Application for Dev - A&B","body":"Hi"});
        let (html, kb) = step_message(id, "email", &step("act", "You approved the email", None, None), Some(&draft), None, false).unwrap();
        let kb = kb.unwrap().to_string();
        assert!(html.contains("careers@acme.in") && kb.contains("ag:sent:"));
        assert!(kb.contains("su=Application+for+Dev+-+A%26B"), "{kb}");
        assert!(!kb.contains("ag:mail:"), "no Send it for me without a mail server");
        let draft = json!({"to":"careers@acme.in","subject":"S","body":"Hi","canSend":true});
        let (html, kb) = step_message(id, "email", &step("act", "You approved the email", None, None), Some(&draft), None, false).unwrap();
        let kb = kb.unwrap().to_string();
        assert!(html.contains("careers@acme.in") && kb.contains("ag:mail:") && kb.contains("ag:sent:"), "{kb}");
    }

    #[test]
    fn an_unconfirmed_submission_is_settled_not_resent() {
        let id = Uuid::nil();
        let draft = json!({"applyUrl":"https://acme.in/apply","ats":"Company site","fields":[]});
        let s = step("act", "Over to you", Some("Check your email for a confirmation from the company, then tell me whether it arrived."), None);
        let (_, kb) = step_message(id, "page", &s, Some(&draft), None, true).unwrap();
        let kb = kb.unwrap().to_string();
        assert!(kb.contains("ag:got:") && kb.contains("ag:not:") && !kb.contains("acme.in"), "no way to send it twice from here: {kb}");
    }

    #[test]
    fn callback_data_fits_telegram_limit() {
        let id = Uuid::new_v4();
        for d in [format!("ag:cont:{id}"), format!("ag:stop:{id}"), format!("fu:n:{id}")] {
            assert!(d.len() <= 64, "{d}");
        }
    }

    #[test]
    fn skips_internal_steps() {
        assert!(step_message(Uuid::nil(), "email", &step("act", "Checking your application package", None, None), None, None, false).is_none());
        assert!(step_message(Uuid::nil(), "email", &step("observe", "Your package is complete", None, None), None, None, false).is_none());
    }
}
