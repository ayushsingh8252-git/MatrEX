//! Sign in with Google (OAuth 2.0 authorization code flow with PKCE).
//!
//! `GET /api/auth/google?next=/path` sends the browser to Google with a
//! random `state` and a PKCE challenge, both remembered in a short-lived
//! HttpOnly cookie. Google sends it back to `/api/auth/google/callback`,
//! where the code is exchanged (with the client secret and the PKCE
//! verifier) for an access token, and Google's user info gives the account
//! id, name and verified email. The candidate is then signed in, linked or
//! signed up, and sent on to the web app. Every failure ends on
//! `/login?error=…`, never on a raw error page.

use std::{sync::OnceLock, time::Duration};

use axum::{
    extract::{Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use base64::Engine;
use rand::RngCore;
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use crate::{auth, config::GoogleOAuth, error::ApiResult, AppState};

const COOKIE: &str = "matrix_oauth";
const COOKIE_PATH: &str = "/api/auth/google";
/// How long the candidate has to finish on Google's page.
const COOKIE_SECONDS: i64 = 600;

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .expect("http client")
    })
}

fn redirect_uri(state: &AppState) -> String {
    format!("{}/api/auth/google/callback", state.config.app_url)
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn random_hex(n: usize) -> String {
    let mut raw = vec![0u8; n];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    hex::encode(raw)
}

/// A same-site path to return to, or None.
fn safe_next(next: Option<&str>) -> Option<String> {
    let n = next?.trim();
    (n.starts_with('/') && !n.starts_with("//") && !n.contains('\\') && n.len() <= 300 && !n.chars().any(char::is_control))
        .then(|| n.to_string())
}

fn oauth_cookie(state: &AppState, value: &str, max_age: i64) -> HeaderValue {
    let secure = if state.config.cookie_secure { "; Secure" } else { "" };
    HeaderValue::from_str(&format!(
        "{COOKIE}={value}; Path={COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure}"
    ))
    .unwrap_or_else(|_| HeaderValue::from_static(""))
}

fn read_cookie(headers: &HeaderMap) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|p| p.trim().split_once('='))
        .find(|(k, _)| *k == COOKIE)
        .map(|(_, v)| v.to_string())
}

/// 303 to `to`, with any cookies to set.
fn go(to: &str, cookies: Vec<HeaderValue>) -> Response {
    let mut res = StatusCode::SEE_OTHER.into_response();
    if let Ok(v) = HeaderValue::from_str(to) {
        res.headers_mut().insert(header::LOCATION, v);
    }
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    for c in cookies {
        res.headers_mut().append(header::SET_COOKIE, c);
    }
    res
}

fn to_login(state: &AppState, code: &str) -> Response {
    go(
        &format!("{}/login?error={code}", state.config.app_url),
        vec![oauth_cookie(state, "", 0)],
    )
}

#[derive(Deserialize)]
pub struct StartQuery {
    next: Option<String>,
}

pub async fn start(State(state): State<AppState>, Query(q): Query<StartQuery>) -> Response {
    let Some(g) = state.config.google.as_ref() else {
        return to_login(&state, "google_off");
    };
    let csrf = random_hex(16);
    let verifier = random_hex(32);
    let challenge = b64(&auth::sha256(verifier.as_bytes()));
    let next = safe_next(q.next.as_deref()).unwrap_or_default();
    let value = format!("{csrf}.{verifier}.{}", b64(next.as_bytes()));
    let url = url::Url::parse_with_params(
        &g.auth_url,
        &[
            ("client_id", g.client_id.as_str()),
            ("redirect_uri", redirect_uri(&state).as_str()),
            ("response_type", "code"),
            ("scope", "openid email profile"),
            ("state", csrf.as_str()),
            ("code_challenge", challenge.as_str()),
            ("code_challenge_method", "S256"),
            ("prompt", "select_account"),
        ],
    );
    match url {
        Ok(url) => go(url.as_str(), vec![oauth_cookie(&state, &value, COOKIE_SECONDS)]),
        Err(e) => {
            tracing::error!("google sign-in: bad GOOGLE_AUTH_URL: {e}");
            to_login(&state, "google_failed")
        }
    }
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
}

#[derive(Deserialize)]
struct UserInfo {
    sub: String,
    email: Option<String>,
    #[serde(default)]
    email_verified: serde_json::Value,
    name: Option<String>,
}

impl UserInfo {
    /// Google sends a boolean; some proxies a string.
    fn verified(&self) -> bool {
        matches!(&self.email_verified, serde_json::Value::Bool(true))
            || matches!(&self.email_verified, serde_json::Value::String(s) if s == "true")
    }
}

pub async fn callback(State(state): State<AppState>, headers: HeaderMap, Query(q): Query<CallbackQuery>) -> Response {
    let Some(g) = state.config.google.clone() else {
        return to_login(&state, "google_off");
    };
    if q.error.is_some() {
        // the candidate pressed Cancel on Google's page (access_denied)
        return to_login(&state, "google_cancelled");
    }
    let saved = read_cookie(&headers).unwrap_or_default();
    let mut parts = saved.splitn(3, '.');
    let (csrf, verifier, next) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let given = q.state.as_deref().unwrap_or("");
    let same = !csrf.is_empty()
        && csrf.len() == given.len()
        && csrf.bytes().zip(given.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0;
    let (true, Some(code)) = (same, q.code.as_deref().filter(|c| !c.is_empty() && c.len() < 2048)) else {
        return to_login(&state, "google_expired");
    };
    let next = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(next)
        .ok()
        .and_then(|b| String::from_utf8(b).ok())
        .and_then(|n| safe_next(Some(&n)));

    let info = match fetch_user(&state, &g, code, verifier).await {
        Ok(info) => info,
        Err(e) => {
            tracing::warn!("google sign-in failed: {e:#}");
            return to_login(&state, "google_failed");
        }
    };
    let Some(email) = info.email.as_deref().map(|e| e.trim().to_lowercase()).filter(|e| auth_email_ok(e)) else {
        return to_login(&state, "google_unverified");
    };
    if !info.verified() {
        return to_login(&state, "google_unverified");
    }

    let ua = headers.get(header::USER_AGENT).and_then(|v| v.to_str().ok());
    match sign_in(&state, &info, &email, ua).await {
        Ok(SignedIn::Conflict) => to_login(&state, "google_conflict"),
        Ok(SignedIn::NotInvited) => to_login(&state, "not_invited"),
        Ok(SignedIn::Suspended) => to_login(&state, "suspended"),
        Ok(SignedIn::Session { cookie, new, linked }) => {
            let to = match (&next, new) {
                (Some(n), _) => n.clone(),
                (None, true) => "/profile?google=new".into(),
                (None, false) if linked => "/dashboard?google=linked".into(),
                (None, false) => "/dashboard".into(),
            };
            go(&format!("{}{to}", state.config.app_url), vec![oauth_cookie(&state, "", 0), cookie])
        }
        Err(e) => {
            tracing::error!("google sign-in: {e}");
            to_login(&state, "google_failed")
        }
    }
}

fn auth_email_ok(email: &str) -> bool {
    super::auth::valid_email(email)
}

async fn fetch_user(state: &AppState, g: &GoogleOAuth, code: &str, verifier: &str) -> anyhow::Result<UserInfo> {
    let form = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("code", code)
        .append_pair("client_id", &g.client_id)
        .append_pair("client_secret", g.client_secret.expose())
        .append_pair("redirect_uri", &redirect_uri(state))
        .append_pair("grant_type", "authorization_code")
        .append_pair("code_verifier", verifier)
        .finish();
    let res = client()
        .post(&g.token_url)
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(form)
        .send()
        .await?;
    let status = res.status();
    if !status.is_success() {
        let body: String = res.text().await.unwrap_or_default().chars().take(300).collect();
        anyhow::bail!("token exchange returned {status}: {body}");
    }
    let token: TokenReply = res.json().await?;
    let res = client().get(&g.userinfo_url).bearer_auth(&token.access_token).send().await?;
    anyhow::ensure!(res.status().is_success(), "user info returned {}", res.status());
    let info: UserInfo = res.json().await?;
    anyhow::ensure!(!info.sub.is_empty() && info.sub.len() <= 255, "user info has no account id");
    Ok(info)
}

enum SignedIn {
    Session { cookie: HeaderValue, new: bool, linked: bool },
    /// The email belongs to an account linked to a different Google account.
    Conflict,
    /// No account yet, SIGNUP_ALLOWED_EMAILS doesn't list this email and
    /// there is no open invite for it.
    NotInvited,
    /// The account is paused by the operator.
    Suspended,
}

/// Signs in the account with this Google id; or links the account with
/// this (Google-verified) email; or creates one.
///
/// Linking removes the account's password and ends its other sessions.
/// MATRIX doesn't verify emails at sign-up, so someone could have
/// registered this address first; after linking, only the Google account
/// can sign in.
async fn sign_in(state: &AppState, info: &UserInfo, email: &str, ua: Option<&str>) -> ApiResult<SignedIn> {
    let mut tx = state.db.begin().await?;
    let by_sub: Option<Uuid> = sqlx::query_scalar("SELECT id FROM users WHERE google_sub = $1")
        .bind(&info.sub)
        .fetch_optional(&mut *tx)
        .await?;
    let (id, new, linked) = if let Some(id) = by_sub {
        (id, false, false)
    } else {
        let by_email: Option<(Uuid, Option<String>, bool)> = sqlx::query_as(
            "SELECT id, google_sub, password_hash IS NOT NULL FROM users WHERE email = $1 FOR UPDATE",
        )
        .bind(email)
        .fetch_optional(&mut *tx)
        .await?;
        match by_email {
            Some((_, Some(_), _)) => return Ok(SignedIn::Conflict),
            Some((id, None, had_password)) => {
                sqlx::query("UPDATE users SET google_sub = $2, password_hash = NULL, updated_at = now() WHERE id = $1")
                    .bind(id)
                    .bind(&info.sub)
                    .execute(&mut *tx)
                    .await?;
                sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(id).execute(&mut *tx).await?;
                sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES ($1, 'google_linked', $2)")
                    .bind(id)
                    .bind(json!({ "passwordRemoved": had_password }))
                    .execute(&mut *tx)
                    .await?;
                (id, false, true)
            }
            None => {
                // Google verified this email, so an open invite for it is enough.
                let invite = if state.config.closed_beta() { super::beta::open_invite_for(&mut *tx, email).await? } else { None };
                if invite.is_none() && !state.config.may_sign_up(email) {
                    return Ok(SignedIn::NotInvited);
                }
                let id = Uuid::new_v4();
                let name = info
                    .name
                    .as_deref()
                    .map(str::trim)
                    .filter(|n| !n.is_empty())
                    .map(|n| n.chars().take(120).collect::<String>())
                    .unwrap_or_else(|| email.split('@').next().unwrap_or("").to_string());
                sqlx::query(
                    "INSERT INTO users (id, email, password_hash, signup_source, google_sub) VALUES ($1, $2, NULL, 'google', $3)",
                )
                .bind(id)
                .bind(email)
                .bind(&info.sub)
                .execute(&mut *tx)
                .await?;
                sqlx::query("INSERT INTO candidate_profiles (user_id, full_name, contact_email) VALUES ($1, $2, $3)")
                    .bind(id)
                    .bind(&name)
                    .bind(email)
                    .execute(&mut *tx)
                    .await?;
                sqlx::query("INSERT INTO user_settings (user_id) VALUES ($1)").bind(id).execute(&mut *tx).await?;
                if let Some(invite) = invite {
                    super::beta::use_invite(&mut *tx, invite, id).await?;
                    sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES ($1, 'invite_used', $2)")
                        .bind(id)
                        .bind(json!({ "inviteId": invite, "method": "google" }))
                        .execute(&mut *tx)
                        .await?;
                }
                (id, true, false)
            }
        }
    };
    // A paused account doesn't sign in; returning drops the transaction, so
    // linking (above) is undone too.
    if auth::suspended(&mut *tx, id).await? {
        return Ok(SignedIn::Suspended);
    }
    sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(if new { "signup" } else { "login" })
        .bind(json!({ "method": "google" }))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let cookie = auth::create_session(state, id, ua).await?;
    Ok(SignedIn::Session { cookie, new, linked })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn next_must_stay_on_site() {
        assert_eq!(safe_next(Some("/jobs/abc?x=1")).as_deref(), Some("/jobs/abc?x=1"));
        assert_eq!(safe_next(Some("//evil.com")), None);
        assert_eq!(safe_next(Some("https://evil.com")), None);
        assert_eq!(safe_next(Some("/\\evil.com")), None);
        assert_eq!(safe_next(Some("/a\nb")), None);
        assert_eq!(safe_next(None), None);
    }

    #[test]
    fn email_verified_accepts_bool_or_string() {
        let v = |x: serde_json::Value| UserInfo { sub: "1".into(), email: None, email_verified: x, name: None }.verified();
        assert!(v(json!(true)));
        assert!(v(json!("true")));
        assert!(!v(json!(false)));
        assert!(!v(serde_json::Value::Null));
    }
}
