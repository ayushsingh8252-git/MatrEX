//! Application tracker. In Phase 2a nothing is sent to employers: candidates
//! create a workspace per role and record their own progress.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use uuid::Uuid;

use crate::{
    auth::AuthUser,
    error::{ApiResult, AppError, Validator},
    models::{status_note, Application, ApplicationEvent, APPLICATION_STATUSES},
    AppState,
};

type AppRow = (
    Uuid,
    String,
    String,
    String,
    DateTime<Utc>,
    DateTime<Utc>,
    Option<DateTime<Utc>>,
    Option<DateTime<Utc>>,
    Option<String>,
    Option<String>,
);

const APP_SELECT: &str =
    "SELECT a.id, a.job_id, j.company_id, a.status, a.created_at, a.updated_at, a.applied_at, a.interview_at, a.interview_note, \
       (SELECT CASE WHEN s.outcome = 'unknown' THEN 'outcome_unknown' ELSE s.status END FROM submissions s WHERE s.application_id = a.id ORDER BY s.created_at DESC LIMIT 1) \
     FROM applications a JOIN jobs j ON j.id = a.job_id";

async fn attach_events(state: &AppState, rows: Vec<AppRow>) -> ApiResult<Vec<Application>> {
    let ids: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    let events: Vec<(Uuid, String, DateTime<Utc>, String)> = sqlx::query_as(
        "SELECT application_id, status, at, note FROM application_events WHERE application_id = ANY($1) ORDER BY at, id",
    )
    .bind(&ids)
    .fetch_all(&state.db)
    .await?;
    Ok(rows
        .into_iter()
        .map(
            |(id, job_id, company_id, status, created_at, updated_at, applied_at, interview_at, interview_note, delivery)| Application {
                delivery,
                interview_at,
                interview_note,
                timeline: events
                    .iter()
                    .filter(|e| e.0 == id)
                    .map(|e| ApplicationEvent {
                        status: e.1.clone(),
                        at: e.2,
                        note: e.3.clone(),
                    })
                    .collect(),
                id,
                job_id,
                company_id,
                status,
                created_at,
                updated_at,
                applied_at,
                is_demo: false,
            },
        )
        .collect())
}

pub async fn load_applications(state: &AppState, user_id: Uuid) -> ApiResult<Vec<Application>> {
    let rows: Vec<AppRow> = sqlx::query_as(&format!(
        "{APP_SELECT} WHERE a.user_id = $1 ORDER BY a.updated_at DESC"
    ))
    .bind(user_id)
    .fetch_all(&state.db)
    .await?;
    attach_events(state, rows).await
}

async fn load_one(state: &AppState, user_id: Uuid, id: Uuid) -> ApiResult<Application> {
    let rows: Vec<AppRow> =
        sqlx::query_as(&format!("{APP_SELECT} WHERE a.user_id = $1 AND a.id = $2"))
            .bind(user_id)
            .bind(id)
            .fetch_all(&state.db)
            .await?;
    attach_events(state, rows)
        .await?
        .pop()
        .ok_or_else(|| AppError::NotFound("Application not found".into()))
}

pub async fn list(
    State(state): State<AppState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<Application>>> {
    Ok(Json(load_applications(&state, user.id).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateBody {
    job_id: String,
}

/// Creates a "Prepared" workspace for a job (idempotent per job).
pub async fn create(
    State(state): State<AppState>,
    user: AuthUser,
    Json(body): Json<CreateBody>,
) -> ApiResult<(StatusCode, Json<Application>)> {
    let (id, created) = prepare(&state.db, user.id, &body.job_id).await?;
    if created {
        crate::learn::relearn_soon(state.db.clone(), user.id);
    }
    let status = if created {
        StatusCode::CREATED
    } else {
        StatusCode::OK
    };
    Ok((status, Json(load_one(&state, user.id, id).await?)))
}

/// Adds a job to the candidate's tracker as "Prepared". Returns the
/// application id and whether it was created now (false: already tracked).
/// Nothing is sent to the employer.
pub async fn prepare(db: &sqlx::PgPool, user_id: Uuid, job_id: &str) -> ApiResult<(Uuid, bool)> {
    // The catalog, or a job this candidate pasted (Apply Anywhere): never another's.
    let job_exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM jobs WHERE id = $1 AND (owner_id IS NULL OR owner_id = $2))")
        .bind(job_id)
        .bind(user_id)
        .fetch_one(db)
        .await?;
    if !job_exists {
        return Err(AppError::NotFound("Job not found".into()));
    }
    let mut tx = db.begin().await?;
    let inserted: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO applications (id, user_id, job_id, status) VALUES ($1, $2, $3, 'Prepared')          ON CONFLICT (user_id, job_id) DO NOTHING RETURNING id",
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(job_id)
    .fetch_optional(&mut *tx)
    .await?;
    let result = match inserted {
        Some(id) => {
            sqlx::query("INSERT INTO application_events (application_id, status, note) VALUES ($1, 'Prepared', $2)")
                .bind(id)
                .bind(status_note("Prepared"))
                .execute(&mut *tx)
                .await?;
            (id, true)
        }
        None => {
            let id: Uuid = sqlx::query_scalar(
                "SELECT id FROM applications WHERE user_id = $1 AND job_id = $2",
            )
            .bind(user_id)
            .bind(job_id)
            .fetch_one(&mut *tx)
            .await?;
            (id, false)
        }
    };
    tx.commit().await?;
    Ok(result)
}

#[derive(Deserialize)]
pub struct UpdateBody {
    status: String,
    note: Option<String>,
}

pub async fn update(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(body): Json<UpdateBody>,
) -> ApiResult<Json<Application>> {
    let note = body
        .note
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty());
    Validator::default()
        .check(
            APPLICATION_STATUSES.contains(&body.status.as_str()),
            "status",
            "Unknown status.",
        )
        .check(
            note.as_ref().is_none_or(|n| n.chars().count() <= 500),
            "note",
            "Keep notes under 500 characters.",
        )
        .finish()?;

    let mut tx = state.db.begin().await?;
    let current: Option<String> = sqlx::query_scalar(
        "SELECT status FROM applications WHERE id = $1 AND user_id = $2 FOR UPDATE",
    )
    .bind(id)
    .bind(user.id)
    .fetch_optional(&mut *tx)
    .await?;
    let current = current.ok_or_else(|| AppError::NotFound("Application not found".into()))?;
    if current != body.status {
        sqlx::query(
            "UPDATE applications SET status = $2, updated_at = now(), \
               applied_at = CASE WHEN $2 = 'Submitted' THEN COALESCE(applied_at, now()) ELSE applied_at END \
             WHERE id = $1",
        )
        .bind(id)
        .bind(&body.status)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO application_events (application_id, status, note) VALUES ($1, $2, $3)",
        )
        .bind(id)
        .bind(&body.status)
        .bind(note.as_deref().unwrap_or(status_note(&body.status)))
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    crate::followups::ensure(&state.db, Some(id)).await?;
    Ok(Json(load_one(&state, user.id, id).await?))
}

pub async fn remove(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    let res = sqlx::query("DELETE FROM applications WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user.id)
        .execute(&state.db)
        .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("Application not found".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

/* ------------------------------------------------------------------- pack */

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackField {
    pub key: String,
    pub label: String,
    pub value: Option<String>,
    /// "profile" or "answers": where the value comes from.
    source: &'static str,
    pub required: bool,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pack {
    pub application_id: Uuid,
    pub apply_url: String,
    /// Careers email published by the company, when known.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub apply_email: Option<String>,
    /// How this application can be sent: "email" when the company publishes
    /// a careers email, otherwise "page" (its own apply page).
    pub channel: &'static str,
    pub ats: &'static str,
    pub tier: &'static str,
    pub resume_attached: bool,
    pub fields: Vec<PackField>,
    /// Labels of required items still empty (including the resume).
    pub missing: Vec<String>,
    /// Everything required is filled in, so the package can go to review.
    pub ready: bool,
}

impl Pack {
    /// The filled-in value of a field, if any.
    pub fn value(&self, key: &str) -> Option<&str> {
        self.fields
            .iter()
            .find(|f| f.key == key)
            .and_then(|f| f.value.as_deref())
    }
}

fn non_empty(s: &str) -> Option<String> {
    let t = s.trim();
    (!t.is_empty()).then(|| t.to_string())
}

fn years(v: f64) -> String {
    if v.fract() == 0.0 {
        format!("{} years", v as i64)
    } else {
        format!("{v:.1} years")
    }
}

/// What the application form would be filled with, from the profile and the
/// answer bank, and what is still missing. Read-only: nothing is sent anywhere.
pub async fn pack(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<Pack>> {
    Ok(Json(build_pack(&state, user.id, id).await?))
}

pub async fn build_pack(state: &AppState, user_id: Uuid, id: Uuid) -> ApiResult<Pack> {
    let job: Option<(String, Option<String>, Option<String>, String)> = sqlx::query_as(&format!(
        "SELECT j.source_url, j.source_kind, {}, j.title FROM applications a \
           JOIN jobs j ON j.id = a.job_id JOIN companies c ON c.id = j.company_id \
         WHERE a.id = $1 AND a.user_id = $2",
        crate::apply_email::ROUTE
    ))
    .bind(id)
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?;
    let (apply_url, source_kind, apply_email, job_title) =
        job.ok_or_else(|| AppError::NotFound("Application not found".into()))?;

    type ProfileFields = (
        String,
        String,
        String,
        String,
        f64,
        String,
        Option<String>,
        Option<f64>,
        Vec<String>,
        Vec<String>,
        Option<String>,
    );
    let profile: Option<ProfileFields> = sqlx::query_as(
        "SELECT full_name, contact_email, phone, current_location, total_experience_years, \
           role_title, current_company, expected_salary_lpa, skills, preferred_locations, headline \
         FROM candidate_profiles WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await?;
    let (name, email, phone, location, experience, role, company, expected, skills, preferred, headline) =
        profile.ok_or_else(|| AppError::NotFound("Profile not found".into()))?;

    let resume_attached: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM resumes WHERE user_id = $1)")
            .bind(user_id)
            .fetch_one(&state.db)
            .await?;
    let bank = super::answers::load_rows(state, user_id).await?;

    let profile_field = |key: &str, label: &str, value: Option<String>, required: bool| PackField {
        key: key.to_string(),
        label: label.to_string(),
        value,
        source: "profile",
        required,
    };
    let mut fields = vec![
        profile_field("full_name", "Full name", non_empty(&name), true),
        profile_field("email", "Email", non_empty(&email), true),
        profile_field("phone", "Phone", non_empty(&phone), true),
        profile_field("location", "Current location", non_empty(&location), true),
        profile_field("experience", "Total experience", Some(years(experience)), true),
        profile_field("role_title", "Current role", non_empty(&role), true),
        profile_field(
            "current_company",
            "Current company",
            company.as_deref().and_then(non_empty),
            false,
        ),
        profile_field(
            "expected_ctc",
            "Expected CTC",
            expected.map(|v| format!("{v} LPA")),
            false,
        ),
    ];
    for s in super::answers::STANDARD.iter() {
        fields.push(PackField {
            key: s.key.to_string(),
            label: s.question.to_string(),
            value: bank.iter().find(|r| r.0 == s.key).map(|r| r.2.clone()),
            source: "answers",
            required: s.required,
        });
    }

    // Exact restatements of what the candidate already gave, in the shapes
    // forms ask for. Never a new fact.
    let derived = |key: &str, label: &str, value: Option<String>| PackField {
        key: key.to_string(),
        label: label.to_string(),
        value,
        source: "derived",
        required: false,
    };
    let notice = bank.iter().find(|r| r.0 == "notice_period").map(|r| r.2.clone());
    fields.push(derived("skills", "Skills", (!skills.is_empty()).then(|| skills.join(", "))));
    fields.push(derived(
        "preferred_location",
        "Preferred location",
        preferred.first().cloned().or_else(|| non_empty(&location)),
    ));
    fields.push(derived("state", "State", gujarat_state(&location)));
    fields.push(derived("notice_days", "Available to join (days)", notice.as_deref().and_then(notice_days)));
    // "Work experience: 3 years 6 months" as two boxes
    let (whole, months) = years_months(experience);
    fields.push(derived("experience_years", "Experience (whole years)", Some(whole.to_string())));
    fields.push(derived("experience_months", "Experience (months beyond the years)", Some(months.to_string())));
    let authorization = bank.iter().find(|r| r.0 == "work_authorization").map(|r| r.2.clone());
    fields.push(derived("nationality", "Nationality", authorization.as_deref().and_then(nationality)));
    fields.push(derived("headline", "Headline", headline.as_deref().and_then(non_empty)));
    fields.push(PackField {
        key: "job_title".to_string(),
        label: "Position applied for".to_string(),
        value: non_empty(&job_title),
        source: "job",
        required: false,
    });
    // The approved cover letter, for a form's "Cover letter" box.
    if let Some(letter) = super::cover_letter::body_for(&state.db, user_id, id).await? {
        fields.push(PackField {
            key: "cover_letter".to_string(),
            label: "Cover letter".to_string(),
            value: Some(letter),
            source: "letter",
            required: false,
        });
    }
    // The candidate's own saved questions: a form asking the same question
    // gets their answer.
    for (key, question, answer) in bank.iter().filter(|r| r.0.starts_with("c_")) {
        fields.push(PackField {
            key: key.clone(),
            label: question.clone(),
            value: non_empty(answer),
            source: "answers",
            required: false,
        });
    }

    let mut missing: Vec<String> = fields
        .iter()
        .filter(|f| f.required && f.value.is_none())
        .map(|f| f.label.clone())
        .collect();
    if !resume_attached {
        missing.push("Resume".to_string());
    }
    let ats = crate::ats::detect(&apply_url, source_kind.as_deref());
    Ok(Pack {
        application_id: id,
        apply_url,
        channel: if apply_email.is_some() { "email" } else { "page" },
        apply_email,
        ats: ats.name,
        tier: ats.tier,
        resume_attached,
        fields,
        ready: missing.is_empty(),
        missing,
    })
}

/// 3.5 → (3, 6): total experience as whole years and the months beyond.
pub fn years_months(years: f64) -> (i64, i64) {
    let total = (years.max(0.0) * 12.0).round() as i64;
    (total / 12, total % 12)
}

/// "Indian citizen" → "Indian": the nationality the candidate's own work
/// authorization answer states, and only that one.
pub fn nationality(authorization: &str) -> Option<String> {
    let a = authorization.to_lowercase();
    let words: Vec<&str> = a.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    // any negation or other status ("not an Indian citizen", "OCI", "visa") means the candidate says it, not MATRIX
    if words.iter().any(|w| matches!(*w, "not" | "non" | "no" | "oci" | "pio" | "visa" | "permit" | "sponsorship" | "nri")) {
        return None;
    }
    (a.contains("indian citizen") || a.contains("citizen of india") || a.contains("indian national")).then(|| "Indian".to_string())
}

/// "30 days" → "30", "2 months" → "60", "Immediate" → "0": the notice
/// period as a number of days, for "Available to join (in days)".
pub fn notice_days(notice: &str) -> Option<String> {
    let n = notice.trim().to_lowercase();
    if n.starts_with("immediate") || n == "0" {
        return Some("0".into());
    }
    let num: f64 = n
        .split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .find(|s| !s.is_empty())?
        .parse()
        .ok()?;
    let days = if n.contains("month") {
        num * 30.0
    } else if n.contains("week") {
        num * 7.0
    } else if n.contains("day") || !n.chars().any(char::is_alphabetic) {
        num
    } else {
        return None;
    };
    Some(format!("{}", days.round() as i64))
}

/// "Gujarat" when the candidate's city is in Gujarat; None otherwise.
pub fn gujarat_state(location: &str) -> Option<String> {
    let l = location.to_lowercase();
    (l.contains("gujarat") || crate::crawler::normalize::is_gujarat(location)).then(|| "Gujarat".to_string())
}

/// Records a status change made by MATRIX (the agent) with a timeline note.
/// No-op when the application already has that status.
pub async fn record_status(
    db: &sqlx::PgPool,
    application_id: Uuid,
    status: &str,
    note: &str,
) -> ApiResult<()> {
    let mut tx = db.begin().await?;
    record_status_in(&mut tx, application_id, status, note).await?;
    tx.commit().await?;
    crate::followups::ensure(db, Some(application_id)).await?;
    Ok(())
}

/// `record_status` inside the caller's transaction, so the application's
/// status commits together with what changed it: a run marked done is never
/// seen (or left, after a crash) with its application not yet "Submitted".
/// Call it before touching the run: the application row first, then the run,
/// the same order as deleting an application (which cascades to its runs).
/// The caller runs `followups::ensure` after committing.
pub async fn record_status_in(
    tx: &mut sqlx::PgConnection,
    application_id: Uuid,
    status: &str,
    note: &str,
) -> ApiResult<()> {
    let current: Option<String> =
        sqlx::query_scalar("SELECT status FROM applications WHERE id = $1 FOR UPDATE")
            .bind(application_id)
            .fetch_optional(&mut *tx)
            .await?;
    if current.as_deref().is_some_and(|c| c != status) {
        sqlx::query(
            "UPDATE applications SET status = $2, updated_at = now(), \
               applied_at = CASE WHEN $2 = 'Submitted' THEN COALESCE(applied_at, now()) ELSE applied_at END \
             WHERE id = $1",
        )
        .bind(application_id)
        .bind(status)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO application_events (application_id, status, note) VALUES ($1, $2, $3)",
        )
        .bind(application_id)
        .bind(status)
        .bind(note)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{gujarat_state, nationality, notice_days, years_months};

    #[test]
    fn experience_and_nationality() {
        assert_eq!(years_months(3.5), (3, 6));
        assert_eq!(years_months(2.0), (2, 0));
        assert_eq!(years_months(0.25), (0, 3));
        assert_eq!(nationality("Indian citizen").as_deref(), Some("Indian"));
        assert_eq!(nationality("Need sponsorship"), None);
        assert_eq!(nationality("Not an Indian citizen; on a work visa"), None);
        assert_eq!(nationality("Yes, I am an Indian citizen").as_deref(), Some("Indian"));
    }

    #[test]
    fn notice_in_days() {
        assert_eq!(notice_days("30 days").as_deref(), Some("30"));
        assert_eq!(notice_days("Immediate").as_deref(), Some("0"));
        assert_eq!(notice_days("2 months").as_deref(), Some("60"));
        assert_eq!(notice_days("3 weeks").as_deref(), Some("21"));
        assert_eq!(notice_days("45").as_deref(), Some("45"));
        assert_eq!(notice_days("Negotiable"), None);
        assert_eq!(notice_days("1.5 months").as_deref(), Some("45"));
    }

    #[test]
    fn state_only_for_gujarat() {
        assert_eq!(gujarat_state("Ahmedabad").as_deref(), Some("Gujarat"));
        assert_eq!(gujarat_state("Vadodara, Gujarat").as_deref(), Some("Gujarat"));
        assert_eq!(gujarat_state("Pune"), None);
        assert_eq!(gujarat_state(""), None);
    }
}
