//! Database rows and the JSON shapes the frontend expects (camelCase,
//! mirroring `src/types/index.ts`).

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

/* ---------------------------------------------------------------- company */

#[derive(Debug, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Company {
    pub id: String,
    pub name: String,
    pub initials: String,
    pub tint: String,
    pub website: String,
    pub career_page_url: String,
    pub career_page_status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub apply_email: Option<String>,
    pub industry: String,
    pub tags: Vec<String>,
    pub presence: String,
    /// The Indian state of the office below; None for companies outside the
    /// directory (an Apply Anywhere employer), where it isn't known.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    pub city: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gujarat_address: Option<String>,
    pub headquarters: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub founded: Option<i32>,
    pub description: String,
    pub sources: serde_json::Value,
    pub verified_on: NaiveDate,
    pub featured: bool,
}

pub const COMPANY_COLUMNS: &str = "id, name, initials, tint, website, career_page_url, career_page_status, industry, tags, \
     presence, state, city, gujarat_address, headquarters, founded, description, sources, verified_on, featured, apply_email";

/* -------------------------------------------------------------------- job */

#[derive(Debug, sqlx::FromRow)]
pub struct JobRow {
    pub id: String,
    pub company_id: String,
    pub title: String,
    pub category: String,
    pub job_type: String,
    pub work_mode: String,
    pub location: String,
    pub experience_min: f64,
    pub experience_max: f64,
    pub experience_stated: bool,
    pub salary_min_lpa: Option<f64>,
    pub salary_max_lpa: Option<f64>,
    pub skills: Vec<String>,
    pub summary: String,
    pub responsibilities: Vec<String>,
    pub source_url: String,
    pub posted_at: DateTime<Utc>,
    pub first_discovered_at: DateTime<Utc>,
    pub last_checked_at: DateTime<Utc>,
    pub status: String,
    pub verification: String,
}

pub const JOB_COLUMNS: &str = "id, company_id, title, category, job_type, work_mode, location, experience_min, experience_max, experience_stated, \
     salary_min_lpa, salary_max_lpa, skills, summary, responsibilities, source_url, posted_at, first_discovered_at, \
     last_checked_at, status, verification";

#[derive(Debug, Serialize, Deserialize, Clone, Copy)]
pub struct Range {
    pub min: f64,
    pub max: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct Salary {
    pub min_lpa: f64,
    pub max_lpa: f64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub company_id: String,
    pub title: String,
    pub category: String,
    #[serde(rename = "type")]
    pub job_type: String,
    pub work_mode: String,
    pub location: String,
    /// `null` when the listing does not state an experience range.
    pub experience: Option<Range>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub salary: Option<Salary>,
    pub skills: Vec<String>,
    pub summary: String,
    pub responsibilities: Vec<String>,
    pub source_url: String,
    pub posted_at: DateTime<Utc>,
    pub first_discovered_at: DateTime<Utc>,
    pub last_checked_at: DateTime<Utc>,
    pub status: String,
    pub verification: String,
}

impl From<JobRow> for Job {
    fn from(r: JobRow) -> Self {
        Job {
            salary: match (r.salary_min_lpa, r.salary_max_lpa) {
                (Some(min_lpa), Some(max_lpa)) => Some(Salary { min_lpa, max_lpa }),
                _ => None,
            },
            id: r.id,
            company_id: r.company_id,
            title: r.title,
            category: r.category,
            job_type: r.job_type,
            work_mode: r.work_mode,
            location: r.location,
            experience: r.experience_stated.then_some(Range {
                min: r.experience_min,
                max: r.experience_max,
            }),
            skills: r.skills,
            summary: r.summary,
            responsibilities: r.responsibilities,
            source_url: r.source_url,
            posted_at: r.posted_at,
            first_discovered_at: r.first_discovered_at,
            last_checked_at: r.last_checked_at,
            status: r.status,
            verification: r.verification,
        }
    }
}

/* -------------------------------------------------------------- candidate */

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Education {
    pub degree: String,
    pub institution: String,
    pub year: String,
}

#[derive(Debug, sqlx::FromRow)]
pub struct ProfileRow {
    pub user_id: Uuid,
    pub full_name: String,
    pub contact_email: String,
    pub phone: String,
    pub headline: Option<String>,
    pub current_location: String,
    pub preferred_locations: Vec<String>,
    pub total_experience_years: f64,
    pub role_title: String,
    pub current_company: Option<String>,
    pub expected_salary_lpa: Option<f64>,
    pub skills: Vec<String>,
    pub preferred_roles: Vec<String>,
    pub education: sqlx::types::Json<Vec<Education>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeFile {
    pub name: String,
    pub size_kb: i64,
    pub uploaded_at: DateTime<Utc>,
    /// pending | parsed | unsupported | failed
    pub parse_status: String,
    /// Skills found in the resume text; copied into the profile only when its skills are empty.
    pub extracted_skills: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub id: Uuid,
    pub full_name: String,
    pub email: String,
    pub phone: String,
    pub current_location: String,
    pub preferred_locations: Vec<String>,
    pub total_experience_years: f64,
    pub current_role: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_company: Option<String>,
    pub expected_salary_lpa: Option<f64>,
    pub skills: Vec<String>,
    pub preferred_roles: Vec<String>,
    pub education: Vec<Education>,
    pub resume: Option<ResumeFile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headline: Option<String>,
}

impl Candidate {
    pub fn from_row(r: ProfileRow, resume: Option<ResumeFile>) -> Self {
        Candidate {
            id: r.user_id,
            full_name: r.full_name,
            email: r.contact_email,
            phone: r.phone,
            current_location: r.current_location,
            preferred_locations: r.preferred_locations,
            total_experience_years: r.total_experience_years,
            current_role: r.role_title,
            current_company: r.current_company,
            expected_salary_lpa: r.expected_salary_lpa,
            skills: r.skills,
            preferred_roles: r.preferred_roles,
            education: r.education.0,
            resume,
            headline: r.headline,
        }
    }
}

/* ----------------------------------------------------------- applications */

pub const APPLICATION_STATUSES: [&str; 7] = [
    "Prepared",
    "Awaiting Approval",
    "Submitted",
    "Under Review",
    "Interview",
    "Rejected",
    "Offer",
];

/// Default timeline notes. Worded as the candidate's own updates: in Phase 2a
/// MATRIX never contacts employers, the candidate records progress.
pub fn status_note(status: &str) -> &'static str {
    match status {
        "Prepared" => "Application workspace created. AI tailoring arrives in a later phase.",
        "Awaiting Approval" => "Marked ready — waiting for your approval.",
        "Submitted" => "You marked this as submitted on the company's career page.",
        "Under Review" => "You noted the application is under review.",
        "Interview" => "You noted an interview with the hiring team.",
        "Rejected" => "You noted the company is moving ahead with other candidates.",
        "Offer" => "You noted an offer from the company.",
        _ => "Status updated.",
    }
}

#[derive(Debug, Serialize)]
pub struct ApplicationEvent {
    pub status: String,
    pub at: DateTime<Utc>,
    pub note: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Application {
    pub id: Uuid,
    pub job_id: String,
    pub company_id: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub applied_at: Option<DateTime<Utc>>,
    pub timeline: Vec<ApplicationEvent>,
    /// Records created by real accounts are not demo data.
    pub is_demo: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub interview_at: Option<DateTime<Utc>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub interview_note: Option<String>,
    /// The latest attempt MATRIX made to send it (table `submissions`):
    /// submitting, submitted_unverified, submitted_verified or failed. None:
    /// MATRIX never sent it. "Submitted" in `status` is the candidate's
    /// tracker; this says what MATRIX can prove.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delivery: Option<String>,
}

/* --------------------------------------------------------------- settings */

#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub email_alerts: bool,
    pub weekly_digest: bool,
    pub min_match_for_alerts: i32,
    /// Consent to AI writing help, which sends profile facts and the job
    /// description to Anthropic (Phase H; off until turned on).
    #[serde(default)]
    pub ai_drafts: bool,
    /// Consent to learn from activity (saved, hidden, ignored jobs) into
    /// `user_facts`. Off until turned on.
    #[serde(default)]
    pub learn_from_activity: bool,
    /// Consent to keep the resume's text (for tailoring). Off until turned on;
    /// otherwise only skill names are kept.
    #[serde(default)]
    pub keep_resume_text: bool,
    /// Consent to keep assistant chats (90 days). Off until turned on;
    /// turning it off deletes them.
    #[serde(default)]
    pub keep_chat_history: bool,
    /// Always true — agents can prepare, only the candidate approves.
    #[sqlx(skip)]
    #[serde(default = "always_true")]
    pub require_approval: bool,
}

fn always_true() -> bool {
    true
}

/* --------------------------------------------------------------- activity */

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub id: String,
    pub kind: &'static str,
    pub title: String,
    pub description: String,
    pub at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub job_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub company_id: Option<String>,
}
