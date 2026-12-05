use std::path::PathBuf;

/// Runtime configuration, read from environment variables.
#[derive(Debug, Clone)]
pub struct Config {
    pub database_url: String,
    pub bind_addr: String,
    /// Origin allowed to call the API with credentials (the frontend).
    pub cors_origin: String,
    /// Set the `Secure` flag on the session cookie (true behind HTTPS).
    pub cookie_secure: bool,
    pub session_days: i64,
    pub upload_dir: PathBuf,
    /// Upsert the demo job listings on startup (until Phase 2b crawls real ones).
    pub seed_demo_jobs: bool,
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let var = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.to_string());
        let flag = |k: &str, d: bool| {
            std::env::var(k)
                .map(|v| matches!(v.as_str(), "1" | "true" | "yes"))
                .unwrap_or(d)
        };
        Ok(Self {
            database_url: std::env::var("DATABASE_URL")
                .map_err(|_| anyhow::anyhow!("DATABASE_URL must be set"))?,
            bind_addr: var("BIND_ADDR", "0.0.0.0:8080"),
            cors_origin: var("CORS_ORIGIN", "http://localhost:5173"),
            cookie_secure: flag("COOKIE_SECURE", true),
            session_days: var("SESSION_DAYS", "30").parse().unwrap_or(30),
            upload_dir: PathBuf::from(var("UPLOAD_DIR", "./data/uploads")),
            seed_demo_jobs: flag("SEED_DEMO_JOBS", true),
        })
    }
}
