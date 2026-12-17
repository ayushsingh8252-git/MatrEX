//! The nightly readiness audit: can MATRIX still apply at each company?
//!
//! Every `CANARY_HOURS` (default 24) each company with open jobs and no
//! application email is due. The cloud browser asks for one at a time, so a
//! candidate's run never waits behind the audit. It opens the apply form of
//! one open job, cuts its own network, fills the form with a made-up profile
//! and judges whether it could be sent (worker/readiness.mjs). Nothing is
//! ever submitted, and no employer gets the made-up profile.
//!
//! Results are stored in `form_canaries` and compared with the last one for
//! that company; what got worse is flagged in the logs, in
//! `GET /api/admin/metrics` (`canary`) and on Telegram when
//! `CANARY_ALERT_CHAT_ID` is set. `GET /api/admin/readiness` turns the latest
//! results into percentages of the open jobs, counting each job once.

use std::collections::HashMap;

use axum::{extract::State, Json};
use serde::Deserialize;
use serde_json::{json, Value};

use super::worker::Worker;
use crate::{error::ApiResult, AppState};

/// Companies handed to the worker per call; it asks again right after.
const PER_CALL: usize = 1;
/// Results older than this say nothing about today's form.
const FRESH: &str = "7 days";

/// The made-up profile the audit fills forms with. It answers what MATRIX
/// requires of every candidate, plus the privacy consent, so a form that still
/// isn't ready needs something candidates don't have by default.
const PROFILE: &[(&str, &str, &str)] = &[
    ("full_name", "Full name", "Matrix Canary"),
    ("email", "Email", "canary@example.invalid"),
    ("phone", "Phone", "9000000000"),
    ("location", "Current location", "Ahmedabad, Gujarat"),
    ("state", "State", "Gujarat"),
    ("experience", "Total experience", "3 years"),
    ("experience_years", "Experience (whole years)", "3"),
    ("experience_months", "Experience (months beyond the years)", "0"),
    ("role_title", "Current role", "Software Engineer"),
    ("current_company", "Current company", "Example Ltd"),
    ("expected_ctc", "Expected CTC", "10 LPA"),
    ("notice_period", "Notice period", "30 days"),
    ("notice_days", "Available to join (days)", "30"),
    ("current_ctc_lpa", "Current CTC (LPA)", "8"),
    ("work_authorization", "Work authorization", "Indian citizen, authorised to work in India"),
    ("nationality", "Nationality", "Indian"),
    ("willing_to_relocate", "Willing to relocate", "Yes"),
    ("preferred_location", "Preferred location", "Ahmedabad"),
    ("skills", "Skills", "React, Node.js, TypeScript"),
    ("gender", "Gender", "Prefer not to say"),
    ("highest_qualification", "Highest qualification", "B.E. Computer Engineering"),
    ("linkedin_url", "LinkedIn", "https://www.linkedin.com/in/example"),
    ("github_url", "GitHub", "https://github.com/example"),
    ("portfolio_url", "Portfolio", "https://example.com"),
    ("application_consent", "Agree to employers' privacy policy and terms when you apply?", "Yes"),
];

/// The worker asks whether a check is due, and gets the next company.
pub async fn targets(State(state): State<AppState>, _w: Worker) -> ApiResult<Json<Value>> {
    let hours = state.config.canary_hours;
    if hours == 0 {
        return Ok(Json(json!({ "due": false })));
    }
    // One job per company: the one checked last time while it's open, so
    // nights compare the same form, else the most recently seen.
    type Due = (String, String, String, Option<String>);
    let due: Vec<Due> = sqlx::query_as(&format!(
        "SELECT c.id, j.id, j.source_url, j.source_kind FROM companies c \
           LEFT JOIN LATERAL (SELECT job_id, checked_at FROM form_canaries f WHERE f.target = c.id ORDER BY checked_at DESC LIMIT 1) last ON true \
           JOIN LATERAL (SELECT id, source_url, source_kind FROM jobs WHERE company_id = c.id AND status = 'open' AND verification = 'live' \
                         ORDER BY id = last.job_id DESC NULLS LAST, last_checked_at DESC, id LIMIT 1) j ON true \
         WHERE {} IS NULL AND (last.checked_at IS NULL OR last.checked_at < now() - interval '{hours} hours') \
         ORDER BY last.checked_at NULLS FIRST, c.id LIMIT {PER_CALL}",
        crate::apply_email::ROUTE
    ))
    .fetch_all(&state.db)
    .await?;
    let fields: Vec<Value> = PROFILE.iter().map(|(key, label, value)| json!({ "key": key, "label": label, "value": value })).collect();
    let targets: Vec<Value> = due
        .into_iter()
        .map(|(company, job_id, url, kind)| json!({ "target": company, "ats": crate::ats::detect(&url, kind.as_deref()).name, "jobId": job_id, "url": url }))
        .collect();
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
    /// ready, user_action (only a robot check left), needs_answers,
    /// auth_required, blocked or failed
    #[serde(default)]
    pub status: String,
    /// Why, as words: consent, submit_disabled, resume_refused, …
    #[serde(default)]
    pub codes: Vec<String>,
    #[serde(default)]
    pub resume: Option<String>,
    /// The Submit button: enabled, disabled or missing.
    #[serde(default)]
    pub submit: Option<String>,
    #[serde(default)]
    pub captcha_kind: Option<String>,
    #[serde(default)]
    pub asks: Vec<super::worker::Ask>,
    #[serde(default)]
    pub emails: Vec<crate::apply_email::Seen>,
}

const STATUSES: &[&str] = &["ready", "user_action", "needs_answers", "auth_required", "blocked", "failed"];

/// The form can be sent once the candidate has answered and approved.
fn sendable(status: &str) -> bool {
    matches!(status, "ready" | "user_action" | "needs_answers")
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
    if sendable(&prev.status) && matches!(now.status.as_str(), "blocked" | "auth_required" | "failed") {
        let why = now.problem.as_deref().filter(|p| !p.is_empty()).map(str::to_string).unwrap_or_else(|| now.codes.join(", "));
        return Some(format!("{t}: the form could be sent and now can't ({}: {why})", now.status.replace('_', " ")));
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

type Row = (String, Option<String>, String, bool, i32, i32, Vec<String>, bool, Option<String>, String);

/// The worker reports a canary run.
pub async fn report(State(state): State<AppState>, _w: Worker, Json(body): Json<Report>) -> ApiResult<Json<Value>> {
    let db = &state.db;
    let mut alerts = Vec::new();
    for mut c in body.results.into_iter().take(40) {
        c.target = c.target.chars().take(200).collect();
        if !STATUSES.contains(&c.status.as_str()) {
            c.status = if c.opened { "blocked" } else { "failed" }.into();
        }
        c.codes = c.codes.into_iter().take(12).map(|v| v.chars().take(40).collect()).collect();
        c.asks.truncate(30);
        c.problem = c.problem.map(|p| p.chars().take(300).collect());
        c.required_left = c.required_left.into_iter().take(30).map(|l| l.chars().take(200).collect()).collect();
        let prev: Option<Row> = sqlx::query_as(
            "SELECT ats, job_id, url, opened, fields, filled, required_left, captcha, problem, status FROM form_canaries \
             WHERE target = $1 ORDER BY checked_at DESC LIMIT 1",
        )
        .bind(&c.target)
        .fetch_optional(db)
        .await?;
        let prev = prev.map(|(ats, job_id, url, opened, fields, filled, required_left, captcha, problem, status)| Check {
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
            status,
            codes: vec![],
            resume: None,
            submit: None,
            captcha_kind: None,
            asks: vec![],
            emails: vec![],
        });
        // The form needs a sign-in, but the company's page names an address
        // for applications: candidates apply by email from now on.
        let email = match c.status.as_str() {
            "auth_required" => match sqlx::query_scalar::<_, bool>("SELECT EXISTS (SELECT 1 FROM companies WHERE id = $1)").bind(&c.target).fetch_one(db).await? {
                true => crate::apply_email::find(db, &c.target, &c.emails).await?,
                false => None,
            },
            _ => None,
        };
        let alert = regression(prev.as_ref(), &c);
        // a job deleted since the worker was told about it
        let job_id: Option<String> = match &c.job_id {
            Some(id) => sqlx::query_scalar("SELECT id FROM jobs WHERE id = $1").bind(id).fetch_optional(db).await?,
            None => None,
        };
        sqlx::query(
            "INSERT INTO form_canaries (target, ats, job_id, url, opened, fields, filled, required_left, captcha, problem, alert, status, codes, detail) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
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
        .bind(&c.status)
        .bind(&c.codes)
        .bind(json!({
            "resume": c.resume, "submit": c.submit, "captchaKind": c.captcha_kind,
            "asks": c.asks, "email": email.as_ref().map(crate::apply_email::described),
        }))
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

/// Latest check per company, for the admin metrics.
pub async fn latest(state: &AppState) -> ApiResult<Value> {
    type Latest = (String, String, String, chrono::DateTime<chrono::Utc>, String, Vec<String>, i32, i32, Vec<String>, bool, Option<String>, Option<String>);
    let rows: Vec<Latest> = sqlx::query_as(&format!(
        "SELECT DISTINCT ON (target) target, ats, url, checked_at, status, codes, fields, filled, required_left, captcha, problem, alert \
         FROM form_canaries WHERE status <> '' AND checked_at > now() - interval '{FRESH}' ORDER BY target, checked_at DESC"
    ))
    .fetch_all(&state.db)
    .await?;
    let broken = rows.iter().filter(|r| !sendable(&r.4) || r.11.is_some()).count();
    let checks: Vec<Value> = rows
        .into_iter()
        .map(|(target, ats, url, at, status, codes, fields, filled, required_left, captcha, problem, alert)| {
            json!({ "target": target, "ats": ats, "url": url, "checkedAt": at, "status": status, "codes": codes, "fields": fields,
                    "filled": filled, "requiredLeft": required_left, "captcha": captcha, "problem": problem, "alert": alert })
        })
        .collect();
    Ok(json!({ "everyHours": state.config.canary_hours, "targets": checks.len(), "needsAttention": broken, "checks": checks }))
}

/* ------------------------------------------------------ readiness report */

/// An open job, as the report counts it.
#[derive(Clone)]
struct Job {
    id: String,
    company: String,
    ats: &'static str,
    by_email: bool,
}

/// A company's latest check.
#[derive(Clone, Default)]
struct Latest {
    job_id: Option<String>,
    status: String,
    codes: Vec<String>,
    captcha_kind: Option<String>,
    captcha: bool,
}

/// The audit's numbers, each job counted once. A company's form is checked
/// on one job; that result stands for its open jobs on the same system, and
/// `jobsChecked` says how many were really opened.
fn summarize(jobs: &[Job], checks: &HashMap<String, Latest>) -> Value {
    use std::collections::{BTreeMap, HashSet};
    let mut seen = HashSet::new();
    let jobs: Vec<&Job> = jobs.iter().filter(|j| seen.insert(j.id.as_str())).collect();
    let total = jobs.len();
    let status = |j: &Job| -> String {
        if j.by_email {
            return "email".into();
        }
        checks.get(&j.company).map(|c| c.status.clone()).filter(|s| !s.is_empty()).unwrap_or_else(|| "not_checked".into())
    };
    let has = |j: &Job, prefixes: &[&str]| !j.by_email && checks.get(&j.company).is_some_and(|c| c.codes.iter().any(|k| prefixes.iter().any(|p| k.starts_with(p))));
    let count = |f: &dyn Fn(&Job) -> bool| jobs.iter().filter(|j| f(j)).count();
    let percent = |n: usize| if total == 0 { 0.0 } else { (n as f64 * 1000.0 / total as f64).round() / 10.0 };
    let part = |n: usize| json!({ "jobs": n, "percent": percent(n) });

    let mut by_ats: BTreeMap<&str, BTreeMap<String, usize>> = BTreeMap::new();
    let mut by_company: BTreeMap<&str, (String, usize)> = BTreeMap::new();
    for j in &jobs {
        *by_ats.entry(j.ats).or_default().entry(status(j)).or_default() += 1;
        by_company.entry(&j.company).or_insert((status(j), 0)).1 += 1;
    }
    let mut captcha: BTreeMap<String, usize> = BTreeMap::new();
    for j in jobs.iter().filter(|j| !j.by_email) {
        if let Some(c) = checks.get(&j.company).filter(|c| c.captcha) {
            *captcha.entry(c.captcha_kind.clone().unwrap_or_else(|| "captcha".into())).or_default() += 1;
        }
    }
    let of = |s: &str| part(count(&|j| status(j) == s));
    json!({
        "jobs": total,
        "companies": by_company.len(),
        "companiesChecked": by_company.iter().filter(|(_, (s, _))| s != "email" && s != "not_checked").count(),
        "jobsChecked": count(&|j| checks.get(&j.company).is_some_and(|c| c.job_id.as_deref() == Some(&j.id)) && !j.by_email),
        "ready": of("ready"),
        // filled and complete; the candidate does the robot check at submit
        "userAction": of("user_action"),
        // complete once the candidate answers the form's own questions
        "needsAnswers": of("needs_answers"),
        "email": of("email"),
        "authRequired": of("auth_required"),
        "blocked": of("blocked"),
        "failed": of("failed"),
        "notChecked": of("not_checked"),
        "resumeFailures": count(&|j| has(j, &["resume_", "upload_"])),
        "submitButtonFailures": count(&|j| has(j, &["submit_"])),
        "consentFailures": count(&|j| has(j, &["consent"])),
        "captcha": captcha,
        "formsThatCanBeSent": part(count(&|j| sendable(&status(j)))),
        "byAts": by_ats,
        "byCompany": by_company.into_iter().map(|(c, (s, n))| json!({ "company": c, "status": s, "jobs": n, "codes": checks.get(c).map(|k| k.codes.clone()).unwrap_or_default() })).collect::<Vec<_>>(),
    })
}

/// `GET /api/admin/readiness`: how many open jobs MATRIX can apply to now.
pub async fn readiness(State(state): State<AppState>, headers: axum::http::HeaderMap) -> ApiResult<Json<Value>> {
    super::admin::admin(&state, &headers)?;
    let jobs: Vec<(String, String, String, Option<String>, bool)> = sqlx::query_as(&format!(
        "SELECT j.id, c.id, j.source_url, j.source_kind, {} IS NOT NULL FROM jobs j JOIN companies c ON c.id = j.company_id \
         WHERE j.status = 'open' AND j.verification = 'live' ORDER BY j.id",
        crate::apply_email::ROUTE
    ))
    .fetch_all(&state.db)
    .await?;
    let jobs: Vec<Job> = jobs
        .into_iter()
        .map(|(id, company, url, kind, by_email)| Job { id, company, ats: crate::ats::detect(&url, kind.as_deref()).name, by_email })
        .collect();
    type Row = (String, Option<String>, String, Vec<String>, Option<String>, bool);
    let checks: Vec<Row> = sqlx::query_as(&format!(
        "SELECT DISTINCT ON (target) target, job_id, status, codes, detail->>'captchaKind', captcha FROM form_canaries \
         WHERE status <> '' AND checked_at > now() - interval '{FRESH}' ORDER BY target, checked_at DESC"
    ))
    .fetch_all(&state.db)
    .await?;
    let checks = checks
        .into_iter()
        .map(|(target, job_id, status, codes, captcha_kind, captcha)| (target, Latest { job_id, status, codes, captcha_kind, captcha }))
        .collect();
    let mut report = summarize(&jobs, &checks);
    // An email can be prepared for all of them; sending it needs the mail server.
    report["smtpConfigured"] = json!(state.mailer.is_some());
    report["note"] = json!("Each company's form is checked on one open job and stands for its other open jobs. Nothing was submitted. Email jobs go out through MATRIX only when GET /api/admin/smtp shows a working login; otherwise candidates send the prepared email themselves.");
    Ok(Json(report))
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
            status: if opened { "ready" } else { "failed" }.into(),
            codes: vec![],
            resume: None,
            submit: None,
            captcha_kind: None,
            asks: vec![],
            emails: vec![],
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
    fn a_form_that_stops_being_sendable_is_flagged() {
        let ok = check(true, 10, 7, &[]);
        let mut now = ok.clone();
        now.status = "blocked".into();
        now.codes = vec!["submit_disabled".into()];
        assert!(regression(Some(&ok), &now).unwrap().contains("submit_disabled"));
        now.status = "auth_required".into();
        now.problem = Some("The company asks you to sign in with Google.".into());
        assert!(regression(Some(&ok), &now).unwrap().contains("Google"));
        assert_eq!(regression(Some(&now), &now), None, "said once");
    }

    #[test]
    fn percentages_count_each_job_once() {
        let job = |id: &str, company: &str, by_email| Job { id: id.into(), company: company.into(), ats: "Keka", by_email };
        // "a1" is listed twice, as a crawl may do
        let jobs = [job("a1", "a", false), job("a1", "a", false), job("a2", "a", false), job("b1", "b", false), job("m1", "m", true), job("n1", "n", false)];
        let mut checks = HashMap::new();
        checks.insert("a".to_string(), Latest { job_id: Some("a1".into()), status: "user_action".into(), captcha: true, captcha_kind: Some("text".into()), ..Default::default() });
        checks.insert("b".to_string(), Latest { job_id: Some("b1".into()), status: "blocked".into(), codes: vec!["resume_refused".into(), "submit_disabled".into()], ..Default::default() });
        // an old check of a company that has an email route now counts for nothing
        checks.insert("m".to_string(), Latest { job_id: Some("m1".into()), status: "blocked".into(), codes: vec!["submit_missing".into()], ..Default::default() });
        let r = summarize(&jobs, &checks);
        assert_eq!(r["jobs"], 5);
        assert_eq!(r["userAction"], json!({ "jobs": 2, "percent": 40.0 }));
        assert_eq!(r["email"]["jobs"], 1);
        assert_eq!(r["blocked"]["percent"], 20.0);
        assert_eq!(r["notChecked"]["jobs"], 1);
        assert_eq!((&r["jobsChecked"], &r["companiesChecked"]), (&json!(2), &json!(2)));
        assert_eq!((&r["resumeFailures"], &r["submitButtonFailures"]), (&json!(1), &json!(1)));
        assert_eq!(r["captcha"], json!({ "text": 2 }));
        let sum: u64 = ["ready", "userAction", "needsAnswers", "email", "authRequired", "blocked", "failed", "notChecked"].iter().map(|k| r[*k]["jobs"].as_u64().unwrap()).sum();
        assert_eq!(sum, 5, "every job is in exactly one group");
        assert_eq!(summarize(&[], &HashMap::new())["jobs"], 0);
    }
}
