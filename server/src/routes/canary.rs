//! Nightly form canary (Phase 4): catches a company's apply form changing
//! before candidates run into it.
//!
//! Every `CANARY_HOURS` (default 24) the cloud browser asks for a list of
//! targets: one open live job per applicant-tracking system, and one per
//! company site. It opens each apply form and runs the filler dry, with a
//! made-up profile: it works out what it would fill but types, ticks,
//! attaches and submits nothing. Each result is stored in `form_canaries`
//! and compared with the last one for that target. A form that stopped
//! opening, or lost fields it used to fill, is flagged: in the logs, in
//! `GET /api/admin/metrics` (`canary`), and on Telegram when
//! `CANARY_ALERT_CHAT_ID` is set.

use std::collections::HashMap;

use axum::{extract::State, Json};
use serde::Deserialize;
use serde_json::{json, Value};

use super::worker::Worker;
use crate::{error::ApiResult, AppState};

/// At most this many forms a night, so the canary never holds the browser
/// away from candidates for long.
const MAX_TARGETS: usize = 12;

/// The made-up profile the dry run matches against. Nothing is typed.
const PROFILE: &[(&str, &str, &str)] = &[
    ("full_name", "Full name", "Matrix Canary"),
    ("email", "Email", "canary@example.invalid"),
    ("phone", "Phone", "9000000000"),
    ("location", "Current location", "Ahmedabad"),
    ("experience", "Total experience", "3 years"),
    ("role_title", "Current role", "Software Engineer"),
    ("current_company", "Current company", "Example Ltd"),
    ("expected_ctc", "Expected CTC", "10 LPA"),
    ("notice_period", "Notice period", "30 days"),
    ("current_ctc_lpa", "Current CTC (LPA)", "8"),
    ("work_authorization", "Work authorization", "Yes"),
    ("willing_to_relocate", "Willing to relocate", "Yes"),
    ("linkedin_url", "LinkedIn", "https://www.linkedin.com/in/example"),
    ("github_url", "GitHub", "https://github.com/example"),
    ("portfolio_url", "Portfolio", "https://example.com"),
];

/// What the canary checks: the ATS name, or the host for a company's own site.
fn target_of(url: &str, source_kind: Option<&str>) -> (String, &'static str) {
    let ats = crate::ats::detect(url, source_kind);
    if ats.name != "Company site" {
        return (ats.name.to_string(), ats.name);
    }
    let host = url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_ascii_lowercase()))
        .unwrap_or_default();
    (host, ats.name)
}

/// The worker asks whether a canary run is due, and gets its targets.
pub async fn targets(State(state): State<AppState>, _w: Worker) -> ApiResult<Json<Value>> {
    let hours = state.config.canary_hours;
    if hours == 0 {
        return Ok(Json(json!({ "due": false })));
    }
    let due: bool = sqlx::query_scalar(&format!(
        "SELECT COALESCE(max(checked_at) < now() - interval '{hours} hours', true) FROM form_canaries"
    ))
    .fetch_one(&state.db)
    .await?;
    if !due {
        return Ok(Json(json!({ "due": false })));
    }

    // The job each target was last checked on comes first, so nights compare
    // the same form; otherwise the most recently seen open job.
    let last: Vec<(String, Option<String>)> =
        sqlx::query_as("SELECT DISTINCT ON (target) target, job_id FROM form_canaries ORDER BY target, checked_at DESC")
            .fetch_all(&state.db)
            .await?;
    let last: HashMap<String, String> = last.into_iter().filter_map(|(t, j)| j.map(|j| (t, j))).collect();
    let jobs: Vec<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT id, source_url, source_kind FROM jobs WHERE status = 'open' AND verification = 'live' \
         ORDER BY last_checked_at DESC, id",
    )
    .fetch_all(&state.db)
    .await?;

    let mut picked: Vec<(String, &'static str, String, String)> = Vec::new();
    for (id, url, kind) in &jobs {
        let (target, ats) = target_of(url, kind.as_deref());
        if target.is_empty() {
            continue;
        }
        match picked.iter_mut().find(|p| p.0 == target) {
            Some(p) if last.get(&target) == Some(id) => (p.2, p.3) = (id.clone(), url.clone()),
            Some(_) => {}
            None => picked.push((target, ats, id.clone(), url.clone())),
        }
    }
    // Named ATSs first: one check covers every company on them.
    picked.sort_by_key(|p| (p.1 == "Company site", p.0.clone()));
    picked.truncate(MAX_TARGETS);

    let fields: Vec<Value> = PROFILE.iter().map(|(key, label, value)| json!({ "key": key, "label": label, "value": value })).collect();
    let targets: Vec<Value> =
        picked.into_iter().map(|(target, ats, job_id, url)| json!({ "target": target, "ats": ats, "jobId": job_id, "url": url })).collect();
    Ok(Json(json!({ "due": !targets.is_empty(), "targets": targets, "fields": fields })))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub target: String,
    pub ats: String,
    pub job_id: Option<String>,
    pub url: String,
    pub opened: bool,
    #[serde(default)]
    pub fields: i32,
    #[serde(default)]
    pub filled: i32,
    #[serde(default)]
    pub required_left: Vec<String>,
    #[serde(default)]
    pub captcha: bool,
    pub problem: Option<String>,
}

#[derive(Deserialize)]
pub struct Report {
    results: Vec<Check>,
}

/// Why `now` is worse than `prev` for the same target, if it is. Field
/// counts are compared only on the same job: two companies on one ATS ask
/// different questions.
pub fn regression(prev: Option<&Check>, now: &Check) -> Option<String> {
    let prev = prev?;
    let t = &now.target;
    if prev.opened && !now.opened {
        let why = now.problem.as_deref().unwrap_or("no reason given");
        return Some(format!("{t}: the application form no longer opens ({why})"));
    }
    if !(prev.opened && now.opened) || prev.job_id != now.job_id {
        return None;
    }
    if prev.fields >= 4 && now.fields * 2 < prev.fields {
        return Some(format!("{t}: the form shows {} fields, down from {}", now.fields, prev.fields));
    }
    if prev.filled - now.filled >= 2 {
        return Some(format!("{t}: the filler finds {} fields to fill, down from {}", now.filled, prev.filled));
    }
    let new: Vec<&str> = now.required_left.iter().filter(|l| !prev.required_left.contains(l)).map(String::as_str).collect();
    if !new.is_empty() {
        return Some(format!("{t}: new required fields the filler can't answer: {}", new.join(", ")));
    }
    if !prev.captcha && now.captcha {
        return Some(format!("{t}: the form now has an \u{201c}I'm not a robot\u{201d} check"));
    }
    None
}

type Row = (String, Option<String>, String, bool, i32, i32, Vec<String>, bool, Option<String>);

/// The worker reports a canary run.
pub async fn report(State(state): State<AppState>, _w: Worker, Json(body): Json<Report>) -> ApiResult<Json<Value>> {
    let db = &state.db;
    let mut alerts = Vec::new();
    for mut c in body.results.into_iter().take(MAX_TARGETS * 2) {
        c.target.truncate(200);
        c.problem = c.problem.map(|p| p.chars().take(300).collect());
        c.required_left = c.required_left.into_iter().take(30).map(|l| l.chars().take(200).collect()).collect();
        let prev: Option<Row> = sqlx::query_as(
            "SELECT ats, job_id, url, opened, fields, filled, required_left, captcha, problem FROM form_canaries \
             WHERE target = $1 ORDER BY checked_at DESC LIMIT 1",
        )
        .bind(&c.target)
        .fetch_optional(db)
        .await?;
        let prev = prev.map(|(ats, job_id, url, opened, fields, filled, required_left, captcha, problem)| Check {
            target: c.target.clone(),
            ats,
            job_id,
            url,
            opened,
            fields,
            filled,
            required_left,
            captcha,
            problem,
        });
        let alert = regression(prev.as_ref(), &c);
        // a job deleted since the worker was told about it
        let job_id: Option<String> = match &c.job_id {
            Some(id) => sqlx::query_scalar("SELECT id FROM jobs WHERE id = $1").bind(id).fetch_optional(db).await?,
            None => None,
        };
        sqlx::query(
            "INSERT INTO form_canaries (target, ats, job_id, url, opened, fields, filled, required_left, captcha, problem, alert) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
        )
        .bind(&c.target)
        .bind(&c.ats)
        .bind(job_id)
        .bind(&c.url)
        .bind(c.opened)
        .bind(c.fields.max(0))
        .bind(c.filled.max(0))
        .bind(&c.required_left)
        .bind(c.captcha)
        .bind(&c.problem)
        .bind(&alert)
        .execute(db)
        .await?;
        if let Some(a) = alert {
            tracing::warn!("form canary: {a} ({})", c.url);
            alerts.push((a, c.url));
        }
    }
    if let (false, Some(bot), Some(chat)) = (alerts.is_empty(), &state.telegram, state.config.canary_alert_chat) {
        use crate::telegram::api::escape;
        let lines: Vec<String> = alerts.iter().map(|(a, url)| format!("• {}\n{}", escape(a), escape(url))).collect();
        let text = format!("<b>Apply forms changed</b> (nightly check)\n\n{}", lines.join("\n\n"));
        if let Err(e) = bot.send_message(chat, &text, None).await {
            tracing::warn!("canary alert not sent: {e}");
        }
    }
    let alerts: Vec<String> = alerts.into_iter().map(|(a, _)| a).collect();
    Ok(Json(json!({ "stored": true, "alerts": alerts })))
}

/// Latest check per target, for the admin metrics.
pub async fn latest(state: &AppState) -> ApiResult<Value> {
    type Latest = (String, String, String, chrono::DateTime<chrono::Utc>, bool, i32, i32, Vec<String>, bool, Option<String>, Option<String>);
    let rows: Vec<Latest> = sqlx::query_as(
        "SELECT DISTINCT ON (target) target, ats, url, checked_at, opened, fields, filled, required_left, captcha, problem, alert \
         FROM form_canaries ORDER BY target, checked_at DESC",
    )
    .fetch_all(&state.db)
    .await?;
    let broken = rows.iter().filter(|r| !r.4 || r.10.is_some()).count();
    let checks: Vec<Value> = rows
        .into_iter()
        .map(|(target, ats, url, at, opened, fields, filled, required_left, captcha, problem, alert)| {
            json!({ "target": target, "ats": ats, "url": url, "checkedAt": at, "opened": opened, "fields": fields,
                    "filled": filled, "requiredLeft": required_left, "captcha": captcha, "problem": problem, "alert": alert })
        })
        .collect();
    Ok(json!({ "everyHours": state.config.canary_hours, "targets": checks.len(), "needsAttention": broken, "checks": checks }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(opened: bool, fields: i32, filled: i32, required: &[&str]) -> Check {
        Check {
            target: "Keka".into(),
            ats: "Keka".into(),
            job_id: Some("j1".into()),
            url: "https://x.keka.com/careers/apply/1".into(),
            opened,
            fields,
            filled,
            required_left: required.iter().map(|s| s.to_string()).collect(),
            captcha: false,
            problem: (!opened).then(|| "I couldn't find the application form on the page.".into()),
        }
    }

    #[test]
    fn flags_only_what_got_worse() {
        let ok = check(true, 10, 7, &[]);
        assert_eq!(regression(None, &ok), None, "a first check has nothing to compare with");
        assert_eq!(regression(Some(&ok), &ok), None);
        assert!(regression(Some(&ok), &check(false, 0, 0, &[])).unwrap().contains("no longer opens"));
        assert_eq!(regression(Some(&check(false, 0, 0, &[])), &check(false, 0, 0, &[])), None, "still broken: said once");
        assert_eq!(regression(Some(&check(false, 0, 0, &[])), &ok), None, "recovered");
        assert!(regression(Some(&ok), &check(true, 4, 4, &[])).unwrap().contains("down from 10"));
        assert!(regression(Some(&ok), &check(true, 10, 5, &[])).unwrap().contains("fill"));
        assert_eq!(regression(Some(&ok), &check(true, 10, 6, &[])), None, "one field is noise");
        assert!(regression(Some(&ok), &check(true, 11, 7, &["Date of birth"])).unwrap().contains("Date of birth"));
        let mut other_job = check(true, 3, 1, &["PAN"]);
        other_job.job_id = Some("j2".into());
        assert_eq!(regression(Some(&ok), &other_job), None, "another company's form asks other questions");
    }

    #[test]
    fn targets_by_ats_or_host() {
        assert_eq!(target_of("https://acme.keka.com/careers/jobdetails/1", None), ("Keka".into(), "Keka"));
        assert_eq!(target_of("https://www.acme.in/careers/dev", None), ("acme.in".into(), "Company site"));
        assert_eq!(target_of("https://apply.workable.com/acme/j/1", None).1, "Workable");
    }
}
