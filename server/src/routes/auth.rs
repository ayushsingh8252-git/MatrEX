use axum::{
    extract::State,
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::{
    auth,
    error::{ApiResult, AppError, Validator},
    AppState,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionUser {
    id: Uuid,
    email: String,
    created_at: DateTime<Utc>,
    /// Signs in with a password (false for Google and Telegram accounts).
    has_password: bool,
    /// Linked to a Google account.
    google: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignupBody {
    full_name: String,
    email: String,
    password: String,
    /// The token from an invite link (`/signup?invite=`), in a closed beta.
    #[serde(default)]
    invite: Option<String>,
}

#[derive(Deserialize)]
pub struct LoginBody {
    email: String,
    password: String,
}

pub fn valid_email(email: &str) -> bool {
    let Some((local, domain)) = email.split_once('@') else {
        return false;
    };
    !local.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !email.chars().any(char::is_whitespace)
        && email.len() <= 254
}

fn user_agent(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
}

async fn audit(state: &AppState, user_id: Option<Uuid>, action: &str) -> ApiResult<()> {
    sqlx::query("INSERT INTO audit_log (user_id, action) VALUES ($1, $2)")
        .bind(user_id)
        .bind(action)
        .execute(&state.db)
        .await?;
    Ok(())
}

/// What someone not on SIGNUP_ALLOWED_EMAILS is told.
pub const NOT_INVITED: &str = "MATRIX is in a closed beta for invited students. Ask the MATRIX team for an invite link, then sign up from it.";

pub async fn signup(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<SignupBody>,
) -> ApiResult<Response> {
    let name = body.full_name.trim().to_string();
    let email = body.email.trim().to_lowercase();
    state.limiter.ip_hit("signup", &auth::client_ip(&headers), auth::ip_limits::SIGNUP)?;
    Validator::default()
        .check(!name.is_empty(), "fullName", "Please enter your name.")
        .check(name.chars().count() <= 120, "fullName", "Name is too long.")
        .check(valid_email(&email), "email", "Enter a valid email address.")
        .check(
            body.password.chars().count() >= 8,
            "password",
            "Use at least 8 characters.",
        )
        .check(
            body.password.len() <= 256,
            "password",
            "Password is too long.",
        )
        .finish()?;
    // A closed beta: an invite link for this email, or an email on
    // SIGNUP_ALLOWED_EMAILS. Outside one, a link is simply not needed.
    let invite = match body.invite.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        Some(token) if state.config.closed_beta() => Some(super::beta::invite_for_signup(&state.db, token, &email).await?),
        _ => None,
    };
    if invite.is_none() && !state.config.may_sign_up(&email) {
        return Err(AppError::Forbidden(NOT_INVITED.into()));
    }

    let hash = auth::hash_password(body.password).await?;
    let id = Uuid::new_v4();
    let mut tx = state.db.begin().await?;
    let inserted = sqlx::query("INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING")
        .bind(id)
        .bind(&email)
        .bind(&hash)
        .execute(&mut *tx)
        .await?;
    if inserted.rows_affected() == 0 {
        return Err(AppError::Conflict(
            "An account with this email already exists. Try logging in.".into(),
        ));
    }
    // Used once: a second sign-up racing this one with the same link fails here.
    if let Some(invite) = invite {
        super::beta::use_invite(&mut *tx, invite, id).await?;
    }
    sqlx::query(
        "INSERT INTO candidate_profiles (user_id, full_name, contact_email) VALUES ($1, $2, $3)",
    )
    .bind(id)
    .bind(&name)
    .bind(&email)
    .execute(&mut *tx)
    .await?;
    sqlx::query("INSERT INTO user_settings (user_id) VALUES ($1)")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    if invite.is_some() {
        sqlx::query("INSERT INTO audit_log (user_id, action, detail) VALUES ($1, 'invite_used', $2)")
            .bind(id)
            .bind(json!({ "inviteId": invite }))
            .execute(&state.db)
            .await?;
    }
    audit(&state, Some(id), "signup").await?;

    let cookie = auth::create_session(&state, id, user_agent(&headers)).await?;
    let user = SessionUser {
        id,
        email,
        created_at: Utc::now(),
        has_password: true,
        google: false,
    };
    Ok((
        StatusCode::CREATED,
        [(header::SET_COOKIE, cookie)],
        Json(json!({ "user": user })),
    )
        .into_response())
}

pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<LoginBody>,
) -> ApiResult<Response> {
    let email = body.email.trim().to_lowercase();
    let ip = auth::client_ip(&headers);
    // across all accounts from one address (MX-15), then per account
    state.limiter.ip_hit("login", &ip, auth::ip_limits::LOGIN)?;
    state.limiter.check(&email)?;

    let row: Option<(Uuid, Option<String>, DateTime<Utc>, bool)> = sqlx::query_as(
        "SELECT id, password_hash, created_at, google_sub IS NOT NULL FROM users WHERE email = $1",
    )
    .bind(&email)
    .fetch_optional(&state.db)
    .await?;
    let ok = auth::verify_password(body.password, row.as_ref().and_then(|r| r.1.clone())).await?;
    let google_only = row.as_ref().is_some_and(|r| r.1.is_none() && r.3);
    let Some((id, _, created_at, google)) = row.filter(|_| ok) else {
        state.limiter.fail(&email);
        crate::alerts::record_auth_failure(crate::alerts::AuthFailure::Password);
        return Err(AppError::InvalidCredentials(if google_only {
            "This account signs in with Google. Use Continue with Google.".into()
        } else {
            "Incorrect email or password.".into()
        }));
    };
    state.limiter.reset(&email);
    // Told only after the right password, so it says nothing about who has an account.
    if auth::suspended(&state.db, id).await? {
        audit(&state, Some(id), "login_refused_suspended").await?;
        return Err(AppError::Forbidden(auth::SUSPENDED.into()));
    }
    audit(&state, Some(id), "login").await?;

    let cookie = auth::create_session(&state, id, user_agent(&headers)).await?;
    let user = SessionUser {
        id,
        email,
        created_at,
        has_password: true,
        google,
    };
    Ok((
        [(header::SET_COOKIE, cookie)],
        Json(json!({ "user": user })),
    )
        .into_response())
}

pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> ApiResult<Response> {
    let cookie = auth::destroy_session(&state, &headers).await?;
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie)]).into_response())
}

/// Signs the candidate out on every device (a lost phone, a shared
/// computer): all their web sessions end, this one included, and the browser
/// extension is disconnected. Telegram stays linked; it is unlinked in Settings.
pub async fn logout_all(State(state): State<AppState>, user: auth::AuthUser) -> ApiResult<Response> {
    let mut tx = state.db.begin().await?;
    let sessions = sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(user.id).execute(&mut *tx).await?.rows_affected();
    let extension = sqlx::query("DELETE FROM extension_tokens WHERE user_id = $1").bind(user.id).execute(&mut *tx).await?.rows_affected();
    tx.commit().await?;
    crate::audit::record(&state.db, user.id, "logout_all", json!({ "sessions": sessions, "extension": extension })).await?;
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, auth::clear_cookie(&state)?)]).into_response())
}

/// The current session's user, or `{ "user": null }` when signed out
/// (a normal state, so not an error status).
pub async fn me(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<serde_json::Value>> {
    let Some(user) = auth::current_user(&state, &headers).await? else {
        return Ok(Json(json!({ "user": null })));
    };
    let (created_at, has_password, google): (DateTime<Utc>, bool, bool) = sqlx::query_as(
        "SELECT created_at, password_hash IS NOT NULL, google_sub IS NOT NULL FROM users WHERE id = $1",
    )
    .bind(user.id)
    .fetch_one(&state.db)
    .await?;
    Ok(Json(json!({
        "user": SessionUser { id: user.id, email: user.email, created_at, has_password, google }
    })))
}

/// Which ways to sign in this server offers (public).
pub async fn providers(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(json!({ "password": state.config.password_login, "google": state.config.google.is_some() }))
}
