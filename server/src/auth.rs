//! Password hashing, opaque session tokens and the `AuthUser` extractor.

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts, HeaderMap, HeaderValue},
};
use chrono::{Duration as ChronoDuration, Utc};
use rand::RngCore;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{
    error::{ApiResult, AppError},
    AppState,
};

pub const COOKIE_NAME: &str = "matrix_session";

/* ------------------------------------------------------------- passwords */

/// Argon2 runs at most this many at once. Each takes about 19 MiB and a CPU
/// core for a tenth of a second: a burst of sign-ins waits its turn rather
/// than pushing the API past its memory limit (FX-18).
const HASHING_AT_ONCE: usize = 4;
static HASHING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(HASHING_AT_ONCE);

pub async fn hash_password(password: String) -> ApiResult<String> {
    let _turn = HASHING.acquire().await.map_err(|e| anyhow::anyhow!(e))?;
    tokio::task::spawn_blocking(move || {
        let salt = SaltString::generate(&mut OsRng);
        Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map(|h| h.to_string())
            .map_err(|e| anyhow::anyhow!("hash failed: {e}"))
    })
    .await
    .map_err(|e| anyhow::anyhow!(e))?
    .map_err(AppError::from)
}

/// Verifies a password. With `hash = None` a dummy hash is checked so that
/// unknown emails take the same time as wrong passwords.
pub async fn verify_password(password: String, hash: Option<String>) -> ApiResult<bool> {
    let real = hash.is_some();
    let _turn = HASHING.acquire().await.map_err(|e| anyhow::anyhow!(e))?;
    let ok = tokio::task::spawn_blocking(move || {
        let hash = hash.unwrap_or_else(|| dummy_hash().to_string());
        PasswordHash::new(&hash)
            .map(|parsed| {
                Argon2::default()
                    .verify_password(password.as_bytes(), &parsed)
                    .is_ok()
            })
            .unwrap_or(false)
    })
    .await
    .map_err(|e| anyhow::anyhow!(e))?;
    Ok(real && ok)
}

/// A real Argon2 hash of a throwaway secret, computed once.
fn dummy_hash() -> &'static str {
    static DUMMY: OnceLock<String> = OnceLock::new();
    DUMMY.get_or_init(|| {
        Argon2::default()
            .hash_password(
                b"matrix-timing-equaliser",
                &SaltString::generate(&mut OsRng),
            )
            .map(|h| h.to_string())
            .unwrap_or_default()
    })
}

/* -------------------------------------------------------------- sessions */

pub(crate) fn sha256(bytes: &[u8]) -> Vec<u8> {
    Sha256::digest(bytes).to_vec()
}

/// Creates a session and returns the `Set-Cookie` header value.
pub async fn create_session(
    state: &AppState,
    user_id: Uuid,
    user_agent: Option<&str>,
) -> ApiResult<HeaderValue> {
    let mut raw = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    let token = hex::encode(raw);
    let days = state.config.session_days;
    sqlx::query("INSERT INTO sessions (token_hash, user_id, expires_at, user_agent) VALUES ($1, $2, $3, $4)")
        .bind(sha256(token.as_bytes()))
        .bind(user_id)
        .bind(Utc::now() + ChronoDuration::days(days))
        .bind(user_agent.map(|s| s.chars().take(300).collect::<String>()))
        .execute(&state.db)
        .await?;
    // opportunistic cleanup of expired sessions
    sqlx::query("DELETE FROM sessions WHERE expires_at < now()")
        .execute(&state.db)
        .await?;
    cookie(state, &token, days * 86_400)
}

pub async fn destroy_session(state: &AppState, headers: &HeaderMap) -> ApiResult<HeaderValue> {
    if let Some(token) = session_token(headers) {
        sqlx::query("DELETE FROM sessions WHERE token_hash = $1")
            .bind(sha256(token.as_bytes()))
            .execute(&state.db)
            .await?;
    }
    cookie(state, "", 0)
}

fn cookie(state: &AppState, value: &str, max_age: i64) -> ApiResult<HeaderValue> {
    let secure = if state.config.cookie_secure {
        "; Secure"
    } else {
        ""
    };
    HeaderValue::from_str(&format!(
        "{COOKIE_NAME}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure}"
    ))
    .map_err(|e| AppError::Internal(e.into()))
}

pub fn clear_cookie(state: &AppState) -> ApiResult<HeaderValue> {
    cookie(state, "", 0)
}

fn session_token(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(k, _)| *k == COOKIE_NAME)
        .map(|(_, v)| v.to_string())
        .filter(|v| v.len() == 64 && v.chars().all(|c| c.is_ascii_hexdigit()))
}

/// The signed-in user. Use as a handler argument to require authentication.
#[derive(Debug, Clone)]
pub struct AuthUser {
    pub id: Uuid,
    pub email: String,
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        current_user(state, &parts.headers)
            .await?
            .ok_or(AppError::Unauthorized)
    }
}

/// The user behind the request's session cookie, if the session is valid.
pub async fn current_user(state: &AppState, headers: &HeaderMap) -> ApiResult<Option<AuthUser>> {
    let Some(token) = session_token(headers) else {
        return Ok(None);
    };
    let row: Option<(Uuid, String)> = sqlx::query_as(
        "SELECT u.id, COALESCE(u.email::text, '') FROM sessions s JOIN users u ON u.id = s.user_id \
         WHERE s.token_hash = $1 AND s.expires_at > now() AND u.suspended_at IS NULL",
    )
    .bind(sha256(token.as_bytes()))
    .fetch_optional(&state.db)
    .await?;
    Ok(row.map(|(id, email)| AuthUser { id, email }))
}

/* ------------------------------------------------------------ suspension */

/// What a paused account is told when it tries to sign in.
pub const SUSPENDED: &str = "This MATRIX account is paused by the MATRIX team. Contact them to resume it, or to get a copy of your data.";

/// Whether an operator paused this account (`POST /api/admin/users/{id}/suspend`).
pub async fn suspended<'e>(db: impl sqlx::PgExecutor<'e>, user_id: Uuid) -> sqlx::Result<bool> {
    Ok(sqlx::query_scalar::<_, bool>("SELECT suspended_at IS NOT NULL FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_optional(db)
        .await?
        .unwrap_or(false))
}

/* ------------------------------------------------------- brute-force guard */

/// Simple in-memory limiter for failed sign-ins, keyed by email.
/// (Per-process; move to Redis when the API runs on several instances.)
#[derive(Default)]
pub struct LoginLimiter {
    failures: Mutex<HashMap<String, (u32, Instant)>>,
    /// Attempts per client address and purpose (audit MX-15).
    by_ip: Mutex<HashMap<String, (u32, Instant)>>,
}

/// The client's address as the reverse proxy saw it: the last entry of
/// X-Forwarded-For (Caddy replaces what an untrusted client sends), else
/// "direct". Never trusted for anything but rate limits.
pub fn client_ip(headers: &axum::http::HeaderMap) -> String {
    headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit(',').next())
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty() && v.len() <= 64)
        .unwrap_or_else(|| "direct".into())
}

/// Per-address limits: (attempts, window).
pub mod ip_limits {
    use std::time::Duration;
    /// Sign-in attempts from one address, across all accounts.
    pub const LOGIN: (u32, Duration) = (30, Duration::from_secs(15 * 60));
    /// New accounts from one address.
    pub const SIGNUP: (u32, Duration) = (20, Duration::from_secs(60 * 60));
    /// Wrong admin tokens from one address.
    pub const ADMIN: (u32, Duration) = (10, Duration::from_secs(15 * 60));
}

impl LoginLimiter {
    const MAX: u32 = 8;
    const WINDOW: Duration = Duration::from_secs(15 * 60);

    pub fn check(&self, key: &str) -> ApiResult<()> {
        let map = self.failures.lock().expect("limiter poisoned");
        if let Some((n, since)) = map.get(key) {
            if *n >= Self::MAX && since.elapsed() < Self::WINDOW {
                return Err(AppError::TooManyRequests(
                    "Too many sign-in attempts. Please wait 15 minutes and try again.".into(),
                ));
            }
        }
        Ok(())
    }

    pub fn fail(&self, key: &str) {
        let mut map = self.failures.lock().expect("limiter poisoned");
        let entry = map.entry(key.to_string()).or_insert((0, Instant::now()));
        if entry.1.elapsed() >= Self::WINDOW {
            *entry = (0, Instant::now());
        }
        entry.0 += 1;
        if map.len() > 10_000 {
            map.retain(|_, (_, t)| t.elapsed() < Self::WINDOW);
        }
    }

    pub fn reset(&self, key: &str) {
        self.failures.lock().expect("limiter poisoned").remove(key);
    }

    /// Whether this address is over its limit for `scope`; doesn't count.
    pub fn ip_check(&self, scope: &str, ip: &str, (max, window): (u32, Duration)) -> ApiResult<()> {
        let map = self.by_ip.lock().unwrap_or_else(|e| e.into_inner());
        match map.get(&format!("{scope}|{ip}")) {
            Some((n, since)) if *n >= max && since.elapsed() < window => Err(AppError::TooManyRequests("Too many attempts from your network. Please wait and try again.".into())),
            _ => Ok(()),
        }
    }

    /// Counts one attempt from this address for `scope`.
    pub fn ip_count(&self, scope: &str, ip: &str, window: Duration) {
        let mut map = self.by_ip.lock().unwrap_or_else(|e| e.into_inner());
        let entry = map.entry(format!("{scope}|{ip}")).or_insert((0, Instant::now()));
        if entry.1.elapsed() >= window {
            *entry = (0, Instant::now());
        }
        entry.0 += 1;
        if map.len() > 50_000 {
            map.retain(|_, (_, t)| t.elapsed() < Duration::from_secs(3600));
        }
    }

    /// Checks, then counts: for actions limited whatever their outcome.
    pub fn ip_hit(&self, scope: &str, ip: &str, limit: (u32, Duration)) -> ApiResult<()> {
        self.ip_check(scope, ip, limit)?;
        self.ip_count(scope, ip, limit.1);
        Ok(())
    }
}

#[cfg(test)]
mod ip_limit_tests {
    use super::*;

    #[test]
    fn limits_one_address_not_another() {
        let l = LoginLimiter::default();
        let limit = (3, Duration::from_secs(60));
        for _ in 0..3 {
            assert!(l.ip_hit("login", "203.0.113.5", limit).is_ok());
        }
        assert!(l.ip_hit("login", "203.0.113.5", limit).is_err(), "fourth attempt from one address");
        assert!(l.ip_hit("login", "198.51.100.7", limit).is_ok(), "another address is unaffected");
        assert!(l.ip_hit("signup", "203.0.113.5", limit).is_ok(), "another purpose is unaffected");
    }

    #[test]
    fn window_resets() {
        let l = LoginLimiter::default();
        let limit = (1, Duration::from_millis(30));
        assert!(l.ip_hit("admin", "x", limit).is_ok());
        assert!(l.ip_hit("admin", "x", limit).is_err());
        std::thread::sleep(Duration::from_millis(40));
        assert!(l.ip_hit("admin", "x", limit).is_ok());
    }

    #[test]
    fn client_address_is_the_proxys_last_entry() {
        let mut h = axum::http::HeaderMap::new();
        assert_eq!(client_ip(&h), "direct");
        // a client-supplied first entry can't move the limit to another key
        h.insert("x-forwarded-for", "1.1.1.1, 203.0.113.5".parse().unwrap());
        assert_eq!(client_ip(&h), "203.0.113.5");
    }
}
