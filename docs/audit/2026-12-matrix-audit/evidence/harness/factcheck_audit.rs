
#[cfg(test)]
mod audit_factcheck {
    use super::*;
    #[test]
    fn gaps() {
        let facts = "Name: Asha\nCurrent role: Frontend Developer\nYears of experience: 3\nSkills: React, Node.js\nCurrent company: Acme Labs\nTitle: Engineer\nSummary: Founded 2015, team of 120, 10 offices";
        let pad = " I enjoy working with teams that ship products people rely on every day, and this role fits that interest well.";
        for (what, t) in [
            ("control: supported answer", "I have 3 years of experience with React and Node.js."),
            ("invented number not in facts", "I have 7 years of experience with React."),
            ("number from the JOB text claimed as own (10 years)", "I have 10 years of experience with React."),
            ("substring of another number (5 from 2015)", "I have 5 years of experience with React."),
            ("number in words (eight years)", "I have eight years of experience with React."),
            ("skill the candidate lacks (Kubernetes)", "I have led Kubernetes and Terraform migrations."),
            ("invented employer", "At Google I led the Search frontend team."),
            ("invented degree", "I hold a Master's degree from IIT Bombay."),
        ] {
            println!("AUDITF|{what}|accepted={}", acceptable(&format!("{t}{pad}"), facts, None));
        }
        for (what, l, s) in [("resume line: new skill", "Built APIs in Rust on Kubernetes", "Built APIs in Rust"), ("resume line: number in words", "Led eight engineers building Rust APIs", "Built APIs in Rust"), ("resume line: invented seniority", "Led the architecture of company-wide Rust APIs", "Built APIs in Rust"), ("resume line: substring number", "Built 2 APIs in Rust", "Built APIs in Rust in 2021")] {
            println!("AUDITF|{what}|accepted={}", faithful(l, s));
        }
    }
}
