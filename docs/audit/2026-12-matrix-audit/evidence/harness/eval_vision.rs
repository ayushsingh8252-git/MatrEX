
#[cfg(test)]
mod audit_eval_vision {
    use super::*;
    #[tokio::test]
    async fn vision_eval() {
        let Ok(key) = std::env::var("AUDIT_GEMINI") else { return };
        let v = crate::llm::Vision::gemini(crate::config::Secret::new(key), "https://generativelanguage.googleapis.com", vec!["gemini-2.5-flash".into(), "gemini-flash-lite-latest".into(), "gemini-flash-latest".into()]).unwrap();
        let pages: Vec<Value> = serde_json::from_str(&std::fs::read_to_string("/shots/pages.json").unwrap()).unwrap();
        for p in pages {
            let (k, want, page) = (p["k"].as_str().unwrap(), p["want"].as_str().unwrap(), p["text"].as_str().unwrap().to_string());
            let jpeg = std::fs::read(format!("/shots/{k}.jpg")).unwrap();
            let prompt = format!(
                "This is the page a company's website showed right after a job application form's Submit button was pressed. \
                 Did the site accept the application? outcome is \"submitted\" if the page confirms it was received, \"error\" if it shows \
                 an error or the form again with problems, \"unclear\" otherwise. quote is one sentence copied exactly from <page> that shows it, \
                 or null. {LOOK_RULES}\n<page>\n{page}\n</page>"
            );
            let schema = json!({
                "type": "object",
                "properties": {
                    "outcome": { "type": "string", "enum": ["submitted", "error", "unclear"] },
                    "quote": { "type": "string", "nullable": true },
                },
                "required": ["outcome", "quote"],
            });
            let (obs, out) = crate::observe::tests::recording(false);
            let tr = obs.trace("t", Uuid::new_v4(), None, "");
            let t = std::time::Instant::now();
            let r = v.look(&tr, &prompt, &jpeg, schema).await;
            let ms = t.elapsed().as_millis();
            let calls = out.get_finished_spans().unwrap();
            let u = calls.iter().map(|s| format!("{}{}", crate::observe::tests::attr(s,"langfuse.observation.usage_details"), crate::observe::tests::attr(s,"langfuse.observation.cost_details"))).collect::<Vec<_>>().join(" ");
            match r { Ok(answer) => {
                let quote = answer["quote"].as_str().map(str::trim).filter(|q| !q.is_empty());
                let grounded = quote.is_some_and(|q| contains_text(&page, q));
                let outcome = match answer["outcome"].as_str() { Some(o @ ("submitted" | "error")) if grounded => o, _ => "unclear" };
                println!("EVALV|{k}|{want}|raw={}|final={outcome}|{}|ms={ms}|calls={}|quote={:?}|{u}", answer["outcome"], outcome == want, calls.len(), quote);
            } Err(e) => println!("EVALV|{k}|{want}|ERR|{e}|false|ms={ms}|calls={}", calls.len()) }
        }
    }
}
