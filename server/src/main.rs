//! MATRIX REST API.
//!
//! Accounts and sessions, candidate profile/resume/applications/saved jobs/
//! settings, the company directory, job discovery from official career
//! sources (Phase 2b) and server-side matching with resume skill extraction
//! and in-app job alerts (Phase 2c), and job alerts on Telegram (Phase 2d).

mod alerts;
mod answer_drafts;
mod apply_anywhere;
mod apply_email;
mod ats;
mod ats_analytics;
mod audit;
mod auth;
mod config;
mod cover_letter;
mod crawler;
mod csrf;
mod docx;
mod error;
mod factcheck;
mod followups;
mod insights;
mod contacts;
mod tailor_change;
mod learn;
mod llm;
mod mailer;
mod matching;
mod memory;
mod models;
mod observe;
mod pdf_text;
mod resume_check;
mod resume_doc;
mod resume_parse;
mod resume_review;
mod routes;
mod run_state;
mod seed;
mod skills;
mod submissions;
mod switches;
mod tailor;
mod telegram;

use std::sync::Arc;

use axum::http::{header, HeaderValue, Method};
use sqlx::postgres::PgPoolOptions;
use tower_http::{cors::CorsLayer, trace::TraceLayer};
use tracing_subscriber::EnvFilter;

use crate::{auth::LoginLimiter, config::Config};

#[derive(Clone)]
pub struct AppState {
    pub db: sqlx::PgPool,
    pub config: Arc<Config>,
    pub limiter: Arc<LoginLimiter>,
    /// Held while a crawl runs, so scheduled and manual runs never overlap.
    pub crawl_lock: Arc<tokio::sync::Mutex<()>>,
    /// The Telegram bot, when TELEGRAM_BOT_TOKEN is set.
    pub telegram: Option<Arc<telegram::api::Bot>>,
    /// Text AI for drafts and label matching: Groq when GROQ_API_KEY is set,
    /// else Claude when ANTHROPIC_API_KEY is.
    pub llm: Option<Arc<llm::Llm>>,
    /// Gemini, for reading the cloud browser's screenshots.
    pub vision: Option<Arc<llm::Vision>>,
    /// Traces AI calls in Langfuse, when its keys are set.
    pub observe: observe::Observer,
    /// Sends approved application emails, when SMTP_URL and SMTP_FROM are set.
    pub mailer: Option<Arc<mailer::Mailer>>,
    /// When the cloud browser worker last asked for work (unix seconds).
    pub worker_seen: Arc<std::sync::atomic::AtomicI64>,
    /// Live views of the cloud browser during "I'm not a robot" checks.
    pub live: Arc<routes::LiveMap>,
    /// The operator's emergency stops for automation and AI (migration 0039).
    pub switches: Arc<switches::Switches>,
}

impl AppState {
    /// The cloud browser worker is configured and has polled in the last
    /// minute and a half, so a run handed to it will be picked up.
    pub fn cloud_browser(&self) -> bool {
        let seen = self.worker_seen.load(std::sync::atomic::Ordering::Relaxed);
        self.config.worker_token.is_some() && chrono::Utc::now().timestamp() - seen < 90
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "matrix_api=info,tower_http=info,opentelemetry=warn".into()),
        )
        .init();

    let config = Config::from_env()?;
    tokio::fs::create_dir_all(&config.upload_dir).await?;

    let db = connect(&config.database_url).await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    seed::run(&db, config.seed_demo_jobs).await?;
    crawler::seed_sources(&db).await?;
    match submissions::recover_interrupted(&db).await? {
        0 => {}
        n => tracing::warn!("{n} application emails were cut off by the last restart; their candidates are asked whether they arrived"),
    }
    // Emergency stops survive a restart: say so loudly if one is in force.
    let switches = Arc::new(switches::Switches::load(&db).await?);
    for name in switches::NAMES.iter().filter(|n| switches.is_off(n)) {
        tracing::warn!("{name} is STOPPED by the operator (POST /api/admin/switches/{name}/resume to restart it)");
    }

    let cors = CorsLayer::new()
        .allow_origin(config.cors_origin.parse::<HeaderValue>()?)
        .allow_credentials(true)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
        ])
        .allow_headers([
            header::CONTENT_TYPE,
            header::HeaderName::from_static("x-admin-token"),
        ]);

    let bind = config.bind_addr.clone();
    let telegram = config
        .telegram_bot_token
        .as_ref()
        .map(|t| telegram::api::Bot::new(&config.telegram_api_base, t.expose()).map(Arc::new))
        .transpose()?;
    let budget = llm::Budget::new(config.ai_daily_requests, config.ai_daily_tokens).map(Arc::new);
    let ready = |c: llm::Llm| {
        let c = c.switched_by(switches.ai_off.clone());
        match &budget {
            Some(b) => c.with_budget(b.clone()),
            None => c,
        }
    };
    let llm = match (&config.groq_api_key, &config.anthropic_api_key) {
        (Some(k), claude) => {
            let groq = ready(llm::Llm::groq(k.clone(), &config.groq_base_url, &config.groq_model)?);
            match claude.as_ref().filter(|_| config.ai_fallback) {
                Some(c) => Some(groq.with_fallback(ready(llm::Llm::anthropic(c.clone(), &config.anthropic_base_url, &config.anthropic_model)?))),
                None => Some(groq),
            }
        }
        (None, Some(k)) => Some(ready(llm::Llm::anthropic(k.clone(), &config.anthropic_base_url, &config.anthropic_model)?)),
        (None, None) => None,
    }
    .map(Arc::new);
    match &llm {
        Some(c) => tracing::info!(
            "AI text on ({}, {}{}{})",
            c.vendor(),
            c.model,
            c.fallback().map(|f| format!("; fallback {} {}", f.vendor(), f.model)).unwrap_or_default(),
            match (config.ai_daily_requests, config.ai_daily_tokens) {
                (None, None) => String::new(),
                (r, t) => format!(
                    "; daily allowance {} requests, {} tokens",
                    r.map_or("unlimited".into(), |n| n.to_string()),
                    t.map_or("unlimited".into(), |n| n.to_string())
                ),
            }
        ),
        None => tracing::info!("AI text off (no GROQ_API_KEY or ANTHROPIC_API_KEY); the agent uses its template"),
    }
    if config.ai_fallback && !(config.groq_api_key.is_some() && config.anthropic_api_key.is_some()) {
        tracing::warn!("AI_FALLBACK is set but needs both GROQ_API_KEY and ANTHROPIC_API_KEY: no fallback");
    }
    let vision = config
        .gemini_api_key
        .clone()
        .map(|k| llm::Vision::gemini(k, &config.gemini_base_url, config.gemini_models.clone()).map(|v| Arc::new(v.switched_by(switches.ai_off.clone()))))
        .transpose()?;
    match &vision {
        Some(v) => tracing::info!("AI vision on (Gemini: {})", v.models.join(", ")),
        None => tracing::info!("AI vision off (GEMINI_API_KEY not set)"),
    }
    let observe = match &config.langfuse {
        Some(c) => {
            tracing::info!(
                "AI tracing on (Langfuse {}, {}; prompts and replies {})",
                c.base_url,
                c.environment,
                if c.capture_content { "recorded, masked" } else { "not recorded" }
            );
            observe::Observer::langfuse(c)?
        }
        None => {
            tracing::info!("AI tracing off (no LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY)");
            observe::Observer::default()
        }
    };
    let mailer = match (&config.smtp_url, &config.smtp_from) {
        (Some(url), Some(from)) => Some(Arc::new(mailer::Mailer::new(url.expose(), from)?)),
        _ => None,
    };
    // Configured, not proven: GET /api/admin/smtp connects and logs in.
    tracing::info!("application email {}", if mailer.is_some() { "configured (SMTP); GET /api/admin/smtp checks that it works" } else { "off (no SMTP_URL / SMTP_FROM): candidates send it themselves" });
    let state = AppState {
        db,
        config: Arc::new(config),
        limiter: Arc::new(LoginLimiter::default()),
        crawl_lock: Arc::new(tokio::sync::Mutex::new(())),
        telegram,
        llm,
        vision,
        observe: observe.clone(),
        mailer,
        worker_seen: Arc::new(std::sync::atomic::AtomicI64::new(0)),
        live: Arc::default(),
        switches,
    };
    if state.config.worker_token.is_some() {
        tracing::info!("cloud browser worker API on");
    }
    crawler::spawn_scheduler(state.clone());
    telegram::spawn(state.clone());
    routes::spawn_retention(state.clone());
    learn::spawn_daily(state.db.clone());
    followups::spawn(state.db.clone());
    insights::spawn(state.db.clone());
    contacts::spawn(state.clone());
    // runs left "Preparing" by a crash or restart are resumed or ended (MX-12)
    routes::agent::spawn_sweeper(state.clone());
    // the operator hears about outages, a silent worker, stuck runs and unknown outcomes
    alerts::spawn(state.clone());
    let app = routes::router(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let listener = tokio::net::TcpListener::bind(&bind).await?;
    tracing::info!("MATRIX API listening on http://{bind}");
    axum::serve(listener, app)
        .with_graceful_shutdown({
            let observe = observe.clone();
            async move {
                shutdown().await;
                observe.flush_soon();
            }
        })
        .await?;
    observe.shutdown().await;
    Ok(())
}

/// Postgres may still be starting when the container boots — retry briefly.
async fn connect(url: &str) -> anyhow::Result<sqlx::PgPool> {
    let mut last = None;
    for attempt in 1..=20 {
        match PgPoolOptions::new().max_connections(10).connect(url).await {
            Ok(pool) => return Ok(pool),
            Err(e) => {
                tracing::warn!("database not ready (attempt {attempt}): {e}");
                last = Some(e);
                tokio::time::sleep(std::time::Duration::from_millis(750)).await;
            }
        }
    }
    Err(last
        .map(Into::into)
        .unwrap_or_else(|| anyhow::anyhow!("could not connect to database")))
}

async fn shutdown() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = term => {} }
    tracing::info!("shutting down");
}
