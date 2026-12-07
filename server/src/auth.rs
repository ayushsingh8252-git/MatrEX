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

pub async fn hash_password(password: String) -> ApiResult<String> {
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
         WHERE s.token_hash = $1 AND s.expires_at > now()",
    )
    .bind(sha256(token.as_bytes()))
    .fetch_optional(&state.db)
    .await?;
    Ok(row.map(|(id, email)| AuthUser { id, email }))
}

/* ------------------------------------------------------- brute-force guard */

/// Simple in-memory limiter for failed sign-ins, keyed by email.
/// (Per-process; move to Redis when the API runs on several instances.)
#[derive(Default)]
pub struct LoginLimiter {
    failures: Mutex<HashMap<String, (u32, Instant)>>,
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
}
