mod account;
mod apply_anywhere;
mod admin;
pub(crate) mod agent;
pub(crate) mod answers;
mod assistant;
pub(crate) mod applications;
mod auth;
mod beta;
mod catalog;
mod google;
mod memory;
mod stats;
pub(crate) mod extension;
pub(crate) mod discovery;
pub(crate) mod resume;
pub(crate) mod tailor;
mod telegram;
pub(crate) mod worker;
pub(crate) mod canary;
pub(crate) mod cover_letter;
mod followups;
pub(crate) mod history;
mod insights;
pub(crate) mod chats;
mod contacts;
mod email_events;
mod feedback;

use axum::{
    extract::{DefaultBodyLimit, State},
    routing::{delete, get, patch, post, put},
    Json, Router,
};
use serde_json::{json, Value};

use crate::AppState;

/// Max request body for JSON endpoints; resume upload has its own larger limit.
const JSON_LIMIT: usize = 256 * 1024;

pub use admin::spawn_retention;
pub use auth::valid_email;
pub use worker::LiveMap;

pub fn router(state: AppState) -> Router {
    let api = Router::new()
        .route("/health", get(health))
        // auth
        .route("/auth/signup", post(auth::signup))
        .route("/auth/login", post(auth::login))
        .route("/auth/logout", post(auth::logout))
        .route("/auth/logout-all", post(auth::logout_all))
        .route("/auth/me", get(auth::me))
        .route("/auth/providers", get(auth::providers))
        .route("/auth/invite", get(beta::lookup))
        .route("/auth/google", get(google::start))
        .route("/auth/google/callback", get(google::callback))
        .route("/stats", get(stats::public))
        // public catalog
        .route("/companies", get(catalog::list_companies))
        .route("/companies/{id}", get(catalog::get_company))
        .route("/jobs", get(catalog::list_jobs))
        .route("/jobs/{id}", get(catalog::get_job))
        .route("/jobs/{id}/salary-insight", get(insights::job_salary))
        .route("/sources", get(discovery::sources))
        .route("/admin/crawl", post(discovery::run_crawl))
        .route("/admin/metrics", get(admin::metrics))
        .route("/admin/alerts", get(admin::alerts))
        .route("/admin/alerts/test", post(admin::alerts_test))
        .route("/admin/feedback", get(feedback::admin_list))
        .route("/admin/feedback/{id}", patch(feedback::admin_update))
        .route("/admin/users", get(admin::users))
        .route("/admin/users/{id}/suspend", post(admin::suspend_user))
        .route("/admin/users/{id}/resume", post(admin::resume_user))
        .route("/admin/invites", get(beta::list).post(beta::create))
        .route("/admin/invites/{id}/revoke", post(beta::revoke))
        .route("/admin/switches", get(beta::switches))
        .route("/admin/submissions", get(beta::submissions))
        .route("/admin/switches/{name}/stop", post(beta::stop))
        .route("/admin/switches/{name}/resume", post(beta::resume))
        .route("/admin/ats-analytics", get(admin::ats_analytics))
        .route("/admin/retention", post(admin::retention))
        .route("/admin/readiness", get(canary::readiness))
        .route("/admin/smtp", get(admin::smtp))
        .route("/admin/smtp/test", post(admin::smtp_test))
        .route("/admin/smtp/confirm", post(admin::smtp_confirm))
        .route("/admin/contacts", post(contacts::run_now))
        .route("/contacts/removal", post(contacts::removal))
        .route("/me/audit", get(admin::my_audit))
        .route("/me/feedback", get(feedback::mine).post(feedback::create))
        // the signed-in candidate
        .route(
            "/me/profile",
            get(account::get_profile).put(account::put_profile),
        )
        .route(
            "/me/settings",
            get(account::get_settings).put(account::put_settings),
        )
        .route("/me/saved", get(account::list_saved))
        .route(
            "/me/saved/{job_id}",
            put(account::save_job).delete(account::unsave_job),
        )
        .route("/me/hidden", get(account::list_hidden))
        .route(
            "/me/hidden/{job_id}",
            put(account::hide_job).delete(account::unhide_job),
        )
        .route("/me/activity", get(account::activity))
        .route("/me/memory", get(memory::list).delete(memory::forget_kind))
        .route("/me/memory/{id}", delete(memory::forget))
        .route("/me/goals", get(history::get_goals).put(history::put_goals))
        .route("/me/insights", get(insights::mine))
        .route("/me/contacts/today", get(contacts::today))
        .route("/me/hiring-activity", get(contacts::hiring_activity))
        .route("/me/companies/{id}/contacts", get(contacts::for_company))
        .route("/me/contacts/{id}/contacted", post(contacts::contacted).delete(contacts::uncontacted))
        .route("/me/contacts/{id}/report", post(contacts::report))
        .route("/me/assistant/chats", get(chats::list).delete(chats::remove_all))
        .route("/me/assistant/chats/{id}", get(chats::get).delete(chats::remove))
        .route("/me/profile-history", get(history::history).delete(history::clear_history))
        .route("/me/impressions", post(memory::impressions))
        .route("/me/features/seen", get(memory::seen))
        .route("/me/features/seen/{feature}", put(memory::mark_seen))
        .route("/me/assistant", get(assistant::status).post(assistant::chat))
        .route("/me/matches", get(discovery::matches))
        // Apply Anywhere: a pasted job link becomes the candidate's own job
        .route("/me/apply-anywhere", get(apply_anywhere::list).post(apply_anywhere::create))
        .route("/me/apply-anywhere/{id}", get(apply_anywhere::get).delete(apply_anywhere::remove))
        .route("/me/apply-anywhere/{id}/retry", post(apply_anywhere::retry))
        .route("/me/apply-anywhere/{id}/details", post(apply_anywhere::details))
        .route("/me/apply-anywhere/{id}/apply", post(apply_anywhere::apply))
        .route("/me/external-jobs", get(apply_anywhere::external_jobs))
        .route("/me/notifications", get(discovery::notifications))
        .route("/me/notifications/read", post(discovery::mark_read))
        .route(
            "/me/telegram",
            get(telegram::status)
                .put(telegram::update)
                .delete(telegram::unlink),
        )
        .route("/me/telegram/link", post(telegram::link))
        .route(
            "/me/extension",
            get(extension::status).delete(extension::disconnect),
        )
        .route("/me/extension/token", post(extension::create_token))
        // the browser extension (connection-code auth)
        .route("/ext/me", get(extension::me))
        .route("/ext/runs", get(extension::runs))
        .route("/ext/runs/{id}/fill", get(extension::fill))
        .route("/ext/runs/{id}/map", post(extension::map))
        .route("/ext/runs/{id}/report", post(extension::report))
        .route("/ext/runs/{id}/confirm", post(extension::confirm))
        .route("/ext/resume", get(extension::resume))
        .route("/me/export", get(account::export))
        .route("/me", delete(account::delete_account))
        .route(
            "/me/applications",
            get(applications::list).post(applications::create),
        )
        .route(
            "/me/applications/{id}",
            patch(applications::update).delete(applications::remove),
        )
        .route("/me/applications/{id}/pack", get(applications::pack))
        .route(
            "/me/applications/{id}/agent",
            get(agent::latest).post(agent::start),
        )
        .route("/me/agent/runs/{id}", get(agent::get))
        .route("/me/agent/runs/{id}/events", get(agent::events))
        .route("/me/agent/runs/{id}/transitions", get(agent::transitions))
        .route("/me/agent/runs/{id}/answer", post(agent::answer))
        .route("/me/agent/runs/{id}/answers", post(agent::answer_many))
        .route("/me/agent/runs/{id}/approve", post(agent::approve))
        .route("/me/agent/runs/{id}/confirm", post(agent::confirm))
        .route("/me/agent/runs/{id}/reconcile", post(agent::reconcile))
        .route("/me/agent/runs/{id}/cancel", post(agent::cancel))
        .route("/me/agent/runs/{id}/browser", post(agent::browser_fill))
        .route("/me/agent/runs/{id}/send", post(agent::send))
        .route("/me/agent/runs/{id}/retry", post(agent::retry))
        .route("/me/agent/runs/{id}/submit", post(agent::browser_submit))
        .route("/me/agent/runs/{id}/self", post(agent::browser_self))
        .route("/me/agent/runs/{id}/shots/{seq}", get(agent::shot))
        // the cloud browser worker (WORKER_TOKEN)
        .route("/email/events", post(email_events::receive))
        .route("/worker/claim", post(worker::claim))
        .route("/worker/canary", get(canary::targets).post(canary::report))
        .route(
            "/worker/runs/{id}/step",
            post(worker::step).layer(DefaultBodyLimit::max(5 * 1024 * 1024)),
        )
        .route("/worker/runs/{id}/look", post(worker::look))
        .route("/worker/runs/{id}/labels", post(worker::labels))
        .route("/worker/runs/{id}/drafts", post(worker::drafts))
        .route(
            "/worker/runs/{id}/live",
            post(worker::live).layer(DefaultBodyLimit::max(5 * 1024 * 1024)),
        )
        .route("/me/agent/runs/{id}/live", get(worker::live_frame))
        .route("/me/agent/runs/{id}/live/click", post(worker::live_click))
        .route("/me/agent/runs/{id}/live/type", post(worker::live_type))
        .route("/worker/runs/{id}/submitting", post(worker::submitting))
        .route("/worker/runs/{id}/result", post(worker::result))
        .route(
            "/me/answers",
            get(answers::list).post(answers::create),
        )
        .route(
            "/me/answers/{key}",
            put(answers::put).delete(answers::remove),
        )
        .route(
            "/me/resume",
            post(resume::upload)
                .delete(resume::remove)
                .layer(DefaultBodyLimit::max(resume::MAX_BYTES + 64 * 1024)),
        )
        .route("/me/resume/file", get(resume::download))
        .route("/me/resume/check", get(tailor::check))
        .route("/me/resume/document", get(tailor::get_document).put(tailor::put_document))
        .route("/me/resume/document/file", get(tailor::document_file))
        .route("/me/resume/document/reread", post(tailor::reread_document))
        .route("/me/resume/review", post(tailor::review))
        .route("/me/resume/suggest", post(tailor::suggest))
        .route(
            "/me/applications/{id}/tailor",
            get(tailor::get_tailored).post(tailor::make_tailored),
        )
        .route("/me/applications/{id}/tailor/choose", put(tailor::choose))
        .route(
            "/me/applications/{id}/tailor/change",
            post(tailor::propose_change).put(tailor::keep_change).delete(tailor::discard_change),
        )
        .route(
            "/me/applications/{id}/cover-letter",
            get(cover_letter::get).post(cover_letter::write).put(cover_letter::edit).delete(cover_letter::remove),
        )
        .route("/me/applications/{id}/cover-letter/file", get(cover_letter::download))
        .route("/me/applications/{id}/interview", put(followups::interview))
        .route("/me/followups", get(followups::list))
        .route("/me/followups/{id}/draft", get(followups::draft))
        .route("/me/followups/{id}/send", post(followups::send))
        .route("/me/followups/{id}/skip", post(followups::skip))
        .route("/me/next-step", get(followups::next_step))
        .route("/me/applications/{id}/tailor/file", get(tailor::download))
        .layer(DefaultBodyLimit::max(JSON_LIMIT))
        // a write carrying the session cookie must come from the app itself
        .layer(axum::middleware::from_fn_with_state(state.clone(), crate::csrf::guard));

    Router::new().nest("/api", api).with_state(state)
}

/// 200 while the database answers, else 503 (unavailable, not a bug), so
/// uptime checks and load balancers can tell the two apart. The cloud
/// browser is reported but optional: it never fails the check.
async fn health(State(state): State<AppState>) -> (axum::http::StatusCode, Json<Value>) {
    let worker = match (state.config.worker_token.is_some(), state.cloud_browser()) {
        (false, _) => "not configured",
        (true, true) => "online",
        (true, false) => "offline",
    };
    // For outside monitors: whether AI help works, and whether applying is on.
    let now = chrono::Utc::now().timestamp();
    let down = |l: &crate::llm::Llm| l.paused_until().is_some() || l.breaker_open_until().is_some();
    let ai = match &state.llm {
        None => "not configured",
        Some(_) if state.switches.is_off("ai") => "stopped",
        Some(l) if l.budget().is_some_and(|b| b.spent_until(now).is_some()) => "paused",
        Some(l) if !down(l) => "ok",
        Some(l) if l.fallback().is_some_and(|f| !down(f)) => "fallback",
        Some(l) if l.paused_until().is_some() => "paused",
        Some(_) => "failing",
    };
    let applying = if state.switches.is_off("automation") { "stopped" } else { "on" };
    match sqlx::query("SELECT 1").execute(&state.db).await {
        Ok(_) => (
            axum::http::StatusCode::OK,
            Json(json!({ "status": "ok", "version": env!("CARGO_PKG_VERSION"), "database": "ok", "cloudBrowser": worker, "ai": ai, "applying": applying })),
        ),
        Err(e) => {
            tracing::error!("health: database unavailable: {e}");
            (
                axum::http::StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({ "status": "unavailable", "version": env!("CARGO_PKG_VERSION"), "database": "unavailable", "cloudBrowser": worker })),
            )
        }
    }
}
