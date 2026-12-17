//! Finds the contacts a company publishes on one of its own pages: emails,
//! phone numbers and LinkedIn links, each with a role (hr, general, founder,
//! leadership), the words around it as evidence, and never a guess.
//!
//! Accuracy rules:
//! - an email must be on the company's own domain (or the same brand on
//!   another TLD); a free-mail address only when the page labels it HR;
//! - a person's own address or LinkedIn profile only when the words around
//!   it say HR / recruiting or founder / CEO / director;
//! - phone numbers only from `tel:` links or next to a phone label, and
//!   only valid Indian numbers;
//! - no-reply, privacy, legal, sales, support and similar addresses are left out.

use std::collections::HashSet;
use std::sync::LazyLock;

use regex::Regex;
use scraper::{ElementRef, Html, Selector};
use url::Url;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Kind {
    Email,
    Phone,
    Linkedin,
}

impl Kind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Kind::Email => "email",
            Kind::Phone => "phone",
            Kind::Linkedin => "linkedin",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub kind: Kind,
    /// Email lowercased, phone as +91XXXXXXXXXX, LinkedIn as a clean https URL.
    pub value: String,
    /// hr | general | founder | leadership
    pub role: &'static str,
    pub person_name: Option<String>,
    pub person_title: Option<String>,
    /// The words around it on the page (at most 200 characters).
    pub evidence: String,
}

static EMAIL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}\b").unwrap());
/// "hr [at] acme [dot] com", "hr(at)acme(dot)com"
static OBFUSCATED: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b([a-z0-9][a-z0-9._-]{0,63})\s*[\[\(\{]\s*at\s*[\]\)\}]\s*([a-z0-9-]+(?:\s*[\[\(\{]\s*dot\s*[\]\)\}]\s*[a-z0-9-]+)+)").unwrap()
});
static DOT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\s*[\[\(\{]\s*dot\s*[\]\)\}]\s*").unwrap());
static PHONE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:\+\s?91[\s.-]*|\b0)?\b\d(?:[\s.-]?\d){9,11}\b").unwrap());
static PHONE_LABEL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(phone|tel|telephone|call|mobile|mob|contact|whatsapp|ph)\b|☎|📞").unwrap());
static LINKEDIN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^https?://(?:[a-z]{2,3}\.)?linkedin\.com/(company|in)/([A-Za-z0-9\-_%.]+)/?").unwrap());

const HR_WORDS: &[&str] = &[
    "hr", "human resource", "recruit", "talent", "hiring", "career", "careers", "jobs", "job openings", "resume", "cv", "placement",
    "people team", "people operations", "openings", "vacancy", "vacancies", "apply",
];
const FOUNDER_WORDS: &[&str] = &["founder", "co-founder", "cofounder", "ceo", "chief executive", "managing director", "chairman", "owner", "proprietor"];
const LEADER_WORDS: &[&str] = &["director", "cto", "coo", "cfo", "president", "vice president", "head of", "partner", "chief"];

const HR_LOCAL: &[&str] = &["hr", "career", "job", "recruit", "talent", "hiring", "resume", "cv", "people", "placement", "hrd", "humanresource", "apply"];
const GENERAL_LOCAL: &[&str] = &["info", "contact", "hello", "enquiry", "enquiries", "inquiry", "office", "admin", "mail", "connect", "reach"];
const SKIP_LOCAL: &[&str] = &[
    "noreply", "no-reply", "no_reply", "donotreply", "do-not-reply", "privacy", "abuse", "legal", "webmaster", "postmaster", "support",
    "sales", "billing", "accounts", "account", "marketing", "press", "media", "security", "dpo", "grievance", "compliance", "help",
    "feedback", "complaint", "complaints", "invoice", "finance", "purchase", "procurement", "vendor", "partners", "partner", "investor",
    "investors", "ir", "newsletter", "unsubscribe", "bounce", "mailer-daemon", "test", "example", "user", "name", "email", "your",
    "yourname", "someone", "alert", "alerts", "fraud", "scam", "warning", "caution", "beware", "report",
];
const FREE_MAIL: &[&str] = &["gmail.com", "yahoo.com", "yahoo.co.in", "outlook.com", "hotmail.com", "rediffmail.com", "live.com", "icloud.com", "zoho.com", "proton.me"];
/// Never emails: file names that look like addresses (logo@2x.png).
const FILE_TLDS: &[&str] = &["png", "jpg", "jpeg", "gif", "svg", "webp", "css", "js", "ico", "pdf", "mp4", "woff", "woff2"];

fn has_any(text: &str, words: &[&str]) -> bool {
    let t = format!(" {} ", text.to_lowercase());
    words.iter().any(|w| {
        // whole word or phrase
        let mut from = 0;
        while let Some(i) = t[from..].find(w) {
            let at = from + i;
            let before = t[..at].chars().last().is_some_and(|c| !c.is_alphanumeric());
            let after = t[at + w.len()..].chars().next().is_some_and(|c| !c.is_alphanumeric());
            if before && after {
                return true;
            }
            from = at + w.len();
        }
        false
    })
}

/// founder / leadership / hr from the words around a person's contact.
fn person_role(context: &str) -> Option<(&'static str, String)> {
    let lower = context.to_lowercase();
    for (role, words) in [("founder", FOUNDER_WORDS), ("hr", HR_WORDS), ("leadership", LEADER_WORDS)] {
        if let Some(w) = words.iter().find(|w| has_any(&lower, &[w])) {
            return Some((role, title_case(w)));
        }
    }
    None
}

fn title_case(s: &str) -> String {
    match s {
        "ceo" | "cto" | "coo" | "cfo" | "hr" => s.to_uppercase(),
        _ => s.split(' ').map(|w| {
            let mut c = w.chars();
            c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
        }).collect::<Vec<_>>().join(" "),
    }
}

/// The site's domain without "www." (acme.in).
pub fn site_domain(website: &str) -> Option<String> {
    let u = Url::parse(website).or_else(|_| Url::parse(&format!("https://{website}"))).ok()?;
    let h = u.host_str()?.to_lowercase();
    Some(h.strip_prefix("www.").unwrap_or(&h).to_string())
}

/// The brand label of a domain: "acme" for acme.co.in / careers.acme.com.
fn brand(domain: &str) -> &str {
    let parts: Vec<&str> = domain.split('.').collect();
    let n = parts.len();
    let second_level = ["co", "com", "net", "org", "gov", "ac", "edu"];
    if n >= 3 && second_level.contains(&parts[n - 2]) {
        parts[n - 3]
    } else if n >= 2 {
        parts[n - 2]
    } else {
        domain
    }
}

/// Whether an email's domain belongs to the company.
pub fn own_domain(email_domain: &str, site: &str) -> bool {
    email_domain == site || email_domain.ends_with(&format!(".{site}")) || {
        let b = brand(site);
        b.len() >= 4 && brand(email_domain) == b
    }
}

/// Decodes %XX escapes (mailto:%20hr@acme.in).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Decodes Cloudflare's email protection (`data-cfemail`).
pub fn cf_decode(hex: &str) -> Option<String> {
    let bytes: Vec<u8> = (0..hex.len()).step_by(2).filter_map(|i| hex.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok())).collect();
    let (&key, rest) = bytes.split_first()?;
    let s: String = rest.iter().map(|b| (b ^ key) as char).collect();
    s.contains('@').then_some(s)
}

/// +91XXXXXXXXXX for a valid Indian mobile or landline number.
pub fn normalize_phone(raw: &str) -> Option<String> {
    let d: String = raw.chars().filter(char::is_ascii_digit).collect();
    let national = match d.len() {
        10 => d.clone(),
        11 if d.starts_with('0') => d[1..].to_string(),
        12 if d.starts_with("91") => d[2..].to_string(),
        13 if d.starts_with("091") => d[3..].to_string(),
        _ => return None,
    };
    let first = national.chars().next()?;
    // mobiles start 6–9; landlines start with an STD code 1–5 (never 0)
    if first == '0' {
        return None;
    }
    // all one digit, or a sequence: not a number anyone published
    if national.chars().all(|c| c == first) || national == "1234567890" || national == "9876543210" {
        return None;
    }
    Some(format!("+91{national}"))
}

fn clip(s: &str, max: usize) -> String {
    let flat = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        flat
    } else {
        flat.chars().take(max).collect::<String>() + "…"
    }
}

/// `max` characters either side of byte range [a, b) of `text`.
fn around(text: &str, a: usize, b: usize, max: usize) -> String {
    let start = text[..a].char_indices().rev().nth(max).map(|(i, _)| i).unwrap_or(0);
    let end = text[b..].char_indices().nth(max).map(|(i, _)| b + i).unwrap_or(text.len());
    text[start..end].to_string()
}

/// The nearest ancestor with enough text to say who the contact is (a team card).
fn card_text(el: ElementRef) -> String {
    let mut node = el;
    for _ in 0..4 {
        let t: String = node.text().collect::<Vec<_>>().join(" ");
        if t.split_whitespace().count() >= 3 {
            return t;
        }
        match node.parent().and_then(ElementRef::wrap) {
            Some(p) => node = p,
            None => break,
        }
    }
    node.text().collect::<Vec<_>>().join(" ")
}

/// Words that are never part of a person's name on a team page.
const NOT_NAME_WORDS: &[&str] = &[
    "pvt", "ltd", "limited", "private", "llp", "inc", "llc", "corp", "group", "technologies", "technology", "tech", "technolabs", "labs",
    "solutions", "software", "softech", "systems", "services", "infotech", "infosystems", "web", "digital", "global", "consulting", "it",
    "executive", "senior", "junior", "assistant", "associate", "vice", "head", "lead", "manager", "sales", "operations", "marketing",
    "engineering", "business", "development", "technical", "officer", "member", "board", "team", "our", "the", "meet", "about", "contact",
    "linkedin", "email", "mail", "phone", "read", "more", "know", "view", "profile", "india", "gujarat", "ahmedabad", "surat", "vadodara",
    "rajkot", "gandhinagar", "co", "is", "and", "of", "at", "a", "an", "mr", "ms", "mrs", "dr",
    "please", "note", "help", "accommodation", "accommodations", "request", "requests", "apply", "send", "write", "call", "us", "for",
    "to", "your", "resume", "cv", "career", "careers", "jobs", "job", "openings", "join", "hiring", "now", "today", "click", "here",
    "important", "notice", "disclaimer", "beware", "fraud", "alert", "candidates", "applicants", "inquiries", "enquiries", "questions",
];

/// A person's name from a team card: the first run of 2–3 capitalised
/// words that aren't company, title or place words ("Priya Shah").
fn person_name(text: &str) -> Option<String> {
    let mut run: Vec<&str> = Vec::new();
    let mut runs: Vec<Vec<&str>> = Vec::new();
    for raw in text.split(|c: char| c.is_whitespace() || matches!(c, ',' | '|' | '(' | ')' | ':' | '–' | '-' | '&' | '/')) {
        let w = raw.trim_matches(|c: char| !c.is_alphanumeric());
        let capitalised = w.chars().next().is_some_and(char::is_uppercase) && w.chars().skip(1).all(char::is_lowercase) && w.chars().count() >= 2;
        let stop = NOT_NAME_WORDS.contains(&w.to_lowercase().as_str()) || has_any(w, FOUNDER_WORDS) || has_any(w, LEADER_WORDS) || has_any(w, HR_WORDS);
        if capitalised && !stop && !run.contains(&w) {
            run.push(w);
        } else if !run.is_empty() {
            runs.push(std::mem::take(&mut run));
        }
    }
    if !run.is_empty() {
        runs.push(run);
    }
    runs.into_iter().find(|r| (2..=3).contains(&r.len())).map(|r| r.join(" "))
}

fn classify_email(email: &str, context: &str, site: &str) -> Option<(&'static str, Option<String>)> {
    let (local, domain) = email.split_once('@')?;
    if FILE_TLDS.iter().any(|t| domain.ends_with(&format!(".{t}"))) || domain.contains("example") || domain.contains("sentry") || domain.contains("wixpress") {
        return None;
    }
    let l = local.to_lowercase();
    let key = l.split(['.', '-', '_', '+']).collect::<Vec<_>>();
    let starts = |words: &[&str]| words.iter().any(|w| l == *w || l.starts_with(w) || key.contains(w));
    if SKIP_LOCAL.iter().any(|w| l == *w || key.first() == Some(w)) {
        return None;
    }
    let free = FREE_MAIL.contains(&domain);
    if free {
        // a free-mail address counts only where the page labels it HR
        return (starts(HR_LOCAL) || has_any(context, HR_WORDS)).then_some(("hr", None));
    }
    if !own_domain(domain, site) {
        return None;
    }
    if starts(HR_LOCAL) {
        return Some(("hr", None));
    }
    if GENERAL_LOCAL.iter().any(|w| l == *w || key.first() == Some(w)) {
        return Some(("general", None));
    }
    // a person's own address: only with HR or founder/leadership words around it
    person_role(context).map(|(role, title)| (role, Some(title)))
}

pub struct Page<'a> {
    pub url: &'a str,
    pub html: &'a str,
    /// The company's site domain (acme.in).
    pub site: &'a str,
}

/// Every contact the page publishes, deduplicated.
pub fn extract(page: &Page) -> Vec<Found> {
    let doc = Html::parse_document(page.html);
    // Text blocks (paragraphs, list items, cells, headings…): a contact in
    // plain text is judged only by the block it sits in, smallest first.
    let skip_sel = Selector::parse("script, style, noscript, template").unwrap();
    let skipped: HashSet<_> = doc.select(&skip_sel).flat_map(|e| e.descendants().map(|d| d.id())).collect();
    let block_sel = Selector::parse("p, li, td, th, dd, dt, address, h1, h2, h3, h4, h5, h6, label, small, strong, b, span, a, div, section, footer, article, header, body").unwrap();
    let mut blocks: Vec<String> = doc
        .select(&block_sel)
        .filter(|e| !skipped.contains(&e.id()))
        .filter(|e| e.children().any(|c| c.value().as_text().is_some_and(|t| !t.trim().is_empty())))
        .map(|e| e.text().collect::<Vec<_>>().join(" ").split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|t| !t.is_empty())
        .collect();
    blocks.sort_by_key(|b| b.len());
    blocks.dedup();
    let is_contact_page = page.url.to_lowercase().contains("contact");
    let mut out: Vec<Found> = Vec::new();
    let push = |f: Found, out: &mut Vec<Found>| {
        if let Some(existing) = out.iter_mut().find(|x| x.kind == f.kind && x.value == f.value) {
            // keep the most specific role
            if existing.role == "general" && f.role != "general" {
                *existing = f;
            }
        } else {
            out.push(f);
        }
    };

    // Links: mailto, tel, Cloudflare-protected emails, LinkedIn.
    let a_sel = Selector::parse("a[href]").unwrap();
    for a in doc.select(&a_sel) {
        let href = a.value().attr("href").unwrap_or("").trim();
        let ctx = card_text(a);
        let lower = href.to_lowercase();
        let email = if let Some(rest) = lower.strip_prefix("mailto:") {
            Some(percent_decode(rest.split(['?', ',', ';']).next().unwrap_or("")).trim().to_string())
        } else if let Some(i) = lower.find("/cdn-cgi/l/email-protection#") {
            cf_decode(&href[i + 28..]).map(|e| e.to_lowercase())
        } else {
            None
        };
        if let Some(e) = email.filter(|e| EMAIL.is_match(e)) {
            if let Some((role, title)) = classify_email(&e, &ctx, page.site) {
                let name = title.as_ref().and_then(|_| person_name(&ctx));
                push(Found { kind: Kind::Email, value: e, role, person_name: name, person_title: title, evidence: clip(&ctx, 200) }, &mut out);
            }
            continue;
        }
        if let Some(num) = lower.strip_prefix("tel:") {
            if let Some(p) = normalize_phone(num) {
                let role = if has_any(&ctx, HR_WORDS) { "hr" } else { "general" };
                push(Found { kind: Kind::Phone, value: p, role, person_name: None, person_title: None, evidence: clip(&ctx, 200) }, &mut out);
            }
            continue;
        }
        if let Some(c) = LINKEDIN.captures(href) {
            let slug = c[2].trim_end_matches('/');
            let kind = c[1].to_lowercase();
            if kind == "company" {
                push(
                    Found {
                        kind: Kind::Linkedin,
                        value: format!("https://www.linkedin.com/company/{slug}"),
                        role: "general",
                        person_name: None,
                        person_title: None,
                        evidence: clip(&ctx, 200),
                    },
                    &mut out,
                );
            } else if let Some((role, title)) = person_role(&ctx) {
                push(
                    Found {
                        kind: Kind::Linkedin,
                        value: format!("https://www.linkedin.com/in/{slug}"),
                        role,
                        person_name: person_name(&ctx),
                        person_title: Some(title),
                        evidence: clip(&ctx, 200),
                    },
                    &mut out,
                );
            }
        }
    }
    // Cloudflare-protected emails outside links.
    let cf_sel = Selector::parse("[data-cfemail]").unwrap();
    for el in doc.select(&cf_sel) {
        if let Some(e) = el.value().attr("data-cfemail").and_then(cf_decode).map(|e| e.to_lowercase()) {
            let ctx = card_text(el);
            if let Some((role, title)) = classify_email(&e, &ctx, page.site) {
                let name = title.as_ref().and_then(|_| person_name(&ctx));
                push(Found { kind: Kind::Email, value: e, role, person_name: name, person_title: title, evidence: clip(&ctx, 200) }, &mut out);
            }
        }
    }

    // Plain text, block by block (smallest first; the first block that
    // gives a value a role decides it).
    for text in &blocks {
        let text = text.as_str();
        let mut candidates: Vec<(String, usize, usize)> = EMAIL.find_iter(text).map(|m| (m.as_str().to_lowercase(), m.start(), m.end())).collect();
        for c in OBFUSCATED.captures_iter(text) {
            let m = c.get(0).unwrap();
            let domain = DOT.replace_all(&c[2], ".").to_lowercase();
            candidates.push((format!("{}@{}", c[1].to_lowercase(), domain), m.start(), m.end()));
        }
        for (e, a, b) in candidates {
            let e = e.trim_end_matches('.').to_string();
            if out.iter().any(|x| x.kind == Kind::Email && x.value == e) {
                continue;
            }
            let ctx = around(text, a, b, 160);
            if let Some((role, title)) = classify_email(&e, &ctx, page.site) {
                let name = title.as_ref().and_then(|_| person_name(&ctx));
                out.push(Found { kind: Kind::Email, value: e, role, person_name: name, person_title: title, evidence: clip(&ctx, 200) });
            }
        }
        // Phone numbers: only right after a phone label.
        for m in PHONE.find_iter(text) {
            let Some(p) = normalize_phone(m.as_str()) else { continue };
            if out.iter().any(|x| x.kind == Kind::Phone && x.value == p) {
                continue;
            }
            // the 40 characters just before the number (not after it)
            let from = text[..m.start()].char_indices().rev().nth(39).map(|(i, _)| i).unwrap_or(0);
            let before = text[from..m.start()].to_string();
            let near: String = before.chars().rev().take(30).collect::<Vec<_>>().into_iter().rev().collect();
            let hr_label = has_any(&near, &["hr", "career", "careers", "recruitment", "hiring", "jobs"]);
            if !PHONE_LABEL.is_match(&before) && !hr_label {
                continue;
            }
            let ctx = around(text, m.start(), m.end(), 120);
            let role = if hr_label || has_any(&before, HR_WORDS) {
                "hr"
            } else if is_contact_page || has_any(&before, &["contact", "office", "call", "phone", "tel", "telephone", "mobile"]) {
                "general"
            } else {
                continue;
            };
            out.push(Found { kind: Kind::Phone, value: p, role, person_name: None, person_title: None, evidence: clip(&ctx, 200) });
        }
    }
    out
}

/// Same-site links worth visiting for contacts (contact, careers, about,
/// team pages), absolute, at most `max`.
pub fn contact_links(base: &str, html: &str, site: &str, max: usize) -> Vec<String> {
    let Ok(base) = Url::parse(base) else { return vec![] };
    let doc = Html::parse_document(html);
    let a_sel = Selector::parse("a[href]").unwrap();
    let want = ["contact", "career", "job", "about", "team", "leadership", "people", "founder", "management", "reach", "hr", "work-with-us", "join"];
    let mut out: Vec<String> = Vec::new();
    for a in doc.select(&a_sel) {
        let Some(href) = a.value().attr("href") else { continue };
        let Ok(mut u) = base.join(href) else { continue };
        u.set_fragment(None);
        let Some(host) = u.host_str().map(str::to_lowercase) else { continue };
        if !(host == site || host.ends_with(&format!(".{site}"))) || !matches!(u.scheme(), "http" | "https") {
            continue;
        }
        let label = format!("{} {}", u.path().to_lowercase(), a.text().collect::<String>().to_lowercase());
        if want.iter().any(|w| label.contains(w)) && !FILE_TLDS.iter().any(|t| u.path().to_lowercase().ends_with(&format!(".{t}"))) {
            let s = u.to_string();
            if !out.contains(&s) {
                out.push(s);
            }
        }
        if out.len() >= max {
            break;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(html: &str) -> Vec<Found> {
        extract(&Page { url: "https://acme.in/contact-us", html, site: "acme.in" })
    }
    fn values(f: &[Found]) -> Vec<(&str, &str)> {
        f.iter().map(|x| (x.value.as_str(), x.role)).collect()
    }

    #[test]
    fn role_addresses_on_the_company_domain() {
        let f = run(r#"<body>
            <p>For careers write to <a href="mailto:careers@acme.in?subject=CV">careers@acme.in</a></p>
            <p>General: info@acme.in. Sales: sales@acme.in. <a href="mailto:noreply@acme.in">x</a></p>
            <p>Partner: someone@othercorp.com</p>
            <img src="logo@2x.png"></body>"#);
        assert_eq!(values(&f), vec![("careers@acme.in", "hr"), ("info@acme.in", "general")]);
        assert!(f[0].evidence.contains("careers"));
    }

    #[test]
    fn people_only_with_a_role_next_to_them() {
        let f = run(r#"<body>
            <div class="card"><h3>Priya Shah</h3><p>Founder &amp; CEO</p><a href="https://www.linkedin.com/in/priya-shah-123/">LinkedIn</a></div>
            <div class="card"><h3>Rahul Mehta</h3><p>Senior Engineer</p><a href="https://linkedin.com/in/rahulm">LinkedIn</a></div>
            <p>Talk to our HR manager Neha at neha.patel@acme.in</p>
            <p>Our engineer amit@acme.in loves Rust</p>
            <a href="https://www.linkedin.com/company/acme-tech/">Follow us</a></body>"#);
        let v = values(&f);
        assert!(v.contains(&("https://www.linkedin.com/in/priya-shah-123", "founder")), "{v:?}");
        assert!(v.contains(&("neha.patel@acme.in", "hr")), "{v:?}");
        assert!(v.contains(&("https://www.linkedin.com/company/acme-tech", "general")), "{v:?}");
        assert!(!v.iter().any(|(x, _)| x.contains("rahulm") || x.contains("amit@")), "{v:?}");
        let priya = f.iter().find(|x| x.value.contains("priya")).unwrap();
        assert_eq!(priya.person_name.as_deref(), Some("Priya Shah"));
        assert_eq!(priya.person_title.as_deref(), Some("Founder"));
    }

    #[test]
    fn names_skip_company_and_title_words() {
        assert_eq!(person_name("CEO, iFlair Web Technologies Pvt. Ltd. Viral Doshi is a leader").as_deref(), Some("Viral Doshi"));
        assert_eq!(person_name("Executive Director Atman Rathod is a leading entrepreneur").as_deref(), Some("Atman Rathod"));
        assert_eq!(person_name("Hemang Shah Hemang Shah serves as Assistant Vice President").as_deref(), Some("Hemang Shah"));
        assert_eq!(person_name("Akash Patel Head of Sales and Operations").as_deref(), Some("Akash Patel"));
        assert_eq!(person_name("Founder and CEO Mehul Rajput").as_deref(), Some("Mehul Rajput"));
        assert_eq!(person_name("Follow us on LinkedIn"), None);
        assert_eq!(person_name("Hitesh Umaletiya Co-Founder LinkedIn").as_deref(), Some("Hitesh Umaletiya"));
    }

    #[test]
    fn phones_need_a_label_and_must_be_valid() {
        let f = run(r#"<body>
            <p>HR desk: Phone +91 98250 12345</p>
            <p>Office tel: 0265-2345678</p>
            <a href="tel:+919999999999">Call</a>
            <p>CIN U72200GJ2015PTC082345 GST 24AAACA1234A1Z5 since 2015</p>
            <p>Order 9825012399 shipped</p></body>"#);
        let v = values(&f);
        assert!(v.contains(&("+919825012345", "hr")), "{v:?}");
        assert!(v.contains(&("+912652345678", "general")), "{v:?}");
        assert!(!v.iter().any(|(x, _)| x.contains("9999999999") || x.contains("9825012399")), "{v:?}");
    }

    #[test]
    fn obfuscated_cloudflare_and_free_mail() {
        // Cloudflare: key 0x42 xor "hr@acme.in"
        let enc: String = std::iter::once(0x42u8).chain("hr@acme.in".bytes().map(|b| b ^ 0x42)).map(|b| format!("{b:02x}")).collect();
        let html = format!(
            r#"<body><a href="/cdn-cgi/l/email-protection#{enc}">[email protected]</a>
            <p>jobs [at] acme [dot] in</p>
            <p>Send your resume to acmehr.jobs@gmail.com</p>
            <p>Owner's mail: ramesh1975@gmail.com</p></body>"#
        );
        let found = run(&html);
        let v = values(&found);
        assert!(v.contains(&("hr@acme.in", "hr")), "{v:?}");
        assert!(v.contains(&("jobs@acme.in", "hr")), "{v:?}");
        assert!(v.contains(&("acmehr.jobs@gmail.com", "hr")), "{v:?}");
        assert!(!v.iter().any(|(x, _)| x.contains("ramesh1975")), "{v:?}");
    }

    #[test]
    fn same_brand_other_tld_counts() {
        let f = extract(&Page { url: "https://acmetech.in/", html: "<body>Write to hr@acmetech.com or hr@acmetechnologies.com</body>", site: "acmetech.in" });
        assert_eq!(values(&f), vec![("hr@acmetech.com", "hr")]);
    }

    #[test]
    fn encoded_mailto_and_career_phone_labels() {
        let f = run(r#"<body><a href="mailto:%20careers@acme.in">Email Your CV</a>
            <p>SALES INQUIRIES +91 8487006480 CAREER INQUIRIES +91 8160047106</p></body>"#);
        let v = values(&f);
        assert!(v.contains(&("careers@acme.in", "hr")), "{v:?}");
        assert!(v.contains(&("+918160047106", "hr")), "{v:?}");
        assert!(!v.iter().any(|(x, _)| x.contains("8487006480")), "a sales number isn't an HR or contact-page number: {v:?}");
        assert!(f.iter().all(|x| x.person_title.is_none()), "{f:?}");
    }

    #[test]
    fn phone_numbers_normalise() {
        assert_eq!(normalize_phone("+91 98250-12345").as_deref(), Some("+919825012345"));
        assert_eq!(normalize_phone("0265 2345678").as_deref(), Some("+912652345678"));
        assert_eq!(normalize_phone("12345"), None);
        assert_eq!(normalize_phone("0000000000"), None);
    }

    #[test]
    fn finds_contact_pages() {
        let html = r#"<a href="/contact-us">Contact</a><a href="https://acme.in/careers#open">Careers</a>
            <a href="https://other.com/contact">x</a><a href="/blog/post">Blog</a><a href="/brochure.pdf">About (PDF)</a>"#;
        assert_eq!(contact_links("https://acme.in/", html, "acme.in", 8), vec!["https://acme.in/contact-us", "https://acme.in/careers"]);
    }

    #[test]
    fn notices_are_not_names_or_hr() {
        let html = r#"<html><body><p>Please Note: we never ask for money. Report fraud to <a href="mailto:alert@acme.com">alert@acme.com</a></p>
            <p>Help Accommodation requests: <a href="mailto:applicant.acc@acme.com">applicant.acc@acme.com</a> for candidates</p></body></html>"#;
        let found = extract(&Page { url: "https://acme.com/careers", html, site: "acme.com" });
        assert!(found.iter().all(|c| c.value != "alert@acme.com"), "{found:?}");
        assert!(found.iter().all(|c| c.person_name.is_none()), "{found:?}");
    }
}
