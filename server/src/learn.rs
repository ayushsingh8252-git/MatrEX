//! Turns what a candidate does into learned preferences (`user_facts`,
//! kind "learned"), only while they let MATRIX learn.
//!
//! Signals, strongest first: why they hid a job (they said so), then jobs
//! they saved or applied to, then jobs shown again and again but never
//! opened. Each preference needs more than one signal before it counts, and
//! one the evidence no longer supports is closed. The score uses them as a
//! nudge of at most ±10 points (`matching::LEARNED_CAP`), with a reason.

use std::collections::{HashMap, HashSet};

use serde_json::{json, Value};
use uuid::Uuid;

use crate::{error::ApiResult, matching, memory};

/// Hides with the same reason before a mode or salary preference forms.
const MIN_HIDES: usize = 2;
/// Skipped jobs of one kind (and none liked) before it counts as avoided.
const MIN_SKIPPED: usize = 5;

/// (reason, company id, company name, title, work mode, salary max)
type HideRow = (Option<String>, String, String, String, String, Option<f64>);

pub struct Evidence {
    pub hides: Vec<HideRow>,
    /// (company id, title, work mode) of saved or applied jobs.
    pub liked: Vec<(String, String, String)>,
    /// Titles of jobs shown on 3+ days and never opened, saved or applied to.
    pub skipped: Vec<String>,
}

/// What the evidence supports: key → (value, source, confidence).
pub fn infer(e: &Evidence) -> HashMap<&'static str, (Value, &'static str, f32)> {
    let mut out = HashMap::new();
    let liked_companies: HashSet<&str> = e.liked.iter().map(|l| l.0.as_str()).collect();
    let liked_kinds: HashSet<String> = e.liked.iter().flat_map(|l| matching::role_kinds(&l.1)).collect();
    fn reason<'a>(e: &'a Evidence, r: &'a str) -> impl Iterator<Item = &'a HideRow> + 'a {
        e.hides.iter().filter(move |h| h.0.as_deref() == Some(r))
    }

    // Companies: one hide that says "company" is enough; they said it.
    let mut companies: Vec<Value> = Vec::new();
    let mut seen = HashSet::new();
    for h in reason(e, "company") {
        if !liked_companies.contains(h.1.as_str()) && seen.insert(h.1.clone()) {
            companies.push(json!({ "id": h.1, "name": h.2 }));
        }
    }
    if !companies.is_empty() {
        out.insert("avoid_company", (Value::Array(companies), "hide_reason", 1.0));
    }

    // Roles: hidden as "not my role", or skipped again and again.
    let mut said: HashSet<String> = reason(e, "role").flat_map(|h| matching::role_kinds(&h.3)).collect();
    said.retain(|k| !liked_kinds.contains(k));
    let mut skipped_kinds: HashMap<String, usize> = HashMap::new();
    for t in &e.skipped {
        for k in matching::role_kinds(t) {
            *skipped_kinds.entry(k).or_default() += 1;
        }
    }
    let from_skips: HashSet<String> =
        skipped_kinds.into_iter().filter(|(k, n)| *n >= MIN_SKIPPED && !liked_kinds.contains(k)).map(|(k, _)| k).collect();
    if !said.is_empty() || !from_skips.is_empty() {
        let source = if said.is_empty() { "behaviour" } else { "hide_reason" };
        let confidence = if said.is_empty() { 0.6 } else { 1.0 };
        let mut kinds: Vec<String> = said.union(&from_skips).cloned().collect();
        kinds.sort();
        out.insert("avoid_role", (json!(kinds), source, confidence));
    }

    // On-site work hidden for its location, more than once.
    if reason(e, "location").filter(|h| h.4 == "On-site").count() >= MIN_HIDES {
        out.insert("avoid_mode", (json!(["On-site"]), "hide_reason", 0.8));
    }

    // Pay: jobs hidden for their salary, with pay stated.
    let low: Vec<f64> = reason(e, "salary").filter_map(|h| h.5).filter(|m| *m > 0.0).collect();
    if low.len() >= MIN_HIDES {
        let min = low.iter().cloned().fold(0.0, f64::max);
        out.insert("min_salary_lpa", (json!(min), "hide_reason", 0.8));
    }

    // Work mode they go for: most of 3+ saved or applied jobs.
    if e.liked.len() >= 3 {
        for mode in ["Remote", "Hybrid"] {
            let n = e.liked.iter().filter(|l| l.2 == mode).count();
            if n * 10 >= e.liked.len() * 7 {
                out.insert("prefers_mode", (json!(mode), "behaviour", 0.7));
            }
        }
    }
    out
}

/// Role kinds named by at least two applications, most frequent first (max 5).
pub fn applied_kinds<S: AsRef<str>>(titles: &[S]) -> Vec<String> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    for t in titles {
        for k in crate::matching::role_kinds(t.as_ref()).into_iter().collect::<std::collections::HashSet<_>>() {
            *counts.entry(k).or_default() += 1;
        }
    }
    let mut kinds: Vec<(String, usize)> = counts.into_iter().filter(|(_, n)| *n >= 2).collect();
    kinds.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    kinds.into_iter().take(5).map(|(k, _)| k).collect()
}

const KEYS: &[&str] = &["avoid_company", "avoid_role", "avoid_mode", "min_salary_lpa", "prefers_mode"];

/// Re-learns one candidate's preferences from their current activity.
/// Does nothing while learning is off.
pub async fn relearn(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<()> {
    if !memory::learning_on(db, user_id).await? {
        return Ok(());
    }
    let hides: Vec<HideRow> = sqlx::query_as(
        "SELECT h.reason, j.company_id, c.name, j.title, j.work_mode, j.salary_max_lpa \
         FROM hidden_jobs h JOIN jobs j ON j.id = h.job_id JOIN companies c ON c.id = j.company_id WHERE h.user_id = $1",
    )
    .bind(user_id)
    .fetch_all(db)
    .await?;
    let liked: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT j.company_id, j.title, j.work_mode FROM jobs j WHERE j.id IN ( \
           SELECT job_id FROM saved_jobs WHERE user_id = $1 UNION SELECT job_id FROM applications WHERE user_id = $1)",
    )
    .bind(user_id)
    .fetch_all(db)
    .await?;
    let skipped: Vec<String> = sqlx::query_scalar(
        "SELECT j.title FROM job_impressions i JOIN jobs j ON j.id = i.job_id \
         WHERE i.user_id = $1 AND i.day > current_date - 14 \
           AND i.job_id NOT IN (SELECT job_id FROM saved_jobs WHERE user_id = $1 \
                                UNION SELECT job_id FROM applications WHERE user_id = $1 \
                                UNION SELECT job_id FROM hidden_jobs WHERE user_id = $1) \
         GROUP BY i.job_id, j.title HAVING count(*) >= 3 AND NOT bool_or(i.opened)",
    )
    .bind(user_id)
    .fetch_all(db)
    .await?;
    // Kinds of role applied to at least twice: what the candidate really goes for.
    let applied: Vec<String> = sqlx::query_scalar("SELECT j.title FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.user_id = $1")
        .bind(user_id)
        .fetch_all(db)
        .await?;
    let goes_for = applied_kinds(&applied);
    if goes_for.is_empty() {
        memory::close(db, user_id, "learned", "prefer_role").await?;
    } else {
        memory::remember(db, user_id, "learned", "prefer_role", json!(goes_for), "behaviour", 0.7).await?;
    }
    let found = infer(&Evidence { hides, liked, skipped });
    for key in KEYS {
        match found.get(key) {
            Some((value, source, confidence)) => {
                memory::remember(db, user_id, "learned", key, value.clone(), source, *confidence).await?;
            }
            None => memory::close(db, user_id, "learned", key).await?,
        }
    }
    Ok(())
}

/// Re-learns in the background (after a hide, save or application), so the
/// request that triggered it doesn't wait.
pub fn relearn_soon(db: sqlx::PgPool, user_id: Uuid) {
    tokio::spawn(async move {
        if let Err(e) = relearn(&db, user_id).await {
            tracing::warn!("relearn {user_id}: {e:#}");
        }
    });
}

/// Once a day: re-learn everyone who has learning on (skipped jobs change
/// without any action), and drop impressions older than 90 days.
pub fn spawn_daily(db: sqlx::PgPool) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
            let users: Vec<Uuid> = match sqlx::query_scalar("SELECT user_id FROM user_settings WHERE learn_from_activity").fetch_all(&db).await {
                Ok(u) => u,
                Err(e) => {
                    tracing::warn!("daily learning: {e:#}");
                    continue;
                }
            };
            for u in users {
                if let Err(e) = relearn(&db, u).await {
                    tracing::warn!("relearn {u}: {e:#}");
                }
            }
            if let Err(e) = sqlx::query("DELETE FROM job_impressions WHERE day < current_date - 90").execute(&db).await {
                tracing::warn!("impression retention: {e:#}");
            }
            if let Err(e) = sqlx::query("DELETE FROM profile_history WHERE changed_at < now() - interval '2 years'").execute(&db).await {
                tracing::warn!("profile history retention: {e:#}");
            }
            if let Err(e) = sqlx::query("DELETE FROM assistant_chats WHERE updated_at < now() - interval '90 days'").execute(&db).await {
                tracing::warn!("chat retention: {e:#}");
            }
            tokio::time::sleep(std::time::Duration::from_secs(23 * 3600)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hide(reason: &str, company: &str, title: &str, mode: &str, pay: Option<f64>) -> HideRow {
        (Some(reason.into()), company.into(), company.to_uppercase(), title.into(), mode.into(), pay)
    }

    #[test]
    fn needs_evidence_and_respects_likes() {
        let e = Evidence {
            hides: vec![
                hide("company", "acme", "Backend Engineer", "On-site", None),
                hide("company", "beta", "Backend Engineer", "On-site", None),
                hide("role", "gamma", "Sales Executive", "On-site", None),
                hide("location", "delta", "Backend Engineer", "On-site", None),
                hide("salary", "eps", "Backend Engineer", "Remote", Some(4.0)),
            ],
            liked: vec![("beta".into(), "Backend Engineer".into(), "Remote".into())],
            skipped: vec![],
        };
        let f = infer(&e);
        let companies = &f["avoid_company"].0;
        assert_eq!(companies.as_array().unwrap().len(), 1, "a liked company is never avoided: {companies}");
        assert_eq!(companies[0]["id"], "acme");
        assert!(f["avoid_role"].0.as_array().unwrap().iter().any(|k| k == "sales"));
        assert!(!f.contains_key("avoid_mode"), "one location hide isn't enough");
        assert!(!f.contains_key("min_salary_lpa"), "one salary hide isn't enough");
        assert!(!f.contains_key("prefers_mode"), "one liked job isn't enough");
    }

    #[test]
    fn skipped_jobs_count_only_in_numbers() {
        let few = Evidence { hides: vec![], liked: vec![], skipped: vec!["Sales Executive".into(); 4] };
        assert!(!infer(&few).contains_key("avoid_role"));
        let many = Evidence { hides: vec![], liked: vec![], skipped: vec!["Sales Executive".into(); 5] };
        let f = infer(&many);
        assert_eq!(f["avoid_role"].1, "behaviour");
        assert!(f["avoid_role"].2 < 1.0);
    }

    #[test]
    fn salary_and_mode_after_repeated_hides() {
        let e = Evidence {
            hides: vec![
                hide("salary", "a", "Dev", "Remote", Some(4.0)),
                hide("salary", "b", "Dev", "Remote", Some(5.0)),
                hide("location", "c", "Dev", "On-site", None),
                hide("location", "d", "Dev", "On-site", None),
            ],
            liked: vec![("x".into(), "Dev".into(), "Remote".into()), ("y".into(), "Dev".into(), "Remote".into()), ("z".into(), "Dev".into(), "Remote".into())],
            skipped: vec![],
        };
        let f = infer(&e);
        assert_eq!(f["min_salary_lpa"].0, json!(5.0));
        assert_eq!(f["avoid_mode"].0, json!(["On-site"]));
        assert_eq!(f["prefers_mode"].0, json!("Remote"));
    }
}
