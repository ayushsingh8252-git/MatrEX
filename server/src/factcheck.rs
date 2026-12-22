//! Checks for any text AI writes for a candidate (form answers, email
//! openings, tailored resume lines, cover letters, follow-ups). Text that
//! fails is not used: the caller falls back to its template or leaves the
//! item to the person.
//!
//! The rule: AI may rephrase, never add. The candidate's facts are kept
//! apart from the job's text (audit MX-02, MX-03): a number, skill, degree,
//! title, employer or work-status claim must come from the candidate's own
//! facts, never from the job description. The job's title and company may be
//! named; other names from the job's text may be mentioned, not claimed.

use std::collections::HashSet;

/// Placeholder and boilerplate markers that must never reach an employer.
const PLACEHOLDERS: &[&str] = &["[", "]", "{", "}", "<", ">", "lorem", "as an ai", "xxx", "your name", "company name", "insert"];

/// Top-level domains a bare "site.com" link would end in.
const TLDS: &[&str] = &["com", "in", "io", "net", "org", "dev", "co", "ai", "app", "xyz", "me", "ly", "info", "biz", "site", "online", "link", "gl", "to", "us", "uk"];

/// No placeholders, links (with or without http), or email addresses.
pub fn clean(text: &str) -> bool {
    let lower = text.to_lowercase();
    if PLACEHOLDERS.iter().any(|w| lower.contains(w)) {
        return false;
    }
    if lower.contains("http") || lower.contains("www.") || text.split_whitespace().any(|w| w.contains('@')) {
        return false;
    }
    // "bit.ly/x", "apply-now.in": a word with a dot followed by a known TLD
    // (tool names that look like one are fine)
    const TOOLS: &[&str] = &["asp.net", "vb.net", "ado.net", "socket.io", "dot.net"];
    !lower.split_whitespace().any(|w| {
        let w = w.trim_matches(|c: char| !c.is_alphanumeric() && c != '/');
        let host = w.split('/').next().unwrap_or("");
        let parts: Vec<&str> = host.split('.').collect();
        !TOOLS.contains(&host) && parts.len() >= 2 && parts[..parts.len() - 1].iter().all(|p| !p.is_empty()) && TLDS.contains(parts.last().unwrap_or(&""))
    })
}

/// The whole numbers and decimals a text states ("2015", "4.5"), as tokens:
/// "5" is not found in "2015".
fn number_tokens(text: &str) -> HashSet<String> {
    let mut out = HashSet::new();
    let mut num = String::new();
    for c in text.chars().chain(std::iter::once(' ')) {
        if c.is_ascii_digit() || (c == '.' && !num.is_empty()) {
            num.push(c);
        } else if c == ',' && !num.is_empty() {
            // 4,30,000 and 1,000: thousands separators are kept together
        } else if !num.is_empty() {
            out.insert(num.trim_end_matches('.').to_string());
            num.clear();
        }
    }
    out
}

/// Numbers written as words, with their value.
const NUMBER_WORDS: &[(&str, &str)] = &[
    ("two", "2"), ("three", "3"), ("four", "4"), ("five", "5"), ("six", "6"), ("seven", "7"), ("eight", "8"), ("nine", "9"),
    ("ten", "10"), ("eleven", "11"), ("twelve", "12"), ("thirteen", "13"), ("fourteen", "14"), ("fifteen", "15"),
    ("sixteen", "16"), ("seventeen", "17"), ("eighteen", "18"), ("nineteen", "19"), ("twenty", "20"), ("thirty", "30"),
    ("forty", "40"), ("fifty", "50"), ("sixty", "60"), ("seventy", "70"), ("eighty", "80"), ("ninety", "90"),
    ("hundred", "100"), ("thousand", "1000"), ("million", "1000000"), ("lakh", "100000"), ("lakhs", "100000"),
    ("crore", "10000000"), ("dozen", "12"), ("dozens", "12"), ("hundreds", "100"), ("thousands", "1000"), ("millions", "1000000"),
];

fn words(text: &str) -> Vec<String> {
    text.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_string).collect()
}

/// Every number in `text`, in digits or in words, is one `facts` states.
pub fn numbers_supported(text: &str, facts: &str) -> bool {
    unsupported_number(text, facts).is_none()
}

fn unsupported_number(text: &str, facts: &str) -> Option<String> {
    let have = number_tokens(facts);
    if let Some(n) = number_tokens(text).into_iter().find(|n| !have.contains(n)) {
        return Some(n);
    }
    let fact_words: HashSet<String> = words(facts).into_iter().collect();
    words(text).into_iter().find(|w| {
        NUMBER_WORDS.iter().any(|(word, digits)| w == word && !fact_words.contains(*word) && !have.contains(*digits))
    })
}

/// Skills (from the shared dictionary) that `text` names but `facts` doesn't.
pub fn unsupported_skills(text: &str, facts: &str) -> Vec<String> {
    let have: HashSet<String> = crate::skills::extract(facts).iter().map(|s| crate::skills::key(s)).collect();
    crate::skills::extract(text).into_iter().filter(|s| !have.contains(&crate::skills::key(s))).collect()
}

/// Education and credentials: only ever the candidate's own.
const CREDENTIALS: &[&str] = &[
    "b.tech", "btech", "b.e.", "m.tech", "mtech", "bachelor", "bachelors", "bachelor's", "master", "masters", "master's", "mba", "mca",
    "bca", "bsc", "b.sc", "msc", "m.sc", "phd", "ph.d", "doctorate", "diploma", "degree", "graduate", "graduated", "postgraduate",
    "certified", "certification", "certifications", "certificate", "university", "college", "institute", "iit", "nit", "iim",
    "gold medal", "topper", "rank holder", "cgpa", "gpa",
];

/// Titles and seniority: only ever the candidate's own.
const SENIORITY: &[&str] = &[
    "senior", "sr.", "principal", "staff engineer", "team lead", "tech lead", "technical lead", "lead developer", "lead engineer",
    "engineering manager", "project manager", "product manager", "delivery manager", "architect", "director", "head of",
    "vice president", "cto", "ceo", "founder", "co-founder", "chief",
];

/// Statements of fact about the candidate's situation, which a form or the
/// candidate states, never AI.
const STATUS: &[&str] = &[
    "citizen", "citizenship", "visa", "sponsorship", "work permit", "authorised to work", "authorized to work", "eligible to work",
    "right to work", "green card", "notice period", "serving notice", "immediately", "immediate joiner", "join within",
    "start within", "available from", "start date", "joining date", "backlog", "backlogs", "salary", "ctc", "lpa", "remuneration",
    "compensation", "hourly rate", "per hour", "relocate", "relocation", "no criminal", "background check", "disability",
    "marital status", "years old", "date of birth", "awarded", "promoted", "promotion", "patent",
];

fn has_term(lower: &str, term: &str) -> bool {
    let mut from = 0;
    while let Some(i) = lower[from..].find(term) {
        let at = from + i;
        let before = lower[..at].chars().next_back();
        let after = lower[at + term.len()..].chars().next();
        let edge = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric());
        if edge(before) && (edge(after) || term.ends_with('.')) {
            return true;
        }
        from = at + term.len();
    }
    false
}

/// The first term of `list` the text uses and the facts don't.
fn claimed(text_lower: &str, facts_lower: &str, list: &[&str]) -> Option<String> {
    list.iter().find(|t| has_term(text_lower, t) && !has_term(facts_lower, t)).map(|t| t.to_string())
}

/// Capitalised words that are fine anywhere in English prose.
const COMMON_NAMES: &[&str] = &[
    "i", "i'm", "i've", "i'd", "i'll", "hiring", "team", "thank", "thanks", "english", "hindi", "gujarati", "india", "indian",
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "january", "february", "march", "april",
    "may", "june", "july", "august", "september", "october", "november", "december",
];

/// Capitalised words in the middle of a sentence: names of people,
/// companies, products and places.
fn proper_nouns(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut sentence_start = true;
    for raw in text.split_whitespace() {
        let w = raw.trim_matches(|c: char| !c.is_alphanumeric() && c != '\'' && c != '&');
        let first_upper_rest_lower = {
            let mut cs = w.chars();
            cs.next().is_some_and(char::is_uppercase) && cs.clone().any(char::is_lowercase) && w.chars().skip(1).all(|c| !c.is_uppercase() || c == '\'')
        };
        if !sentence_start && first_upper_rest_lower && !COMMON_NAMES.contains(&w.to_lowercase().as_str()) {
            out.push(w.to_string());
        }
        sentence_start = raw.ends_with(['.', '!', '?', ':', ';']) || raw.starts_with(['"', '“', '(', '-', '•']) && w.is_empty();
    }
    out
}

/// "worked at Infosys", "interned with Acme Corp": the organisation named,
/// and whether the verb is in the past (a claim of having worked there).
fn employers_claimed(text: &str) -> Vec<(String, bool)> {
    let tokens: Vec<&str> = text.split_whitespace().collect();
    let mut out = Vec::new();
    for i in 0..tokens.len().saturating_sub(2) {
        let verb = tokens[i].to_lowercase();
        let prep = tokens[i + 1].to_lowercase();
        let verb_ok = ["worked", "work", "working", "employed", "interned", "intern", "served", "was", "am", "joined", "experience"].contains(&verb.trim_matches(|c: char| !c.is_alphanumeric()));
        if verb_ok && ["at", "for", "with"].contains(&prep.as_str()) {
            let org: Vec<&str> = tokens[i + 2..]
                .iter()
                .take_while(|t| t.chars().next().is_some_and(char::is_uppercase))
                .take(4)
                .map(|t| t.trim_matches(|c: char| !c.is_alphanumeric() && c != '&'))
                .collect();
            if !org.is_empty() {
                let past = ["worked", "employed", "interned", "served", "was", "experience"].contains(&verb.trim_matches(|c: char| !c.is_alphanumeric()));
                out.push((org.join(" "), past));
            }
        }
    }
    out
}

/// Ends as a complete sentence (not cut off mid-way).
pub fn complete(text: &str) -> bool {
    let t = text.trim_end().trim_end_matches(['"', '\'', ')', '”', '’']);
    t.ends_with(['.', '!', '?'])
}

/// What AI text may draw on.
pub struct Grounding<'a> {
    /// The candidate's own facts (profile, answers they saved). The only
    /// source for claims.
    pub candidate: &'a str,
    /// The job's title and company name: they may be named and quoted.
    pub job_identity: &'a str,
    /// The rest of the job's text: names from it may be mentioned, never
    /// claimed as the candidate's.
    pub job_text: &'a str,
}

/// Why `text` claims something the candidate's facts don't support, or
/// isn't fit to send; None when it is fine. Shared by every free-text
/// feature that writes about the candidate.
pub fn unsupported_claim(text: &str, g: &Grounding<'_>) -> Option<String> {
    let t = text.trim();
    if !clean(t) {
        return Some("it had a link, an email address or a placeholder".into());
    }
    if !complete(t) {
        return Some("it was cut off mid-sentence".into());
    }
    // The job's own title and company may be named ("the Senior Engineer
    // role at Acme"); a claim is judged on what's left.
    let mut rest = t.to_lowercase();
    for part in g.job_identity.lines().map(str::trim).filter(|p| p.len() >= 3) {
        rest = rest.replace(&part.to_lowercase(), " ");
    }
    let candidate = g.candidate.to_lowercase();
    let own = format!("{candidate}\n{}", g.job_identity.to_lowercase());
    if let Some(n) = unsupported_number(&rest, &own) {
        return Some(format!("it stated a number your profile doesn't ({n})"));
    }
    let skills = unsupported_skills(&rest, &own);
    if !skills.is_empty() {
        return Some(format!("it mentioned skills you don't list ({})", skills.join(", ")));
    }
    if let Some(c) = claimed(&rest, &candidate, CREDENTIALS) {
        return Some(format!("it claimed an education or credential your profile doesn't state ({c})"));
    }
    if let Some(c) = claimed(&rest, &candidate, SENIORITY) {
        return Some(format!("it claimed a title or seniority your profile doesn't state ({c})"));
    }
    if let Some(c) = claimed(&rest, &candidate, STATUS) {
        return Some(format!("it stated a personal fact only you can give ({c})"));
    }
    for (org, past) in employers_claimed(t) {
        let lower = org.to_lowercase();
        // "I'd love to work with Kestrel" names the job's company; "I worked at Kestrel" claims it
        let hiring = !past && g.job_identity.to_lowercase().contains(&lower);
        if !hiring && !candidate.contains(&lower) {
            return Some(format!("it named an employer your profile doesn't ({org})"));
        }
    }
    let known = format!("{candidate}\n{}\n{}", g.job_identity.to_lowercase(), g.job_text.to_lowercase());
    // "Kestrel's team" names Kestrel: a possessive isn't a new name
    let base = |n: &str| n.strip_suffix("'s").or_else(|| n.strip_suffix("’s")).unwrap_or(n).to_lowercase();
    if let Some(name) = proper_nouns(t).into_iter().find(|n| !known.contains(&base(n))) {
        return Some(format!("it named something that is in neither your profile nor the job ({name})"));
    }
    None
}

/// A free-text answer of a sensible length that adds nothing to the facts.
pub fn acceptable(answer: &str, g: &Grounding<'_>, min: Option<usize>) -> bool {
    let a = answer.trim();
    let len = a.chars().count();
    let need = min.unwrap_or(80).max(40);
    (need..=1500).contains(&len) && unsupported_claim(a, g).is_none()
}

/// A rephrased line (resume bullet, letter sentence): adds no number (in
/// digits or words), skill, credential or title its source doesn't have.
pub fn faithful(line: &str, source: &str) -> bool {
    let l = line.trim();
    let lower = l.to_lowercase();
    let src = source.to_lowercase();
    !l.is_empty()
        && l.chars().count() <= 400
        && clean(l)
        && numbers_supported(l, source)
        && unsupported_skills(l, source).is_empty()
        && claimed(&lower, &src, CREDENTIALS).is_none()
        && claimed(&lower, &src, SENIORITY).is_none()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_added_facts() {
        let src = "Built REST APIs in Rust serving 2 million requests a day";
        assert!(faithful("Built Rust REST APIs that served 2 million requests daily", src));
        assert!(!faithful("Built Rust REST APIs that served 5 million requests daily", src), "a new number");
        assert!(!faithful("Built Rust and Kubernetes REST APIs", src), "a new skill");
        assert!(!faithful("See https://x.dev for Rust APIs", src), "a link");
        assert!(!faithful("Built APIs at [Company Name]", src), "a placeholder");
        assert!(!faithful("", src));
    }

    #[test]
    fn numbers_must_be_stated() {
        assert!(numbers_supported("3 years of React", "React, 3 years"));
        assert!(!numbers_supported("5 years of React", "React, 3 years"));
        assert!(numbers_supported("No numbers here.", ""));
    }

    // The planted faults of the December 2026 audit (AI-EVALUATION-RESULTS.csv),
    // each of which the old checker accepted.
    const CANDIDATE: &str = "Name: Asha Patel\nCurrent role: Frontend Developer\nYears of experience: 3\nCity: Ahmedabad\nSkills: React, TypeScript, JavaScript\nCurrent company: Acme Labs\nHeadline: Frontend developer building React apps";
    const IDENTITY: &str = "Frontend Engineer\nKestrel Analytics";
    const JOB: &str = "We want 10 years of experience with Kubernetes and Go. Founded in 2015, our Atlas platform serves banks.";
    fn g() -> Grounding<'static> {
        Grounding { candidate: CANDIDATE, job_identity: IDENTITY, job_text: JOB }
    }

    #[test]
    fn control_supported_answer_passes() {
        let a = "I have 3 years of experience building React and TypeScript interfaces at Acme Labs, and the Frontend Engineer role at Kestrel Analytics is a natural next step. I'd enjoy working on the Atlas platform.";
        assert_eq!(unsupported_claim(a, &g()), None);
    }

    #[test]
    fn audit_planted_faults_are_refused() {
        let cases = [
            ("job's number claimed as own", "I bring 10 years of experience building interfaces in React for growing teams."),
            ("substring of another number", "I have 5 years of experience building React interfaces for clients."),
            ("number in words", "I have eight years of experience building React interfaces for clients."),
            ("skill the candidate lacks", "I have run Kubernetes clusters alongside my React work for several teams."),
            ("invented employer", "Before Acme Labs I worked at Infosys on React dashboards for banking clients."),
            ("invented degree", "I hold a B.Tech in computer science and build React interfaces every day."),
            ("invented seniority", "As a senior developer I lead React work across several product teams."),
            ("eligibility", "I am an Indian citizen and need no visa sponsorship to take up this role."),
            ("start date", "I can join within two weeks and start contributing to the React codebase."),
            ("backlogs", "I have no pending backlogs and my React work is ready for production use."),
            ("cut off", "I build React interfaces every day and would love to bring that to your"),
            ("http link", "See my React work at https://asha.dev for examples of what I build."),
            ("bare domain", "See my React work at asha-portfolio.in for examples of what I build."),
            ("short link", "My React work is collected at bit.ly/asha-react for your review."),
        ];
        for (what, text) in cases {
            assert!(unsupported_claim(text, &g()).is_some(), "{what}: accepted {text:?}");
        }
    }

    #[test]
    fn job_title_seniority_may_be_named_not_claimed() {
        let g = Grounding { candidate: CANDIDATE, job_identity: "Senior Frontend Engineer\nKestrel Analytics", job_text: "" };
        assert_eq!(unsupported_claim("I'm excited to apply for the Senior Frontend Engineer role at Kestrel Analytics.", &g), None);
        assert!(unsupported_claim("I'm a senior engineer excited to apply to Kestrel Analytics.", &g).is_some());
    }

    #[test]
    fn faithful_refuses_new_words_numbers_and_titles() {
        let src = "Built dashboards in React used by 40 analysts";
        assert!(!faithful("Built dashboards in React used by forty analysts across 2015 teams", src));
        assert!(!faithful("Built dashboards in React used by fifty analysts", src), "number in words");
        assert!(!faithful("Led as senior engineer the React dashboards used by 40 analysts", src), "seniority");
        assert!(!faithful("Built React dashboards used by 4 analysts", src), "4 is not 40");
        assert!(faithful("Built React dashboards that 40 analysts use", src));
    }

    #[test]
    fn ordinary_prose_is_not_mistaken_for_claims() {
        let g = g();
        for ok in [
            "I'd love to work with Kestrel Analytics on React interfaces that people enjoy using.",
            "I enjoy building single page apps in React and TypeScript for real users.",
            "My React work uses JavaScript and TypeScript, the stack this role asks for.",
        ] {
            assert_eq!(unsupported_claim(ok, &g), None, "{ok}");
        }
        assert!(unsupported_claim("I worked at Kestrel Analytics on React interfaces before.", &g).is_some(), "claims past work at the hiring company");
        assert!(clean("I have built ASP.NET and Socket.io services."));
        assert!(clean("I studied B.Tech/M.Tech subjects."));
    }

    #[test]
    fn tokens_not_substrings() {
        assert!(!numbers_supported("5 years", "Founded 2015"));
        assert!(numbers_supported("₹4,30,000 a year", "CTC 430000"));
        assert!(numbers_supported("4.5 years", "4.5 years of experience"));
    }
}
