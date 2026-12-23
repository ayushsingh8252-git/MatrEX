//! The bot's conversation: welcome, sign-up by phone number, and profile
//! setup inside Telegram (resume → experience → locations → first matches).
//!
//! Each chat's position is kept in `telegram_chats`, so the bot answers
//! whatever arrives according to the step the person is on.

use std::collections::HashMap;

use serde_json::{json, Value};
use uuid::Uuid;

use super::api::{escape, Bot, CallbackQuery, Contact, Document, Message, TgError};
use crate::{
    error::AppError,
    routes::{discovery, resume},
    AppState,
};

pub const BTN_PHONE: &str = "📱 Share my phone number";
pub const BTN_ACCOUNT: &str = "🔑 I already have a MATRIX account";
pub const BTN_NEW: &str = "➕ Create a new account";

const MAX_LOCATIONS: usize = 5;
const MAX_SKILLS: usize = 40;
const EXPERIENCE: [(&str, f64); 5] = [
    ("Under 1 year", 0.5),
    ("1–3 years", 2.0),
    ("3–5 years", 4.0),
    ("5–8 years", 6.5),
    ("8+ years", 10.0),
];
/// Offered next to the cities found in current openings.
const COMMON_CITIES: [&str; 8] = [
    "Ahmedabad",
    "Vadodara",
    "Gandhinagar",
    "Surat",
    "Rajkot",
    "Remote",
    "Pune",
    "Bengaluru",
];
const LOCATION_OPTIONS: usize = 10;
const INSTANT_MATCHES: usize = 3;
const INSTANT_MIN_SCORE: i32 = 50;

/* ------------------------------------------------------------ chat state */

pub struct ChatState {
    pub step: String,
    pub onboarding: bool,
    pub data: Value,
}

pub async fn load(db: &sqlx::PgPool, chat_id: i64) -> anyhow::Result<ChatState> {
    let row: Option<(String, bool, Value)> =
        sqlx::query_as("SELECT step, onboarding, data FROM telegram_chats WHERE chat_id = $1")
            .bind(chat_id)
            .fetch_optional(db)
            .await?;
    Ok(match row {
        Some((step, onboarding, data)) => ChatState {
            step,
            onboarding,
            data,
        },
        None => ChatState {
            step: "welcome".into(),
            onboarding: false,
            data: json!({}),
        },
    })
}

async fn save(
    db: &sqlx::PgPool,
    chat_id: i64,
    step: &str,
    onboarding: bool,
    data: &Value,
) -> anyhow::Result<()> {
    sqlx::query(
        "INSERT INTO telegram_chats (chat_id, step, onboarding, data) VALUES ($1, $2, $3, $4) \
         ON CONFLICT (chat_id) DO UPDATE SET step = EXCLUDED.step, onboarding = EXCLUDED.onboarding, \
           data = EXCLUDED.data, updated_at = now()",
    )
    .bind(chat_id)
    .bind(step)
    .bind(onboarding)
    .bind(data)
    .execute(db)
    .await?;
    Ok(())
}

pub async fn mark_ready(db: &sqlx::PgPool, chat_id: i64) -> anyhow::Result<()> {
    save(db, chat_id, "ready", false, &json!({})).await
}

pub async fn linked_user(db: &sqlx::PgPool, chat_id: i64) -> anyhow::Result<Option<Uuid>> {
    Ok(
        sqlx::query_scalar("SELECT user_id FROM telegram_links WHERE chat_id = $1")
            .bind(chat_id)
            .fetch_optional(db)
            .await?,
    )
}

/// Links a chat to an account (a chat belongs to one account at a time).
async fn link_chat(
    conn: &mut sqlx::PgConnection,
    user_id: Uuid,
    chat_id: i64,
    username: Option<&str>,
) -> anyhow::Result<()> {
    sqlx::query("DELETE FROM telegram_links WHERE chat_id = $1 AND user_id <> $2")
        .bind(chat_id)
        .bind(user_id)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "INSERT INTO telegram_links (user_id, chat_id, username) VALUES ($1, $2, $3) \
         ON CONFLICT (user_id) DO UPDATE SET chat_id = EXCLUDED.chat_id, username = EXCLUDED.username, \
           alerts_enabled = true, alerts_since = now(), linked_at = now(), blocked_at = NULL",
    )
    .bind(user_id)
    .bind(chat_id)
    .bind(username)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/* --------------------------------------------------------------- profile */

struct Profile {
    name: String,
    skills: Vec<String>,
    locations: Vec<String>,
    years: f64,
    resume: Option<String>,
    /// Created in Telegram (no email or password): /delete removes the account.
    telegram_only: bool,
    alerts_enabled: bool,
    threshold: i32,
}

async fn profile(db: &sqlx::PgPool, user_id: Uuid) -> anyhow::Result<Profile> {
    let (name, skills, locations, years, resume, telegram_only, alerts_enabled, threshold): (
        String,
        Vec<String>,
        Vec<String>,
        f64,
        Option<String>,
        bool,
        Option<bool>,
        i32,
    ) = sqlx::query_as(
        "SELECT p.full_name, p.skills, p.preferred_locations, p.total_experience_years, r.original_name, \
           u.email IS NULL, l.alerts_enabled, s.min_match_for_alerts \
         FROM candidate_profiles p JOIN users u ON u.id = p.user_id \
         JOIN user_settings s ON s.user_id = p.user_id \
         LEFT JOIN resumes r ON r.user_id = p.user_id \
         LEFT JOIN telegram_links l ON l.user_id = p.user_id \
         WHERE p.user_id = $1",
    )
    .bind(user_id)
    .fetch_one(db)
    .await?;
    Ok(Profile {
        name,
        skills,
        locations,
        years,
        resume,
        telegram_only,
        alerts_enabled: alerts_enabled.unwrap_or(false),
        threshold,
    })
}

fn experience_label(years: f64) -> String {
    EXPERIENCE
        .iter()
        .find(|(_, y)| (*y - years).abs() < 0.01)
        .map(|(l, _)| l.to_string())
        .unwrap_or_else(|| {
            if years <= 0.0 {
                "not set".to_string()
            } else {
                format!("{years} years")
            }
        })
}

fn list_preview(items: &[String], max: usize) -> String {
    if items.is_empty() {
        return "none yet".into();
    }
    let shown: Vec<&str> = items.iter().take(max).map(String::as_str).collect();
    let more = items.len().saturating_sub(max);
    let mut out = escape(&shown.join(", "));
    if more > 0 {
        out.push_str(&format!(" +{more} more"));
    }
    out
}

/* ----------------------------------------------------------- messaging */

async fn say(bot: &Bot, chat_id: i64, html: &str, markup: Option<Value>) -> anyhow::Result<()> {
    let sent = match markup {
        Some(m) => bot.send(chat_id, html, m).await,
        None => bot.send_message(chat_id, html, None).await,
    };
    match sent {
        Ok(_) | Err(TgError::Blocked) => Ok(()),
        Err(e) => Err(e.into()),
    }
}

fn inline(rows: Vec<Value>) -> Value {
    json!({ "inline_keyboard": rows })
}

fn remove_keyboard() -> Value {
    json!({ "remove_keyboard": true })
}

fn welcome_keyboard() -> Value {
    json!({
        "keyboard": [
            [{ "text": BTN_PHONE, "request_contact": true }],
            [{ "text": BTN_ACCOUNT }],
        ],
        "resize_keyboard": true,
        "one_time_keyboard": true,
        "input_field_placeholder": "Tap a button below",
    })
}

/* --------------------------------------------------------------- welcome */

/// First contact from someone without an account.
pub async fn welcome(state: &AppState, bot: &Bot, chat_id: i64) -> anyhow::Result<()> {
    save(&state.db, chat_id, "welcome", false, &json!({})).await?;
    let text = if state.config.closed_beta() {
        "👋 <b>Welcome to MATRIX</b>\n\n\
         MATRIX is in a closed beta for invited students. If you were invited, sign up on the website with \
         your invited email, then tap <b>I already have a MATRIX account</b> to connect this chat.\n\n\
         Made your account here on Telegram before? Tap <b>Share my phone number</b> to sign in."
    } else {
        "👋 <b>Welcome to MATRIX</b>\n\n\
         I find new openings on company career pages and message you when one fits your profile. \
         Tap <b>Apply</b> and the job goes straight into your tracker.\n\n\
         To get started, tap <b>Share my phone number</b> below. Your number is only used to identify your account.\n\n\
         Already use MATRIX on the website? Tap <b>I already have a MATRIX account</b>."
    };
    say(bot, chat_id, text, Some(welcome_keyboard())).await
}

async fn existing_account_help(state: &AppState, bot: &Bot, chat_id: i64) -> anyhow::Result<()> {
    let settings = format!("{}/settings", state.config.app_url);
    let markup = super::public_url(state, "/settings")
        .map(|url| inline(vec![json!([{ "text": "Open MATRIX Settings", "url": url }])]));
    say(
        bot,
        chat_id,
        &format!(
            "To use your existing account, sign in to MATRIX on the website, open <b>Settings</b> and tap <b>Connect Telegram</b>:\n{}\n\n\
             That links this chat to your account, and your profile and resume come with it.",
            escape(&settings)
        ),
        markup,
    )
    .await
}

/* -------------------------------------------------------- phone sign-up */

/// "+91 98765-43210" → "+919876543210"
fn normalize_phone(raw: &str) -> Option<String> {
    let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    (8..=15).contains(&digits.len()).then(|| format!("+{digits}"))
}

pub async fn on_contact(
    state: &AppState,
    bot: &Bot,
    message: &Message,
    contact: &Contact,
) -> anyhow::Result<()> {
    let chat_id = message.chat.id;
    let from = message.from.as_ref();
    // Only the sender's own number, shared through the button, is accepted.
    if contact.user_id.is_none() || contact.user_id != from.map(|u| u.id) {
        return say(
            bot,
            chat_id,
            "Please share <b>your own</b> number using the button below.",
            Some(welcome_keyboard()),
        )
        .await;
    }
    if linked_user(&state.db, chat_id).await?.is_some() {
        return say(
            bot,
            chat_id,
            "This chat is already connected to MATRIX. Send /profile to see your profile.",
            Some(remove_keyboard()),
        )
        .await;
    }
    let Some(phone) = normalize_phone(&contact.phone_number) else {
        return say(
            bot,
            chat_id,
            "I couldn't read that phone number. Please try the button again.",
            Some(welcome_keyboard()),
        )
        .await;
    };
    let name: String = [contact.first_name.as_str(), contact.last_name.as_deref().unwrap_or("")]
        .join(" ")
        .trim()
        .chars()
        .take(120)
        .collect();
    let username = from.and_then(|u| u.username.clone());

    // Someone who signed up here before (and later disconnected or deleted the chat).
    let existing: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE phone = $1")
        .bind(&phone)
        .fetch_optional(&state.db)
        .await?;
    if let Some(user_id) = existing {
        if crate::auth::suspended(&state.db, user_id).await? {
            return say(bot, chat_id, &escape(crate::auth::SUSPENDED), Some(remove_keyboard())).await;
        }
        let mut tx = state.db.begin().await?;
        link_chat(&mut tx, user_id, chat_id, username.as_deref()).await?;
        tx.commit().await?;
        say(
            bot,
            chat_id,
            "👋 <b>Welcome back!</b> This chat is connected to your MATRIX account again.",
            Some(remove_keyboard()),
        )
        .await?;
        if !continue_setup(state, bot, chat_id, user_id).await? {
            save(&state.db, chat_id, "ready", false, &json!({})).await?;
        }
        return Ok(());
    }

    // The same number typed into a website profile. That number was never
    // verified, so the accounts are not merged: the person chooses.
    let chat = load(&state.db, chat_id).await?;
    if chat.step != "phone_conflict" && web_phone_exists(&state.db, &phone).await? {
        save(
            &state.db,
            chat_id,
            "phone_conflict",
            false,
            &json!({ "phone": phone, "name": name }),
        )
        .await?;
        return say(
            bot,
            chat_id,
            "This number is saved on a MATRIX account that was created on the website.\n\n\
             To use that account, tap <b>I already have a MATRIX account</b>. \
             To start fresh here instead, tap <b>Create a new account</b>.",
            Some(json!({
                "keyboard": [[{ "text": BTN_ACCOUNT }], [{ "text": BTN_NEW }]],
                "resize_keyboard": true,
                "one_time_keyboard": true,
            })),
        )
        .await;
    }
    create_account(state, bot, chat_id, &phone, &name, username.as_deref()).await
}

async fn web_phone_exists(db: &sqlx::PgPool, phone: &str) -> anyhow::Result<bool> {
    let digits: String = phone.chars().filter(char::is_ascii_digit).collect();
    let last10 = &digits[digits.len().saturating_sub(10)..];
    Ok(sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM candidate_profiles p JOIN users u ON u.id = p.user_id \
         WHERE u.signup_source = 'web' \
           AND length(regexp_replace(p.phone, '\\D', '', 'g')) >= 10 \
           AND right(regexp_replace(p.phone, '\\D', '', 'g'), 10) = $1)",
    )
    .bind(last10)
    .fetch_one(db)
    .await?)
}

async fn create_account(
    state: &AppState,
    bot: &Bot,
    chat_id: i64,
    phone: &str,
    name: &str,
    username: Option<&str>,
) -> anyhow::Result<()> {
    // Closed beta (SIGNUP_ALLOWED_EMAILS set): an account made here has no
    // email, so it can never be on the invitation list. Invited students sign
    // up on the website and connect Telegram from Settings.
    if state.config.closed_beta() {
        tracing::info!("telegram: a new account was refused (closed beta)");
        save(&state.db, chat_id, "welcome", false, &json!({})).await?;
        let settings = format!("{}/settings", state.config.app_url);
        let markup = super::public_url(state, "/settings")
            .map(|url| inline(vec![json!([{ "text": "Open MATRIX Settings", "url": url }])]));
        return say(
            bot,
            chat_id,
            &format!(
                "MATRIX is in a closed beta for invited students, so new accounts can't be made here.\n\n\
                 If you were invited, sign up on the website with your invited email, then open <b>Settings</b> \
                 and tap <b>Connect Telegram</b>:\n{}",
                escape(&settings)
            ),
            markup.or_else(|| Some(remove_keyboard())),
        )
        .await;
    }
    let id = Uuid::new_v4();
    let mut tx = state.db.begin().await?;
    let inserted = sqlx::query(
        "INSERT INTO users (id, phone, signup_source) VALUES ($1, $2, 'telegram') ON CONFLICT (phone) DO NOTHING",
    )
    .bind(id)
    .bind(phone)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    let user_id = if inserted == 1 {
        sqlx::query("INSERT INTO candidate_profiles (user_id, full_name, phone) VALUES ($1, $2, $3)")
            .bind(id)
            .bind(name)
            .bind(phone)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO user_settings (user_id) VALUES ($1)")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("INSERT INTO audit_log (user_id, action) VALUES ($1, 'signup_telegram')")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        id
    } else {
        // Created a moment ago by another message from the same person.
        sqlx::query_scalar("SELECT id FROM users WHERE phone = $1")
            .bind(phone)
            .fetch_one(&mut *tx)
            .await?
    };
    link_chat(&mut tx, user_id, chat_id, username).await?;
    tx.commit().await?;

    let first = name.split_whitespace().next().unwrap_or("there");
    say(
        bot,
        chat_id,
        &format!(
            "✅ <b>Your MATRIX account is ready, {}.</b>\n\nThree quick questions and I'll start sending you jobs that fit.",
            escape(first)
        ),
        Some(remove_keyboard()),
    )
    .await?;
    prompt_resume(state, bot, chat_id, true).await
}

/* ----------------------------------------------------------------- setup */

/// Asks for whatever the profile is missing. Returns false when complete.
pub async fn continue_setup(
    state: &AppState,
    bot: &Bot,
    chat_id: i64,
    user_id: Uuid,
) -> anyhow::Result<bool> {
    let p = profile(&state.db, user_id).await?;
    if p.skills.is_empty() {
        prompt_resume(state, bot, chat_id, true).await?;
        Ok(true)
    } else if p.locations.is_empty() {
        prompt_locations(state, bot, chat_id, user_id, true, "").await?;
        Ok(true)
    } else {
        Ok(false)
    }
}

pub async fn prompt_resume(
    state: &AppState,
    bot: &Bot,
    chat_id: i64,
    onboarding: bool,
) -> anyhow::Result<()> {
    save(&state.db, chat_id, "resume", onboarding, &json!({})).await?;
    say(
        bot,
        chat_id,
        "📄 <b>Your resume</b>\n\n\
         Send your resume as a PDF or Word file (up to 5 MB) using 📎. I'll pick out your skills.\n\n\
         No resume to hand? Type your main skills separated by commas, for example: <i>React, Node.js, SQL</i>",
        None,
    )
    .await
}

pub async fn on_document(
    state: &AppState,
    bot: &Bot,
    chat_id: i64,
    document: &Document,
) -> anyhow::Result<()> {
    let Some(user_id) = linked_user(&state.db, chat_id).await? else {
        return welcome(state, bot, chat_id).await;
    };
    let too_big = format!(
        "That file is over {} MB. Please send a smaller PDF or Word file.",
        resume::MAX_BYTES / (1024 * 1024)
    );
    if document
        .file_size
        .is_some_and(|s| s as usize > resume::MAX_BYTES)
    {
        return say(bot, chat_id, &too_big, None).await;
    }
    bot.chat_action(chat_id, "typing").await;
    let bytes = match bot.download(&document.file_id, resume::MAX_BYTES).await {
        Ok(b) => b,
        Err(TgError::Api { code: 413, .. }) => return say(bot, chat_id, &too_big, None).await,
        Err(e) => {
            tracing::warn!("telegram: resume download failed: {e}");
            return say(
                bot,
                chat_id,
                "I couldn't download that file. Please try sending it again.",
                None,
            )
            .await;
        }
    };
    let name = document
        .file_name
        .clone()
        .unwrap_or_else(|| "resume.pdf".into());
    let chat = load(&state.db, chat_id).await?;
    match resume::store(state, user_id, &name, bytes).await {
        Ok(stored) if stored.skills.is_empty() => {
            save(&state.db, chat_id, "skills", chat.onboarding, &json!({})).await?;
            let why = if stored.parse_status == "parsed" {
                ""
            } else {
                " (I can only read text from PDF and DOCX files)"
            };
            say(
                bot,
                chat_id,
                &format!(
                    "✅ Resume saved, but I couldn't pick out any skills from it{why}.\n\n\
                     Please type your main skills separated by commas, for example: <i>React, Node.js, SQL</i>"
                ),
                None,
            )
            .await
        }
        Ok(stored) => {
            let n = stored.skills.len();
            let preview = list_preview(&stored.skills, 20);
            save(
                &state.db,
                chat_id,
                "skills_confirm",
                chat.onboarding,
                &json!({ "skills": stored.skills }),
            )
            .await?;
            say(
                bot,
                chat_id,
                &format!(
                    "✅ Resume saved. I found <b>{n} skill{}</b>:\n{preview}\n\nDoes that look right?",
                    if n == 1 { "" } else { "s" }
                ),
                Some(inline(vec![
                    json!([{ "text": "✅ Looks right", "callback_data": "sk:ok" }]),
                    json!([{ "text": "✏️ Type my skills instead", "callback_data": "sk:edit" }]),
                ])),
            )
            .await
        }
        Err(
            AppError::UnsupportedMedia(m) | AppError::PayloadTooLarge(m) | AppError::BadRequest(m),
        ) => say(bot, chat_id, &escape(&m), None).await,
        Err(e) => Err(e.into()),
    }
}

fn parse_skills(text: &str) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    text.split([',', ';', '\n', '|'])
        .map(|s| s.trim().trim_matches(|c: char| c == '.' || c == '-' || c == '•').trim())
        .filter(|s| (1..=40).contains(&s.chars().count()))
        .map(crate::skills::canonical)
        .filter(|s| seen.insert(s.to_lowercase()))
        .take(MAX_SKILLS)
        .collect()
}

async fn save_skills(state: &AppState, user_id: Uuid, skills: &[String]) -> anyhow::Result<()> {
    sqlx::query("UPDATE candidate_profiles SET skills = $2, updated_at = now() WHERE user_id = $1")
        .bind(user_id)
        .bind(skills)
        .execute(&state.db)
        .await?;
    Ok(())
}

async fn prompt_experience(
    state: &AppState,
    bot: &Bot,
    chat_id: i64,
    onboarding: bool,
    prefix: &str,
) -> anyhow::Result<()> {
    save(&state.db, chat_id, "experience", onboarding, &json!({})).await?;
    let button = |i: usize| json!({ "text": EXPERIENCE[i].0, "callback_data": format!("exp:{i}") });
    say(
        bot,
        chat_id,
        &format!("{prefix}🧭 <b>Your experience</b>\n\nHow many years of work experience do you have?"),
        Some(inline(vec![
            json!([button(0), button(1)]),
            json!([button(2), button(3)]),
            json!([button(4)]),
        ])),
    )
    .await
}

/* ------------------------------------------------------------- locations */

/// Cities from current openings first, then common ones, then any the
/// person already picked or typed.
async fn location_options(db: &sqlx::PgPool, selected: &[String]) -> anyhow::Result<Vec<String>> {
    let rows: Vec<String> = sqlx::query_scalar("SELECT location FROM jobs WHERE status = 'open' AND owner_id IS NULL")
        .fetch_all(db)
        .await?;
    let mut counts: HashMap<String, (String, usize)> = HashMap::new();
    for loc in &rows {
        for part in loc.split(['/', ',', '·', '|', '&']) {
            let city = part.trim();
            let key = city.to_lowercase();
            if city.is_empty()
                || city.len() > 30
                || ["location not stated", "gujarat", "india", "remote", "hybrid"].contains(&key.as_str())
            {
                continue;
            }
            counts.entry(key).or_insert((city.to_string(), 0)).1 += 1;
        }
    }
    let mut found: Vec<(String, usize)> = counts.into_values().collect();
    found.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));

    let mut options: Vec<String> = Vec::new();
    let push = |o: &str, options: &mut Vec<String>| {
        if !options.iter().any(|x| x.eq_ignore_ascii_case(o)) {
            options.push(o.to_string());
        }
    };
    for (city, _) in found.iter().take(6) {
        push(city, &mut options);
    }
    for city in COMMON_CITIES {
        if options.len() >= LOCATION_OPTIONS {
            break;
        }
        push(city, &mut options);
    }
    push("Remote", &mut options);
    for s in selected {
        push(s, &mut options);
    }
    Ok(options)
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

fn picker(options: &[String], selected: &[String]) -> Value {
    let mut rows: Vec<Value> = options
        .chunks(2)
        .enumerate()
        .map(|(row, pair)| {
            Value::Array(
                pair.iter()
                    .enumerate()
                    .map(|(col, o)| {
                        let on = selected.iter().any(|s| s.eq_ignore_ascii_case(o));
                        json!({
                            "text": if on { format!("✅ {o}") } else { o.clone() },
                            "callback_data": format!("loc:{}", row * 2 + col),
                        })
                    })
                    .collect(),
            )
        })
        .collect();
    rows.push(json!([{ "text": "✍️ Type another city", "callback_data": "loc:type" }]));
    rows.push(json!([{
        "text": format!("Done ({}/{MAX_LOCATIONS})", selected.len()),
        "callback_data": "loc:done",
    }]));
    Value::Array(rows)
}

pub async fn prompt_locations(
    state: &AppState,
    bot: &Bot,
    chat_id: i64,
    user_id: Uuid,
    onboarding: bool,
    prefix: &str,
) -> anyhow::Result<()> {
    let mut selected = profile(&state.db, user_id).await?.locations;
    selected.truncate(MAX_LOCATIONS);
    let options = location_options(&state.db, &selected).await?;
    send_picker(state, bot, chat_id, onboarding, &options, &selected, &format!(
        "{prefix}📍 <b>Where do you want to work?</b>\n\nPick up to {MAX_LOCATIONS} places. Tap again to remove one."
    ))
    .await
}

async fn send_picker(
    state: &AppState,
    bot: &Bot,
    chat_id: i64,
    onboarding: bool,
    options: &[String],
    selected: &[String],
    text: &str,
) -> anyhow::Result<()> {
    save(
        &state.db,
        chat_id,
        "locations",
        onboarding,
        &json!({ "options": options, "selected": selected }),
    )
    .await?;
    say(bot, chat_id, text, Some(json!({ "inline_keyboard": picker(options, selected) }))).await
}

/* ---------------------------------------------------------------- finish */

/// Moves to the next setup step, or ends setup with the first matches.
async fn advance(
    state: &AppState,
    bot: &Bot,
    chat_id: i64,
    user_id: Uuid,
    done: &str,
    prefix: &str,
) -> anyhow::Result<()> {
    let chat = load(&state.db, chat_id).await?;
    if !chat.onboarding {
        save(&state.db, chat_id, "ready", false, &json!({})).await?;
        return say(
            bot,
            chat_id,
            &format!("{prefix}Saved. Send /profile to review or change anything else."),
            None,
        )
        .await;
    }
    match done {
        "skills" => prompt_experience(state, bot, chat_id, true, prefix).await,
        "experience" => prompt_locations(state, bot, chat_id, user_id, true, prefix).await,
        _ => finish_setup(state, bot, chat_id, user_id).await,
    }
}

async fn finish_setup(state: &AppState, bot: &Bot, chat_id: i64, user_id: Uuid) -> anyhow::Result<()> {
    save(&state.db, chat_id, "ready", false, &json!({})).await?;
    let p = profile(&state.db, user_id).await?;
    say(
        bot,
        chat_id,
        &format!(
            "🎉 <b>You're all set!</b>\n\n\
             🛠 Skills: {}\n🧭 Experience: {}\n📍 Locations: {}\n\n\
             I'll message you whenever a new opening scores <b>{}%</b> or more for you. Send /profile to change anything.",
            list_preview(&p.skills, 10),
            escape(&experience_label(p.years)),
            list_preview(&p.locations, MAX_LOCATIONS),
            p.threshold
        ),
        None,
    )
    .await?;
    bot.chat_action(chat_id, "typing").await;
    send_top_matches(state, bot, chat_id, user_id).await
}

/// Sends the best open matches right away, with Apply / Skip buttons.
async fn send_top_matches(state: &AppState, bot: &Bot, chat_id: i64, user_id: Uuid) -> anyhow::Result<()> {
    let mut scored = discovery::score_open_jobs(&state.db, user_id).await?;
    scored.retain(|(_, m)| m.score >= INSTANT_MIN_SCORE);
    scored.sort_by(|a, b| b.1.score.cmp(&a.1.score));
    scored.truncate(INSTANT_MATCHES);
    if scored.is_empty() {
        return say(
            bot,
            chat_id,
            "No open roles are a strong fit right now. New openings are checked every few hours, and I'll message you as soon as one fits.",
            None,
        )
        .await;
    }
    say(bot, chat_id, "Here are your best matches open right now 👇", None).await?;
    for (job_id, m) in scored {
        let row: Option<(String, String, String, chrono::DateTime<chrono::Utc>)> = sqlx::query_as(
            "SELECT j.title, c.name, j.location, j.posted_at FROM jobs j JOIN companies c ON c.id = j.company_id WHERE j.id = $1",
        )
        .bind(&job_id)
        .fetch_optional(&state.db)
        .await?;
        let Some((title, company, location, posted_at)) = row else {
            continue;
        };
        let body = if m.matched_skills.is_empty() {
            format!("{company} · {location}")
        } else {
            format!("{company} · {location} · matches {}", m.matched_skills.join(", "))
        };
        let id: i64 = sqlx::query_scalar(
            "INSERT INTO notifications (user_id, kind, job_id, title, body, score, telegram_sent_at) \
             VALUES ($1, 'job_match', $2, $3, $4, $5, now()) \
             ON CONFLICT (user_id, kind, job_id) DO UPDATE SET telegram_sent_at = COALESCE(notifications.telegram_sent_at, now()) \
             RETURNING id",
        )
        .bind(user_id)
        .bind(&job_id)
        .bind(format!("{}% match: {title}", m.score))
        .bind(&body)
        .bind(m.score)
        .fetch_one(&state.db)
        .await?;
        let (text, keyboard) = super::alert_message(state, id, &job_id, Some(m.score), &title, &body, posted_at);
        match bot.send_message(chat_id, &text, Some(keyboard)).await {
            Ok(_) | Err(TgError::Blocked) => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}

/* ------------------------------------------------------- free-text input */

/// Handles text that isn't a command. Returns false when the step has no
/// use for it (the caller then shows help).
pub async fn on_text(state: &AppState, bot: &Bot, message: &Message, text: &str) -> anyhow::Result<bool> {
    let chat_id = message.chat.id;
    let chat = load(&state.db, chat_id).await?;
    let Some(user_id) = linked_user(&state.db, chat_id).await? else {
        if text == BTN_ACCOUNT {
            existing_account_help(state, bot, chat_id).await?;
        } else if text == BTN_NEW && chat.step == "phone_conflict" {
            let phone = chat.data["phone"].as_str().unwrap_or_default().to_string();
            let name = chat.data["name"].as_str().unwrap_or_default().to_string();
            let username = message.from.as_ref().and_then(|u| u.username.clone());
            if phone.is_empty() {
                welcome(state, bot, chat_id).await?;
            } else {
                create_account(state, bot, chat_id, &phone, &name, username.as_deref()).await?;
            }
        } else {
            welcome(state, bot, chat_id).await?;
        }
        return Ok(true);
    };

    if text == BTN_ACCOUNT || text == BTN_NEW || text == BTN_PHONE {
        say(
            bot,
            chat_id,
            "This chat is already connected to MATRIX. Send /profile to see your profile.",
            Some(remove_keyboard()),
        )
        .await?;
        return Ok(true);
    }

    match chat.step.as_str() {
        "resume" | "skills" | "skills_confirm" => {
            let skills = parse_skills(text);
            if skills.is_empty() {
                say(
                    bot,
                    chat_id,
                    "Please type your skills separated by commas, for example: <i>React, Node.js, SQL</i>. Or send your resume as a file.",
                    None,
                )
                .await?;
                return Ok(true);
            }
            save_skills(state, user_id, &skills).await?;
            let prefix = format!("✅ Saved {} skill{}.\n\n", skills.len(), if skills.len() == 1 { "" } else { "s" });
            advance(state, bot, chat_id, user_id, "skills", &prefix).await?;
        }
        "location_text" => {
            let city: String = text.trim().chars().take(40).collect();
            let mut options = strings(&chat.data["options"]);
            let mut selected = strings(&chat.data["selected"]);
            if city.chars().count() < 2 || city.chars().any(|c| c.is_ascii_digit()) {
                say(bot, chat_id, "Please type just the city name, for example: <i>Surat</i>.", None).await?;
                return Ok(true);
            }
            if !options.iter().any(|o| o.eq_ignore_ascii_case(&city)) {
                options.push(city.clone());
            }
            let note = if selected.iter().any(|s| s.eq_ignore_ascii_case(&city)) {
                format!("{} is already picked.", escape(&city))
            } else if selected.len() >= MAX_LOCATIONS {
                format!("You already have {MAX_LOCATIONS} places. Tap one to remove it, then tap {}.", escape(&city))
            } else {
                selected.push(city.clone());
                format!("Added {}.", escape(&city))
            };
            send_picker(
                state,
                bot,
                chat_id,
                chat.onboarding,
                &options,
                &selected,
                &format!("📍 {note} Pick more, or tap <b>Done</b>."),
            )
            .await?;
        }
        "experience" => {
            say(bot, chat_id, "Tap your years of experience in the buttons above.", None).await?;
        }
        "locations" => {
            say(
                bot,
                chat_id,
                "Tap the places above, then <b>Done</b>. For a city that isn't listed, tap <b>Type another city</b>.",
                None,
            )
            .await?;
        }
        _ => return Ok(false),
    }
    Ok(true)
}

/* -------------------------------------------------------------- commands */

pub async fn show_profile(state: &AppState, bot: &Bot, chat_id: i64) -> anyhow::Result<()> {
    let Some(user_id) = linked_user(&state.db, chat_id).await? else {
        return welcome(state, bot, chat_id).await;
    };
    let p = profile(&state.db, user_id).await?;
    let name = if p.name.is_empty() { "Your profile".to_string() } else { escape(&p.name) };
    say(
        bot,
        chat_id,
        &format!(
            "👤 <b>{name}</b>\n\n\
             📄 Resume: {}\n🛠 Skills: {}\n🧭 Experience: {}\n📍 Locations: {}\n🔔 Alerts: {} (at {}% match or higher)",
            p.resume.as_deref().map(escape).unwrap_or_else(|| "not uploaded".into()),
            list_preview(&p.skills, 15),
            escape(&experience_label(p.years)),
            list_preview(&p.locations, MAX_LOCATIONS),
            if p.alerts_enabled { "on" } else { "paused (send /start)" },
            p.threshold
        ),
        Some(inline(vec![
            json!([{ "text": "📄 Replace resume", "callback_data": "edit:resume" }]),
            json!([
                { "text": "🧭 Experience", "callback_data": "edit:exp" },
                { "text": "📍 Locations", "callback_data": "edit:loc" },
            ]),
        ])),
    )
    .await
}

pub async fn command_resume(state: &AppState, bot: &Bot, chat_id: i64) -> anyhow::Result<()> {
    match linked_user(&state.db, chat_id).await? {
        Some(_) => prompt_resume(state, bot, chat_id, false).await,
        None => welcome(state, bot, chat_id).await,
    }
}

pub async fn command_locations(state: &AppState, bot: &Bot, chat_id: i64) -> anyhow::Result<()> {
    match linked_user(&state.db, chat_id).await? {
        Some(user_id) => prompt_locations(state, bot, chat_id, user_id, false, "").await,
        None => welcome(state, bot, chat_id).await,
    }
}

pub async fn command_delete(state: &AppState, bot: &Bot, chat_id: i64) -> anyhow::Result<()> {
    let Some(user_id) = linked_user(&state.db, chat_id).await? else {
        return say(bot, chat_id, "This chat isn't connected to a MATRIX account, so there's nothing to delete.", None).await;
    };
    let p = profile(&state.db, user_id).await?;
    if p.telegram_only {
        say(
            bot,
            chat_id,
            "🗑 <b>Delete your MATRIX account?</b>\n\nThis permanently deletes your profile, resume, tracked applications and alerts. It can't be undone.",
            Some(inline(vec![
                json!([{ "text": "Yes, delete everything", "callback_data": "del:yes" }]),
                json!([{ "text": "Cancel", "callback_data": "del:no" }]),
            ])),
        )
        .await
    } else {
        say(
            bot,
            chat_id,
            &format!(
                "Your account was created on the MATRIX website, so here I can only disconnect this chat. \
                 To delete the account itself, use Settings on the website:\n{}",
                escape(&format!("{}/settings", state.config.app_url))
            ),
            Some(inline(vec![
                json!([{ "text": "Disconnect Telegram", "callback_data": "del:yes" }]),
                json!([{ "text": "Cancel", "callback_data": "del:no" }]),
            ])),
        )
        .await
    }
}

/* --------------------------------------------------------------- buttons */

/// Buttons other than Apply / Skip on alerts.
pub async fn on_callback(state: &AppState, bot: &Bot, query: &CallbackQuery) -> anyhow::Result<()> {
    let data = query.data.as_deref().unwrap_or_default();
    let Some(message) = &query.message else {
        let _ = bot.answer_callback(&query.id, None).await;
        return Ok(());
    };
    let chat_id = message.chat.id;
    let Some(user_id) = linked_user(&state.db, chat_id).await? else {
        let _ = bot
            .answer_callback(&query.id, Some("This chat isn't connected to MATRIX any more. Send /start."))
            .await;
        return Ok(());
    };
    let chat = load(&state.db, chat_id).await?;
    let (kind, arg) = data.split_once(':').unwrap_or((data, ""));
    let done_buttons = |label: String| json!([[{ "text": label, "callback_data": "done" }]]);
    let stale = "This menu has expired. Send /profile to make changes.";

    match (kind, arg) {
        ("sk", "ok") => {
            if chat.step != "skills_confirm" {
                let _ = bot.answer_callback(&query.id, Some(stale)).await;
                return Ok(());
            }
            let found = strings(&chat.data["skills"]);
            let mut skills = profile(&state.db, user_id).await?.skills;
            skills.extend(found);
            let mut skills = crate::skills::canonical_list(skills);
            skills.truncate(MAX_SKILLS);
            save_skills(state, user_id, &skills).await?;
            let _ = bot.answer_callback(&query.id, Some("Skills saved")).await;
            let _ = bot.edit_buttons(chat_id, message.message_id, done_buttons("✅ Skills saved".into())).await;
            advance(state, bot, chat_id, user_id, "skills", "").await?;
        }
        ("sk", "edit") => {
            save(&state.db, chat_id, "skills", chat.onboarding, &json!({})).await?;
            let _ = bot.answer_callback(&query.id, None).await;
            say(bot, chat_id, "Type your main skills separated by commas, for example: <i>React, Node.js, SQL</i>", None).await?;
        }
        ("exp", i) => {
            let Some((label, years)) = i.parse::<usize>().ok().and_then(|i| EXPERIENCE.get(i)) else {
                let _ = bot.answer_callback(&query.id, None).await;
                return Ok(());
            };
            if chat.step != "experience" {
                let _ = bot.answer_callback(&query.id, Some(stale)).await;
                return Ok(());
            }
            sqlx::query("UPDATE candidate_profiles SET total_experience_years = $2, updated_at = now() WHERE user_id = $1")
                .bind(user_id)
                .bind(years)
                .execute(&state.db)
                .await?;
            let _ = bot.answer_callback(&query.id, None).await;
            let _ = bot.edit_buttons(chat_id, message.message_id, done_buttons(format!("✅ {label}"))).await;
            advance(state, bot, chat_id, user_id, "experience", "").await?;
        }
        ("loc", action) => {
            if chat.step != "locations" && chat.step != "location_text" {
                let _ = bot.answer_callback(&query.id, Some(stale)).await;
                return Ok(());
            }
            let options = strings(&chat.data["options"]);
            let mut selected = strings(&chat.data["selected"]);
            match action {
                "type" => {
                    save(&state.db, chat_id, "location_text", chat.onboarding, &chat.data).await?;
                    let _ = bot.answer_callback(&query.id, None).await;
                    say(bot, chat_id, "Type the city name, for example: <i>Surat</i>.", None).await?;
                }
                "done" => {
                    if selected.is_empty() {
                        let _ = bot.answer_callback(&query.id, Some("Pick at least one place first.")).await;
                        return Ok(());
                    }
                    sqlx::query(
                        "UPDATE candidate_profiles SET preferred_locations = $2, \
                           current_location = CASE WHEN current_location = '' THEN $3 ELSE current_location END, \
                           updated_at = now() WHERE user_id = $1",
                    )
                    .bind(user_id)
                    .bind(&selected)
                    .bind(&selected[0])
                    .execute(&state.db)
                    .await?;
                    let _ = bot.answer_callback(&query.id, Some("Locations saved")).await;
                    let _ = bot
                        .edit_buttons(chat_id, message.message_id, done_buttons(format!("✅ {}", selected.join(", "))))
                        .await;
                    advance(state, bot, chat_id, user_id, "locations", "").await?;
                }
                i => {
                    let Some(option) = i.parse::<usize>().ok().and_then(|i| options.get(i)) else {
                        let _ = bot.answer_callback(&query.id, None).await;
                        return Ok(());
                    };
                    if let Some(pos) = selected.iter().position(|s| s.eq_ignore_ascii_case(option)) {
                        selected.remove(pos);
                    } else if selected.len() >= MAX_LOCATIONS {
                        let _ = bot
                            .answer_callback(&query.id, Some("You can pick up to 5. Tap one to remove it first."))
                            .await;
                        return Ok(());
                    } else {
                        selected.push(option.clone());
                    }
                    save(
                        &state.db,
                        chat_id,
                        "locations",
                        chat.onboarding,
                        &json!({ "options": options, "selected": selected }),
                    )
                    .await?;
                    let _ = bot.answer_callback(&query.id, None).await;
                    let _ = bot.edit_buttons(chat_id, message.message_id, picker(&options, &selected)).await;
                }
            }
        }
        ("edit", what) => {
            let _ = bot.answer_callback(&query.id, None).await;
            match what {
                "resume" => prompt_resume(state, bot, chat_id, false).await?,
                "exp" => prompt_experience(state, bot, chat_id, false, "").await?,
                "loc" => prompt_locations(state, bot, chat_id, user_id, false, "").await?,
                _ => {}
            }
        }
        ("del", "yes") => {
            let p = profile(&state.db, user_id).await?;
            let _ = bot.answer_callback(&query.id, None).await;
            if p.telegram_only {
                resume::delete_file_for(state, user_id).await?;
                crate::routes::agent::delete_shots_for(state, user_id).await?;
                crate::audit::anonymize(&state.db, user_id).await?;
                sqlx::query("INSERT INTO audit_log (user_id, action) VALUES ($1, 'account_deleted')")
                    .bind(user_id)
                    .execute(&state.db)
                    .await?;
                sqlx::query("DELETE FROM users WHERE id = $1")
                    .bind(user_id)
                    .execute(&state.db)
                    .await?;
                sqlx::query("DELETE FROM telegram_chats WHERE chat_id = $1")
                    .bind(chat_id)
                    .execute(&state.db)
                    .await?;
                let _ = bot.edit_buttons(chat_id, message.message_id, done_buttons("Deleted".into())).await;
                say(
                    bot,
                    chat_id,
                    "Your MATRIX account and all its data have been deleted. Send /start any time to begin again.",
                    Some(remove_keyboard()),
                )
                .await?;
            } else {
                sqlx::query("DELETE FROM telegram_links WHERE user_id = $1")
                    .bind(user_id)
                    .execute(&state.db)
                    .await?;
                sqlx::query("INSERT INTO audit_log (user_id, action) VALUES ($1, 'telegram_unlinked')")
                    .bind(user_id)
                    .execute(&state.db)
                    .await?;
                sqlx::query("DELETE FROM telegram_chats WHERE chat_id = $1")
                    .bind(chat_id)
                    .execute(&state.db)
                    .await?;
                let _ = bot.edit_buttons(chat_id, message.message_id, done_buttons("Disconnected".into())).await;
                say(
                    bot,
                    chat_id,
                    "This chat is no longer connected to MATRIX. You can reconnect from Settings on the website at any time.",
                    None,
                )
                .await?;
            }
        }
        ("del", _) => {
            let _ = bot.answer_callback(&query.id, Some("Cancelled")).await;
            let _ = bot.edit_buttons(chat_id, message.message_id, done_buttons("Cancelled".into())).await;
        }
        _ => {
            let _ = bot.answer_callback(&query.id, None).await;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phones_normalize() {
        assert_eq!(normalize_phone("+91 98765-43210").as_deref(), Some("+919876543210"));
        assert_eq!(normalize_phone("919876543210").as_deref(), Some("+919876543210"));
        assert_eq!(normalize_phone("123"), None);
    }

    #[test]
    fn skills_parse() {
        assert_eq!(
            parse_skills("React, node.js; SQL\n react ,, "),
            vec!["React".to_string(), "Node.js".to_string(), "SQL".to_string()]
        );
        assert!(parse_skills(" , ; ").is_empty());
    }

    #[test]
    fn picker_marks_selected_and_counts() {
        let options = vec!["Vadodara".to_string(), "Pune".to_string(), "Remote".to_string()];
        let k = picker(&options, &["vadodara".to_string()]);
        let rows = k.as_array().unwrap();
        assert_eq!(rows[0][0]["text"], "✅ Vadodara");
        assert_eq!(rows[0][1]["callback_data"], "loc:1");
        assert_eq!(rows[1][0]["callback_data"], "loc:2");
        assert_eq!(rows.last().unwrap()[0]["text"], "Done (1/5)");
    }

    #[test]
    fn experience_labels() {
        assert_eq!(experience_label(2.0), "1–3 years");
        assert_eq!(experience_label(0.0), "not set");
    }
}
