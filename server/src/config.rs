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
    /// Upsert the clearly-labelled demo job listings on startup.
    pub seed_demo_jobs: bool,
    /// Run job discovery on a schedule.
    pub crawl_enabled: bool,
    pub crawl_interval_hours: u64,
    pub crawl_initial_delay_secs: u64,
    /// Pause between two requests to the same host.
    pub crawl_delay_ms: u64,
    /// Sent with every crawl request; robots.txt groups are matched against
    /// the "...Bot" token in it.
    pub crawler_user_agent: String,
    /// Enables `POST /api/admin/crawl` when set (send it as `x-admin-token`).
    pub admin_token: Option<String>,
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
            crawl_enabled: flag("CRAWL_ENABLED", true),
            crawl_interval_hours: var("CRAWL_INTERVAL_HOURS", "6").parse().unwrap_or(6).max(1),
            crawl_initial_delay_secs: var("CRAWL_INITIAL_DELAY_SECS", "30").parse().unwrap_or(30),
            crawl_delay_ms: var("CRAWL_DELAY_MS", "1500")
                .parse()
                .unwrap_or(1500)
                .max(500),
            crawler_user_agent: var(
                "CRAWLER_USER_AGENT",
                "Mozilla/5.0 (compatible; JobDiscoveryBot/0.1)",
            ),
            admin_token: std::env::var("ADMIN_TOKEN").ok().filter(|t| t.len() >= 16),
        })
    }
}
