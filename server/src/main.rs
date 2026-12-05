//! MATRIX REST API (Phase 2a).
//!
//! Accounts and sessions, candidate profile/resume/applications/saved jobs/
//! settings, plus the company directory and job catalog. Job *discovery*
//! (crawling career pages) arrives in Phase 2b; until then the catalog holds
//! the researched companies and clearly-labelled demo listings.

mod auth;
mod config;
mod error;
mod models;
mod routes;
mod seed;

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
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "matrix_api=info,tower_http=info".into()),
        )
        .init();

    let config = Config::from_env()?;
    tokio::fs::create_dir_all(&config.upload_dir).await?;

    let db = connect(&config.database_url).await?;
    sqlx::migrate!("./migrations").run(&db).await?;
    seed::run(&db, config.seed_demo_jobs).await?;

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
        .allow_headers([header::CONTENT_TYPE]);

    let bind = config.bind_addr.clone();
    let state = AppState {
        db,
        config: Arc::new(config),
        limiter: Arc::new(LoginLimiter::default()),
    };
    let app = routes::router(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let listener = tokio::net::TcpListener::bind(&bind).await?;
    tracing::info!("MATRIX API listening on http://{bind}");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown())
        .await?;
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
