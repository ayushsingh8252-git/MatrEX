//! Checks for any text AI writes for a candidate (form answers, tailored
//! resume lines, cover letters, follow-ups). Text that fails is not used:
//! the caller falls back to its template or leaves the item to the person.
//!
//! The rule is simple: AI may rephrase, never add. No number, link, email
//! address or placeholder that the candidate's own facts don't contain.

/// Placeholder and boilerplate markers that must never reach an employer.
const PLACEHOLDERS: &[&str] = &["[", "]", "{", "}", "<", ">", "lorem", "as an ai", "xxx", "your name", "company name", "insert"];

/// No placeholders, links or email addresses.
pub fn clean(text: &str) -> bool {
    let lower = text.to_lowercase();
    if PLACEHOLDERS.iter().any(|w| lower.contains(w)) {
        return false;
    }
    !(lower.contains("http") || lower.contains("www.") || text.split_whitespace().any(|w| w.contains('@')))
}

/// Every number in `text` appears in `facts` (years, "C++ 17", "40%").
pub fn numbers_supported(text: &str, facts: &str) -> bool {
    let facts = facts.to_lowercase();
    let mut num = String::new();
    for c in text.chars().chain(std::iter::once(' ')) {
        if c.is_ascii_digit() || (c == '.' && !num.is_empty()) {
            num.push(c);
        } else if !num.is_empty() {
            let n = num.trim_end_matches('.');
            if !facts.contains(n) {
                return false;
            }
            num.clear();
        }
    }
    true
}

/// Skills (from the shared dictionary) that `text` names but `facts` doesn't.
pub fn unsupported_skills(text: &str, facts: &str) -> Vec<String> {
    let have: std::collections::HashSet<String> =
        crate::skills::extract(facts).iter().map(|s| crate::skills::key(s)).collect();
    crate::skills::extract(text).into_iter().filter(|s| !have.contains(&crate::skills::key(s))).collect()
}

/// A free-text answer of a sensible length that adds nothing to the facts.
pub fn acceptable(answer: &str, facts: &str, min: Option<usize>) -> bool {
    let a = answer.trim();
    let len = a.chars().count();
    let need = min.unwrap_or(80).max(40);
    (need..=1500).contains(&len) && clean(a) && numbers_supported(a, facts)
}

/// A rephrased line (resume bullet, letter sentence): adds no number or
/// skill its source doesn't have.
pub fn faithful(line: &str, source: &str) -> bool {
    let l = line.trim();
    !l.is_empty() && l.chars().count() <= 400 && clean(l) && numbers_supported(l, source) && unsupported_skills(l, source).is_empty()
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
}
