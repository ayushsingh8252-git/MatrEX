//! AI tracing with Langfuse, over OpenTelemetry (OTLP/HTTP).
//!
//! One trace per AI task (a chat answer, an email draft, a screenshot read),
//! with a `generation` for every request to a model and a `guardrail` for
//! MATRIX's own checks on the reply. Traces of one agent run share a session.
//!
//! Off unless LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are set. Spans are
//! sent in batches from a background thread: Langfuse being slow or down
//! never holds up a request.
//!
//! **What leaves the server.** By default only facts about the call: feature,
//! model, tokens, cost, timing, sizes, outcome and a pseudonymous user id.
//! Prompts and replies are sent only with LANGFUSE_CAPTURE_CONTENT=true, with
//! emails, phone numbers, links and `Name:` lines masked. Screenshots and the
//! text of filled forms are never sent.

use std::sync::{Arc, LazyLock};

use opentelemetry::{
    trace::{Span, SpanBuilder, Status, TraceContextExt, TracerProvider},
    Array, Context, KeyValue, StringValue, Value as OtelValue,
};
use opentelemetry_otlp::{Protocol, WithExportConfig, WithHttpConfig};
use opentelemetry_sdk::{
    trace::{SdkTracer, SdkTracerProvider},
    Resource,
};
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::config::Langfuse;

/// Starts traces; does nothing when Langfuse isn't configured.
#[derive(Clone, Default)]
pub struct Observer(Option<Arc<Inner>>);

struct Inner {
    provider: SdkTracerProvider,
    tracer: SdkTracer,
    /// Mixed into user ids, so they can't be matched without the server's key.
    salt: String,
    environment: String,
    capture: bool,
}

impl Observer {
    pub fn langfuse(c: &Langfuse) -> anyhow::Result<Self> {
        use base64::Engine;
        let auth = base64::engine::general_purpose::STANDARD.encode(format!("{}:{}", c.public_key, c.secret_key.expose()));
        let exporter = opentelemetry_otlp::SpanExporter::builder()
            .with_http()
            .with_protocol(Protocol::HttpJson)
            .with_endpoint(format!("{}/api/public/otel/v1/traces", c.base_url))
            .with_timeout(std::time::Duration::from_secs(10))
            .with_headers(
                [
                    ("Authorization".to_string(), format!("Basic {auth}")),
                    // Shows new traces at once instead of after some minutes.
                    ("x-langfuse-ingestion-version".to_string(), "4".to_string()),
                ]
                .into(),
            )
            .build()?;
        let provider = SdkTracerProvider::builder()
            .with_batch_exporter(exporter)
            .with_resource(Resource::builder_empty().with_attribute(KeyValue::new("service.name", "matrix-api")).build())
            .build();
        Ok(Self::with(provider, c.secret_key.expose(), &c.environment, c.capture_content))
    }

    fn with(provider: SdkTracerProvider, salt: &str, environment: &str, capture: bool) -> Self {
        let tracer = provider.tracer("matrix-api");
        Self(Some(Arc::new(Inner { provider, tracer, salt: salt.into(), environment: environment.into(), capture })))
    }

    /// One AI task. `session` ties together the traces of an agent run, an
    /// application's documents or a saved chat. `prompt` is the fixed system
    /// prompt: its short hash tells prompt versions apart.
    pub fn trace(&self, name: &'static str, user: Uuid, session: Option<Uuid>, prompt: &str) -> Trace {
        let Some(inner) = self.0.clone() else { return Trace(None) };
        // Langfuse filters on single observations, so every span carries these.
        let mut shared = vec![
            KeyValue::new("langfuse.trace.name", name),
            KeyValue::new("langfuse.user.id", short_hash(&format!("{}:{user}", inner.salt), 16)),
            KeyValue::new("langfuse.environment", inner.environment.clone()),
            KeyValue::new("langfuse.trace.tags", OtelValue::Array(Array::String(vec![StringValue::from(name)]))),
            KeyValue::new("langfuse.trace.metadata.feature", name),
        ];
        if let Some(s) = session {
            shared.push(KeyValue::new("langfuse.session.id", s.to_string()));
        }
        if !prompt.is_empty() {
            shared.push(KeyValue::new("langfuse.trace.metadata.prompt_version", short_hash(prompt, 8)));
        }
        let span = SpanBuilder::from_name(name)
            .with_attributes(shared.iter().cloned().chain([KeyValue::new("langfuse.observation.type", "chain")]))
            .start_with_context(&inner.tracer, &Context::new());
        Trace(Some(Live { cx: Context::new().with_span(span), inner, shared }))
    }

    /// Sends what has ended so far, without waiting for it. For the stop
    /// signal: open streams can outlast the time the server is given to stop.
    pub fn flush_soon(&self) {
        if let Some(inner) = self.0.clone() {
            tokio::task::spawn_blocking(move || inner.provider.force_flush());
        }
    }

    /// Sends what is still waiting. Blocks, so it runs off the async threads.
    pub async fn shutdown(&self) {
        let Some(inner) = self.0.clone() else { return };
        let done = tokio::task::spawn_blocking(move || inner.provider.shutdown_with_timeout(std::time::Duration::from_secs(5))).await;
        if let Ok(Err(e)) = done {
            tracing::warn!("langfuse: last traces not sent: {e}");
        }
    }
}

struct Live {
    inner: Arc<Inner>,
    cx: Context,
    shared: Vec<KeyValue>,
}

/// A running trace. It ends when dropped.
pub struct Trace(Option<Live>);

impl Trace {
    /// A trace that records nothing.
    #[cfg(test)]
    pub fn off() -> Self {
        Self(None)
    }

    /// What the task was asked: `content` when allowed, else only `facts`.
    pub fn input(&self, facts: Value, content: &str) {
        self.set("langfuse.observation.input", facts, content);
    }

    /// How it ended. `outcome` is a short fixed word to filter on, such as
    /// "used", "template" or "failed".
    pub fn finish(&self, outcome: &'static str, content: &str) {
        let Some(l) = &self.0 else { return };
        let span = l.cx.span();
        span.set_attribute(KeyValue::new("langfuse.observation.metadata.outcome", outcome));
        if outcome == "failed" {
            span.set_attribute(KeyValue::new("langfuse.observation.level", "ERROR"));
            span.set_status(Status::error("the AI gave no usable reply"));
        }
        self.set("langfuse.observation.output", json!({ "outcome": outcome, "chars": content.chars().count() }), content);
    }

    fn set(&self, key: &'static str, facts: Value, content: &str) {
        let Some(l) = &self.0 else { return };
        let v = if l.inner.capture && !content.is_empty() { mask(content) } else { facts.to_string() };
        l.cx.span().set_attribute(KeyValue::new(key, v));
    }

    /// MATRIX's own check of a reply (no invented skills, facts only, …).
    pub fn check(&self, name: &'static str, passed: bool, facts: Value) {
        let Some(l) = &self.0 else { return };
        let mut span = l.child(name, "guardrail");
        span.set_attribute(KeyValue::new("langfuse.observation.input", facts.to_string()));
        span.set_attribute(KeyValue::new("langfuse.observation.output", json!({ "passed": passed }).to_string()));
        span.set_attribute(KeyValue::new("langfuse.observation.metadata.passed", passed.to_string()));
        if !passed {
            span.set_attribute(KeyValue::new("langfuse.observation.level", "WARNING"));
        }
        span.end();
    }

    /// One request to a model.
    pub fn generation(&self, name: &'static str, vendor: &'static str, model: &str, params: Value) -> Generation {
        let Some(l) = &self.0 else { return Generation(None) };
        let mut span = l.child(name, "generation");
        span.set_attributes([
            KeyValue::new("langfuse.observation.model.name", model.to_string()),
            KeyValue::new("langfuse.observation.model.parameters", params.to_string()),
            KeyValue::new("langfuse.observation.metadata.vendor", vendor),
        ]);
        Generation(Some(LiveGeneration { span, capture: l.inner.capture, started: false }))
    }
}

impl Live {
    fn child(&self, name: &'static str, kind: &'static str) -> opentelemetry_sdk::trace::Span {
        SpanBuilder::from_name(name)
            .with_attributes(self.shared.iter().cloned().chain([KeyValue::new("langfuse.observation.type", kind)]))
            .start_with_context(&self.inner.tracer, &self.cx)
    }
}

/// Tokens of one request, each counted in exactly one field.
#[derive(Clone, Copy, Default, Debug, PartialEq)]
pub struct Usage {
    pub input: u64,
    pub cached: u64,
    pub output: u64,
    pub reasoning: u64,
}

impl Usage {
    /// OpenAI style: cached and reasoning tokens are inside the totals.
    pub fn openai(v: &Value) -> Option<Self> {
        let (prompt, completion) = (v["prompt_tokens"].as_u64()?, v["completion_tokens"].as_u64()?);
        let cached = v["prompt_tokens_details"]["cached_tokens"].as_u64().unwrap_or(0);
        let reasoning = v["completion_tokens_details"]["reasoning_tokens"].as_u64().unwrap_or(0);
        Some(Self { input: prompt.saturating_sub(cached), cached, output: completion.saturating_sub(reasoning), reasoning })
    }

    /// Gemini: cached tokens are inside the prompt count, thoughts are apart.
    pub fn gemini(v: &Value) -> Option<Self> {
        let prompt = v["promptTokenCount"].as_u64()?;
        let cached = v["cachedContentTokenCount"].as_u64().unwrap_or(0);
        Some(Self {
            input: prompt.saturating_sub(cached),
            cached,
            output: v["candidatesTokenCount"].as_u64().unwrap_or(0),
            reasoning: v["thoughtsTokenCount"].as_u64().unwrap_or(0),
        })
    }

    /// USD, for models Langfuse has no price for. The rest it prices itself.
    fn cost(&self, model: &str) -> Option<Value> {
        // USD per 1M tokens, December 2026:
        // console.groq.com/docs/model/openai/gpt-oss-120b
        let (input, cached, output) = match model {
            "openai/gpt-oss-120b" => (0.33, 0.17, 0.71),
            _ => return None,
        };
        let usd = |tokens: u64, price: f64| tokens as f64 * price / 1e6;
        Some(json!({
            "input": usd(self.input, input),
            "input_cached_tokens": usd(self.cached, cached),
            "output": usd(self.output, output),
            "output_reasoning_tokens": usd(self.reasoning, output),
            // Langfuse doesn't add up costs it is given.
            "total": usd(self.input, input) + usd(self.cached, cached) + usd(self.output + self.reasoning, output),
        }))
    }
}

struct LiveGeneration {
    span: opentelemetry_sdk::trace::Span,
    capture: bool,
    started: bool,
}

/// One running model request. It ends when dropped.
pub struct Generation(Option<LiveGeneration>);

impl Generation {
    /// The messages sent, as `{role, content}`.
    pub fn input(&mut self, messages: &[Value]) {
        let Some(g) = &mut self.0 else { return };
        let shown: Vec<Value> = messages
            .iter()
            .map(|m| json!({ "role": m["role"], "content": shown(g.capture, m["content"].as_str().unwrap_or_default()) }))
            .collect();
        g.span.set_attribute(KeyValue::new("langfuse.observation.input", json!(shown).to_string()));
    }

    /// Facts about an input that is never recorded (a screenshot).
    pub fn input_facts(&mut self, facts: Value) {
        if let Some(g) = &mut self.0 {
            g.span.set_attribute(KeyValue::new("langfuse.observation.input", facts.to_string()));
        }
    }

    /// The first words arrived (later calls change nothing).
    pub fn first_token(&mut self) {
        if let Some(g) = self.0.as_mut().filter(|g| !g.started) {
            g.started = true;
            let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            g.span.set_attribute(KeyValue::new("langfuse.observation.completion_start_time", now));
        }
    }

    /// The model that really answered (an alias or a fallback may differ).
    pub fn served_by(&mut self, model: &str) {
        if let Some(g) = &mut self.0 {
            g.span.set_attribute(KeyValue::new("langfuse.observation.model.name", model.to_string()));
        }
    }

    pub fn usage(&mut self, model: &str, u: Usage) {
        let Some(g) = &mut self.0 else { return };
        let details = json!({ "input": u.input, "input_cached_tokens": u.cached, "output": u.output, "output_reasoning_tokens": u.reasoning });
        g.span.set_attribute(KeyValue::new("langfuse.observation.usage_details", details.to_string()));
        if let Some(cost) = u.cost(model) {
            g.span.set_attribute(KeyValue::new("langfuse.observation.cost_details", cost.to_string()));
        }
    }

    pub fn finish(&mut self, text: &str, reasoning: &str, stop_reason: Option<&str>) {
        let Some(g) = &mut self.0 else { return };
        let mut reply = json!({ "role": "assistant", "content": shown(g.capture, text) });
        if g.capture && !reasoning.is_empty() {
            reply["reasoning_content"] = json!(mask(reasoning));
        }
        g.span.set_attribute(KeyValue::new("langfuse.observation.output", reply.to_string()));
        g.span.set_attribute(KeyValue::new("langfuse.observation.metadata.stop_reason", stop_reason.unwrap_or("none").to_string()));
        g.span.end();
    }

    /// The request failed. Only the first part of the error is kept: what
    /// follows the colon is the provider's text and may quote the prompt.
    pub fn fail(&mut self, error: &str) {
        let Some(g) = &mut self.0 else { return };
        let short = error.split(": ").next().unwrap_or_default().to_string();
        g.span.set_attribute(KeyValue::new("langfuse.observation.level", "ERROR"));
        g.span.set_attribute(KeyValue::new("langfuse.observation.status_message", short.clone()));
        g.span.set_attribute(KeyValue::new("langfuse.observation.output", json!({ "error": short }).to_string()));
        g.span.set_status(Status::error(short));
        g.span.end();
    }
}

fn shown(capture: bool, text: &str) -> String {
    if capture {
        mask(text)
    } else {
        format!("[{} characters, not recorded]", text.chars().count())
    }
}

fn short_hash(text: &str, chars: usize) -> String {
    hex::encode(Sha256::digest(text.as_bytes())).chars().take(chars).collect()
}

/// Hides contact details and the candidate's `Name:` line.
fn mask(text: &str) -> String {
    static RULES: LazyLock<[(Regex, &str); 4]> = LazyLock::new(|| {
        [
            (Regex::new(r"(?i)[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}").unwrap(), "[email]"),
            (Regex::new(r#"(?i)\bhttps?://[^\s<>"')]+"#).unwrap(), "[link]"),
            (Regex::new(r"\+?\d(?:[ \-().]{0,2}\d){9,13}\b").unwrap(), "[phone]"),
            (Regex::new(r"(?mi)^((?:first |full )?name:).*$").unwrap(), "$1 [name]"),
        ]
    });
    RULES.iter().fold(text.to_string(), |t, (re, with)| re.replace_all(&t, *with).into_owned())
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use opentelemetry_sdk::trace::{InMemorySpanExporter, SpanData};

    pub fn recording(capture: bool) -> (Observer, InMemorySpanExporter) {
        let exporter = InMemorySpanExporter::default();
        let provider = SdkTracerProvider::builder().with_simple_exporter(exporter.clone()).build();
        (Observer::with(provider, "salt", "test", capture), exporter)
    }

    pub fn attr(s: &SpanData, key: &str) -> String {
        s.attributes.iter().find(|a| a.key.as_str() == key).map(|a| a.value.as_str().into_owned()).unwrap_or_default()
    }

    #[test]
    fn nests_and_shares_attributes() {
        let (obs, out) = recording(false);
        let user = Uuid::new_v4();
        let session = Uuid::new_v4();
        let t = obs.trace("write-cover-letter", user, Some(session), "system");
        let mut g = t.generation("generate-letter", "Groq", "m", json!({}));
        g.input(&[json!({ "role": "user", "content": "secret words" })]);
        g.finish("secret words", "secret words", Some("end_turn"));
        drop(g);
        t.check("check-facts", false, json!({}));
        t.finish("template", "secret words");
        drop(t);
        let spans = out.get_finished_spans().unwrap();
        assert_eq!(spans.len(), 3);
        let root = spans.iter().find(|s| s.name == "write-cover-letter").unwrap();
        for s in &spans {
            assert_eq!(s.span_context.trace_id(), root.span_context.trace_id());
            assert_eq!(attr(s, "langfuse.session.id"), session.to_string());
            assert_eq!(attr(s, "langfuse.user.id").len(), 16);
            assert!(!format!("{s:?}").contains(&user.to_string()), "raw user id sent");
            assert!(!format!("{s:?}").contains("secret words"), "content sent without the switch");
            if s.name != root.name {
                assert_eq!(s.parent_span_id, root.span_context.span_id());
            }
        }
    }

    #[test]
    fn content_is_masked_when_captured() {
        let (obs, out) = recording(true);
        let t = obs.trace("answer-question", Uuid::new_v4(), None, "");
        t.input(json!({}), "Name: Asha Patel\nmail asha@example.com or +91 98765 43210, see https://x.in/a now. 3 years, 2021 - 2024");
        drop(t);
        let got = attr(&out.get_finished_spans().unwrap()[0], "langfuse.observation.input");
        assert_eq!(got, "Name: [name]\nmail [email] or [phone], see [link] now. 3 years, 2021 - 2024");
    }

    #[test]
    fn errors_drop_the_providers_text() {
        let (obs, out) = recording(true);
        let t = obs.trace("x", Uuid::new_v4(), None, "");
        t.generation("g", "Groq", "m", json!({})).fail("Groq API returned 400 Bad Request: {\"failed_generation\":\"Asha\"}");
        let s = &out.get_finished_spans().unwrap()[0];
        assert_eq!(attr(s, "langfuse.observation.status_message"), "Groq API returned 400 Bad Request");
        assert!(!format!("{s:?}").contains("Asha"));
    }

    #[test]
    fn token_buckets_do_not_overlap() {
        let u = Usage::openai(&json!({
            "prompt_tokens": 100, "completion_tokens": 50,
            "prompt_tokens_details": { "cached_tokens": 40 },
            "completion_tokens_details": { "reasoning_tokens": 20 },
        }))
        .unwrap();
        assert_eq!(u, Usage { input: 60, cached: 40, output: 30, reasoning: 20 });
        let g = Usage::gemini(&json!({ "promptTokenCount": 10, "candidatesTokenCount": 5, "thoughtsTokenCount": 3 })).unwrap();
        assert_eq!(g, Usage { input: 10, cached: 0, output: 5, reasoning: 3 });
        assert!(Usage::openai(&Value::Null).is_none());
    }

    #[test]
    fn off_records_nothing() {
        let t = Observer::default().trace("x", Uuid::new_v4(), None, "");
        t.input(json!({}), "a");
        t.generation("g", "Groq", "m", json!({})).finish("a", "", None);
        t.finish("used", "a");
    }
}
