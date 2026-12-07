//! Claude API client for the application agent's drafts (Phase E).
//!
//! Raw HTTP to the Messages API (Rust has no official SDK), streamed so the
//! draft appears on the live agent screen while it is written. On by setting
//! ANTHROPIC_API_KEY; without it the agent uses its fixed template.
//!
//! Server-side refusal fallbacks are enabled (`fallbacks: "default"`): if the
//! model's safety classifiers decline, the API continues on a fallback model
//! in the same stream. A final `stop_reason: "refusal"` means the whole chain
//! declined, and the caller falls back to the template.

use std::time::Duration;

use futures_util::StreamExt;
use serde_json::{json, Value};

use crate::config::Secret;

const API_VERSION: &str = "2026-10-21";
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

#[derive(Clone)]
pub struct Claude {
    http: reqwest::Client,
    key: Secret,
    base: String,
    pub model: String,
}

#[derive(Debug)]
pub struct Reply {
    pub text: String,
    pub stop_reason: Option<String>,
}

impl Claude {
    pub fn new(key: Secret, base: &str, model: &str) -> anyhow::Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(300))
                .build()?,
            key,
            base: base.trim_end_matches('/').to_string(),
            model: model.to_string(),
        })
    }

    /// Streams one reply. `on_text` gets the full text so far after each delta.
    pub async fn stream(
        &self,
        system: &str,
        user: &str,
        mut on_text: impl FnMut(&str),
    ) -> anyhow::Result<Reply> {
        let body = json!({
            "model": self.model,
            "max_tokens": 64000,
            "stream": true,
            // A short, factual email: low effort is enough and keeps it quick.
            "output_config": { "effort": "low" },
            "fallbacks": "default",
            "system": system,
            "messages": [{ "role": "user", "content": user }],
        });
        let res = self
            .http
            .post(format!("{}/v1/messages", self.base))
            .header("x-api-key", self.key.expose())
            .header("anthropic-version", API_VERSION)
            .header("anthropic-beta", FALLBACK_BETA)
            .json(&body)
            .send()
            .await
            .map_err(|e| anyhow::anyhow!("Claude API unreachable: {}", e.without_url()))?;
        if !res.status().is_success() {
            let status = res.status();
            let detail = res.text().await.unwrap_or_default();
            anyhow::bail!("Claude API returned {status}: {}", detail.chars().take(300).collect::<String>());
        }

        let mut text = String::new();
        let mut stop_reason = None;
        let mut buf = String::new();
        let mut bytes = res.bytes_stream();
        while let Some(chunk) = bytes.next().await {
            let chunk = chunk.map_err(|e| anyhow::anyhow!("Claude stream broke: {}", e.without_url()))?;
            buf.push_str(&String::from_utf8_lossy(&chunk));
            // Events are separated by a blank line; keep any partial tail.
            while let Some(end) = buf.find("\n\n") {
                let event: String = buf.drain(..end + 2).collect();
                for line in event.lines() {
                    let Some(data) = line.strip_prefix("data:") else { continue };
                    let Ok(v) = serde_json::from_str::<Value>(data.trim()) else { continue };
                    match v["type"].as_str() {
                        Some("content_block_delta") if v["delta"]["type"] == "text_delta" => {
                            text.push_str(v["delta"]["text"].as_str().unwrap_or_default());
                            on_text(&text);
                        }
                        Some("message_delta") => {
                            if let Some(r) = v["delta"]["stop_reason"].as_str() {
                                stop_reason = Some(r.to_string());
                            }
                        }
                        Some("error") => {
                            anyhow::bail!("Claude stream error: {}", v["error"]["message"].as_str().unwrap_or("unknown"));
                        }
                        _ => {} // message_start, thinking and fallback blocks, pings
                    }
                }
            }
        }
        Ok(Reply { text, stop_reason })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A one-shot local server that answers with `sse` and records the request.
    async fn serve(sse: &'static str) -> (String, tokio::task::JoinHandle<String>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        let handle = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut req = Vec::new();
            let mut tmp = [0u8; 4096];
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
                "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n{sse}"
            );
            sock.write_all(reply.as_bytes()).await.unwrap();
            String::from_utf8_lossy(&req).to_string()
        });
        (addr, handle)
    }

    #[tokio::test]
    async fn streams_text_and_sends_required_headers() {
        let sse = "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{}}\n\n\
                   event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"thinking\",\"thinking\":\"\"}}\n\n\
                   event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"Hello \"}}\n\n\
                   event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":1,\"delta\":{\"type\":\"text_delta\",\"text\":\"team\"}}\n\n\
                   event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n\n\
                   event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n";
        let (base, req) = serve(sse).await;
        let c = Claude::new(Secret::new("k-test".into()), &base, "claude-opus-5-5").unwrap();
        let mut seen = Vec::new();
        let reply = c.stream("sys", "user", |t| seen.push(t.to_string())).await.unwrap();
        assert_eq!(reply.text, "Hello team");
        assert_eq!(reply.stop_reason.as_deref(), Some("end_turn"));
        assert_eq!(seen, vec!["Hello ", "Hello team"]);
        let req = req.await.unwrap().to_ascii_lowercase();
        assert!(req.contains("anthropic-version: 2026-10-21"));
        assert!(req.contains("x-api-key: k-test"));
        assert!(req.contains("anthropic-beta: server-side-fallback-2026-07-01"));
        assert!(req.contains("\"fallbacks\":\"default\"") && req.contains("\"stream\":true"));
    }

    #[tokio::test]
    async fn reports_refusal() {
        let sse = "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"refusal\"}}\n\n";
        let (base, _req) = serve(sse).await;
        let c = Claude::new(Secret::new("k".into()), &base, "claude-opus-5-5").unwrap();
        let reply = c.stream("s", "u", |_| {}).await.unwrap();
        assert_eq!(reply.stop_reason.as_deref(), Some("refusal"));
        assert!(reply.text.is_empty());
    }
}
