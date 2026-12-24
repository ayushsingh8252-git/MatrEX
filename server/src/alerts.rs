//! Operations alerts: tells the operator when MATRIX needs them.
//!
//! Every `ALERT_INTERVAL_SECS` the API checks what a candidate would feel
//! before anyone reports it: the database answering, the cloud browser polling
//! for work, runs waiting for the browser, submissions whose outcome nobody
//! knows, browser tasks failing after every retry, AI provider errors and job
//! discovery. A problem is sent once when it starts, again every
//! `ALERT_REPEAT_SECS` while it lasts (system problems only), and once more
//! when it is resolved. Problems are kept in `ops_alerts` so a restart neither
//! repeats nor forgets them; a database outage is tracked in memory.
//!
//! Channels: a webhook (`ALERT_WEBHOOK_URL`; the JSON carries `text` for
//! Slack-style hooks and `content` for Discord-style ones) and/or a Telegram
//! chat through the bot. Every alert is also logged. Messages name runs and
//! counts, never a candidate's personal data.
//!
//! The API can't report its own death: `deploy/healthcheck.sh`, run by cron
//! on the host, covers the API being down, disk space and backup age.

use std::{
    collections::{HashMap, VecDeque},
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

use chrono::Utc;
use serde_json::{json, Value};

use crate::AppState;

/// One problem a check found.
#[derive(Debug, Clone, PartialEq)]
pub struct Finding {
    /// Stable name: the check, plus an id for per-item problems.
    pub key: String,
    /// "critical" (candidates are affected now) or "warning".
    pub severity: &'static str,
    pub message: String,
    /// Sent again while it lasts (system problems), or only once (per item).
    pub repeat: bool,
}

impl Finding {
    fn new(key: impl Into<String>, severity: &'static str, message: impl Into<String>, repeat: bool) -> Self {
        Self { key: key.into(), severity, message: message.into(), repeat }
    }
}

/* ----------------------------------------------------- AI call outcomes */

/// Outcomes of recent AI provider calls (text and vision), newest last.
static AI_CALLS: LazyLock<Mutex<VecDeque<(Instant, bool)>>> = LazyLock::new(Default::default);
const AI_WINDOW: Duration = Duration::from_secs(15 * 60);

/// Records one AI provider call (`ok` = an answer came back).
pub fn record_ai(ok: bool) {
    let mut calls = AI_CALLS.lock().unwrap_or_else(|e| e.into_inner());
    calls.push_back((Instant::now(), ok));
    while calls.len() > 1000 || calls.front().is_some_and(|(t, _)| t.elapsed() > AI_WINDOW) {
        calls.pop_front();
    }
}

/* ------------------------------------------------- sign-in anomalies */

/// Recent failed sign-ins (wrong password) and wrong admin tokens, newest
/// last. Counts only: no email or address is kept here.
static AUTH_FAILURES: LazyLock<Mutex<VecDeque<(Instant, AuthFailure)>>> = LazyLock::new(Default::default);

#[derive(Clone, Copy, PartialEq)]
pub enum AuthFailure {
    Password,
    AdminToken,
}

pub fn record_auth_failure(kind: AuthFailure) {
    let mut seen = AUTH_FAILURES.lock().unwrap_or_else(|e| e.into_inner());
    seen.push_back((Instant::now(), kind));
    while seen.len() > 5000 || seen.front().is_some_and(|(t, _)| t.elapsed() > AI_WINDOW) {
        seen.pop_front();
    }
}

/// (failed sign-ins, wrong admin tokens) in the last 15 minutes.
fn auth_recent() -> (usize, usize) {
    let seen = AUTH_FAILURES.lock().unwrap_or_else(|e| e.into_inner());
    let recent = seen.iter().filter(|(t, _)| t.elapsed() <= AI_WINDOW);
    let (mut password, mut admin) = (0, 0);
    for (_, kind) in recent {
        match kind {
            AuthFailure::Password => password += 1,
            AuthFailure::AdminToken => admin += 1,
        }
    }
    (password, admin)
}

/// More failed sign-ins than a handful of students mistyping, or someone
/// guessing the admin token. The per-account and per-address limits slow a
/// guesser down; this tells the operator it is happening.
fn auth_finding(password: usize, admin: usize) -> Option<Finding> {
    let mut what = Vec::new();
    if password >= 20 {
        what.push(format!("{password} failed sign-ins"));
    }
    if admin >= 5 {
        what.push(format!("{admin} wrong admin tokens"));
    }
    (!what.is_empty()).then(|| {
        Finding::new(
            "auth_anomaly",
            "warning",
            format!("{} in the last 15 minutes: someone may be guessing passwords or the admin token. The API slows them down by account and address; check the web server's log for the addresses.", what.join(" and ")),
            true,
        )
    })
}

/// (calls, failures) in the last 15 minutes.
fn ai_recent() -> (usize, usize) {
    let calls = AI_CALLS.lock().unwrap_or_else(|e| e.into_inner());
    let recent: Vec<bool> = calls.iter().filter(|(t, _)| t.elapsed() <= AI_WINDOW).map(|(_, ok)| *ok).collect();
    (recent.len(), recent.iter().filter(|ok| !**ok).count())
}

/// The AI check: at least four calls, and half or more failed.
fn ai_finding(calls: usize, failures: usize) -> Option<Finding> {
    (calls >= 4 && failures * 2 >= calls).then(|| {
        Finding::new(
            "ai_failing",
            "warning",
            format!("AI provider errors: {failures} of the last {calls} AI calls (15 minutes) failed. Drafts fall back to templates and screenshots aren't read. Check the provider's status and quota (GROQ / GEMINI keys)."),
            true,
        )
    })
}

/// The AI quota check: the text provider said its quota is used up, so AI
/// help is paused (`llm::QuotaPaused`) until the time it gave.
fn quota_finding(vendor: &str, paused_until: Option<i64>) -> Option<Finding> {
    let until = paused_until?;
    let at = chrono::DateTime::from_timestamp(until, 0).map(|t| t.format("%Y-%m-%d %H:%M UTC").to_string()).unwrap_or_default();
    Some(Finding::new(
        "ai_quota",
        "warning",
        format!("{vendor}'s AI quota is used up (HTTP 429): AI help is paused until {at}. Students get templates and rules meanwhile and are told when AI help is back. A paid tier, or a second provider, removes this."),
        true,
    ))
}

/// MATRIX's own daily AI allowance (AI_DAILY_REQUESTS / AI_DAILY_TOKENS) is
/// spent: AI help is off for everyone until midnight UTC.
fn budget_finding(spent_until: Option<i64>) -> Option<Finding> {
    let until = spent_until?;
    let at = chrono::DateTime::from_timestamp(until, 0).map(|t| t.format("%Y-%m-%d %H:%M UTC").to_string()).unwrap_or_default();
    Some(Finding::new(
        "ai_budget",
        "warning",
        format!("MATRIX's daily AI allowance (AI_DAILY_REQUESTS / AI_DAILY_TOKENS) is spent: AI help is off until {at}. Raise the allowance if students need more."),
        true,
    ))
}

/// An emergency stop in force is reported while it lasts, so it isn't forgotten.
fn stop_findings(automation: bool, ai: bool) -> Vec<Finding> {
    let mut found = Vec::new();
    if automation {
        found.push(Finding::new(
            "stopped_automation",
            "warning",
            "Applying is STOPPED by the operator: no run starts, nothing is submitted or sent. POST /api/admin/switches/automation/resume to restart it.",
            true,
        ));
    }
    if ai {
        found.push(Finding::new(
            "stopped_ai",
            "warning",
            "AI is STOPPED by the operator: no request reaches an AI provider. POST /api/admin/switches/ai/resume to restart it.",
            true,
        ));
    }
    found
}

/* --------------------------------------------------------------- checks */

/// When this process started (unix seconds), so a worker that never polled
/// isn't called offline in the first minutes after a deploy.
static STARTED: LazyLock<i64> = LazyLock::new(|| Utc::now().timestamp());

/// "45 seconds", "12 minutes", "3 hours".
fn span(secs: i64) -> String {
    let (n, unit) = match secs.max(0) {
        s if s < 120 => (s, "second"),
        s if s < 7200 => (s / 60, "minute"),
        s => (s / 3600, "hour"),
    };
    format!("{n} {unit}{}", if n == 1 { "" } else { "s" })
}

/// The cloud browser check, from when it last polled (0 = never).
fn worker_finding(configured: bool, last_seen: i64, now: i64, offline_after: i64) -> Option<Finding> {
    if !configured {
        return None;
    }
    let since = last_seen.max(*STARTED);
    let quiet = now - since;
    (quiet > offline_after).then(|| {
        Finding::new(
            "worker_offline",
            "critical",
            format!(
                "The cloud browser hasn't asked for work for {}{}. Browser applications wait until it is back. On the server: `docker compose ps worker` and `docker compose logs --tail 100 worker`.",
                span(quiet),
                if last_seen == 0 { " (not since the API started)" } else { "" }
            ),
            true,
        )
    })
}

/// Everything the checks see as wrong right now.
pub async fn check(state: &AppState) -> Vec<Finding> {
    let a = &state.config.alerts;
    let mut found = Vec::new();
    if let Err(e) = sqlx::query("SELECT 1").execute(&state.db).await {
        tracing::error!("alerts: database check failed: {e}");
        found.push(Finding::new(
            "database",
            "critical",
            "The database isn't answering: sign-in and every page that needs data fail. On the server: `docker compose ps db` and `docker compose logs --tail 100 db`.",
            true,
        ));
        return found; // the other checks need it
    }
    let now = Utc::now().timestamp();
    found.extend(worker_finding(
        state.config.worker_token.is_some(),
        state.worker_seen.load(std::sync::atomic::Ordering::Relaxed),
        now,
        a.worker_offline_secs,
    ));
    match db_findings(state).await {
        Ok(f) => found.extend(f),
        Err(e) => tracing::error!("alerts: checks failed: {e}"),
    }
    let (calls, failures) = ai_recent();
    found.extend(ai_finding(calls, failures));
    let (password, admin) = auth_recent();
    found.extend(auth_finding(password, admin));
    if let Some(llm) = &state.llm {
        found.extend(quota_finding(llm.vendor(), llm.paused_until()));
        found.extend(budget_finding(llm.budget().and_then(|b| b.spent_until(now))));
    }
    let automation = state.switches.is_off("automation");
    found.extend(stop_findings(automation, state.switches.is_off("ai")));
    if automation {
        // Runs queued before the stop wait on purpose: not a stuck worker.
        found.retain(|f| f.key != "queue_stuck");
    }
    found
}

async fn db_findings(state: &AppState) -> sqlx::Result<Vec<Finding>> {
    let a = &state.config.alerts;
    let db = &state.db;
    let mut found = Vec::new();

    // Runs waiting for the cloud browser that nobody picked up.
    let (waiting, oldest): (i64, Option<f64>) = sqlx::query_as(
        "SELECT count(*), max(extract(epoch FROM now() - updated_at))::float8 FROM agent_runs \
         WHERE status = 'browser' AND browser_task IN ('fill', 'submit') AND browser_claimed_at IS NULL \
           AND updated_at < now() - make_interval(secs => $1)",
    )
    .bind(a.queue_stuck_secs as f64)
    .fetch_one(db)
    .await?;
    if waiting > 0 {
        found.push(Finding::new(
            "queue_stuck",
            "critical",
            format!(
                "{waiting} application run(s) have waited for the cloud browser for over {} (the oldest {}). Is the worker running and polling?",
                span(a.queue_stuck_secs),
                span(oldest.unwrap_or_default() as i64)
            ),
            true,
        ));
    }

    // Submit was pressed and nobody knows whether the employer got it:
    // never retried; the candidate is asked to check their inbox.
    let unknown: Vec<(uuid::Uuid, uuid::Uuid)> = sqlx::query_as(
        "SELECT id, run_id FROM submissions WHERE outcome = 'unknown' AND updated_at > now() - interval '7 days' ORDER BY updated_at LIMIT 20",
    )
    .fetch_all(db)
    .await?;
    for (id, run) in unknown {
        found.push(Finding::new(
            format!("submission_unknown:{id}"),
            "critical",
            format!(
                "A submission's outcome is unknown (run {run}): the browser lost the page after pressing Submit. MATRIX will not resubmit it. The candidate was asked to check their inbox; follow up with them if they don't answer."
            ),
            false,
        ));
    }

    // Browser tasks that failed after every attempt.
    let failed: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM agent_runs WHERE stop_code = 'browser_failed' AND updated_at > now() - interval '1 hour'",
    )
    .fetch_one(db)
    .await?;
    if failed >= 3 {
        found.push(Finding::new(
            "browser_failing",
            "warning",
            format!("{failed} cloud-browser tasks failed after every retry in the last hour (handed back to the candidates; nothing was submitted). Check the worker's logs and memory."),
            true,
        ));
    }

    // Job discovery: the last crawl read nothing at all.
    if state.config.crawl_enabled {
        let last: Option<(i32, i32)> = sqlx::query_as(
            "SELECT sources_ok, sources_failed FROM crawl_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1",
        )
        .fetch_optional(db)
        .await?;
        if let Some((0, failed)) = last.filter(|(_, f)| *f > 0) {
            found.push(Finding::new(
                "crawl_failing",
                "warning",
                format!("The last job-discovery run read no source ({failed} failed): new jobs aren't coming in. Check the API's network and `docker compose logs api | grep crawl`."),
                true,
            ));
        }
    }
    Ok(found)
}

/* ------------------------------------------------------------- delivery */

/// What one channel did with a message.
#[derive(Debug, serde::Serialize)]
pub struct Delivery {
    pub channel: &'static str,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The channels configured, by name.
pub fn channels(state: &AppState) -> Vec<&'static str> {
    let a = &state.config.alerts;
    let mut c = Vec::new();
    if a.webhook_url.is_some() {
        c.push("webhook");
    }
    if a.telegram_chat.is_some() && state.telegram.is_some() {
        c.push("telegram");
    }
    c
}

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .connect_timeout(Duration::from_secs(5))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .expect("alert HTTP client")
});

/// Sends `text` to every configured channel and logs it.
pub async fn send(state: &AppState, severity: &str, text: &str) -> Vec<Delivery> {
    let where_ = state.config.app_url.trim_start_matches("https://").trim_start_matches("http://");
    let text = format!("[MATRIX {where_}] {}: {text}", severity.to_uppercase());
    tracing::warn!(target: "matrix_api::alerts", "{text}");
    let mut out = Vec::new();
    let a = &state.config.alerts;
    if let Some(url) = &a.webhook_url {
        let r = HTTP.post(url.expose()).json(&json!({ "text": text, "content": text })).send().await;
        out.push(match r {
            Ok(r) if r.status().is_success() => Delivery { channel: "webhook", ok: true, error: None },
            Ok(r) => Delivery { channel: "webhook", ok: false, error: Some(format!("HTTP {}", r.status().as_u16())) },
            Err(e) => Delivery { channel: "webhook", ok: false, error: Some(e.without_url().to_string()) },
        });
    }
    if let (Some(chat), Some(bot)) = (a.telegram_chat, &state.telegram) {
        let html = text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
        out.push(match bot.send_message(chat, &html, None).await {
            Ok(_) => Delivery { channel: "telegram", ok: true, error: None },
            Err(e) => Delivery { channel: "telegram", ok: false, error: Some(e.to_string().chars().take(200).collect()) },
        });
    }
    for d in out.iter().filter(|d| !d.ok) {
        tracing::error!("alert not delivered by {}: {}", d.channel, d.error.as_deref().unwrap_or(""));
    }
    out
}

/* ---------------------------------------------------------------- state */

/// What to send for this round's findings, given what is already open.
/// `db` holds, per open key, when it was last sent (None = never).
pub fn plan(findings: &[Finding], open: &HashMap<String, Option<i64>>, now: i64, repeat_secs: i64) -> (Vec<Finding>, Vec<String>) {
    let due = findings
        .iter()
        .filter(|f| match open.get(&f.key) {
            None | Some(None) => true,
            Some(Some(sent)) => f.repeat && now - sent >= repeat_secs,
        })
        .cloned()
        .collect();
    let resolved = open.keys().filter(|k| !findings.iter().any(|f| &f.key == *k)).cloned().collect();
    (due, resolved)
}

/// One round: check, record, send what's due, close what's resolved.
pub async fn round(state: &AppState, memory: &mut HashMap<String, (Finding, Option<i64>)>) {
    let findings = check(state).await;
    let now = Utc::now().timestamp();
    let repeat = state.config.alerts.repeat_secs;
    let db_down = findings.iter().any(|f| f.key == "database");

    // A database outage lives in memory: it can't be written down.
    let mem_open: HashMap<String, Option<i64>> = memory.iter().map(|(k, (_, s))| (k.clone(), *s)).collect();
    let mem_findings: Vec<Finding> = findings.iter().filter(|f| f.key == "database").cloned().collect();
    let (due, resolved) = plan(&mem_findings, &mem_open, now, repeat);
    for f in due {
        send(state, f.severity, &f.message).await;
        memory.insert(f.key.clone(), (f, Some(now)));
    }
    for k in resolved {
        if memory.remove(&k).is_some() {
            send(state, "resolved", "The database is answering again.").await;
        }
    }
    if db_down {
        return;
    }

    if let Err(e) = persist_round(state, &findings, now, repeat).await {
        tracing::error!("alerts: couldn't record alerts: {e}");
    }
}

async fn persist_round(state: &AppState, findings: &[Finding], now: i64, repeat: i64) -> sqlx::Result<()> {
    let db = &state.db;
    let open: Vec<(String, Option<chrono::DateTime<Utc>>)> =
        sqlx::query_as("SELECT key, last_sent_at FROM ops_alerts WHERE resolved_at IS NULL").fetch_all(db).await?;
    let open: HashMap<String, Option<i64>> = open.into_iter().map(|(k, t)| (k, t.map(|t| t.timestamp()))).collect();
    let (due, resolved) = plan(findings, &open, now, repeat);
    for f in findings {
        // A problem that comes back after it was resolved starts over (SET
        // reads the row as it was, so the CASEs see the old resolved_at).
        sqlx::query(
            "INSERT INTO ops_alerts (key, severity, message) VALUES ($1, $2, $3) \
             ON CONFLICT (key) DO UPDATE SET severity = EXCLUDED.severity, message = EXCLUDED.message, last_seen_at = now(), \
               first_at = CASE WHEN ops_alerts.resolved_at IS NULL THEN ops_alerts.first_at ELSE now() END, \
               last_sent_at = CASE WHEN ops_alerts.resolved_at IS NULL THEN ops_alerts.last_sent_at END, \
               sends = CASE WHEN ops_alerts.resolved_at IS NULL THEN ops_alerts.sends ELSE 0 END, \
               resolved_at = NULL",
        )
        .bind(&f.key)
        .bind(f.severity)
        .bind(&f.message)
        .execute(db)
        .await?;
    }
    for f in due {
        send(state, f.severity, &f.message).await;
        sqlx::query("UPDATE ops_alerts SET last_sent_at = now(), sends = sends + 1 WHERE key = $1").bind(&f.key).execute(db).await?;
    }
    for key in resolved {
        let closed: Option<(String, i32)> = sqlx::query_as(
            "UPDATE ops_alerts SET resolved_at = now() WHERE key = $1 AND resolved_at IS NULL RETURNING message, sends",
        )
        .bind(&key)
        .fetch_optional(db)
        .await?;
        // only what the operator was told about gets a "resolved"
        if let Some((message, _)) = closed.filter(|(_, sends)| *sends > 0) {
            send(state, "resolved", &format!("No longer seen: {message}")).await;
        }
    }
    sqlx::query("DELETE FROM ops_alerts WHERE resolved_at < now() - interval '30 days'").execute(db).await?;
    Ok(())
}

/// Starts the checks, unless no channel is configured (then they still run
/// and log, so the admin page shows them).
pub fn spawn(state: AppState) {
    LazyLock::force(&STARTED);
    let names = channels(&state);
    if names.is_empty() {
        tracing::warn!("operations alerts: no channel configured (ALERT_WEBHOOK_URL or ALERT_TELEGRAM_CHAT_ID); problems are only logged");
    } else {
        tracing::info!("operations alerts on ({})", names.join(", "));
    }
    tokio::spawn(async move {
        let mut memory = HashMap::new();
        // the first round after start-up waits one interval: the worker needs time to poll
        loop {
            tokio::time::sleep(Duration::from_secs(state.config.alerts.interval_secs)).await;
            round(&state, &mut memory).await;
        }
    });
}

/// For the admin API: what is open and what was seen lately.
pub async fn overview(state: &AppState) -> sqlx::Result<Value> {
    let rows: Vec<(String, String, String, chrono::DateTime<Utc>, chrono::DateTime<Utc>, Option<chrono::DateTime<Utc>>, i32, Option<chrono::DateTime<Utc>>)> = sqlx::query_as(
        "SELECT key, severity, message, first_at, last_seen_at, last_sent_at, sends, resolved_at FROM ops_alerts \
         ORDER BY resolved_at IS NULL DESC, last_seen_at DESC LIMIT 50",
    )
    .fetch_all(&state.db)
    .await?;
    let list: Vec<Value> = rows
        .into_iter()
        .map(|(key, severity, message, first, seen, sent, sends, resolved)| {
            json!({ "key": key, "severity": severity, "message": message, "firstAt": first, "lastSeenAt": seen, "lastSentAt": sent, "sends": sends, "resolvedAt": resolved })
        })
        .collect();
    let (calls, failures) = ai_recent();
    Ok(json!({
        "channels": channels(state),
        "intervalSecs": state.config.alerts.interval_secs,
        "aiLast15Minutes": { "calls": calls, "failures": failures },
        "alerts": list,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spans_read_naturally() {
        assert_eq!(span(1), "1 second");
        assert_eq!(span(45), "45 seconds");
        assert_eq!(span(600), "10 minutes");
        assert_eq!(span(3 * 3600 + 5), "3 hours");
    }

    fn f(key: &str, repeat: bool) -> Finding {
        Finding::new(key, "critical", "x", repeat)
    }

    #[test]
    fn a_new_problem_is_sent_once_then_repeated_only_if_it_lasts() {
        let open = HashMap::new();
        let (due, resolved) = plan(&[f("worker_offline", true)], &open, 1000, 3600);
        assert_eq!(due.len(), 1, "new: sent");
        assert!(resolved.is_empty());
        let open: HashMap<String, Option<i64>> = [("worker_offline".to_string(), Some(1000))].into();
        assert!(plan(&[f("worker_offline", true)], &open, 2000, 3600).0.is_empty(), "sent an hour ago: not again yet");
        assert_eq!(plan(&[f("worker_offline", true)], &open, 4700, 3600).0.len(), 1, "still there after the repeat time: again");
        let open: HashMap<String, Option<i64>> = [("submission_unknown:1".to_string(), Some(1000))].into();
        assert!(plan(&[f("submission_unknown:1", false)], &open, 99_999, 3600).0.is_empty(), "per-item problems are sent once");
    }

    #[test]
    fn a_problem_no_longer_seen_is_resolved() {
        let open: HashMap<String, Option<i64>> = [("queue_stuck".to_string(), Some(1)), ("worker_offline".to_string(), Some(1))].into();
        let (due, mut resolved) = plan(&[f("worker_offline", true)], &open, 2, 3600);
        resolved.sort();
        assert!(due.is_empty());
        assert_eq!(resolved, vec!["queue_stuck".to_string()]);
    }

    #[test]
    fn the_worker_is_offline_only_after_the_threshold_and_only_when_configured() {
        let started = *STARTED;
        assert!(worker_finding(false, 0, started + 99_999, 600).is_none(), "no worker configured");
        assert!(worker_finding(true, 0, started + 60, 600).is_none(), "just started: give it time");
        let never = worker_finding(true, 0, started + 700, 600).expect("never polled since start");
        assert!(never.message.contains("not since the API started"), "{}", never.message);
        assert!(worker_finding(true, started + 650, started + 700, 600).is_none(), "polled 50 s ago");
        assert!(worker_finding(true, started + 10, started + 1000, 600).is_some(), "quiet for 990 s");
    }

    #[test]
    fn ai_alerts_need_enough_calls_and_half_failing() {
        assert!(ai_finding(3, 3).is_none(), "too few calls to judge");
        assert!(ai_finding(10, 4).is_none(), "most calls work");
        assert!(ai_finding(10, 5).is_some());
        assert!(ai_finding(4, 4).is_some());
    }

    #[test]
    fn many_failed_sign_ins_or_admin_tokens_are_an_anomaly() {
        assert!(auth_finding(19, 4).is_none(), "a few students mistyping");
        let f = auth_finding(20, 0).unwrap();
        assert_eq!((f.key.as_str(), f.severity), ("auth_anomaly", "warning"));
        assert!(f.message.starts_with("20 failed sign-ins in the last 15 minutes"), "{}", f.message);
        assert!(auth_finding(0, 5).unwrap().message.starts_with("5 wrong admin tokens"));
        assert!(auth_finding(25, 6).unwrap().message.contains("25 failed sign-ins and 6 wrong admin tokens"));
    }

    #[test]
    fn a_spent_allowance_and_emergency_stops_are_reported_while_they_last() {
        assert!(budget_finding(None).is_none());
        let f = budget_finding(Some(1_798_070_400)).unwrap();
        assert_eq!((f.key.as_str(), f.severity, f.repeat), ("ai_budget", "warning", true));
        assert!(f.message.contains("until 2026-12-24 00:00 UTC"), "{}", f.message);
        assert!(stop_findings(false, false).is_empty());
        let keys: Vec<String> = stop_findings(true, true).into_iter().map(|f| f.key).collect();
        assert_eq!(keys, ["stopped_automation", "stopped_ai"]);
    }

    #[test]
    fn a_used_up_ai_quota_is_an_alert_until_it_resets() {
        assert!(quota_finding("Groq", None).is_none());
        // 2026-12-23 14:24:00 UTC
        let f = quota_finding("Groq", Some(1_798_035_840)).unwrap();
        assert_eq!((f.key.as_str(), f.severity, f.repeat), ("ai_quota", "warning", true));
        assert!(f.message.starts_with("Groq's AI quota is used up (HTTP 429): AI help is paused until 2026-12-23 14:24 UTC."), "{}", f.message);
    }
}
