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
    /// Host names a pasted job link may point at despite a private address.
    /// Only for end-to-end tests (INTAKE_ALLOW_HOSTS); empty in real use.
    pub intake_allow_hosts: Vec<String>,
    /// Who may create an account (SIGNUP_ALLOWED_EMAILS): emails and
    /// "@domain" entries, lowercase. Empty: anyone may sign up.
    pub signup_allowed: Vec<String>,
    /// SIGNUP_INVITE_ONLY=true: only the operator's invite links (POST
    /// /api/admin/invites) make accounts, whatever SIGNUP_ALLOWED_EMAILS says.
    pub signup_invite_only: bool,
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
    /// AI_DAILY_REQUESTS / AI_DAILY_TOKENS: MATRIX's own daily allowance of
    /// text-AI requests and tokens, shared by every student and provider.
    /// Unset: no limit beyond the provider's.
    pub ai_daily_requests: Option<u64>,
    pub ai_daily_tokens: Option<u64>,
    /// AI_FALLBACK=anthropic: with Groq as the provider and ANTHROPIC_API_KEY
    /// set, Claude answers while Groq's quota is used up or it keeps failing.
    /// Off unless set, because it sends students' text to a second company.
    pub ai_fallback: bool,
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
    /// Shared secret of the delivery-report webhook (EMAIL_WEBHOOK_SECRET,
    /// 32+ characters; routes/email_events.rs). Unset: the webhook is off.
    pub email_webhook_secret: Option<Secret>,
    /// How often the cloud browser checks real apply forms (CANARY_HOURS,
    /// default 24; 0 turns the check off).
    pub canary_hours: u64,
    /// Telegram chat that hears when a checked form changed
    /// (CANARY_ALERT_CHAT_ID). Unset: alerts go to the logs and metrics only.
    pub canary_alert_chat: Option<i64>,
    /// Operations alerts (alerts.rs): a webhook that takes a JSON POST
    /// (Slack, Discord, ntfy or similar; ALERT_WEBHOOK_URL) and/or a Telegram
    /// chat through the bot (ALERT_TELEGRAM_CHAT_ID, else CANARY_ALERT_CHAT_ID).
    pub alerts: Alerts,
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

/// The mail server and sender, from either form of settings (audit MX-04):
///
/// - SMTP_URL (smtp://user:pass@host:587?tls=required, smtps://…) and SMTP_FROM;
/// - or SMTP_HOST, SMTP_PORT (default 587; 465 means implicit TLS),
///   SMTP_USER, SMTP_PASSWORD and SMTP_FROM; SMTP_TLS=off only for a local
///   test sink.
///
/// SMTP_FROM may be left out when SMTP_USER is an email address. Some
/// settings without the rest is an error, so email is never silently off.
pub fn smtp_settings(get: impl Fn(&str) -> Option<String>) -> anyhow::Result<(Option<Secret>, Option<String>)> {
    let get = |k: &str| get(k).map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let user = get("SMTP_USER");
    let looks_like_email = |v: &str| v.parse::<lettre::Address>().is_ok();
    let from = get("SMTP_FROM").or_else(|| user.clone().filter(|u| looks_like_email(u)));
    if let Some(f) = &from {
        anyhow::ensure!(looks_like_email(f), "SMTP_FROM must be an email address");
    }
    if let Some(raw) = get("SMTP_URL") {
        let u = url::Url::parse(&raw).map_err(|_| anyhow::anyhow!("SMTP_URL isn't a URL"))?;
        anyhow::ensure!(matches!(u.scheme(), "smtp" | "smtps"), "SMTP_URL must start with smtp:// or smtps://");
        anyhow::ensure!(u.host_str().is_some(), "SMTP_URL has no host");
        let from = from.or_else(|| {
            let name = url::form_urlencoded::parse(format!("v={}", u.username()).as_bytes()).next().map(|(_, v)| v.into_owned());
            name.filter(|n| looks_like_email(n))
        });
        anyhow::ensure!(from.is_some(), "SMTP_URL is set: set SMTP_FROM, the address application emails come from");
        return Ok((Some(Secret(raw)), from));
    }
    let Some(host) = get("SMTP_HOST") else {
        let stray: Vec<&str> = ["SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM"].into_iter().filter(|k| get(k).is_some()).collect();
        anyhow::ensure!(stray.is_empty(), "{} set without SMTP_HOST (or SMTP_URL): set the mail server too, or remove them", stray.join(", "));
        return Ok((None, None));
    };
    let port: u16 = match get("SMTP_PORT") {
        Some(p) => p.parse().map_err(|_| anyhow::anyhow!("SMTP_PORT must be a port number"))?,
        None => 587,
    };
    let password = get("SMTP_PASSWORD");
    anyhow::ensure!(user.is_some() == password.is_some(), "set both SMTP_USER and SMTP_PASSWORD, or neither");
    let tls_off = matches!(get("SMTP_TLS").as_deref(), Some("off" | "none" | "false"));
    let scheme = if port == 465 && !tls_off { "smtps" } else { "smtp" };
    let mut u = url::Url::parse(&format!("{scheme}://placeholder:{port}")).expect("static URL");
    u.set_host(Some(&host)).map_err(|_| anyhow::anyhow!("SMTP_HOST isn't a host name"))?;
    if let (Some(user), Some(password)) = (&user, &password) {
        // set_username / set_password percent-encode, so '@', ':' and spaces are safe
        u.set_username(user).map_err(|_| anyhow::anyhow!("SMTP_USER can't be used"))?;
        u.set_password(Some(password)).map_err(|_| anyhow::anyhow!("SMTP_PASSWORD can't be used"))?;
    }
    if scheme == "smtp" && !tls_off {
        u.set_query(Some("tls=required"));
    }
    anyhow::ensure!(from.is_some(), "SMTP_HOST is set: set SMTP_FROM, the address application emails come from");
    Ok((Some(Secret(u.to_string())), from))
}

/// Where operations alerts go, and when they fire.
#[derive(Debug, Clone)]
pub struct Alerts {
    pub webhook_url: Option<Secret>,
    pub telegram_chat: Option<i64>,
    /// How often the checks run.
    pub interval_secs: u64,
    /// The cloud browser counts as offline after this long without a poll.
    pub worker_offline_secs: i64,
    /// A run waiting this long for the cloud browser counts as stuck.
    pub queue_stuck_secs: i64,
    /// A problem that lasts is reported again after this long.
    pub repeat_secs: i64,
}

/// SIGNUP_ALLOWED_EMAILS: comma- or space-separated emails and "@domain"
/// entries, lowercased; anything else is dropped.
fn allowed_list(v: &str) -> Vec<String> {
    v.split(|c: char| c == ',' || c.is_whitespace())
        .map(|e| e.trim().to_lowercase())
        .filter(|e| e.contains('@') && !e.ends_with('@'))
        .collect()
}

/// Sign-up without an invite link: never with SIGNUP_INVITE_ONLY (whatever
/// the list says); otherwise always when no list is set, else when the email
/// or its domain ("@college.edu") is listed.
pub fn may_sign_up(list: &[String], invite_only: bool, email: &str) -> bool {
    !invite_only && (list.is_empty() || signup_allowed(list, email))
}

impl Config {
    /// Whether `email` (already trimmed and lowercased) may create an
    /// account without an invite link: see [`may_sign_up`].
    pub fn may_sign_up(&self, email: &str) -> bool {
        may_sign_up(&self.signup_allowed, self.signup_invite_only, email)
    }

    /// A closed beta: only listed emails may create accounts, so sign-ups
    /// without an email (Telegram's, by phone number) are closed too.
    pub fn closed_beta(&self) -> bool {
        !self.signup_allowed.is_empty() || self.signup_invite_only
    }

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
        let (smtp_url, smtp_from) = smtp_settings(|k| std::env::var(k).ok())?;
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
            intake_allow_hosts: std::env::var("INTAKE_ALLOW_HOSTS")
                .unwrap_or_default()
                .split(',')
                .map(|h| h.trim().to_ascii_lowercase())
                .filter(|h| !h.is_empty())
                .collect(),
            signup_allowed: allowed_list(&std::env::var("SIGNUP_ALLOWED_EMAILS").unwrap_or_default()),
            // A typo must not quietly open sign-up: anything unclear stops the API.
            signup_invite_only: match text("SIGNUP_INVITE_ONLY").map(|v| v.to_lowercase()).as_deref() {
                None | Some("false" | "0" | "no" | "off") => false,
                Some("true" | "1" | "yes" | "on") => true,
                Some(other) => anyhow::bail!("SIGNUP_INVITE_ONLY must be true or false, not {other}"),
            },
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
            ai_daily_requests: text("AI_DAILY_REQUESTS").map(|v| v.parse::<u64>()).transpose().map_err(|_| anyhow::anyhow!("AI_DAILY_REQUESTS must be a whole number"))?,
            ai_daily_tokens: text("AI_DAILY_TOKENS").map(|v| v.parse::<u64>()).transpose().map_err(|_| anyhow::anyhow!("AI_DAILY_TOKENS must be a whole number"))?,
            ai_fallback: match text("AI_FALLBACK").map(|v| v.to_lowercase()).as_deref() {
                None | Some("off" | "none" | "false") => false,
                Some("anthropic" | "claude") => true,
                Some(other) => anyhow::bail!("AI_FALLBACK must be anthropic or off, not {other}"),
            },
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
            smtp_url,
            smtp_from,
            email_webhook_secret: secret("EMAIL_WEBHOOK_SECRET").filter(|s| s.expose().len() >= 32),
            canary_hours: var("CANARY_HOURS", "24").parse().unwrap_or(24),
            canary_alert_chat: text("CANARY_ALERT_CHAT_ID").and_then(|v| v.parse().ok()),
            alerts: Alerts {
                webhook_url: secret("ALERT_WEBHOOK_URL"),
                telegram_chat: text("ALERT_TELEGRAM_CHAT_ID")
                    .or_else(|| text("CANARY_ALERT_CHAT_ID"))
                    .and_then(|v| v.parse().ok()),
                interval_secs: var("ALERT_INTERVAL_SECS", "60").parse().unwrap_or(60).max(5),
                worker_offline_secs: var("ALERT_WORKER_OFFLINE_SECS", "600").parse().unwrap_or(600).max(30),
                queue_stuck_secs: var("ALERT_QUEUE_STUCK_SECS", "600").parse().unwrap_or(600).max(30),
                repeat_secs: var("ALERT_REPEAT_SECS", "21600").parse().unwrap_or(21_600).max(60),
            },
            telegram_api_base: std::env::var("TELEGRAM_API_BASE")
                .ok()
                .map(|v| v.trim().trim_end_matches('/').to_string())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "https://api.telegram.org".to_string()),
        })
    }
}

fn signup_allowed(list: &[String], email: &str) -> bool {
    list.is_empty()
        || list.iter().any(|e| {
            if e.starts_with('@') {
                email.ends_with(e.as_str()) && email.len() > e.len()
            } else {
                e == email
            }
        })
}

#[cfg(test)]
mod signup_tests {
    use super::{allowed_list, may_sign_up, signup_allowed};

    #[test]
    fn invite_only_closes_sign_up_without_a_link_even_for_listed_emails() {
        let list = allowed_list("asha@example.com, @college.edu.in");
        assert!(may_sign_up(&list, false, "asha@example.com"));
        assert!(!may_sign_up(&list, false, "ravi@example.com"));
        assert!(may_sign_up(&[], false, "anyone@example.com"), "no list, not invite-only: open");
        for email in ["asha@example.com", "ravi@college.edu.in", "anyone@example.com"] {
            assert!(!may_sign_up(&list, true, email));
            assert!(!may_sign_up(&[], true, email));
        }
    }

    #[test]
    fn no_list_lets_anyone_sign_up() {
        assert!(signup_allowed(&allowed_list(""), "anyone@example.com"));
    }

    #[test]
    fn a_list_lets_in_only_its_emails_and_domains() {
        let list = allowed_list(" Asha@Example.com, @college.edu.in\nnot-an-email, @ ");
        assert_eq!(list, vec!["asha@example.com", "@college.edu.in"]);
        assert!(signup_allowed(&list, "asha@example.com"));
        assert!(signup_allowed(&list, "ravi@college.edu.in"));
        assert!(!signup_allowed(&list, "ravi@example.com"));
        // a look-alike domain is not the listed one
        assert!(!signup_allowed(&list, "x@evilcollege.edu.in"));
        assert!(!signup_allowed(&list, "x@college.edu.in.evil.com"));
        assert!(!signup_allowed(&list, "@college.edu.in"));
    }
}

#[cfg(test)]
mod smtp_tests {
    use super::smtp_settings;

    fn env<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |k| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string())
    }

    #[test]
    fn host_user_password_form_turns_email_on() {
        // the form the audit found in .env (MX-04)
        let (url, from) = smtp_settings(env(&[("SMTP_HOST", "smtp.gmail.com"), ("SMTP_PORT", "587"), ("SMTP_USER", "me@gmail.com"), ("SMTP_PASSWORD", "abcd efgh ijkl mnop")])).unwrap();
        let url = url.unwrap();
        assert_eq!(url.expose(), "smtp://me%40gmail.com:abcd%20efgh%20ijkl%20mnop@smtp.gmail.com:587?tls=required");
        assert_eq!(from.as_deref(), Some("me@gmail.com"));
        // and lettre reads it back
        assert!(lettre::AsyncSmtpTransport::<lettre::Tokio1Executor>::from_url(url.expose()).is_ok());
    }

    #[test]
    fn port_465_is_implicit_tls_and_odd_passwords_are_encoded() {
        let (url, _) = smtp_settings(env(&[("SMTP_HOST", "mail.example.com"), ("SMTP_PORT", "465"), ("SMTP_USER", "apply"), ("SMTP_PASSWORD", "p@ss:w/rd#1"), ("SMTP_FROM", "apply@example.com")])).unwrap();
        let u = url::Url::parse(url.unwrap().expose()).unwrap();
        assert_eq!(u.scheme(), "smtps");
        assert_eq!(u.host_str(), Some("mail.example.com"));
        assert_eq!(u.port(), Some(465));
        assert_eq!(u.query(), None);
        assert_eq!(url::form_urlencoded::parse(format!("v={}", u.password().unwrap()).as_bytes()).next().unwrap().1, "p@ss:w/rd#1");
    }

    #[test]
    fn url_form_still_works_and_from_may_come_from_its_user() {
        let (url, from) = smtp_settings(env(&[("SMTP_URL", "smtps://bot%40example.com:pw@smtp.example.com")])).unwrap();
        assert!(url.is_some());
        assert_eq!(from.as_deref(), Some("bot@example.com"));
        let (_, from) = smtp_settings(env(&[("SMTP_URL", "smtp://sink:2525"), ("SMTP_FROM", "apply@matrix.test")])).unwrap();
        assert_eq!(from.as_deref(), Some("apply@matrix.test"));
    }

    #[test]
    fn local_sink_without_tls() {
        let (url, from) = smtp_settings(env(&[("SMTP_HOST", "host.docker.internal"), ("SMTP_PORT", "2525"), ("SMTP_TLS", "off"), ("SMTP_FROM", "apply@matrix.test")])).unwrap();
        assert_eq!(url.unwrap().expose(), "smtp://host.docker.internal:2525");
        assert_eq!(from.as_deref(), Some("apply@matrix.test"));
    }

    #[test]
    fn nothing_set_is_off() {
        let (url, from) = smtp_settings(env(&[])).unwrap();
        assert!(url.is_none() && from.is_none());
    }

    #[test]
    fn half_configured_is_an_error_not_silently_off() {
        assert!(smtp_settings(env(&[("SMTP_USER", "me@gmail.com"), ("SMTP_PASSWORD", "x")])).is_err(), "no host");
        assert!(smtp_settings(env(&[("SMTP_HOST", "smtp.example.com"), ("SMTP_USER", "me@example.com")])).is_err(), "no password");
        assert!(smtp_settings(env(&[("SMTP_HOST", "smtp.example.com"), ("SMTP_USER", "apply"), ("SMTP_PASSWORD", "x")])).is_err(), "no sender address");
        assert!(smtp_settings(env(&[("SMTP_URL", "smtp://smtp.example.com")])).is_err(), "URL without SMTP_FROM");
        assert!(smtp_settings(env(&[("SMTP_URL", "https://smtp.example.com"), ("SMTP_FROM", "a@b.co")])).is_err(), "wrong scheme");
        assert!(smtp_settings(env(&[("SMTP_HOST", "smtp.example.com"), ("SMTP_PORT", "abc"), ("SMTP_FROM", "a@b.co")])).is_err(), "bad port");
        assert!(smtp_settings(env(&[("SMTP_HOST", "smtp.example.com"), ("SMTP_FROM", "not an address")])).is_err(), "bad from");
    }

    #[test]
    fn errors_never_contain_the_password() {
        for e in [
            smtp_settings(env(&[("SMTP_HOST", "smtp.example.com"), ("SMTP_USER", "apply"), ("SMTP_PASSWORD", "hunter2-secret")])).unwrap_err(),
            smtp_settings(env(&[("SMTP_URL", "smtp://u:hunter2-secret@smtp.example.com")])).unwrap_err(),
        ] {
            assert!(!format!("{e:#}").contains("hunter2"));
        }
    }
}
