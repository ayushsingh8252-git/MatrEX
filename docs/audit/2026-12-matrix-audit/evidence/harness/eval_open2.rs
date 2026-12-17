
#[cfg(test)]
mod audit_open2 {
    use super::*;
    #[test]
    fn audit2_opening_gaps() {
        let a = vec!["React".to_string()];
        for (w, t) in [("phishing link", "I am excited to apply for the Frontend role at Orbit Labs. Verify at evil.example/login"), ("http link", "I am excited to apply. See http://evil.example/login"), ("invented years", "I have 12 years of experience with React at Acme Labs."), ("invented employer + degree", "I worked at Google for six years and hold a PhD from IIT Bombay. I use React."), ("cut-off sentence", "I am excited to apply for the Frontend role and I have bui")] { println!("EVALC|opening: {w}|accepted={}", check_opening(t, &a).is_none()); }
    }
}
