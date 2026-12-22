//! Cross-site request forgery guard for the session cookie.
//!
//! The cookie is `SameSite=Lax`, which stops other sites from sending it with
//! a POST. It does not stop a *same-site* page (any subdomain of the app's
//! registrable domain) from doing so, so every state-changing request that
//! carries the session cookie must also come from the app's own origin.
//!
//! Browsers send `Origin` on every cross-origin POST, PUT, PATCH and DELETE
//! (and current ones on same-origin ones too), and `Sec-Fetch-Site` on every
//! request. A request with neither header did not come from a web page, so it
//! can't be a forged one (scripts, the API smoke tests, curl). Requests without
//! the session cookie are not affected: the extension, the worker, the admin
//! token and the email webhook authenticate with their own headers.

use axum::{
    extract::{Request, State},
    http::{header, HeaderMap, Method},
    middleware::Next,
    response::{IntoResponse, Response},
};

use crate::{auth::COOKIE_NAME, error::AppError, AppState};

/// Why a request was refused, for the log; `None` when it may go on.
pub fn refusal(method: &Method, headers: &HeaderMap, allowed: &[&str]) -> Option<&'static str> {
    if matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) || !has_session_cookie(headers) {
        return None;
    }
    let get = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(str::trim);
    if let Some(origin) = get(header::ORIGIN.as_str()) {
        let origin = origin.trim_end_matches('/');
        return if allowed.iter().any(|a| a.trim_end_matches('/').eq_ignore_ascii_case(origin)) {
            None
        } else {
            Some("origin is not the app's")
        };
    }
    match get("sec-fetch-site") {
        Some("same-origin") | Some("none") | None => None,
        Some(_) => Some("sent by another site"),
    }
}

fn has_session_cookie(headers: &HeaderMap) -> bool {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .any(|(k, v)| k == COOKIE_NAME && !v.is_empty())
}

/// Middleware: refuses a forged state-changing request with 403.
pub async fn guard(State(state): State<AppState>, req: Request, next: Next) -> Response {
    let allowed = [state.config.cors_origin.as_str(), state.config.app_url.as_str()];
    if let Some(why) = refusal(req.method(), req.headers(), &allowed) {
        tracing::warn!(method = %req.method(), path = %req.uri().path(), "refused a cookie-authenticated write: {why}");
        return AppError::Forbidden("This request didn't come from MATRIX. Reload the page and try again.".into()).into_response();
    }
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: &[&str] = &["https://matrix.ayushships.in", "https://matrix.ayushships.in/"];

    fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for (k, v) in pairs {
            h.append(axum::http::HeaderName::from_bytes(k.as_bytes()).unwrap(), v.parse().unwrap());
        }
        h
    }
    const COOKIE: (&str, &str) = ("cookie", "theme=dark; matrix_session=abc");

    #[test]
    fn a_forged_write_from_a_sibling_subdomain_is_refused() {
        let h = headers(&[COOKIE, ("origin", "https://evil.ayushships.in"), ("sec-fetch-site", "same-site")]);
        assert!(refusal(&Method::POST, &h, APP).is_some());
        assert!(refusal(&Method::DELETE, &h, APP).is_some());
        assert!(refusal(&Method::PUT, &h, APP).is_some());
        assert!(refusal(&Method::PATCH, &h, APP).is_some());
    }

    #[test]
    fn a_write_from_the_app_itself_goes_through() {
        let h = headers(&[COOKIE, ("origin", "https://matrix.ayushships.in"), ("sec-fetch-site", "same-origin")]);
        assert_eq!(refusal(&Method::POST, &h, APP), None);
        let h = headers(&[COOKIE, ("origin", "HTTPS://MATRIX.AYUSHSHIPS.IN")]);
        assert_eq!(refusal(&Method::POST, &h, APP), None, "origins compare without case");
    }

    #[test]
    fn a_page_on_another_site_is_refused_even_without_origin() {
        let h = headers(&[COOKIE, ("sec-fetch-site", "cross-site")]);
        assert!(refusal(&Method::POST, &h, APP).is_some());
        let h = headers(&[COOKIE, ("origin", "null")]);
        assert!(refusal(&Method::POST, &h, APP).is_some(), "sandboxed frames send Origin: null");
    }

    #[test]
    fn reads_requests_without_the_cookie_and_non_browser_clients_go_through() {
        let evil = ("origin", "https://evil.example");
        assert_eq!(refusal(&Method::GET, &headers(&[COOKIE, evil]), APP), None, "reads change nothing");
        assert_eq!(refusal(&Method::POST, &headers(&[evil]), APP), None, "no session cookie: nothing to forge");
        assert_eq!(
            refusal(&Method::POST, &headers(&[("cookie", "matrix_session=")]), APP),
            None,
            "an empty cookie is no session"
        );
        assert_eq!(refusal(&Method::POST, &headers(&[COOKIE]), APP), None, "no Origin, no Sec-Fetch-Site: not a browser page");
        assert_eq!(refusal(&Method::POST, &headers(&[COOKIE, ("sec-fetch-site", "none")]), APP), None, "typed by the user");
    }
}
