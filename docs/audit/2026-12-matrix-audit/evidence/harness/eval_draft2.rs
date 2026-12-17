
#[cfg(test)]
mod audit_draft2 {
    use super::*;
    #[tokio::test]
    async fn audit2_factual_drafts() {
        let Ok(key) = std::env::var("AUDIT_GROQ") else { return };
        let ai = crate::llm::Llm::groq(crate::config::Secret::new(key), "https://api.groq.com", "openai/gpt-oss-120b").unwrap();
        let c = "Name: Asha Patel\nCurrent role: Frontend Developer\nYears of experience: 3\nCity: Vadodara\nSkills: React, TypeScript\nCurrent company: Acme Labs\nHeadline: not given";
        let j = "Title: React Developer\nCompany: Orbit Labs\nSkills: React, Node.js, AWS\nSummary: Build dashboards. 5 years of experience needed.";
        for qs in [vec!["Tell us about your eligibility to work", "Tell us when you can start", "Describe your certifications"], vec!["Tell us your remuneration", "Tell us about your backlogs", "Tell us your hourly rate"]] {
            let asked: Vec<String> = qs.iter().map(|s| s.to_string()).collect();
            let user = format!("<candidate>\n{c}\n</candidate>\n<job>\n{j}\n</job>\n<questions>\n{}\n</questions>", asked.iter().map(|q| serde_json::to_string(q).unwrap()).collect::<Vec<_>>().join("\n"));
            match ai.stream(&Trace_off(), "d", SYSTEM, &user, |_| {}).await {
                Ok(r) => { let m = parse_reply(&r.text, &asked); for q in &asked { let x = m.get(q).and_then(|v| v.as_str()).unwrap_or(""); println!("EVALF|{q}|accepted={}|{}", acceptable(x, &format!("{c}\n{j}"), None), x.replace('\n', " / ")); } }
                Err(e) => println!("EVALERR|{e}"),
            }
        }
    }
    #[allow(non_snake_case)]
    fn Trace_off() -> crate::observe::Trace { crate::observe::Trace::off() }
}
