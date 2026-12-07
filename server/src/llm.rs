//! AI clients for the application agent.
//!
//! - **Text** (`Llm`): the email draft's opening (streamed to the live agent
//!   screen) and the extension's form-label matching. Groq (GROQ_API_KEY,
//!   OpenAI-compatible chat completions) is preferred; the Claude API
//!   (ANTHROPIC_API_KEY) is the alternative. Without either key the agent
//!   uses its fixed template.
//! - **Vision** (`Vision`): Google Gemini (GEMINI_API_KEY) looks at the cloud
//!   browser's screenshots: where the application form is, whether the filled
//!   form looks right, and what the page said after Submit.
//!
//! Every reply is advisory. Callers check it against facts they hold (the
//! candidate's skills, the page's own text) before using it.

use std::time::Duration;

use base64::Engine;
use futures_util::StreamExt;
use serde_json::{json, Value};

use crate::config::Secret;

const ANTHROPIC_VERSION: &str = "2026-10-21";
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Provider {
    /// OpenAI-compatible chat completions (Groq).
    Groq,
    /// The Claude Messages API.
    Anthropic,
}

#[derive(Clone)]
pub struct Llm {
    http: reqwest::Client,
    key: Secret,
    base: String,
    pub model: String,
    pub provider: Provider,
}

#[derive(Debug)]
pub struct Reply {
    pub text: String,
    /// Normalised: "end_turn", "max_tokens", "refusal" or the provider's own.
    pub stop_reason: Option<String>,
}

fn client() -> anyhow::Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()?)
}

/// Busy or rate-limited: worth one more try.
fn retryable(status: reqwest::StatusCode) -> bool {
    status == reqwest::StatusCode::TOO_MANY_REQUESTS || status.is_server_error()
}

impl Llm {
    pub fn groq(key: Secret, base: &str, model: &str) -> anyhow::Result<Self> {
        Ok(Self { http: client()?, key, base: base.trim_end_matches('/').to_string(), model: model.to_string(), provider: Provider::Groq })
    }

    pub fn anthropic(key: Secret, base: &str, model: &str) -> anyhow::Result<Self> {
        Ok(Self { http: client()?, key, base: base.trim_end_matches('/').to_string(), model: model.to_string(), provider: Provider::Anthropic })
    }

    /// Who processes the text, for the candidate-facing notes.
    pub fn vendor(&self) -> &'static str {
        match self.provider {
            Provider::Groq => "Groq",
            Provider::Anthropic => "Anthropic",
        }
    }

    /// Streams one reply. `on_text` gets the full text so far after each delta.
    pub async fn stream(&self, system: &str, user: &str, on_text: impl FnMut(&str)) -> anyhow::Result<Reply> {
        self.stream_chat(system, &[("user", user.to_string())], on_text).await
    }

    /// Streams the next reply of a conversation: `turns` are ("user" |
    /// "assistant", text), oldest first, ending with the user's message.
    pub async fn stream_chat(&self, system: &str, turns: &[(&str, String)], mut on_text: impl FnMut(&str)) -> anyhow::Result<Reply> {
        let messages: Vec<Value> = turns.iter().map(|(role, content)| json!({ "role": role, "content": content })).collect();
        let openai_messages: Vec<Value> = std::iter::once(json!({ "role": "system", "content": system })).chain(messages.iter().cloned()).collect();
        let request = || match self.provider {
            Provider::Groq => self
                .http
                .post(format!("{}/openai/v1/chat/completions", self.base))
                .bearer_auth(self.key.expose())
                .json(&json!({
                    "model": self.model,
                    "stream": true,
                    // gpt-oss reasons first; low effort keeps a short email quick.
                    "reasoning_effort": "low",
                    "max_completion_tokens": 4096,
                    "temperature": 0.4,
                    "messages": openai_messages,
                })),
            Provider::Anthropic => self
                .http
                .post(format!("{}/v1/messages", self.base))
                .header("x-api-key", self.key.expose())
                .header("anthropic-version", ANTHROPIC_VERSION)
                .header("anthropic-beta", FALLBACK_BETA)
                .json(&json!({
                    "model": self.model,
                    "max_tokens": 64000,
                    "stream": true,
                    "output_config": { "effort": "low" },
                    "fallbacks": "default",
                    "system": system,
                    "messages": messages,
                })),
        };
        let vendor = self.vendor();
        let mut res = request()
            .send()
            .await
            .map_err(|e| anyhow::anyhow!("{vendor} API unreachable: {}", e.without_url()))?;
        if retryable(res.status()) {
            // One more try after a short pause (Groq's free tier rate-limits per minute).
            let wait = res
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.parse::<f64>().ok())
                .unwrap_or(2.0)
                .clamp(0.5, 8.0);
            tokio::time::sleep(Duration::from_secs_f64(wait)).await;
            res = request()
                .send()
                .await
                .map_err(|e| anyhow::anyhow!("{vendor} API unreachable: {}", e.without_url()))?;
        }
        if !res.status().is_success() {
            let status = res.status();
            let detail = res.text().await.unwrap_or_default();
            anyhow::bail!("{vendor} API returned {status}: {}", detail.chars().take(300).collect::<String>());
        }

        let mut text = String::new();
        let mut stop_reason = None;
        let mut buf = String::new();
        let mut bytes = res.bytes_stream();
        while let Some(chunk) = bytes.next().await {
            let chunk = chunk.map_err(|e| anyhow::anyhow!("{vendor} stream broke: {}", e.without_url()))?;
            buf.push_str(&String::from_utf8_lossy(&chunk));
            // Events are separated by a blank line; keep any partial tail.
            while let Some(end) = buf.find("\n\n") {
                let event: String = buf.drain(..end + 2).collect();
                for line in event.lines() {
                    let Some(data) = line.strip_prefix("data:") else { continue };
                    let data = data.trim();
                    if data == "[DONE]" {
                        continue;
                    }
                    let Ok(v) = serde_json::from_str::<Value>(data) else { continue };
                    if let Some(msg) = v["error"]["message"].as_str() {
                        anyhow::bail!("{vendor} stream error: {msg}");
                    }
                    match self.provider {
                        Provider::Groq => {
                            let choice = &v["choices"][0];
                            // `reasoning` deltas are the model thinking: never shown.
                            if let Some(t) = choice["delta"]["content"].as_str().filter(|t| !t.is_empty()) {
                                text.push_str(t);
                                on_text(&text);
                            }
                            if let Some(r) = choice["finish_reason"].as_str() {
                                stop_reason = Some(
                                    match r {
                                        "stop" => "end_turn",
                                        "length" => "max_tokens",
                                        "content_filter" => "refusal",
                                        other => other,
                                    }
                                    .to_string(),
                                );
                            }
                        }
                        Provider::Anthropic => match v["type"].as_str() {
                            Some("content_block_delta") if v["delta"]["type"] == "text_delta" => {
                                text.push_str(v["delta"]["text"].as_str().unwrap_or_default());
                                on_text(&text);
                            }
                            Some("message_delta") => {
                                if let Some(r) = v["delta"]["stop_reason"].as_str() {
                                    stop_reason = Some(r.to_string());
                                }
                            }
                            _ => {} // message_start, thinking and fallback blocks, pings
                        },
                    }
                }
            }
        }
        Ok(Reply { text, stop_reason })
    }
}

/* ------------------------------------------------------------------ vision */

/// Google Gemini, for screenshots. Tries each model in turn: Flash models are
/// often briefly overloaded (503), and a busy one shouldn't stop the run.
#[derive(Clone)]
pub struct Vision {
    http: reqwest::Client,
    key: Secret,
    base: String,
    pub models: Vec<String>,
}

impl Vision {
    pub fn gemini(key: Secret, base: &str, models: Vec<String>) -> anyhow::Result<Self> {
        anyhow::ensure!(!models.is_empty(), "GEMINI_MODELS is empty");
        Ok(Self {
            http: reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(20))
                .build()?,
            key,
            base: base.trim_end_matches('/').to_string(),
            models,
        })
    }

    /// Shows Gemini one JPEG and the prompt; returns the JSON object it
    /// answers with. `schema` is an OpenAPI-style response schema.
    pub async fn look(&self, prompt: &str, jpeg: &[u8], schema: Value) -> anyhow::Result<Value> {
        let image = base64::engine::general_purpose::STANDARD.encode(jpeg);
        let mut last = anyhow::anyhow!("no Gemini model configured");
        // The worker is waiting with a live page: give up rather than stall it.
        let deadline = tokio::time::Instant::now() + Duration::from_secs(50);
        for model in &self.models {
            if tokio::time::Instant::now() >= deadline {
                break;
            }
            let mut config = json!({
                "responseMimeType": "application/json",
                "responseSchema": schema,
                "temperature": 0,
                "maxOutputTokens": 1024,
            });
            if model.starts_with("gemini-2.5") {
                // No thinking: this is reading a screenshot, and it keeps it quick.
                config["thinkingConfig"] = json!({ "thinkingBudget": 0 });
            }
            let body = json!({
                "contents": [{ "role": "user", "parts": [
                    { "inline_data": { "mime_type": "image/jpeg", "data": image } },
                    { "text": prompt },
                ]}],
                "generationConfig": config,
            });
            for attempt in 0..2 {
                let res = self
                    .http
                    .post(format!("{}/v1beta/models/{model}:generateContent", self.base))
                    .header("x-goog-api-key", self.key.expose())
                    .json(&body)
                    .send()
                    .await;
                let res = match res {
                    Ok(r) => r,
                    Err(e) => {
                        last = anyhow::anyhow!("Gemini ({model}) unreachable: {}", e.without_url());
                        break; // timeouts: the next model rather than the same again
                    }
                };
                let status = res.status();
                let v: Value = res.json().await.unwrap_or(Value::Null);
                if status.is_success() {
                    let text: String = v["candidates"][0]["content"]["parts"]
                        .as_array()
                        .map(|parts| parts.iter().filter_map(|p| p["text"].as_str()).collect())
                        .unwrap_or_default();
                    tracing::debug!("vision ({model}) answered: {text}");
                    return parse_json_object(&text).ok_or_else(|| {
                        anyhow::anyhow!(
                            "Gemini ({model}) gave no JSON (finish reason {})",
                            v["candidates"][0]["finishReason"].as_str().unwrap_or("none")
                        )
                    });
                }
                last = anyhow::anyhow!(
                    "Gemini ({model}) returned {status}: {}",
                    v["error"]["message"].as_str().unwrap_or("").chars().take(200).collect::<String>()
                );
                if !retryable(status) {
                    break;
                }
                if attempt == 0 {
                    tokio::time::sleep(Duration::from_millis(1500)).await;
                }
            }
            tracing::info!("vision: {last:#}; trying the next model");
        }
        Err(last)
    }
}

/// The first JSON object in `text` (models sometimes wrap it in a fence).
pub fn parse_json_object(text: &str) -> Option<Value> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    match serde_json::from_str::<Value>(text.get(start..=end)?) {
        Ok(v @ Value::Object(_)) => Some(v),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A local server that answers each request with the next of `replies`
    /// (status, content type, body) and records the requests.
    async fn serve(replies: Vec<(u16, &'static str, String)>) -> (String, tokio::task::JoinHandle<Vec<String>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        let handle = tokio::spawn(async move {
            let mut seen = Vec::new();
            for (status, ctype, body) in replies {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut req = Vec::new();
                let mut tmp = [0u8; 8192];
                loop {
                    let n = sock.read(&mut tmp).await.unwrap();
                    req.extend_from_slice(&tmp[..n]);
                    let s = String::from_utf8_lossy(&req);
                    if let Some(h) = s.find("\r\n\r\n") {
                        let len: usize = s[..h]
                            .lines()
                            .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap()))
                            .unwrap_or(0);
                        if req.len() >= h + 4 + len {
                            break;
                        }
                    }
                }
                let reply = format!(
                    "HTTP/1.1 {status} X\r\ncontent-type: {ctype}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                sock.write_all(reply.as_bytes()).await.unwrap();
                seen.push(String::from_utf8_lossy(&req).to_string());
            }
            seen
        });
        (addr, handle)
    }

    #[tokio::test]
    async fn claude_streams_text_and_sends_required_headers() {
        let sse = "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{}}\n\n\
                   event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello \"}}\n\n\
                   event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"team\"}}\n\n\
                   event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n\n";
        let (base, req) = serve(vec![(200, "text/event-stream", sse.into())]).await;
        let c = Llm::anthropic(Secret::new("k-test".into()), &base, "claude-opus-5-5").unwrap();
        let mut seen = Vec::new();
        let reply = c.stream("sys", "user", |t| seen.push(t.to_string())).await.unwrap();
        assert_eq!(reply.text, "Hello team");
        assert_eq!(reply.stop_reason.as_deref(), Some("end_turn"));
        assert_eq!(seen, vec!["Hello ", "Hello team"]);
        let req = req.await.unwrap()[0].to_ascii_lowercase();
        assert!(req.contains("anthropic-version: 2026-10-21"));
        assert!(req.contains("x-api-key: k-test"));
        assert!(req.contains("\"fallbacks\":\"default\"") && req.contains("\"stream\":true"));
    }

    #[tokio::test]
    async fn groq_streams_content_not_reasoning_and_retries_once() {
        let sse = "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n\
                   data: {\"choices\":[{\"delta\":{\"reasoning\":\"Let me think\"}}]}\n\n\
                   data: {\"choices\":[{\"delta\":{\"content\":\"Hello \"}}]}\n\n\
                   data: {\"choices\":[{\"delta\":{\"content\":\"team\"},\"finish_reason\":null}]}\n\n\
                   data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n\
                   data: [DONE]\n\n";
        let (base, req) = serve(vec![
            (429, "application/json", "{\"error\":{\"message\":\"rate limited\"}}".into()),
            (200, "text/event-stream", sse.into()),
        ])
        .await;
        let c = Llm::groq(Secret::new("gsk-test".into()), &base, "openai/gpt-oss-120b").unwrap();
        let reply = c.stream("sys", "user", |_| {}).await.unwrap();
        assert_eq!(reply.text, "Hello team");
        assert_eq!(reply.stop_reason.as_deref(), Some("end_turn"));
        let reqs = req.await.unwrap();
        assert_eq!(reqs.len(), 2);
        let r = reqs[1].to_ascii_lowercase();
        assert!(r.starts_with("post /openai/v1/chat/completions"));
        assert!(r.contains("authorization: bearer gsk-test"));
        assert!(r.contains("\"role\":\"system\""));
    }

    #[tokio::test]
    async fn groq_length_is_max_tokens() {
        let sse = "data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"},\"finish_reason\":\"length\"}]}\n\n";
        let (base, _req) = serve(vec![(200, "text/event-stream", sse.into())]).await;
        let c = Llm::groq(Secret::new("k".into()), &base, "m").unwrap();
        assert_eq!(c.stream("s", "u", |_| {}).await.unwrap().stop_reason.as_deref(), Some("max_tokens"));
    }

    #[tokio::test]
    async fn vision_moves_to_the_next_model_when_busy() {
        let busy = "{\"error\":{\"code\":503,\"message\":\"high demand\"}}".to_string();
        let ok = json!({ "candidates": [{ "content": { "parts": [{ "text": "{\"submitted\": true}" }] } }] }).to_string();
        let (base, req) = serve(vec![
            (503, "application/json", busy.clone()),
            (503, "application/json", busy),
            (200, "application/json", ok),
        ])
        .await;
        let v = Vision::gemini(Secret::new("g".into()), &base, vec!["gemini-a".into(), "gemini-b".into()]).unwrap();
        let out = v.look("p", &[0xFF, 0xD8, 0xFF], json!({ "type": "object" })).await.unwrap();
        assert_eq!(out["submitted"], true);
        let reqs = req.await.unwrap();
        assert!(reqs[0].contains("/models/gemini-a:generateContent") && reqs[1].contains("gemini-a"));
        assert!(reqs[2].contains("/models/gemini-b:generateContent"));
        assert!(reqs[2].to_ascii_lowercase().contains("x-goog-api-key: g"));
        assert!(reqs[2].contains("image/jpeg"));
    }

    #[test]
    fn json_object_inside_a_fence() {
        assert_eq!(parse_json_object("```json\n{\"a\":1}\n```").unwrap()["a"], 1);
        assert!(parse_json_object("no").is_none());
        assert!(parse_json_object("[1]").is_none());
    }
}
