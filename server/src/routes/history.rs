//! Career goals (stated by the candidate, kind = goal) and profile history
//! (what changed when). Both appear in "What MATRIX remembers", the data
//! download, and go with the account.

use axum::{extract::State, Json};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiResult, Validator},
    memory, AppState,
};

pub const TIMELINES: &[&str] = &["now", "3_months", "6_months", "exploring"];

/// Current goals as {targetRole, targetSalaryLpa, timeline, openToRelocate}.
pub async fn goals_of(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<Value> {
    let rows: Vec<(String, Value)> = sqlx::query_as("SELECT key, value FROM user_facts WHERE user_id = $1 AND kind = 'goal' AND valid_to IS NULL")
        .bind(user_id)
        .fetch_all(db)
        .await?;
    let get = |k: &str| rows.iter().find(|(key, _)| key == k).map(|(_, v)| v.clone()).unwrap_or(Value::Null);
    Ok(json!({
        "targetRole": get("target_role"),
        "targetSalaryLpa": get("target_salary_lpa"),
        "timeline": get("timeline"),
        "openToRelocate": get("open_to_relocate"),
    }))
}

pub async fn get_goals(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    Ok(Json(goals_of(&state.db, user.id).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Goals {
    target_role: Option<String>,
    target_salary_lpa: Option<f64>,
    timeline: Option<String>,
    open_to_relocate: Option<bool>,
}

pub async fn put_goals(State(state): State<AppState>, user: AuthUser, Json(g): Json<Goals>) -> ApiResult<Json<Value>> {
    let role = g.target_role.map(|r| r.trim().to_string()).filter(|r| !r.is_empty());
    let timeline = g.timeline.filter(|t| !t.is_empty());
    Validator::default()
        .check(role.as_ref().is_none_or(|r| r.chars().count() <= 80), "targetRole", "Keep the role under 80 characters.")
        .check(g.target_salary_lpa.is_none_or(|s| s > 0.0 && s <= 500.0), "targetSalaryLpa", "Enter a salary between 0 and 500 LPA.")
        .check(timeline.as_ref().is_none_or(|t| TIMELINES.contains(&t.as_str())), "timeline", "Pick when you want to move.")
        .finish()?;
    let values: [(&str, Option<Value>); 4] = [
        ("target_role", role.map(Value::from)),
        ("target_salary_lpa", g.target_salary_lpa.map(|s| json!((s * 10.0).round() / 10.0))),
        ("timeline", timeline.map(Value::from)),
        ("open_to_relocate", g.open_to_relocate.map(Value::from)),
    ];
    for (key, value) in values {
        match value {
            Some(v) => {
                memory::remember(&state.db, user.id, "goal", key, v, "profile", 1.0).await?;
            }
            None => memory::close(&state.db, user.id, "goal", key).await?,
        }
    }
    crate::audit::record(&state.db, user.id, "goals_updated", json!({})).await?;
    Ok(Json(goals_of(&state.db, user.id).await?))
}

/// Profile fields worth showing in the history, with plain names.
const FIELDS: &[(&str, &str)] = &[
    ("headline", "Headline"),
    ("role_title", "Current role"),
    ("current_company", "Current company"),
    ("current_location", "Location"),
    ("total_experience_years", "Experience (years)"),
    ("expected_salary_lpa", "Expected salary (LPA)"),
    ("skills", "Skills"),
    ("preferred_roles", "Preferred roles"),
    ("preferred_locations", "Preferred locations"),
];

fn show(v: &Value) -> String {
    match v {
        Value::Null => "—".into(),
        Value::String(s) if s.trim().is_empty() => "—".into(),
        Value::String(s) => s.clone(),
        Value::Array(a) if a.is_empty() => "—".into(),
        Value::Array(a) => a.iter().map(show).collect::<Vec<_>>().join(", "),
        other => other.to_string(),
    }
}

/// What changed between an older and a newer profile (shown fields only).
pub fn changes(before: &Value, after: &Value) -> Vec<Value> {
    FIELDS
        .iter()
        .filter(|(k, _)| before.get(k) != after.get(k))
        .map(|(k, label)| {
            let b = before.get(k).cloned().unwrap_or(Value::Null);
            let a = after.get(k).cloned().unwrap_or(Value::Null);
            match (b.as_array(), a.as_array()) {
                (Some(b), Some(a)) => json!({
                    "field": label,
                    "added": a.iter().filter(|x| !b.contains(x)).map(show).collect::<Vec<_>>(),
                    "removed": b.iter().filter(|x| !a.contains(x)).map(show).collect::<Vec<_>>(),
                }),
                _ => json!({ "field": label, "before": show(&b), "after": show(&a) }),
            }
        })
        .collect()
}

/// Profile changes, newest first: [{at, changes}], at most 50.
pub async fn history_of(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<Vec<Value>> {
    let snaps: Vec<(DateTime<Utc>, Value)> =
        sqlx::query_as("SELECT changed_at, snapshot FROM profile_history WHERE user_id = $1 ORDER BY changed_at DESC, id DESC LIMIT 50")
            .bind(user_id)
            .fetch_all(db)
            .await?;
    let current: Option<Value> = sqlx::query_scalar("SELECT to_jsonb(p) FROM candidate_profiles p WHERE user_id = $1")
        .bind(user_id)
        .fetch_optional(db)
        .await?;
    let mut newer = current.unwrap_or(Value::Null);
    let mut out = Vec::new();
    for (at, snap) in snaps {
        let c = changes(&snap, &newer);
        if !c.is_empty() {
            out.push(json!({ "at": at, "changes": c }));
        }
        newer = snap;
    }
    Ok(out)
}

pub async fn history(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    Ok(Json(json!(history_of(&state.db, user.id).await?)))
}

pub async fn clear_history(State(state): State<AppState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let n = sqlx::query("DELETE FROM profile_history WHERE user_id = $1").bind(user.id).execute(&state.db).await?.rows_affected();
    crate::audit::record(&state.db, user.id, "profile_history_cleared", json!({ "count": n })).await?;
    Ok(Json(json!({ "cleared": n })))
}

/// Every stored snapshot, for the data download.
pub async fn export(db: &sqlx::PgPool, user_id: Uuid) -> ApiResult<Value> {
    let rows: Vec<(DateTime<Utc>, Value)> = sqlx::query_as("SELECT changed_at, snapshot FROM profile_history WHERE user_id = $1 ORDER BY changed_at")
        .bind(user_id)
        .fetch_all(db)
        .await?;
    Ok(json!(rows.into_iter().map(|(at, s)| json!({ "changedAt": at, "before": s })).collect::<Vec<_>>()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changes_list_only_shown_fields() {
        let before = json!({ "skills": ["Java", "SQL"], "role_title": "Developer", "phone": "1", "expected_salary_lpa": 8.0 });
        let after = json!({ "skills": ["Java", "Docker"], "role_title": "Senior Developer", "phone": "2", "expected_salary_lpa": 8.0 });
        let c = changes(&before, &after);
        assert_eq!(c.len(), 2, "{c:?}");
        let role = c.iter().find(|x| x["field"] == "Current role").unwrap();
        assert_eq!(role["before"], "Developer");
        assert_eq!(role["after"], "Senior Developer");
        let skills = c.iter().find(|x| x["field"] == "Skills").unwrap();
        assert_eq!(skills["added"], json!(["Docker"]));
        assert_eq!(skills["removed"], json!(["SQL"]));
    }
}
