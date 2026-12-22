//! Turns what a source publishes into MATRIX's job shape. Everything here is
//! derived from the listing's own text; nothing is invented. Fields a listing
//! does not state stay unknown (experience) or get a neutral default noted in
//! the code (job type: full-time, work mode: on-site).

use std::sync::OnceLock;

use chrono::{DateTime, NaiveDate, TimeZone, Utc};
use regex::Regex;
use scraper::{ElementRef, Html, Node, Selector};

use crate::skills;

/* ------------------------------------------------------------ HTML → text */

const SKIP: &[&str] = &[
    "script", "style", "noscript", "nav", "header", "footer", "form", "svg", "button", "iframe",
    "select",
];
const BLOCK: &[&str] = &[
    "p",
    "div",
    "section",
    "article",
    "li",
    "ul",
    "ol",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "br",
    "tr",
    "table",
    "blockquote",
];

fn walk(el: ElementRef, out: &mut String) {
    for child in el.children() {
        match child.value() {
            Node::Text(t) => out.push_str(t),
            Node::Element(e) => {
                let name = e.name();
                if SKIP.contains(&name) {
                    continue;
                }
                let block = BLOCK.contains(&name);
                if block {
                    out.push('\n');
                }
                if name == "li" {
                    out.push_str("• ");
                }
                if let Some(child_el) = ElementRef::wrap(child) {
                    walk(child_el, out);
                }
                if block {
                    out.push('\n');
                }
            }
            _ => {}
        }
    }
}

/// Collapses whitespace inside lines and drops empty lines.
pub fn tidy_lines(raw: &str) -> String {
    raw.lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty() && l != "•")
        .collect::<Vec<_>>()
        .join("\n")
}

/// Readable text of an HTML fragment (e.g. an ATS job description).
pub fn fragment_text(html: &str) -> String {
    let doc = Html::parse_fragment(html);
    let mut out = String::new();
    walk(doc.root_element(), &mut out);
    tidy_lines(&decode_entities(&out))
}

/// Main readable text of a full page: the first of main/article/content
/// containers, else the body, without navigation, header and footer.
pub fn page_text(doc: &Html) -> String {
    static SEL: OnceLock<Vec<Selector>> = OnceLock::new();
    let sels = SEL.get_or_init(|| {
        [
            ".job-description",
            ".entry-content",
            ".hentry",
            "article",
            "main",
            "#content",
            "body",
        ]
        .iter()
        .filter_map(|s| Selector::parse(s).ok())
        .collect()
    });
    for sel in sels {
        if let Some(el) = doc.select(sel).next() {
            let mut out = String::new();
            walk(el, &mut out);
            let text = tidy_lines(&out);
            if text.len() > 80 {
                return text;
            }
        }
    }
    String::new()
}

pub fn element_text(el: ElementRef) -> String {
    el.text()
        .collect::<Vec<_>>()
        .join(" ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn decode_entities(s: &str) -> String {
    s.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

/* ---------------------------------------------------------------- fields */

pub fn clean_title(raw: &str) -> String {
    let t = decode_entities(raw)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    t.chars().take(160).collect()
}

/// Gujarat cities MATRIX covers: (canonical name, words that name it).
const GUJARAT_CITIES: [(&str, &[&str]); 10] = [
    ("Vadodara", &["vadodara", "baroda"]),
    ("Ahmedabad", &["ahmedabad", "amdavad", "ahmadabad"]),
    ("Gandhinagar", &["gandhinagar", "gift city", "giftcity"]),
    ("Surat", &["surat"]),
    ("Rajkot", &["rajkot"]),
    ("Bhavnagar", &["bhavnagar"]),
    ("Jamnagar", &["jamnagar"]),
    ("Vapi", &["vapi"]),
    ("Bharuch", &["bharuch"]),
    ("Mehsana", &["mehsana"]),
];

/// The Gujarat city a place name refers to, matched on whole words
/// ("Baroda" → Vadodara, "GIFT City" → Gandhinagar). A bare "Gujarat" gives "Gujarat".
pub fn gujarat_city(s: &str) -> Option<&'static str> {
    let words: Vec<String> = s
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect();
    let joined = format!(" {} ", words.join(" "));
    for (city, names) in GUJARAT_CITIES {
        if names.iter().any(|n| joined.contains(&format!(" {n} "))) {
            return Some(city);
        }
    }
    joined.contains(" gujarat ").then_some("Gujarat")
}

/// True when a place name is in Gujarat.
pub fn is_gujarat(s: &str) -> bool {
    gujarat_city(s).is_some()
}

/// "VADODARA" / "Vadodara - Gujarat" / "Vadodara, India" → "Vadodara".
pub fn city_name(raw: &str) -> String {
    let first = raw
        .split([',', '-', '–', '(', '|'])
        .next()
        .unwrap_or(raw)
        .trim();
    first
        .split_whitespace()
        .map(|w| {
            // region codes stay as written ("US", not "Us")
            const CODES: [&str; 14] = ["US", "USA", "UK", "UAE", "NYC", "EU", "EMEA", "APAC", "LATAM", "SF", "DC", "NCR", "KSA", "ANZ"];
            if CODES.iter().any(|k| k.eq_ignore_ascii_case(w)) {
                return w.to_uppercase();
            }
            let mut c = w.chars();
            match c.next() {
                Some(f) => f.to_uppercase().collect::<String>() + &c.as_str().to_lowercase(),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Joins distinct city names, Gujarat cities first.
pub fn location_label(places: &[String]) -> String {
    let mut cities: Vec<String> = Vec::new();
    for p in places {
        let c = match gujarat_city(p) {
            Some(g) => g.to_string(),
            None => city_name(p),
        };
        if !c.is_empty() && !cities.contains(&c) {
            cities.push(c);
        }
    }
    // a specific Gujarat city makes a bare "Gujarat" redundant
    if cities.len() > 1 {
        cities.retain(|c| c != "Gujarat");
    }
    cities.sort_by_key(|c| gujarat_city(c).is_none());
    if cities.is_empty() {
        "Location not stated".into()
    } else {
        cities.join(" / ")
    }
}

/// Lowercase words separated by single spaces and padded with spaces, so
/// keywords can be matched as whole words (" sales " never matches
/// "salesforce", " intern " never matches "international").
pub fn words(s: &str) -> String {
    let spaced: String = s
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '+' || c == '#' || c == '.' {
                c
            } else {
                ' '
            }
        })
        .collect();
    let joined = spaced
        .split_whitespace()
        .map(|w| w.trim_end_matches('.'))
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    format!(" {joined} ")
}

fn has_word(haystack: &str, keywords: &[&str]) -> bool {
    keywords
        .iter()
        .any(|k| haystack.contains(&format!(" {k} ")))
}

pub fn category(title: &str, department: Option<&str>) -> &'static str {
    let t = words(title);
    let d = words(department.unwrap_or(""));
    let has = |k: &[&str]| has_word(&t, k) || has_word(&d, k);
    if has(&[
        "qa",
        "quality assurance",
        "test",
        "tester",
        "testing",
        "sdet",
        "verification engineer",
    ]) {
        "Quality"
    } else if has(&[
        "ai",
        "ml",
        "machine learning",
        "data",
        "llm",
        "genai",
        "scientist",
        "analytics",
    ]) {
        "Data & AI"
    } else if has(&[
        "devops",
        "cloud",
        "sre",
        "site reliability",
        "infrastructure",
        "infra",
        "system administrator",
        "sysadmin",
        "network",
        "it service",
        "digital workplace",
        "security",
        "soc",
        "cybersecurity",
        "it support",
    ]) {
        "DevOps & Cloud"
    } else if has(&[
        "embedded",
        "firmware",
        "hardware",
        "electronics",
        "pcb",
        "fpga",
        "vlsi",
        "rtos",
    ]) {
        "Embedded"
    } else if has(&["mechanical", "draftsman", "cad", "mcad"]) {
        "Engineering"
    } else if has(&[
        "design", "designer", "ui", "ux", "graphic", "video", "creative",
    ]) {
        "Design"
    } else if has(&[
        "product manager",
        "product owner",
        "business analyst",
        "project manager",
        "program manager",
        "scrum master",
        "analyst",
        "delivery manager",
    ]) {
        "Product & Analysis"
    } else if has(&[
        "sales",
        "marketing",
        "business development",
        "bdm",
        "bde",
        "seo",
        "social media",
        "growth",
        "presales",
        "pre sales",
        "account manager",
        "content",
    ]) {
        "Sales & Growth"
    } else if has(&[
        "developer",
        "engineer",
        "programmer",
        "architect",
        "full stack",
        "fullstack",
        "frontend",
        "backend",
        "software",
        ".net",
        "java",
        "php",
        "technical lead",
        "tech lead",
    ]) {
        "Engineering"
    } else {
        "Business & Operations"
    }
}

/// Maps an ATS employment type to MATRIX's; unknown types default to
/// full-time unless the title says intern/trainee/contract.
pub fn job_type(hint: Option<&str>, title: &str) -> &'static str {
    let h = words(hint.unwrap_or(""));
    let t = words(title);
    let intern = ["intern", "interns", "internship", "trainee"];
    if has_word(&h, &intern) || has_word(&t, &intern) {
        "Internship"
    } else if has_word(&h, &["contract", "contractor", "temporary", "freelance"])
        || has_word(&t, &["contract"])
    {
        "Contract"
    } else {
        "Full-time"
    }
}

/// Explicit work-mode hints only; listings that say nothing are on-site.
pub fn work_mode(hint: Option<&str>, text: &str) -> &'static str {
    let h = hint.unwrap_or("").to_lowercase();
    let t = text.to_lowercase();
    if h.contains("hybrid")
        || t.contains("hybrid work")
        || t.contains("hybrid model")
        || t.contains("work mode: hybrid")
    {
        "Hybrid"
    } else if h.contains("remote")
        || h.contains("telecommute")
        || t.contains("fully remote")
        || t.contains("work from home")
        || t.contains("work mode: remote")
    {
        "Remote"
    } else {
        "On-site"
    }
}

/// [`work_mode`], when the board gives no hint but the job's place is
/// "Remote" or "Hybrid" (Greenhouse and Ashby list jobs that way).
pub fn work_mode_at(hint: Option<&str>, places: &[String], text: &str) -> &'static str {
    let place = places
        .iter()
        .find(|p| {
            let p = p.to_lowercase();
            p.contains("remote") || p.contains("hybrid")
        })
        .map(String::as_str);
    work_mode(hint.filter(|h| !h.trim().is_empty()).or(place), text)
}

/// Years of experience from text such as "3 - 5 years", "2 to 4 yrs",
/// "5+ years", "minimum 3 years" or "fresher". Open-ended ranges get a
/// high ceiling so they never count as "over-qualified".
pub fn experience(text: &str) -> Option<(f64, f64)> {
    static RANGE: OnceLock<Regex> = OnceLock::new();
    static PLUS: OnceLock<Regex> = OnceLock::new();
    static MIN: OnceLock<Regex> = OnceLock::new();
    let range = RANGE.get_or_init(|| {
        Regex::new(r"(?i)(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:-|–|—|to)\s*(\d{1,2}(?:\.\d)?)\s*\+?\s*(?:years?|yrs?)").unwrap()
    });
    let plus =
        PLUS.get_or_init(|| Regex::new(r"(?i)(\d{1,2}(?:\.\d)?)\s*\+\s*(?:years?|yrs?)").unwrap());
    let min = MIN.get_or_init(|| {
        Regex::new(r"(?i)(?:minimum|min\.?|at least|atleast)\s*(?:of\s*)?(\d{1,2}(?:\.\d)?)\s*(?:years?|yrs?)|(\d{1,2}(?:\.\d)?)\s*(?:years?|yrs?)\s*(?:of\s+)?(?:relevant\s+|professional\s+|hands-on\s+|work\s+)?experience").unwrap()
    });
    let num = |s: &str| s.parse::<f64>().ok();
    if let Some(c) = range.captures(text) {
        let (a, b) = (num(&c[1])?, num(&c[2])?);
        if a <= b && b <= 40.0 {
            return Some((a, b));
        }
    }
    if let Some(c) = plus.captures(text) {
        let a = num(&c[1])?;
        if a <= 30.0 {
            return Some((a, 30.0));
        }
    }
    if let Some(c) = min.captures(text) {
        let a = num(c.get(1).or(c.get(2))?.as_str())?;
        if a <= 30.0 {
            return Some((a, 30.0));
        }
    }
    let l = text.to_lowercase();
    if l.contains("fresher") || l.contains("freshers") {
        return Some((0.0, 1.0));
    }
    None
}

/// The skills a job asks for: the board's own tags, then those its text
/// names. The employer's own name isn't a skill (Figma's sales jobs say
/// "Figma", GitLab's say "GitLab"), and "Recruitment" only counts for a
/// recruiting job: other ads mention "our recruitment process".
pub fn skills_for(title: &str, text: &str, hints: &[String], company: &str) -> Vec<String> {
    let mut body = format!("{title}\n{text}");
    let name = company.trim();
    if name.chars().filter(|c| c.is_alphanumeric()).count() >= 2 {
        if let Ok(re) = Regex::new(&format!(r"(?i)\b{}\b", regex::escape(name))) {
            body = re.replace_all(&body, " ").into_owned();
        }
    }
    let t = title.to_lowercase();
    let recruiting = ["recruit", "talent acquisition", "talent partner", "sourcer", "human resources", "hr "].iter().any(|w| t.contains(w));
    let mut out: Vec<String> = Vec::new();
    for s in hints
        .iter()
        .map(|h| skills::canonical(h))
        .chain(skills::extract(&body).into_iter().filter(|s| recruiting || s != "Recruitment"))
    {
        if !s.is_empty() && !out.iter().any(|o| o.eq_ignore_ascii_case(&s)) {
            out.push(s);
        }
    }
    out.truncate(15);
    out
}

/// What one listing says, before it is stored.
pub struct Listing {
    pub title: String,
    pub category: &'static str,
    pub skills: Vec<String>,
    pub experience: Option<(f64, f64)>,
}

/// Removes what a company's page says about itself rather than the role.
/// When one company's listings (4 or more, for different kinds of job)
/// nearly all carry the same skill or the same experience range, it came
/// from text every page shares (a footer, a "we work with…" blurb): a sales
/// job doesn't need PHP, and a fresher role doesn't need 6+ years.
///
/// - 2+ kinds of job: shared skills leave sales, operations and design
///   listings, and a shared experience range is dropped.
/// - 3+ kinds of job: shared skills leave every listing.
///
/// A skill named in the job's own title always stays.
pub fn strip_shared(listings: &mut [Listing]) {
    use std::collections::{HashMap, HashSet};
    // Counted per distinct title: the same role posted for several cities
    // is one role.
    let mut roles: HashMap<String, (&str, HashSet<String>, Option<(f64, f64)>)> = HashMap::new();
    for l in listings.iter() {
        let r = roles.entry(l.title.trim().to_lowercase()).or_insert((l.category, HashSet::new(), l.experience));
        r.1.extend(l.skills.iter().map(|s| skills::key(s)));
    }
    let n = roles.len();
    let kinds: HashSet<&str> = roles.values().map(|r| r.0).collect();
    if n < 4 || kinds.len() < 2 {
        return;
    }
    let everywhere = kinds.len() >= 3;
    let non_engineering = |c: &str| matches!(c, "Sales & Growth" | "Business & Operations" | "Design");
    let most = |count: usize| count * 5 >= n * 4; // 80% or more
    let mut counts: HashMap<&str, usize> = HashMap::new();
    for r in roles.values() {
        for k in &r.1 {
            *counts.entry(k.as_str()).or_default() += 1;
        }
    }
    let shared: Vec<String> = counts.into_iter().filter(|(_, c)| most(*c)).map(|(k, _)| k.to_string()).collect();
    let mut ranges: Vec<((f64, f64), usize)> = Vec::new();
    for e in roles.values().filter_map(|r| r.2) {
        match ranges.iter_mut().find(|(r, _)| *r == e) {
            Some((_, c)) => *c += 1,
            None => ranges.push((e, 1)),
        }
    }
    let shared_range = ranges.into_iter().find(|(_, c)| most(*c)).map(|(r, _)| r);
    if !shared.is_empty() {
        for l in listings.iter_mut().filter(|l| everywhere || non_engineering(l.category)) {
            let in_title: Vec<String> = skills::extract(&l.title).iter().map(|s| skills::key(s)).collect();
            l.skills.retain(|s| {
                let k = skills::key(s);
                !shared.contains(&k) || in_title.contains(&k)
            });
        }
    }
    if let Some(range) = shared_range {
        for l in listings.iter_mut().filter(|l| l.experience == Some(range)) {
            l.experience = None;
        }
    }
}

/// A short summary: the first sentences of the description, up to ~300 chars.
pub fn summary(text: &str) -> String {
    let flat: String = text
        .lines()
        .filter(|l| !l.starts_with('•') && l.len() > 40)
        .collect::<Vec<_>>()
        .join(" ");
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() {
        return "Full details are on the official listing.".into();
    }
    if flat.chars().count() <= 320 {
        return flat;
    }
    let cut: String = flat.chars().take(320).collect();
    match cut.rfind(". ") {
        Some(i) if i > 120 => cut[..=i].to_string(),
        _ => format!("{}…", cut.trim_end()),
    }
}

/// Bulleted lines of the description (responsibilities/requirements).
pub fn bullets(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|l| {
            let l = l.trim();
            let body = l
                .strip_prefix('•')
                .or_else(|| l.strip_prefix("- "))
                .or_else(|| l.strip_prefix("* "))
                .or_else(|| l.strip_prefix('·'))?
                .trim();
            (body.len() >= 15 && body.len() <= 240).then(|| body.to_string())
        })
        .take(8)
        .collect()
}

/* ----------------------------------------------------------------- dates */

/// Parses ISO dates/timestamps ("2026-11-20", "2026-10-22T11:50:33.407Z").
pub fn parse_date(s: &str) -> Option<DateTime<Utc>> {
    let s = s.trim();
    if let Ok(d) = DateTime::parse_from_rfc3339(s) {
        return Some(d.with_timezone(&Utc));
    }
    if let Ok(d) = chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S%.f") {
        return Some(Utc.from_utc_datetime(&d));
    }
    NaiveDate::parse_from_str(s.get(..10)?, "%Y-%m-%d")
        .ok()
        .and_then(|d| d.and_hms_opt(0, 0, 0))
        .map(|d| Utc.from_utc_datetime(&d))
}

/// Workday's "Posted Today" / "Posted Yesterday" / "Posted 4 Days Ago" /
/// "Posted 30+ Days Ago".
pub fn parse_relative_posted(s: &str, now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    let l = s.to_lowercase();
    if l.contains("today") {
        return Some(now);
    }
    if l.contains("yesterday") {
        return Some(now - chrono::Duration::days(1));
    }
    let n: i64 = l
        .split(|c: char| !c.is_ascii_digit())
        .find(|p| !p.is_empty())?
        .parse()
        .ok()?;
    Some(now - chrono::Duration::days(n))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_remote_place_is_remote_work() {
        assert_eq!(work_mode_at(None, &["Remote".into()], "Sell to the public sector."), "Remote");
        assert_eq!(work_mode_at(None, &["Remote, India".into(), "Pune".into()], ""), "Remote");
        assert_eq!(work_mode_at(Some("hybrid"), &["Remote".into()], ""), "Hybrid", "the board's own hint wins");
        assert_eq!(work_mode_at(None, &["Vadodara".into()], ""), "On-site");
        // live, 22 Dec 2026: Cloudflare's Greenhouse jobs say "Hybrid" as the place
        assert_eq!(work_mode_at(None, &["Hybrid".into()], ""), "Hybrid");
    }

    #[test]
    fn region_codes_keep_their_capitals() {
        // live, 22 Dec 2026: JazzHR's "US" was shown as "Us", Breezy's "NYC" as "Nyc"
        assert_eq!(location_label(&["US".into()]), "US");
        assert_eq!(location_label(&["nyc".into()]), "NYC");
        assert_eq!(city_name("VADODARA"), "Vadodara");
        assert_eq!(city_name("GOA"), "Goa");
    }

    #[test]
    fn job_skills_leave_out_the_employer_and_boilerplate() {
        // live, 22 Dec 2026: Figma's and GitLab's sales jobs got their own
        // product as a skill; most ads got "Recruitment" from "our recruitment process"
        let s = skills_for("Account Executive, Enterprise", "Sell Figma to enterprises. Our recruitment process has 4 steps.", &[], "Figma");
        assert!(!s.contains(&"Figma".to_string()) && !s.contains(&"Recruitment".to_string()), "{s:?}");
        let s = skills_for("Associate Backend Engineer", "Join GitLab. Ruby, PostgreSQL and Git daily.", &[], "GitLab");
        assert!(s.contains(&"Git".to_string()) && s.contains(&"PostgreSQL".to_string()), "a real mention still counts: {s:?}");
        let s = skills_for("Account Executive", "Join GitLab to sell GitLab.", &[], "GitLab");
        assert!(!s.contains(&"Git".to_string()), "{s:?}");
        let s = skills_for("Talent Acquisition Partner", "Run recruitment for engineering.", &[], "Acme");
        assert!(s.contains(&"Recruitment".to_string()), "a recruiting job keeps it: {s:?}");
        let s = skills_for("Product Designer", "Design in Figma.", &[], "");
        assert!(s.contains(&"Figma".to_string()), "no company given: nothing removed {s:?}");
    }

    fn listing(title: &str, category: &'static str, skills: &[&str], experience: Option<(f64, f64)>) -> Listing {
        Listing { title: title.into(), category, skills: skills.iter().map(|s| s.to_string()).collect(), experience }
    }

    #[test]
    fn strips_what_every_page_shares() {
        let mut l = vec![
            listing("Business Development Executive", "Sales & Growth", &["PHP", "MySQL", "CRM"], Some((6.0, 30.0))),
            listing("SEO Executive", "Sales & Growth", &["PHP", "MySQL", "SEO"], Some((6.0, 30.0))),
            listing("Technical Project Manager", "Product & Analysis", &["PHP", "MySQL", "Agile"], Some((6.0, 30.0))),
            listing("PHP Developer", "Engineering", &["PHP", "MySQL", "Laravel"], Some((6.0, 30.0))),
            listing("Content Writer", "Sales & Growth", &["PHP", "SEO"], Some((6.0, 30.0))),
        ];
        strip_shared(&mut l);
        assert_eq!(l[0].skills, vec!["CRM"]);
        assert_eq!(l[3].skills, vec!["PHP", "Laravel"]); // named in its title
        assert!(l.iter().all(|x| x.experience.is_none()));
    }

    #[test]
    fn two_kinds_strip_only_non_engineering() {
        let mut l = vec![
            listing("Business Development Executive – Fresher", "Sales & Growth", &["PHP", "MySQL", "CRM"], Some((6.0, 30.0))),
            listing("SEO Executive", "Sales & Growth", &["PHP", "MySQL", "SEO"], Some((6.0, 30.0))),
            listing("Technical Project Manager", "Product & Analysis", &["PHP", "MySQL", "Agile"], Some((6.0, 30.0))),
            listing("Content Writer", "Sales & Growth", &["PHP", "MySQL"], Some((6.0, 30.0))),
        ];
        strip_shared(&mut l);
        assert_eq!(l[0].skills, vec!["CRM"]);
        assert_eq!(l[2].skills, vec!["PHP", "MySQL", "Agile"]);
        assert!(l.iter().all(|x| x.experience.is_none()));
    }

    #[test]
    fn keeps_skills_of_a_focused_company() {
        // Four React jobs at one company: the skill is real, not boilerplate.
        let mut l: Vec<Listing> = (0..4)
            .map(|i| listing(&format!("Frontend Developer {i}"), "Engineering", &["React"], Some((2.0, 5.0))))
            .collect();
        strip_shared(&mut l);
        assert!(l.iter().all(|x| x.skills == vec!["React"] && x.experience.is_some()));
    }

    #[test]
    fn experience_forms() {
        assert_eq!(experience("Experience: 3 to 5 years."), Some((3.0, 5.0)));
        assert_eq!(experience("1 - 3 Years"), Some((1.0, 3.0)));
        assert_eq!(experience("We need 5+ years in Java"), Some((5.0, 30.0)));
        assert_eq!(
            experience("Minimum 2 years of experience"),
            Some((2.0, 30.0))
        );
        assert_eq!(
            experience("4 years of relevant experience"),
            Some((4.0, 30.0))
        );
        assert_eq!(experience("Freshers welcome"), Some((0.0, 1.0)));
        assert_eq!(experience("Founded 25 years ago"), None);
    }

    #[test]
    fn categories() {
        assert_eq!(
            category("Software Test Engineer (Automation + AI)", None),
            "Quality"
        );
        assert_eq!(category("Principal Cloud Engineer", None), "DevOps & Cloud");
        assert_eq!(category("Principal AI Engineer", None), "Data & AI");
        assert_eq!(
            category("Tech Lead - Embedded Software (Platform)", None),
            "Embedded"
        );
        assert_eq!(category(".Net Full Stack", None), "Engineering");
        assert_eq!(category("Junior Graphic & Video Editor", None), "Design");
        assert_eq!(category("Procurement", None), "Business & Operations");
        assert_eq!(
            category("Product Marketing Manager", None),
            "Sales & Growth"
        );
        assert_eq!(
            category("Senior Business Analyst - L3", None),
            "Product & Analysis"
        );
    }

    #[test]
    fn html_and_locations() {
        let t = fragment_text(
            "<p>We build &amp; ship.</p><ul><li>Own the API layer end to end</li><li>x</li></ul>",
        );
        assert!(t.contains("We build & ship."));
        assert_eq!(
            bullets(&t),
            vec!["Own the API layer end to end".to_string()]
        );
        assert_eq!(
            location_label(&["Gurgaon, India".into(), "Vadodara, India".into()]),
            "Vadodara / Gurgaon"
        );
        assert_eq!(location_label(&["VADODARA".into()]), "Vadodara");
        assert_eq!(
            location_label(&["Pune".into(), "GIFT City, Gandhinagar".into(), "Gujarat".into()]),
            "Gandhinagar / Pune"
        );
    }

    #[test]
    fn gujarat_cities() {
        assert_eq!(gujarat_city("Baroda, Gujarat"), Some("Vadodara"));
        assert_eq!(gujarat_city("AHMEDABAD - India"), Some("Ahmedabad"));
        assert_eq!(gujarat_city("GIFT City"), Some("Gandhinagar"));
        assert_eq!(gujarat_city("Remote, Gujarat"), Some("Gujarat"));
        assert_eq!(gujarat_city("Pune"), None);
        // whole words only
        assert_eq!(gujarat_city("Suratgarh"), None);
        assert_eq!(location_label(&[]), "Location not stated");
        assert_eq!(job_type(Some("FULL_TIME"), "Sales Intern"), "Internship");
        assert_eq!(
            job_type(None, "Officer/Engineer - International Sales"),
            "Full-time"
        );
        assert_eq!(
            job_type(Some("FULL_TIME"), "Job Description – Interns Batch - 2027"),
            "Internship"
        );
    }
}
