//! Transparent, deterministic match score (server side).
//!
//! The score (0–98) answers "is this a job I'd want, and could get?":
//!
//! - **Relevance, 65.** Skills the job asks for that the candidate has, and
//!   whether the job's title is the candidate's kind of role. Common skills
//!   (Git, Agile, Excel…) weigh less than specific ones, and a short skill
//!   list can't give full marks on its own. A job without listed skills is
//!   judged on its title.
//! - **Experience, 20.** The years the listing asks for.
//! - **Location, 15.** A preferred or current city, or a remote job.
//!
//! Checks then scale the total down: an on-site job in a city the
//! candidate didn't choose (×0.55), a title two or more seniority levels
//! away from the candidate's years (×0.6), such as "Team Lead" for 1 year,
//! and pay well under the candidate's expected salary (×0.75 below 80% of
//! it, ×0.55 below 60%; unknown pay changes nothing).
//!
//! What MATRIX learned from the candidate's activity (only with their
//! consent, see `memory`) moves the result by at most ±10 points, always
//! with a reason they can see and delete.
//!
//! Skills are compared through the shared skill dictionary, so "ReactJS" on a
//! resume matches "React" on a job. Quality is checked against a hand-tagged
//! gold set by `cargo test match_quality` (see docs/IMPROVEMENT-PLAN.md).
//! `src/lib/matching.ts` is the browser copy and must follow any change here.

use std::collections::HashSet;

use serde::Serialize;

use crate::{models::ProfileRow, skills};

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MatchBreakdown {
    pub score: i32,
    pub matched_skills: Vec<String>,
    pub missing_skills: Vec<String>,
    pub location_fit: bool,
    /// under | within | over | unknown (job does not state experience)
    pub experience_fit: &'static str,
    /// The candidate marked this job "not interested".
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub hidden: bool,
    /// below | ok | unknown (no stated pay, or no expected salary)
    pub salary_fit: &'static str,
    /// Why learned preferences moved the score ("You've passed on this company").
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub learned: Vec<String>,
}

/// The parts of a job the score looks at.
pub struct JobFacts<'a> {
    pub title: &'a str,
    pub location: &'a str,
    pub work_mode: &'a str,
    pub skills: &'a [String],
    pub experience: Option<(f64, f64)>,
    /// Stated pay, lakhs per annum (min, max).
    pub salary: Option<(f64, f64)>,
    pub company_id: &'a str,
}

/// Preferences learned from activity (`user_facts`, kind "learned").
#[derive(Default, Clone, Debug)]
pub struct Learned {
    pub avoid_companies: HashSet<String>,
    pub avoid_modes: HashSet<String>,
    pub prefer_mode: Option<String>,
    pub min_salary: Option<f64>,
    /// Kinds of role the candidate keeps hiding or skipping.
    pub avoid_roles: HashSet<String>,
}

/// Most a learned preference moves a score, either way.
pub const LEARNED_CAP: f64 = 10.0;

#[derive(Clone)]
pub struct CandidateFacts {
    skills: HashSet<String>,
    /// `skills` plus what they imply (MySQL → SQL).
    known: HashSet<String>,
    years: f64,
    locations: Vec<String>,
    /// The candidate chose these places (preferred locations). When only
    /// their current city is known, other cities aren't marked down.
    locations_stated: bool,
    /// Role concepts from preferred roles and the current role.
    roles: HashSet<String>,
    /// The role phrases themselves, lowercased.
    role_phrases: Vec<String>,
    /// Kinds of role the candidate saved or applied to.
    liked: HashSet<String>,
    /// Kinds of role the candidate marked "not interested" (and never
    /// stated, saved or applied to).
    disliked: HashSet<String>,
    /// Expected salary, lakhs per annum.
    expected_salary: Option<f64>,
    learned: Learned,
}

impl CandidateFacts {
    pub fn new<S: AsRef<str>>(skill_list: &[S], years: f64, locations: &[S], roles: &[S]) -> Self {
        // "Final-year B.Tech student" says where someone studies, not the job
        // they want: only the kinds of role it names count ("B.Tech, React
        // developer" still counts as frontend).
        let (student, job_roles): (Vec<String>, Vec<String>) = roles
            .iter()
            .map(|r| r.as_ref().trim().to_lowercase())
            .filter(|r| !r.is_empty())
            .partition(|r| is_study_status(r));
        let role_phrases = job_roles;
        let student_kinds: HashSet<String> = student.iter().flat_map(|r| role_kinds(r)).collect();
        let skill_keys: HashSet<String> = skill_list.iter().map(|s| skills::key(s.as_ref())).collect();
        Self {
            known: skills::with_implied(&skill_keys),
            skills: skill_keys,
            years,
            locations: locations
                .iter()
                .map(|l| l.as_ref().trim().to_lowercase())
                .filter(|l| !l.is_empty())
                .collect(),
            roles: role_phrases.iter().flat_map(|r| concepts(r)).chain(student_kinds).collect(),
            role_phrases,
            locations_stated: true,
            liked: HashSet::new(),
            disliked: HashSet::new(),
            expected_salary: None,
            learned: Learned::default(),
        }
    }

    pub fn with_salary(mut self, expected_lpa: Option<f64>) -> Self {
        self.expected_salary = expected_lpa.filter(|s| *s > 0.0);
        self
    }

    /// Learned preferences; learned role kinds to avoid join the disliked
    /// ones (still never a kind the candidate stated, saved or applied to).
    pub fn with_learned(mut self, mut learned: Learned, avoid_roles: &[String]) -> Self {
        learned.avoid_roles =
            avoid_roles.iter().map(|r| r.to_lowercase()).filter(|k| !self.roles.contains(k) && !self.liked.contains(k)).collect();
        self.learned = learned;
        self
    }

    pub fn from_profile(p: &ProfileRow) -> Self {
        Self::from_profile_with_roles(p, &[])
    }

    /// The profile plus a career goal's target role.
    pub fn from_profile_with_target(p: &ProfileRow, target_role: &str) -> Self {
        Self::from_profile_with_roles(p, &[target_role.to_string()])
    }

    fn from_profile_with_roles(p: &ProfileRow, extra: &[String]) -> Self {
        let mut locations = p.preferred_locations.clone();
        locations.push(p.current_location.clone());
        let mut roles = p.preferred_roles.clone();
        roles.push(p.role_title.clone());
        roles.extend(extra.iter().cloned());
        let mut facts = Self::new(&p.skills, p.total_experience_years, &locations, &roles).with_salary(p.expected_salary_lpa);
        facts.locations_stated = p.preferred_locations.iter().any(|l| !l.trim().is_empty());
        facts
    }

    /// Adds skills found on the resume. The agent's drafts may name any skill
    /// from the profile or the resume, so the score counts the same set.
    pub fn with_resume_skills(mut self, resume: &[String]) -> Self {
        self.skills.extend(resume.iter().map(|s| skills::key(s)));
        self.known = skills::with_implied(&self.skills);
        self
    }

    /// What the candidate did: titles of jobs they saved or applied to (their
    /// real interests count like a related role) and of jobs they marked
    /// "not interested" (similar jobs score lower, unless the candidate
    /// stated, saved or applied to that kind of role).
    pub fn with_history<S: AsRef<str>>(mut self, liked_titles: &[S], hidden_titles: &[S]) -> Self {
        self.liked = liked_titles.iter().flat_map(|t| role_kinds(t.as_ref())).collect();
        self.disliked = hidden_titles
            .iter()
            .flat_map(|t| role_kinds(t.as_ref()))
            .filter(|k| !self.roles.contains(k) && !self.liked.contains(k))
            .collect();
        self
    }
}

/// Everything the score knows about a candidate: profile, resume skills,
/// and the jobs they saved, applied to or hid.
pub async fn load_facts(db: &sqlx::PgPool, p: &ProfileRow) -> sqlx::Result<CandidateFacts> {
    let resume = resume_skills(db, p.user_id).await?;
    let liked: Vec<String> = sqlx::query_scalar(
        "SELECT title FROM jobs WHERE id IN ( \
           SELECT job_id FROM saved_jobs WHERE user_id = $1 UNION SELECT job_id FROM applications WHERE user_id = $1)",
    )
    .bind(p.user_id)
    .fetch_all(db)
    .await?;
    let hidden: Vec<String> =
        sqlx::query_scalar("SELECT j.title FROM jobs j JOIN hidden_jobs h ON h.job_id = j.id WHERE h.user_id = $1")
            .bind(p.user_id)
            .fetch_all(db)
            .await?;
    // A career goal's target role counts like a preferred role.
    let target: Option<String> = sqlx::query_scalar(
        "SELECT value #>> '{}' FROM user_facts WHERE user_id = $1 AND kind = 'goal' AND key = 'target_role' AND valid_to IS NULL",
    )
    .bind(p.user_id)
    .fetch_optional(db)
    .await?
    .flatten();
    let facts = match target.filter(|t| !t.trim().is_empty()) {
        Some(t) => CandidateFacts::from_profile_with_target(p, &t),
        None => CandidateFacts::from_profile(p),
    };
    let facts = facts.with_resume_skills(&resume).with_history(&liked, &hidden);
    // Learned preferences count only while the candidate lets MATRIX learn.
    let learning: bool = sqlx::query_scalar("SELECT learn_from_activity FROM user_settings WHERE user_id = $1")
        .bind(p.user_id)
        .fetch_optional(db)
        .await?
        .unwrap_or(false);
    if !learning {
        return Ok(facts);
    }
    let rows: Vec<(String, serde_json::Value)> =
        sqlx::query_as("SELECT key, value FROM user_facts WHERE user_id = $1 AND kind = 'learned' AND valid_to IS NULL")
            .bind(p.user_id)
            .fetch_all(db)
            .await?;
    let list = |v: &serde_json::Value| -> Vec<String> {
        v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default()
    };
    let mut learned = Learned::default();
    let mut avoid_roles = Vec::new();
    for (key, value) in &rows {
        match key.as_str() {
            "avoid_company" => {
                learned.avoid_companies = value
                    .as_array()
                    .map(|a| a.iter().filter_map(|x| x["id"].as_str().or(x.as_str()).map(str::to_string)).collect())
                    .unwrap_or_default()
            }
            "avoid_mode" => learned.avoid_modes = list(value).into_iter().collect(),
            "prefers_mode" => learned.prefer_mode = value.as_str().map(str::to_string),
            "min_salary_lpa" => learned.min_salary = value.as_f64(),
            "avoid_role" => avoid_roles = list(value),
            _ => {}
        }
    }
    Ok(facts.with_learned(learned, &avoid_roles))
}

/// Jobs the candidate marked "not interested".
pub async fn hidden_ids(db: &sqlx::PgPool, user_id: uuid::Uuid) -> sqlx::Result<HashSet<String>> {
    Ok(sqlx::query_scalar::<_, String>("SELECT job_id FROM hidden_jobs WHERE user_id = $1")
        .bind(user_id)
        .fetch_all(db)
        .await?
        .into_iter()
        .collect())
}

/// Skills read from the candidate's resume (empty without one).
pub async fn resume_skills(db: &sqlx::PgPool, user_id: uuid::Uuid) -> sqlx::Result<Vec<String>> {
    Ok(sqlx::query_scalar("SELECT extracted_skills FROM resumes WHERE user_id = $1")
        .bind(user_id)
        .fetch_optional(db)
        .await?
        .unwrap_or_default())
}

/* ----------------------------------------------------------------- skills */

/// How much a skill says about fit. Skills most jobs list say little.
fn weight(key: &str) -> f64 {
    match key {
        "agile" | "git" | "jira" | "excel" | "networking" | "stakeholder management" | "project management"
        | "requirements" => 0.35,
        "html" | "css" | "sql" | "rest apis" | "linux" => 0.6,
        _ => 1.0,
    }
}

/// Weight added to the job's side, so a short list can't give full marks:
/// matching the one skill a job lists gives half of the skill share.
const SKILL_SMOOTHING: f64 = 1.0;

/* ------------------------------------------------------------------ roles */

/// Words and phrases that name the same kind of role, mapped to one concept.
const ROLE_CONCEPTS: &[(&str, &[&str])] = &[
    ("frontend", &["frontend", "front end", "front-end", "react", "reactjs", "angular", "vue", "ui developer"]),
    ("backend", &["backend", "back end", "back-end"]),
    ("fullstack", &["fullstack", "full stack", "full-stack", "mern", "mean"]),
    ("node", &["node", "nodejs", "node.js"]),
    ("java", &["java", "spring"]),
    ("python", &["python", "django"]),
    ("php", &["php", "laravel", "wordpress"]),
    ("dotnet", &[".net", "dotnet", "c#"]),
    ("golang", &["golang", "go developer"]),
    ("mobile", &["mobile", "android", "ios", "flutter", "react native"]),
    ("qa", &["qa", "quality assurance", "quality analyst", "tester", "testing", "test", "sdet", "verification"]),
    ("devops", &["devops", "cloud", "sre", "site reliability", "infrastructure", "infra"]),
    ("ai", &["ai", "ml", "machine learning", "data scientist", "llm", "genai", "deep learning", "nlp"]),
    ("data", &["data engineer", "data engineering", "etl"]),
    ("embedded", &["embedded", "firmware"]),
    ("hardware", &["hardware", "pcb", "schematic"]),
    ("mechanical", &["mechanical", "mcad", "draftsman"]),
    ("design", &["designer", "ui/ux", "ux", "graphic", "design"]),
    ("analyst", &["business analyst", "analyst"]),
    ("product", &["product manager", "product management", "product owner"]),
    ("project", &["project manager", "project coordinator", "delivery manager", "scrum master"]),
    ("sales", &["sales", "business development", "bde", "bdm", "account executive", "account manager", "sdr", "inside sales"]),
    ("marketing", &["marketing", "seo", "social media", "ppc", "performance marketer", "demand generation", "growth"]),
    ("content", &["content", "writer", "copywriter"]),
    ("recruiting", &["recruiter", "recruitment", "talent acquisition", "hiring"]),
    ("hr", &["hr", "human resources", "people operations"]),
    ("finance", &["accountant", "accounts", "finance", "billing", "revenue"]),
    ("support", &["support", "helpdesk", "system administrator", "system admin", "sysadmin"]),
    ("security", &["security", "soc"]),
    ("erp", &["d365", "dynamics", "odoo", "netsuite", "sap", "salesforce", "sharepoint", "power platform"]),
];

/// Kinds of role close enough that one is a fair fit for the other
/// (half the credit of the same kind).
const RELATED_ROLES: &[(&str, &str)] = &[
    ("frontend", "fullstack"),
    ("backend", "fullstack"),
    ("node", "fullstack"),
    ("node", "backend"),
    ("java", "backend"),
    ("python", "backend"),
    ("php", "backend"),
    ("dotnet", "backend"),
    ("golang", "backend"),
    ("frontend", "design"),
    ("ai", "data"),
    ("ai", "python"),
    ("devops", "support"),
    ("devops", "security"),
    ("recruiting", "hr"),
    ("sales", "marketing"),
    ("marketing", "content"),
    ("analyst", "product"),
    ("product", "project"),
    ("embedded", "hardware"),
];

/// The known kinds of role a title names (concepts from `ROLE_CONCEPTS`
/// only, not leftover words), for learning from what the candidate does.
pub(crate) fn role_kinds(text: &str) -> HashSet<String> {
    concepts(text).into_iter().filter(|c| ROLE_CONCEPTS.iter().any(|(k, _)| k == c)).collect()
}

fn related(a: &HashSet<String>, b: &HashSet<String>) -> bool {
    RELATED_ROLES.iter().any(|(x, y)| {
        (a.contains(*x) && b.contains(*y)) || (a.contains(*y) && b.contains(*x))
    })
}

/// Words that say nothing about the kind of role.
const ROLE_STOP: &[&str] = &[
    "developer", "engineer", "executive", "specialist", "senior", "sr", "junior", "jr", "lead", "manager",
    "intern", "trainee", "fresher", "the", "and", "of", "for", "with", "in", "i", "ii", "iii", "team", "principal",
    "head", "officer", "associate", "consultant", "expert", "job", "opening", "software", "it", "level", "l1",
    "l2", "l3", "staff", "assistant", "deputy", "group", "global", "india", "international", "domestic", "us",
    "shift", "remote", "hybrid", "onsite", "candidate", "position", "role",
];

/// The role concepts a title or role phrase names.
pub(crate) fn concepts(text: &str) -> HashSet<String> {
    let lower = format!(" {} ", text.to_lowercase().replace(['(', ')', ',', '|', '–', '—', '&'], " "));
    let mut out = HashSet::new();
    let mut used: HashSet<&str> = HashSet::new();
    for (concept, words) in ROLE_CONCEPTS {
        for w in *words {
            let found = lower.match_indices(w).any(|(i, _)| {
                let before = lower[..i].chars().next_back().is_none_or(|c| !c.is_alphanumeric());
                let after = lower[i + w.len()..].chars().next().is_none_or(|c| !c.is_alphanumeric());
                before && after
            });
            if found {
                out.insert(concept.to_string());
                used.extend(w.split(|c: char| !c.is_alphanumeric()));
            }
        }
    }
    // Other telling words count as themselves ("procurement", "compliance").
    for w in lower.split(|c: char| !c.is_alphanumeric()) {
        if w.len() > 3 && !ROLE_STOP.contains(&w) && !used.contains(w) {
            out.insert(w.to_string());
        }
    }
    out
}

/// A role phrase that is a study status, not a job: "Final-year B.Tech
/// (Computer Engineering)", "MCA student", "Fresher".
pub(crate) fn is_study_status(phrase: &str) -> bool {
    let t = format!(" {} ", phrase.to_lowercase().replace(|c: char| !c.is_alphanumeric(), " ").split_whitespace().collect::<Vec<_>>().join(" "));
    const WORDS: &[&str] = &[
        "student", "students", "fresher", "freshers", "pursuing", "undergraduate", "undergrad", "btech", "mtech", "b tech", "m tech",
        "be", "b e", "me", "bsc", "b sc", "msc", "m sc", "bca", "mca", "bcom", "b com", "bba", "bachelor", "bachelors", "diploma",
        "degree", "semester", "final year", "college", "university",
    ];
    WORDS.iter().any(|w| t.contains(&format!(" {w} ")))
}

/* -------------------------------------------------------------- seniority */

/// Seniority a title states: 0 intern/fresher, 1 junior, 2 senior or
/// manager, 3 lead, principal, head or director. None when it doesn't say.
pub(crate) fn title_level(title: &str) -> Option<i32> {
    let t = format!(" {} ", title.to_lowercase().replace(|c: char| !c.is_alphanumeric(), " "));
    let any = |ws: &[&str]| ws.iter().any(|w| t.contains(&format!(" {w} ")));
    if any(&["intern", "internship", "trainee", "fresher", "freshers", "apprentice", "graduate"]) {
        Some(0)
    } else if any(&["head", "director", "principal", "vp", "chief", "architect"]) || t.contains(" team lead") || t.contains(" tech lead") || t.contains(" lead ") && !t.contains("lead generation") {
        Some(3)
    } else if any(&["senior", "sr", "manager", "sme"]) {
        Some(2)
    } else if any(&["junior", "jr", "associate"]) {
        Some(1)
    } else {
        None
    }
}

/// The candidate's level on the same scale, from total years.
fn years_level(years: f64) -> i32 {
    match years {
        y if y < 1.0 => 0,
        y if y < 4.0 => 1,
        y if y < 8.0 => 2,
        _ => 3,
    }
}

/* ------------------------------------------------------------------ score */

pub fn score(c: &CandidateFacts, job: &JobFacts) -> MatchBreakdown {
    // Skills: weighted share of what the job asks for.
    // A skill implied by one the candidate has counts (MySQL for SQL); a close
    // alternative counts for half (Angular for React) and stays "missing".
    let (matched, missing): (Vec<String>, Vec<String>) = job
        .skills
        .iter()
        .cloned()
        .partition(|s| c.known.contains(&skills::key(s)));
    let total_w: f64 = job.skills.iter().map(|s| weight(&skills::key(s))).sum();
    let matched_w: f64 = matched.iter().map(|s| weight(&skills::key(s))).sum();
    let similar_w: f64 = missing
        .iter()
        .map(|s| skills::key(s))
        .filter(|k| skills::has_similar(&c.known, k))
        .map(|k| 0.5 * weight(&k))
        .sum();
    let skill_fit = (!job.skills.is_empty()).then(|| (matched_w + similar_w) / (total_w + SKILL_SMOOTHING));

    // Role: is the title the candidate's kind of role?
    let title = job.title.to_lowercase();
    let job_roles = concepts(job.title);
    let role_fit = if c.roles.is_empty() && c.liked.is_empty() {
        None
    } else if c.role_phrases.iter().any(|r| title.contains(r.as_str())) {
        Some(1.0)
    } else {
        Some(if !job_roles.is_disjoint(&c.roles) {
            0.85
        } else if !job_roles.is_disjoint(&c.liked) {
            0.6
        } else if related(&job_roles, &c.roles) {
            0.45
        } else {
            0.0
        })
    };
    // A kind of role the candidate marked "not interested", and never chose.
    let dislike_factor = if !job_roles.is_disjoint(&c.disliked) && job_roles.is_disjoint(&c.roles) && job_roles.is_disjoint(&c.liked) {
        0.7
    } else {
        1.0
    };
    let relevance = match (skill_fit, role_fit) {
        (Some(s), Some(r)) => 0.6 * s + 0.4 * r,
        (Some(s), None) => s,
        (None, Some(r)) => 0.8 * r,
        (None, None) => 0.3,
    };
    // Not the candidate's field: location and experience alone don't make a match.
    let field_factor = if relevance < 0.1 { 0.6 } else { 1.0 };

    // Experience. A title that says intern/fresher outranks a range read off
    // the page ("Sales Intern", "5+ years" from the company's blurb).
    let level = title_level(job.title);
    let experience = match (level, job.experience) {
        (Some(0), Some((min, _))) if min > 1.0 => Some((0.0, 1.0)),
        (_, e) => e,
    };
    let cand_level = years_level(c.years);
    let (mut experience_fit, exp_pts) = match experience {
        None => ("unknown", 0.7),
        Some((min, _)) if c.years < min => ("under", if min - c.years <= 1.0 { 0.6 } else { 0.15 }),
        Some((_, max)) if c.years > max + 0.5 => ("over", if c.years - max <= 3.0 { 0.7 } else { 0.3 }),
        Some(_) => ("within", 1.0),
    };
    let level_gap = level.map(|l| l - cand_level).unwrap_or(0);
    if experience_fit == "unknown" && level_gap != 0 {
        experience_fit = if level_gap > 0 { "under" } else { "over" };
    }
    let exp_pts = if experience.is_none() && level_gap.abs() == 1 { 0.5 } else { exp_pts };

    // Location.
    let loc = job.location.to_lowercase();
    let remote = job.work_mode == "Remote";
    let location_fit = remote || c.locations.iter().any(|p| loc.contains(p.as_str()));
    let unknown_place = loc.trim().is_empty() || loc.contains("not stated");
    let (loc_pts, loc_factor) = if location_fit {
        (1.0, 1.0)
    } else if c.locations.is_empty() || unknown_place || !c.locations_stated {
        (0.6, 1.0)
    } else {
        (0.0, 0.55)
    };

    let seniority_factor = if level_gap.abs() >= 2 { 0.6 } else { 1.0 };

    // Pay: only when both the job and the candidate state it.
    let (salary_fit, salary_factor) = match (job.salary, c.expected_salary) {
        (Some((_, max)), Some(exp)) if max > 0.0 && max < 0.6 * exp => ("below", 0.55),
        (Some((_, max)), Some(exp)) if max > 0.0 && max < 0.8 * exp => ("below", 0.75),
        (Some((_, max)), Some(_)) if max > 0.0 => ("ok", 1.0),
        _ => ("unknown", 1.0),
    };
    let raw = (65.0 * relevance + 20.0 * exp_pts + 15.0 * loc_pts)
        * loc_factor
        * seniority_factor
        * field_factor
        * dislike_factor
        * salary_factor;

    // Learned preferences: a bounded nudge, each with a reason.
    let avoided_role = c.learned.avoid_roles.iter().find(|k| job_roles.contains(*k)).cloned();
    let (adjust, learned) = learned_adjustment(&c.learned, job, location_fit && !remote, avoided_role.as_deref());
    MatchBreakdown {
        score: (raw + adjust).round().clamp(0.0, 98.0) as i32,
        matched_skills: matched,
        missing_skills: missing,
        location_fit,
        experience_fit,
        hidden: false,
        salary_fit,
        learned,
    }
}

/// Points (at most ±LEARNED_CAP) and reasons from learned preferences.
/// `stated_place`: the job is in a city the candidate chose, which beats
/// any learned dislike of on-site work.
fn learned_adjustment(l: &Learned, job: &JobFacts, stated_place: bool, avoided_role: Option<&str>) -> (f64, Vec<String>) {
    let mut pts: f64 = 0.0;
    let mut why = Vec::new();
    if let Some(kind) = avoided_role {
        pts -= 8.0;
        why.push(format!("You often pass on {kind} roles"));
    }
    if !job.company_id.is_empty() && l.avoid_companies.contains(job.company_id) {
        pts -= 10.0;
        why.push("You've passed on this company before".to_string());
    }
    if l.prefer_mode.as_deref() == Some(job.work_mode) {
        pts += 4.0;
        why.push(format!("You tend to go for {} jobs", job.work_mode.to_lowercase()));
    } else if l.avoid_modes.contains(job.work_mode) && !stated_place {
        pts -= 6.0;
        why.push(format!("You often pass on {} jobs", job.work_mode.to_lowercase()));
    }
    if let (Some(min), Some((_, max))) = (l.min_salary, job.salary) {
        if max > 0.0 && max < min {
            pts -= 6.0;
            why.push(format!("Pays up to {max:.0} LPA; you've passed on jobs paying under {min:.0}"));
        }
    }
    (pts.clamp(-LEARNED_CAP, LEARNED_CAP), why)
}

#[cfg(test)]
#[path = "matching_eval.rs"]
mod eval;

#[cfg(test)]
mod tests {
    use super::*;

    fn cand() -> CandidateFacts {
        CandidateFacts::new(&["reactjs", "TypeScript", "node"], 3.0, &["vadodara"], &["frontend engineer"])
    }

    fn job<'a>(title: &'a str, location: &'a str, skills: &'a [String], experience: Option<(f64, f64)>) -> JobFacts<'a> {
        JobFacts { title, location, work_mode: "On-site", skills, experience, salary: None, company_id: "acme" }
    }

    #[test]
    fn salary_well_under_expectation_scores_lower() {
        let skills = vec!["React".to_string(), "TypeScript".to_string()];
        let c = cand().with_salary(Some(10.0));
        let base = score(&c, &job("Frontend Engineer", "Vadodara", &skills, Some((2.0, 5.0))));
        assert_eq!(base.salary_fit, "unknown");
        let ok = score(&c, &JobFacts { salary: Some((8.0, 12.0)), ..job("Frontend Engineer", "Vadodara", &skills, Some((2.0, 5.0))) });
        let low = score(&c, &JobFacts { salary: Some((5.0, 7.0)), ..job("Frontend Engineer", "Vadodara", &skills, Some((2.0, 5.0))) });
        let very_low = score(&c, &JobFacts { salary: Some((3.0, 5.0)), ..job("Frontend Engineer", "Vadodara", &skills, Some((2.0, 5.0))) });
        assert_eq!((ok.score, ok.salary_fit), (base.score, "ok"));
        assert!(low.score < ok.score && very_low.score < low.score, "{} {} {}", ok.score, low.score, very_low.score);
        // no expected salary: pay changes nothing
        assert_eq!(score(&cand(), &JobFacts { salary: Some((3.0, 5.0)), ..job("Frontend Engineer", "Vadodara", &skills, Some((2.0, 5.0))) }).score, base.score);
    }

    #[test]
    fn learned_preferences_move_scores_at_most_ten_points() {
        let skills = vec!["React".to_string(), "TypeScript".to_string()];
        let mk = || JobFacts { salary: Some((3.0, 4.0)), company_id: "acme", work_mode: "On-site", ..job("Sales Frontend Engineer", "Pune", &skills, Some((2.0, 5.0))) };
        let plain = score(&cand(), &mk());
        let l = Learned {
            avoid_companies: ["acme".to_string()].into(),
            avoid_modes: ["On-site".to_string()].into(),
            prefer_mode: None,
            min_salary: Some(9.0),
            avoid_roles: HashSet::new(),
        };
        let hit = score(&cand().with_learned(l, &["sales".to_string()]), &mk());
        assert!(hit.learned.len() >= 3, "{:?}", hit.learned);
        assert!(plain.score - hit.score <= LEARNED_CAP as i32, "{} vs {}", plain.score, hit.score);
        assert!(hit.score < plain.score);
        let boost = Learned { prefer_mode: Some("Remote".into()), ..Learned::default() };
        let r = score(&cand().with_learned(boost, &[]), &JobFacts { work_mode: "Remote", ..mk() });
        let r0 = score(&cand(), &JobFacts { work_mode: "Remote", ..mk() });
        assert!(r.score > r0.score && r.score - r0.score <= LEARNED_CAP as i32);
    }

    #[test]
    fn full_fit_scores_high() {
        let skills = vec!["React".to_string(), "TypeScript".to_string()];
        let m = score(&cand(), &job("Frontend Engineer", "Vadodara", &skills, Some((2.0, 5.0))));
        assert_eq!(m.matched_skills.len(), 2);
        assert_eq!(m.experience_fit, "within");
        assert!(m.location_fit);
        assert!(m.score >= 85, "{}", m.score);
    }

    #[test]
    fn unrelated_job_elsewhere_scores_low() {
        let m = score(&cand(), &job("Procurement Executive", "Pune", &[], None));
        assert_eq!(m.experience_fit, "unknown");
        assert!(m.score < 20, "{}", m.score);
    }

    #[test]
    fn one_common_skill_is_not_a_match() {
        // "Group Accountant" listing only Excel, for someone who lists Excel.
        let c = CandidateFacts::new(&["Recruitment", "Excel"], 1.5, &["Vadodara"], &["Recruiter"]);
        let skills = vec!["Excel".to_string()];
        let m = score(&c, &job("Group Accountant", "Vadodara", &skills, None));
        assert!(m.score < 50, "{}", m.score);
    }

    #[test]
    fn wrong_city_and_seniority_scale_down() {
        let skills = vec!["React".to_string(), "TypeScript".to_string()];
        let here = score(&cand(), &job("Frontend Engineer", "Vadodara", &skills, Some((2.0, 5.0)))).score;
        let away = score(&cand(), &job("Frontend Engineer", "Pune", &skills, Some((2.0, 5.0)))).score;
        let lead = score(&cand(), &job("Head of Frontend Engineering", "Vadodara", &skills, None)).score;
        assert!(away < here * 2 / 3, "{away} vs {here}");
        assert!(lead < here * 2 / 3, "{lead} vs {here}");
        let remote = JobFacts { work_mode: "Remote", ..job("Frontend Engineer", "Pune", &skills, Some((2.0, 5.0))) };
        assert!(score(&cand(), &remote).location_fit);
    }

    #[test]
    fn related_titles_share_a_concept() {
        let c = CandidateFacts::new(&["Selenium"], 3.0, &["Vadodara"], &["QA Engineer"]);
        let m = score(&c, &job("Software Verification Engineer - (System Testing Engineer)", "Vadodara", &[], None));
        assert!(m.score >= 60, "{}", m.score);
        assert!(concepts("Talent Acquisition Specialist").contains("recruiting"));
        assert!(!concepts("Lead Generation Executive").contains("recruiting"));
    }

    #[test]
    fn implied_skills_match_and_similar_ones_half() {
        let c = CandidateFacts::new(&["MySQL", "Angular"], 3.0, &["Vadodara"], &["Frontend Developer"]);
        let skills = vec!["SQL".to_string(), "React".to_string(), "Kafka".to_string()];
        let m = score(&c, &job("Frontend Developer", "Vadodara", &skills, None));
        assert_eq!(m.matched_skills, vec!["SQL"]);
        assert_eq!(m.missing_skills, vec!["React", "Kafka"]);
        let without = CandidateFacts::new(&["MySQL"], 3.0, &["Vadodara"], &["Frontend Developer"]);
        assert!(m.score > score(&without, &job("Frontend Developer", "Vadodara", &skills, None)).score);
    }

    #[test]
    fn history_teaches_interests() {
        let base = || CandidateFacts::new(&["Excel"], 2.0, &["Ahmedabad"], &["Business Analyst"]);
        let qa = job("QA Engineer", "Ahmedabad", &[], None);
        let plain = score(&base(), &qa).score;
        let liked = score(&base().with_history(&["Software Test Engineer"], &[]), &qa).score;
        assert!(liked > plain, "{liked} vs {plain}");
        let sales = job("Business Development Executive", "Ahmedabad", &[], None);
        let before = score(&base(), &sales).score;
        let after = score(&base().with_history(&[] as &[&str], &["Sales Executive"]), &sales).score;
        assert!(after < before, "{after} vs {before}");
        // Hiding one analyst job doesn't lower the analyst roles the candidate asked for.
        let ba = job("Senior Business Analyst", "Ahmedabad", &[], None);
        let hid = base().with_history(&[] as &[&str], &["Business Analyst - Retail"]);
        assert_eq!(score(&hid, &ba).score, score(&base(), &ba).score);
    }

    #[test]
    fn title_levels() {
        assert_eq!(title_level("Sales Intern"), Some(0));
        assert_eq!(title_level("Sr. QA Engineer"), Some(2));
        assert_eq!(title_level("Team Lead - Talent Acquisition"), Some(3));
        assert_eq!(title_level("Lead Generation Executive"), None);
        assert_eq!(title_level("Business Development Manager"), Some(2));
        assert_eq!(title_level("React Js Developer"), None);
    }

    #[test]
    fn intern_title_overrides_page_experience() {
        let c = CandidateFacts::new(&["Lead Generation"], 0.0, &["Ahmedabad"], &["Sales"]);
        let skills = vec!["Lead Generation".to_string()];
        let m = score(&c, &job("Sales Intern", "Ahmedabad", &skills, Some((5.0, 30.0))));
        assert_eq!(m.experience_fit, "within");
    }

    #[test]
    fn a_study_status_is_not_a_job_role() {
        for p in ["Final-year B.Tech (Computer Engineering)", "MCA student", "Fresher", "B.E. final year", "Pursuing BCA", "BSc IT, 3rd semester"] {
            assert!(is_study_status(p), "{p}");
        }
        for p in ["Frontend Engineer", "Software Developer", "Business Analyst", "Data Engineer"] {
            assert!(!is_study_status(p), "{p}");
        }
        let skills: Vec<String> = ["SQL", "Python", "dbt", "Snowflake"].iter().map(|s| s.to_string()).collect();
        let mine = ["React", "TypeScript", "Node.js", "SQL", "Python", "Git"];
        let data_job = job("Junior Data Engineer", "Vadodara", &skills, Some((0.0, 2.0)));
        let student = CandidateFacts::new(&mine, 0.0, &["vadodara"], &["Final-year B.Tech (Computer Engineering)"]);
        let no_role = CandidateFacts::new(&mine, 0.0, &["vadodara"], &[] as &[&str]);
        // The degree neither helps nor sinks the score: it is not a role.
        assert_eq!(score(&student, &data_job).score, score(&no_role, &data_job).score);
        assert!(score(&student, &data_job).score >= 50, "{}", score(&student, &data_job).score);
        // A role named next to the degree still counts.
        let react: Vec<String> = vec!["React".into(), "TypeScript".into()];
        let fe_job = job("React Developer", "Vadodara", &react, Some((0.0, 1.0)));
        let aspiring = CandidateFacts::new(&mine, 0.0, &["vadodara"], &["B.Tech student, React developer"]);
        assert!(score(&aspiring, &fe_job).score > score(&student, &fe_job).score);
        // A senior role is still not a fit for a fresher.
        let senior = job("Senior Full-Stack Developer", "Vadodara", &react, Some((5.0, 8.0)));
        assert!(score(&student, &senior).score < 45, "{}", score(&student, &senior).score);
    }

    #[test]
    fn a_current_city_alone_does_not_rule_out_other_cities() {
        let skills = vec!["React".to_string(), "TypeScript".to_string()];
        let elsewhere = job("Frontend Engineer", "Ahmedabad", &skills, Some((2.0, 5.0)));
        let chose = cand();
        let mut only_lives_there = cand();
        only_lives_there.locations_stated = false;
        let (a, b) = (score(&chose, &elsewhere), score(&only_lives_there, &elsewhere));
        assert!(!a.location_fit && !b.location_fit);
        assert!(b.score > a.score, "{} vs {}", b.score, a.score);
        // Their own city still counts in their favour.
        let home = job("Frontend Engineer", "Vadodara", &skills, Some((2.0, 5.0)));
        assert!(score(&only_lives_there, &home).score > b.score);
    }
}
