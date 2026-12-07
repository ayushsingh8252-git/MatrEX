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
        return Ats { name: "Workday", tier: "assist" };
    }
    if on("icims.com") {
        return Ats { name: "iCIMS", tier: "assist" };
    }
    match source_kind {
        Some("lever") => Ats { name: "Lever", tier: "api" },
        Some("workable") => Ats { name: "Workable", tier: "form" },
        Some("workday") => Ats { name: "Workday", tier: "assist" },
        Some("keka") => Ats { name: "Keka", tier: "form" },
        _ => OTHER,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_by_host() {
        assert_eq!(detect("https://boards.greenhouse.io/acme/jobs/1", None).name, "Greenhouse");
        assert_eq!(detect("https://jobs.lever.co/acme/abc", None).tier, "api");
        assert_eq!(detect("https://acme.wd3.myworkdayjobs.com/en/x", None).name, "Workday");
        assert_eq!(detect("https://apply.workable.com/acme/j/1", None).tier, "form");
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
