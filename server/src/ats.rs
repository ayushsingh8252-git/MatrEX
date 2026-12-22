//! Which applicant-tracking system hosts a job's application page.
//!
//! The tier says how an application could be filled once the Application
//! Agent exists: "api" systems accept a direct submission, "form" systems have
//! simple stable forms, "assist" systems (and unknown sites) need a person
//! driving. Nothing is submitted for the candidate today; this only labels
//! the apply page.

use url::Url;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ats {
    pub name: &'static str,
    pub tier: &'static str,
}

const OTHER: Ats = Ats {
    name: "Company site",
    tier: "assist",
};

/// Detects the ATS from the apply URL, falling back to the crawler's source kind.
pub fn detect(url: &str, source_kind: Option<&str>) -> Ats {
    let host = Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .unwrap_or_default();
    let on = |domain: &str| host == domain || host.ends_with(&format!(".{domain}"));

    if on("greenhouse.io") {
        return Ats { name: "Greenhouse", tier: "api" };
    }
    if on("lever.co") {
        return Ats { name: "Lever", tier: "api" };
    }
    if on("ashbyhq.com") {
        return Ats { name: "Ashby", tier: "api" };
    }
    if on("workable.com") {
        return Ats { name: "Workable", tier: "form" };
    }
    if on("smartrecruiters.com") {
        return Ats { name: "SmartRecruiters", tier: "form" };
    }
    if on("keka.com") || on("kekahire.com") {
        return Ats { name: "Keka", tier: "form" };
    }
    if on("myworkdayjobs.com") || on("myworkdaysite.com") {
        return Ats { name: "Workday", tier: "account" };
    }
    if on("recruitee.com") {
        return Ats { name: "Recruitee", tier: "form" };
    }
    if on("icims.com") {
        return Ats { name: "iCIMS", tier: "account" };
    }
    // AIS Technolabs' job pages hand off to its own ATS, which applies with
    // the candidate's AIS Careers account.
    if on("aistechnolabs.com") || on("aistalent.com") {
        return Ats { name: "AIS Careers", tier: "account" };
    }
    match source_kind {
        Some("lever") => Ats { name: "Lever", tier: "api" },
        Some("workable") => Ats { name: "Workable", tier: "form" },
        Some("workday") => Ats { name: "Workday", tier: "account" },
        Some("keka") => Ats { name: "Keka", tier: "form" },
        _ => OTHER,
    }
}

/// For sites that need the candidate's own account: how to apply with the
/// extension. MATRIX never signs in, creates accounts or handles passwords.
pub fn account_guide(name: &str) -> Option<&'static str> {
    match name {
        "Workday" => Some(
            "Workday asks you to create an account with this company. Create it and sign in yourself (MATRIX never handles passwords). On each page, click the MATRIX extension and Fill this step, check it, then press Next yourself; press Submit at the end.",
        ),
        "iCIMS" => Some(
            "iCIMS asks you to sign in. Sign in yourself (MATRIX never handles passwords), then click the MATRIX extension and Fill this step on each page, and press Next and Submit yourself.",
        ),
        "AIS Careers" => Some(
            "AIS Careers applies with your AIS Careers account. Once: register on ats.aistechnolabs.com (Continue with Google is quickest) and fill your profile there; the MATRIX extension can fill that profile page. Then for each AIS job, open it and press Sign in & Apply yourself.",
        ),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_sites() {
        assert_eq!(detect("https://www.aistechnolabs.com/job/senior-developer", None).name, "AIS Careers");
        assert_eq!(detect("https://ats.aistechnolabs.com/job-Seeker-Apply/6083/x", None).tier, "account");
        assert_eq!(detect("https://acme.wd1.myworkdayjobs.com/en-US/x", None).tier, "account");
        assert!(account_guide("Workday").unwrap().contains("never handles passwords"));
        assert!(account_guide("Keka").is_none());
    }

    #[test]
    fn detects_by_host() {
        assert_eq!(detect("https://boards.greenhouse.io/acme/jobs/1", None).name, "Greenhouse");
        assert_eq!(detect("https://jobs.lever.co/acme/abc", None).tier, "api");
        assert_eq!(detect("https://acme.wd3.myworkdayjobs.com/en/x", None).name, "Workday");
        assert_eq!(detect("https://apply.workable.com/acme/j/1", None).tier, "form");
        assert_eq!(detect("https://bunq.recruitee.com/o/x", None).name, "Recruitee");
    }

    #[test]
    fn host_must_match_whole_domain() {
        assert_eq!(detect("https://notlever.co/x", None), OTHER);
        assert_eq!(detect("https://evil.com/lever.co", None), OTHER);
    }

    #[test]
    fn falls_back_to_source_kind() {
        assert_eq!(detect("https://careers.acme.com/1", Some("lever")).name, "Lever");
        assert_eq!(detect("not a url", None), OTHER);
    }
}
