//! A resume's structure: sections, entries (a job, a project, a degree) and
//! their bullet lines, read from the uploaded file's text by rules (no AI).
//! It is the source of truth for tailoring: a tailored line always points
//! back to the line it came from.
//!
//! Contact lines (email, phone, profile links) are dropped: the profile holds
//! them, and they never need to go to an AI. A project's own link is kept
//! apart from its text.

use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Bullet {
    pub id: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    /// "Software Engineer · Acme · 2021 – Present"; empty for plain sections.
    #[serde(default)]
    pub heading: String,
    /// The project's or certificate's own page.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(default)]
    pub bullets: Vec<Bullet>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    /// summary | experience | projects | education | skills | certifications | achievements | other
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub entries: Vec<Entry>,
}

const HEADINGS: &[(&str, &[&str])] = &[
    ("summary", &["summary", "professional summary", "profile", "about me", "objective", "career objective", "professional profile"]),
    (
        "experience",
        &["experience", "work experience", "professional experience", "employment", "employment history", "work history", "internships", "internship", "internship experience"],
    ),
    ("projects", &["projects", "personal projects", "academic projects", "key projects", "project"]),
    ("education", &["education", "academic background", "academics", "qualifications", "educational qualifications", "academic qualifications"]),
    ("skills", &["skills", "technical skills", "key skills", "core skills", "skill set", "skillset", "technologies", "tech stack", "core competencies"]),
    ("certifications", &["certifications", "certificates", "courses", "licenses and certifications", "certification"]),
    ("achievements", &["achievements", "awards", "honors", "accomplishments", "awards and achievements", "extracurricular activities", "activities"]),
];

const BULLETS: &[char] = &['•', '●', '▪', '◦', '-', '*', '–', '·', '■', '►', '➢', '✓', '♦', '○', '❖', '➤', '\u{f0b7}', '\u{f0a7}', '\u{f0d8}', '\u{2023}', '\u{2219}'];

/// The section kind a line names, if it is a heading.
pub(crate) fn heading_kind(line: &str) -> Option<(&'static str, String)> {
    let t = line.trim().trim_end_matches(':').trim();
    if t.is_empty() || t.chars().count() > 40 {
        return None;
    }
    let l = t.to_lowercase().replace('&', "and");
    HEADINGS
        .iter()
        .find(|(_, names)| names.contains(&l.as_str()))
        .map(|(k, _)| (*k, title_case(t)))
}

fn title_case(t: &str) -> String {
    if t.chars().any(|c| c.is_lowercase()) {
        t.to_string()
    } else {
        // "WORK EXPERIENCE" → "Work experience"
        let lower = t.to_lowercase();
        let mut c = lower.chars();
        c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
    }
}

/// Lines with an email address, a phone number or a link.
pub fn is_contact(line: &str) -> bool {
    let l = line.to_lowercase();
    if l.contains('@') && l.split_whitespace().any(|w| w.contains('@') && w.contains('.')) || LINK.is_match(line) {
        return true;
    }
    let digits = line.chars().filter(char::is_ascii_digit).count();
    digits >= 10 && digits * 2 >= line.chars().filter(|c| !c.is_whitespace()).count()
}

/// A web address, with or without https://.
static LINK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:https?://[^\s<>()|,]+|www\.[^\s<>()|,]+|(?:[a-z0-9-]+\.)+(?:com|in|org|net|io|dev|app|me|ai|co|page|site|tech|xyz)/[^\s<>()|,]+|[a-z0-9-]+\.(?:github\.io|vercel\.app|netlify\.app|onrender\.com|web\.app))").unwrap()
});

/// A date or a range of dates at the end of a line.
static DATES: LazyLock<Regex> = LazyLock::new(|| {
    let day = r"(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s*'?|\d{1,2}/)?(?:19|20)\d{2}";
    let open = r"present|current|now|ongoing|till date|to date|today";
    Regex::new(&format!(r"(?i)[\s,|(·•–-]*\b({day}(?:\s*(?:-|–|—|to)\s*(?:{day}|\d{{2}}\b|{open}))?)\s*\)?$")).unwrap()
});

/// "Engineer, Acme Jan 2022 – Present" → ("Engineer, Acme", "Jan 2022 – Present")
pub fn split_dates(text: &str) -> (String, Option<String>) {
    match DATES.captures(text) {
        Some(c) => (text[..c.get(0).unwrap().start()].trim().to_string(), Some(c[1].trim().to_string())),
        None => (text.trim().to_string(), None),
    }
}

/// A safe https address, or None.
pub fn web_address(raw: &str) -> Option<String> {
    let t = raw.trim().trim_end_matches(['.', ';', ':', '/']);
    let full = if t.to_lowercase().starts_with("http") { t.to_string() } else { format!("https://{t}") };
    let u = url::Url::parse(&full).ok()?;
    let ok = matches!(u.scheme(), "http" | "https") && u.username().is_empty() && u.host_str().is_some_and(|h| h.contains('.')) && full.len() <= 200 && !full.contains(char::is_whitespace);
    ok.then(|| full.to_string())
}

/// The candidate's profile links from the top of the resume, by answer key.
pub fn header_links(text: &str) -> Vec<(&'static str, String)> {
    let mut out: Vec<(&'static str, String)> = Vec::new();
    for line in text.lines().take_while(|l| heading_kind(l).is_none()).take(15) {
        for m in LINK.find_iter(line) {
            let Some(link) = web_address(m.as_str()) else { continue };
            let l = link.to_lowercase();
            let key = match () {
                _ if l.contains("linkedin.com") => "linkedin_url",
                _ if l.contains("github.com") => "github_url",
                _ if l.contains("leetcode.com") => "leetcode_url",
                _ => "portfolio_url",
            };
            if !out.iter().any(|(k, _)| *k == key) {
                out.push((key, link));
            }
        }
    }
    out
}

/// The phone number at the top of the resume, as written there.
pub fn header_phone(text: &str) -> Option<String> {
    static PHONE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:^|[\s|:,(])(\+?\d[\d \-()]{8,16}\d)(?:$|[\s|,)])").unwrap());
    text.lines().take_while(|l| heading_kind(l).is_none()).take(15).find_map(|l| {
        let m = PHONE.captures(l)?.get(1)?.as_str();
        (10..=13).contains(&m.chars().filter(char::is_ascii_digit).count()).then(|| m.to_string())
    })
}

/// Takes the web address out of a line: what's left, and the address.
fn take_link(line: &str) -> (String, Option<String>) {
    let Some(m) = LINK.find(line) else { return (line.to_string(), None) };
    let link = web_address(m.as_str());
    let left = LINK.replace_all(line, "").to_string();
    let left = left.trim().trim_end_matches(['|', '-', '–', ':', '(', ')', ',', '·']).trim();
    let label = left.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    let only_label = matches!(label.as_str(), "" | "link" | "links" | "github" | "demo" | "live" | "live demo" | "live link" | "source" | "source code" | "code" | "repo" | "url" | "website" | "github link" | "project link");
    (if only_label { String::new() } else { left.to_string() }, link)
}

/// The text of a list item, without its bullet.
pub(crate) fn strip_bullet(line: &str) -> Option<String> {
    bullet_text(line)
}

fn bullet_text(line: &str) -> Option<String> {
    let t = line.trim_start();
    let first = t.chars().next()?;
    if BULLETS.contains(&first) {
        let rest = t[first.len_utf8()..].trim();
        return (!rest.is_empty()).then(|| rest.to_string());
    }
    None
}

/// Reads sections from a resume's plain text.
pub fn structure(text: &str) -> Vec<Section> {
    let mut sections: Vec<Section> = Vec::new();
    for raw in text.lines() {
        let line = raw.trim().replace('\u{a0}', " ");
        if line.is_empty() {
            continue;
        }
        if let Some((kind, title)) = heading_kind(&line) {
            let id = format!("s{}", sections.len() + 1);
            sections.push(Section { id, kind: kind.into(), title, entries: Vec::new() });
            continue;
        }
        // Lines before the first heading are the name and title block.
        let Some(section) = sections.last_mut() else { continue };
        let grouped = matches!(section.kind.as_str(), "experience" | "projects" | "education");
        let (line, link) = take_link(&line);
        if section.entries.is_empty() {
            let id = format!("{}e1", section.id);
            section.entries.push(Entry { id, heading: String::new(), link: None, bullets: Vec::new() });
        }
        if line.is_empty() || is_contact(&line) {
            // A line that was only a link belongs to the project above it.
            let entry = section.entries.last_mut().expect("one entry");
            if entry.link.is_none() {
                entry.link = link;
            }
            continue;
        }
        let bullet = bullet_text(&line);
        // "Engineer, Acme    Jan 2022 – Present": the part on the right is apart.
        let (left, right) = crate::pdf_text::split_gap(&line);
        let (left, right) = (left.to_string(), right.map(str::to_string));
        let sentence = left.ends_with('.') && left.chars().count() > 40;
        let long = left.chars().count() > 90 || (sentence && right.is_none());
        let n_entries = section.entries.len();
        let entry = section.entries.last_mut().expect("one entry");

        // A wrapped line continues the previous bullet.
        let continues = bullet.is_none()
            && line.chars().next().is_some_and(|c| c.is_lowercase())
            && !entry.bullets.is_empty();
        if continues {
            let b = entry.bullets.last_mut().expect("a bullet");
            b.text = format!("{} {}", b.text, line);
            continue;
        }
        if grouped && bullet.is_none() && !long {
            // "title · dates · place", whichever of them the line has.
            let (title, dates) = split_dates(&left);
            let (place, right_dates) = right.as_deref().map(split_dates).unwrap_or_default();
            let dates = right_dates.or(dates);
            let has_dates = dates.is_some();
            let heading = [Some(title), dates, Some(place)].into_iter().flatten().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" · ");
            // A new job/project/degree starts once the current one has lines,
            // or when both carry dates of their own.
            let dated = entry.heading.split(" · ").any(|p| split_dates(p) == (String::new(), Some(p.to_string())));
            if entry.bullets.is_empty() && !(dated && has_dates) {
                entry.heading = if entry.heading.is_empty() { heading } else { format!("{} · {heading}", entry.heading) };
                if entry.link.is_none() {
                    entry.link = link;
                }
            } else {
                let id = format!("{}e{}", section.id, n_entries + 1);
                section.entries.push(Entry { id, heading, link, bullets: Vec::new() });
            }
            continue;
        }
        if entry.link.is_none() {
            entry.link = link;
        }
        let text = bullet.unwrap_or(line).split_whitespace().collect::<Vec<_>>().join(" ");
        let id = format!("{}b{}", entry.id, entry.bullets.len() + 1);
        entry.bullets.push(Bullet { id, text });
    }
    sections.retain(|s| s.entries.iter().any(|e| !e.bullets.is_empty() || !e.heading.is_empty()));
    sections
}

/// Checks an edited structure before it is saved: sizes, ids, no contact lines.
pub fn validate(sections: &[Section]) -> Result<(), String> {
    const KINDS: &[&str] = &["summary", "experience", "projects", "education", "skills", "certifications", "achievements", "other"];
    if sections.len() > 20 {
        return Err("At most 20 sections.".into());
    }
    let mut ids = std::collections::HashSet::new();
    for s in sections {
        if !KINDS.contains(&s.kind.as_str()) || s.title.chars().count() > 60 || s.entries.len() > 30 || !ids.insert(s.id.clone()) {
            return Err(format!("Section \"{}\" isn't valid.", s.title));
        }
        for e in &s.entries {
            if e.heading.chars().count() > 200 || e.bullets.len() > 30 || !ids.insert(e.id.clone()) {
                return Err(format!("An entry in \"{}\" is too long.", s.title));
            }
            if e.link.as_deref().is_some_and(|l| web_address(l).is_none()) {
                return Err(format!("The link in \"{}\" isn't a web address.", s.title));
            }
            for b in &e.bullets {
                if b.text.trim().is_empty() || b.text.chars().count() > 600 || !ids.insert(b.id.clone()) {
                    return Err(format!("A line in \"{}\" is empty or too long.", s.title));
                }
                if is_contact(&b.text) {
                    return Err("Contact details belong in your profile, not in resume lines.".into());
                }
            }
        }
    }
    Ok(())
}

/// All bullet texts, for fact checks.
pub fn all_text(sections: &[Section]) -> String {
    let mut out = String::new();
    for s in sections {
        for e in &s.entries {
            out.push_str(&e.heading);
            out.push('\n');
            for b in &e.bullets {
                out.push_str(&b.text);
                out.push('\n');
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "Asha Patel\nasha@example.com | +91 98765 43210 | linkedin.com/in/asha\nBackend developer\n\
SUMMARY\nBackend developer with 3 years building APIs.\n\
WORK EXPERIENCE\nSoftware Engineer · Acme Corp\nJan 2022 – Present\n• Built REST APIs in Rust serving 2 million requests a day\n\
• Cut p95 latency by 40% with Redis caching and query\nrewrites in PostgreSQL\nIntern · Beta Labs\n2021\n- Wrote Python scripts for data cleanup\n\
Projects\nJobBoard\n• React and Node.js job board with search\n\
EDUCATION\nB.Tech Computer Engineering, GTU, 2021\n\
Technical Skills:\nRust, Python, PostgreSQL, Redis, React\n";

    #[test]
    fn reads_sections_entries_and_bullets() {
        let s = structure(SAMPLE);
        let kinds: Vec<&str> = s.iter().map(|x| x.kind.as_str()).collect();
        assert_eq!(kinds, ["summary", "experience", "projects", "education", "skills"]);
        let exp = &s[1];
        assert_eq!(exp.entries.len(), 2, "{:#?}", exp.entries);
        assert_eq!(exp.entries[0].heading, "Software Engineer · Acme Corp · Jan 2022 – Present");
        assert_eq!(exp.entries[0].bullets.len(), 2);
        assert!(exp.entries[0].bullets[1].text.ends_with("rewrites in PostgreSQL"), "wrapped line joined");
        assert_eq!(exp.entries[1].bullets[0].text, "Wrote Python scripts for data cleanup");
        let all = all_text(&s);
        assert!(!all.contains('@') && !all.contains("98765") && !all.contains("linkedin"), "no contact details kept");
        assert!(validate(&s).is_ok());
    }

    #[test]
    fn splits_dates_places_links_and_degrees() {
        let s = structure(
            "Experience\nSoftware Engineer, Acme    Jan 2022 – Present\nAhmedabad, Gujarat\n• Used the LinkedIn API\n\
Projects\nJobBoard | React    github.com/rohan/jobboard\n• Search\nChat app\nhttps://chat.vercel.app\n• Sockets\n\
Education\nB.E. Computer, GTU    2017 – 2021\nCGPA: 8.4/10\nHSC, GSEB 2017\nCertifications\n• AWS Developer (2023)\nAzure Fundamentals\n",
        );
        assert_eq!(s[0].entries[0].heading, "Software Engineer, Acme · Jan 2022 – Present · Ahmedabad, Gujarat");
        assert_eq!(s[0].entries[0].bullets[0].text, "Used the LinkedIn API", "a tool's name isn't a contact line");
        assert_eq!(s[1].entries[0].heading, "JobBoard | React");
        assert_eq!(s[1].entries[0].link.as_deref(), Some("https://github.com/rohan/jobboard"));
        assert_eq!(s[1].entries[1].link.as_deref(), Some("https://chat.vercel.app"));
        assert_eq!(s[2].entries.len(), 2, "{:#?}", s[2]);
        assert_eq!(s[2].entries[0].heading, "B.E. Computer, GTU · 2017 – 2021 · CGPA: 8.4/10");
        assert_eq!(s[3].entries[0].bullets.len(), 2);
        assert!(validate(&s).is_ok());
        assert!(!all_text(&s).contains("github.com"), "links never go to an AI");
        assert_eq!(header_phone("Rohan\nr12345678901@x.com | +91 98765 43210 | Ahmedabad\nSummary").as_deref(), Some("+91 98765 43210"));
        assert_eq!(header_phone("Rohan\nr12345678901@x.com\nSummary\n9876543210"), None);
        assert!(web_address("javascript:alert(1)").is_none() && web_address("https://a@b.com").is_none());
        assert_eq!(header_links("Rohan\nlinkedin.com/in/r | github.com/r\nSummary\nx.com/y")[1], ("github_url", "https://github.com/r".to_string()));
    }

    #[test]
    fn validation_refuses_contact_lines() {
        let mut s = structure(SAMPLE);
        s[0].entries[0].bullets[0].text = "Mail me at asha@example.com".into();
        assert!(validate(&s).is_err());
    }
}
