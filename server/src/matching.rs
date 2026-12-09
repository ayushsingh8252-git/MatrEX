//! Transparent, deterministic match score (server side).
//!
//! Weights: skills 60 · experience 20 · location 10 · role 10. Skills are
//! compared through the shared skill dictionary, so "ReactJS" on a resume
//! matches "React" on a job. The future Job Matching Agent will return the
//! same `MatchBreakdown` shape.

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
}

/// The parts of a job the score looks at.
pub struct JobFacts<'a> {
    pub title: &'a str,
    pub location: &'a str,
    pub work_mode: &'a str,
    pub skills: &'a [String],
    pub experience: Option<(f64, f64)>,
}

pub struct CandidateFacts {
    skills: HashSet<String>,
    years: f64,
    locations: Vec<String>,
    roles: Vec<String>,
}

impl CandidateFacts {
    pub fn from_profile(p: &ProfileRow) -> Self {
        Self {
            skills: p.skills.iter().map(|s| skills::key(s)).collect(),
            years: p.total_experience_years,
            locations: p
                .preferred_locations
                .iter()
                .map(|l| l.to_lowercase())
                .collect(),
            roles: p.preferred_roles.iter().map(|r| r.to_lowercase()).collect(),
        }
    }

    /// Adds skills found on the resume. The agent's drafts may name any skill
    /// from the profile or the resume, so the score counts the same set.
    pub fn with_resume_skills(mut self, resume: &[String]) -> Self {
        self.skills.extend(resume.iter().map(|s| skills::key(s)));
        self
    }
}

/// Skills read from the candidate's resume (empty without one).
pub async fn resume_skills(db: &sqlx::PgPool, user_id: uuid::Uuid) -> sqlx::Result<Vec<String>> {
    Ok(sqlx::query_scalar("SELECT extracted_skills FROM resumes WHERE user_id = $1")
        .bind(user_id)
        .fetch_optional(db)
        .await?
        .unwrap_or_default())
}

pub fn score(c: &CandidateFacts, job: &JobFacts) -> MatchBreakdown {
    let (matched, missing): (Vec<String>, Vec<String>) = job
        .skills
        .iter()
        .cloned()
        .partition(|s| c.skills.contains(&skills::key(s)));
    let skill_pts = if job.skills.is_empty() {
        0.0
    } else {
        matched.len() as f64 / job.skills.len() as f64 * 60.0
    };

    let (experience_fit, exp_pts) = match job.experience {
        None => ("unknown", 14.0),
        Some((min, _)) if c.years < min => ("under", if min - c.years <= 1.0 { 12.0 } else { 4.0 }),
        Some((_, max)) if c.years > max + 0.5 => {
            ("over", if c.years - max <= 3.0 { 14.0 } else { 6.0 })
        }
        Some(_) => ("within", 20.0),
    };

    let loc = job.location.to_lowercase();
    let location_fit = c.locations.iter().any(|p| loc.contains(p.as_str()))
        || (job.work_mode == "Remote" && c.locations.iter().any(|p| p == "remote"));
    let loc_pts = if location_fit { 10.0 } else { 3.0 };

    let title = job.title.to_lowercase();
    let role_hit = c.roles.iter().any(|r| title.contains(r.as_str()));
    let role_partial = c.roles.iter().any(|r| {
        r.split(|ch: char| ch.is_whitespace() || ch == '/' || ch == '-')
            .filter(|w| w.len() > 3 && *w != "developer" && *w != "engineer")
            .any(|w| title.contains(w))
    });
    let role_pts = if role_hit {
        10.0
    } else if role_partial {
        7.0
    } else {
        2.0
    };

    let total = (skill_pts + exp_pts + loc_pts + role_pts).round().min(98.0) as i32;
    MatchBreakdown {
        score: total,
        matched_skills: matched,
        missing_skills: missing,
        location_fit,
        experience_fit,
    }
}

#[cfg(test)]
#[path = "matching_eval.rs"]
mod eval;

#[cfg(test)]
mod tests {
    use super::*;

    fn cand() -> CandidateFacts {
        CandidateFacts {
            skills: ["reactjs", "TypeScript", "node"]
                .iter()
                .map(|s| skills::key(s))
                .collect(),
            years: 3.0,
            locations: vec!["vadodara".into()],
            roles: vec!["frontend engineer".into()],
        }
    }

    #[test]
    fn full_fit_scores_high() {
        let skills = vec!["React".to_string(), "TypeScript".to_string()];
        let m = score(
            &cand(),
            &JobFacts {
                title: "Senior Frontend Engineer",
                location: "Vadodara",
                work_mode: "On-site",
                skills: &skills,
                experience: Some((2.0, 5.0)),
            },
        );
        assert_eq!(m.matched_skills.len(), 2);
        assert_eq!(m.experience_fit, "within");
        assert!(m.location_fit);
        assert_eq!(m.score, 98); // 60 + 20 + 10 + 10, capped at 98
    }

    #[test]
    fn unknown_experience_is_neutral() {
        let m = score(
            &cand(),
            &JobFacts {
                title: "Procurement Executive",
                location: "Pune",
                work_mode: "On-site",
                skills: &[],
                experience: None,
            },
        );
        assert_eq!(m.experience_fit, "unknown");
        assert_eq!(m.score, 19);
    }
}
