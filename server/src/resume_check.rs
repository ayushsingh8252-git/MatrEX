//! "Will an applicant-tracking system read my resume?" Rules only, no AI:
//! the file is read, checked and forgotten (nothing is stored).

use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub id: &'static str,
    pub ok: bool,
    pub title: String,
    /// What to change, when not ok.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fix: Option<String>,
    /// How much it counts toward the score.
    #[serde(skip)]
    weight: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub score: u32,
    pub checks: Vec<Check>,
    /// Skills the candidate's best matches ask for that the resume doesn't name.
    pub missing_keywords: Vec<String>,
}

fn check(id: &'static str, weight: u32, ok: bool, title: &str, fix: &str) -> Check {
    Check { id, ok, title: title.into(), fix: (!ok).then(|| fix.into()), weight }
}

/// Pages in a PDF ("/Type /Page" objects, not "/Pages").
fn pdf_pages(bytes: &[u8]) -> usize {
    let mut n = 0;
    for pat in [&b"/Type /Page"[..], &b"/Type/Page"[..]] {
        let mut i = 0;
        while let Some(at) = bytes[i..].windows(pat.len()).position(|w| w == pat) {
            let end = i + at + pat.len();
            if bytes.get(end) != Some(&b's') {
                n += 1;
            }
            i = end;
        }
    }
    n
}

fn has_year(text: &str) -> bool {
    let b = text.as_bytes();
    b.windows(4).any(|w| (w.starts_with(b"19") || w.starts_with(b"20")) && w.iter().all(u8::is_ascii_digit))
}

/// Checks a resume file. `text` is what MATRIX could read from it (None if
/// nothing); `best_match_missing` = missing skills across the candidate's
/// best matches, most frequent first.
pub fn run(bytes: &[u8], content_type: &str, text: Option<&str>, best_match_missing: &[String]) -> Report {
    let mut checks = Vec::new();
    let text = text.unwrap_or("");
    let readable = text.trim().chars().count() >= 200;
    checks.push(check(
        "readable",
        30,
        readable,
        "Applicant-tracking systems can read the text",
        "MATRIX couldn't read text from this file, so most ATS can't either. Export it from Word or Google Docs as PDF or DOCX; don't upload a scan or a picture.",
    ));
    checks.push(check(
        "format",
        5,
        content_type != "application/msword",
        "Modern file format",
        "Save it as .docx or PDF; old .doc files are read badly by many systems.",
    ));
    let lower = text.to_lowercase();
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    if readable {
        let email = text.split_whitespace().any(|w| w.contains('@') && w.contains('.'));
        let digits_line = crate::resume_doc::header_phone(text).is_some() || lines.iter().any(|l| l.chars().filter(char::is_ascii_digit).count() >= 10 && l.len() < 80);
        checks.push(check("email", 8, email, "Email address on the resume", "Add your email address at the top."));
        checks.push(check("phone", 6, digits_line, "Phone number on the resume", "Add your phone number at the top, with the country code."));

        let sections = crate::resume_doc::structure(text);
        let has = |k: &str| sections.iter().any(|s| s.kind == k);
        checks.push(check(
            "experience",
            10,
            has("experience") || has("projects"),
            "An Experience or Projects heading",
            "Use a plain heading such as \"Experience\" or \"Projects\" so the system can find your work.",
        ));
        checks.push(check("education", 6, has("education"), "An Education heading", "Add an \"Education\" section with a plain heading."));
        checks.push(check("skills", 8, has("skills"), "A Skills heading", "Add a \"Skills\" section listing your tools and technologies by name."));

        let words = text.split_whitespace().count();
        checks.push(check(
            "length",
            5,
            (200..=1100).contains(&words),
            "A sensible length",
            if words < 200 { "It's very short. Add a line or two on what you built and the result for each role." } else { "It's long. Keep the most relevant 1–2 pages." },
        ));
        let bullets = lines.iter().filter(|l| l.starts_with(['•', '●', '▪', '-', '*', '–', '◦', '■', '►', '➢'])).count();
        checks.push(check("bullets", 5, bullets >= 3, "Bullet points for achievements", "Write each achievement as its own bullet point; systems and recruiters skim them."));
        checks.push(check("dates", 5, has_year(&lower), "Dates for roles and degrees", "Add years (e.g. 2022 – Present) to each role and degree."));
    }
    if content_type == "application/pdf" {
        let pages = pdf_pages(bytes);
        checks.push(check("pages", 4, pages == 0 || pages <= 2, "At most two pages", "Trim it to one or two pages."));
    }
    if content_type.contains("wordprocessingml") {
        let xml = crate::resume_parse::docx_xml(bytes).unwrap_or_default();
        let layout = !(xml.contains("<w:tbl>") || xml.contains("<w:tbl ") || xml.contains("<w:txbxContent") || xml.contains("<w:drawing") || xml.contains("<w:pict"));
        checks.push(check(
            "layout",
            8,
            layout,
            "No tables, text boxes or pictures",
            "Tables, text boxes and pictures are often skipped by ATS. Use one column of plain text.",
        ));
    }
    let resume_skills: std::collections::HashSet<String> = crate::skills::extract(text).iter().map(|s| crate::skills::key(s)).collect();
    let missing_keywords: Vec<String> =
        best_match_missing.iter().filter(|s| !resume_skills.contains(&crate::skills::key(s))).take(6).cloned().collect();
    if readable && !best_match_missing.is_empty() {
        checks.push(check(
            "keywords",
            10,
            missing_keywords.len() < 2,
            "Keywords your best matches look for",
            &format!("Your best matches ask for {}. Add the ones you really have, in your words.", missing_keywords.join(", ")),
        ));
    }
    let total: u32 = checks.iter().map(|c| c.weight).sum();
    let got: u32 = checks.iter().filter(|c| c.ok).map(|c| c.weight).sum();
    let score = if total == 0 { 0 } else { (got * 100 + total / 2) / total };
    checks.sort_by_key(|c| c.ok);
    Report { score, checks, missing_keywords }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unreadable_file_fails_loudly() {
        let r = run(b"%PDF-1.4", "application/pdf", None, &[]);
        assert!(r.score < 40, "{}", r.score);
        assert_eq!(r.checks[0].id, "readable");
        assert!(r.checks[0].fix.is_some());
    }

    #[test]
    fn finds_the_phone_in_a_long_contact_line() {
        let text = format!("Asha\nasha.patel@example.com  |  +91 98765 43210  |  Ahmedabad  |  linkedin.com/in/asha-patel  |  github.com/asha-patel\nSummary\n{}", "Built things. ".repeat(20));
        let r = run(b"", crate::docx::CONTENT_TYPE, Some(&text), &[]);
        assert!(r.checks.iter().any(|c| c.id == "phone" && c.ok));
    }

    #[test]
    fn good_resume_scores_high_and_names_missing_keywords() {
        let mut text = String::from("Asha Patel\nasha@example.com\n+91 98765 43210\nSummary\nBackend developer.\nExperience\nEngineer · Acme · 2022 – Present\n");
        for i in 0..40 {
            text.push_str(&format!("• Built Rust and PostgreSQL services for team {i} with careful testing and reviews\n"));
        }
        text.push_str("Education\nB.Tech, GTU, 2021\nSkills\nRust, PostgreSQL\n");
        let r = run(b"%PDF-1.4 /Type /Page /Type /Pages", "application/pdf", Some(&text), &["Docker".into(), "Kubernetes".into(), "Rust".into()]);
        assert_eq!(r.missing_keywords, vec!["Docker".to_string(), "Kubernetes".to_string()]);
        let kw = r.checks.iter().find(|c| c.id == "keywords").unwrap();
        assert!(!kw.ok && kw.fix.as_deref().unwrap().contains("really have"));
        assert!(r.score >= 80, "{}", r.score);
        assert!(!r.checks.last().unwrap().fix.is_some(), "failed checks come first");
        assert_eq!(pdf_pages(b"/Type /Page /Type /Pages /Type/Page"), 2);
    }
}
