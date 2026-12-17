
#[cfg(test)]
mod audit_failover {
    use super::*;
    use std::time::Instant;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    /// Answers requests from a list; "HANG" never answers, "STALL" sends half a stream then goes quiet.
    async fn serve(replies: Vec<(u16, String)>) -> (String, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = format!("http://{}", l.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let s2 = seen.clone();
        tokio::spawn(async move {
            let mut it = replies.into_iter();
            while let Ok((mut s, _)) = l.accept().await {
                let mut b = vec![0u8; 65536];
                let n = s.read(&mut b).await.unwrap_or(0);
                s2.lock().unwrap().push(String::from_utf8_lossy(&b[..n]).to_string());
                let (st, body) = it.next().unwrap_or((500, "{}".into()));
                tokio::spawn(async move {
                    if body == "HANG" { tokio::time::sleep(Duration::from_secs(600)).await; return; }
                    if let Some(b) = body.strip_prefix("STALL") {
                        let _ = s.write_all(format!("HTTP/1.1 200 X\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n{b}").as_bytes()).await;
                        tokio::time::sleep(Duration::from_secs(600)).await; return;
                    }
                    let _ = s.write_all(format!("HTTP/1.1 {st} X\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
                });
            }
        });
        (addr, seen)
    }
    const OK: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"READY\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
    async fn groq(id: &str, what: &str, replies: Vec<(u16, &str)>) {
        std::env::set_var("GROQ_API_KEY1", "second-key"); // present, as in the project's .env
        let (base, seen) = serve(replies.into_iter().map(|(s, b)| (s, b.to_string())).collect()).await;
        let c = Llm::groq(Secret::new("first-key".into()), &base, "openai/gpt-oss-120b").unwrap();
        let t = Instant::now();
        let r = c.stream(&Trace::off(), "t", "s", "u", |_| {}).await;
        let reqs = seen.lock().unwrap().clone();
        let second = reqs.iter().any(|r| r.contains("second-key"));
        let out = match r { Ok(r) => format!("OK text={:?} stop={:?}", r.text, r.stop_reason), Err(e) => format!("ERR {}", e.to_string().chars().take(90).collect::<String>()) };
        println!("AUDIT|{id}|groq|{what}|requests={}|second_key_used={second}|ms={}|{out}", reqs.len(), t.elapsed().as_millis());
    }
    async fn gem(id: &str, what: &str, replies: Vec<(u16, &str)>) {
        let (base, seen) = serve(replies.into_iter().map(|(s, b)| (s, b.to_string())).collect()).await;
        let v = Vision::gemini(Secret::new("g1".into()), &base, vec!["m-a".into(), "m-b".into(), "m-c".into()]).unwrap();
        let t = Instant::now();
        let r = v.look(&Trace::off(), "p", &[0xFF, 0xD8, 0xFF], json!({"type":"object"})).await;
        let models: Vec<String> = seen.lock().unwrap().iter().map(|r| r.split("models/").nth(1).unwrap_or("?").chars().take(3).collect()).collect();
        let out = match r { Ok(v) => format!("OK {v}"), Err(e) => format!("ERR {}", e.to_string().chars().take(90).collect::<String>()) };
        println!("AUDIT|{id}|gemini|{what}|requests={}|models={}|ms={}|{out}", models.len(), models.join(","), t.elapsed().as_millis());
    }
    const G: &str = "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"{\\\"a\\\":1}\"}]}}]}";
    #[tokio::test]
    async fn fast() {
        groq("1", "first key works", vec![(200, OK)]).await;
        groq("2", "first key 401", vec![(401, "{\"error\":{\"message\":\"Invalid API Key\"}}"), (200, OK)]).await;
        groq("3a", "429 once then ok", vec![(429, "{}"), (200, OK)]).await;
        groq("3b", "429 twice", vec![(429, "{}"), (429, "{}"), (200, OK)]).await;
        groq("6", "500 on every call", vec![(500, "{}"), (500, "{}"), (500, "{}")]).await;
        groq("11", "invalid model 404", vec![(404, "{\"error\":{\"message\":\"model_not_found\"}}"), (200, OK)]).await;
        groq("12a", "malformed stream", vec![(200, "data: {not json\n\ndata: <html>\n\n")]).await;
        groq("12b", "cut off mid-answer, no finish_reason", vec![(200, "data: {\"choices\":[{\"delta\":{\"content\":\"I have bui\"}}]}\n\n")]).await;
        groq("13", "empty response", vec![(200, "")]).await;
        gem("7", "primary works", vec![(200, G)]).await;
        gem("8", "primary key 403", vec![(403, "{}"), (403, "{}"), (403, "{}")]).await;
        gem("9", "primary model 503, next model ok", vec![(503, "{}"), (503, "{}"), (200, G)]).await;
        gem("9b", "429 on every model (quota)", vec![(429, "{}"), (429, "{}"), (429, "{}"), (429, "{}"), (429, "{}"), (429, "{}")]).await;
        gem("11b", "first model 404, next ok", vec![(404, "{}"), (200, G)]).await;
        gem("12c", "200 but not JSON", vec![(200, "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"sorry\"}]}}]}"), (200, G)]).await;
        gem("13b", "200 empty", vec![(200, "{}"), (200, G)]).await;
    }
    #[tokio::test]
    async fn slow() {
        tokio::join!(groq("4", "no answer at all", vec![(200, "HANG"), (200, OK)]), groq("14", "stalls during generation", vec![(200, "STALLdata: {\"choices\":[{\"delta\":{\"content\":\"Half an ans\"}}]}\n\n")]),
            gem("4b", "every model hangs", vec![(200, "HANG"), (200, "HANG"), (200, "HANG")]));
    }
}
