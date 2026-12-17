//! Official email addresses for applications.
//!
//! `companies.apply_email` is researched by hand. When a company's form
//! needs a sign-in, its own pages often name an address instead
//! ("send your resume to …"); the cloud browser reads those and `pick`
//! decides whether one may be used. MATRIX never makes up an address, and
//! never writes to a person's mailbox for this.

use serde::Deserialize;
use serde_json::{json, Value};

use crate::{contacts::extract, error::ApiResult};

/// SQL for a company's current application address (`c` is `companies`). One
/// found on its pages counts for 45 days; the nightly check reads it again.
pub const ROUTE: &str =
    "COALESCE(c.apply_email, CASE WHEN c.found_apply_email_at > now() - interval '45 days' THEN c.found_apply_email END)";

/// An address the browser saw on the company's page.
#[derive(Debug, Clone, Deserialize)]
pub struct Seen {
    pub email: String,
    /// "apply_link": the job's own Apply button writes to it; "job_page":
    /// the page names it.
    #[serde(default)]
    pub source: String,
    /// The page it was on.
    #[serde(default)]
    pub page: String,
}

/// A mailbox for applications, not a person or a support desk.
fn for_applications(email: &str, hr: bool) -> bool {
    let local = email.split('@').next().unwrap_or_default().to_lowercase();
    let words: Vec<&str> = local.split(|c: char| !c.is_ascii_alphabetic()).filter(|w| !w.is_empty()).collect();
    const ROLES: &[&str] = &[
        "career", "careers", "job", "jobs", "recruit", "recruiter", "recruiting", "recruitment", "recruitments", "talent", "hiring", "hire", "resume",
        "resumes", "cv", "apply", "applications", "joinus", "vacancy", "vacancies", "openings",
    ];
    words.iter().any(|w| ROLES.contains(w) || (hr && (*w == "hr" || *w == "hrd")))
}

/// The address to use, if one is official: what the Apply button itself
/// writes to, or an applications mailbox on the company's own domain.
pub fn pick(seen: &[Seen], website: &str) -> Option<Seen> {
    let site = extract::site_domain(website);
    let valid = |s: &&Seen| crate::routes::valid_email(&s.email) && s.email.len() <= 200;
    let own = |s: &&Seen| {
        let domain = s.email.rsplit('@').next().unwrap_or_default().to_lowercase();
        site.as_deref().is_some_and(|site| extract::own_domain(&domain, site))
    };
    seen.iter()
        .filter(valid)
        .find(|s| s.source == "apply_link")
        .or_else(|| seen.iter().filter(valid).find(|s| own(s) && for_applications(&s.email, true)))
        .map(|s| Seen { email: s.email.trim().to_lowercase(), ..s.clone() })
}

/// An official address for the company: one just seen on its pages, else an
/// applications mailbox the daily contact check verified in the last month.
/// Stored on the company, so later applications go by email right away.
pub async fn find(db: &sqlx::PgPool, company_id: &str, seen: &[Seen]) -> ApiResult<Option<Seen>> {
    let website: String = sqlx::query_scalar("SELECT website FROM companies WHERE id = $1").bind(company_id).fetch_one(db).await?;
    let mut found = pick(seen, &website);
    if found.is_none() {
        let known: Vec<(String, String)> = sqlx::query_as(
            "SELECT value, source_url FROM company_contacts WHERE company_id = $1 AND kind = 'email' AND status = 'active' \
               AND domain_ok IS NOT FALSE AND person_name IS NULL AND last_verified_at > now() - interval '30 days' ORDER BY value",
        )
        .bind(company_id)
        .fetch_all(db)
        .await?;
        // Only a mailbox named for applications; an HR contact isn't one.
        let known: Vec<Seen> = known
            .into_iter()
            .filter(|(v, _)| for_applications(v, false))
            .map(|(email, page)| Seen { email, page, source: "contact_page".into() })
            .collect();
        found = pick(&known, &website);
    }
    if let Some(f) = &found {
        sqlx::query("UPDATE companies SET found_apply_email = $2, found_apply_email_source = $3, found_apply_email_at = now() WHERE id = $1")
            .bind(company_id)
            .bind(&f.email)
            .bind(f.page.chars().take(500).collect::<String>())
            .execute(db)
            .await?;
    }
    Ok(found)
}

/// For the reports: which address was found and where.
pub fn described(s: &Seen) -> Value {
    json!({ "email": s.email, "source": s.source, "page": s.page })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seen(email: &str, source: &str) -> Seen {
        Seen { email: email.into(), source: source.into(), page: "https://example.in/careers".into() }
    }

    #[test]
    fn zignuts_and_sufalam() {
        // Zignuts: its Google-only form, and the address its careers page names
        let z = pick(&[seen("sales@zignuts.com", "job_page"), seen("Talent@zignuts.com", "job_page")], "https://www.zignuts.com").unwrap();
        assert_eq!(z.email, "talent@zignuts.com");
        // Sufalam: the job's Apply button writes to this address
        let s = pick(&[seen("career@sufalamtech.com", "apply_link")], "https://sufalamtech.com").unwrap();
        assert_eq!(s.email, "career@sufalamtech.com");
    }

    #[test]
    fn never_an_unrelated_or_personal_address() {
        let site = "https://acme.in";
        assert!(pick(&[seen("careers@other.com", "job_page")], site).is_none(), "another company's domain");
        assert!(pick(&[seen("asha.patel@acme.in", "job_page")], site).is_none(), "a person");
        assert!(pick(&[seen("info@acme.in", "job_page"), seen("support@acme.in", "job_page")], site).is_none(), "not for applications");
        assert!(pick(&[seen("not an address", "apply_link")], site).is_none());
        assert!(pick(&[], site).is_none());
        assert_eq!(pick(&[seen("hr@acme.in", "job_page")], site).unwrap().email, "hr@acme.in", "named on the job's own page");
        assert!(!for_applications("hr@acme.in", false), "but a general HR contact isn't used");
        assert!(!for_applications("christopher@acme.in", true) && !for_applications("scv@acme.in", true));
    }
}
