use std::{fmt, path::PathBuf};

/// A secret that never appears in `Debug` output or logs.
#[derive(Clone)]
pub struct Secret(String);

impl Secret {
    pub fn new(value: String) -> Self {
        Self(value)
    }

    pub fn expose(&self) -> &str {
        &self.0
    }
}

/// Where AI traces go (see `observe`).
#[derive(Clone, Debug)]
pub struct Langfuse {
    pub public_key: String,
    pub secret_key: Secret,
    /// LANGFUSE_BASE_URL: it decides the region the data is kept in.
    pub base_url: String,
    /// LANGFUSE_ENVIRONMENT, e.g. "production".
    pub environment: String,
    /// LANGFUSE_CAPTURE_CONTENT: also send prompts and replies (masked).
    pub capture_content: bool,
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret(…)")
    }
}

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
    /// Public address of the frontend, used in links sent to candidates.
    pub app_url: String,
    /// Telegram job alerts are on when the bot token is set.
    pub telegram_bot_token: Option<Secret>,
    /// The bot's username without "@", for t.me links.
    pub telegram_bot_username: Option<String>,
    /// Bot API address; Telegram's own unless TELEGRAM_API_BASE is set
    /// (a self-hosted Bot API server, or a mock in end-to-end tests).
    pub telegram_api_base: String,
    /// AI drafts (Phase E) are on when ANTHROPIC_API_KEY is set.
    pub anthropic_api_key: Option<Secret>,
    /// Claude API address (ANTHROPIC_BASE_URL; a mock in tests).
    pub anthropic_base_url: String,
    /// ANTHROPIC_MODEL, default claude-opus-5-5.
    pub anthropic_model: String,
    /// Text AI on Groq (preferred over Claude when both are set).
    pub groq_api_key: Option<Secret>,
    /// Optional web search for company contact pages (Brave Search API key,
    /// SEARCH_API_KEY). Only results on the company's own site are used.
    pub search_api_key: Option<Secret>,
    /// DNS over HTTPS for checking email domains take mail
    /// (DNS_OVER_HTTPS_URL, default Cloudflare's JSON endpoint).
    pub dns_over_https_url: String,
    /// GROQ_BASE_URL, default https://api.groq.com (a mock in tests).
    pub groq_base_url: String,
    /// GROQ_MODEL, default openai/gpt-oss-120b.
    pub groq_model: String,
    /// Screenshot reading (vision) on Google Gemini.
    pub gemini_api_key: Option<Secret>,
    /// GEMINI_BASE_URL, default https://generativelanguage.googleapis.com.
    pub gemini_base_url: String,
    /// GEMINI_MODELS, comma-separated, tried in order.
    pub gemini_models: Vec<String>,
    /// AI tracing, when LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are set.
    pub langfuse: Option<Langfuse>,
    /// Shared secret of the cloud browser worker (Phase G), WORKER_TOKEN,
    /// at least 32 characters. Unset: the worker API is off.
    pub worker_token: Option<Secret>,
    /// Mail server MATRIX sends approved application emails through
    /// (SMTP_URL, e.g. smtps://user:pass@smtp.example.com). Unset: candidates
    /// send the approved email from their own mail app.
    pub smtp_url: Option<Secret>,
    /// The address those emails come from (SMTP_FROM).
    pub smtp_from: Option<String>,
    /// How often the cloud browser checks real apply forms (CANARY_HOURS,
    /// default 24; 0 turns the check off).
    pub canary_hours: u64,
    /// Telegram chat that hears when a checked form changed
    /// (CANARY_ALERT_CHAT_ID). Unset: alerts go to the logs and metrics only.
    pub canary_alert_chat: Option<i64>,
    /// Sign in with Google: on when GOOGLE_CLIENT_ID and
    /// GOOGLE_CLIENT_SECRET are both set (a "Web application" OAuth client
    /// whose redirect URI is `{APP_URL}/api/auth/google/callback`).
    pub google: Option<GoogleOAuth>,
    /// Offer email and password on the login page. Off by default once
    /// Google sign-in is on; PASSWORD_LOGIN=true brings it back.
    pub password_login: bool,
}

#[derive(Debug, Clone)]
pub struct GoogleOAuth {
    pub client_id: String,
    pub client_secret: Secret,
    /// Google's endpoints; GOOGLE_*_URL replace them only in tests.
    pub auth_url: String,
    pub token_url: String,
    pub userinfo_url: String,
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let var = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.to_string());
        let flag = |k: &str, d: bool| {
            std::env::var(k)
                .map(|v| matches!(v.as_str(), "1" | "true" | "yes"))
                .unwrap_or(d)
        };
        // Trimmed, and unset when empty.
        let text = |k: &str| {
            std::env::var(k)
                .ok()
                .map(|v| v.trim().trim_end_matches('/').to_string())
                .filter(|v| !v.is_empty())
        };
        let secret = |k: &str| {
            std::env::var(k)
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
                .map(Secret)
        };
        let cors_origin = var("CORS_ORIGIN", "http://localhost:5173");
        let telegram_bot_token = std::env::var("TELEGRAM_BOT_TOKEN")
            .ok()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty());
        if let Some(t) = &telegram_bot_token {
            let valid = t.split_once(':').is_some_and(|(id, rest)| {
                !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()) && rest.len() >= 30
            });
            anyhow::ensure!(
                valid,
                "TELEGRAM_BOT_TOKEN does not look like a BotFather token (123456:ABC…)"
            );
        }
        let telegram_bot_username = std::env::var("TELEGRAM_BOT_USERNAME")
            .ok()
            .map(|u| u.trim().trim_start_matches('@').to_string())
            .filter(|u| !u.is_empty());
        anyhow::ensure!(
            telegram_bot_token.is_none() || telegram_bot_username.is_some(),
            "TELEGRAM_BOT_USERNAME must be set together with TELEGRAM_BOT_TOKEN"
        );
        let google = match (text("GOOGLE_CLIENT_ID"), secret("GOOGLE_CLIENT_SECRET")) {
            (Some(client_id), Some(client_secret)) => Some(GoogleOAuth {
                client_id,
                client_secret,
                auth_url: text("GOOGLE_AUTH_URL")
                    .unwrap_or_else(|| "https://accounts.google.com/o/oauth2/v2/auth".into()),
                token_url: text("GOOGLE_TOKEN_URL")
                    .unwrap_or_else(|| "https://oauth2.googleapis.com/token".into()),
                userinfo_url: text("GOOGLE_USERINFO_URL")
                    .unwrap_or_else(|| "https://openidconnect.googleapis.com/v1/userinfo".into()),
            }),
            (None, None) => None,
            _ => anyhow::bail!("set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither"),
        };
        let langfuse = match (text("LANGFUSE_PUBLIC_KEY"), secret("LANGFUSE_SECRET_KEY")) {
            (Some(public_key), Some(secret_key)) => Some(Langfuse {
                public_key,
                secret_key,
                base_url: text("LANGFUSE_BASE_URL").unwrap_or_else(|| "https://cloud.langfuse.com".into()),
                environment: text("LANGFUSE_ENVIRONMENT").unwrap_or_else(|| "development".into()),
                capture_content: flag("LANGFUSE_CAPTURE_CONTENT", false),
            }),
            (None, None) => None,
            _ => anyhow::bail!("set both LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY, or neither"),
        };
        Ok(Self {
            password_login: google.is_none() || flag("PASSWORD_LOGIN", false),
            google,
            langfuse,
            database_url: std::env::var("DATABASE_URL")
                .map_err(|_| anyhow::anyhow!("DATABASE_URL must be set"))?,
            bind_addr: var("BIND_ADDR", "0.0.0.0:8080"),
            app_url: var("APP_URL", &cors_origin).trim_end_matches('/').to_string(),
            cors_origin,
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
            telegram_bot_token: telegram_bot_token.map(Secret),
            telegram_bot_username,
            anthropic_api_key: std::env::var("ANTHROPIC_API_KEY")
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
                .map(Secret),
            anthropic_base_url: std::env::var("ANTHROPIC_BASE_URL")
                .ok()
                .map(|v| v.trim().trim_end_matches('/').to_string())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "https://api.anthropic.com".to_string()),
            anthropic_model: std::env::var("ANTHROPIC_MODEL")
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "claude-opus-5-5".to_string()),
            groq_api_key: secret("GROQ_API_KEY"),
            search_api_key: secret("SEARCH_API_KEY"),
            dns_over_https_url: text("DNS_OVER_HTTPS_URL").unwrap_or_else(|| "https://cloudflare-dns.com/dns-query".to_string()),
            groq_base_url: text("GROQ_BASE_URL").unwrap_or_else(|| "https://api.groq.com".to_string()),
            groq_model: text("GROQ_MODEL").unwrap_or_else(|| "openai/gpt-oss-120b".to_string()),
            gemini_api_key: secret("GEMINI_API_KEY"),
            gemini_base_url: text("GEMINI_BASE_URL")
                .unwrap_or_else(|| "https://generativelanguage.googleapis.com".to_string()),
            gemini_models: text("GEMINI_MODELS")
                .unwrap_or_else(|| "gemini-2.5-flash,gemini-flash-lite-latest,gemini-flash-latest".to_string())
                .split(',')
                .map(|m| m.trim().to_string())
                .filter(|m| !m.is_empty())
                .collect(),
            worker_token: std::env::var("WORKER_TOKEN")
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| v.len() >= 32)
                .map(Secret),
            smtp_url: secret("SMTP_URL"),
            smtp_from: text("SMTP_FROM"),
            canary_hours: var("CANARY_HOURS", "24").parse().unwrap_or(24),
            canary_alert_chat: text("CANARY_ALERT_CHAT_ID").and_then(|v| v.parse().ok()),
            telegram_api_base: std::env::var("TELEGRAM_API_BASE")
                .ok()
                .map(|v| v.trim().trim_end_matches('/').to_string())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "https://api.telegram.org".to_string()),
        })
    }
}
