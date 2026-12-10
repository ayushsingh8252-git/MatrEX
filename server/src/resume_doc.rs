//! A resume's structure: sections, entries (a job, a project, a degree) and
//! their bullet lines, read from the uploaded file's text by rules (no AI).
//! It is the source of truth for tailoring: a tailored line always points
//! back to the line it came from.
//!
//! Contact lines (email, phone, links) are dropped: the profile holds them,
//! and they never need to go to an AI.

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

const BULLETS: &[char] = &['•', '●', '▪', '◦', '-', '*', '–', '·', '■', '►', '➢', '✓', '♦', '○'];

/// The section kind a line names, if it is a heading.
fn heading_kind(line: &str) -> Option<(&'static str, String)> {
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
    if l.contains('@') || l.contains("http") || l.contains("www.") || l.contains("linkedin") || l.contains("github.com") {
        return true;
    }
    let digits = line.chars().filter(char::is_ascii_digit).count();
    digits >= 10 && digits * 2 >= line.chars().filter(|c| !c.is_whitespace()).count()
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
        if line.is_empty() || is_contact(&line) {
            continue;
        }
        if let Some((kind, title)) = heading_kind(&line) {
            let id = format!("s{}", sections.len() + 1);
            sections.push(Section { id, kind: kind.into(), title, entries: Vec::new() });
            continue;
        }
        // Lines before the first heading are the name and title block.
        let Some(section) = sections.last_mut() else { continue };
        let grouped = matches!(section.kind.as_str(), "experience" | "projects" | "education" | "certifications" | "achievements");
        let bullet = bullet_text(&line);
        let long = line.chars().count() > 90;

        if section.entries.is_empty() {
            let id = format!("{}e1", section.id);
            section.entries.push(Entry { id, heading: String::new(), bullets: Vec::new() });
        }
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
            // A new job/project/degree starts once the current one has lines.
            if entry.bullets.is_empty() {
                entry.heading = if entry.heading.is_empty() { line } else { format!("{} · {}", entry.heading, line) };
            } else {
                let id = format!("{}e{}", section.id, n_entries + 1);
                section.entries.push(Entry { id, heading: line, bullets: Vec::new() });
            }
            continue;
        }
        let text = bullet.unwrap_or(line);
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
    fn validation_refuses_contact_lines() {
        let mut s = structure(SAMPLE);
        s[0].entries[0].bullets[0].text = "Mail me at asha@example.com".into();
        assert!(validate(&s).is_err());
    }
}
